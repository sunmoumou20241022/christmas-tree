// PWA E2E：Service Worker 离线回退 + Web App Manifest 可访问。
// 与 smoke.spec.js 共用同一个 webServer（5188）与 chromium project。
const { test, expect } = require("@playwright/test");

test.describe("PWA：离线可用与清单", () => {
  test("用例 1：Service Worker 接管后断网刷新仍能打开缓存的页面 shell", async ({ page, context }) => {
    await page.goto("/", { waitUntil: "domcontentloaded" });

    // 等待 SW 安装并激活（最多 15s）
    await page.evaluate(async () => {
      if (!("serviceWorker" in navigator)) throw new Error("当前浏览器不支持 serviceWorker");
      await Promise.race([
        navigator.serviceWorker.ready,
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error("等待 navigator.serviceWorker.ready 超时（15s）")), 15000)
        ),
      ]);
    });

    // 首次加载时页面可能还没被 SW 接管；reload 一次直到 controller 出现
    if (!(await page.evaluate(() => !!navigator.serviceWorker.controller))) {
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 15000 });
    }
    expect(await page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);

    // 断网后刷新：导航请求应由 SW 回退到缓存的 index.html
    try {
      await context.setOffline(true);
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(page.locator("#start-demo")).toBeVisible({ timeout: 15000 });
    } finally {
      // 恢复在线，避免影响后续用例
      await context.setOffline(false);
    }
  });

  test("用例 2：/manifest.webmanifest 可访问且是含 name 与 icons 的 JSON", async ({ request }) => {
    const res = await request.get("/manifest.webmanifest");
    expect(res.status()).toBe(200);
    const json = await res.json();
    expect(typeof json.name).toBe("string");
    expect(json.name.length).toBeGreaterThan(0);
    expect(Array.isArray(json.icons)).toBe(true);
    expect(json.icons.length).toBeGreaterThan(0);
  });
});
