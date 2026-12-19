import { useCallback, useEffect, useState, type FormEvent } from "react";
import { io } from "socket.io-client";
import AdminPage from "./AdminPage";

type ServicePoint = { id: number; code: string; name: string; departmentName: string; pointType: string };
type LoginOption = { username: string; label: string };
type CurrentTicket = { id: number; ticketNumber: number; stageTicketNumber: number; status: string };
type OperatorState = {
  servicePoint: {
    id: number; name: string; pointType: "reception" | "room"; isPaused: boolean;
    department: { id: number; code: string; name: string };
    stage: { id: number; code: string; name: string; stageType: "reception" | "doctor" };
  };
  serviceDay: { id: number; status: string } | null;
  currentTicket: CurrentTicket | null;
  hasReferralDestination: boolean;
  waitingCount: number;
  nextTickets: { id: number; ticketNumber: number; stageTicketNumber: number }[];
};

const TOKEN_KEY = "calling-system-access-token";

export default function OperatorPage() {
  const [token, setToken] = useState(() => sessionStorage.getItem(TOKEN_KEY) ?? "");
  const [username, setUsername] = useState("");
  const [loginOptions, setLoginOptions] = useState<LoginOption[]>([]);
  const [loginOptionsLoading, setLoginOptionsLoading] = useState(true);
  const [password, setPassword] = useState("");
  const [servicePoints, setServicePoints] = useState<ServicePoint[]>([]);
  const [selectedPointId, setSelectedPointId] = useState("");
  const [operatorState, setOperatorState] = useState<OperatorState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [isAdmin, setIsAdmin] = useState(false);
  const [authChecked, setAuthChecked] = useState(false);

  useEffect(() => {
    let cancelled = false;

    async function loadLoginOptions() {
      setLoginOptionsLoading(true);
      try {
        const response = await fetch("/api/auth/login-options");
        if (!response.ok) throw new Error("دریافت فهرست حساب‌های کاربری انجام نشد.");
        const data = await response.json() as { options?: LoginOption[] };
        if (cancelled) return;
        const options = Array.isArray(data.options) ? data.options : [];
        setLoginOptions(options);
        setUsername((current) =>
          options.some((option) => option.username === current)
            ? current
            : options[0]?.username ?? ""
        );
      } catch {
        if (!cancelled) {
          setLoginOptions([]);
          setUsername("");
          setError("دریافت فهرست حساب‌های کاربری ممکن نشد. اتصال سرور را بررسی کنید.");
        }
      } finally {
        if (!cancelled) setLoginOptionsLoading(false);
      }
    }

    void loadLoginOptions();
    return () => {
      cancelled = true;
    };
  }, []);

  const request = useCallback(async (path: string, method = "GET", body?: unknown) => {
    const response = await fetch(path, {
      method,
      headers: {
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
    const data = response.status === 204 ? null : await response.json();
    if (!response.ok) {
      const failure = new Error(data?.message ?? "درخواست انجام نشد.") as Error & { status: number; data: any };
      failure.status = response.status;
      failure.data = data;
      throw failure;
    }
    return data;
  }, [token]);

  const refresh = useCallback(async () => {
    if (!token) return;
    try {
      const data = await request("/api/queue/my-state");
      setOperatorState(data as OperatorState);
      setError("");
    } catch (reason) {
      const failure = reason as (Error & { status?: number }) | null;
      const message = failure instanceof Error ? failure.message : "خطا در دریافت وضعیت صف";
      setError(message);
      // خطای دریافت وضعیت صف نباید نشست ورود را پاک کند.
      // اعتبار نشست هنگام ورود به پنل از مسیر /api/auth/me بررسی می‌شود؛
      // خطاهای موقت یا ناهم‌زمانی درخواست‌ها نباید کاربر را از پنل خارج کنند.
    }
  }, [request, token]);

  function logout() {
    const currentToken = token;
    if (currentToken) {
      void fetch("/api/auth/logout", {
        method: "POST",
        headers: { Authorization: `Bearer ${currentToken}` }
      }).catch(() => undefined);
    }
    sessionStorage.removeItem(TOKEN_KEY);
    setToken("");
    setOperatorState(null);
    setIsAdmin(false);
    setAuthChecked(false);
    setServicePoints([]);
    setSelectedPointId("");
    setPassword("");
    setNotice("");
  }

  async function submitLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const body: { username: string; password: string; servicePointId?: number } = { username, password };
      if (selectedPointId) body.servicePointId = Number(selectedPointId);
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body)
      });
      const data = await response.json();
      if (response.status === 409 && data.error === "SERVICE_POINT_SELECTION_REQUIRED") {
        setServicePoints(data.servicePoints as ServicePoint[]);
        setSelectedPointId(data.servicePoints?.[0] ? String(data.servicePoints[0].id) : "");
        setError(data.message);
        return;
      }
      if (!response.ok) throw new Error(data.message ?? "ورود ناموفق بود.");
      sessionStorage.setItem(TOKEN_KEY, data.accessToken);
      setToken(data.accessToken);
      setServicePoints([]);
      setPassword("");
      setError("");
      setNotice("ورود با موفقیت انجام شد.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "خطا در ورود");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!token) {
      setIsAdmin(false);
      setAuthChecked(false);
      return;
    }

    let socket: ReturnType<typeof io> | undefined;
    setAuthChecked(false);

    void request("/api/auth/me")
      .then((data) => {
        const admin = Array.isArray(data?.user?.roles) && data.user.roles.includes("admin");
        setIsAdmin(admin);
        setAuthChecked(true);

        // مدیر سیستم وارد داشبورد مدیریت می‌شود؛ وضعیت صف فقط برای کارکنان بارگذاری می‌شود.
        if (!admin) {
          void refresh();
          socket = io({ transports: ["websocket", "polling"] });
          socket.on("queue:updated", () => void refresh());
        }
      })
      .catch(() => {
        setIsAdmin(false);
        setAuthChecked(true);
        setError("نشست معتبر نیست. لطفاً دوباره وارد شوید.");
      });

    return () => {
      socket?.removeAllListeners();
      socket?.disconnect();
    };
  }, [token, request, refresh]);

  async function runAction(path: string, method = "POST", body?: unknown, successMessage?: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const data = await request(path, method, body);
      setNotice(data?.message ?? successMessage ?? "عملیات با موفقیت انجام شد.");
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "عملیات انجام نشد.");
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  const point = operatorState?.servicePoint;
  const isDoctor = point?.stage.stageType === "doctor" || point?.pointType === "room";
  const isReception = point?.pointType === "reception";
  const hasReferralDestination = Boolean(operatorState?.hasReferralDestination);
  const current = operatorState?.currentTicket;

  if (token && !authChecked) {
    return <main className="operator-shell"><section className="login-card"><p>در حال بررسی حساب کاربری...</p></section></main>;
  }

  if (token && isAdmin) return <AdminPage />;

  return (
    <main className="operator-shell">
      <header className="operator-header">
        <div>
          <p className="display-eyebrow">CALLING SYSTEM · STAFF</p>
          <h1>پنل مدیریت نوبت</h1>
          <p>پنل پذیرش و پزشک</p>
        </div>
        {isAdmin && <a href="/display">نمایشگر سالن</a>}
      </header>

      {!token ? (
        <section className="login-card">
          <h2>ورود کارکنان</h2>
          <p>برای ورود، نام کاربری و رمز عبور خود را وارد کنید.</p>
          <form onSubmit={submitLogin} className="operator-form">
            <label>حساب کاربری
              <select
                autoComplete="username"
                value={username}
                onChange={(event) => {
                  setUsername(event.target.value);
                  setServicePoints([]);
                  setSelectedPointId("");
                  setError("");
                }}
                disabled={loginOptionsLoading || loginOptions.length === 0}
                required
              >
                {loginOptionsLoading && <option value="">در حال دریافت حساب‌ها...</option>}
                {!loginOptionsLoading && loginOptions.length === 0 && <option value="">حساب کاربری فعالی یافت نشد</option>}
                {loginOptions.map((option) => (
                  <option key={option.username} value={option.username}>{option.label}</option>
                ))}
              </select>
            </label>
            <label>رمز عبور
              <input type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required />
            </label>
            {servicePoints.length > 0 && (
              <label>محل خدمت این نشست
                <select value={selectedPointId} onChange={(event) => setSelectedPointId(event.target.value)} required>
                  {servicePoints.map((item) => (
                    <option key={item.id} value={item.id}>{item.departmentName} · {item.name}</option>
                  ))}
                </select>
              </label>
            )}
            {error && <div className="operator-error" role="alert">{error}</div>}
            <button type="submit" disabled={busy}>{busy ? "در حال بررسی..." : servicePoints.length ? "ورود به محل خدمت" : "ورود"}</button>
          </form>
        </section>
      ) : (
        <>
          <section className="operator-context">
            <div>
              <span>محل خدمت فعال</span>
              <strong>{point ? `${point.department.name} · ${point.stage.name}` : "در حال دریافت..."}</strong>
              <small>{point?.name ?? ""}</small>
            </div>
            <div className="operator-header-actions">
              {point?.pointType === "reception" && (
                <button
                  type="button"
                  className={operatorState?.servicePoint.isPaused ? "resume-button" : "pause-button"}
                  disabled={busy || !operatorState}
                  onClick={() => void runAction(
                    "/api/queue/service-point/pause",
                    "PATCH",
                    { isPaused: !operatorState?.servicePoint.isPaused }
                  )}
                >
                  {operatorState?.servicePoint.isPaused ? "بازکردن نوبت" : "بستن نوبت"}
                </button>
              )}
              <button type="button" className="secondary-button" onClick={logout}>خروج از حساب</button>
            </div>
          </section>

          {operatorState && (
            <>
              {!operatorState.serviceDay || operatorState.serviceDay.status !== "open" ? (
                <section className="operator-closed">
                  <h2>روز کاری فعال نیست</h2>
                  <p>در حال حاضر امکان فراخوانی نوبت وجود ندارد.</p>
                </section>
              ) : (
                <section className="operator-workspace">
                  <div className="operator-stats">
                    <div><span>تعداد نوبت‌های منتظر</span><strong>{operatorState.waitingCount.toLocaleString("fa-IR")}</strong></div>
                    <div><span>نوبت فعلی</span><strong>{current ? current.stageTicketNumber.toLocaleString("fa-IR") : "—"}</strong></div>
                  </div>

                  <div className="current-ticket-card">
                    <span className="current-label">نوبت در حال خدمت</span>
                    {current ? (
                      <>
                        <strong className="current-number">{current.stageTicketNumber.toLocaleString("fa-IR")}</strong>
                        <span className="current-subtitle">شماره نوبت اصلی: {current.ticketNumber.toLocaleString("fa-IR")}</span>
                        <div className="operator-actions">
                          <button className="secondary-button" disabled={busy} onClick={() => void runAction("/api/queue/repeat-current", "POST", undefined, "فراخوانی تکرار شد.")}>تکرار فراخوانی</button>
                          {isReception && hasReferralDestination && (
                            <>
                              <button disabled={busy} onClick={() => void runAction(`/api/queue/tickets/${current.id}/stage-outcome`, "POST", { outcome: "refer" })}>ارجاع به پزشک</button>
                              <button className="danger-button" disabled={busy} onClick={() => void runAction(`/api/queue/tickets/${current.id}/stage-outcome`, "POST", { outcome: "no_show" })}>عدم مراجعه</button>
                            </>
                          )}
                          {(isDoctor || (isReception && !hasReferralDestination)) && (
                            <button disabled={busy} onClick={() => void runAction(`/api/queue/tickets/${current.id}/stage-outcome`, "POST", { outcome: "served" })}>{isDoctor ? "ویزیت انجام شد" : "انجام پذیرش"}</button>
                          )}
                          {isDoctor && (
                            <button className="danger-button" disabled={busy} onClick={() => void runAction(`/api/queue/tickets/${current.id}/stage-outcome`, "POST", { outcome: "no_show" })}>عدم مراجعه</button>
                          )}
                        </div>
                      </>
                    ) : (
                      <>
                        <strong className="current-empty">هنوز نوبتی فراخوان نشده است</strong>
                        <button className="next-button" disabled={busy || operatorState.waitingCount === 0} onClick={() => void runAction("/api/queue/call-next")}>فراخوان نوبت بعدی</button>
                      </>
                    )}
                  </div>

                  <section className="upcoming-section">
                    <h2>نوبت‌های بعدی</h2>
                    {operatorState.nextTickets.length === 0 ? <p>نوبت دیگری در صف وجود ندارد.</p> : (
                      <div className="upcoming-list">
                        {operatorState.nextTickets.map((ticket) => (
                          <div key={ticket.id}><span>{ticket.stageTicketNumber.toLocaleString("fa-IR")}</span><small>شماره اصلی {ticket.ticketNumber.toLocaleString("fa-IR")}</small></div>
                        ))}
                      </div>
                    )}
                  </section>
                </section>
              )}
            </>
          )}
        </>
      )}

      {error && token && <div className="operator-error operator-toast" role="alert">{error}</div>}
      {notice && <div className="operator-notice" role="status">{notice}</div>}
    </main>
  );
}
