import { useCallback, useEffect, useState } from "react";
import { AppShell, LockScreen, ToastProvider } from "./components";
import type { ViewId } from "./components";
import {
  CalendarPage,
  EditorPage,
  SearchPage,
  SettingsPage,
  StatsPage,
  TimelinePage,
  TrashPage,
} from "./features";
import type { PageProps, Route, ThemeMode } from "./features";
import { appLockStatus, isTauri } from "./ipc/client";
import { applySettings, setSettings, useSettings } from "./settings/store";

const MEDIA = "(prefers-color-scheme: dark)";

function prefersDark(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia(MEDIA).matches;
}

export default function App() {
  const settings = useSettings();
  const themeMode = settings.themeMode;
  const [view, setView] = useState<ViewId>("write");
  const [route, setRoute] = useState<Route | undefined>(undefined);
  const [effective, setEffective] = useState<"light" | "dark">("light");
  const [locked, setLocked] = useState(false);

  // 应用锁：启动时查询后端状态，已开启则先锁屏（口令经 Argon2id 校验）。
  useEffect(() => {
    if (!isTauri()) return;
    appLockStatus()
      .then((s) => setLocked(s.enabled))
      .catch(() => {});
  }, []);

  // 应用外观设置（字号/行距/字体/纸感）与主题。
  useEffect(() => {
    applySettings(settings);
    const eff = themeMode === "system" ? (prefersDark() ? "dark" : "light") : themeMode;
    setEffective(eff);
    document.documentElement.dataset.theme = eff;
  }, [settings, themeMode]);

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

  // V1：顶栏主题按钮在「浅色 / 深色 / 跟随系统」间循环，不再把「跟随系统」永久改成显式值。
  const toggleTheme = useCallback(() => {
    const cur = settings.themeMode;
    const next: ThemeMode =
      cur === "system"
        ? effective === "dark"
          ? "light"
          : "dark"
        : cur === "dark"
          ? "light"
          : "system"; // light → system
    setSettings({ themeMode: next });
  }, [settings.themeMode, effective]);

  const onThemeMode = useCallback((m: ThemeMode) => setSettings({ themeMode: m }), []);

  const navigate = useCallback((v: ViewId, r?: Route) => {
    setView(v);
    setRoute(r);
  }, []);

  const pageProps: PageProps = { onNavigate: navigate, themeMode, onThemeMode, route };

  const renderPage = () => {
    switch (view) {
      case "timeline":
        return <TimelinePage {...pageProps} />;
      case "calendar":
        return <CalendarPage {...pageProps} />;
      case "search":
        return <SearchPage {...pageProps} />;
      case "stats":
        return <StatsPage {...pageProps} />;
      case "trash":
        return <TrashPage {...pageProps} />;
      case "settings":
        return <SettingsPage {...pageProps} />;
      case "write":
      default:
        return <EditorPage {...pageProps} />;
    }
  };

  return (
    <ToastProvider>
      {locked ? (
        <LockScreen onUnlocked={() => setLocked(false)} />
      ) : (
        <AppShell
          activeView={view}
          onNavigate={navigate}
          onCategory={(key) => navigate("write", { category: key })}
          theme={effective}
          onToggleTheme={toggleTheme}
        >
          {renderPage()}
        </AppShell>
      )}
    </ToastProvider>
  );
}
