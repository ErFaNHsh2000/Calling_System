import { randomUUID } from "node:crypto";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Router } from "express";
import { z } from "zod";
import type { ResultSetHeader, RowDataPacket } from "mysql2";
import { database } from "../db/pool.js";
import { authenticate, requireRoles } from "../auth/auth.middleware.js";

interface GroupRow extends RowDataPacket {
  id: number; code: string; name: string; display_order: number; is_active: number;
}
interface SlideRow extends RowDataPacket {
  id: number; image_path: string; title: string | null; display_order: number;
  duration_seconds: number; is_active: number;
}
interface IdRow extends RowDataPacket { id: number; }
const router = Router();
const uploadDirectory = fileURLToPath(new URL("../../uploads/display-slides/", import.meta.url));

const groupCreateSchema = z.object({
  name: z.string().trim().min(1).max(150),
  displayOrder: z.number().int().min(0).max(10000).default(0)
}).strict();
const groupUpdateSchema = z.object({
  name: z.string().trim().min(1).max(150).optional(),
  displayOrder: z.number().int().min(0).max(10000).optional(),
  isActive: z.boolean().optional()
}).strict().refine((value) => Object.keys(value).length > 0);
const stageGroupSchema = z.object({
  displayGroupId: z.number().int().positive().nullable()
}).strict();
const slideCreateSchema = z.object({
  imageData: z.string().min(1).max(11_200_000),
  title: z.string().trim().max(180).optional().default(""),
  displayOrder: z.number().int().min(0).max(10000).default(0),
  durationSeconds: z.number().int().min(3).max(60).default(8)
}).strict();
const slideUpdateSchema = z.object({
  title: z.string().trim().max(180).nullable().optional(),
  displayOrder: z.number().int().min(0).max(10000).optional(),
  durationSeconds: z.number().int().min(3).max(60).optional(),
  isActive: z.boolean().optional()
}).strict().refine((value) => Object.keys(value).length > 0);

function parseId(value: string): number | null {
  if (!/^\d+$/.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}
function serializeGroup(row: GroupRow) {
  return { id: row.id, code: row.code, name: row.name, displayOrder: row.display_order, isActive: Boolean(row.is_active) };
}
function serializeSlide(row: SlideRow) {
  return { id: row.id, imageUrl: row.image_path, title: row.title, displayOrder: row.display_order, durationSeconds: row.duration_seconds, isActive: Boolean(row.is_active) };
}

router.get("/public/slides", async (_request, response) => {
  const [rows] = await database.execute<SlideRow[]>(
    "SELECT id, image_path, title, display_order, duration_seconds, is_active FROM display_slides WHERE is_active = 1 ORDER BY display_order, id"
  );
  response.json({ slides: rows.map(serializeSlide) });
});

router.use(authenticate, requireRoles("admin"));

router.get("/groups", async (_request, response) => {
  const [rows] = await database.execute<GroupRow[]>(
    "SELECT id, code, name, display_order, is_active FROM display_groups ORDER BY display_order, id"
  );
  response.json({ groups: rows.map(serializeGroup) });
});

router.post("/groups", async (request, response) => {
  const input = groupCreateSchema.safeParse(request.body);
  if (!input.success) {
    response.status(400).json({ error: "VALIDATION_ERROR", message: "اطلاعات گروه نمایشی معتبر نیست.", details: input.error.flatten() });
    return;
  }
  const code = `display-${randomUUID()}`;
  const [result] = await database.execute<ResultSetHeader>(
    "INSERT INTO display_groups (code, name, display_order) VALUES (?, ?, ?)",
    [code, input.data.name, input.data.displayOrder]
  );
  await database.execute(
    "INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, metadata) VALUES (?, 'display_group_created', 'display_group', ?, ?)",
    [request.auth!.id, result.insertId, JSON.stringify(input.data)]
  );
  response.status(201).json({ group: { id: result.insertId, code, ...input.data, isActive: true } });
});

router.patch("/groups/:groupId", async (request, response) => {
  const id = parseId(request.params.groupId ?? "");
  if (!id) {
    response.status(400).json({ error: "INVALID_GROUP_ID", message: "شناسه گروه معتبر نیست." });
    return;
  }
  const input = groupUpdateSchema.safeParse(request.body);
  if (!input.success) {
    response.status(400).json({ error: "VALIDATION_ERROR", message: "اطلاعات گروه معتبر نیست.", details: input.error.flatten() });
    return;
  }
  const value = input.data;
  const [result] = await database.execute<ResultSetHeader>(
    `UPDATE display_groups SET name = COALESCE(?, name),
       display_order = COALESCE(?, display_order), is_active = COALESCE(?, is_active)
     WHERE id = ?`,
    [value.name ?? null, value.displayOrder ?? null, value.isActive === undefined ? null : value.isActive ? 1 : 0, id]
  );
  if (!result.affectedRows) {
    response.status(404).json({ error: "GROUP_NOT_FOUND", message: "گروه نمایشی پیدا نشد." });
    return;
  }
  response.json({ message: "گروه نمایشی به‌روزرسانی شد." });
});

router.delete("/groups/:groupId", async (request, response) => {
  const id = parseId(request.params.groupId ?? "");
  if (!id) {
    response.status(400).json({ error: "INVALID_GROUP_ID", message: "شناسه گروه معتبر نیست." });
    return;
  }
  const [assigned] = await database.execute<IdRow[]>(
    "SELECT id FROM service_stages WHERE display_group_id = ? LIMIT 1", [id]
  );
  if (assigned.length) {
    response.status(409).json({ error: "GROUP_IN_USE", message: "ابتدا مراحل خدمت متصل به این گروه را به گروه دیگری منتقل کنید؛ سپس گروه را حذف کنید." });
    return;
  }
  const [result] = await database.execute<ResultSetHeader>("DELETE FROM display_groups WHERE id = ?", [id]);
  if (!result.affectedRows) {
    response.status(404).json({ error: "GROUP_NOT_FOUND", message: "گروه نمایشی پیدا نشد." });
    return;
  }
  response.json({ message: "گروه نمایشی حذف شد." });
});

router.patch("/stages/:stageId/group", async (request, response) => {
  const stageId = parseId(request.params.stageId ?? "");
  if (!stageId) {
    response.status(400).json({ error: "INVALID_STAGE_ID", message: "شناسه مرحله معتبر نیست." });
    return;
  }
  const input = stageGroupSchema.safeParse(request.body);
  if (!input.success) {
    response.status(400).json({ error: "VALIDATION_ERROR", message: "گروه انتخاب‌شده معتبر نیست." });
    return;
  }
  if (input.data.displayGroupId !== null) {
    const [groups] = await database.execute<IdRow[]>(
      "SELECT id FROM display_groups WHERE id = ? AND is_active = 1", [input.data.displayGroupId]
    );
    if (!groups.length) {
      response.status(400).json({ error: "DISPLAY_GROUP_UNAVAILABLE", message: "گروه انتخاب‌شده وجود ندارد یا غیرفعال است." });
      return;
    }
  }
  const [result] = await database.execute<ResultSetHeader>(
    "UPDATE service_stages SET display_group_id = ? WHERE id = ?",
    [input.data.displayGroupId, stageId]
  );
  if (!result.affectedRows) {
    response.status(404).json({ error: "STAGE_NOT_FOUND", message: "مرحله خدمت پیدا نشد." });
    return;
  }
  response.json({ message: "گروه نمایشی مرحله ذخیره شد." });
});

router.get("/slides", async (_request, response) => {
  const [rows] = await database.execute<SlideRow[]>(
    "SELECT id, image_path, title, display_order, duration_seconds, is_active FROM display_slides ORDER BY display_order, id"
  );
  response.json({ slides: rows.map(serializeSlide) });
});

router.post("/slides", async (request, response) => {
  const input = slideCreateSchema.safeParse(request.body);
  if (!input.success) {
    response.status(400).json({ error: "VALIDATION_ERROR", message: "اطلاعات تصویر معتبر نیست یا حجم آن بیش از حد مجاز است.", details: input.error.flatten() });
    return;
  }
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(input.data.imageData);
  if (!match) {
    response.status(400).json({ error: "INVALID_IMAGE", message: "فقط تصویرهای JPG، PNG یا WebP قابل بارگذاری هستند." });
    return;
  }
  const mime = match[1]!;
  const extension = mime === "image/jpeg" ? "jpg" : mime === "image/png" ? "png" : "webp";
  const bytes = Buffer.from(match[2]!, "base64");
  if (!bytes.length || bytes.length > 8 * 1024 * 1024) {
    response.status(413).json({ error: "IMAGE_TOO_LARGE", message: "حجم تصویر باید حداکثر ۸ مگابایت باشد." });
    return;
  }
  await mkdir(uploadDirectory, { recursive: true });
  const filename = `${randomUUID()}.${extension}`;
  const relativePath = `/uploads/display-slides/${filename}`;
  await writeFile(resolve(uploadDirectory, filename), bytes, { flag: "wx" });
  try {
    const [result] = await database.execute<ResultSetHeader>(
      "INSERT INTO display_slides (image_path, title, display_order, duration_seconds) VALUES (?, ?, ?, ?)",
      [relativePath, input.data.title || null, input.data.displayOrder, input.data.durationSeconds]
    );
    response.status(201).json({ slide: { id: result.insertId, imageUrl: relativePath, title: input.data.title || null, displayOrder: input.data.displayOrder, durationSeconds: input.data.durationSeconds, isActive: true } });
  } catch (error) {
    await unlink(resolve(uploadDirectory, filename)).catch(() => undefined);
    throw error;
  }
});

router.patch("/slides/:slideId", async (request, response) => {
  const id = parseId(request.params.slideId ?? "");
  if (!id) {
    response.status(400).json({ error: "INVALID_SLIDE_ID", message: "شناسه تصویر معتبر نیست." });
    return;
  }
  const input = slideUpdateSchema.safeParse(request.body);
  if (!input.success) {
    response.status(400).json({ error: "VALIDATION_ERROR", message: "تنظیمات تصویر معتبر نیست." });
    return;
  }
  const value = input.data;
  const [result] = await database.execute<ResultSetHeader>(
    `UPDATE display_slides SET title = CASE WHEN ? = 1 THEN ? ELSE title END,
       display_order = COALESCE(?, display_order),
       duration_seconds = COALESCE(?, duration_seconds),
       is_active = COALESCE(?, is_active) WHERE id = ?`,
    [value.title !== undefined ? 1 : 0, value.title ?? null, value.displayOrder ?? null,
      value.durationSeconds ?? null, value.isActive === undefined ? null : value.isActive ? 1 : 0, id]
  );
  if (!result.affectedRows) {
    response.status(404).json({ error: "SLIDE_NOT_FOUND", message: "تصویر پیدا نشد." });
    return;
  }
  response.json({ message: "تنظیمات تصویر ذخیره شد." });
});

router.delete("/slides/:slideId", async (request, response) => {
  const id = parseId(request.params.slideId ?? "");
  if (!id) {
    response.status(400).json({ error: "INVALID_SLIDE_ID", message: "شناسه تصویر معتبر نیست." });
    return;
  }
  const [rows] = await database.execute<SlideRow[]>(
    "SELECT id, image_path, title, display_order, duration_seconds, is_active FROM display_slides WHERE id = ?", [id]
  );
  const slide = rows[0];
  if (!slide) {
    response.status(404).json({ error: "SLIDE_NOT_FOUND", message: "تصویر پیدا نشد." });
    return;
  }
  await database.execute("DELETE FROM display_slides WHERE id = ?", [id]);
  const filename = slide.image_path.startsWith("/uploads/display-slides/")
    ? slide.image_path.slice("/uploads/display-slides/".length) : "";
  if (filename && /^[a-zA-Z0-9-]+\.(?:jpg|png|webp)$/.test(filename)) {
    await unlink(resolve(uploadDirectory, filename)).catch(() => undefined);
  }
  response.json({ message: "تصویر حذف شد." });
});

export const displayManagementRouter = router;
