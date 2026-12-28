// ============================================================
// newyear.js — 跨年心愿夜（New Year's Eve Wish Lanterns）
// 与 app.js 解耦：只依赖 main.js（3D 场景）/ audio.js（音效）/ store.js（总线）。
// 弹层焦点管理通过 initNewYear({ pushDialog, popDialog }) 注入，保持单一弹层栈。
// 所有用户输入一律经 textContent / value 写入 DOM，绝不拼 innerHTML。
// ============================================================
import { setSceneMode3D, releaseWishLantern, releaseLanternBatch, launchFireworks, startShow } from "./main.js";
import { sfx } from "./audio.js";
import { bus } from "./store.js";

const HISTORY_KEY = "nye-wish-history-v1";
const AUTHOR_KEY = "nye-wish-author-v1";
const MAX_TEXT = 40;
const MAX_AUTHOR = 16;

const $ = (id) => document.getElementById(id);

let active = false;
let hooks = { pushDialog: null, popDialog: null };
let initialized = false;
let clockTimer = null;
let lastClockRender = "";
let showTimers = [];
let showRunning = false;
let pendingGiftLantern = null;
let overlayEl = null;
let lastTypedWish = "";
let preferredEntryMode = "tree";

let originals = null;
let introOriginals = null;

/* ---------------- 参数与工具 ---------------- */

function getUrlParams() {
  try { return new URLSearchParams(location.search); } catch (e) { return null; }
}

function cleanStr(v, max) {
  if (typeof v !== "string") return "";
  return v.replace(/\s+/g, " ").trim().slice(0, max);
}

function getUrlInitialMode() {
  const p = getUrlParams();
  if (!p) return null;
  const m = p.get("mode");
  if (m === "newyear" || m === "nye") return "newyear";
  if (m === "tree") return "tree";
  if (cleanStr(p.get("wish"), MAX_TEXT)) return "newyear";
  return null;
}

function toast(msg, dur = 2600) {
  bus.emit("ui:toast", { msg, dur });
}

function targetNewYearDate(now = new Date()) {
  const y = now.getFullYear();
  const jan1 = new Date(y, 0, 1, 0, 0, 0, 0);
  return now < jan1 ? jan1 : new Date(y + 1, 0, 1, 0, 0, 0, 0);
}

function pad2(n) { return String(Math.max(0, n)).padStart(2, "0"); }

/* ---------------- 历史记录（仅本地 localStorage） ---------------- */

function loadHistory() {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(arr)) return [];
    return arr.filter((x) => x && typeof x.t === "string" && x.t.trim()).slice(0, 30);
  } catch (e) { return []; }
}

function saveHistory(list) {
  try { localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, 30))); } catch (e) { /* 隐私模式忽略 */ }
}

function pushHistory(text, author) {
  const list = loadHistory();
  const item = { t: text, a: author, at: Date.now() };
  if (list.length && list[0].t === text && list[0].a === author) return;
  list.unshift(item);
  saveHistory(list);
  renderHistory();
}

function renderHistory() {
  const block = $("wish-history-block");
  const ul = $("wish-history");
  if (!block || !ul) return;
  const list = loadHistory();
  block.hidden = list.length === 0;
  ul.textContent = "";
  for (const item of list.slice(0, 8)) {
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "wish-history__item";
    const txt = document.createElement("span");
    txt.className = "wish-history__text";
    txt.textContent = item.a ? `${item.t}（${item.a}）` : item.t;
    const rel = document.createElement("span");
    rel.className = "wish-history__rel";
    rel.textContent = "再放一盏 ↗";
    btn.append(txt, rel);
    btn.addEventListener("click", () => releaseFromText(item.t, item.a, false));
    li.appendChild(btn);
    ul.appendChild(li);
  }
}

/* ---------------- 文案与 DOM 状态同步 ---------------- */

function snapshotOriginals() {
  if (originals) return;
  const kicker = document.querySelector(".kicker");
  const h1 = document.querySelector(".masthead h1");
  const tagline = document.querySelector(".tagline");
  const foot = $("dedication-foot");
  originals = {
    kickerHtml: kicker ? kicker.innerHTML : "",
    h1Html: h1 ? h1.innerHTML : "",
    tagline: tagline ? tagline.textContent : "",
    footHtml: foot ? foot.innerHTML : "",
    quick: ["btn-wish", "btn-firework", "btn-finale"].map((id) => {
      const b = $(id);
      return b ? { text: b.textContent, cls: b.className } : null;
    }),
  };
}

function applyNewYearChrome(on) {
  snapshotOriginals();
  const kicker = document.querySelector(".kicker");
  const h1 = document.querySelector(".masthead h1");
  const tagline = document.querySelector(".tagline");
  const foot = $("dedication-foot");
  const year = targetNewYearDate().getFullYear();
  if (on) {
    if (kicker) kicker.textContent = `New Year · ${year}`;
    if (h1) {
      h1.textContent = "A New Year ";
      const em = document.createElement("em");
      em.textContent = "Wish";
      h1.appendChild(em);
    }
    if (tagline) tagline.textContent = "放一盏心愿灯，点亮新一年的夜空";
    if (foot) foot.textContent = `Happy New Year · ${year}`;
    const wishB = $("btn-wish"), fwB = $("btn-firework"), finB = $("btn-finale");
    if (wishB) { wishB.textContent = "写心愿放灯"; wishB.className = "qa-btn qa-btn--primary"; }
    if (fwB) { fwB.textContent = "放烟花"; fwB.className = "qa-btn"; }
    if (finB) { finB.textContent = "预演跨年"; finB.className = "qa-btn"; }
  } else if (originals) {
    if (kicker) kicker.innerHTML = originals.kickerHtml;
    if (h1) h1.innerHTML = originals.h1Html;
    if (tagline) tagline.textContent = originals.tagline;
    if (foot) foot.innerHTML = originals.footHtml;
    ["btn-wish", "btn-firework", "btn-finale"].forEach((id, i) => {
      const b = $(id), o = originals.quick[i];
      if (b && o) { b.textContent = o.text; b.className = o.cls; }
    });
  }
}

function snapshotIntro() {
  if (introOriginals) return;
  const eyebrow = document.querySelector(".invite__eyebrow");
  const title = $("invite-title"), lead = $("invite-lead"), camLabel = $("start-camera-label"), sign = $("invite-sign");
  introOriginals = {
    eyebrowHtml: eyebrow ? eyebrow.innerHTML : "",
    titleHtml: title ? title.innerHTML : "",
    leadHtml: lead ? lead.innerHTML : "",
    camLabel: camLabel ? camLabel.textContent : "",
    signHtml: sign ? sign.innerHTML : "",
  };
}

/** 切换请帖文案（只在新年模式下调用；切回 tree 时原样恢复） */
export function applyIntroModeCopy(mode) {
  if (mode === "newyear") preferredEntryMode = "newyear";
  else if (mode === "tree") preferredEntryMode = "tree";
  snapshotIntro();
  const eyebrow = document.querySelector(".invite__eyebrow");
  const title = $("invite-title"), lead = $("invite-lead"), camLabel = $("start-camera-label"), sign = $("invite-sign");
  const isNy = mode === "newyear";
  const nyBtn = $("start-newyear");
  if (nyBtn) nyBtn.hidden = isNy;
  if (isNy) {
    const year = targetNewYearDate().getFullYear();
    if (eyebrow) eyebrow.textContent = `New Year Wishes · ${year}`;
    if (title) {
      title.textContent = "这是一盏";
      title.appendChild(document.createElement("br"));
      const em = document.createElement("em");
      em.textContent = "给你的跨年心愿灯";
      title.appendChild(em);
    }
    if (lead) {
      lead.textContent = "写下心愿，点亮暖光，";
      lead.appendChild(document.createElement("br"));
      lead.append(`让天灯带着祝福升上 ${year} 的夜空。`);
    }
    if (camLabel) camLabel.textContent = "签收心愿灯";
    if (sign) sign.textContent = `—— 把心愿寄给 ${year}`;
  } else if (introOriginals) {
    if (eyebrow) eyebrow.innerHTML = introOriginals.eyebrowHtml;
    if (title) title.innerHTML = introOriginals.titleHtml;
    if (lead) lead.innerHTML = introOriginals.leadHtml;
    if (camLabel) camLabel.textContent = introOriginals.camLabel;
    if (sign) sign.innerHTML = introOriginals.signHtml;
  }
}

function syncModeButtons() {
  const btn = $("scene-mode-btn"), icon = $("scene-mode-icon"), label = $("scene-mode-label");
  if (btn) {
    btn.setAttribute("aria-pressed", String(active));
    btn.setAttribute("aria-label", active ? "返回圣诞树场景" : "切换到跨年心愿夜");
  }
  if (icon) icon.textContent = active ? "🎄" : "🏮";
  if (label) label.textContent = active ? "圣诞树" : "跨年心愿夜";
  const hud = $("nye-hud");
  if (hud) hud.hidden = !active;
  document.getElementById("experience")?.classList.toggle("is-newyear", active);
}

function syncUrlMode() {
  try {
    const url = new URL(location.href);
    if (active) url.searchParams.set("mode", "newyear");
    else { url.searchParams.delete("mode"); url.searchParams.delete("wish"); }
    history.replaceState(null, "", url.toString());
  } catch (e) { /* file:// 或受限环境忽略 */ }
}

/* ---------------- 模式切换 ---------------- */

export function isNewYearMode() { return active; }

export function enterNewYearMode(opts = {}) {
  const wasActive = active;
  active = true;
  setSceneMode3D("newyear", { instantCamera: !!opts.instantCamera, keepCamera: !!opts.keepCamera });
  syncModeButtons();
  applyNewYearChrome(true);
  applyIntroModeCopy("newyear");
  updateClock(true);
  if (!opts.silentUrl) syncUrlMode();
  if (!wasActive && !opts.silentToast && opts.fromButton) {
    toast("已切换跨年心愿夜 · 点「写心愿放灯」写下新年心愿 ✦", 3600);
  }
}

export function exitNewYearMode(opts = {}) {
  const wasActive = active;
  active = false;
  closeWishDialog();
  clearShowTimers();
  setSceneMode3D("tree", { instantCamera: !!opts.instantCamera, keepCamera: !!opts.keepCamera });
  syncModeButtons();
  applyNewYearChrome(false);
  applyIntroModeCopy("tree");
  if (!opts.silentUrl) syncUrlMode();
  if (wasActive && opts.fromButton) toast("已回到圣诞树场景 🎄", 2200);
}

export function toggleSceneMode(fromButton = true) {
  if (active) exitNewYearMode({ fromButton });
  else enterNewYearMode({ fromButton });
}

export function getPreferredEntryMode() { return preferredEntryMode; }

/** 在 app.js 的 enterExperience 里、bootScene / playEntrance 之前调用：应用本场进入模式 */
export function applyEntryModeBeforeScene() {
  if (preferredEntryMode === "newyear") enterNewYearMode({ instantCamera: true, silentToast: true });
  else exitNewYearMode({ silentToast: true, instantCamera: true });
  return preferredEntryMode;
}

/* ---------------- 倒计时与跨年烟花大秀 ---------------- */

function updateClock(force = false) {
  if (!active) return;
  const daysEl = $("nye-days"), hmsEl = $("nye-hms"), labelEl = $("nye-target-label"), subEl = $("nye-sub");
  if (!daysEl || !hmsEl) return;
  const now = new Date();
  const target = targetNewYearDate(now);
  const diff = target.getTime() - now.getTime();
  const year = target.getFullYear();
  const totalSec = Math.max(0, Math.floor(diff / 1000));
  const days = Math.floor(totalSec / 86400);
  const hh = Math.floor((totalSec % 86400) / 3600);
  const mm = Math.floor((totalSec % 3600) / 60);
  const ss = totalSec % 60;
  const key = `${days}|${hh}|${mm}|${ss}|${year}`;
  if (!force && key === lastClockRender) return;
  lastClockRender = key;
  daysEl.textContent = pad2(days);
  hmsEl.textContent = `${pad2(hh)}:${pad2(mm)}:${pad2(ss)}`;
  if (labelEl) labelEl.textContent = `${year} NEW YEAR`;
  // 元旦后 6 小时内显示「新年快乐」暖签（距离下一轮元旦仍正常倒计时）
  const justArrived = now.getMonth() === 0 && now.getDate() === 1 && now.getHours() < 6;
  if (subEl) subEl.textContent = justArrived ? `${now.getFullYear()} 新年快乐 · 所愿皆成真` : `距 ${year} 年 1 月 1 日 · 写下心愿点亮孔明灯`;

  // 真实跨零点：页面开着跨过 00:00:00 时自动触发跨年大秀
  if (diff <= 0 && now.getMonth() === 0 && now.getDate() === 1 && now.getHours() === 0 && now.getMinutes() < 2) {
    triggerMidnightCelebration(year, false);
  }
}

function clearShowTimers() {
  for (const t of showTimers) clearTimeout(t);
  showTimers = [];
  showRunning = false;
  if (overlayEl) { overlayEl.remove(); overlayEl = null; }
}

function ensureCountdownOverlay() {
  if (overlayEl && document.contains(overlayEl)) return overlayEl;
  const el = document.createElement("div");
  el.className = "nye-countdown-overlay";
  el.setAttribute("aria-hidden", "true");
  const num = document.createElement("div");
  num.className = "nye-countdown-overlay__num";
  num.textContent = "10";
  el.appendChild(num);
  document.body.appendChild(el);
  overlayEl = el;
  return el;
}

function triggerMidnightCelebration(year, preview) {
  if (showRunning || !active) return;
  showRunning = true;
  const ov = ensureCountdownOverlay();
  const num = ov.querySelector(".nye-countdown-overlay__num");
  const hud = $("nye-hud");

  for (let s = 10; s >= 1; s--) {
    const t = setTimeout(() => {
      if (!overlayEl || overlayEl !== ov) return;
      num.textContent = String(s);
      num.classList.remove("is-pop");
      void num.offsetWidth;   // 重启动画
      num.classList.add("is-pop");
      if (s <= 5) sfx("click");
      ov.classList.add("is-visible");
    }, (10 - s) * 1000);
    showTimers.push(t);
  }

  const zeroMs = 10000;
  showTimers.push(setTimeout(() => {
    if (!active) return;
    ov.classList.add("is-bang");
    num.textContent = `${year} 新年快乐`;
    sfx("finale");
    sfx("firework");
    if (hud) {
      hud.classList.add("is-midnight");
      const sub = $("nye-sub");
      if (sub) sub.textContent = `${year} 新年快乐 · 万灯齐放，所愿皆成真`;
    }
    startShow();                  // 烟花 + 流星 + 天灯亮度高潮（newyear 下不会发射圣诞雪橇）
    launchFireworks(4);
    releaseLanternBatch(preview ? 24 : 36, 0.24, { front: true });
    toast(preview ? `🎆 跨年预演 · ${year} 万灯齐放，所愿皆成真！` : `🎆 ${year} 新年快乐！万灯齐放，所愿皆成真！`, 5600);
  }, zeroMs));
  showTimers.push(setTimeout(() => {
    for (const [ms, n] of [[1400, 4], [2800, 5], [4400, 4], [6200, 5], [8000, 4]]) {
      showTimers.push(setTimeout(() => { if (active) launchFireworks(n); }, ms));
    }
  }, zeroMs));
  showTimers.push(setTimeout(() => {
    if (overlayEl === ov) { ov.classList.remove("is-visible", "is-bang"); ov.classList.add("is-done"); }
    if (hud) hud.classList.remove("is-midnight");
  }, zeroMs + 4600));
  showTimers.push(setTimeout(() => {
    if (overlayEl === ov) { ov.remove(); overlayEl = null; }
    showRunning = false;
    showTimers = [];
  }, zeroMs + 6800));
}

/* ---------------- 心愿弹层 ---------------- */

export function isWishDialogOpen() {
  const d = $("wish-dialog");
  return !!(d && !d.hidden);
}

function syncWishPreview() {
  const input = $("wish-text"), authorInput = $("wish-author");
  const val = input ? input.value.slice(0, MAX_TEXT) : "";
  const author = authorInput ? authorInput.value.trim().slice(0, MAX_AUTHOR) : "";
  const preview = $("wish-preview-text"), seal = $("wish-preview-seal"), count = $("wish-count");
  if (preview) {
    preview.textContent = val.trim() || "平安喜乐";
    const n = val.trim().length;
    preview.style.fontSize = n > 24 ? "12.5px" : n > 14 ? "14px" : n > 7 ? "16px" : "18px";
  }
  if (seal) seal.textContent = author ? author.slice(0, 2) : "福";
  if (count) count.textContent = `${val.length}/${MAX_TEXT}`;
}

export function openWishDialog(prefill) {
  if (!active) return;
  const d = $("wish-dialog"), input = $("wish-text"), authorInput = $("wish-author");
  if (!d || !input) return;
  if (prefill !== undefined) input.value = String(prefill).slice(0, MAX_TEXT);
  else if (lastTypedWish) input.value = lastTypedWish;
  if (authorInput && !authorInput.value) {
    try { authorInput.value = localStorage.getItem(AUTHOR_KEY) || ""; } catch (e) { /* 忽略 */ }
  }
  d.hidden = false;
  d.classList.add("is-open");
  if (hooks.pushDialog) hooks.pushDialog(d, { initialFocus: input });
  syncWishPreview();
  setTimeout(() => { if (!d.hidden && input) input.focus(); }, 60);
  sfx("open");
}

export function closeWishDialog() {
  const d = $("wish-dialog"), input = $("wish-text");
  if (!d || d.hidden) return;
  if (input) lastTypedWish = input.value;
  d.classList.remove("is-open");
  d.hidden = true;
  if (hooks.popDialog) hooks.popDialog(d);
}

function releaseFromText(text, author, closeDialog) {
  const t = cleanStr(text, MAX_TEXT);
  const a = cleanStr(author, MAX_AUTHOR);
  if (!t) {
    toast("先写一句心愿，再点亮这盏灯 ✦", 2400);
    const input = $("wish-text");
    if (input) input.focus();
    return false;
  }
  const res = releaseWishLantern(t, a, { front: true, scale: 1.5, ahead: 12.5 });
  if (!res) {
    toast("场景还在准备中，稍等一下再放灯", 2200);
    return false;
  }
  pushHistory(t, a);
  try { localStorage.setItem(AUTHOR_KEY, a); } catch (e) { /* 忽略 */ }
  sfx("wish");
  if (closeDialog) closeWishDialog();
  toast(`🏮 心愿灯已点亮升空 ·「${t.slice(0, 18)}${t.length > 18 ? "…" : ""}」`, 3200);
  const timer = setTimeout(() => { if (active) launchFireworks(1); }, 1300);
  showTimers.push(timer);
  return true;
}

function buildWishShareUrl() {
  const input = $("wish-text"), authorInput = $("wish-author");
  const text = cleanStr(input ? input.value : "", MAX_TEXT);
  if (!text) return null;
  const author = cleanStr(authorInput ? authorInput.value : "", MAX_AUTHOR);
  const nameEl = $("dedication-name");
  const to = cleanStr(nameEl ? nameEl.textContent : "亲爱的你", 24) || "亲爱的你";
  const url = new URL(location.href);
  url.search = "";
  url.searchParams.set("mode", "newyear");
  url.searchParams.set("to", to);
  url.searchParams.set("wish", text);
  if (author) url.searchParams.set("from", author);
  return url.toString();
}

async function copyWishLink() {
  const link = buildWishShareUrl();
  if (!link) {
    toast("先写一句心愿，再复制专属链接 ✦", 2400);
    const input = $("wish-text");
    if (input) input.focus();
    return;
  }
  let ok = false;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(link);
      ok = true;
    }
  } catch (e) { ok = false; }
  if (!ok) {
    const ta = document.createElement("textarea");
    ta.value = link;
    ta.style.cssText = "position:fixed;opacity:0;left:-9999px";
    document.body.appendChild(ta);
    ta.select();
    try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
    ta.remove();
  }
  toast(ok ? "心愿灯链接已复制 · 发给 TA 就能收到这盏灯" : "复制失败，可手动复制地址栏链接", 3200);
}

/* ---------------- 入场揭示完成后的新年暖场 ---------------- */

export function handleNewYearRevealDone() {
  if (!active) return;
  setSceneMode3D("newyear", { instantCamera: true });
  setTimeout(() => {
    if (!active) return;
    toast("跨年心愿夜 · 点右下角「写心愿放灯」让心愿升上夜空 ✦", 4400);
    releaseLanternBatch(9, 0.5, { front: true });
    startShow();
  }, 650);

  if (pendingGiftLantern) {
    const g = pendingGiftLantern;
    pendingGiftLantern = null;
    setTimeout(() => {
      if (!active) return;
      releaseWishLantern(g.text, g.author, { front: true, scale: 1.85, ahead: 10.5, side: 0 });
      sfx("wish");
      setTimeout(() => { if (active) launchFireworks(2); }, 1600);
      toast(`🏮 有人为你放了一盏灯：「${g.text}」`, 6000);
    }, 1700);
  }
}

/* ---------------- 初始化 ---------------- */

export function initNewYear(options = {}) {
  hooks = Object.assign(hooks, options);
  if (initialized) return;
  initialized = true;
  snapshotOriginals();

  // URL 直达心愿夜：预填请帖文案与礼物灯
  const p = getUrlParams();
  if (getUrlInitialMode() === "newyear") {
    active = true;
    applyIntroModeCopy("newyear");
    const qw = cleanStr(p && p.get("wish"), MAX_TEXT);
    const qa = cleanStr(p && p.get("from"), MAX_AUTHOR);
    if (qw) pendingGiftLantern = { text: qw, author: qa };
    // 标记进入场景时使用心愿夜（sceneMode 在 bootScene 内自动应用）
    setSceneMode3D("newyear", { instantCamera: true, keepCamera: true });
  }

  // 请帖里「今年跨年 · 去放心愿灯」按钮：直达跨年心愿夜（走 app.js 注入的原演示入场流程）
  const startNyBtn = $("start-newyear");
  if (startNyBtn) {
    startNyBtn.addEventListener("click", () => {
      sfx("click");
      preferredEntryMode = "newyear";
      applyIntroModeCopy("newyear");
      if (hooks.startDemo) hooks.startDemo("newyear");
    });
  }

  const modeBtn = $("scene-mode-btn");
  if (modeBtn) modeBtn.addEventListener("click", () => { sfx("click"); toggleSceneMode(true); });

  // 弹层事件
  const closeBtn = $("wish-close"), scrim = $("wish-dialog-scrim"), input = $("wish-text"), authorInput = $("wish-author");
  if (closeBtn) closeBtn.addEventListener("click", closeWishDialog);
  if (scrim) scrim.addEventListener("click", closeWishDialog);
  if (input) input.addEventListener("input", syncWishPreview);
  if (authorInput) authorInput.addEventListener("input", syncWishPreview);
  document.querySelectorAll(".wish-chip[data-wish]").forEach((chip) => {
    chip.addEventListener("click", () => {
      if (input) input.value = chip.dataset.wish || "";
      syncWishPreview();
      sfx("click");
    });
  });
  const relBtn = $("wish-release");
  if (relBtn) relBtn.addEventListener("click", () => {
    releaseFromText(input ? input.value : "", authorInput ? authorInput.value : "", true);
  });
  if (input) input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      releaseFromText(input.value, authorInput ? authorInput.value : "", true);
    }
  });
  const shareBtn = $("wish-share");
  if (shareBtn) shareBtn.addEventListener("click", copyWishLink);
  const clearHistBtn = $("wish-history-clear");
  if (clearHistBtn) clearHistBtn.addEventListener("click", () => {
    saveHistory([]);
    renderHistory();
    toast("已清空本机心愿记录", 1800);
  });
  renderHistory();

  // 快捷操作接管（app.js 中对应监听器在心愿夜下让位）
  const bw = $("btn-wish"), bf = $("btn-firework"), bfin = $("btn-finale");
  if (bw) bw.addEventListener("click", () => { if (active) { openWishDialog(); } });
  if (bf) bf.addEventListener("click", () => {
    if (!active) return;
    sfx("click"); launchFireworks(5); toast("🎆 跨年烟花已点亮夜空", 1800);
  });
  if (bfin) bfin.addEventListener("click", () => {
    if (!active || showRunning) return;
    sfx("ok");
    const y = targetNewYearDate().getFullYear();
    triggerMidnightCelebration(y, true);
  });

  // 背景时钟（轻量、只在文案变化时改 DOM）
  updateClock(true);
  clockTimer = setInterval(updateClock, 300);
  window.addEventListener("pagehide", () => { if (clockTimer) clearInterval(clockTimer); });

  syncModeButtons();
  if (!active) applyNewYearChrome(false);

  // 自动化测试 / 调试接口
  window.__nye = {
    isActive: () => active,
    enter: () => enterNewYearMode(),
    exit: () => exitNewYearMode(),
    openWishDialog,
    closeWishDialog,
    releaseWish: (t, a) => releaseFromText(t, a, false),
    previewCountdown: () => { if (!showRunning && active) triggerMidnightCelebration(targetNewYearDate().getFullYear(), true); },
    targetYear: () => targetNewYearDate().getFullYear(),
    historyCount: () => loadHistory().length,
  };
}
