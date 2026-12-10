import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, within } from "@testing-library/react";
import AppShell from "./AppShell";
import type { ViewId } from "./AppShell";

function renderShell(activeView: ViewId = "write") {
  const onNavigate = vi.fn();
  const onToggleTheme = vi.fn();
  const utils = render(
    <AppShell
      activeView={activeView}
      onNavigate={onNavigate}
      theme="light"
      onToggleTheme={onToggleTheme}
    >
      <div>内容区</div>
    </AppShell>,
  );
  const sidebar = utils.container.querySelector(".sj-nav") as HTMLElement;
  return { ...utils, sidebar, onNavigate, onToggleTheme };
}

describe("AppShell", () => {
  it("渲染品牌与主导航（写日记/时间轴/日历/搜索）", () => {
    const { sidebar } = renderShell();
    expect(within(sidebar).getByText("写日记")).toBeTruthy();
    expect(within(sidebar).getByText("时间轴")).toBeTruthy();
    expect(within(sidebar).getByText("日历")).toBeTruthy();
    expect(within(sidebar).getByText("搜索")).toBeTruthy();
  });

  it("当前视图导航项标记为 page 并高亮", () => {
    const { sidebar } = renderShell("calendar");
    const calBtn = within(sidebar).getByText("日历").closest("button");
    expect(calBtn?.getAttribute("aria-current")).toBe("page");
    expect(calBtn?.className).toContain("active");
  });

  it("点击导航触发 onNavigate", () => {
    const { sidebar, onNavigate } = renderShell();
    fireEvent.click(within(sidebar).getByText("时间轴"));
    expect(onNavigate).toHaveBeenCalledWith("timeline");
  });

  it("图标按钮具备可访问名称", () => {
    // 首页隐藏通用顶栏（由编辑器自己的头部承担），因此用其他视图验证。
    const { getByLabelText, onToggleTheme } = renderShell("timeline");
    const themeBtn = getByLabelText("切换到深色");
    expect(themeBtn).toBeTruthy();
    fireEvent.click(themeBtn);
    expect(onToggleTheme).toHaveBeenCalled();
  });

  it("渲染 children 内容", () => {
    const { getByText } = renderShell();
    expect(getByText("内容区")).toBeTruthy();
  });
});
