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
  point_type: "reception" | "room";
  department_id: number;
  department_code: string;
  department_name: string;
  stage_id: number;
  stage_code: string;
  stage_name: string;
  stage_type: "reception" | "doctor";
  is_paused: number;
  has_referral_destination: number;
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
      `SELECT sp.id AS service_point_id, sp.name AS service_point_name, sp.point_type, d.is_paused,
              d.id AS department_id, d.code AS department_code,
              d.name AS department_name,
              ss.id AS stage_id, ss.code AS stage_code, ss.name AS stage_name, ss.stage_type,
              EXISTS (
                SELECT 1
                FROM service_stages next_stage
                JOIN service_points next_point
                  ON next_point.department_id = next_stage.department_id
                 AND next_point.stage_id = next_stage.id
                 AND next_point.is_active = 1
                 AND next_point.point_type = 'room'
                WHERE next_stage.department_id = d.id
                  AND next_stage.stage_type = 'doctor'
                  AND next_stage.is_active = 1
                  AND next_stage.stage_order > ss.stage_order
              ) AS has_referral_destination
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
          pointType: point.point_type,
          isPaused: Boolean(point.is_paused),
          department: { id: point.department_id, code: point.department_code, name: point.department_name },
          stage: { id: point.stage_id, code: point.stage_code, name: point.stage_name, stageType: point.stage_type }
        },
        hasReferralDestination: Boolean(point.has_referral_destination),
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
        pointType: point.point_type,
        isPaused: Boolean(point.is_paused),
        department: { id: point.department_id, code: point.department_code, name: point.department_name },
        stage: { id: point.stage_id, code: point.stage_code, name: point.stage_name }
      },
      hasReferralDestination: Boolean(point.has_referral_destination),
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
            latest.stage_ticket_number AS last_called_number
     FROM display_groups dg
     LEFT JOIN (
       SELECT recent.group_id, recent.stage_ticket_number
       FROM (
         SELECT ss.display_group_id AS group_id, t.stage_ticket_number,
                ROW_NUMBER() OVER (
                  PARTITION BY ss.display_group_id
                  ORDER BY e.created_at DESC, e.id DESC
                ) AS group_position
         FROM ticket_events e
         JOIN tickets t ON t.id = e.ticket_id
         JOIN service_stages ss ON ss.id = e.from_stage_id AND ss.is_active = 1
         JOIN display_groups active_group ON active_group.id = ss.display_group_id AND active_group.is_active = 1
         JOIN departments d ON d.id = ss.department_id AND d.is_active = 1
         JOIN service_points sp ON sp.id = e.service_point_id AND sp.is_active = 1
         WHERE t.service_day_id = ? AND e.event_type IN ('called', 'repeated')
       ) recent
       WHERE recent.group_position = 1
     ) latest ON latest.group_id = dg.id
     WHERE dg.is_active = 1
       AND EXISTS (
         SELECT 1
         FROM service_stages ss
         JOIN departments d ON d.id = ss.department_id AND d.is_active = 1
         JOIN service_points sp ON sp.stage_id = ss.id AND sp.is_active = 1
         WHERE ss.display_group_id = dg.id AND ss.is_active = 1
       )
     ORDER BY dg.display_order, dg.id`,
    [serviceDay.id]
  );

  const queues = queueRows.map((row) => ({
    group: { id: Number(row.group_id), name: String(row.group_name) },
    lastCalledNumber: row.last_called_number === null ? null : Number(row.last_called_number)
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
