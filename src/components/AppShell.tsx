import type { ReactNode } from "react";
import Icon from "./Icon";
import "./AppShell.css";

export type ViewId = "write" | "timeline" | "calendar" | "search" | "settings";

interface NavItem {
  id: ViewId;
  label: string;
  icon: string;
}

/** 主导航顺序（design-spec §4.1）。 */
const PRIMARY_NAV: NavItem[] = [
  { id: "write", label: "写日记", icon: "pen-line" },
  { id: "timeline", label: "时间轴", icon: "list" },
  { id: "calendar", label: "日历", icon: "calendar-days" },
  { id: "search", label: "搜索", icon: "search" },
];

const BOTTOM_NAV: NavItem[] = [
  { id: "write", label: "写作", icon: "pen-line" },
  { id: "timeline", label: "回顾", icon: "list" },
  { id: "search", label: "搜索", icon: "search" },
  { id: "settings", label: "设置", icon: "settings" },
];

const TITLES: Record<ViewId, { title: string; hint: string }> = {
  write: { title: "素笺", hint: "今天" },
  timeline: { title: "时间轴", hint: "回顾" },
  calendar: { title: "日历", hint: "月视图" },
  search: { title: "搜索", hint: "全文检索" },
  settings: { title: "设置", hint: "偏好与数据" },
};

export interface AppShellProps {
  activeView: ViewId;
  onNavigate: (view: ViewId) => void;
  theme: "light" | "dark";
  onToggleTheme: () => void;
  children: ReactNode;
}

export default function AppShell({
  activeView,
  onNavigate,
  theme,
  onToggleTheme,
  children,
}: AppShellProps) {
  const { title, hint } = TITLES[activeView];

  return (
    <div className="sj-app">
      <aside className="sj-sidebar" aria-label="主导航">
        <div className="sj-brand">
          <span className="sj-brand-mark" aria-hidden />
          <span className="sj-brand-text">
            <span className="sj-brand-name">素笺</span>
            <span className="sj-brand-sub">PURENOTE · DIARY</span>
          </span>
        </div>

        <nav className="sj-nav">
          {PRIMARY_NAV.map((item) => (
            <button
              key={item.id}
              type="button"
              className={item.id === activeView ? "sj-nav-item active" : "sj-nav-item"}
              aria-label={item.label}
              aria-current={item.id === activeView ? "page" : undefined}
              onClick={() => onNavigate(item.id)}
            >
              <Icon name={item.icon} size={20} />
              <span>{item.label}</span>
            </button>
          ))}
        </nav>

        <div className="sj-sidebar-foot">
          <button
            type="button"
            className={activeView === "settings" ? "sj-nav-item active" : "sj-nav-item"}
            aria-label="设置"
            aria-current={activeView === "settings" ? "page" : undefined}
            onClick={() => onNavigate("settings")}
          >
            <Icon name="settings" size={20} />
            <span>设置</span>
          </button>
          <p className="sj-privacy">
            <strong>本地优先</strong>
            你的日记保存在这台设备。云备份由你决定。
          </p>
        </div>
      </aside>

      <main className="sj-main">
        <header className="sj-topbar">
          <div className="sj-top-left">
            <strong>{title}</strong>
            <span className="sj-top-hint">· {hint}</span>
          </div>
          <div className="sj-top-actions">
            <button
              type="button"
              className="sj-icon-btn"
              onClick={onToggleTheme}
              aria-label={theme === "dark" ? "切换到浅色" : "切换到深色"}
            >
              <Icon name={theme === "dark" ? "sun" : "moon"} size={20} />
            </button>
            <button type="button" className="sj-icon-btn" aria-label="更多操作">
              <Icon name="more-horizontal" size={20} />
            </button>
          </div>
        </header>

        <div className="sj-content" data-view={activeView}>
          {children}
        </div>
      </main>

      <nav className="sj-bottom-nav" aria-label="底部导航">
        {BOTTOM_NAV.map((item) => (
          <button
            key={item.id}
            type="button"
            className={item.id === activeView ? "active" : ""}
            aria-label={item.label}
            aria-current={item.id === activeView ? "page" : undefined}
            onClick={() => onNavigate(item.id)}
          >
            <Icon name={item.icon} size={20} />
            <span>{item.label}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}
