// PWA E2E：Service Worker 离线完整可用（shell + 默认相册清单与照片）+ Web App Manifest 可访问。
// 与 smoke.spec.js 共用同一个 webServer（5188）与 chromium project。
const { test, expect } = require("@playwright/test");

/** 等待 SW ready 并确保页面被 controller 接管（首次加载可能需 reload 一次） */
async function ensureControlled(page, timeout = 25000) {
  await page.evaluate(async (ms) => {
    if (!("serviceWorker" in navigator)) throw new Error("当前浏览器不支持 serviceWorker");
    await Promise.race([
      navigator.serviceWorker.ready,
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error(`等待 navigator.serviceWorker.ready 超时（${ms}ms）`)), ms)
      ),
    ]);
  }, timeout);

  if (!(await page.evaluate(() => !!navigator.serviceWorker.controller))) {
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout });
  }
}

test.describe("PWA：离线可用与清单", () => {
  test("用例 1：SW 接管后断网刷新仍能打开页面，且离线可读取默认相册清单与照片", async ({ page, context }) => {
    test.setTimeout(45000);
    await page.goto("/", { waitUntil: "domcontentloaded" });

    // 预缓存包含应用外壳与 photos.json（公开仓库默认 0 张私人照片），ready 超时放宽到 25s
    await ensureControlled(page, 25000);
    expect(await page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);

    try {
      await context.setOffline(true);
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(page.locator("#start-demo")).toBeVisible({ timeout: 15000 });

      // 离线时默认相册清单必须可用
      const manifest = await page.evaluate(async () => {
        const res = await fetch("./photos/photos.json");
        if (!res.ok) return { ok: false, status: res.status };
        const json = await res.json();
        return { ok: true, count: Array.isArray(json.photos) ? json.photos.length : 0, first: json.photos && json.photos[0] && json.photos[0].url };
      });
      expect(manifest.ok, `离线 fetch photos.json 失败（status=${manifest.status}）`).toBe(true);
      expect(manifest.count).toBeGreaterThanOrEqual(0);

      // 若清单声明了默认照片（私有部署可自配），离线时也应命中预缓存
      if (manifest.first) {
        const photo = await page.evaluate(async (url) => {
          const res = await fetch("./" + String(url).replace(/^\.?\//, ""));
          return { ok: res.ok, status: res.status, type: res.headers.get("content-type") || "" };
        }, manifest.first);
        expect(photo.ok, `离线 fetch 照片失败（status=${photo.status}）`).toBe(true);
        expect(photo.type.toLowerCase()).toContain("image");
      }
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

  test("用例 3：xmas 缓存中已预缓存 photos.json 与全部默认照片（响应为图片类型）", async ({ page }) => {
    test.setTimeout(45000);
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await ensureControlled(page, 25000);

    const report = await page.evaluate(async () => {
      const keys = await caches.keys();
      const cacheName = keys.find((k) => /^xmas-v\d+$/.test(k));
      if (!cacheName) return { cacheName: null, keys };
      const cache = await caches.open(cacheName);
      const reqs = await cache.keys();
      const urls = reqs.map((r) => new URL(r.url).pathname);
      const manifestRes = await cache.match(new URL("./photos/photos.json", location.href).href);
      let manifest = null;
      if (manifestRes) manifest = await manifestRes.json();
      const photos = (manifest && manifest.photos) || [];
      const missing = [];
      const badType = [];
      for (const p of photos) {
        const rel = String(p.url || "").replace(/^\.\//, "");
        const hit = await cache.match(new URL("./" + rel, location.href).href);
        if (!hit) {
          missing.push(rel);
          continue;
        }
        const type = (hit.headers.get("content-type") || "").toLowerCase();
        if (!type.startsWith("image/")) badType.push(`${rel}: ${type || "(空)"}`);
      }
      return {
        cacheName,
        hasManifest: !!manifestRes,
        total: photos.length,
        missing,
        badType,
        hasQrcode: urls.some((u) => u.endsWith("/vendor/qrcode/qrcode.js")),
        hasWasmOrTask: urls.some((u) => /\.(?:wasm|task)$/i.test(u)),
      };
    });

    expect(report.cacheName, `未找到 xmas-vN 缓存，现有: ${JSON.stringify(report.keys || [])}`).toBeTruthy();
    expect(report.cacheName).not.toBe("xmas-v1");
    expect(report.hasManifest, "缓存中缺少 photos/photos.json").toBe(true);
    expect(report.total).toBeGreaterThanOrEqual(0);
    expect(report.missing, `缓存中缺少默认照片: ${report.missing.join(", ")}`).toEqual([]);
    expect(report.badType, `缓存照片 content-type 非图片: ${report.badType.join(", ")}`).toEqual([]);
    expect(report.hasQrcode, "缓存中缺少 vendor/qrcode/qrcode.js").toBe(true);
    expect(report.hasWasmOrTask, "缓存中不应出现 wasm / task").toBe(false);
  });
});
