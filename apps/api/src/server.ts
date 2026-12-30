import { env } from "./config/env.js";
import http from "node:http";
import { fileURLToPath } from "node:url";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import { displayManagementRouter } from "./display/display-management.routes.js";
import { Server as SocketIOServer } from "socket.io";
import { database } from "./db/pool.js";
import { authRouter } from "./auth/auth.routes.js";
import { usersRouter } from "./users/users.routes.js";
import { displaySettingsRouter } from "./display/display-settings.routes.js";
import { departmentsRouter } from "./departments/departments.routes.js";
import { queueRouter } from "./queue/queue.routes.js";
import { queueOperationsRouter } from "./queue/queue.operations.routes.js";
import { queueReadRouter } from "./queue/queue.read.routes.js";
import { configureQueueEventPublisher } from "./realtime/queue-events.js";
import { voiceRouter } from "./voice/voice.routes.js";
import { startDailyServiceDayLifecycle } from "./queue/daily-service-day.lifecycle.js";
import { reportsRouter } from "./reports/reports.routes.js";

const app = express();
const server = http.createServer(app);

app.use(helmet());
app.use(cors({ origin: env.WEB_ORIGIN }));
app.use(express.json({ limit: "12mb" }));
app.use("/uploads", express.static(fileURLToPath(new URL("../uploads/", import.meta.url))));
app.use("/api/auth", authRouter);
app.use("/api/admin/users", usersRouter);
app.use("/api/admin/display-settings", displaySettingsRouter);
app.use("/api/display", displayManagementRouter);
app.use("/api/admin/departments", departmentsRouter);
app.use("/api/queue", queueRouter);
app.use("/api/queue", queueOperationsRouter);
app.use("/api/queue", queueReadRouter);
app.use("/api/voice", voiceRouter);
app.use("/api/admin/reports", reportsRouter);

app.get("/api/health", (_request, response) => {
  response.status(200).json({
    status: "ok",
    service: "calling-system-api",
    timestamp: new Date().toISOString()
  });
});

app.get("/api/health/ready", async (_request, response) => {
  try {
    await database.query("SELECT 1");
    response.status(200).json({
      status: "ready",
      service: "calling-system-api",
      database: "connected",
      timestamp: new Date().toISOString()
    });
  } catch {
    response.status(503).json({
      status: "not_ready",
      service: "calling-system-api",
      database: "unavailable",
      timestamp: new Date().toISOString()
    });
  }
});

const io = new SocketIOServer(server, {
  cors: {
    origin: env.WEB_ORIGIN,
    methods: ["GET", "POST"]
  }
});

configureQueueEventPublisher((event) => {
  io.emit("queue:updated", event);
});

io.on("connection", (socket) => {
  socket.emit("system:connected", {
    message: "Connected to Calling System realtime gateway"
  });
});

const stopDailyServiceDayLifecycle = startDailyServiceDayLifecycle();

server.listen(env.PORT, "0.0.0.0", () => {
  console.log(`Calling System API listening on http://0.0.0.0:${env.PORT}`);
});

async function shutdown(signal: string) {
  console.log(`${signal} received. Shutting down Calling System API...`);
  stopDailyServiceDayLifecycle();
  io.close(() => {
    void database.end().then(() => process.exit(0));
  });
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
