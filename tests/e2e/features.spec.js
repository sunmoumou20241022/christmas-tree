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

/** 公开仓库默认 0 张私人照片：测试通过真实文件输入注入 Canvas 生成的合成图，不依赖私人素材 */
async function seedTestPhotos(page, count = 4) {
  await page.evaluate(async (n) => {
    const dt = new DataTransfer();
    for (let i = 0; i < n; i++) {
      const canvas = document.createElement("canvas");
      canvas.width = 120;
      canvas.height = 160;
      const ctx = canvas.getContext("2d");
      const grad = ctx.createLinearGradient(0, 0, 120, 160);
      grad.addColorStop(0, `hsl(${i * 80}, 70%, 38%)`);
      grad.addColorStop(1, `hsl(${i * 80 + 40}, 70%, 22%)`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 120, 160);
      ctx.fillStyle = "#f6e7c4";
      ctx.font = "bold 56px serif";
      ctx.textAlign = "center";
      ctx.fillText(String(i + 1), 60, 95);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
      dt.items.add(new File([blob], `e2e-fixture-${i}.png`, { type: "image/png" }));
    }
    const input = document.getElementById("memory-file");
    input.files = dt.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, count);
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

  test("用例 7：大图查看器多种关闭方式（点照片 / 点空白 / 下滑 / Esc），翻页与改字不受影响", async ({ page }) => {
    // 连续 6 次开关大图 + 毛玻璃背景：Linux CI 纯 CPU SwiftShader 下主线程单帧数秒，放宽总预算但断言不变
    test.setTimeout(240000);
    const { consoleErrors, pageErrors } = attachCollectors(page);
    await suppressWelcome(page);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await enterViaDemo(page);
    await seedTestPhotos(page, 4);

    const viewer = page.locator("#photo-viewer");
    const isOpen = () => viewer.evaluate((el) => el.classList.contains("is-open"));
    const openFromMemory = async () => {
      await page.locator("#memory-btn").click({ timeout: 30000 });
      const card = page.locator(".memory-card").first();
      await expect(card).toBeVisible({ timeout: 20000 });
      await card.click();
      await expect(viewer).toHaveClass(/is-open/, { timeout: 15000 });
      await expect(page.locator("#viewer-close")).toBeVisible({ timeout: 15000 });
    };

    // 1) 轻点照片本身 → 关闭
    await openFromMemory();
    await page.locator("#focus-image").click();
    await expect.poll(isOpen, { timeout: 10000 }).toBe(false);

    // 2) 点卡片外的舞台空白（stage 左侧 padding 区）→ 关闭
    await openFromMemory();
    const sb = await page.locator(".photo-viewer__stage").boundingBox();
    expect(sb, "stage 应有布局盒").toBeTruthy();
    await page.mouse.click(sb.x + 6, sb.y + sb.height / 2);
    await expect.poll(isOpen, { timeout: 10000 }).toBe(false);

    // 3) 在照片上向下滑 > 60px → 关闭
    await openFromMemory();
    const img = await page.locator("#focus-image").boundingBox();
    expect(img, "大图应有布局盒").toBeTruthy();
    const cx = img.x + img.width / 2;
    const cy = img.y + img.height / 2;
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx, cy + 90, { steps: 6 });
    await page.mouse.up();
    await expect.poll(isOpen, { timeout: 10000 }).toBe(false);

    // 4) Esc 关闭
    await openFromMemory();
    await page.keyboard.press("Escape");
    await expect.poll(isOpen, { timeout: 10000 }).toBe(false);

    // 5) 翻页 + 点标题改字：Esc 只退出编辑不关大图，之后点照片仍可关闭
    await openFromMemory();
    const before = await page.locator("#viewer-index").textContent();
    await page.locator("#viewer-next").click();
    await expect.poll(async () => page.locator("#viewer-index").textContent(), { timeout: 10000 }).not.toBe(before);
    await page.locator("#viewer-title").click();
    await expect(page.locator("#viewer-title-input")).toBeVisible({ timeout: 5000 });
    await page.keyboard.press("Escape");
    await expect(page.locator("#viewer-title-input")).toBeHidden({ timeout: 5000 });
    expect(await isOpen(), "退出改字不应关闭大图").toBe(true);
    await page.locator("#focus-image").click();
    await expect.poll(isOpen, { timeout: 10000 }).toBe(false);

    expect(pageErrors, `页面出现未捕获异常:\n${pageErrors.join("\n")}`).toEqual([]);
    expect(consoleErrors, `控制台出现错误:\n${consoleErrors.join("\n")}`).toEqual([]);
  });

  test("用例 8：手势控制大图（指向捏合打开 / 握拳与再捏合收起 / 张开手掌左右挥动切换）", async ({ page }) => {
    test.setTimeout(120000);
    const { consoleErrors, pageErrors } = attachCollectors(page);
    await suppressWelcome(page);
    await page.emulateMedia({ reducedMotion: "reduce" });
    // ?perf=1 会暴露 window.__gestureTest：无摄像头环境下直接写入合成手势状态，
    // 驱动真实的 updateViewerGestureControls（指向 raycast / 大图开关 / 翻页都走产品代码）
    await page.goto("/?lite=1&perf=1", { waitUntil: "domcontentloaded" });
    const demoBtn = page.locator("#start-demo");
    await expect(demoBtn).toBeVisible({ timeout: 20000 });
    await demoBtn.click({ timeout: 30000 });
    await waitIntroGone(page, 30000);
    await expect(page.locator("#memory-btn")).toBeVisible({ timeout: 20000 });
    await expect.poll(() => page.evaluate(() => !!window.__gestureTest && !!window.__xmas), { timeout: 20000 }).toBe(true);
    await seedTestPhotos(page, 4);

    // 等至少有一张相框落位并可见（入场错峰挂照片）
    const countCandidates = () =>
      page.evaluate(() => {
        const x = window.__xmas;
        if (!x || !x.camera) return 0;
        let n = 0;
        x.scene.traverse((o) => {
          if (o.isMesh && o.layers.mask === 2 && o.material && o.material.map && o.material.opacity > 0.3 && o.parent && o.parent.scale.x > 0.4) n++;
        });
        return n;
      });
    await expect.poll(countCandidates, { timeout: 30000 }).toBeGreaterThan(0);

    // 1) 食指指向一张照片 → 高亮命中；捏合 → 打开的就是被指向的那张
    const pointed = await page.evaluate(() => {
      const gt = window.__gestureTest;
      const x = window.__xmas;
      const g = gt.gesture;
      gt.resetViewerGesture();
      g.handPresent = true; g.handCount = 1;
      g.point = false; g.pinch = false; g.ok = false; g.victory = false; g.thumbsUp = false;
      g.mode = "open"; g.openness = 0.8; g.palmX = 0.5; g.palmY = 0.5;
      const t0 = performance.now();
      gt.updateViewerControls(t0);

      const cam = x.camera;
      const V = Object.getPrototypeOf(cam.position).constructor;
      const cands = [];
      x.scene.traverse((o) => {
        if (o.isMesh && o.layers.mask === 2 && o.material && o.material.map && o.material.opacity > 0.3 && o.parent && o.parent.scale.x > 0.4) {
          const v = new V();
          o.getWorldPosition(v);
          const p = v.clone().project(cam);
          if (p.z < 1 && Math.abs(p.x) < 0.9 && Math.abs(p.y) < 0.9) {
            // 相框平面在屏幕上的半宽（px），用来验证「指尖落在相框外一点也算命中」
            const dist = v.distanceTo(cam.position);
            const worldPerPx = (2 * dist * Math.tan((cam.fov * Math.PI) / 360)) / window.innerHeight;
            const pw = (o.geometry && o.geometry.parameters && o.geometry.parameters.width) || 0.9;
            cands.push([p.x * 0.5 + 0.5, -p.y * 0.5 + 0.5, pw * 0.5 / worldPerPx]);
          }
        }
      });
      let hit = null;
      for (const [nx, ny, halfW] of cands) {
        g.point = true; g.pointX = nx; g.pointY = ny;
        gt.updateViewerControls(t0 + 16);
        if (gt.viewerHand.pointedId >= 0) {
          hit = { nx, ny, halfW, id: gt.viewerHand.pointedId };
          break;
        }
      }
      if (!hit) return { hit: null, candidates: cands.length };
      // 宽容命中：指尖落在相框平面边缘外约 12px 仍应命中某张照片（旧实现射线没中就直接放弃）
      g.pointX = Math.min(0.97, hit.nx + (hit.halfW + 12) / window.innerWidth);
      g.pointY = hit.ny;
      gt.updateViewerControls(t0 + 32);
      const nearId = gt.viewerHand.pointedId;
      g.pointX = hit.nx; g.pointY = hit.ny;
      gt.updateViewerControls(t0 + 48);
      // 指向 → 捏合：过渡帧不再指向，但目标保留；捏合上升沿抓起这张
      g.point = false; g.pinch = true; g.mode = "pinch"; g.openness = 0.7;
      gt.updateViewerControls(t0 + 80);
      return {
        hit,
        nearId,
        candidates: cands.length,
        open: document.getElementById("photo-viewer").classList.contains("is-open"),
        viewerId: gt.viewerPhotoId(),
      };
    });
    expect(pointed.hit, "应能指向至少一张照片").toBeTruthy();
    expect(pointed.nearId, "指尖落在相框边缘外侧一点也应命中（宽容命中）").toBeGreaterThanOrEqual(0);
    expect(pointed.open, "捏合应打开大图").toBe(true);
    expect(pointed.viewerId, "应打开被指向的那张照片").toBe(pointed.hit.id);

    // 2) 握拳：持续不足 160ms 不关；持续到 160ms 以上收起
    const fist = await page.evaluate(() => {
      const gt = window.__gestureTest;
      const g = gt.gesture;
      const isOpen = () => document.getElementById("photo-viewer").classList.contains("is-open");
      const t = performance.now();
      g.point = false; g.pinch = false; g.mode = "fist"; g.openness = 0.1;
      gt.updateViewerControls(t);
      gt.updateViewerControls(t + 80);
      const early = isOpen();
      gt.updateViewerControls(t + 200);
      return { early, after: isOpen(), toast: document.getElementById("toast-text").textContent };
    });
    expect(fist.early, "握拳不到 160ms 不应关闭").toBe(true);
    expect(fist.after, "握拳持续 160ms 以上应关闭大图").toBe(false);
    expect(fist.toast).toContain("握拳");

    // 3) 大图未打开时再捏合（没有指向目标）→ 随机打开一张
    const reopened = await page.evaluate(() => {
      const gt = window.__gestureTest;
      const g = gt.gesture;
      const t = performance.now();
      g.handPresent = true; g.handCount = 1; g.point = false;
      g.mode = "open"; g.openness = 0.8; g.pinch = false;
      gt.updateViewerControls(t);
      g.mode = "pinch"; g.openness = 0.7; g.pinch = true;
      gt.updateViewerControls(t + 80);
      return { open: document.getElementById("photo-viewer").classList.contains("is-open") };
    });
    expect(reopened.open, "无指向时捏合应随机打开一张照片").toBe(true);

    // 4) 张开手掌左右挥动翻页：左挥 → 下一张；手收回不误翻；停稳后可再挥；右挥 → 上一张
    const swipe = await page.evaluate(() => {
      const gt = window.__gestureTest;
      const g = gt.gesture;
      const idx = () => document.getElementById("viewer-index").textContent;
      const t = performance.now();
      g.handPresent = true; g.handCount = 1; g.point = false; g.pinch = false;
      g.ok = false; g.victory = false; g.thumbsUp = false;
      g.mode = "open"; g.openness = 0.85; g.palmX = 0.6; g.palmY = 0.5;
      gt.updateViewerControls(t);                    // 释放捏合 + 建立滑动起点
      const i0 = idx();
      g.palmX = 0.5; gt.updateViewerControls(t + 100);
      g.palmX = 0.4; gt.updateViewerControls(t + 180); // 左挥 → 下一张
      const i1 = idx();
      // 手收回右侧：此时处于锁定态，不应被当成「右挥」切回上一张
      g.palmX = 0.6; gt.updateViewerControls(t + 300);
      g.palmX = 0.6; gt.updateViewerControls(t + 420);
      const i2 = idx();
      // 停稳 220ms 解锁（同时越过 600ms 冷却）
      g.palmX = 0.6; gt.updateViewerControls(t + 560);
      g.palmX = 0.6; gt.updateViewerControls(t + 800);
      g.palmX = 0.5; gt.updateViewerControls(t + 880);
      g.palmX = 0.4; gt.updateViewerControls(t + 960); // 再左挥 → 再下一张
      const i3 = idx();
      // 在左侧停稳后向右挥 → 上一张
      g.palmX = 0.4; gt.updateViewerControls(t + 1100);
      g.palmX = 0.4; gt.updateViewerControls(t + 1220);
      g.palmX = 0.4; gt.updateViewerControls(t + 1600);
      g.palmX = 0.5; gt.updateViewerControls(t + 1680);
      g.palmX = 0.6; gt.updateViewerControls(t + 1760);
      const i4 = idx();
      return { i0, i1, i2, i3, i4, open: document.getElementById("photo-viewer").classList.contains("is-open") };
    });
    expect(swipe.open).toBe(true);
    expect(swipe.i1, "向左挥应切到下一张").not.toBe(swipe.i0);
    expect(swipe.i2, "手收回不应触发反向翻页").toBe(swipe.i1);
    expect(swipe.i3, "停稳后再左挥应继续下一张").not.toBe(swipe.i1);
    expect(swipe.i4, "向右挥应回到上一张").toBe(swipe.i1);

    // 5) 大图打开时再捏合一次 → 收起
    const pinchClosed = await page.evaluate(() => {
      const gt = window.__gestureTest;
      const g = gt.gesture;
      const t = performance.now();
      g.mode = "open"; g.openness = 0.85; g.pinch = false;
      gt.updateViewerControls(t);
      g.mode = "pinch"; g.openness = 0.7; g.pinch = true;
      gt.updateViewerControls(t + 80);
      return { open: document.getElementById("photo-viewer").classList.contains("is-open") };
    });
    expect(pinchClosed.open, "大图里再捏合应关闭").toBe(false);

    // 6) 底部提示：摄像头未开启时显示桌面/触屏提示；带 is-live 时切换为手势提示
    const hint = await page.evaluate(() => {
      const el = document.querySelector(".photo-viewer__hint .hint-gesture");
      const rootEl = document.getElementById("experience");
      const before = getComputedStyle(el).display;
      rootEl.classList.add("is-live");
      const live = getComputedStyle(el).display;
      rootEl.classList.remove("is-live");
      return { before, live, text: el.textContent };
    });
    expect(hint.before).toBe("none");
    expect(hint.live).not.toBe("none");
    expect(hint.text).toContain("握拳");
    expect(hint.text).toContain("挥手");
    expect(hint.text).toContain("捏合");

    expect(pageErrors, `页面出现未捕获异常:\n${pageErrors.join("\n")}`).toEqual([]);
    expect(consoleErrors, `控制台出现错误:\n${consoleErrors.join("\n")}`).toEqual([]);
  });

  test("用例 9：指尖光标（指向按钮高亮 + 捏合点击）/ 手势自动收起欢迎卡 / 指尖点击捏合识别（食指伸直 + 拇指点指尖）", async ({ page }) => {
    test.setTimeout(120000);
    const { consoleErrors, pageErrors } = attachCollectors(page);
    await page.emulateMedia({ reducedMotion: "reduce" });
    // 本用例不跳过欢迎卡：先验证「做手势自动收起」，再验证指尖点击界面按钮
    await page.goto("/?lite=1&perf=1", { waitUntil: "domcontentloaded" });
    const demoBtn = page.locator("#start-demo");
    await expect(demoBtn).toBeVisible({ timeout: 20000 });
    await demoBtn.click({ timeout: 30000 });
    await waitIntroGone(page, 30000);
    await expect(page.locator("#memory-btn")).toBeVisible({ timeout: 20000 });
    await expect.poll(() => page.evaluate(() => !!window.__gestureTest && !!window.__xmas), { timeout: 20000 }).toBe(true);

    // 1) 欢迎引导卡：摄像头开启后做任意手势（握拳持续 260ms）自动收起，不必找鼠标点 ×
    const welcome = page.locator("#welcome-card");
    await expect(welcome).toHaveClass(/is-visible/, { timeout: 20000 });
    const welcomeDismissed = await page.evaluate(() => {
      const gt = window.__gestureTest;
      const g = gt.gesture;
      const card = document.getElementById("welcome-card");
      const t = performance.now();
      g.handPresent = true; g.handCount = 1;
      g.mode = "fist"; g.openness = 0.1; g.point = false; g.pinch = false;
      gt.watchWelcomeGesture(t);
      const early = card.classList.contains("is-visible");
      gt.watchWelcomeGesture(t + 300);
      return { early, after: card.classList.contains("is-visible") };
    });
    expect(welcomeDismissed.early, "手势不足 260ms 不应收起欢迎卡").toBe(true);
    expect(welcomeDismissed.after, "做手势后欢迎卡应自动收起").toBe(false);

    // 2) 指尖指向「配色」按钮 → 高亮；捏合 → 按下按钮（切换配色），不会同时打开照片
    const clickResult = await page.evaluate(() => {
      const gt = window.__gestureTest;
      const g = gt.gesture;
      const btn = document.getElementById("theme-btn");
      const r = btn.getBoundingClientRect();
      const nx = (r.left + r.width / 2) / window.innerWidth;
      const ny = (r.top + r.height / 2) / window.innerHeight;
      const before = document.getElementById("theme-name").textContent;
      const t = performance.now();
      gt.resetViewerGesture();
      g.handPresent = true; g.handCount = 1;
      g.mode = "point"; g.openness = 0.7; g.pinch = false; g.point = true;
      g.pointX = nx; g.pointY = ny;
      gt.updateViewerControls(t);
      const hovered = gt.handHover() === btn && btn.classList.contains("is-hand-hover");
      // 指向 → 捏合：过渡帧不再指向，但目标保留；捏合上升沿按下按钮
      g.point = false; g.mode = "pinch"; g.pinch = true;
      gt.updateViewerControls(t + 80);
      return {
        hovered,
        before,
        after: document.getElementById("theme-name").textContent,
        viewerOpen: document.getElementById("photo-viewer").classList.contains("is-open"),
        hoverCleared: gt.handHover() === null && !btn.classList.contains("is-hand-hover"),
      };
    });
    expect(clickResult.hovered, "指向按钮应高亮该按钮").toBe(true);
    expect(clickResult.after, "捏合应触发按钮点击（切换配色）").not.toBe(clickResult.before);
    expect(clickResult.viewerOpen, "捏合点按钮不应同时打开照片").toBe(false);
    expect(clickResult.hoverCleared, "按下后应清掉悬停高亮").toBe(true);

    // 3) 指向空白处不高亮任何按钮；指向「净屏观赏」捏合进入 → 等过渡结束 → 指向「退出观赏」捏合退出
    const blankHover = await page.evaluate(() => {
      const gt = window.__gestureTest;
      const g = gt.gesture;
      const t = performance.now();
      gt.resetViewerGesture();
      g.handPresent = true; g.handCount = 1;
      // 指向画面中央（树，不是按钮）→ 没有按钮悬停
      g.point = true; g.pinch = false; g.mode = "point"; g.openness = 0.7; g.pointX = 0.5; g.pointY = 0.5;
      gt.updateViewerControls(t);
      const hover = gt.handHover();
      g.point = false;
      return hover ? hover.id || hover.tagName : null;
    });
    expect(blankHover, "指向空白处不应高亮任何按钮").toBe(null);

    // 复用同一套「指向 → 捏合」助手：把元素中心换算成镜像归一化坐标后喂给手势层
    const clickByHand = async (selector) => {
      await page.evaluate((sel) => {
        const gt = window.__gestureTest;
        const g = gt.gesture;
        const el = document.querySelector(sel);
        const r = el.getBoundingClientRect();
        const nx = (r.left + r.width / 2) / window.innerWidth;
        const ny = (r.top + r.height / 2) / window.innerHeight;
        const t = performance.now();
        gt.resetViewerGesture();
        g.handPresent = true; g.handCount = 1;
        g.point = true; g.pinch = false; g.mode = "point"; g.openness = 0.7;
        g.pointX = nx; g.pointY = ny;
        gt.updateViewerControls(t);
        const hovered = gt.handHover() === el;
        g.point = false; g.pinch = true; g.mode = "pinch";
        gt.updateViewerControls(t + 80);
        window.__handClickHovered = hovered;
      }, selector);
      return page.evaluate(() => window.__handClickHovered);
    };

    expect(await clickByHand("#cinema-btn"), "指向「净屏观赏」应高亮该按钮").toBe(true);
    await expect(page.locator("#experience")).toHaveClass(/is-cinema/, { timeout: 5000 });
    // 净屏过渡动画（顶栏淡出 260ms / 退出按钮淡入 300ms）走完，再让指尖去点「退出观赏」
    await page.waitForTimeout(450);
    const cinemaHidden = await page.evaluate(() => {
      const hidden = (sel) => {
        const el = document.querySelector(sel);
        if (!el) return true;
        const cs = getComputedStyle(el);
        return cs.visibility === "hidden" || +cs.opacity <= 0.05;
      };
      return {
        show: hidden("#show-btn"),
        theme: hidden("#theme-btn"),
        quick: hidden("#quick-actions"),
        exit: !hidden("#cinema-exit"),
      };
    });
    expect(cinemaHidden, "净屏观赏应隐藏演出 / 配色 / 快捷操作，只留退出按钮").toEqual({ show: true, theme: true, quick: true, exit: true });
    expect(await clickByHand("#cinema-exit"), "指向「退出观赏」应高亮该按钮").toBe(true);
    await expect(page.locator("#experience")).not.toHaveClass(/is-cinema/, { timeout: 5000 });
    await page.waitForTimeout(450);

    // 4) 真实手型分类：食指伸直指向 + 拇指去点食指尖（其余三指蜷着，最自然的「指尖点击」）
    //    必须判成 pinch（修复：之前 fingersCurled 会把这种姿势直接判成握拳，导致点不动照片 / 按钮）；
    //    纯指向不误判捏合；握拳不误判捏合。
    const poses = await page.evaluate(() => {
      const gt = window.__gestureTest;
      const mk = (pts) => pts.map(([x, y]) => ({ x, y, z: 0 }));
      // 21 点：0 手腕 / 1-4 拇指 / 5-8 食指 / 9-12 中指 / 13-16 无名指 / 17-20 小指
      const curled = {
        mid: [[0.50, 0.70], [0.50, 0.77], [0.50, 0.74], [0.50, 0.71]],
        ring: [[0.58, 0.72], [0.58, 0.79], [0.58, 0.76], [0.58, 0.73]],
        pinky: [[0.65, 0.76], [0.65, 0.82], [0.65, 0.79], [0.65, 0.77]],
      };
      const pointingIndex = [[0.42, 0.72], [0.42, 0.55], [0.42, 0.46], [0.42, 0.38]];
      const wrist = [0.50, 1.00];
      // 食指伸直指向 + 拇指尖贴在食指尖上
      const tapLm = mk([
        wrist,
        [0.46, 0.88], [0.43, 0.76], [0.42, 0.55], [0.42, 0.40],
        ...pointingIndex, ...curled.mid, ...curled.ring, ...curled.pinky,
      ]);
      // 食指伸直指向，拇指张开在侧面
      const pointLm = mk([
        wrist,
        [0.44, 0.86], [0.36, 0.78], [0.30, 0.68], [0.26, 0.60],
        ...pointingIndex, ...curled.mid, ...curled.ring, ...curled.pinky,
      ]);
      // 握拳：五指都蜷着，拇指搭在食指旁
      const fistLm = mk([
        wrist,
        [0.44, 0.86], [0.40, 0.80], [0.41, 0.76], [0.42, 0.72],
        [0.42, 0.72], [0.42, 0.78], [0.42, 0.76], [0.42, 0.73],
        ...curled.mid, ...curled.ring, ...curled.pinky,
      ]);
      const run = (lm) => {
        gt.clearRuleState();
        const r = gt.classifyHand(lm, 0);
        return { pinch: r.pinch, point: r.point, ok: r.ok, victory: r.victory, thumbsUp: r.thumbsUp, openness: +r.openness.toFixed(2) };
      };
      return { tap: run(tapLm), point: run(pointLm), fist: run(fistLm) };
    });
    expect(poses.tap.pinch, "食指伸直 + 拇指点食指尖（🤏 点击）应判为捏合").toBe(true);
    expect(poses.point.pinch, "拇指张开的纯指向不应判为捏合").toBe(false);
    expect(poses.point.point, "纯指向应判为指向").toBe(true);
    expect(poses.fist.pinch, "握拳不应判为捏合").toBe(false);
    expect(poses.fist.ok || poses.fist.victory || poses.fist.thumbsUp, "握拳不应误判成其它手势").toBe(false);

    // 5) 指尖命中容差：落在按钮边缘外 8px 仍命中（±6 / ±10px 补采样），离 30px 不命中；
    //    指向按钮后滑出边缘 8px 内保持悬停（防抖不闪烁），移开 40px 立即取消
    const tolerance = await page.evaluate(() => {
      const gt = window.__gestureTest;
      const g = gt.gesture;
      const btn = document.getElementById("theme-btn");
      const r = btn.getBoundingClientRect();
      const cy = (r.top + r.height / 2) / window.innerHeight;
      const near = gt.findHandTarget((r.left - 8) / window.innerWidth, cy) === btn;
      const far = gt.findHandTarget((r.left - 30) / window.innerWidth, cy) === null;
      gt.resetViewerGesture();
      g.handPresent = true; g.handCount = 1;
      g.point = true; g.pinch = false; g.mode = "point"; g.openness = 0.7;
      const t = performance.now();
      g.pointX = (r.left + r.width / 2) / window.innerWidth; g.pointY = cy;
      gt.updateViewerControls(t);
      const hov1 = gt.handHover() === btn;
      g.pointX = (r.left - 8) / window.innerWidth; g.pointY = cy;
      gt.updateViewerControls(t + 50);
      const hov2 = gt.handHover() === btn;
      g.pointX = (r.left - 40) / window.innerWidth; g.pointY = cy;
      gt.updateViewerControls(t + 100);
      const hov3 = gt.handHover();
      g.point = false;
      return { near, far, hov1, hov2, hov3: hov3 ? hov3.id || hov3.tagName : null };
    });
    expect(tolerance.near, "指尖落在按钮边缘外 8px 仍应命中（命中容差）").toBe(true);
    expect(tolerance.far, "指尖离按钮 30px 不应命中").toBe(true);
    expect(tolerance.hov1, "指向按钮应高亮").toBe(true);
    expect(tolerance.hov2, "指尖滑出按钮边缘 8px 内应保持悬停（防抖）").toBe(true);
    expect(tolerance.hov3, "指尖移开按钮 40px 应立即取消悬停").toBe(null);

    expect(pageErrors, `页面出现未捕获异常:\n${pageErrors.join("\n")}`).toEqual([]);
    expect(consoleErrors, `控制台出现错误:\n${consoleErrors.join("\n")}`).toEqual([]);
  });

  test("用例 10：布局回归（横屏请帖不裁切 · 1280 宽顶栏与手势胶囊不重叠 · 桌面 toast 不压提示行 · 净屏隐藏演出/配色 · 移动端大图幻灯片不压提示）", async ({ page }) => {
    test.setTimeout(120000);
    const { consoleErrors, pageErrors } = attachCollectors(page);
    await suppressWelcome(page);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 844, height: 390 });
    await page.goto("/?lite=1&perf=1", { waitUntil: "domcontentloaded" });
    const demoBtn = page.locator("#start-demo");
    await expect(demoBtn).toBeVisible({ timeout: 20000 });
    await page.waitForTimeout(300);

    // 1) 横屏矮窗口（844x390）：请帖可滚动、顶部不被裁到视口外、两个按钮完整可见
    const introFit = await page.evaluate(() => {
      const intro = document.getElementById("intro");
      const card = document.querySelector(".invite").getBoundingClientRect();
      const cam = document.getElementById("start-camera").getBoundingClientRect();
      const demo = document.getElementById("start-demo").getBoundingClientRect();
      const inView = (r) => r.top >= 0 && r.bottom <= innerHeight;
      return {
        top: Math.round(card.top),
        scrollable: getComputedStyle(intro).overflowY === "auto",
        camVisible: inView(cam),
        demoVisible: inView(demo),
      };
    });
    expect(introFit.scrollable, "矮窗口请帖应可滚动").toBe(true);
    expect(introFit.top, "横屏请帖顶部不应被裁到视口外").toBeGreaterThanOrEqual(0);
    expect(introFit.camVisible, "横屏下「签收礼物」按钮应在视口内").toBe(true);
    expect(introFit.demoVisible, "横屏下「直接拆开」按钮应在视口内").toBe(true);

    // 2) 1280x720 进入主场景：顶栏只留图标，与居中手势胶囊不相交
    await page.setViewportSize({ width: 1280, height: 720 });
    await demoBtn.click({ timeout: 30000 });
    await waitIntroGone(page, 30000);
    await expect(page.locator("#memory-btn")).toBeVisible({ timeout: 20000 });
    await expect.poll(() => page.evaluate(() => !!window.__gestureTest && !!window.__xmas), { timeout: 20000 }).toBe(true);
    await page.waitForTimeout(400);
    const top = await page.evaluate(() => {
      const a = document.querySelector(".top-actions").getBoundingClientRect();
      const b = document.querySelector(".gesture-pill").getBoundingClientRect();
      const hit = !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom);
      const span = document.querySelector(".icon-btn--wide span");
      return { hit, labelHidden: !span || getComputedStyle(span).display === "none" };
    });
    expect(top.hit, "1280 宽下顶栏按钮不应与手势胶囊重叠").toBe(false);
    expect(top.labelHidden, "1280 宽下顶栏按钮只留图标").toBe(true);

    // 3) 桌面 toast 不压住底部提示行
    const toastHit = await page.evaluate(() => {
      const t = document.getElementById("toast");
      t.classList.add("is-visible");
      document.getElementById("toast-text").textContent = "已把 24 张照片挂上树";
      const a = t.getBoundingClientRect();
      const b = document.querySelector(".move-hint").getBoundingClientRect();
      const hit = !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom);
      t.classList.remove("is-visible");
      return hit;
    });
    expect(toastHit, "桌面 toast 不应压住底部提示行").toBe(false);

    // 4) 净屏观赏：演出 / 配色 / 快捷操作 / 手势栏全部隐藏，只留「退出观赏」
    await page.locator("#cinema-btn").click();
    await expect(page.locator("#experience")).toHaveClass(/is-cinema/, { timeout: 5000 });
    await page.waitForTimeout(450);
    const cinema = await page.evaluate(() => {
      const hidden = (sel) => {
        const el = document.querySelector(sel);
        if (!el) return true;
        const cs = getComputedStyle(el);
        return cs.visibility === "hidden" || +cs.opacity <= 0.05;
      };
      return {
        show: hidden("#show-btn"),
        theme: hidden("#theme-btn"),
        quick: hidden("#quick-actions"),
        dock: hidden(".gesture-dock"),
        exit: !hidden("#cinema-exit"),
      };
    });
    expect(cinema).toEqual({ show: true, theme: true, quick: true, dock: true, exit: true });
    await page.locator("#cinema-exit").click();
    await expect(page.locator("#experience")).not.toHaveClass(/is-cinema/, { timeout: 5000 });
    await page.waitForTimeout(450);

    // 5) 移动端 390x844：等照片挂上 → 捏合开大图 → 幻灯片按钮不压住底部提示行
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(300);
    const countPhotos = () =>
      page.evaluate(() => {
        const x = window.__xmas;
        if (!x || !x.camera) return 0;
        let n = 0;
        x.scene.traverse((o) => {
          if (o.isMesh && o.layers.mask === 2 && o.material && o.material.map && o.material.opacity > 0.3 && o.parent && o.parent.scale.x > 0.4) n++;
        });
        return n;
      });
    await seedTestPhotos(page, 4);
    await expect.poll(countPhotos, { timeout: 30000 }).toBeGreaterThan(0);
    const opened = await page.evaluate(() => {
      const gt = window.__gestureTest;
      const g = gt.gesture;
      gt.resetViewerGesture();
      g.handPresent = true; g.handCount = 1;
      g.point = false; g.pinch = false; g.ok = false; g.victory = false; g.thumbsUp = false;
      g.mode = "open"; g.openness = 0.8;
      gt.updateViewerControls(performance.now());
      g.mode = "pinch"; g.openness = 0.7; g.pinch = true;
      gt.updateViewerControls(performance.now() + 80);
      return document.getElementById("photo-viewer").classList.contains("is-open");
    });
    expect(opened, "捏合应打开大图").toBe(true);
    const mv = await page.evaluate(() => {
      const s = document.getElementById("viewer-slideshow");
      const h = document.querySelector(".photo-viewer__hint");
      if (!s || !h) return { missing: true };
      const a = s.getBoundingClientRect();
      const b = h.getBoundingClientRect();
      return {
        hit: !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom),
        h: Math.round(a.height),
      };
    });
    expect(mv.missing, "大图应生成幻灯片按钮与底部提示").toBeUndefined();
    expect(mv.hit, "移动端大图幻灯片按钮不应压住底部提示").toBe(false);

    expect(pageErrors, `页面出现未捕获异常:\n${pageErrors.join("\n")}`).toEqual([]);
    expect(consoleErrors, `控制台出现错误:\n${consoleErrors.join("\n")}`).toEqual([]);
  });
});
