// ============================================================
// audio.js — 合成音效（不引入任何音频文件）
// 环境底噪 + 随机风铃 + 交互提示音，全部用 WebAudio 现场合成。
// 浏览器要求首次发声必须在用户手势之后，所以 AudioContext 延迟到
// 进入场景（点击「开启摄像头」/「无摄像头漫游」）时才创建。
// ============================================================

let ctx = null;
let master = null;
let ambient = null;
let chimeTimer = 0;
let muted = false;
try { muted = localStorage.getItem("xmas-sound-muted") === "1"; } catch (e) { /* 忽略 */ }

const PENTA = [587.33, 659.25, 739.99, 880, 987.77, 1174.66];   // D 大调五声，避开半音

function ensureCtx() {
  if (ctx) return ctx;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  try { ctx = new AC(); } catch (e) { return null; }
  master = ctx.createGain();
  master.gain.value = muted ? 0 : 1;
  master.connect(ctx.destination);
  return ctx;
}

/** 一声钟音：基频 + 两个泛音，指数衰减 */
function bell(freq, when = 0, gain = 0.05) {
  const c = ensureCtx();
  if (!c) return;
  const t = c.currentTime + when;
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 2.4);
  g.connect(master);
  for (const [mult, gg] of [[1, 1], [2.01, 0.26], [3.02, 0.1]]) {
    const o = c.createOscillator();
    o.type = "sine";
    o.frequency.value = freq * mult;
    const og = c.createGain();
    og.gain.value = gg;
    o.connect(og); og.connect(g);
    o.start(t); o.stop(t + 2.5);
  }
}

function scheduleChime() {
  clearTimeout(chimeTimer);
  const wait = 6500 + Math.random() * 8000;
  chimeTimer = setTimeout(() => {
    if (!muted && document.visibilityState === "visible" && ctx && ctx.state === "running") {
      bell(PENTA[Math.floor(Math.random() * PENTA.length)], 0, 0.028);
      if (Math.random() < 0.45) bell(PENTA[Math.floor(Math.random() * PENTA.length)] * 0.5, 0.35, 0.02);
    }
    scheduleChime();
  }, wait);
}

/** 进入场景时调用：铺一层很轻的底噪 + 随机风铃 */
export function startAmbient() {
  const c = ensureCtx();
  if (!c) return;
  if (c.state === "suspended") c.resume();
  if (ambient) return;
  const t = c.currentTime;

  const pad = c.createGain();
  pad.gain.value = 0.0001;
  pad.gain.linearRampToValueAtTime(0.05, t + 4);
  const lp = c.createBiquadFilter();
  lp.type = "lowpass"; lp.frequency.value = 480; lp.Q.value = 0.5;
  pad.connect(lp); lp.connect(master);

  for (const [f, g] of [[73.42, 0.55], [110, 0.34], [185, 0.16]]) {
    const o = c.createOscillator();
    o.type = "sine"; o.frequency.value = f;
    const og = c.createGain(); og.gain.value = g;
    o.connect(og); og.connect(pad); o.start(t);
  }
  // 缓慢呼吸，避免底噪变成一条死线
  const lfo = c.createOscillator(); lfo.frequency.value = 0.055;
  const lfoGain = c.createGain(); lfoGain.gain.value = 0.016;
  lfo.connect(lfoGain); lfoGain.connect(pad.gain); lfo.start(t);

  ambient = { pad };
  scheduleChime();
}

/** 交互提示音 */
export function sfx(kind) {
  if (!ctx || muted) return;
  if (kind === "open") { bell(880, 0, 0.05); bell(1174.66, 0.09, 0.035); }
  else if (kind === "close") bell(659.25, 0, 0.03);
  else if (kind === "ok") { bell(739.99, 0, 0.05); bell(880, 0.1, 0.045); bell(1108.73, 0.2, 0.04); }
  else if (kind === "click") bell(1318.5, 0, 0.018);
}

export function isMuted() { return muted; }

export function setMuted(v) {
  muted = !!v;
  try { localStorage.setItem("xmas-sound-muted", muted ? "1" : "0"); } catch (e) { /* 忽略 */ }
  if (master && ctx) master.gain.setTargetAtTime(muted ? 0 : 1, ctx.currentTime, 0.04);
  if (!muted) { const c = ensureCtx(); if (c && c.state === "suspended") c.resume(); }
}
