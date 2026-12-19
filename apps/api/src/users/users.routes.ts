import { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import type { ResultSetHeader, RowDataPacket } from "mysql2";
import { database } from "../db/pool.js";
import { authenticate, requireRoles } from "../auth/auth.middleware.js";

interface UserRow extends RowDataPacket {
  id: number;
  username: string;
  display_name: string;
  is_active: number;
  created_at: Date;
  updated_at: Date;
  last_login_at: Date | null;
}

interface RoleRow extends RowDataPacket {
  id: number;
  code: string;
  name: string;
}

interface ServicePointRow extends RowDataPacket {
  id: number;
  code: string;
  name: string;
  department_id: number;
  department_name: string;
  stage_code: string;
  stage_name: string;
  point_type: string;
  is_active: number;
}

const router = Router();
router.use(authenticate, requireRoles("admin"));

const usernameSchema = z.string().trim().min(3).max(100).regex(/^[\p{L}\p{N} ._-]+$/u, { message: "نام کاربری فقط می‌تواند شامل حروف فارسی یا انگلیسی، عدد، فاصله، نقطه، خط تیره و زیرخط باشد." });
const displayNameSchema = z.string().trim().min(1).max(150);
const passwordSchema = z.string().min(5).max(200);
const servicePointIdsSchema = z.array(z.number().int().positive()).max(50).refine((ids) => new Set(ids).size === ids.length, { message: "Duplicate service point IDs are not allowed." });

const createUserSchema = z.object({
  username: usernameSchema,
  password: passwordSchema,
  roleCode: z.string().trim().min(1).max(50),
  servicePointIds: servicePointIdsSchema.default([])
}).strict();

const updateUserSchema = z.object({
  username: usernameSchema.optional(),
  displayName: displayNameSchema.optional(),
  roleCode: z.string().trim().min(1).max(50).optional(),
  servicePointIds: servicePointIdsSchema.optional()
}).strict().refine((value) => Object.keys(value).length > 0, {
  message: "At least one field must be provided."
});

const statusSchema = z.object({ isActive: z.boolean() }).strict();
const passwordUpdateSchema = z.object({ password: passwordSchema }).strict();

function parseUserId(value: string): number | null {
  if (!/^\d+$/.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function isDuplicateEntry(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error
    && (error as { code?: string }).code === "ER_DUP_ENTRY";
}

async function validateRoleAndPoints(
  connection: import("mysql2/promise").PoolConnection,
  roleCode: string,
  servicePointIds: number[]
): Promise<number> {
  const [roles] = await connection.execute<RoleRow[]>(
    "SELECT id, code, name FROM roles WHERE code = ? LIMIT 1",
    [roleCode]
  );
  const role = roles[0];
  if (!role) {
    const error = new Error("ROLE_NOT_FOUND");
    error.name = "ROLE_NOT_FOUND";
    throw error;
  }

  if (roleCode === "admin" && servicePointIds.length > 0) {
    const error = new Error("ADMIN_CANNOT_BE_ASSIGNED_TO_SERVICE_POINTS");
    error.name = "INVALID_ASSIGNMENT";
    throw error;
  }

  if (servicePointIds.length > 0) {
    const placeholders = servicePointIds.map(() => "?").join(",");
    const [points] = await connection.execute<ServicePointRow[]>(
      `SELECT id, is_active FROM service_points WHERE id IN (${placeholders})`,
      servicePointIds
    );
    if (points.length !== new Set(servicePointIds).size || points.some((point) => !point.is_active)) {
      const error = new Error("SERVICE_POINT_NOT_FOUND_OR_INACTIVE");
      error.name = "INVALID_ASSIGNMENT";
      throw error;
    }
  }

  return role.id;
}

async function assertAdminWillRemain(
  connection: import("mysql2/promise").PoolConnection,
  targetUserId: number,
  nextRoleCode: string | null,
  currentIsActive: boolean,
  nextIsActive: boolean
): Promise<void> {
  const [currentRoles] = await connection.execute<Array<RowDataPacket & { code: string }>>(
    `SELECT r.code
     FROM user_roles ur JOIN roles r ON r.id = ur.role_id
     WHERE ur.user_id = ?`,
    [targetUserId]
  );
  const currentlyAdmin = currentRoles.some((role) => role.code === "admin");
  const remainsAdmin = nextRoleCode === null ? currentlyAdmin : nextRoleCode === "admin";

  if (!currentlyAdmin || !currentIsActive || (remainsAdmin && nextIsActive)) return;

  const [rows] = await connection.execute<Array<RowDataPacket & { total: number }>>(
    `SELECT COUNT(DISTINCT u.id) AS total
     FROM users u
     JOIN user_roles ur ON ur.user_id = u.id
     JOIN roles r ON r.id = ur.role_id
     WHERE u.is_active = 1 AND r.code = 'admin'`
  );
  if (Number(rows[0]?.total ?? 0) <= 1) {
    const error = new Error("CANNOT_REMOVE_LAST_ACTIVE_ADMIN");
    error.name = "LAST_ADMIN";
    throw error;
  }
}

router.get("/options", async (_request, response) => {
  const [roles] = await database.execute<RoleRow[]>(
    "SELECT id, code, name FROM roles ORDER BY id"
  );
  const [servicePoints] = await database.execute<ServicePointRow[]>(
    `SELECT sp.id, sp.code, sp.name, sp.department_id,
            d.name AS department_name, ss.code AS stage_code, ss.name AS stage_name,
            sp.point_type, sp.is_active
     FROM service_points sp
     JOIN departments d ON d.id = sp.department_id
     JOIN service_stages ss ON ss.id = sp.stage_id
     WHERE sp.is_active = 1 AND d.is_active = 1 AND ss.is_active = 1
     ORDER BY d.display_order, sp.display_order, sp.id`
  );
  response.json({
    roles: roles.map((role) => ({ id: role.id, code: role.code, name: role.name })),
    servicePoints: servicePoints.map((point) => ({
      id: point.id, code: point.code, name: point.name,
      departmentId: point.department_id, departmentName: point.department_name,
      stageCode: point.stage_code, stageName: point.stage_name,
      pointType: point.point_type
    }))
  });
});

router.get("/", async (request, response) => {
  const activeFilter = request.query.active;
  if (activeFilter !== undefined && activeFilter !== "true" && activeFilter !== "false") {
    response.status(400).json({ error: "VALIDATION_ERROR", message: "پارامتر active باید true یا false باشد." });
    return;
  }

  const where = activeFilter === undefined ? "" : "WHERE is_active = ?";
  const params = activeFilter === undefined ? [] : [activeFilter === "true" ? 1 : 0];
  const [users] = await database.execute<UserRow[]>(
    `SELECT id, username, display_name, is_active, created_at, updated_at, last_login_at
     FROM users ${where} ORDER BY id DESC`,
    params
  );

  const ids = users.map((user) => user.id);
  const rolesByUser = new Map<number, string[]>();
  const pointsByUser = new Map<number, Array<{
    id: number; code: string; name: string; departmentId: number;
    departmentName: string; stageCode: string; stageName: string;
    pointType: string; isActive: boolean;
  }>>();

  if (ids.length > 0) {
    const placeholders = ids.map(() => "?").join(",");
    const [roles] = await database.execute<Array<RowDataPacket & { user_id: number; code: string }>>(
      `SELECT ur.user_id, r.code
       FROM user_roles ur JOIN roles r ON r.id = ur.role_id
       WHERE ur.user_id IN (${placeholders}) ORDER BY r.code`,
      ids
    );
    for (const role of roles) {
      const list = rolesByUser.get(role.user_id) ?? [];
      list.push(role.code);
      rolesByUser.set(role.user_id, list);
    }

    const [points] = await database.execute<Array<ServicePointRow & { user_id: number }>>(
      `SELECT usp.user_id, sp.id, sp.code, sp.name, sp.department_id,
              d.name AS department_name, ss.code AS stage_code, ss.name AS stage_name,
              sp.point_type, sp.is_active
       FROM user_service_points usp
       JOIN service_points sp ON sp.id = usp.service_point_id
       JOIN departments d ON d.id = sp.department_id
       JOIN service_stages ss ON ss.id = sp.stage_id
       WHERE usp.user_id IN (${placeholders})
       ORDER BY d.display_order, sp.display_order, sp.id`,
      ids
    );
    for (const point of points) {
      const list = pointsByUser.get(point.user_id) ?? [];
      list.push({
        id: point.id, code: point.code, name: point.name,
        departmentId: point.department_id, departmentName: point.department_name,
        stageCode: point.stage_code, stageName: point.stage_name,
        pointType: point.point_type, isActive: Boolean(point.is_active)
      });
      pointsByUser.set(point.user_id, list);
    }
  }

  response.json({
    users: users.map((user) => ({
      id: user.id,
      username: user.username,
      displayName: user.display_name,
      isActive: Boolean(user.is_active),
      roles: rolesByUser.get(user.id) ?? [],
      servicePoints: pointsByUser.get(user.id) ?? [],
      createdAt: user.created_at,
      updatedAt: user.updated_at,
      lastLoginAt: user.last_login_at
    }))
  });
});

router.post("/", async (request, response) => {
  const input = createUserSchema.safeParse(request.body);
  if (!input.success) {
    response.status(400).json({
      error: "VALIDATION_ERROR",
      message: "اطلاعات واردشده معتبر نیست. نام کاربری، رمز عبور، نقش و محل خدمت را بررسی کنید.",
      details: input.error.flatten()
    });
    return;
  }

  const connection = await database.getConnection();
  try {
    await connection.beginTransaction();
    const roleId = await validateRoleAndPoints(
      connection, input.data.roleCode, input.data.servicePointIds
    );
    const passwordHash = await bcrypt.hash(input.data.password, 12);
    const [insert] = await connection.execute<ResultSetHeader>(
      "INSERT INTO users (username, password_hash, display_name) VALUES (?, ?, ?)",
      [input.data.username, passwordHash, input.data.username]
    );
    const userId = insert.insertId;
    await connection.execute("INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)", [userId, roleId]);

    for (const servicePointId of input.data.servicePointIds) {
      await connection.execute(
        "INSERT INTO user_service_points (user_id, service_point_id) VALUES (?, ?)",
        [userId, servicePointId]
      );
    }

    await connection.execute(
      "INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, metadata) VALUES (?, 'user_created', 'user', ?, ?)",
      [request.auth!.id, userId, JSON.stringify({
        username: input.data.username, roleCode: input.data.roleCode,
        servicePointIds: input.data.servicePointIds
      })]
    );
    await connection.commit();
    response.status(201).json({ user: { id: userId, username: input.data.username, role: input.data.roleCode } });
  } catch (error) {
    await connection.rollback();
    if (isDuplicateEntry(error)) {
      response.status(409).json({ error: "USERNAME_ALREADY_EXISTS", message: "این نام کاربری قبلاً ثبت شده است." });
      return;
    }
    if (error instanceof Error && error.name === "ROLE_NOT_FOUND") {
      response.status(400).json({ error: "ROLE_NOT_FOUND", message: "نقش انتخاب‌شده معتبر نیست." });
      return;
    }
    if (error instanceof Error && error.name === "INVALID_ASSIGNMENT") {
      response.status(400).json({ error: "INVALID_ASSIGNMENT", message: "محل خدمت انتخاب‌شده معتبر یا فعال نیست؛ ادمین نیز نباید به محل خدمت متصل شود." });
      return;
    }
    throw error;
  } finally {
    connection.release();
  }
});

router.delete("/:userId", async (request, response) => {
  const userId = parseUserId(request.params.userId ?? "");
  if (!userId) {
    response.status(400).json({ error: "INVALID_USER_ID", message: "شناسه کاربر معتبر نیست." });
    return;
  }
  if (userId === request.auth!.id) {
    response.status(409).json({ error: "CANNOT_DELETE_SELF", message: "امکان حذف حسابی که با آن وارد شده‌اید وجود ندارد." });
    return;
  }

  const connection = await database.getConnection();
  try {
    await connection.beginTransaction();
    const [users] = await connection.execute<UserRow[]>(
      "SELECT id, username, display_name, is_active, created_at, updated_at, last_login_at FROM users WHERE id = ? FOR UPDATE",
      [userId]
    );
    if (!users[0]) {
      await connection.rollback();
      response.status(404).json({ error: "USER_NOT_FOUND", message: "کاربر پیدا نشد." });
      return;
    }

    await assertAdminWillRemain(connection, userId, null, Boolean(users[0].is_active), false);

    // Keep operational and audit history, but detach it from the permanently deleted account.
    await connection.execute("UPDATE ticket_events SET actor_user_id = NULL WHERE actor_user_id = ?", [userId]);
    await connection.execute("UPDATE audit_logs SET actor_user_id = NULL WHERE actor_user_id = ?", [userId]);
    await connection.execute("DELETE FROM auth_sessions WHERE user_id = ?", [userId]);
    await connection.execute("DELETE FROM user_service_points WHERE user_id = ?", [userId]);
    await connection.execute("DELETE FROM user_roles WHERE user_id = ?", [userId]);
    await connection.execute("DELETE FROM users WHERE id = ?", [userId]);
    await connection.execute(
      "INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, metadata) VALUES (?, 'user_deleted', 'user', ?, ?)",
      [request.auth!.id, userId, JSON.stringify({ username: users[0].username })]
    );

    await connection.commit();
    response.json({ message: "حساب کاربر به‌طور کامل حذف شد." });
  } catch (error) {
    await connection.rollback();
    if (error instanceof Error && error.name === "LAST_ADMIN") {
      response.status(409).json({ error: "LAST_ACTIVE_ADMIN", message: "امکان حذف آخرین مدیر سیستم فعال وجود ندارد." });
      return;
    }
    throw error;
  } finally {
    connection.release();
  }
});

router.patch("/:userId", async (request, response) => {
  const userId = parseUserId(request.params.userId ?? "");
  if (!userId) {
    response.status(400).json({ error: "INVALID_USER_ID", message: "شناسه کاربر معتبر نیست." });
    return;
  }
  const input = updateUserSchema.safeParse(request.body);
  if (!input.success) {
    response.status(400).json({ error: "VALIDATION_ERROR", details: input.error.flatten() });
    return;
  }

  const connection = await database.getConnection();
  try {
    await connection.beginTransaction();
    const [existing] = await connection.execute<UserRow[]>(
      "SELECT id, username, display_name, is_active, created_at, updated_at, last_login_at FROM users WHERE id = ? FOR UPDATE",
      [userId]
    );
    if (!existing[0]) {
      await connection.rollback();
      response.status(404).json({ error: "USER_NOT_FOUND", message: "کاربر پیدا نشد." });
      return;
    }

    let nextRoleCode: string | null = null;
    if (input.data.roleCode !== undefined) {
      const assignmentIds = input.data.servicePointIds ?? (await connection.execute<Array<RowDataPacket & { service_point_id: number }>>(
        "SELECT service_point_id FROM user_service_points WHERE user_id = ?",
        [userId]
      ))[0].map((row) => row.service_point_id);
      await validateRoleAndPoints(connection, input.data.roleCode, assignmentIds);
      nextRoleCode = input.data.roleCode;
      await assertAdminWillRemain(connection, userId, nextRoleCode, Boolean(existing[0].is_active), Boolean(existing[0].is_active));
      const [roleRows] = await connection.execute<RoleRow[]>(
        "SELECT id, code, name FROM roles WHERE code = ? LIMIT 1",
        [input.data.roleCode]
      );
      await connection.execute("DELETE FROM user_roles WHERE user_id = ?", [userId]);
      await connection.execute("INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)", [userId, roleRows[0]!.id]);
    }

    if (input.data.username !== undefined || input.data.displayName !== undefined) {
      await connection.execute(
        "UPDATE users SET username = COALESCE(?, username), display_name = COALESCE(?, display_name) WHERE id = ?",
        [input.data.username ?? null, input.data.displayName ?? input.data.username ?? null, userId]
      );
    }

    if (input.data.servicePointIds !== undefined) {
      const roleCode = input.data.roleCode ?? (await connection.execute<Array<RowDataPacket & { code: string }>>(
        `SELECT r.code AS code FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = ? LIMIT 1`,
        [userId]
      ))[0][0]?.code;
      if (!roleCode) {
        const error = new Error("ROLE_NOT_FOUND");
        error.name = "ROLE_NOT_FOUND";
        throw error;
      }
      await validateRoleAndPoints(connection, roleCode, input.data.servicePointIds);
      await connection.execute("DELETE FROM user_service_points WHERE user_id = ?", [userId]);
      for (const servicePointId of input.data.servicePointIds) {
        await connection.execute(
          "INSERT INTO user_service_points (user_id, service_point_id) VALUES (?, ?)",
          [userId, servicePointId]
        );
      }
    }

    if (input.data.roleCode !== undefined || input.data.servicePointIds !== undefined) {
      await connection.execute(
        "UPDATE auth_sessions SET revoked_at = CURRENT_TIMESTAMP(3) WHERE user_id = ? AND revoked_at IS NULL",
        [userId]
      );
    }

    await connection.execute(
      "INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, metadata) VALUES (?, 'user_updated', 'user', ?, ?)",
      [request.auth!.id, userId, JSON.stringify(input.data)]
    );
    await connection.commit();
    response.json({ message: "اطلاعات کاربر به‌روزرسانی شد." });
  } catch (error) {
    await connection.rollback();
    if (isDuplicateEntry(error)) {
      response.status(409).json({ error: "USERNAME_ALREADY_EXISTS", message: "این نام کاربری قبلاً ثبت شده است." });
      return;
    }
    if (error instanceof Error && error.name === "ROLE_NOT_FOUND") {
      response.status(400).json({ error: "ROLE_NOT_FOUND", message: "نقش انتخاب‌شده معتبر نیست." });
      return;
    }
    if (error instanceof Error && error.name === "INVALID_ASSIGNMENT") {
      response.status(400).json({ error: "INVALID_ASSIGNMENT", message: "محل خدمت انتخاب‌شده معتبر یا فعال نیست؛ ادمین نیز نباید به محل خدمت متصل شود." });
      return;
    }
    if (error instanceof Error && error.name === "LAST_ADMIN") {
      response.status(409).json({ error: "LAST_ACTIVE_ADMIN", message: "امکان حذف دسترسی آخرین ادمین فعال وجود ندارد." });
      return;
    }
    throw error;
  } finally {
    connection.release();
  }
});

router.patch("/:userId/status", async (request, response) => {
  const userId = parseUserId(request.params.userId ?? "");
  if (!userId) {
    response.status(400).json({ error: "INVALID_USER_ID", message: "شناسه کاربر معتبر نیست." });
    return;
  }
  const input = statusSchema.safeParse(request.body);
  if (!input.success) {
    response.status(400).json({ error: "VALIDATION_ERROR", details: input.error.flatten() });
    return;
  }
  if (userId === request.auth!.id && !input.data.isActive) {
    response.status(409).json({ error: "CANNOT_DEACTIVATE_SELF", message: "امکان غیرفعال‌سازی حسابی که با آن وارد شده‌اید وجود ندارد." });
    return;
  }

  const connection = await database.getConnection();
  try {
    await connection.beginTransaction();
    const [users] = await connection.execute<UserRow[]>(
      "SELECT id, username, display_name, is_active, created_at, updated_at, last_login_at FROM users WHERE id = ? FOR UPDATE",
      [userId]
    );
    if (!users[0]) {
      await connection.rollback();
      response.status(404).json({ error: "USER_NOT_FOUND", message: "کاربر پیدا نشد." });
      return;
    }

    await assertAdminWillRemain(connection, userId, null, Boolean(users[0].is_active), input.data.isActive);
    await connection.execute("UPDATE users SET is_active = ? WHERE id = ?", [input.data.isActive ? 1 : 0, userId]);
    if (!input.data.isActive) {
      await connection.execute(
        "UPDATE auth_sessions SET revoked_at = CURRENT_TIMESTAMP(3) WHERE user_id = ? AND revoked_at IS NULL",
        [userId]
      );
    }
    await connection.execute(
      "INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, metadata) VALUES (?, ?, 'user', ?, ?)",
      [request.auth!.id, input.data.isActive ? "user_activated" : "user_deactivated", userId, JSON.stringify({ username: users[0].username })]
    );
    await connection.commit();
    response.json({ message: input.data.isActive ? "حساب کاربر فعال شد." : "حساب کاربر غیرفعال شد." });
  } catch (error) {
    await connection.rollback();
    if (error instanceof Error && error.name === "LAST_ADMIN") {
      response.status(409).json({ error: "LAST_ACTIVE_ADMIN", message: "امکان غیرفعال‌سازی آخرین ادمین فعال وجود ندارد." });
      return;
    }
    throw error;
  } finally {
    connection.release();
  }
});

router.patch("/:userId/password", async (request, response) => {
  const userId = parseUserId(request.params.userId ?? "");
  if (!userId) {
    response.status(400).json({ error: "INVALID_USER_ID", message: "شناسه کاربر معتبر نیست." });
    return;
  }
  const input = passwordUpdateSchema.safeParse(request.body);
  if (!input.success) {
    response.status(400).json({ error: "VALIDATION_ERROR", details: input.error.flatten() });
    return;
  }

  const connection = await database.getConnection();
  try {
    await connection.beginTransaction();
    const [users] = await connection.execute<UserRow[]>(
      "SELECT id, username FROM users WHERE id = ? AND is_active = 1 FOR UPDATE",
      [userId]
    );
    if (!users[0]) {
      await connection.rollback();
      response.status(404).json({ error: "ACTIVE_USER_NOT_FOUND", message: "کاربر فعال پیدا نشد." });
      return;
    }
    const passwordHash = await bcrypt.hash(input.data.password, 12);
    await connection.execute("UPDATE users SET password_hash = ? WHERE id = ?", [passwordHash, userId]);
    await connection.execute(
      "UPDATE auth_sessions SET revoked_at = CURRENT_TIMESTAMP(3) WHERE user_id = ? AND revoked_at IS NULL",
      [userId]
    );
    await connection.execute(
      "INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, metadata) VALUES (?, 'user_password_reset', 'user', ?, ?)",
      [request.auth!.id, userId, JSON.stringify({ username: users[0].username })]
    );
    await connection.commit();
    response.json({ message: "رمز عبور تغییر کرد و نشست‌های قبلی کاربر باطل شدند." });
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
});

export const usersRouter = router;
