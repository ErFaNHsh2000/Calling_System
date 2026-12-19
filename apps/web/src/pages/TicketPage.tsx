import { useCallback, useEffect, useRef, useState } from "react";
import { io } from "socket.io-client";

type Department = { id: number; code: string; name: string; isPaused: boolean };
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
  const [loading, setLoading] = useState(true);
  const [issuingCode, setIssuingCode] = useState("");
  const [statusMessage, setStatusMessage] = useState("");
  const [error, setError] = useState("");
  const printFrame = useRef<HTMLIFrameElement | null>(null);

  const loadDepartments = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/queue/public/departments", { cache: "no-store" });
      const data = await readResponse(response);
      setDepartments(Array.isArray(data.departments) ? data.departments : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "دریافت فهرست بخش‌ها ناموفق بود.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDepartments();
    const socket = io({ transports: ["websocket", "polling"] });
    socket.on("queue:updated", () => void loadDepartments());
    return () => { socket.removeAllListeners(); socket.disconnect(); };
  }, [loadDepartments]);

  function printTicket(ticket: IssuedTicket["ticket"]) {
    const frame = printFrame.current;
    const printWindow = frame?.contentWindow;
    if (!frame || !printWindow) {
      setError("نوبت صادر شد، اما پنجره چاپ در دسترس نیست. لطفاً چاپگر را بررسی کنید.");
      setIssuingCode("");
      setStatusMessage("");
      return;
    }

    const number = ticket.stageTicketNumber.toLocaleString("fa-IR");
    const html = `<!doctype html>
<html lang="fa" dir="rtl">
<head>
<meta charset="utf-8">
<style>
  @page { margin: 3mm; }
  * { box-sizing: border-box; }
  body { width: 72mm; margin: 0 auto; padding: 3mm; color: #000; font-family: Tahoma, Arial, sans-serif; text-align: center; }
  .brand { font-size: 13px; font-weight: bold; margin-bottom: 5mm; }
  .caption { font-size: 13px; margin-bottom: 2mm; }
  .number { font-size: 42px; line-height: 1.2; font-weight: bold; margin: 2mm 0; }
  .department { font-size: 17px; font-weight: bold; margin: 3mm 0; }
  .stage { font-size: 11px; margin-top: 2mm; }
  .footer { font-size: 10px; margin-top: 7mm; border-top: 1px dashed #000; padding-top: 3mm; }
</style>
</head>
<body>
  <div class="brand">درمانگاه</div>
  <div class="caption">شماره نوبت شما</div>
  <div class="number">${number}</div>
  <div class="department">${ticket.department.name}</div>
  <div class="stage">${ticket.stage.name}</div>
  <div class="footer">لطفاً منتظر اعلام شماره خود باشید.</div>
</body>
</html>`;

    const afterPrint = () => {
      printWindow.removeEventListener("afterprint", afterPrint);
      window.setTimeout(() => {
        setIssuingCode("");
        setStatusMessage("");
        void loadDepartments();
      }, 700);
    };

    printWindow.addEventListener("afterprint", afterPrint);
    frame.onload = () => {
      setStatusMessage("نوبت صادر شد؛ در حال ارسال برگه به چاپگر...");
      printWindow.focus();
      printWindow.print();
    };
    printWindow.document.open();
    printWindow.document.write(html);
    printWindow.document.close();
  }

  async function issueTicket(department: Department) {
    if (issuingCode || loading) return;
    setIssuingCode(department.code);
    setError("");
    setStatusMessage("در حال صدور نوبت...");
    try {
      const response = await fetch("/api/queue/tickets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ departmentCode: department.code })
      });
      const data = await readResponse(response) as IssuedTicket;
      setStatusMessage("نوبت صادر شد؛ در حال آماده‌سازی چاپ...");
      printTicket(data.ticket);
    } catch (err) {
      setError(err instanceof Error ? err.message : "صدور نوبت ناموفق بود.");
      setIssuingCode("");
      setStatusMessage("");
    }
  }

  return (
    <main className="ticket-shell">
      {issuingCode ? (
        <section className="ticket-progress" aria-live="polite">
          <div className="ticket-spinner" />
          <h2>{statusMessage || "در حال انجام..."}</h2>
          <p>لطفاً تا پایان صدور و چاپ نوبت صبر کنید.</p>
        </section>
      ) : loading ? (
        <div className="ticket-empty">در حال دریافت فهرست بخش‌ها...</div>
      ) : departments.length === 0 ? (
        <div className="ticket-empty">در حال حاضر هیچ بخش فعالی برای صدور نوبت وجود ندارد.</div>
      ) : (
        <section className="ticket-panel">
          <div className="ticket-department-grid">
            {departments.map((department) => (
              <button
                type="button"
                key={department.id}
                className="ticket-department"
                onClick={() => void issueTicket(department)}
                disabled={Boolean(issuingCode) || department.isPaused}
              >
                <span>{department.name}</span>
                <small>{department.isPaused ? "صدور نوبت موقتاً غیرفعال است" : "برای دریافت نوبت لمس کنید"}</small>
              </button>
            ))}
          </div>
        </section>
      )}

      {error && <div className="ticket-error" role="alert">{error}</div>}
      <iframe ref={printFrame} className="ticket-print-frame" title="چاپ برگه نوبت" />
    </main>
  );
}
