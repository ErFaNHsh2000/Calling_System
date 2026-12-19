import { useCallback, useEffect, useState } from "react";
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
  servicePoint: { name: string };
  stageTicketNumber: number;
};

type QueueUpdateEvent = { eventType: string; ticketId?: number };

type DisplaySnapshot = {
  serviceDay: { id: number; status: string } | null;
  queues: DisplayQueue[];
  calls: DisplayCall[];
};

export default function DisplayPage() {
  const [snapshot, setSnapshot] = useState<DisplaySnapshot>({ serviceDay: null, queues: [], calls: [] });
  const [slides, setSlides] = useState<DisplaySlide[]>([]);
  const [currentSlideIndex, setCurrentSlideIndex] = useState(0);

  const refreshSnapshot = useCallback(async (announceTicketId?: number) => {
    try {
      const response = await fetch("/api/queue/public/display", { cache: "no-store" });
      if (!response.ok) throw new Error("Display snapshot request failed");
      const data = (await response.json()) as DisplaySnapshot;
      setSnapshot(data);
      if (announceTicketId !== undefined) {
        const called = data.calls?.find((call) => call.ticketId === announceTicketId);
        if (called && "speechSynthesis" in window) {
          window.speechSynthesis.cancel();
          const utterance = new SpeechSynthesisUtterance(
            `شماره ${called.stageTicketNumber}، به ${called.servicePoint.name}`
          );
          utterance.lang = "fa-IR";
          utterance.rate = 0.9;
          utterance.pitch = 0.9;
          utterance.volume = 1;
          const voices = window.speechSynthesis.getVoices();
          const persianVoice = voices.find((voice) => voice.lang.toLowerCase().startsWith("fa"));
          if (persianVoice) utterance.voice = persianVoice;
          window.speechSynthesis.speak(utterance);
        }
      }
    } catch {
      // Keep the last successfully received display data visible.
    }
  }, []);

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
    </main>
  );
}
