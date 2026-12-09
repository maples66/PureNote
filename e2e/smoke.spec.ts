import { expect, test } from "@playwright/test";

/** 冒烟 e2e（纯前端壳，系统 Edge）。M1 §5.2 已替换占位面板为真实页面骨架。 */
test("首屏进入编辑器（首页即编辑器原则）", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByLabel("日记标题")).toBeVisible();
  await expect(page.locator(".sj-pm")).toBeVisible();
});

test("切换到设置视图并切深色", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "设置" }).first().click();
  await expect(page.locator(".sj-topbar strong")).toHaveText("设置");
  await page.getByRole("button", { name: "切换到深色" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
});
