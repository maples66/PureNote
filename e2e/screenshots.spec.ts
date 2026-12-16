import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

/** 生成四档断点真实截图，作为 §5.2「四档截图检查」证据。输出到 e2e/shots/。 */
const OUT = join(fileURLToPath(import.meta.url), "..", "shots");
mkdirSync(OUT, { recursive: true });

const WIDTHS = [360, 768, 1024, 1440];

test.describe("四档截图", () => {
  for (const w of WIDTHS) {
    test(`编辑器 @ ${w}px`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: 900 });
      await page.goto("/");
      await expect(page.locator(".sj-ed-title")).toBeVisible();
      await page.screenshot({ path: join(OUT, `editor-${w}.png`), fullPage: false });
    });

    test(`设置 @ ${w}px`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: 900 });
      await page.goto("/");
      await page.getByRole("button", { name: "设置" }).first().click();
      await expect(page.getByLabel("主题").first()).toBeVisible();
      await page.screenshot({ path: join(OUT, `settings-${w}.png`), fullPage: false });
    });
  }
});
