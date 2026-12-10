import { describe, expect, it } from "vitest";
import { dateFromIso, lunarOf } from "./lunar";

describe("lunarOf", () => {
  it("把公历日期转换为农历与星期（离线 Intl）", () => {
    const d = lunarOf(dateFromIso("2026-12-08"));
    expect(d).not.toBeNull();
    expect(d?.weekday).toBe("周二");
    expect(d?.lunar).toContain("月");
    expect(d?.lunar).toMatch(/月(初|十|廿|三)/);
  });

  it("春节当天是正月初一", () => {
    const d = lunarOf(dateFromIso("2024-02-10"));
    expect(d?.lunar).toBe("正月初一");
    expect(d?.weekday).toBe("周六");
  });
});
