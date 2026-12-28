import { test, expect } from "@playwright/test";

test.describe("手势降级与多尺寸响应式", () => {
  test("摄像头权限被拒绝时优雅降级：不报错、不留残缺面板，按钮互动照常可用", async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "mediaDevices", {
        configurable: true,
        value: {
          getUserMedia: () => Promise.reject(new DOMException("Permission denied", "NotAllowedError")),
        },
      });
    });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));

    await page.goto("/", { waitUntil: "networkidle" });
    await page.waitForFunction(() => window.__nyeReady === true, null, { timeout: 30000 });
    await page.click("#btn-enter");
    await page.waitForFunction(() => window.__nye.getState().phase === "live");

    await page.click("#btn-gesture");
    await page.waitForFunction(() => !document.getElementById("toast").hidden && /摄像头/.test(document.getElementById("toast").textContent), null, { timeout: 15000 });
    expect(await page.evaluate(() => window.__nye.getState().gestureActive)).toBe(false);
    await expect(page.locator("#btn-gesture")).toHaveAttribute("aria-pressed", "false");
    await expect(page.locator("#gesture-panel")).toBeHidden();
    await expect(page.locator("#gesture-pill")).toBeHidden();

    // 降级后基础放灯依然正常
    const before = await page.evaluate(() => window.__nye.getState().activeHeroLanterns);
    await page.click("#btn-release");
    await page.waitForTimeout(250);
    expect(await page.evaluate(() => window.__nye.getState().activeHeroLanterns)).toBeGreaterThan(before);
    expect(errors).toEqual([]);
  });

  for (const [label, width, height, mobile] of [
    ["手机竖屏", 390, 844, true],
    ["手机横屏", 844, 390, true],
    ["平板竖屏", 768, 1024, false],
    ["笔记本", 1280, 720, false],
  ]) {
    test(`${label} (${width}×${height})：首屏按钮不出屏，HUD 与零点祝福无重叠且操作按钮在屏内`, async ({ browser }) => {
      const context = await browser.newContext({ viewport: { width, height }, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1 });
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));

      await page.goto("http://127.0.0.1:5188/", { waitUntil: "networkidle" });
      await page.waitForFunction(() => window.__nyeReady === true, null, { timeout: 30000 });
      await page.waitForTimeout(800);

      // 首屏两个进入按钮均完整位于视口内
      for (const sel of ["#btn-enter", "#btn-enter-gesture"]) {
        const box = await page.locator(sel).boundingBox();
        expect(box, `${sel} 应有位置`).toBeTruthy();
        expect(box.y, `${sel} 顶部不应出屏`).toBeGreaterThanOrEqual(0);
        expect(box.y + box.height, `${sel} 底部不应超出 ${height}`).toBeLessThanOrEqual(height + 1);
        expect(box.x).toBeGreaterThanOrEqual(-1);
        expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
      }

      await page.click("#btn-enter");
      await page.waitForFunction(() => window.__nye.getState().phase === "live");
      await page.waitForTimeout(400);

      const hudHit = await page.evaluate(() => {
        const ids = ["hud-brand", "hud-tools", "hud-dock"];
        const bs = ids.map((id) => document.getElementById(id).getBoundingClientRect());
        const out = [];
        for (let i = 0; i < bs.length; i++) for (let j = i + 1; j < bs.length; j++) {
          const a = bs[i], b = bs[j];
          if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) out.push(`${i}-${j}`);
        }
        return out;
      });
      expect(hudHit).toEqual([]);

      await page.evaluate(() => window.__nye.actions.celebrateNow());
      await page.waitForFunction(() => window.__nye.getState().phase === "midnight");
      await page.waitForTimeout(500);

      const finaleCheck = await page.evaluate(({ vw, vh }) => {
        const els = [".finale__title", ".finale__blessing", "#finale-actions"].map((s) => document.querySelector(s).getBoundingClientRect());
        const overlaps = [];
        for (let i = 0; i < els.length; i++) for (let j = i + 1; j < els.length; j++) {
          const a = els[i], b = els[j];
          if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) overlaps.push(`${i}-${j}`);
        }
        const actionBox = document.getElementById("finale-actions").getBoundingClientRect();
        return { overlaps, actionInView: actionBox.top >= 0 && actionBox.bottom <= vh + 1 && actionBox.left >= -1 && actionBox.right <= vw + 1 };
      }, { vw: width, vh: height });
      expect(finaleCheck.overlaps).toEqual([]);
      expect(finaleCheck.actionInView).toBe(true);
      expect(errors).toEqual([]);
      await context.close();
    });
  }
});
