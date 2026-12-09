import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import Button from "./Button";
import IconButton from "./IconButton";
import Toggle from "./Toggle";
import Chip from "./Chip";
import TextInput from "./TextInput";
import EmptyState from "./EmptyState";
import Sheet from "./Sheet";
import Dialog from "./Dialog";
import { ToastProvider, useToast } from "./Toast";

describe("Button", () => {
  it("应用变体类名并在 loading 时禁用", () => {
    const { getByRole } = render(
      <Button variant="primary" loading>
        保存
      </Button>,
    );
    const btn = getByRole("button", { name: "保存" });
    expect(btn.className).toContain("sj-btn--primary");
    expect(btn.hasAttribute("disabled")).toBe(true);
  });

  it("点击触发 onClick", () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>确定</Button>);
    fireEvent.click(screen.getByRole("button", { name: "确定" }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});

describe("IconButton", () => {
  it("暴露可访问名称（aria-label + title）", () => {
    render(<IconButton icon="search" label="搜索" />);
    const btn = screen.getByRole("button", { name: "搜索" });
    expect(btn.getAttribute("title")).toBe("搜索");
  });
});

describe("Toggle", () => {
  it("role=switch 且点击回调取反", () => {
    const onChange = vi.fn();
    render(<Toggle checked={false} onChange={onChange} label="纸张质感" />);
    const sw = screen.getByRole("switch", { name: "纸张质感" });
    expect(sw.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(sw);
    expect(onChange).toHaveBeenCalledWith(true);
  });
});

describe("Chip", () => {
  it("active 时 aria-pressed=true", () => {
    render(<Chip active>生活</Chip>);
    expect(screen.getByRole("button", { name: "生活" }).getAttribute("aria-pressed")).toBe("true");
  });
});

describe("TextInput", () => {
  it("label 关联输入框并显示错误", () => {
    render(<TextInput label="标题" error="不能为空" />);
    const input = screen.getByLabelText("标题");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByRole("alert").textContent).toBe("不能为空");
  });
});

describe("EmptyState", () => {
  it("渲染标题与描述", () => {
    render(<EmptyState icon="book-open" title="还没有日记" description="去写第一篇" />);
    expect(screen.getByText("还没有日记")).toBeTruthy();
    expect(screen.getByText("去写第一篇")).toBeTruthy();
  });
});

describe("Sheet（portal 到 body）", () => {
  it("open 时渲染 dialog 与关闭按钮", () => {
    const onClose = vi.fn();
    render(
      <Sheet open onClose={onClose} title="插入">
        <p>内容</p>
      </Sheet>,
    );
    const dialog = screen.getByRole("dialog");
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    fireEvent.click(screen.getByLabelText("关闭"));
    expect(onClose).toHaveBeenCalled();
  });

  it("关闭时不渲染", () => {
    render(
      <Sheet open={false} onClose={() => {}} title="插入">
        <p>x</p>
      </Sheet>,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("Dialog", () => {
  it("渲染标题与底部操作", () => {
    const onConfirm = vi.fn();
    render(
      <Dialog
        open
        onClose={() => {}}
        title="清空所有数据？"
        footer={<Button onClick={onConfirm}>仍然清空</Button>}
      />,
    );
    expect(screen.getByRole("heading", { name: "清空所有数据？" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "仍然清空" }));
    expect(onConfirm).toHaveBeenCalled();
  });
});

describe("Toast", () => {
  function Trigger() {
    const push = useToast();
    return <button onClick={() => push("已保存")}>触发</button>;
  }
  it("push 后显示提示文案", () => {
    render(
      <ToastProvider>
        <Trigger />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "触发" }));
    expect(screen.getByText("已保存")).toBeTruthy();
  });
});
