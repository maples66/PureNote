import { expect, test } from "@playwright/test";

/** 备忘录板块 e2e（浏览器演示数据，双栏 + 参考列表）。 */
test("进入备忘录：顶栏标签、列表行与编辑器", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "备忘录" }).first().click();
  await expect(page.locator(".sj-memo-topbar")).toBeVisible();
  await expect(page.getByText("买菜清单")).toBeVisible();
  await expect(page.locator(".sj-memo-edit")).toBeVisible();
  // 置顶行带红色“置顶”标签
  await expect(page.locator(".sj-memo-pin").first()).toHaveText("置顶");
});

test("收藏标签只列出收藏便签", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "备忘录" }).first().click();
  await expect(page.getByText("买菜清单")).toBeVisible();
  await page.locator(".sj-memo-tabs button", { hasText: "收藏" }).click();
  await expect(page.getByText("产品灵感")).toBeVisible();
  await expect(page.getByText("买菜清单")).toHaveCount(0);
});

test("行首勾选切换完成状态", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "备忘录" }).first().click();
  await expect(page.getByText("临时便签")).toBeVisible();
  const row = page.locator(".sj-memo-row", { hasText: "临时便签" });
  const before = await row.locator(".sj-memo-cbx").getAttribute("class");
  await row.locator(".sj-memo-cbx").click();
  await expect(row.locator(".sj-memo-cbx")).not.toHaveClass(before ?? "zzz");
});

test("新建便签打开标题与正文", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "备忘录" }).first().click();
  await expect(page.getByText("买菜清单")).toBeVisible();
  await page.getByRole("button", { name: "新建便签" }).click();
  await expect(page.getByPlaceholder("标题")).toBeVisible();
  await expect(page.locator(".sj-memo-body .ProseMirror")).toBeVisible();
});
