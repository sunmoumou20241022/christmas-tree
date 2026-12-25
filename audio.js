// ============================================================
// audio.js — 合成音效 + 轻音乐盒氛围（不引入任何音频文件）
// 三层结构（全部 WebAudio 现场合成）：
//   1) 低音铺底：Fmaj7 ↔ Cmaj7 柔和和弦垫（正弦/三角 + 低通 + 极慢 LFO）
//   2) 音乐盒旋律：三角波 + 少量金属泛音，3/4 拍 76 BPM，16 小节固定旋律，
//      快速 attack + 指数衰减 + 轻微左右声像 + 延迟回声，用 AudioContext 时钟排程
//   3) 点缀：极偶尔的高音铃音（bell）与极轻的雪橇铃噪
// 浏览器要求首次发声必须在用户手势之后，所以 AudioContext 延迟到
// 进入场景（点击「开启摄像头」/「无摄像头漫游」）时才创建。
// 所有导出函数在无 AudioContext / 无 window 的环境下都安全 no-op。
// ============================================================

let ctx = null;
let master = null;
let ambient = null;
let chimeTimer = 0;
let muted = false;
try { muted = localStorage.getItem("xmas-sound-muted") === "1"; } catch (e) { /* 忽略 */ }

const PENTA = [587.33, 659.25, 739.99, 880, 987.77, 1174.66];   // 原有 D 大调五声（保留常量以兼容）
const SPARKLE = [1046.5, 1174.66, 1396.91, 1567.98, 1760, 2093]; // F 大调五声高音区，点缀用，与两层和弦都协和

const BPM = 76;
const BEATS_PER_BAR = 3;
const LOOKAHEAD = 0.15;          // 排程提前量（秒）
const TICK_MS = 40;              // 调度器轮询间隔
const IDLE_TICK_MS = 300;        // 静音 / 页面隐藏 / 上下文挂起时的轮询间隔
const MELODY_GAIN = 0.07;        // 单音基础音量（峰值），整体偏轻

// 音符频率表（F 大调五声 + 少量经过音）
const NOTE = {
  C4: 261.63, D4: 293.66, E4: 329.63, F4: 349.23, G4: 392.0, A4: 440.0, B4: 493.88,
  C5: 523.25, D5: 587.33, E5: 659.25, F5: 698.46, G5: 783.99, A5: 880.0, B5: 987.77,
  C6: 1046.5, D6: 1174.66, E6: 1318.51, F6: 1396.91, G6: 1567.98, A6: 1760.0,
};
const PENT_ORDER = ["F5", "G5", "A5", "C6", "D6", "F6", "G6"];

// 16 小节 × 3 拍旋律：
//   "."    休止
//   "A5"   四分音符（1 拍）
//   "F5/A5" 同拍两个八分音符
//   "~A5"  带一个快速装饰音（五声音阶上方邻音）
const MELODY = [
  // 1-4 小节：Fmaj7
  ["A5", ".", "C6"],
  ["A5", "G5", "."],
  ["F5", ".", "A5"],
  ["G5", ".", "."],
  // 5-8 小节：Cmaj7
  ["E5", ".", "G5"],
  ["E5", "D5", "."],
  ["C5", ".", "E5"],
  ["D5", ".", "."],
  // 9-12 小节：Fmaj7
  ["~A5", ".", "C6"],
  ["D6", "C6", "A5"],
  ["F5/A5", "C6", "."],
  ["A5", "G5", "."],
  // 13-16 小节：Cmaj7
  ["~G5", ".", "E5"],
  ["D5/E5", "G5", "."],
  ["C5", ".", "D5"],
  ["C5", ".", "."],
];

// 和弦垫：Fmaj7 → Cmaj7 缓慢交替（每个和弦 4 小节）
const CHORDS = [
  { name: "Fmaj7", notes: [87.31, 130.81, 174.61, 220.0, 329.63], gains: [0.42, 0.4, 0.28, 0.24, 0.13] },
  { name: "Cmaj7", notes: [65.41, 130.81, 196.0, 246.94, 329.63], gains: [0.42, 0.4, 0.28, 0.22, 0.15] },
];

function isHidden() {
  return typeof document !== "undefined" && document.visibilityState === "hidden";
}

function resumeCtx(c) {
  if (!c || c.state !== "suspended" || typeof c.resume !== "function") return;
  try {
    const p = c.resume();
    if (p && typeof p.catch === "function") p.catch(() => {});
  } catch (e) { /* 忽略 */ }
}

export function ensureCtx() {
  if (ctx) return ctx;
  if (typeof window === "undefined") return null;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  try {
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 1;
    master.connect(ctx.destination);
  } catch (e) {
    try { if (master) master.disconnect(); } catch (_) { /* 忽略 */ }
    ctx = null;
    master = null;
    return null;
  }
  return ctx;
}

/** 一声钟音：基频 + 两个泛音，指数衰减（经 master，受静音控制） */
export function bell(freq, when = 0, gain = 0.05) {
  const c = ensureCtx();
  if (!c) return;
  try {
    const t = c.currentTime + Math.max(0, Number(when) || 0);
    const peak = Math.max(Number(gain) || 0.05, 0.0003);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 2.4);
    g.connect(master);
    for (const [mult, gg] of [[1, 1], [2.01, 0.26], [3.02, 0.1]]) {
      const o = c.createOscillator();
      o.type = "sine";
      o.frequency.value = (Number(freq) || 880) * mult;
      const og = c.createGain();
      og.gain.value = gg;
      o.connect(og); og.connect(g);
      o.start(t); o.stop(t + 2.5);
    }
  } catch (e) { /* 忽略 */ }
}

/** 随机风铃（兼容保留：外部调用时按随机间隔响一声高音铃；新氛围的铃音已并入调度器） */
export function scheduleChime() {
  clearTimeout(chimeTimer);
  chimeTimer = 0;
  const wait = 6500 + Math.random() * 8000;
  chimeTimer = setTimeout(() => {
    chimeTimer = 0;
    try {
      if (ambient && ctx && !muted && !isHidden() && ctx.state === "running") {
        bell(SPARKLE[Math.floor(Math.random() * SPARKLE.length)], 0, 0.024);
        if (Math.random() < 0.4) bell(SPARKLE[Math.floor(Math.random() * SPARKLE.length)] * 0.5, 0.35, 0.016);
      }
    } catch (e) { /* 忽略 */ }
    if (ambient) scheduleChime();
  }, wait);
  return chimeTimer;
}

function noteFreq(name) {
  return NOTE[name] || 523.25;
}

function graceFreq(name) {
  const i = PENT_ORDER.indexOf(name);
  if (i >= 0 && i + 1 < PENT_ORDER.length) return noteFreq(PENT_ORDER[i + 1]);
  return noteFreq(name) * 1.5;
}

/** 音乐盒单音：三角波基频 + 金属泛音，快速 attack + 指数衰减 + 左右声像 + 延迟回声 */
function musicBox(freq, when, gain) {
  const c = ctx;
  if (!c || !ambient) return;
  const t = Math.max(when, c.currentTime + 0.001);
  const decay = freq < 420 ? 2.6 : (freq < 900 ? 2.1 : 1.5);
  const noteGain = c.createGain();
  noteGain.gain.value = Math.max(gain, 0.0002);

  let out = noteGain;
  if (typeof c.createStereoPanner === "function") {
    try {
      const pan = c.createStereoPanner();
      ambient.noteCounter = (ambient.noteCounter + 1) % 2;
      pan.pan.value = ambient.noteCounter === 0 ? -0.22 : 0.22;
      noteGain.connect(pan);
      out = pan;
    } catch (e) { /* 无立体声声像则直连 */ }
  }
  out.connect(ambient.melody);

  // [倍频, 相对音量, 衰减系数, 波形]
  const partials = [
    [1, 1, 1, "triangle"],
    [2.0, 0.17, 0.58, "sine"],
    [3.01, 0.07, 0.42, "sine"],
    [4.18, 0.032, 0.3, "sine"],
  ];
  for (const [mult, amp, df, type] of partials) {
    try {
      const o = c.createOscillator();
      o.type = type;
      o.frequency.value = freq * mult;
      const g = c.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(Math.max(amp, 0.0003), t + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0001, t + decay * df);
      o.connect(g); g.connect(noteGain);
      o.start(t); o.stop(t + decay * df + 0.08);
    } catch (e) { /* 单个泛音失败不影响其它 */ }
  }
}

/** 极轻的雪橇铃噪：两下高频滤波噪声颗粒 */
function sleigh(when, gain) {
  const c = ctx;
  if (!c || !ambient || !ambient.noise) return;
  const t = Math.max(when, c.currentTime + 0.001);
  for (const off of [0, 0.075]) {
    try {
      const src = c.createBufferSource();
      src.buffer = ambient.noise;
      const hp = c.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 5200;
      const bp = c.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.value = 8200; bp.Q.value = 0.9;
      const g = c.createGain();
      const t0 = t + off;
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(Math.max(gain, 0.0002), t0 + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.26);
      src.connect(hp); hp.connect(bp); bp.connect(g); g.connect(ambient.bus);
      src.start(t0); src.stop(t0 + 0.3);
    } catch (e) { /* 忽略 */ }
  }
}

/** 切换和弦垫：5 个持续振荡器平滑滑到目标和弦（约 3s 完成） */
function applyChord(index, when) {
  const c = ctx;
  const a = ambient;
  if (!c || !a) return;
  const chord = CHORDS[index] || CHORDS[0];
  const t = Math.max(when, c.currentTime + 0.01);
  for (let i = 0; i < a.padOscs.length; i++) {
    try {
      const osc = a.padOscs[i];
      osc.frequency.cancelScheduledValues(t);
      osc.frequency.setTargetAtTime(chord.notes[i], t, 0.9);
      a.padVoiceGains[i].gain.setTargetAtTime(chord.gains[i], t, 0.9);
    } catch (e) { /* 忽略 */ }
  }
}

/** 排程某一拍：旋律 + 和弦切换 + 点缀 */
function scheduleBeat(beatIndex, when) {
  const c = ctx;
  if (!c || !ambient) return;
  const totalBeats = MELODY.length * BEATS_PER_BAR;
  const step = ((beatIndex % totalBeats) + totalBeats) % totalBeats;
  const bar = Math.floor(step / BEATS_PER_BAR);
  const beatInBar = step % BEATS_PER_BAR;

  // 每 4 小节换一次和弦：Fmaj7 → Cmaj7 → Fmaj7 → Cmaj7
  if (beatInBar === 0 && bar % 4 === 0) applyChord((bar / 4) % CHORDS.length, when);

  const token = MELODY[bar][beatInBar];
  if (token && token !== ".") {
    if (token.indexOf("/") !== -1) {
      const parts = token.split("/");
      musicBox(noteFreq(parts[0]), when, MELODY_GAIN * 0.8);
      musicBox(noteFreq(parts[1]), when + ambient.beatDur * 0.5, MELODY_GAIN * 0.8);
    } else if (token.charAt(0) === "~") {
      const name = token.slice(1);
      musicBox(graceFreq(name), when - 0.085, MELODY_GAIN * 0.42);
      musicBox(noteFreq(name), when, MELODY_GAIN);
    } else {
      musicBox(noteFreq(token), when, MELODY_GAIN);
    }
  }

  // 点缀：每 2 小节开头有概率来一声高音铃；每 8 小节末偶尔来一下雪橇铃
  if (beatInBar === 0) {
    if (Math.random() < 0.2) {
      bell(SPARKLE[Math.floor(Math.random() * SPARKLE.length)], Math.max(0, when - c.currentTime), 0.02);
    }
    if (bar % 8 === 7 && Math.random() < 0.6) sleigh(when + 0.02, 0.014);
  }
}

/** 基于 ctx.currentTime 的 lookahead 调度器（document.hidden / 静音 / 挂起时自动暂停排程） */
function schedulerTick() {
  if (!ambient || !ctx) return;
  const c = ctx;
  const a = ambient;
  const now = c.currentTime;
  if (muted || isHidden() || c.state !== "running") {
    if (a.nextBeatTime < now + 0.35) a.nextBeatTime = now + 0.35;
    a.timer = setTimeout(schedulerTick, IDLE_TICK_MS);
    return;
  }
  let guard = 0;
  while (a.nextBeatTime < now + LOOKAHEAD && guard < 8) {
    try { scheduleBeat(a.beatIndex, a.nextBeatTime); } catch (e) { /* 单拍失败不中断 */ }
    a.beatIndex++;
    a.nextBeatTime += a.beatDur;
    guard++;
  }
  a.timer = setTimeout(schedulerTick, TICK_MS);
}

/** 构建氛围节点图（铺底 + 旋律总线/延迟 + 噪声缓冲） */
function createAmbient(c) {
  const t = c.currentTime;
  const bus = c.createGain();
  bus.gain.value = 1;
  bus.connect(master);

  // ---- 第一层：低音铺底 ----
  const padGain = c.createGain();
  padGain.gain.setValueAtTime(0.0001, t);
  padGain.gain.linearRampToValueAtTime(0.05, t + 3.5);
  const lp = c.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.value = 620;
  lp.Q.value = 0.4;
  padGain.connect(lp);
  lp.connect(bus);

  const persistent = [];
  const padOscs = [];
  const padVoiceGains = [];
  const chord0 = CHORDS[0];
  for (let i = 0; i < chord0.notes.length; i++) {
    const o = c.createOscillator();
    o.type = i < 2 ? "sine" : "triangle";
    o.frequency.value = chord0.notes[i];
    try { o.detune.value = (i % 2 === 0 ? -1 : 1) * 3; } catch (e) { /* 忽略 */ }
    const vg = c.createGain();
    vg.gain.value = chord0.gains[i];
    o.connect(vg); vg.connect(padGain);
    o.start(t);
    persistent.push(o);
    padOscs.push(o);
    padVoiceGains.push(vg);
  }
  // 极慢呼吸：调制铺底音量与低通截止频率
  const lfo = c.createOscillator(); lfo.type = "sine"; lfo.frequency.value = 0.05;
  const lfoGain = c.createGain(); lfoGain.gain.value = 0.013;
  lfo.connect(lfoGain); lfoGain.connect(padGain.gain); lfo.start(t);
  const lfo2 = c.createOscillator(); lfo2.type = "sine"; lfo2.frequency.value = 0.031;
  const lfo2Gain = c.createGain(); lfo2Gain.gain.value = 130;
  lfo2.connect(lfo2Gain); lfo2Gain.connect(lp.frequency); lfo2.start(t);
  persistent.push(lfo, lfo2);

  // ---- 第二层：音乐盒总线 + 延迟回声 ----
  const melody = c.createGain();
  melody.gain.value = 1;
  const tone = c.createBiquadFilter();
  tone.type = "lowpass"; tone.frequency.value = 6800; tone.Q.value = 0.3;
  melody.connect(tone);
  tone.connect(bus);
  const delay = c.createDelay(1.0);
  delay.delayTime.value = 0.39;
  const feedback = c.createGain(); feedback.gain.value = 0.3;
  const wet = c.createGain(); wet.gain.value = 0.22;
  tone.connect(delay);
  delay.connect(feedback); feedback.connect(delay);
  delay.connect(wet); wet.connect(bus);

  // ---- 第三层：雪橇铃噪缓冲（0.35s 衰减白噪） ----
  let noise = null;
  try {
    const len = Math.max(1, Math.floor(c.sampleRate * 0.35));
    noise = c.createBuffer(1, len, c.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
  } catch (e) { noise = null; }

  return {
    bus, padGain, lp, padOscs, padVoiceGains, persistent,
    melody, tone, delay, feedback, wet, noise,
    beatDur: 60 / BPM,
    beatIndex: 0,
    nextBeatTime: t + 0.35,
    timer: 0,
    noteCounter: 0,
  };
}

/** 进入场景时调用：启动三层音乐盒氛围（幂等；重复调用不会叠加） */
export function startAmbient() {
  const c = ensureCtx();
  if (!c) return;
  resumeCtx(c);
  if (ambient) return;
  try {
    ambient = createAmbient(c);
    schedulerTick();
  } catch (e) {
    ambient = null;
  }
}

/** 停止氛围并释放节点（可选导出，便于测试/降级） */
export function stopAmbient() {
  if (!ambient) return;
  const a = ambient;
  ambient = null;
  try { clearTimeout(a.timer); } catch (e) { /* 忽略 */ }
  if (chimeTimer) { clearTimeout(chimeTimer); chimeTimer = 0; }
  const c = ctx;
  if (!c) return;
  try {
    const t = c.currentTime;
    a.bus.gain.cancelScheduledValues(t);
    a.bus.gain.setTargetAtTime(0.0001, t, 0.1);
    a.padGain.gain.cancelScheduledValues(t);
    a.padGain.gain.setTargetAtTime(0.0001, t, 0.1);
  } catch (e) { /* 忽略 */ }
  const stopAt = (c.currentTime || 0) + 0.9;
  for (const o of a.persistent) {
    try { o.stop(stopAt); } catch (e) { /* 忽略 */ }
  }
  setTimeout(() => {
    for (const o of a.persistent) { try { o.disconnect(); } catch (e) { /* 忽略 */ } }
    for (const n of [a.melody, a.tone, a.delay, a.feedback, a.wet, a.bus]) {
      try { n.disconnect(); } catch (e) { /* 忽略 */ }
    }
  }, 1300);
}

/** 交互提示音（保留原有 open/close/ok/click，新增 wish/firework/finale，未知 kind 走默认短音） */
export function sfx(kind) {
  if (!ctx || muted) return;
  try {
    if (kind === "open") { bell(880, 0, 0.05); bell(1174.66, 0.09, 0.035); }
    else if (kind === "close") bell(659.25, 0, 0.03);
    else if (kind === "ok") { bell(739.99, 0, 0.05); bell(880, 0.1, 0.045); bell(1108.73, 0.2, 0.04); }
    else if (kind === "click") bell(1318.5, 0, 0.018);
    else if (kind === "wish") { bell(587.33, 0, 0.04); bell(880, 0.09, 0.035); bell(1174.66, 0.18, 0.03); bell(1396.91, 0.3, 0.024); }
    else if (kind === "firework") { bell(293.66, 0, 0.032); bell(880, 0.02, 0.028); bell(1046.5, 0.07, 0.022); bell(1567.98, 0.14, 0.016); sleigh(ctx.currentTime + 0.03, 0.018); }
    else if (kind === "finale") {
      const seq = [523.25, 659.25, 783.99, 880, 1046.5, 1318.51, 1567.98];
      for (let i = 0; i < seq.length; i++) bell(seq[i], i * 0.085, 0.036 - i * 0.002);
    } else bell(880, 0, 0.03);
  } catch (e) { /* 音效失败不影响主流程 */ }
}

export function isMuted() { return muted; }

export function setMuted(v) {
  muted = !!v;
  try { localStorage.setItem("xmas-sound-muted", muted ? "1" : "0"); } catch (e) { /* 忽略 */ }
  if (master && ctx) {
    try {
      const t = ctx.currentTime;
      master.gain.cancelScheduledValues(t);
      master.gain.setTargetAtTime(muted ? 0 : 1, t, 0.05);
    } catch (e) {
      try { master.gain.value = muted ? 0 : 1; } catch (_) { /* 忽略 */ }
    }
  }
  if (!muted) {
    const c = ensureCtx();
    resumeCtx(c);
  }
}
