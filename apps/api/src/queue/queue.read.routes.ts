import { Router } from "express";
import type { RowDataPacket } from "mysql2";
import { database } from "../db/pool.js";
import { env } from "../config/env.js";
import { authenticate, requireRoles } from "../auth/auth.middleware.js";

interface ServiceDayRow extends RowDataPacket {
  id: number;
  status: "open" | "closed";
}

interface CurrentTicketRow extends RowDataPacket {
  id: number;
  ticket_number: number;
  stage_ticket_number: number;
  status: "waiting" | "in_service";
  issued_at: Date;
  first_called_at: Date | null;
}

interface ServicePointStateRow extends RowDataPacket {
  service_point_id: number;
  service_point_name: string;
  department_id: number;
  department_code: string;
  department_name: string;
  stage_id: number;
  stage_code: string;
  stage_name: string;
}

interface DisplaySettingsRow extends RowDataPacket {
  show_clock: number;
  show_waiting_queues: number;
  voice_announcements_enabled: number;
  voice_volume: number | string;
}

interface DisplayRow extends RowDataPacket {
  department_id: number;
  department_code: string;
  department_name: string;
  stage_id: number;
  stage_code: string;
  stage_name: string;
  service_point_id: number;
  service_point_name: string;
  ticket_id: number | null;
  stage_ticket_number: number | null;
  waiting_count: number;
}

const router = Router();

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

async function findCurrentServiceDay(): Promise<ServiceDayRow | null> {
  const [rows] = await database.execute<ServiceDayRow[]>(
    "SELECT id, status FROM service_days WHERE service_date = ?",
    [clinicDate()]
  );
  return rows[0] ?? null;
}

router.get(
  "/my-state",
  authenticate,
  requireRoles("staff", "doctor"),
  async (request, response) => {
    const servicePointId = request.auth!.servicePointIds[0];
    if (!servicePointId) {
      response.status(403).json({
        error: "SERVICE_POINT_REQUIRED",
        message: "این نشست به محل خدمت مشخصی متصل نیست."
      });
      return;
    }

    const [points] = await database.execute<ServicePointStateRow[]>(
      `SELECT sp.id AS service_point_id, sp.name AS service_point_name,
              d.id AS department_id, d.code AS department_code,
              d.name AS department_name,
              ss.id AS stage_id, ss.code AS stage_code, ss.name AS stage_name
       FROM service_points sp
       JOIN departments d ON d.id = sp.department_id AND d.is_active = 1
       JOIN service_stages ss ON ss.id = sp.stage_id AND ss.is_active = 1
       WHERE sp.id = ? AND sp.is_active = 1`,
      [servicePointId]
    );
    const point = points[0];
    if (!point) {
      response.status(403).json({
        error: "SERVICE_POINT_UNAVAILABLE",
        message: "محل خدمت انتخاب‌شده فعال نیست."
      });
      return;
    }

    const serviceDay = await findCurrentServiceDay();
    if (!serviceDay || serviceDay.status !== "open") {
      response.json({
        servicePoint: {
          id: point.service_point_id,
          name: point.service_point_name,
          department: { id: point.department_id, code: point.department_code, name: point.department_name },
          stage: { id: point.stage_id, code: point.stage_code, name: point.stage_name }
        },
        serviceDay: serviceDay ? { id: serviceDay.id, status: serviceDay.status } : null,
        currentTicket: null,
        waitingCount: 0,
        nextTickets: []
      });
      return;
    }

    const [currentRows] = await database.execute<CurrentTicketRow[]>(
      `SELECT id, ticket_number, stage_ticket_number, status, issued_at, first_called_at
       FROM tickets
       WHERE service_day_id = ? AND assigned_service_point_id = ?
         AND status = 'in_service'
       LIMIT 1`,
      [serviceDay.id, servicePointId]
    );
    const [waitingCountRows] = await database.execute<RowDataPacket[]>(
      `SELECT COUNT(*) AS waiting_count
       FROM tickets
       WHERE service_day_id = ? AND department_id = ?
         AND current_stage_id = ? AND status = 'waiting'`,
      [serviceDay.id, point.department_id, point.stage_id]
    );
    const [nextTickets] = await database.execute<CurrentTicketRow[]>(
      `SELECT id, ticket_number, stage_ticket_number, status, issued_at, first_called_at
       FROM tickets
       WHERE service_day_id = ? AND department_id = ?
         AND current_stage_id = ? AND status = 'waiting'
       ORDER BY stage_ticket_number, id
       LIMIT 5`,
      [serviceDay.id, point.department_id, point.stage_id]
    );

    const current = currentRows[0] ?? null;
    response.json({
      servicePoint: {
        id: point.service_point_id,
        name: point.service_point_name,
        department: { id: point.department_id, code: point.department_code, name: point.department_name },
        stage: { id: point.stage_id, code: point.stage_code, name: point.stage_name }
      },
      serviceDay: { id: serviceDay.id, status: serviceDay.status },
      currentTicket: current ? {
        id: current.id,
        ticketNumber: current.ticket_number,
        stageTicketNumber: current.stage_ticket_number,
        status: current.status,
        issuedAt: current.issued_at,
        firstCalledAt: current.first_called_at
      } : null,
      waitingCount: Number(waitingCountRows[0]?.waiting_count ?? 0),
      nextTickets: nextTickets.map((ticket) => ({
        id: ticket.id,
        ticketNumber: ticket.ticket_number,
        stageTicketNumber: ticket.stage_ticket_number
      }))
    });
  }
);

// Public snapshot for the clinic hall display. Queue cards are grouped dynamically;
 // active calls retain the exact service-point destination for voice announcements.
router.get("/public/display", async (_request, response) => {
  const [settingsRows] = await database.execute<DisplaySettingsRow[]>(
    "SELECT show_clock, show_waiting_queues, voice_announcements_enabled, voice_volume FROM display_settings WHERE id = 1"
  );
  const settingsRow = settingsRows[0];
  const settings = settingsRow ? {
    showClock: Boolean(settingsRow.show_clock),
    showWaitingQueues: Boolean(settingsRow.show_waiting_queues),
    voiceAnnouncementsEnabled: true,
    voiceVolume: Number(settingsRow.voice_volume)
  } : { showClock: true, showWaitingQueues: true, voiceAnnouncementsEnabled: true, voiceVolume: 0.8 };

  const serviceDay = await findCurrentServiceDay();
  if (!serviceDay || serviceDay.status !== "open") {
    response.json({ serviceDay: null, calls: [], queues: [], settings });
    return;
  }

  const [callRows] = await database.execute<DisplayRow[]>(
    `SELECT d.id AS department_id, d.code AS department_code,
            d.name AS department_name,
            ss.id AS stage_id, ss.code AS stage_code, ss.name AS stage_name,
            sp.id AS service_point_id, sp.name AS service_point_name,
            t.id AS ticket_id, t.stage_ticket_number
     FROM service_points sp
     JOIN departments d ON d.id = sp.department_id AND d.is_active = 1
     JOIN service_stages ss ON ss.id = sp.stage_id AND ss.is_active = 1
     JOIN display_groups dg ON dg.id = ss.display_group_id AND dg.is_active = 1
     LEFT JOIN tickets t
       ON t.assigned_service_point_id = sp.id
       AND t.status = 'in_service'
       AND t.service_day_id = ?
     WHERE sp.is_active = 1
     ORDER BY dg.display_order, d.display_order, ss.stage_order, sp.display_order, sp.id`,
    [serviceDay.id]
  );

  const calls = callRows.filter((row) => row.ticket_id !== null).map((row) => ({
    ticketId: row.ticket_id,
    department: { id: row.department_id, code: row.department_code, name: row.department_name },
    stage: { id: row.stage_id, code: row.stage_code, name: row.stage_name },
    servicePoint: { id: row.service_point_id, name: row.service_point_name },
    stageTicketNumber: row.stage_ticket_number
  }));

  const [queueRows] = await database.execute<RowDataPacket[]>(
    `SELECT dg.id AS group_id, dg.name AS group_name, dg.display_order,
            COUNT(DISTINCT t.id) AS waiting_count
     FROM display_groups dg
     JOIN service_stages ss ON ss.display_group_id = dg.id AND ss.is_active = 1
     JOIN departments d ON d.id = ss.department_id AND d.is_active = 1
     JOIN service_points sp ON sp.stage_id = ss.id AND sp.is_active = 1
     LEFT JOIN tickets t
       ON t.service_day_id = ? AND t.department_id = d.id
       AND t.current_stage_id = ss.id AND t.status = 'waiting'
     WHERE dg.is_active = 1
     GROUP BY dg.id, dg.name, dg.display_order
     ORDER BY dg.display_order, dg.id`,
    [serviceDay.id]
  );

  const [nextRows] = await database.execute<RowDataPacket[]>(
    `SELECT queued.group_id, queued.stage_ticket_number,
            queued.department_name, queued.stage_name
     FROM (
       SELECT dg.id AS group_id, t.stage_ticket_number,
              d.name AS department_name, ss.name AS stage_name,
              dg.display_order, d.display_order AS department_order, ss.stage_order,
              ROW_NUMBER() OVER (
                PARTITION BY dg.id
                ORDER BY d.display_order, ss.stage_order, t.stage_ticket_number, t.id
              ) AS group_position
       FROM tickets t
       JOIN departments d ON d.id = t.department_id AND d.is_active = 1
       JOIN service_stages ss ON ss.id = t.current_stage_id AND ss.is_active = 1
       JOIN display_groups dg ON dg.id = ss.display_group_id AND dg.is_active = 1
       WHERE t.service_day_id = ? AND t.status = 'waiting'
         AND EXISTS (SELECT 1 FROM service_points sp WHERE sp.stage_id = ss.id AND sp.is_active = 1)
     ) queued
     WHERE queued.group_position <= 8
     ORDER BY queued.display_order, queued.department_order, queued.stage_order, queued.stage_ticket_number`,
    [serviceDay.id]
  );

  const nextByGroup = new Map<number, Array<{ stageTicketNumber: number; departmentName: string; stageName: string }>>();
  for (const row of nextRows) {
    const list = nextByGroup.get(Number(row.group_id)) ?? [];
    if (list.length < 8) list.push({
      stageTicketNumber: Number(row.stage_ticket_number),
      departmentName: String(row.department_name),
      stageName: String(row.stage_name)
    });
    nextByGroup.set(Number(row.group_id), list);
  }
  const queues = queueRows.map((row) => ({
    group: { id: Number(row.group_id), name: String(row.group_name) },
    waitingCount: Number(row.waiting_count),
    nextNumbers: nextByGroup.get(Number(row.group_id)) ?? []
  }));

  response.json({
    serviceDay: { id: serviceDay.id, status: serviceDay.status },
    calls,
    queues,
    settings,
    updatedAt: new Date().toISOString()
  });
});

export const queueReadRouter = router;
