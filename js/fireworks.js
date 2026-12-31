import * as THREE from "three";

/**
 * 江畔烟花引擎（电影级曲线光丝带版）：
 *  - 使用 InstancedBufferGeometry 的屏幕空间四边形光丝带替代 1px LineSegments：
 *    每颗星 5 段曲线（重力+空气阻力精确解析轨迹）+ 高斯横截面柔光，非 MSAA 帧缓冲下也不锯齿断珠
 *  - 色彩沿尾迹从头端高温亮金渐变至尾端琥珀余烬，模拟真实礼花星体冷却色温
 *  - 火箭升空采用连续二次贝塞尔弧光带（单实例 GPU 计算），不再出现离散珍珠串
 *  - 文字烟花（2027）采用高密度 Points 点阵聚字悬停，配净空保护
 */

const MAX_TRAILS = 5600;         // 普通烟花光丝带实例上限（单 draw call）
const ROCKET_RIBBON_MAX = 36;    // 火箭弧光带专用实例池
const MAX_TEXT = 4200;
const RIBBON_SEGMENTS = 6;

export const PALETTES = {
  // 黑金主色系（香槟金、纯金、深琥珀），亮度兼顾叠加柔和度避免球心糊白
  champagne: [[2.0, 1.52, 0.74], [1.08, 0.62, 0.2]],
  gold: [[1.98, 1.3, 0.4], [1.05, 0.56, 0.14]],
  amberGold: [[1.72, 0.98, 0.27], [0.88, 0.38, 0.07]],
  // 少量点缀色（深绯红金、柔白，克制使用）
  crimsonGold: [[1.95, 0.34, 0.16], [1.85, 1.1, 0.36]],
  roseWhite: [[1.85, 0.62, 0.88], [1.7, 1.35, 1.05]],
  iceGold: [[0.52, 1.05, 1.95], [1.85, 1.42, 0.68]],
  violetRose: [[1.35, 0.4, 1.75], [1.75, 0.88, 0.55]],
  jadeGold: [[0.32, 1.35, 0.95], [1.75, 1.15, 0.38]],
};

// 环境随机配色权重：黑金暖色系占绝对主导（champagne/gold/amberGold 共 6/7）
const PALETTE_KEYS = ["champagne", "gold", "gold", "amberGold", "champagne", "crimsonGold", "gold"];

const TRAJ_GLSL = /* glsl */ `
  vec3 evalPos(vec3 origin, vec3 v0, float g, float drag, float age) {
    float eff = drag > 0.001 ? (1.0 - exp(-drag * age)) / drag : age;
    vec3 p = origin + v0 * eff;
    p.y -= g * age * age * 0.5;
    return p;
  }
`;

function buildRibbonTemplate() {
  const verts = [];
  const ribbons = [];
  const indices = [];
  for (let j = 0; j <= RIBBON_SEGMENTS; j++) {
    const frac = j / RIBBON_SEGMENTS;
    verts.push(0, 0, 0, 0, 0, 0);
    ribbons.push(-1, frac, 1, frac);
  }
  for (let j = 0; j < RIBBON_SEGMENTS; j++) {
    const a = j * 2, b = a + 1, c = a + 2, d = a + 3;
    indices.push(a, b, c, b, d, c);
  }
  return { verts, ribbons, indices };
}

function createRibbonSystem(capacity, uniforms) {
  const tpl = buildRibbonTemplate();
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(tpl.verts, 3));
  geo.setAttribute("aRibbon", new THREE.Float32BufferAttribute(tpl.ribbons, 2));
  geo.setIndex(tpl.indices);
  geo.instanceCount = capacity;
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 50, -80), 600);

  const origin = new Float32Array(capacity * 3);
  const vel = new Float32Array(capacity * 3);
  const col = new Float32Array(capacity * 3);
  const col2 = new Float32Array(capacity * 3);
  const data = new Float32Array(capacity * 4);
  const motion = new Float32Array(capacity * 3); // gravity, drag, halfWidthPx

  for (let i = 0; i < capacity; i++) {
    data[i * 4] = -999;
    data[i * 4 + 1] = 0.01;
    motion[i * 3 + 2] = 1;
  }

  const attrs = [];
  function inst(arr, size) {
    const a = new THREE.InstancedBufferAttribute(arr, size).setUsage(THREE.DynamicDrawUsage);
    attrs.push(a);
    geo.setAttribute(arr === origin ? "aOrigin" : arr === vel ? "aVel" : arr === col ? "aColor" : arr === col2 ? "aColor2" : arr === data ? "aData" : "aMotion", a);
    return a;
  }
  inst(origin, 3); inst(vel, 3); inst(col, 3); inst(col2, 3); inst(data, 4); inst(motion, 3);

  const mat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      attribute vec2 aRibbon;
      attribute vec3 aOrigin;
      attribute vec3 aVel;
      attribute vec3 aColor;
      attribute vec3 aColor2;
      attribute vec4 aData;
      attribute vec3 aMotion;
      uniform float uTime;
      uniform float uDpr;
      uniform vec2 uResolution;
      varying vec3 vColor;
      varying float vAlpha;
      varying float vEdge;
      ${TRAJ_GLSL}

      vec3 rocketCurve(float uu) {
        float k = 1.0 - pow(1.0 - uu, 1.45);
        vec3 p0 = aOrigin;
        vec3 p2 = aVel;
        vec3 p1 = mix(p0, p2, 0.5) + vec3(0.0, 0.12 * abs(p2.y - p0.y), 0.0);
        float om = 1.0 - k;
        return om * om * p0 + 2.0 * om * k * p1 + k * k * p2;
      }

      void main() {
        float side = aRibbon.x;
        float frac = aRibbon.y;
        float birth = aData.x;
        float life = aData.y;
        float trailLen = aData.z;
        float style = aData.w;
        float ageHead = uTime - birth;
        bool isRocket = style > 2.5;

        if (ageHead < 0.0 || (!isRocket && ageHead > life) || (isRocket && ageHead > life + 0.5)) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          vAlpha = 0.0;
          vColor = vec3(0.0);
          vEdge = 0.0;
          return;
        }

        vec3 p;
        vec3 pAhead;
        float lifeT = isRocket ? clamp(ageHead / max(life, 0.01), 0.0, 1.0) : ageHead / life;

        if (isRocket) {
          float uHead = clamp(ageHead / max(life, 0.01), 0.0, 1.0);
          float spanU = trailLen / max(life, 0.01);
          float uTail = clamp(uHead - spanU, 0.0, uHead);
          float uu = mix(uTail, uHead, frac);
          p = rocketCurve(uu);
          pAhead = rocketCurve(min(1.0, uu + 0.02));
        } else {
          float tStart = max(0.0, ageHead - trailLen);
          float tAge = mix(tStart, ageHead, frac);
          p = evalPos(aOrigin, aVel, aMotion.x, aMotion.y, tAge);
          pAhead = evalPos(aOrigin, aVel, aMotion.x, aMotion.y, tAge + 0.025);
        }

        vec4 mv0 = modelViewMatrix * vec4(p, 1.0);
        vec4 mv1 = modelViewMatrix * vec4(pAhead, 1.0);
        vec4 clip = projectionMatrix * mv0;
        vec4 clipA = projectionMatrix * mv1;

        float aspectSafeW = max(clip.w, 0.5);
        float aspectSafeWA = max(clipA.w, 0.5);
        vec2 ndc = clip.xy / aspectSafeW;
        vec2 ndcA = clipA.xy / aspectSafeWA;
        // 物理像素空间方向用于精确求屏幕正交单位向量（任意斜率宽度一致）
        vec2 dirPx = (ndcA - ndc) * uResolution;
        float dl = length(dirPx);
        vec2 perpPx = dl > 1e-4 ? vec2(-dirPx.y, dirPx.x) / dl : vec2(0.0, 1.0);

        // 头端粗亮、尾端细淡的渐变宽度；按距离适当补偿，避免近处过粗或远处消失
        float distScale = clamp(175.0 / max(-mv0.z, 20.0), 0.65, 1.5);
        float widthMul = aData.w > 1.9 && aData.w < 2.2 ? 0.88 : 1.0;
        float halfW = aMotion.z * widthMul * uDpr * mix(0.42, 1.0, pow(frac, 0.55)) * distScale;
        vec2 ndcOffset = perpPx * side * halfW * 2.0 / uResolution;

        float fadeIn = smoothstep(0.0, 0.1, ageHead);
        float fadeOut = isRocket ? pow(max(0.0, 1.0 - max(0.0, ageHead - life) / 0.5), 1.4)
                                 : pow(1.0 - lifeT, style > 1.9 && style < 2.2 ? 1.7 : 1.3);
        float along = pow(frac, 1.45);
        float a = fadeIn * fadeOut * along;

        if (!isRocket && style > 0.5 && style < 1.5) {
          float seed = fract(sin(birth * 17.3 + aOrigin.x * 3.7 + aVel.y * 2.9) * 43758.5453);
          float st = step(0.28, fract(sin(floor(ageHead * 19.0) + seed * 100.0) * 43758.5453));
          a *= mix(0.42, 1.1, st) * smoothstep(0.05, 0.25, lifeT);
        }

        // 头端亮金、尾端琥珀余烬的真实色温过渡
        vColor = mix(aColor2, aColor, smoothstep(0.0, 0.78, frac)) * mix(0.72, 1.12, frac);
        vAlpha = a;
        vEdge = side;
        gl_Position = vec4(clip.xy + ndcOffset * clip.w, clip.z, clip.w);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      varying float vAlpha;
      varying float vEdge;
      void main() {
        if (vAlpha <= 0.002) discard;
        // 高斯横截面 + 边缘归零，保证任意斜率光丝带边缘柔和无锯齿
        float profile = exp(-vEdge * vEdge * 2.6) * (1.0 - smoothstep(0.72, 1.0, abs(vEdge)));
        float a = vAlpha * profile;
        if (a <= 0.002) discard;
        gl_FragColor = vec4(vColor * a, 1.0);
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  return { geo, mat, mesh, attrs, origin, vel, col, col2, data, motion, capacity };
}

export function createFireworks(scene, { onLaunch, onExplode, renderer } = {}) {
  const initialDpr = renderer ? renderer.getPixelRatio() : Math.min(window.devicePixelRatio || 1, 2);
  const size = renderer ? renderer.getDrawingBufferSize(new THREE.Vector2()) : new THREE.Vector2(window.innerWidth * initialDpr, window.innerHeight * initialDpr);
  const sharedUniforms = {
    uTime: { value: 0 },
    uDpr: { value: initialDpr },
    uResolution: { value: size.clone() },
  };

  const burstSys = createRibbonSystem(MAX_TRAILS, sharedUniforms);
  const rocketSys = createRibbonSystem(ROCKET_RIBBON_MAX, sharedUniforms);
  scene.add(burstSys.mesh, rocketSys.mesh);

  // ---------------- 2. 文字点阵引擎（2027 聚字） ----------------
  const tGeo = new THREE.BufferGeometry();
  const tPos = new Float32Array(MAX_TEXT * 3);
  const tStart = new Float32Array(MAX_TEXT * 3);
  const tCol = new Float32Array(MAX_TEXT * 3);
  const tData = new Float32Array(MAX_TEXT * 2);
  for (let i = 0; i < MAX_TEXT; i++) {
    tPos[i * 3 + 1] = -2000;
    tData[i * 2] = -999;
    tData[i * 2 + 1] = 0.01;
  }
  const tAttrs = [];
  function mkTAttr(arr, sz) {
    const a = new THREE.BufferAttribute(arr, sz).setUsage(THREE.DynamicDrawUsage);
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
    uniforms: { uTime: { value: 0 }, uDpr: { value: initialDpr } },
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
        float twinkle = 0.88 + 0.12 * sin(uTime * 6.0 + position.x * 7.3 + position.y * 5.1);
        vAlpha = smoothstep(0.0, 0.12, age) * smoothstep(0.0, 1.8 / life, 1.0 - age / life) * twinkle;
        vColor = color;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp(1.85 * uDpr * (175.0 / max(-mv.z, 5.0)), 1.2, 3.6);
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
  let rocketDirty = false;
  let tDirty = false;

  function allocTrails(n) {
    const start = cursor;
    cursor = (cursor + n) % MAX_TRAILS;
    const end = Math.min(MAX_TRAILS, start + n);
    dirtyMin = Math.min(dirtyMin, start);
    dirtyMax = Math.max(dirtyMax, end);
    if (start + n > MAX_TRAILS) {
      dirtyMin = 0;
      dirtyMax = MAX_TRAILS;
    }
    return start;
  }

  function writeTrail(sys, slot, px, py, pz, vx, vy, vz, c1, c2, life, trailLen, style, g, drag, halfW = 1.05) {
    sys.origin[slot * 3] = px; sys.origin[slot * 3 + 1] = py; sys.origin[slot * 3 + 2] = pz;
    sys.vel[slot * 3] = vx; sys.vel[slot * 3 + 1] = vy; sys.vel[slot * 3 + 2] = vz;
    sys.col[slot * 3] = c1[0]; sys.col[slot * 3 + 1] = c1[1]; sys.col[slot * 3 + 2] = c1[2];
    sys.col2[slot * 3] = c2[0]; sys.col2[slot * 3 + 1] = c2[1]; sys.col2[slot * 3 + 2] = c2[2];
    sys.data[slot * 4] = nowTime; sys.data[slot * 4 + 1] = life; sys.data[slot * 4 + 2] = trailLen; sys.data[slot * 4 + 3] = style;
    sys.motion[slot * 3] = g; sys.motion[slot * 3 + 1] = drag; sys.motion[slot * 3 + 2] = halfW;
  }

  function flush() {
    if (dirtyMax > dirtyMin) {
      for (const a of burstSys.attrs) {
        a.clearUpdateRanges();
        a.addUpdateRange(dirtyMin * a.itemSize, (dirtyMax - dirtyMin) * a.itemSize);
        a.needsUpdate = true;
      }
      dirtyMin = Infinity;
      dirtyMax = -1;
    }
    if (rocketDirty) {
      for (const a of rocketSys.attrs) { a.clearUpdateRanges(); a.needsUpdate = true; }
      rocketDirty = false;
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

  // ---------------- 花色：全部由曲线光丝带组成 ----------------
  function burstPeony(c, key = "gold", scale = 1, strobeRatio = 0.14) {
    const [c1, c2] = PALETTES[key] || PALETTES.gold;
    const n = Math.floor(480 * scale);
    const start = allocTrails(n);
    const baseSpeed = 28 * scale;
    for (let k = 0; k < n; k++) {
      const i = (start + k) % MAX_TRAILS;
      const [dx, dy, dz] = randomSphereDir();
      // 紧球壳速度分布 + 长放射尾迹：形成饱满圆润的立体菊花球与丝状光带
      const speed = baseSpeed * (0.95 + Math.random() * 0.06);
      const isStrobe = Math.random() < strobeRatio;
      const life = (isStrobe ? 2.7 : 2.35) + Math.random() * 0.55;
      writeTrail(burstSys, i, c.x, c.y, c.z, dx * speed, dy * speed, dz * speed, c1, c2, life, 0.88 + Math.random() * 0.16, isStrobe ? 1 : 0, 3.6, 1.05, 1.02);
    }
    // 花芯内衬一圈暖色副星（传统礼花的芯色层次）
    const innerN = Math.floor(90 * scale);
    const innerStart = allocTrails(innerN);
    for (let k = 0; k < innerN; k++) {
      const i = (innerStart + k) % MAX_TRAILS;
      const [dx, dy, dz] = randomSphereDir();
      const sp = 14 * scale * (0.92 + Math.random() * 0.12);
      writeTrail(burstSys, i, c.x, c.y, c.z, dx * sp, dy * sp, dz * sp, [1.8, 0.68, 0.22], [1.0, 0.34, 0.08], 1.75 + Math.random() * 0.3, 0.55, 0, 3.2, 1.25, 1.0);
    }
  }

  function burstWillow(c, scale = 1) {
    const n = Math.floor(290 * scale);
    const start = allocTrails(n);
    const goldA = [1.92, 1.2, 0.38];
    const goldB = [0.92, 0.42, 0.09];
    for (let k = 0; k < n; k++) {
      const i = (start + k) % MAX_TRAILS;
      const [dx, dy, dz] = randomSphereDir();
      const speed = 20 * scale * (0.9 + Math.random() * 0.14);
      // 超长弧光丝带（1.55~1.75s）从爆心到垂尾连成完整抛物金丝帘
      writeTrail(burstSys, i, c.x, c.y, c.z, dx * speed, dy * speed * 0.95, dz * speed, goldA, goldB, 3.25 + Math.random() * 0.5, 1.55 + Math.random() * 0.2, 2, 4.3, 1.2, 0.92);
    }
  }

  function burstHeart(c, key = "crimsonGold", scale = 1) {
    const [c1, c2] = PALETTES[key] || PALETTES.crimsonGold;
    const n = 380;
    const start = allocTrails(n);
    const speedBase = 26 * scale;
    for (let k = 0; k < n; k++) {
      const i = (start + k) % MAX_TRAILS;
      const t = (k / n) * Math.PI * 2;
      const hx = Math.pow(Math.sin(t), 3) * 1.08;
      const hy = (13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)) / 16;
      const sj = 0.988 + Math.random() * 0.024;
      writeTrail(burstSys, i, c.x, c.y, c.z, hx * speedBase * sj, (hy + 0.16) * speedBase * sj, (Math.random() - 0.5) * 0.4, c1, c2, 2.5 + Math.random() * 0.3, 0.24, 0, 2.4, 1.45, 1.05);
    }
  }

  function burstPalm(c, key = "gold", scale = 1) {
    const [base1, base2] = PALETTES[key] || PALETTES.gold;
    const c1 = base1.map((v) => v * 0.85);
    const c2 = base2.map((v) => v * 0.85);
    const arms = 16;
    const perArm = 11;
    const start = allocTrails(arms * perArm);
    for (let a = 0; a < arms; a++) {
      const [dx, dy, dz] = randomSphereDir();
      const armSpeed = 28 * scale * (0.92 + Math.random() * 0.16);
      for (let p = 0; p < perArm; p++) {
        const i = (start + a * perArm + p) % MAX_TRAILS;
        const spreadJit = 0.12 + (p / perArm) * 0.06;
        const sp = armSpeed * (0.88 + (p / perArm) * 0.22);
        writeTrail(
          burstSys, i, c.x, c.y, c.z,
          (dx + (Math.random() - 0.5) * spreadJit) * sp,
          (dy + (Math.random() - 0.5) * spreadJit) * sp * 1.05,
          (dz + (Math.random() - 0.5) * spreadJit) * sp,
          c1, c2, 2.3 + (p / perArm) * 0.5 + Math.random() * 0.25, 0.34, 0, 3.3, 1.15, 1.25
        );
      }
    }
  }

  // ---------------- 文字烟花采样 ----------------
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
    const worldW = 66 * scale;
    const worldH = (ch / cw) * worldW;
    for (let k = 0; k < n; k++) {
      const idx = (tCursor + k) % MAX_TEXT;
      const [px, py] = pts[k];
      const tx = c.x + (px / cw - 0.5) * worldW;
      const ty = c.y + (0.5 - py / ch) * worldH;
      tPos[idx * 3] = tx; tPos[idx * 3 + 1] = ty; tPos[idx * 3 + 2] = c.z;
      const ang = Math.random() * Math.PI * 2;
      const rad = Math.random() * 7.5 * scale;
      tStart[idx * 3] = c.x + Math.cos(ang) * rad;
      tStart[idx * 3 + 1] = ty + Math.sin(ang) * rad * 0.5;
      tStart[idx * 3 + 2] = c.z + (Math.random() - 0.5) * 4;
      const bright = k % 7 === 0 ? [1.72, 1.24, 0.56] : [1.3, 0.9, 0.34];
      tCol[idx * 3] = bright[0]; tCol[idx * 3 + 1] = bright[1]; tCol[idx * 3 + 2] = bright[2];
      tData[idx * 2] = nowTime; tData[idx * 2 + 1] = 6.4 + Math.random() * 0.4;
    }
    tCursor = (tCursor + n) % MAX_TEXT;
    tDirty = true;
  }

  function guardedTarget(target) {
    if (nowTime < centerGuardUntil && Math.abs(target.x) < 52) {
      const sign = target.x < 0 || (target.x === 0 && Math.random() < 0.5) ? -1 : 1;
      target.x = sign * (56 + Math.random() * 24);
      target.y = THREE.MathUtils.clamp(target.y, 80, 96);
    }
    return target;
  }

  // ---------------- 火箭弹（连续贝塞尔弧光带） ----------------
  const rockets = [];
  const scheduled = [];
  let rocketSlotCursor = 0;
  const rocketSlotFreeAt = new Float32Array(ROCKET_RIBBON_MAX);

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
      ribbonWritten: false,
      ribbonSlot: -1,
    };
    item.duration = THREE.MathUtils.clamp(item.start.distanceTo(item.target) / 74, 0.85, 1.5);
    rockets.push(item);
    if (delay <= 0) onLaunch?.();
  }

  function writeRocketRibbon(r) {
    const slot = rocketSlotCursor;
    rocketSlotCursor = (rocketSlotCursor + 1) % ROCKET_RIBBON_MAX;
    r.ribbonSlot = slot;
    const s = rocketSys;
    // origin = 起点，aVel = 终点；life = 上升时长，trailLen = 尾迹对应的秒数窗口
    s.origin[slot * 3] = r.start.x; s.origin[slot * 3 + 1] = r.start.y; s.origin[slot * 3 + 2] = r.start.z;
    s.vel[slot * 3] = r.target.x; s.vel[slot * 3 + 1] = r.target.y; s.vel[slot * 3 + 2] = r.target.z;
    const c1 = [2.4, 1.68, 0.62], c2 = [1.25, 0.56, 0.14];
    s.col[slot * 3] = c1[0]; s.col[slot * 3 + 1] = c1[1]; s.col[slot * 3 + 2] = c1[2];
    s.col2[slot * 3] = c2[0]; s.col2[slot * 3 + 1] = c2[1]; s.col2[slot * 3 + 2] = c2[2];
    // birth 往前推实际已进行的正时长，保证跨帧一致
    const ageSoFar = Math.max(0, r.elapsed);
    s.data[slot * 4] = nowTime - ageSoFar;
    s.data[slot * 4 + 1] = r.duration;
    s.data[slot * 4 + 2] = 0.17;
    s.data[slot * 4 + 3] = 3;
    s.motion[slot * 3] = 0; s.motion[slot * 3 + 1] = 0; s.motion[slot * 3 + 2] = 0.95;
    rocketSlotFreeAt[slot] = nowTime - ageSoFar + r.duration + 0.55;
    r.ribbonWritten = true;
    rocketDirty = true;
  }

  function explodeRocket(r) {
    (BURST_FN[r.type] || BURST_FN.peony)(r.target, r.scale, r.paletteKey);
    const delay = THREE.MathUtils.clamp((r.target.z + 60) * -0.0018 + 0.1, 0.06, 0.35);
    onExplode?.(r.scale, delay);
  }

  const BURST_FN = {
    peony: (c, s, k) => burstPeony(c, k, s),
    strobe: (c, s, k) => burstPeony(c, k || "champagne", s, 0.42),
    willow: (c, s) => burstWillow(c, s),
    heart: (c, s, k) => burstHeart(c, k || "crimsonGold", s),
    palm: (c, s, k) => burstPalm(c, k, s),
  };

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
        let ty = 84 + Math.random() * 20;
        const tz = -76 - Math.random() * 26;
        if (originScreen) {
          tx = THREE.MathUtils.clamp((originScreen.x / window.innerWidth - 0.5) * 170, -95, 95);
          ty = THREE.MathUtils.clamp((0.78 - originScreen.y / window.innerHeight) * 185, 76, 118);
        } else {
          const g = guardedTarget({ x: tx, y: ty });
          tx = g.x; ty = g.y;
        }
        const types = ["peony", "willow", "peony", "palm", "strobe"];
        const type = grand && i % 3 === 0 ? "willow" : types[Math.floor(Math.random() * types.length)];
        launch({
          type,
          target: new THREE.Vector3(tx, type === "willow" ? ty + 8 : ty, tz),
          scale: (grand ? 1.12 : 0.94) + Math.random() * 0.28,
          delay: i * (grand ? 0.22 : 0.3) + Math.random() * 0.1,
        });
      }
    },

    update(dt, t) {
      nowTime = t;
      sharedUniforms.uTime.value = t;
      tMat.uniforms.uTime.value = t;
      if (renderer) {
        const dpr = renderer.getPixelRatio();
        if (Math.abs(sharedUniforms.uDpr.value - dpr) > 0.001) sharedUniforms.uDpr.value = dpr;
        renderer.getDrawingBufferSize(size);
        sharedUniforms.uResolution.value.copy(size);
      }

      for (let i = scheduled.length - 1; i >= 0; i--) {
        scheduled[i].at -= dt;
        if (scheduled[i].at <= 0) { scheduled[i].fn(); scheduled.splice(i, 1); }
      }

      // 清理已完成并尾迹消散完的火箭槽位
      for (let s = 0; s < ROCKET_RIBBON_MAX; s++) {
        if (rocketSlotFreeAt[s] > 0 && nowTime > rocketSlotFreeAt[s]) {
          rocketSys.data[s * 4] = -999;
          rocketSlotFreeAt[s] = 0;
          rocketDirty = true;
        }
      }

      for (let i = rockets.length - 1; i >= 0; i--) {
        const r = rockets[i];
        r.elapsed += dt;
        if (r.elapsed < 0) continue;
        if (!r.ribbonWritten) writeRocketRibbon(r);
        if (r.elapsed >= r.duration) {
          explodeRocket(r);
          rockets.splice(i, 1);
        }
      }

      flush();
    },

    schedule(delaySec, fn) { scheduled.push({ at: delaySec, fn }); },
    get activeRocketCount() { return rockets.length; },
    get textProtected() { return nowTime < centerGuardUntil; },
    setDpr(dpr) {
      sharedUniforms.uDpr.value = dpr;
      tMat.uniforms.uDpr.value = dpr;
    },
  };
}
