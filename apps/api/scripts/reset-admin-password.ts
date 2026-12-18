import dotenv from "dotenv";
import { fileURLToPath } from "node:url";
import { stdin, stdout } from "node:process";
import bcrypt from "bcryptjs";
import mysql from "mysql2/promise";
import type { ResultSetHeader, RowDataPacket } from "mysql2";

const envPath = fileURLToPath(new URL("../../../.env", import.meta.url));
dotenv.config({ path: envPath });

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is not configured.");

const parsedUrl = new URL(databaseUrl);
const databaseName = decodeURIComponent(parsedUrl.pathname.replace(/^\//, ""));
const connection = await mysql.createConnection({
  host: parsedUrl.hostname,
  port: Number(parsedUrl.port || 3306),
  user: decodeURIComponent(parsedUrl.username),
  password: decodeURIComponent(parsedUrl.password),
  database: databaseName,
  charset: "utf8mb4"
});

function readHidden(prompt: string): Promise<string> {
  if (!stdin.isTTY || typeof stdin.setRawMode !== "function") {
    throw new Error("Run this command in an interactive terminal to enter the password securely.");
  }

  stdout.write(prompt);
  stdin.setRawMode(true);
  stdin.resume();

  return new Promise((resolve, reject) => {
    let value = "";
    const onData = (chunk: Buffer) => {
      for (const byte of chunk) {
        if (byte === 3) {
          cleanup();
          stdout.write("\n");
          reject(new Error("Operation cancelled."));
          return;
        }
        if (byte === 13 || byte === 10) {
          cleanup();
          stdout.write("\n");
          resolve(value);
          return;
        }
        if (byte === 8 || byte === 127) value = value.slice(0, -1);
        else if (byte >= 32 && byte <= 126) value += String.fromCharCode(byte);
      }
    };
    const cleanup = () => {
      stdin.off("data", onData);
      stdin.setRawMode(false);
      stdin.pause();
    };
    stdin.on("data", onData);
  });
}

interface AdminRow extends RowDataPacket {
  id: number;
}

try {
  const [rows] = await connection.execute<AdminRow[]>(
    "SELECT u.id FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id WHERE u.username = ? AND u.is_active = TRUE AND r.code = 'admin' LIMIT 1",
    ["clinicadmin"]
  );

  const admin = rows[0];
  if (!admin) {
    throw new Error("Active administrator clinicadmin was not found. No changes were made.");
  }

  const password = await readHidden("New password for clinicadmin (hidden): ");
  const confirmation = await readHidden("Confirm new password (hidden): ");

  if (password !== confirmation) {
    throw new Error("Passwords do not match. No changes were made.");
  }
  if (password.length < 12 || password.length > 200) {
    throw new Error("Password must be between 12 and 200 characters.");
  }
  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password) || !/[^A-Za-z0-9]/.test(password)) {
    throw new Error("Password must include English letters, numbers, and symbols.");
  }

  const passwordHash = await bcrypt.hash(password, 12);
  await connection.beginTransaction();
  try {
    const [updated] = await connection.execute<ResultSetHeader>(
      "UPDATE users SET password_hash = ?, updated_at = CURRENT_TIMESTAMP(3) WHERE id = ? AND username = ? AND is_active = TRUE",
      [passwordHash, admin.id, "clinicadmin"]
    );

    if (updated.affectedRows !== 1) {
      throw new Error("Administrator password was not updated. No changes were committed.");
    }

    await connection.execute(
      "UPDATE auth_sessions SET revoked_at = CURRENT_TIMESTAMP(3) WHERE user_id = ? AND revoked_at IS NULL",
      [admin.id]
    );

    await connection.execute(
      "INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, metadata) VALUES (NULL, 'admin_password_reset', 'user', ?, JSON_OBJECT('username', ?))",
      [admin.id, "clinicadmin"]
    );

    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  }

  console.log("Administrator password reset successfully for clinicadmin.");
  console.log("Existing sessions for this account have been revoked.");
} finally {
  await connection.end();
}
