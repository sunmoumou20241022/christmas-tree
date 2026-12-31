import { test, expect } from "@playwright/test";

async function hudOverlaps(page) {
  return page.evaluate(() => {
    const ids = ["hud-brand", "hud-tools", "hud-dock", "gesture-panel", "gesture-pill"];
    const boxes = [];
    for (const id of ids) {
      const el = document.getElementById(id);
      if (!el || el.hidden) continue;
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) < 0.05) continue;
      const r = el.getBoundingClientRect();
      boxes.push({ id, l: r.left, r: r.right, t: r.top, b: r.bottom });
    }
    const hits = [];
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i], b = boxes[j];
        if (a.l < b.r - 1 && b.l < a.r - 1 && a.t < b.b - 1 && b.t < a.b - 1) hits.push(`${a.id}&${b.id}`);
      }
    }
    return hits;
  });
}

test.describe("江畔跨年：首屏与基础互动", () => {
  test("首屏 2027 与实时倒计时渲染，进入后主场景放灯、烟花、纯净模式与快捷键可用且零报错", async ({ page }) => {
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });

    await page.goto("/", { waitUntil: "networkidle" });
    await page.waitForFunction(() => window.__nyeReady === true, null, { timeout: 30000 });

    await expect(page.locator("#intro")).toBeVisible();
    await expect(page.locator("#intro-title")).toHaveText("2027");
    await expect(page.locator("body")).not.toContainText("圣诞");
    await expect(page.locator("#ic-d")).toHaveText(/^\d{2,}$/);
    await expect(page.locator("#ic-s")).toHaveText(/^\d{2}$/);
    await expect(page.locator("#hud-dock")).toBeHidden();

    await page.click("#btn-enter");
    await page.waitForFunction(() => window.__nye.getState().phase === "live");
    await expect(page.locator("#hud-dock")).toBeVisible();
    await expect(page.locator("#hud-tools")).toBeVisible();
    await expect(page.locator("#hud-timer")).not.toHaveText(/距零点 --/);

    const beforeLanterns = await page.evaluate(() => window.__nye.getState().activeHeroLanterns);
    await page.click("#btn-release");
    await page.waitForTimeout(300);
    const afterLanterns = await page.evaluate(() => window.__nye.getState().activeHeroLanterns);
    expect(afterLanterns).toBeGreaterThan(beforeLanterns);

    // 按钮放烟花 + 键盘快捷键 L 放灯 + 空格烟花
    await page.click("#btn-firework");
    await page.keyboard.press("l");
    await page.keyboard.press("Space");
    await page.waitForTimeout(500);

    // 点击夜空与江面区域，不应误触异常或退出场景
    await page.mouse.click(240, 180);
    await page.mouse.click(720, 780);
    await page.waitForTimeout(400);
    expect(await page.evaluate(() => window.__nye.getState().phase)).toBe("live");

    // H 切换纯净模式隐藏 HUD，Esc 恢复
    await page.keyboard.press("h");
    expect(await page.evaluate(() => window.__nye.getState().zen)).toBe(true);
    await expect(page.locator("#hud-dock")).toBeHidden();
    await page.keyboard.press("Escape");
    expect(await page.evaluate(() => window.__nye.getState().zen)).toBe(false);
    await expect(page.locator("#hud-dock")).toBeVisible();

    expect(await hudOverlaps(page)).toEqual([]);
    expect(errors).toEqual([]);
  });

  test("首屏 2.8s 时纯色遮罩已彻底消失且 2027 主题文字清晰可读（SC-002）", async ({ page }) => {
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => performance.now() >= 2800, null, { timeout: 20000 });

    const state = await page.evaluate(() => {
      const b = document.getElementById("boot");
      const cs = getComputedStyle(b);
      const title = document.getElementById("intro-title");
      const tcs = getComputedStyle(title);
      return {
        elapsedMs: Math.round(performance.now()),
        bootGone: b.hidden || cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) <= 0.05,
        bootOpacity: cs.opacity,
        bootVisibility: cs.visibility,
        titleText: title.textContent.trim(),
        titleVisible: tcs.display !== "none" && tcs.visibility !== "hidden" && Number(tcs.opacity) > 0.95,
        enterEnabled: !document.getElementById("btn-enter").disabled,
      };
    });
    expect(state.bootGone, `t=${state.elapsedMs}ms 遮罩应已消失 (opacity=${state.bootOpacity}, visibility=${state.bootVisibility})`).toBe(true);
    expect(state.titleText).toBe("2027");
    expect(state.titleVisible).toBe(true);
    expect(state.enterEnabled).toBe(true);
    expect(errors).toEqual([]);
  });

  test("大屏无操作自动进入纯净演示且按键立即恢复，不触发摄像头、无常驻新增按钮（SC-007 / R-13）", async ({ page }) => {
    test.setTimeout(60000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    // 用 URL 参数缩短空闲阈值以加速 CI 验证（默认未传参时为 20000ms）
    await page.goto("/?demoIdle=2000", { waitUntil: "networkidle" });
    await page.waitForFunction(() => window.__nyeReady === true, null, { timeout: 30000 });
    expect(await page.locator("#gesture-guide").isHidden()).toBe(true);

    await page.click("#btn-enter");
    await page.waitForFunction(() => window.__nye.getState().phase === "live");
    expect(await page.evaluate(() => window.__nye.getState().autoDemo)).toBe(false);

    await page.waitForFunction(() => window.__nye.getState().autoDemo === true, null, { timeout: 15000 });
    expect(await page.evaluate(() => window.__nye.getState().gestureActive)).toBe(false);
    expect(await page.evaluate(() => window.__nye.world.controls.autoRotate)).toBe(true);
    await expect(page.locator("#hud-dock")).toHaveCSS("opacity", "0", { timeout: 10000 });
    await expect(page.locator("#hud-tools")).toHaveCSS("opacity", "0", { timeout: 10000 });
    await expect(page.locator("#hud-brand")).toHaveCSS("opacity", "0", { timeout: 10000 });

    await page.keyboard.press("ArrowLeft");
    expect(await page.evaluate(() => window.__nye.getState().autoDemo)).toBe(false);
    expect(await page.evaluate(() => window.__nye.world.controls.autoRotate)).toBe(false);
    await expect(page.locator("#hud-dock")).toHaveCSS("opacity", "1");
    expect(await page.evaluate(() => window.__nye.getState().gestureActive)).toBe(false);
    expect(errors).toEqual([]);
  });
});
