import { describe, expect, it } from "vitest";
import { epigraphVisible } from "./epigraph";

describe("epigraphVisible（题记自动折叠策略）", () => {
  it("设置开启 + 高窗口 + 未聚焦 → 显示", () => {
    expect(epigraphVisible(true, false, false)).toBe(true);
  });
  it("窗口过矮 → 折叠", () => {
    expect(epigraphVisible(true, true, false)).toBe(false);
  });
  it("正文聚焦 → 折叠", () => {
    expect(epigraphVisible(true, false, true)).toBe(false);
  });
  it("用户关闭题记 → 恒不显示", () => {
    expect(epigraphVisible(false, false, false)).toBe(false);
  });
});
