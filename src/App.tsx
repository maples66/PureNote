import { useCallback, useEffect, useState } from "react";
import { AppShell, ToastProvider } from "./components";
import type { ViewId } from "./components";
import { CalendarPage, EditorPage, SearchPage, SettingsPage, TimelinePage } from "./features";
import type { PageProps, ThemeMode } from "./features";

const MEDIA = "(prefers-color-scheme: dark)";

function prefersDark(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia(MEDIA).matches;
}

export default function App() {
  const [view, setView] = useState<ViewId>("write");
  const [themeMode, setThemeMode] = useState<ThemeMode>("system");
  const [effective, setEffective] = useState<"light" | "dark">("light");

  // 解析 themeMode → 有效主题并落到 <html data-theme>。
  useEffect(() => {
    const eff = themeMode === "system" ? (prefersDark() ? "dark" : "light") : themeMode;
    setEffective(eff);
    document.documentElement.dataset.theme = eff;
  }, [themeMode]);

  // 跟随系统时监听系统切换。
  useEffect(() => {
    if (themeMode !== "system" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia(MEDIA);
    const onChange = () => {
      const eff: "light" | "dark" = mq.matches ? "dark" : "light";
      setEffective(eff);
      document.documentElement.dataset.theme = eff;
    };
    mq.addEventListener?.("change", onChange);
    return () => mq.removeEventListener?.("change", onChange);
  }, [themeMode]);

  const toggleTheme = useCallback(() => {
    setThemeMode(effective === "dark" ? "light" : "dark");
  }, [effective]);

  const pageProps: PageProps = { onNavigate: setView, themeMode, onThemeMode: setThemeMode };

  const renderPage = () => {
    switch (view) {
      case "timeline":
        return <TimelinePage {...pageProps} />;
      case "calendar":
        return <CalendarPage {...pageProps} />;
      case "search":
        return <SearchPage {...pageProps} />;
      case "settings":
        return <SettingsPage {...pageProps} />;
      case "write":
      default:
        return <EditorPage {...pageProps} />;
    }
  };

  return (
    <ToastProvider>
      <AppShell
        activeView={view}
        onNavigate={setView}
        theme={effective}
        onToggleTheme={toggleTheme}
      >
        {renderPage()}
      </AppShell>
    </ToastProvider>
  );
}
