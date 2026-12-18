import dotenv from "dotenv";
import { fileURLToPath } from "node:url";
import { readdir, readFile } from "node:fs/promises";
import mysql from "mysql2/promise";

const envPath = fileURLToPath(new URL("../../../.env", import.meta.url));
dotenv.config({ path: envPath });

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error("DATABASE_URL is not configured. Copy .env.example to .env and set the MySQL connection.");
}

const parsedUrl = new URL(databaseUrl);
const databaseName = decodeURIComponent(parsedUrl.pathname.replace(/^\//, ""));
if (!databaseName) {
  throw new Error("DATABASE_URL must include a database name.");
}

const connection = await mysql.createConnection({
  host: parsedUrl.hostname,
  port: Number(parsedUrl.port || 3306),
  user: decodeURIComponent(parsedUrl.username),
  password: decodeURIComponent(parsedUrl.password),
  database: databaseName,
  multipleStatements: true,
  charset: "utf8mb4"
});

try {
  await connection.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename VARCHAR(255) NOT NULL,
      applied_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
      PRIMARY KEY (filename)
    ) ENGINE=InnoDB
  `);

  const migrationDirectory = fileURLToPath(new URL("../database/migrations/", import.meta.url));
  const filenames = (await readdir(migrationDirectory))
    .filter((filename) => /^\d+_[\w-]+\.sql$/.test(filename))
    .sort();

  for (const filename of filenames) {
    const [rows] = await connection.execute(
      "SELECT filename FROM schema_migrations WHERE filename = ?",
      [filename]
    );
    if (Array.isArray(rows) && rows.length > 0) {
      console.log(`Migration already applied: ${filename}`);
      continue;
    }

    const migrationSql = await readFile(new URL(filename, `file:///${migrationDirectory.replace(/\\/g, "/")}`), "utf8");
    await connection.query(migrationSql);
    await connection.execute(
      "INSERT INTO schema_migrations (filename) VALUES (?)",
      [filename]
    );
    console.log(`Applied migration: ${filename}`);
  }
} finally {
  await connection.end();
}
