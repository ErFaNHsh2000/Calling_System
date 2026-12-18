import dotenv from "dotenv";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import bcrypt from "bcryptjs";
import mysql from "mysql2/promise";
import type { ResultSetHeader } from "mysql2";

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

async function readHidden(prompt: string): Promise<string> {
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
        else if (byte >= 32) value += String.fromCharCode(byte);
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

const rl = createInterface({ input: stdin, output: stdout });
let lockAcquired = false;
try {
  const username = (await rl.question("Admin username: ")).trim();
  const displayName = (await rl.question("Admin display name: ")).trim();
  rl.close();

  if (!/^[a-zA-Z0-9._-]{3,100}$/.test(username)) {
    throw new Error("Username must be 3-100 characters and use letters, numbers, dot, underscore or hyphen.");
  }
  if (displayName.length < 2 || displayName.length > 150) {
    throw new Error("Display name must be between 2 and 150 characters.");
  }

  const password = await readHidden("Admin password (hidden): ");
  if (password.length < 12 || password.length > 200) {
    throw new Error("Password must be between 12 and 200 characters.");
  }

  const [lockRows] = await connection.query("SELECT GET_LOCK('calling_system_bootstrap_admin', 10) AS acquired");
  const acquired = (lockRows as Array<{ acquired: number }>)[0]?.acquired === 1;
  if (!acquired) throw new Error("Could not acquire the admin setup lock. Try again.");
  lockAcquired = true;

  const [adminRows] = await connection.execute(
    "SELECT u.id FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id WHERE r.code = 'admin' LIMIT 1"
  );
  if ((adminRows as unknown[]).length > 0) {
    throw new Error("An administrator already exists. The initial admin command can only run once.");
  }

  const passwordHash = await bcrypt.hash(password, 12);
  await connection.beginTransaction();
  try {
    const [insertUser] = await connection.execute(
      "INSERT INTO users (username, password_hash, display_name) VALUES (?, ?, ?)",
      [username, passwordHash, displayName]
    );
    const userId = (insertUser as ResultSetHeader).insertId;
    const [roleRows] = await connection.execute("SELECT id FROM roles WHERE code = 'admin' LIMIT 1");
    const roleId = (roleRows as Array<{ id: number }>)[0]?.id;
    if (!roleId) throw new Error("Admin role is missing. Run database migrations first.");
    await connection.execute("INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)", [userId, roleId]);
    await connection.execute(
      "INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, metadata) VALUES (NULL, 'bootstrap_admin_created', 'user', ?, JSON_OBJECT('username', ?))",
      [userId, username]
    );
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  }

  console.log("Initial administrator created successfully.");
  console.log("Keep the credentials secure. This setup command cannot create another administrator.");
} finally {
  rl.close();
  if (lockAcquired) await connection.query("SELECT RELEASE_LOCK('calling_system_bootstrap_admin')");
  await connection.end();
}
