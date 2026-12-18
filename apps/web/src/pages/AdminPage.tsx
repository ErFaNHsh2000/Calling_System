import { useCallback, useEffect, useState, type FormEvent } from "react";

const TOKEN_KEY = "calling-system-access-token";

type ServicePoint = { id: number; code: string; name: string; pointType: "reception" | "room" | "other"; isActive: boolean; displayOrder: number };
type Stage = { id: number; code: string; name: string; stageOrder: number; isActive: boolean; servicePoints: ServicePoint[] };
type Department = {
  id: number; code: string; name: string; description: string | null;
  isActive: boolean; isPaused: boolean; displayOrder: number; stages: Stage[];
};
type RoleOption = { id: number; code: string; name: string };
type ServicePointOption = { id: number; code: string; name: string; departmentName: string; stageName: string };
type User = {
  id: number; displayName: string; username: string; isActive: boolean; roles: string[];
  servicePoints: ServicePointOption[]; lastLoginAt: string | null;
};
type UserDraft = { username: string; displayName: string; password: string; roleCode: string; servicePointIds: number[] };
type DisplaySettings = { showClock: boolean; showWaitingQueues: boolean; voiceAnnouncementsEnabled: boolean; voiceVolume: number };
const DEFAULT_DISPLAY_SETTINGS: DisplaySettings = { showClock: true, showWaitingQueues: true, voiceAnnouncementsEnabled: false, voiceVolume: 0.8 };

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
  const [roleOptions, setRoleOptions] = useState<RoleOption[]>([]);
  const [servicePointOptions, setServicePointOptions] = useState<ServicePointOption[]>([]);
  const [showUserForm, setShowUserForm] = useState(false);
  const [editingUserId, setEditingUserId] = useState<number | null>(null);
  const [userDraft, setUserDraft] = useState<UserDraft>({ username: "", displayName: "", password: "", roleCode: "", servicePointIds: [] });
  const [passwordResetUserId, setPasswordResetUserId] = useState<number | null>(null);
  const [passwordDraft, setPasswordDraft] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [showCreateDepartment, setShowCreateDepartment] = useState(false);
  const [newDepartment, setNewDepartment] = useState({ name: "", description: "", stageName: "پذیرش", displayOrder: "0" });
  const [stageDrafts, setStageDrafts] = useState<Record<number, { name: string }>>({});
  const [pointDrafts, setPointDrafts] = useState<Record<number, { stageId: string; name: string; pointType: "reception" | "room" | "other" }>>({});
  const [saving, setSaving] = useState(false);
  const [departmentDrafts, setDepartmentDrafts] = useState<Record<number, { name: string; description: string }>>({});
  const [displaySettings, setDisplaySettings] = useState<DisplaySettings>(DEFAULT_DISPLAY_SETTINGS);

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
      const [departmentData, userData, optionsData, settingsData] = await Promise.all([
        request("/api/admin/departments"),
        request("/api/admin/users"),
        request("/api/admin/users/options"),
        request("/api/admin/display-settings")
      ]);
      setDepartments(departmentData.departments ?? []);
      setUsers(userData.users ?? []);
      setRoleOptions(optionsData.roles ?? []);
      setServicePointOptions(optionsData.servicePoints ?? []);
      setDisplaySettings(settingsData.settings ?? DEFAULT_DISPLAY_SETTINGS);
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
        description: newDepartment.description.trim() || null,
        displayOrder: Number(newDepartment.displayOrder) || 0,
        stages: [{ name: newDepartment.stageName.trim(), stageOrder: 1 }]
      });
      setNewDepartment({ name: "", description: "", stageName: "پذیرش", displayOrder: "0" });
      setShowCreateDepartment(false);
    });
  }

  async function updateDepartment(department: Department, changes: Partial<Pick<Department, "name" | "description" | "isActive" | "isPaused">>) {
    await mutate(() => request(`/api/admin/departments/${department.id}`, "PATCH", changes));
  }

  async function saveDepartmentDetails(department: Department) {
    const draft = departmentDrafts[department.id];
    if (!draft?.name.trim()) {
      setError("نام بخش نمی‌تواند خالی باشد.");
      return;
    }
    await updateDepartment(department, { name: draft.name.trim(), description: draft.description.trim() || null });
  }

  async function addStage(department: Department) {
    const draft = stageDrafts[department.id];
    if (!draft?.name.trim()) {
      setError("نام مرحله را وارد کنید.");
      return;
    }
    await mutate(async () => {
      await request(`/api/admin/departments/${department.id}/stages`, "POST", {
        name: draft.name.trim()
      });
      setStageDrafts((current) => ({ ...current, [department.id]: { name: "" } }));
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
        stageId: Number(draft.stageId), name: draft.name.trim(), pointType: draft.pointType, displayOrder: 0
      });
      setPointDrafts((current) => ({ ...current, [department.id]: { ...draft, name: "" } }));
    });
  }

  async function toggleServicePoint(point: ServicePoint) {
    await mutate(() => request(`/api/admin/departments/service-points/${point.id}`, "PATCH", { isActive: !point.isActive }));
  }

  async function saveDisplaySettings() {
    await mutate(() => request("/api/admin/display-settings", "PATCH", displaySettings));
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
      displayName: userDraft.displayName.trim(),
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
              {!["dashboard", "departments", "service-points", "users", "display"].includes(item.id) && <small>به‌زودی</small>}
            </button>
          ))}
        </nav>
        <div className="admin-sidebar-bottom">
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
                  <label className="wide">توضیحات (اختیاری)<input value={newDepartment.description} onChange={(e) => setNewDepartment({ ...newDepartment, description: e.target.value })} /></label>
                  <label>عنوان مرحله اول<input required value={newDepartment.stageName} onChange={(e) => setNewDepartment({ ...newDepartment, stageName: e.target.value })} /></label>
                  <label>ترتیب نمایش<input type="number" min="0" value={newDepartment.displayOrder} onChange={(e) => setNewDepartment({ ...newDepartment, displayOrder: e.target.value })} /></label>
                </div>
                <p className="admin-form-note">پس از ساخت بخش، می‌توانید مراحل بعدی و محل‌های خدمت را جداگانه اضافه کنید.</p>
                <button className="admin-primary-button" type="submit" disabled={saving}>{saving ? "در حال ذخیره..." : "ایجاد بخش"}</button>
              </form>
            )}
            {departments.map((department) => (
              <article className="admin-management-card" key={department.id}>
                <div className="admin-management-card-head">
                  <div className="admin-department-edit">
                    <span className="admin-code">{department.code}</span>
                    <input aria-label="نام بخش" value={departmentDrafts[department.id]?.name ?? department.name} onChange={(e) => setDepartmentDrafts((v) => ({ ...v, [department.id]: { name: e.target.value, description: v[department.id]?.description ?? department.description ?? "" } }))} />
                    <input aria-label="توضیحات بخش" value={departmentDrafts[department.id]?.description ?? department.description ?? ""} onChange={(e) => setDepartmentDrafts((v) => ({ ...v, [department.id]: { name: v[department.id]?.name ?? department.name, description: e.target.value } }))} placeholder="توضیحات اختیاری" />
                    <button type="button" onClick={() => void saveDepartmentDetails(department)} disabled={saving}>ذخیره مشخصات</button>
                  </div>
                  <div className="admin-inline-actions">
                    <span className={department.isActive ? "admin-status active" : "admin-status inactive"}>{department.isActive ? "فعال" : "غیرفعال"}</span>
                    <button type="button" onClick={() => void updateDepartment(department, { isActive: !department.isActive })} disabled={saving}>{department.isActive ? "غیرفعال‌سازی" : "فعال‌سازی"}</button>
                    <button type="button" onClick={() => void updateDepartment(department, { isPaused: !department.isPaused })} disabled={saving}>{department.isPaused ? "ادامه صدور نوبت" : "توقف صدور نوبت"}</button>
                  </div>
                </div>
                <div className="admin-stage-list">
                  {department.stages.map((stage) => (
                    <div className="admin-stage-block" key={stage.id}>
                      <div className="admin-stage-heading"><strong>{stage.stageOrder.toLocaleString("fa-IR")}. {stage.name}</strong><span className="admin-code">{stage.code}</span></div>
                      {stage.servicePoints.length ? stage.servicePoints.map((point) => (
                        <div className="admin-point-row" key={point.id}>
                          <span>{point.name}</span><small>{point.pointType === "room" ? "اتاق" : point.pointType === "reception" ? "پذیرش" : "سایر"} · {point.code}</small>
                          <span className={point.isActive ? "admin-status active" : "admin-status inactive"}>{point.isActive ? "فعال" : "غیرفعال"}</span>
                          <button type="button" onClick={() => void toggleServicePoint(point)} disabled={saving}>{point.isActive ? "غیرفعال‌کردن" : "فعال‌کردن"}</button>
                        </div>
                      )) : <p className="admin-empty">برای این مرحله هنوز محل خدمتی تعریف نشده است.</p>}
                    </div>
                  ))}
                </div>
                <div className="admin-add-forms">
                  <form onSubmit={(e) => { e.preventDefault(); void addStage(department); }}>
                    <h4>افزودن مرحله</h4>
                    <input aria-label="نام مرحله" placeholder="نام مرحله" value={stageDrafts[department.id]?.name ?? ""} onChange={(e) => setStageDrafts((v) => ({ ...v, [department.id]: { name: e.target.value } }))} />
                    <button type="submit" disabled={saving}>افزودن مرحله</button>
                  </form>
                  <form onSubmit={(e) => { e.preventDefault(); void addServicePoint(department); }}>
                    <h4>افزودن محل خدمت</h4>
                    <select aria-label="مرحله محل خدمت" value={pointDrafts[department.id]?.stageId ?? ""} onChange={(e) => setPointDrafts((v) => ({ ...v, [department.id]: { stageId: e.target.value, name: v[department.id]?.name ?? "", pointType: v[department.id]?.pointType ?? "reception" } }))}>
                      <option value="">انتخاب مرحله</option>
                      {department.stages.map((stage) => <option key={stage.id} value={stage.id}>{stage.name}</option>)}
                    </select>
                    <input aria-label="نام محل خدمت" placeholder="نام محل خدمت" value={pointDrafts[department.id]?.name ?? ""} onChange={(e) => setPointDrafts((v) => ({ ...v, [department.id]: { stageId: v[department.id]?.stageId ?? "", name: e.target.value, pointType: v[department.id]?.pointType ?? "reception" } }))} />
                    <select aria-label="نوع محل خدمت" value={pointDrafts[department.id]?.pointType ?? "reception"} onChange={(e) => setPointDrafts((v) => ({ ...v, [department.id]: { stageId: v[department.id]?.stageId ?? "", name: v[department.id]?.name ?? "", pointType: e.target.value as "reception" | "room" | "other" } }))}>
                      <option value="reception">پذیرش</option><option value="room">اتاق</option><option value="other">سایر</option>
                    </select>
                    <button type="submit" disabled={saving || !department.isActive}>افزودن محل خدمت</button>
                  </form>
                </div>
              </article>
            ))}
            {!departments.length && loaded && <p className="admin-empty">هنوز بخشی ثبت نشده است.</p>}
          </div>
        ) : activeSection === "service-points" ? (
          <div className="admin-management-page">
            {error && <div className="admin-error" role="alert">{error}</div>}
            <div className="admin-section-title"><div><h2>محل‌های خدمت</h2><p>فهرست پذیرش‌ها و اتاق‌ها به تفکیک بخش و مرحله</p></div><button type="button" onClick={() => setActiveSection("departments")}>مدیریت بخش‌ها و افزودن محل خدمت</button></div>
            {departments.flatMap((department) => department.stages.flatMap((stage) => stage.servicePoints.map((point) => ({ department, stage, point })))).map(({ department, stage, point }) => (
              <article className="admin-service-point-card" key={point.id}>
                <div><strong>{point.name}</strong><small>{department.name} · {stage.name} · {point.code}</small></div>
                <span className={point.isActive ? "admin-status active" : "admin-status inactive"}>{point.isActive ? "فعال" : "غیرفعال"}</span>
                <button type="button" onClick={() => void toggleServicePoint(point)} disabled={saving}>{point.isActive ? "غیرفعال‌کردن" : "فعال‌کردن"}</button>
              </article>
            ))}
            {departments.every((department) => department.stages.every((stage) => stage.servicePoints.length === 0)) && <p className="admin-empty">محل خدمتی ثبت نشده است.</p>}
          </div>
        ) : activeSection === "users" ? (
          <div className="admin-management-page">
            <div className="admin-section-title">
              <div><h2>مدیریت کاربران</h2><p>ساخت حساب، تعیین نقش و اتصال به محل‌های خدمت</p></div>
              <button type="button" onClick={() => showUserForm ? setShowUserForm(false) : openCreateUser()}>{showUserForm ? "بستن فرم" : "افزودن کاربر"}</button>
            </div>
            {error && <div className="admin-error" role="alert">{error}</div>}
            {showUserForm && (
              <form className="admin-form-card" onSubmit={saveUser}>
                <h3>{editingUserId ? "ویرایش حساب کاربری" : "ایجاد حساب کاربری"}</h3>
                <div className="admin-form-grid">
                  <label>نام کاربری<input required minLength={3} value={userDraft.username} onChange={(e) => setUserDraft({ ...userDraft, username: e.target.value })} placeholder="مثلاً reception1" /></label>
                  <label>نام و نام خانوادگی<input required value={userDraft.displayName} onChange={(e) => setUserDraft({ ...userDraft, displayName: e.target.value })} /></label>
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
            )}
            <div className="admin-user-list">
              {users.map((user) => (
                <article className="admin-user-card" key={user.id}>
                  <div className="admin-user-main">
                    <div><strong>{user.displayName}</strong><small dir="ltr">@{user.username}</small></div>
                    <span className={user.isActive ? "admin-status active" : "admin-status inactive"}>{user.isActive ? "فعال" : "غیرفعال"}</span>
                    <span className="admin-user-role">{roleOptions.find((role) => role.code === user.roles[0])?.name ?? user.roles[0] ?? "بدون نقش"}</span>
                  </div>
                  <div className="admin-user-points">{user.roles.includes("admin") ? "دسترسی مدیر سیستم" : user.servicePoints.length ? user.servicePoints.map((point) => point.departmentName + " · " + point.name).join("، ") : "هیچ محل خدمتی برای این کاربر تعیین نشده است."}</div>
                  <div className="admin-user-meta">آخرین ورود: {user.lastLoginAt ? new Date(user.lastLoginAt).toLocaleString("fa-IR") : "هنوز وارد نشده است"}</div>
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
                    </div>
                  )}
                </article>
              ))}
              {!users.length && loaded && <p className="admin-empty">هنوز کاربری ثبت نشده است.</p>}
            </div>
          </div>
        ) : activeSection === "display" ? (
          <div className="admin-management-page">
            <div className="admin-section-title">
              <div><h2>تنظیمات نمایشگر سالن</h2><p>کنترل محتوای نمایشگر و اعلان صوتی نوبت‌های فراخوان‌شده</p></div>
              <button type="button" onClick={() => void loadDashboard()} disabled={busy}>بارگذاری مجدد</button>
            </div>
            {error && <div className="admin-error" role="alert">{error}</div>}
            <section className="admin-panel-card admin-display-settings">
              <h3>محتوای نمایشگر</h3>
              <label className="admin-setting-row">
                <span><strong>نمایش ساعت</strong><small>ساعت زنده در بالای نمایشگر سالن نشان داده شود.</small></span>
                <input type="checkbox" checked={displaySettings.showClock} onChange={(event) => setDisplaySettings((current) => ({ ...current, showClock: event.target.checked }))} />
              </label>
              <label className="admin-setting-row">
                <span><strong>نمایش وضعیت صف‌ها</strong><small>تعداد افراد منتظر در هر محل خدمت نمایش داده شود.</small></span>
                <input type="checkbox" checked={displaySettings.showWaitingQueues} onChange={(event) => setDisplaySettings((current) => ({ ...current, showWaitingQueues: event.target.checked }))} />
              </label>
            </section>
            <section className="admin-panel-card admin-display-settings">
              <h3>اعلان صوتی</h3>
              <label className="admin-setting-row">
                <span><strong>خواندن صوتی نوبت جدید</strong><small>با فراخوان نوبت جدید، شماره نوبت و محل مراجعه با صدای مرورگر اعلام می‌شود.</small></span>
                <input type="checkbox" checked={displaySettings.voiceAnnouncementsEnabled} onChange={(event) => setDisplaySettings((current) => ({ ...current, voiceAnnouncementsEnabled: event.target.checked }))} />
              </label>
              <label className="admin-volume-setting">
                <span><strong>بلندی صدا</strong><b>{Math.round(displaySettings.voiceVolume * 100).toLocaleString("fa-IR")}٪</b></span>
                <input type="range" min="0" max="100" step="5" value={Math.round(displaySettings.voiceVolume * 100)} onChange={(event) => setDisplaySettings((current) => ({ ...current, voiceVolume: Number(event.target.value) / 100 }))} />
              </label>
              <p className="admin-form-note">برای پخش صدا، در خود صفحه نمایشگر نیز باید یک‌بار دکمه «فعال‌سازی صدای فراخوان» زده شود؛ این محدودیت امنیتی مرورگر است.</p>
            </section>
            <div className="admin-user-form-actions">
              <button className="admin-primary-button" type="button" onClick={() => void saveDisplaySettings()} disabled={saving}>{saving ? "در حال ذخیره..." : "ذخیره تنظیمات نمایشگر"}</button>
              <button type="button" onClick={() => setDisplaySettings(DEFAULT_DISPLAY_SETTINGS)} disabled={saving}>بازنشانی فرم</button>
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
