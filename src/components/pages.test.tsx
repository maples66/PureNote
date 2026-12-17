import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import CalendarPage from "../features/calendar/CalendarPage";
import SettingsPage from "../features/settings/SettingsPage";
import { ToastProvider } from "../components";

const noop = () => {};

function renderSettings() {
  return render(
    <ToastProvider>
      <SettingsPage onNavigate={noop} themeMode="light" onThemeMode={vi.fn()} />
    </ToastProvider>,
  );
}

describe("SettingsPage", () => {
  it("默认展示外观分组与主题控件", () => {
    renderSettings();
    expect(screen.getByRole("button", { name: "通用设置" })).toBeTruthy();
    expect(screen.getByLabelText("主题")).toBeTruthy();
  });

  it("数据管理分组内清空操作触发二次确认对话框", () => {
    renderSettings();
    fireEvent.click(screen.getByRole("button", { name: "数据管理" }));
    fireEvent.click(screen.getByRole("button", { name: "清空" }));
    const dlg = screen.getByRole("dialog");
    expect(within(dlg).getByText("清空所有数据？")).toBeTruthy();
    fireEvent.click(within(dlg).getByRole("button", { name: "取消" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("CalendarPage", () => {
  it("渲染当月网格并高亮今天", () => {
    render(<CalendarPage onNavigate={noop} themeMode="light" onThemeMode={noop} />);
    const grid = screen.getByRole("grid", { name: /日历/ });
    const days = within(grid).getAllByText(/^\d+$/);
    expect(days.length).toBeGreaterThanOrEqual(28);
    const today = document.querySelector(".sj-cl-day.today");
    expect(today).not.toBeNull();
  });

  it("点击某天显示当日详情", () => {
    render(<CalendarPage onNavigate={noop} themeMode="light" onThemeMode={noop} />);
    const grid = screen.getByRole("grid", { name: /日历/ });
    fireEvent.click(within(grid).getByText("15"));
    expect(screen.getByText(/15日/)).toBeTruthy();
  });
});
