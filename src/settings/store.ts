import { useSyncExternalStore } from "react";

/** 外观/写作设置：单一来源 + 落盘（localStorage；接入 DB 后可换成后端 settings 表）。 */
export interface UserSettings {
  themeMode: "system" | "light" | "dark";
  paperTexture: boolean;
  bodyFont: "system" | "wenkai";
  fontSize: "small" | "standard" | "large" | "xl";
  lineHeight: "tight" | "normal" | "loose";
  epigraph: boolean;
  autoStart: boolean;
}

const KEY = "purenote:settings";
export const DEFAULTS: UserSettings = {
  themeMode: "system",
  paperTexture: true,
  bodyFont: "system",
  fontSize: "standard",
  lineHeight: "normal",
  epigraph: true,
  autoStart: false,
};

const FONT_SIZE: Record<UserSettings["fontSize"], string> = {
  small: "15px",
  standard: "17px",
  large: "19px",
  xl: "21px",
};
const LINE_HEIGHT: Record<UserSettings["lineHeight"], string> = {
  tight: "1.7",
  normal: "1.85",
  loose: "2.0",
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

/** 应用可变项并落盘（部分字段更新）。 */
export function setSettings(patch: Partial<UserSettings>): void {
  state = { ...state, ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* 忽略存储异常 */
  }
  emit();
}

/** 把影响视觉的设置写入 CSS 变量 / data 属性。 */
export function applySettings(s: UserSettings): void {
  const root = document.documentElement;
  root.style.setProperty("--sj-font-size-body", FONT_SIZE[s.fontSize]);
  root.style.setProperty("--sj-line-height", LINE_HEIGHT[s.lineHeight]);
  root.style.setProperty(
    "--sj-font-body",
    s.bodyFont === "wenkai" ? "var(--sj-font-kai)" : "var(--sj-font-ui)",
  );
  root.dataset.paper = s.paperTexture ? "on" : "off";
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
