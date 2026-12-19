import { Router } from "express";
import { z } from "zod";
import type { RowDataPacket } from "mysql2";
import { database } from "../db/pool.js";
import { ensureAnnouncementAudio } from "./voice-assets.js";

interface ServicePointNameRow extends RowDataPacket {
  id: number;
  name: string;
}

const router = Router();
const requestSchema = z.object({
  servicePointId: z.coerce.number().int().positive(),
  number: z.coerce.number().int().min(0).max(99999)
});

router.get("/public/assets", async (request, response) => {
  const input = requestSchema.safeParse(request.query);
  if (!input.success) {
    response.status(400).json({ error: "INVALID_VOICE_REQUEST", message: "اطلاعات فراخوانی صوتی معتبر نیست." });
    return;
  }

  const [rows] = await database.execute<ServicePointNameRow[]>(
    "SELECT id, name FROM service_points WHERE id = ? AND is_active = 1",
    [input.data.servicePointId]
  );
  const servicePoint = rows[0];
  if (!servicePoint) {
    response.status(404).json({ error: "SERVICE_POINT_NOT_FOUND", message: "محل خدمت فعال پیدا نشد." });
    return;
  }

  try {
    const audioUrl = await ensureAnnouncementAudio(servicePoint.id, servicePoint.name, input.data.number);
    response.setHeader("Cache-Control", "no-store");
    response.json({ audioUrl });
  } catch (error) {
    console.error("Voice asset generation failed:", error);
    response.status(503).json({
      error: "VOICE_GENERATION_FAILED",
      message: "تولید فایل صوتی انجام نشد. اتصال اینترنت و سرویس تولید صدا را بررسی کنید."
    });
  }
});

export const voiceRouter = router;
