import { useCallback, useEffect, useRef, useState } from "react";
import { io } from "socket.io-client";

type DisplaySettings = {
  showClock: boolean;
  showWaitingQueues: boolean;
  voiceAnnouncementsEnabled: boolean;
  voiceVolume: number;
};

type DisplayCall = {
  ticketId: number;
  department: { id: number; code: string; name: string };
  stage: { id: number; code: string; name: string };
  servicePoint: { id: number; name: string };
  stageTicketNumber: number;
};

type DisplayQueue = {
  group: { id: number; name: string };
  waitingCount: number;
  nextNumbers: Array<{ stageTicketNumber: number; departmentName: string; stageName: string }>;
};

type DisplaySlide = {
  id: number;
  imageUrl: string;
  title: string | null;
  displayOrder: number;
  durationSeconds: number;
  isActive: boolean;
};

type DisplaySnapshot = {
  serviceDay: { id: number; status: string } | null;
  calls: DisplayCall[];
  queues: DisplayQueue[];
  settings?: DisplaySettings;
  updatedAt?: string;
};

const DEFAULT_SETTINGS: DisplaySettings = {
  showClock: true,
  showWaitingQueues: true,
  voiceAnnouncementsEnabled: true,
  voiceVolume: 0.8
};

export default function DisplayPage() {
  const [snapshot, setSnapshot] = useState<DisplaySnapshot>({
    serviceDay: null,
    calls: [],
    queues: [],
    settings: DEFAULT_SETTINGS
  });
  const [slides, setSlides] = useState<DisplaySlide[]>([]);
  const [currentSlideIndex, setCurrentSlideIndex] = useState(0);
  const [loadError, setLoadError] = useState(false);
  const [clock, setClock] = useState(() => new Date());
  const [hasReceivedSnapshot, setHasReceivedSnapshot] = useState(false);
  const hasLoadedSnapshot = useRef(false);
  const previousCallKeys = useRef<Set<string>>(new Set());

  const refreshSnapshot = useCallback(async () => {
    try {
      const response = await fetch("/api/queue/public/display", { cache: "no-store" });
      if (!response.ok) throw new Error("Display snapshot request failed");
      const data = (await response.json()) as DisplaySnapshot;
      setSnapshot({ ...data, settings: data.settings ?? DEFAULT_SETTINGS });
      setHasReceivedSnapshot(true);
      setLoadError(false);
    } catch {
      setLoadError(true);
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
      // A slideshow failure must not interrupt queue announcements.
    }
  }, []);

  useEffect(() => {
    void refreshSnapshot();
    void refreshSlides();
    const socket = io({ transports: ["websocket", "polling"] });
    socket.on("connect", () => void refreshSnapshot());
    socket.on("queue:updated", () => void refreshSnapshot());
    const slideRefresh = window.setInterval(() => void refreshSlides(), 30000);
    return () => {
      window.clearInterval(slideRefresh);
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, [refreshSnapshot, refreshSlides]);

  useEffect(() => {
    const interval = window.setInterval(() => setClock(new Date()), 1000);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    if (slides.length < 2) return;
    const slide = slides[currentSlideIndex] ?? slides[0]!;
    const timeout = window.setTimeout(
      () => setCurrentSlideIndex((current) => (current + 1) % slides.length),
      slide.durationSeconds * 1000
    );
    return () => window.clearTimeout(timeout);
  }, [slides, currentSlideIndex]);

  useEffect(() => {
    if (loadError || !hasReceivedSnapshot) return;
    if (!hasLoadedSnapshot.current) {
      previousCallKeys.current = new Set(snapshot.calls.map((call) => `${call.ticketId}:${call.servicePoint.id}`));
      hasLoadedSnapshot.current = true;
      return;
    }

    const currentKeys = new Set(snapshot.calls.map((call) => `${call.ticketId}:${call.servicePoint.id}`));
    const newCalls = snapshot.calls.filter((call) => !previousCallKeys.current.has(`${call.ticketId}:${call.servicePoint.id}`));
    previousCallKeys.current = currentKeys;

    if (!snapshot.settings?.voiceAnnouncementsEnabled || newCalls.length === 0 || !("speechSynthesis" in window)) return;
    const call = newCalls[0];
    const announcement = new SpeechSynthesisUtterance(
      `شماره ${call.stageTicketNumber}، ${call.servicePoint.name}`
    );
    announcement.lang = "fa-IR";
    announcement.rate = 0.9;
    announcement.volume = Math.max(0, Math.min(1, snapshot.settings.voiceVolume));
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(announcement);
  }, [snapshot.calls, snapshot.settings, loadError, hasReceivedSnapshot]);

  const hasOpenDay = snapshot.serviceDay?.status === "open";
  const settings = snapshot.settings ?? DEFAULT_SETTINGS;
  const currentSlide = slides[currentSlideIndex] ?? slides[0];

  return (
    <main className="display-shell display-shell-managed">
      {settings.showClock && (
        <header className="display-clock-bar">
          <strong className="display-clock" dir="ltr">
            {clock.toLocaleTimeString("fa-IR", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
          </strong>
        </header>
      )}

      {loadError && (
        <div className="display-alert" role="status">
          دریافت اطلاعات صف با مشکل مواجه شد؛ سامانه پس از برقراری ارتباط دوباره تلاش می‌کند.
        </div>
      )}

      <div className="display-content display-content-managed">
        {hasOpenDay && settings.showWaitingQueues ? (
          <section className="queues-section queues-section-managed">
            <div className="queues-grid queues-grid-managed">
              {snapshot.queues.map((queue) => (
                <article className="queue-card queue-card-managed" key={queue.group.id}>
                  <div className="queue-card-heading">
                    <strong>{queue.group.name}</strong>
                    <span>{queue.waitingCount.toLocaleString("fa-IR")} نفر در انتظار</span>
                  </div>
                  {queue.nextNumbers.length ? (
                    <div className="queue-number-list">
                      {queue.nextNumbers.map((ticket, index) => (
                        <div className="queue-number-item" key={`${queue.group.id}-${ticket.stageTicketNumber}-${ticket.stageName}-${index}`}>
                          <strong>{ticket.stageTicketNumber.toLocaleString("fa-IR")}</strong>
                          <small>{ticket.stageName}</small>
                        </div>
                      ))}
                    </div>
                  ) : <p className="queue-group-empty">در حال حاضر نوبتی در انتظار نیست.</p>}
                </article>
              ))}
              {!snapshot.queues.length && <div className="display-empty">هیچ گروه نمایشی فعالی برای نمایش ثبت نشده است.</div>}
            </div>
          </section>
        ) : !hasOpenDay ? (
          <section className="display-empty display-empty-managed">
            <h2>روز کاری هنوز آغاز نشده است</h2>
            <p>پس از شروع فعالیت پذیرش، شماره‌های صف در این صفحه نمایش داده می‌شوند.</p>
          </section>
        ) : null}

        {currentSlide && (
          <section className="display-slideshow" aria-label="اطلاعیه‌ها و تصاویر">
            <img key={currentSlide.id} src={currentSlide.imageUrl} alt={currentSlide.title ?? "اطلاعیه درمانگاه"} />
            {currentSlide.title && <div className="display-slide-caption">{currentSlide.title}</div>}
            {slides.length > 1 && (
              <div className="display-slide-indicators">
                {slides.map((slide, index) => (
                  <span key={slide.id} className={index === currentSlideIndex ? "active" : ""} />
                ))}
              </div>
            )}
          </section>
        )}
      </div>
    </main>
  );
}
