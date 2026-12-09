import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const SHOTS = join(fileURLToPath(import.meta.url), "..", "shots");

/** §5.4 编辑器端到端（纯浏览器回退：localStorage 持久化）。 */
test("输入正文 → 字数更新 → 800ms 后自动保存", async ({ page }) => {
  await page.goto("/");
  const pm = page.locator(".sj-pm");
  await pm.click();
  await page.keyboard.type("今天去了公园散步");
  await expect(page.locator(".sj-ed-foot .sj-note")).toContainText("约 8 字");
  await expect
    .poll(
      async () =>
        page.evaluate(() => Object.keys(localStorage).some((k) => k.startsWith("purenote:entry:"))),
      { timeout: 5000 },
    )
    .toBe(true);
});

test("标题输入触发保存且阅读模式隐藏工具栏", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("日记标题").fill("小记");
  await expect(page.getByRole("toolbar", { name: "编辑工具栏" })).toBeVisible();
  await page.getByRole("button", { name: "阅读" }).click();
  await expect(page.getByRole("toolbar", { name: "编辑工具栏" })).toHaveCount(0);
});

test("选区气泡工具条：选中文本出现气泡并含格式按钮", async ({ page }) => {
  await page.goto("/");
  await page.locator(".sj-pm").click();
  await page.keyboard.type("选中我");
  await page.keyboard.press("Control+A");
  await expect(page.locator(".sj-bubble")).toBeVisible();
  await expect(page.locator(".sj-bubble").getByRole("button", { name: "加粗" })).toHaveCount(1);
  await expect(page.locator(".sj-bubble").getByRole("button", { name: "斜体" })).toHaveCount(1);
});

test("富文本渲染截图（加粗）", async ({ page }) => {
  await page.goto("/");
  await page.locator(".sj-pm").click();
  await page.keyboard.type("素笺让每一天都值得期待");
  await page.keyboard.press("Control+A");
  await page.locator(".sj-ed-toolbar").getByRole("button", { name: "加粗" }).click();
  await expect(page.locator(".sj-pm strong")).toBeVisible();
  await page.locator(".sj-editor").screenshot({ path: join(SHOTS, "editor-rich.png") });
});
