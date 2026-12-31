import { createWorld } from "./js/scene.js";
import { createAudio } from "./js/audio.js";
import { createGestureController } from "./js/gestures.js";
import { generatePosterDataUrl } from "./js/poster.js";

/**
 * 江畔跨年主控：
 *  阶段 phase: "intro" | "live" | "countdown" | "midnight"
 *  倒计时目标：下一个 1 月 1 日 00:00（本地时间），可用 ?targetOffset=毫秒 覆盖用于演示与测试。
 */

const $ = (id) => document.getElementById(id);
const appEl = $("app");

function getNextNewYear(now = new Date()) {
  const y = now.getFullYear();
  const jan1ThisYear = new Date(y, 0, 1, 0, 0, 0, 0);
  // 元旦当天全天（24 小时内）都保持「刚跨完这个新年」的庆祝目标，不跳成 2028
  return now.getTime() < jan1ThisYear.getTime() + 86400_000 ? jan1ThisYear : new Date(y + 1, 0, 1, 0, 0, 0, 0);
}

const params = new URLSearchParams(location.search);
const naturalTarget = getNextNewYear(new Date());
const naturalYear = naturalTarget.getFullYear();
let targetDate = naturalTarget;
const offsetParam = params.get("targetOffset");
// targetOffset 仅用于「演示/测试零点时刻」，新年份始终取真实的下一元旦年份，避免测出「2026 · 新年快乐」双轨穿帮
const targetYear = naturalYear;
if (offsetParam != null && Number.isFinite(Number(offsetParam))) {
  targetDate = new Date(Date.now() + Number(offsetParam));
}
let targetMs = targetDate.getTime();

function syncYearLabels() {
  document.querySelectorAll(".js-year").forEach((el) => { el.textContent = String(targetYear); });
  $("intro-eyebrow-text").textContent = `${targetYear - 1} → ${targetYear}`;
  document.title = `江畔 ${targetYear} · 跨年烟花盛典`;
}
syncYearLabels();
$("intro-cd-label").textContent = `距 ${targetYear} 年 1 月 1 日零点`;


// ---------------- 音效 ----------------
const audio = createAudio();
let soundEnabled = false;

function updateSoundButton() {
  const btn = $("btn-sound");
  btn.setAttribute("aria-pressed", String(soundEnabled));
  btn.setAttribute("aria-label", soundEnabled ? "关闭声音" : "开启声音");
}

async function setSound(on) {
  soundEnabled = await audio.setEnabled(on);
  updateSoundButton();
}

// ---------------- 3D 世界 ----------------
// 初始化即同步 LED 目标年份
const world = createWorld({
  canvas: $("scene-canvas"),
  onLaunchSound: () => { if (soundEnabled) audio.launch(); },
  onExplodeSound: (power, delay) => { if (soundEnabled) audio.explode(power, delay); },
});
world.city.setYearText(String(targetYear));

// ---------------- 轻提示（节流，不刷屏） ----------------
let toastTimer = null;
let lastToastAt = 0;
function showToast(text, duration = 2600, force = false) {
  const now = performance.now();
  if (!force && now - lastToastAt < 1300) return;
  lastToastAt = now;
  const el = $("toast");
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, duration);
}

// ---------------- 状态机与延迟时间线（跟随仿真时钟，切后台不丢失节奏） ----------------
let phase = "intro";
let simTime = 0;
const timeline = [];
function scheduleAt(delaySec, fn) {
  timeline.push({ due: simTime + delaySec, fn });
}

let zen = false;
let autoDemo = false;
let lastUserInputAt = performance.now();
let lastPointerPos = null;
let lastAutoFwAt = 0;
let lastAutoLanternAt = 0;
const AUTO_DEMO_IDLE_MS = (() => {
  const raw = Number(new URLSearchParams(window.location.search).get("demoIdle"));
  return Number.isFinite(raw) && raw >= 1500 ? raw : 20000;
})();

function setZen(on) {
  zen = Boolean(on);
  appEl.dataset.zen = String(zen);
  $("btn-zen-exit").hidden = !zen || phase === "intro";
  $("btn-zen").setAttribute("aria-label", zen ? "退出纯净观赏模式" : "纯净观赏模式");
  if (zen && $("gesture-guide")) $("gesture-guide").hidden = true;
}

// ---------------- 大屏无人值守自动演示（20s 无输入触发，任意操作立即恢复） ----------------
function stopAutoDemo() {
  if (!autoDemo) return;
  autoDemo = false;
  appEl.dataset.autoDemo = "false";
  world.controls.autoRotate = false;
  lastUserInputAt = performance.now();
}
function startAutoDemo() {
  if (autoDemo || (phase !== "live" && phase !== "intro") || cd || posterModalOpen || gestures.active || zen) return;
  autoDemo = true;
  appEl.dataset.autoDemo = "true";
  lastAutoFwAt = performance.now();
  lastAutoLanternAt = performance.now();
}
function markUserInput() {
  lastUserInputAt = performance.now();
  if (autoDemo) stopAutoDemo();
}
window.addEventListener("pointerdown", markUserInput, { passive: true });
window.addEventListener("keydown", markUserInput, { passive: true });
window.addEventListener("touchstart", markUserInput, { passive: true });
window.addEventListener("wheel", markUserInput, { passive: true });
window.addEventListener("pointermove", (e) => {
  if (lastPointerPos && Math.hypot(e.clientX - lastPointerPos.x, e.clientY - lastPointerPos.y) < 16) return;
  lastPointerPos = { x: e.clientX, y: e.clientY };
  markUserInput();
}, { passive: true });

// ---------------- 倒数与零点仪式 ----------------
function cameraAspectX() { return window.innerWidth < window.innerHeight ? 14 : 68; }
function cameraAspectY() { return window.innerWidth < window.innerHeight ? 150 : 132; }

let cd = null; // { isReal, startedAtPerf, startedSim, lastShownNum, grandPlayed:Set }
let autoTriggeredTarget = false;

function startCountdown(isReal = false) {
  if (cd) return;
  stopAutoDemo();
  closePosterModal();
  $("finale").hidden = true;
  $("intro").classList.add("is-leaving");
  setTimeout(() => { if (phase !== "intro") $("intro").hidden = true; }, 800);

  $("hud-brand").hidden = false;
  $("hud-tools").hidden = false;
  $("hud-dock").hidden = true; // 倒数期间收起底部按钮，画面纯净

  phase = "countdown";
  appEl.dataset.phase = "countdown";
  cd = {
    isReal,
    startedAtPerf: performance.now(),
    startedSim: simTime,
    lastShownNum: null,
    grandPlayed: new Set(),
  };
  $("countdown-layer").hidden = false;
  $("cd-eyebrow").innerHTML = `COUNTDOWN TO <span>${targetYear}</span>`;
  $("cd-sub").textContent = isReal ? "新岁将至 · 共迎零点" : "愿新岁 · 万事胜意";
  renderCountdownNumber(10);
  cd.lastShownNum = 10;
  world.setBuildingLed("countdown", 10, 1, String(targetYear));
  // 无人机编队拼出天空倒数数字（放在高空干净空域，与主楼 LED 联动）
  world.setDroneText("10", { x: cameraAspectX(), y: cameraAspectY(), z: -124 });
  if (soundEnabled || audio.setEnabled) {
    audio.bell(196, 0.8);
  }
}

function renderCountdownNumber(n) {
  const el = $("cd-num");
  el.textContent = String(n);
  el.classList.remove("pulse");
  void el.offsetWidth; // 重启动画
  el.classList.add("pulse");
}

function updateCountdownStep(dt) {
  if (!cd) return;
  let n;
  let secProgress;
  if (cd.isReal) {
    const remainMs = targetMs - Date.now();
    if (remainMs <= 0) {
      runMidnight(false);
      return;
    }
    n = Math.min(10, Math.ceil(remainMs / 1000));
    secProgress = (remainMs % 1000) / 1000 || 1;
  } else {
    const elapsed = (performance.now() - cd.startedAtPerf) / 1000;
    n = Math.ceil(10 - elapsed);
    if (n <= 0) {
      runMidnight(true);
      return;
    }
    secProgress = 1 - (elapsed % 1);
  }

  if (n !== cd.lastShownNum) {
    cd.lastShownNum = n;
    renderCountdownNumber(n);
    audio.tick(n);
    world.setDroneText(String(n), { x: cameraAspectX(), y: cameraAspectY(), z: -124 });
    // 后段烟花：倒数前 5 秒只两侧低位小礼花预热（不糊天空和主塔 LED）
    if (n <= 5 && n >= 2 && !cd.grandPlayed.has(n)) {
      cd.grandPlayed.add(n);
      world.launchFireworks({ count: 1, grand: false });
    }
  }
  world.setBuildingLed("countdown", n, secProgress);
}

function runMidnight(isPreview = true) {
  stopAutoDemo();
  cd = null;
  phase = "midnight";
  appEl.dataset.phase = "midnight";
  $("countdown-layer").hidden = true;
  $("hud-brand").hidden = true;
  $("hud-tools").hidden = true;
  $("hud-dock").hidden = true;
  $("finale").hidden = false;
  $("intro").hidden = true;

  world.setBuildingLed("newyear", null, 0, String(targetYear));

  // 招牌年份文字烟花（专属高层净空区），四周陪衬烟花分层错时绽放，绝不第一时间盖顶糊字
  world.celebrateTextFirework(1.08, String(targetYear));
  world.launchFireworks({ count: 2, grand: false });

  for (let i = 0; i < 5; i++) {
    scheduleAt(i * 0.32, () => {
      if (phase === "midnight") world.releaseLantern({ x: (i - 2) * 14 + (Math.random() - 0.5) * 6, z: -20 + Math.random() * 22 });
    });
  }
  audio.fanfare();

  const waves = [
    { at: 3.6, lanterns: 3, fw: { count: 3, grand: false } },
    { at: 6.8, lanterns: 4, fw: { count: 4, grand: true } },
    { at: 10.2, lanterns: 4, fw: { count: 5, grand: true } },
    { at: 14.2, lanterns: 5, fw: { count: 6, grand: true } },
  ];
  for (const w of waves) {
    scheduleAt(w.at, () => {
      if (phase !== "midnight") return;
      world.launchFireworks(w.fw);
      for (let k = 0; k < w.lanterns; k++) {
        scheduleAt(k * 0.22, () => {
          if (phase === "midnight" || phase === "live") world.releaseLantern();
        });
      }
    });
  }
}

function leaveFinaleToLive() {
  if (phase !== "midnight") return;
  phase = "live";
  appEl.dataset.phase = "live";
  $("finale").hidden = true;
  $("hud-brand").hidden = false;
  $("hud-tools").hidden = false;
  $("hud-dock").hidden = false;
  world.setDroneRing();
  world.setBuildingLed("theme");
}

// ---------------- 进入体验 ----------------
function enterExperience({ withGesture = false } = {}) {
  if (phase === "intro") {
    phase = "live";
    appEl.dataset.phase = "live";
  }
  const intro = $("intro");
  if (!intro.hidden) {
    intro.classList.add("is-leaving");
    setTimeout(() => { intro.hidden = true; }, 800);
  }
  $("hud-brand").hidden = false;
  $("hud-tools").hidden = false;
  $("hud-dock").hidden = false;
  setZen(false);
  world.enterExperience();

  if (withGesture && !gestures.active && !gestures.starting) {
    gestures.start();
  }

  markUserInput();
  // 首次进入礼花小惊喜
  world.launchFireworks({ count: 3, grand: false });
  $("dock-hint").classList.remove("is-faded");
  setTimeout(() => $("dock-hint").classList.add("is-faded"), 6500);
}

// ---------------- 基础互动动作 ----------------
function actionReleaseLantern(pos, silentToast = false) {
  world.releaseLantern(pos);
  if (soundEnabled) audio.wish();
  if (!silentToast) showToast("一盏心愿灯已升起，愿新岁如愿 ✦", 2200);
}

function actionFireworks(originScreen) {
  world.launchFireworks(originScreen ? { originScreen } : { count: 4 });
  if (!originScreen) showToast("为你绽放一轮烟花", 1800);
}

// ---------------- 手势控制器 ----------------
const gestures = createGestureController({
  previewCanvas: $("gesture-canvas"),
  onGesture(type, info) {
    if (phase === "intro") return;
    if (type === "open") {
      actionReleaseLantern(null, true);
      showToast("张开手掌 · 心愿灯升空", 1800, true);
    } else if (type === "victory") {
      actionFireworks(info && info.x != null ? { x: info.x, y: info.y } : undefined);
    } else if (type === "wave") {
      world.illuminateLanternSea();
      world.launchFireworks({ count: 3 });
      showToast("挥手 · 千灯点亮升腾", 2200, true);
    }
  },
  onAim(pt) {
    const cur = $("aim-cursor");
    if (pt && phase !== "intro") {
      cur.style.left = `${pt.x}px`;
      cur.style.top = `${pt.y}px`;
      cur.hidden = false;
    } else {
      cur.hidden = true;
    }
  },
  onStatus(status, msg) {
    const btn = $("btn-gesture");
    if (status === "active") {
      btn.setAttribute("aria-pressed", "true");
      btn.setAttribute("aria-label", "关闭手势互动");
      $("gesture-panel").hidden = false;
      $("gesture-pill").hidden = true;
      showToast("手势已开启：张手放灯 · 比耶烟花 · 挥手亮灯", 4200, true);
    } else if (status === "starting") {
      btn.setAttribute("aria-pressed", "false");
      showToast("正在请求摄像头权限…", 2600, true);
    } else if (status === "error") {
      btn.setAttribute("aria-pressed", "false");
      $("gesture-panel").hidden = true;
      $("gesture-pill").hidden = true;
      showToast(msg || "摄像头不可用，仍可直接点击放灯与放烟花", 4200, true);
    } else {
      btn.setAttribute("aria-pressed", "false");
      btn.setAttribute("aria-label", "开启手势互动");
      $("gesture-panel").hidden = true;
      $("gesture-pill").hidden = true;
      $("aim-cursor").hidden = true;
    }
  },
});

async function toggleGesture() {
  if (gestures.active) {
    gestures.stop();
  } else {
    await setSound(true);
    await gestures.start();
  }
}

// ---------------- 海报生成与弹窗 ----------------
let posterModalOpen = false;
let lastPosterUrl = null;
let posterBusy = false;

function closePosterModal() {
  posterModalOpen = false;
  $("poster-modal").hidden = true;
}

async function savePoster() {
  if (posterBusy) return;
  posterBusy = true;
  const btn = $("btn-save-poster");
  const oldText = btn.textContent;
  btn.disabled = true;
  btn.textContent = "正在生成海报…";
  try {
    if (document.fonts && document.fonts.ready) {
      await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 800))]);
    }
    const url = await generatePosterDataUrl(world, { year: targetYear });
    lastPosterUrl = url;
    $("poster-img").src = url;
    const dl = $("btn-poster-download");
    dl.href = url;
    dl.download = `${targetYear}-新年快乐-江畔跨年.png`;
    posterModalOpen = true;
    $("poster-modal").hidden = false;
  } catch (err) {
    showToast("海报生成失败，请稍后再试", 2600, true);
  } finally {
    posterBusy = false;
    btn.disabled = false;
    btn.textContent = oldText;
  }
}

// ---------------- 实时时钟与真实零点触发 ----------------
let lastClockMs = 0;
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) updateClock(performance.now(), true);
});

function updateClock(nowMs, force = false) {
  if (!force && nowMs - lastClockMs < 200) return;
  lastClockMs = nowMs;
  const remain = targetMs - Date.now();
  const fmt = (n) => String(n).padStart(2, "0");

  if (remain > 0) {
    const d = Math.floor(remain / 86400000);
    const h = Math.floor((remain % 86400000) / 3600000);
    const m = Math.floor((remain % 3600000) / 60000);
    const s = Math.floor((remain % 60000) / 1000);
    $("ic-d").textContent = fmt(d);
    $("ic-h").textContent = fmt(h);
    $("ic-m").textContent = fmt(m);
    $("ic-s").textContent = fmt(s);
    $("hud-timer").textContent = d > 0
      ? `距零点 ${d}天 ${fmt(h)}:${fmt(m)}:${fmt(s)}`
      : `距零点 ${fmt(h)}:${fmt(m)}:${fmt(s)}`;

    // 最后 10 秒自动进入全屏倒数：无论用户在首屏 intro 还是场景 live 都触发（除非已在倒数或零点祝福中）
    if (remain <= 10000 && !cd && (phase === "intro" || phase === "live") && !autoTriggeredTarget) {
      autoTriggeredTarget = true;
      startCountdown(true);
    }
  } else {
    $("ic-d").textContent = "00";
    $("ic-h").textContent = "00";
    $("ic-m").textContent = "00";
    $("ic-s").textContent = "00";
    $("hud-timer").textContent = `${targetYear} · 新年快乐`;
    $("intro-cd-label").textContent = `${targetYear} 新岁已至 · 新年快乐`;
    // 已过零点且尚未庆祝（如停在首屏跨过零点、或切后台跨过零点后切回）→ 自动补上跨年仪式（60 秒窗口内）
    if (!autoTriggeredTarget && !cd && (phase === "intro" || phase === "live") && remain > -60_000) {
      autoTriggeredTarget = true;
      runMidnight(false);
    }
  }
}

// ---------------- 画布点击：轻点夜空放烟花，轻点江面放河灯 ----------------
let downPt = null;
let worldPresetIdx = 0;
const canvas = $("scene-canvas");
canvas.addEventListener("pointerdown", (e) => {
  downPt = { x: e.clientX, y: e.clientY, t: performance.now() };
});
canvas.addEventListener("pointerup", (e) => {
  if (!downPt || phase === "intro") return;
  const moved = Math.hypot(e.clientX - downPt.x, e.clientY - downPt.y);
  downPt = null;
  if (moved > 7) return; // 拖拽视角不触发
  if (posterModalOpen) return;
  if (phase === "midnight") {
    // 祝福画面点击也放烟花，但不打断祝福文字
    actionFireworks({ x: e.clientX, y: Math.min(e.clientY, window.innerHeight * 0.52) });
    return;
  }
  const ny = e.clientY / window.innerHeight;
  if (ny < 0.64) {
    actionFireworks({ x: e.clientX, y: e.clientY });
  } else {
    // 江面：通过 3D 射线与水面求交，点哪片水面灯就从哪片水面升起（不再固定同一横排）
    world.releaseLanternAtScreen({ x: e.clientX, y: e.clientY });
    if (soundEnabled) audio.wish();
    showToast("一盏心愿灯已升起，愿新岁如愿 ✦", 2200);
  }
});

// ---------------- 按钮绑定 ----------------
$("btn-enter").addEventListener("click", async () => {
  await setSound(true);
  enterExperience({ withGesture: false });
});
$("btn-enter-gesture").addEventListener("click", async () => {
  await setSound(true);
  enterExperience({ withGesture: true });
});

$("btn-sound").addEventListener("click", () => setSound(!soundEnabled));
$("btn-gesture").addEventListener("click", toggleGesture);
$("btn-zen").addEventListener("click", () => setZen(!zen));
$("btn-zen-exit").addEventListener("click", () => setZen(false));
$("btn-fullscreen").addEventListener("click", async () => {
  try {
    if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
    else await document.exitFullscreen();
  } catch (_) {
    showToast("当前浏览器不支持或限制了全屏", 2200, true);
  }
});

$("btn-release").addEventListener("click", () => actionReleaseLantern());
$("btn-firework").addEventListener("click", () => actionFireworks());
$("btn-countdown").addEventListener("click", () => { setSound(true); startCountdown(false); });
$("btn-camera").addEventListener("click", () => {
  const name = world.setCameraPreset((worldPresetIdx = (worldPresetIdx + 1) % 3));
  showToast(`观景机位 · ${name}`, 2000);
});

$("btn-gesture-min").addEventListener("click", () => {
  $("gesture-panel").hidden = true;
  $("gesture-pill").hidden = false;
  $("gesture-guide").hidden = true;
});
$("gesture-pill").addEventListener("click", () => {
  if (!gestures.active) return;
  $("gesture-pill").hidden = true;
  $("gesture-panel").hidden = false;
});
$("btn-gesture-guide").addEventListener("click", () => {
  $("gesture-guide").hidden = !$("gesture-guide").hidden;
});

$("btn-save-poster").addEventListener("click", savePoster);
$("btn-more-fireworks").addEventListener("click", leaveFinaleToLive);
$("btn-replay-cd").addEventListener("click", () => startCountdown(false));
$("btn-poster-close").addEventListener("click", closePosterModal);
$("poster-modal").addEventListener("click", (e) => {
  if (e.target === $("poster-modal")) closePosterModal();
});

// 键盘快捷键
window.addEventListener("keydown", (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const k = e.key;
  if (k === "Escape") {
    if (posterModalOpen) { closePosterModal(); return; }
    if (zen) { setZen(false); return; }
    if (phase === "midnight") { leaveFinaleToLive(); return; }
    return;
  }
  if (phase === "intro") {
    if (k === "Enter" || k === " ") {
      e.preventDefault();
      setSound(true);
      enterExperience();
    }
    return;
  }
  if (k === " " || k === "Spacebar") { e.preventDefault(); if (!cd) actionFireworks(); }
  else if (k === "l" || k === "L") { if (!cd) actionReleaseLantern(); }
  else if (k === "c" || k === "C") { if (phase === "live") { setSound(true); startCountdown(false); } }
  else if (k === "h" || k === "H") { setZen(!zen); }
});

// ---------------- 主渲染循环 ----------------
let lastFrame = performance.now();
let bootDone = false;
let bootFallbackTimer = null;
function finishBoot() {
  if (bootDone) return;
  bootDone = true;
  if (bootFallbackTimer) { clearTimeout(bootFallbackTimer); bootFallbackTimer = null; }
  const bootEl = $("boot");
  bootEl.classList.add("is-done");
  setTimeout(() => { bootEl.hidden = true; }, 280);
  window.__nyeReady = true;
}
// 墙钟兜底：即使首帧 WebGL 编译受低端 GPU 卡顿延后，也保证 2.4s 内纯色遮罩彻底移除
bootFallbackTimer = setTimeout(finishBoot, 1400);

function frame(nowMs) {
  requestAnimationFrame(frame);
  if (document.hidden) {
    lastFrame = nowMs;
    return;
  }
  const dt = Math.min(0.05, Math.max(0.001, (nowMs - lastFrame) / 1000));
  lastFrame = nowMs;
  simTime += dt;

  // 延迟时间线
  for (let i = timeline.length - 1; i >= 0; i--) {
    if (simTime >= timeline[i].due) {
      const item = timeline.splice(i, 1)[0];
      item.fn();
    }
  }

  const pulseTarget = phase === "countdown" ? (cd && cd.lastShownNum <= 3 ? 1.0 : 0.62) : phase === "midnight" ? 0.75 : 0.0;
  const allowAmbient = phase !== "countdown";
  world.update(dt, simTime, { pulseTarget, allowAmbientFireworks: allowAmbient });
  world.render();

  gestures.update(nowMs);
  updateClock(nowMs);

  if (!bootDone) finishBoot();
}
requestAnimationFrame(frame);

// 倒数数字与真实零点触发由墙钟定时器驱动：即使低性能设备 GPU 帧耗时较长，10 秒仪式仍准点完成。
// 同一墙钟定时器同时负责大屏无人值守自动演示的进入与节奏编排。
setInterval(() => {
  if (document.hidden) return;
  if (cd) updateCountdownStep(0);
  updateClock(performance.now());
  if (phase === "live" && !cd && !posterModalOpen && !gestures.active && !zen) {
    if (!autoDemo && performance.now() - lastUserInputAt >= AUTO_DEMO_IDLE_MS) startAutoDemo();
    if (autoDemo) {
      const now = performance.now();
      if (now - lastAutoLanternAt >= 2600) { lastAutoLanternAt = now; world.releaseLantern(); }
      if (now - lastAutoFwAt >= 5200) { lastAutoFwAt = now; world.launchFireworks({ count: 3, grand: false }); }
    }
  }
}, 100);

// ---------------- PWA Service Worker ----------------
if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "127.0.0.1" || location.hostname === "localhost")) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}

// ---------------- 测试与调试钩子 ----------------
window.__nye = {
  version: "riverside-2027-v1",
  getState() {
    return {
      phase,
      zen,
      autoDemo,
      targetYear,
      soundEnabled,
      gestureActive: gestures.active,
      posterModalOpen,
      cdNum: $("cd-num").textContent,
      droneText: world.sky.droneModeValue,
      activeHeroLanterns: world.lanterns.activeHeroCount,
    };
  },
  actions: {
    enter: (opts) => enterExperience(opts),
    releaseLantern: (pos) => actionReleaseLantern(pos, true),
    fireworks: (originScreen) => actionFireworks(originScreen),
    startCountdown: () => startCountdown(false),
    celebrateNow: () => { cd = null; runMidnight(true); },
    leaveFinale: () => leaveFinaleToLive(),
    savePoster: () => savePoster(),
    setTargetOffset: (ms) => { targetMs = Date.now() + Number(ms); targetDate = new Date(targetMs); autoTriggeredTarget = false; },
    setCameraPreset: (i) => { worldPresetIdx = i; return world.setCameraPreset(i); },
  },
  world,
  get targetMs() { return targetMs; },
};
