import type { ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { env } from "../config/env.js";
import { database } from "../db/pool.js";

interface ServiceDayCandidate extends RowDataPacket {
  id: number;
}

interface ServiceDayRow extends RowDataPacket {
  id: number;
  service_date: string;
  status: "open" | "closed";
}

interface ExpiringTicketRow extends RowDataPacket {
  id: number;
  ticket_number: number;
  stage_ticket_number: number;
  current_stage_id: number;
  assigned_service_point_id: number | null;
}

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

async function closePreviousServiceDay(serviceDayId: number, currentDate: string): Promise<{
  expiredTickets: number;
  expiredAnnouncements: number;
  closed: boolean;
}> {
  const connection = await database.getConnection();
  try {
    await connection.beginTransaction();

    const [dayRows] = await connection.execute<ServiceDayRow[]>(
      `SELECT id, DATE_FORMAT(service_date, '%Y-%m-%d') AS service_date, status
       FROM service_days
       WHERE id = ?
       FOR UPDATE`,
      [serviceDayId]
    );
    const day = dayRows[0];

    if (!day || day.service_date >= currentDate) {
      await connection.rollback();
      return { expiredTickets: 0, expiredAnnouncements: 0, closed: false };
    }

    const [tickets] = await connection.execute<ExpiringTicketRow[]>(
      `SELECT id, ticket_number, stage_ticket_number,
              current_stage_id, assigned_service_point_id
       FROM tickets
       WHERE service_day_id = ?
         AND status IN ('waiting', 'in_service')
       FOR UPDATE`,
      [serviceDayId]
    );

    for (const ticket of tickets) {
      await connection.execute<ResultSetHeader>(
        `INSERT INTO ticket_events
           (ticket_id, event_type, from_stage_id, service_point_id, metadata)
         VALUES (?, 'expired', ?, ?, ?)`,
        [
          ticket.id,
          ticket.current_stage_id,
          ticket.assigned_service_point_id,
          JSON.stringify({
            reason: "service_day_closed",
            serviceDate: day.service_date,
            ticketNumber: ticket.ticket_number,
            stageTicketNumber: ticket.stage_ticket_number
          })
        ]
      );
    }

    if (tickets.length > 0) {
      await connection.execute<ResultSetHeader>(
        `UPDATE tickets
         SET status = 'expired',
             completion_outcome = 'unspecified',
             completed_at = COALESCE(completed_at, CURRENT_TIMESTAMP(3)),
             assigned_service_point_id = NULL,
             version = version + 1
         WHERE service_day_id = ?
           AND status IN ('waiting', 'in_service')`,
        [serviceDayId]
      );
    }

    const [announcementResult] = await connection.execute<ResultSetHeader>(
      `UPDATE announcements a
       JOIN tickets t ON t.id = a.ticket_id
       SET a.status = 'expired',
           a.acknowledged_at = COALESCE(a.acknowledged_at, CURRENT_TIMESTAMP(3)),
           a.claimed_by = NULL,
           a.claim_token = NULL,
           a.claimed_at = NULL
       WHERE t.service_day_id = ?
         AND a.status IN ('pending', 'claimed')`,
      [serviceDayId]
    );

    const [dayResult] = await connection.execute<ResultSetHeader>(
      `UPDATE service_days
       SET status = 'closed',
           closed_at = COALESCE(closed_at, CURRENT_TIMESTAMP(3))
       WHERE id = ? AND status = 'open'`,
      [serviceDayId]
    );

    await connection.commit();
    return {
      expiredTickets: tickets.length,
      expiredAnnouncements: announcementResult.affectedRows,
      closed: dayResult.affectedRows > 0
    };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

let lifecycleRunInProgress = false;

async function runDailyServiceDayLifecycle(): Promise<void> {
  if (lifecycleRunInProgress) return;
  lifecycleRunInProgress = true;

  try {
    const currentDate = clinicDate();

    // Create today's service-day record in advance. Counters remain independent
    // because they are keyed by this new service_day_id.
    await database.execute(
      `INSERT INTO service_days (service_date, timezone, status)
       VALUES (?, ?, 'open')
       ON DUPLICATE KEY UPDATE id = id`,
      [currentDate, env.CLINIC_TIMEZONE]
    );

    const [days] = await database.execute<ServiceDayCandidate[]>(
      `SELECT sd.id
       FROM service_days sd
       WHERE sd.service_date < ?
         AND (
           sd.status = 'open'
           OR EXISTS (
             SELECT 1 FROM tickets t
             WHERE t.service_day_id = sd.id
               AND t.status IN ('waiting', 'in_service')
           )
           OR EXISTS (
             SELECT 1
             FROM announcements a
             JOIN tickets t ON t.id = a.ticket_id
             WHERE t.service_day_id = sd.id
               AND a.status IN ('pending', 'claimed')
           )
         )
       ORDER BY sd.service_date ASC, sd.id ASC`,
      [currentDate]
    );

    let totalExpiredTickets = 0;
    let totalExpiredAnnouncements = 0;
    let totalClosedDays = 0;

    for (const day of days) {
      const result = await closePreviousServiceDay(day.id, currentDate);
      totalExpiredTickets += result.expiredTickets;
      totalExpiredAnnouncements += result.expiredAnnouncements;
      if (result.closed) totalClosedDays += 1;
    }

    if (totalClosedDays || totalExpiredTickets || totalExpiredAnnouncements) {
      console.log(
        `Daily rollover ${currentDate}: closed ${totalClosedDays} day(s), ` +
        `expired ${totalExpiredTickets} ticket(s), ` +
        `expired ${totalExpiredAnnouncements} announcement(s).`
      );
    }
  } catch (error) {
    console.error("Daily service-day rollover failed; it will retry automatically.", error);
  } finally {
    lifecycleRunInProgress = false;
  }
}

export function startDailyServiceDayLifecycle(): () => void {
  void runDailyServiceDayLifecycle();
  const interval = setInterval(() => {
    void runDailyServiceDayLifecycle();
  }, 30_000);

  console.log(
    `Daily service-day lifecycle started (timezone: ${env.CLINIC_TIMEZONE}; interval: 30s).`
  );

  return () => clearInterval(interval);
}
