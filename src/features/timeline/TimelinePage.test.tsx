import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { TimelineEntryDTO } from "../../ipc/types";

const { entries } = vi.hoisted(() => {
  const cats = {
    life: { key: "life", label: "生活", color: "#c98a6b", icon: "coffee" },
    work: { key: "work", label: "工作", color: "#647fa4", icon: "briefcase" },
  };
  const make = (date: string, key: "life" | "work", snippet: string): TimelineEntryDTO => ({
    id: `${date}-${key}`,
    entryDate: date,
    createdAt: 0,
    categoryKey: key,
    categoryColor: cats[key].color,
    categoryIcon: cats[key].icon,
    title: null,
    snippet,
    mediaCount: 0,
    coverKind: null,
  });
  return {
    entries: [
      make("2026-12-08", "life", "十二月的第一篇"),
      make("2026-12-07", "work", "工作了一天"),
      make("2026-11-30", "life", "十一月的最后一篇"),
    ],
  };
});

vi.mock("../../ipc/client", () => ({
  isTauri: () => true,
  timelinePage: vi.fn(async () => entries),
  getEntryByDate: vi.fn(async () => null),
}));

vi.mock("../useCategories", () => ({
  useCategories: () => [
    { key: "life", label: "生活", color: "#c98a6b", icon: "coffee" },
    { key: "work", label: "工作", color: "#647fa4", icon: "briefcase" },
  ],
  labelOf: (cats: { key: string; label: string }[], key: string) =>
    cats.find((c) => c.key === key)?.label ?? key,
}));

import TimelinePage from "./TimelinePage";

const noop = () => {};

function renderPage() {
  return render(<TimelinePage onNavigate={noop} themeMode="light" onThemeMode={noop} />);
}

describe("TimelinePage（页头 / 月份 / 筛选）", () => {
  it("渲染页头、月份分组与左右卡片", async () => {
    const { container } = renderPage();
    expect(screen.getByRole("heading", { name: "时光轴" })).toBeTruthy();
    expect(screen.getByText("记录每一天的美好")).toBeTruthy();
    expect(await screen.findByText("2026 年 12 月")).toBeTruthy();
    expect(screen.getByText("2026 年 11 月")).toBeTruthy();
    expect(container.querySelector(".sj-tlc--right")).not.toBeNull();
    expect(container.querySelector(".sj-tlc--left")).not.toBeNull();
  });

  it("点击月份标题可收起该月", async () => {
    renderPage();
    await screen.findByText("2026 年 12 月");
    expect(screen.getByText("12.07")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /2026 年 12 月/ }));
    expect(screen.queryByText("12.07")).toBeNull();
    expect(screen.getByText("2026 年 12 月")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /2026 年 12 月/ }));
    expect(screen.getByText("12.07")).toBeTruthy();
  });

  it("分类筛选只保留对应日记", async () => {
    renderPage();
    await screen.findByText("12.08");
    fireEvent.click(screen.getByRole("button", { name: "工作" }));
    expect(screen.getByText("12.07")).toBeTruthy();
    expect(screen.queryByText("12.08")).toBeNull();
    expect(screen.queryByText("2026 年 11 月")).toBeNull();
  });
});
