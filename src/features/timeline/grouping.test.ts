import { describe, expect, it } from "vitest";
import { computeWindow, groupByDay, groupTimelineEntries } from "./grouping";
import type { TimelineEntryDTO } from "../../ipc/types";

function e(entryDate: string, extra?: Partial<TimelineEntryDTO>): TimelineEntryDTO {
  return {
    id: entryDate,
    entryDate,
    createdAt: 0,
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

  it("groupByDay 把同日多分类聚到一组", () => {
    const days = groupByDay([
      e("2026-12-09", { categoryKey: "work" }),
      e("2026-12-09", { categoryKey: "life" }),
      e("2026-12-08", { categoryKey: "life" }),
    ]);
    expect(days.map((d) => d.date)).toEqual(["2026-12-09", "2026-12-08"]);
    expect(days[0]?.items).toHaveLength(2);
  });

  describe("computeWindow 虚拟滚动", () => {
    it("顶部：从 0 起含 overscan，占位底部为剩余", () => {
      const w = computeWindow(0, 450, 150, 100, 4);
      expect(w.start).toBe(0);
      expect(w.end).toBeGreaterThan(3);
      expect(w.padTop).toBe(0);
      expect(w.padBottom).toBe((100 - w.end) * 150);
    });
    it("滚动中段：窗口随 scrollTop 平移", () => {
      const w = computeWindow(3000, 450, 150, 100, 4); // 第 20 行附近
      expect(w.start).toBeGreaterThan(10);
      expect(w.start).toBeLessThan(20);
      expect(w.end).toBeLessThanOrEqual(100);
    });
    it("边界不越界", () => {
      const w = computeWindow(999999, 450, 150, 100, 4);
      expect(w.end).toBe(100);
      expect(w.padBottom).toBe(0);
    });
    it("空列表返回零窗口", () => {
      expect(computeWindow(0, 450, 150, 0)).toEqual({ start: 0, end: 0, padTop: 0, padBottom: 0 });
    });
  });
});
