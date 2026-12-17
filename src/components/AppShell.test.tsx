import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, within } from "@testing-library/react";
import AppShell from "./AppShell";
import type { ViewId } from "./AppShell";
import { DEFAULTS, setSettings } from "../settings/store";

afterEach(() => setSettings(DEFAULTS));

function renderShell(activeView: ViewId = "write") {
  const onNavigate = vi.fn();
  const utils = render(
    <AppShell activeView={activeView} onNavigate={onNavigate}>
      <div>内容区</div>
    </AppShell>,
  );
  const sidebar = utils.container.querySelector(".sj-nav") as HTMLElement;
  return { ...utils, sidebar, onNavigate };
}

describe("AppShell", () => {
  it("渲染品牌与主导航（写日记/时光轴/日历），搜索与设置不在侧栏", () => {
    const { sidebar } = renderShell();
    expect(within(sidebar).getByText("写日记")).toBeTruthy();
    expect(within(sidebar).getByText("时光轴")).toBeTruthy();
    expect(within(sidebar).getByText("日历")).toBeTruthy();
    expect(within(sidebar).queryByText("搜索")).toBeNull();
    expect(within(sidebar).queryByText("设置")).toBeNull();
  });

  it("顶部右侧快捷入口点击搜索/设置触发导航", () => {
    const { getByRole, onNavigate } = renderShell();
    const actions = getByRole("group", { name: "快捷入口" });
    fireEvent.click(within(actions).getByRole("button", { name: "搜索" }));
    expect(onNavigate).toHaveBeenCalledWith("search");
    fireEvent.click(within(actions).getByRole("button", { name: "设置" }));
    expect(onNavigate).toHaveBeenCalledWith("settings");
  });

  it("当前视图导航项标记为 page 并高亮", () => {
    const { sidebar } = renderShell("calendar");
    const calBtn = within(sidebar).getByText("日历").closest("button");
    expect(calBtn?.getAttribute("aria-current")).toBe("page");
    expect(calBtn?.className).toContain("active");
  });

  it("点击导航触发 onNavigate", () => {
    const { sidebar, onNavigate } = renderShell();
    fireEvent.click(within(sidebar).getByText("时光轴"));
    expect(onNavigate).toHaveBeenCalledWith("timeline");
  });

  it("导航收起按钮具备可访问名称", () => {
    const { getByLabelText } = renderShell("search");
    const toggle = getByLabelText("收起导航栏");
    expect(toggle).toBeTruthy();
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(toggle);
    expect(getByLabelText("展开导航栏")).toBeTruthy();
  });

  it("渲染 children 内容", () => {
    const { getByText } = renderShell();
    expect(getByText("内容区")).toBeTruthy();
  });

  it("顶部快捷入口可切换到悬浮胶囊导航，胶囊含全部 6 个入口", () => {
    const { container, getByRole, queryByRole, onNavigate } = renderShell("write");
    expect(queryByRole("navigation", { name: "悬浮导航" })).toBeNull();

    fireEvent.click(getByRole("button", { name: "切换为悬浮导航" }));

    expect(container.querySelector(".sj-app")?.className).toContain("is-capsule");
    expect(queryByRole("complementary")).toBeNull();
    const capsule = getByRole("navigation", { name: "悬浮导航" });
    const labels = ["写日记", "备忘录", "日历", "时光轴", "统计", "回收站"];
    const buttons = within(capsule).getAllByRole("button");
    expect(buttons).toHaveLength(6);
    for (const label of labels) {
      expect(within(capsule).getByRole("button", { name: label })).toBeTruthy();
    }
    expect(within(capsule).getByRole("button", { name: "写日记" }).getAttribute("aria-current")).toBe(
      "page",
    );
    fireEvent.click(within(capsule).getByRole("button", { name: "备忘录" }));
    expect(onNavigate).toHaveBeenCalledWith("memo");

    fireEvent.click(getByRole("button", { name: "切换为侧边栏导航" }));
    expect(container.querySelector(".sj-app")?.className).not.toContain("is-capsule");
    expect(queryByRole("navigation", { name: "悬浮导航" })).toBeNull();
    expect(queryByRole("complementary")).toBeTruthy();
  });
});
