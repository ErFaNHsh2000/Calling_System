import { randomUUID } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import type { ResultSetHeader, RowDataPacket } from "mysql2";
import { database } from "../db/pool.js";
import { authenticate, requireRoles } from "../auth/auth.middleware.js";
import { publishQueueUpdate } from "../realtime/queue-events.js";
import { ensureDestinationAudio } from "../voice/voice-assets.js";

interface DepartmentRow extends RowDataPacket {
  id: number; code: string; name: string; description: string | null;
  is_active: number; is_paused: number; display_order: number;
}
interface StageRow extends RowDataPacket {
  id: number; department_id: number; code: string; name: string; stage_type: 'reception' | 'doctor';
  stage_order: number; is_active: number; display_group_id: number | null;
}
interface PointRow extends RowDataPacket {
  id: number; department_id: number; stage_id: number; code: string;
  name: string; point_type: "reception" | "room";
  is_active: number; display_order: number;
}

const router = Router();
router.use(authenticate, requireRoles("admin"));

const codeSchema = z.string().trim().min(2).max(50).regex(/^[a-z0-9][a-z0-9-]*$/);
const generatedCode = (prefix: string) => `${prefix}-${randomUUID()}`;
const stageSchema = z.object({
  code: codeSchema.optional(),
  name: z.string().trim().min(1).max(150),
  stageType: z.enum(['reception', 'doctor']).default('reception'),
  stageOrder: z.number().int().min(1).max(2).optional()
}).strict();
const createDepartmentSchema = z.object({
  code: codeSchema.optional(),
  name: z.string().trim().min(1).max(150),
  description: z.string().trim().max(500).nullable().optional(),
  displayOrder: z.number().int().min(0).max(10000).default(0),
  stages: z.array(stageSchema).min(1).max(2)
}).strict().refine((value) =>
  new Set(value.stages.map((stage) => stage.stageType)).size === value.stages.length && value.stages.some((stage) => stage.stageType === 'reception') && value.stages.every((stage) => stage.stageOrder === undefined || stage.stageOrder === (stage.stageType === 'reception' ? 1 : 2)) && new Set(value.stages.map((stage) => stage.stageOrder).filter((order) => order !== undefined)).size === value.stages.filter((stage) => stage.stageOrder !== undefined).length,
  { message: "Stage codes and stage orders must be unique within a department." }
);
const updateDepartmentSchema = z.object({
  name: z.string().trim().min(1).max(150).optional(),
  description: z.string().trim().max(500).nullable().optional(),
  isActive: z.boolean().optional(),
  isPaused: z.boolean().optional(),
  displayOrder: z.number().int().min(0).max(10000).optional()
}).strict().refine((value) => Object.keys(value).length > 0);
const createPointSchema = z.object({
  stageId: z.number().int().positive(),
  code: codeSchema.optional(),
  name: z.string().trim().min(1).max(150),
  displayOrder: z.number().int().min(0).max(10000).default(0)
}).strict();
const updatePointSchema = z.object({
  code: codeSchema.optional(),
  name: z.string().trim().min(1).max(150).optional(),
  isActive: z.boolean().optional(),
  displayOrder: z.number().int().min(0).max(10000).optional()
}).strict().refine((value) => Object.keys(value).length > 0);

function parseId(value: string): number | null {
  if (!/^\d+$/.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}
function duplicate(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error
    && (error as { code?: string }).code === "ER_DUP_ENTRY";
}
function dbError(error: unknown, response: import("express").Response): boolean {
  if (duplicate(error)) {
    response.status(409).json({ error: "DUPLICATE_CODE", message: "این کد قبلاً در همین بخش ثبت شده است." });
    return true;
  }
  return false;
}

router.get("/", async (_request, response) => {
  const [departments] = await database.execute<DepartmentRow[]>(
    "SELECT id, code, name, description, is_active, is_paused, display_order FROM departments ORDER BY display_order, id"
  );
  const [stages] = await database.execute<StageRow[]>(
    "SELECT id, department_id, code, name, stage_type, stage_order, is_active, display_group_id FROM service_stages ORDER BY department_id, stage_order"
  );
  const [points] = await database.execute<PointRow[]>(
    "SELECT id, department_id, stage_id, code, name, point_type, is_active, display_order FROM service_points ORDER BY department_id, display_order, id"
  );
  const stagesByDepartment = new Map<number, Array<{
    id: number; code: string; name: string; stageType: 'reception' | 'doctor'; stageOrder: number;
    isActive: boolean; displayGroupId: number | null; servicePoints: Array<{
      id: number; code: string; name: string; pointType: string;
      isActive: boolean; displayOrder: number;
    }>;
  }>>();
  for (const stage of stages) {
    const list = stagesByDepartment.get(stage.department_id) ?? [];
    list.push({
      id: stage.id, code: stage.code, name: stage.name, stageType: stage.stage_type,
      stageOrder: stage.stage_order, isActive: Boolean(stage.is_active), displayGroupId: stage.display_group_id, servicePoints: []
    });
    stagesByDepartment.set(stage.department_id, list);
  }
  const stageMap = new Map<number, { servicePoints: Array<{
    id: number; code: string; name: string; pointType: string;
    isActive: boolean; displayOrder: number;
  }> }>();
  for (const list of stagesByDepartment.values()) for (const stage of list) stageMap.set(stage.id, stage);
  for (const point of points) {
    const stage = stageMap.get(point.stage_id);
    stage?.servicePoints.push({
      id: point.id, code: point.code, name: point.name,
      pointType: point.point_type, isActive: Boolean(point.is_active),
      displayOrder: point.display_order
    });
  }
  response.json({
    departments: departments.map((department) => ({
      id: department.id, code: department.code, name: department.name,
      description: department.description, isActive: Boolean(department.is_active),
      isPaused: Boolean(department.is_paused), displayOrder: department.display_order,
      stages: stagesByDepartment.get(department.id) ?? []
    }))
  });
});

router.post("/", async (request, response) => {
  const input = createDepartmentSchema.safeParse(request.body);
  if (!input.success) {
    response.status(400).json({ error: "VALIDATION_ERROR", details: input.error.flatten() });
    return;
  }
  const connection = await database.getConnection();
  try {
    await connection.beginTransaction();
    const [insert] = await connection.execute<ResultSetHeader>(
      "INSERT INTO departments (code, name, description, display_order) VALUES (?, ?, ?, ?)",
      [input.data.code ?? generatedCode("department"), input.data.name, input.data.description ?? null, input.data.displayOrder]
    );
    const departmentId = insert.insertId;
    const [displayGroupInsert] = await connection.execute<ResultSetHeader>(
      "INSERT INTO display_groups (code, name, display_order) VALUES (?, ?, ?)",
      [generatedCode("display"), input.data.name, input.data.displayOrder]
    );
    const displayGroupId = displayGroupInsert.insertId;
    for (const stage of input.data.stages) {
      await connection.execute(
        "INSERT INTO service_stages (department_id, code, name, stage_type, stage_order, display_group_id) VALUES (?, ?, ?, ?, ?, ?)",
        [departmentId, stage.code ?? generatedCode("stage"), stage.name, stage.stageType, stage.stageOrder ?? (stage.stageType === 'reception' ? 1 : 2), displayGroupId]
      );
    }
    await connection.execute(
      "INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, metadata) VALUES (?, 'department_created', 'department', ?, ?)",
      [request.auth!.id, departmentId, JSON.stringify(input.data)]
    );
    await connection.commit();
    response.status(201).json({ department: { id: departmentId, code: input.data.code, name: input.data.name } });
  } catch (error) {
    await connection.rollback();
    if (dbError(error, response)) return;
    throw error;
  } finally {
    connection.release();
  }
});

router.patch("/:departmentId", async (request, response) => {
  const departmentId = parseId(request.params.departmentId ?? "");
  if (!departmentId) {
    response.status(400).json({ error: "INVALID_DEPARTMENT_ID", message: "شناسه بخش معتبر نیست." });
    return;
  }
  const input = updateDepartmentSchema.safeParse(request.body);
  if (!input.success) {
    response.status(400).json({ error: "VALIDATION_ERROR", details: input.error.flatten() });
    return;
  }
  const [existing] = await database.execute<DepartmentRow[]>(
    "SELECT id, code, name, description, is_active, is_paused, display_order FROM departments WHERE id = ?",
    [departmentId]
  );
  if (!existing[0]) {
    response.status(404).json({ error: "DEPARTMENT_NOT_FOUND", message: "بخش پیدا نشد." });
    return;
  }
  await database.execute(
    `UPDATE departments
     SET name = COALESCE(?, name),
         description = CASE WHEN ? = 1 THEN ? ELSE description END,
         is_active = COALESCE(?, is_active),
         is_paused = COALESCE(?, is_paused),
         display_order = COALESCE(?, display_order)
     WHERE id = ?`,
    [
      input.data.name ?? null,
      input.data.description !== undefined ? 1 : 0,
      input.data.description ?? null,
      input.data.isActive === undefined ? null : input.data.isActive ? 1 : 0,
      input.data.isPaused === undefined ? null : input.data.isPaused ? 1 : 0,
      input.data.displayOrder ?? null,
      departmentId
    ]
  );
  await database.execute(
    "INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, metadata) VALUES (?, 'department_updated', 'department', ?, ?)",
    [request.auth!.id, departmentId, JSON.stringify(input.data)]
  );
  publishQueueUpdate("department_updated");
  response.json({ message: "تنظیمات بخش به‌روزرسانی شد." });
});


router.patch("/stages/:stageId", async (request, response) => {
  const stageId = parseId(request.params.stageId ?? "");
  if (!stageId) {
    response.status(400).json({ error: "INVALID_STAGE_ID", message: "شناسه مرحله معتبر نیست." });
    return;
  }
  const input = z.object({ isActive: z.boolean() }).strict().safeParse(request.body);
  if (!input.success) {
    response.status(400).json({ error: "VALIDATION_ERROR", details: input.error.flatten() });
    return;
  }
  const [stageRows] = await database.execute<StageRow[]>(
    "SELECT id, department_id, code, name, stage_type, stage_order, is_active, display_group_id FROM service_stages WHERE id = ?",
    [stageId]
  );
  const stage = stageRows[0];
  if (!stage) {
    response.status(404).json({ error: "STAGE_NOT_FOUND", message: "مرحله پیدا نشد." });
    return;
  }
  if (!input.data.isActive && stage.stage_type === "reception") {
    const [doctorStages] = await database.execute<Array<RowDataPacket>>(
      "SELECT id FROM service_stages WHERE department_id = ? AND stage_type = 'doctor' LIMIT 1",
      [stage.department_id]
    );
    if (doctorStages.length) {
      response.status(409).json({ error: "RECEPTION_REQUIRED", message: "تا زمانی که مرحله اتاق پزشک وجود دارد، مرحله پذیرش را نمی‌توان غیرفعال کرد." });
      return;
    }
  }
  if (input.data.isActive && stage.stage_type === "doctor") {
    const [receptionStages] = await database.execute<Array<RowDataPacket>>(
      "SELECT id FROM service_stages WHERE department_id = ? AND stage_type = 'reception' AND is_active = 1 LIMIT 1",
      [stage.department_id]
    );
    if (!receptionStages.length) {
      response.status(409).json({ error: "RECEPTION_REQUIRED", message: "برای فعال‌کردن مرحله اتاق پزشک، ابتدا مرحله پذیرش باید فعال باشد." });
      return;
    }
  }
  const [result] = await database.execute<ResultSetHeader>(
    "UPDATE service_stages SET is_active = ? WHERE id = ?",
    [input.data.isActive ? 1 : 0, stageId]
  );
  if (!result.affectedRows) {
    response.status(404).json({ error: "STAGE_NOT_FOUND", message: "مرحله پیدا نشد." });
    return;
  }
  await database.execute(
    "INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, metadata) VALUES (?, 'service_stage_updated', 'service_stage', ?, ?)",
    [request.auth!.id, stageId, JSON.stringify(input.data)]
  );
  publishQueueUpdate("service_stage_updated");
  response.json({ message: "وضعیت مرحله به‌روزرسانی شد." });
});


router.delete("/stages/:stageId", async (request, response) => {
  const stageId = parseId(request.params.stageId ?? "");
  if (!stageId) {
    response.status(400).json({ error: "INVALID_STAGE_ID", message: "شناسه مرحله معتبر نیست." });
    return;
  }
  const connection = await database.getConnection();
  try {
    await connection.beginTransaction();
    const [stages] = await connection.execute<Array<StageRow>>(
      "SELECT id, department_id, code, name, stage_type, stage_order, is_active, display_group_id FROM service_stages WHERE id = ? FOR UPDATE",
      [stageId]
    );
    const stage = stages[0];
    if (!stage) {
      await connection.rollback();
      response.status(404).json({ error: "STAGE_NOT_FOUND", message: "مرحله پیدا نشد." });
      return;
    }
    if (stage.stage_type === "reception") {
      const [doctorStages] = await connection.execute<Array<RowDataPacket>>(
        "SELECT id FROM service_stages WHERE department_id = ? AND stage_type = 'doctor' LIMIT 1",
        [stage.department_id]
      );
      if (doctorStages.length) {
        await connection.rollback();
        response.status(409).json({ error: "RECEPTION_REQUIRED", message: "ابتدا مرحله اتاق پزشک را حذف کنید؛ مرحله پذیرش پیش‌نیاز آن است." });
        return;
      }
    }
    const [stageCount] = await connection.execute<Array<RowDataPacket>>(
      "SELECT id FROM service_stages WHERE department_id = ? LIMIT 2", [stage.department_id]
    );
    if (stageCount.length <= 1) {
      await connection.rollback();
      response.status(409).json({
        error: "LAST_STAGE",
        message: "هر بخش باید حداقل یک مرحله داشته باشد. برای حذف آخرین مرحله، ابتدا کل بخش را حذف کنید."
      });
      return;
    }
    const [tickets] = await connection.execute<Array<RowDataPacket>>(
      "SELECT id FROM tickets WHERE current_stage_id = ? OR assigned_service_point_id IN (SELECT id FROM service_points WHERE stage_id = ?) LIMIT 1",
      [stageId, stageId]
    );
    const [events] = await connection.execute<Array<RowDataPacket>>(
      "SELECT id FROM ticket_events WHERE from_stage_id = ? OR to_stage_id = ? OR service_point_id IN (SELECT id FROM service_points WHERE stage_id = ?) LIMIT 1",
      [stageId, stageId, stageId]
    );
    if (tickets.length || events.length) {
      await connection.rollback();
      response.status(409).json({
        error: "STAGE_HAS_HISTORY",
        message: "این مرحله در سوابق نوبت‌ها استفاده شده است و برای حفظ تاریخچه قابل حذف نیست. می‌توانید آن را غیرفعال کنید."
      });
      return;
    }
    const [points] = await connection.execute<Array<PointRow>>(
      "SELECT id, department_id, stage_id, code, name, point_type, is_active, display_order FROM service_points WHERE stage_id = ?",
      [stageId]
    );
    for (const point of points) {
      await connection.execute("DELETE FROM auth_sessions WHERE service_point_id = ?", [point.id]);
      await connection.execute("DELETE FROM user_service_points WHERE service_point_id = ?", [point.id]);
    }
    await connection.execute("DELETE FROM service_points WHERE stage_id = ?", [stageId]);
    await connection.execute("DELETE FROM stage_queue_counters WHERE stage_id = ?", [stageId]);
    await connection.execute(
      "INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, metadata) VALUES (?, 'service_stage_deleted', 'service_stage', ?, ?)",
      [request.auth!.id, stageId, JSON.stringify({ departmentId: stage.department_id, name: stage.name })]
    );
    await connection.execute("DELETE FROM service_stages WHERE id = ?", [stageId]);
    if (stage.display_group_id !== null) {
      const [remaining] = await connection.execute<Array<RowDataPacket>>(
        "SELECT id FROM service_stages WHERE display_group_id = ? LIMIT 1", [stage.display_group_id]
      );
      if (!remaining.length) await connection.execute("DELETE FROM display_groups WHERE id = ?", [stage.display_group_id]);
    }
    await connection.commit();
    publishQueueUpdate("service_stage_deleted");
    response.json({ message: "مرحله و محل‌های خدمت وابسته به آن حذف شدند." });
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
});

router.post("/:departmentId/stages", async (request, response) => {
  const departmentId = parseId(request.params.departmentId ?? "");
  if (!departmentId) {
    response.status(400).json({ error: "INVALID_DEPARTMENT_ID", message: "شناسه بخش معتبر نیست." });
    return;
  }
  const input = stageSchema.safeParse(request.body);
  if (!input.success) {
    response.status(400).json({ error: "VALIDATION_ERROR", details: input.error.flatten() });
    return;
  }
  const [departments] = await database.execute<DepartmentRow[]>(
    "SELECT id, code, name, description, is_active, is_paused, display_order FROM departments WHERE id = ?",
    [departmentId]
  );
  if (!departments[0]) {
    response.status(404).json({ error: "DEPARTMENT_NOT_FOUND", message: "بخش پیدا نشد." });
    return;
  }
  try {
    const [existingStages] = await database.execute<Array<RowDataPacket>>(
      "SELECT id, stage_type, is_active FROM service_stages WHERE department_id = ?",
      [departmentId]
    );
    if (existingStages.length >= 2) {
      response.status(409).json({ error: "MAX_STAGES_REACHED", message: "هر بخش حداکثر دو مرحله دارد: پذیرش و اتاق پزشک." });
      return;
    }
    if (existingStages.some((stage) => stage.stage_type === input.data.stageType)) {
      response.status(409).json({ error: "DUPLICATE_STAGE_TYPE", message: "این نوع مرحله قبلاً برای این بخش تعریف شده است." });
      return;
    }
    if (input.data.stageType === "doctor" && !existingStages.some((stage) => stage.stage_type === "reception" && stage.is_active)) {
      response.status(409).json({ error: "RECEPTION_REQUIRED", message: "ابتدا باید مرحله پذیرش را ایجاد و فعال کنید." });
      return;
    }
    const stageOrder = input.data.stageType === "reception" ? 1 : 2;
    const [existingGroups] = await database.execute<Array<{ id: number } & RowDataPacket>>(
      "SELECT dg.id FROM display_groups dg JOIN service_stages ss ON ss.display_group_id = dg.id WHERE ss.department_id = ? AND dg.is_active = 1 ORDER BY dg.display_order, dg.id LIMIT 1",
      [departmentId]
    );
    let displayGroupId = existingGroups[0]?.id ?? null;
    if (displayGroupId === null) {
      const [groupInsert] = await database.execute<ResultSetHeader>(
        "INSERT INTO display_groups (code, name, display_order) VALUES (?, ?, ?)",
        [generatedCode("display"), departments[0]!.name, departments[0]!.display_order]
      );
      displayGroupId = groupInsert.insertId;
    }
    const [insert] = await database.execute<ResultSetHeader>(
      "INSERT INTO service_stages (department_id, code, name, stage_type, stage_order, display_group_id) VALUES (?, ?, ?, ?, ?, ?)",
      [departmentId, input.data.code ?? generatedCode("stage"), input.data.name, input.data.stageType, stageOrder, displayGroupId]
    );
    await database.execute(
      "INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, metadata) VALUES (?, 'service_stage_created', 'service_stage', ?, ?)",
      [request.auth!.id, insert.insertId, JSON.stringify({ departmentId, ...input.data })]
    );
    publishQueueUpdate("service_stage_created");
    response.status(201).json({ stage: { id: insert.insertId, ...input.data, stageOrder } });
  } catch (error) {
    if (dbError(error, response)) return;
    throw error;
  }
});

router.post("/:departmentId/service-points", async (request, response) => {
  const departmentId = parseId(request.params.departmentId ?? "");
  if (!departmentId) {
    response.status(400).json({ error: "INVALID_DEPARTMENT_ID", message: "شناسه بخش معتبر نیست." });
    return;
  }
  const input = createPointSchema.safeParse(request.body);
  if (!input.success) {
    response.status(400).json({ error: "VALIDATION_ERROR", details: input.error.flatten() });
    return;
  }
  const [stages] = await database.execute<StageRow[]>(
    "SELECT id, department_id, code, name, stage_type, stage_order, is_active FROM service_stages WHERE id = ? AND department_id = ? AND is_active = 1",
    [input.data.stageId, departmentId]
  );
  if (!stages[0]) {
    response.status(400).json({ error: "INVALID_STAGE", message: "مرحله انتخاب‌شده فعال نیست یا متعلق به این بخش نیست." });
    return;
  }
  const [departments] = await database.execute<DepartmentRow[]>(
    "SELECT id, code, name, description, is_active, is_paused, display_order FROM departments WHERE id = ? AND is_active = 1",
    [departmentId]
  );
  if (!departments[0]) {
    response.status(400).json({ error: "DEPARTMENT_INACTIVE", message: "برای بخش غیرفعال نمی‌توان محل خدمت جدید تعریف کرد." });
    return;
  }
  try {
    const [insert] = await database.execute<ResultSetHeader>(
      "INSERT INTO service_points (department_id, stage_id, code, name, point_type, display_order) VALUES (?, ?, ?, ?, ?, ?)",
      [departmentId, input.data.stageId, input.data.code ?? generatedCode("point"), input.data.name, stages[0]!.stage_type === 'doctor' ? 'room' : 'reception', input.data.displayOrder]
    );
    void ensureDestinationAudio(insert.insertId, input.data.name).catch((error: unknown) => {
      console.error("Could not generate service point voice asset:", error);
    });
    await database.execute(
      "INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, metadata) VALUES (?, 'service_point_created', 'service_point', ?, ?)",
      [request.auth!.id, insert.insertId, JSON.stringify({ departmentId, ...input.data })]
    );
    publishQueueUpdate("service_point_created");
    response.status(201).json({ servicePoint: { id: insert.insertId, departmentId, ...input.data, pointType: stages[0]!.stage_type === "doctor" ? "room" : "reception", isActive: true } });
  } catch (error) {
    if (dbError(error, response)) return;
    throw error;
  }
});

router.delete("/service-points/:servicePointId", async (request, response) => {
  const servicePointId = parseId(request.params.servicePointId ?? "");
  if (!servicePointId) {
    response.status(400).json({ error: "INVALID_SERVICE_POINT_ID", message: "شناسه محل خدمت معتبر نیست." });
    return;
  }
  const connection = await database.getConnection();
  try {
    await connection.beginTransaction();
    const [points] = await connection.execute<Array<PointRow>>(
      "SELECT id, department_id, stage_id, code, name, point_type, is_active, display_order FROM service_points WHERE id = ? FOR UPDATE",
      [servicePointId]
    );
    const point = points[0];
    if (!point) {
      await connection.rollback();
      response.status(404).json({ error: "SERVICE_POINT_NOT_FOUND", message: "محل خدمت پیدا نشد." });
      return;
    }
    const [tickets] = await connection.execute<Array<RowDataPacket>>(
      "SELECT id FROM tickets WHERE assigned_service_point_id = ? LIMIT 1",
      [servicePointId]
    );
    const [events] = await connection.execute<Array<RowDataPacket>>(
      "SELECT id FROM ticket_events WHERE service_point_id = ? LIMIT 1",
      [servicePointId]
    );
    if (tickets.length || events.length) {
      await connection.rollback();
      response.status(409).json({
        error: "SERVICE_POINT_HAS_HISTORY",
        message: "این محل خدمت در سوابق نوبت‌ها استفاده شده است و برای حفظ تاریخچه قابل حذف نیست. می‌توانید آن را غیرفعال کنید."
      });
      return;
    }
    await connection.execute("DELETE FROM auth_sessions WHERE service_point_id = ?", [servicePointId]);
    await connection.execute("DELETE FROM user_service_points WHERE service_point_id = ?", [servicePointId]);
    await connection.execute(
      "INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, metadata) VALUES (?, 'service_point_deleted', 'service_point', ?, ?)",
      [request.auth!.id, servicePointId, JSON.stringify({ departmentId: point.department_id, stageId: point.stage_id, code: point.code, name: point.name })]
    );
    await connection.execute("DELETE FROM service_points WHERE id = ?", [servicePointId]);
    await connection.commit();
    publishQueueUpdate("service_point_deleted");
    response.json({ message: "محل خدمت حذف شد." });
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
});

router.patch("/service-points/:servicePointId", async (request, response) => {
  const servicePointId = parseId(request.params.servicePointId ?? "");
  if (!servicePointId) {
    response.status(400).json({ error: "INVALID_SERVICE_POINT_ID", message: "شناسه محل خدمت معتبر نیست." });
    return;
  }
  const input = updatePointSchema.safeParse(request.body);
  if (!input.success) {
    response.status(400).json({ error: "VALIDATION_ERROR", details: input.error.flatten() });
    return;
  }
  const [existing] = await database.execute<PointRow[]>(
    "SELECT id, department_id, stage_id, code, name, point_type, is_active, display_order FROM service_points WHERE id = ?",
    [servicePointId]
  );
  if (!existing[0]) {
    response.status(404).json({ error: "SERVICE_POINT_NOT_FOUND", message: "محل خدمت پیدا نشد." });
    return;
  }
  await database.execute(
    `UPDATE service_points
     SET code = COALESCE(?, code), name = COALESCE(?, name),
         is_active = COALESCE(?, is_active),
         display_order = COALESCE(?, display_order)
     WHERE id = ?`,
    [
      input.data.code ?? null, input.data.name ?? null,
      input.data.isActive === undefined ? null : input.data.isActive ? 1 : 0,
      input.data.displayOrder ?? null, servicePointId
    ]
  );
  if (input.data.name !== undefined) {
    void ensureDestinationAudio(servicePointId, input.data.name).catch((error: unknown) => {
      console.error("Could not refresh service point voice asset:", error);
    });
  }
  await database.execute(
    "INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, metadata) VALUES (?, 'service_point_updated', 'service_point', ?, ?)",
    [request.auth!.id, servicePointId, JSON.stringify(input.data)]
  );
  publishQueueUpdate("service_point_updated");
  response.json({ message: "محل خدمت به‌روزرسانی شد." });
});


router.delete("/:departmentId", async (request, response) => {
  const departmentId = parseId(request.params.departmentId ?? "");
  if (!departmentId) {
    response.status(400).json({ error: "INVALID_DEPARTMENT_ID", message: "شناسه بخش معتبر نیست." });
    return;
  }
  const connection = await database.getConnection();
  try {
    await connection.beginTransaction();
    const [departments] = await connection.execute<Array<DepartmentRow>>(
      "SELECT id, code, name, description, is_active, is_paused, display_order FROM departments WHERE id = ? FOR UPDATE",
      [departmentId]
    );
    const department = departments[0];
    if (!department) {
      await connection.rollback();
      response.status(404).json({ error: "DEPARTMENT_NOT_FOUND", message: "بخش پیدا نشد." });
      return;
    }
    const [tickets] = await connection.execute<Array<RowDataPacket>>(
      "SELECT id FROM tickets WHERE department_id = ? LIMIT 1", [departmentId]
    );
    if (tickets.length) {
      await connection.rollback();
      response.status(409).json({
        error: "DEPARTMENT_HAS_HISTORY",
        message: "برای این بخش سابقه نوبت ثبت شده است؛ برای حفظ سوابق، حذف کامل ممکن نیست. می‌توانید بخش را غیرفعال کنید."
      });
      return;
    }
    const [stages] = await connection.execute<Array<StageRow>>(
      "SELECT id, department_id, code, name, stage_type, stage_order, is_active, display_group_id FROM service_stages WHERE department_id = ?",
      [departmentId]
    );
    const stageIds = stages.map((stage) => stage.id);
    const groupIds = [...new Set(stages.map((stage) => stage.display_group_id).filter((id): id is number => id !== null))];
    const [points] = await connection.execute<Array<PointRow>>(
      "SELECT id, department_id, stage_id, code, name, point_type, is_active, display_order FROM service_points WHERE department_id = ?",
      [departmentId]
    );
    for (const point of points) {
      await connection.execute("DELETE FROM auth_sessions WHERE service_point_id = ?", [point.id]);
      await connection.execute("DELETE FROM user_service_points WHERE service_point_id = ?", [point.id]);
    }
    if (stageIds.length) {
      const placeholders = stageIds.map(() => "?").join(",");
      await connection.execute(`DELETE FROM stage_queue_counters WHERE stage_id IN (${placeholders})`, stageIds);
    }
    await connection.execute("DELETE FROM queue_counters WHERE department_id = ?", [departmentId]);
    await connection.execute("DELETE FROM service_points WHERE department_id = ?", [departmentId]);
    await connection.execute("DELETE FROM service_stages WHERE department_id = ?", [departmentId]);
    await connection.execute(
      "INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, metadata) VALUES (?, 'department_deleted', 'department', ?, ?)",
      [request.auth!.id, departmentId, JSON.stringify({ code: department.code, name: department.name })]
    );
    await connection.execute("DELETE FROM departments WHERE id = ?", [departmentId]);
    for (const groupId of groupIds) {
      const [remaining] = await connection.execute<Array<RowDataPacket>>(
        "SELECT id FROM service_stages WHERE display_group_id = ? LIMIT 1", [groupId]
      );
      if (!remaining.length) await connection.execute("DELETE FROM display_groups WHERE id = ?", [groupId]);
    }
    await connection.commit();
    publishQueueUpdate("department_deleted");
    response.json({ message: "بخش و تمام مراحل و محل‌های خدمت وابسته به آن حذف شدند." });
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
});

export const departmentsRouter = router;
