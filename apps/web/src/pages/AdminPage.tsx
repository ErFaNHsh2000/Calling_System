import { useCallback, useEffect, useState, type FormEvent } from "react";
import { downloadReportWorkbook, type ReportExportData } from "../utils/report-export.js";

const TOKEN_KEY = "calling-system-access-token";

type ServicePoint = { id: number; code: string; name: string; pointType: "reception" | "room"; isActive: boolean; displayOrder: number };
type Stage = { id: number; code: string; name: string; stageType: "reception" | "doctor"; stageOrder: number; isActive: boolean; displayGroupId: number | null; servicePoints: ServicePoint[] };
type DisplayGroup = { id: number; code: string; name: string; displayOrder: number; isActive: boolean };
type DisplaySlide = { id: number; imageUrl: string; title: string | null; displayOrder: number; durationSeconds: number; isActive: boolean };
type Department = {
  id: number; code: string; name: string;
  isActive: boolean; isPaused: boolean; displayOrder: number; stages: Stage[];
};
type RoleOption = { id: number; code: string; name: string };
type ServicePointOption = { id: number; code: string; name: string; departmentName: string; stageName: string };
type User = {
  id: number; displayName: string; username: string; isActive: boolean; roles: string[];
  servicePoints: ServicePointOption[]; lastLoginAt: string | null;
};
type UserDraft = { username: string; displayName: string; password: string; roleCode: string; servicePointIds: number[] };

type ReportStatus = "waiting" | "in_service" | "completed" | "cancelled" | "expired";
type ReportSummary = { total: number; waiting: number; inService: number; completed: number; noShow: number; rejected: number; cancelled: number; expired: number };
type ReportDepartment = { departmentId: number; departmentName: string; total: number; waiting: number; inService: number; completed: number; noShow: number; rejected: number; cancelled: number; expired: number };
type ReportTicket = { id: number; serviceDate: string; ticketNumber: number; stageTicketNumber: number; status: ReportStatus; completionOutcome: string | null; issuedAt: string; completedAt: string | null; departmentName: string; stageName: string; servicePointName: string | null };
type ReportEvent = { id: number; eventType: string; createdAt: string; fromStageName: string | null; toStageName: string | null; servicePointName: string | null; actorName: string | null; metadata: Record<string, unknown> | null };
type ReportTicketDetail = { ticket: ReportTicket; events: ReportEvent[] };

function getClinicDate() {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Tehran", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}
function formatReportDate(value: string | null | undefined) {
  return value ? new Date(value).toLocaleString("fa-IR-u-ca-persian", { timeZone: "Asia/Tehran", dateStyle: "short", timeStyle: "short" }) : "—";
}
function getPersianDateParts(date: Date) {
  const parts = new Intl.DateTimeFormat("en-US-u-ca-persian-nu-latn", {
    timeZone: "UTC", year: "numeric", month: "numeric", day: "numeric"
  }).formatToParts(date);
  return Object.fromEntries(parts.filter((part) => part.type !== "literal").map((part) => [part.type, Number(part.value)])) as { year: number; month: number; day: number };
}

function isoDateFromUtc(date: Date) {
  return date.toISOString().slice(0, 10);
}

function formatPersianServiceDate(value: string) {
  return new Intl.DateTimeFormat("fa-IR-u-ca-persian", {
    timeZone: "UTC", year: "numeric", month: "long", day: "numeric"
  }).format(new Date(`${value}T12:00:00Z`));
}

function PersianDatePicker({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  const [open, setOpen] = useState(false);
  const [monthAnchor, setMonthAnchor] = useState(() => new Date(`${value || getClinicDate()}T12:00:00Z`));
  const current = getPersianDateParts(monthAnchor);
  const monthLabel = new Intl.DateTimeFormat("fa-IR-u-ca-persian", {
    timeZone: "UTC", year: "numeric", month: "long"
  }).format(monthAnchor);
  const firstDay = new Date(monthAnchor);
  firstDay.setUTCDate(firstDay.getUTCDate() - current.day + 1);
  const offset = (firstDay.getUTCDay() + 1) % 7;
  const gridStart = new Date(firstDay);
  gridStart.setUTCDate(gridStart.getUTCDate() - offset);
  const days = Array.from({ length: 42 }, (_, index) => {
    const date = new Date(gridStart);
    date.setUTCDate(gridStart.getUTCDate() + index);
    const parts = getPersianDateParts(date);
    return { date, parts, iso: isoDateFromUtc(date), inMonth: parts.year === current.year && parts.month === current.month };
  });
  const selectedLabel = value ? formatPersianServiceDate(value) : "انتخاب تاریخ";
  return (
    <div className="admin-persian-date-field">
      <span>{label}</span>
      <button type="button" className="admin-persian-date-trigger" aria-haspopup="dialog" aria-expanded={open} onClick={() => {
        if (!open) setMonthAnchor(new Date(`${value || getClinicDate()}T12:00:00Z`));
        setOpen((state) => !state);
      }}>
        <span>{selectedLabel}</span><span aria-hidden="true">▦</span>
      </button>
      {open && (
        <div className="admin-persian-calendar" role="dialog" aria-label={`انتخاب ${label}`} dir="rtl">
          <div className="admin-persian-calendar-header">
            <button type="button" aria-label="ماه قبل" onClick={() => setMonthAnchor((date) => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 15 - 32, 12)))}>‹</button>
            <strong>{monthLabel}</strong>
            <button type="button" aria-label="ماه بعد" onClick={() => setMonthAnchor((date) => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 15 + 32, 12)))}>›</button>
          </div>
          <div className="admin-persian-calendar-grid admin-persian-calendar-weekdays">
            {["ش", "ی", "د", "س", "چ", "پ", "ج"].map((day) => <span key={day}>{day}</span>)}
          </div>
          <div className="admin-persian-calendar-grid">
            {days.map(({ parts, iso, inMonth }) => (
              <button key={iso} type="button" className={[`admin-persian-calendar-day`, !inMonth ? "outside" : "", value === iso ? "selected" : ""].filter(Boolean).join(" ")}
                disabled={!inMonth} onClick={() => { onChange(iso); setOpen(false); }}>
                {new Intl.NumberFormat("fa-IR").format(parts.day)}
              </button>
            ))}
          </div>
          <div className="admin-persian-calendar-footer">
            <button type="button" onClick={() => { const today = getClinicDate(); onChange(today); setMonthAnchor(new Date(`${today}T12:00:00Z`)); setOpen(false); }}>امروز</button>
            <button type="button" onClick={() => setOpen(false)}>بستن</button>
          </div>
        </div>
      )}
    </div>
  );
}

function reportStatusLabel(status: ReportStatus) {
  return ({ waiting: "در انتظار", in_service: "در حال خدمت", completed: "تکمیل‌شده", cancelled: "لغوشده", expired: "منقضی‌شده" })[status];
}
function reportEventLabel(type: string) {
  return ({ issued: "صدور نوبت", called: "فراخوان", repeated: "تکرار فراخوان", stage_completed: "پایان مرحله", stage_referred: "ارجاع به مرحله بعد", no_show: "عدم مراجعه", rejected: "رد خدمت", completed: "تکمیل خدمت", cancelled: "لغو نوبت", expired: "انقضای نوبت", reassigned: "تغییر محل خدمت" } as Record<string, string>)[type] ?? type;
}


const NAV_ITEMS = [
  { id: "dashboard", label: "داشبورد", hint: "نمای کلی سیستم" },
  { id: "departments", label: "مدیریت بخش‌ها", hint: "بخش‌ها و مراحل خدمت" },
  { id: "display", label: "مدیریت نمایشگر", hint: "گروه‌ها و تصاویر سالن" },
  { id: "users", label: "مدیریت کاربران", hint: "حساب‌ها و دسترسی‌ها" },
  { id: "reports", label: "گزارش‌ها و سوابق", hint: "آمار و تاریخچه" },
  { id: "settings", label: "تنظیمات سیستم", hint: "تنظیمات عمومی" }
];

function AdminNavIcon({ id }: { id: string }) {
  const paths: Record<string, string> = {
    dashboard: "M3 3h7v7H3z M14 3h7v7h-7z M14 14h7v7h-7z M3 14h7v7H3z",
    departments: "M3 21h18 M5 21V7l7-4 7 4v14 M9 21v-6h6v6 M9 9h.01 M15 9h.01",
    display: "M3 4h18v13H3z M8 21h8 M12 17v4 M7 8h10 M7 12h6",
    users: "M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2 M10 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M20 8v6 M17 11h6",
    reports: "M4 19V5 M4 19h17 M8 15l3-4 3 2 5-7 M17 6h2v2",
    settings: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8 M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-1.7 1.7-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5v.2h-2.4v-.2a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1L8 17l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H6.7v-2.4h.2a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.9L8 8.6l1.7-1.7.1.1a1.7 1.7 0 0 0 1.9.3 1.7 1.7 0 0 0 1-1.5v-.2h2.4v.2a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1 1.7 1.7-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.5 1h.2V14h-.2a1.7 1.7 0 0 0-1.5 1z"
  };
  return <svg className="admin-nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[id] ?? paths.dashboard} /></svg>;
}

export default function AdminPage() {
  const [token, setToken] = useState(() => sessionStorage.getItem(TOKEN_KEY) ?? "");
  const [adminTheme, setAdminTheme] = useState<"dark" | "light">(() => localStorage.getItem("calling-system-theme") === "light" ? "light" : "dark");
  const [username, setUsername] = useState("clinicadmin");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [activeSection, setActiveSection] = useState("dashboard");
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [displayName, setDisplayName] = useState("مدیر سیستم");
  const [departments, setDepartments] = useState<Department[]>([]);
  const [displayGroups, setDisplayGroups] = useState<DisplayGroup[]>([]);
  const [displaySlides, setDisplaySlides] = useState<DisplaySlide[]>([]);
  const [newDisplayGroupName, setNewDisplayGroupName] = useState("");
  const [newDisplayGroupOrder, setNewDisplayGroupOrder] = useState("0");
  const [slideDrafts, setSlideDrafts] = useState<Record<number, { title: string; displayOrder: string; durationSeconds: string }>>({});
  const [users, setUsers] = useState<User[]>([]);
  const [roleOptions, setRoleOptions] = useState<RoleOption[]>([]);
  const [servicePointOptions, setServicePointOptions] = useState<ServicePointOption[]>([]);
  const [showUserForm, setShowUserForm] = useState(false);
  const [editingUserId, setEditingUserId] = useState<number | null>(null);
  const [userDraft, setUserDraft] = useState<UserDraft>({ username: "", displayName: "", password: "", roleCode: "", servicePointIds: [] });
  const [passwordResetUserId, setPasswordResetUserId] = useState<number | null>(null);
  const [passwordDraft, setPasswordDraft] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [showCreateDepartment, setShowCreateDepartment] = useState(false);
  const [newDepartment, setNewDepartment] = useState({ name: "", stageName: "پذیرش", displayOrder: "0" });
  const [stageDrafts, setStageDrafts] = useState<Record<number, { name: string; stageType: "reception" | "doctor" }>>({});
  const [pointDrafts, setPointDrafts] = useState<Record<number, { stageId: string; name: string }>>({});
  const [editingPointId, setEditingPointId] = useState<number | null>(null);
  const [editingPointName, setEditingPointName] = useState("");
  const [saving, setSaving] = useState(false);
  const [departmentDrafts, setDepartmentDrafts] = useState<Record<number, string>>({});
  const [expandedDepartmentId, setExpandedDepartmentId] = useState<number | null>(null);

  const [reportFromDate, setReportFromDate] = useState(getClinicDate);
  const [reportToDate, setReportToDate] = useState(getClinicDate);
  const [reportDepartmentId, setReportDepartmentId] = useState("");
  const [reportServicePointId, setReportServicePointId] = useState("");
  const [reportStatus, setReportStatus] = useState("");
  const [reportTicketNumber, setReportTicketNumber] = useState("");
  const [reportSummary, setReportSummary] = useState<ReportSummary | null>(null);
  const [reportDepartments, setReportDepartments] = useState<ReportDepartment[]>([]);
  const [reportTickets, setReportTickets] = useState<ReportTicket[]>([]);
  const [reportPage, setReportPage] = useState(1);
  const [reportTotalPages, setReportTotalPages] = useState(1);
  const [reportTotal, setReportTotal] = useState(0);
  const [reportLoading, setReportLoading] = useState(false);
  const [reportError, setReportError] = useState("");
  const [selectedReportTicket, setSelectedReportTicket] = useState<ReportTicketDetail | null>(null);
  const [reportDetailLoading, setReportDetailLoading] = useState(false);
  const [reportExportBusy, setReportExportBusy] = useState(false);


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
    if (!response.ok) throw new Error(data?.message ?? "دریافت اطلاعات با خطا مواجه شد.");
    return data;
  }, [token]);

  const loadDashboard = useCallback(async () => {
    if (!token) return;
    setBusy(true);
    setError("");
    try {
      const [departmentData, userData, optionsData, groupsData, slidesData] = await Promise.all([
        request("/api/admin/departments"),
        request("/api/admin/users"),
        request("/api/admin/users/options"),
        request("/api/display/groups"),
        request("/api/display/slides")
      ]);
      setDepartments(departmentData.departments ?? []);
      setUsers(userData.users ?? []);
      setRoleOptions(optionsData.roles ?? []);
      setServicePointOptions(optionsData.servicePoints ?? []);
      setDisplayGroups((groupsData.groups ?? []) as DisplayGroup[]);
      setDisplaySlides((slidesData.slides ?? []) as DisplaySlide[]);
      setLoaded(true);
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : "خطا در دریافت اطلاعات پنل.";
      setError(message);
      if (message.includes("نشست") || message.includes("توکن")) {
        sessionStorage.removeItem(TOKEN_KEY);
        setToken("");
      }
    } finally {
      setBusy(false);
    }
  }, [request, token]);

  useEffect(() => {
    const appRoot = document.querySelector<HTMLElement>(".app-root");
    appRoot?.classList.add("admin-workspace");
    return () => { appRoot?.classList.remove("admin-workspace"); };
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = adminTheme;
    document.documentElement.style.colorScheme = adminTheme;
    const appRoot = document.querySelector<HTMLElement>(".app-root");
    if (appRoot) appRoot.dataset.theme = adminTheme;
    localStorage.setItem("calling-system-theme", adminTheme);
  }, [adminTheme]);

  useEffect(() => {
    if (!token) return;
    void request("/api/auth/me")
      .then((data) => {
        const roles: string[] = data?.user?.roles ?? [];
        if (!roles.includes("admin")) {
          setError("این حساب کاربری دسترسی مدیر سیستم ندارد.");
          sessionStorage.removeItem(TOKEN_KEY);
          setToken("");
          return;
        }
        setDisplayName(data.user.displayName ?? "مدیر سیستم");
        void loadDashboard();
      })
      .catch(() => {
        sessionStorage.removeItem(TOKEN_KEY);
        setToken("");
        setError("نشست معتبر نیست. لطفاً دوباره وارد شوید.");
      });
  }, [token, request, loadDashboard]);

  useEffect(() => {
    if (token && activeSection === "reports") void loadReports(1);
  }, [token, activeSection]);

  async function mutate(action: () => Promise<unknown>) {
    setSaving(true);
    setError("");
    try {
      await action();
      await loadDashboard();
      setError("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "عملیات انجام نشد.");
    } finally {
      setSaving(false);
    }
  }

  async function createDepartment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await mutate(async () => {
      await request("/api/admin/departments", "POST", {
        name: newDepartment.name.trim(),
        displayOrder: Number(newDepartment.displayOrder) || 0,
        stages: [{ name: newDepartment.stageName.trim(), stageType: "reception", stageOrder: 1 }]
      });
      setNewDepartment({ name: "", stageName: "پذیرش", displayOrder: "0" });
      setShowCreateDepartment(false);
    });
  }

  async function updateDepartment(department: Department, changes: Partial<Pick<Department, "name" | "isActive" | "isPaused">>) {
    await mutate(() => request(`/api/admin/departments/${department.id}`, "PATCH", changes));
  }

  async function saveDepartmentDetails(department: Department) {
    const draft = departmentDrafts[department.id] ?? department.name;
    if (!draft.trim()) {
      setError("نام بخش نمی‌تواند خالی باشد.");
      return;
    }
    await updateDepartment(department, { name: draft.trim() });
  }

  async function addStage(department: Department) {
    const draft = stageDrafts[department.id];
    if (!draft || !draft.name.trim() || !draft.stageType) {
      setError("نوع و نام مرحله را مشخص کنید.");
      return;
    }
    await mutate(async () => {
      await request(`/api/admin/departments/${department.id}/stages`, "POST", {
        name: draft.name.trim(), stageType: draft.stageType
      });
      setStageDrafts((current) => ({ ...current, [department.id]: { name: "", stageType: "doctor" } }));
    });
  }

  async function addServicePoint(department: Department) {
    const draft = pointDrafts[department.id];
    if (!draft?.stageId || !draft.name.trim()) {
      setError("مرحله و نام محل خدمت را مشخص کنید.");
      return;
    }
    await mutate(async () => {
      await request(`/api/admin/departments/${department.id}/service-points`, "POST", {
        stageId: Number(draft.stageId), name: draft.name.trim(), displayOrder: 0
      });
      setPointDrafts((current) => ({ ...current, [department.id]: { ...draft, name: "" } }));
    });
  }

  async function saveStageDisplayGroup(stageId: number, displayGroupId: number | null) {
    await mutate(() => request(`/api/display/stages/${stageId}/group`, "PATCH", { displayGroupId }));
  }

  async function createDisplayGroup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!newDisplayGroupName.trim()) return;
    await mutate(async () => {
      await request("/api/display/groups", "POST", { name: newDisplayGroupName.trim(), displayOrder: Number(newDisplayGroupOrder) || 0 });
      setNewDisplayGroupName("");
      setNewDisplayGroupOrder("0");
    });
  }

  async function updateDisplayGroup(group: DisplayGroup, changes: Partial<Pick<DisplayGroup, "name" | "displayOrder" | "isActive">>) {
    await mutate(() => request(`/api/display/groups/${group.id}`, "PATCH", changes));
  }

  async function deleteDisplayGroup(group: DisplayGroup) {
    if (!window.confirm(`گروه «${group.name}» حذف شود؟`)) return;
    await mutate(() => request(`/api/display/groups/${group.id}`, "DELETE"));
  }

  async function addDisplaySlide(file: File) {
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 8 * 1024 * 1024) {
      setError("فقط تصویر JPG، PNG یا WebP با حجم حداکثر ۸ مگابایت قابل بارگذاری است.");
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        await mutate(() => request("/api/display/slides", "POST", { imageData: String(reader.result), title: file.name.replace(/\.[^.]+$/, ""), displayOrder: displaySlides.length, durationSeconds: 8 }));
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : "بارگذاری تصویر انجام نشد.");
      }
    };
    reader.onerror = () => setError("خواندن فایل تصویر ناموفق بود.");
    reader.readAsDataURL(file);
  }

  async function saveSlide(slide: DisplaySlide) {
    const draft = slideDrafts[slide.id];
    if (!draft) return;
    await mutate(() => request(`/api/display/slides/${slide.id}`, "PATCH", {
      title: draft.title.trim() || null,
      displayOrder: Number(draft.displayOrder) || 0,
      durationSeconds: Number(draft.durationSeconds) || 8
    }));
  }

  async function toggleSlide(slide: DisplaySlide) {
    await mutate(() => request(`/api/display/slides/${slide.id}`, "PATCH", { isActive: !slide.isActive }));
  }

  async function deleteSlide(slide: DisplaySlide) {
    if (!window.confirm("این تصویر از اسلایدر حذف شود؟")) return;
    await mutate(() => request(`/api/display/slides/${slide.id}`, "DELETE"));
  }


  async function deleteDepartment(department: Department) {
    if (!window.confirm(`بخش «${department.name}» و تمام مراحل و محل‌های خدمت آن برای همیشه حذف شود؟ اگر سابقه نوبت داشته باشد، حذف انجام نمی‌شود.`)) return;
    await mutate(() => request(`/api/admin/departments/${department.id}`, "DELETE"));
  }

  async function toggleStage(stage: Stage) {
    await mutate(() => request(`/api/admin/departments/stages/${stage.id}`, "PATCH", { isActive: !stage.isActive }));
  }

  async function deleteStage(stage: Stage) {
    if (!window.confirm(`مرحله «${stage.name}» و محل‌های خدمت وابسته به آن برای همیشه حذف شود؟ اگر سابقه نوبت داشته باشد، حذف انجام نمی‌شود.`)) return;
    await mutate(() => request(`/api/admin/departments/stages/${stage.id}`, "DELETE"));
  }

  async function toggleServicePoint(point: ServicePoint) {
    await mutate(() => request(`/api/admin/departments/service-points/${point.id}`, "PATCH", { isActive: !point.isActive }));
  }

  async function saveServicePoint(point: ServicePoint) {
    if (!editingPointName.trim()) {
      setError("نام محل خدمت نمی‌تواند خالی باشد.");
      return;
    }
    await mutate(async () => {
      await request(`/api/admin/departments/service-points/${point.id}`, "PATCH", { name: editingPointName.trim() });
      setEditingPointId(null);
      setEditingPointName("");
    });
  }

  async function deleteServicePoint(point: ServicePoint) {
    if (!window.confirm(`محل خدمت «${point.name}» حذف شود؟ اگر سابقه نوبت داشته باشد، حذف انجام نمی‌شود.`)) return;
    await mutate(() => request(`/api/admin/departments/service-points/${point.id}`, "DELETE"));
  }


  function reportQuery(includeTableFilters: boolean) {
    const params = new URLSearchParams();
    if (reportFromDate) params.set("fromDate", reportFromDate);
    if (reportToDate) params.set("toDate", reportToDate);
    if (reportDepartmentId) params.set("departmentId", reportDepartmentId);
    if (reportServicePointId) params.set("servicePointId", reportServicePointId);
    if (includeTableFilters && reportStatus) params.set("status", reportStatus);
    if (includeTableFilters && reportTicketNumber) params.set("ticketNumber", reportTicketNumber);
    return params.toString();
  }

  async function loadReports(page = 1) {
    setReportLoading(true);
    setReportError("");
    try {
      const query = reportQuery(false);
      const tableQuery = new URLSearchParams(reportQuery(true));
      tableQuery.set("page", String(page));
      tableQuery.set("pageSize", "25");
      const [summaryData, ticketData] = await Promise.all([
        request(`/api/admin/reports/summary?${query}`),
        request(`/api/admin/reports/tickets?${tableQuery.toString()}`)
      ]);
      setReportSummary(summaryData.summary ?? null);
      setReportDepartments(summaryData.departments ?? []);
      setReportTickets(ticketData.tickets ?? []);
      setReportPage(ticketData.pagination?.page ?? 1);
      setReportTotalPages(Math.max(1, ticketData.pagination?.totalPages ?? 1));
      setReportTotal(ticketData.pagination?.total ?? 0);
    } catch (reason) {
      setReportError(reason instanceof Error ? reason.message : "دریافت گزارش‌ها ناموفق بود.");
    } finally {
      setReportLoading(false);
    }
  }


  function reportExportFilenameDate() {
    return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tehran", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  }

  function reportExportFilters() {
    return [
      reportFromDate ? `از تاریخ: ${formatPersianServiceDate(reportFromDate)}` : "",
      reportToDate ? `تا تاریخ: ${formatPersianServiceDate(reportToDate)}` : "",
      reportDepartmentId ? `بخش: ${departments.find((item) => item.id === Number(reportDepartmentId))?.name ?? "—"}` : "همه بخش‌ها",
      reportServicePointId ? `محل خدمت: ${servicePointOptions.find((item) => item.id === Number(reportServicePointId))?.name ?? "—"}` : "همه محل‌های خدمت",
      reportStatus ? `وضعیت: ${reportStatusLabel(reportStatus as ReportStatus)}` : "همه وضعیت‌ها",
      reportTicketNumber ? `شماره نوبت: ${reportTicketNumber}` : "همه شماره‌ها"
    ].filter(Boolean);
  }

  function reportPrintHtml(data: ReportExportData) {
    const escapeHtml = (value: unknown) => String(value ?? "—")
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
    const statusText = (ticket: ReportExportData["tickets"][number]) =>
      ticket.completionOutcome === "no_show" ? "عدم مراجعه" :
      ticket.completionOutcome === "rejected" ? "رد خدمت" :
      reportStatusLabel(ticket.status as ReportStatus);
    const summaryRows = [
      ["کل نوبت‌ها", data.summary.total], ["تکمیل‌شده", data.summary.completed],
      ["عدم مراجعه", data.summary.noShow], ["رد خدمت", data.summary.rejected],
      ["لغوشده", data.summary.cancelled], ["منقضی‌شده", data.summary.expired],
      ["در انتظار", data.summary.waiting], ["در حال خدمت", data.summary.inService]
    ];
    const departmentRows = data.departments.map((item) => `<tr><td>${escapeHtml(item.departmentName)}</td><td>${item.total.toLocaleString("fa-IR")}</td><td>${item.completed.toLocaleString("fa-IR")}</td><td>${item.noShow.toLocaleString("fa-IR")}</td><td>${item.rejected.toLocaleString("fa-IR")}</td><td>${item.cancelled.toLocaleString("fa-IR")}</td><td>${item.expired.toLocaleString("fa-IR")}</td><td>${item.waiting.toLocaleString("fa-IR")}</td><td>${item.inService.toLocaleString("fa-IR")}</td></tr>`).join("");
    const ticketRows = data.tickets.map((ticket) => `<tr>
      <td>${escapeHtml(formatPersianServiceDate(ticket.serviceDate))}</td>
      <td>${ticket.ticketNumber.toLocaleString("fa-IR")}</td>
      <td>${escapeHtml(ticket.departmentName)}</td><td>${escapeHtml(ticket.stageName)}</td>
      <td>${escapeHtml(ticket.servicePointName)}</td><td>${escapeHtml(formatReportDate(ticket.issuedAt))}</td>
      <td>${escapeHtml(statusText(ticket))}</td>
    </tr>`).join("");
    const filters = reportExportFilters().map((item) => `<span>${escapeHtml(item)}</span>`).join("");
    const generatedAt = new Intl.DateTimeFormat("fa-IR", { timeZone: "Asia/Tehran", dateStyle: "long", timeStyle: "short" }).format(new Date());
    return `<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><title>گزارش سوابق نوبت‌ها</title>
      <base href="${window.location.origin}/">
      <style>
        @font-face{font-family:ClinicIranSans;src:url('/fonts/IRANSansXFaNum-Regular.ttf') format('truetype');font-weight:400}
        @font-face{font-family:ClinicIranSans;src:url('/fonts/IRANSansXFaNum-Bold.ttf') format('truetype');font-weight:700}
        *{box-sizing:border-box}body{font-family:ClinicIranSans,Tahoma,sans-serif;color:#172033;margin:0;font-size:10px;direction:rtl}
        h1{font-size:20px;margin:0 0 5px}h2{font-size:14px;margin:18px 0 8px}
        .header{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #1d4ed8;padding-bottom:12px}
        .muted{color:#64748b;font-size:9px}.filters{display:flex;flex-wrap:wrap;gap:6px;margin:12px 0}
        .filters span{border:1px solid #cbd5e1;border-radius:5px;padding:4px 7px}
        .summary{display:grid;grid-template-columns:repeat(4,1fr);gap:7px;margin:10px 0}
        .metric{border:1px solid #cbd5e1;border-radius:6px;padding:7px}.metric strong{display:block;font-size:15px;margin-top:3px}
        table{width:100%;border-collapse:collapse;table-layout:auto}th,td{border:1px solid #cbd5e1;padding:6px 5px;text-align:right;vertical-align:middle}
        th{background:#eaf0ff;font-weight:700}thead{display:table-header-group}tr{break-inside:avoid;page-break-inside:avoid}
        .footer{margin-top:12px;text-align:left;color:#64748b;font-size:8px}
        @page{size:A4 landscape;margin:12mm 10mm 16mm;@bottom-center{content:"صفحه " counter(page) " از " counter(pages);font-family:ClinicIranSans;font-size:9px;color:#64748b}}
        @media screen{body{padding:18px}.print-action{position:sticky;top:0;margin:0 0 12px;padding:9px 15px;border:0;border-radius:7px;background:#1d4ed8;color:#fff;font:inherit;cursor:pointer}}
        @media print{.print-action{display:none}}
      </style></head><body>
      <button class="print-action" onclick="window.print()">چاپ / ذخیره به‌صورت PDF</button>
      <header class="header"><div><h1>گزارش سوابق نوبت‌های درمانگاه</h1><div class="muted">گزارش آماری و فهرست کامل نوبت‌های منطبق با فیلترها</div></div><div class="muted">زمان تهیه: ${escapeHtml(generatedAt)}<br>تعداد رکوردها: ${data.total.toLocaleString("fa-IR")}</div></header>
      <div class="filters">${filters}</div>
      <h2>خلاصه وضعیت نوبت‌ها</h2><div class="summary">${summaryRows.map(([label,value])=>`<div class="metric">${label}<strong>${Number(value).toLocaleString("fa-IR")}</strong></div>`).join("")}</div>
      <h2>عملکرد بخش‌ها</h2><table><thead><tr><th>بخش</th><th>کل</th><th>تکمیل</th><th>عدم مراجعه</th><th>رد خدمت</th><th>لغو</th><th>انقضا</th><th>در انتظار</th><th>در حال خدمت</th></tr></thead><tbody>${departmentRows || '<tr><td colspan="9">داده‌ای ثبت نشده است.</td></tr>'}</tbody></table>
      <h2>فهرست کامل سوابق نوبت‌ها</h2><table><thead><tr><th>تاریخ</th><th>شماره</th><th>بخش</th><th>مرحله</th><th>محل خدمت</th><th>زمان صدور</th><th>وضعیت</th></tr></thead><tbody>${ticketRows || '<tr><td colspan="7">نوبتی با این فیلترها پیدا نشد.</td></tr>'}</tbody></table>
      <div class="footer">این گزارش به‌صورت خودکار از سامانه صف و فراخوان درمانگاه تولید شده است.</div>
      <script>window.addEventListener('load',()=>{const ready=document.fonts?.ready??Promise.resolve();ready.then(()=>setTimeout(()=>window.print(),350));});window.addEventListener('afterprint',()=>window.close());</script>
      </body></html>`;
  }

  async function exportReportExcel() {
    setReportExportBusy(true);
    setReportError("");
    try {
      const query = reportQuery(true);
      const data = await request(`/api/admin/reports/export-data?${query}`) as ReportExportData;
      downloadReportWorkbook(data, reportExportFilenameDate(), reportExportFilters());
    } catch (reason) {
      setReportError(reason instanceof Error ? reason.message : "ساخت فایل Excel ناموفق بود.");
    } finally {
      setReportExportBusy(false);
    }
  }

  async function exportReportPdf() {
    const printWindow = window.open("", "_blank");
    if (!printWindow) {
      setReportError("پنجره خروجی PDF مسدود شد. اجازه بازشدن پنجره‌های جدید را برای این سامانه فعال کنید.");
      return;
    }
    printWindow.document.write("<!doctype html><html lang='fa' dir='rtl'><meta charset='utf-8'><title>در حال آماده‌سازی گزارش</title><body style='font-family:Tahoma;padding:32px'>در حال آماده‌سازی فایل PDF...</body></html>");
    printWindow.document.close();
    setReportExportBusy(true);
    setReportError("");
    try {
      const query = reportQuery(true);
      const data = await request(`/api/admin/reports/export-data?${query}`) as ReportExportData;
      printWindow.document.open();
      printWindow.document.write(reportPrintHtml(data));
      printWindow.document.close();
    } catch (reason) {
      printWindow.close();
      setReportError(reason instanceof Error ? reason.message : "آماده‌سازی PDF ناموفق بود.");
    } finally {
      setReportExportBusy(false);
    }
  }

  async function openReportTicket(ticketId: number) {
    setReportDetailLoading(true);
    setReportError("");
    try {
      const data = await request(`/api/admin/reports/tickets/${ticketId}`);
      setSelectedReportTicket(data as ReportTicketDetail);
    } catch (reason) {
      setReportError(reason instanceof Error ? reason.message : "دریافت جزئیات نوبت ناموفق بود.");
    } finally {
      setReportDetailLoading(false);
    }
  }

  async function submitLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.message ?? "ورود ناموفق بود.");
      sessionStorage.setItem(TOKEN_KEY, data.accessToken);
      setPassword("");
      setToken(data.accessToken);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "ورود انجام نشد.");
    } finally {
      setBusy(false);
    }
  }

  async function logout() {
    if (token) {
      await fetch("/api/auth/logout", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` }
      }).catch(() => undefined);
    }
    sessionStorage.removeItem(TOKEN_KEY);
    setToken("");
    setLoaded(false);
    setDepartments([]);
    setUsers([]);
    window.location.assign("/operator");
  }

  function openCreateUser() {
    const defaultRole = roleOptions.find((role) => role.code !== "admin")?.code ?? roleOptions[0]?.code ?? "";
    setEditingUserId(null);
    setUserDraft({ username: "", displayName: "", password: "", roleCode: defaultRole, servicePointIds: [] });
    setPasswordResetUserId(null);
    setShowUserForm(true);
    setError("");
  }

  function openEditUser(user: User) {
    setEditingUserId(user.id);
    setUserDraft({
      username: user.username,
      displayName: user.displayName,
      password: "",
      roleCode: user.roles[0] ?? "",
      servicePointIds: user.servicePoints.map((point) => point.id)
    });
    setPasswordResetUserId(null);
    setShowUserForm(true);
    setError("");
  }

  async function saveUser(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!userDraft.roleCode) {
      setError("لطفاً نقش کاربر را انتخاب کنید.");
      return;
    }
    if (userDraft.roleCode !== "admin" && userDraft.servicePointIds.length === 0) {
      setError("برای این نقش حداقل یک محل خدمت انتخاب کنید.");
      return;
    }
    const payload = {
      username: userDraft.username.trim(),
      roleCode: userDraft.roleCode,
      servicePointIds: userDraft.roleCode === "admin" ? [] : userDraft.servicePointIds
    };
    await mutate(async () => {
      if (editingUserId) {
        await request(`/api/admin/users/${editingUserId}`, "PATCH", payload);
      } else {
        await request("/api/admin/users", "POST", { ...payload, password: userDraft.password });
      }
      setShowUserForm(false);
      setEditingUserId(null);
      setUserDraft({ username: "", displayName: "", password: "", roleCode: "", servicePointIds: [] });
    });
  }

  async function deleteUser(user: User) {
    if (!window.confirm(`حساب «${user.username}» برای همیشه حذف شود؟ سوابق نوبت و گزارش‌ها باقی می‌مانند، اما دیگر به این حساب متصل نخواهند بود. این عملیات قابل بازگشت نیست.`)) return;
    await mutate(() => request(`/api/admin/users/${user.id}`, "DELETE"));
  }

  async function toggleUserStatus(user: User) {
    await mutate(() => request(`/api/admin/users/${user.id}/status`, "PATCH", { isActive: !user.isActive }));
  }

  async function resetUserPassword(userId: number) {
    if (passwordDraft.length < 5) {
      setError("رمز عبور باید حداقل ۵ نویسه باشد.");
      return;
    }
    await mutate(async () => {
      await request(`/api/admin/users/${userId}/password`, "PATCH", { password: passwordDraft });
      setPasswordResetUserId(null);
      setPasswordDraft("");
    });
  }

            const userForm = showUserForm ? (
              <form className="admin-form-card" onSubmit={saveUser}>
                <h3>{editingUserId ? "ویرایش حساب کاربری" : "ایجاد حساب کاربری"}</h3>
                <div className="admin-form-grid">
                  <label>نام کاربری<input required minLength={3} value={userDraft.username} onChange={(e) => setUserDraft({ ...userDraft, username: e.target.value })} placeholder="مثلاً reception1" /></label>
                  {!editingUserId && <label>رمز عبور اولیه<input required minLength={5} type="password" value={userDraft.password} onChange={(e) => setUserDraft({ ...userDraft, password: e.target.value })} /></label>}
                  <label>نقش کاربر<select value={userDraft.roleCode} onChange={(e) => setUserDraft({ ...userDraft, roleCode: e.target.value, servicePointIds: e.target.value === "admin" ? [] : userDraft.servicePointIds })}>{roleOptions.map((role) => <option key={role.id} value={role.code}>{role.name}</option>)}</select></label>
                </div>
                {userDraft.roleCode !== "admin" && (
                  <div className="admin-user-point-picker">
                    <strong>محل‌های خدمت مجاز</strong>
                    <p>کاربر فقط می‌تواند از محل‌های خدمتی که اینجا انتخاب می‌کنید وارد شود.</p>
                    {servicePointOptions.length ? (
                      <div className="admin-user-point-grid">
                        {servicePointOptions.map((point) => (
                          <label key={point.id}>
                            <input type="checkbox" checked={userDraft.servicePointIds.includes(point.id)} onChange={(e) => setUserDraft({ ...userDraft, servicePointIds: e.target.checked ? [...userDraft.servicePointIds, point.id] : userDraft.servicePointIds.filter((id) => id !== point.id) })} />
                            <span><strong>{point.name}</strong><small>{point.departmentName} · {point.stageName}</small></span>
                          </label>
                        ))}
                      </div>
                    ) : <p className="admin-empty">برای اتصال کاربر ابتدا محل خدمت فعال تعریف کنید.</p>}
                  </div>
                )}
                <div className="admin-user-form-actions">
                  <button className="admin-primary-button" type="submit" disabled={saving}>{saving ? "در حال ذخیره..." : editingUserId ? "ذخیره تغییرات" : "ایجاد کاربر"}</button>
                  <button type="button" onClick={() => setShowUserForm(false)}>انصراف</button>
                </div>
              </form>
            ) : null;

  const activeDepartments = departments.filter((item) => item.isActive).length;
  const pausedDepartments = departments.filter((item) => item.isPaused).length;
  const activeUsers = users.filter((item) => item.isActive).length;
  const servicePointCount = departments.reduce(
    (total, department) => total + department.stages.reduce(
      (stageTotal, stage) => stageTotal + stage.servicePoints.filter((point) => point.isActive).length, 0
    ), 0
  );
  const currentNav = NAV_ITEMS.find((item) => item.id === activeSection) ?? NAV_ITEMS[0]!;

  if (!token) {
    return (
      <main className="admin-login-page">
        <section className="admin-login-card">
          <div className="admin-brand-mark">CS</div>
          <p className="admin-kicker">CALLING SYSTEM · ADMINISTRATION</p>
          <h1>ورود به پنل مدیریت</h1>
          <p className="admin-login-description">برای مدیریت بخش‌ها، کاربران و تنظیمات درمانگاه وارد حساب مدیر سیستم شوید.</p>
          <form onSubmit={submitLogin} className="admin-login-form">
            <label>نام کاربری
              <input value={username} onChange={(event) => setUsername(event.target.value)} autoComplete="username" required />
            </label>
            <label>رمز عبور
              <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" required />
            </label>
            {error && <div className="admin-error" role="alert">{error}</div>}
            <button type="submit" disabled={busy}>{busy ? "در حال ورود..." : "ورود به پنل مدیریت"}</button>
          </form>
          <a className="admin-back-link" href="/operator">بازگشت به پنل کارکنان</a>
        </section>
      </main>
    );
  }

  return (
    <main className={`admin-layout${sidebarCollapsed ? " sidebar-collapsed" : ""}`} data-mobile-menu-open={mobileMenuOpen}>
      {mobileMenuOpen && <button type="button" className="admin-sidebar-backdrop" aria-label="بستن منو" onClick={() => setMobileMenuOpen(false)} />}
      <aside className={`admin-sidebar${mobileMenuOpen ? " is-mobile-open" : ""}`}>
        <div className="admin-sidebar-head">
          <a className="admin-brand" href="/operator" title="Calling System">
            <span className="admin-brand-mark">CS</span>
            <span className="admin-brand-copy"><strong>Calling System</strong><small>مدیریت درمانگاه</small></span>
          </a>
          <button type="button" className="admin-sidebar-collapse" onClick={() => setSidebarCollapsed((value) => !value)} aria-label={sidebarCollapsed ? "باز کردن منو" : "جمع کردن منو"} title={sidebarCollapsed ? "باز کردن منو" : "جمع کردن منو"}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d={sidebarCollapsed ? "M15 5l-7 7 7 7" : "M9 5l7 7-7 7"} /></svg>
          </button>
          <button type="button" className="admin-sidebar-mobile-close" onClick={() => setMobileMenuOpen(false)} aria-label="بستن منو">×</button>
        </div>
        <button type="button" className="admin-theme-menu-toggle" onClick={() => setAdminTheme((theme) => theme === "dark" ? "light" : "dark")} aria-label={adminTheme === "dark" ? "فعال‌کردن حالت روشن" : "فعال‌کردن حالت تاریک"} title={adminTheme === "dark" ? "حالت روشن" : "حالت تاریک"}>
          <span className="admin-theme-icon" aria-hidden="true">{adminTheme === "dark" ? "☀" : "☾"}</span>
          <span className="admin-theme-label">{adminTheme === "dark" ? "حالت روشن" : "حالت تاریک"}</span>
          <small>تغییر پوسته</small>
        </button>
        <div className="admin-nav-label">مدیریت</div>
        <nav className="admin-nav" aria-label="منوی مدیریت">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={activeSection === item.id ? "active" : ""}
              onClick={() => { setActiveSection(item.id); setMobileMenuOpen(false); }}
              aria-current={activeSection === item.id ? "page" : undefined}
              title={item.label}
            >
              <AdminNavIcon id={item.id} />
              <span className="admin-nav-copy">{item.label}</span>
              {!["dashboard", "departments", "service-points", "users", "display", "reports"].includes(item.id) && <small>به‌زودی</small>}
            </button>
          ))}
        </nav>
        <div className="admin-sidebar-bottom">
          <button type="button" onClick={() => void logout()} title="خروج از حساب">
            <svg className="admin-nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M10 17l5-5-5-5 M15 12H3 M12 3h6a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-6" /></svg>
            <span className="admin-nav-copy">خروج از حساب</span>
          </button>
        </div>
      </aside>

      <section className="admin-main">
        <header className="admin-topbar">
          <div className="admin-topbar-heading">
            <button type="button" className="admin-mobile-menu-trigger" onClick={() => setMobileMenuOpen(true)} aria-label="باز کردن منو"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16" /></svg></button>
            <div><span className="admin-breadcrumb">مدیریت درمانگاه / {currentNav.label}</span>
            <h1>{currentNav.label}</h1></div>
          </div>
          <div className="admin-profile">
            <span className="admin-avatar">{displayName.slice(0, 1)}</span>
            <span><strong>{displayName}</strong><small>مدیر سیستم</small></span>
          </div>
        </header>

        {activeSection === "dashboard" ? (
          <div className="admin-dashboard">
            <section className="admin-welcome">
              <div>
                <span>داشبورد مدیریتی</span>
                <h2>نمای کلی عملکرد درمانگاه</h2>
                <p>وضعیت بخش‌ها، کاربران و محل‌های خدمت را از این قسمت بررسی کنید.</p>
              </div>
              <div className="admin-welcome-mark">CS</div>
            </section>

            {error && <div className="admin-error" role="alert">{error}</div>}
            <div className="admin-section-title">
              <div><h2>خلاصه سیستم</h2><p>اطلاعات دریافت‌شده از سامانه</p></div>
              <button type="button" onClick={() => void loadDashboard()} disabled={busy}>{busy ? "در حال بروزرسانی..." : "بروزرسانی اطلاعات"}</button>
            </div>

            <div className="admin-stat-grid">
              <article className="admin-stat-card"><span className="admin-stat-icon">ب</span><small>بخش‌های فعال</small><strong>{loaded ? activeDepartments.toLocaleString("fa-IR") : "—"}</strong><em>از {departments.length.toLocaleString("fa-IR")} بخش ثبت‌شده</em></article>
              <article className="admin-stat-card"><span className="admin-stat-icon">ک</span><small>کاربران فعال</small><strong>{loaded ? activeUsers.toLocaleString("fa-IR") : "—"}</strong><em>از {users.length.toLocaleString("fa-IR")} حساب کاربری</em></article>
              <article className="admin-stat-card"><span className="admin-stat-icon">م</span><small>محل‌های خدمت فعال</small><strong>{loaded ? servicePointCount.toLocaleString("fa-IR") : "—"}</strong><em>پذیرش‌ها و اتاق‌های فعال</em></article>
              <article className="admin-stat-card"><span className="admin-stat-icon">ت</span><small>بخش‌های متوقف</small><strong>{loaded ? pausedDepartments.toLocaleString("fa-IR") : "—"}</strong><em>توقف صدور نوبت</em></article>
            </div>

            <section className="admin-panel-card">
              <div className="admin-section-title"><div><h2>وضعیت بخش‌ها</h2><p>آخرین وضعیت بخش‌های تعریف‌شده</p></div><button type="button" onClick={() => setActiveSection("departments")}>مدیریت بخش‌ها</button></div>
              {departments.length === 0 ? <p className="admin-empty">{loaded ? "هنوز بخشی ثبت نشده است." : "در حال دریافت اطلاعات..."}</p> : (
                <div className="admin-department-list">
                  {departments.map((department) => (
                    <div className="admin-department-row" key={department.id}>
                      <span className="admin-department-dot" />
                      <strong>{department.name}</strong>
                      <span className={department.isActive ? "admin-status active" : "admin-status inactive"}>{department.isActive ? "فعال" : "غیرفعال"}</span>
                      {department.isPaused && <span className="admin-status paused">صدور نوبت متوقف</span>}
                      <small>{department.stages.reduce((total, stage) => total + stage.servicePoints.length, 0).toLocaleString("fa-IR")} محل خدمت</small>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        ) : activeSection === "departments" ? (
          <div className="admin-management-page">
            <div className="admin-section-title">
              <div><h2>بخش‌های درمانگاه</h2><p>تعریف بخش، مراحل خدمت و وضعیت صدور نوبت</p></div>
              <button type="button" onClick={() => setShowCreateDepartment((value) => !value)}>{showCreateDepartment ? "بستن فرم" : "افزودن بخش جدید"}</button>
            </div>
            {error && <div className="admin-error" role="alert">{error}</div>}
            {showCreateDepartment && (
              <form className="admin-form-card" onSubmit={createDepartment}>
                <h3>تعریف بخش جدید</h3>
                <div className="admin-form-grid">
                  <label>نام بخش<input required value={newDepartment.name} onChange={(e) => setNewDepartment({ ...newDepartment, name: e.target.value })} placeholder="مثلاً قلب و عروق" /></label>
                  <label>عنوان مرحله اول<input required value={newDepartment.stageName} onChange={(e) => setNewDepartment({ ...newDepartment, stageName: e.target.value })} /></label>
                  <label>ترتیب نمایش<input type="number" min="0" value={newDepartment.displayOrder} onChange={(e) => setNewDepartment({ ...newDepartment, displayOrder: e.target.value })} /></label>
                </div>
                <p className="admin-form-note">پس از ساخت بخش، می‌توانید مراحل بعدی و محل‌های خدمت را جداگانه اضافه کنید.</p>
                <button className="admin-primary-button" type="submit" disabled={saving}>{saving ? "در حال ذخیره..." : "ایجاد بخش"}</button>
              </form>
            )}
            {departments.map((department) => {
              const expanded = expandedDepartmentId === department.id;
              const departmentNameDraft = departmentDrafts[department.id] ?? department.name;
              return (
              <article className={`admin-management-card ${expanded ? "is-expanded" : ""}`} key={department.id}>
                <button type="button" className="admin-department-summary" aria-expanded={expanded} onClick={() => setExpandedDepartmentId(expanded ? null : department.id)}>
                  <span className="admin-code">{department.code}</span>
                  <strong>{department.name}</strong>
                  <span className={department.isActive ? "admin-status active" : "admin-status inactive"}>{department.isActive ? "فعال" : "غیرفعال"}</span>
                  {department.isPaused && <span className="admin-status paused">توقف صدور نوبت</span>}
                  <span className="admin-department-chevron">{expanded ? "−" : "+"}</span>
                </button>
                {expanded && <div className="admin-department-details">
                  <div className="admin-management-card-head">
                    <div className="admin-department-edit">
                      <label>نام بخش<input aria-label="نام بخش" value={departmentNameDraft} onChange={(e) => setDepartmentDrafts((v) => ({ ...v, [department.id]: e.target.value }))} /></label>
                      <button type="button" onClick={() => void saveDepartmentDetails(department)} disabled={saving || departmentNameDraft.trim() === department.name}>ذخیره نام</button>
                    </div>
                    <div className="admin-inline-actions">
                      <button type="button" onClick={() => void updateDepartment(department, { isActive: !department.isActive })} disabled={saving}>{department.isActive ? "غیرفعال‌سازی" : "فعال‌سازی"}</button>
                      <button type="button" onClick={() => void updateDepartment(department, { isPaused: !department.isPaused })} disabled={saving}>{department.isPaused ? "ادامه صدور نوبت" : "توقف صدور نوبت"}</button>
                      <button type="button" className="admin-danger-button" onClick={() => void deleteDepartment(department)} disabled={saving}>حذف بخش</button>
                    </div>
                  </div>
                <div className="admin-stage-list">
                  {department.stages.map((stage) => (
                    <div className="admin-stage-block" key={stage.id}>
                      <div className="admin-stage-heading"><strong>{stage.stageOrder.toLocaleString("fa-IR")}. {stage.name}</strong><span className="admin-status active">{stage.stageType === "doctor" ? "اتاق پزشک" : "پذیرش"}</span><span className="admin-code">{stage.code}</span><div className="admin-inline-actions"><span className={stage.isActive ? "admin-status active" : "admin-status inactive"}>{stage.isActive ? "فعال" : "غیرفعال"}</span><button type="button" onClick={() => void toggleStage(stage)} disabled={saving}>{stage.isActive ? "غیرفعال‌سازی مرحله" : "فعال‌سازی مرحله"}</button><button type="button" className="admin-danger-button" onClick={() => void deleteStage(stage)} disabled={saving}>حذف مرحله</button></div></div>
                      {stage.servicePoints.length ? stage.servicePoints.map((point) => (
                        <div className="admin-point-row" key={point.id}>
                          {editingPointId === point.id ? (
                            <>
                              <input aria-label={`نام محل خدمت ${point.name}`} value={editingPointName} onChange={(e) => setEditingPointName(e.target.value)} />
                              <small>{point.pointType === "room" ? "اتاق پزشک" : "پذیرش"} · {point.code}</small>
                              <button type="button" onClick={() => void saveServicePoint(point)} disabled={saving || !editingPointName.trim()}>ذخیره</button>
                              <button type="button" onClick={() => { setEditingPointId(null); setEditingPointName(""); }} disabled={saving}>انصراف</button>
                            </>
                          ) : (
                            <>
                              <span>{point.name}</span><small>{point.pointType === "room" ? "اتاق پزشک" : "پذیرش"} · {point.code}</small>
                              <span className={point.isActive ? "admin-status active" : "admin-status inactive"}>{point.isActive ? "فعال" : "غیرفعال"}</span>
                              <button type="button" onClick={() => { setEditingPointId(point.id); setEditingPointName(point.name); }} disabled={saving}>ویرایش</button>
                              <button type="button" onClick={() => void toggleServicePoint(point)} disabled={saving}>{point.isActive ? "غیرفعال‌کردن" : "فعال‌کردن"}</button>
                              <button type="button" className="admin-danger-button" onClick={() => void deleteServicePoint(point)} disabled={saving}>حذف خدمت</button>
                            </>
                          )}
                        </div>
                      )) : <p className="admin-empty">برای این مرحله هنوز محل خدمتی تعریف نشده است.</p>}
                    </div>
                  ))}
                </div>
                <div className="admin-add-forms">
                  <form onSubmit={(e) => { e.preventDefault(); void addStage(department); }}>
                    <h4>افزودن مرحله</h4>
                    <select aria-label="نوع مرحله" value={stageDrafts[department.id]?.stageType ?? "doctor"} onChange={(e) => setStageDrafts((v) => ({ ...v, [department.id]: { name: v[department.id]?.name ?? "", stageType: e.target.value as "reception" | "doctor" } }))}>
                      {!department.stages.some((stage) => stage.stageType === "reception") && <option value="reception">پذیرش</option>}
                      {!department.stages.some((stage) => stage.stageType === "doctor") && <option value="doctor">اتاق پزشک</option>}
                    </select>
                    <input aria-label="نام مرحله" placeholder="نام مرحله" value={stageDrafts[department.id]?.name ?? ""} onChange={(e) => setStageDrafts((v) => ({ ...v, [department.id]: { name: e.target.value, stageType: v[department.id]?.stageType ?? "doctor" } }))} />
                    <button type="submit" disabled={saving || !department.isActive || department.stages.length >= 2}>افزودن مرحله</button>
                    {department.stages.length >= 2 && <small>این بخش هر دو مرحله مجاز را دارد.</small>}
                  </form>
                  <form onSubmit={(e) => { e.preventDefault(); void addServicePoint(department); }}>
                    <h4>افزودن محل خدمت</h4>
                    <select aria-label="مرحله محل خدمت" value={pointDrafts[department.id]?.stageId ?? ""} onChange={(e) => setPointDrafts((v) => ({ ...v, [department.id]: { stageId: e.target.value, name: v[department.id]?.name ?? "" } }))}>
                      <option value="">انتخاب مرحله</option>
                      {department.stages.map((stage) => <option key={stage.id} value={stage.id}>{stage.name} · {stage.stageType === "doctor" ? "اتاق پزشک" : "پذیرش"}</option>)}
                    </select>
                    <input aria-label="نام محل خدمت" placeholder="نام محل خدمت" value={pointDrafts[department.id]?.name ?? ""} onChange={(e) => setPointDrafts((v) => ({ ...v, [department.id]: { stageId: v[department.id]?.stageId ?? "", name: e.target.value } }))} />
                    <small>نوع محل خدمت به‌صورت خودکار از مرحله انتخاب‌شده تعیین می‌شود.</small>
                    <button type="submit" disabled={saving || !department.isActive || department.stages.length === 0}>افزودن محل خدمت</button>
                  </form>
                </div>

                </div>}
              </article>
              );
            })}
            {!departments.length && loaded && <p className="admin-empty">هنوز بخشی ثبت نشده است.</p>}
          </div>
        ) : activeSection === "display" ? (
          <div className="admin-management-page">
            <section className="admin-panel-card">
              <div className="admin-section-title">
                <div><h2>گروه‌های نمایشی</h2><p>گروه‌ها را تعریف کنید و مراحل خدمت را به هر گروه متصل کنید.</p></div>
              </div>
              {error && <div className="admin-error" role="alert">{error}</div>}
              <form className="admin-add-forms" onSubmit={createDisplayGroup}>
                <div>
                  <h4>افزودن گروه جدید</h4>
                  <input aria-label="نام گروه نمایشی" placeholder="مثلاً پذیرش عمومی" value={newDisplayGroupName} onChange={(e) => setNewDisplayGroupName(e.target.value)} required />
                  <input aria-label="ترتیب گروه" type="number" min="0" value={newDisplayGroupOrder} onChange={(e) => setNewDisplayGroupOrder(e.target.value)} />
                  <button type="submit" disabled={saving}>افزودن گروه</button>
                </div>
              </form>
              <div className="admin-display-group-list">
                {displayGroups.map((group) => (
                  <article className="admin-display-group-card" key={group.id}>
                    <div className="admin-display-group-fields">
                      <label>نام گروه<input value={group.name} onChange={(e) => setDisplayGroups((items) => items.map((item) => item.id === group.id ? { ...item, name: e.target.value } : item))} /></label>
                      <label>ترتیب نمایش<input type="number" min="0" value={group.displayOrder} onChange={(e) => setDisplayGroups((items) => items.map((item) => item.id === group.id ? { ...item, displayOrder: Number(e.target.value) || 0 } : item))} /></label>
                    </div>
                    <div className="admin-inline-actions">
                      <button type="button" onClick={() => void updateDisplayGroup(group, { name: group.name, displayOrder: group.displayOrder })} disabled={saving}>ذخیره</button>
                      <button type="button" onClick={() => void updateDisplayGroup(group, { isActive: !group.isActive })} disabled={saving}>{group.isActive ? "غیرفعال‌سازی" : "فعال‌سازی"}</button>
                      <button type="button" onClick={() => void deleteDisplayGroup(group)} disabled={saving}>حذف</button>
                      <span className={group.isActive ? "admin-status active" : "admin-status inactive"}>{group.isActive ? "فعال" : "غیرفعال"}</span>
                    </div>
                  </article>
                ))}
                {!displayGroups.length && <p className="admin-empty">هنوز گروه نمایشی ثبت نشده است.</p>}
              </div>
              <div className="admin-section-title"><div><h3>اتصال مراحل خدمت به گروه‌ها</h3><p>هر مرحله فقط به یک گروه نمایشی اختصاص داده می‌شود.</p></div></div>
              <div className="admin-stage-list">
                {departments.flatMap((department) => department.stages.map((stage) => ({ department, stage }))).map(({ department, stage }) => (
                  <div className="admin-display-stage-row" key={stage.id}>
                    <div><strong>{stage.name}</strong><small>{department.name}</small></div>
                    <select aria-label={`گروه نمایشی ${stage.name}`} value={stage.displayGroupId ?? ""} onChange={(e) => void saveStageDisplayGroup(stage.id, e.target.value ? Number(e.target.value) : null)} disabled={saving}>
                      <option value="">بدون گروه</option>
                      {displayGroups.filter((group) => group.isActive).map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}
                    </select>
                  </div>
                ))}
              </div>
            </section>

            <section className="admin-panel-card">
              <div className="admin-section-title"><div><h2>تصاویر اسلایدر</h2><p>تصاویر روی سرور سامانه ذخیره می‌شوند؛ حداکثر حجم هر تصویر ۸ مگابایت است.</p></div></div>
              <label className="admin-slide-upload">
                <span>انتخاب تصویر برای افزودن به اسلایدر</span>
                <input type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => { const file = e.target.files?.[0]; if (file) void addDisplaySlide(file); e.currentTarget.value = ""; }} disabled={saving} />
              </label>
              <div className="admin-slide-grid">
                {displaySlides.map((slide) => {
                  const draft = slideDrafts[slide.id] ?? { title: slide.title ?? "", displayOrder: String(slide.displayOrder), durationSeconds: String(slide.durationSeconds) };
                  return (
                    <article className="admin-slide-card" key={slide.id}>
                      <img src={slide.imageUrl} alt={slide.title ?? "تصویر اسلایدر"} />
                      <div className="admin-slide-fields">
                        <label>عنوان<input value={draft.title} onChange={(e) => setSlideDrafts((items) => ({ ...items, [slide.id]: { ...draft, title: e.target.value } }))} /></label>
                        <div>
                          <label>ترتیب<input type="number" min="0" value={draft.displayOrder} onChange={(e) => setSlideDrafts((items) => ({ ...items, [slide.id]: { ...draft, displayOrder: e.target.value } }))} /></label>
                          <label>مدت نمایش (ثانیه)<input type="number" min="3" max="60" value={draft.durationSeconds} onChange={(e) => setSlideDrafts((items) => ({ ...items, [slide.id]: { ...draft, durationSeconds: e.target.value } }))} /></label>
                        </div>
                      </div>
                      <div className="admin-inline-actions">
                        <button type="button" onClick={() => void saveSlide(slide)} disabled={saving}>ذخیره</button>
                        <button type="button" onClick={() => void toggleSlide(slide)} disabled={saving}>{slide.isActive ? "غیرفعال‌سازی" : "فعال‌سازی"}</button>
                        <button type="button" onClick={() => void deleteSlide(slide)} disabled={saving}>حذف تصویر</button>
                        <span className={slide.isActive ? "admin-status active" : "admin-status inactive"}>{slide.isActive ? "فعال" : "غیرفعال"}</span>
                      </div>
                    </article>
                  );
                })}
                {!displaySlides.length && <p className="admin-empty">هنوز تصویری برای اسلایدر بارگذاری نشده است.</p>}
              </div>
            </section>
          </div>

        ) : activeSection === "reports" ? (
          <div className="admin-management-page admin-reports-page">
            {reportError && <div className="admin-error" role="alert">{reportError}</div>}
            <section className="admin-panel-card admin-report-filters">
              <div className="admin-section-title"><div><h2>فیلتر گزارش‌ها</h2><p>بازه زمانی و محدوده موردنظر را انتخاب کنید.</p></div><button type="button" onClick={() => void loadReports(1)} disabled={reportLoading}>{reportLoading ? "در حال دریافت..." : "اعمال فیلترها"}</button></div>
              <div className="admin-report-filter-grid">
                <PersianDatePicker label="از تاریخ" value={reportFromDate} onChange={setReportFromDate} />
                <PersianDatePicker label="تا تاریخ" value={reportToDate} onChange={setReportToDate} />
                <label>بخش درمانگاه<select value={reportDepartmentId} onChange={(e) => { setReportDepartmentId(e.target.value); setReportServicePointId(""); }}><option value="">همه بخش‌ها</option>{departments.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
                <label>محل خدمت<select value={reportServicePointId} onChange={(e) => setReportServicePointId(e.target.value)}><option value="">همه محل‌ها</option>{servicePointOptions.filter((point) => !reportDepartmentId || departments.find((d) => d.id === Number(reportDepartmentId))?.stages.some((stage) => stage.servicePoints.some((sp) => sp.id === point.id))).map((point) => <option key={point.id} value={point.id}>{point.departmentName} · {point.name}</option>)}</select></label>
                <label>وضعیت نوبت<select value={reportStatus} onChange={(e) => setReportStatus(e.target.value)}><option value="">همه وضعیت‌ها</option><option value="waiting">در انتظار</option><option value="in_service">در حال خدمت</option><option value="completed">تکمیل‌شده</option><option value="cancelled">لغوشده</option><option value="expired">منقضی‌شده</option></select></label>
                <label>شماره نوبت<input type="number" min="1" inputMode="numeric" placeholder="مثلاً ۱۲" value={reportTicketNumber} onChange={(e) => setReportTicketNumber(e.target.value)} /></label>
              </div>
            </section>

            <div className="admin-report-stat-grid">
              <article className="admin-stat-card"><span className="admin-stat-icon">ن</span><small>کل نوبت‌ها</small><strong>{reportSummary ? reportSummary.total.toLocaleString("fa-IR") : "—"}</strong><em>در بازه انتخاب‌شده</em></article>
              <article className="admin-stat-card"><span className="admin-stat-icon">✓</span><small>تکمیل‌شده</small><strong>{reportSummary ? reportSummary.completed.toLocaleString("fa-IR") : "—"}</strong><em>خدمت انجام‌شده</em></article>
              <article className="admin-stat-card"><span className="admin-stat-icon">ن</span><small>عدم مراجعه</small><strong>{reportSummary ? reportSummary.noShow.toLocaleString("fa-IR") : "—"}</strong><em>فراخوان‌شده اما مراجعه‌نشده</em></article>
              <article className="admin-stat-card"><span className="admin-stat-icon">ر</span><small>رد خدمت</small><strong>{reportSummary ? reportSummary.rejected.toLocaleString("fa-IR") : "—"}</strong><em>نتیجه ردشده</em></article>
              <article className="admin-stat-card"><span className="admin-stat-icon">×</span><small>لغوشده</small><strong>{reportSummary ? reportSummary.cancelled.toLocaleString("fa-IR") : "—"}</strong><em>لغو ثبت‌شده</em></article>
              <article className="admin-stat-card"><span className="admin-stat-icon">⌛</span><small>منقضی‌شده</small><strong>{reportSummary ? reportSummary.expired.toLocaleString("fa-IR") : "—"}</strong><em>بسته‌شده در پایان روز</em></article>
              <article className="admin-stat-card"><span className="admin-stat-icon">…</span><small>در انتظار</small><strong>{reportSummary ? reportSummary.waiting.toLocaleString("fa-IR") : "—"}</strong><em>هنوز فراخوان نشده</em></article>
              <article className="admin-stat-card"><span className="admin-stat-icon">↗</span><small>در حال خدمت</small><strong>{reportSummary ? reportSummary.inService.toLocaleString("fa-IR") : "—"}</strong><em>در محل خدمت</em></article>
            </div>

            <section className="admin-panel-card">
              <div className="admin-section-title"><div><h2>عملکرد بخش‌ها</h2><p>تفکیک وضعیت نوبت‌ها در هر بخش</p></div></div>
              <div className="admin-report-table-wrap">
                <table className="admin-report-table">
                  <thead><tr><th>بخش</th><th>کل</th><th>تکمیل</th><th>عدم مراجعه</th><th>رد خدمت</th><th>لغو</th><th>انقضا</th><th>در انتظار</th><th>در حال خدمت</th></tr></thead>
                  <tbody>{reportDepartments.map((item) => <tr key={item.departmentId}><td>{item.departmentName}</td><td>{item.total.toLocaleString("fa-IR")}</td><td>{item.completed.toLocaleString("fa-IR")}</td><td>{item.noShow.toLocaleString("fa-IR")}</td><td>{item.rejected.toLocaleString("fa-IR")}</td><td>{item.cancelled.toLocaleString("fa-IR")}</td><td>{item.expired.toLocaleString("fa-IR")}</td><td>{item.waiting.toLocaleString("fa-IR")}</td><td>{item.inService.toLocaleString("fa-IR")}</td></tr>)}
                  {!reportDepartments.length && <tr><td colSpan={9} className="admin-report-empty">{reportLoading ? "در حال دریافت اطلاعات..." : "برای این فیلترها گزارشی ثبت نشده است."}</td></tr>}</tbody>
                </table>
              </div>
            </section>

            <section className="admin-panel-card">
              <div className="admin-section-title"><div><h2>سوابق نوبت‌ها</h2><p>{reportTotal.toLocaleString("fa-IR")} رکورد مطابق فیلترها</p></div><div className="admin-report-export-actions"><button type="button" onClick={() => void exportReportExcel()} disabled={reportExportBusy || reportLoading}>{reportExportBusy ? "در حال آماده‌سازی..." : "دریافت Excel"}</button><button type="button" onClick={() => void exportReportPdf()} disabled={reportExportBusy || reportLoading}>دریافت PDF</button><span className="admin-report-page-label">صفحه {reportPage.toLocaleString("fa-IR")} از {reportTotalPages.toLocaleString("fa-IR")}</span></div></div>
              <div className="admin-report-table-wrap">
                <table className="admin-report-table admin-ticket-table">
                  <thead><tr><th>تاریخ</th><th>شماره</th><th>بخش</th><th>مرحله فعلی</th><th>محل خدمت</th><th>زمان صدور</th><th>وضعیت</th><th>جزئیات</th></tr></thead>
                  <tbody>{reportTickets.map((ticket) => <tr key={ticket.id}>
                    <td>{formatPersianServiceDate(ticket.serviceDate)}</td>
                    <td><strong>{ticket.ticketNumber.toLocaleString("fa-IR")}</strong></td>
                    <td>{ticket.departmentName}</td><td>{ticket.stageName}</td><td>{ticket.servicePointName ?? "—"}</td><td>{formatReportDate(ticket.issuedAt)}</td>
                    <td><span className={`admin-report-status status-${ticket.status}`}>{ticket.completionOutcome === "no_show" ? "عدم مراجعه" : ticket.completionOutcome === "rejected" ? "رد خدمت" : reportStatusLabel(ticket.status)}</span></td>
                    <td><button type="button" className="admin-report-detail-button" onClick={() => void openReportTicket(ticket.id)}>مشاهده</button></td>
                  </tr>)}
                  {!reportTickets.length && <tr><td colSpan={8} className="admin-report-empty">{reportLoading ? "در حال دریافت سوابق..." : "نوبتی با این مشخصات پیدا نشد."}</td></tr>}</tbody>
                </table>
              </div>
              <div className="admin-report-pagination"><button type="button" onClick={() => void loadReports(reportPage - 1)} disabled={reportLoading || reportPage <= 1}>صفحه قبل</button><span>{reportPage.toLocaleString("fa-IR")} / {reportTotalPages.toLocaleString("fa-IR")}</span><button type="button" onClick={() => void loadReports(reportPage + 1)} disabled={reportLoading || reportPage >= reportTotalPages}>صفحه بعد</button></div>
            </section>

            {selectedReportTicket && (
              <div className="admin-report-modal-backdrop" role="presentation" onClick={() => setSelectedReportTicket(null)}>
                <section className="admin-report-detail-modal" role="dialog" aria-modal="true" aria-label="جزئیات نوبت" onClick={(e) => e.stopPropagation()}>
                  <div className="admin-section-title"><div><h2>جزئیات نوبت {selectedReportTicket.ticket.ticketNumber.toLocaleString("fa-IR")}</h2><p>{selectedReportTicket.ticket.departmentName} · {selectedReportTicket.ticket.serviceDate}</p></div><button type="button" onClick={() => setSelectedReportTicket(null)}>بستن</button></div>
                  <div className="admin-report-detail-grid">
                    <div><small>وضعیت</small><strong>{reportStatusLabel(selectedReportTicket.ticket.status)}</strong></div>
                    <div><small>زمان صدور</small><strong>{formatReportDate(selectedReportTicket.ticket.issuedAt)}</strong></div>
                    <div><small>زمان پایان</small><strong>{formatReportDate(selectedReportTicket.ticket.completedAt)}</strong></div>
                    <div><small>آخرین محل خدمت</small><strong>{selectedReportTicket.ticket.servicePointName ?? "—"}</strong></div>
                  </div>
                  <h3>تاریخچه عملیات</h3>
                  <ol className="admin-report-timeline">{selectedReportTicket.events.map((event) => <li key={event.id}><span className="admin-report-timeline-dot" /><div><strong>{reportEventLabel(event.eventType)}</strong><small>{formatReportDate(event.createdAt)}</small><p>{[event.servicePointName, event.fromStageName && event.toStageName ? `${event.fromStageName} ← ${event.toStageName}` : event.toStageName ?? event.fromStageName, event.actorName].filter(Boolean).join(" · ") || "—"}</p></div></li>)}</ol>
                  {reportDetailLoading && <p className="admin-empty">در حال دریافت جزئیات...</p>}
                </section>
              </div>
            )}
          </div>
        ) : activeSection === "users" ? (
          <div className="admin-management-page">
            <div className="admin-section-title">
              <div><h2>مدیریت کاربران</h2><p>ساخت حساب، تعیین نقش و اتصال به محل‌های خدمت</p></div>
              <button type="button" onClick={() => showUserForm && !editingUserId ? setShowUserForm(false) : openCreateUser()}>{showUserForm && !editingUserId ? "بستن فرم" : "افزودن کاربر"}</button>
            </div>
            {error && <div className="admin-error" role="alert">{error}</div>}
            {showUserForm && !editingUserId && userForm}
            <div className="admin-user-list">
              {users.map((user) => (
                <article className="admin-user-card" key={user.id}>
                  <div className="admin-user-main">
                    <div><strong>{user.displayName || user.username}</strong><small dir="ltr">@{user.username}</small></div>
                    <span className={user.isActive ? "admin-status active" : "admin-status inactive"}>{user.isActive ? "فعال" : "غیرفعال"}</span>
                    <span className="admin-user-role">{roleOptions.find((role) => role.code === user.roles[0])?.name ?? user.roles[0] ?? "بدون نقش"}</span>
                  </div>
                  <div className="admin-user-points">{user.roles.includes("admin") ? "دسترسی مدیر سیستم" : user.servicePoints.length ? user.servicePoints.map((point) => point.departmentName + " · " + point.name).join("، ") : "هیچ محل خدمتی برای این کاربر تعیین نشده است."}</div>
                  <div className="admin-user-meta">آخرین ورود: {user.lastLoginAt ? new Date(user.lastLoginAt).toLocaleString("fa-IR") : "هنوز وارد نشده است"}</div>
                  {showUserForm && editingUserId === user.id && userForm}
                  {passwordResetUserId === user.id ? (
                    <form className="admin-user-password-form" onSubmit={(e) => { e.preventDefault(); void resetUserPassword(user.id); }}>
                      <input type="password" minLength={5} required placeholder="رمز عبور جدید" value={passwordDraft} onChange={(e) => setPasswordDraft(e.target.value)} />
                      <button type="submit" disabled={saving}>ثبت رمز جدید</button>
                      <button type="button" onClick={() => { setPasswordResetUserId(null); setPasswordDraft(""); }}>انصراف</button>
                    </form>
                  ) : (
                    <div className="admin-user-actions">
                      <button type="button" onClick={() => openEditUser(user)}>ویرایش</button>
                      <button type="button" onClick={() => { setPasswordResetUserId(user.id); setPasswordDraft(""); setShowUserForm(false); }}>تغییر رمز</button>
                      <button type="button" onClick={() => void toggleUserStatus(user)} disabled={saving}>{user.isActive ? "غیرفعال‌سازی" : "فعال‌سازی"}</button>
                      <button type="button" className="admin-danger-button" onClick={() => void deleteUser(user)} disabled={saving}>حذف کامل</button>
                    </div>
                  )}
                </article>
              ))}
              {!users.length && loaded && <p className="admin-empty">هنوز کاربری ثبت نشده است.</p>}
            </div>
          </div>
        ) : (
          <section className="admin-coming-soon">
            <span className="admin-coming-icon">•••</span>
            <h2>{currentNav.label}</h2>
            <p>این بخش در مرحله بعدی پیاده‌سازی پنل مدیریت تکمیل می‌شود.</p>
            <button type="button" onClick={() => setActiveSection("dashboard")}>بازگشت به داشبورد</button>
          </section>
        )}
      </section>
    </main>
  );
}
