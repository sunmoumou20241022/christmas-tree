import { test, expect } from "@playwright/test";

test.describe("江畔跨年：10 秒倒数、零点仪式与海报", () => {
  test("手动预演 10 秒倒数完整走到零点：祝福层无重叠，海报 1080×1440 生成，可返回观赏", async ({ page }) => {
    test.setTimeout(90000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));

    await page.goto("/", { waitUntil: "networkidle" });
    await page.waitForFunction(() => window.__nyeReady === true, null, { timeout: 30000 });
    await page.click("#btn-enter");
    await page.waitForFunction(() => window.__nye.getState().phase === "live");

    await page.click("#btn-countdown");
    await page.waitForFunction(() => window.__nye.getState().phase === "countdown");
    await expect(page.locator("#countdown-layer")).toBeVisible();
    await expect(page.locator("#hud-dock")).toBeHidden();
    await expect(page.locator("#cd-sub")).toContainText("愿新岁");

    // 收集倒数数字样本，验证确实在倒数
    const seen = new Set();
    for (let i = 0; i < 5; i++) {
      seen.add(await page.locator("#cd-num").textContent());
      await page.waitForTimeout(650);
    }
    expect(seen.size).toBeGreaterThanOrEqual(2);

    // 等满 10 秒进入零点祝福
    await page.waitForFunction(() => window.__nye.getState().phase === "midnight", null, { timeout: 20000 });
    await expect(page.locator("#countdown-layer")).toBeHidden();
    await expect(page.locator("#finale")).toBeVisible();
    await expect(page.locator("#hud-brand")).toBeHidden();
    await expect(page.locator("#hud-tools")).toBeHidden();
    await expect(page.locator("#hud-dock")).toBeHidden();
    await expect(page.locator(".finale__title")).toContainText("新年快乐");

    // 祝福文字与按钮零重叠
    const finaleOverlap = await page.evaluate(() => {
      const sels = [".finale__title", ".finale__blessing", "#finale-actions"];
      const boxes = sels.map((s) => document.querySelector(s).getBoundingClientRect());
      const pairs = [];
      for (let i = 0; i < boxes.length; i++) {
        for (let j = i + 1; j < boxes.length; j++) {
          const a = boxes[i], b = boxes[j];
          if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) pairs.push(`${sels[i]}&${sels[j]}`);
        }
      }
      return pairs;
    });
    expect(finaleOverlap).toEqual([]);

    // 生成新年海报并打开预览弹窗
    // 零点祝福页直接重播烟花盛典按钮可用且不离开祝福页
    await page.click("#btn-show-again");
    await expect(page.locator("#finale")).toBeVisible();
    await page.waitForFunction(() => window.__nye.getState().phase === "midnight");
    await page.waitForTimeout(500);

    await page.click("#btn-save-poster");
    await page.waitForFunction(() => window.__nye.getState().posterModalOpen === true, null, { timeout: 20000 });
    await expect(page.locator("#poster-modal")).toBeVisible();
    await expect.poll(() => page.locator("#poster-img").evaluate((img) => img.naturalWidth)).toBe(1080);
    expect(await page.locator("#poster-img").evaluate((img) => img.naturalHeight)).toBe(1440);
    const dlHref = await page.locator("#btn-poster-download").getAttribute("href");
    expect(dlHref).toMatch(/^data:image\/png;base64,/);
    expect(await page.locator("#btn-poster-download").getAttribute("download")).toMatch(/\.png$/);

    await page.keyboard.press("Escape");
    await expect(page.locator("#poster-modal")).toBeHidden();

    // 返回观赏主界面恢复 HUD
    await page.click("#btn-more-fireworks");
    await page.waitForFunction(() => window.__nye.getState().phase === "live");
    await expect(page.locator("#hud-dock")).toBeVisible();
    await expect(page.locator("#finale")).toBeHidden();
    expect(errors).toEqual([]);
  });

  test("真实目标时间模式：进入观赏后剩余 <=10 秒自动触发全屏倒数并跨零点", async ({ page }) => {
    test.setTimeout(60000);
    await page.goto("/", { waitUntil: "networkidle" });
    await page.waitForFunction(() => window.__nyeReady === true, null, { timeout: 30000 });
    await page.click("#btn-enter");
    await page.waitForFunction(() => window.__nye.getState().phase === "live");

    // 设定 11.2 秒后为目标零点，约 1.2 秒后自动进入倒数（全程无需再点击倒数按钮）
    await page.evaluate(() => window.__nye.actions.setTargetOffset(11200));
    await page.waitForFunction(() => window.__nye.getState().phase === "countdown", null, { timeout: 10000 });
    await expect(page.locator("#cd-sub")).toContainText("新岁将至");
    await page.waitForFunction(() => window.__nye.getState().phase === "midnight", null, { timeout: 20000 });
    await expect(page.locator("#finale")).toBeVisible();
  });
});
