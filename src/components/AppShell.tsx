import { useState, type ReactNode } from "react";
import { useToast } from "./Toast";
import Icon from "./Icon";
import Button from "./Button";
import Dialog from "./Dialog";
import TextInput from "./TextInput";
import { addCategory, isTauri } from "../ipc/client";
import { refreshCategories, useCategories } from "../features/useCategories";
import "./AppShell.css";

export type ViewId = "write" | "timeline" | "calendar" | "search" | "stats" | "trash" | "settings";

interface NavItem {
  id: ViewId;
  label: string;
  icon: string;
}

/** 主导航顺序（与首页设计稿一致；回收站仍保留在主导航，见产品决策）。 */
const PRIMARY_NAV: NavItem[] = [
  { id: "write", label: "写日记", icon: "pen-line" },
  { id: "calendar", label: "日历", icon: "calendar-days" },
  { id: "timeline", label: "时间轴", icon: "list" },
  { id: "search", label: "搜索", icon: "search" },
  { id: "stats", label: "统计", icon: "chart-column" },
  { id: "trash", label: "回收站", icon: "trash" },
];

const BOTTOM_NAV: NavItem[] = [
  { id: "write", label: "写作", icon: "pen-line" },
  { id: "timeline", label: "回顾", icon: "list" },
  { id: "search", label: "搜索", icon: "search" },
  { id: "settings", label: "设置", icon: "settings" },
];

const TITLES: Record<ViewId, { title: string; hint: string }> = {
  write: { title: "素笺", hint: "" },
  timeline: { title: "时间轴", hint: "回顾" },
  calendar: { title: "日历", hint: "月视图" },
  search: { title: "搜索", hint: "全文检索" },
  stats: { title: "统计", hint: "写作足迹" },
  trash: { title: "回收站", hint: "30 天" },
  settings: { title: "设置", hint: "偏好与数据" },
};

/** 侧栏底部极淡的水墨山影与小舟：只作纸面气息，不参与交互。 */
function InkWash() {
  return (
    <svg
      className="sj-ink"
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
  theme: "light" | "dark";
  onToggleTheme: () => void;
  children: ReactNode;
}

export default function AppShell({
  activeView,
  onNavigate,
  onCategory,
  theme,
  onToggleTheme,
  children,
}: AppShellProps) {
  const { title, hint } = TITLES[activeView];
  const categories = useCategories();
  const toast = useToast();
  const [addOpen, setAddOpen] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  const submitCategory = async () => {
    const label = name.trim();
    if (!label) return;
    if (!isTauri()) {
      toast("分类的增删需在桌面/移动端应用内操作", "error");
      return;
    }
    setBusy(true);
    try {
      await addCategory(label, "var(--sj-cat-custom)", "bookmark");
      refreshCategories();
      setName("");
      setAddOpen(false);
      toast(`已添加分类「${label}」`);
    } catch {
      toast("添加分类失败", "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="sj-app">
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
            <button
              type="button"
              className={activeView === "settings" ? "sj-nav-item active" : "sj-nav-item"}
              aria-label="设置"
              title="设置"
              aria-current={activeView === "settings" ? "page" : undefined}
              onClick={() => onNavigate("settings")}
            >
              <Icon name="settings" size={22} />
              <span>设置</span>
            </button>
          </nav>

          <div className="sj-cats">
            <div className="sj-cats-head">
              <span className="sj-cats-title">分类</span>
              <button
                type="button"
                className="sj-cats-add"
                aria-label="新建分类"
                title="新建分类"
                onClick={() => setAddOpen(true)}
              >
                <Icon name="plus" size={18} />
              </button>
            </div>
            <ul className="sj-cat-list-nav">
              {categories.map((c) => (
                <li key={c.key}>
                  <button
                    type="button"
                    className="sj-cat-btn"
                    aria-label={`写「${c.label}」分类的日记`}
                    onClick={() => onCategory?.(c.key)}
                  >
                    <span className="sj-cat-dot" style={{ background: c.color }} aria-hidden />
                    <span>{c.label}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </div>

        <InkWash />
      </aside>

      <main className="sj-main">
        {activeView !== "write" && (
          <header className="sj-topbar">
            <div className="sj-top-left">
              <strong>{title}</strong>
              {hint && <span className="sj-top-hint">· {hint}</span>}
            </div>
            <div className="sj-top-actions">
              <button
                type="button"
                className="sj-icon-btn"
                onClick={onToggleTheme}
                aria-label={theme === "dark" ? "切换到浅色" : "切换到深色"}
                title={theme === "dark" ? "切换到浅色" : "切换到深色"}
              >
                <Icon name={theme === "dark" ? "sun" : "moon"} size={19} />
              </button>
            </div>
          </header>
        )}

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

      <Dialog
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="新建分类"
        description="新分类会出现在侧栏与分类选择器中，可随时在设置中删除并迁移日记。"
        footer={
          <>
            <Button onClick={() => setAddOpen(false)}>取消</Button>
            <Button
              variant="primary"
              loading={busy}
              disabled={!name.trim()}
              onClick={submitCategory}
            >
              添加
            </Button>
          </>
        }
      >
        <TextInput
          aria-label="新分类名称"
          placeholder="分类名称，例如：随笔"
          value={name}
          autoFocus
          onChange={(e) => setName(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void submitCategory();
          }}
        />
        {!isTauri() && <p className="sj-note">浏览器预览中不可新增分类，请在应用内操作。</p>}
      </Dialog>
    </div>
  );
}
