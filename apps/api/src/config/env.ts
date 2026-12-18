import dotenv from "dotenv";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const envPath = fileURLToPath(new URL("../../../../.env", import.meta.url));
dotenv.config({ path: envPath });

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  WEB_ORIGIN: z.string().url().default("http://localhost:5173"),
  DATABASE_URL: z.string().url().refine((value) => value.startsWith("mysql://"), {
    message: "DATABASE_URL must use the mysql:// protocol."
  }),
  CLINIC_TIMEZONE: z.string().default("Asia/Tehran"),
  AUTH_JWT_SECRET: z.string().min(32, "AUTH_JWT_SECRET must contain at least 32 characters.")
});

const parsedEnv = envSchema.safeParse(process.env);

if (!parsedEnv.success) {
  const details = parsedEnv.error.issues
    .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
    .join("; ");
  throw new Error(`Invalid environment configuration: ${details}`);
}

export const env = parsedEnv.data;
