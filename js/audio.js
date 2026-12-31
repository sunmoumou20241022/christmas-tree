/**
 * 江畔跨年全合成音频引擎（零外部音频文件）：
 *  - 新年钟鸣（非谐泛音 + 拍频轰鸣 + 大殿混响）
 *  - 烟花发射气流声、爆炸低频冲击 + 后期噼啪碎响（按距离延迟）
 *  - 放灯风铃清音、倒数心跳低音、江畔夜风与暖垫氛围和弦
 */

export function createAudio() {
  let ctx = null;
  let master = null;
  let compressor = null;
  let reverb = null;
  let reverbGain = null;
  let dryGain = null;
  let noiseBuf = null;
  let enabled = false;
  let ambienceStarted = false;
  let ambienceGain = null;

  function ensureContext() {
    if (ctx) {
      if (ctx.state === "suspended") ctx.resume().catch(() => {});
      return ctx;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = enabled ? 0.85 : 0.0;

    compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -14;
    compressor.knee.value = 18;
    compressor.ratio.value = 4;
    compressor.attack.value = 0.004;
    compressor.release.value = 0.25;

    dryGain = ctx.createGain();
    dryGain.gain.value = 0.78;
    reverbGain = ctx.createGain();
    reverbGain.gain.value = 0.42;

    // 生成 2.8 秒立体声混响脉冲
    const len = Math.floor(ctx.sampleRate * 2.8);
    const ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = ir.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        const t = i / len;
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, 3.2) * 0.55;
      }
    }
    reverb = ctx.createConvolver();
    reverb.buffer = ir;

    dryGain.connect(compressor);
    reverb.connect(reverbGain);
    reverbGain.connect(compressor);
    compressor.connect(master);
    master.connect(ctx.destination);

    // 共享噪声缓冲
    const nLen = ctx.sampleRate * 2;
    noiseBuf = ctx.createBuffer(1, nLen, ctx.sampleRate);
    const nd = noiseBuf.getChannelData(0);
    for (let i = 0; i < nLen; i++) nd[i] = Math.random() * 2 - 1;

    startAmbience();
    return ctx;
  }

  function startAmbience() {
    if (ambienceStarted || !ctx) return;
    ambienceStarted = true;
    ambienceGain = ctx.createGain();
    ambienceGain.gain.value = 0.32;
    ambienceGain.connect(reverb);
    ambienceGain.connect(dryGain);

    // 江风底声
    const wind = ctx.createBufferSource();
    wind.buffer = noiseBuf;
    wind.loop = true;
    const wf = ctx.createBiquadFilter();
    wf.type = "lowpass";
    wf.frequency.value = 240;
    const wg = ctx.createGain();
    wg.gain.value = 0.06;
    wind.connect(wf).connect(wg).connect(ambienceGain);
    wind.start();

    // 极轻的暖垫和弦（C3 - G3 - B3 - E4 - F#4 微泛音星光感）
    const freqs = [130.81, 196.0, 246.94, 329.63, 369.99];
    freqs.forEach((f, i) => {
      const osc = ctx.createOscillator();
      osc.type = i < 2 ? "sine" : "triangle";
      osc.frequency.value = f;
      const g = ctx.createGain();
      g.gain.value = i < 2 ? 0.018 : 0.007;
      // 慢呼吸 LFO
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.07 + i * 0.023;
      const lg = ctx.createGain();
      lg.gain.value = g.gain.value * 0.45;
      lfo.connect(lg).connect(g.gain);
      lfo.start();
      osc.connect(g).connect(ambienceGain);
      osc.start();
    });
  }

  function out(node, wet = 0.5) {
    node.connect(dryGain);
    if (wet > 0) {
      const send = ctx.createGain();
      send.gain.value = wet;
      node.connect(send);
      send.connect(reverb);
    }
  }

  return {
    get enabled() {
      return enabled;
    },
    async unlock(nextEnabled = true) {
      enabled = nextEnabled;
      const c = ensureContext();
      if (c && c.state === "suspended") {
        try { await c.resume(); } catch (_) {}
      }
      if (master && c) {
        master.gain.cancelScheduledValues(c.currentTime);
        master.gain.setTargetAtTime(enabled ? 0.85 : 0.0, c.currentTime, 0.08);
      }
      return enabled;
    },
    async setEnabled(v) {
      enabled = Boolean(v);
      if (enabled) {
        await this.unlock(true);
      } else if (master && ctx) {
        master.gain.setTargetAtTime(0.0, ctx.currentTime, 0.06);
      }
      return enabled;
    },

    /** 新年钟声 */
    bell(pitch = 220, strength = 1) {
      if (!enabled || !ensureContext()) return;
      const t = ctx.currentTime;
      const partials = [
        [1.0, 0.26, 4.6],
        [1.003, 0.18, 4.2], // 拍频
        [2.0, 0.14, 3.0],
        [2.76, 0.1, 2.1],
        [4.07, 0.055, 1.2],
        [5.43, 0.03, 0.7],
      ];
      const bus = ctx.createGain();
      bus.gain.value = Math.min(1, strength);
      out(bus, 0.85);
      for (const [ratio, amp, dur] of partials) {
        const osc = ctx.createOscillator();
        osc.type = "sine";
        osc.frequency.value = pitch * ratio;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(amp, t + 0.012);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        osc.connect(g).connect(bus);
        osc.start(t);
        osc.stop(t + dur + 0.05);
      }
    },

    /** 倒数心跳低音 */
    tick(step = 10) {
      if (!enabled || !ensureContext()) return;
      const t = ctx.currentTime;
      const osc = ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.setValueAtTime(135 + (10 - step) * 3, t);
      osc.frequency.exponentialRampToValueAtTime(48, t + 0.22);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.45, t + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.32);
      osc.connect(g);
      out(g, 0.2);
      osc.start(t);
      osc.stop(t + 0.36);
    },

    launch() {
      if (!enabled || !ensureContext()) return;
      const t = ctx.currentTime;
      const src = ctx.createBufferSource();
      src.buffer = noiseBuf;
      const f = ctx.createBiquadFilter();
      f.type = "bandpass";
      f.Q.value = 3.5;
      f.frequency.setValueAtTime(420, t);
      f.frequency.exponentialRampToValueAtTime(1900, t + 0.36);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.055, t + 0.06);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.38);
      src.connect(f).connect(g);
      out(g, 0.25);
      src.start(t, Math.random() * 1.2, 0.45);
    },

    /** 烟花爆炸：低频闷响 + 高通碎响噼啪（支持距离延迟） */
    explode(power = 1, delay = 0.1) {
      if (!enabled || !ctx) return;
      const t0 = ctx.currentTime + delay;
      const p = Math.min(1.6, Math.max(0.4, power));

      // 主体爆响
      const src = ctx.createBufferSource();
      src.buffer = noiseBuf;
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.setValueAtTime(1400, t0);
      lp.frequency.exponentialRampToValueAtTime(110, t0 + 1.2);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(0.42 * p, t0 + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 1.35);
      src.connect(lp).connect(g);
      out(g, 0.65);
      src.start(t0, Math.random() * 0.5, 1.5);

      // 低频冲击
      const sub = ctx.createOscillator();
      sub.type = "sine";
      sub.frequency.setValueAtTime(78, t0);
      sub.frequency.exponentialRampToValueAtTime(34, t0 + 0.4);
      const sg = ctx.createGain();
      sg.gain.setValueAtTime(0.0001, t0);
      sg.gain.exponentialRampToValueAtTime(0.34 * p, t0 + 0.015);
      sg.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.48);
      sub.connect(sg).connect(dryGain);
      sub.start(t0);
      sub.stop(t0 + 0.55);

      // 碎裂噼啪声
      const crackles = 7;
      for (let i = 0; i < crackles; i++) {
        const ct = t0 + 0.22 + Math.random() * 0.95;
        const cs = ctx.createBufferSource();
        cs.buffer = noiseBuf;
        const hp = ctx.createBiquadFilter();
        hp.type = "bandpass";
        hp.frequency.value = 2200 + Math.random() * 2400;
        hp.Q.value = 1.8;
        const cg = ctx.createGain();
        cg.gain.setValueAtTime(0.0001, ct);
        cg.gain.exponentialRampToValueAtTime(0.03 + Math.random() * 0.03, ct + 0.003);
        cg.gain.exponentialRampToValueAtTime(0.0001, ct + 0.05);
        cs.connect(hp).connect(cg);
        out(cg, 0.35);
        cs.start(ct, Math.random() * 1.8, 0.08);
      }
    },

    /** 放灯风铃 */
    wish() {
      if (!enabled || !ensureContext()) return;
      const scale = [587.33, 659.25, 783.99, 880.0, 1174.66];
      const baseIdx = Math.floor(Math.random() * 3);
      [scale[baseIdx], scale[baseIdx + 2]].forEach((f, idx) => {
        const t = ctx.currentTime + idx * 0.11;
        const osc = ctx.createOscillator();
        osc.type = "sine";
        osc.frequency.value = f;
        const o2 = ctx.createOscillator();
        o2.type = "triangle";
        o2.frequency.value = f * 2;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.085, t + 0.015);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 1.9);
        const g2 = ctx.createGain();
        g2.gain.value = 0.12;
        osc.connect(g);
        o2.connect(g2).connect(g);
        out(g, 0.8);
        osc.start(t);
        o2.start(t);
        osc.stop(t + 2.0);
        o2.stop(t + 2.0);
      });
    },

    /** 太鼓低鼓重击（倒数鼓点与扇形齐射冲击） */
    taiko(power = 1) {
      if (!enabled || !ensureContext()) return;
      const t = ctx.currentTime;
      const osc = ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.setValueAtTime(118, t);
      osc.frequency.exponentialRampToValueAtTime(36, t + 0.38);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.85 * power, t + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.75);
      osc.connect(g);
      out(g, 0.35);
      osc.start(t);
      osc.stop(t + 0.8);

      // 鼓皮拍击瞬态噪声
      const src = ctx.createBufferSource();
      src.buffer = noiseBuf;
      const f = ctx.createBiquadFilter();
      f.type = "lowpass";
      f.frequency.setValueAtTime(900, t);
      f.frequency.exponentialRampToValueAtTime(120, t + 0.12);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.32 * power, t);
      ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
      src.connect(f).connect(ng);
      out(ng, 0.4);
      src.start(t, Math.random(), 0.16);
    },

    /** 铜钹辉煌长鸣（跨零点瞬间） */
    cymbal() {
      if (!enabled || !ensureContext()) return;
      const t = ctx.currentTime;
      const src = ctx.createBufferSource();
      src.buffer = noiseBuf;
      const hp = ctx.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.value = 3600;
      const bp = ctx.createBiquadFilter();
      bp.type = "peaking";
      bp.frequency.value = 7200;
      bp.gain.value = 4;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.28, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 3.4);
      src.connect(hp).connect(bp).connect(g);
      out(g, 0.9);
      src.start(t, 0, 3.5);
    },

    /** 零点礼成：太鼓三通 + 铜钹 + 非谐大钟轰鸣 + 上行大调号角和弦 */
    fanfare() {
      this.taiko(1.0);
      setTimeout(() => this.taiko(1.0), 190);
      setTimeout(() => { this.taiko(1.15); this.cymbal(); }, 380);
      this.bell(98.0, 1.0);    // G2 低音大钟底盘
      this.bell(196.0, 0.85);  // G3
      this.bell(392.0, 0.95);  // G4
      setTimeout(() => this.bell(493.88, 0.92), 520);  // B4
      setTimeout(() => this.bell(587.33, 0.92), 740);  // D5
      setTimeout(() => {
        this.bell(783.99, 1.0);  // G5 主和弦顶音
        this.bell(587.33, 0.72);
        this.bell(493.88, 0.68);
        this.bell(130.81, 0.75); // C3 明亮转位厚底
      }, 1020);
      setTimeout(() => { this.bell(392.0, 0.85); this.bell(783.99, 0.72); }, 1680);
    },
  };
}
