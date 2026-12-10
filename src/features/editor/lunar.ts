/**
 * 农历日期（离线计算，使用系统 ICU 的中国农历，不依赖网络或第三方表）。
 * 仅用于首页日期下方的「农历 十月三十 · 周二」辅助信息；失败时静默降级为空。
 */
const DAY_NAMES = [
  "",
  "初一",
  "初二",
  "初三",
  "初四",
  "初五",
  "初六",
  "初七",
  "初八",
  "初九",
  "初十",
  "十一",
  "十二",
  "十三",
  "十四",
  "十五",
  "十六",
  "十七",
  "十八",
  "十九",
  "二十",
  "廿一",
  "廿二",
  "廿三",
  "廿四",
  "廿五",
  "廿六",
  "廿七",
  "廿八",
  "廿九",
  "三十",
];

const WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

export interface LunarDate {
  /** 例如「十月三十」；闰月会带「闰」字。 */
  lunar: string;
  /** 例如「周二」。 */
  weekday: string;
}

let fmt: Intl.DateTimeFormat | null | undefined;

function formatter(): Intl.DateTimeFormat | null {
  if (fmt !== undefined) return fmt;
  try {
    fmt = new Intl.DateTimeFormat("zh-CN-u-ca-chinese", {
      month: "long",
      day: "numeric",
    });
    // 某些精简 ICU 会静默回退到公历；用已知农历日期探测一次。
    const parts = fmt.formatToParts(new Date(2024, 1, 10)); // 2024-02-10 = 正月初一
    const month = parts.find((p) => p.type === "month")?.value ?? "";
    fmt = /月/.test(month) ? fmt : null;
  } catch {
    fmt = null;
  }
  return fmt;
}

/** 取公历日期的农历描述；不支持中国农历的环境返回 null。 */
export function lunarOf(date: Date): LunarDate | null {
  const f = formatter();
  if (!f) return null;
  try {
    const parts = f.formatToParts(date);
    const monthLabel = parts.find((p) => p.type === "month")?.value?.trim() ?? "";
    const dayRaw = parts.find((p) => p.type === "day")?.value ?? "";
    const dayNum = Number.parseInt(dayRaw.replace(/\D/g, ""), 10);
    const day = Number.isFinite(dayNum) ? DAY_NAMES[dayNum] : "";
    if (!monthLabel || !day) return null;
    return {
      lunar: `${monthLabel.replace(/日$/, "")}${day}`,
      weekday: WEEKDAYS[date.getDay()] ?? "",
    };
  } catch {
    return null;
  }
}

/** 从 `YYYY-MM-DD` 生成本地日期（正午，避开时区边界）。 */
export function dateFromIso(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y || 1970, (m || 1) - 1, d || 1, 12, 0, 0, 0);
}
