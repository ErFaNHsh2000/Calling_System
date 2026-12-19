import { Router } from "express";
import { z } from "zod";
import type { ResultSetHeader, RowDataPacket } from "mysql2";
import { database } from "../db/pool.js";
import { authenticate, requireRoles } from "../auth/auth.middleware.js";
import { publishQueueUpdate } from "../realtime/queue-events.js";

interface TicketRow extends RowDataPacket {
  id: number;
  service_day_id: number;
  department_id: number;
  ticket_number: number;
  current_stage_id: number;
  stage_ticket_number: number;
  status: "waiting" | "in_service" | "completed" | "cancelled" | "expired";
  assigned_service_point_id: number | null;
}

interface StageRow extends RowDataPacket {
  id: number;
  department_id: number;
  name: string;
  code: string;
  stage_order: number;
}

interface WorkflowRow extends RowDataPacket {
  department_code: string;
  stage_code: string;
}

interface CounterRow extends RowDataPacket {
  last_number: number;
}

const router = Router();

const outcomeSchema = z.object({
  outcome: z.enum(["refer", "no_show", "served"])
}).strict();

function parseId(value: string): number | null {
  if (!/^\d+$/.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

router.post(
  "/tickets/:ticketId/stage-outcome",
  authenticate,
  requireRoles("staff", "doctor"),
  async (request, response) => {
    const rawTicketId = request.params.ticketId;
    const ticketId = parseId(typeof rawTicketId === "string" ? rawTicketId : "");
    if (!ticketId) {
      response.status(400).json({
        error: "INVALID_TICKET_ID",
        message: "شناسه نوبت معتبر نیست."
      });
      return;
    }

    const input = outcomeSchema.safeParse(request.body);
    if (!input.success) {
      response.status(400).json({
        error: "VALIDATION_ERROR",
        message: "نتیجه مرحله معتبر نیست.",
        details: input.error.flatten()
      });
      return;
    }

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

      const [tickets] = await connection.execute<TicketRow[]>(
        `SELECT id, service_day_id, department_id, ticket_number,
                current_stage_id, stage_ticket_number, status,
                assigned_service_point_id
         FROM tickets
         WHERE id = ?
         FOR UPDATE`,
        [ticketId]
      );
      const ticket = tickets[0];

      if (!ticket) {
        await connection.rollback();
        response.status(404).json({
          error: "TICKET_NOT_FOUND",
          message: "نوبت موردنظر پیدا نشد."
        });
        return;
      }

      if (
        ticket.status !== "in_service"
        || ticket.assigned_service_point_id !== servicePointId
      ) {
        await connection.rollback();
        response.status(409).json({
          error: "TICKET_NOT_ACTIVE_AT_THIS_POINT",
          message: "این نوبت در حال حاضر در محل خدمت انتخاب‌شده فعال نیست."
        });
        return;
      }

      const [currentPoints] = await connection.execute<RowDataPacket[]>(
        "SELECT id, point_type FROM service_points WHERE id = ? AND stage_id = ? AND department_id = ? AND is_active = 1",
        [servicePointId, ticket.current_stage_id, ticket.department_id]
      );
      if (!currentPoints[0]) {
        await connection.rollback();
        response.status(409).json({
          error: "SERVICE_POINT_STAGE_MISMATCH",
          message: "محل خدمت با مرحله فعلی نوبت مطابقت ندارد."
        });
        return;
      }

      const [workflowRows] = await connection.execute<WorkflowRow[]>(
        `SELECT d.code AS department_code, ss.code AS stage_code
         FROM departments d
         JOIN service_stages ss ON ss.department_id = d.id
         WHERE d.id = ? AND ss.id = ?`,
        [ticket.department_id, ticket.current_stage_id]
      );
      const workflow = workflowRows[0];

      if (!workflow) {
        await connection.rollback();
        response.status(409).json({
          error: "WORKFLOW_NOT_FOUND",
          message: "تعریف بخش یا مرحله فعلی نوبت پیدا نشد."
        });
        return;
      }

      const isStaff = request.auth!.roles.includes("staff");
      const isDoctor = request.auth!.roles.includes("doctor");
      const isDoctorStage =
        workflow.department_code === "general-practice" && workflow.stage_code === "doctor";
      const isReceptionPoint = currentPoints[0]?.point_type === "reception";
      const [referralStages] = await connection.execute<StageRow[]>(
        `SELECT ss.id, ss.department_id, ss.name, ss.stage_order
         FROM service_stages ss
         WHERE ss.department_id = ? AND ss.is_active = 1
           AND ss.stage_order > (
             SELECT stage_order FROM service_stages WHERE id = ?
           )
           AND EXISTS (
             SELECT 1 FROM service_points sp
             WHERE sp.department_id = ss.department_id
               AND sp.stage_id = ss.id
               AND sp.point_type = 'room'
               AND sp.is_active = 1
           )
         ORDER BY ss.stage_order, ss.id
         LIMIT 1`,
        [ticket.department_id, ticket.current_stage_id]
      );
      const referralStage = referralStages[0] ?? null;
      const hasReferralDestination = Boolean(referralStage);

      const allowedOutcomes = isReceptionPoint && isStaff
        ? hasReferralDestination ? ["refer", "no_show"] : ["served"]
        : isDoctorStage && isDoctor
          ? ["served", "no_show"]
          : [];

      if (!allowedOutcomes.includes(input.data.outcome)) {
        await connection.rollback();
        response.status(403).json({
          error: "OUTCOME_NOT_ALLOWED_FOR_STAGE",
          message: "این نتیجه برای نقش کاربری یا مرحله فعلی مجاز نیست."
        });
        return;
      }

      if (input.data.outcome === "refer") {
        const nextStage = referralStage;

        if (!nextStage) {
          await connection.rollback();
          response.status(409).json({
            error: "NO_NEXT_STAGE",
            message: "برای این مرحله، مرحله فعال بعدی تعریف نشده است."
          });
          return;
        }

        const [activePoints] = await connection.execute<RowDataPacket[]>(
          "SELECT id FROM service_points WHERE department_id = ? AND stage_id = ? AND is_active = 1 LIMIT 1",
          [ticket.department_id, nextStage.id]
        );
        if (!activePoints[0]) {
          await connection.rollback();
          response.status(409).json({
            error: "NEXT_STAGE_HAS_NO_ACTIVE_SERVICE_POINT",
            message: "مرحله بعدی محل خدمت فعال ندارد و امکان ارجاع نوبت وجود ندارد."
          });
          return;
        }

        await connection.execute(
          `INSERT INTO stage_queue_counters
             (service_day_id, department_id, stage_id, last_number)
           VALUES (?, ?, ?, 0)
           ON DUPLICATE KEY UPDATE last_number = last_number`,
          [ticket.service_day_id, ticket.department_id, nextStage.id]
        );

        const [counters] = await connection.execute<CounterRow[]>(
          `SELECT last_number
           FROM stage_queue_counters
           WHERE service_day_id = ? AND department_id = ? AND stage_id = ?
           FOR UPDATE`,
          [ticket.service_day_id, ticket.department_id, nextStage.id]
        );
        const nextNumber = (counters[0]?.last_number ?? 0) + 1;

        await connection.execute(
          `UPDATE stage_queue_counters
           SET last_number = ?
           WHERE service_day_id = ? AND department_id = ? AND stage_id = ?`,
          [nextNumber, ticket.service_day_id, ticket.department_id, nextStage.id]
        );

        await connection.execute(
          `UPDATE tickets
           SET current_stage_id = ?, stage_ticket_number = ?,
               status = 'waiting', assigned_service_point_id = NULL,
               completed_at = NULL, completion_outcome = NULL,
               version = version + 1
           WHERE id = ?`,
          [nextStage.id, nextNumber, ticket.id]
        );

        await connection.execute<ResultSetHeader>(
          `INSERT INTO ticket_events
             (ticket_id, event_type, from_stage_id, to_stage_id,
              service_point_id, actor_user_id, metadata)
           VALUES (?, 'stage_referred', ?, ?, ?, ?, ?)`,
          [
            ticket.id,
            ticket.current_stage_id,
            nextStage.id,
            servicePointId,
            request.auth!.id,
            JSON.stringify({
              outcome: "referred",
              originalTicketNumber: ticket.ticket_number,
              fromStageNumber: ticket.stage_ticket_number,
              toStageNumber: nextNumber
            })
          ]
        );

        await connection.commit();
        publishQueueUpdate("ticket:referred");
        response.json({
          ticket: {
            id: ticket.id,
            originalTicketNumber: ticket.ticket_number,
            stageId: nextStage.id,
            stageName: nextStage.name,
            stageTicketNumber: nextNumber,
            status: "waiting"
          },
          message: "نوبت به صف مرحله بعد ارجاع شد."
        });
        return;
      }

      const isNoShow = input.data.outcome === "no_show";
      const nextStatus = "completed";
      const eventType = isNoShow ? "no_show" : "completed";
      const completionOutcome = isNoShow ? "no_show" : "served";

      await connection.execute(
        `UPDATE tickets
         SET status = ?, assigned_service_point_id = NULL,
             completed_at = CURRENT_TIMESTAMP(3),
             completion_outcome = ?, version = version + 1
         WHERE id = ?`,
        [nextStatus, completionOutcome, ticket.id]
      );

      await connection.execute<ResultSetHeader>(
        `INSERT INTO ticket_events
           (ticket_id, event_type, from_stage_id, service_point_id,
            actor_user_id, metadata)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          ticket.id,
          eventType,
          ticket.current_stage_id,
          servicePointId,
          request.auth!.id,
          JSON.stringify({
            outcome: input.data.outcome,
            originalTicketNumber: ticket.ticket_number,
            stageTicketNumber: ticket.stage_ticket_number
          })
        ]
      );

      await connection.commit();
      publishQueueUpdate(isNoShow ? "ticket:no-show" : "ticket:completed");
      response.json({
        ticket: {
          id: ticket.id,
          originalTicketNumber: ticket.ticket_number,
          stageId: ticket.current_stage_id,
          stageTicketNumber: ticket.stage_ticket_number,
          status: nextStatus,
          completionOutcome
        },
        message: isNoShow
          ? "عدم مراجعه ثبت شد؛ نوبت مختومه شد."
          : "انجام خدمت ثبت شد؛ نوبت مختومه شد."
      });
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }
);

export const queueRouter = router;
