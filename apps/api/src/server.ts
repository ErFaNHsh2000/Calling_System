import dotenv from "dotenv";
import { fileURLToPath } from "node:url";

const envPath = fileURLToPath(new URL("../../../.env", import.meta.url));
dotenv.config({ path: envPath });
import http from "node:http";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import { Server as SocketIOServer } from "socket.io";

const app = express();
const server = http.createServer(app);

const port = Number(process.env.PORT ?? 4000);
const webOrigin = process.env.WEB_ORIGIN ?? "http://localhost:5173";

app.use(helmet());
app.use(cors({ origin: webOrigin }));
app.use(express.json());

app.get("/api/health", (_request, response) => {
  response.status(200).json({
    status: "ok",
    service: "calling-system-api",
    timestamp: new Date().toISOString()
  });
});

const io = new SocketIOServer(server, {
  cors: {
    origin: webOrigin,
    methods: ["GET", "POST"]
  }
});

io.on("connection", (socket) => {
  socket.emit("system:connected", {
    message: "Connected to Calling System realtime gateway"
  });
});

server.listen(port, "0.0.0.0", () => {
  console.log(`Calling System API listening on http://0.0.0.0:${port}`);
});
