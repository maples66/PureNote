import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import DayCard from "./DayCard";
import type { TimelineEntryDTO } from "../../ipc/types";

function e(p: Partial<TimelineEntryDTO>): TimelineEntryDTO {
  return {
    id: "x",
    entryDate: "2026-12-09",
    createdAt: 0,
    categoryKey: "life",
    categoryColor: "#789477",
    categoryIcon: "coffee",
    title: null,
    snippet: "",
    mediaCount: 0,
    coverKind: null,
    ...p,
  };
}

describe("DayCard", () => {
  it("单分类不显示切换器", () => {
    const { container } = render(
      <DayCard date="2026-12-09" items={[e({ id: "a", title: "只有一篇" })]} />,
    );
    expect(container.querySelector('[role="tablist"]')).toBeNull();
    expect(screen.getByText("只有一篇")).toBeTruthy();
  });

  it("同日多分类可切换，切换后卡片结构保持（高度稳定）", () => {
    const items = [
      e({ id: "a", categoryKey: "life", title: "生活篇" }),
      e({ id: "b", categoryKey: "work", title: "工作篇" }),
    ];
    const { container } = render(<DayCard date="2026-12-09" items={items} />);
    const body = container.querySelector(".sj-daycard-body");
    expect(body).not.toBeNull();
    expect(screen.getByText("生活篇")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: /work/ }));
    expect(screen.getByText("工作篇")).toBeTruthy();
    // 切换后仍是同一个卡片容器（未重建），高度基线不变
    expect(container.querySelector(".sj-daycard-body")).toBe(body);
  });
});
