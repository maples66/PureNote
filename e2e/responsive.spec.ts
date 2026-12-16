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

test.describe("L2 全站内容列宽度", () => {
  test("1440 下五个视图内容列宽度合理（编辑页保留阅读列宽）", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await page.locator(".sj-page").first().waitFor();
    const navs = ["时光轴", "日历", "搜索", "写日记"];
    for (const name of navs) {
      await page.getByRole("complementary", { name: "主导航" }).getByLabel(name).click();
      if (name === "写日记") {
        // 首页是无边框写作画布：标题/正文阅读列约 780px，音频卡可占满内容区。
        const title = page.locator(".sj-ed-title").first();
        await title.waitFor({ state: "visible" });
        const width = await title.evaluate((el) => el.getBoundingClientRect().width);
        // 下限容忍内容区滚动条宽度（~8px）造成的临界差异。
        expect(width).toBeGreaterThanOrEqual(620);
        expect(width).toBeLessThanOrEqual(800);
      } else {
        const box = page.locator(".sj-page").first();
        await box.waitFor({ state: "visible" });
        const m = await box.evaluate((el) => {
          const content = el.closest(".sj-content");
          const b = el.getBoundingClientRect();
          const c = content.getBoundingClientRect();
          return {
            width: b.width,
            leftGap: b.left - c.left,
            rightGap: c.right - (b.left + b.width),
          };
        });
        expect(m.width).toBeGreaterThanOrEqual(640);
        expect(Math.abs(m.leftGap - m.rightGap)).toBeLessThanOrEqual(2);
      }
    }
  });
});

test.describe("§5.2 200% 字体缩放不裁切", () => {
  test("桌面 200% 缩放仍无横向溢出", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await page.evaluate(() => {
      document.body.style.zoom = "2";
    });
    await noHorizontalOverflow(page);
    await expect(page.locator(".sj-editor")).toBeVisible();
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
    const trigger = page.getByRole("button", { name: "切换分类" });
    await trigger.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menu")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);
  });
});
