import { useEffect, useState } from "react";
import DisplayPage from "./pages/DisplayPage";
import OperatorPage from "./pages/OperatorPage";

type Theme = "dark" | "light";
const THEME_KEY = "calling-system-theme";

export default function App() {
  const [theme, setTheme] = useState<Theme>(() => {
    const saved = localStorage.getItem(THEME_KEY);
    return saved === "light" ? "light" : "dark";
  });

  const path = window.location.pathname.replace(/\/+$/, "") || "/";
  const isOperatorPage = path === "/operator";
  const activeTheme: Theme = isOperatorPage ? theme : "dark";
  const page = isOperatorPage ? <OperatorPage /> : <DisplayPage />;

  useEffect(() => {
    document.documentElement.dataset.theme = activeTheme;
    document.documentElement.style.colorScheme = activeTheme;

    if (isOperatorPage) {
      localStorage.setItem(THEME_KEY, theme);
    }
  }, [activeTheme, isOperatorPage, theme]);

  return (
    <div className="app-root" data-theme={activeTheme}>
      {isOperatorPage && (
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
