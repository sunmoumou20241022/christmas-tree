import { test, expect } from "@playwright/test";

test.describe("PWA：缓存命名空间与离线回退", () => {
  test("Service Worker 使用 nye- 缓存空间并预缓存应用外壳，断网后刷新仍可完整进入 3D 场景", async ({ page, context }) => {
    await page.goto("/", { waitUntil: "networkidle" });
    await page.waitForFunction(() => window.__nyeReady === true, null, { timeout: 30000 });

    const swReady = await page.evaluate(async () => {
      if (!("serviceWorker" in navigator)) return false;
      await navigator.serviceWorker.ready;
      return true;
    });
    expect(swReady).toBe(true);

    // 刷新一次使当前页面受 SW 控制
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForFunction(() => window.__nyeReady === true, null, { timeout: 30000 });
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), null, { timeout: 15000 });

    const cacheInfo = await page.evaluate(async () => {
      const keys = await caches.keys();
      const nyeKey = keys.find((k) => k.startsWith("nye-") && !k.endsWith("-runtime"));
      if (!nyeKey) return { keys, count: 0 };
      const cache = await caches.open(nyeKey);
      const reqs = await cache.keys();
      const hasIndex = reqs.some((r) => r.url.endsWith("/index.html"));
      return { keys, count: reqs.length, hasIndex };
    });
    expect(cacheInfo.keys.some((k) => k.startsWith("nye-"))).toBe(true);
    expect(cacheInfo.hasIndex).toBe(true);
    expect(cacheInfo.count).toBeGreaterThan(15);

    // 断网重载：SW 导航回退 + 预缓存模块支撑 3D 场景完整启动
    await context.setOffline(true);
    try {
      await page.reload({ waitUntil: "domcontentloaded", timeout: 30000 });
      await page.waitForFunction(() => window.__nyeReady === true, null, { timeout: 30000 });
      await expect(page.locator("#intro-title")).toHaveText("2027");
      await expect(page.locator("#btn-enter")).toBeVisible();
    } finally {
      await context.setOffline(false);
    }
  });
});
