import { useCallback, useEffect, useState, type FormEvent } from "react";

const TOKEN_KEY = "calling-system-access-token";

type Department = {
  id: number;
  name: string;
  isActive: boolean;
  isPaused: boolean;
  stages: { id: number; servicePoints: { id: number; isActive: boolean }[] }[];
};
type User = { id: number; displayName: string; username: string; isActive: boolean; roles: string[] };

const NAV_ITEMS = [
  { id: "dashboard", label: "داشبورد", hint: "نمای کلی سیستم" },
  { id: "departments", label: "مدیریت بخش‌ها", hint: "بخش‌ها و مراحل خدمت" },
  { id: "service-points", label: "محل‌های خدمت", hint: "پذیرش‌ها و اتاق‌ها" },
  { id: "users", label: "مدیریت کاربران", hint: "حساب‌ها و دسترسی‌ها" },
  { id: "display", label: "نمایشگر و فراخوان", hint: "تنظیمات سالن" },
  { id: "reports", label: "گزارش‌ها و سوابق", hint: "آمار و تاریخچه" },
  { id: "settings", label: "تنظیمات سیستم", hint: "تنظیمات عمومی" }
];

export default function AdminPage() {
  const [token, setToken] = useState(() => sessionStorage.getItem(TOKEN_KEY) ?? "");
  const [username, setUsername] = useState("clinicadmin");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [activeSection, setActiveSection] = useState("dashboard");
  const [displayName, setDisplayName] = useState("مدیر سیستم");
  const [departments, setDepartments] = useState<Department[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [loaded, setLoaded] = useState(false);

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
      const [departmentData, userData] = await Promise.all([
        request("/api/admin/departments"),
        request("/api/admin/users")
      ]);
      setDepartments(departmentData.departments ?? []);
      setUsers(userData.users ?? []);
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
    <main className="admin-layout">
      <aside className="admin-sidebar">
        <a className="admin-brand" href="/operator">
          <span className="admin-brand-mark">CS</span>
          <span><strong>Calling System</strong><small>مدیریت درمانگاه</small></span>
        </a>
        <div className="admin-nav-label">مدیریت</div>
        <nav className="admin-nav" aria-label="منوی مدیریت">
          {NAV_ITEMS.map((item, index) => (
            <button
              key={item.id}
              type="button"
              className={activeSection === item.id ? "active" : ""}
              onClick={() => setActiveSection(item.id)}
              aria-current={activeSection === item.id ? "page" : undefined}
            >
              <span className="admin-nav-index">{String(index + 1).padStart(2, "0")}</span>
              <span>{item.label}</span>
              {item.id !== "dashboard" && <small>به‌زودی</small>}
            </button>
          ))}
        </nav>
        <div className="admin-sidebar-bottom">
          <a href="/operator">بازگشت به صفحه Operation</a>
          <button type="button" onClick={() => void logout()}>خروج از حساب</button>
        </div>
      </aside>

      <section className="admin-main">
        <header className="admin-topbar">
          <div>
            <span className="admin-breadcrumb">مدیریت درمانگاه / {currentNav.label}</span>
            <h1>{currentNav.label}</h1>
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
