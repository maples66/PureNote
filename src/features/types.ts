import type { ViewId } from "../components/AppShell";

export type ThemeMode = "system" | "light" | "dark";

/** 页面骨架共享入参。`themeMode`/`onThemeMode` 让设置页的主题项成为真实功能。 */
export interface PageProps {
  onNavigate: (view: ViewId) => void;
  themeMode: ThemeMode;
  onThemeMode: (next: ThemeMode) => void;
}

/** 分类：颜色取自 tokens，键名待 M1 §5.3 与 DB categories 对齐。 */
export interface CategoryDef {
  key: string;
  label: string;
  color: string;
  icon: string;
}

export const CATEGORIES: CategoryDef[] = [
  { key: "work", label: "工作", color: "var(--sj-cat-work)", icon: "briefcase" },
  { key: "life", label: "生活", color: "var(--sj-cat-life)", icon: "coffee" },
  { key: "study", label: "学习", color: "var(--sj-cat-study)", icon: "book-open" },
  { key: "mood", label: "心情", color: "var(--sj-cat-mood)", icon: "cloud" },
  { key: "travel", label: "旅行", color: "var(--sj-cat-travel)", icon: "map-pin" },
];
