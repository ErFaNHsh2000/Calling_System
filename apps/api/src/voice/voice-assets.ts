import { EdgeTTS } from "node-edge-tts";
import { mkdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

const voiceDirectory = fileURLToPath(new URL("../../uploads/voice/", import.meta.url));
const voiceOptions = {
  voice: "fa-IR-FaridNeural",
  lang: "fa-IR",
  outputFormat: "audio-24khz-96kbitrate-mono-mp3",
  rate: "-8%",
  volume: "+100%",
  timeout: 30000
} as const;

const inFlightAudio = new Map<string, Promise<void>>();
let generationQueue: Promise<void> = Promise.resolve();

function toPersianDigits(value: string | number): string {
  return String(value).replace(/[0-9]/g, (digit) => "۰۱۲۳۴۵۶۷۸۹"[Number(digit)]!);
}

async function fileExists(path: string): Promise<boolean> {
  try {
    const info = await stat(path);
    return info.isFile() && info.size > 0;
  } catch {
    return false;
  }
}

function isRateLimitError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /\\b429\\b|too many requests|rate.?limit/i.test(message);
}

const wait = (milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds));

async function generateAudio(audioPath: string, metadataPath: string, text: string): Promise<void> {
  await mkdir(dirname(audioPath), { recursive: true });

  if (await fileExists(audioPath) && await fileExists(metadataPath)) {
    try {
      const metadata = JSON.parse(await readFile(metadataPath, "utf8")) as { text?: string };
      if (metadata.text === text) return;
    } catch {
      // Regenerate if the metadata is missing or invalid.
    }
  }

  // Each attempt gets a unique temporary path. This prevents simultaneous requests
  // from moving or overwriting another request's in-progress audio file.
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const temporaryAudioPath = `${audioPath}.${randomUUID()}.tmp.mp3`;
    const temporaryMetadataPath = `${metadataPath}.${randomUUID()}.tmp`;

    try {
      const tts = new EdgeTTS(voiceOptions);
      await tts.ttsPromise(text, temporaryAudioPath);

      if (!(await fileExists(temporaryAudioPath))) {
        throw new Error("TTS completed without creating the expected audio file.");
      }

      await writeFile(
        temporaryMetadataPath,
        JSON.stringify({ text, voice: voiceOptions.voice, rate: voiceOptions.rate }, null, 2),
        "utf8"
      );

      await rename(temporaryAudioPath, audioPath);
      await rename(temporaryMetadataPath, metadataPath);
      return;
    } catch (error) {
      if (attempt >= 3 || !isRateLimitError(error)) throw error;

      // Edge TTS can temporarily reject bursts with HTTP 429. Back off before retrying.
      const delay = 1000 * 2 ** attempt;
      console.warn(`TTS rate limited; retrying audio generation in ${delay}ms (attempt ${attempt + 2}/4).`);
      await wait(delay);
    } finally {
      await Promise.all([
        unlink(temporaryAudioPath).catch(() => undefined),
        unlink(temporaryMetadataPath).catch(() => undefined)
      ]);
    }
  }
}

async function ensureAudio(relativePath: string, text: string): Promise<void> {
  const audioPath = join(voiceDirectory, relativePath);
  const metadataPath = `${audioPath}.json`;

  const existing = inFlightAudio.get(audioPath);
  if (existing) {
    await existing;
    return;
  }

  // Serialize TTS requests globally to avoid sending bursts to the upstream service.
  const task = generationQueue.then(() => generateAudio(audioPath, metadataPath, text));
  inFlightAudio.set(audioPath, task);
  generationQueue = task.catch(() => undefined);

  try {
    await task;
  } finally {
    if (inFlightAudio.get(audioPath) === task) inFlightAudio.delete(audioPath);
  }
}

export async function ensureAnnouncementAudio(
  servicePointId: number,
  servicePointName: string,
  ticketNumber: number
): Promise<string> {
  if (!Number.isSafeInteger(servicePointId) || servicePointId <= 0) throw new Error("Invalid service point id.");
  if (!Number.isSafeInteger(ticketNumber) || ticketNumber < 0 || ticketNumber > 99999) {
    throw new Error("Ticket number must be between 0 and 99999.");
  }

  const announcement = `شماره ${toPersianDigits(ticketNumber)} به ${toPersianDigits(servicePointName.trim())}`;
  const relativePath = `announcements/${servicePointId}-${ticketNumber}.mp3`;
  await ensureAudio(relativePath, announcement);
  return `/uploads/voice/${relativePath}`;
}

export async function ensureDestinationAudio(servicePointId: number, servicePointName: string): Promise<void> {
  // Keep the destination's latest wording ready; the complete announcement is generated on demand.
  await ensureAudio(`destinations/${servicePointId}.mp3`, toPersianDigits(servicePointName.trim()));
}
