import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import App from "./App";

function sidebar() {
  return screen.getByRole("complementary", { name: "主导航" }) as HTMLElement;
}

describe("App 集成", () => {
  it("首屏为编辑器（首页即编辑器原则）", () => {
    render(<App />);
    // 真实编辑器：无边框标题输入 + 头部保存按钮
    expect(screen.getByLabelText("日记标题")).toBeTruthy();
    expect(screen.getByText("未更改")).toBeTruthy();
  });

  it("点击侧栏设置切换到设置页", () => {
    render(<App />);
    fireEvent.click(within(sidebar()).getByText("设置"));
    expect(screen.queryByRole("toolbar", { name: "编辑工具栏" })).toBeNull();
    expect(screen.getByText("界面外观")).toBeTruthy();
  });

  it("设置页主题切换为深色会写到 html[data-theme]", () => {
    render(<App />);
    fireEvent.click(within(sidebar()).getByText("设置"));
    fireEvent.change(screen.getByLabelText("主题"), { target: { value: "dark" } });
    expect(document.documentElement.dataset.theme).toBe("dark");
  });

  it("顶栏主题按钮可在深浅间切换", () => {
    render(<App />);
    // 首页使用无边框画布，主题按钮位于其他页面的顶栏；先进入时间轴。
    fireEvent.click(within(sidebar()).getByText("时间轴"));
    const before = document.documentElement.dataset.theme;
    fireEvent.click(screen.getByLabelText(before === "dark" ? "切换到浅色" : "切换到深色"));
    expect(document.documentElement.dataset.theme).not.toBe(before);
  });
});
