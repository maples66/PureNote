// 备忘录周期/完成/提醒时间引擎，逻辑对齐原 qingji-desktop（widget.js 的 QW 命名空间）。
// 频次取值：none|once|daily|workday|weekend|custom|monthly（严格照原项目图4）。
// 关键：勾选=纯切换 done；周期任务到“下一个发生日 0 点”由 effectiveDone 自动恢复未完成（不改写 deadline/ftime）。
import type { MemoDTO } from "../../ipc/types";

export type Freq = MemoDTO["freq"];

const REPEATING = new Set(["daily", "workday", "weekend", "custom", "monthly"]);
export function isRepeating(freq: string): boolean {
  return REPEATING.has(freq);
}

export const FREQ_LABELS: Record<Freq, string> = {
  none: "不设重复",
  once: "单次截止",
  daily: "每天",
  workday: "工作日",
  weekend: "周末",
  custom: "自定义星期",
  monthly: "每月日期",
};

/** 提醒开关是否开启（缺省视为开启）。 */
function remindOn(m: MemoDTO): boolean {
  return m.remind !== false;
}

/** 提醒“时刻”（分钟 0..1439）：优先 ftime，其次 deadline/更新时间的时分。 */
export function reminderMinutes(m: MemoDTO): number {
  if (m.ftime != null) return m.ftime;
  const d = new Date(m.deadline ?? m.updatedAt ?? m.createdAt);
  return d.getHours() * 60 + d.getMinutes();
}

function baseAnchor(m: MemoDTO): Date {
  return new Date(m.deadline ?? m.updatedAt ?? m.createdAt);
}

function parseSet(s: string | null): number[] {
  return (s ?? "")
    .split(",")
    .map((x) => Number(x.trim()))
    .filter((x) => Number.isFinite(x));
}

/** 某日是否为该周期的一次“发生日”。fdays 采用 JS getDay()：0=周日..6=周六。 */
export function matchDay(m: MemoDTO, dt: Date): boolean {
  const wd = dt.getDay();
  switch (m.freq) {
    case "daily":
      return true;
    case "workday":
      return wd >= 1 && wd <= 5;
    case "weekend":
      return wd === 0 || wd === 6;
    case "custom":
      return parseSet(m.fdays).includes(wd);
    case "monthly": {
      const set = parseSet(m.fmdates);
      return set.length ? set.includes(dt.getDate()) : dt.getDate() === baseAnchor(m).getDate();
    }
    default:
      return false;
  }
}

/** 从 from（含之后）起下一个发生时刻的时间戳；非周期返回 null。关闭提醒时按日期粒度（当天 0 点，整天都算发生）。 */
export function nextOccurrence(m: MemoDTO, from = Date.now()): number | null {
  if (!isRepeating(m.freq)) return null;
  const d = new Date(from);
  if (!remindOn(m)) {
    d.setHours(0, 0, 0, 0);
    for (let i = 0; i < 800; i++) {
      if (matchDay(m, d) && endOfDay(d.getTime()) > from) return d.getTime();
      d.setDate(d.getDate() + 1);
    }
    return null;
  }
  const mins = reminderMinutes(m);
  d.setHours(Math.floor(mins / 60), mins % 60, 0, 0);
  if (d.getTime() <= from) d.setDate(d.getDate() + 1);
  for (let i = 0; i < 800; i++) {
    if (matchDay(m, d) && d.getTime() > from) return d.getTime();
    d.setDate(d.getDate() + 1);
  }
  return null;
}

/** 完成当天的 23:59:59.999：完成后跳过当天这一次提醒。 */
function endOfDay(ts: number): number {
  const d = new Date(ts);
  d.setHours(23, 59, 59, 999);
  return d.getTime();
}

/** 完成后下一次提醒：从完成日结束起算，避免提前完成又在当天同一时刻恢复未完成。 */
function nextAfterDone(m: MemoDTO, doneAt: number): number | null {
  return nextOccurrence(m, endOfDay(doneAt));
}

/** “真正已完成”：重复任务到下一次提醒时间后自动恢复未完成。 */
export function effectiveDone(m: MemoDTO, now = Date.now()): boolean {
  if (!m.done) return false;
  if (!isRepeating(m.freq)) return true;
  const next = nextAfterDone(m, m.doneAt ?? now);
  return next == null ? true : now < next;
}

const pad = (n: number) => String(n).padStart(2, "0");

function humanizeDur(ms: number): string {
  const min = Math.floor(ms / 60000);
  if (min < 1) return "1分钟";
  if (min < 60) return `${min}分钟`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h}小时`;
  return `${Math.floor(h / 24)}天`;
}

function dayDiff(ts: number, nowTs = Date.now()): number {
  const d = new Date(ts);
  const now = new Date(nowTs);
  return Math.round(
    (new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() -
      new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) /
      86_400_000,
  );
}

/** 仅日期文案：今天 / 明天 / [YYYY年]M月D日。 */
export function fmtDateOnly(ts: number, now = Date.now()): string {
  const d = new Date(ts);
  const diff = dayDiff(ts, now);
  if (diff === 0) return "今天";
  if (diff === 1) return "明天";
  const y = d.getFullYear() !== new Date(now).getFullYear() ? `${d.getFullYear()}年` : "";
  return `${y}${d.getMonth() + 1}月${d.getDate()}日`;
}

/** “下次提醒”文案：明天显示“明天 HH:mm”，更远的日子显示日期 + 时间；关闭提醒时只留日期。 */
function fmtNextRemind(ts: number, now = Date.now(), withTime = true): string {
  const base = fmtDateOnly(ts, now);
  if (!withTime) return base;
  const d = new Date(ts);
  return `${base} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
export function fmtDue(ts: number): string {
  const d = new Date(ts);
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const diff = dayDiff(ts);
  if (diff <= 0) return `今天 ${hm}`;
  if (diff === 1) return `明天 ${hm}`;
  if (diff < 7) return `${diff}天后 ${hm}`;
  return `${d.getMonth() + 1}/${d.getDate()} ${hm}`;
}

/** 列表右侧的提醒/完成徽标。 */
export function dueBadge(
  m: MemoDTO,
  now = Date.now(),
): { text: string; cls: "done" | "due" | "over" | "recurring" | "" } {
  const on = remindOn(m);
  if (effectiveDone(m, now)) {
    if (isRepeating(m.freq)) {
      const nx = nextAfterDone(m, m.doneAt ?? now);
      return { text: nx ? `已完成 · 下次 ${fmtNextRemind(nx, now, on)}` : "已完成", cls: "done" };
    }
    return { text: "已完成", cls: "done" };
  }
  if (isRepeating(m.freq)) {
    if (!on) {
      // 关闭提醒：无逾期状态，仅按日期显示。
      const today = new Date(now);
      today.setHours(0, 0, 0, 0);
      if (matchDay(m, today)) return { text: "今天", cls: "due" };
      const nx = nextOccurrence(m, now);
      return { text: nx ? `下次 ${fmtDateOnly(nx, now)}` : "", cls: "recurring" };
    }
    // 本周期到期日=今天（按提醒时刻）：过点未完成→逾期；未到→今天；今天不发生→下次。
    const mins = reminderMinutes(m);
    const today = new Date(now);
    today.setHours(Math.floor(mins / 60), mins % 60, 0, 0);
    if (matchDay(m, today)) {
      if (now >= today.getTime()) return { text: `已逾期 ${humanizeDur(now - today.getTime())}`, cls: "over" };
      return { text: `今天 ${pad(today.getHours())}:${pad(today.getMinutes())}`, cls: "due" };
    }
    const nx = nextOccurrence(m, now);
    return { text: nx ? `下次 ${fmtDue(nx)}` : "", cls: "recurring" };
  }
  if (m.deadline != null) {
    if (!on) return { text: `截止 ${fmtDateOnly(m.deadline, now)}`, cls: "due" };
    const over = m.deadline < now;
    return { text: `${over ? "已逾期" : "截止"} ${fmtDue(m.deadline)}`, cls: over ? "over" : "due" };
  }
  return { text: "", cls: "" };
}
