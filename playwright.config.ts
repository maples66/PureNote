import { defineConfig, devices } from "@playwright/test";

/**
 * Playwright e2e。
 *
 * 说明：Tauri 桌面窗口内的 e2e 需要 `tauri-driver` + WebKitWebDriver，属 M5 平台能力，
 * 不在底座阶段。这里以 Vite 预览（纯前端壳）为被测对象，验证页面骨架可达；
 * 原生能力用 Playwright 的 Chromium + `npm run dev` 端口 1420。
 */
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: "http://localhost:1420",
    trace: "on-first-retry",
  },
  projects: [
    {
      name: "chromium",
      // 本机使用系统 Edge（免下载 Chromium，适配受限网络）。
      use: { ...devices["Desktop Chrome"], channel: "msedge" },
    },
  ],
  webServer: {
    command: "npm run dev",
    url: "http://localhost:1420",
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
