import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, within } from "@testing-library/react";
import AppShell from "./AppShell";
import type { ViewId } from "./AppShell";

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
});
