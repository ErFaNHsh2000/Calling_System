import { useCallback, useEffect, useRef, useState } from "react";
import { io } from "socket.io-client";

type DisplayQueue = {
  group: { id: number; name: string };
  lastCalledNumber: number | null;
};

type DisplaySlide = {
  id: number;
  imageUrl: string;
  title: string | null;
  displayOrder: number;
  durationSeconds: number;
  isActive: boolean;
};

type DisplayCall = {
  ticketId: number;
  servicePoint: { id: number; name: string };
  stageTicketNumber: number;
};

type QueueUpdateEvent = { eventType: string; ticketId?: number };

type DisplaySnapshot = {
  serviceDay: { id: number; status: string } | null;
  queues: DisplayQueue[];
  calls: DisplayCall[];
};

type ActiveAnnouncement = {
  call: DisplayCall;
  closing: boolean;
};

const wait = (milliseconds: number) => new Promise<void>((resolve) => window.setTimeout(resolve, milliseconds));

export default function DisplayPage() {
  const [snapshot, setSnapshot] = useState<DisplaySnapshot>({ serviceDay: null, queues: [], calls: [] });
  const [slides, setSlides] = useState<DisplaySlide[]>([]);
  const [currentSlideIndex, setCurrentSlideIndex] = useState(0);
  const [activeAnnouncement, setActiveAnnouncement] = useState<ActiveAnnouncement | null>(null);
  const [displayStarted, setDisplayStarted] = useState(false);
  const [audioUnlockError, setAudioUnlockError] = useState(false);
  const playbackChainRef = useRef<Promise<void>>(Promise.resolve());

  const refreshSnapshot = useCallback(async (announceTicketId?: number) => {
    try {
      const response = await fetch("/api/queue/public/display", { cache: "no-store" });
      if (!response.ok) throw new Error("Display snapshot request failed");
      const data = (await response.json()) as DisplaySnapshot;
      setSnapshot(data);
      if (announceTicketId !== undefined && displayStarted) {
        const called = data.calls?.find((call) => call.ticketId === announceTicketId);
        if (called) {
          playbackChainRef.current = playbackChainRef.current
            .catch(() => undefined)
            .then(async () => {
              setActiveAnnouncement({ call: called, closing: false });
              try {
                const params = new URLSearchParams({
                  servicePointId: String(called.servicePoint.id),
                  number: String(called.stageTicketNumber)
                });
                const voiceResponse = await fetch(`/api/voice/public/assets?${params.toString()}`, { cache: "no-store" });
                if (!voiceResponse.ok) throw new Error("Voice assets could not be prepared.");
                const voiceData = (await voiceResponse.json()) as { audioUrl: string };
                const audio = new Audio(voiceData.audioUrl);
                audio.preload = "auto";
                audio.volume = 1;
                const played = await new Promise<boolean>((resolve) => {
                  audio.onended = () => resolve(true);
                  audio.onerror = () => resolve(false);
                  void audio.play().then(
                    () => undefined,
                    (error: unknown) => {
                      console.error("Announcement playback failed:", error);
                      resolve(false);
                    }
                  );
                });
                if (!played) await wait(3500);
              } catch (error) {
                console.error("Voice announcement failed:", error);
                // Keep the visual call long enough to remain readable if an audio asset fails.
                await wait(3500);
              } finally {
                setActiveAnnouncement({ call: called, closing: true });
                await wait(450);
                setActiveAnnouncement(null);
              }
            });
        }
      }
    } catch {
      // Keep the last successfully received display data visible.
    }
  }, [displayStarted]);

  const refreshSlides = useCallback(async () => {
    try {
      const response = await fetch("/api/display/public/slides", { cache: "no-store" });
      if (!response.ok) throw new Error("Display slides request failed");
      const data = (await response.json()) as { slides: DisplaySlide[] };
      setSlides(data.slides ?? []);
      setCurrentSlideIndex((current) => Math.min(current, Math.max(0, (data.slides?.length ?? 1) - 1)));
    } catch {
      // A slideshow failure must not affect queue data.
    }
  }, []);

  useEffect(() => {
    void refreshSnapshot();
    void refreshSlides();
    const socket = io({ transports: ["websocket", "polling"] });
    socket.on("connect", () => void refreshSnapshot());
    socket.on("queue:updated", (event: QueueUpdateEvent) => {
      if ((event.eventType === "ticket:called" || event.eventType === "ticket:repeated") && event.ticketId !== undefined) {
        void refreshSnapshot(event.ticketId);
      } else {
        void refreshSnapshot();
      }
    });
    const slideRefresh = window.setInterval(() => void refreshSlides(), 30000);
    return () => {
      window.clearInterval(slideRefresh);
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, [refreshSnapshot, refreshSlides]);

  useEffect(() => {
    if (slides.length < 2) return;
    const slide = slides[currentSlideIndex] ?? slides[0]!;
    const timeout = window.setTimeout(
      () => setCurrentSlideIndex((current) => (current + 1) % slides.length),
      slide.durationSeconds * 1000
    );
    return () => window.clearTimeout(timeout);
  }, [slides, currentSlideIndex]);

  const hasOpenDay = snapshot.serviceDay?.status === "open";
  const currentSlide = slides[currentSlideIndex] ?? slides[0];

  const startDisplay = async () => {
    // Request fullscreen directly from the user's tap. Android TV browsers may deny this.
    try {
      if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen();
      }
    } catch (error) {
      console.warn("Fullscreen request was not accepted by this browser:", error);
    }
    // A successful media play inside this tap unlocks subsequent announcement playback in supported Android browsers.
    const sampleRate = 8000;
    const sampleCount = 800;
    const wavBuffer = new ArrayBuffer(44 + sampleCount);
    const wavView = new DataView(wavBuffer);
    const writeText = (offset: number, value: string) => {
      for (let index = 0; index < value.length; index += 1) wavView.setUint8(offset + index, value.charCodeAt(index));
    };
    writeText(0, "RIFF");
    wavView.setUint32(4, 36 + sampleCount, true);
    writeText(8, "WAVE");
    writeText(12, "fmt ");
    wavView.setUint32(16, 16, true);
    wavView.setUint16(20, 1, true);
    wavView.setUint16(22, 1, true);
    wavView.setUint32(24, sampleRate, true);
    wavView.setUint32(28, sampleRate, true);
    wavView.setUint16(32, 1, true);
    wavView.setUint16(34, 8, true);
    writeText(36, "data");
    wavView.setUint32(40, sampleCount, true);
    for (let index = 44; index < 44 + sampleCount; index += 1) wavView.setUint8(index, 128);
    let binary = "";
    const wavBytes = new Uint8Array(wavBuffer);
    for (let index = 0; index < wavBytes.length; index += 1) binary += String.fromCharCode(wavBytes[index]!);
    const unlockAudio = new Audio(`data:audio/wav;base64,${btoa(binary)}`);
    unlockAudio.volume = 0;
    try {
      await unlockAudio.play();
      unlockAudio.pause();
      unlockAudio.currentTime = 0;
      setAudioUnlockError(false);
      setDisplayStarted(true);
    } catch (error) {
      console.error("Could not unlock announcement audio:", error);
      setAudioUnlockError(true);
    }
  };

  if (!displayStarted) {
    return (
      <main className="display-welcome-screen">
        <section className="display-welcome-card">
          <div className="display-welcome-mark" aria-hidden="true">M</div>
          <p className="display-welcome-eyebrow">MADAR SCHOOL CLINIC</p>
          <h1>نمایشگر نوبت‌دهی درمانگاه مدرس</h1>
          <p className="display-welcome-description">برای مشاهده نوبت‌ها و فعال‌سازی صدای فراخوان، دکمه شروع را انتخاب کنید.</p>
          <button type="button" className="display-start-button" onClick={() => void startDisplay()}>
            شروع نمایشگر
          </button>
          {audioUnlockError && <p className="display-welcome-error">فعال‌سازی صدا انجام نشد. دوباره دکمه شروع را لمس کنید.</p>}
        </section>
      </main>
    );
  }

  return (
    <main className="display-screen">
      <section className="display-queue-strip" aria-label="آخرین شماره‌های فراخوان‌شده">
        {hasOpenDay && snapshot.queues.map((queue) => (
          <article className="display-queue-tile" key={queue.group.id}>
            <strong className="display-queue-name">{queue.group.name}</strong>
            <span className="display-queue-number">
              {queue.lastCalledNumber === null ? "—" : queue.lastCalledNumber.toLocaleString("fa-IR")}
            </span>
          </article>
        ))}
      </section>

      {currentSlide && (
        <section className="display-image-frame" aria-label="تصاویر و اطلاعیه‌ها">
          <img
            key={currentSlide.id}
            className="display-image"
            src={currentSlide.imageUrl}
            alt={currentSlide.title ?? "تصویر اطلاع‌رسانی درمانگاه"}
          />
          {slides.length > 1 && (
            <div className="display-image-indicators" aria-hidden="true">
              {slides.map((slide, index) => (
                <span key={slide.id} className={index === currentSlideIndex ? "active" : ""} />
              ))}
            </div>
          )}
        </section>
      )}

      {activeAnnouncement && (
        <div
          className={`display-announcement-overlay${activeAnnouncement.closing ? " is-closing" : ""}`}
          role="status"
          aria-live="assertive"
        >
          <div className="display-announcement-card">
            <span className="display-announcement-label">شماره فراخوان‌شده</span>
            <strong className="display-announcement-number">
              {activeAnnouncement.call.stageTicketNumber.toLocaleString("fa-IR")}
            </strong>
            <span className="display-announcement-destination">
              {activeAnnouncement.call.servicePoint.name}
            </span>
          </div>
        </div>
      )}
    </main>
  );
}
