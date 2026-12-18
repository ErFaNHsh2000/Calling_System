import type { NextFunction, Request, Response } from "express";
import { createHash } from "node:crypto";
import jwt, { type JwtPayload } from "jsonwebtoken";
import type { RowDataPacket } from "mysql2";
import { env } from "../config/env.js";
import { database } from "../db/pool.js";

interface SessionRow extends RowDataPacket {
  id: string;
  user_id: number;
  username: string;
  display_name: string;
  role_code: string | null;
  service_point_id: number | null;
}

interface AccessTokenPayload extends JwtPayload {
  sid: string;
}

export async function authenticate(request: Request, response: Response, next: NextFunction) {
  const authorization = request.header("authorization");
  const token = authorization?.startsWith("Bearer ") ? authorization.slice(7) : null;
  if (!token) {
    response.status(401).json({ error: "UNAUTHENTICATED", message: "ابتدا وارد حساب کاربری شوید." });
    return;
  }

  try {
    const payload = jwt.verify(token, env.AUTH_JWT_SECRET) as AccessTokenPayload;
    if (typeof payload.sub !== "string" || typeof payload.sid !== "string") {
      response.status(401).json({ error: "INVALID_TOKEN", message: "توکن معتبر نیست." });
      return;
    }

    const tokenHash = createHash("sha256").update(token).digest("hex");
    const [rows] = await database.execute<SessionRow[]>(
      `SELECT s.id, s.user_id, u.username, u.display_name,
              r.code AS role_code, s.service_point_id
       FROM auth_sessions s
       JOIN users u ON u.id = s.user_id
       LEFT JOIN user_roles ur ON ur.user_id = u.id
       LEFT JOIN roles r ON r.id = ur.role_id
       LEFT JOIN user_service_points usp
         ON usp.user_id = u.id AND usp.service_point_id = s.service_point_id
       LEFT JOIN service_points sp
         ON sp.id = s.service_point_id AND sp.is_active = 1
       LEFT JOIN departments d ON d.id = sp.department_id AND d.is_active = 1
       LEFT JOIN service_stages ss ON ss.id = sp.stage_id AND ss.is_active = 1
       WHERE s.id = ? AND s.token_hash = ? AND s.revoked_at IS NULL
         AND s.expires_at > CURRENT_TIMESTAMP(3) AND u.is_active = 1
         AND (s.service_point_id IS NULL OR
              (usp.service_point_id IS NOT NULL AND sp.id IS NOT NULL
               AND d.id IS NOT NULL AND ss.id IS NOT NULL))`,
      [payload.sid, tokenHash]
    );

    if (rows.length === 0) {
      response.status(401).json({ error: "SESSION_EXPIRED", message: "نشست معتبر نیست یا منقضی شده است." });
      return;
    }

    const first = rows[0]!;
    request.auth = {
      id: first.user_id,
      username: first.username,
      displayName: first.display_name,
      roles: [...new Set(rows.flatMap((row) => row.role_code ? [row.role_code] : []))],
      servicePointIds: first.service_point_id === null ? [] : [first.service_point_id]
    };
    request.authSessionId = first.id;
    next();
  } catch {
    response.status(401).json({ error: "INVALID_TOKEN", message: "توکن نامعتبر یا منقضی شده است." });
  }
}

export function requireRoles(...allowedRoles: string[]) {
  return (request: Request, response: Response, next: NextFunction) => {
    if (!request.auth) {
      response.status(401).json({ error: "UNAUTHENTICATED", message: "ابتدا وارد حساب کاربری شوید." });
      return;
    }
    if (!request.auth.roles.some((role) => allowedRoles.includes(role))) {
      response.status(403).json({ error: "FORBIDDEN", message: "اجازه دسترسی به این بخش را ندارید." });
      return;
    }
    next();
  };
}
