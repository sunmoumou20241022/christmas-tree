import * as THREE from "three";

/**
 * 江畔烟花引擎（尾迹光丝版）：
 *  - 主烟花采用 GPU LineSegments：每颗星拥有一条随速度自然拉长的彗星发光尾丝
 *    绽放时是成百上千道金色/绯红/冰蓝光丝从爆心射出，而非孤立圆点
 *  - 文字烟花（2027）采用高密度 Points 点阵，精准聚字悬停，字迹清晰
 *  - 火箭弹升空带金色尾迹，到达高度后引爆；支持牡丹、频闪菊、金丝垂柳、心形双环、锦冠
 */

const MAX_TRAILS = 15000;   // 线段尾迹数（每段 2 顶点，共 30000 顶点）
const MAX_TEXT = 4200;      // 文字点阵容量
const ROCKET_TRAIL_MAX = 2400;

export const PALETTES = {
  gold: [[2.0, 1.32, 0.44], [1.45, 0.82, 0.25]],
  crimsonGold: [[2.0, 0.28, 0.15], [1.75, 1.05, 0.32]],
  iceGold: [[0.38, 1.05, 2.1], [1.65, 1.3, 0.62]],
  violetRose: [[1.35, 0.36, 1.95], [1.75, 0.88, 0.55]],
  jadeGold: [[0.28, 1.5, 1.05], [1.75, 1.15, 0.38]],
  roseWhite: [[1.85, 0.5, 0.82], [1.65, 1.3, 1.1]],
};

const PALETTE_KEYS = ["gold", "crimsonGold", "iceGold", "gold", "jadeGold", "violetRose", "crimsonGold"];

const TRAJ_GLSL = /* glsl */ `
  vec3 evalPos(vec3 origin, vec3 v0, float g, float drag, float age) {
    float eff = drag > 0.001 ? (1.0 - exp(-drag * age)) / drag : age;
    vec3 p = origin + v0 * eff;
    p.y -= g * age * age * 0.5;
    return p;
  }
`;

export function createFireworks(scene, { onLaunch, onExplode } = {}) {
  // ---------------- 1. 尾迹线段引擎（LineSegments） ----------------
  const V = MAX_TRAILS * 2;
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(V * 3);
  const vel = new Float32Array(V * 3);
  const col = new Float32Array(V * 3);
  const col2 = new Float32Array(V * 3);
  const data = new Float32Array(V * 4);   // birth, life, trailLen, style
  const motion = new Float32Array(V * 2); // gravity, drag
  const tip = new Float32Array(V);        // 0 尾端, 1 头端
  for (let i = 0; i < MAX_TRAILS; i++) {
    pos[i * 6 + 1] = -2000;
    pos[i * 6 + 4] = -2000;
    data[i * 8] = -999;
    data[i * 8 + 4] = -999;
    data[i * 8 + 1] = 0.01;
    data[i * 8 + 5] = 0.01;
    tip[i * 2] = 0;
    tip[i * 2 + 1] = 1;
  }

  const attrs = [];
  function mkAttr(arr, size) {
    const a = new THREE.BufferAttribute(arr, size).setUsage(THREE.DynamicDrawUsage);
    attrs.push(a);
    return a;
  }
  geo.setAttribute("position", mkAttr(pos, 3));
  geo.setAttribute("aVel", mkAttr(vel, 3));
  geo.setAttribute("aColor", mkAttr(col, 3));
  geo.setAttribute("aColor2", mkAttr(col2, 3));
  geo.setAttribute("aData", mkAttr(data, 4));
  geo.setAttribute("aMotion", mkAttr(motion, 2));
  geo.setAttribute("aTip", mkAttr(tip, 1));

  const uniforms = { uTime: { value: 0 } };
  const lineMat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      attribute vec3 aVel;
      attribute vec3 aColor;
      attribute vec3 aColor2;
      attribute vec4 aData;
      attribute vec2 aMotion;
      attribute float aTip;
      uniform float uTime;
      varying vec3 vColor;
      varying float vAlpha;
      ${TRAJ_GLSL}
      void main() {
        float birth = aData.x;
        float life = aData.y;
        float trailLen = aData.z;
        float style = aData.w;
        float ageHead = uTime - birth;
        if (ageHead < 0.0 || ageHead > life) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          vColor = vec3(0.0);
          vAlpha = 0.0;
          return;
        }
        float age = aTip > 0.5 ? ageHead : max(0.0, ageHead - trailLen);
        vec3 p = evalPos(position, aVel, aMotion.x, aMotion.y, age);
        float lifeT = ageHead / life;
        float fadeIn = smoothstep(0.0, 0.14, ageHead);
        float fadeOut = pow(1.0 - lifeT, style > 1.5 ? 1.55 : 1.25);
        float a = fadeIn * fadeOut * (aTip > 0.5 ? 1.0 : 0.3);
        // 频闪星尾迹随时间闪烁
        if (style > 0.5 && style < 1.5) {
          float st = step(0.32, fract(sin(floor(ageHead * 22.0) + position.x * 12.7) * 43758.5453));
          a *= mix(0.18, 1.2, st) * smoothstep(0.04, 0.3, lifeT);
        }
        vColor = mix(aColor, aColor2, smoothstep(0.12, 0.88, lifeT));
        vAlpha = a;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        if (vAlpha <= 0.002) discard;
        gl_FragColor = vec4(vColor * vAlpha * 1.05, 1.0);
      }
    `,
  });
  const trails = new THREE.LineSegments(geo, lineMat);
  trails.frustumCulled = false;
  scene.add(trails);

  // ---------------- 2. 文字点阵引擎（Points，用于「2027」精准聚字） ----------------
  const tGeo = new THREE.BufferGeometry();
  const tPos = new Float32Array(MAX_TEXT * 3);
  const tStart = new Float32Array(MAX_TEXT * 3);
  const tCol = new Float32Array(MAX_TEXT * 3);
  const tData = new Float32Array(MAX_TEXT * 2); // birth, life
  for (let i = 0; i < MAX_TEXT; i++) {
    tPos[i * 3 + 1] = -2000;
    tData[i * 2] = -999;
    tData[i * 2 + 1] = 0.01;
  }
  const tAttrs = [];
  function mkTAttr(arr, size) {
    const a = new THREE.BufferAttribute(arr, size).setUsage(THREE.DynamicDrawUsage);
    tAttrs.push(a);
    return a;
  }
  tGeo.setAttribute("position", mkTAttr(tPos, 3));
  tGeo.setAttribute("aStart", mkTAttr(tStart, 3));
  tGeo.setAttribute("color", mkTAttr(tCol, 3));
  tGeo.setAttribute("aData", mkTAttr(tData, 2));

  const tMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uTime: { value: 0 }, uDpr: { value: Math.min(window.devicePixelRatio || 1, 2) } },
    vertexShader: /* glsl */ `
      attribute vec3 aStart;
      attribute vec3 color;
      attribute vec2 aData;
      uniform float uTime;
      uniform float uDpr;
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        float age = uTime - aData.x;
        float life = aData.y;
        if (age < 0.0 || age > life) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          gl_PointSize = 0.0;
          vAlpha = 0.0;
          vColor = vec3(0.0);
          return;
        }
        float k = 1.0 - pow(1.0 - clamp(age / 1.05, 0.0, 1.0), 3.0);
        vec3 p = mix(aStart, position, k);
        float hover = smoothstep(0.8, 2.0, age);
        p.y += sin(uTime * 1.8 + position.x * 0.4) * 0.04 * hover;
        float twinkle = 0.84 + 0.16 * sin(uTime * 6.0 + position.x * 7.3 + position.y * 5.1);
        vAlpha = smoothstep(0.0, 0.12, age) * smoothstep(0.0, 1.8 / life, 1.0 - age / life) * twinkle;
        vColor = color;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp(1.9 * uDpr * (175.0 / max(-mv.z, 5.0)), 1.25, 3.8);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        if (vAlpha <= 0.002) discard;
        float d = length(gl_PointCoord - 0.5);
        float core = smoothstep(0.5, 0.05, d);
        gl_FragColor = vec4(vColor * core * vAlpha, 1.0);
      }
    `,
  });
  const textPoints = new THREE.Points(tGeo, tMat);
  textPoints.frustumCulled = false;
  scene.add(textPoints);

  let cursor = 0;
  let tCursor = 0;
  let nowTime = 0;
  let dirtyMin = Infinity;
  let dirtyMax = -1;
  let tDirty = false;

  function allocTrails(n) {
    const start = cursor;
    cursor = (cursor + n) % MAX_TRAILS;
    const end = Math.min(MAX_TRAILS, start + n);
    dirtyMin = Math.min(dirtyMin, start * 2);
    dirtyMax = Math.max(dirtyMax, end * 2);
    if (start + n > MAX_TRAILS) {
      dirtyMin = 0;
      dirtyMax = V;
    }
    return start;
  }

  function writeTrail(segIdx, px, py, pz, vx, vy, vz, c1, c2, life, trailLen, style, g, drag) {
    for (let k = 0; k < 2; k++) {
      const i = segIdx * 2 + k;
      pos[i * 3] = px; pos[i * 3 + 1] = py; pos[i * 3 + 2] = pz;
      vel[i * 3] = vx; vel[i * 3 + 1] = vy; vel[i * 3 + 2] = vz;
      col[i * 3] = c1[0]; col[i * 3 + 1] = c1[1]; col[i * 3 + 2] = c1[2];
      col2[i * 3] = c2[0]; col2[i * 3 + 1] = c2[1]; col2[i * 3 + 2] = c2[2];
      data[i * 4] = nowTime; data[i * 4 + 1] = life; data[i * 4 + 2] = trailLen; data[i * 4 + 3] = style;
      motion[i * 2] = g; motion[i * 2 + 1] = drag;
    }
  }

  function flush() {
    if (dirtyMax > dirtyMin) {
      for (const a of attrs) {
        a.clearUpdateRanges();
        a.addUpdateRange(dirtyMin * a.itemSize, (dirtyMax - dirtyMin) * a.itemSize);
        a.needsUpdate = true;
      }
      dirtyMin = Infinity;
      dirtyMax = -1;
    }
    if (tDirty) {
      for (const a of tAttrs) { a.clearUpdateRanges(); a.needsUpdate = true; }
      tDirty = false;
    }
  }

  function randomSphereDir() {
    const u = Math.random() * 2 - 1;
    const theta = Math.random() * Math.PI * 2;
    const s = Math.sqrt(Math.max(0, 1 - u * u));
    return [s * Math.cos(theta), u, s * Math.sin(theta)];
  }

  // ---------------- 花色：全部由尾迹光丝组成 ----------------
  function burstPeony(c, key = "gold", scale = 1, strobeRatio = 0.22) {
    const [c1, c2] = PALETTES[key] || PALETTES.gold;
    const n = Math.floor(600 * scale);
    const start = allocTrails(n);
    const baseSpeed = 27 * scale;
    for (let k = 0; k < n; k++) {
      const i = (start + k) % MAX_TRAILS;
      const [dx, dy, dz] = randomSphereDir();
      const speed = baseSpeed * (0.78 + Math.random() * 0.26);
      const isStrobe = Math.random() < strobeRatio;
      const life = (isStrobe ? 2.6 : 2.15) + Math.random() * 0.65;
      writeTrail(i, c.x, c.y, c.z, dx * speed, dy * speed, dz * speed, c1, c2, life, 0.21 + Math.random() * 0.07, isStrobe ? 1 : 0, 2.7, 1.15);
    }
  }

  function burstWillow(c, scale = 1) {
    const n = Math.floor(560 * scale);
    const start = allocTrails(n);
    const goldA = [1.7, 1.08, 0.36];
    const goldB = [0.95, 0.5, 0.15];
    for (let k = 0; k < n; k++) {
      const i = (start + k) % MAX_TRAILS;
      const [dx, dy, dz] = randomSphereDir();
      const speed = 24 * scale * (0.82 + Math.random() * 0.2);
      writeTrail(i, c.x, c.y, c.z, dx * speed, dy * speed * 0.95, dz * speed, goldA, goldB, 2.7 + Math.random() * 0.8, 0.18, 2, 3.2, 1.25);
    }
  }

  function burstHeart(c, key = "crimsonGold", scale = 1) {
    const [c1, c2] = PALETTES[key] || PALETTES.crimsonGold;
    const n = 520;
    const start = allocTrails(n);
    const speedBase = 26 * scale;
    for (let k = 0; k < n; k++) {
      const i = (start + k) % MAX_TRAILS;
      const t = (k / n) * Math.PI * 2;
      const hx = Math.pow(Math.sin(t), 3) * 1.08;
      const hy = (13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)) / 16;
      const sj = 0.985 + Math.random() * 0.03;
      writeTrail(i, c.x, c.y, c.z, hx * speedBase * sj, (hy + 0.16) * speedBase * sj, (Math.random() - 0.5) * 0.5, c1, c2, 2.5 + Math.random() * 0.35, 0.2, 0, 2.4, 1.45);
    }
  }

  function burstPalm(c, key = "gold", scale = 1) {
    const [base1, base2] = PALETTES[key] || PALETTES.gold;
    const c1 = base1.map((v) => v * 0.72);
    const c2 = base2.map((v) => v * 0.72);
    const arms = 20;
    const perArm = 12;
    const start = allocTrails(arms * perArm);
    for (let a = 0; a < arms; a++) {
      const [dx, dy, dz] = randomSphereDir();
      const armSpeed = 27 * scale * (0.9 + Math.random() * 0.2);
      for (let p = 0; p < perArm; p++) {
        const i = (start + a * perArm + p) % MAX_TRAILS;
        const spreadJit = 0.16 + (p / perArm) * 0.08;
        const sp = armSpeed * (0.86 + (p / perArm) * 0.26);
        writeTrail(
          i, c.x, c.y, c.z,
          (dx + (Math.random() - 0.5) * spreadJit) * sp,
          (dy + (Math.random() - 0.5) * spreadJit) * sp * 1.1,
          (dz + (Math.random() - 0.5) * spreadJit) * sp,
          c1, c2, 2.3 + (p / perArm) * 0.6 + Math.random() * 0.3, 0.2, 0, 3.3, 1.15
        );
      }
    }
  }

  // 文字采样与绽放
  const textCache = new Map();
  function sampleTextPoints(text) {
    if (textCache.has(text)) return textCache.get(text);
    const cw = 960, ch = 280;
    const cv = document.createElement("canvas");
    cv.width = cw; cv.height = ch;
    const ctx = cv.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = "700 212px Didot, 'Bodoni MT', Georgia, 'Times New Roman', serif";
    ctx.fillText(text, cw / 2, ch / 2 + 10);
    const img = ctx.getImageData(0, 0, cw, ch).data;
    const raw = [];
    for (let y = 0; y < ch; y += 2) {
      for (let x = 0; x < cw; x += 2) if (img[(y * cw + x) * 4 + 3] > 140) raw.push([x, y]);
    }
    const maxPts = Math.min(MAX_TEXT, 3400);
    const step = Math.max(1, Math.ceil(raw.length / maxPts));
    const pts = [];
    for (let i = 0; i < raw.length; i += step) pts.push(raw[i]);
    textCache.set(text, { pts, cw, ch });
    return { pts, cw, ch };
  }

  let centerGuardUntil = 0;
  function burstText(c, text = "2027", scale = 1) {
    centerGuardUntil = nowTime + 6.8;
    const { pts, cw, ch } = sampleTextPoints(text);
    const n = Math.min(pts.length, MAX_TEXT);
    const worldW = 64 * scale;
    const worldH = (ch / cw) * worldW;
    for (let k = 0; k < n; k++) {
      const idx = (tCursor + k) % MAX_TEXT;
      const [px, py] = pts[k];
      const tx = c.x + (px / cw - 0.5) * worldW;
      const ty = c.y + (0.5 - py / ch) * worldH;
      tPos[idx * 3] = tx; tPos[idx * 3 + 1] = ty; tPos[idx * 3 + 2] = c.z;
      const ang = Math.random() * Math.PI * 2;
      const rad = Math.random() * 8 * scale;
      tStart[idx * 3] = c.x + Math.cos(ang) * rad;
      tStart[idx * 3 + 1] = ty + Math.sin(ang) * rad * 0.5;
      tStart[idx * 3 + 2] = c.z + (Math.random() - 0.5) * 4;
      const bright = k % 7 === 0 ? [1.62, 1.18, 0.52] : [1.2, 0.86, 0.35];
      tCol[idx * 3] = bright[0]; tCol[idx * 3 + 1] = bright[1]; tCol[idx * 3 + 2] = bright[2];
      tData[idx * 2] = nowTime; tData[idx * 2 + 1] = 6.2 + Math.random() * 0.4;
    }
    tCursor = (tCursor + n) % MAX_TEXT;
    tDirty = true;
  }

  function guardedTarget(target, randomRangeX = 130) {
    if (nowTime < centerGuardUntil && Math.abs(target.x) < 52) {
      const sign = target.x < 0 || (target.x === 0 && Math.random() < 0.5) ? -1 : 1;
      target.x = sign * (56 + Math.random() * 24);
      target.y = THREE.MathUtils.clamp(target.y, 80, 96);
    }
    return target;
  }

  // ---------------- 火箭弹与上升尾迹 ----------------
  const rockets = [];
  const scheduled = [];
  const rGeo = new THREE.BufferGeometry();
  const rPos = new Float32Array(ROCKET_TRAIL_MAX * 3);
  const rLife = new Float32Array(ROCKET_TRAIL_MAX);
  for (let i = 0; i < ROCKET_TRAIL_MAX; i++) rPos[i * 3 + 1] = -2000;
  rGeo.setAttribute("position", new THREE.BufferAttribute(rPos, 3).setUsage(THREE.DynamicDrawUsage));
  rGeo.setAttribute("aLife", new THREE.BufferAttribute(rLife, 1).setUsage(THREE.DynamicDrawUsage));
  const rMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uDpr: { value: Math.min(window.devicePixelRatio || 1, 2) } },
    vertexShader: /* glsl */ `
      attribute float aLife;
      uniform float uDpr;
      varying float vLife;
      void main() {
        vLife = aLife;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = aLife > 0.0 ? (2.0 + aLife * 2.4) * uDpr * (190.0 / max(-mv.z, 5.0)) : 0.0;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vLife;
      void main() {
        if (vLife <= 0.0) discard;
        float d = length(gl_PointCoord - 0.5);
        float a = smoothstep(0.5, 0.05, d) * vLife;
        vec3 col = mix(vec3(1.4, 0.5, 0.14), vec3(1.9, 1.4, 0.75), vLife);
        gl_FragColor = vec4(col * a, 1.0);
      }
    `,
  });
  const rocketPoints = new THREE.Points(rGeo, rMat);
  rocketPoints.frustumCulled = false;
  scene.add(rocketPoints);
  let rTrailCursor = 0;

  function emitTrailParticle(x, y, z) {
    const i = rTrailCursor;
    rTrailCursor = (rTrailCursor + 1) % ROCKET_TRAIL_MAX;
    rPos[i * 3] = x + (Math.random() - 0.5) * 0.3;
    rPos[i * 3 + 1] = y;
    rPos[i * 3 + 2] = z + (Math.random() - 0.5) * 0.3;
    rLife[i] = 1.0;
  }

  const BURST_FN = {
    peony: (c, s, k) => burstPeony(c, k, s),
    strobe: (c, s, k) => burstPeony(c, k || "iceGold", s, 0.65),
    willow: (c, s) => burstWillow(c, s),
    heart: (c, s, k) => burstHeart(c, k || "crimsonGold", s),
    palm: (c, s, k) => burstPalm(c, k, s),
  };

  function launch({ type = "peony", target, scale = 1, paletteKey, start, delay = 0 }) {
    const item = {
      type,
      target: target.clone ? target.clone() : new THREE.Vector3(target.x, target.y, target.z),
      scale,
      paletteKey: paletteKey || PALETTE_KEYS[Math.floor(Math.random() * PALETTE_KEYS.length)],
      start: start
        ? start.clone ? start.clone() : new THREE.Vector3(start.x, start.y, start.z)
        : new THREE.Vector3((target.x ?? 0) + (Math.random() - 0.5) * 16, 2.0, -62 + Math.random() * 22),
      elapsed: -Math.max(0, delay),
    };
    item.duration = THREE.MathUtils.clamp(item.start.distanceTo(item.target) / 72, 0.8, 1.6);
    rockets.push(item);
    if (delay <= 0) onLaunch?.();
  }

  function explodeRocket(r) {
    (BURST_FN[r.type] || BURST_FN.peony)(r.target, r.scale, r.paletteKey);
    const delay = THREE.MathUtils.clamp((r.target.z + 60) * -0.0018 + 0.1, 0.06, 0.35);
    onExplode?.(r.scale, delay);
  }

  return {
    burst(type, position, scale = 1, key) {
      const c = position.clone ? position : new THREE.Vector3(position.x, position.y, position.z);
      if (type === "text") burstText(c, typeof key === "string" ? key : "2027", scale);
      else (BURST_FN[type] || BURST_FN.peony)(c, scale, key);
      onExplode?.(scale, 0.08);
    },

    launch,

    salvo({ count = 4, originScreen, grand = false } = {}) {
      const n = grand ? count + 3 : count;
      for (let i = 0; i < n; i++) {
        let tx = (Math.random() - 0.5) * 136;
        let ty = 78 + Math.random() * 20;
        let tz = -76 - Math.random() * 26;
        if (originScreen) {
          tx = THREE.MathUtils.clamp((originScreen.x / window.innerWidth - 0.5) * 170, -95, 95);
          ty = THREE.MathUtils.clamp((0.78 - originScreen.y / window.innerHeight) * 185, 72, 116);
        } else {
          const g = guardedTarget({ x: tx, y: ty });
          tx = g.x; ty = g.y;
        }
        const types = ["peony", "willow", "strobe", "palm", "peony"];
        const type = grand && i % 3 === 0 ? "willow" : types[Math.floor(Math.random() * types.length)];
        launch({
          type,
          target: new THREE.Vector3(tx, ty, tz),
          scale: (grand ? 1.15 : 0.95) + Math.random() * 0.3,
          delay: i * (grand ? 0.2 : 0.28) + Math.random() * 0.1,
        });
      }
    },

    update(dt, t) {
      nowTime = t;
      uniforms.uTime.value = t;
      tMat.uniforms.uTime.value = t;

      for (let i = scheduled.length - 1; i >= 0; i--) {
        scheduled[i].at -= dt;
        if (scheduled[i].at <= 0) { scheduled[i].fn(); scheduled.splice(i, 1); }
      }

      for (let i = rockets.length - 1; i >= 0; i--) {
        const r = rockets[i];
        r.elapsed += dt;
        if (r.elapsed < 0) continue;
        const k = Math.min(1, r.elapsed / r.duration);
        const ease = 1 - Math.pow(1 - k, 1.45);
        const x = THREE.MathUtils.lerp(r.start.x, r.target.x, ease);
        const y = THREE.MathUtils.lerp(r.start.y, r.target.y, ease);
        const z = THREE.MathUtils.lerp(r.start.z, r.target.z, ease);
        emitTrailParticle(x, y, z);
        emitTrailParticle(x + (Math.random() - 0.5) * 0.4, y - 0.7, z);
        if (k >= 1) { explodeRocket(r); rockets.splice(i, 1); }
      }

      for (let i = 0; i < ROCKET_TRAIL_MAX; i++) {
        if (rLife[i] > 0) {
          rLife[i] = Math.max(0, rLife[i] - dt * 1.9);
          rPos[i * 3 + 1] -= dt * 3.0;
          if (rLife[i] <= 0) rPos[i * 3 + 1] = -2000;
        }
      }
      rGeo.attributes.position.needsUpdate = true;
      rGeo.attributes.aLife.needsUpdate = true;

      flush();
    },

    schedule(delaySec, fn) { scheduled.push({ at: delaySec, fn }); },
    get activeRocketCount() { return rockets.length; },
    get textProtected() { return nowTime < centerGuardUntil; },
    setDpr(dpr) {
      tMat.uniforms.uDpr.value = dpr;
      rMat.uniforms.uDpr.value = dpr;
    },
  };
}
