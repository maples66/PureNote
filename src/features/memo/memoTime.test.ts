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
    remind: true,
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

  it("重复任务提前完成：跳过当天提醒，文案显示 已完成 · 下次 明天 HH:mm", () => {
    const doneAt = new Date();
    doneAt.setHours(10, 10, 0, 0);
    const t = doneAt.getTime();
    const m = mk({ freq: "daily", ftime: 15 * 60 + 16, done: true, doneAt: t });
    // 当天 15:16 提醒时间已过仍保持已完成，直到明天 15:16
    const afterTodayRemind = t + 5 * 3600_000;
    expect(effectiveDone(m, afterTodayRemind)).toBe(true);
    const b = dueBadge(m, t);
    expect(b.cls).toBe("done");
    expect(b.text).toBe("已完成 · 下次 明天 15:16");
  });

  it("下次提醒超过明天时显示日期加时间", () => {
    const doneAt = new Date();
    doneAt.setHours(10, 10, 0, 0);
    const t = doneAt.getTime();
    const target = new Date(t);
    target.setDate(target.getDate() + 3);
    const m = mk({
      freq: "monthly",
      fmdates: String(target.getDate()),
      ftime: 15 * 60 + 16,
      done: true,
      doneAt: t,
    });
    const b = dueBadge(m, t);
    const year = target.getFullYear() !== doneAt.getFullYear() ? `${target.getFullYear()}年` : "";
    expect(b.text).toBe(
      `已完成 · 下次 ${year}${target.getMonth() + 1}月${target.getDate()}日 15:16`,
    );
    expect(b.text).not.toContain("明天");
  });

  it("关闭提醒的周期任务无逾期，仅按日期显示", () => {
    const now = new Date(2026, 2, 15, 16, 0, 0, 0); // 2026-03-15 16:00
    const t = now.getTime();
    // 每天 + 关闭提醒：当天整天都算今天，不产生逾期。
    const daily = dueBadge(mk({ freq: "daily", ftime: 0, remind: false }), t);
    expect(daily.cls).toBe("due");
    expect(daily.text).toBe("今天");
    expect(daily.text).not.toContain("逾期");
    // 每月 1 号 + 关闭提醒：只显示下次日期，不带时分。
    const monthly = dueBadge(mk({ freq: "monthly", fmdates: "1", ftime: 8 * 60, remind: false }), t);
    expect(monthly.cls).toBe("recurring");
    expect(monthly.text).toBe("下次 4月1日");
  });

  it("关闭提醒的周期任务完成后按日期粒度恢复未完成", () => {
    const doneAt = new Date(2026, 2, 15, 10, 0, 0, 0);
    const m = mk({ freq: "daily", ftime: 8 * 60, remind: false, done: true, doneAt: doneAt.getTime() });
    expect(effectiveDone(m, new Date(2026, 2, 15, 20, 0, 0, 0).getTime())).toBe(true);
    expect(effectiveDone(m, new Date(2026, 2, 16, 0, 1, 0, 0).getTime())).toBe(false);
    const b = dueBadge(m, doneAt.getTime());
    expect(b.text).toBe("已完成 · 下次 明天");
  });

  it("关闭提醒的单次任务无逾期，仅显示截止日期", () => {
    const deadline = new Date(2026, 0, 1, 0, 0, 0, 0).getTime();
    const m = mk({ freq: "once", deadline, remind: false });
    const b = dueBadge(m, new Date(2026, 5, 1, 12, 0, 0, 0).getTime());
    expect(b.cls).toBe("due");
    expect(b.text).toBe("截止 1月1日");
  });
});
