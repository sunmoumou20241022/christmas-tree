// ============================================================
// app.js — MediaPipe 手势识别 + 全部 UI 交互
// ============================================================
import { bootScene, prebootScene, addPhoto, removePhoto, highlightPhoto, quality, playEntrance, nextTheme, getTheme, launchFireworks, startShow, triggerMeteorShower } from "./main.js";
import { startAmbient, sfx, isMuted, setMuted } from "./audio.js";
import { HandLandmarker, FilesetResolver } from "./vendor/mediapipe/vision_bundle.mjs";
import { gesture, photos, bus } from "./store.js";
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
};

/* --------------------- 状态 --------------------- */
let handLandmarker = null;
let modelResolve;
const modelReady = new Promise((res) => { modelResolve = res; });
let modelOk = false;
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
  if (e.key === "d" || e.key === "D") {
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
function showToast(msg, dur = 2600) {
  els.toastText.textContent = msg;
  els.toast.classList.add("is-visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.remove("is-visible"), dur);
}
bus.on("ui:toast", ({ msg, dur }) => showToast(msg, dur));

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
  setTimeout(() => { els.dedicationInput.focus(); els.dedicationInput.setSelectionRange(999, 999); }, 260);
}
function closeDedicationEditor() {
  els.dedicationEditor.classList.remove("is-open");
  root.classList.remove("panel-open");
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

async function loadHandModel() {
  setStatus("正在准备手势识别…");
  const opts = (delegate) => ({
    baseOptions: { modelAssetPath: "./hand_landmarker.task", delegate },
    numHands: 2,
    runningMode: "VIDEO",
    minHandDetectionConfidence: 0.55,
    minHandPresenceConfidence: 0.55,
    minTrackingConfidence: 0.5,
  });
  try {
    // 本地 WASM 目录；自动探测 SIMD 支持并加载对应文件
    const vision = await FilesetResolver.forVisionTasks("./vendor/mediapipe/wasm");
    try {
      handLandmarker = await HandLandmarker.createFromOptions(vision, opts("GPU"));
    } catch (e) {
      console.warn("GPU 推理不可用，回退 CPU", e);
      // GPU 失败后需要重新获取 wasm 文件集，否则 GPU 上下文可能已污染
      const visionCpu = await FilesetResolver.forVisionTasks("./vendor/mediapipe/wasm");
      handLandmarker = await HandLandmarker.createFromOptions(visionCpu, opts("CPU"));
    }
    modelOk = true;
    setStatus("手势识别已就绪 · 点击签收，用手势拆开", "ready");
  } catch (err) {
    console.error("手势模型加载失败", err);
    modelOk = false;
    setStatus("手势模型加载失败 · 请刷新重试或使用漫游模式", "error");
    showToast("手势模型加载失败，请刷新页面重试", 4500);
  } finally {
    modelResolve?.(modelOk);
  }
}
loadHandModel();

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
  if (fingersCurled) pinch = false;          // 握拳优先，绝不判为捏合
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
  const list = results.landmarks || [];
  currentLandmarks = list;
  gesture.handCount = list.length;
  gesture.handPresent = list.length > 0;

  if (list.length === 0) {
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
  // 捏合「抓」一张照片到眼前（对标头部项目的 pinch-to-grab）：只在捏合刚成立时触发一次
  if (pinchNow && !gesture.pinch && !viewerState.open && photos.length) {
    openViewer(photos[Math.floor(Math.random() * photos.length)]);
  }
  gesture.pinch = pinchNow;
  gesture.point = hs.some(h => h.point) && !okNow && !victoryNow && !thumbsUpNow;
  gesture.ok = okNow;
  gesture.victory = victoryNow;
  gesture.thumbsUp = thumbsUpNow;

  // OK 手势：从无到有时发一次脉冲（带冷却，避免持续触发）
  // 接管模式下交给 ML 层的边沿触发，这里跳过，避免同一手势触发两次文案
  const tOk = now();
  const mlDriving = learnConfig.takeover && !learnConfig.previewMode;
  if (okNow && !okPrev && tOk > okCooldownUntil && !mlDriving) {
    gesture.okPulse++;
    okCooldownUntil = tOk + 2600;
  }
  okPrev = okNow;

  // 比耶 ✌️ → 烟花；点赞 👍 → 点灯仪式：都是「从无到有」发一次脉冲 + 冷却
  if (victoryNow && !victoryPrev && tOk > victoryCooldownUntil) {
    gesture.victoryPulse++;
    victoryCooldownUntil = tOk + 2800;
  }
  victoryPrev = victoryNow;
  if (thumbsUpNow && !thumbsUpPrev && tOk > thumbsUpCooldownUntil) {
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
  const waveOk = rawOpenness > 0.55 && !okNow && !gesture.point && !pinchNow && !victoryNow && !thumbsUpNow;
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
      if (waveTrack.flips >= 3 && tWave > waveCooldownUntil) {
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

  // 模式优先级：OK > 比耶 > 点赞 > 挥手 > 指向 > 捏合 > 旋转 > 握拳/张开
  gesture.mode = gesture.ok ? "ok"
    : victoryNow ? "victory"
    : thumbsUpNow ? "thumbsup"
    : tWave < waveUntil ? "wave"
    : gesture.point ? "point"
    : gesture.pinch ? "pinch"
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
  const lead = currentLandmarks[0];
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

    // 准星呼吸圆环
    const pulse = 0.5 + 0.5 * Math.sin(now() / 240);
    const baseR = isPoint ? 20 : 15;
    const ringColor = isPoint ? "rgba(150,255,215," : "rgba(255,226,170,";
    trailCtx.strokeStyle = ringColor + (0.45 + pulse * 0.4) + ")";
    trailCtx.lineWidth = 2;
    trailCtx.beginPath();
    trailCtx.arc(ix, iy, baseR + pulse * 4, 0, Math.PI * 2);
    trailCtx.stroke();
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
  const label = {
    idle: ["等待手势", "张开手掌，让树在光里舒展", 0.15],
    fist: ["握拳 · 聚合", "星光收拢，化作一棵圣诞树", 1 - gesture.openness],
    open: ["张开 · 绽放", "双手开合，缩放并扩散这棵树", gesture.openness],
    pinch: ["捏合 · 悬浮", "星光悬停散开，看着这棵树", 0.9],
    spin: ["旋掌 · 转动", "顺 / 逆时针转动手掌，让树旋转", 0.7],
    point: ["指尖 · 牵引", "食指牵引星光，让光随笔尖流动", 1],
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

function showWishQuote() {
  launchFireworks(3);
  if (wishAnimating) return;
  const i = pickWishIndex();
  lastWishIndex = i;
  const [zh, en] = WISHES[i];
  els.wishQuoteText.textContent = zh;
  els.wishQuoteEn.textContent = en;
  wishAnimating = true;
  gesture.wishActive = true;         // 粒子隐去，让文案成为主角

  const q = els.wishQuote;
  const text = els.wishQuoteText;
  const enEl = els.wishQuoteEn;
  const orn = q.querySelector(".wish-quote__ornament");
  [q, text, enEl, orn].forEach(el => { el.getAnimations().forEach(a => a.cancel()); });

  q.classList.add("is-visible");
  const ease = "cubic-bezier(0.16,1,0.3,1)";
  q.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 700, easing: ease, fill: "forwards" });
  orn.animate([
    { opacity: 0, transform: "scaleX(0.4)" },
    { opacity: 1, transform: "scaleX(1)" },
  ], { duration: 900, delay: 120, easing: ease, fill: "forwards" });
  text.animate([
    { opacity: 0, transform: "translateY(22px)", filter: "blur(12px)", letterSpacing: "0.32em" },
    { opacity: 1, transform: "translateY(0)", filter: "blur(0)", letterSpacing: "0.16em" },
  ], { duration: 1100, delay: 180, easing: ease, fill: "forwards" });
  enEl.animate([
    { opacity: 0, transform: "translateY(10px)" },
    { opacity: 1, transform: "translateY(0)" },
  ], { duration: 800, delay: 560, easing: ease, fill: "forwards" });

  setTimeout(() => {
    q.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 900, easing: "ease-in", fill: "forwards" });
    text.animate([
      { opacity: 1, transform: "translateY(0)", filter: "blur(0)" },
      { opacity: 0, transform: "translateY(-18px)", filter: "blur(10px)" },
    ], { duration: 900, easing: "ease-in", fill: "forwards" });
    setTimeout(() => {
      q.classList.remove("is-visible");
      wishAnimating = false;
      gesture.wishActive = false;    // 文案收起，粒子平滑恢复
    }, 900);
  }, 3600);
}

let lastOkPulse = 0;
function watchOkPulse() {
  if (gesture.okPulse !== lastOkPulse) {
    lastOkPulse = gesture.okPulse;
    showWishQuote();
  }
}

// 扩展手势：比耶 → 烟花；点赞 → 点灯仪式；挥手 → 流星雨
function watchActionPulses() {
  if (gesture.victoryPulse !== lastVictoryPulse) {
    lastVictoryPulse = gesture.victoryPulse;
    launchFireworks(3);
    sfx("ok");
    showToast("✌️ 比耶 · 烟花绽放", 1800);
  }
  if (gesture.thumbsUpPulse !== lastThumbsUpPulse) {
    lastThumbsUpPulse = gesture.thumbsUpPulse;
    startShow();
    sfx("ok");
    showToast("👍 点赞 · 点亮全场，圣诞老人出发了", 2400);
  }
  if (gesture.wavePulse !== lastWavePulse) {
    lastWavePulse = gesture.wavePulse;
    triggerMeteorShower();
    sfx("open");
    showToast("👋 挥手 · 召唤一场流星雨", 2200);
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
  }
  viewerState.anim?.cancel?.();
  viewerState.capAnim?.cancel?.();
  viewerState.closeAnim?.cancel?.();
  viewerState = { open: true, id: rec.id, anim: null, capAnim: null, closeAnim: null };
  if (prevId !== null && prevId !== rec.id) highlightPhoto(prevId, false);

  els.viewerImage.src = rec.src;
  els.viewerDesc.textContent = "有些光，只想与你一起收藏。";
  layoutViewerCard(rec);
  updateViewerMeta(rec);
  highlightPhoto(rec.id, true);
  preloadNeighbours(rec);

  if (first || dir === 0) {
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

/** 翻页（首尾循环） */
function stepViewer(dir) {
  if (!viewerState.open || photos.length < 2) return;
  const i = photos.findIndex(p => p.id === viewerState.id);
  if (i < 0) return;
  const next = photos[(i + dir + photos.length) % photos.length];
  if (next) showViewer(next, dir);
}

function closeViewer(silent = false) {
  if (viewerEditing) endCaptionEdit(true);
  if (viewerState.open && !silent) {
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
els.viewerTitle.addEventListener("click", beginCaptionEdit);
els.viewerEdit.addEventListener("click", beginCaptionEdit);
els.viewerTitleInput.addEventListener("blur", () => endCaptionEdit(true));
els.viewerTitleInput.addEventListener("keydown", (e) => {
  e.stopPropagation();   // 编辑标题时不触发翻页 / 关闭
  if (e.key === "Enter") { e.preventDefault(); endCaptionEdit(true); }
  else if (e.key === "Escape") { e.preventDefault(); endCaptionEdit(false); }
});

// 键盘翻页
document.addEventListener("keydown", (e) => {
  if (!viewerState.open || viewerEditing) return;
  if (e.key === "ArrowLeft") { e.preventDefault(); stepViewer(-1); }
  else if (e.key === "ArrowRight") { e.preventDefault(); stepViewer(1); }
});

// 触屏滑动翻页
let viewerSwipe = null;
els.viewerCard.addEventListener("pointerdown", (e) => { viewerSwipe = { x: e.clientX, y: e.clientY }; });
els.viewerCard.addEventListener("pointerup", (e) => {
  if (!viewerSwipe) return;
  const dx = e.clientX - viewerSwipe.x, dy = e.clientY - viewerSwipe.y;
  viewerSwipe = null;
  if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.4) stepViewer(dx < 0 ? 1 : -1);
});
els.viewerCard.addEventListener("pointercancel", () => { viewerSwipe = null; });

// 窗口尺寸变化时重排相框（只在打开着的时候算）
window.addEventListener("resize", () => {
  if (!viewerState.open) return;
  const rec = photos.find(p => p.id === viewerState.id);
  if (rec) layoutViewerCard(rec);
});

/* ============================================================
   八、回忆面板（照片墙）
   ============================================================ */
let memoryDirty = true;
function renderMemory() {
  els.memoryCount.textContent = String(photos.length).padStart(2, "0");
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
    del.addEventListener("click", (e) => { e.stopPropagation(); removePhoto(rec.id); });
    card.appendChild(del);

    const open = () => { closeMemory(); openViewer(rec); };
    card.addEventListener("click", open);
    card.addEventListener("keydown", (e) => { if (e.key === "Enter") open(); });
    els.memoryList.appendChild(card);
  });
}
bus.on("photo:added", renderMemory);
bus.on("photo:removed", renderMemory);
// 改标题：面板卡片和大图里的那行字都要跟着变
bus.on("photo:caption", (rec) => {
  renderMemory();
  if (viewerState.open && viewerState.id === rec.id) els.viewerTitle.textContent = rec.caption || "圣诞回忆";
});
renderMemory();

function openMemory() {
  els.memoryPanel.classList.add("is-open");
  els.memoryScrim.classList.add("is-open");
  root.classList.add("panel-open");
  if (memoryDirty) renderMemory();   // 第一次打开（或期间照片有变动）时才真正建卡片
}
function closeMemory() {
  els.memoryPanel.classList.remove("is-open");
  els.memoryScrim.classList.remove("is-open");
  root.classList.remove("panel-open");
}
els.memoryBtn.addEventListener("click", openMemory);
els.memoryClose.addEventListener("click", closeMemory);
els.memoryScrim.addEventListener("click", closeMemory);

/** 批量添加图片文件 */
function addFiles(files) {
  let n = 0;
  for (const f of files) {
    if (!f.type.startsWith("image/")) continue;
    const reader = new FileReader();
    reader.onload = (e) => {
      const src = e.target.result;
      // 上传的照片同样走标题推导 + 覆盖持久化，和根目录扫描的路径保持一致
      addPhoto(src, resolveCaption(src, f.name, photos.length), { key: src, file: f.name });
      n++;
      if (n === 1) showToast("回忆已落在树上 ✦");
    };
    reader.readAsDataURL(f);
  }
  if (![...files].some(f => f.type.startsWith("image/"))) showToast("请选择图片文件");
}

els.dropzone.addEventListener("click", () => els.fileInput.click());
els.fileInput.addEventListener("change", (e) => { addFiles(e.target.files); e.target.value = ""; });
["dragenter", "dragover"].forEach(ev => els.dropzone.addEventListener(ev, (e) => {
  e.preventDefault(); els.dropzone.classList.add("is-dragging");
}));
["dragleave", "drop"].forEach(ev => els.dropzone.addEventListener(ev, (e) => {
  e.preventDefault(); els.dropzone.classList.remove("is-dragging");
}));
els.dropzone.addEventListener("drop", (e) => addFiles(e.dataTransfer.files));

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
    addPhoto(url, resolveCaption(url, file, photos.length + i), { key: url, file });
  });
  els.textInput.value = "";
  showToast(`已从文档插入 ${valid.length} 张照片 ✦`);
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

/** 某张照片最终显示的标题：手动改过 > 文件名推导 > 兜底序号 */
function resolveCaption(key, file, index) {
  const manual = captionOverrides[key];
  if (typeof manual === "string" && manual.trim()) return manual.trim();
  const derived = deriveCaption(file);
  if (derived) return derived;
  return `回忆 ${String(index + 1).padStart(2, "0")}`;
}

/** 改标题：写进 overrides 并刷新树上相框与面板 */
function setPhotoCaption(id, text) {
  const rec = photos.find(p => p.id === id);
  if (!rec) return;
  const clean = String(text || "").trim().slice(0, 40);
  const key = rec.key || rec.src;
  if (clean) captionOverrides[key] = clean; else delete captionOverrides[key];
  saveCaptionOverrides();
  rec.caption = clean || deriveCaption(rec.file || "") || "圣诞回忆";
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
  if (photoLoad.failed) showToast(`${photoLoad.failed} 张照片读取失败，已用占位框代替`, 4200);
});

// 自动把项目里的照片挂到树上。两个来源，按顺序尝试：
//   ① 本地服务器的 ./api/photos（扫描根目录图片，开发时最方便）
//   ② 仓库自带的 ./photos/photos.json 清单（GitHub Pages 等纯静态托管没有 ①，
//      回退读清单，线上访客也能看到挂好的照片）
// 只加载一次；用 url 去重，避免和用户通过面板上传的同名图重复。
let localPhotosLoaded = false;
async function fetchPhotoManifest() {
  for (const src of ["./api/photos", "./photos/photos.json"]) {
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
        setTimeout(() => showToast(`已把 ${queue.length} 张照片挂上树 ✦`, 2600), 500);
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

/* ---- 首次进入引导卡：让新用户一眼学会核心手势 + 找到净屏观赏入口 ---- */
const WELCOME_SEEN_KEY = "xmas-welcome-seen-v1";
let welcomeTimer = null;
function showWelcomeOnce() {
  let seen = false;
  try { seen = localStorage.getItem(WELCOME_SEEN_KEY) === "1"; } catch (e) { /* 忽略 */ }
  if (seen || !els.welcomeCard) return;
  const reveal = () => {
    perfMark("welcome-reveal");
    els.welcomeCard.classList.add("is-visible");
    // 14 秒后自动收起（用户仍可随时手动关）；看过一次就不再打扰
    welcomeTimer = setTimeout(dismissWelcome, 14000);
  };
  setTimeout(reveal, 400);
}
function dismissWelcome() {
  if (welcomeTimer) { clearTimeout(welcomeTimer); welcomeTimer = null; }
  if (!els.welcomeCard) return;
  els.welcomeCard.classList.remove("is-visible");
  try { localStorage.setItem(WELCOME_SEEN_KEY, "1"); } catch (e) { /* 忽略 */ }
}
if (els.welcomeClose) els.welcomeClose.addEventListener("click", dismissWelcome);

const PERF_ON = /[?&]perf=1\b/.test(location.search);
function perfMark(name) {
  if (!PERF_ON) return;
  (window.__perf || (window.__perf = [])).push({ name: "app:" + name, at: +performance.now().toFixed(0), ms: 0 });
}

/* ---- 请帖签收：火漆印旋起消散、卡片淡出，然后由自下而上的光幕把场景照出来 ---- */
let giftSigning = false;
const REVEAL_MS = 3400;   // 与 main.js 的 REVEAL_DUR 保持一致
function signGift() {
  if (giftSigning) return;
  giftSigning = true;
  els.intro.classList.add("is-signing");
  sfx("ok");
}

let enteredOnce = false;
function enterExperience(withCamera) {
  enteredOnce = true;
  perfMark("enter");
  hideIntro();
  bootScene();
  perfMark("booted");
  playEntrance();             // 镜头拉回 + 光幕自下而上揭示 + 光幕揭开后照片错峰挂上
  // 点灯仪式 / 欢迎卡 / 模式提示都等光幕完全揭开之后再出现，不和开场抢戏
  setTimeout(startShow, REVEAL_MS + 900);
  setTimeout(showWelcomeOnce, REVEAL_MS + 1200);
  setTimeout(() => {
    if (withCamera) showToast("摄像头已开启 · 试试握拳与张开 ✦", 3600);
    else showToast("漫游模式 · 拖拽旋转，滚轮缩放，也可上传照片", 4200);
  }, REVEAL_MS + 500);
  if (!isMuted()) startAmbient();
  loadLocalPhotos();          // 根目录图片自动上树（无需手动删默认图/上传）
  root.classList.toggle("is-live", withCamera);
  els.cameraPanel.classList.toggle("is-visible", withCamera);
  els.cameraPanel.classList.toggle("is-collapsed", !withCamera);
  setTimeout(() => { els.intro.style.display = "none"; perfMark("intro-none"); }, 1100);
}

async function startCamera() {
  if (stream) { enterExperience(true); startLoop(); return; }
  if (giftSigning) return;

  // 模型未就绪时先等待，而不是静默无响应
  if (!handLandmarker) {
    giftSigning = true;
    els.startLabel.textContent = "模型加载中…";
    setStatus("手势模型加载中，请稍候…");
    const ok = await modelReady;
    if (!ok || !handLandmarker) {
      giftSigning = false;
      els.startLabel.textContent = "签收礼物";
      showToast("手势模型加载失败，请刷新页面重试", 4500);
      return;
    }
  }
  giftSigning = true;
  els.startLabel.textContent = "正在开启…";
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } },
      audio: false,
    });
    els.webcam.srcObject = stream;
    await els.webcam.play();
    els.overlay.width = els.webcam.videoWidth || 1280;
    els.overlay.height = els.webcam.videoHeight || 720;
    els.webcam.classList.add("is-playing");
    lastVideoTime = -1;
    // 摄像头就绪：火漆印散开，稍等片刻让「签收」动效走完，再进入光幕揭示
    els.intro.classList.add("is-signing");
    sfx("ok");
    setTimeout(() => { enterExperience(true); startLoop(); }, 620);
  } catch (e) {
    console.error(e);
    giftSigning = false;
    els.intro.classList.remove("is-signing");
    els.startLabel.textContent = "签收礼物";
    showToast("摄像头开启失败：" + (e.message || e.name), 4200);
  }
}

els.startCamera.addEventListener("click", startCamera);
els.startDemo.addEventListener("click", () => {
  if (giftSigning) return;
  signGift();
  setTimeout(() => enterExperience(false), 680);
});

els.cameraToggle.addEventListener("click", () => {
  if (stream) {
    els.cameraPanel.classList.toggle("is-visible");
  } else {
    setStatus(handLandmarker ? "点击开启摄像头" : "手势模型加载中…", handLandmarker ? "ready" : "");
    startCamera();
  }
});
els.cameraClose.addEventListener("click", () => els.cameraPanel.classList.remove("is-visible"));

// 手势训练师：初始化面板 + 顶栏入口
initTrainer();
$("trainer-btn").addEventListener("click", showTrainer);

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
function startLoop() {
  if (loopRunning) return;
  loopRunning = true;

  function frame(t) {
    requestAnimationFrame(frame);
    if (!stream || !handLandmarker || els.webcam.readyState < 2) return;
    if (els.webcam.currentTime === lastVideoTime) return;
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

// 无摄像头时也保持轨迹画布干净。drawTrail 现在在没有内容可画且画布已干净时
// 会直接返回，所以这个循环几乎不做事，只负责在轨迹残留时补一次清屏。
requestAnimationFrame(function idleDraw() {
  if (!loopRunning) drawTrail();
  requestAnimationFrame(idleDraw);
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
  if (els.dedicationEditor.classList.contains("is-open")) closeDedicationEditor();
  else if (viewerState.open) closeViewer();
  else if (els.memoryPanel.classList.contains("is-open")) closeMemory();
  else if (learnConfig.previewMode) exitCinema();
});

console.log("✅ 全部交互已绑定");

// ?perf=1 时暴露手势规则层，供自动化用合成关键点验证新动作（不影响正常使用）
if (PERF_ON) window.__gestureTest = { classifyHand, updateGesture, clearRuleState, gesture, watchActionPulses, getWaveUntil: () => waveUntil, setWaveUntil: (v) => { waveUntil = v; }, pickWishIndex, WISHES };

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
  if (document.readyState === "complete") setTimeout(kick, 800);
  else window.addEventListener("load", () => setTimeout(kick, 800), { once: true });
}
