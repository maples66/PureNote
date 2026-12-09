import { describe, expect, it } from "vitest";
import { groupTimelineEntries } from "./grouping";
import type { TimelineEntryDTO } from "../../ipc/types";

function e(entryDate: string, extra?: Partial<TimelineEntryDTO>): TimelineEntryDTO {
  return {
    id: entryDate,
    entryDate,
    categoryKey: "life",
    categoryColor: "#789477",
    categoryIcon: "coffee",
    title: null,
    snippet: "",
    mediaCount: 0,
    coverKind: null,
    ...extra,
  };
}

describe("groupTimelineEntries", () => {
  it("按年/月倒序连续分组", () => {
    const groups = groupTimelineEntries([
      e("2026-12-08"),
      e("2026-12-01"),
      e("2026-11-20"),
      e("2026-11-05"),
    ]);
    expect(groups.map((g) => `${g.year}-${g.month}`)).toEqual(["2026-12", "2026-11"]);
    expect(groups[0]?.items).toHaveLength(2);
  });

  it("空输入返回空", () => {
    expect(groupTimelineEntries([])).toEqual([]);
  });
});
