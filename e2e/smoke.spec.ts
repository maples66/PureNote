import { expect, test } from "@playwright/test";

/** 冒烟 e2e（纯前端壳，系统 Edge）。M1 §5.2 已替换占位面板为真实页面骨架。 */
test("首屏进入编辑器（首页即编辑器原则）", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByLabel("日记标题")).toBeVisible();
  await expect(page.locator(".sj-pm")).toBeVisible();
});

test("切换到设置（独占窗口）并可返回", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "设置" }).first().click();
  // 设置以独占窗口呈现，顶部有“设置”标题与“返回”按钮，侧栏不再显示
  await expect(page.locator(".sj-settings-full")).toBeVisible();
  await expect(page.getByRole("button", { name: "返回" })).toBeVisible();
  await expect(page.getByText("界面外观")).toBeVisible();
  // 返回后回到编辑器
  await page.getByRole("button", { name: "返回" }).click();
  await expect(page.getByLabel("日记标题")).toBeVisible();
});
