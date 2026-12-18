import { env } from "../config/env.js";
import mysql from "mysql2/promise";

const parsedUrl = new URL(env.DATABASE_URL);
const databaseName = decodeURIComponent(parsedUrl.pathname.replace(/^\//, ""));

if (!databaseName) {
  throw new Error("DATABASE_URL must include a database name.");
}

export const database = mysql.createPool({
  host: parsedUrl.hostname,
  port: Number(parsedUrl.port || 3306),
  user: decodeURIComponent(parsedUrl.username),
  password: decodeURIComponent(parsedUrl.password),
  database: databaseName,
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  charset: "utf8mb4"
});
