import { Router } from "express";
import { z } from "zod";
import type { RowDataPacket } from "mysql2";
import { database } from "../db/pool.js";
import { authenticate, requireRoles } from "../auth/auth.middleware.js";

const router = Router();

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional();
const querySchema = z.object({
  fromDate: dateSchema,
  toDate: dateSchema,
  departmentId: z.coerce.number().int().positive().optional(),
  servicePointId: z.coerce.number().int().positive().optional(),
  status: z.enum(["waiting", "in_service", "completed", "cancelled", "expired"]).optional(),
  ticketNumber: z.coerce.number().int().positive().optional(),
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25)
}).strict();

interface SummaryRow extends RowDataPacket {
  total: number;
  waiting: number;
  in_service: number;
  completed: number;
  no_show: number;
  rejected: number;
  cancelled: number;
  expired: number;
}
interface DepartmentSummaryRow extends RowDataPacket {
  departmentId: number;
  departmentName: string;
  total: number;
  waiting: number;
  inService: number;
  completed: number;
  noShow: number;
  rejected: number;
  cancelled: number;
  expired: number;
}
interface TicketListRow extends RowDataPacket {
  id: number;
  serviceDate: string;
  ticketNumber: number;
  stageTicketNumber: number;
  status: string;
  completionOutcome: string | null;
  issuedAt: Date;
  completedAt: Date | null;
  departmentName: string;
  stageName: string;
  servicePointName: string | null;
}
interface CountRow extends RowDataPacket { total: number; }

type ReportFilters = Pick<z.infer<typeof querySchema>, "fromDate" | "toDate" | "departmentId" | "servicePointId" | "status" | "ticketNumber">;

function buildFilters(query: ReportFilters) {
  const clauses = ["1 = 1"];
  const params: Array<string | number> = [];
  if (query.fromDate) { clauses.push("sd.service_date >= ?"); params.push(query.fromDate); }
  if (query.toDate) { clauses.push("sd.service_date <= ?"); params.push(query.toDate); }
  if (query.departmentId) { clauses.push("t.department_id = ?"); params.push(query.departmentId); }
  if (query.status) { clauses.push("t.status = ?"); params.push(query.status); }
  if (query.ticketNumber) {
    clauses.push("(t.ticket_number = ? OR t.stage_ticket_number = ?)");
    params.push(query.ticketNumber, query.ticketNumber);
  }
  if (query.servicePointId) {
    clauses.push("(t.assigned_service_point_id = ? OR EXISTS (SELECT 1 FROM ticket_events filter_event WHERE filter_event.ticket_id = t.id AND filter_event.service_point_id = ?))");
    params.push(query.servicePointId, query.servicePointId);
  }
  return { where: clauses.join(" AND "), params };
}

router.get("/summary", authenticate, requireRoles("admin"), async (request, response) => {
  const parsed = querySchema.omit({ page: true, pageSize: true, status: true, ticketNumber: true }).safeParse(request.query);
  if (!parsed.success) {
    response.status(400).json({ error: "VALIDATION_ERROR", message: "فیلترهای گزارش معتبر نیستند." });
    return;
  }
  const query = { ...parsed.data };
  if (query.fromDate && query.toDate && query.fromDate > query.toDate) {
    response.status(400).json({ error: "INVALID_DATE_RANGE", message: "تاریخ شروع نباید بعد از تاریخ پایان باشد." });
    return;
  }
  const { where, params } = buildFilters(query);
  const [summaryRows] = await database.execute<SummaryRow[]>(
    `SELECT COUNT(*) AS total,
            COALESCE(SUM(t.status = 'waiting'), 0) AS waiting,
            COALESCE(SUM(t.status = 'in_service'), 0) AS in_service,
            COALESCE(SUM(t.status = 'completed' AND (t.completion_outcome = 'served' OR t.completion_outcome IS NULL)), 0) AS completed,
            COALESCE(SUM(t.status = 'completed' AND t.completion_outcome = 'no_show'), 0) AS no_show,
            COALESCE(SUM(t.status = 'completed' AND t.completion_outcome = 'rejected'), 0) AS rejected,
            COALESCE(SUM(t.status = 'cancelled'), 0) AS cancelled,
            COALESCE(SUM(t.status = 'expired'), 0) AS expired
     FROM tickets t JOIN service_days sd ON sd.id = t.service_day_id
     WHERE ${where}`,
    params
  );
  const [departmentRows] = await database.execute<DepartmentSummaryRow[]>(
    `SELECT d.id AS departmentId, d.name AS departmentName, COUNT(*) AS total,
            COALESCE(SUM(t.status = 'waiting'), 0) AS waiting,
            COALESCE(SUM(t.status = 'in_service'), 0) AS inService,
            COALESCE(SUM(t.status = 'completed' AND (t.completion_outcome = 'served' OR t.completion_outcome IS NULL)), 0) AS completed,
            COALESCE(SUM(t.status = 'completed' AND t.completion_outcome = 'no_show'), 0) AS noShow,
            COALESCE(SUM(t.status = 'completed' AND t.completion_outcome = 'rejected'), 0) AS rejected,
            COALESCE(SUM(t.status = 'cancelled'), 0) AS cancelled,
            COALESCE(SUM(t.status = 'expired'), 0) AS expired
     FROM tickets t
     JOIN service_days sd ON sd.id = t.service_day_id
     JOIN departments d ON d.id = t.department_id
     WHERE ${where}
     GROUP BY d.id, d.name
     ORDER BY total DESC, d.name`,
    params
  );
  const summary = summaryRows[0] ?? { total: 0, waiting: 0, in_service: 0, completed: 0, no_show: 0, rejected: 0, cancelled: 0, expired: 0 };
  response.json({
    summary: {
      total: Number(summary.total),
      waiting: Number(summary.waiting),
      inService: Number(summary.in_service),
      completed: Number(summary.completed),
      noShow: Number(summary.no_show),
      rejected: Number(summary.rejected),
      cancelled: Number(summary.cancelled),
      expired: Number(summary.expired)
    },
    departments: departmentRows.map((row) => ({
      departmentId: row.departmentId,
      departmentName: row.departmentName,
      total: Number(row.total),
      waiting: Number(row.waiting),
      inService: Number(row.inService),
      completed: Number(row.completed),
      noShow: Number(row.noShow),
      rejected: Number(row.rejected),
      cancelled: Number(row.cancelled),
      expired: Number(row.expired)
    }))
  });
});


router.get("/export-data", authenticate, requireRoles("admin"), async (request, response) => {
  const parsed = querySchema.safeParse(request.query);
  if (!parsed.success) {
    response.status(400).json({ error: "VALIDATION_ERROR", message: "فیلترهای خروجی معتبر نیستند." });
    return;
  }
  const query = parsed.data;
  if (query.fromDate && query.toDate && query.fromDate > query.toDate) {
    response.status(400).json({ error: "INVALID_DATE_RANGE", message: "تاریخ شروع نباید بعد از تاریخ پایان باشد." });
    return;
  }

  const { where, params } = buildFilters(query);
  const [countRows] = await database.execute<CountRow[]>(
    `SELECT COUNT(*) AS total FROM tickets t
     JOIN service_days sd ON sd.id = t.service_day_id WHERE ${where}`,
    params
  );
  const total = Number(countRows[0]?.total ?? 0);
  const exportLimit = 20000;
  if (total > exportLimit) {
    response.status(413).json({
      error: "EXPORT_LIMIT_EXCEEDED",
      message: `تعداد رکوردها بیش از سقف هر خروجی است. فیلترها را محدودتر کنید (حداکثر ${exportLimit.toLocaleString("fa-IR")} نوبت).`
    });
    return;
  }

  const [summaryRows] = await database.execute<SummaryRow[]>(
    `SELECT COUNT(*) AS total,
            COALESCE(SUM(t.status = 'waiting'), 0) AS waiting,
            COALESCE(SUM(t.status = 'in_service'), 0) AS in_service,
            COALESCE(SUM(t.status = 'completed' AND (t.completion_outcome = 'served' OR t.completion_outcome IS NULL)), 0) AS completed,
            COALESCE(SUM(t.status = 'completed' AND t.completion_outcome = 'no_show'), 0) AS no_show,
            COALESCE(SUM(t.status = 'completed' AND t.completion_outcome = 'rejected'), 0) AS rejected,
            COALESCE(SUM(t.status = 'cancelled'), 0) AS cancelled,
            COALESCE(SUM(t.status = 'expired'), 0) AS expired
     FROM tickets t JOIN service_days sd ON sd.id = t.service_day_id
     WHERE ${where}`,
    params
  );
  const [departmentRows] = await database.execute<DepartmentSummaryRow[]>(
    `SELECT d.id AS departmentId, d.name AS departmentName, COUNT(*) AS total,
            COALESCE(SUM(t.status = 'waiting'), 0) AS waiting,
            COALESCE(SUM(t.status = 'in_service'), 0) AS inService,
            COALESCE(SUM(t.status = 'completed' AND (t.completion_outcome = 'served' OR t.completion_outcome IS NULL)), 0) AS completed,
            COALESCE(SUM(t.status = 'completed' AND t.completion_outcome = 'no_show'), 0) AS noShow,
            COALESCE(SUM(t.status = 'completed' AND t.completion_outcome = 'rejected'), 0) AS rejected,
            COALESCE(SUM(t.status = 'cancelled'), 0) AS cancelled,
            COALESCE(SUM(t.status = 'expired'), 0) AS expired
     FROM tickets t
     JOIN service_days sd ON sd.id = t.service_day_id
     JOIN departments d ON d.id = t.department_id
     WHERE ${where}
     GROUP BY d.id, d.name
     ORDER BY total DESC, d.name`,
    params
  );
  const [ticketRows] = await database.execute<TicketListRow[]>(
    `SELECT t.id, DATE_FORMAT(sd.service_date, '%Y-%m-%d') AS serviceDate,
            t.ticket_number AS ticketNumber, t.stage_ticket_number AS stageTicketNumber,
            t.status, t.completion_outcome AS completionOutcome,
            t.issued_at AS issuedAt, t.completed_at AS completedAt,
            d.name AS departmentName, ss.name AS stageName,
            COALESCE(current_sp.name, (
              SELECT event_sp.name FROM ticket_events latest_event
              JOIN service_points event_sp ON event_sp.id = latest_event.service_point_id
              WHERE latest_event.ticket_id = t.id AND latest_event.service_point_id IS NOT NULL
              ORDER BY latest_event.created_at DESC, latest_event.id DESC LIMIT 1
            )) AS servicePointName
     FROM tickets t
     JOIN service_days sd ON sd.id = t.service_day_id
     JOIN departments d ON d.id = t.department_id
     JOIN service_stages ss ON ss.id = t.current_stage_id
     LEFT JOIN service_points current_sp ON current_sp.id = t.assigned_service_point_id
     WHERE ${where}
     ORDER BY sd.service_date DESC, t.issued_at DESC, t.id DESC
     LIMIT ?`,
    [...params, exportLimit]
  );

  const summary = summaryRows[0] ?? { total: 0, waiting: 0, in_service: 0, completed: 0, no_show: 0, rejected: 0, cancelled: 0, expired: 0 };
  response.json({
    total,
    summary: {
      total: Number(summary.total),
      waiting: Number(summary.waiting),
      inService: Number(summary.in_service),
      completed: Number(summary.completed),
      noShow: Number(summary.no_show),
      rejected: Number(summary.rejected),
      cancelled: Number(summary.cancelled),
      expired: Number(summary.expired)
    },
    departments: departmentRows.map((row) => ({
      departmentId: row.departmentId,
      departmentName: row.departmentName,
      total: Number(row.total),
      waiting: Number(row.waiting),
      inService: Number(row.inService),
      completed: Number(row.completed),
      noShow: Number(row.noShow),
      rejected: Number(row.rejected),
      cancelled: Number(row.cancelled),
      expired: Number(row.expired)
    })),
    tickets: ticketRows.map((row) => ({
      id: row.id,
      serviceDate: row.serviceDate,
      ticketNumber: row.ticketNumber,
      stageTicketNumber: row.stageTicketNumber,
      status: row.status,
      completionOutcome: row.completionOutcome,
      issuedAt: row.issuedAt,
      completedAt: row.completedAt,
      departmentName: row.departmentName,
      stageName: row.stageName,
      servicePointName: row.servicePointName
    }))
  });
});

router.get("/tickets", authenticate, requireRoles("admin"), async (request, response) => {
  const parsed = querySchema.safeParse(request.query);
  if (!parsed.success) {
    response.status(400).json({ error: "VALIDATION_ERROR", message: "فیلترهای جست‌وجو معتبر نیستند." });
    return;
  }
  const query = parsed.data;
  if (query.fromDate && query.toDate && query.fromDate > query.toDate) {
    response.status(400).json({ error: "INVALID_DATE_RANGE", message: "تاریخ شروع نباید بعد از تاریخ پایان باشد." });
    return;
  }
  const { where, params } = buildFilters(query);
  const [countRows] = await database.execute<CountRow[]>(
    `SELECT COUNT(*) AS total FROM tickets t
     JOIN service_days sd ON sd.id = t.service_day_id WHERE ${where}`,
    params
  );
  const total = Number(countRows[0]?.total ?? 0);
  const offset = (query.page - 1) * query.pageSize;
  const [rows] = await database.execute<TicketListRow[]>(
    `SELECT t.id, DATE_FORMAT(sd.service_date, '%Y-%m-%d') AS serviceDate,
            t.ticket_number AS ticketNumber, t.stage_ticket_number AS stageTicketNumber,
            t.status, t.completion_outcome AS completionOutcome,
            t.issued_at AS issuedAt, t.completed_at AS completedAt,
            d.name AS departmentName, ss.name AS stageName,
            COALESCE(current_sp.name, (
              SELECT event_sp.name FROM ticket_events latest_event
              JOIN service_points event_sp ON event_sp.id = latest_event.service_point_id
              WHERE latest_event.ticket_id = t.id AND latest_event.service_point_id IS NOT NULL
              ORDER BY latest_event.created_at DESC, latest_event.id DESC LIMIT 1
            )) AS servicePointName
     FROM tickets t
     JOIN service_days sd ON sd.id = t.service_day_id
     JOIN departments d ON d.id = t.department_id
     JOIN service_stages ss ON ss.id = t.current_stage_id
     LEFT JOIN service_points current_sp ON current_sp.id = t.assigned_service_point_id
     WHERE ${where}
     ORDER BY sd.service_date DESC, t.issued_at DESC, t.id DESC
     LIMIT ? OFFSET ?`,
    [...params, query.pageSize, offset]
  );
  response.json({
    tickets: rows.map((row) => ({
      id: row.id,
      serviceDate: row.serviceDate,
      ticketNumber: row.ticketNumber,
      stageTicketNumber: row.stageTicketNumber,
      status: row.status,
      completionOutcome: row.completionOutcome,
      issuedAt: row.issuedAt,
      completedAt: row.completedAt,
      departmentName: row.departmentName,
      stageName: row.stageName,
      servicePointName: row.servicePointName
    })),
    pagination: { page: query.page, pageSize: query.pageSize, total, totalPages: Math.ceil(total / query.pageSize) }
  });
});

router.get("/tickets/:ticketId", authenticate, requireRoles("admin"), async (request, response) => {
  const ticketId = Number(request.params.ticketId);
  if (!Number.isSafeInteger(ticketId) || ticketId <= 0) {
    response.status(400).json({ error: "INVALID_TICKET_ID", message: "شناسه نوبت معتبر نیست." });
    return;
  }
  const [ticketRows] = await database.execute<TicketListRow[]>(
    `SELECT t.id, DATE_FORMAT(sd.service_date, '%Y-%m-%d') AS serviceDate,
            t.ticket_number AS ticketNumber, t.stage_ticket_number AS stageTicketNumber,
            t.status, t.completion_outcome AS completionOutcome,
            t.issued_at AS issuedAt, t.completed_at AS completedAt,
            d.name AS departmentName, ss.name AS stageName,
            COALESCE(current_sp.name, (
              SELECT event_sp.name FROM ticket_events latest_event
              JOIN service_points event_sp ON event_sp.id = latest_event.service_point_id
              WHERE latest_event.ticket_id = t.id AND latest_event.service_point_id IS NOT NULL
              ORDER BY latest_event.created_at DESC, latest_event.id DESC LIMIT 1
            )) AS servicePointName
     FROM tickets t
     JOIN service_days sd ON sd.id = t.service_day_id
     JOIN departments d ON d.id = t.department_id
     JOIN service_stages ss ON ss.id = t.current_stage_id
     LEFT JOIN service_points current_sp ON current_sp.id = t.assigned_service_point_id
     WHERE t.id = ? LIMIT 1`,
    [ticketId]
  );
  const ticket = ticketRows[0];
  if (!ticket) {
    response.status(404).json({ error: "TICKET_NOT_FOUND", message: "نوبت موردنظر پیدا نشد." });
    return;
  }
  const [events] = await database.execute<RowDataPacket[]>(
    `SELECT e.id, e.event_type AS eventType, e.created_at AS createdAt,
            e.metadata, from_stage.name AS fromStageName, to_stage.name AS toStageName,
            sp.name AS servicePointName, u.display_name AS actorName
     FROM ticket_events e
     LEFT JOIN service_stages from_stage ON from_stage.id = e.from_stage_id
     LEFT JOIN service_stages to_stage ON to_stage.id = e.to_stage_id
     LEFT JOIN service_points sp ON sp.id = e.service_point_id
     LEFT JOIN users u ON u.id = e.actor_user_id
     WHERE e.ticket_id = ?
     ORDER BY e.created_at, e.id`,
    [ticketId]
  );
  response.json({
    ticket: {
      id: ticket.id,
      serviceDate: ticket.serviceDate,
      ticketNumber: ticket.ticketNumber,
      stageTicketNumber: ticket.stageTicketNumber,
      status: ticket.status,
      completionOutcome: ticket.completionOutcome,
      issuedAt: ticket.issuedAt,
      completedAt: ticket.completedAt,
      departmentName: ticket.departmentName,
      stageName: ticket.stageName,
      servicePointName: ticket.servicePointName
    },
    events: events.map((event) => ({
      id: event.id,
      eventType: event.eventType,
      createdAt: event.createdAt,
      fromStageName: event.fromStageName,
      toStageName: event.toStageName,
      servicePointName: event.servicePointName,
      actorName: event.actorName,
      metadata: typeof event.metadata === "string" ? JSON.parse(event.metadata) : event.metadata
    }))
  });
});

export const reportsRouter = router;
