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
  department: { id: number; code: string; name: string };
  stage: { id: number; code: string; name: string };
  servicePoint: { id: number; name: string };
  waitingCount: number;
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
  voiceAnnouncementsEnabled: false,
  voiceVolume: 0.8
};

export default function DisplayPage() {
  const [snapshot, setSnapshot] = useState<DisplaySnapshot>({
    serviceDay: null,
    calls: [],
    queues: [],
    settings: DEFAULT_SETTINGS
  });
  const [connection, setConnection] = useState<"connecting" | "connected" | "disconnected">("connecting");
  const [loadError, setLoadError] = useState(false);
  const [clock, setClock] = useState(() => new Date());
  const [audioReady, setAudioReady] = useState(false);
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

  useEffect(() => {
    void refreshSnapshot();
    const socket = io({ transports: ["websocket", "polling"] });
    socket.on("connect", () => {
      setConnection("connected");
      void refreshSnapshot();
    });
    socket.on("disconnect", () => setConnection("disconnected"));
    socket.on("connect_error", () => setConnection("disconnected"));
    socket.on("queue:updated", () => void refreshSnapshot());

    return () => {
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, [refreshSnapshot]);

  useEffect(() => {
    const interval = window.setInterval(() => setClock(new Date()), 1000);
    return () => window.clearInterval(interval);
  }, []);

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

    if (!audioReady || !snapshot.settings?.voiceAnnouncementsEnabled || newCalls.length === 0 || !("speechSynthesis" in window)) return;
    const call = newCalls[0];
    const announcement = new SpeechSynthesisUtterance(
      `شماره ${call.stageTicketNumber}، ${call.department.name}، ${call.servicePoint.name}`
    );
    announcement.lang = "fa-IR";
    announcement.rate = 0.9;
    announcement.volume = Math.max(0, Math.min(1, snapshot.settings.voiceVolume));
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(announcement);
  }, [snapshot.calls, snapshot.settings, audioReady, loadError, hasReceivedSnapshot]);

  const hasOpenDay = snapshot.serviceDay?.status === "open";
  const settings = snapshot.settings ?? DEFAULT_SETTINGS;

  return (
    <main className="display-shell">
      <header className="display-header">
        <div>
          <p className="display-eyebrow">CALLING SYSTEM</p>
          <h1>سامانه فراخوان نوبت درمانگاه</h1>
        </div>
        <div className="display-meta">
          {settings.showClock && (
            <strong className="display-clock" dir="ltr">
              {clock.toLocaleTimeString("fa-IR", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
            </strong>
          )}
          <span className={`connection-state ${connection}`}>
            <i />
            {connection === "connected" ? "اتصال زنده برقرار است" : connection === "connecting" ? "در حال اتصال..." : "اتصال قطع است"}
          </span>
          {settings.voiceAnnouncementsEnabled && !audioReady && (
            <button className="display-audio-enable" type="button" onClick={() => setAudioReady(true)}>
              فعال‌سازی صدای فراخوان
            </button>
          )}
          {settings.voiceAnnouncementsEnabled && audioReady && <span className="display-audio-ready">صدای فراخوان فعال است</span>}
        </div>
      </header>

      {loadError && (
        <div className="display-alert" role="status">
          دریافت اطلاعات صف با مشکل مواجه شد؛ سامانه پس از برقراری ارتباط دوباره تلاش می‌کند.
        </div>
      )}

      {!hasOpenDay ? (
        <section className="display-empty">
          <div className="empty-mark">—</div>
          <h2>روز کاری هنوز آغاز نشده است</h2>
          <p>پس از شروع فعالیت پذیرش، اطلاعات نوبت‌ها در این صفحه نمایش داده می‌شود.</p>
        </section>
      ) : (
        <div className="display-content">
          <section className="called-section">
            <div className="section-heading">
              <h2>نوبت‌های در حال فراخوان</h2>
              <span>{snapshot.calls.length.toLocaleString("fa-IR")} فراخوان فعال</span>
            </div>
            {snapshot.calls.length === 0 ? (
              <div className="no-calls">در حال حاضر فراخوان فعالی ثبت نشده است.</div>
            ) : (
              <div className="calls-grid">
                {snapshot.calls.map((call) => (
                  <article className="call-card" key={call.ticketId}>
                    <div className="call-ticket">{call.stageTicketNumber.toLocaleString("fa-IR")}</div>
                    <div className="call-details">
                      <strong>{call.department.name} · {call.stage.name}</strong>
                      <span>{call.servicePoint.name}</span>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>

          {settings.showWaitingQueues && (
            <section className="queues-section">
              <div className="section-heading">
                <h2>وضعیت صف‌ها</h2>
                <span>تعداد افراد در انتظار</span>
              </div>
              <div className="queues-grid">
                {snapshot.queues.map((queue) => (
                  <article className="queue-card" key={queue.servicePoint.id}>
                    <div>
                      <strong>{queue.department.name}</strong>
                      <span>{queue.stage.name} · {queue.servicePoint.name}</span>
                    </div>
                    <b>{queue.waitingCount.toLocaleString("fa-IR")}</b>
                  </article>
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      <footer className="display-footer">
        <span>لطفاً به شماره نوبت و محل مراجعه توجه فرمایید.</span>
        <span>اطلاعات نمایشگر به‌صورت خودکار به‌روزرسانی می‌شود.</span>
      </footer>
    </main>
  );
}
