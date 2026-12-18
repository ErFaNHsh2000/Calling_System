import { useEffect, useState } from "react";
import DisplayPage from "./pages/DisplayPage";
import OperatorPage from "./pages/OperatorPage";
import TicketPage from "./pages/TicketPage";

type Theme = "dark" | "light";
const THEME_KEY = "calling-system-theme";

export default function App() {
  const [theme, setTheme] = useState<Theme>(() => {
    const saved = localStorage.getItem(THEME_KEY);
    return saved === "light" ? "light" : "dark";
  });

  const rawPath = window.location.pathname;
  const path = rawPath.length > 1 && rawPath.endsWith("/") ? rawPath.slice(0, -1) : rawPath;
  const isLegacyAdminPath = path === "/admin";
  const isStaffWorkspace = path === "/operator" || isLegacyAdminPath;
  const isTicketPage = path === "/ticket";
  const activeTheme: Theme = isStaffWorkspace ? theme : "dark";
  const page = isStaffWorkspace ? <OperatorPage /> : isTicketPage ? <TicketPage /> : <DisplayPage />;

  useEffect(() => {
    if (isLegacyAdminPath) window.history.replaceState({}, "", "/operator");
    document.documentElement.dataset.theme = activeTheme;
    document.documentElement.style.colorScheme = activeTheme;
    if (isStaffWorkspace) localStorage.setItem(THEME_KEY, theme);
  }, [activeTheme, isStaffWorkspace, theme, isLegacyAdminPath]);

  return (
    <div className="app-root" data-theme={activeTheme}>
      {isStaffWorkspace && (
        <button
          type="button"
          className="theme-toggle"
          onClick={() => setTheme((current) => current === "dark" ? "light" : "dark")}
          aria-label={theme === "dark" ? "فعال‌کردن تم روشن" : "فعال‌کردن تم تاریک"}
          title={theme === "dark" ? "تم روشن" : "تم تاریک"}
        >
          <span aria-hidden="true">{theme === "dark" ? "☀" : "☾"}</span>
          <span>{theme === "dark" ? "حالت روشن" : "حالت تاریک"}</span>
        </button>
      )}
      {page}
    </div>
  );
}
