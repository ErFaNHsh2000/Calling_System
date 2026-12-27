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

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    };
    return entities[character];
  });
}

export default function TicketPage() {
  const [departments, setDepartments] = useState<Department[]>([]);
  const [loading, setLoading] = useState(true);
  const [issuingCode, setIssuingCode] = useState("");
  const [statusMessage, setStatusMessage] = useState("");
  const [error, setError] = useState("");
  const [pendingPrintTicket, setPendingPrintTicket] = useState<IssuedTicket["ticket"] | null>(null);
  const printFrame = useRef<HTMLIFrameElement | null>(null);
  const printTimeout = useRef<number | null>(null);
  const resetTimeout = useRef<number | null>(null);

  const clearPrintTimers = useCallback(() => {
    if (printTimeout.current !== null) {
      window.clearTimeout(printTimeout.current);
      printTimeout.current = null;
    }
    if (resetTimeout.current !== null) {
      window.clearTimeout(resetTimeout.current);
      resetTimeout.current = null;
    }
  }, []);

  const loadDepartments = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/queue/public/departments", { cache: "no-store" });
      const data = await readResponse(response);
      setDepartments(Array.isArray(data.departments) ? data.departments : []);
      setError("");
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
    return () => {
      socket.removeAllListeners();
      socket.disconnect();
      clearPrintTimers();
    };
  }, [loadDepartments, clearPrintTimers]);

  function printTicket(ticket: IssuedTicket["ticket"]) {
    clearPrintTimers();
    setPendingPrintTicket(ticket);
    setError("");

    const frame = printFrame.current;
    const printWindow = frame?.contentWindow;
    if (!frame || !printWindow) {
      setError("نوبت صادر شده است، اما بخش چاپ در دسترس نیست. می‌توانید همین شماره را دوباره چاپ کنید.");
      setStatusMessage("");
      setIssuingCode("");
      return;
    }

    const number = ticket.stageTicketNumber.toLocaleString("fa-IR");
    const departmentName = escapeHtml(ticket.department.name);
    const stageName = escapeHtml(ticket.stage.name);
    const html = `<!doctype html>
<html lang="fa" dir="rtl">
<head>
<meta charset="utf-8">
<style>
  @font-face {
    font-family: "IRANSansXFaNum";
    src: url("${window.location.origin}/fonts/IRANSansXFaNum-Regular.ttf") format("truetype");
    font-style: normal;
    font-weight: 400;
    font-display: block;
  }
  @font-face {
    font-family: "IRANSansXFaNum";
    src: url("${window.location.origin}/fonts/IRANSansXFaNum-Bold.ttf") format("truetype");
    font-style: normal;
    font-weight: 700;
    font-display: block;
  }
  @font-face {
    font-family: "IRANSansXFaNum";
    src: url("${window.location.origin}/fonts/IRANSansXFaNum-Black.ttf") format("truetype");
    font-style: normal;
    font-weight: 900;
    font-display: block;
  }
  @page { size: 80mm auto; margin: 0; }
  * { box-sizing: border-box; }
  body { width: 74mm; margin: 0 auto; padding: 0 3mm 3mm; color: #000; font-family: "IRANSansXFaNum", sans-serif; text-align: center; }
  .brand-logo { display: block; width: 14mm; height: 14mm; object-fit: contain; margin: 0 auto 1mm; }\n  .brand { font-size: 15px; line-height: 1.3; font-weight: 800; white-space: nowrap; margin-bottom: 3mm; }
  .caption { font-size: 15px; font-weight: bold; margin-bottom: 1mm; }
  .number { display: flex; align-items: center; justify-content: center; min-height: 30mm; border: 1.5px solid #000; border-radius: 4mm; font-size: 82px; line-height: 1; font-weight: 900; margin: 2mm 0 3mm; padding: 1mm; }
  .destination { border: 1px solid #000; border-radius: 3mm; padding: 2mm; margin-top: 2mm; }
  .department-label, .stage-label { font-size: 12px; font-weight: bold; margin-bottom: 1mm; }
  .department { font-size: 18px; line-height: 1.35; font-weight: 800; margin: 0 0 2mm; }
  .stage-label { border-top: 1px dashed #000; padding-top: 1.5mm; }
  .stage { font-size: 17px; line-height: 1.35; font-weight: 800; margin-top: 1mm; }
  .footer { font-size: 11px; font-weight: bold; margin-top: 4mm; border-top: 1px dashed #000; padding-top: 2mm; }
</style>
</head>
<body>
  <img class="brand-logo" src="${window.location.origin}/logo/black-logo.png" alt="لوگوی درمانگاه">\n  <div class="brand">درمانگاه شهید سلیمانی (۲۰ رمضان)</div>
  <div class="caption">شماره نوبت شما</div>
  <div class="number">${number}</div>
  <div class="destination">
    <div class="department-label">بخش</div>
    <div class="department">${departmentName}</div>
    <div class="stage-label">محل مراجعه</div>
    <div class="stage">${stageName}</div>
  </div>
  <div class="footer">لطفاً منتظر اعلام شماره خود باشید.</div>
</body>
</html>`;

    frame.onload = () => {
      const readyPrintWindow = frame.contentWindow;
      if (!readyPrintWindow) {
        setError("نوبت صادر شده است، اما پنجره چاپ در دسترس نیست. می‌توانید همین شماره را دوباره چاپ کنید.");
        setStatusMessage("");
        setIssuingCode("");
        return;
      }

      const finishPrint = () => {
        clearPrintTimers();
        readyPrintWindow.removeEventListener("afterprint", finishPrint);
        setError("");
        setStatusMessage("درخواست چاپ ارسال شد؛ لطفاً فیش خود را بردارید.");
        resetTimeout.current = window.setTimeout(() => {
          setPendingPrintTicket(null);
          setIssuingCode("");
          setStatusMessage("");
          void loadDepartments();
        }, 1800);
      };

      readyPrintWindow.addEventListener("afterprint", finishPrint, { once: true });
      readyPrintWindow.focus();
      // Wait for the locally hosted IRANSansXFaNum font files before printing.
      void readyPrintWindow.document.fonts.ready.then(() => {
        window.setTimeout(() => readyPrintWindow.print(), 150);
      });

      // If the browser does not report the end of printing, keep the same ticket
      // available for retry instead of issuing a second ticket.
      printTimeout.current = window.setTimeout(() => {
        readyPrintWindow.removeEventListener("afterprint", finishPrint);
        setError("پایان فرایند چاپ از مرورگر تأیید نشد. پرینتر را بررسی کنید؛ می‌توانید همین شماره را دوباره چاپ کنید.");
        setStatusMessage("");
        setIssuingCode("");
      }, 20000);
    };

    setStatusMessage("نوبت صادر شد؛ در حال ارسال به فیش‌پرینتر...");
    frame.srcdoc = html;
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
      printTicket(data.ticket);
    } catch (err) {
      setError(err instanceof Error ? err.message : "صدور نوبت ناموفق بود.");
      setIssuingCode("");
      setStatusMessage("");
    }
  }

  function retryPendingPrint() {
    if (!pendingPrintTicket || issuingCode) return;
    setIssuingCode(pendingPrintTicket.department.code);
    setStatusMessage("در حال ارسال مجدد همان شماره به چاپگر...");
    printTicket(pendingPrintTicket);
  }

  return (
    <main className="ticket-shell">
      {issuingCode ? (
        <section className="ticket-progress" aria-live="polite">
          <div className="ticket-spinner" />
          <h2>{statusMessage || "در حال انجام..."}</h2>
          <p>لطفاً تا پایان صدور و چاپ نوبت صبر کنید.</p>
        </section>
      ) : pendingPrintTicket && error ? (
        <section className="ticket-progress" aria-live="polite">
          <h2>نوبت شما صادر شده است</h2>
          <p>{error}</p>
          <button type="button" className="ticket-department" onClick={retryPendingPrint}>
            چاپ مجدد همین نوبت
          </button>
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

      {error && !pendingPrintTicket && <div className="ticket-error" role="alert">{error}</div>}
      {statusMessage && !issuingCode && !error && (
        <div className="ticket-success" role="status">{statusMessage}</div>
      )}
      <iframe ref={printFrame} className="ticket-print-frame" title="چاپ برگه نوبت" />
    </main>
  );
}
