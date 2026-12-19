import { Router } from "express";
import { createHash, randomUUID } from "node:crypto";
import { rateLimit } from "express-rate-limit";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { z } from "zod";
import type { RowDataPacket } from "mysql2";
import { env } from "../config/env.js";
import { database } from "../db/pool.js";
import { authenticate } from "./auth.middleware.js";

interface UserRow extends RowDataPacket {
  id: number;
  username: string;
  password_hash: string;
  display_name: string;
  is_active: number;
}


interface LoginOptionRow extends RowDataPacket {
  username: string;
  display_name: string;
  is_admin: number;
  service_point_count: number;
}

interface AssignedPointRow extends RowDataPacket {
  id: number;
  code: string;
  name: string;
  department_name: string;
  point_type: "reception" | "room" | "other";
}

const router = Router();
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  requestWasSuccessful: (_request, response) => response.statusCode !== 401,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "TOO_MANY_ATTEMPTS", message: "تعداد تلاش‌های ورود بیش از حد مجاز است. کمی بعد دوباره تلاش کنید." }
});

const loginSchema = z.object({
  username: z.string().trim().min(1).max(100),
  password: z.string().min(1).max(200),
  servicePointId: z.number().int().positive().optional()
}).strict();


router.get("/login-options", async (_request, response) => {
  // هر ردیف دقیقاً یک حساب کاربری از مدیریت کاربران است؛
  // محل‌های خدمت در این فهرست تکرار نمی‌شوند و بعد از بررسی رمز انتخاب می‌شوند.
  const [rows] = await database.execute<LoginOptionRow[]>(
    `SELECT u.username, u.display_name,
            MAX(CASE WHEN r.code = 'admin' THEN 1 ELSE 0 END) AS is_admin,
            COUNT(DISTINCT CASE
              WHEN d.id IS NOT NULL AND ss.id IS NOT NULL THEN sp.id
            END) AS service_point_count
     FROM users u
     JOIN user_roles ur ON ur.user_id = u.id
     JOIN roles r ON r.id = ur.role_id
     LEFT JOIN user_service_points usp ON usp.user_id = u.id
     LEFT JOIN service_points sp
       ON sp.id = usp.service_point_id AND sp.is_active = 1
     LEFT JOIN departments d
       ON d.id = sp.department_id AND d.is_active = 1
     LEFT JOIN service_stages ss
       ON ss.id = sp.stage_id AND ss.is_active = 1
     WHERE u.is_active = 1
     GROUP BY u.id, u.username, u.display_name
     HAVING is_admin = 1 OR service_point_count > 0
     ORDER BY is_admin DESC, u.display_name, u.username`
  );

  const labelCounts = new Map<string, number>();
  for (const row of rows) {
    const baseLabel = row.is_admin ? "مدیر سیستم" : (row.display_name?.trim() || row.username);
    labelCounts.set(baseLabel, (labelCounts.get(baseLabel) ?? 0) + 1);
  }

  response.json({
    options: rows.map((row) => {
      const baseLabel = row.is_admin ? "مدیر سیستم" : (row.display_name?.trim() || row.username);
      return {
        username: row.username,
        label: (labelCounts.get(baseLabel) ?? 0) > 1
          ? `${baseLabel} · ${row.username}`
          : baseLabel
      };
    })
  });
});

router.post("/login", loginLimiter, async (request, response) => {
  const input = loginSchema.safeParse(request.body);
  if (!input.success) {
    response.status(400).json({ error: "VALIDATION_ERROR", message: "نام کاربری و رمز عبور الزامی است." });
    return;
  }

  const [users] = await database.execute<UserRow[]>(
    "SELECT id, username, password_hash, display_name, is_active FROM users WHERE username = ? LIMIT 1",
    [input.data.username]
  );
  const user = users[0];
  if (!user || !user.is_active || !(await bcrypt.compare(input.data.password, user.password_hash))) {
    response.status(401).json({ error: "INVALID_CREDENTIALS", message: "نام کاربری یا رمز عبور اشتباه است." });
    return;
  }

  const [assignedPoints] = await database.execute<AssignedPointRow[]>(
    `SELECT sp.id, sp.code, sp.name, sp.point_type, d.name AS department_name
     FROM user_service_points usp
     JOIN service_points sp ON sp.id = usp.service_point_id
     JOIN departments d ON d.id = sp.department_id
     JOIN service_stages ss ON ss.id = sp.stage_id
     WHERE usp.user_id = ? AND sp.is_active = 1 AND d.is_active = 1 AND ss.is_active = 1
     ORDER BY d.display_order, sp.display_order, sp.id`,
    [user.id]
  );

  if (assignedPoints.length > 1 && input.data.servicePointId === undefined) {
    response.status(409).json({
      error: "SERVICE_POINT_SELECTION_REQUIRED",
      message: "برای ورود، محل خدمت این نشست را انتخاب کنید.",
      servicePoints: assignedPoints.map((point) => ({
        id: point.id,
        code: point.code,
        name: point.name,
        departmentName: point.department_name,
        pointType: point.point_type
      }))
    });
    return;
  }

  const selectedPointId = input.data.servicePointId
    ?? (assignedPoints.length === 1 ? assignedPoints[0]!.id : null);

  if (selectedPointId !== null && !assignedPoints.some((point) => point.id === selectedPointId)) {
    response.status(403).json({
      error: "SERVICE_POINT_NOT_ASSIGNED",
      message: "این محل خدمت به حساب کاربری شما اختصاص داده نشده است."
    });
    return;
  }

  const sessionId = randomUUID();
  const expiresAt = new Date(Date.now() + 8 * 60 * 60 * 1000);
  const token = jwt.sign({ sid: sessionId }, env.AUTH_JWT_SECRET, {
    subject: String(user.id),
    expiresIn: 8 * 60 * 60
  });
  const tokenHash = createHash("sha256").update(token).digest("hex");

  await database.execute(
    "INSERT INTO auth_sessions (id, user_id, service_point_id, token_hash, expires_at) VALUES (?, ?, ?, ?, ?)",
    [sessionId, user.id, selectedPointId, tokenHash, expiresAt]
  );
  await database.execute("UPDATE users SET last_login_at = CURRENT_TIMESTAMP(3) WHERE id = ?", [user.id]);

  response.status(200).json({
    accessToken: token,
    tokenType: "Bearer",
    expiresIn: 28800,
    user: {
      id: user.id,
      username: user.username,
      displayName: user.display_name,
      servicePointId: selectedPointId,
      servicePoint: assignedPoints.find((point) => point.id === selectedPointId) ?? null
    }
  });
});

router.get("/me", authenticate, (request, response) => {
  response.json({ user: request.auth });
});

router.post("/logout", authenticate, async (request, response) => {
  const sessionId = request.authSessionId;
  if (!sessionId) {
    response.status(401).json({ error: "UNAUTHENTICATED", message: "نشست معتبر نیست." });
    return;
  }

  await database.execute(
    "UPDATE auth_sessions SET revoked_at = CURRENT_TIMESTAMP(3) WHERE id = ? AND revoked_at IS NULL",
    [sessionId]
  );
  response.status(204).send();
});

export const authRouter = router;
