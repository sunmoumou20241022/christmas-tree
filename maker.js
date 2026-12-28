/* ============================================================
   maker.js — 圣诞礼物制作器（零依赖，原生脚本）
   读取 URL 参数 / 本地草稿 → 实时预览 → 生成主站请帖链接。
   所有用户输入只通过 textContent / value 写入，不拼 innerHTML。
   ============================================================ */

const STORAGE_KEY = "xmas-maker";
const DEFAULT_THEME = "gold";
const DEFAULT_TO = "亲爱的你";
const DEFAULT_FROM = "你的圣诞老人";
const LIMITS = { to: 24, from: 24, msg: 80 };

/* 四套主题：色值取自 main.js 的 THEMES（ramp / bg / sky.glow / snow），
   accent 与 card 是在同一色系上为请帖卡片推导的纸面与文字色。 */
const THEMES = {
  gold: {
    name: "鎏金",
    bg: "#030a10",
    glow: "#ff9a4a",
    snow: "#fff2e0",
    ramp: ["#2f6fa8", "#8cc9ea", "#ffe6c8", "#ffd3a4", "#ffb98c"],
    accent: ["#f9ebcc", "#e7c486", "#bb8c4c"],
    card: ["rgba(20, 30, 38, 0.95)", "rgba(11, 18, 26, 0.97)", "rgba(7, 12, 18, 0.98)"],
  },
  midnight: {
    name: "星夜",
    bg: "#04070f",
    glow: "#5f8cff",
    snow: "#eef4ff",
    ramp: ["#1b3b8a", "#4f7fd6", "#c9dcff", "#dfe9ff", "#ffffff"],
    accent: ["#eef3ff", "#b9d0ff", "#6f97e8"],
    card: ["rgba(16, 26, 52, 0.95)", "rgba(9, 15, 34, 0.97)", "rgba(5, 9, 22, 0.98)"],
  },
  classic: {
    name: "经典",
    bg: "#050b07",
    glow: "#ffa850",
    snow: "#ffffff",
    ramp: ["#0f5132", "#2e8b57", "#f6f1e0", "#ffd9a0", "#ffb347"],
    accent: ["#fff3d6", "#ffd98c", "#e8a24a"],
    card: ["rgba(15, 30, 20, 0.95)", "rgba(8, 19, 13, 0.97)", "rgba(4, 10, 7, 0.98)"],
  },
  rose: {
    name: "樱粉",
    bg: "#0d0710",
    glow: "#ff7fa8",
    snow: "#fff0f4",
    ramp: ["#6a4a7a", "#c79ad6", "#ffe4ee", "#ffc2d4", "#ffa6c0"],
    accent: ["#fff0f5", "#ffc2d4", "#d98aa6"],
    card: ["rgba(38, 20, 42, 0.95)", "rgba(24, 11, 29, 0.97)", "rgba(14, 6, 19, 0.98)"],
  },
};
const THEME_KEYS = Object.keys(THEMES);

const $ = (id) => document.getElementById(id);
const els = {
  form: $("m-form"),
  to: $("m-to"),
  from: $("m-from"),
  msg: $("m-msg"),
  msgCount: $("m-msg-count"),
  themeInputs: Array.from(document.querySelectorAll('input[name="theme"]')),
  modeInputs: Array.from(document.querySelectorAll('input[name="mode"]')),
  copy: $("m-copy"),
  copyLabel: $("m-copy-label"),
  copyStatus: $("m-copy-status"),
  open: $("m-open"),
  reset: $("m-reset"),
  url: $("m-url"),
  qr: $("m-qr"),
  qrDownload: $("m-qr-download"),
  qrStatus: $("m-qr-status"),
  card: $("preview-card"),
  pvEyebrow: $("pv-eyebrow"),
  pvTitle: $("pv-title"),
  pvLead: $("pv-lead"),
  pvTo: $("pv-to"),
  pvMsg: $("pv-msg"),
  pvFrom: $("pv-from"),
};

/* ---------------- 工具函数 ---------------- */

function hexToRgb(hex) {
  const h = String(hex).replace("#", "");
  const full = h.length === 3 ? h.split("").map((c) => c + c).join("") : h;
  const n = parseInt(full, 16);
  if (!Number.isFinite(n)) return [255, 255, 255];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** 单行字段：折叠换行/制表符，按上限截断（超长输入兜底） */
function cleanLine(value, max) {
  return String(value == null ? "" : value)
    .replace(/[\r\n\t]+/g, " ")
    .slice(0, max);
}

/** 多行字段：统一换行符并截断，保留内部换行 */
function cleanMsg(value, max) {
  return String(value == null ? "" : value)
    .replace(/\r\n?/g, "\n")
    .slice(0, max);
}

function normalizeTheme(value) {
  return Object.prototype.hasOwnProperty.call(THEMES, value) ? value : DEFAULT_THEME;
}

/* ---------------- 初始状态：URL 参数 > 本地草稿 > 默认值 ---------------- */

function readDraft() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    return data && typeof data === "object" ? data : null;
  } catch (e) {
    return null;
  }
}

function readInitialState() {
  const params = new URLSearchParams(location.search);
  const draft = readDraft() || {};

  const pick = (key, clean) => {
    if (params.has(key)) return clean(params.get(key));
    if (typeof draft[key] === "string") return clean(draft[key]);
    return "";
  };

  let theme = DEFAULT_THEME;
  if (params.has("theme") && Object.prototype.hasOwnProperty.call(THEMES, params.get("theme"))) {
    theme = params.get("theme");
  } else if (typeof draft.theme === "string" && Object.prototype.hasOwnProperty.call(THEMES, draft.theme)) {
    theme = draft.theme;
  }

  let mode = "tree";
  if (params.get("mode") === "newyear") mode = "newyear";
  else if (!params.has("mode") && draft.mode === "newyear") mode = "newyear";

  return {
    to: pick("to", (v) => cleanLine(v, LIMITS.to)),
    from: pick("from", (v) => cleanLine(v, LIMITS.from)),
    msg: pick("msg", (v) => cleanMsg(v, LIMITS.msg)),
    theme: normalizeTheme(theme),
    mode,
  };
}

const state = readInitialState();

/* ---------------- 草稿（防抖 200ms） ---------------- */

let saveTimer = 0;

function saveDraft() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ to: state.to, from: state.from, msg: state.msg, theme: state.theme, mode: state.mode })
      );
    } catch (e) {
      /* 隐私模式 / 配额不足：草稿只是锦上添花，忽略 */
    }
  }, 200);
}

function clearDraft() {
  clearTimeout(saveTimer);
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch (e) {
    /* 忽略 */
  }
}

/* ---------------- 链接生成 ---------------- */

/** 生成主站请帖链接：相对当前页面所在目录定位 index.html，兼容子路径部署 */
function buildUrl() {
  const base = location.origin + location.pathname.replace(/[^/]*$/, "") + "index.html";
  const url = new URL(base);
  url.searchParams.set("theme", state.theme);
  if (state.mode === "newyear") url.searchParams.set("mode", "newyear");
  const to = state.to.trim();
  const from = state.from.trim();
  const msg = state.msg.trim();
  if (to) url.searchParams.set("to", to);
  if (from) url.searchParams.set("from", from);
  if (msg) url.searchParams.set("msg", msg);
  return url.toString();
}

/* ---------------- 二维码（qrcode-generator，经典脚本全局 qrcode） ---------------- */

const QR_QUIET = 4;            // 静区：4 个模块（QR 规范要求）
const QR_DARK = "#0b1a12";     // 深松绿黑，保证与米白底高对比
const QR_LIGHT = "#fffaf0";
const QR_SVG_NS = "http://www.w3.org/2000/svg";
const QR_DEBOUNCE = 110;

const qrState = { text: "", ok: false, qr: null };
let qrTimer = 0;
let qrStatusTimer = 0;

/** 把二维码矩阵按行合并为连续色块路径，减少节点数与路径长度 */
function qrPathData(qr, quiet) {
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

function buildQrSvg(qr) {
  const total = qr.getModuleCount() + QR_QUIET * 2;
  const svg = document.createElementNS(QR_SVG_NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${total} ${total}`);
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  svg.setAttribute("shape-rendering", "crispEdges");
  svg.setAttribute("class", "qr-svg");
  const bg = document.createElementNS(QR_SVG_NS, "rect");
  bg.setAttribute("width", String(total));
  bg.setAttribute("height", String(total));
  bg.setAttribute("fill", QR_LIGHT);
  const path = document.createElementNS(QR_SVG_NS, "path");
  path.setAttribute("fill", QR_DARK);
  path.setAttribute("d", qrPathData(qr, QR_QUIET));
  svg.append(bg, path);
  return svg;
}

function showQrError(message) {
  qrState.ok = false;
  qrState.qr = null;
  qrState.text = "";
  els.qr.classList.add("is-error");
  const p = document.createElement("p");
  p.className = "qr-card__fallback";
  p.textContent = message;
  els.qr.replaceChildren(p);
  if (els.qrDownload) els.qrDownload.disabled = true;
}

function setQrStatus(message, isError) {
  if (!els.qrStatus) return;
  clearTimeout(qrStatusTimer);
  els.qrStatus.textContent = message;
  els.qrStatus.classList.toggle("is-err", !!isError);
  if (message) {
    qrStatusTimer = setTimeout(() => {
      els.qrStatus.textContent = "";
      els.qrStatus.classList.remove("is-err");
    }, 2400);
  }
}

/** 同步渲染二维码：任何异常都退化为可读提示，不向外抛错 */
function renderQr(url) {
  const text = String(url == null ? "" : url);
  const lib = window.qrcode;
  if (typeof lib !== "function") {
    showQrError("二维码生成失败，可直接复制上方链接");
    return false;
  }
  try {
    const qr = lib(0, "M");   // 0 = 自动选择最小版本，纠错等级 M
    qr.addData(text);
    qr.make();
    qrState.qr = qr;
    qrState.ok = true;
    qrState.text = text;
    els.qr.classList.remove("is-error");
    els.qr.replaceChildren(buildQrSvg(qr));
    if (els.qrDownload) els.qrDownload.disabled = false;
    return true;
  } catch (e) {
    showQrError("二维码生成失败，可直接复制上方链接");
    return false;
  }
}

/** 链接变化后的防抖更新（表单输入、主题切换、重置都会经过 render） */
function scheduleQr(url) {
  clearTimeout(qrTimer);
  qrTimer = setTimeout(() => {
    qrTimer = 0;
    renderQr(url);
  }, QR_DEBOUNCE);
}

/** 立即执行待处理的二维码更新（下载前调用，保证矩阵与链接一致） */
function flushQr() {
  if (qrTimer) {
    clearTimeout(qrTimer);
    qrTimer = 0;
    renderQr(buildUrl());
  }
}

/** 把当前二维码画到离屏 canvas 并导出 PNG（≥512px，含 4 模块静区） */
function downloadQrPng() {
  flushQr();
  const url = buildUrl();
  if (!qrState.ok || qrState.text !== url) renderQr(url);
  const qr = qrState.qr;
  if (!qr) {
    setQrStatus("二维码还没准备好，请稍后再试", true);
    return;
  }
  try {
    const n = qr.getModuleCount();
    const total = n + QR_QUIET * 2;
    const scale = Math.max(8, Math.ceil(512 / total));
    const size = total * scale;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("canvas 2d context unavailable");
    ctx.fillStyle = QR_LIGHT;
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = QR_DARK;
    for (let r = 0; r < n; r++) {
      let c = 0;
      while (c < n) {
        if (!qr.isDark(r, c)) { c += 1; continue; }
        const start = c;
        while (c < n && qr.isDark(r, c)) c += 1;
        ctx.fillRect((start + QR_QUIET) * scale, (r + QR_QUIET) * scale, (c - start) * scale, scale);
      }
    }
    const dataUrl = canvas.toDataURL("image/png");
    const a = document.createElement("a");
    a.href = dataUrl;
    a.download = "xmas-qr.png";
    a.rel = "noopener";
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setQrStatus("二维码已保存为 xmas-qr.png", false);
  } catch (e) {
    setQrStatus("二维码图片导出失败，可长按或截图保存", true);
  }
}

/* ---------------- 渲染 ---------------- */

function applyTheme(key) {
  const t = THEMES[normalizeTheme(key)];
  const [gr, gg, gb] = hexToRgb(t.glow);
  const [sr, sg, sb] = hexToRgb(t.snow);
  const glowRgb = `${gr}, ${gg}, ${gb}`;
  const snowRgb = `${sr}, ${sg}, ${sb}`;

  // 整页的环境光晕跟随所选主题
  const root = document.documentElement.style;
  root.setProperty("--theme-bg", t.bg);
  root.setProperty("--theme-glow", t.glow);
  root.setProperty("--theme-glow-rgb", glowRgb);
  root.setProperty("--theme-snow-rgb", snowRgb);
  document.documentElement.dataset.theme = normalizeTheme(key);

  // 请帖预览卡片的全部配色
  const card = els.card.style;
  card.setProperty("--bg", t.bg);
  card.setProperty("--glow", t.glow);
  card.setProperty("--glow-rgb", glowRgb);
  card.setProperty("--snow-rgb", snowRgb);
  card.setProperty("--accent-1", t.accent[0]);
  card.setProperty("--accent-2", t.accent[1]);
  card.setProperty("--accent-3", t.accent[2]);
  card.setProperty("--card-1", t.card[0]);
  card.setProperty("--card-2", t.card[1]);
  card.setProperty("--card-3", t.card[2]);
  t.ramp.forEach((c, i) => card.setProperty(`--ramp-${i + 1}`, c));
  els.card.dataset.theme = normalizeTheme(key);
}

function syncThemeInputs() {
  for (const input of els.themeInputs) {
    input.checked = input.value === state.theme;
  }
}

/** 让「一句话」随内容长高（上限交给 CSS max-height），避免载入长寄语时只露出两行 */
function autoGrowMsg() {
  const el = els.msg;
  el.style.height = "auto";
  const next = Math.min(Math.max(el.scrollHeight + 2, 78), 220);
  el.style.height = `${next}px`;
}

function syncModeInputs() {
  for (const input of els.modeInputs) input.checked = input.value === state.mode;
  els.msg.placeholder = state.mode === "newyear" ? "2027 平安喜乐，万事胜意" : "今晚的雪，是为你下的";
}

function render() {
  const isNy = state.mode === "newyear";
  const to = state.to.trim() || DEFAULT_TO;
  const from = state.from.trim() || (isNy ? "把心愿寄给你的人" : DEFAULT_FROM);
  const msg = state.msg.trim();
  const year = new Date().getFullYear();

  // 只用 textContent 写入用户输入，杜绝 HTML 注入
  els.pvTo.textContent = `致 ${to}`;
  els.pvFrom.textContent = from;
  if (els.pvEyebrow) els.pvEyebrow.textContent = isNy ? `New Year Wishes · ${year}` : `Christmas Gift · ${year}`;
  if (els.pvTitle) {
    els.pvTitle.textContent = "";
    const s = document.createElement("span");
    s.textContent = isNy ? "这是一盏" : "这是一份";
    const em = document.createElement("em");
    em.textContent = isNy ? "给你的跨年心愿灯" : "给你的圣诞礼物";
    els.pvTitle.append(s, em);
  }
  if (els.pvLead) {
    els.pvLead.textContent = "";
    els.pvLead.append(isNy ? "写下心愿，点亮暖光，" : "星光、回忆，和一整棵会发光的树，");
    els.pvLead.appendChild(document.createElement("br"));
    els.pvLead.append(isNy ? `让天灯带着祝福升上 ${year} 的夜空。` : "都已经装进去了。请签收。");
  }
  els.pvMsg.hidden = !msg;
  els.pvMsg.textContent = msg;
  els.msgCount.textContent = `${state.msg.length}/${LIMITS.msg}`;
  autoGrowMsg();

  applyTheme(state.theme);
  syncThemeInputs();
  syncModeInputs();

  const url = buildUrl();
  els.url.value = url;
  els.open.href = url;
  scheduleQr(url);
}

/* ---------------- 复制（Clipboard API + execCommand 兜底） ---------------- */

async function copyText(text) {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (e) {
    /* 权限被拒或非安全上下文：走下面的兜底 */
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.setAttribute("aria-hidden", "true");
    ta.style.cssText = "position:fixed;top:0;left:-9999px;width:1px;height:1px;opacity:0;";
    document.body.appendChild(ta);
    const prevFocus = document.activeElement;
    ta.focus();
    ta.select();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand("copy");
    ta.remove();
    if (prevFocus && typeof prevFocus.focus === "function") prevFocus.focus();
    return ok;
  } catch (e) {
    return false;
  }
}

let copyTimer = 0;

function setCopyFeedback(kind, label, message) {
  clearTimeout(copyTimer);
  els.copy.classList.toggle("is-ok", kind === "ok");
  els.copy.classList.toggle("is-err", kind === "err");
  els.copyLabel.textContent = label;
  els.copyStatus.textContent = message;
  els.copyStatus.classList.toggle("is-ok", kind === "ok");
  els.copyStatus.classList.toggle("is-err", kind === "err");
  copyTimer = setTimeout(() => {
    els.copy.classList.remove("is-ok", "is-err");
    els.copyLabel.textContent = "复制分享链接";
    els.copyStatus.textContent = "";
    els.copyStatus.classList.remove("is-ok", "is-err");
  }, 2200);
}

async function handleCopy() {
  const url = buildUrl();
  const ok = await copyText(url);
  if (ok) {
    setCopyFeedback("ok", "已复制 ✓", "链接已复制，去发给 TA 吧");
  } else {
    setCopyFeedback("err", "复制失败", "没能自动复制，请点上面的链接框全选后手动复制（Ctrl / ⌘ + C）");
    try {
      els.url.focus();
      els.url.select();
    } catch (e) {
      /* 忽略 */
    }
  }
}

/* ---------------- 事件绑定 ---------------- */

els.to.addEventListener("input", () => {
  state.to = cleanLine(els.to.value, LIMITS.to);
  if (els.to.value !== state.to) els.to.value = state.to;
  render();
  saveDraft();
});

els.from.addEventListener("input", () => {
  state.from = cleanLine(els.from.value, LIMITS.from);
  if (els.from.value !== state.from) els.from.value = state.from;
  render();
  saveDraft();
});

els.msg.addEventListener("input", () => {
  state.msg = cleanMsg(els.msg.value, LIMITS.msg);
  if (els.msg.value !== state.msg) els.msg.value = state.msg;
  render();
  saveDraft();
});

for (const input of els.themeInputs) {
  input.addEventListener("change", () => {
    if (!input.checked) return;
    state.theme = normalizeTheme(input.value);
    render();
    saveDraft();
  });
}

for (const input of els.modeInputs) {
  input.addEventListener("change", () => {
    if (!input.checked) return;
    state.mode = input.value === "newyear" ? "newyear" : "tree";
    render();
    saveDraft();
  });
}

els.copy.addEventListener("click", handleCopy);

if (els.qrDownload) els.qrDownload.addEventListener("click", downloadQrPng);

els.reset.addEventListener("click", () => {
  state.to = "";
  state.from = "";
  state.msg = "";
  state.theme = DEFAULT_THEME;
  state.mode = "tree";
  els.to.value = "";
  els.from.value = "";
  els.msg.value = "";
  clearDraft();
  // 顺手清掉地址栏里的旧参数，避免刷新后又被 URL 参数带回来
  try {
    history.replaceState(null, "", location.pathname);
  } catch (e) {
    /* 忽略 */
  }
  render();
  setCopyFeedback("", "复制分享链接", "已重置为默认内容");
  els.copy.classList.remove("is-ok", "is-err");
  try {
    els.to.focus({ preventScroll: false });
  } catch (e) {
    /* 忽略 */
  }
});

els.form.addEventListener("submit", (event) => {
  event.preventDefault();
  handleCopy();
});

// 点进链接框即全选，方便手动复制
els.url.addEventListener("focus", () => {
  try {
    els.url.select();
  } catch (e) {
    /* 忽略 */
  }
});

/* ---------------- 启动 ---------------- */

function fillYear() {
  const year = String(new Date().getFullYear());
  document.querySelectorAll("[data-year]").forEach((el) => {
    el.textContent = year;
  });
}

function init() {
  fillYear();
  els.to.value = state.to;
  els.from.value = state.from;
  els.msg.value = state.msg;
  render();
  // 首屏立即出码，不让首访者等防抖
  clearTimeout(qrTimer);
  qrTimer = 0;
  renderQr(buildUrl());
}

init();

// 供调试与自动化测试读取（不影响页面行为）
window.__maker = { state, buildUrl, THEMES, renderQr, flushQr, downloadQrPng };
Object.defineProperty(window.__maker, "qrText", {
  get: () => qrState.text,
  enumerable: true,
});
