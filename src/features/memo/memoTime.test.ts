import { describe, expect, it } from "vitest";
import type { MemoDTO } from "../../ipc/types";
import { dueBadge, effectiveDone, isRepeating, nextOccurrence } from "./memoTime";

function mk(extra: Partial<MemoDTO> = {}): MemoDTO {
  return {
    id: "x",
    title: "t",
    bodyJson: "{}",
    plainText: "",
    categoryKey: null,
    tasksJson: "[]",
    fav: false,
    pin: false,
    freq: "none",
    fdays: null,
    fmdates: null,
    ftime: null,
    deadline: null,
    done: false,
    doneAt: null,
    revision: 1,
    deletedAt: null,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    ...extra,
  };
}

const DAY = 86_400_000;

describe("memoTime", () => {
  it("isRepeating 判定周期", () => {
    expect(isRepeating("daily")).toBe(true);
    expect(isRepeating("workday")).toBe(true);
    expect(isRepeating("custom")).toBe(true);
    expect(isRepeating("once")).toBe(false);
    expect(isRepeating("none")).toBe(false);
  });

  it("daily 的下次发生是明天同一时刻", () => {
    const now = Date.now();
    const m = mk({ freq: "daily", deadline: now });
    const nx = nextOccurrence(m, now);
    expect(nx).not.toBeNull();
    expect((nx as number) - now).toBeGreaterThan(DAY * 0.5);
    expect((nx as number) - now).toBeLessThanOrEqual(DAY * 1.5);
  });

  it("非重复任务完成后保持已完成；重复任务到下个发生日前已完成", () => {
    const now = Date.now();
    expect(effectiveDone(mk({ done: true, freq: "none", doneAt: now }), now)).toBe(true);
    const rec = mk({ done: true, freq: "daily", doneAt: now });
    expect(effectiveDone(rec, now)).toBe(true); // 今天完成，今天仍算已完成
    expect(effectiveDone(rec, now + 2 * DAY)).toBe(false); // 跨过下次发生 → 恢复未完成
  });

  it("daily 到点未完成显示逾期（而非明天）", () => {
    const now = Date.now();
    // 提醒时刻 00:00，今天已过点且未完成 → 逾期。
    const b = dueBadge(mk({ freq: "daily", ftime: 0, done: false }), now);
    expect(b.cls).toBe("over");
    expect(b.text).toContain("已逾期");
    expect(b.text).not.toContain("明天");
  });

  it("dueBadge：逾期用 over、普通完成用 已完成", () => {
    const now = Date.now();
    const over = dueBadge(mk({ freq: "none", deadline: now - DAY }), now);
    expect(over.cls).toBe("over");
    expect(over.text).toContain("已逾期");
    const done = dueBadge(mk({ freq: "none", done: true, doneAt: now }), now);
    expect(done.text).toBe("已完成");
  });
});
