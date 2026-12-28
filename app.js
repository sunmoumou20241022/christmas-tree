// ============================================================
// app.js — MediaPipe 手势识别 + 全部 UI 交互
// ============================================================
import { bootScene, prebootScene, isSceneReady, addPhoto, removePhoto, highlightPhoto, quality, playEntrance, nextTheme, getTheme, launchFireworks, startShow, triggerMeteorShower, setGestureFocus } from "./main.js";
import { startAmbient, sfx, isMuted, setMuted, ensureCtx } from "./audio.js";
import { gesture, photos, bus } from "./store.js";
import { initNewYear, isNewYearMode, applyEntryModeBeforeScene, handleNewYearRevealDone, isWishDialogOpen, closeWishDialog } from "./newyear.js";
import { recognize, applyTakeover, updateTrainer, initTrainer, showTrainer, resetRecognition, setPreviewMode, togglePreviewMode, config as learnConfig } from "./gesture-learn.js";

console.log("✅ app.js loaded");

/* --------------------- DOM --------------------- */
const $ = (id) => document.getElementById(id);
const root = $("experience");
const els = {
  intro: $("intro"),
  startCamera: $("start-camera"),
  startLabel: $("start-camera-label"),
  startDemo: $("start-demo"),
  loadStatus: $("load-status"),
  loadStatusText: $("load-status-text"),
  cameraPanel: $("camera-panel"),
  cameraClose: $("camera-close"),
  cameraToggle: $("camera-toggle"),
  webcam: $("webcam"),
  overlay: $("hand-overlay"),
  handCount: $("hand-count"),
  tracking: $("camera-tracking"),
  videoPlaceholder: $("video-placeholder"),
  gesturePill: $("gesture-pill"),
  gestureTitle: $("gesture-title"),
  gestureSub: $("gesture-sub"),
  gestureMeter: $("gesture-meter"),
  gestureDock: $("gesture-dock"),
  trail: $("trail-canvas"),
  fullscreen: $("fullscreen-btn"),
  soundBtn: $("sound-btn"),
  themeBtn: $("theme-btn"),
  showBtn: $("show-btn"),
  themeName: $("theme-name"),
  memoryBtn: $("memory-btn"),
  memoryPanel: $("memory-panel"),
  memoryScrim: $("panel-scrim"),
  memoryClose: $("memory-close"),
  memoryList: $("memory-list"),
  galleryEmpty: $("gallery-empty"),
  memoryCount: $("memory-count"),
  dropzone: $("dropzone"),
  fileInput: $("memory-file"),
  textInput: $("memory-text"),
  textAdd: $("memory-add-text"),
  viewer: $("photo-viewer"),
  viewerCard: $("viewer-card"),
  viewerImage: $("focus-image"),
  viewerTitle: $("viewer-title"),
  viewerTitleInput: $("viewer-title-input"),
  viewerEdit: $("viewer-edit"),
  viewerDesc: $("viewer-desc"),
  viewerClose: $("viewer-close"),
  viewerPrev: $("viewer-prev"),
  viewerNext: $("viewer-next"),
  viewerIndex: $("viewer-index"),
  viewerTotal: $("viewer-total"),
  toast: $("toast"),
  toastText: $("toast-text"),
  toastStar: $("toast-star"),
  photoLoading: $("photo-loading"),
  photoLoadingText: $("photo-loading-text"),
  dedicationName: $("dedication-name"),
  dedicationFoot: $("dedication-foot"),
  dedicationEdit: $("dedication-edit"),
  dedicationEditor: $("dedication-editor"),
  dedicationEditorScrim: $("dedication-editor-scrim"),
  dedicationEditorClose: $("dedication-editor-close"),
  dedicationEditorSave: $("dedication-editor-save"),
  dedicationInput: $("dedication-input"),
  dedicationCount: $("dedication-count"),
  dedicationPreviewName: $("dedication-preview-name"),
  wishQuote: $("wish-quote"),
  wishQuoteText: $("wish-quote-text"),
  wishQuoteEn: $("wish-quote-en"),
  cinemaBtn: $("cinema-btn"),
  cinemaExit: $("cinema-exit"),
  welcomeCard: $("welcome-card"),
  welcomeClose: $("welcome-close"),
  // 以下元素由 HTML 侧按需提供，全部 null 安全
  cameraSwitch: $("camera-switch"),
  btnWish: $("btn-wish"),
  btnFirework: $("btn-firework"),
  btnFinale: $("btn-finale"),
};

/* --------------------- 状态 --------------------- */
let handLandmarker = null;
let modelResolve;
const modelReady = new Promise((res) => { modelResolve = res; });
let modelOk = false;
let modelLoadPromise = null;   // 手势模型单次加载（点「签收礼物」后才真正开始）
let cameraStarting = false;    // 摄像头/模型开启流程进行中
let demoStarting = false;      // 已点「直接拆开」，等待入场动画
let facingMode = "user";       // 可切换：user 前置 / environment 后置
let stream = null;
let loopRunning = false;
let lastVideoTime = -1;
let overlayCtx = els.overlay.getContext("2d");
let trailCtx = els.trail.getContext("2d");
const pinchStates = [false, false];
const pointStates = [false, false];   // 指向迟滞状态，防止边界抖动
const okStates = [false, false];      // OK 迟滞状态
const victoryStates = [false, false]; // 比耶 ✌️ 迟滞状态
const thumbStates = [false, false];   // 点赞 👍 迟滞状态
// 迟滞「宽松保持」的最长时长：超过就强制过期清零。
// 根因：宽松保持条件让旧手势赖着不走，以前只有「手移出画面」的无手分支才清零，
// 所以切换手势必须把手移出去。现在超时自动过期，切换无需再移手。
const HYST_HOLD_MS = 140;
const pinchSince = [0, 0];
const pointSince = [0, 0];
const okSince = [0, 0];
const victorySince = [0, 0];
const thumbSince = [0, 0];
let viewerState = { open: false, id: null, anim: null, capAnim: null, closeAnim: null };
let viewerEditing = false;
// 幻灯片自动播放：on 为开关，timer 仅在查看器打开且播放中存活
const SLIDESHOW_INTERVAL_MS = 3500;
const slideshow = { on: false, timer: null };
let slideshowBtn = null;

// OK 文案展示状态
let wishAnimating = false;
let lastWishIndex = -1;

// 手势平滑 / 手掌旋转追踪
let smoothOpenness = 0;
let smoothScale = 1;
let lastPalmAngle = null;
let lastPalmAngleTime = 0;
let smoothSpin = 0;
let okPrev = false;          // 上一帧 OK 状态，用于边沿触发
let okCooldownUntil = 0;     // OK 触发冷却
// 扩展手势的边沿 / 冷却 / 挥手检测状态
let victoryPrev = false, thumbsUpPrev = false;
let victoryCooldownUntil = 0, thumbsUpCooldownUntil = 0, waveCooldownUntil = 0;
let waveUntil = 0;           // 挥手触发后 HUD 短暂停留的截止时间
const waveTrack = { ready: false, lastX: 0, lastAt: 0, dir: 0, flips: 0, lastFlipAt: 0 };
let lastVictoryPulse = 0, lastThumbsUpPulse = 0, lastWavePulse = 0;
let currentLandmarks = [];  // 当前帧手部关键点，供全屏追踪可视化使用
let leadHandIdx = 0;        // 主导手索引（做「9」手势检测用）
let trackingVisible = true; // 全屏追踪可视化开关（V 键切换）

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const dist2 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const now = () => performance.now();

/* ---- 减弱动态效果偏好（系统级） ---- */
const REDUCED_MOTION = (() => {
  try { return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches); }
  catch (e) { return false; }
})();
window.__xmasReducedMotion = REDUCED_MOTION;
const reducedMotion = () => !!window.__xmasReducedMotion;
try {
  const mq = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)");
  if (mq && mq.addEventListener) {
    mq.addEventListener("change", (e) => {
      window.__xmasReducedMotion = !!e.matches;
      root.classList.toggle("is-reduced-motion", !!e.matches);
    });
  }
} catch (e) { /* 老浏览器忽略 */ }
if (REDUCED_MOTION) root.classList.add("is-reduced-motion");

/* ============================================================
   One-Euro 滤波 + 置信度门控 + 连续量输出（window.__xmasPointer）
   ============================================================ */
const HAND_CONF_GATE = 0.45;   // 低于该置信度的帧不更新手势状态机

class OneEuroFilter {
  constructor(minCutoff = 1.2, beta = 0.02, dCutoff = 1.0) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.x = null;      // 低通后的值
    this.dx = null;     // 低通后的导数
    this.prevX = null;
    this.prevT = null;
  }
  static alpha(cutoff, dt) {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / dt);
  }
  filter(value, tSec) {
    let dt = this.prevT === null ? 1 / 30 : tSec - this.prevT;
    if (!(dt > 0)) dt = 1 / 60;
    dt = Math.min(dt, 0.1);
    const rawDx = this.prevX === null ? 0 : (value - this.prevX) / dt;
    const aD = OneEuroFilter.alpha(this.dCutoff, dt);
    this.dx = this.dx === null ? rawDx : aD * rawDx + (1 - aD) * this.dx;
    const cutoff = this.minCutoff + this.beta * Math.abs(this.dx);
    const aX = OneEuroFilter.alpha(cutoff, dt);
    this.x = this.x === null ? value : aX * value + (1 - aX) * this.x;
    this.prevX = value;
    this.prevT = tSec;
    return this.x;
  }
  reset() { this.x = null; this.dx = null; this.prevX = null; this.prevT = null; }
}

// 每只手槽位（0/1）× 21 个关键点 × x/y/z 各一个滤波器
const handFilters = [0, 1].map(() =>
  Array.from({ length: 21 }, () => ({
    x: new OneEuroFilter(1.2, 0.02, 1.0),
    y: new OneEuroFilter(1.2, 0.02, 1.0),
    z: new OneEuroFilter(1.2, 0.02, 1.0),
  }))
);
function resetHandFilter(slot) {
  const fs = handFilters[slot];
  if (!fs) return;
  for (const f of fs) { f.x.reset(); f.y.reset(); f.z.reset(); }
}
function resetHandFilters() { resetHandFilter(0); resetHandFilter(1); }

function filterHandLandmarks(lm, slot, tSec) {
  const fs = handFilters[slot] || handFilters[0];
  const out = new Array(lm.length);
  for (let i = 0; i < lm.length; i++) {
    const p = lm[i];
    const f = fs[i] || (fs[i] = { x: new OneEuroFilter(), y: new OneEuroFilter(), z: new OneEuroFilter() });
    out[i] = {
      x: f.x.filter(p.x, tSec),
      y: f.y.filter(p.y, tSec),
      z: f.z.filter(typeof p.z === "number" ? p.z : 0, tSec),
    };
  }
  return out;
}

/** 综合 MediaPipe 的 handedness 分数与（若提供且非零的）关键点可见度 */
function handConfidence(cats, lm) {
  let score = 1;
  if (Array.isArray(cats) && cats.length) {
    const s = Number(cats[0] && cats[0].score);
    if (Number.isFinite(s)) score = clamp(s, 0, 1);
  }
  if (lm && lm[0] && typeof lm[0].visibility === "number") {
    let sum = 0, n = 0;
    for (const k of [0, 4, 8, 12, 16, 20]) {
      const v = lm[k] && lm[k].visibility;
      // 部分版本手部关键点 visibility 恒为 0：只有确实给出正值时才参与门控
      if (typeof v === "number" && v > 0) { sum += v; n++; }
    }
    if (n) score = Math.min(score, sum / n);
  }
  return score;
}

// 每帧写入的连续控制量，main.js 读取做粒子吸引子 / 相机推拉 / 树旋转
const pointerState = { x: 0, y: 0, active: false, pinch: 0, spread: 1, rotate: 0 };
window.__xmasPointer = pointerState;
const twoHand = { ready: false, baseSpan: 0.35, baseAngle: 0 };

function updateXmasPointer(hs, leadIdx, lmList) {
  const p = pointerState;
  if (!hs || !hs.length || !lmList || !lmList.length) {
    p.active = false;
    p.pinch += (0 - p.pinch) * 0.25;
    p.spread += (1 - p.spread) * 0.15;
    p.rotate += (0 - p.rotate) * 0.2;
    twoHand.ready = false;
    return;
  }
  const idx = Math.min(leadIdx || 0, hs.length - 1);
  const lead = hs[idx] || hs[0];
  const lm = lmList[idx] || lmList[0];
  const tip = (lm && (lm[8] || lm[9])) || null;
  if (tip) {
    // 镜像后的屏幕坐标 → [-1,1]，右正、上正
    const tx = clamp(1 - 2 * tip.x, -1, 1);
    const ty = clamp(1 - 2 * tip.y, -1, 1);
    p.x += (tx - p.x) * 0.45;
    p.y += (ty - p.y) * 0.45;
  }
  // 捏合强度：拇指尖(4) ↔ 食指尖(8) 相对掌长归一化，贴近时趋近 1、张开时趋近 0
  const rawPinch = clamp((0.95 - lead.pinchRatio) / 0.62);
  p.pinch += (rawPinch - p.pinch) * 0.35;

  if (hs.length >= 2) {
    const a = hs[0].palm, b = hs[1].palm;
    const ax = 1 - a.x, ay = a.y, bx = 1 - b.x, by = b.y;
    const span = Math.hypot(bx - ax, by - ay);
    const angle = Math.atan2(-(by - ay), bx - ax);
    if (!twoHand.ready) {
      twoHand.ready = true;
      twoHand.baseSpan = Math.max(span, 0.12);
      twoHand.baseAngle = angle;
    }
    let d = angle - twoHand.baseAngle;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    const rawSpread = clamp(span / twoHand.baseSpan, 0.25, 2.5);
    p.spread += (rawSpread - p.spread) * 0.2;
    p.rotate += (d - p.rotate) * 0.25;
  } else {
    twoHand.ready = false;
    p.spread += (1 - p.spread) * 0.15;
    p.rotate += (0 - p.rotate) * 0.2;
  }
  p.active = true;
}

/**
 * 清空规则层的全部迟滞 / 冷却 / 边沿状态。
 * 快速切换手势时这些状态可能卡在旧手势上，以前只能把手移出摄像头框
 * 再放进来触发「无手分支」来清零。按 R（或训练面板的「重置识别」）直接
 * 瞬时清干净，下一帧立刻按新手势重新判定。
 */
function clearRuleState() {
  pinchStates[0] = pinchStates[1] = false;
  pointStates[0] = pointStates[1] = false;
  okStates[0] = okStates[1] = false;
  victoryStates[0] = victoryStates[1] = false;
  thumbStates[0] = thumbStates[1] = false;
  pinchSince[0] = pinchSince[1] = 0;
  pointSince[0] = pointSince[1] = 0;
  okSince[0] = okSince[1] = 0;
  victorySince[0] = victorySince[1] = 0;
  thumbSince[0] = thumbSince[1] = 0;
  okPrev = false;
  okCooldownUntil = 0;
  victoryPrev = false; thumbsUpPrev = false;
  victoryCooldownUntil = 0; thumbsUpCooldownUntil = 0; waveCooldownUntil = 0;
  waveUntil = 0;
  waveTrack.ready = false; waveTrack.flips = 0; waveTrack.dir = 0;
  lastPalmAngle = null;
  lastPalmAngleTime = 0;
  smoothSpin = 0;
  resetHandFilters();
  twoHand.ready = false;
  resetViewerGestureState();
}

function resetGestureState() {
  clearRuleState();
  smoothOpenness = 0;
  resetRecognition();           // 清 ML 侧预测/保持/边沿
  showToast("识别状态已重置 · 请重新摆手势", 1500);
}

/* --------------------- 手势调试面板（按 D 键显示/隐藏） --------------------- */
let debugOn = false;
let debugPanel = null;
function ensureDebugPanel() {
  if (debugPanel) return debugPanel;
  debugPanel = document.createElement("div");
  Object.assign(debugPanel.style, {
    position: "fixed", right: "14px", bottom: "14px", zIndex: "99999",
    background: "rgba(8,14,26,.9)", color: "#dfe9ff", padding: "11px 13px",
    borderRadius: "12px", font: "11.5px/1.65 ui-monospace, Menlo, Consolas, monospace",
    border: "1px solid rgba(160,200,255,.28)", backdropFilter: "blur(10px)",
    pointerEvents: "none", minWidth: "250px", whiteSpace: "pre-wrap",
    boxShadow: "0 10px 40px rgba(0,0,0,.45)",
  });
  document.body.appendChild(debugPanel);
  return debugPanel;
}
window.addEventListener("keydown", (e) => {
  if (e.target && /INPUT|TEXTAREA/.test(e.target.tagName)) return;
  if ((e.key === "d" || e.key === "D") && !viewerState.open) {
    debugOn = !debugOn;
    const p = ensureDebugPanel();
    p.style.display = debugOn ? "block" : "none";
    if (debugOn) showToast("手势调试面板已开启（再按 D 关闭）", 2200);
  }
  if (e.key === "v" || e.key === "V") {
    trackingVisible = !trackingVisible;
    showToast(trackingVisible ? "手势追踪可视化已开启" : "手势追踪可视化已关闭", 1800);
  }
  if (e.key === "r" || e.key === "R") {
    resetGestureState();
  }
  if (e.key === "p" || e.key === "P") {
    const on = togglePreviewMode();
    showToast(on ? "净屏观赏 · 树仍随手而动（点右上「退出观赏」或按 P 返回）" : "已退出净屏观赏", 2000);
  }
});

// 训练面板的「重置识别」按钮 → 清规则层迟滞状态（ML 侧已由面板清）
bus.on("ui:reset-gesture", clearRuleState);
function renderDebug(text) {
  if (!debugOn) return;
  ensureDebugPanel().textContent = text;
}

/* ============================================================
   一、Toast
   ============================================================ */
let toastTimer = null;
let toastClassTimer = null;
function showToast(msg, dur = 2600) {
  els.toastText.textContent = msg;
  els.toast.classList.add("is-visible");
  root.classList.add("toast-on");     // 提示条出现时让底部常驻提示暂时让位，避免两条胶囊叠在一起
  clearTimeout(toastTimer);
  clearTimeout(toastClassTimer);
  toastTimer = setTimeout(() => els.toast.classList.remove("is-visible"), dur);
  toastClassTimer = setTimeout(() => root.classList.remove("toast-on"), dur + 260);
}
bus.on("ui:toast", ({ msg, dur }) => showToast(msg, dur));

/* ============================================================
   一·二、动态样式（不修改 styles.css，统一注入 #xmas-dyn-style）
   ============================================================ */
function ensureDynStyle() {
  let style = document.getElementById("xmas-dyn-style");
  if (style) return style;
  style = document.createElement("style");
  style.id = "xmas-dyn-style";
  style.textContent = `
/* 整页拖拽上传提示（pointer-events:none，不拦截 drop 目标） */
.xmas-drop-overlay{position:fixed;inset:0;z-index:9000;display:flex;align-items:center;justify-content:center;padding:24px;background:radial-gradient(circle at 50% 40%,rgba(20,32,44,.78),rgba(3,8,14,.86));backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);opacity:0;visibility:hidden;pointer-events:none;transition:opacity .22s ease,visibility .22s ease}
.xmas-drop-overlay.is-visible{opacity:1;visibility:visible}
.xmas-drop-overlay__card{display:flex;flex-direction:column;align-items:center;gap:10px;padding:38px 46px;border:1.5px dashed rgba(240,214,160,.55);border-radius:20px;background:rgba(8,14,22,.55);box-shadow:0 24px 80px rgba(0,0,0,.5);color:#f6ecd8;text-align:center;transform:scale(.96);transition:transform .22s ease}
.xmas-drop-overlay.is-visible .xmas-drop-overlay__card{transform:scale(1)}
.xmas-drop-overlay__star{font-size:28px;line-height:1;color:#f0d6a0}
.xmas-drop-overlay__title{font-family:var(--serif-zh,Georgia,serif);font-size:17px;font-weight:500;letter-spacing:.1em}
.xmas-drop-overlay__sub{font-size:12px;letter-spacing:.08em;color:rgba(246,236,216,.68)}
/* 大图查看器：幻灯片开关按钮 */
.photo-viewer__tools{position:absolute;left:50%;bottom:max(62px,calc(env(safe-area-inset-bottom) + 46px));z-index:5;display:flex;align-items:center;justify-content:center;gap:10px;transform:translateX(-50%);pointer-events:none}
.photo-viewer__tools .photo-viewer__slide{position:static;bottom:auto;left:auto;transform:none}
.photo-viewer__slide{position:absolute;left:50%;bottom:max(62px,calc(env(safe-area-inset-bottom) + 46px));z-index:5;display:inline-flex;align-items:center;justify-content:center;gap:7px;min-height:40px;padding:0 20px;transform:translateX(-50%);border:1px solid rgba(240,214,160,.3);border-radius:999px;background:rgba(5,14,10,.42);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);color:rgba(246,236,216,.86);font-family:var(--serif-zh,Georgia,serif);font-size:12px;letter-spacing:.16em;line-height:1;cursor:pointer;opacity:0;pointer-events:none;transition:opacity .4s ease .15s,color .2s,border-color .2s,background .2s}
.photo-viewer.is-open .photo-viewer__slide{opacity:1;pointer-events:auto}
.photo-viewer__slide:hover{color:#ffe9bd;border-color:rgba(240,214,160,.65)}
.photo-viewer__slide[aria-pressed="true"]{color:#1a1206;border-color:rgba(240,214,160,.9);background:linear-gradient(135deg,#f6dca4,#e4b96e)}
.photo-viewer__slide:focus-visible{outline:2px solid rgba(240,214,160,.8);outline-offset:3px}
.photo-viewer__slide::after{content:"";position:absolute;inset:-4px}
/* 回忆面板：分享按钮 */
.memory-share{display:flex;align-items:center;justify-content:center;gap:8px;width:100%;min-height:40px;margin:16px 0 0;padding:8px 14px;border:1px solid rgba(240,214,160,.22);border-radius:12px;background:rgba(240,214,160,.04);color:rgba(246,236,216,.82);font-family:var(--serif-zh,Georgia,serif);font-size:12px;letter-spacing:.1em;line-height:1.2;cursor:pointer;transition:border-color .2s,background .2s,color .2s,transform .2s}
.memory-share:hover{border-color:rgba(240,214,160,.65);background:rgba(240,214,160,.14);color:#ffe9bd}
.memory-share:active{transform:scale(.985)}
.memory-share:focus-visible{outline:2px solid rgba(240,214,160,.8);outline-offset:2px}
/* 快捷键速查浮层 */
.shortcut-sheet{position:fixed;inset:0;z-index:9500;display:flex;align-items:center;justify-content:center;padding:20px;background:rgba(3,8,14,.74);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);font-family:var(--sans,"PingFang SC","Microsoft YaHei",sans-serif);color:#f2ead8;box-sizing:border-box}
.shortcut-sheet[hidden]{display:none}
.shortcut-sheet *{box-sizing:border-box}
.shortcut-sheet__card{width:min(760px,100%);max-height:86vh;overflow-y:auto;overscroll-behavior:contain;-webkit-overflow-scrolling:touch;padding:26px 26px 22px;border:1px solid rgba(240,214,160,.28);border-radius:18px;background:linear-gradient(160deg,rgba(16,24,34,.97),rgba(8,12,20,.97));box-shadow:0 28px 90px rgba(0,0,0,.62)}
.shortcut-sheet__head{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;margin-bottom:14px}
.shortcut-sheet__eyebrow{color:#e8c88a;font-size:12px;letter-spacing:.26em;text-transform:uppercase}
.shortcut-sheet__title{margin:6px 0 0;font-family:var(--serif-zh,Georgia,serif);font-size:19px;font-weight:500;letter-spacing:.08em;color:#fff6e2}
.shortcut-sheet__close{flex:0 0 auto;display:grid;place-items:center;width:40px;height:40px;border:1px solid rgba(240,214,160,.28);border-radius:50%;background:rgba(240,214,160,.06);color:#f2ead8;font-size:16px;line-height:1;cursor:pointer;transition:border-color .2s,color .2s,transform .2s}
.shortcut-sheet__close:hover{color:#ffe9bd;border-color:rgba(240,214,160,.65);transform:rotate(90deg)}
.shortcut-sheet__close:focus-visible{outline:2px solid rgba(240,214,160,.8);outline-offset:2px}
.shortcut-sheet__group{margin-top:16px;padding-top:14px;border-top:1px solid rgba(240,214,160,.14)}
.shortcut-sheet__group:first-of-type{margin-top:6px;padding-top:0;border-top:0}
.shortcut-sheet__group h3{margin:0 0 9px;font-size:12px;font-weight:500;letter-spacing:.2em;color:#e8c88a}
.shortcut-sheet__list{display:grid;grid-template-columns:repeat(auto-fit,minmax(250px,1fr));gap:9px 20px;margin:0;padding:0;list-style:none}
.shortcut-sheet__list li{display:flex;align-items:center;gap:11px;font-size:12.5px;line-height:1.6;color:rgba(242,234,216,.88)}
.shortcut-sheet__list kbd{flex:0 0 112px;width:112px;min-height:28px;box-sizing:border-box;padding:3px 8px;border:1px solid rgba(240,214,160,.3);border-radius:6px;background:rgba(240,214,160,.08);color:#f0d6a0;font-family:inherit;font-size:12px;text-align:center;white-space:nowrap}
.shortcut-sheet__foot{margin:18px 0 0;font-size:12px;letter-spacing:.06em;color:rgba(242,234,216,.55);text-align:center}
@media (max-width:720px){
  .photo-viewer__tools{bottom:max(76px,calc(env(safe-area-inset-bottom) + 56px));gap:8px}
  .photo-viewer__tools .photo-viewer__slide{padding:0 16px;font-size:12px}
}
@media (max-width:520px){
  .shortcut-sheet{padding:12px}
  .shortcut-sheet__card{padding:20px 16px 18px;max-height:84vh}
  .shortcut-sheet__list kbd{flex-basis:92px;width:92px}
  .shortcut-sheet__list{grid-template-columns:1fr;gap:6px}
  .shortcut-sheet__title{font-size:17px}
}
/* 分享弹层（二维码 + 链接 + 复制 + 系统分享） */
.share-dialog{position:fixed;inset:0;z-index:9600;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(3,8,14,.78);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);font-family:var(--sans,"PingFang SC","Microsoft YaHei",sans-serif);color:#f2ead8;box-sizing:border-box}
.share-dialog[hidden]{display:none!important}
.share-dialog *{box-sizing:border-box}
.share-dialog [hidden]{display:none!important}
.share-dialog__card{position:relative;width:min(420px,100%);max-height:88vh;overflow-y:auto;overscroll-behavior:contain;-webkit-overflow-scrolling:touch;padding:26px 24px 22px;border:1px solid rgba(240,214,160,.3);border-radius:20px;background:radial-gradient(ellipse 90% 46% at 50% 0%,rgba(240,214,160,.09),transparent 70%),linear-gradient(160deg,rgba(16,24,34,.98),rgba(8,12,20,.98));box-shadow:0 28px 90px rgba(0,0,0,.62),0 1px 0 rgba(255,236,200,.08) inset;text-align:center;animation:share-dialog-in .24s ease-out}
@keyframes share-dialog-in{from{opacity:0;transform:translateY(10px) scale(.97)}to{opacity:1;transform:none}}
.share-dialog__close{position:absolute;top:12px;right:12px;display:grid;place-items:center;width:44px;height:44px;border:1px solid rgba(240,214,160,.24);border-radius:50%;background:rgba(240,214,160,.05);color:#f2ead8;font-size:20px;line-height:1;cursor:pointer;transition:border-color .2s,color .2s,transform .2s}
.share-dialog__close:hover{color:#ffe9bd;border-color:rgba(240,214,160,.65);transform:rotate(90deg)}
.share-dialog__close:focus-visible{outline:2px solid rgba(240,214,160,.85);outline-offset:2px}
.share-dialog__eyebrow{font-family:Georgia,"Times New Roman",serif;font-size:12px;letter-spacing:.26em;text-transform:uppercase;color:#e8c88a}
.share-dialog__title{margin:6px 0 0;font-family:var(--serif-zh,Georgia,serif);font-size:20px;font-weight:500;letter-spacing:.06em;color:#fff6e2}
.share-dialog__lead{margin:8px auto 0;max-width:32em;font-size:12.5px;line-height:1.75;letter-spacing:.03em;color:rgba(242,234,216,.84)}
.share-dialog__qr{display:flex;align-items:center;justify-content:center;width:204px;max-width:100%;aspect-ratio:1/1;margin:16px auto 0;padding:14px;border-radius:14px;background:#fffaf0;border:1px solid rgba(240,214,160,.6);box-shadow:0 0 0 4px rgba(240,214,160,.08),0 12px 30px rgba(0,0,0,.42)}
.share-dialog__qr.is-loading::before{content:"";width:22px;height:22px;border:2px solid rgba(11,26,18,.18);border-top-color:#0b1a12;border-radius:50%;animation:share-qr-spin .8s linear infinite}
@keyframes share-qr-spin{to{transform:rotate(360deg)}}
.share-dialog__qr-svg{display:block;width:100%;height:auto;shape-rendering:crispEdges}
.share-dialog__qr-tip{margin:9px 0 0;font-size:12px;letter-spacing:.05em;color:rgba(242,234,216,.8)}
.share-dialog__row{display:flex;align-items:stretch;gap:8px;margin-top:16px}
.share-dialog__url{flex:1 1 auto;min-width:0;min-height:46px;padding:10px 12px;border:1px solid rgba(240,214,160,.22);border-radius:12px;background:rgba(3,8,12,.72);color:rgba(246,236,216,.88);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;line-height:1.5;text-overflow:ellipsis}
.share-dialog__url:focus-visible{outline:2px solid rgba(240,214,160,.85);outline-offset:2px;border-color:rgba(240,214,160,.7)}
.share-dialog__copy{flex:0 0 auto;min-height:46px;min-width:96px;padding:0 16px;border:1px solid rgba(240,214,160,.7);border-radius:12px;background:linear-gradient(180deg,#ffe7b4 0%,#e9c27c 52%,#cfa159 100%);color:#1a1206;font-family:var(--serif-zh,Georgia,serif);font-size:13px;font-weight:600;letter-spacing:.04em;line-height:1.2;white-space:nowrap;cursor:pointer;transition:filter .2s,transform .2s,background .2s,color .2s}
.share-dialog__copy:hover{filter:brightness(1.06)}
.share-dialog__copy:active{transform:scale(.98)}
.share-dialog__copy:focus-visible{outline:2px solid rgba(255,236,200,.95);outline-offset:3px}
.share-dialog__copy.is-ok{background:linear-gradient(180deg,#e6f5d8 0%,#b9dca0 52%,#93bf78 100%);border-color:rgba(230,250,215,.8);color:#12240f}
.share-dialog__copy.is-err{background:linear-gradient(180deg,#ffd9d2 0%,#f0a79c 52%,#d98276 100%);border-color:rgba(255,220,214,.8);color:#2a0d0d}
.share-dialog__native{display:flex;align-items:center;justify-content:center;width:100%;min-height:44px;margin-top:10px;padding:0 16px;border:1px solid rgba(240,214,160,.32);border-radius:12px;background:rgba(240,214,160,.06);color:#f0d6a0;font-family:var(--serif-zh,Georgia,serif);font-size:13px;letter-spacing:.06em;cursor:pointer;transition:border-color .2s,background .2s,color .2s}
.share-dialog__native:hover{border-color:rgba(240,214,160,.65);background:rgba(240,214,160,.12);color:#ffe9bd}
.share-dialog__native:focus-visible{outline:2px solid rgba(240,214,160,.85);outline-offset:2px}
.share-dialog__status{min-height:1.5em;margin:10px 0 0;font-size:12px;line-height:1.6;letter-spacing:.04em;color:rgba(242,234,216,.72)}
.share-dialog__status.is-ok{color:#cfe8b8}
.share-dialog__status.is-err{color:#ffb4a8}
@media (max-width:420px){
  .share-dialog{padding:12px}
  .share-dialog__card{padding:22px 16px 18px;border-radius:16px}
  .share-dialog__qr{width:180px;margin-top:14px}
  .share-dialog__row{flex-direction:column}
  .share-dialog__copy{width:100%}
  .share-dialog__close{top:8px;right:8px}
}
@media (prefers-reduced-motion:reduce){
  .share-dialog__card{animation:none}
  .share-dialog__qr.is-loading::before{animation:none}
  .share-dialog__close,.share-dialog__copy,.share-dialog__native{transition:none}
}
`;
  document.head.appendChild(style);
  return style;
}
ensureDynStyle();

/* ============================================================
   一·五、题字（To: xxx）—— 编辑 / 自适应字号 / 本地保存
   ============================================================ */
const DEDICATION_KEY = "xmas-dedication-v1";
let dedicationText = "亲爱的";

// 依据字数与中文占比计算合适的字号，保证长文本不会撑破容器或遮挡圣诞树
function fitName(el, text) {
  const chars = [...(text || "")];
  const n = chars.length;
  // 中文/全角按 1 个宽字符计，英文数字按 0.58 计，得到「视觉宽度」
  const width = chars.reduce((s, c) => s + (/[\u2E80-\u9FFF\uFF00-\uFFEF]/.test(c) ? 1 : 0.58), 0) || 1;
  const isNarrow = window.innerWidth <= 720;
  const maxFont = isNarrow ? 28 : 44;
  const minFont = isNarrow ? 15 : 16;
  // 单行能容纳的视觉字符数（随屏宽变化）；超出后按行数与宽度综合缩小
  const maxLineWidth = isNarrow ? 7 : 9;
  let size = maxFont;
  if (width > maxLineWidth) {
    // 目标：控制在约 3 行内，同时字号不低于 minFont
    size = (maxFont * maxLineWidth * 3) / (width * 2.0);
  }
  size = Math.max(minFont, Math.min(maxFont, Math.round(size)));
  el.style.setProperty("--name-size", size + "px");
  // 长文本改为左对齐更整齐，短文本保持自然
  el.style.letterSpacing = n > 24 ? "0.01em" : "0.03em";
}

function applyDedication(text) {
  dedicationText = (text ?? "").trim();
  els.dedicationName.textContent = dedicationText;
  els.dedicationPreviewName.textContent = dedicationText;
  fitName(els.dedicationName, dedicationText);
  fitName(els.dedicationPreviewName, dedicationText);
}

function saveDedication() {
  const value = els.dedicationInput.value.trim();
  applyDedication(value);
  try { localStorage.setItem(DEDICATION_KEY, dedicationText); } catch (e) { /* 隐私模式下忽略 */ }
  closeDedicationEditor();
  showToast(value ? "这份心意，已刻上这棵树 ✦" : "已清空题字", 2600);
}

function openDedicationEditor() {
  els.dedicationInput.value = dedicationText;
  updateDedicationCount();
  fitName(els.dedicationPreviewName, dedicationText);
  els.dedicationEditor.classList.add("is-open");
  root.classList.add("panel-open");
  pushDialog(dialogElFor(els.dedicationEditor), { initialFocus: els.dedicationInput });
  setTimeout(() => { els.dedicationInput.focus(); els.dedicationInput.setSelectionRange(999, 999); }, 260);
}
function closeDedicationEditor() {
  const wasOpen = els.dedicationEditor.classList.contains("is-open");
  els.dedicationEditor.classList.remove("is-open");
  root.classList.remove("panel-open");
  if (wasOpen) popDialog(dialogElFor(els.dedicationEditor));
}
function updateDedicationCount() {
  const n = els.dedicationInput.value.length;
  els.dedicationCount.textContent = n + " 字";
}

els.dedicationEdit.addEventListener("click", (e) => { e.stopPropagation(); openDedicationEditor(); });
els.dedicationEditorClose.addEventListener("click", closeDedicationEditor);
els.dedicationEditorScrim.addEventListener("click", closeDedicationEditor);
els.dedicationEditorSave.addEventListener("click", saveDedication);
els.dedicationInput.addEventListener("input", () => {
  updateDedicationCount();
  fitName(els.dedicationPreviewName, els.dedicationInput.value);
  els.dedicationPreviewName.textContent = els.dedicationInput.value;
});
els.dedicationInput.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === "Enter") { e.preventDefault(); saveDedication(); }
});
window.addEventListener("resize", () => {
  fitName(els.dedicationName, dedicationText);
  if (els.dedicationEditor.classList.contains("is-open")) fitName(els.dedicationPreviewName, els.dedicationInput.value);
});

// 初始化：读取本地保存的题字
(() => {
  let saved = "亲爱的";
  try { saved = localStorage.getItem(DEDICATION_KEY) ?? "亲爱的"; } catch (e) { /* 忽略 */ }
  applyDedication(saved);
})();

/* ============================================================
   二、加载手部模型
   ============================================================ */
function setStatus(text, kind = "") {
  els.loadStatusText.textContent = text;
  els.loadStatus.classList.toggle("is-ready", kind === "ready");
  els.loadStatus.classList.toggle("is-error", kind === "error");
}

// 手势识别模型（MediaPipe wasm + task，约 17 MB）只在用户点「签收礼物」后按需加载；
// 顶层不再调用，选「先不开启摄像头」的漫游路径不会发出任何 MediaPipe 网络请求。
let visionModulePromise = null;
function loadVisionModule() {
  if (!visionModulePromise) {
    visionModulePromise = import("./vendor/mediapipe/vision_bundle.mjs")
      .catch((e) => { visionModulePromise = null; throw e; });
  }
  return visionModulePromise;
}

// 手机 / 平板识别：决定手势模型用 CPU 还是 GPU 推理，以及推理节流
const IS_MOBILE_DEVICE = (() => {
  try {
    const ua = navigator.userAgent || "";
    if (/Android|iPhone|iPad|iPod|Mobile|HarmonyOS/i.test(ua)) return true;
    return (navigator.maxTouchPoints || 0) > 1 && window.matchMedia("(pointer: coarse)").matches;
  } catch (e) { return false; }
})();
const MODEL_STALL_TIMEOUT_MS = 30000;  // 模型 / 引擎 30 秒没有任何进展才算超时（弱网下只要在动就不打断）
const CAMERA_OPEN_TIMEOUT_MS = 15000;  // 权限弹窗被忽略 / 系统无响应时不要无限等待

/** 带进度的模型下载：7.8MB 的 hand_landmarker.task 在手机上可能几十秒，必须让用户看到在动 */
async function fetchModelBuffer(url, onProgress) {
  const res = await fetch(url, { credentials: "same-origin" });
  if (!res.ok) throw new Error("模型下载失败 HTTP " + res.status);
  // 服务器若启用 gzip/br，Content-Length 是压缩后大小、body 是解压后字节，不能拿来做分母
  const enc = (res.headers.get("Content-Encoding") || "").toLowerCase();
  const total = (!enc || enc === "identity") ? Number(res.headers.get("Content-Length") || 0) : 0;
  if (!res.body || typeof res.body.getReader !== "function") {
    const buf = new Uint8Array(await res.arrayBuffer());
    onProgress?.(1, buf.length);
    return buf;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let got = 0, lastReport = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    const now = performance.now();
    if (now - lastReport > 80) {
      lastReport = now;
      onProgress?.(total > 0 ? Math.min(1, got / total) : -1, got);
    }
  }
  const out = new Uint8Array(got);
  let off = 0;
  for (const c of chunks) { out.set(c, off); off += c.length; }
  onProgress?.(1, got);
  return out;
}

let modelLoadSeq = 0;
let modelLastTick = 0;
function touchModel() { modelLastTick = performance.now(); }

function ensureHandModel() {
  if (handLandmarker) return Promise.resolve(true);
  if (modelLoadPromise) return modelLoadPromise;
  touchModel();
  modelLoadPromise = new Promise((resolve) => {
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      clearInterval(watch);
      resolve(ok);
    };
    // 看门狗：只有「连续 30 秒没有任何进展」才判超时，弱网下下载在动就不会被误杀
    const watch = setInterval(() => {
      if (performance.now() - modelLastTick <= MODEL_STALL_TIMEOUT_MS) return;
      modelLoadSeq++;              // 作废仍在后台进行的加载
      modelLoadPromise = null;
      modelOk = false;
      setStatus("手势识别加载超时 · 可重试，或点「先不开启摄像头」直接拆开", "error");
      showToast("手势识别加载超时，可以重试，或先不开启摄像头直接拆开", 4600);
      finish(false);
    }, 2000);
    loadHandModel().then((r) => {
      if (settled) return;
      if (!r) modelLoadPromise = null;
      finish(r === true);
    });
  });
  return modelLoadPromise;
}

async function loadHandModel() {
  const seq = ++modelLoadSeq;
  const alive = () => seq === modelLoadSeq;
  let engineTimer = null;
  touchModel();
  setStatus("正在准备手势识别…");
  const opts = (delegate, modelAssetBuffer) => ({
    baseOptions: { modelAssetBuffer, delegate },
    numHands: 2,
    runningMode: "VIDEO",
    minHandDetectionConfidence: 0.55,
    minHandPresenceConfidence: 0.55,
    minTrackingConfidence: 0.5,
  });
  try {
    const mod = await loadVisionModule();
    if (!alive()) return false;
    const { HandLandmarker, FilesetResolver } = mod;
    touchModel();
    // 模型（7.8MB）与 WASM 引擎（约 9.5MB）并行下载，弱网下总耗时减半
    const visionTask = FilesetResolver.forVisionTasks("./vendor/mediapipe/wasm");
    visionTask.catch(() => {});    // 避免在等模型期间出现未处理的 rejection
    const buf = await fetchModelBuffer("./hand_landmarker.task", (p, got) => {
      if (!alive()) return;
      touchModel();
      if (p < 0) setStatus(`正在准备手势识别… 已下载 ${(got / 1048576).toFixed(1)} MB`);
      else setStatus(`正在准备手势识别… ${Math.round(p * 100)}%`);
    });
    if (!alive()) return false;
    touchModel();
    // WASM 引擎由 MediaPipe 内部下载、拿不到进度：按秒提示已用时间；每秒续期，最多续到 120s 防止真卡死
    const engineStart = performance.now();
    setStatus("正在加载手势引擎… 0s");
    engineTimer = setInterval(() => {
      if (!alive()) return;
      const el = performance.now() - engineStart;
      setStatus(`正在加载手势引擎… ${Math.round(el / 1000)}s`);
      if (el < 120000) touchModel();
    }, 1000);
    const vision = await visionTask;
    clearInterval(engineTimer); engineTimer = null;
    if (!alive()) return false;
    touchModel();
    // 手机端直接用 CPU：GPU delegate 在部分手机浏览器上初始化慢甚至挂起，
    // 且与主场景共用 GPU 容易触发内存/上下文问题；CPU 推理足够实时。
    const delegates = IS_MOBILE_DEVICE ? ["CPU"] : ["GPU", "CPU"];
    let lastErr = null;
    for (const delegate of delegates) {
      try {
        // GPU 失败后需要重新获取 wasm 文件集，否则 GPU 上下文可能已污染
        const vs = delegate === "GPU" ? vision : await FilesetResolver.forVisionTasks("./vendor/mediapipe/wasm");
        const lm = await HandLandmarker.createFromOptions(vs, opts(delegate, buf.slice()));
        if (!alive()) { try { lm.close?.(); } catch (e) { /* 忽略 */ } return false; }
        handLandmarker = lm;
        break;
      } catch (e) {
        lastErr = e;
        console.warn(`手势模型 ${delegate} 初始化失败`, e);
      }
    }
    if (!handLandmarker) throw lastErr || new Error("hand model init failed");
    modelOk = true;
    setStatus("手势识别已就绪 · 点击签收，用手势拆开", "ready");
    return true;
  } catch (err) {
    console.error("手势模型加载失败", err);
    modelOk = false;
    if (alive()) {
      modelLoadPromise = null;   // 允许再次点击时重试
      setStatus("手势识别暂时没能就绪 · 可重试，或点「先不开启摄像头」直接拆开", "error");
      showToast("手势识别没能加载成功，网络受限时可以先不开启摄像头，直接拆开礼物", 5200);
    }
    return false;
  } finally {
    if (engineTimer) clearInterval(engineTimer);
    modelResolve?.(modelOk);
  }
}
// 首屏状态提示：模型要等用户点「签收礼物」后才开始加载
setStatus("点击「签收礼物」后准备手势识别，也可以直接拆开");

/* ============================================================
   三、手势分类
   ============================================================ */
const CONNECTIONS = [
  [0,1],[1,2],[2,3],[3,4],
  [0,5],[5,6],[6,7],[7,8],
  [5,9],[9,10],[10,11],[11,12],
  [9,13],[13,14],[14,15],[15,16],
  [13,17],[17,18],[18,19],[19,20],[0,17],
];

function angleAt(a, b, c) {
  const v1x = a.x - b.x, v1y = a.y - b.y;
  const v2x = c.x - b.x, v2y = c.y - b.y;
  const m = Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y) || 1e-6;
  return Math.acos(clamp((v1x * v2x + v1y * v2y) / m, -1, 1)) * 180 / Math.PI;
}

function classifyHand(lm, handIdx) {
  const wrist = lm[0];
  const scale = Math.max(dist2(wrist, lm[9]), 0.02);
  const fingers = [[5,6,8], [9,10,12], [13,14,16], [17,18,20]];
  let total = 0;
  const exts = [];
  for (const [mcp, pip, tip] of fingers) {
    // ① 角度法：mcp-pip-tip 夹角，越接近 180° 越直
    const deg = angleAt(lm[mcp], lm[pip], lm[tip]);
    const angleExt = clamp((deg - 60) / 82);            // 60°→0, 142°→1
    // ② 距离法：指尖到手腕 / 指根到手腕。伸直时比值明显 >1，弯曲时接近 1
    const mcpD = dist2(lm[mcp], wrist);
    const tipD = dist2(lm[tip], wrist);
    const distExt = clamp((tipD / (mcpD + 1e-6) - 1.08) / 0.55); // 1.08→0, 1.63→1
    // 融合：角度为主、距离为辅，互补两种失效姿态（侧对镜头 / 指向镜头）
    const e = clamp(angleExt * 0.7 + distExt * 0.3);
    exts.push(e);
    total += e;
  }
  const openness = total / 4;

  const idx = exts[0];
  const othersMax = Math.max(exts[1], exts[2], exts[3]);
  const othersAvg = (exts[1] + exts[2] + exts[3]) / 3;

  // 食指在 PIP 关节处的弯曲角：伸直约 165°
  const indexBend = angleAt(lm[5], lm[6], lm[8]);
  // 食指指尖相对其余三指尖的「伸出距离」——比 2D 角度更抗手掌侧转
  const tipD = [8, 12, 16, 20].map((i) => dist2(lm[i], wrist));
  const indexReach = tipD[0] / ((tipD[1] + tipD[2] + tipD[3]) / 3 + 1e-6);

  // —— 拇指状态：拇指尖(4)到小指根(17)的距离相对掌长，判断拇指是否张开 ——
  const thumbSpread = dist2(lm[4], lm[17]) / scale;
  const thumbOpen = thumbSpread > 0.95;

  // 捏合：拇指尖与食指尖贴近，**且其余手指不是全弯**（全弯=握拳，必须排除）
  // 这是修复「握拳被误判为捏合」的关键：握拳时拇指搭在食指上距离也很近，
  // 但握拳的三指 exts 都很低；真正的捏合/OK 其余三指是伸开的。
  const pinchRatio = dist2(lm[4], lm[8]) / scale;
  const fingersCurled = othersAvg < 0.34;   // 其余三指基本都弯着 → 视为握拳倾向
  const tHand = performance.now();
  const wasPinch = pinchStates[handIdx];
  // 严格进入 / 宽松保持；宽松保持超过 HYST_HOLD_MS 未再满足严格条件 → 强制过期
  const pinchStrict = pinchRatio < 0.38;
  let pinch = wasPinch ? pinchRatio < 0.55 : pinchStrict;
  if (pinchStrict) pinchSince[handIdx] = tHand;
  else if (wasPinch && tHand - pinchSince[handIdx] > HYST_HOLD_MS) pinch = false;
  // 「指尖点击」：食指保持伸直指向，拇指去点食指尖 —— 其余三指自然是蜷着的（形似 🤏）。
  // 之前 fingersCurled 会把这种最自然的点击姿势直接判成握拳，导致「指尖点不了照片 / 按钮」。
  // 只要食指仍伸直（indexBend 大、且比其余三指明显伸得更远），就允许捏合；
  // 握拳时食指是弯的（indexBend 小、indexReach≈1）不会误判，OK 手势则由后面的 ok 优先级压制。
  const indexStraight = indexBend > 128 && indexReach > 1.12;
  const tapPinch = indexStraight && (wasPinch ? pinchRatio < 0.60 : pinchRatio < 0.42);
  if (tapPinch) {
    pinch = true;
    if (pinchRatio < 0.42) pinchSince[handIdx] = tHand;
  } else if (fingersCurled) {
    pinch = false;                          // 握拳优先，绝不判为捏合
  }
  pinchStates[handIdx] = pinch;

  // 标准 OK 手势：拇指(4)+食指(8)捏成圈，中指(12)/无名指(16)/小指(20)三指伸直向上。
  //   判据：圈(拇指食指近) + 中无小三指伸直 + 食指相对弯曲（凑向拇指成圈）。
  //   带迟滞防止抖动。
  const ringClosed = pinchRatio < 0.55;                 // 拇指食指成圈
  const threeFingersUp = exts[1] > 0.52 && exts[2] > 0.52 && exts[3] > 0.52;
  const okCircle = ringClosed && threeFingersUp;
  const wasOk = okStates[handIdx];
  const okStrict = okCircle;
  const okLoose = pinchRatio < 0.68 && exts[1] > 0.44 && exts[2] > 0.44 && exts[3] > 0.44;
  let ok = wasOk ? okLoose : okStrict;
  if (okStrict) okSince[handIdx] = tHand;
  else if (wasOk && tHand - okSince[handIdx] > HYST_HOLD_MS) ok = false;

  // 指向（伸食指）：食指指尖明显比其余三指伸得更远，且食指关节够直。
  //   这样即使手掌侧转/其余三指自然半弯，也能稳定识别，不再被误判为「旋掌」。
  //   带迟滞防抖：进入严格、保持宽松。
  const wasPoint = pointStates[handIdx];
  const pointOk = indexBend > 145 && indexReach > 1.22 && idx > othersMax + 0.06;
  const pointKeep = indexBend > 132 && indexReach > 1.14 && idx > othersMax + 0.02;
  let point = wasPoint ? pointKeep : pointOk;
  if (pointOk) pointSince[handIdx] = tHand;
  else if (wasPoint && tHand - pointSince[handIdx] > HYST_HOLD_MS) point = false;
  pointStates[handIdx] = point;

  // 比耶 ✌️：食指 + 中指伸直且分开，无名指 + 小指弯曲。
  //   和「张开」的区别在后两指是否弯曲；和「指向」的区别在中指也伸直了；
  //   和「OK」的区别在中指是直的（OK 的圈靠拇指食指，无名指小指也伸着）。
  const vSignSpread = dist2(lm[8], lm[12]) / scale;    // 食指 / 中指指尖间距（防并拢成「两指并拢」）
  const vStrict = exts[0] > 0.60 && exts[1] > 0.60 && exts[2] < 0.42 && exts[3] < 0.42 && vSignSpread > 0.42;
  const vLoose = exts[0] > 0.48 && exts[1] > 0.48 && exts[2] < 0.52 && exts[3] < 0.52;
  const wasVictory = victoryStates[handIdx];
  let victory = wasVictory ? vLoose : vStrict;
  if (vStrict) victorySince[handIdx] = tHand;
  else if (wasVictory && tHand - victorySince[handIdx] > HYST_HOLD_MS) victory = false;

  // 点赞 👍：四指全部握拢，拇指伸直朝上。
  //   thumbLen  = 拇指 MCP(2)→指尖(4) 长度 / 掌长：伸直约 0.45–0.65，蜷起时更短；
  //   thumbUp   = 指尖比 MCP 高出多少（图像坐标 y 向下，所以用 2.y − 4.y）；
  //   aboveIdx  = 拇指尖高过食指根(5)多少，排除「握拳但拇指横搭在侧面」的误判。
  const thumbLen = dist2(lm[2], lm[4]) / scale;
  const thumbUp = (lm[2].y - lm[4].y) / scale;
  const aboveIdx = (lm[5].y - lm[4].y) / scale;
  const thStrict = exts[0] < 0.34 && exts[1] < 0.34 && exts[2] < 0.34 && exts[3] < 0.34 &&
    thumbLen > 0.46 && thumbUp > 0.30 && aboveIdx > 0.10;
  const thLoose = exts[0] < 0.44 && exts[1] < 0.44 && exts[2] < 0.44 && exts[3] < 0.44 &&
    thumbLen > 0.36 && thumbUp > 0.18 && aboveIdx > 0.02;
  const wasThumb = thumbStates[handIdx];
  let thumbsUp = wasThumb ? thLoose : thStrict;
  if (thStrict) thumbSince[handIdx] = tHand;
  else if (wasThumb && tHand - thumbSince[handIdx] > HYST_HOLD_MS) thumbsUp = false;

  // 互斥：OK(心愿文案) 优先，抑制指向/捏合/比耶/点赞；比耶优先于点赞，避免一个手势触发多种效果。
  if (ok) { point = false; pinch = false; victory = false; thumbsUp = false; }
  else if (victory) { pinch = false; point = false; thumbsUp = false; }
  else if (thumbsUp) { pinch = false; point = false; }
  okStates[handIdx] = ok;
  victoryStates[handIdx] = victory;
  thumbStates[handIdx] = thumbsUp;

  const cx = (lm[0].x + lm[5].x + lm[9].x + lm[13].x + lm[17].x) / 5;
  const cy = (lm[0].y + lm[5].y + lm[9].y + lm[13].y + lm[17].y) / 5;

  // 手掌朝向角：融合「掌宽横轴(5→17)」与「掌长主轴(0→9)」，
  // 单用横轴在手腕翻转时角度变化不连续，融合后两个方向都稳定对称。
  const ax = lm[17].x - lm[5].x, ay = lm[17].y - lm[5].y;      // 横轴
  const bx = lm[9].x - lm[0].x, by = lm[9].y - lm[0].y;        // 主轴
  // 主轴绕横轴的关系：取主轴相对横轴旋转 90° 的朝向，取二者均值
  const angleH = Math.atan2(ay, ax);
  const angleL = Math.atan2(by, bx) - Math.PI / 2;
  // 处理角度环绕后求均值
  let diff = angleL - angleH;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  const palmAngle = angleH + diff * 0.5;

  return {
    openness, pinch, point, ok, victory, thumbsUp, indexBend, indexReach, palmAngle, exts, thumbOpen, pinchRatio,
    palm: { x: cx, y: cy },
    pinchPoint: { x: (lm[4].x + lm[8].x) / 2, y: (lm[4].y + lm[8].y) / 2 },
    index: { x: lm[8].x, y: lm[8].y },
    pip8: lm[6], mcp8: lm[5], dip8: lm[7], thumbTip: lm[4],
  };
}

function updateGesture(results) {
  const rawList = results.landmarks || [];
  const handedness = results.handedness || results.handednesses || [];
  const tSec = now() / 1000;

  // —— 置信度门控：handedness 分数 / 关键点可见度太低的帧不参与手势状态机 ——
  const gated = [];
  for (let i = 0; i < rawList.length; i++) {
    if (handConfidence(handedness[i], rawList[i]) >= HAND_CONF_GATE) gated.push({ lm: rawList[i], slot: i });
  }

  if (rawList.length > 0 && gated.length === 0) {
    // 画面里有手但置信度不足：冻结离散手势状态（不触发任何新手势），连续量缓慢回落
    gesture.handCount = rawList.length;
    gesture.handPresent = true;
    smoothOpenness += (0 - smoothOpenness) * 0.05;
    smoothScale += (1 - smoothScale) * 0.05;
    smoothSpin *= 0.9;
    gesture.openness = smoothOpenness;
    gesture.scale = smoothScale;
    gesture.spin = 0;
    gesture.spinActive = false;
    currentLandmarks = [];
    updateXmasPointer(null, 0, null);
    renderDebug("手部画面不够清晰，暂不判定手势\n把手掌正对镜头、靠近一些");
    return [];
  }

  // —— One-Euro 逐点平滑（按手部槽位维护；该槽位掉手后重置，避免旧位置拖影） ——
  const presentSlots = new Set(gated.map(g => g.slot));
  for (let s = 0; s < 2; s++) if (!presentSlots.has(s)) resetHandFilter(s);
  const list = gated.map(({ lm, slot }) => filterHandLandmarks(lm, slot, tSec));
  currentLandmarks = list;
  gesture.handCount = list.length;
  gesture.handPresent = list.length > 0;

  if (list.length === 0) {
    resetHandFilters();
    smoothOpenness += (0 - smoothOpenness) * 0.2;
    smoothScale += (1 - smoothScale) * 0.15;
    smoothSpin += (0 - smoothSpin) * 0.2;
    gesture.openness = smoothOpenness;
    gesture.pinch = false;
    gesture.point = false;
    gesture.scale = smoothScale;
    gesture.spin = smoothSpin;
    gesture.spinActive = false;
    gesture.ok = false;
    gesture.victory = false;
    gesture.thumbsUp = false;
    okPrev = false;
    victoryPrev = false; thumbsUpPrev = false;
    waveTrack.ready = false; waveTrack.flips = 0; waveTrack.dir = 0;
    lastPalmAngle = null;
    pointStates[0] = pointStates[1] = false;
    pinchStates[0] = pinchStates[1] = false;
    okStates[0] = okStates[1] = false;
    victoryStates[0] = victoryStates[1] = false;
    thumbStates[0] = thumbStates[1] = false;
    pointSince[0] = pointSince[1] = 0;
    pinchSince[0] = pinchSince[1] = 0;
    okSince[0] = okSince[1] = 0;
    victorySince[0] = victorySince[1] = 0;
    thumbSince[0] = thumbSince[1] = 0;
    gesture.pathActive = false;
    gesture.mode = "idle";
    updateXmasPointer(null, 0, null);
    renderDebug("未检测到手\n把手伸到摄像头前试试");
    return list;
  }

  const hs = list.map((lm, i) => classifyHand(lm, i));
  for (let i = hs.length; i < 2; i++) {
    pinchStates[i] = false; pointStates[i] = false; okStates[i] = false;
    victoryStates[i] = false; thumbStates[i] = false;
  }

  // 平滑张合度与缩放，消除识别抖动
  const rawOpenness = hs.reduce((s, h) => s + h.openness, 0) / hs.length;
  smoothOpenness += (rawOpenness - smoothOpenness) * 0.32;
  gesture.openness = smoothOpenness;
  const okNow = hs.some(h => h.ok);
  const victoryNow = hs.some(h => h.victory) && !okNow;
  const thumbsUpNow = hs.some(h => h.thumbsUp) && !okNow && !victoryNow;
  const pinchNow = hs.some(h => h.pinch) && !okNow && !victoryNow && !thumbsUpNow;
  // 捏合抓取 / 大图手势控制统一由 updateViewerGestureControls 处理：
  // 它在 applyTakeover() 之后运行，规则判定与 ML 接管两种模式都能用同一套逻辑
  gesture.pinch = pinchNow;
  gesture.point = hs.some(h => h.point) && !okNow && !victoryNow && !thumbsUpNow;
  gesture.ok = okNow;
  gesture.victory = victoryNow;
  gesture.thumbsUp = thumbsUpNow;

  // OK 手势：从无到有时发一次脉冲（带冷却，避免持续触发）
  // 接管模式下（ML 已有预测结果）交给 ML 层的边沿触发，这里跳过，避免同一手势触发两次
  const tOk = now();
  const mlDriving = !!(learnConfig.takeover && gesture.mlPrediction);
  if (okNow && !okPrev && tOk > okCooldownUntil && !mlDriving) {
    gesture.okPulse++;
    okCooldownUntil = tOk + 2600;
  }
  okPrev = okNow;

  // 比耶 ✌️ → 烟花；点赞 👍 → 点灯仪式：都是「从无到有」发一次脉冲 + 冷却
  if (victoryNow && !victoryPrev && tOk > victoryCooldownUntil && !mlDriving) {
    gesture.victoryPulse++;
    victoryCooldownUntil = tOk + 2800;
  }
  victoryPrev = victoryNow;
  if (thumbsUpNow && !thumbsUpPrev && tOk > thumbsUpCooldownUntil && !mlDriving) {
    gesture.thumbsUpPulse++;
    thumbsUpCooldownUntil = tOk + 8000;
  }
  thumbsUpPrev = thumbsUpNow;

  // 主导手：优先正在指向的，其次捏合的
  let pointerIdx = hs.findIndex(h => h.point);
  if (pointerIdx < 0) pointerIdx = hs.findIndex(h => h.pinch);
  if (pointerIdx < 0) pointerIdx = 0;
  leadHandIdx = pointerIdx;
  const pointer = hs[pointerIdx] || hs[0];
  const pincer = hs.find(h => h.pinch) || pointer;
  const okHand = hs.find(h => h.ok) || pointer;

  // 连续控制量：主手指尖位置 / 捏合强度 / 双手间距 / 双手连线角度
  updateXmasPointer(hs, pointerIdx, list);

  // —— 手掌顺/逆时针旋转 → 角速度 ——
  // 用「手腕(0)→中指根(9)」主轴与「食指根(5)→小指根(17)」横轴的组合角，
  // 比单用横轴更稳定；逐帧差分（处理 ±π 跨界）后做对称增益与快速平滑。
  const tNow = now();
  const pa = pointer.palmAngle;
  let spinActive = false;
  if (lastPalmAngle !== null && tNow - lastPalmAngleTime < 100) {
    let d = pa - lastPalmAngle;
    if (d > Math.PI) d -= Math.PI * 2;
    if (d < -Math.PI) d += Math.PI * 2;
    // 角度死区：滤掉手掌静止时的微小抖动（原来 0.005 太小，静止也会让树缓慢自转）
    if (Math.abs(d) > 0.014) {
      const dtSec = Math.max((tNow - lastPalmAngleTime) / 1000, 0.016);
      // 对称增益：两个方向用同样的放大系数，避免左小右大
      const SPIN_GAIN = 1.7;
      let rawSpin = clamp((d / dtSec) * SPIN_GAIN, -3.2, 3.2);
      // 速度级死区：极慢的角度漂移也不算"在转"，进一步稳住静止画面
      if (Math.abs(rawSpin) < 0.28) rawSpin = 0;
      // 镜像：屏幕左右翻转，旋转方向反向符合直觉
      smoothSpin += (-rawSpin - smoothSpin) * 0.5;
      spinActive = Math.abs(rawSpin) > 0;
    } else {
      smoothSpin *= 0.82; // 停转时更快衰减到静止
    }
  }
  // 旋转与「食指主导」手势互斥：
  //   伸食指 / 捏合 / OK 时，掌心角度的变化不该被当成「旋掌」，
  //   避免「明明是伸食指却被识别成向右旋转」。
  const indexLeading = gesture.point || gesture.pinch || gesture.ok || victoryNow || thumbsUpNow;
  if (indexLeading) { smoothSpin = 0; spinActive = false; }
  if (!spinActive) smoothSpin *= 0.94;
  lastPalmAngle = pa;
  lastPalmAngleTime = tNow;
  gesture.spin = smoothSpin;
  gesture.spinActive = Math.abs(smoothSpin) > 0.1 && !indexLeading;
  if (!gesture.spinActive) gesture.spin = 0;

  // 镜像到用户看到的画面
  const mx = (p) => 1 - p.x;
  gesture.indexX = mx(pointer.index);
  gesture.indexY = pointer.index.y;
  gesture.pointX = mx(pointer.index);
  gesture.pointY = pointer.index.y;
  gesture.pinchX = mx(pincer.pinchPoint);
  gesture.pinchY = pincer.pinchPoint.y;
  // mx 接收的是「点对象」而不是坐标数值：原来写成 mx(pointer.palm.x) 相当于
  // 取 (0.52).x → undefined，于是 palmX 恒为 NaN。NaN 进到 palmPath 之后，
  // drawTrail 的 createRadialGradient 会抛「non-finite」异常，而它位于检测循环
  // 的中段 —— 结果是手一出现（约 3 帧、轨迹攒够 3 个点）整个手势循环就死掉，
  // HUD / 骨架 / 训练面板 / OK 文案全部不再更新。
  gesture.palmX = mx(pointer.palm);
  gesture.palmY = pointer.palm.y;

  // 挥手 👋：张开的手在画面里左右来回摆 —— 1.3 秒内至少 3 次折返、每次摆幅 > 0.018。
  //   只在「张开」且没有其它手势时检测；慢速平移（单次位移 < 0.018 或间隔 > 120ms）
  //   不会累计折返次数，所以「手慢慢移到一边」不会被误判成挥手。
  const tWave = now();
  const waveOk = rawOpenness > 0.55 && !okNow && !gesture.point && !pinchNow && !victoryNow && !thumbsUpNow && !mlDriving;
  if (waveOk) {
    if (!waveTrack.ready) {
      waveTrack.ready = true; waveTrack.lastX = gesture.palmX; waveTrack.lastAt = tWave;
      waveTrack.dir = 0; waveTrack.flips = 0;
    } else {
      const dtW = tWave - waveTrack.lastAt;
      if (dtW > 120) {
        // 太久没动（掉帧 / 换手 / 停住）→ 重新起算
        waveTrack.lastX = gesture.palmX; waveTrack.lastAt = tWave; waveTrack.dir = 0; waveTrack.flips = 0;
      } else {
        const dx = gesture.palmX - waveTrack.lastX;
        if (Math.abs(dx) > 0.018) {
          const dir = dx > 0 ? 1 : -1;
          if (waveTrack.dir === 0) {
            waveTrack.dir = dir; waveTrack.flips = 0; waveTrack.lastFlipAt = tWave;
          } else if (dir !== waveTrack.dir) {
            if (tWave - waveTrack.lastFlipAt < 900) waveTrack.flips++;
            else waveTrack.flips = 1;
            waveTrack.lastFlipAt = tWave;
            waveTrack.dir = dir;
          }
          waveTrack.lastX = gesture.palmX;
          waveTrack.lastAt = tWave;
        }
      }
      // 接管模式下挥手脉冲交给 ML 层触发，这里跳过，避免同一手势触发两次
      if (waveTrack.flips >= 3 && tWave > waveCooldownUntil && !mlDriving) {
        gesture.wavePulse++;
        waveCooldownUntil = tWave + 6000;
        waveUntil = tWave + 1200;      // HUD 上短暂停留「挥手 · 流星雨」
        waveTrack.flips = 0; waveTrack.dir = 0; waveTrack.ready = false;
      }
    }
  } else {
    waveTrack.ready = false; waveTrack.flips = 0; waveTrack.dir = 0;
  }

  // 双手：手掌间距 → 整体缩放；单手：张合度 → 轻微缩放（均平滑）
  let rawScale;
  if (hs.length >= 2) {
    const span = dist2(hs[0].palm, hs[1].palm);
    rawScale = lerp(0.72, 1.62, smoothstep(0.12, 0.68, span));
  } else {
    rawScale = 0.82 + 0.36 * gesture.openness;
  }
  smoothScale += (rawScale - smoothScale) * 0.18;
  gesture.scale = smoothScale;

  // 手掌运动路径
  gesture.palmPath.push({ x: gesture.palmX, y: gesture.palmY, t: now() });
  const cutoff = now() - 1400;
  while (gesture.palmPath.length && gesture.palmPath[0].t < cutoff) gesture.palmPath.shift();
  if (gesture.palmPath.length > 48) gesture.palmPath.shift();
  gesture.pathActive = gesture.palmPath.length > 3;

  // 模式优先级：OK > 比耶 > 点赞 > 挥手 > 捏合 > 指向 > 旋转 > 握拳/张开
  // （「指尖点击」时 point 与 pinch 同时为真，显示捏合而不是指向）
  gesture.mode = gesture.ok ? "ok"
    : victoryNow ? "victory"
    : thumbsUpNow ? "thumbsup"
    : tWave < waveUntil ? "wave"
    : gesture.pinch ? "pinch"
    : gesture.point ? "point"
    : gesture.spinActive ? "spin"
    : gesture.openness < 0.32 ? "fist"
    : "open";

  if (debugOn) {
    const fmt = (h, i) => `手${i} 指[${h.exts.map(e => e.toFixed(2)).join(" ")}] ` +
      `弯${h.indexBend.toFixed(0)}° 伸距${(h.indexReach || 0).toFixed(2)} ` +
      `圈${h.pinchRatio.toFixed(2)} ` +
      `${h.point ? "●指" : "○"}${h.pinch ? "捏" : ""}${h.ok ? "OK" : ""} 张${h.openness.toFixed(2)}`;
    const lines = hs.map(fmt);
    lines.push(`→ 模式 ${gesture.mode}  指${gesture.point ? "✓" : "✗"} OK${gesture.ok ? "✓" : "✗"} 旋${gesture.spin.toFixed(2)}`);
    lines.push(`OK: 中无小三指>0.52 + 拇指食指成圈`);
    lines.push(`指: 弯>145° 伸距>1.22`);
    lines.push(`画质 ${quality.name}${quality.auto ? "(自动)" : "(锁定)"} · ${quality.particles} 粒子 · DPR ${quality.dpr}` +
      (quality.fps ? ` · ${quality.fps.toFixed(0)}fps` : ""));
    renderDebug(lines.join("\n"));
  }

  return list;
}

/* ============================================================
   四、2D 绘制：手部骨架 + 手掌轨迹
   ============================================================ */
function drawOverlay(landmarksList) {
  const w = els.overlay.width, h = els.overlay.height;
  overlayCtx.clearRect(0, 0, w, h);
  const accent = gesture.pinch ? "#ffe6a8" : gesture.point ? "#bfe9d3" : "#f0d9a6";

  landmarksList.forEach((lm, hi) => {
    overlayCtx.strokeStyle = accent;
    overlayCtx.globalAlpha = 0.85;
    overlayCtx.lineWidth = Math.max(2, w / 420);
    overlayCtx.lineCap = "round";
    for (const [a, b] of CONNECTIONS) {
      overlayCtx.beginPath();
      overlayCtx.moveTo(lm[a].x * w, lm[a].y * h);
      overlayCtx.lineTo(lm[b].x * w, lm[b].y * h);
      overlayCtx.stroke();
    }
    for (const p of lm) {
      overlayCtx.beginPath();
      overlayCtx.arc(p.x * w, p.y * h, Math.max(2.4, w / 340), 0, Math.PI * 2);
      overlayCtx.fillStyle = "rgba(255,232,184,0.9)";
      overlayCtx.fill();
    }
    // 捏合高亮圈
    if (pinchStates[hi]) {
      const x = (lm[4].x + lm[8].x) / 2 * w;
      const y = (lm[4].y + lm[8].y) / 2 * h;
      overlayCtx.beginPath();
      overlayCtx.arc(x, y, 18, 0, Math.PI * 2);
      overlayCtx.strokeStyle = "rgba(255,226,160,0.9)";
      overlayCtx.lineWidth = 2;
      overlayCtx.stroke();
    }
    overlayCtx.globalAlpha = 1;
  });
}

/** 轨迹画布是否还有内容（画布被重分配或刚画过东西时为 true）。 */
let trailDirty = false;

function resizeTrail() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  els.trail.width = Math.floor(window.innerWidth * dpr);
  els.trail.height = Math.floor(window.innerHeight * dpr);
  els.trail.style.width = window.innerWidth + "px";
  els.trail.style.height = window.innerHeight + "px";
  trailCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  trailDirty = true;   // 画布被重置成透明，之后需要补一次清屏标记
}
// 拖动窗口时 resize 每帧触发多次，每次都重新分配整块全屏画布；
// 合并到下一帧执行，拖拽过程只剩最后一次真实分配。
let trailResizePending = 0;
window.addEventListener("resize", () => {
  if (trailResizePending) return;
  trailResizePending = requestAnimationFrame(() => {
    trailResizePending = 0;
    resizeTrail();
  });
});
resizeTrail();

// 准星十字刻度：原来是每帧新建一个数组字面量，这里提到模块级复用
const CROSSHAIR_TICKS = [[-1, 0], [1, 0], [0, -1], [0, 1]];

/**
 * 全屏视觉：手掌轨迹 + 手部骨架 + 食指指尖准星（镜像坐标，与用户视角一致）。
 * 画布是整屏尺寸的，清屏本身就是一次全屏填充；没有内容可画时直接跳过，
 * 画布干净后再也不碰 —— 无摄像头时原来每帧都在空清一块全屏画布。
 */
function drawTrail() {
  const path = gesture.palmPath;
  const skeletonOn = trackingVisible && currentLandmarks.length > 0;
  if (path.length < 3 && !skeletonOn) {
    if (trailDirty) {
      trailCtx.clearRect(0, 0, window.innerWidth, window.innerHeight);
      trailDirty = false;
    }
    return;
  }
  trailDirty = true;

  const W = window.innerWidth, H = window.innerHeight;
  trailCtx.clearRect(0, 0, W, H);

  // —— 手掌运动轨迹 ——
  if (path.length >= 3) {
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1], b = path[i];
      const age = clamp((now() - b.t) / 1400);
      const alpha = (1 - age) * 0.5;
      if (alpha <= 0) continue;
      trailCtx.beginPath();
      trailCtx.moveTo(a.x * W, a.y * H);
      trailCtx.lineTo(b.x * W, b.y * H);
      trailCtx.strokeStyle = `rgba(255,220,150,${alpha})`;
      trailCtx.lineWidth = (1 - age) * 5 + 1;
      trailCtx.lineCap = "round";
      trailCtx.stroke();
    }
    const last = path[path.length - 1];
    const g = trailCtx.createRadialGradient(last.x * W, last.y * H, 0, last.x * W, last.y * H, 26);
    g.addColorStop(0, "rgba(255,232,180,0.42)");
    g.addColorStop(1, "rgba(255,200,120,0)");
    trailCtx.fillStyle = g;
    trailCtx.beginPath();
    trailCtx.arc(last.x * W, last.y * H, 26, 0, Math.PI * 2);
    trailCtx.fill();
  }

  if (!skeletonOn) return;

  // media landmark 是摄像头原始坐标（未镜像）；屏幕坐标需 x → 1-x
  const sx = (p) => (1 - p.x) * W;
  const sy = (p) => p.y * H;
  const isPoint = gesture.point;
  const line = isPoint ? "rgba(150,240,205," : "rgba(196,224,255,";
  const dot = isPoint ? "rgba(170,255,220," : "rgba(232,240,255,";

  currentLandmarks.forEach((lm) => {
    // 骨架连线（低透明度，不喧宾夺主）
    trailCtx.strokeStyle = line + "0.32)";
    trailCtx.lineWidth = 2;
    trailCtx.lineCap = "round";
    for (const [a, b] of CONNECTIONS) {
      trailCtx.beginPath();
      trailCtx.moveTo(sx(lm[a]), sy(lm[a]));
      trailCtx.lineTo(sx(lm[b]), sy(lm[b]));
      trailCtx.stroke();
    }
    // 关节小点
    trailCtx.fillStyle = dot + "0.55)";
    for (let i = 0; i < lm.length; i++) {
      trailCtx.beginPath();
      trailCtx.arc(sx(lm[i]), sy(lm[i]), i === 8 ? 3.4 : 2, 0, Math.PI * 2);
      trailCtx.fill();
    }
  });

  // —— 主导手的食指指尖准星 + 指向射线 ——
  const lead = currentLandmarks[leadHandIdx] || currentLandmarks[0];
  if (lead) {
    const ix = sx(lead[8]), iy = sy(lead[8]);
    const pip = lead[6];
    // 指向射线：从手腕→指尖方向继续延伸（镜像后的方向）
    const wx = sx(lead[0]), wy = sy(lead[0]);
    let dx = ix - wx, dy = iy - wy;
    const len = Math.hypot(dx, dy) || 1;
    dx /= len; dy /= len;
    const rayLen = 120;
    const ex = ix + dx * rayLen, ey = iy + dy * rayLen;
    const grad = trailCtx.createLinearGradient(ix, iy, ex, ey);
    grad.addColorStop(0, isPoint ? "rgba(150,240,205,0.55)" : "rgba(196,224,255,0.28)");
    grad.addColorStop(1, "rgba(196,224,255,0)");
    trailCtx.strokeStyle = grad;
    trailCtx.lineWidth = isPoint ? 2.4 : 1.4;
    trailCtx.setLineDash([7, 7]);
    trailCtx.beginPath();
    trailCtx.moveTo(ix, iy);
    trailCtx.lineTo(ex, ey);
    trailCtx.stroke();
    trailCtx.setLineDash([]);

    // 准星呼吸圆环（指尖落在界面按钮上时换成金色粗环 + 内环，提示「捏合即可按下」）
    const onTarget = !!handHoverEl;
    const pulse = 0.5 + 0.5 * Math.sin(now() / 240);
    const baseR = onTarget ? 23 : isPoint ? 20 : 15;
    const ringColor = onTarget ? "rgba(255,224,150," : isPoint ? "rgba(150,255,215," : "rgba(255,226,170,";
    trailCtx.strokeStyle = ringColor + (0.45 + pulse * 0.4) + ")";
    trailCtx.lineWidth = onTarget ? 2.6 : 2;
    trailCtx.beginPath();
    trailCtx.arc(ix, iy, baseR + pulse * 4, 0, Math.PI * 2);
    trailCtx.stroke();
    if (onTarget) {
      trailCtx.strokeStyle = "rgba(255,240,200,0.92)";
      trailCtx.lineWidth = 1.6;
      trailCtx.beginPath();
      trailCtx.arc(ix, iy, 7, 0, Math.PI * 2);
      trailCtx.stroke();
    }
    // 十字刻度
    trailCtx.strokeStyle = ringColor + "0.8)";
    trailCtx.lineWidth = 1.6;
    for (const [ux, uy] of CROSSHAIR_TICKS) {
      trailCtx.beginPath();
      trailCtx.moveTo(ix + ux * (baseR + 9), iy + uy * (baseR + 9));
      trailCtx.lineTo(ix + ux * (baseR - 1), iy + uy * (baseR - 1));
      trailCtx.stroke();
    }
    // 中心光点
    const cg = trailCtx.createRadialGradient(ix, iy, 0, ix, iy, 10);
    cg.addColorStop(0, isPoint ? "rgba(210,255,235,0.95)" : "rgba(255,240,205,0.9)");
    cg.addColorStop(1, "rgba(255,255,255,0)");
    trailCtx.fillStyle = cg;
    trailCtx.beginPath();
    trailCtx.arc(ix, iy, 10, 0, Math.PI * 2);
    trailCtx.fill();
  }
}

/* ============================================================
   五、UI 状态更新
   ============================================================ */
// 这个函数每帧（开着摄像头时每秒 30~60 次）都会被调用。原来每帧都写一遍
// textContent / classList / style，其中大部分帧的值和上一帧完全一样 ——
// 每次写入都会让浏览器标记样式与布局失效。缓存上次的值，只在真的变了才写。
const hud = { title: null, sub: null, meter: null, dockMode: null, hands: null, present: null };

function updateHUD() {
  // 指尖悬停在界面按钮 / 树上的照片上时优先提示下一步动作
  const onButton = handHoverEl && (gesture.mode === "point" || gesture.mode === "pinch");
  const onPhoto = !onButton && !viewerState.open && viewerHand.pointedId >= 0 && (gesture.mode === "point" || gesture.mode === "pinch");
  const label = onButton ? ["指尖 · 按钮", "捏合即可按下", 1] : onPhoto ? ["指尖 · 照片", "捏合打开这张照片", 1] : {
    idle: ["等待手势", "张开手掌，让树在光里舒展", 0.15],
    fist: ["握拳 · 聚合", "星光收拢，化作一棵圣诞树", 1 - gesture.openness],
    open: ["张开 · 绽放", "双手开合，缩放并扩散这棵树", gesture.openness],
    pinch: ["捏合 · 抓取", "捏合按下指尖所指 · 大图里再捏合收起", 0.9],
    spin: ["旋掌 · 转动", "顺 / 逆时针转动手掌，让树旋转", 0.7],
    point: ["指尖 · 指向", "指向按钮捏合点击 · 指向照片捏合抓起", 1],
    ok: ["OK · 心愿", "星光四散，一句只给你的话", 1],
    victory: ["比耶 · 烟花", "比个耶，看一场烟花在夜空绽放", 1],
    thumbsup: ["点赞 · 点灯", "点亮全场，圣诞老人驾着雪橇出发", 1],
    wave: ["挥手 · 流星雨", "挥一挥手，召唤一场流星雨", 0.85],
  }[gesture.mode] || ["等待手势", "", 0.2];

  if (label[0] !== hud.title) { els.gestureTitle.textContent = label[0]; hud.title = label[0]; }
  if (label[1] !== hud.sub) { els.gestureSub.textContent = label[1]; hud.sub = label[1]; }
  // 量化到千分位：避免亚像素级抖动每帧触发一次合成层更新
  const meter = Math.round(clamp(label[2], 0.08, 1) * 1000) / 1000;
  if (meter !== hud.meter) { els.gestureMeter.style.transform = `scaleX(${meter})`; hud.meter = meter; }

  const dockMode = gesture.mode === "pinch" ? "point" : gesture.mode;
  if (dockMode !== hud.dockMode) {
    els.gestureDock.querySelectorAll(".gesture-item").forEach(item => {
      item.classList.toggle("is-active", item.dataset.gesture === dockMode);
    });
    hud.dockMode = dockMode;
  }

  if (gesture.handCount !== hud.hands) { els.handCount.textContent = gesture.handCount + " / 2"; hud.hands = gesture.handCount; }
  if (gesture.handPresent !== hud.present) {
    els.cameraPanel.classList.toggle("is-tracking", gesture.handPresent);
    els.videoPlaceholder.style.opacity = gesture.handPresent ? "0" : "1";
    hud.present = gesture.handPresent;
  }
}

/* ============================================================
   五·五、对话框可访问性：焦点陷阱 / Esc 关闭 / 焦点归还
   ============================================================ */
const FOCUSABLE_SEL = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
const openDialogs = [];   // { el, returnFocus }

function dialogElFor(base) {
  if (!base) return null;
  return base.closest('[role="dialog"]') || base;
}
function isElementVisible(el) {
  if (!el || el.hidden) return false;
  if (el.getAttribute("aria-hidden") === "true") return false;
  try {
    const cs = window.getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden") return false;
  } catch (e) { /* 忽略 */ }
  return el.getClientRects().length > 0;
}
function getFocusable(container) {
  if (!container) return [];
  return Array.from(container.querySelectorAll(FOCUSABLE_SEL)).filter((el) => {
    if (el.hidden || el.getAttribute("aria-hidden") === "true") return false;
    if (el.closest("[hidden]")) return false;
    try {
      const cs = window.getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden") return false;
    } catch (e) { /* 忽略 */ }
    return el.getClientRects().length > 0;
  });
}
function pushDialog(el, opts = {}) {
  if (!el) return;
  if (openDialogs.some(d => d.el === el)) return;
  const returnFocus = opts.returnFocus !== undefined ? opts.returnFocus : document.activeElement;
  openDialogs.push({ el, returnFocus });
  const focusFirst = () => {
    if (!openDialogs.some(d => d.el === el)) return;
    const items = getFocusable(el);
    const target = opts.initialFocus || items[0] || el;
    try {
      if (target === el && !el.hasAttribute("tabindex")) el.setAttribute("tabindex", "-1");
      target.focus({ preventScroll: true });
    } catch (e) { /* 忽略 */ }
  };
  if (opts.immediate) focusFirst(); else requestAnimationFrame(focusFirst);
}
function popDialog(el, restoreFocus = true) {
  if (!el) return;
  const i = openDialogs.findIndex(d => d.el === el);
  if (i < 0) return;
  const [d] = openDialogs.splice(i, 1);
  if (!restoreFocus) return;
  const rf = d.returnFocus;
  if (rf && typeof rf.focus === "function" && document.contains(rf)) {
    try { rf.focus({ preventScroll: true }); } catch (e) { /* 忽略 */ }
  }
}
function pruneDialogs() {
  while (openDialogs.length && !isElementVisible(openDialogs[openDialogs.length - 1].el)) openDialogs.pop();
}
// Tab 焦点陷阱：只在最上层可见对话框内循环
document.addEventListener("keydown", (e) => {
  if (e.key !== "Tab") return;
  pruneDialogs();
  const top = openDialogs[openDialogs.length - 1];
  if (!top) return;
  const items = getFocusable(top.el);
  if (!items.length) {
    e.preventDefault();
    try { top.el.focus({ preventScroll: true }); } catch (err) { /* 忽略 */ }
    return;
  }
  const first = items[0], last = items[items.length - 1];
  const active = document.activeElement;
  const inside = top.el.contains(active);
  if (e.shiftKey) {
    if (!inside || active === first) { e.preventDefault(); last.focus(); }
  } else if (!inside || active === last) {
    e.preventDefault(); first.focus();
  }
});

/* ============================================================
   六、照片查看器常量
   ============================================================ */
// 相框按片子的真实宽高比显示（和树上的相框同一个裁剪规则），只在合理区间内浮动
const VIEWER_ASPECT_MIN = 0.62;
const VIEWER_ASPECT_MAX = 1.62;

/* ============================================================
   六·五、OK 手势 —— 粒子四散 + 中央随机文案
   ============================================================ */
// 心愿短句：语气尽量拉开（祝福 / 圣诞 / 俏皮 / 温柔 / 浪漫 / 古风 / 打气），
// 每条 = [中文, 英文落款]；抽完一整副才会重复，不会连着看到同一种腔调。
const WISHES = [
  ["愿你所念，皆有回响", "may it echo back"],
  ["山高水长，后会有期", "until we meet again"],
  ["愿你被这世界温柔以待", "be gentle with you"],
  ["所爱隔山海，山海皆可平", "love can move mountains"],
  ["万物皆有裂痕，那是光照进来的地方", "the light gets in"],
  ["且将新火试新茶，诗酒趁年华", "while we still can"],
  ["愿你的孤独，都有星光作伴", "stars keep you company"],
  ["慢慢来，好戏都在烟火里", "good things take time"],
  ["你奔赴山海，我守着星光", "i keep the lights"],
  ["人间值得，你也值得", "you are worth it too"],
  ["愿风雪之后，皆是坦途", "smooth roads ahead"],
  ["把日子过成诗，把心事酿成酒", "live it like a poem"],
  ["星河滚烫，你是人间理想", "you are the ideal"],
  ["愿你历尽千帆，归来仍是少年", "stay young at heart"],
  ["所有相遇，都是久别重逢", "a long awaited reunion"],
  ["心有猛虎，细嗅蔷薇", "in the quiet, strength"],
  ["愿你手中有光，眼里有海", "light in hand, sea in eyes"],
  ["岁月悠长，星光为伴", "spanned by starlight"],
  ["若你决定灿烂，山无遮海无拦", "go, and be brilliant"],
  ["此去经年，愿你平安喜乐", "peace be with you"],
  ["圣诞快乐，不止今天", "merry, and always"],
  ["叮叮当，铃儿响叮当，好运正在派送中", "good luck is on its way"],
  ["今晚的星星，都归你管", "tonight the stars are yours"],
  ["袜子已经挂好了，剩下的交给奇迹", "stockings up, miracles on"],
  ["见者有份，快乐加倍", "you're on the list"],
  ["报告！有一份惊喜正在向你靠近", "a surprise incoming"],
  ["不许不开心，圣诞老人看着呢", "santa's watching — smile"],
  ["愿望说出来就不灵了？那就偷偷告诉我", "psst, tell me your wish"],
  ["今天负责发光，不负责长大", "shine today, grow up later"],
  ["这一年辛苦了，抱抱你", "you made it through — hugs"],
  ["把烦恼丢进雪里，踩两脚", "step on your worries"],
  ["下一站，春天", "next stop: spring"],
  ["来都来了，不如开心一点", "since you're here, be happy"],
  ["生活偶尔潦草，今晚要闪闪发光", "messy days, shiny nights"],
  ["你笑起来，比灯还亮", "your smile outshines the lights"],
  ["我攒了一整年的星光，想一次都给你", "a year of starlight, for you"],
  ["雪落无声，而我在想你", "snow falls quiet, i miss you"],
  ["风很冷，但你在的地方很暖", "cold wind, warm you"],
  ["想和你一起，把冬天过成节日", "let's make winter a holiday"],
  ["世界很大，幸好有你在身边", "big world, glad you're here"],
  ["今晚月色真美，风也温柔", "moonlit, gentle wind"],
  ["你不用多好，我喜欢就好", "you're enough for me"],
  ["愿我们有数不尽的鲜花与浪漫", "flowers and romance, endlessly"],
  ["你是我藏在冬天里的春天", "my spring in winter"],
  ["岁岁常欢愉，年年皆胜意", "joy every year"],
  ["朝朝暮暮，烟火人间", "mornings, evenings, us"],
  ["一屋两人，三餐四季", "a home, two of us, four seasons"],
  ["春赏百花秋望月，夏有凉风冬听雪", "four seasons, all lovely"],
  ["愿你三冬暖，愿你春不寒", "warm winters, mild springs"],
  ["前程似锦，未来可期", "bright roads ahead"],
  ["别怕，光正在来的路上", "the light is on its way"],
  ["你已经做得很好了，真的", "you're doing great, truly"],
  ["允许一切发生，也允许自己慢慢来", "let it be, let yourself rest"],
  ["熬过的夜，都会变成星星", "late nights become stars"],
  ["去成为你想成为的人，什么时候都不晚", "it's never too late to become"],
  ["愿你今天就能遇见一件小小的好事", "a small good thing today"],
  ["晚安，好梦，明天见", "good night, see you tomorrow"],
  ["收下这份礼物，然后笑一个吧", "take the gift, and smile"],
];

// 洗牌袋：一副牌抽完前不重复，且新一副的第一张不会和上一张相同
let wishBag = [];
function pickWishIndex() {
  if (!wishBag.length) {
    wishBag = WISHES.map((_, idx) => idx);
    for (let i = wishBag.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = wishBag[i]; wishBag[i] = wishBag[j]; wishBag[j] = tmp;
    }
    const top = wishBag.length - 1;
    if (top > 0 && wishBag[top] === lastWishIndex) {
      const j = Math.floor(Math.random() * top);
      const tmp = wishBag[top]; wishBag[top] = wishBag[j]; wishBag[j] = tmp;
    }
  }
  return wishBag.pop();
}

let wishSeq = 0;
let lastWishZh = "";

/** 展示一句心愿文案（不触发烟花、不抽签，供 OK 手势 / 心愿按钮 / 终章共用） */
function displayWishQuote(zh, en) {
  if (!els.wishQuote || !els.wishQuoteText || !els.wishQuoteEn) return;
  const seq = ++wishSeq;
  lastWishZh = zh;
  els.wishQuoteText.textContent = zh;
  els.wishQuoteEn.textContent = en || "";
  wishAnimating = true;
  gesture.wishActive = true;         // 粒子隐去，让文案成为主角

  const q = els.wishQuote;
  const text = els.wishQuoteText;
  const enEl = els.wishQuoteEn;
  const orn = q.querySelector(".wish-quote__ornament");
  [q, text, enEl, orn].filter(Boolean).forEach(el => { el.getAnimations?.().forEach(a => a.cancel()); });

  const fast = reducedMotion();
  const dur = (ms) => (fast ? Math.min(ms, 160) : ms);
  q.classList.add("is-visible");
  const ease = "cubic-bezier(0.16,1,0.3,1)";
  try {
    q.animate([{ opacity: 0 }, { opacity: 1 }], { duration: dur(700), easing: ease, fill: "forwards" });
    if (orn) orn.animate([
      { opacity: 0, transform: "scaleX(0.4)" },
      { opacity: 1, transform: "scaleX(1)" },
    ], { duration: dur(900), delay: fast ? 0 : 120, easing: ease, fill: "forwards" });
    text.animate([
      { opacity: 0, transform: "translateY(22px)", filter: "blur(12px)", letterSpacing: "0.32em" },
      { opacity: 1, transform: "translateY(0)", filter: "blur(0)", letterSpacing: "0.16em" },
    ], { duration: dur(1100), delay: fast ? 0 : 180, easing: ease, fill: "forwards" });
    enEl.animate([
      { opacity: 0, transform: "translateY(10px)" },
      { opacity: 1, transform: "translateY(0)" },
    ], { duration: dur(800), delay: fast ? 0 : 560, easing: ease, fill: "forwards" });
  } catch (e) { /* 不支持 Web Animations 时直接显示 */ }

  setTimeout(() => {
    if (seq !== wishSeq) return;
    try {
      q.animate([{ opacity: 1 }, { opacity: 0 }], { duration: dur(900), easing: "ease-in", fill: "forwards" });
      text.animate([
        { opacity: 1, transform: "translateY(0)", filter: "blur(0)" },
        { opacity: 0, transform: "translateY(-18px)", filter: "blur(10px)" },
      ], { duration: dur(900), easing: "ease-in", fill: "forwards" });
    } catch (e) { /* 忽略 */ }
    setTimeout(() => {
      if (seq !== wishSeq) return;
      q.classList.remove("is-visible");
      wishAnimating = false;
      gesture.wishActive = false;    // 文案收起，粒子平滑恢复
    }, dur(900));
  }, fast ? 2400 : 3600);
}

function showWishQuote() {
  launchFireworks(3);
  if (wishAnimating) return;
  const i = pickWishIndex();
  lastWishIndex = i;
  const [zh, en] = WISHES[i];
  displayWishQuote(zh, en);
}

let lastOkPulse = 0;
function watchOkPulse() {
  if (gesture.okPulse !== lastOkPulse) {
    lastOkPulse = gesture.okPulse;
    // 大图打开时手势只服务于查看器（切换 / 收起）：脉冲照常消费，但不叠放场景心愿
    if (!viewerState.open) showWishQuote();
  }
}

// 扩展手势：比耶 → 烟花；点赞 → 点灯仪式；挥手 → 流星雨
// 大图打开时这些脉冲照常消费，但不叠放场景特效（大图里只保留切换 / 收起）
function watchActionPulses() {
  if (gesture.victoryPulse !== lastVictoryPulse) {
    lastVictoryPulse = gesture.victoryPulse;
    if (!viewerState.open) {
      launchFireworks(3);
      sfx("ok");
      showToast("✌️ 比耶 · 烟花绽放", 1800);
    }
  }
  if (gesture.thumbsUpPulse !== lastThumbsUpPulse) {
    lastThumbsUpPulse = gesture.thumbsUpPulse;
    if (!viewerState.open) {
      startShow();
      sfx("ok");
      showToast(isNewYearMode() ? "👍 点赞 · 万灯齐亮，新年好运" : "👍 点赞 · 点亮全场，圣诞老人出发了", 2400);
    }
  }
  if (gesture.wavePulse !== lastWavePulse) {
    lastWavePulse = gesture.wavePulse;
    if (!viewerState.open) {
      triggerMeteorShower();
      sfx("open");
      showToast("👋 挥手 · 召唤一场流星雨", 2200);
    }
  }
}

/* ============================================================
   七、大图查看器（每张照片不同的过渡动效）
   ============================================================ */
const VIEWER_ENTRANCES = [
  (el) => el.animate([
    { opacity: 0, transform: "translateY(60px) scale(0.6) rotate(-8deg)", filter: "blur(14px)" },
    { opacity: 1, transform: "translateY(0) scale(1) rotate(0)", filter: "blur(0)" },
  ], { duration: 900, easing: "cubic-bezier(0.16,1,0.3,1)", fill: "forwards" }),
  (el) => el.animate([
    { opacity: 0, transform: "perspective(1200px) rotateY(90deg) scale(0.8)" },
    { opacity: 1, transform: "perspective(1200px) rotateY(0) scale(1)" },
  ], { duration: 950, easing: "cubic-bezier(0.22,1,0.36,1)", fill: "forwards" }),
  (el) => el.animate([
    { opacity: 0, transform: "scale(0.2) rotate(180deg)", filter: "blur(8px)" },
    { opacity: 1, transform: "scale(1) rotate(0)", filter: "blur(0)" },
  ], { duration: 1000, easing: "cubic-bezier(0.34,1.56,0.64,1)", fill: "forwards" }),
  (el) => el.animate([
    { opacity: 0, transform: "translateX(-120px) rotate(-12deg)" },
    { opacity: 1, transform: "translateX(0) rotate(0)" },
  ], { duration: 850, easing: "cubic-bezier(0.16,1,0.3,1)", fill: "forwards" }),
  (el) => el.animate([
    { opacity: 0, transform: "translateY(-70px) scale(1.25)", filter: "blur(10px)" },
    { opacity: 1, transform: "translateY(0) scale(1)", filter: "blur(0)" },
  ], { duration: 880, easing: "cubic-bezier(0.16,1,0.3,1)", fill: "forwards" }),
  (el) => el.animate([
    { opacity: 0, transform: "perspective(1200px) rotateX(-85deg) scale(0.7)" },
    { opacity: 1, transform: "perspective(1200px) rotateX(0) scale(1)" },
  ], { duration: 980, easing: "cubic-bezier(0.22,1,0.36,1)", fill: "forwards" }),
];

/** 相框按片子的真实宽高比摆尺寸：先量可用空间再反推宽度，保证整张都在屏内 */
function layoutViewerCard(rec) {
  const f = rec?._obj?.frame;
  const raw = Number(f?.naturalAspect) > 0 ? Number(f.naturalAspect) : Number(f?.aspect);
  const a = Math.min(VIEWER_ASPECT_MAX, Math.max(VIEWER_ASPECT_MIN, raw > 0 ? raw : 0.75));
  const maxW = Math.min(window.innerWidth * 0.78, 360);
  const maxH = window.innerHeight * 0.56;
  els.viewerCard.style.width = Math.round(Math.min(maxW, maxH * a)) + "px";
  els.viewerCard.style.aspectRatio = String(a);
}

/** 大图下方的一句描述：随当前照片的序号 / 总数 / 标题变化，不再恒定一句 */
const VIEWER_MOODS = [
  "有些光，只想与你一起收藏。",
  "这一帧很轻，却把整个冬天都照亮了。",
  "时间走过去，照片替我们把它留下。",
  "不必刻意想起，它一直都在。",
  "被认真记住的瞬间，都不会真正过去。",
];
function viewerDescription(rec) {
  const i = photos.indexOf(rec);
  const n = i < 0 ? 1 : i + 1;
  // 只留一句短诗：页码已有顶部计数器与标题，长串「·」拼接容易折出孤字也不易读
  return VIEWER_MOODS[(rec.id || n) % VIEWER_MOODS.length];
}

/** 标题 + 页码 + 翻页按钮的可用性 */
function updateViewerMeta(rec) {
  const i = photos.indexOf(rec);
  els.viewerTitle.textContent = rec.caption || "圣诞回忆";
  els.viewerIndex.textContent = String(i < 0 ? 1 : i + 1).padStart(2, "0");
  els.viewerTotal.textContent = String(Math.max(1, photos.length)).padStart(2, "0");
  const single = photos.length < 2;
  els.viewerPrev.hidden = single;
  els.viewerNext.hidden = single;
}

/** 预取相邻两张，翻页时不等解码 */
function preloadNeighbours(rec) {
  const i = photos.indexOf(rec);
  const n = photos.length;
  if (i < 0 || n < 2) return;
  for (const j of [(i + 1) % n, (i - 1 + n) % n]) {
    const src = photos[j]?.src;
    // data: 可能有好几 MB，预取反而占内存
    if (src && !src.startsWith("data:")) { const im = new Image(); im.src = src; }
  }
}

/**
 * 显示某张照片。dir=0 走完整的入场动效（每张照片不同），dir=±1 是翻页，
 * 用一个短促的横向滑入 —— 翻页时再播一遍 900ms 的花式入场会很晕。
 */
function showViewer(rec, dir = 0) {
  if (!rec) return;
  // 先把正在改的标题落盘 —— 否则 viewerState.id 一换，旧文字会写到新照片上
  if (viewerEditing) endCaptionEdit(true);
  const first = !viewerState.open;
  if (first) sfx("open");
  const prevId = viewerState.id;
  if (first) {
    els.viewer.classList.add("is-open");
    root.classList.add("viewer-open");
    resetViewerGestureForOpen();
    pushDialog(dialogElFor(els.viewer), { initialFocus: els.viewerClose });
    ensureSlideshowButton();
    syncSlideshowButton();
  }
  viewerState.anim?.cancel?.();
  viewerState.capAnim?.cancel?.();
  viewerState.closeAnim?.cancel?.();
  viewerState = { open: true, id: rec.id, anim: null, capAnim: null, closeAnim: null };
  if (prevId !== null && prevId !== rec.id) highlightPhoto(prevId, false);

  els.viewerImage.src = rec.src;
  els.viewerDesc.textContent = viewerDescription(rec);
  layoutViewerCard(rec);
  updateViewerMeta(rec);
  highlightPhoto(rec.id, true);
  preloadNeighbours(rec);

  if (reducedMotion()) {
    // 减弱动态：跳过长动画，直接呈现
    els.viewerCard.style.opacity = "1";
    const capEl = els.viewerCard.parentElement?.querySelector(".photo-viewer__caption");
    if (capEl) capEl.style.opacity = "1";
  } else if (first || dir === 0) {
    viewerState.anim = VIEWER_ENTRANCES[rec.id % VIEWER_ENTRANCES.length](els.viewerCard);
    viewerState.capAnim = els.viewerCard.parentElement.querySelector(".photo-viewer__caption").animate([
      { opacity: 0, transform: "translateY(16px)" },
      { opacity: 1, transform: "translateY(0)" },
    ], { duration: 800, delay: 260, easing: "cubic-bezier(0.16,1,0.3,1)", fill: "forwards" });
  } else {
    const dx = dir > 0 ? 90 : -90;
    viewerState.anim = els.viewerCard.animate([
      { opacity: 0, transform: `translateX(${dx}px) scale(0.94)`, filter: "blur(8px)" },
      { opacity: 1, transform: "translateX(0) scale(1)", filter: "blur(0)" },
    ], { duration: 460, easing: "cubic-bezier(0.16,1,0.3,1)", fill: "forwards" });
  }
}

function openViewer(rec) {
  if (!rec) return;
  if (viewerState.open && viewerState.id === rec.id) return;
  showViewer(rec, 0);
}

/** 翻页（首尾循环）；幻灯片播放中手动 / 自动翻页后都重新计时 */
function stepViewer(dir) {
  if (!viewerState.open || photos.length < 2) return;
  const i = photos.findIndex(p => p.id === viewerState.id);
  if (i < 0) return;
  const next = photos[(i + dir + photos.length) % photos.length];
  if (next) {
    showViewer(next, dir);
    if (slideshow.on) armSlideshowTimer();
  }
}

function closeViewer(silent = false) {
  if (viewerEditing) endCaptionEdit(true);
  stopSlideshow();
  const wasOpen = viewerState.open;
  if (viewerState.open && !silent && !reducedMotion()) {
    viewerState.closeAnim = els.viewerCard.animate([
      { opacity: 1, transform: "scale(1)" },
      { opacity: 0, transform: "scale(0.86)", filter: "blur(6px)" },
    ], { duration: 420, easing: "cubic-bezier(0.4,0,1,1)", fill: "forwards" });
  }
  viewerState.anim?.cancel?.();
  viewerState.capAnim?.cancel?.();
  els.viewerCard.style.opacity = "";
  els.viewerCard.style.transform = "";
  if (viewerState.id !== null) highlightPhoto(viewerState.id, false);
  const keepCloseAnim = viewerState.closeAnim;
  viewerState = { open: false, id: null, anim: null, capAnim: null, closeAnim: keepCloseAnim };
  els.viewer.classList.remove("is-open");
  root.classList.remove("viewer-open");
  resetViewerGestureForOpen();
  if (wasOpen) popDialog(dialogElFor(els.viewer));
}

/* ============================================================
   七·二、手势控制大图查看器
   摄像头开着时，整条「看照片」链路都能只用手势完成：
     · 食指指向树上的照片 → 相框高亮；捏合 → 抓起这张（没指向任何照片时随机）
     · 大图打开后：张开手掌向左 / 向右挥动 → 下一张 / 上一张
     · 握拳（持续 160ms）或再捏合一次 → 收起大图
   规则判定与 ML 接管都会把最终结果写回 gesture.*，所以统一在 applyTakeover()
   之后调用；大图打开时场景特效脉冲（OK / 比耶 / 点赞 / 挥手）由 watch* 抑制。
   ============================================================ */
const VIEWER_FIST_HOLD_MS = 160;    // 握拳持续这么久才收起，避免瞬间误判
const VIEWER_POINT_HOLD_MS = 700;   // 指向→捏合过渡期间保留目标，防止捏合瞬间丢失
const VIEWER_SWIPE_DIST = 0.15;     // 张开手掌横向位移阈值（归一化屏幕宽度）
const VIEWER_SWIPE_MAX_MS = 900;    // 超过这个时长还没挥到位就算慢移，重新起算
const VIEWER_SWIPE_MIN_MS = 50;
const VIEWER_SWIPE_COOL_MS = 500;   // 两次切换之间的最小间隔
const VIEWER_SWIPE_SETTLE_MS = 200; // 挥完一次后手要停住这么久，才允许下一次挥动

const viewerHand = {
  pinchPrev: false,        // 上一帧是否捏合（上升沿触发）
  fistSince: 0,            // 握拳开始时间
  pointedId: -1,           // 食指当前指向的照片 id
  pointedAt: 0,            // 最近一次指向命中的时间
  swipeReady: false,       // 滑动起点是否就绪
  swipeX: 0, swipeY: 0, swipeT: 0,
  swipeLocked: false,      // 刚挥完，等手停稳再解锁（避免手收回被当成反向切换）
  swipeStillX: 0, swipeStillY: 0, swipeStillAt: 0,
  swipeCoolUntil: 0,
};

/* ---- 指尖光标：食指指向界面按钮 → 高亮；捏合 → 按下（等价于鼠标点击） ----
   摄像头开启后，界面上的每一个按钮（顶栏 / 配色 / 演出 / 快捷操作 / 弹层关闭…）
   都能只靠手势完成，不必再去够鼠标。文字输入与系统文件选择框仍留给键盘 / 触屏。 */
const HAND_CLICK_SEL = 'button, a[href], label, input, select, textarea, [role="button"], [tabindex]:not([tabindex="-1"])';
const HAND_CLICK_HOLD_MS = 700;    // 指向 → 捏合过渡期间保留目标，防止捏合瞬间丢失
let handHoverEl = null;            // 当前被指尖悬停的可点击元素
let handHoverAt = 0;               // 最近一次悬停命中时间
let handPressEl = null;            // 刚被捏合按下（做回弹反馈）的元素
let handPressTimer = 0;

function isHandClickable(el) {
  if (!el || el.nodeType !== 1) return false;
  if (el.disabled || el.getAttribute("aria-disabled") === "true") return false;
  if (el.closest("[hidden]")) return false;
  if (el.closest("#intro")) return false;      // 请帖阶段还没有摄像头，不参与指尖点击
  // 净屏观赏：除「退出观赏」外其余控件都按设计隐藏，淡出过渡期间也不该被指尖点到
  if (root.classList.contains("is-cinema") && !el.closest("#cinema-exit")) return false;
  if (!isElementVisible(el)) return false;
  try {
    // 正在淡出 / 几乎透明的元素（如刚收起的欢迎卡、过渡中的控件）不接指尖点击
    if (parseFloat(window.getComputedStyle(el).opacity) < 0.15) return false;
  } catch (e) { /* 忽略 */ }
  return true;
}

const HAND_HIT_RADII = [6, 10];   // 指尖命中容差（px）：手在镜头前会轻微抖动，小按钮也要好点
const HAND_HIT_DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0], [1, -1], [1, 1], [-1, 1], [-1, -1]];

function handTargetAt(px, py) {
  const el = document.elementFromPoint(px, py);
  if (!el || !el.closest) return null;
  const hit = el.closest(HAND_CLICK_SEL);
  if (!hit || !isHandClickable(hit)) return null;
  return hit;
}

/** 镜像归一化屏幕坐标（0..1）下最上层的可点击元素；没有则返回 null。
 *  指尖精确落点没命中时，在 ±6 / ±10px 的 8 个方向补采样，取离指尖最近的那个控件
 *  （否则 32px 高的胶囊按钮要指尖严丝合缝压上去，实际很难点中）。 */
function findHandTarget(nx, ny) {
  if (!(nx >= 0 && nx <= 1 && ny >= 0 && ny <= 1)) return null;
  const px = nx * window.innerWidth, py = ny * window.innerHeight;
  const direct = handTargetAt(px, py);
  if (direct) return direct;
  for (const rad of HAND_HIT_RADII) {
    let best = null, bestD = Infinity;
    for (const [dx, dy] of HAND_HIT_DIRS) {
      const el = handTargetAt(px + dx * rad, py + dy * rad);
      if (!el) continue;
      const d = dx * dx + dy * dy;
      if (d < bestD) { bestD = d; best = el; }
    }
    if (best) return best;
  }
  return null;
}

function pointNearEl(el, nx, ny, padPx) {
  const r = el.getBoundingClientRect();
  const px = nx * window.innerWidth, py = ny * window.innerHeight;
  return px >= r.left - padPx && px <= r.right + padPx && py >= r.top - padPx && py <= r.bottom + padPx;
}

function setHandHover(el, t = 0) {
  if (el === handHoverEl) {
    if (el) handHoverAt = t;
    return;
  }
  if (handHoverEl) handHoverEl.classList.remove("is-hand-hover");
  handHoverEl = el || null;
  if (handHoverEl) {
    handHoverEl.classList.add("is-hand-hover");
    handHoverAt = t;
  } else {
    handHoverAt = 0;
  }
}

function pressHandTarget(el) {
  if (!el) return;
  // 系统文件选择框只能由真实点击 / 触摸唤起：给明确指引，不假装点得动
  if (el.id === "dropzone") {
    showToast("上传照片要打开系统文件框，这一步请用鼠标或触屏点这里", 2800);
    return;
  }
  // 全屏受浏览器安全策略限制，必须由真实点击 / 按键触发；手势的合成点击会被拒绝
  if (el.id === "fullscreen-btn") {
    showToast("全屏需要一次真实点击（或按 F11）才能进入", 2600);
    return;
  }
  if (handPressEl) handPressEl.classList.remove("is-hand-pressed");
  handPressEl = el;
  el.classList.add("is-hand-pressed");
  clearTimeout(handPressTimer);
  handPressTimer = setTimeout(() => {
    if (handPressEl) handPressEl.classList.remove("is-hand-pressed");
    handPressEl = null;
  }, 220);
  sfx("click");
  try { el.click(); } catch (e) { console.warn("指尖点击失败", e); }
}

/** 大图开关时清理手势查看器状态（不动 pinchPrev：按住捏合关闭后不应立刻又打开） */
function resetViewerGestureForOpen() {
  viewerHand.fistSince = 0;
  viewerHand.pointedId = -1;
  viewerHand.pointedAt = 0;
  viewerHand.swipeReady = false;
  viewerHand.swipeLocked = false;
  viewerHand.swipeCoolUntil = 0;
  setHandHover(null);
  setGestureFocus(0, 0, false);
}

/** 完全重置（手离开画面 / 重置识别 / 测试用）：连捏合边沿一起清掉 */
function resetViewerGestureState() {
  viewerHand.pinchPrev = false;
  resetViewerGestureForOpen();
}

function updateViewerGestureControls(t = now()) {
  const g = gesture;
  const hand = !!g.handPresent && g.handCount > 0;
  const pinchNow = !!g.pinch;
  const pinchRising = pinchNow && !viewerHand.pinchPrev;
  viewerHand.pinchPrev = pinchNow;

  if (!hand) {
    if (viewerHand.fistSince || viewerHand.pointedId >= 0 || viewerHand.swipeReady || viewerHand.swipeLocked) {
      resetViewerGestureForOpen();
    }
    return;
  }

  if (viewerState.open) {
    // 大图里：手势全部服务于查看器
    if (viewerHand.pointedId >= 0) {
      viewerHand.pointedId = -1;
      setGestureFocus(0, 0, false);
    }

    // 1) 握拳 → 收起（持续 160ms；同时兼容 ML 接管的 fist 与规则层张合度）
    const fistNow = g.mode === "fist" ||
      (g.openness < 0.3 && !g.ok && !g.victory && !g.thumbsUp && !g.pinch);
    if (fistNow) {
      if (!viewerHand.fistSince) viewerHand.fistSince = t;
      if (t - viewerHand.fistSince >= VIEWER_FIST_HOLD_MS) {
        viewerHand.fistSince = 0;
        closeViewer();
        showToast("握拳 · 已收起照片", 1600);
        sfx("close");
        return;
      }
    } else {
      viewerHand.fistSince = 0;
    }

    // 2) 再捏合一次 → 收起（与「捏合抓起」成对，像拿起再放下）
    if (pinchRising) {
      closeViewer();
      showToast("捏合 · 已收起照片", 1600);
      sfx("close");
      return;
    }

    // 3) 张开手掌左右挥动 → 上一张 / 下一张
    const openPalm = g.openness >= 0.55 && !pinchNow && !g.ok && !g.victory && !g.thumbsUp && !fistNow;
    if (!openPalm || g.handCount > 1) {
      viewerHand.swipeReady = false;
      viewerHand.swipeLocked = false;
      return;
    }
    const x = g.palmX, y = g.palmY;
    if (viewerHand.swipeLocked) {
      // 手回到原位 / 继续移动时不解锁；停住 220ms 才重新起算，避免「手收回去」被当成反向翻页
      if (Math.abs(x - viewerHand.swipeStillX) < 0.03 && Math.abs(y - viewerHand.swipeStillY) < 0.05) {
        if (t - viewerHand.swipeStillAt >= VIEWER_SWIPE_SETTLE_MS) {
          viewerHand.swipeLocked = false;
          viewerHand.swipeReady = true;
          viewerHand.swipeX = x; viewerHand.swipeY = y; viewerHand.swipeT = t;
        }
      } else {
        viewerHand.swipeStillX = x; viewerHand.swipeStillY = y; viewerHand.swipeStillAt = t;
      }
      return;
    }
    if (!viewerHand.swipeReady) {
      viewerHand.swipeReady = true;
      viewerHand.swipeX = x; viewerHand.swipeY = y; viewerHand.swipeT = t;
      return;
    }
    const dt = t - viewerHand.swipeT;
    const dx = x - viewerHand.swipeX;
    const dy = y - viewerHand.swipeY;
    if (dt > VIEWER_SWIPE_MAX_MS) {
      viewerHand.swipeX = x; viewerHand.swipeY = y; viewerHand.swipeT = t;
      return;
    }
    if (t < viewerHand.swipeCoolUntil || dt < VIEWER_SWIPE_MIN_MS) return;
    if (Math.abs(dx) >= VIEWER_SWIPE_DIST && Math.abs(dx) > Math.abs(dy) * 1.6) {
      // 镜像后的 palmX：手往左挥 → 下一张；往右挥 → 上一张（与触屏左滑翻页一致）
      stepViewer(dx < 0 ? 1 : -1);
      sfx("click");
      viewerHand.swipeCoolUntil = t + VIEWER_SWIPE_COOL_MS;
      viewerHand.swipeLocked = true;
      viewerHand.swipeStillX = x; viewerHand.swipeStillY = y; viewerHand.swipeStillAt = t;
      viewerHand.swipeReady = false;
    }
    return;
  }

  // 大图未打开：食指先当「屏幕指针」——指向界面按钮会高亮，捏合按下；
  // 没指向按钮时，再指向树上的照片，捏合抓起（与之前一致）
  viewerHand.fistSince = 0;
  viewerHand.swipeReady = false;
  viewerHand.swipeLocked = false;

  pruneDialogs();
  const blocked = openDialogs.length > 0;   // 有弹层（相册 / 题字 / 欢迎卡 / 速查…）时，捏合只点弹层里的按钮
  const pointing = g.point && !pinchNow;
  let uiEl = null;

  if (pointing) {
    uiEl = findHandTarget(g.pointX, g.pointY);
    if (uiEl) {
      setHandHover(uiEl, t);
    } else if (handHoverEl) {
      // 指尖移开按钮（去指照片或空白）立即取消悬停；仅在刚滑出边缘 12px 内保留，避免手抖导致金环闪烁
      const keep = isHandClickable(handHoverEl) && pointNearEl(handHoverEl, g.pointX, g.pointY, 12);
      if (!keep) setHandHover(null, t);
    }
  } else if (!pinchNow && handHoverEl && t - handHoverAt > HAND_CLICK_HOLD_MS) {
    setHandHover(null, t);
  }

  if (uiEl) {
    // 指尖落在界面按钮上：不参与照片指向
    if (viewerHand.pointedId >= 0) viewerHand.pointedId = -1;
    setGestureFocus(0, 0, false);
  } else if (pointing && !blocked) {
    const id = setGestureFocus(g.pointX, g.pointY, true);
    if (id >= 0) {
      viewerHand.pointedId = id;
      viewerHand.pointedAt = t;
    } else if (viewerHand.pointedId >= 0) {
      viewerHand.pointedId = -1;
    }
  } else if (viewerHand.pointedId >= 0 && (blocked || t - viewerHand.pointedAt > VIEWER_POINT_HOLD_MS)) {
    // 不再指向（或正在过渡到捏合）超过保留时间 → 清掉高亮
    viewerHand.pointedId = -1;
    setGestureFocus(0, 0, false);
  }

  if (pinchRising) {
    // 1) 指尖正指着界面按钮：捏合 = 按下按钮（优先于照片）
    if (handHoverEl && t - handHoverAt <= HAND_CLICK_HOLD_MS) {
      const target = handHoverEl;
      setHandHover(null, t);
      pressHandTarget(target);
      return;
    }
    if (blocked) return;                    // 弹层打开时捏合不随机开照片
    if (photos.length) {
      let rec = null;
      if (viewerHand.pointedId >= 0) rec = photos.find((p) => p.id === viewerHand.pointedId) || null;
      if (!rec) rec = photos[Math.floor(Math.random() * photos.length)];
      viewerHand.pointedId = -1;
      setGestureFocus(0, 0, false);
      openViewer(rec);
    }
  }
}

/* ---- 查看器底部工具栏：幻灯片（空格） + 下载当前照片（D） ---- */
function ensureSlideshowButton() {
  if (slideshowBtn) return slideshowBtn;
  if (!els.viewer) return null;
  let bar = els.viewer.querySelector(".photo-viewer__tools");
  if (!bar) {
    bar = document.createElement("div");
    bar.className = "photo-viewer__tools";
    els.viewer.appendChild(bar);
  }
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "photo-viewer__slide";
  btn.id = "viewer-slideshow";
  btn.setAttribute("aria-pressed", "false");
  btn.title = "自动播放（空格）";
  btn.textContent = "幻灯片";
  btn.addEventListener("click", () => toggleSlideshow());
  bar.appendChild(btn);

  const dl = document.createElement("button");
  dl.type = "button";
  dl.className = "photo-viewer__slide photo-viewer__download";
  dl.id = "viewer-download";
  dl.title = "下载当前照片（D）";
  dl.setAttribute("aria-label", "下载当前照片");
  dl.textContent = "下载照片";
  dl.addEventListener("click", () => { downloadCurrentPhoto(); });
  bar.appendChild(dl);

  slideshowBtn = btn;
  return btn;
}

function syncSlideshowButton() {
  if (!slideshowBtn) return;
  slideshowBtn.setAttribute("aria-pressed", String(slideshow.on));
  slideshowBtn.textContent = slideshow.on ? "暂停幻灯片" : "幻灯片";
}

function clearSlideshowTimer() {
  if (slideshow.timer !== null) {
    clearInterval(slideshow.timer);
    slideshow.timer = null;
  }
}

function armSlideshowTimer() {
  clearSlideshowTimer();
  if (!slideshow.on || !viewerState.open) return;
  slideshow.timer = setInterval(() => {
    if (!slideshow.on || !viewerState.open) return;
    if (viewerEditing) return;          // 正在改标题时不翻页
    if (photos.length < 2) return;
    stepViewer(1);
  }, SLIDESHOW_INTERVAL_MS);
}

function setSlideshow(on) {
  const next = !!on;
  if (slideshow.on === next) { syncSlideshowButton(); return; }
  slideshow.on = next;
  if (next && viewerState.open) armSlideshowTimer(); else clearSlideshowTimer();
  syncSlideshowButton();
  if (next && viewerState.open) showToast("幻灯片播放中 · 每 3.5 秒翻一页，按空格暂停", 2200);
}

function toggleSlideshow() {
  if (!viewerState.open) return;
  setSlideshow(!slideshow.on);
}

function stopSlideshow() {
  slideshow.on = false;
  clearSlideshowTimer();
  syncSlideshowButton();
}

/* ---- 下载当前大图（D 键） ---- */
function photoDownloadExt(rec) {
  const file = String((rec && rec.file) || "");
  const fm = /\.([a-z0-9]{2,5})$/i.exec(file);
  if (fm) {
    const ext = fm[1].toLowerCase();
    return ext === "jpeg" ? "jpg" : ext;
  }
  const src = String((rec && rec.src) || "");
  const dm = /^data:image\/([a-z0-9.+-]+)/i.exec(src);
  if (dm) {
    const t = dm[1].toLowerCase();
    return t === "jpeg" ? "jpg" : t === "svg+xml" ? "svg" : t;
  }
  const clean = src.split(/[?#]/)[0];
  const sm = /\.([a-z0-9]{2,5})$/i.exec(clean);
  if (sm) {
    const ext = sm[1].toLowerCase();
    return ext === "jpeg" ? "jpg" : ext;
  }
  return "jpg";
}

function photoDownloadName(rec) {
  const title = String((rec && rec.caption) || "圣诞回忆")
    .replace(/[\\/:*?"<>|\r\n]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 40) || "圣诞回忆";
  return title + "." + photoDownloadExt(rec);
}

function triggerAnchorDownload(href, filename) {
  const a = document.createElement("a");
  a.href = href;
  a.download = filename;
  a.rel = "noopener";
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

async function downloadCurrentPhoto() {
  if (!viewerState.open) return;
  const rec = photos.find(p => p.id === viewerState.id);
  if (!rec || !rec.src) return;
  const filename = photoDownloadName(rec);
  const src = String(rec.src);
  const isRemote = /^https?:\/\//i.test(src);
  let sameOrigin = !isRemote;
  if (isRemote) {
    try { sameOrigin = new URL(src, location.href).origin === location.origin; }
    catch (e) { sameOrigin = false; }
  }
  if (sameOrigin) {
    // data: / blob: / 同源图片：<a download> 可直接保存
    triggerAnchorDownload(src, filename);
    showToast("已保存当前照片", 1600);
    return;
  }
  // 跨域图片：先尝试 fetch 成 Blob（对方允许 CORS 才能成功）
  try {
    const res = await fetch(src, { mode: "cors", credentials: "omit", cache: "no-store" });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    triggerAnchorDownload(url, filename);
    setTimeout(() => { try { URL.revokeObjectURL(url); } catch (e) { /* 忽略 */ } }, 4000);
    showToast("已保存当前照片", 1600);
  } catch (e) {
    console.warn("下载当前大图失败", e);
    showToast("这张照片来自其他网站，浏览器不让直接保存，可以长按图片另存", 3200);
  }
}

/* ---- 标题就地编辑 ---- */
function beginCaptionEdit() {
  if (!viewerState.open || viewerEditing) return;
  const rec = photos.find(p => p.id === viewerState.id);
  if (!rec) return;
  viewerEditing = true;
  els.viewerTitleInput.value = rec.caption || "";
  els.viewerTitle.hidden = true;
  els.viewerEdit.hidden = true;
  els.viewerTitleInput.hidden = false;
  els.viewerTitleInput.focus();
  els.viewerTitleInput.select();
}

function endCaptionEdit(commit) {
  if (!viewerEditing) return;
  viewerEditing = false;
  const rec = photos.find(p => p.id === viewerState.id);
  const text = els.viewerTitleInput.value;
  els.viewerTitleInput.hidden = true;
  els.viewerTitle.hidden = false;
  els.viewerEdit.hidden = false;
  if (commit && rec) setPhotoCaption(rec.id, text);
  if (rec) els.viewerTitle.textContent = rec.caption || "圣诞回忆";
}

// 点树上的照片 → 打开大图（main.js 的 raycast 命中后通过事件总线通知）
bus.on("photo:open", (rec) => {
  if (!rec) return;
  closeMemory();
  openViewer(rec);
});

// 关闭入口：按钮 / 背景 / Esc（Esc 见文件末尾的键盘快捷）
els.viewerClose.addEventListener("click", () => closeViewer());
els.viewer.querySelector(".photo-viewer__backdrop").addEventListener("click", () => closeViewer());
els.viewerPrev.addEventListener("click", () => stepViewer(-1));
els.viewerNext.addEventListener("click", () => stepViewer(1));
ensureSlideshowButton();
els.viewerTitle.addEventListener("click", beginCaptionEdit);
els.viewerEdit.addEventListener("click", beginCaptionEdit);
els.viewerTitleInput.addEventListener("blur", () => endCaptionEdit(true));
els.viewerTitleInput.addEventListener("keydown", (e) => {
  e.stopPropagation();   // 编辑标题时不触发翻页 / 关闭
  if (e.key === "Enter") { e.preventDefault(); endCaptionEdit(true); }
  else if (e.key === "Escape") { e.preventDefault(); endCaptionEdit(false); }
});

// 键盘翻页 / 幻灯片（空格）/ 下载当前大图（D）
document.addEventListener("keydown", (e) => {
  if (!viewerState.open || viewerEditing) return;
  if (e.key === "ArrowLeft") { e.preventDefault(); stepViewer(-1); }
  else if (e.key === "ArrowRight") { e.preventDefault(); stepViewer(1); }
  else if (e.key === " " || e.code === "Space") {
    e.preventDefault();
    // 焦点落在关闭 / 翻页按钮上时，空格默认会触发按钮点击：先移开焦点再切换幻灯片
    const active = document.activeElement;
    if (active && active !== document.body && els.viewer.contains(active) && typeof active.blur === "function") {
      try { active.blur(); } catch (err) { /* 忽略 */ }
    }
    toggleSlideshow();
  } else if (e.key === "d" || e.key === "D") {
    e.preventDefault();
    downloadCurrentPhoto();
  }
});

// 大图关闭入口：× 按钮 / 点背景 / 点照片 / 点卡片外的空白 / 下滑 / Esc（Esc 见文件末尾键盘快捷）
// 之前只有 × 和背景能关，手机上卡片几乎占满屏幕、又没法按 Esc，用户会觉得「只能点那个叉」。
// 现在：
//   · 轻点照片本身（位移 < 8px、按住 < 500ms）→ 关闭；
//   · 在任意非交互区域向下滑 > 60px → 关闭；
//   · 点舞台空白（卡片与标题之外的区域）→ 关闭（装饰层已设为 pointer-events:none，事件会落到 stage 上）。
const viewerStage = els.viewer.querySelector(".photo-viewer__stage");
viewerStage.addEventListener("click", (e) => {
  if (e.target === viewerStage) closeViewer();
});

// 触屏手势：左右滑动翻页 / 下滑关闭 / 轻点照片关闭
let viewerGesture = null;
els.viewer.addEventListener("pointerdown", (e) => {
  // 按钮、输入框、标题（可点击改字）不参与手势
  if (e.target.closest && e.target.closest("button, input, #viewer-title, .photo-viewer__title")) return;
  if (e.pointerType === "mouse" && e.button !== 0) return;
  viewerGesture = {
    id: e.pointerId,
    x: e.clientX, y: e.clientY, t: performance.now(),
    onCard: !!(e.target.closest && e.target.closest(".photo-viewer__card")),
    onMat: !!(e.target.closest && e.target.closest(".photo-viewer__mat")),
  };
});
els.viewer.addEventListener("pointerup", (e) => {
  const g = viewerGesture;
  if (!g || g.id !== e.pointerId) return;
  viewerGesture = null;
  const dx = e.clientX - g.x, dy = e.clientY - g.y;
  const adx = Math.abs(dx), ady = Math.abs(dy);
  const held = performance.now() - g.t;
  if (ady > 60 && ady > adx * 1.2) { if (dy > 0) closeViewer(); return; }   // 下滑关闭
  if (g.onCard && adx > 45 && adx > ady * 1.4) { stepViewer(dx < 0 ? 1 : -1); return; }   // 左右翻页
  if (g.onMat && adx < 8 && ady < 8 && held < 500) closeViewer();            // 轻点照片关闭
});
els.viewer.addEventListener("pointercancel", () => { viewerGesture = null; });

// 窗口尺寸变化时重排相框（只在打开着的时候算）
window.addEventListener("resize", () => {
  if (!viewerState.open) return;
  const rec = photos.find(p => p.id === viewerState.id);
  if (rec) layoutViewerCard(rec);
});

/* ============================================================
   七·五、上传照片持久化（IndexedDB 存 Blob + caption，启动时恢复）
   ============================================================ */
const PHOTO_DB_NAME = "xmas-photo-wall-v1";
const PHOTO_STORE_NAME = "uploads";
const uploads = new Map();      // rec.id -> { uid, blob, name, caption, createdAt }
const objectUrls = new Map();   // rec.id -> 由本模块创建的 blob: URL（删除时释放）
let photoDbPromise = null;
let storageWarned = false;

function openPhotoDb() {
  if (photoDbPromise) return photoDbPromise;
  photoDbPromise = new Promise((resolve, reject) => {
    let req;
    try {
      if (!("indexedDB" in window)) { reject(new Error("IndexedDB 不可用")); return; }
      req = indexedDB.open(PHOTO_DB_NAME, 1);
    } catch (e) { reject(e); return; }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(PHOTO_STORE_NAME)) {
        const store = db.createObjectStore(PHOTO_STORE_NAME, { keyPath: "id" });
        store.createIndex("createdAt", "createdAt");
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => { try { db.close(); } catch (e) { /* 忽略 */ } photoDbPromise = null; };
      resolve(db);
    };
    req.onerror = () => reject(req.error || new Error("IndexedDB 打开失败"));
    req.onblocked = () => reject(new Error("IndexedDB 被占用"));
  }).catch((e) => { photoDbPromise = null; throw e; });
  return photoDbPromise;
}

async function idbPutPhoto(record) {
  const db = await openPhotoDb();
  await new Promise((resolve, reject) => {
    let tx;
    try { tx = db.transaction(PHOTO_STORE_NAME, "readwrite"); } catch (e) { reject(e); return; }
    tx.objectStore(PHOTO_STORE_NAME).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error("写入失败"));
    tx.onabort = () => reject(tx.error || new Error("写入中止"));
  });
}

async function idbDeletePhoto(id) {
  const db = await openPhotoDb();
  await new Promise((resolve, reject) => {
    let tx;
    try { tx = db.transaction(PHOTO_STORE_NAME, "readwrite"); } catch (e) { reject(e); return; }
    tx.objectStore(PHOTO_STORE_NAME).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error("删除失败"));
    tx.onabort = () => reject(tx.error || new Error("删除中止"));
  });
}

async function idbGetAllPhotos() {
  const db = await openPhotoDb();
  return new Promise((resolve, reject) => {
    let tx;
    try { tx = db.transaction(PHOTO_STORE_NAME, "readonly"); } catch (e) { reject(e); return; }
    const req = tx.objectStore(PHOTO_STORE_NAME).getAll();
    let out = [];
    req.onsuccess = () => { out = Array.isArray(req.result) ? req.result : []; };
    tx.oncomplete = () => resolve(out);
    tx.onerror = () => reject(tx.error || new Error("读取失败"));
    tx.onabort = () => reject(tx.error || new Error("读取中止"));
  });
}

/** 配额 / 存储异常：降级为本次浏览有效，只提示一次，不打断体验 */
function handlePhotoStorageError(err) {
  console.warn("上传照片持久化失败（已降级为仅本次浏览保留）", err);
  if (storageWarned) return;
  storageWarned = true;
  const quota = err && (err.name === "QuotaExceededError" || err.code === 22 || /quota/i.test(String(err.message || "")));
  showToast(quota
    ? "浏览器存储空间不足，这张照片只在本次浏览中保留"
    : "当前环境无法长期保存照片，本次上传只在这次浏览中保留", 4200);
}

function releasePhotoResources(rec) {
  if (!rec) return;
  const url = objectUrls.get(rec.id);
  if (url) {
    try { URL.revokeObjectURL(url); } catch (e) { /* 忽略 */ }
    objectUrls.delete(rec.id);
  }
  const up = uploads.get(rec.id);
  if (up) {
    uploads.delete(rec.id);
    idbDeletePhoto(up.uid).catch((e) => console.warn("删除已保存照片失败", e));
  }
  // main.js 侧仍在排队的解码任务 / 位图由 main.js 的 removePhoto 负责释放
}

/** 删除照片（按钮入口）：先落盘清理再交给 main.js 移除 3D 对象 */
function deletePhotoById(id) {
  const rec = photos.find(p => p.id === id);
  releasePhotoResources(rec);
  removePhoto(id);
}

/** 启动时恢复上次上传的照片；不支持 / 读取失败时静默降级为内存态 */
async function restoreUploadedPhotos() {
  let records = [];
  try { records = await idbGetAllPhotos(); }
  catch (e) { return; }
  if (!records.length) return;
  records.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  for (const r of records) {
    if (!r || !r.id || !r.blob) continue;
    try {
      const key = "upload:" + r.id;
      const name = r.name || "";
      const manual = captionOverrides[key];
      const caption = (typeof manual === "string" && manual.trim())
        ? manual.trim()
        : (r.caption || resolveCaption(key, name, photos.length));
      const url = URL.createObjectURL(r.blob);
      const rec = addPhoto(url, caption, { key, file: name });
      objectUrls.set(rec.id, url);
      uploads.set(rec.id, { uid: r.id, blob: r.blob, name, caption, createdAt: r.createdAt || Date.now() });
    } catch (e) {
      console.warn("恢复上传照片失败", e);
    }
  }
}

/* ============================================================
   八、回忆面板（照片墙）
   ============================================================ */
let memoryDirty = true;
function renderMemory() {
  els.memoryCount.textContent = String(photos.length).padStart(2, "0");
  // 一张照片都没有时给出空状态提示（不只是空白列表）
  if (els.galleryEmpty) els.galleryEmpty.hidden = photos.length > 0;
  // 面板没打开时不建 DOM：每张卡片一个 <img>，24 张会把整批照片再下载一遍
  // （实测首屏图片流量直接翻倍）。打开面板时再补渲染。
  if (!els.memoryPanel.classList.contains("is-open")) { memoryDirty = true; return; }
  memoryDirty = false;
  els.memoryList.innerHTML = "";
  photos.forEach((rec, i) => {
    const card = document.createElement("div");
    card.className = "memory-card";
    card.tabIndex = 0;

    const img = document.createElement("img");
    img.src = rec.src;
    img.alt = rec.caption;
    card.appendChild(img);

    const idx = document.createElement("span");
    idx.className = "memory-card__index";
    idx.textContent = String(i + 1).padStart(2, "0");
    card.appendChild(idx);

    const title = document.createElement("span");
    title.className = "memory-card__title";
    title.textContent = rec.caption;
    card.appendChild(title);

    const del = document.createElement("button");
    del.className = "memory-card__remove";
    del.setAttribute("aria-label", "删除照片");
    del.textContent = "×";
    del.addEventListener("click", (e) => { e.stopPropagation(); deletePhotoById(rec.id); });
    card.appendChild(del);

    const open = () => { closeMemory(); openViewer(rec); };
    card.addEventListener("click", open);
    card.addEventListener("keydown", (e) => { if (e.key === "Enter") open(); });
    els.memoryList.appendChild(card);
  });
}
bus.on("photo:added", renderMemory);
bus.on("photo:removed", (id) => {
  // 兜底：无论从哪里删除，都释放本模块持有的 blob URL 与 IndexedDB 记录
  const rec = photos.find(p => p.id === id) || { id };
  releasePhotoResources(rec);
  if (viewerState.open && viewerState.id === id) closeViewer(true);
  renderMemory();
});
// 改标题：面板卡片和大图里的那行字都要跟着变
bus.on("photo:caption", (rec) => {
  renderMemory();
  if (viewerState.open && viewerState.id === rec.id) {
    els.viewerTitle.textContent = rec.caption || "圣诞回忆";
    els.viewerDesc.textContent = viewerDescription(rec);
  }
});
renderMemory();

function openMemory() {
  // 相册与欢迎引导卡都停靠在右侧，重叠时会互相遮挡：打开相册即视为已了解引导（不抢焦点，交给下方 pushDialog）
  dismissWelcome(false);
  els.memoryPanel.classList.add("is-open");
  els.memoryScrim.classList.add("is-open");
  root.classList.add("panel-open");
  if (memoryDirty) renderMemory();   // 第一次打开（或期间照片有变动）时才真正建卡片
  pushDialog(dialogElFor(els.memoryPanel), { initialFocus: els.memoryClose });
}
function closeMemory() {
  const wasOpen = els.memoryPanel.classList.contains("is-open");
  els.memoryPanel.classList.remove("is-open");
  els.memoryScrim.classList.remove("is-open");
  root.classList.remove("panel-open");
  if (wasOpen) popDialog(dialogElFor(els.memoryPanel));
}
els.memoryBtn.addEventListener("click", openMemory);
els.memoryClose.addEventListener("click", closeMemory);
els.memoryScrim.addEventListener("click", closeMemory);

/* ---- 分享这份礼物：链接带主题 + 个性化参数，优先系统分享，其次复制到剪贴板 ---- */
function buildShareUrl() {
  const base = (location.origin && location.origin !== "null")
    ? location.origin + location.pathname
    : location.href.split(/[?#]/)[0];
  const parts = [];
  const theme = getTheme();
  if (theme && theme.key) parts.push("theme=" + encodeURIComponent(theme.key));
  if (giftTo) parts.push("to=" + encodeURIComponent(giftTo));
  if (giftFrom) parts.push("from=" + encodeURIComponent(giftFrom));
  if (giftMessage) parts.push("msg=" + encodeURIComponent(giftMessage));
  return parts.length ? base + "?" + parts.join("&") : base;
}

async function copyTextToClipboard(text) {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (e) { /* 无权限 / 非安全上下文：走下面的兜底 */ }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.top = "-1000px";
    ta.style.left = "-1000px";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    try { ta.setSelectionRange(0, text.length); } catch (e) { /* 忽略 */ }
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch (e) {
    return false;
  }
}

/* ---- 分享弹层：二维码 + 链接 + 复制 + 系统分享（qrcode-generator 按需加载） ---- */
const SHARE_QR_LIB_SRC = "./vendor/qrcode/qrcode.js";
const SHARE_QR_QUIET = 4;
const SHARE_QR_DARK = "#0b1a12";
const SHARE_QR_LIGHT = "#fffaf0";
let shareQrLibPromise = null;
let shareDialog = null;
let shareUrl = "";
let shareCopyTimer = 0;
const shareQrState = { seq: 0, text: "", ok: false };

/** 按需加载本地 qrcode-generator（经典脚本，加载后挂到 window.qrcode），只加载一次 */
function loadQrLib() {
  if (typeof window.qrcode === "function") return Promise.resolve(window.qrcode);
  if (shareQrLibPromise) return shareQrLibPromise;
  shareQrLibPromise = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SHARE_QR_LIB_SRC;
    script.async = true;
    script.dataset.qrLib = "1";
    script.onload = () => {
      if (typeof window.qrcode === "function") resolve(window.qrcode);
      else { shareQrLibPromise = null; reject(new Error("qrcode lib unavailable")); }
    };
    script.onerror = () => { shareQrLibPromise = null; reject(new Error("qrcode lib load failed")); };
    document.head.appendChild(script);
  });
  return shareQrLibPromise;
}

/** 二维码矩阵 → 单条路径（同行连续深色模块合并，节点少、路径短） */
function shareQrPathData(qr, quiet) {
  const n = qr.getModuleCount();
  let d = "";
  for (let r = 0; r < n; r++) {
    let c = 0;
    while (c < n) {
      if (!qr.isDark(r, c)) { c += 1; continue; }
      const start = c;
      while (c < n && qr.isDark(r, c)) c += 1;
      d += `M${start + quiet},${r + quiet}h${c - start}v1h-${c - start}z`;
    }
  }
  return d;
}

function createShareQrSvg(qr) {
  const NS = "http://www.w3.org/2000/svg";
  const total = qr.getModuleCount() + SHARE_QR_QUIET * 2;
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${total} ${total}`);
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  svg.setAttribute("shape-rendering", "crispEdges");
  svg.setAttribute("class", "share-dialog__qr-svg");
  const bg = document.createElementNS(NS, "rect");
  bg.setAttribute("width", String(total));
  bg.setAttribute("height", String(total));
  bg.setAttribute("fill", SHARE_QR_LIGHT);
  const path = document.createElementNS(NS, "path");
  path.setAttribute("fill", SHARE_QR_DARK);
  path.setAttribute("d", shareQrPathData(qr, SHARE_QR_QUIET));
  svg.append(bg, path);
  return svg;
}

function ensureShareDialog() {
  if (shareDialog) return shareDialog;
  const dialog = document.createElement("div");
  dialog.className = "share-dialog";
  dialog.id = "share-dialog";
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", "true");
  dialog.setAttribute("aria-labelledby", "share-dialog-title");
  dialog.hidden = true;

  const card = document.createElement("div");
  card.className = "share-dialog__card";

  const closeBtn = document.createElement("button");
  closeBtn.className = "share-dialog__close";
  closeBtn.id = "share-close";
  closeBtn.type = "button";
  closeBtn.setAttribute("aria-label", "关闭分享");
  closeBtn.textContent = "×";
  closeBtn.addEventListener("click", closeShareDialog);

  const eyebrow = document.createElement("div");
  eyebrow.className = "share-dialog__eyebrow";
  eyebrow.textContent = "Share the gift";

  const title = document.createElement("h2");
  title.className = "share-dialog__title";
  title.id = "share-dialog-title";
  title.textContent = "分享这份礼物";

  const lead = document.createElement("p");
  lead.className = "share-dialog__lead";
  lead.textContent = "把这条链接发给 TA，打开就是写着 TA 名字的圣诞树。";

  const qr = document.createElement("div");
  qr.className = "share-dialog__qr";
  qr.id = "share-qr";
  qr.setAttribute("role", "img");
  qr.setAttribute("aria-label", "分享链接二维码");

  const qrTip = document.createElement("p");
  qrTip.className = "share-dialog__qr-tip";
  qrTip.id = "share-qr-tip";
  qrTip.textContent = "手机扫一扫，直接打开";

  const row = document.createElement("div");
  row.className = "share-dialog__row";

  const urlInput = document.createElement("input");
  urlInput.className = "share-dialog__url";
  urlInput.id = "share-url";
  urlInput.type = "text";
  urlInput.readOnly = true;
  urlInput.spellcheck = false;
  urlInput.setAttribute("aria-label", "分享链接");
  urlInput.addEventListener("focus", () => {
    try { urlInput.select(); } catch (e) { /* 忽略 */ }
  });

  const copyBtn = document.createElement("button");
  copyBtn.className = "share-dialog__copy";
  copyBtn.id = "share-copy";
  copyBtn.type = "button";
  copyBtn.textContent = "复制链接";
  copyBtn.addEventListener("click", handleShareCopy);

  row.append(urlInput, copyBtn);

  const nativeBtn = document.createElement("button");
  nativeBtn.className = "share-dialog__native";
  nativeBtn.id = "share-native";
  nativeBtn.type = "button";
  nativeBtn.hidden = true;
  nativeBtn.textContent = "用系统分享";
  nativeBtn.addEventListener("click", handleShareNative);

  const status = document.createElement("p");
  status.className = "share-dialog__status";
  status.id = "share-status";
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");

  card.append(closeBtn, eyebrow, title, lead, qr, qrTip, row, nativeBtn, status);
  dialog.appendChild(card);
  dialog.addEventListener("click", (e) => { if (e.target === dialog) closeShareDialog(); });
  document.body.appendChild(dialog);
  shareDialog = dialog;
  return dialog;
}

function setShareQrVisible(visible) {
  if (!shareDialog) return;
  const qr = shareDialog.querySelector("#share-qr");
  const tip = shareDialog.querySelector("#share-qr-tip");
  if (qr) qr.hidden = !visible;
  if (tip) tip.hidden = !visible;
}

async function renderShareQr(url, seq) {
  const dialog = shareDialog;
  if (!dialog) return;
  const qrEl = dialog.querySelector("#share-qr");
  try {
    const lib = await loadQrLib();
    if (seq !== shareQrState.seq || !shareDialog) return;
    const qr = lib(0, "M");
    qr.addData(url);
    qr.make();
    qrEl.replaceChildren(createShareQrSvg(qr));
    qrEl.classList.remove("is-loading");
    setShareQrVisible(true);
    shareQrState.ok = true;
    shareQrState.text = url;
  } catch (e) {
    // 二维码库加载失败 / 生成异常：隐藏二维码区块，不打断复制链接
    if (seq !== shareQrState.seq) return;
    shareQrState.ok = false;
    shareQrState.text = "";
    qrEl.classList.remove("is-loading");
    qrEl.replaceChildren();
    setShareQrVisible(false);
  }
}

function openShareDialog() {
  const dialog = ensureShareDialog();
  if (!dialog.hidden) return;
  const url = buildShareUrl();
  shareUrl = url;
  const urlInput = dialog.querySelector("#share-url");
  const copyBtn = dialog.querySelector("#share-copy");
  const nativeBtn = dialog.querySelector("#share-native");
  const status = dialog.querySelector("#share-status");
  const qrEl = dialog.querySelector("#share-qr");
  const qrTip = dialog.querySelector("#share-qr-tip");

  clearTimeout(shareCopyTimer);
  urlInput.value = url;
  copyBtn.textContent = "复制链接";
  copyBtn.classList.remove("is-ok", "is-err");
  status.textContent = "";
  status.classList.remove("is-ok", "is-err");
  nativeBtn.hidden = typeof navigator.share !== "function";

  const seq = ++shareQrState.seq;
  shareQrState.ok = false;
  shareQrState.text = "";
  qrEl.replaceChildren();
  qrEl.classList.add("is-loading");
  qrEl.hidden = false;
  if (qrTip) qrTip.hidden = false;
  renderShareQr(url, seq);

  dialog.hidden = false;
  pushDialog(dialog, { initialFocus: copyBtn });
}

function closeShareDialog() {
  const dialog = shareDialog;
  if (!dialog || dialog.hidden) return;
  clearTimeout(shareCopyTimer);
  shareQrState.seq += 1;
  dialog.hidden = true;
  popDialog(dialog);
}

function setShareStatus(text, kind) {
  if (!shareDialog) return;
  const status = shareDialog.querySelector("#share-status");
  if (!status) return;
  status.textContent = text;
  status.classList.toggle("is-ok", kind === "ok");
  status.classList.toggle("is-err", kind === "err");
}

async function handleShareCopy() {
  const dialog = shareDialog;
  if (!dialog) return;
  const url = shareUrl || buildShareUrl();
  const copyBtn = dialog.querySelector("#share-copy");
  const urlInput = dialog.querySelector("#share-url");
  const ok = await copyTextToClipboard(url);
  clearTimeout(shareCopyTimer);
  if (ok) {
    copyBtn.textContent = "已复制 ✓";
    copyBtn.classList.add("is-ok");
    copyBtn.classList.remove("is-err");
    setShareStatus("链接已复制，发给 TA 吧", "ok");
  } else {
    copyBtn.textContent = "复制链接";
    copyBtn.classList.add("is-err");
    copyBtn.classList.remove("is-ok");
    setShareStatus("复制失败，请长按上方链接手动复制", "err");
    try {
      urlInput.focus();
      urlInput.select();
      try { urlInput.setSelectionRange(0, urlInput.value.length); } catch (e) { /* 忽略 */ }
    } catch (e) { /* 忽略 */ }
  }
  // 复制兜底会临时移走焦点，确保焦点仍留在弹层内
  if (ok && !dialog.contains(document.activeElement)) {
    try { copyBtn.focus({ preventScroll: true }); } catch (e) { /* 忽略 */ }
  }
  shareCopyTimer = setTimeout(() => {
    if (!shareDialog) return;
    const btn = shareDialog.querySelector("#share-copy");
    if (!btn) return;
    btn.textContent = "复制链接";
    btn.classList.remove("is-ok", "is-err");
  }, 3000);
}

async function handleShareNative() {
  const dialog = shareDialog;
  if (!dialog) return;
  if (typeof navigator.share !== "function") return;
  const url = shareUrl || buildShareUrl();
  const payload = { title: "一份给你的圣诞礼物", text: "点开，签收你的圣诞树", url };
  try {
    await navigator.share(payload);
    setShareStatus("已唤起系统分享", "ok");
  } catch (err) {
    if (err && err.name === "AbortError") return;   // 用户主动取消：静默
    const ok = await copyTextToClipboard(url);
    if (ok) setShareStatus("系统分享不可用，已为你复制链接", "ok");
    else setShareStatus("系统分享不可用，请长按上方链接手动复制", "err");
  }
}

(function injectShareButton() {
  const panel = els.memoryPanel;
  if (!panel || panel.querySelector(".memory-share")) return;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "memory-share";
  btn.id = "memory-share-btn";
  const star = document.createElement("span");
  star.setAttribute("aria-hidden", "true");
  star.textContent = "✦";
  btn.append(star, document.createTextNode("分享这份礼物"));
  btn.addEventListener("click", openShareDialog);
  const body = panel.querySelector(".memory-panel__body") || panel;
  const listHead = body.querySelector(".memory-list-head");
  if (listHead && listHead.parentNode) listHead.parentNode.insertBefore(btn, listHead);
  else body.appendChild(btn);
})();

/* ---- 上传前处理：格式判断 / 自动标题 / 压缩 ---- */
const UPLOAD_MAX_EDGE = 1600;
const UPLOAD_MAX_BYTES = 1.5 * 1024 * 1024;
const UPLOAD_JPEG_QUALITY = 0.86;
const UNSUPPORTED_IMAGE_HINT = "这张照片的格式浏览器暂时解不开，转成 JPG 再试试";
const IMAGE_EXT_RE = /\.(jpe?g|png|gif|webp|avif|heic|heif|bmp|svg)$/i;
const HEIC_RE = /\.(heic|heif)$/i;

function isImageLikeFile(f) {
  if (!f) return false;
  const name = String(f.name || "");
  if (IMAGE_EXT_RE.test(name)) return true;
  return String(f.type || "").toLowerCase().startsWith("image/");
}
function isHeicFile(f) {
  return /^image\/(heic|heif)$/i.test(String(f.type || "")) || HEIC_RE.test(String(f.name || ""));
}
function isAvifFile(f) {
  return /^image\/avif$/i.test(String(f.type || "")) || /\.avif$/i.test(String(f.name || ""));
}

/** 按拍摄 / 修改日期生成中文标题：节日用专属称呼，其余为「M月D日 · 一个瞬间」 */
const SPECIAL_DATE_TITLES = { "12-24": "平安夜", "12-25": "圣诞节", "12-31": "跨年夜", "1-1": "元旦" };
function dateCaption(ts) {
  let d = new Date(Number.isFinite(ts) && ts > 0 ? ts : Date.now());
  if (Number.isNaN(d.getTime())) d = new Date();
  const m = d.getMonth() + 1;
  const day = d.getDate();
  const special = SPECIAL_DATE_TITLES[m + "-" + day];
  return m + "月" + day + "日 · " + (special || "一个瞬间");
}

/**
 * 上传前压缩：最长边 > 1600px 或体积 > 1.5MB 时等比缩到最长边 1600 并转 JPEG(0.86)。
 * 返回 { blob, unsupported }；unsupported=true 表示浏览器解不开该格式（HEIC/AVIF 等），调用方提示并跳过。
 * createImageBitmap 不可用或解码失败（非 HEIC/AVIF）时回退原文件，不阻断上传。
 */
async function prepareUploadBlob(file) {
  if (isHeicFile(file)) return { blob: null, unsupported: true };
  if (typeof createImageBitmap !== "function") return { blob: file, unsupported: false };
  let bitmap = null;
  try {
    bitmap = await createImageBitmap(file);
  } catch (e) {
    if (isAvifFile(file)) return { blob: null, unsupported: true };
    return { blob: file, unsupported: false };
  }
  try {
    const w = bitmap.width || 0;
    const h = bitmap.height || 0;
    if (!(w > 0 && h > 0)) return { blob: file, unsupported: false };
    const maxEdge = Math.max(w, h);
    const needResize = maxEdge > UPLOAD_MAX_EDGE;
    const needShrink = (file.size || 0) > UPLOAD_MAX_BYTES;
    if (!needResize && !needShrink) return { blob: file, unsupported: false };
    const scale = Math.min(1, UPLOAD_MAX_EDGE / maxEdge);
    const tw = Math.max(1, Math.round(w * scale));
    const th = Math.max(1, Math.round(h * scale));
    const canvas = document.createElement("canvas");
    canvas.width = tw;
    canvas.height = th;
    const ctx = canvas.getContext("2d");
    if (!ctx) return { blob: file, unsupported: false };
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, tw, th);
    ctx.drawImage(bitmap, 0, 0, tw, th);
    const blob = await new Promise((resolve) => {
      try {
        canvas.toBlob((b) => resolve(b || null), "image/jpeg", UPLOAD_JPEG_QUALITY);
      } catch (e) { resolve(null); }
    });
    if (!blob) return { blob: file, unsupported: false };
    return { blob, unsupported: false };
  } catch (e) {
    return { blob: file, unsupported: false };
  } finally {
    try { if (bitmap && typeof bitmap.close === "function") bitmap.close(); } catch (e) { /* 忽略 */ }
  }
}

/** 批量添加图片文件：压缩 → 自动标题 → 上树 + 写入 IndexedDB（刷新后仍能恢复） */
async function addFiles(files) {
  const list = Array.from(files || []).filter(isImageLikeFile);
  if (!list.length) { showToast("请选择图片文件"); return; }
  let added = 0;
  let formatHinted = false;
  for (const f of list) {
    try {
      const prepared = await prepareUploadBlob(f);
      if (!prepared.blob) {
        if (prepared.unsupported && !formatHinted) {
          formatHinted = true;
          showToast(UNSUPPORTED_IMAGE_HINT, 3600);
        }
        continue;
      }
      const blob = prepared.blob;
      const uid = "u" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      const key = "upload:" + uid;
      const name = f.name || "";
      // 保留用户手动改过的标题；没有则按文件日期生成中文标题
      const manual = captionOverrides[key];
      const caption = (typeof manual === "string" && manual.trim())
        ? manual.trim()
        : dateCaption(f.lastModified || Date.now());
      const url = URL.createObjectURL(blob);
      const rec = addPhoto(url, caption, { key, file: name });
      objectUrls.set(rec.id, url);
      const createdAt = Date.now();
      const record = { uid, blob, name, caption, createdAt };
      uploads.set(rec.id, { uid, blob, name, caption, createdAt });
      idbPutPhoto({ id: uid, blob, name, caption, createdAt: record.createdAt })
        .catch((e) => handlePhotoStorageError(e));
      added++;
    } catch (e) {
      console.warn("添加图片失败", e);
      showToast("这张图片没能读出来，换一张试试", 2800);
    }
  }
  if (added > 0) showToast("已挂上 " + added + " 张照片 ✦", 2400);
}

els.dropzone.addEventListener("click", () => els.fileInput.click());
els.fileInput.addEventListener("change", (e) => { addFiles(e.target.files); e.target.value = ""; });
["dragenter", "dragover"].forEach(ev => els.dropzone.addEventListener(ev, (e) => {
  e.preventDefault(); els.dropzone.classList.add("is-dragging");
}));
["dragleave", "drop"].forEach(ev => els.dropzone.addEventListener(ev, (e) => {
  e.preventDefault(); els.dropzone.classList.remove("is-dragging");
}));
// 面板内的 drop 交给下方 window 监听统一上传，避免同一次拖拽被添加两遍

/* ---- 整页拖拽上传：任意位置拖入图片 → 全屏提示 → 松手上传 ---- */
let dropOverlay = null;
let dragDepth = 0;
function ensureDropOverlay() {
  if (dropOverlay) return dropOverlay;
  dropOverlay = document.createElement("div");
  dropOverlay.className = "xmas-drop-overlay";
  dropOverlay.setAttribute("aria-hidden", "true");
  const card = document.createElement("div");
  card.className = "xmas-drop-overlay__card";
  const star = document.createElement("span");
  star.className = "xmas-drop-overlay__star";
  star.textContent = "✦";
  const title = document.createElement("b");
  title.className = "xmas-drop-overlay__title";
  title.textContent = "松手，把照片挂上树";
  const sub = document.createElement("span");
  sub.className = "xmas-drop-overlay__sub";
  sub.textContent = "支持 JPG / PNG / WebP，一次可以放多张";
  card.append(star, title, sub);
  dropOverlay.appendChild(card);
  document.body.appendChild(dropOverlay);
  return dropOverlay;
}
function hasDraggedFiles(e) {
  const dt = e && e.dataTransfer;
  if (!dt) return false;
  if (dt.types) {
    for (const t of dt.types) if (t === "Files") return true;
  }
  return !!(dt.files && dt.files.length);
}
function showDropOverlay() { ensureDropOverlay().classList.add("is-visible"); }
function hideDropOverlay() {
  dragDepth = 0;
  if (dropOverlay) dropOverlay.classList.remove("is-visible");
}
window.addEventListener("dragenter", (e) => {
  if (!hasDraggedFiles(e)) return;
  e.preventDefault();
  dragDepth++;
  showDropOverlay();
});
window.addEventListener("dragover", (e) => {
  if (!hasDraggedFiles(e)) return;
  e.preventDefault();
  try { e.dataTransfer.dropEffect = "copy"; } catch (err) { /* 忽略 */ }
  showDropOverlay();
});
window.addEventListener("dragleave", (e) => {
  if (!hasDraggedFiles(e) && dragDepth === 0) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0 || e.relatedTarget === null) hideDropOverlay();
});
window.addEventListener("drop", (e) => {
  if (!hasDraggedFiles(e) && !dragDepth) return;
  e.preventDefault();
  const files = e.dataTransfer ? e.dataTransfer.files : null;
  hideDropOverlay();
  if (files && files.length) addFiles(files);
});
window.addEventListener("dragend", hideDropOverlay);
window.addEventListener("blur", hideDropOverlay);

/* ---- 粘贴上传：剪贴板里是图片时直接挂上树（输入框聚焦时不打扰） ---- */
window.addEventListener("paste", (e) => {
  const active = document.activeElement;
  if (active) {
    const tag = (active.tagName || "").toUpperCase();
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || active.isContentEditable) return;
  }
  const cd = e.clipboardData || window.clipboardData;
  if (!cd) return;
  const files = [];
  if (cd.files && cd.files.length) {
    for (const f of cd.files) files.push(f);
  }
  if (!files.length && cd.items) {
    for (const it of cd.items) {
      if (it && it.kind === "file") {
        const f = typeof it.getAsFile === "function" ? it.getAsFile() : null;
        if (f) files.push(f);
      }
    }
  }
  const imgs = files.filter(isImageLikeFile);
  if (!imgs.length) return;
  e.preventDefault();
  addFiles(imgs);
});

/** 通过“文档”批量插入：每行一个图片链接 / data:image / 本地图片路径 */
els.textAdd.addEventListener("click", () => {
  const text = els.textInput.value.trim();
  if (!text) { showToast("先粘贴图片链接或路径"); return; }
  const tokens = text.split(/[\s,，、;；]+/).filter(Boolean);
  const valid = tokens.filter(t =>
    /^https?:\/\//i.test(t) || /^data:image\//i.test(t) || /\.(png|jpe?g|gif|webp|avif)(\?.*)?$/i.test(t)
  );
  if (!valid.length) { showToast("没识别到图片链接，请检查格式"); return; }
  valid.forEach((url, i) => {
    const file = decodeURIComponent(url.split("/").pop() || "").replace(/\?.*/, "");
    // data:image 可能有几 MB，不能整条当 localStorage 键；改用短哈希
    const key = stableCaptionKey(url);
    addPhoto(url, resolveCaption(key, file, photos.length + i, url), { key, file });
  });
  els.textInput.value = "";
  showToast(`已插入 ${valid.length} 张照片 ✦`);
});

/* ============================================================
   九、开场 / 摄像头 / 全屏
   ============================================================ */
function hideIntro() { els.intro.classList.add("is-leaving"); }

/* ============================================================
   照片标题（相框上那一行字）
   ============================================================ */
/**
 * 从文件名推导一句像样的相框标题。
 *
 * 手机 / 微信导出的文件名基本不是给人看的：IMG_20261007_180528、
 * mmexport1787124678475、inedit_1753208153310、UUID……直接印到相框上很难看。
 * 但前三种都带着真实拍摄时间，挖出来就是一句有意义的「日期」：
 *   - IMG_YYYYMMDD_HHMMSS[_BurstNN]  → 直接读日期
 *   - mmexport<13位> / inedit_<13位>  → 微信导出，13 位是 epoch 毫秒
 * 都认不出来时返回空串，由调用方决定兜底文案。
 */
function deriveCaption(file) {
  const base = String(file || "").replace(/\.[^.]+$/, "");
  let m;
  if ((m = base.match(/^IMG_(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})/))) {
    const y = +m[1], mo = +m[2], d = +m[3];
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) return `${y}.${m[2]}.${m[3]}`;
  }
  if ((m = base.match(/^(?:mmexport|inedit)[_-]?(\d{13})$/))) {
    const t = new Date(+m[1]);
    const y = t.getFullYear();
    // 防止把明显的垃圾时间戳当成日期
    if (!Number.isNaN(t.getTime()) && y >= 2000 && y <= 2100) {
      return `${y}.${String(t.getMonth() + 1).padStart(2, "0")}.${String(t.getDate()).padStart(2, "0")}`;
    }
  }
  return "";
}

/** 用户手动改过的标题存在这里（按 url / src 记），优先级最高 */
const CAPTION_KEY = "xmas-photo-captions-v1";
let captionOverrides = {};
try { captionOverrides = JSON.parse(localStorage.getItem(CAPTION_KEY) || "{}") || {}; }
catch (e) { captionOverrides = {}; }
function saveCaptionOverrides() {
  try { localStorage.setItem(CAPTION_KEY, JSON.stringify(captionOverrides)); } catch (e) {}
}

/** 把可能超长的键（如 data:image… 整条 URL）规整成短键；普通 url / 自定义键原样返回 */
function stableCaptionKey(key) {
  const k = String(key || "");
  if (!k.startsWith("data:")) return k;
  let h = 5381;
  for (let i = 0; i < k.length; i++) h = ((h * 33) ^ k.charCodeAt(i)) >>> 0;
  return "data:" + h.toString(36) + ":" + k.length.toString(36);
}

/** 某张照片最终显示的标题：手动改过 > 文件名推导 > 兜底序号（兼容旧版用 data URL 存的键） */
function resolveCaption(key, file, index, legacyKey) {
  let manual = captionOverrides[key];
  if (manual === undefined && legacyKey && legacyKey !== key) manual = captionOverrides[legacyKey];
  if (typeof manual === "string" && manual.trim()) return manual.trim();
  const derived = deriveCaption(file);
  if (derived) return derived;
  return `回忆 ${String(index + 1).padStart(2, "0")}`;
}

/** 改标题：写进 overrides 并刷新树上相框与面板；上传照片同步更新 IndexedDB */
function setPhotoCaption(id, text) {
  const rec = photos.find(p => p.id === id);
  if (!rec) return;
  const clean = String(text || "").trim().slice(0, 40);
  const rawKey = rec.key || rec.src;
  const key = stableCaptionKey(rawKey);
  // 旧版把整条 data URL 当键：顺手迁移到短键，避免 localStorage 被撑爆
  if (rawKey !== key && captionOverrides[rawKey] !== undefined) {
    if (captionOverrides[key] === undefined) captionOverrides[key] = captionOverrides[rawKey];
    delete captionOverrides[rawKey];
  }
  if (rec.key !== key) rec.key = key;
  if (clean) captionOverrides[key] = clean; else delete captionOverrides[key];
  saveCaptionOverrides();
  rec.caption = clean || deriveCaption(rec.file || "") || "圣诞回忆";
  const up = uploads.get(rec.id);
  if (up) {
    up.caption = rec.caption;
    idbPutPhoto({ id: up.uid, blob: up.blob, name: up.name, caption: up.caption, createdAt: up.createdAt })
      .catch((e) => handlePhotoStorageError(e));
  }
  // 相框重画失败不能连累 UI 更新（标题、面板都得先跟上）
  try { rec._obj?.refreshCaption?.(); } catch (e) { console.warn("相框标题刷新失败", e); }
  bus.emit("photo:caption", rec);
}

/* ---- 照片加载进度 + 失败兜底 ---- */
const photoLoad = { total: 0, done: 0, failed: 0, active: false };
function beginPhotoLoading(total) {
  photoLoad.total = total; photoLoad.done = 0; photoLoad.failed = 0; photoLoad.active = true;
  els.photoLoadingText.textContent = `正在挂上照片 0 / ${total}`;
  els.photoLoading.classList.add("is-on");
}
bus.on("photo:loaded", ({ ok }) => {
  // 批量加载时统一在末尾汇总；单独添加失败则立刻提示
  if (!ok && !photoLoad.active) showToast("这张照片读取失败，已用占位框代替", 3600);
  if (!photoLoad.active) return;
  photoLoad.done++;
  if (!ok) photoLoad.failed++;
  els.photoLoadingText.textContent = `正在挂上照片 ${Math.min(photoLoad.done, photoLoad.total)} / ${photoLoad.total}`;
  if (photoLoad.done < photoLoad.total) return;
  photoLoad.active = false;
  els.photoLoading.classList.remove("is-on");
  if (photoLoad.failed) {
    photoToastCount = 0;   // 有失败时用失败提示替代「已挂上」提示，避免两条叠在一起
    showToast(`${photoLoad.failed} 张照片读取失败，已用占位框代替`, 4200);
  } else {
    flushPhotoToast();     // 照片真正全部解码落位后再报「已挂上」
  }
});

// 自动把项目里的照片挂到树上。两个来源，按顺序尝试：
//   ① 本地服务器的 ./api/photos（扫描根目录图片，开发时最方便；GitHub Pages 无此接口，直接跳过避免 404）
//   ② 仓库自带的 ./photos/photos.json 清单（公开仓库默认为空，保护隐私；线上访客可自行上传照片）
// 只加载一次；用 url 去重，避免和用户通过面板上传的同名图重复。
let localPhotosLoaded = false;
async function fetchPhotoManifest() {
  const sources = /\.github\.io$/i.test(location.hostname) ? ["./photos/photos.json"] : ["./api/photos", "./photos/photos.json"];
  for (const src of sources) {
    try {
      const res = await fetch(src);
      if (!res.ok) continue;
      const data = await res.json();
      const list = Array.isArray(data.photos) ? data.photos : [];
      if (list.length) return list;
    } catch (e) { /* 这个来源不可用，试下一个 */ }
  }
  return [];
}
async function loadLocalPhotos() {
  if (localPhotosLoaded) return;
  localPhotosLoaded = true;
  try {
    const list = await fetchPhotoManifest();
    if (!list.length) return;
    const existing = new Set(photos.map(p => p.src));
    const queue = [];
    for (const item of list) {
      if (!item.url || existing.has(item.url)) continue;
      existing.add(item.url);
      queue.push(item);
    }
    if (!queue.length) return;
    beginPhotoLoading(queue.length);
    perfMark("photos-start:" + queue.length);
    // 分帧挂载：相邻两张至少隔约 30ms（60fps 下约两帧一张；机器慢时每帧一张，不拖长加载）。
    // 二十多张相框一次性创建（画框绘制 + 布局重算 + 纹理上传）会把入场那几帧拉长到
    // 几百毫秒；摊开后每帧只多花几毫秒，照片像被一张张挂上去。
    let idx = 0, lastAdd = -1e9;
    const step = () => {
      if (idx >= queue.length) {
        perfMark("photos-mounted");
        photoToastCount = queue.length;
        flushPhotoToast();
        return;
      }
      const now = performance.now();
      if (now - lastAdd >= 30) {
        lastAdd = now;
        const item = queue[idx++];
        const file = item.file || item.name || "";
        addPhoto(item.url, resolveCaption(item.url, file, photos.length), {
          key: item.url,
          file,
        });
      }
      requestAnimationFrame(step);
    };
    step();
  } catch (e) {
    console.warn("本地照片加载失败", e);
  }
}

/* ---- 配色主题 ---- */
if (els.themeName) els.themeName.textContent = getTheme().name;   // 恢复上次选的配色
function cycleTheme() {
  const t = nextTheme();
  if (els.themeName) els.themeName.textContent = t.name;
  launchFireworks(2);
  sfx("click");
}
if (els.themeBtn) els.themeBtn.addEventListener("click", cycleTheme);
if (els.showBtn) els.showBtn.addEventListener("click", () => { startShow(); sfx("ok"); });

/* ---- 声音开关 ---- */
function syncSoundButton() {
  root.classList.toggle("is-muted", isMuted());
  els.soundBtn.setAttribute("aria-pressed", String(!isMuted()));
  els.soundBtn.title = isMuted() ? "开启声音" : "关闭声音";
}
syncSoundButton();
els.soundBtn.addEventListener("click", () => {
  const next = !isMuted();
  setMuted(next);
  syncSoundButton();
  if (!next) { startAmbient(); sfx("click"); }
});

/* ---- 首次进入引导卡：按进入方式给出对应内容（漫游 / 摄像头手势），看过一次就不再打扰 ---- */
const WELCOME_SEEN_KEY = "xmas-welcome-seen-v1";
let welcomeTimer = null;
let welcomeGestureSince = 0;
let enteredWithCamera = false;

const WELCOME_COPY = {
  camera: {
    eyebrow: "✦ 欢迎来到这棵树",
    title: "几秒钟，学会点亮它",
    items: [
      ["握拳", "粒子聚成树"], ["张开", "散开 · 缩放"],
      ["旋掌", "转动树身"], ["指尖", "牵引星光"],
      ["OK", "心愿文案"], ["比耶", "夜空烟花"],
      ["点赞", "点亮全场"], ["挥手", "召唤流星雨"],
    ],
    tip: "<b>指尖就是鼠标：</b>食指指向任意按钮，再捏合一下就能按下。<b>想安静看树？</b>指向「净屏观赏」捏合，或按 P，所有提示都会隐去。",
    foot: "做任意手势这张卡会自动收起 · 摄像头画面只在本机处理，不会上传",
  },
  roam: {
    eyebrow: "✦ 欢迎来到这棵树",
    title: "几秒钟，逛完这棵树",
    items: [
      ["拖拽", "旋转视角"], ["滚轮", "缩放视角"],
      ["回忆", "上传照片"], ["许愿", "心愿短句"],
      ["烟花", "夜空绽放"], ["祝福", "生成贺卡"],
      ["请帖", "定制链接"], ["按 P", "净屏看树"],
    ],
    tip: "<b>想安静看树？</b>点右上「净屏观赏」或按 P，所有提示都会隐去，只留星光、照片与心愿。",
    foot: "没有摄像头也能玩全部流程 · 右上「回忆」可随时把照片挂上树",
  },
};

function fillWelcomeCopy() {
  const copy = enteredWithCamera ? WELCOME_COPY.camera : WELCOME_COPY.roam;
  if (!els.welcomeCard) return;
  const eyebrow = els.welcomeCard.querySelector(".welcome-card__eyebrow");
  const title = els.welcomeCard.querySelector("h2");
  const grid = els.welcomeCard.querySelector(".welcome-card__grid");
  const tip = els.welcomeCard.querySelector(".welcome-card__tip");
  const foot = els.welcomeCard.querySelector(".welcome-card__foot");
  if (eyebrow) eyebrow.textContent = copy.eyebrow;
  if (title) title.textContent = copy.title;
  if (grid) grid.innerHTML = copy.items.map(([k, v]) => `<div class="welcome-card__item"><b>${k}</b><span>${v}</span></div>`).join("");
  if (tip) tip.innerHTML = `<span class="welcome-card__tip-icon" aria-hidden="true">◉</span><div>${copy.tip}</div>`;
  if (foot) foot.textContent = copy.foot;
}

function showWelcomeOnce() {
  let seen = false;
  try { seen = localStorage.getItem(WELCOME_SEEN_KEY) === "1"; } catch (e) { /* 忽略 */ }
  if (seen || !els.welcomeCard) return;
  const reveal = () => {
    perfMark("welcome-reveal");
    fillWelcomeCopy();
    els.welcomeCard.classList.add("is-visible");
    root.classList.add("welcome-open");
    // 展示过就记为已看：即使没点 × 直接刷新，下次也不再反复弹
    try { localStorage.setItem(WELCOME_SEEN_KEY, "1"); } catch (e) { /* 忽略 */ }
    pushDialog(dialogElFor(els.welcomeCard), { initialFocus: els.welcomeClose });
    // 12 秒后自动收起（用户仍可随时手动关）
    welcomeTimer = setTimeout(() => dismissWelcome(false), 12000);
  };
  setTimeout(reveal, 400);
}
function dismissWelcome(restoreFocus = true) {
  if (welcomeTimer) { clearTimeout(welcomeTimer); welcomeTimer = null; }
  welcomeGestureSince = 0;
  root.classList.remove("welcome-open");
  if (!els.welcomeCard) return;
  const wasVisible = els.welcomeCard.classList.contains("is-visible");
  els.welcomeCard.classList.remove("is-visible");
  try { localStorage.setItem(WELCOME_SEEN_KEY, "1"); } catch (e) { /* 忽略 */ }
  if (wasVisible) popDialog(dialogElFor(els.welcomeCard), restoreFocus !== false);
}
if (els.welcomeClose) els.welcomeClose.addEventListener("click", () => dismissWelcome(true));

/* ---- 摄像头开启时：做任意手势（握拳 / 指向 / 捏合 / OK / 比耶 / 点赞 / 挥手）引导卡自动收起，不必找鼠标点 × ---- */
function watchWelcomeGesture(t) {
  const card = els.welcomeCard;
  if (!card || !card.classList.contains("is-visible")) { welcomeGestureSince = 0; return; }
  const g = gesture;
  const trying = !!g.handPresent && (
    g.mode === "fist" || g.mode === "point" || g.mode === "pinch" ||
    g.ok || g.victory || g.thumbsUp || t < waveUntil
  );
  if (!trying) { welcomeGestureSince = 0; return; }
  if (!welcomeGestureSince) { welcomeGestureSince = t; return; }
  if (t - welcomeGestureSince >= 260) {
    welcomeGestureSince = 0;
    dismissWelcome(false);
    showToast("已识别到手势 · 引导卡自动收起，继续玩吧 ✦", 2200);
  }
}

const PERF_ON = /[?&]perf=1\b/.test(location.search);
function perfMark(name) {
  if (!PERF_ON) return;
  (window.__perf || (window.__perf = [])).push({ name: "app:" + name, at: +performance.now().toFixed(0), ms: 0 });
}

/* ---- 请帖签收：火漆印旋起消散、卡片淡出，然后由自下而上的光幕把场景照出来 ---- */
let giftSigning = false;
const inviteDialog = dialogElFor($("invite"));
function signGift() {
  if (giftSigning) return;
  giftSigning = true;
  try { ensureCtx(); } catch (e) { /* 忽略 */ }
  // 立刻收起主界面控件（无过渡），请帖淡出时不会透出按钮
  root.classList.add("is-preopen");
  els.intro.classList.add("is-signing");
  sfx("ok");
}

let enteredOnce = false;
let openingStarted = false;
let revealDoneAt = 0;
let photoToastCount = 0;
let photoToastTimer = null;

/** 「照片已挂好」提示：等开场模式提示先说完（+4.3s）再出现，避免两条 toast 互相覆盖 */
function flushPhotoToast() {
  if (photoToastTimer) { clearTimeout(photoToastTimer); photoToastTimer = null; }
  if (!photoToastCount || !revealDoneAt) return;   // 等光幕揭开、模式提示先说完再报
  if (photoLoad.active) return;                    // 还在解码时先不报，等 photo:loaded 全部完成再来
  const wait = revealDoneAt + 4900 - performance.now();
  if (wait > 0) { photoToastTimer = setTimeout(flushPhotoToast, wait); return; }
  showToast(`已把 ${photoToastCount} 张照片挂上树 ✦`, 2600);
  photoToastCount = 0;
}

function enterExperience(withCamera) {
  enteredOnce = true;
  enteredWithCamera = withCamera;
  giftSigning = false;
  demoStarting = false;
  perfMark("enter");
  popDialog(inviteDialog, false);
  bootScene();
  applyEntryModeBeforeScene();
  perfMark("booted");
  if (!isSceneReady()) {
    // 预热还没结束（用户点得很快）：先留着请帖并提示「正在点亮…」，场景一就绪立刻开始，避免黑屏
    setStatus("正在点亮…", "ready");
    const begin = () => {
      if (openingStarted) return;
      openingStarted = true;
      startOpening(withCamera);
    };
    bus.on("scene:ready", begin);
    setTimeout(begin, 6000);
    return;
  }
  openingStarted = true;
  startOpening(withCamera);
}

function startOpening(withCamera) {
  hideIntro();
  root.classList.remove("is-preopen");
  perfMark("opening");
  playEntrance();             // 镜头拉回 + 光幕自下而上揭示 + 光幕揭开后照片错峰挂上
  // 开场揭示期间先收起界面控件（顶栏 / 手势栏 / 快捷操作 / 题字牌…），让光幕与树成为唯一主角；
  // 光幕揭开后再依次淡入（减弱动态时直接跳过，不做隐藏）
  if (!REDUCED_MOTION) {
    root.classList.add("is-opening");
    root.classList.remove("is-revealed");
  }
  if (!isMuted()) startAmbient();
  if (!isNewYearMode()) loadLocalPhotos();   // 跨年心愿夜不挂载树上相框，直接进入天灯暖场
  root.classList.toggle("is-live", withCamera);
  els.cameraPanel.classList.toggle("is-visible", withCamera);
  els.cameraPanel.classList.toggle("is-collapsed", !withCamera);
  els.cameraPanel.classList.toggle("is-live", withCamera);
  setTimeout(() => { els.intro.style.display = "none"; perfMark("intro-none"); }, REDUCED_MOTION ? 200 : 1100);
}

/* 光幕完全揭开（main.js 按真实时钟推进后发出）：控件淡入 → 模式提示 → 点灯 → 欢迎卡，
   全部挂在同一个事件上，不再各算一套定时器，低帧率 / 减弱动态 / 快速点击下都不会错位。 */
bus.on("reveal:done", ({ photoDoneAt = 0, now = 0, reduced = false } = {}) => {
  if (!enteredOnce) return;
  revealDoneAt = performance.now();
  if (!isNewYearMode()) flushPhotoToast();
  const photoLeftMs = Math.max(0, (photoDoneAt - now) * 1000);
  if (!reduced) {
    root.classList.remove("is-opening");
    root.classList.add("is-revealed");
    setTimeout(() => root.classList.remove("is-revealed"), 2400);
  }
  const withCamera = enteredWithCamera;
  if (isNewYearMode()) {
    // 跨年心愿夜有专属暖场（天灯群、篝火与礼物心愿灯），不叠放「欢迎来到这棵树」引导卡
    handleNewYearRevealDone();
    return;
  }
  setTimeout(() => {
    if (withCamera) showToast("摄像头已开启 · 握拳聚树；指尖指向按钮、捏合点击 ✦", 4000);
    else showToast("漫游模式 · 拖拽旋转，滚轮缩放，也可上传照片", 4000);
  }, 700);
  // 等最后一张照片落位再点亮全场：点灯不再和照片挂载抢戏
  const showAt = photoLeftMs + 350;
  setTimeout(() => startShow(), showAt);
  // 欢迎卡在点灯扫过、烟花升起时（约 2.8s）出现：此时画面、照片、灯光都已就绪，又不必等到演出完全结束
  setTimeout(showWelcomeOnce, showAt + 2800);
});

/* ---- 摄像头生命周期：真正释放 track / 切换前后摄 / 中文错误指引 ---- */
function stopStream(s) {
  if (!s) return;
  try { s.getTracks().forEach((t) => { try { t.stop(); } catch (e) { /* 忽略 */ } }); } catch (e) { /* 忽略 */ }
}

function resetHandStateToIdle() {
  gesture.handCount = 0;
  gesture.handPresent = false;
  smoothOpenness = 0; smoothScale = 1; smoothSpin = 0;
  gesture.openness = 0;
  gesture.scale = 1;
  gesture.spin = 0;
  gesture.spinActive = false;
  gesture.pinch = false; gesture.point = false; gesture.ok = false;
  gesture.victory = false; gesture.thumbsUp = false;
  gesture.pathActive = false;
  gesture.mode = "idle";
  gesture.palmPath.length = 0;
  okPrev = false; victoryPrev = false; thumbsUpPrev = false;
  lastPalmAngle = null; lastPalmAngleTime = 0;
  waveUntil = 0; waveTrack.ready = false; waveTrack.flips = 0; waveTrack.dir = 0;
  pointerState.active = false;
  resetViewerGestureState();
}

function stopCameraTracks() {
  stopStream(stream);
  stream = null;
  try { els.webcam.pause?.(); } catch (e) { /* 忽略 */ }
  try { els.webcam.srcObject = null; } catch (e) { /* 忽略 */ }
  els.webcam.classList.remove("is-playing");
  lastVideoTime = -1;
  currentLandmarks = [];
  try { overlayCtx.clearRect(0, 0, els.overlay.width, els.overlay.height); } catch (e) { /* 忽略 */ }
  clearRuleState();
  resetHandStateToIdle();
  resetHandFilters();
  trailDirty = true;
  drawTrail();
}

/** 给 getUserMedia 加超时：权限弹窗被忽略 / 系统无响应时，迟到的流也要释放，不能无限等 */
function withStreamTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    let done = false;
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      const err = new Error("camera request timeout");
      err.name = "TimeoutError";
      reject(err);
    }, ms);
    promise.then(
      (s) => {
        if (done) { stopStream(s); return; }
        done = true;
        clearTimeout(timer);
        resolve(s);
      },
      (e) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        reject(e);
      }
    );
  });
}

async function requestCameraStream() {
  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== "function") {
    const err = new Error("mediaDevices unavailable");
    err.name = "SecurityError";
    throw err;
  }
  return withStreamTimeout(navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: facingMode }, width: { ideal: 640 }, height: { ideal: 480 } },
    audio: false,
  }), CAMERA_OPEN_TIMEOUT_MS);
}

function cameraErrorText(e) {
  const name = (e && e.name) || "";
  switch (name) {
    case "NotAllowedError":
    case "PermissionDeniedError":
    case "SecurityError":
      return "浏览器拒绝了摄像头权限，请在地址栏左侧允许后重试，或点击「先不开启摄像头」直接拆开";
    case "NotFoundError":
    case "DevicesNotFoundError":
      return "没有找到可用的摄像头，可以点击「先不开启摄像头」直接拆开";
    case "NotReadableError":
    case "TrackStartError":
      return "摄像头正被其他程序占用，关掉相关程序后再试，或点击「先不开启摄像头」";
    case "OverconstrainedError":
    case "ConstraintNotSatisfiedError":
      return "当前摄像头不支持所需的画面规格，请换一个摄像头，或点击「先不开启摄像头」";
    case "TimeoutError":
      return "摄像头迟迟没有响应：请确认系统和浏览器没有拦截摄像头权限（允许后重试），也可以点击「先不开启摄像头」直接拆开";
    default:
      return "摄像头没能开启，请检查设备或稍后重试，也可以点击「先不开启摄像头」直接拆开";
  }
}

async function attachCameraStream(s, fromIntro) {
  stream = s;
  els.webcam.srcObject = s;
  // 部分手机浏览器 play() 的 Promise 会迟迟不 resolve（视频其实已在播），最多等 1.8s，不阻塞进入场景
  try {
    await Promise.race([
      els.webcam.play(),
      new Promise((resolve) => { setTimeout(resolve, 1800); }),
    ]);
  } catch (e) { /* 自动播放被拦截时忽略 */ }
  els.overlay.width = els.webcam.videoWidth || 1280;
  els.overlay.height = els.webcam.videoHeight || 720;
  els.webcam.classList.add("is-playing");
  lastVideoTime = -1;
  if (fromIntro) {
    giftSigning = true;
    els.startLabel.textContent = "签收礼物";
    // 摄像头就绪：火漆印散开，稍等片刻让「签收」动效走完，再进入光幕揭示
    try { ensureCtx(); } catch (e) { /* 忽略 */ }
    els.intro.classList.add("is-signing");
    sfx("ok");
    setTimeout(() => { enterExperience(true); startLoop(); }, reducedMotion() ? 150 : 620);
  } else {
    // 入场后再打开 / 重新打开摄像头：不重播开场
    root.classList.add("is-live");
    els.cameraPanel.classList.add("is-visible", "is-live");
    els.cameraPanel.classList.remove("is-collapsed");
    resetHandStateToIdle();
    clearRuleState();
    startLoop();
    sfx("ok");
    showToast("摄像头已开启 · 试试握拳与张开 ✦", 2800);
  }
}

async function startCamera() {
  if (stream) {
    els.cameraPanel.classList.add("is-visible", "is-live");
    els.cameraPanel.classList.remove("is-collapsed");
    startLoop();
    return;
  }
  if (giftSigning || cameraStarting || demoStarting) return;
  cameraStarting = true;
  const fromIntro = !enteredOnce;
  try {
    // 1) 先请求摄像头：手机上立刻弹出系统权限框（不再先闷头下载 17MB 模型让用户以为卡死），
    //    手势模型同时后台并行加载，下载进度显示在状态行。
    if (fromIntro) {
      els.startLabel.textContent = "正在开启…";
      setStatus("正在请求摄像头权限…");
    }
    const modelTask = handLandmarker ? Promise.resolve(true) : ensureHandModel();
    let s;
    try {
      s = await requestCameraStream();
    } catch (e) {
      console.error("摄像头开启失败", e);
      const msg = cameraErrorText(e);
      if (fromIntro) {
        els.startLabel.textContent = "签收礼物";
        els.intro.classList.remove("is-signing");
      }
      setStatus(msg, "error");
      showToast(msg, 5200);
      return;
    }
    // 等摄像头期间用户可能已经点了「先不开启摄像头」
    if (fromIntro && (demoStarting || enteredOnce)) {
      stopStream(s);
      els.startLabel.textContent = "签收礼物";
      return;
    }
    // 2) 摄像头已拿到，等手势模型就绪（进度在状态行实时更新）
    if (!handLandmarker) {
      if (fromIntro) {
        els.startLabel.textContent = "正在准备…";
        setStatus("摄像头已开启 · 正在准备手势识别…");
      }
      const ok = await modelTask;
      if (!ok || !handLandmarker) {
        stopStream(s);
        if (fromIntro) {
          els.startLabel.textContent = "签收礼物";
          els.intro.classList.remove("is-signing");
          // 超时提示（看门狗）已经写过更具体的原因，不要被通用失败文案覆盖
          if (!els.loadStatus.classList.contains("is-error")) {
            setStatus("手势识别暂时没能就绪 · 可重试，或点「先不开启摄像头」直接拆开", "error");
          }
        } else {
          showToast("手势识别没能就绪，请稍后重试", 4200);
        }
        return;
      }
      if (fromIntro && (demoStarting || enteredOnce)) {
        stopStream(s);
        els.startLabel.textContent = "签收礼物";
        return;
      }
    }
    await attachCameraStream(s, fromIntro);
  } finally {
    cameraStarting = false;
  }
}

/** 切换前置 / 后置摄像头（有 #camera-switch 按钮时绑定；没有则保持默认前置） */
async function switchCameraFacing() {
  if (cameraStarting) return;
  if (!stream) {
    facingMode = facingMode === "user" ? "environment" : "user";
    showToast(facingMode === "user" ? "下次开启将使用前置摄像头" : "下次开启将使用后置摄像头", 1800);
    return;
  }
  const prev = facingMode;
  facingMode = prev === "user" ? "environment" : "user";
  cameraStarting = true;
  try {
    stopStream(stream);
    stream = null;
    lastVideoTime = -1;
    let s = null;
    try {
      s = await requestCameraStream();
    } catch (e) {
      facingMode = prev;
      try { s = await requestCameraStream(); } catch (e2) {
        els.cameraPanel.classList.remove("is-visible", "is-live");
        root.classList.remove("is-live");
        showToast(cameraErrorText(e2), 4800);
        return;
      }
    }
    stream = s;
    els.webcam.srcObject = s;
    try { await els.webcam.play(); } catch (e) { /* 忽略 */ }
    els.overlay.width = els.webcam.videoWidth || 1280;
    els.overlay.height = els.webcam.videoHeight || 720;
    els.webcam.classList.add("is-playing");
    lastVideoTime = -1;
    resetHandStateToIdle();
    clearRuleState();
    if (!loopRunning) startLoop();
    showToast(facingMode === "user" ? "已切换到前置摄像头" : "已切换到后置摄像头", 1800);
  } finally {
    cameraStarting = false;
  }
}

function closeCamera() {
  const had = !!stream;
  stopCameraTracks();
  els.cameraPanel.classList.remove("is-visible", "is-live");
  els.cameraPanel.classList.add("is-collapsed");
  root.classList.remove("is-live");
  updateHUD();
  if (had) {
    showToast("摄像头已关闭 · 点右上摄像头图标可再次开启", 2400);
    setStatus("摄像头已关闭 · 点右上摄像头图标可再次开启", handLandmarker ? "ready" : "");
  }
}

els.startCamera.addEventListener("click", startCamera);
function startDemoFlow() {
  if (giftSigning || demoStarting || enteredOnce) return;
  demoStarting = true;
  signGift();
  setTimeout(() => { demoStarting = false; enterExperience(false); }, reducedMotion() ? 150 : 680);
}
els.startDemo.addEventListener("click", startDemoFlow);

els.cameraToggle.addEventListener("click", () => {
  if (stream) {
    const showing = els.cameraPanel.classList.toggle("is-visible");
    els.cameraPanel.classList.toggle("is-collapsed", !showing);
  } else {
    startCamera();
  }
});
els.cameraClose.addEventListener("click", closeCamera);
if (els.cameraSwitch) els.cameraSwitch.addEventListener("click", switchCameraFacing);
window.addEventListener("pagehide", () => { stopStream(stream); stream = null; });

// 手势训练师：初始化面板 + 顶栏入口
initTrainer();
$("trainer-btn").addEventListener("click", () => {
  // 训练面板同样在右侧展开，先收起欢迎引导卡避免两卡叠放互相遮挡
  dismissWelcome(false);
  showTrainer();
});

// 装饰性 SVG 对辅助技术隐藏（按钮本身已有可见文字或 aria-label，避免读屏把图标当无名图形再念一遍）
document.querySelectorAll("button svg:not([aria-hidden]), a svg:not([aria-hidden])").forEach((svg) => {
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
});

// 净屏观赏：顶栏按钮 + 右上角退出按钮（看得见的入口，不必记快捷键）
function enterCinema() {
  dismissWelcome();           // 主动进净屏即视为已了解引导，收起并记住
  setPreviewMode(true);
  showToast("净屏观赏 · 树仍随手而动，点右上「退出观赏」返回", 2400);
}
function exitCinema() {
  setPreviewMode(false);
  showToast("已退出净屏观赏", 1400);
}
els.cinemaBtn.addEventListener("click", () => {
  if (learnConfig.previewMode) exitCinema(); else enterCinema();
});
els.cinemaExit.addEventListener("click", exitCinema);

els.fullscreen.addEventListener("click", async () => {
  try {
    if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
    else await document.exitFullscreen();
  } catch (e) { showToast("全屏切换失败"); }
});
document.addEventListener("fullscreenchange", () => {
  root.classList.toggle("is-fullscreen", !!document.fullscreenElement);
});

/* ============================================================
   十、检测循环
   ============================================================ */
const MOBILE_DETECT_INTERVAL = IS_MOBILE_DEVICE ? 40 : 0;  // 手机端推理最多 25fps
let lastDetectAt = 0;

function startLoop() {
  if (loopRunning) return;
  loopRunning = true;

  function frame(t) {
    requestAnimationFrame(frame);
    // 页面不可见时暂停推理与绘制，回来后再从最新一帧继续
    if (document.hidden) { lastVideoTime = -1; return; }
    if (!stream || !handLandmarker || els.webcam.readyState < 2) return;
    if (MOBILE_DETECT_INTERVAL && t - lastDetectAt < MOBILE_DETECT_INTERVAL) return;
    if (els.webcam.currentTime === lastVideoTime) return;
    lastDetectAt = t;
    lastVideoTime = els.webcam.currentTime;

    let results;
    try {
      results = handLandmarker.detectForVideo(els.webcam, t);
    } catch (e) {
      console.error("detectForVideo", e);
      return;
    }

    // 识别与绘制整体包在 try 里：这里任何一处抛异常（比如某一帧关键点算出
    // 非有限值）都会让本帧后半段全部跳过，而 rAF 回调是每帧重入的 —— 一次
    // 异常就等于手势功能永久停摆。宁可这一帧不画，也不能让循环死掉。
    try {
      const landmarks = updateGesture(results);

      // —— 机器学习识别：对主导手提取特征 → 预测 → 可选接管 ——
      const learnLm = currentLandmarks[leadHandIdx] || currentLandmarks[0];
      recognize(learnLm || null);
      applyTakeover();
      // 查看器手势（指向按钮/照片 + 捏合 / 握拳或再捏合收起 / 张开手掌左右挥动翻页）：
      // 放在 applyTakeover 之后，规则判定与 ML 接管都能驱动
      updateViewerGestureControls(t);
      // 摄像头开着时，做任意手势即自动收起欢迎引导卡（不必用鼠标点 ×）
      watchWelcomeGesture(t);

      drawOverlay(landmarks);
      drawTrail();
      updateHUD();
      watchOkPulse();
      watchActionPulses();
      updateTrainer(t);
    } catch (e) {
      console.error("手势帧处理异常（已跳过本帧）", e);
    }
  }
  requestAnimationFrame(frame);
}

// 切到后台：暂停摄像头帧处理并收起指针（main.js 不再收到活跃吸引子）；回到前台恢复
document.addEventListener("visibilitychange", () => {
  lastVideoTime = -1;
  if (document.hidden) {
    pointerState.active = false;
  }
});

// 无摄像头时也保持轨迹画布干净。drawTrail 现在在没有内容可画且画布已干净时
// 会直接返回，所以这个循环几乎不做事，只负责在轨迹残留时补一次清屏。
requestAnimationFrame(function idleDraw() {
  if (!loopRunning) drawTrail();
  requestAnimationFrame(idleDraw);
});

/* ============================================================
   十·五、快捷键速查浮层（? 或 H）
   ============================================================ */
const SHORTCUT_GROUPS = [
  {
    title: "手势",
    items: [
      ["握拳", "收拢星光，聚成一棵树；大图里握拳收起"],
      ["张开", "星光散开，铺满夜空"],
      ["旋掌", "转动树身"],
      ["食指", "牵引指尖星光；指向界面按钮或树上的照片会高亮"],
      ["捏合", "指尖点击：按下指向的按钮 / 打开指向的照片；大图里再捏合收起"],
      ["OK", "抽一句心愿"],
      ["比耶", "放一场烟花"],
      ["点赞", "点亮全场，圣诞老人出发"],
      ["挥手", "召唤一场流星雨；大图里张开手掌左右挥动切换照片"],
    ],
  },
  {
    title: "键盘",
    items: [
      ["T", "换一套配色"],
      ["S", "点灯仪式"],
      ["R", "重置识别"],
      ["Esc", "关闭弹层 / 收起大图"],
      ["?", "打开这张速查表"],
      ["空格", "大图里开关幻灯片"],
      ["← / →", "大图里翻页"],
      ["D", "下载当前大图"],
    ],
  },
  {
    title: "鼠标 / 触屏（摄像头开启时都有手势替代）",
    items: [
      ["指尖 + 捏合", "指向界面任意按钮再捏合 = 点击；指向照片再捏合 = 放大"],
      ["拖拽", "旋转圣诞树（手势：旋掌）"],
      ["滚轮", "缩放视角（手势：张开 / 握拳）"],
      ["点照片", "放大查看（手势：指向 + 捏合）"],
    ],
  },
];

let shortcutSheet = null;
let shortcutOpen = false;

function ensureShortcutSheet() {
  if (shortcutSheet) return shortcutSheet;
  const sheet = document.createElement("div");
  sheet.className = "shortcut-sheet";
  sheet.setAttribute("role", "dialog");
  sheet.setAttribute("aria-modal", "true");
  sheet.setAttribute("aria-labelledby", "shortcut-sheet-title");
  sheet.hidden = true;

  const card = document.createElement("div");
  card.className = "shortcut-sheet__card";

  const head = document.createElement("div");
  head.className = "shortcut-sheet__head";
  const headText = document.createElement("div");
  const eyebrow = document.createElement("div");
  eyebrow.className = "shortcut-sheet__eyebrow";
  eyebrow.textContent = "Quick reference";
  const title = document.createElement("h2");
  title.className = "shortcut-sheet__title";
  title.id = "shortcut-sheet-title";
  title.textContent = "手势与快捷键速查";
  headText.append(eyebrow, title);
  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "shortcut-sheet__close";
  closeBtn.setAttribute("aria-label", "关闭速查表");
  closeBtn.textContent = "×";
  closeBtn.addEventListener("click", () => closeShortcutSheet());
  head.append(headText, closeBtn);
  card.appendChild(head);

  for (const group of SHORTCUT_GROUPS) {
    const section = document.createElement("div");
    section.className = "shortcut-sheet__group";
    const h3 = document.createElement("h3");
    h3.textContent = group.title;
    section.appendChild(h3);
    const ul = document.createElement("ul");
    ul.className = "shortcut-sheet__list";
    for (const [key, desc] of group.items) {
      const li = document.createElement("li");
      const kbd = document.createElement("kbd");
      kbd.textContent = key;
      const span = document.createElement("span");
      span.textContent = desc;
      li.append(kbd, span);
      ul.appendChild(li);
    }
    section.appendChild(ul);
    card.appendChild(section);
  }

  const foot = document.createElement("p");
  foot.className = "shortcut-sheet__foot";
  foot.textContent = "再按一次 ? 或 H 收起";
  card.appendChild(foot);

  sheet.appendChild(card);
  sheet.addEventListener("click", (e) => { if (e.target === sheet) closeShortcutSheet(); });
  document.body.appendChild(sheet);
  shortcutSheet = sheet;
  return sheet;
}

function openShortcutSheet() {
  if (shortcutOpen) return;
  const sheet = ensureShortcutSheet();
  shortcutOpen = true;
  sheet.hidden = false;
  pushDialog(sheet, { initialFocus: sheet.querySelector(".shortcut-sheet__close") });
}

function closeShortcutSheet() {
  if (!shortcutOpen) return;
  shortcutOpen = false;
  const sheet = shortcutSheet;
  if (sheet) {
    sheet.hidden = true;
    popDialog(sheet);
  }
}

function isEditableTarget(el) {
  if (!el) return false;
  const tag = (el.tagName || "").toUpperCase();
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || !!el.isContentEditable;
}

document.addEventListener("keydown", (e) => {
  if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
  // 兼容不同键盘布局：Shift+/ 在多数布局是 "?"，个别环境 key 仍为 "/"
  const isQuestion = e.key === "?" || (e.key === "/" && e.shiftKey) || (e.code === "Slash" && e.shiftKey);
  if (!(isQuestion || e.key === "h" || e.key === "H")) return;
  if (isEditableTarget(e.target) || isEditableTarget(document.activeElement)) return;
  if (shortcutOpen) {
    e.preventDefault();
    closeShortcutSheet();
    return;
  }
  pruneDialogs();
  if (openDialogs.length > 0) return;      // 请帖 / 大图 / 回忆面板 / 题字等弹层打开时不叠加
  if (learnConfig.previewMode) return;     // 净屏观赏时不打扰
  e.preventDefault();
  openShortcutSheet();
});

// 键盘快捷：Esc 关闭大图 / 面板，T 切换配色
document.addEventListener("keydown", (e) => {
  if (e.key === "t" || e.key === "T" || e.key === "s" || e.key === "S") {
    const tag = (e.target && e.target.tagName) || "";
    if (tag === "INPUT" || tag === "TEXTAREA" || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "t" || e.key === "T") cycleTheme();
    else { startShow(); sfx("ok"); }
    return;
  }
  if (e.key !== "Escape") return;
  pruneDialogs();
  if (shareDialog && !shareDialog.hidden) { e.preventDefault(); closeShareDialog(); }
  else if (isWishDialogOpen()) closeWishDialog();
  else if (shortcutOpen) closeShortcutSheet();
  else if (els.dedicationEditor.classList.contains("is-open")) closeDedicationEditor();
  else if (viewerState.open) closeViewer();
  else if (els.memoryPanel.classList.contains("is-open")) closeMemory();
  else if (els.welcomeCard && els.welcomeCard.classList.contains("is-visible")) dismissWelcome(true);
  else if (learnConfig.previewMode) exitCinema();
});

/* ============================================================
   十一、个性化（?to=&from=&msg= 与 gift.json）
   ============================================================ */
let giftTo = "";
let giftFrom = "";
let giftMessage = "";

async function applyGiftPersonalization() {
  let gift = null;
  try {
    const res = await fetch("./gift.json", { cache: "no-store" });
    if (res.ok) {
      const data = await res.json();
      if (data && typeof data === "object" && !Array.isArray(data)) gift = data;
    }
  } catch (e) { /* 没有 gift.json 或格式不对：静默忽略 */ }

  let params = null;
  try { params = new URLSearchParams(location.search); } catch (e) { params = null; }
  const clean = (v, max = 80) => {
    if (typeof v !== "string") return "";
    const s = v.trim();
    return s ? s.slice(0, max) : "";
  };
  const qTo = params ? clean(params.get("to"), 24) : "";
  const qFrom = params ? clean(params.get("from"), 24) : "";
  const qMsg = params ? clean(params.get("msg"), 80) : "";
  giftTo = qTo || clean(gift && gift.to, 24);
  giftFrom = qFrom || clean(gift && gift.from, 24);
  giftMessage = qMsg || clean(gift && (gift.message ?? gift.msg), 80);
  if (!giftTo && !giftFrom && !giftMessage) return;

  const inviteTo = $("invite-to");
  if (inviteTo && giftTo) inviteTo.textContent = `致 ${giftTo}`;
  const inviteSign = $("invite-sign");
  if (inviteSign && giftFrom) inviteSign.textContent = `—— ${giftFrom}`;
  const inviteMsg = $("invite-msg");
  if (inviteMsg && giftMessage) {
    inviteMsg.textContent = giftMessage;
    inviteMsg.hidden = false;
  }

  // 题字：URL 显式指定优先；gift.json 只在用户没手动改过题字时生效
  let hasSavedDedication = false;
  try { hasSavedDedication = localStorage.getItem(DEDICATION_KEY) !== null; } catch (e) { hasSavedDedication = false; }
  if (giftTo && (qTo || !hasSavedDedication)) applyDedication(giftTo);
}

/* ============================================================
   十二、终章 + 贺卡 PNG
   ============================================================ */
function roundRectPath(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function wrapCanvasText(ctx, text, maxWidth) {
  const lines = [];
  let line = "";
  for (const ch of String(text || "")) {
    if (ch === "\n") { if (line) lines.push(line); line = ""; continue; }
    const test = line + ch;
    if (line && ctx.measureText(test).width > maxWidth) { lines.push(line); line = ch; }
    else line = test;
  }
  if (line) lines.push(line);
  return lines;
}

/** 生成贺卡 PNG（data URL）：渐变底 + 主场景截图（若可用）+ 标题 + 心愿 + 落款 */
async function buildChristmasCardDataUrl() {
  const W = 1080, H = 1350;
  const canvas = document.createElement("canvas");
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  // 背景渐变 + 暖色光晕
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, "#05100c");
  bg.addColorStop(0.5, "#0b241b");
  bg.addColorStop(1, "#1a130c");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  const glow = ctx.createRadialGradient(W * 0.5, H * 0.32, 40, W * 0.5, H * 0.32, 640);
  glow.addColorStop(0, "rgba(255, 214, 140, 0.20)");
  glow.addColorStop(0.55, "rgba(120, 200, 160, 0.07)");
  glow.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  // 星点（固定种子，导出观感稳定）
  let seed = 20261225;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  for (let i = 0; i < 110; i++) {
    const x = rnd() * W, y = rnd() * H, r = rnd() * 1.9 + 0.5;
    ctx.globalAlpha = 0.18 + rnd() * 0.5;
    ctx.fillStyle = rnd() > 0.7 ? "#ffe2a8" : "#dfe9ff";
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;

  // 主场景截图（main.js 暴露 window.__xmasCapture 时使用；否则退化为纯文字渐变卡）
  let shotImg = null;
  try {
    if (typeof window.__xmasCapture === "function") {
      const dataUrl = window.__xmasCapture();
      if (typeof dataUrl === "string" && /^data:image\//.test(dataUrl)) {
        shotImg = await new Promise((resolve, reject) => {
          const im = new Image();
          im.onload = () => resolve(im);
          im.onerror = () => reject(new Error("截图解码失败"));
          im.src = dataUrl;
        });
      }
    }
  } catch (e) { shotImg = null; }

  const cardX = 96, cardW = W - 192;
  const cardY = 230, cardH = 560;
  if (shotImg && shotImg.width && shotImg.height) {
    ctx.save();
    roundRectPath(ctx, cardX, cardY, cardW, cardH, 28);
    ctx.clip();
    const scale = Math.max(cardW / shotImg.width, cardH / shotImg.height);
    const dw = shotImg.width * scale, dh = shotImg.height * scale;
    ctx.drawImage(shotImg, cardX + (cardW - dw) / 2, cardY + (cardH - dh) / 2, dw, dh);
    const fade = ctx.createLinearGradient(0, cardY + cardH - 110, 0, cardY + cardH);
    fade.addColorStop(0, "rgba(5,16,12,0)");
    fade.addColorStop(1, "rgba(5,16,12,0.55)");
    ctx.fillStyle = fade;
    ctx.fillRect(cardX, cardY + cardH - 110, cardW, 110);
    ctx.restore();
    ctx.strokeStyle = "rgba(240, 214, 160, 0.55)";
    ctx.lineWidth = 3;
    roundRectPath(ctx, cardX, cardY, cardW, cardH, 28);
    ctx.stroke();
  } else {
    // 纯文字渐变卡：画一枚发光的星与几圈光环
    ctx.save();
    ctx.strokeStyle = "rgba(240, 214, 160, 0.30)";
    ctx.lineWidth = 2;
    for (const r of [110, 160, 210]) {
      ctx.beginPath(); ctx.arc(W / 2, cardY + cardH / 2, r, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.fillStyle = "rgba(255, 232, 170, 0.92)";
    ctx.font = '700 92px "Noto Serif SC", "Songti SC", "STSong", "SimSun", serif';
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText("✦", W / 2, cardY + cardH / 2);
    ctx.restore();
  }

  const serif = '"Noto Serif SC", "Songti SC", "STSong", "SimSun", Georgia, serif';
  const sans = '"PingFang SC", "Microsoft YaHei", "Helvetica Neue", Arial, sans-serif';
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";

  // 眉题 + 标题
  ctx.fillStyle = "rgba(240, 214, 160, 0.78)";
  ctx.font = `500 26px ${sans}`;
  ctx.fillText("A  C H R I S T M A S  W I S H", W / 2, 122);
  ctx.fillStyle = "#fff6e2";
  ctx.font = `700 82px ${serif}`;
  ctx.shadowColor = "rgba(255, 210, 140, 0.45)";
  ctx.shadowBlur = 28;
  ctx.fillText("圣诞快乐", W / 2, 192);
  ctx.shadowBlur = 0;

  // 祝福正文（优先用专属寄语，其次当前心愿）
  const wishText = giftMessage || lastWishZh || WISHES[0][0];
  ctx.fillStyle = "#f6ecd8";
  ctx.font = `500 40px ${serif}`;
  const lines = wrapCanvasText(ctx, wishText, W - 260).slice(0, 3);
  let ty = shotImg ? 880 : 700;
  for (const ln of lines) { ctx.fillText(ln, W / 2, ty); ty += 56; }

  // 分隔装饰
  const ruleY = Math.min(ty + 10, 1120);
  ctx.strokeStyle = "rgba(240, 214, 160, 0.35)";
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(W / 2 - 150, ruleY); ctx.lineTo(W / 2 - 22, ruleY); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(W / 2 + 22, ruleY); ctx.lineTo(W / 2 + 150, ruleY); ctx.stroke();
  ctx.fillStyle = "rgba(240, 214, 160, 0.85)";
  ctx.font = `400 26px ${sans}`;
  ctx.fillText("✦", W / 2, ruleY + 9);

  // 收礼人 / 落款 / 日期
  const toName = dedicationText || giftTo || "亲爱的你";
  ctx.fillStyle = "rgba(246, 236, 216, 0.9)";
  ctx.font = `500 32px ${sans}`;
  ctx.fillText(`致 ${toName}`, W / 2, ruleY + 80);
  ctx.fillStyle = "rgba(240, 214, 160, 0.9)";
  ctx.font = `500 30px ${serif}`;
  ctx.fillText(`—— ${giftFrom || "圣诞夜 · 为你而备"}`, W / 2, ruleY + 136);
  const d = new Date();
  ctx.fillStyle = "rgba(223, 233, 255, 0.55)";
  ctx.font = `400 24px ${sans}`;
  ctx.fillText(`${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, "0")}.${String(d.getDate()).padStart(2, "0")}`, W / 2, H - 56);

  try { return canvas.toDataURL("image/png"); } catch (e) { return null; }
}

function downloadChristmasCard(dataUrl) {
  const a = document.createElement("a");
  a.href = dataUrl;
  a.download = "christmas-card.png";
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

let finaleBusy = false;
/** 终章：烟花 → 流星雨 → 雪橇依次登场，展示一句祝福，并导出贺卡 PNG */
async function playFinale() {
  if (finaleBusy) return;
  finaleBusy = true;
  const xmas = window.__xmas;
  const fast = reducedMotion();

  // 依次触发（优先走 window.__xmas，缺失时回退到导入的触发函数）
  try {
    if (xmas && typeof xmas.launchFireworks === "function") xmas.launchFireworks(4);
    else launchFireworks(4);
  } catch (e) { console.warn("终章烟花失败", e); }
  sfx("ok");
  const meteor = () => {
    try {
      if (xmas && typeof xmas.triggerMeteorShower === "function") xmas.triggerMeteorShower();
      else triggerMeteorShower();
    } catch (e) { /* 忽略 */ }
  };
  const sleigh = () => {
    try {
      if (xmas && typeof xmas.launchSleigh === "function") xmas.launchSleigh();
      else startShow();
    } catch (e) { /* 忽略 */ }
  };
  if (fast) { meteor(); sleigh(); }
  else { setTimeout(meteor, 650); setTimeout(sleigh, 1400); }

  // 祝福文案：专属寄语优先，否则抽一条心愿
  const idx = pickWishIndex();
  lastWishIndex = idx;
  const wishZh = giftMessage || WISHES[idx][0];
  const wishEn = giftFrom ? `— ${giftFrom}` : WISHES[idx][1];
  displayWishQuote(wishZh, wishEn);

  // 生成并下载贺卡
  try {
    const url = await buildChristmasCardDataUrl();
    if (url) {
      downloadChristmasCard(url);
      showToast("终章开启 · 贺卡已保存为 christmas-card.png", 3600);
    } else {
      showToast("终章开启 · 愿这一夜的星光都归你", 3200);
    }
  } catch (e) {
    console.warn("贺卡生成失败", e);
    showToast("终章开启 · 愿这一夜的星光都归你", 3200);
  } finally {
    setTimeout(() => { finaleBusy = false; }, fast ? 900 : 2400);
  }
}

/* ---- 无摄像头 / 手机用户也能参与：心愿、烟花、终章按钮（HTML 按需提供） ---- */
if (els.btnWish) els.btnWish.addEventListener("click", () => { if (isNewYearMode()) return; sfx("click"); showWishQuote(); });
if (els.btnFirework) els.btnFirework.addEventListener("click", () => {
  if (isNewYearMode()) return;
  sfx("click");
  launchFireworks(4);
  showToast("🎆 烟花已点亮夜空", 1800);
});
if (els.btnFinale) els.btnFinale.addEventListener("click", () => { if (isNewYearMode()) return; sfx("ok"); playFinale(); });
window.__xmasFinale = playFinale;

/* ---- 启动收尾：请帖焦点 / 恢复上传照片 / 个性化 ---- */
requestAnimationFrame(() => {
  if (!enteredOnce && inviteDialog) pushDialog(inviteDialog, { returnFocus: null });
});
restoreUploadedPhotos();
applyGiftPersonalization();
initNewYear({ pushDialog, popDialog, startDemo: startDemoFlow });

console.log("✅ 全部交互已绑定");

// ?perf=1 时暴露手势规则层，供自动化用合成关键点验证新动作（不影响正常使用）
if (PERF_ON) window.__gestureTest = { classifyHand, updateGesture, clearRuleState, gesture, watchActionPulses, watchOkPulse, getWaveUntil: () => waveUntil, setWaveUntil: (v) => { waveUntil = v; }, pickWishIndex, WISHES, resetHandFilters, pointer: pointerState, updateViewerControls: (t) => updateViewerGestureControls(t), resetViewerGesture: resetViewerGestureState, viewerHand, viewerPhotoId: () => viewerState.id, setGestureFocus, handHover: () => handHoverEl, watchWelcomeGesture, findHandTarget };

/* ---- 后台预构建：入场遮罩还在时就把场景建好、着色器编好、预热帧跑完 ----
   之前点「进入」之后才建 WebGL 上下文 + 编译着色器 + 首帧上传，第一帧要冻结
   一秒多。现在页面加载完稍等片刻（让入场动画先播）就在后台做掉这些一次性开销，
   用户点「进入」时只需启动循环、淡入即可。?nopreboot=1 可关掉做对比。 */
if (!/[?&]nopreboot=1\b/.test(location.search)) {
  const kick = () => {
    if (enteredOnce) return;
    perfMark("preboot-start");
    try { prebootScene(); } catch (e) { console.warn("场景预构建失败", e); }
  };
  if (document.readyState === "complete") setTimeout(kick, 300);
  else window.addEventListener("load", () => setTimeout(kick, 300), { once: true });
}
