import { afterEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import App from "./App";
import { DEFAULTS, setSettings } from "./settings/store";

afterEach(() => setSettings(DEFAULTS));

/** 快捷入口分组中的设置按钮（移动端底部导航同样含「设置」，需限定范围）。 */
const topSettingsButton = () =>
  within(screen.getByRole("group", { name: "快捷入口" })).getByRole("button", { name: "设置" });

describe("App 集成", () => {
  it("首屏为编辑器（首页即编辑器原则）", () => {
    render(<App />);
    // 真实编辑器：无边框标题输入 + 头部保存按钮
    expect(screen.getByLabelText("日记标题")).toBeTruthy();
    expect(screen.getByText("未更改")).toBeTruthy();
  });

  it("点击顶部设置切换到设置页", () => {
    render(<App />);
    fireEvent.click(topSettingsButton());
    expect(screen.queryByRole("toolbar", { name: "编辑工具栏" })).toBeNull();
    expect(screen.getByLabelText("主题")).toBeTruthy();
  });

  it("设置页主题切换为深色会写到 html[data-theme]", () => {
    render(<App />);
    fireEvent.click(topSettingsButton());
    fireEvent.change(screen.getByLabelText("主题"), { target: { value: "dark" } });
    expect(document.documentElement.dataset.theme).toBe("dark");
  });

  it("首页更多菜单可在深浅间切换", () => {
    render(<App />);
    const before = document.documentElement.dataset.theme;
    fireEvent.click(screen.getByLabelText("更多操作"));
    fireEvent.click(screen.getByText("切换深浅色"));
    expect(document.documentElement.dataset.theme).not.toBe(before);
  });

  it("设置页外观中可将导航栏模式切换为悬浮胶囊", () => {
    render(<App />);
    fireEvent.click(topSettingsButton());
    const seg = screen.getByRole("radiogroup", { name: "导航栏模式" });
    fireEvent.click(within(seg).getByRole("button", { name: "悬浮胶囊" }));
    expect(document.documentElement.dataset.navMode).toBe("capsule");
    expect(within(seg).getByRole("button", { name: "悬浮胶囊" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
  });
});
