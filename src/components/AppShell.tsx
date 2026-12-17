import { type ReactNode } from "react";
import Icon from "./Icon";
import { setSettings, useSettings } from "../settings/store";
import "./AppShell.css";

export type ViewId =
  "write" | "memo" | "timeline" | "calendar" | "search" | "stats" | "trash" | "settings" | "mine";

interface NavItem {
  id: ViewId;
  label: string;
  icon: string;
}

/** 主导航顺序（与首页设计稿一致；回收站仍保留在主导航，见产品决策）。 */
const PRIMARY_NAV: NavItem[] = [
  { id: "write", label: "写日记", icon: "pen-line" },
  { id: "memo", label: "备忘录", icon: "archive-scrolls" },
  { id: "calendar", label: "日历", icon: "calendar-days" },
  { id: "timeline", label: "时光轴", icon: "list" },
  { id: "stats", label: "统计", icon: "chart-column" },
  { id: "trash", label: "回收站", icon: "trash" },
];

/** 顶部右侧快捷入口（搜索 / 设置）。 */
const TOP_NAV: NavItem[] = [
  { id: "search", label: "搜索", icon: "search" },
  { id: "settings", label: "设置", icon: "settings" },
];

const BOTTOM_NAV: NavItem[] = [
  { id: "write", label: "写作", icon: "pen-line" },
  { id: "timeline", label: "回顾", icon: "list" },
  { id: "search", label: "搜索", icon: "search" },
  { id: "settings", label: "设置", icon: "settings" },
];

/** 侧栏底部极淡的水墨山影与小舟：只作纸面气息，不参与交互。 */
export function InkWash({ className = "sj-ink" }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 256 230"
      aria-hidden="true"
      focusable="false"
      preserveAspectRatio="xMidYMax slice"
    >
      <g fill="currentColor">
        <path d="M0 150 54 104 86 130 124 96 168 142 205 122 256 152V230H0Z" opacity="0.028" />
        <path
          d="M0 128c22-15 38-29 62-29 18 0 30 9 44 9 20 0 28-14 50-16 30-3 58 18 100 20v95H0Z"
          opacity="0.035"
        />
        <path
          d="M0 150c26-10 44-27 72-27 22 0 34 14 54 14 24 0 34-12 56-12 26 0 46 17 74 20v85H0Z"
          opacity="0.05"
        />
        <path d="M0 176c38-4 60-19 94-19 26 0 40 12 64 12 28 0 50-14 98-12v73H0Z" opacity="0.07" />
        <path d="M0 198c42-2 92 5 128 5s82-8 128-6v33H0Z" opacity="0.045" />
      </g>
      <g fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" opacity="0.26">
        <path d="M36 150c9-5 18-7 27-6M74 156c6-2 11-4 16-4" />
        <path d="M150 138c10-3 20-2 30 2" />
        <path d="M88 193h60l-7 9H95Z" />
        <path d="M120 193v-16l18 16" />
        <path d="M112 207c10 3 20 3 30 0" />
        <path d="M171 181c8-3 16-3 24 0M47 182c7-2 14-2 21 0" />
        <path d="M124 177c4 1 6 4 6 8" />
      </g>
      <circle cx="128" cy="189" r="1.5" fill="currentColor" opacity="0.28" />
    </svg>
  );
}

export interface AppShellProps {
  activeView: ViewId;
  onNavigate: (view: ViewId) => void;
  /** 从侧栏分类进入「写日记」，带上分类 key。 */
  onCategory?: (key: string) => void;
  children: ReactNode;
}

/** 导航模式切换按钮图标：侧边栏（左栏）与悬浮胶囊。 */
function NavModeIcon({ mode }: { mode: "sidebar" | "capsule" }) {
  return mode === "sidebar" ? (
    <svg
      width="19"
      height="19"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="3" y="4" width="18" height="16" rx="3" />
      <path d="M9 4v16" />
    </svg>
  ) : (
    <svg
      width="19"
      height="19"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="2.5" y="7" width="19" height="10" rx="5" />
      <circle cx="8.5" cy="12" r="2" fill="currentColor" stroke="none" />
      <path d="M12.5 12h5" />
    </svg>
  );
}

export default function AppShell({
  activeView,
  onNavigate,
  children,
}: AppShellProps) {
  const settings = useSettings();
  const collapsed = settings.navCollapsed;
  const isCapsule = settings.navMode === "capsule";
  const toggleNav = () => setSettings({ navCollapsed: !collapsed });
  const toggleMode = () => setSettings({ navMode: isCapsule ? "sidebar" : "capsule" });
  const modeLabel = isCapsule ? "切换为侧边栏导航" : "切换为悬浮导航";

  return (
    <div
      className={
        "sj-app" + (isCapsule ? " is-capsule" : collapsed ? " is-collapsed" : "")
      }
    >
      {!isCapsule && (
        <aside className="sj-sidebar" aria-label="主导航">
          <div className="sj-brand">
            <span className="sj-brand-mark" aria-hidden>
              <Icon name="feather" size={44} />
            </span>
            <span className="sj-brand-text">
              <span className="sj-brand-name">素笺</span>
              <span className="sj-brand-sub">Sujian</span>
            </span>
          </div>

          <div className="sj-side-scroll">
            <nav className="sj-nav">
              {PRIMARY_NAV.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={item.id === activeView ? "sj-nav-item active" : "sj-nav-item"}
                  aria-label={item.label}
                  title={item.label}
                  aria-current={item.id === activeView ? "page" : undefined}
                  onClick={() => onNavigate(item.id)}
                >
                  <Icon name={item.icon} size={22} />
                  <span>{item.label}</span>
                </button>
              ))}
            </nav>
          </div>

          <button
            type="button"
            className="sj-side-toggle"
            onClick={toggleNav}
            aria-label={collapsed ? "展开导航栏" : "收起导航栏"}
            title={collapsed ? "展开导航栏" : "收起导航栏"}
            aria-expanded={!collapsed}
          >
            <Icon name={collapsed ? "chevron-right" : "chevron-left"} size={18} />
            {!collapsed && <span>收起导航</span>}
          </button>

          <InkWash />
        </aside>
      )}

      <main className="sj-main">
        {isCapsule && (
          <nav className="sj-capsule" aria-label="悬浮导航">
            {PRIMARY_NAV.map((item) => (
              <button
                key={item.id}
                type="button"
                className={item.id === activeView ? "sj-capsule-item active" : "sj-capsule-item"}
                aria-label={item.label}
                title={item.label}
                aria-current={item.id === activeView ? "page" : undefined}
                onClick={() => onNavigate(item.id)}
              >
                <Icon name={item.icon} size={22} />
              </button>
            ))}
          </nav>
        )}
        <div className="sj-top-actions" role="group" aria-label="快捷入口">
          <button
            type="button"
            className="sj-top-btn"
            aria-label={modeLabel}
            title={modeLabel}
            aria-pressed={isCapsule}
            onClick={toggleMode}
          >
            <NavModeIcon mode={isCapsule ? "capsule" : "sidebar"} />
          </button>
          {TOP_NAV.map((item) => (
            <button
              key={item.id}
              type="button"
              className={item.id === activeView ? "sj-top-btn active" : "sj-top-btn"}
              aria-label={item.label}
              title={item.label}
              aria-current={item.id === activeView ? "page" : undefined}
              onClick={() => onNavigate(item.id)}
            >
              <Icon name={item.icon} size={19} />
            </button>
          ))}
        </div>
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
            title={item.label}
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
