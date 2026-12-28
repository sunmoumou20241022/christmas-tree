// 跨年心愿夜 E2E：模式切换、心愿放飞与历史记录、URL 礼物心愿灯直达、预演跨年倒计时与新年烟花。
const { test, expect } = require("@playwright/test");

test.describe("跨年心愿夜", () => {
  test("请帖可直达跨年心愿夜：写心愿放飞落盘、Esc 关闭弹层、切回圣诞树完整恢复", async ({ page }) => {
    test.setTimeout(90000);
    await page.goto("/?perf=1", { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#start-newyear", { state: "visible", timeout: 30000 });
    await page.click("#start-newyear");

    await expect(page.locator("#nye-hud")).toBeVisible({ timeout: 25000 });
    await page.waitForFunction(() => window.__nye && window.__nye.isActive(), null, { timeout: 15000 });

    const info = await page.evaluate(() => ({
      days: document.getElementById("nye-days").textContent,
      wishLabel: document.getElementById("btn-wish").textContent,
      finaleLabel: document.getElementById("btn-finale").textContent,
      treeVisible: window.__xmas.scene.children[0].visible,
      lanternRootVisible: window.__xmas.scene.getObjectByName("wish-lanterns").visible,
    }));
    expect(info.days).toMatch(/^\d{2}$/);
    expect(info.wishLabel).toBe("写心愿放灯");
    expect(info.finaleLabel).toBe("预演跨年");
    expect(info.treeVisible).toBe(false);
    expect(info.lanternRootVisible).toBe(true);

    // 心愿弹层：预览实时同步，Esc 关闭
    await page.click("#btn-wish");
    await expect(page.locator("#wish-dialog")).toBeVisible();
    await page.fill("#wish-text", "2027 平安喜乐");
    await expect(page.locator("#wish-preview-text")).toHaveText("2027 平安喜乐");
    await page.keyboard.press("Escape");
    await expect(page.locator("#wish-dialog")).toBeHidden();

    // 放飞心愿灯：本地历史记录落盘并关闭弹层
    await page.click("#btn-wish");
    await page.fill("#wish-text", "家人平安，万事胜意");
    await page.fill("#wish-author", "测试小鹿");
    await page.click("#wish-release");
    await expect(page.locator("#wish-dialog")).toBeHidden();
    const hist = await page.evaluate(() => JSON.parse(localStorage.getItem("nye-wish-history-v1") || "[]"));
    expect(hist.length).toBeGreaterThanOrEqual(1);
    expect(hist[0].t).toBe("家人平安，万事胜意");
    expect(hist[0].a).toBe("测试小鹿");

    // 切回圣诞树：显隐、按钮文案与计数器完全还原
    await page.click("#scene-mode-btn");
    await expect(page.locator("#nye-hud")).toBeHidden();
    const back = await page.evaluate(() => ({
      active: window.__nye.isActive(),
      treeVisible: window.__xmas.scene.children[0].visible,
      lanternVisible: window.__xmas.scene.getObjectByName("wish-lanterns").visible,
      wishLabel: document.getElementById("btn-wish").textContent,
    }));
    expect(back).toEqual({ active: false, treeVisible: true, lanternVisible: false, wishLabel: "许个愿" });
  });

  test("?mode=newyear&wish= 直达心愿夜自动放礼物灯，预演跨年倒数后浮现新年快乐", async ({ page }) => {
    test.setTimeout(90000);
    await page.goto("/?perf=1&mode=newyear&wish=" + encodeURIComponent("心想事成") + "&from=" + encodeURIComponent("阿明"), { waitUntil: "domcontentloaded" });
    await expect(page.locator("#start-newyear")).toBeHidden();
    await expect(page.locator("#start-camera-label")).toHaveText("签收心愿灯");

    await page.click("#start-demo");
    await expect(page.locator("#nye-hud")).toBeVisible({ timeout: 25000 });
    await page.waitForFunction(() => window.__nye && window.__nye.isActive(), null, { timeout: 15000 });

    await page.click("#btn-finale");
    await expect(page.locator(".nye-countdown-overlay")).toBeVisible({ timeout: 4000 });
    await expect(page.locator(".nye-countdown-overlay__num")).toContainText("新年快乐", { timeout: 15000 });
  });
});
