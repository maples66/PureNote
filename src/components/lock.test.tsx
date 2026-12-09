import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ToastProvider } from "./index";

vi.mock("../ipc/client", () => ({
  appLockVerify: vi.fn(async () => false),
}));

import LockScreen from "./LockScreen";
import { appLockVerify } from "../ipc/client";

describe("应用锁解锁屏（§5.9 M5）", () => {
  beforeEach(() => vi.clearAllMocks());

  it("渲染可访问的锁定对话框（标题 + 口令输入 + 解锁）", () => {
    render(
      <ToastProvider>
        <LockScreen onUnlocked={() => {}} />
      </ToastProvider>,
    );
    expect(screen.getByRole("dialog", { name: "素笺已锁定" })).toBeTruthy();
    expect(screen.getByLabelText("解锁口令")).toBeTruthy();
    expect(screen.getByRole("button", { name: "解锁" })).toBeTruthy();
  });

  it("输入过滤为非数字不可，最长 8 位", () => {
    render(
      <ToastProvider>
        <LockScreen onUnlocked={() => {}} />
      </ToastProvider>,
    );
    const input = screen.getByLabelText("解锁口令") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "12ab34" } });
    expect(input.value).toBe("1234");
  });

  it("口令正确才触发 onUnlocked，错误则提示且不解锁", async () => {
    const onUnlocked = vi.fn();
    render(
      <ToastProvider>
        <LockScreen onUnlocked={onUnlocked} />
      </ToastProvider>,
    );
    fireEvent.change(screen.getByLabelText("解锁口令"), { target: { value: "1234" } });
    fireEvent.submit(screen.getByRole("button", { name: "解锁" }).closest("form")!);
    await waitFor(() => expect(appLockVerify).toHaveBeenCalledWith("1234"));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("口令不正确"));
    expect(onUnlocked).not.toHaveBeenCalled();
  });
});
