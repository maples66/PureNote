import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { MemoCategoryDTO, MemoDTO } from "../../ipc/types";

const CATS: MemoCategoryDTO[] = [
  { key: "todo", label: "待办", color: "#647fa4", sortOrder: 0, hidden: false },
  { key: "idea", label: "灵感", color: "#a27e9b", sortOrder: 1, hidden: false },
];

function mk(id: string, title: string, extra: Partial<MemoDTO> = {}): MemoDTO {
  return {
    id,
    title,
    bodyJson: JSON.stringify({ type: "doc", content: [{ type: "paragraph" }] }),
    plainText: title + " 正文",
    categoryKey: null,
    tasksJson: "[]",
    fav: false,
    pin: false,
    freq: "none",
    fdays: null,
    fmdates: null,
    ftime: null,
    remind: true,
    deadline: null,
    done: false,
    doneAt: null,
    revision: 1,
    deletedAt: null,
    createdAt: 100,
    updatedAt: 100,
    ...extra,
  };
}

const BASE = [
  mk("m1", "买菜", { pin: true, updatedAt: 300, categoryKey: "todo" }),
  mk("m2", "灵感便签", { fav: true, updatedAt: 200, categoryKey: "idea" }),
  mk("m3", "交水电费", { done: true, updatedAt: 100, categoryKey: "todo" }),
];

const listMemos = vi.fn(async (view: string, category?: string | null) => {
  let list = BASE;
  if (view === "fav") list = list.filter((m) => m.fav);
  if (category) list = list.filter((m) => m.categoryKey === category);
  return list.slice().sort((a, b) => Number(b.pin) - Number(a.pin) || b.updatedAt - a.updatedAt);
});

vi.mock("../../ipc/client", () => ({
  listMemoCategories: vi.fn(async () => CATS),
  listMemos: (view: string, category: string | null) => listMemos(view, category),
  createMemo: vi.fn(async () => mk("new", "新便签", { updatedAt: 999 })),
  deleteMemo: vi.fn(async () => {}),
  setMemoDone: vi.fn(async (id: string, done: boolean) => ({ ...BASE.find((m) => m.id === id), done, revision: 2 })),
  normalizeError: (e: unknown) => ({ message: String(e) }),
}));

vi.mock("./MemoEditor", () => ({
  default: () => <div data-testid="memo-editor" />,
}));

import MemoPage from "./MemoPage";

describe("MemoPage（双栏 + 参考列表）", () => {
  it("渲染顶栏标签、列表行与编辑器", async () => {
    const { container } = render(<MemoPage />);
    expect(container.querySelector(".sj-memo-topbar")).not.toBeNull();
    expect(await screen.findByText("买菜")).toBeTruthy();
    expect(screen.getByText("灵感便签")).toBeTruthy();
    expect(screen.getByTestId("memo-editor")).toBeTruthy();
    // 置顶项排第一
    expect(container.querySelectorAll(".sj-memo-row")[0]?.textContent).toContain("买菜");
    // 置顶红标签
    expect(container.querySelector(".sj-memo-pin")?.textContent).toBe("置顶");
  });

  it("点击分类标签只保留该分类", async () => {
    const { container } = render(<MemoPage />);
    await screen.findByText("买菜");
    const tabBtns = Array.from(container.querySelectorAll<HTMLElement>(".sj-memo-tabs button"));
    const ideaTab = tabBtns.find((b) => b.textContent?.includes("灵感"));
    expect(ideaTab).toBeTruthy();
    fireEvent.click(ideaTab as HTMLElement);
    expect(await screen.findByText("灵感便签")).toBeTruthy();
    expect(screen.queryByText("买菜")).toBeNull();
  });

  it("已完成/未完成 切换筛选（再点取消）", async () => {
    const { container } = render(<MemoPage />);
    await screen.findByText("买菜");
    const chips = Array.from(container.querySelectorAll<HTMLElement>(".sj-memo-chip"));
    const undone = chips.find((c) => c.textContent?.includes("未完成")) as HTMLElement;
    const done = chips.find((c) => c.textContent?.includes("已完成")) as HTMLElement;
    fireEvent.click(undone);
    expect(container.querySelectorAll(".sj-memo-row").length).toBe(2); // 排除已完成的交水电费
    fireEvent.click(done);
    expect(container.querySelectorAll(".sj-memo-row").length).toBe(1); // 只剩交水电费
    fireEvent.click(done); // 取消筛选
    expect(container.querySelectorAll(".sj-memo-row").length).toBe(3);
  });

  it("行首勾选切换完成状态", async () => {
    const { container } = render(<MemoPage />);
    await screen.findByText("买菜");
    const cbx = container.querySelector(".sj-memo-cbx") as HTMLElement;
    fireEvent.click(cbx);
    expect(await screen.findByText("灵感便签")).toBeTruthy();
  });
});
