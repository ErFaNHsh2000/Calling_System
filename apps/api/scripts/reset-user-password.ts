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

interface UserRow extends RowDataPacket {
  id: number;
  username: string;
  is_active: number;
}

function readLine(prompt: string): Promise<string> {
  if (!stdin.isTTY) throw new Error("Run this command in an interactive terminal.");
  stdout.write(prompt);
  return new Promise((resolve, reject) => {
    let value = "";
    const onData = (chunk: Buffer) => {
      for (const byte of chunk) {
        if (byte === 3) {
          stdin.off("data", onData);
          stdin.setRawMode?.(false);
          stdin.pause();
          stdout.write("\\n");
          reject(new Error("Operation cancelled."));
          return;
        }
        if (byte === 13 || byte === 10) {
          stdin.off("data", onData);
          stdin.setRawMode?.(false);
          stdin.pause();
          stdout.write("\n");
          resolve(value);
          return;
        }
        if (byte === 8 || byte === 127) value = value.slice(0, -1);
        else if (byte >= 32 && byte <= 126) value += String.fromCharCode(byte);
      }
    };
    stdin.setRawMode?.(true);
    stdin.resume();
    stdin.on("data", onData);
  });
}

async function readHidden(prompt: string): Promise<string> {
  return readLine(prompt);
}

try {
  const username = (await readLine("Username to reset: ")).trim();
  if (!/^[a-zA-Z0-9._-]{3,100}$/.test(username)) {
    throw new Error("Username format is invalid.");
  }

  const [rows] = await connection.execute<UserRow[]>(
    "SELECT id, username, is_active FROM users WHERE username = ? LIMIT 1",
    [username]
  );
  const user = rows[0];
  if (!user || !user.is_active) {
    throw new Error("Active user was not found. No changes were made.");
  }

  const password = await readHidden("New password (hidden): ");
  const confirmation = await readHidden("Confirm new password (hidden): ");
  if (password !== confirmation) throw new Error("Passwords do not match. No changes were made.");
  if (password.length < 5 || password.length > 200) {
    throw new Error("Password must be between 5 and 200 characters.");
  }

  const passwordHash = await bcrypt.hash(password, 12);
  await connection.beginTransaction();
  try {
    const [updated] = await connection.execute<ResultSetHeader>(
      "UPDATE users SET password_hash = ?, updated_at = CURRENT_TIMESTAMP(3) WHERE id = ? AND is_active = TRUE",
      [passwordHash, user.id]
    );
    if (updated.affectedRows !== 1) throw new Error("Password was not updated.");

    await connection.execute(
      "UPDATE auth_sessions SET revoked_at = CURRENT_TIMESTAMP(3) WHERE user_id = ? AND revoked_at IS NULL",
      [user.id]
    );
    await connection.execute(
      "INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, metadata) VALUES (NULL, 'user_password_reset_cli', 'user', ?, JSON_OBJECT('username', ?))",
      [user.id, user.username]
    );
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  }

  console.log(`Password reset successfully for ${user.username}.`);
  console.log("All existing sessions for this account have been revoked.");
} finally {
  await connection.end();
}
