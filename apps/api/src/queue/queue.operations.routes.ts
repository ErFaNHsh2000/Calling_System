import { Router } from "express";
import { z } from "zod";
import type { ResultSetHeader, RowDataPacket, PoolConnection } from "mysql2/promise";
import { database } from "../db/pool.js";
import { env } from "../config/env.js";
import { authenticate, requireRoles } from "../auth/auth.middleware.js";
import { publishQueueUpdate } from "../realtime/queue-events.js";

interface ServiceDayRow extends RowDataPacket {
  id: number;
  status: "open" | "closed";
}

interface DepartmentRow extends RowDataPacket {
  id: number;
  code: string;
  name: string;
  is_active: number;
  is_paused: number;
}

interface StageRow extends RowDataPacket {
  id: number;
  code: string;
  name: string;
}

interface PointWorkflowRow extends RowDataPacket {
  id: number;
  department_id: number;
  stage_id: number;
  point_type: "reception" | "room";
  stage_type: "reception" | "doctor";
  is_paused: number;
}

interface CounterRow extends RowDataPacket {
  last_number: number;
}

interface QueueTicketRow extends RowDataPacket {
  id: number;
  ticket_number: number;
  stage_ticket_number: number;
}

const router = Router();

const pauseServicePointSchema = z.object({ isPaused: z.boolean() }).strict();

router.patch(
  "/service-point/pause",
  authenticate,
  requireRoles("staff", "doctor"),
  async (request, response) => {
    const input = pauseServicePointSchema.safeParse(request.body);
    if (!input.success) {
      response.status(400).json({ error: "VALIDATION_ERROR", message: "وضعیت بستن نوبت معتبر نیست." });
      return;
    }
    const servicePointId = request.auth!.servicePointIds[0];
    if (!servicePointId) {
      response.status(403).json({ error: "SERVICE_POINT_REQUIRED", message: "این نشست به محل خدمت مشخصی متصل نیست." });
      return;
    }
    const [result] = await database.execute<ResultSetHeader>(
      `UPDATE departments d
       JOIN service_points sp ON sp.department_id = d.id
       SET d.is_paused = ?
       WHERE sp.id = ? AND sp.is_active = 1 AND d.is_active = 1`,
      [input.data.isPaused ? 1 : 0, servicePointId]
    );
    if (!result.affectedRows) {
      response.status(404).json({ error: "SERVICE_POINT_NOT_FOUND", message: "محل خدمت فعال پیدا نشد." });
      return;
    }
    publishQueueUpdate(input.data.isPaused ? "service-point:paused" : "service-point:resumed");
    response.json({
      isPaused: input.data.isPaused,
      message: input.data.isPaused ? "صدور نوبت این بخش در دستگاه نوبت‌گیری متوقف شد." : "صدور نوبت این بخش در دستگاه نوبت‌گیری دوباره فعال شد."
    });
  }
);

const issueTicketSchema = z.object({
  departmentCode: z.string().trim().min(2).max(50).regex(/^[a-z0-9][a-z0-9-]*$/)
}).strict();

function clinicDate(): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: env.CLINIC_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

async function getOpenServiceDay(connection: PoolConnection): Promise<ServiceDayRow | null> {
  const serviceDate = clinicDate();
  await connection.execute(
    `INSERT INTO service_days (service_date, timezone, status)
     VALUES (?, ?, 'open')
     ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)`,
    [serviceDate, env.CLINIC_TIMEZONE]
  );
  const [rows] = await connection.execute<ServiceDayRow[]>(
    "SELECT id, status FROM service_days WHERE service_date = ? FOR UPDATE",
    [serviceDate]
  );
  const day = rows[0];
  return day?.status === "open" ? day : null;
}

async function nextDepartmentNumber(
  connection: PoolConnection,
  serviceDayId: number,
  departmentId: number
): Promise<number> {
  await connection.execute(
    `INSERT INTO queue_counters (service_day_id, department_id, last_number)
     VALUES (?, ?, 0)
     ON DUPLICATE KEY UPDATE last_number = last_number`,
    [serviceDayId, departmentId]
  );
  const [rows] = await connection.execute<CounterRow[]>(
    `SELECT last_number FROM queue_counters
     WHERE service_day_id = ? AND department_id = ? FOR UPDATE`,
    [serviceDayId, departmentId]
  );
  const nextNumber = (rows[0]?.last_number ?? 0) + 1;
  await connection.execute(
    `UPDATE queue_counters SET last_number = ?
     WHERE service_day_id = ? AND department_id = ?`,
    [nextNumber, serviceDayId, departmentId]
  );
  return nextNumber;
}

async function nextStageNumber(
  connection: PoolConnection,
  serviceDayId: number,
  departmentId: number,
  stageId: number
): Promise<number> {
  await connection.execute(
    `INSERT INTO stage_queue_counters
       (service_day_id, department_id, stage_id, last_number)
     VALUES (?, ?, ?, 0)
     ON DUPLICATE KEY UPDATE last_number = last_number`,
    [serviceDayId, departmentId, stageId]
  );
  const [rows] = await connection.execute<CounterRow[]>(
    `SELECT last_number FROM stage_queue_counters
     WHERE service_day_id = ? AND department_id = ? AND stage_id = ? FOR UPDATE`,
    [serviceDayId, departmentId, stageId]
  );
  const nextNumber = (rows[0]?.last_number ?? 0) + 1;
  await connection.execute(
    `UPDATE stage_queue_counters SET last_number = ?
     WHERE service_day_id = ? AND department_id = ? AND stage_id = ?`,
    [nextNumber, serviceDayId, departmentId, stageId]
  );
  return nextNumber;
}

function roleCanOperatePoint(
  roles: string[],
  stageType: "reception" | "doctor",
  pointType: "reception" | "room"
): boolean {
  if (stageType === "doctor" || pointType === "room") {
    return roles.includes("doctor") || roles.includes("staff");
  }
  return roles.includes("staff");
}

// Public endpoint used by the LAN kiosk to list departments that can currently
// issue tickets. Paused departments are intentionally hidden from ticket issuance.
router.get("/public/departments", async (_request, response) => {
  const [rows] = await database.execute<DepartmentRow[]>(
    `SELECT d.id, d.code, d.name, d.is_active, d.is_paused
     FROM departments d
     WHERE d.is_active = 1
       AND EXISTS (
         SELECT 1
         FROM service_stages ss
         JOIN service_points sp
           ON sp.stage_id = ss.id AND sp.department_id = d.id AND sp.is_active = 1
         WHERE ss.department_id = d.id AND ss.is_active = 1
       )
     ORDER BY d.display_order, d.id`
  );
  response.json({
    departments: rows.map((row) => ({ id: row.id, code: row.code, name: row.name, isPaused: Boolean(row.is_paused) }))
  });
});

// Ticket issuance is public because the kiosk is a dedicated LAN device without
// a staff login. The department and active workflow are validated server-side.
router.post("/tickets", async (request, response) => {
  const input = issueTicketSchema.safeParse(request.body);
  if (!input.success) {
    response.status(400).json({
      error: "VALIDATION_ERROR",
      message: "بخش انتخاب‌شده معتبر نیست.",
      details: input.error.flatten()
    });
    return;
  }

  const connection = await database.getConnection();
  try {
    await connection.beginTransaction();

    const [departments] = await connection.execute<DepartmentRow[]>(
      `SELECT id, code, name, is_active, is_paused
       FROM departments WHERE code = ? FOR UPDATE`,
      [input.data.departmentCode]
    );
    const department = departments[0];

    if (!department || !department.is_active) {
      await connection.rollback();
      response.status(404).json({
        error: "DEPARTMENT_NOT_AVAILABLE",
        message: "بخش انتخاب‌شده فعال نیست یا وجود ندارد."
      });
      return;
    }
    if (department.is_paused) {
      await connection.rollback();
      response.status(409).json({
        error: "DEPARTMENT_PAUSED",
        message: "صدور نوبت برای این بخش موقتاً متوقف شده است."
      });
      return;
    }

    const [stages] = await connection.execute<StageRow[]>(
      `SELECT id, code, name FROM service_stages
       WHERE department_id = ? AND is_active = 1
       ORDER BY stage_order, id LIMIT 1`,
      [department.id]
    );
    const firstStage = stages[0];
    if (!firstStage) {
      await connection.rollback();
      response.status(409).json({
        error: "NO_ACTIVE_STAGE",
        message: "برای این بخش مرحله فعال تعریف نشده است."
      });
      return;
    }

    const [points] = await connection.execute<RowDataPacket[]>(
      `SELECT id FROM service_points
       WHERE department_id = ? AND stage_id = ? AND is_active = 1 LIMIT 1`,
      [department.id, firstStage.id]
    );
    if (!points[0]) {
      await connection.rollback();
      response.status(409).json({
        error: "NO_ACTIVE_SERVICE_POINT",
        message: "برای مرحله اول این بخش محل خدمت فعالی وجود ندارد."
      });
      return;
    }

    const serviceDay = await getOpenServiceDay(connection);
    if (!serviceDay) {
      await connection.rollback();
      response.status(409).json({
        error: "SERVICE_DAY_CLOSED",
        message: "روز کاری فعلی بسته شده است و امکان صدور نوبت وجود ندارد."
      });
      return;
    }

    const ticketNumber = await nextDepartmentNumber(
      connection, serviceDay.id, department.id
    );
    const stageTicketNumber = await nextStageNumber(
      connection, serviceDay.id, department.id, firstStage.id
    );

    const [insert] = await connection.execute<ResultSetHeader>(
      `INSERT INTO tickets
         (service_day_id, department_id, ticket_number, stage_ticket_number,
          current_stage_id, status)
       VALUES (?, ?, ?, ?, ?, 'waiting')`,
      [serviceDay.id, department.id, ticketNumber, stageTicketNumber, firstStage.id]
    );

    await connection.execute<ResultSetHeader>(
      `INSERT INTO ticket_events
         (ticket_id, event_type, to_stage_id, metadata)
       VALUES (?, 'issued', ?, ?)`,
      [
        insert.insertId,
        firstStage.id,
        JSON.stringify({
          departmentCode: department.code,
          ticketNumber,
          stageTicketNumber,
          stageCode: firstStage.code
        })
      ]
    );

    await connection.commit();
    publishQueueUpdate("ticket:issued");
    response.status(201).json({
      ticket: {
        id: insert.insertId,
        department: { id: department.id, code: department.code, name: department.name },
        ticketNumber,
        stage: { id: firstStage.id, code: firstStage.code, name: firstStage.name },
        stageTicketNumber,
        status: "waiting",
        issuedAt: new Date().toISOString()
      },
      message: "نوبت با موفقیت صادر شد."
    });
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
});

// Each signed-in operator works only with the service point bound to their session.
// The ticket row lock serializes calls across all points sharing the same stage queue.
router.post(
  "/call-next",
  authenticate,
  requireRoles("staff", "doctor"),
  async (request, response) => {
    const servicePointId = request.auth!.servicePointIds[0];
    if (!servicePointId) {
      response.status(403).json({
        error: "SERVICE_POINT_REQUIRED",
        message: "این عملیات باید از نشست یک محل خدمت انجام شود."
      });
      return;
    }

    const connection = await database.getConnection();
    try {
      await connection.beginTransaction();

      const [points] = await connection.execute<PointWorkflowRow[]>(
        `SELECT sp.id, sp.department_id, sp.stage_id,
                 sp.point_type, ss.stage_type
         FROM service_points sp
         JOIN departments d ON d.id = sp.department_id AND d.is_active = 1
         JOIN service_stages ss ON ss.id = sp.stage_id AND ss.is_active = 1
         WHERE sp.id = ? AND sp.is_active = 1
         FOR UPDATE`,
        [servicePointId]
      );
      const point = points[0];
      if (!point) {
        await connection.rollback();
        response.status(403).json({
          error: "SERVICE_POINT_UNAVAILABLE",
          message: "محل خدمت انتخاب‌شده فعال نیست."
        });
        return;
      }

      if (!roleCanOperatePoint(request.auth!.roles, point.stage_type, point.point_type)) {
        await connection.rollback();
        response.status(403).json({
          error: "ROLE_NOT_ALLOWED_FOR_SERVICE_POINT",
          message: "نقش کاربری شما اجازه فعالیت در این مرحله را ندارد."
        });
        return;
      }

      const serviceDay = await getOpenServiceDay(connection);
      if (!serviceDay) {
        await connection.rollback();
        response.status(409).json({
          error: "SERVICE_DAY_CLOSED",
          message: "روز کاری فعلی بسته شده است."
        });
        return;
      }

      // Release any ticket left in service at this point by a previous clinic day.
      // The unique generated-column index uq_ticket_current_service_point spans
      // every service day, so filtering the active-ticket check to today alone
      // is not sufficient.
      const [staleTickets] = await connection.execute<QueueTicketRow[]>(
        `SELECT t.id, t.ticket_number, t.stage_ticket_number
         FROM tickets t
         JOIN service_days old_day ON old_day.id = t.service_day_id
         WHERE old_day.service_date < ?
           AND t.assigned_service_point_id = ?
           AND t.status = 'in_service'
         FOR UPDATE`,
        [clinicDate(), servicePointId]
      );

      for (const staleTicket of staleTickets) {
        await connection.execute<ResultSetHeader>(
          `INSERT INTO ticket_events
             (ticket_id, event_type, service_point_id, metadata)
           VALUES (?, 'expired', ?, ?)`,
          [
            staleTicket.id,
            servicePointId,
            JSON.stringify({
              reason: "previous_service_day_left_in_service",
              ticketNumber: staleTicket.ticket_number,
              stageTicketNumber: staleTicket.stage_ticket_number
            })
          ]
        );
      }

      if (staleTickets.length > 0) {
        const staleTicketIds = staleTickets.map((ticket) => ticket.id);
        const placeholders = staleTicketIds.map(() => "?").join(", ");
        await connection.execute(
          `UPDATE tickets
           SET status = 'expired',
               completion_outcome = 'unspecified',
               completed_at = COALESCE(completed_at, CURRENT_TIMESTAMP(3)),
               assigned_service_point_id = NULL,
               version = version + 1
           WHERE id IN (${placeholders}) AND status = 'in_service'`,
          staleTicketIds
        );
      }

      const [activeTickets] = await connection.execute<QueueTicketRow[]>(
        `SELECT id, ticket_number, stage_ticket_number
         FROM tickets
         WHERE service_day_id = ? AND assigned_service_point_id = ?
           AND status = 'in_service'
         LIMIT 1 FOR UPDATE`,
        [serviceDay.id, servicePointId]
      );
      if (activeTickets[0]) {
        await connection.rollback();
        response.status(409).json({
          error: "CURRENT_TICKET_MUST_BE_FINISHED",
          message: "ابتدا وضعیت نوبت در حال خدمت را مشخص کنید."
        });
        return;
      }

      const [waitingTickets] = await connection.execute<QueueTicketRow[]>(
        `SELECT id, ticket_number, stage_ticket_number
         FROM tickets
         WHERE service_day_id = ? AND department_id = ?
           AND current_stage_id = ? AND status = 'waiting'
         ORDER BY stage_ticket_number, id
         LIMIT 1 FOR UPDATE`,
        [serviceDay.id, point.department_id, point.stage_id]
      );
      const ticket = waitingTickets[0];

      if (!ticket) {
        await connection.commit();
        response.json({ ticket: null, message: "در حال حاضر نوبت در انتظار وجود ندارد." });
        return;
      }

      await connection.execute(
        `UPDATE tickets
         SET status = 'in_service', assigned_service_point_id = ?,
             first_called_at = COALESCE(first_called_at, CURRENT_TIMESTAMP(3)),
             version = version + 1
         WHERE id = ? AND status = 'waiting'`,
        [servicePointId, ticket.id]
      );

      await connection.execute<ResultSetHeader>(
        `INSERT INTO ticket_events
           (ticket_id, event_type, from_stage_id, service_point_id,
            actor_user_id, metadata)
         VALUES (?, 'called', ?, ?, ?, ?)`,
        [
          ticket.id,
          point.stage_id,
          servicePointId,
          request.auth!.id,
          JSON.stringify({
            ticketNumber: ticket.ticket_number,
            stageTicketNumber: ticket.stage_ticket_number
          })
        ]
      );

      await connection.commit();
      publishQueueUpdate("ticket:called", ticket.id);
      response.json({
        ticket: {
          id: ticket.id,
          ticketNumber: ticket.ticket_number,
          stageTicketNumber: ticket.stage_ticket_number,
          status: "in_service",
          servicePointId
        },
        message: "نوبت بعدی فراخوانی شد."
      });
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }
);

// Repeating a call records an event without creating or changing the ticket.
router.post(
  "/repeat-current",
  authenticate,
  requireRoles("staff", "doctor"),
  async (request, response) => {
    const servicePointId = request.auth!.servicePointIds[0];
    if (!servicePointId) {
      response.status(403).json({
        error: "SERVICE_POINT_REQUIRED",
        message: "این عملیات باید از نشست یک محل خدمت انجام شود."
      });
      return;
    }

    const connection = await database.getConnection();
    try {
      await connection.beginTransaction();

      const [points] = await connection.execute<PointWorkflowRow[]>(
        `SELECT sp.id, sp.department_id, sp.stage_id,
                sp.point_type, ss.stage_type
         FROM service_points sp
         JOIN departments d ON d.id = sp.department_id AND d.is_active = 1
         JOIN service_stages ss ON ss.id = sp.stage_id AND ss.is_active = 1
         WHERE sp.id = ? AND sp.is_active = 1
         FOR UPDATE`,
        [servicePointId]
      );
      const point = points[0];
      if (!point || !roleCanOperatePoint(
        request.auth!.roles, point.stage_type, point.point_type
      )) {
        await connection.rollback();
        response.status(403).json({
          error: "SERVICE_POINT_UNAVAILABLE",
          message: "محل خدمت فعال نیست یا نقش کاربری شما مجاز نیست."
        });
        return;
      }

      const [tickets] = await connection.execute<QueueTicketRow[]>(
        `SELECT id, ticket_number, stage_ticket_number
         FROM tickets
         WHERE assigned_service_point_id = ? AND status = 'in_service'
         LIMIT 1 FOR UPDATE`,
        [servicePointId]
      );
      const ticket = tickets[0];
      if (!ticket) {
        await connection.rollback();
        response.status(409).json({
          error: "NO_CURRENT_TICKET",
          message: "در حال حاضر نوبت فعالی برای تکرار فراخوانی وجود ندارد."
        });
        return;
      }

      await connection.execute<ResultSetHeader>(
        `INSERT INTO ticket_events
           (ticket_id, event_type, from_stage_id, service_point_id,
            actor_user_id, metadata)
         VALUES (?, 'repeated', ?, ?, ?, ?)`,
        [
          ticket.id,
          point.stage_id,
          servicePointId,
          request.auth!.id,
          JSON.stringify({
            ticketNumber: ticket.ticket_number,
            stageTicketNumber: ticket.stage_ticket_number
          })
        ]
      );

      await connection.commit();
      publishQueueUpdate("ticket:repeated", ticket.id);
      response.json({
        ticket: {
          id: ticket.id,
          ticketNumber: ticket.ticket_number,
          stageTicketNumber: ticket.stage_ticket_number,
          status: "in_service",
          servicePointId
        },
        message: "فراخوانی نوبت تکرار شد."
      });
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }
);

export const queueOperationsRouter = router;
