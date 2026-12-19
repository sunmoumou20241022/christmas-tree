// 新功能 E2E：礼物制作器二维码 / 主站分享弹层 / iOS 安装引导 / 快捷键速查。
// 与 smoke.spec.js、pwa.spec.js 共用同一个 webServer（5188）与 chromium project。
//
// 无头 SwiftShader 软件渲染很慢，主站用例统一带 ?lite=1（文档化的精简模式，最低画质档）
// 并模拟 prefers-reduced-motion: reduce，缩短入场与过渡时间，避免依赖精确帧数。
const { test, expect } = require("@playwright/test");
const fs = require("node:fs");

const IOS_SAFARI_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";

/** 浏览器 / GPU / 驱动层面的已知噪音，不算页面错误（与 smoke.spec.js 保持一致） */
function isBenignConsole(text) {
  return /WebGL|GPU stall|Automatic fallback to software|SwiftShader|GroupMarkerNotSet|fallback to software/i.test(
    String(text || "")
  );
}

/** 挂载 console / pageerror 收集器 */
function attachCollectors(page) {
  const consoleErrors = [];
  const pageErrors = [];
  page.on("console", (msg) => {
    if (msg.type() === "error" && !isBenignConsole(msg.text())) consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => pageErrors.push(String(err && err.stack ? err.stack : err)));
  return { consoleErrors, pageErrors };
}

/** 跳过首次进入的欢迎引导卡（它会占用对话框栈，导致快捷键速查被拦截） */
async function suppressWelcome(page) {
  await page.addInitScript(() => {
    try {
      localStorage.setItem("xmas-welcome-seen-v1", "1");
    } catch (e) {
      /* 忽略 */
    }
  });
}

/** 等待请帖完全退场（display: none） */
async function waitIntroGone(page, timeout = 30000) {
  await page.waitForFunction(
    () => {
      const intro = document.getElementById("intro");
      return !!intro && getComputedStyle(intro).display === "none";
    },
    null,
    { timeout }
  );
}

/** 点击 demo 按钮，等待请帖退场进入主场景（用状态等待代替固定延时） */
async function enterViaDemo(page) {
  await page.goto("/?lite=1", { waitUntil: "domcontentloaded" });
  const demoBtn = page.locator("#start-demo");
  await expect(demoBtn).toBeVisible({ timeout: 20000 });
  await demoBtn.click({ timeout: 30000 });
  // 签收动画 + 请帖退场；SwiftShader 下主线程较慢，超时放宽
  await waitIntroGone(page, 30000);
  await expect(page.locator("#memory-btn")).toBeVisible({ timeout: 20000 });
}

/** 打开回忆面板并点「分享这份礼物」，返回分享弹层定位器 */
async function openShareDialog(page) {
  await page.locator("#memory-btn").click({ timeout: 30000 });
  const shareBtn = page.locator("#memory-share-btn");
  await expect(shareBtn).toBeVisible({ timeout: 20000 });
  await shareBtn.click({ timeout: 20000 });
  const dialog = page.locator("#share-dialog");
  await expect(dialog).toBeVisible({ timeout: 15000 });
  await expect(dialog).toHaveJSProperty("hidden", false);
  return dialog;
}

/** 等待分享二维码渲染完成，返回 path 的 d 属性 */
async function waitShareQrPath(page, timeout = 20000) {
  const qrSvg = page.locator("#share-qr svg");
  await expect(qrSvg).toBeVisible({ timeout });
  let d = "";
  await expect
    .poll(
      async () => {
        d = (await page.locator("#share-qr svg path").getAttribute("d")) || "";
        return d.length;
      },
      { timeout }
    )
    .toBeGreaterThan(100);
  return d;
}

test.describe("新功能：礼物制作器二维码 / 分享弹层 / iOS 引导 / 快捷键速查", () => {
  test("用例 1：礼物制作器生成二维码，改称呼后链接与二维码更新，可下载 PNG", async ({ page }) => {
    test.setTimeout(60000);
    const { consoleErrors, pageErrors } = attachCollectors(page);

    await page.goto("/maker.html?to=小满&from=圣诞老人&theme=midnight", { waitUntil: "domcontentloaded" });

    // 1) 链接由 URL 参数生成
    const urlInput = page.locator("#m-url");
    await expect(urlInput).toHaveValue(/theme=midnight/);
    const initialUrl = await urlInput.inputValue();
    expect(initialUrl).toContain("theme=midnight");
    expect(initialUrl).toContain("to=");
    expect(initialUrl).toContain("from=");
    expect(initialUrl).toContain(encodeURIComponent("小满"));
    expect(initialUrl).toContain(encodeURIComponent("圣诞老人"));

    // 2) 首屏立即出码：svg + 长 path，__maker.qrText 与链接一致
    const qrSvg = page.locator("#m-qr svg");
    await expect(qrSvg).toBeVisible({ timeout: 10000 });
    const initialPath = (await page.locator("#m-qr svg path").getAttribute("d")) || "";
    expect(initialPath.length).toBeGreaterThan(100);
    await expect.poll(() => page.evaluate(() => window.__maker && window.__maker.qrText)).toBe(initialUrl);

    // 3) 修改收礼人：链接、qrText、二维码 path 都会在防抖后更新
    await page.locator("#m-to").fill("小满和小王");
    await expect.poll(async () => urlInput.inputValue()).toContain(encodeURIComponent("小满和小王"));
    const nextUrl = await urlInput.inputValue();
    expect(nextUrl).not.toBe(initialUrl);

    await expect
      .poll(() => page.evaluate(() => window.__maker && window.__maker.qrText), { timeout: 5000 })
      .toBe(nextUrl);
    await expect
      .poll(async () => (await page.locator("#m-qr svg path").getAttribute("d")) || "", { timeout: 5000 })
      .not.toBe(initialPath);

    // 4) 下载二维码 PNG：触发 download，文件名 xmas-qr.png，内容是有效 PNG
    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: 15000 }),
      page.locator("#m-qr-download").click(),
    ]);
    expect(download.suggestedFilename()).toBe("xmas-qr.png");
    const dlPath = await download.path();
    expect(dlPath, "下载文件应落盘").toBeTruthy();
    const buf = fs.readFileSync(dlPath);
    expect(buf.length).toBeGreaterThan(500);
    expect(buf.subarray(0, 8).toString("hex"), "下载内容应为 PNG（魔数 89 50 4E 47）").toBe("89504e470d0a1a0a");
    await expect(page.locator("#m-qr-status")).toContainText("xmas-qr.png", { timeout: 5000 });

    expect(pageErrors, `页面出现未捕获异常:\n${pageErrors.join("\n")}`).toEqual([]);
    expect(consoleErrors, `控制台出现错误:\n${consoleErrors.join("\n")}`).toEqual([]);
  });

  test("用例 2：主站分享弹层（桌面）——二维码/链接/复制，Esc、遮罩、关闭按钮都能关闭", async ({ page }) => {
    test.setTimeout(120000);
    const { consoleErrors, pageErrors } = attachCollectors(page);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await suppressWelcome(page);
    await enterViaDemo(page);

    const dialog = await openShareDialog(page);
    const qrPath = await waitShareQrPath(page);
    expect(qrPath.length).toBeGreaterThan(100);

    // 分享链接带主题参数，形如 http://127.0.0.1:5188/?theme=gold
    const urlValue = await page.locator("#share-url").inputValue();
    expect(urlValue).toMatch(/^http:\/\/127\.0\.0\.1:5188\/\?theme=[a-z]+/);

    // 复制：无剪贴板权限时提示手动复制，有权限时提示已复制——断言出现非空反馈即可
    const status = page.locator("#share-status");
    await page.locator("#share-copy").click({ timeout: 15000 });
    await expect(status).not.toHaveText("", { timeout: 15000 });

    // Esc 关闭（回忆面板保持打开）
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden({ timeout: 5000 });
    await expect(dialog).toHaveJSProperty("hidden", true);

    // 再次打开，点遮罩关闭（对话框元素本身左上角 5,5 在卡片之外）
    await expect(page.locator("#memory-share-btn")).toBeVisible({ timeout: 20000 });
    await page.locator("#memory-share-btn").click({ timeout: 15000 });
    await expect(dialog).toBeVisible({ timeout: 15000 });
    await expect(dialog).toHaveJSProperty("hidden", false);
    await dialog.click({ position: { x: 5, y: 5 }, timeout: 15000 });
    await expect(dialog).toBeHidden({ timeout: 5000 });

    // 再次打开，点关闭按钮关闭
    await page.locator("#memory-share-btn").click({ timeout: 15000 });
    await expect(dialog).toBeVisible({ timeout: 15000 });
    await expect(dialog).toHaveJSProperty("hidden", false);
    await page.locator("#share-close").click({ timeout: 15000 });
    await expect(dialog).toBeHidden({ timeout: 5000 });

    expect(pageErrors, `页面出现未捕获异常:\n${pageErrors.join("\n")}`).toEqual([]);
    expect(consoleErrors, `控制台出现错误:\n${consoleErrors.join("\n")}`).toEqual([]);
  });

  test("用例 3：主站分享弹层（390x844 移动端）无横向溢出，二维码与按钮可见", async ({ page }) => {
    test.setTimeout(120000);
    const { consoleErrors, pageErrors } = attachCollectors(page);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 390, height: 844 });
    await suppressWelcome(page);
    await enterViaDemo(page);

    const dialog = await openShareDialog(page);
    const qrPath = await waitShareQrPath(page);
    expect(qrPath.length).toBeGreaterThan(100);

    // 弹层打开时无横向溢出
    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      bodyScrollWidth: document.body.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(
      overflow.scrollWidth,
      `存在横向滚动：scrollWidth=${overflow.scrollWidth} > innerWidth=${overflow.innerWidth}`
    ).toBeLessThanOrEqual(overflow.innerWidth + 1);
    expect(overflow.bodyScrollWidth).toBeLessThanOrEqual(overflow.innerWidth + 1);

    // 二维码容器与复制/关闭按钮都在视口内且尺寸合理
    const qr = page.locator("#share-qr");
    await expect(qr).toBeVisible();
    const qrBox = await qr.boundingBox();
    expect(qrBox, "#share-qr 应有布局盒").toBeTruthy();
    expect(qrBox.width).toBeGreaterThanOrEqual(120);
    expect(qrBox.x).toBeGreaterThanOrEqual(0);
    expect(qrBox.x + qrBox.width).toBeLessThanOrEqual(390 + 1);

    for (const sel of ["#share-close", "#share-copy"]) {
      const box = await page.locator(sel).boundingBox();
      expect(box, `${sel} 应有布局盒`).toBeTruthy();
      expect(box.width).toBeGreaterThanOrEqual(40);
      expect(box.height).toBeGreaterThanOrEqual(40);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(390 + 1);
    }

    // 移动端同样支持 Esc 关闭
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden({ timeout: 5000 });

    expect(pageErrors, `页面出现未捕获异常:\n${pageErrors.join("\n")}`).toEqual([]);
    expect(consoleErrors, `控制台出现错误:\n${consoleErrors.join("\n")}`).toEqual([]);
  });

  test("用例 4：iOS Safari 显示安装入口与引导弹层，知道了 / Esc / × 均可关闭", async ({ browser }) => {
    test.setTimeout(90000);
    const ctx = await browser.newContext({
      userAgent: IOS_SAFARI_UA,
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      reducedMotion: "reduce",
    });
    try {
      const page = await ctx.newPage();
      const { consoleErrors, pageErrors } = attachCollectors(page);

      await page.goto("/?lite=1", { waitUntil: "domcontentloaded" });

      const installBtn = page.locator("#btn-install");
      const modal = page.locator("#ios-install");
      // iOS Safari：安装按钮去掉 hidden（首屏请帖层级更高，进入主场景后位于顶栏可点）
      await expect(installBtn).toHaveJSProperty("hidden", false, { timeout: 15000 });
      await expect(modal).toBeHidden();

      // 进入主场景，顶栏可交互
      await page.locator("#start-demo").click({ timeout: 30000 });
      await waitIntroGone(page, 30000);
      await expect(installBtn).toBeVisible({ timeout: 15000 });

      // 打开引导：可见、未 hidden，内容完整
      await installBtn.click({ timeout: 15000 });
      await expect(modal).toBeVisible({ timeout: 5000 });
      await expect(modal).toHaveJSProperty("hidden", false);
      await expect(page.locator("#ios-install-title")).toBeVisible();
      await expect(page.locator("#ios-install-ok")).toBeVisible();

      // 知道了 → 关闭，焦点回到安装按钮
      await page.locator("#ios-install-ok").click();
      await expect(modal).toBeHidden({ timeout: 5000 });
      await expect(modal).toHaveJSProperty("hidden", true);
      await expect(installBtn).toBeFocused({ timeout: 5000 });

      // 再打开 → Esc 关闭，焦点回到安装按钮
      await installBtn.click();
      await expect(modal).toBeVisible({ timeout: 5000 });
      await page.keyboard.press("Escape");
      await expect(modal).toBeHidden({ timeout: 5000 });
      await expect(installBtn).toBeFocused({ timeout: 5000 });

      // 再打开 → 点右上角 × 关闭
      await installBtn.click();
      await expect(modal).toBeVisible({ timeout: 5000 });
      await page.locator("#ios-install-close").click();
      await expect(modal).toBeHidden({ timeout: 5000 });

      expect(pageErrors, `页面出现未捕获异常:\n${pageErrors.join("\n")}`).toEqual([]);
      expect(consoleErrors, `控制台出现错误:\n${consoleErrors.join("\n")}`).toEqual([]);
    } finally {
      await ctx.close();
    }
  });

  test("用例 5：桌面首次访问不显示 SW 更新提示与 iOS 安装引导", async ({ page }) => {
    test.setTimeout(45000);
    const { consoleErrors, pageErrors } = attachCollectors(page);

    await page.goto("/", { waitUntil: "load" });
    await expect(page.locator("#start-demo")).toBeVisible({ timeout: 20000 });

    // 首次访问无 controller，不应弹更新提示；桌面也不应出现 iOS 引导与安装按钮
    await expect(page.locator("#sw-update")).toBeHidden();
    await expect(page.locator("#ios-install")).toBeHidden();
    await expect(page.locator("#btn-install")).toBeHidden();

    // load 之后 SW 注册已触发，稍等片刻确认仍然保持隐藏
    await page.waitForTimeout(800);
    await expect(page.locator("#sw-update")).toBeHidden();
    await expect(page.locator("#ios-install")).toBeHidden();

    expect(pageErrors, `页面出现未捕获异常:\n${pageErrors.join("\n")}`).toEqual([]);
    expect(consoleErrors, `控制台出现错误:\n${consoleErrors.join("\n")}`).toEqual([]);
  });

  test("用例 6：进入主场景后按 ? 打开快捷键速查浮层，Esc 关闭", async ({ page }) => {
    test.setTimeout(120000);
    const { consoleErrors, pageErrors } = attachCollectors(page);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await suppressWelcome(page);
    await enterViaDemo(page);

    // 确保焦点不在输入框（键盘监听会忽略可编辑元素）
    await page.evaluate(() => {
      const active = document.activeElement;
      if (active && typeof active.blur === "function") active.blur();
    });

    await page.keyboard.press("Shift+/");
    const sheet = page.locator(".shortcut-sheet");
    await expect(sheet).toBeVisible({ timeout: 10000 });
    await expect(sheet).toHaveJSProperty("hidden", false);
    await expect(page.locator(".shortcut-sheet__title")).toContainText("速查");
    expect(await page.locator(".shortcut-sheet__list li").count()).toBeGreaterThan(3);

    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden({ timeout: 5000 });
    await expect(sheet).toHaveJSProperty("hidden", true);

    // 再按一次 H 也能打开，再按 ? 收起
    await page.keyboard.press("h");
    await expect(sheet).toBeVisible({ timeout: 5000 });
    await page.keyboard.press("Shift+/");
    await expect(sheet).toBeHidden({ timeout: 5000 });

    expect(pageErrors, `页面出现未捕获异常:\n${pageErrors.join("\n")}`).toEqual([]);
    expect(consoleErrors, `控制台出现错误:\n${consoleErrors.join("\n")}`).toEqual([]);
  });
});
