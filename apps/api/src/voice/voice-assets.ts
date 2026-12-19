import { EdgeTTS } from "node-edge-tts";
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const voiceDirectory = fileURLToPath(new URL("../../uploads/voice/", import.meta.url));
const voiceOptions = {
  voice: "fa-IR-FaridNeural",
  lang: "fa-IR",
  outputFormat: "audio-24khz-96kbitrate-mono-mp3",
  rate: "+5%",
  volume: "+100%",
  timeout: 30000
} as const;

function toPersianDigits(value: number): string {
  return String(value).replace(/[0-9]/g, (digit) => "۰۱۲۳۴۵۶۷۸۹"[Number(digit)]!);
}

async function fileExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function ensureAudio(relativePath: string, text: string): Promise<void> {
  const audioPath = join(voiceDirectory, relativePath);
  const metadataPath = `${audioPath}.json`;
  await mkdir(dirname(audioPath), { recursive: true });

  if (await fileExists(audioPath) && await fileExists(metadataPath)) {
    try {
      const metadata = JSON.parse(await readFile(metadataPath, "utf8")) as { text?: string };
      if (metadata.text === text) return;
    } catch {
      // Regenerate if the metadata is missing or invalid.
    }
  }

  const temporaryAudioPath = `${audioPath}.tmp.mp3`;
  const temporaryMetadataPath = `${metadataPath}.tmp`;
  const tts = new EdgeTTS(voiceOptions);
  await tts.ttsPromise(text, temporaryAudioPath);
  await writeFile(temporaryMetadataPath, JSON.stringify({ text, voice: voiceOptions.voice }, null, 2), "utf8");
  await rename(temporaryAudioPath, audioPath);
  await rename(temporaryMetadataPath, metadataPath);
}

export async function ensureAnnouncementAssets(servicePointId: number, servicePointName: string, ticketNumber: number) {
  if (!Number.isSafeInteger(servicePointId) || servicePointId <= 0) throw new Error("Invalid service point id.");
  if (!Number.isSafeInteger(ticketNumber) || ticketNumber < 0 || ticketNumber > 99999) {
    throw new Error("Ticket number must be between 0 and 99999.");
  }

  const numberFile = `numbers/${ticketNumber}.mp3`;
  const destinationFile = `destinations/${servicePointId}.mp3`;
  await Promise.all([
    ensureAudio("phrases/number.mp3", "شماره"),
    ensureAudio("phrases/to.mp3", "به"),
    ensureAudio(numberFile, toPersianDigits(ticketNumber)),
    ensureAudio(destinationFile, servicePointName.trim())
  ]);

  return {
    parts: [
      "/uploads/voice/phrases/number.mp3",
      `/uploads/voice/${numberFile}`,
      "/uploads/voice/phrases/to.mp3",
      `/uploads/voice/${destinationFile}`
    ]
  };
}

export async function ensureDestinationAudio(servicePointId: number, servicePointName: string): Promise<void> {
  await ensureAudio(`destinations/${servicePointId}.mp3`, servicePointName.trim());
}
