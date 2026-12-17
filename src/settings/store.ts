import { useSyncExternalStore } from "react";

/** 外观/写作设置：单一来源 + 落盘（localStorage；接入 DB 后可换成后端 settings 表）。 */
export interface UserSettings {
  themeMode: "system" | "light" | "dark";
  paperTexture: boolean;
  bodyFont: "serif" | "system" | "wenkai";
  fontSize: "small" | "standard" | "large" | "xl";
  lineHeight: "tight" | "normal" | "loose";
  epigraph: boolean;
  autoStart: boolean;
  /** 顶部天气：默认关闭；开启后按城市联网获取（唯一网络请求）。 */
  weatherEnabled: boolean;
  weatherCity: string;
  /** 联网总开关（隐私与安全）：关闭后所有需要联网的功能禁用。 */
  networkEnabled: boolean;
  /** 导航栏模式：侧边栏（默认）或顶部悬浮胶囊。 */
  navMode: "sidebar" | "capsule";
  /** 侧栏导航是否收起为图标栏（PC 端手动切换）。 */
  navCollapsed: boolean;
  /** 移动端编辑工具栏中被隐藏的工具 id（undo/redo 不可隐藏）。 */
  hiddenTools: string[];
  /** PC 日记顶栏快捷工具 id 列表（空白区域的自定义工具）。 */
  quickToolsDiary: string[];
  /** PC 备忘录顶栏快捷工具 id 列表。 */
  quickToolsMemo: string[];
}

const KEY = "purenote:settings";
export const DEFAULTS: UserSettings = {
  themeMode: "system",
  paperTexture: true,
  bodyFont: "serif",
  fontSize: "standard",
  lineHeight: "normal",
  epigraph: true,
  autoStart: false,
  weatherEnabled: false,
  weatherCity: "",
  networkEnabled: true,
  navMode: "sidebar",
  navCollapsed: false,
  hiddenTools: [],
  quickToolsDiary: [],
  quickToolsMemo: [],
};

const FONT_SIZE: Record<UserSettings["fontSize"], string> = {
  small: "18px",
  standard: "20px",
  large: "22px",
  xl: "24px",
};
const LINE_HEIGHT: Record<UserSettings["lineHeight"], string> = {
  tight: "1.8",
  normal: "1.95",
  loose: "2.15",
};

function load(): UserSettings {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? { ...DEFAULTS, ...(JSON.parse(raw) as Partial<UserSettings>) } : DEFAULTS;
  } catch {
    return DEFAULTS;
  }
}

let state: UserSettings = typeof localStorage !== "undefined" ? load() : DEFAULTS;
const listeners = new Set<() => void>();

function emit() {
  for (const l of listeners) l();
}

export function getSettings(): UserSettings {
  return state;
}

/** 应用可变项并落盘（部分字段更新）。同步写入 CSS 变量，避免依赖组件重渲染时机。 */
export function setSettings(patch: Partial<UserSettings>): void {
  state = { ...state, ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* 忽略存储异常 */
  }
  applySettings(state);
  emit();
}

/** 把影响视觉的设置写入 CSS 变量 / data 属性。 */
export function applySettings(s: UserSettings): void {
  const root = document.documentElement;
  root.style.setProperty("--sj-font-size-body", FONT_SIZE[s.fontSize]);
  root.style.setProperty("--sj-line-height", LINE_HEIGHT[s.lineHeight]);
  root.style.setProperty(
    "--sj-font-body",
    s.bodyFont === "wenkai"
      ? "var(--sj-font-kai)"
      : s.bodyFont === "serif"
        ? "var(--sj-font-serif)"
        : "var(--sj-font-ui)",
  );
  root.dataset.paper = s.paperTexture ? "on" : "off";
  root.dataset.navMode = s.navMode;
}

export function useSettings(): UserSettings {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => state,
    () => state,
  );
}
