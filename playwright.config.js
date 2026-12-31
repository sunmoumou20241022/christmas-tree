// @ts-check
const { defineConfig, devices } = require("@playwright/test");

const PORT = 5188;
const BASE_URL = `http://127.0.0.1:${PORT}/`;

module.exports = defineConfig({
  testDir: "./tests/e2e",
  timeout: 60000,
  expect: { timeout: 10000 },
  retries: process.env.CI ? 1 : 0,
  fullyParallel: false,
  workers: 1,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  outputDir: "test-results",
  use: {
    baseURL: BASE_URL,
    viewport: { width: 1440, height: 900 },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    launchOptions: {
      args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
    },
  },
  projects: [
    {
      name: "chromium",
      // channel: "chromium" 用完整 Chromium 的新无头模式，不依赖单独的 headless shell 包
      // （CI 里 npx playwright install chromium 同样会装好它）
      use: { ...devices["Desktop Chrome"], channel: "chromium", viewport: { width: 1440, height: 900 } },
    },
  ],
  webServer: {
    command: "node server.js",
    env: { PORT: String(PORT), HOST: "127.0.0.1" },
    url: BASE_URL,
    reuseExistingServer: false,
    timeout: 30000,
  },
});
