import type { TimelineEntryDTO } from "../../ipc/types";

/** 时间轴按年/月分组（假定入参已按日期倒序；按连续同月聚合为分组）。 */
export interface TimelineGroup {
  year: number;
  month: number;
  items: TimelineEntryDTO[];
}

export function groupTimelineEntries(entries: TimelineEntryDTO[]): TimelineGroup[] {
  const groups: TimelineGroup[] = [];
  for (const e of entries) {
    const [y, m] = e.entryDate.split("-");
    const year = Number(y);
    const month = Number(m);
    const last = groups[groups.length - 1];
    if (last && last.year === year && last.month === month) {
      last.items.push(e);
    } else {
      groups.push({ year, month, items: [e] });
    }
  }
  return groups;
}

/** 同一月内按日期聚合（同日多分类归到一张卡片）。假定入参已按日期倒序。 */
export interface DayGroup {
  date: string;
  items: TimelineEntryDTO[];
}

export function groupByDay(entries: TimelineEntryDTO[]): DayGroup[] {
  const days: DayGroup[] = [];
  for (const e of entries) {
    const last = days[days.length - 1];
    if (last && last.date === e.entryDate) last.items.push(e);
    else days.push({ date: e.entryDate, items: [e] });
  }
  return days;
}

/** 虚拟滚动窗口计算：给定滚动位置/视口/行高/总数，返回可见区间与上下占位高度。 */
export interface Window {
  start: number;
  end: number; // 不含
  padTop: number;
  padBottom: number;
}

export function computeWindow(
  scrollTop: number,
  viewportH: number,
  itemH: number,
  total: number,
  overscan = 4,
): Window {
  if (total <= 0 || itemH <= 0) return { start: 0, end: 0, padTop: 0, padBottom: 0 };
  const first = Math.max(0, Math.floor(scrollTop / itemH) - overscan);
  const visible = Math.ceil(viewportH / itemH) + overscan * 2;
  const last = Math.min(total - 1, first + visible - 1);
  return {
    start: first,
    end: last + 1,
    padTop: first * itemH,
    padBottom: (total - (last + 1)) * itemH,
  };
}
