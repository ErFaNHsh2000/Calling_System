import { useCallback, useEffect, useState } from "react";

type Department = { id: number; code: string; name: string };
type IssuedTicket = {
  ticket: {
    id: number;
    department: Department;
    ticketNumber: number;
    stage: { id: number; code: string; name: string };
    stageTicketNumber: number;
    status: string;
  };
  message: string;
};

async function readResponse(response: Response) {
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) {
    throw new Error("پاسخ سرور معتبر نیست. اتصال API را بررسی کنید.");
  }
  const data = await response.json();
  if (!response.ok) throw new Error(data?.message ?? "درخواست با خطا مواجه شد.");
  return data;
}

export default function TicketPage() {
  const [departments, setDepartments] = useState<Department[]>([]);
  const [selectedCode, setSelectedCode] = useState("");
  const [loading, setLoading] = useState(true);
  const [issuing, setIssuing] = useState(false);
  const [error, setError] = useState("");
  const [issued, setIssued] = useState<IssuedTicket | null>(null);

  const loadDepartments = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/queue/public/departments", { cache: "no-store" });
      const data = await readResponse(response);
      const items = Array.isArray(data.departments) ? data.departments : [];
      setDepartments(items);
      setSelectedCode((current) => items.some((item: Department) => item.code === current) ? current : "");
    } catch (err) {
      setError(err instanceof Error ? err.message : "دریافت فهرست بخش‌ها ناموفق بود.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void loadDepartments(); }, [loadDepartments]);

  async function issueTicket() {
    if (!selectedCode || issuing) return;
    setIssuing(true);
    setError("");
    setIssued(null);
    try {
      const response = await fetch("/api/queue/tickets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ departmentCode: selectedCode })
      });
      const data = await readResponse(response);
      setIssued(data as IssuedTicket);
    } catch (err) {
      setError(err instanceof Error ? err.message : "صدور نوبت ناموفق بود.");
    } finally {
      setIssuing(false);
    }
  }

  return (
    <main className="ticket-shell">
      <header className="ticket-header">
        <div>
          <p className="ticket-eyebrow">CALLING SYSTEM</p>
          <h1>صدور نوبت مراجعه‌کنندگان</h1>
          <p>لطفاً بخش موردنظر خود را انتخاب کنید.</p>
        </div>
        <a href="/display">نمایشگر سالن</a>
      </header>

      {issued ? (
        <section className="ticket-success" aria-live="polite">
          <div className="ticket-success-mark">✓</div>
          <p>نوبت شما با موفقیت صادر شد</p>
          <strong className="ticket-number">{issued.ticket.stageTicketNumber.toLocaleString("fa-IR")}</strong>
          <h2>{issued.ticket.department.name}</h2>
          <span>مرحله: {issued.ticket.stage.name}</span>
          <small>لطفاً شماره نوبت خود را به خاطر بسپارید.</small>
          <button type="button" onClick={() => setIssued(null)}>صدور نوبت بعدی</button>
        </section>
      ) : (
        <section className="ticket-panel">
          <div className="ticket-panel-heading">
            <div>
              <h2>انتخاب بخش</h2>
              <p>فقط بخش‌های فعال و آماده پذیرش نمایش داده می‌شوند.</p>
            </div>
            <button type="button" className="ticket-refresh" onClick={() => void loadDepartments()} disabled={loading}>به‌روزرسانی</button>
          </div>

          {loading ? <div className="ticket-empty">در حال دریافت فهرست بخش‌ها...</div> : departments.length === 0 ? (
            <div className="ticket-empty">در حال حاضر هیچ بخش فعالی برای صدور نوبت وجود ندارد. تنظیمات بخش‌ها و محل‌های خدمت را بررسی کنید.</div>
          ) : (
            <div className="ticket-department-grid">
              {departments.map((department) => (
                <button
                  type="button"
                  key={department.id}
                  className={selectedCode === department.code ? "ticket-department selected" : "ticket-department"}
                  onClick={() => setSelectedCode(department.code)}
                  aria-pressed={selectedCode === department.code}
                >
                  <span>{department.name}</span>
                  <small>{selectedCode === department.code ? "انتخاب شده" : "انتخاب بخش"}</small>
                </button>
              ))}
            </div>
          )}

          {error && <div className="ticket-error" role="alert">{error}</div>}
          <button className="ticket-submit" type="button" onClick={() => void issueTicket()} disabled={!selectedCode || issuing || loading}>
            {issuing ? "در حال صدور نوبت..." : "دریافت نوبت"}
          </button>
        </section>
      )}
      <footer className="ticket-footer">پس از دریافت نوبت، منتظر اعلام شماره خود در نمایشگر سالن باشید.</footer>
    </main>
  );
}
