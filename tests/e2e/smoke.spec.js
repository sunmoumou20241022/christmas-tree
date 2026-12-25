// 冒烟 E2E：无头 Chromium + SwiftShader 软件 WebGL。
// 只走「先不开启摄像头 · 直接拆开」的 demo 路径，不触碰摄像头与 MediaPipe 模型。
const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");

const SHOT_DIR = path.join(__dirname, "__screenshots__");

/** 浏览器 / GPU / 驱动层面的已知噪音，不算页面错误 */
function isBenignConsole(text) {
  return /WebGL|GPU stall|Automatic fallback to software|SwiftShader|GroupMarkerNotSet|fallback to software/i.test(
    String(text || "")
  );
}

/** 挂载 console/pageerror/request 收集器 */
function attachCollectors(page) {
  const consoleErrors = [];
  const pageErrors = [];
  const modelRequests = [];
  page.on("console", (msg) => {
    if (msg.type() === "error" && !isBenignConsole(msg.text())) consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => pageErrors.push(String(err && err.stack ? err.stack : err)));
  page.on("request", (req) => {
    const u = req.url();
    if (/\.wasm(\?|$)|\.task(\?|$)|vision_bundle/i.test(u)) modelRequests.push(u);
  });
  return { consoleErrors, pageErrors, modelRequests };
}

/** 点击 demo 按钮并等待光幕揭示结束进入主场景 */
async function enterViaDemo(page) {
  await page.goto("/", { waitUntil: "domcontentloaded" });
  const demoBtn = page.locator("#start-demo");
  await expect(demoBtn).toBeVisible();
  await demoBtn.click();
  // 签收动画 ~0.7s + 光幕揭示 ~3.4s，留一点余量
  await page.waitForTimeout(4500);
}

test.describe("3D 圣诞树照片墙 · 冒烟", () => {
  test("用例 1：首屏请帖与 demo 路径，无 MediaPipe 请求、无报错", async ({ page }) => {
    const { consoleErrors, pageErrors, modelRequests } = attachCollectors(page);

    await page.goto("/", { waitUntil: "domcontentloaded" });

    // 请帖可见，demo 按钮可见
    const invite = page.locator("#intro, .invite").first();
    await expect(invite).toBeVisible();
    await expect(page.locator("#start-demo")).toBeVisible();

    // 点击前不应加载任何 MediaPipe 模型 / wasm（手势模型改为点击后才加载）
    await page.waitForTimeout(800);
    expect(modelRequests, `点击 demo 前出现了 MediaPipe 资源请求: ${modelRequests.join(", ")}`).toEqual([]);

    await page.locator("#start-demo").click();
    await page.waitForTimeout(4500);

    // canvas 存在且尺寸 > 0
    const canvas = page.locator("canvas").first();
    await expect(canvas).toBeAttached();
    const box = await canvas.boundingBox();
    expect(box, "canvas 应有布局盒").toBeTruthy();
    expect(box.width).toBeGreaterThan(0);
    expect(box.height).toBeGreaterThan(0);

    // 截图留档
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    await page.screenshot({ path: path.join(SHOT_DIR, "demo-desktop.png") });

    // 快捷按钮在请帖消失后可见
    await expect(page.locator("#intro")).toBeHidden();
    await expect(page.locator("#btn-wish")).toBeVisible();
    await expect(page.locator("#btn-firework")).toBeVisible();

    // demo 全程不应触发 MediaPipe 模型请求
    expect(modelRequests, `demo 路径出现了 MediaPipe 资源请求: ${modelRequests.join(", ")}`).toEqual([]);
    expect(pageErrors, `页面出现未捕获异常:\n${pageErrors.join("\n")}`).toEqual([]);
    expect(consoleErrors, `控制台出现错误:\n${consoleErrors.join("\n")}`).toEqual([]);
  });

  test("用例 2：点击心愿与烟花按钮有反馈且不报错", async ({ page }) => {
    const { pageErrors } = attachCollectors(page);

    await enterViaDemo(page);

    // 心愿按钮：出现新的可见文本（toast 或心愿卡，宽松断言）
    const beforeText = await page.locator("body").innerText();
    await expect(page.locator("#btn-wish")).toBeVisible();
    await page.locator("#btn-wish").click();
    await page.waitForTimeout(600);

    const wishShown = await page.evaluate(() => {
      // 任意包含「愿」字且可见的元素
      const nodes = Array.from(document.querySelectorAll("body *"));
      return nodes.some((el) => {
        if (!el.textContent || !el.textContent.includes("愿")) return false;
        const style = getComputedStyle(el);
        if (style.display === "none" || style.visibility === "hidden" || parseFloat(style.opacity) < 0.05) return false;
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0 && el.children.length === 0;
      });
    });
    const afterText = await page.locator("body").innerText();
    expect(wishShown || afterText !== beforeText, "点击 #btn-wish 后页面应出现新的可见文本（心愿/提示）").toBe(true);

    // 烟花按钮：点击后无 pageerror
    await expect(page.locator("#btn-firework")).toBeVisible();
    await page.locator("#btn-firework").click();
    await page.waitForTimeout(1200);

    expect(pageErrors, `交互过程中出现未捕获异常:\n${pageErrors.join("\n")}`).toEqual([]);
  });

  test("用例 3：移动端视口 390x844 下请帖可点且无横向滚动", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/", { waitUntil: "domcontentloaded" });

    const demoBtn = page.locator("#start-demo");
    await expect(demoBtn).toBeVisible();

    const box = await demoBtn.boundingBox();
    expect(box, "#start-demo 应有布局盒").toBeTruthy();
    expect(box.width).toBeGreaterThan(0);
    expect(box.height).toBeGreaterThan(0);
    expect(box.x, "按钮左边界应在视口内").toBeGreaterThanOrEqual(0);
    expect(box.y, "按钮上边界应在视口内").toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, "按钮右边界应在视口内").toBeLessThanOrEqual(390 + 1);
    expect(box.y + box.height, "按钮下边界应在视口内").toBeLessThanOrEqual(844 + 1);

    const invite = page.locator("#intro, .invite").first();
    await expect(invite).toBeVisible();

    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(
      overflow.scrollWidth,
      `存在横向滚动：scrollWidth=${overflow.scrollWidth} > innerWidth=${overflow.innerWidth}`
    ).toBeLessThanOrEqual(overflow.innerWidth + 2);
  });
});
