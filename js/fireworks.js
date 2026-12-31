import * as THREE from "three";

/**
 * 江畔烟花引擎（电影级曲线光丝带版）：
 *  - 使用 InstancedBufferGeometry 的屏幕空间四边形光丝带替代 1px LineSegments：
 *    每颗星 5 段曲线（重力+空气阻力精确解析轨迹）+ 高斯横截面柔光，非 MSAA 帧缓冲下也不锯齿断珠
 *  - 色彩沿尾迹从头端高温亮金渐变至尾端琥珀余烬，模拟真实礼花星体冷却色温
 *  - 火箭升空采用连续二次贝塞尔弧光带（单实例 GPU 计算），不再出现离散珍珠串
 *  - 文字烟花（2027）采用高密度 Points 点阵聚字悬停，配净空保护
 */

const MAX_TRAILS = 9600;         // 普通烟花光丝带实例上限（单 draw call）
const ROCKET_RIBBON_MAX = 96;    // 火箭弧光带专用实例池
const MAX_TEXT = 5200;
const RIBBON_SEGMENTS = 6;

export const PALETTES = {
  // 黑金主色系：线性亮度压回 0.9~1.45 区间，星体之间叠加时不至于瞬间冲破 ACES 白点糊成圆饼
  champagne: [[1.75, 1.32, 0.64], [0.95, 0.54, 0.16]],
  gold: [[1.82, 1.2, 0.38], [0.92, 0.46, 0.12]],
  amberGold: [[1.68, 0.92, 0.25], [0.74, 0.3, 0.06]],
  // 节庆点缀色：朱红金（新年红）、冰蓝银（冷暖对比）与柔紫（小比例章节使用）
  crimsonGold: [[1.48, 0.22, 0.1], [1.25, 0.66, 0.2]],
  roseWhite: [[1.25, 0.45, 0.62], [1.2, 0.95, 0.76]],
  iceGold: [[0.34, 0.78, 1.48], [1.2, 0.95, 0.52]],
  violetRose: [[0.95, 0.28, 1.25], [1.2, 0.62, 0.38]],
  jadeGold: [[0.24, 1.05, 0.72], [1.15, 0.78, 0.26]],
};

// 环境随机配色权重：暖金香槟为主（5/9），辅以朱红金与冰蓝银制造色彩章节对比
const PALETTE_KEYS = ["champagne", "gold", "amberGold", "gold", "champagne", "crimsonGold", "iceGold", "champagne", "crimsonGold"];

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
        float along = pow(frac, 1.85);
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
          float profile = exp(-vEdge * vEdge * 3.2) * (1.0 - smoothstep(0.68, 1.0, abs(vEdge)));
        float a = vAlpha * profile;
        if (a <= 0.002) discard;
        // 片元软上限防止多条丝带重叠成纯白死块
        vec3 outC = vColor * a;
        outC = outC / (1.0 + outC * 0.16);
        gl_FragColor = vec4(outC, 1.0);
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
    uniforms: { uTime: sharedUniforms.uTime, uDpr: sharedUniforms.uDpr },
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
        // 从朝向镜头的前方沿弹道轨迹归位：任何时刻 XY 投影都在字形附近，绝不散成椭圆乱点
        float k = 1.0 - pow(1.0 - clamp(age / 1.45, 0.0, 1.0), 3.0);
        vec3 p = mix(aStart, position, k);
        float hover = smoothstep(1.2, 2.4, age);
        p.x += sin(uTime * 1.3 + position.y * 0.35) * 0.035 * hover;
        p.y += sin(uTime * 1.6 + position.x * 0.3) * 0.035 * hover;
        float twinkle = 0.9 + 0.1 * sin(uTime * 6.0 + position.x * 7.3 + position.y * 5.1);
        // 聚字阶段略亮（流星汇聚感），悬停后稳定温润不闪
        float gatherGlow = 1.0 + 0.5 * (1.0 - smoothstep(0.0, 1.45, age));
        vAlpha = smoothstep(0.0, 0.14, age) * smoothstep(0.0, 0.34, 1.0 - age / life) * twinkle * gatherGlow;
        vColor = color;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        // 按屏幕 CSS 像素给 2.2~3.6px 的清晰光点（距离远时不被压成 1.2px 糊团，也不放大成白饼）
        float cssPx = mix(2.4, 3.8, clamp(240.0 / max(-mv.z, 40.0) - 0.65, 0.0, 1.0));
        gl_PointSize = cssPx * uDpr;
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
  let lastFwWall = performance.now();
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
    const n = Math.floor(380 * scale);
    const start = allocTrails(n);
    const baseSpeed = 31 * scale;
    for (let k = 0; k < n; k++) {
      const i = (start + k) % MAX_TRAILS;
      const [dx, dy, dz] = randomSphereDir();
      // 主球壳速度有适度离散（±12%）+ 12% 更快的破壳星：形成有层次的外瓣，而非均匀毛线球
      const speed = baseSpeed * (k % 8 === 0 ? 1.1 + Math.random() * 0.08 : 0.84 + Math.random() * 0.13);
      const isStrobe = Math.random() < strobeRatio;
      const life = (isStrobe ? 2.5 : 2.2) + Math.random() * 0.55;
      writeTrail(burstSys, i, c.x, c.y, c.z, dx * speed, dy * speed, dz * speed, c1, c2, life, 0.52 + Math.random() * 0.14, isStrobe ? 1 : 0, 3.4, 1.12, 0.82);
    }
    // 内芯锦冠副星：数量收敛到 42 颗、延迟展开感（较低初速配低亮度，杜绝起爆白饼）
    const innerN = Math.floor(42 * scale);
    const innerStart = allocTrails(innerN);
    for (let k = 0; k < innerN; k++) {
      const i = (innerStart + k) % MAX_TRAILS;
      const [dx, dy, dz] = randomSphereDir();
      const sp = 17 * scale * (0.88 + Math.random() * 0.22);
      writeTrail(burstSys, i, c.x, c.y, c.z, dx * sp, dy * sp, dz * sp, [0.95, 0.36, 0.12], [0.62, 0.2, 0.05], 1.55 + Math.random() * 0.3, 0.42, 0, 3.0, 1.2, 0.8);
    }
  }

  function burstWillow(c, scale = 1) {
    const n = Math.floor(290 * scale);
    const start = allocTrails(n);
    const goldA = [1.24, 0.78, 0.24];
    const goldB = [0.56, 0.25, 0.05];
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

  // 扇形礼炮齐射：从水面/桥面原点直接向上喷射金色彗星扇面（不等火箭，起爆瞬间成形）
  function burstFan({ origin = { x: 0, y: 2, z: -40 }, count = 16, spreadDeg = 68, baseAngleDeg = 90, speed = 38, paletteKey = "champagne", scale = 1 } = {}) {
    const [c1, c2] = PALETTES[paletteKey] || PALETTES.champagne;
    const n = Math.max(6, Math.round(count * (scale > 0.9 ? 1 : 0.85)));
    // 每根彗尾由主粗尾 + 2 颗伴生金尾组成，扇骨清晰有秩序，绝不糊成白网
    const perArm = 2;
    const start = allocTrails(n * perArm);
    const spreadRad = (spreadDeg * Math.PI) / 180;
    const baseRad = (baseAngleDeg * Math.PI) / 180;
    const oy = origin.y ?? 2;
    for (let k = 0; k < n; k++) {
      const u = n > 1 ? k / (n - 1) : 0.5;
      const a = baseRad - spreadRad * 0.5 + spreadRad * u;
      const sp = speed * (0.92 + 0.16 * Math.sin(u * Math.PI)) * (0.97 + Math.random() * 0.06);
      const vx = Math.cos(a) * sp;
      const vy = Math.sin(a) * sp;
      for (let p = 0; p < perArm; p++) {
        const i = (start + k * perArm + p) % MAX_TRAILS;
        const off = p === 0 ? 1.0 : 0.93 + Math.random() * 0.05;
        const colA = p === 0 ? [c1[0] * 1.25, c1[1] * 1.22, c1[2] * 1.15] : c2;
        const colB = p === 0 ? c2 : [c2[0] * 0.7, c2[1] * 0.6, c2[2] * 0.5];
        writeTrail(burstSys, i, origin.x, oy, origin.z, vx * off, vy * off, (Math.random() - 0.5) * 2.2, colA, colB, 1.9 + Math.random() * 0.35, 0.62 + Math.random() * 0.12, 2, 14.0, 1.35, p === 0 ? 1.08 : 0.72);
      }
    }
  }

  // 同心彩色圆环礼花（日式经典丸物圆环，视觉秩序感极强）
  function burstRing(c, { rings = 2, paletteKeys = ["gold", "crimsonGold", "champagne"], radius = 30, scale = 1, rotationDeg = 0 } = {}) {
    const perRing = 110;
    const tiltDeg = 52;
    const ct = Math.cos((tiltDeg * Math.PI) / 180), st = Math.sin((tiltDeg * Math.PI) / 180);
    for (let r = 0; r < rings; r++) {
      const [c1, c2] = PALETTES[paletteKeys[r % paletteKeys.length]] || PALETTES.gold;
      const start = allocTrails(perRing);
      const rad = radius * scale * (rings === 1 ? 1 : 1 - (r / rings) * 0.55);
      const rot = (rotationDeg * Math.PI) / 180 + r * 0.5;
      for (let k = 0; k < perRing; k++) {
        const i = (start + k) % MAX_TRAILS;
        const a = (k / perRing) * Math.PI * 2 + rot;
        const lx = Math.cos(a) * rad * 1.06;
        const ly = Math.sin(a) * rad;
        const lz = 0;
        // 3D 倾斜椭圆环：绕 X 轴倾斜 52°，内外圈倾角相反，形成立体星球环结构
        const dirSign = r % 2 === 0 ? 1 : -1;
        const vx = lx;
        const vy = ly * ct * dirSign;
        const vz = ly * st;
        const bright = c1.map(v => v * 1.35);
        writeTrail(burstSys, i, c.x, c.y, c.z, vx, vy, vz, bright, c2, 2.4 + Math.random() * 0.2, 0.48, 0, 2.0, 1.85, 1.18);
      }
    }
  }

  // 宽幅金丝垂柳瀑布（横向大幅展开、长垂尾如金色瀑布铺满江面上空）
  function burstWillowCurtain(c, scale = 1) {
    const n = Math.floor(440 * scale);
    const start = allocTrails(n);
    for (let k = 0; k < n; k++) {
      const i = (start + k) % MAX_TRAILS;
      // 横向羽化高斯分布，让帘体横向宽广
      const gx = (Math.random() + Math.random() + Math.random() - 1.5) * 26 * scale;
      const gy = (Math.random() - 0.35) * 12 * scale;
      const gz = (Math.random() - 0.5) * 14 * scale;
      const goldA = [1.42, 0.92, 0.32];
      const goldB = [0.62, 0.26, 0.05];
      writeTrail(burstSys, i, c.x, c.y, c.z, gx, gy, gz, goldA, goldB, 3.6 + Math.random() * 0.7, 1.9 + Math.random() * 0.3, 2, 6.8, 0.55, 0.86);
    }
  }

  // ---------------- 文字烟花采样（紧凑字形包围盒 + 等距网格采样，笔画不断笔不跳点） ----------------
  const textCache = new Map();
  function sampleTextPoints(text) {
    if (textCache.has(text)) return textCache.get(text);
    const cw = 1024, ch = 280;
    const cv = document.createElement("canvas");
    cv.width = cw; cv.height = ch;
    const ctx = cv.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    // 粗壮衬线字重确保烟花点阵连笔不断
    ctx.font = "800 198px Didot, 'Bodoni MT', Georgia, 'Times New Roman', serif";
    ctx.fillText(text, cw / 2, ch / 2 + 8);
    const img = ctx.getImageData(0, 0, cw, ch).data;

    let minX = cw, maxX = 0, minY = ch, maxY = 0;
    for (let y = 0; y < ch; y++) {
      for (let x = 0; x < cw; x++) {
        if (img[(y * cw + x) * 4 + 3] > 128) {
          if (x < minX) minX = x; if (x > maxX) maxX = x;
          if (y < minY) minY = y; if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX <= minX || maxY <= minY) { minX = 100; maxX = 924; minY = 60; maxY = 220; }

    // 在字形真实包围盒内做规则网格采样（每个笔画格独立判定），保证字形连续锐利、无跳点星沙
    const boxW = maxX - minX, boxH = maxY - minY;
    const pts = [];
    const gx = 150, gy = Math.max(30, Math.round((150 * boxH) / boxW));
    for (let j = 0; j < gy; j++) {
      const y = Math.round(minY + ((j + 0.5) / gy) * boxH);
      for (let i = 0; i < gx; i++) {
        const x = Math.round(minX + ((i + 0.5) / gx) * boxW);
        // 格内 3×3 子采样判亮比例，边缘抗锯齿平滑
        let hits = 0, tot = 0;
        for (const oy of [-2, 0, 2]) for (const ox of [-2, 0, 2]) {
          const xx = Math.max(0, Math.min(cw - 1, x + ox));
          const yy = Math.max(0, Math.min(ch - 1, y + oy));
          tot++;
          if (img[(yy * cw + xx) * 4 + 3] > 110) hits++;
        }
        const cover = hits / tot;
        if (cover >= 0.34) pts.push([x, y, cover]);
      }
    }
    const res = { pts, minX, maxX, minY, maxY, boxW, boxH };
    textCache.set(text, res);
    return res;
  }

  let centerGuardUntil = 0;
  const textGuardCenter = new THREE.Vector3(0, 136, -112);
  let textGuardHalfW = 50, textGuardHalfH = 24;

  function burstText(c, text = "2027", scale = 1) {
    centerGuardUntil = nowTime + 8.5;
    textGuardCenter.copy(c);
    const { pts, minX, minY, maxX, boxW, boxH } = sampleTextPoints(text);
    const n = Math.min(pts.length, MAX_TEXT);
    const stride = pts.length > MAX_TEXT ? pts.length / MAX_TEXT : 1;
    const worldW = 92 * scale;
    const worldH = (boxH / boxW) * worldW;
    textGuardHalfW = worldW * 0.44;
    textGuardHalfH = worldH * 0.52 + 3;
    for (let k = 0; k < n; k++) {
      const idx = (tCursor + k) % MAX_TEXT;
      const [px, py, cover] = pts[Math.floor(k * stride)];
      const tx = c.x + ((px - minX) / boxW - 0.5) * worldW;
      const ty = c.y + (0.5 - (py - minY) / boxH) * worldH;
      tPos[idx * 3] = tx; tPos[idx * 3 + 1] = ty; tPos[idx * 3 + 2] = c.z;

      // 起点：目标位置向镜头方向（+Z）拉出 22~48m，并带少量横向扩散（外圈星体飞近再定形成字）
      const dirX = (px - (minX + boxW * 0.5)) / (boxW * 0.5);
      const dirY = -((py - (minY + boxH * 0.5)) / boxH) * 2.0;
      const spreadX = 5.5 + Math.random() * 6.0;
      const spreadY = 4.0 + Math.random() * 4.5;
      tStart[idx * 3] = tx + dirX * spreadX + (Math.random() - 0.5) * 5;
      tStart[idx * 3 + 1] = ty + dirY * spreadY + (Math.random() - 0.3) * 5;
      tStart[idx * 3 + 2] = c.z + 26 + Math.random() * 26;

      // 字芯香槟金白、外缘暖金，线性亮度温和不叠成死白团（约 0.95~1.35）
      const isCore = cover > 0.7;
      tCol[idx * 3] = isCore ? 1.28 : 1.06;
      tCol[idx * 3 + 1] = isCore ? 1.0 : 0.74;
      tCol[idx * 3 + 2] = isCore ? 0.64 : 0.32;
      tData[idx * 2] = nowTime + (Math.random() * 0.18); // 极轻微先后错开成星雨
      tData[idx * 2 + 1] = 13.5 + Math.random() * 1.2;
    }
    tCursor = (tCursor + n) % MAX_TEXT;
    tDirty = true;
  }


  // 真空间净空：文字存活期内任何烟花炸点不得落入文字包络 + 烟花爆炸半径保护区
  function isInsideTextGuard(x, y, margin = 6) {
    if (nowTime >= centerGuardUntil) return false;
    return Math.abs(x - textGuardCenter.x) < textGuardHalfW + margin && Math.abs(y - textGuardCenter.y) < textGuardHalfH + margin * 0.65;
  }

  function guardedTarget(t) {
    const tx = t.x, ty = t.y;
    if (nowTime >= centerGuardUntil) return t;
    const dx = tx - textGuardCenter.x;
    const dy = ty - textGuardCenter.y;
    const hw = textGuardHalfW + 8, hh = textGuardHalfH + 4;
    if (Math.abs(dx) < hw && Math.abs(dy) < hh) {
      // 横向轻轻推到文字左/右外侧最近边缘，保留同一高度层次
      const side = dx >= 0 ? 1 : -1;
      t.x = textGuardCenter.x + side * (hw + Math.random() * 22);
      t.y = ty + (Math.random() - 0.5) * 10;
    }
    return t;
  }

  // ---------------- 火箭弹（连续贝塞尔弧光带） ----------------
  const rockets = [];
  const scheduled = [];
  let rocketSlotCursor = 0;
  const rocketSlotFreeAt = new Float32Array(ROCKET_RIBBON_MAX);

  function launch({ type = "peony", target, scale = 1, paletteKey, start, delay = 0, duration, unguarded = false }) {
    const rawTarget = target.clone ? target.clone() : new THREE.Vector3(target.x, target.y, target.z);
    const safeTarget = unguarded ? rawTarget : guardedTarget(rawTarget);
    const item = {
      type,
      target: safeTarget,
      scale,
      paletteKey: paletteKey || PALETTE_KEYS[Math.floor(Math.random() * PALETTE_KEYS.length)],
      start: start
        ? start.clone ? start.clone() : new THREE.Vector3(start.x, start.y, start.z)
        : new THREE.Vector3(safeTarget.x * 0.72 + (Math.random() - 0.5) * 10, 2.0, safeTarget.z + 34 + Math.random() * 16),
      elapsed: -Math.max(0, delay),
      ribbonWritten: false,
      ribbonSlot: -1,
    };
    item.duration = duration || THREE.MathUtils.clamp(item.start.distanceTo(item.target) / 95, 0.8, 1.25);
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

  /** 为离屏海报定格一帧完全收敛的文字烟花；返回恢复函数，不改动文字保护状态 */
  function burstFrozenText(position, text = "2027", scale = 1) {
    const c = position.clone ? position : new THREE.Vector3(position.x, position.y, position.z);
    const { pts, minX, minY, boxW, boxH } = sampleTextPoints(text);
    const n = Math.min(pts.length, MAX_TEXT);
    const stride = pts.length > MAX_TEXT ? pts.length / MAX_TEXT : 1;
    const worldW = 92 * scale;
    const worldH = (boxH / boxW) * worldW;
    const slot0 = tCursor;
    const saved = [];
    for (let k = 0; k < n; k++) {
      const idx = (slot0 + k) % MAX_TEXT;
      saved.push({
        idx,
        pos: tPos.slice(idx * 3, idx * 3 + 3),
        start: tStart.slice(idx * 3, idx * 3 + 3),
        col: tCol.slice(idx * 3, idx * 3 + 3),
        data: tData.slice(idx * 2, idx * 2 + 2),
      });
      const [px, py, cover] = pts[Math.floor(k * stride)];
      const tx = c.x + ((px - minX) / boxW - 0.5) * worldW;
      const ty = c.y + (0.5 - (py - minY) / boxH) * worldH;
      tPos[idx * 3] = tx; tPos[idx * 3 + 1] = ty; tPos[idx * 3 + 2] = c.z;
      tStart[idx * 3] = tx; tStart[idx * 3 + 1] = ty; tStart[idx * 3 + 2] = c.z;
      tCol[idx * 3] = cover > 0.7 ? 1.62 : 1.32;
      tCol[idx * 3 + 1] = cover > 0.7 ? 1.24 : 0.92;
      tCol[idx * 3 + 2] = cover > 0.7 ? 0.76 : 0.42;
      tData[idx * 2] = nowTime - 3.0; // age 3s -> 完全收敛 k=1
      tData[idx * 2 + 1] = 60.0;      // 渲染期间不消散
    }
    tCursor = (slot0 + n) % MAX_TEXT;
    tDirty = true;
    return () => {
      for (const s of saved) {
        tPos.set(s.pos, s.idx * 3);
        tStart.set(s.start, s.idx * 3);
        tCol.set(s.col, s.idx * 3);
        tData.set(s.data, s.idx * 2);
      }
      tCursor = slot0;
      tDirty = true;
    };
  }

  return {
    burstFrozenText,
    burstFan,
    /** 扇形火箭齐射：每组多发火箭从同一江面发射台沿不同弧线同时升空，在 1 秒后在天空中排成一排齐爆 */
    rocketFanSalvo({ origins = [-120, 0, 120], perGroup = 4, paletteKeys = ["gold", "champagne", "crimsonGold"], targetY = 116, scale = 1.08 } = {}) {
      origins.forEach((ox, gi) => {
        const pk = paletteKeys[gi % paletteKeys.length];
        for (let k = 0; k < perGroup; k++) {
          const u = perGroup === 1 ? 0.5 : k / (perGroup - 1);
          const tx = ox + (u - 0.5) * 76;
          const ty = targetY + Math.sin(u * Math.PI) * 18 + (gi % 2) * 10;
          const tz = -108 - Math.random() * 16;
          const safe = guardedTarget({ x: tx, y: ty, z: tz });
          const types = ["peony", "strobe", "palm", "peony"];
          launch({
            type: types[(k + gi) % types.length],
            target: new THREE.Vector3(safe.x, safe.y, tz),
            start: new THREE.Vector3(ox, 2.0, -32),
            paletteKey: k % 2 === 0 ? pk : "champagne",
            scale: scale * (0.95 + Math.random() * 0.14),
            duration: 1.05,
            delay: 0,
          });
        }
      });
      onLaunch?.();
      onExplode?.(1.2, 1.05); // 1.05 秒后齐爆音效
    },
    burstRing,
    burstWillowCurtain,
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
      const wNow = performance.now();
      const wDt = Math.min(1.5, Math.max(0, (wNow - lastFwWall) / 1000));
      lastFwWall = wNow;
      nowTime += wDt; // 烟花内部推进使用真实墙钟，保证任何帧率下按时聚字/绽放
      sharedUniforms.uTime.value = nowTime;
      tMat.uniforms.uTime.value = nowTime;
      if (renderer) {
        const dpr = renderer.getPixelRatio();
        tMat.uniforms.uDpr.value = dpr;
        if (Math.abs(sharedUniforms.uDpr.value - dpr) > 0.001) sharedUniforms.uDpr.value = dpr;
        renderer.getDrawingBufferSize(size);
        sharedUniforms.uResolution.value.copy(size);
      }

      for (let i = scheduled.length - 1; i >= 0; i--) {
        scheduled[i].at -= wDt;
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
        r.elapsed += wDt;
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
    isTextProtectedAt(x, y, margin) { return isInsideTextGuard(x, y, margin); },
    setDpr(dpr) {
      sharedUniforms.uDpr.value = dpr;
      tMat.uniforms.uDpr.value = dpr;
    },
  };
}
