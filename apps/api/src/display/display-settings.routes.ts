import { Router } from "express";
import { z } from "zod";
import type { RowDataPacket } from "mysql2";
import { database } from "../db/pool.js";
import { authenticate, requireRoles } from "../auth/auth.middleware.js";

interface DisplaySettingsRow extends RowDataPacket {
  show_clock: number;
  show_waiting_queues: number;
  voice_announcements_enabled: number;
  voice_volume: number | string;
}

const router = Router();
router.use(authenticate, requireRoles("admin"));

const settingsSchema = z.object({
  showClock: z.boolean().optional(),
  showWaitingQueues: z.boolean().optional(),
  voiceAnnouncementsEnabled: z.boolean().optional(),
  voiceVolume: z.number().min(0).max(1).optional()
}).strict().refine((value) => Object.keys(value).length > 0);

function serialize(row: DisplaySettingsRow) {
  return {
    showClock: Boolean(row.show_clock),
    showWaitingQueues: Boolean(row.show_waiting_queues),
    voiceAnnouncementsEnabled: Boolean(row.voice_announcements_enabled),
    voiceVolume: Number(row.voice_volume)
  };
}

router.get("/", async (_request, response) => {
  const [rows] = await database.execute<DisplaySettingsRow[]>(
    "SELECT show_clock, show_waiting_queues, voice_announcements_enabled, voice_volume FROM display_settings WHERE id = 1"
  );
  const row = rows[0];
  if (!row) {
    response.status(503).json({ error: "DISPLAY_SETTINGS_NOT_INITIALIZED", message: "تنظیمات نمایشگر هنوز مقداردهی نشده است. مهاجرت پایگاه داده را اجرا کنید." });
    return;
  }
  response.json({ settings: serialize(row) });
});

router.patch("/", async (request, response) => {
  const input = settingsSchema.safeParse(request.body);
  if (!input.success) {
    response.status(400).json({ error: "VALIDATION_ERROR", message: "مقادیر تنظیمات نمایشگر معتبر نیستند.", details: input.error.flatten() });
    return;
  }

  const value = input.data;
  await database.execute(
    `UPDATE display_settings
     SET show_clock = COALESCE(?, show_clock),
         show_waiting_queues = COALESCE(?, show_waiting_queues),
         voice_announcements_enabled = COALESCE(?, voice_announcements_enabled),
         voice_volume = COALESCE(?, voice_volume)
     WHERE id = 1`,
    [
      value.showClock === undefined ? null : value.showClock ? 1 : 0,
      value.showWaitingQueues === undefined ? null : value.showWaitingQueues ? 1 : 0,
      value.voiceAnnouncementsEnabled === undefined ? null : value.voiceAnnouncementsEnabled ? 1 : 0,
      value.voiceVolume ?? null
    ]
  );
  await database.execute(
    "INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, metadata) VALUES (?, 'display_settings_updated', 'display_settings', 1, ?)",
    [request.auth!.id, JSON.stringify(value)]
  );
  const [rows] = await database.execute<DisplaySettingsRow[]>(
    "SELECT show_clock, show_waiting_queues, voice_announcements_enabled, voice_volume FROM display_settings WHERE id = 1"
  );
  response.json({ settings: serialize(rows[0]!), message: "تنظیمات نمایشگر ذخیره شد." });
});

export const displaySettingsRouter = router;
