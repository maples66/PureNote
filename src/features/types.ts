import type { ViewId } from "../components/AppShell";

export type ThemeMode = "system" | "light" | "dark";

/** 应用内路由目标（P0-2：从时光轴/搜索/日历打开指定日期/分类的日记）。 */
export interface Route {
  date?: string;
  category?: string;
  entryId?: string;
  /** 移动端「我的」分栏入口：appearance / backup / lock。 */
  section?: string;
}

/** 页面骨架共享入参。`themeMode`/`onThemeMode` 让设置页的主题项成为真实功能。 */
export interface PageProps {
  onNavigate: (view: ViewId, route?: Route) => void;
  themeMode: ThemeMode;
  onThemeMode: (next: ThemeMode) => void;
  /** 当前路由目标（仅编辑器消费）。 */
  route?: Route;
  /** 离开设置独占页的回调（仅桌面设置页消费）。 */
  onBack?: () => void;
}

/** 分类：颜色取自 tokens，键名待 M1 §5.3 与 DB categories 对齐。 */
export interface CategoryDef {
  key: string;
  label: string;
  color: string;
  icon: string;
  /** 隐藏后不在书写界面显示（仍保留历史日记与分类数据）。 */
  hidden?: boolean;
}

export const CATEGORIES: CategoryDef[] = [
  { key: "work", label: "工作", color: "var(--sj-cat-work)", icon: "briefcase" },
  { key: "life", label: "生活", color: "var(--sj-cat-life)", icon: "coffee" },
  { key: "study", label: "学习", color: "var(--sj-cat-study)", icon: "book-open" },
  { key: "mood", label: "心情", color: "var(--sj-cat-mood)", icon: "cloud" },
  { key: "travel", label: "旅行", color: "var(--sj-cat-travel)", icon: "map-pin" },
];
