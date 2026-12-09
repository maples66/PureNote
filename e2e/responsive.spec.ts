import { expect, test } from "@playwright/test";

const WIDTHS = [
  { w: 360, h: 800, mobile: true },
  { w: 768, h: 900, mobile: false },
  { w: 1024, h: 800, mobile: false },
  { w: 1440, h: 900, mobile: false },
] as const;

async function noHorizontalOverflow(page: import("@playwright/test").Page) {
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth + 1);
}

test.describe("§5.2 四档断点响应式", () => {
  for (const { w, h, mobile } of WIDTHS) {
    test(`${w}px 布局正确`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: h });
      await page.goto("/");
      if (mobile) {
        await expect(page.locator(".sj-sidebar")).toBeHidden();
        await expect(page.locator(".sj-bottom-nav")).toBeVisible();
      } else {
        await expect(page.locator(".sj-sidebar")).toBeVisible();
        await expect(page.locator(".sj-bottom-nav")).toBeHidden();
      }
      await noHorizontalOverflow(page);
    });
  }
});

test.describe("§5.2 200% 字体缩放不裁切", () => {
  test("桌面 200% 缩放仍无横向溢出", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await page.evaluate(() => {
      document.body.style.zoom = "2";
    });
    await noHorizontalOverflow(page);
    await expect(page.locator(".sj-ed-body")).toBeVisible();
  });
});

test.describe("§5.2 键盘导航与 Esc 关闭", () => {
  test("Tab 可达导航按钮", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await page.locator("body").focus();
    await page.keyboard.press("Tab");
    const tag = await page.evaluate(() => document.activeElement?.tagName);
    expect(tag).toBe("BUTTON");
  });

  test("Popover 可键盘打开且 Esc 关闭", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    const trigger = page.getByRole("button", { name: "选择分类" });
    await trigger.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menu")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);
  });
});
