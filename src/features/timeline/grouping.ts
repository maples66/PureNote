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
