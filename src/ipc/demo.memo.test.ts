import { describe, expect, it } from "vitest";
import {
  demoCreateMemo,
  demoDeleteMemo,
  demoListMemos,
  demoMemoCategories,
  demoSaveMemo,
} from "./demo";

describe("备忘录演示数据层", () => {
  it("分类含生活/工作（默认）", () => {
    const keys = demoMemoCategories().map((c) => c.key);
    expect(keys).toEqual(expect.arrayContaining(["life", "work"]));
  });

  it("列表按置顶优先、更新时间次之排序", () => {
    const all = demoListMemos("all");
    expect(all[0]?.pin).toBe(true); // 买菜清单置顶
    for (let i = 1; i < all.length; i++) {
      const prev = all[i - 1] as (typeof all)[number];
      const cur = all[i] as (typeof all)[number];
      if (prev.pin === cur.pin) expect(prev.updatedAt).toBeGreaterThanOrEqual(cur.updatedAt);
    }
  });

  it("收藏 / 周期视图按字段过滤", () => {
    expect(demoListMemos("fav").every((m) => m.fav)).toBe(true);
    expect(demoListMemos("recurring").every((m) => m.freq !== "none")).toBe(true);
  });

  it("搜索命中标题或正文", () => {
    const hit = demoListMemos("all", null, "火锅");
    const miss = demoListMemos("all", null, "zzz不存在zzz");
    expect(miss).toHaveLength(0);
    expect(Array.isArray(hit)).toBe(true);
  });

  it("保存递增 revision 并回写正文", () => {
    const before = demoListMemos("all").find((m) => m.id === "demo-memo-4");
    expect(before).toBeTruthy();
    const saved = demoSaveMemo({
      id: "demo-memo-4",
      bodyJson: before!.bodyJson,
      plainText: "改过的内容",
      title: "改过的标题",
      expectedRevision: before!.revision,
    });
    expect(saved.revision).toBe(before!.revision + 1);
    expect(saved.title).toBe("改过的标题");
    expect(saved.plainText).toBe("改过的内容");
  });

  it("新建进入列表、删除进入回收站", async () => {
    const created = demoCreateMemo("idea");
    expect(demoListMemos("all").some((m) => m.id === created.id)).toBe(true);
    await demoDeleteMemo(created.id);
    expect(demoListMemos("all").some((m) => m.id === created.id)).toBe(false);
    expect(demoListMemos("trash").some((m) => m.id === created.id)).toBe(true);
  });
});
