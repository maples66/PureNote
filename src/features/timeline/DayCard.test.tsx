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

const catLabel = (k: string) => k;

describe("DayCard（时光轴节点）", () => {
  it("纯文字条目显示标题与分类标签", () => {
    const { container } = render(
      <DayCard
        date="2026-12-09"
        items={[e({ id: "a", title: "只有一篇" })]}
        side="right"
        catLabel={catLabel}
      />,
    );
    expect(container.querySelector(".sj-tlc--right")).not.toBeNull();
    expect(screen.getByText("只有一篇")).toBeTruthy();
    expect(screen.getByText("life")).toBeTruthy();
  });

  it("默认优先展示有图片封面的条目（媒体优先，忽略音频）", () => {
    const items = [
      e({ id: "a", categoryKey: "life", title: "生活篇" }), // 纯文字
      e({ id: "b", categoryKey: "mood", coverKind: "audio", mediaCount: 1 }), // 音频（忽略）
      e({ id: "c", categoryKey: "work", coverKind: "image", coverPath: "C:/m/x.webp" }), // 图片
    ];
    const { container } = render(
      <DayCard date="2026-12-09" items={items} side="left" catLabel={catLabel} />,
    );
    // 默认选中图片条目 → 出现媒体占位（jsdom 无 asset，渲染 fallback）
    expect(container.querySelector(".sj-tlc__fallback")).not.toBeNull();
    expect(container.querySelector(".sj-tlc__thumb--image")).not.toBeNull();
    expect(screen.queryByText("生活篇")).toBeNull();
  });

  it("点击分类标签切换同日多分类内容", () => {
    const items = [
      e({ id: "a", categoryKey: "life", title: "生活篇" }),
      e({ id: "b", categoryKey: "work", title: "工作篇" }),
    ];
    const { container } = render(
      <DayCard date="2026-12-09" items={items} side="right" catLabel={catLabel} />,
    );
    expect(screen.getByText("生活篇")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /切换分类/ }));
    expect(screen.getByText("工作篇")).toBeTruthy();
    expect(container.querySelector(".sj-tlc__card")).not.toBeNull();
  });
});
