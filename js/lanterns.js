import * as THREE from "three";

/**
 * 江畔孔明灯系统：
 *  - 梨形/水滴形传统天灯轮廓（Lathe 旋转体，底口收口、腹部饱满、顶部圆润）
 *  - 自定义纸灯透光 Shader：底部火源向上透射衰减、宣纸云纹与纤维、竹篾横圈暗影、底部深色竹圈包边
 *  - 不透明发光纸面 + 后期自然 Bloom 辉光（不使用任何假光斑贴图）
 *  - 远景常驻灯群（随风斜升、落地重新点亮撑开）+ 近景亲手放灯对象池 + 挥手灯海共鸣
 */

const AMBIENT_COUNT = 112;
const HERO_POOL = 24;
const TRAIL_MAX = 900;

const lanternVertex = /* glsl */ `
  attribute vec2 aLamp; // x: 亮度倍率, y: 随机种子
  varying vec2 vUv;
  varying vec3 vLocal;
  varying vec3 vWorld;
  varying vec3 vNormalW;
  varying vec2 vLamp;
  void main() {
    vUv = uv;
    vLocal = position;
    vLamp = aLamp;
    vec4 wp = vec4(position, 1.0);
    #ifdef USE_INSTANCING
      wp = instanceMatrix * wp;
      vNormalW = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
    #else
      vNormalW = normalize(mat3(modelMatrix) * normal);
    #endif
    wp = modelMatrix * wp;
    vWorld = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const lanternFragment = /* glsl */ `
  uniform float uTime;
  varying vec2 vUv;
  varying vec3 vLocal;
  varying vec3 vWorld;
  varying vec3 vNormalW;
  varying vec2 vLamp;

  float hash21(vec2 p) {
    p = fract(p * vec2(234.34, 435.345));
    p += dot(p, p + 34.23);
    return fract(p.x * p.y);
  }
  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
               mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y);
  }

  void main() {
    float seed = vLamp.y;
    float intensity = vLamp.x;
    float t = uTime;

    // 高度参数：0 = 底部开口，1 = 顶部收口
    float h = clamp((vLocal.y + 0.60) / 1.33, 0.0, 1.0);

    // 火光在底部中央跳动，随时间轻微摇晃
    float flicker = 0.92 + 0.06 * sin(t * 9.0 + seed * 20.0) + 0.04 * sin(t * 23.0 + seed * 7.0);
    vec3 firePos = vec3(0.0, -0.52, 0.0);

    // 纸面到火源的距离（水平距离权重略大，模拟光源球对称照射）
    float dFire = length(vec3(vLocal.x * 1.05, (vLocal.y + 0.52) * 0.8, vLocal.z * 1.05));
    float transmit = exp(-dFire * 1.65) * 0.75 + exp(-dFire * dFire * 6.0) * 0.9;

    // 宣纸云纹与细纤维纹理
    float paperCloud = noise(vUv * vec2(16.0, 11.0) + seed * 13.0);
    float paperFine = noise(vUv * vec2(64.0, 42.0) + seed * 31.0);
    float pleat = sin(vUv.x * 6.283185 * 22.0 + seed * 6.0) * 0.5 + 0.5; // 纵向折痕（22 折）
    float paperTex = 0.9 + paperCloud * 0.13 + paperFine * 0.07 + pleat * 0.035;

    // 竹篾骨架：线宽随屏幕像素导数钳制（至少可分辨宽度），避免远景亚像素消失
    float fwY = max(fwidth(vUv.y), 0.0015);
    float ringW = max(0.006, fwY * 1.1);
    float midRing = exp(-pow((vUv.y - 0.34) / ringW, 2.0)) + exp(-pow((vUv.y - 0.68) / (ringW * 0.85), 2.0)) * 0.7;
    float ribW = max(0.005, fwidth(vUv.x) * 1.2);
    float bambooRibs = exp(-pow((abs(fract(vUv.x * 10.0) - 0.5) - 0.5) / max(ribW * 6.2831, 0.02), 2.0));
    float bottomRim = smoothstep(0.045, 0.012, vUv.y);
    float topRim = smoothstep(0.96, 0.995, vUv.y);
    float crossX = exp(-pow((fract(vUv.x * 2.0) - 0.5) / max(0.014, fwidth(vUv.x) * 1.4), 2.0)) * smoothstep(0.11, 0.02, vUv.y);

    // 柿子橘红 → 暖金橙 → 深橘红顶盖的经典天灯色彩过渡
    vec3 cBottom = vec3(1.25, 0.62, 0.18);
    vec3 cMid = vec3(1.05, 0.34, 0.06);
    vec3 cTop = vec3(0.52, 0.1, 0.02);
    vec3 paperColor = mix(cBottom, cMid, smoothstep(0.08, 0.46, h));
    paperColor = mix(paperColor, cTop, smoothstep(0.42, 0.98, h));

    // 底部火源透纸强光进入 HDR（触发柔和自然 Bloom），顶部保持温润深橘红
    float coreGlow = exp(-dFire * dFire * 8.5);
    float lightFalloff = 0.26 + 1.05 * transmit + 1.15 * coreGlow + 0.1 * pow(1.0 - h, 2.0);
    float brightness = lightFalloff * flicker * intensity;

    vec3 col = paperColor * brightness * paperTex;
    float hotCore = exp(-dFire * dFire * 36.0);
    col += vec3(1.3, 0.72, 0.24) * hotCore * 0.42 * intensity;

    col *= 1.0 - midRing * 0.42 - bambooRibs * 0.24 - crossX * 0.28;
    col = mix(col, vec3(0.2, 0.07, 0.02), bottomRim * 0.8);
    col *= 1.0 - topRim * 0.32;
    // 软饱和：纸面最高亮度温和封顶（保持柿橘红纸灯质感，不烧成白炽灯泡）
    col = col / (1.0 + col * 0.28);
    col = min(col, vec3(1.85, 0.98, 0.34));

    gl_FragColor = vec4(col, 1.0);
  }
`;

export function createLanterns(scene) {
  // 梨形天灯轮廓（y 从 -0.55 底口到 +0.60 顶部）
  const profile = [
    new THREE.Vector2(0.215, -0.60),
    new THREE.Vector2(0.255, -0.57),
    new THREE.Vector2(0.305, -0.47),
    new THREE.Vector2(0.355, -0.28),
    new THREE.Vector2(0.385, -0.06),
    new THREE.Vector2(0.385, 0.16),
    new THREE.Vector2(0.355, 0.36),
    new THREE.Vector2(0.295, 0.52),
    new THREE.Vector2(0.205, 0.63),
    new THREE.Vector2(0.1, 0.70),
    new THREE.Vector2(0.0, 0.73),
  ];
  const geo = new THREE.LatheGeometry(profile, 36);
  geo.scale(0.9, 1.18, 0.9);

  const lampAttr = new THREE.InstancedBufferAttribute(new Float32Array(AMBIENT_COUNT * 2), 2);
  lampAttr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute("aLamp", lampAttr);

  const uniforms = { uTime: { value: 0 } };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: lanternVertex,
    fragmentShader: lanternFragment,
  });


  // 简单合并多个 BufferGeometry（position/normal/uv + index）为单个非索引 BufferGeometry
  function mergeToNonIndexed(geos) {
    const posList = [];
    const normList = [];
    const uvList = [];
    for (const g of geos) {
      const ng = g.index ? g.toNonIndexed() : g;
      const p = ng.attributes.position.array;
      const n = ng.attributes.normal ? ng.attributes.normal.array : new Float32Array(p.length);
      const u = ng.attributes.uv ? ng.attributes.uv.array : new Float32Array((p.length / 3) * 2);
      for (let i = 0; i < p.length; i++) posList.push(p[i]);
      for (let i = 0; i < n.length; i++) normList.push(n[i]);
      for (let i = 0; i < u.length; i++) uvList.push(u[i]);
      if (ng !== g) ng.dispose();
      g.dispose();
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute("position", new THREE.Float32BufferAttribute(posList, 3));
    out.setAttribute("normal", new THREE.Float32BufferAttribute(normList, 3));
    out.setAttribute("uv", new THREE.Float32BufferAttribute(uvList, 2));
    return out;
  }
  function makeBambooBaseGeo() {
    const ring = new THREE.TorusGeometry(0.222, 0.02, 8, 32);
    ring.rotateX(Math.PI / 2);
    ring.translate(0, -0.60, 0);
    const barA = new THREE.BoxGeometry(0.42, 0.016, 0.024);
    barA.translate(0, -0.602, 0);
    const barB = new THREE.BoxGeometry(0.024, 0.016, 0.42);
    barB.translate(0, -0.602, 0);
    return mergeToNonIndexed([ring, barA, barB]);
  }

  const baseGeo = makeBambooBaseGeo();
  const baseMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.34, 0.16, 0.05) });
  const mesh = new THREE.InstancedMesh(geo, mat, AMBIENT_COUNT);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  scene.add(mesh);
  const baseMesh = new THREE.InstancedMesh(baseGeo, baseMat, AMBIENT_COUNT);
  baseMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  baseMesh.frustumCulled = false;
  scene.add(baseMesh);

  // ---------------- 近景亲手放的灯（独立 Mesh 池，方便精细控制与特写） ----------------
  const heroGeo = geo.clone();
  const heroLampAttr = new THREE.InstancedBufferAttribute(new Float32Array(HERO_POOL * 2), 2);
  heroLampAttr.setUsage(THREE.DynamicDrawUsage);
  heroGeo.setAttribute("aLamp", heroLampAttr);
  const heroMesh = new THREE.InstancedMesh(heroGeo, mat, HERO_POOL);
  heroMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  heroMesh.frustumCulled = false;
  scene.add(heroMesh);
  const heroBaseMesh = new THREE.InstancedMesh(baseGeo, baseMat, HERO_POOL);
  heroBaseMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  heroBaseMesh.frustumCulled = false;
  scene.add(heroBaseMesh);

  // 风向：微风自南岸吹向东北对岸（灯统一向 +x, -z 斜升）
  const wind = { x: 0.55, z: -0.72 };

  const rand = (a, b) => a + Math.random() * (b - a);

  const ambient = [];
  for (let i = 0; i < AMBIENT_COUNT; i++) {
    const layer = Math.random();
    ambient.push({
      x: rand(-170, 170),
      y: layer < 0.75 ? rand(16, 86) : rand(8, 24),
      z: rand(-88, -8),
      baseScale: rand(0.85, 1.5),
      rise: rand(0.85, 1.75),
      phase: rand(0, Math.PI * 2),
      swayAmp: rand(0.4, 1.4),
      spin: rand(-0.22, 0.22),
      age: rand(0, 20),
      seed: Math.random(),
      brightness: rand(0.82, 1.15),
    });
  }

  const heroes = [];
  for (let i = 0; i < HERO_POOL; i++) {
    heroes.push({
      active: false,
      age: 0,
      life: 42,
      startPos: new THREE.Vector3(),
      pos: new THREE.Vector3(0, -50, 0),
      targetScale: 3.0,
      riseSpeed: 2.2,
      seed: Math.random(),
      phase: rand(0, 6.28),
      trailAcc: 0,
    });
  }
  let heroCursor = 0;

  // ---------------- 金色星尘尾迹粒子 ----------------
  const trailGeo = new THREE.BufferGeometry();
  const tPos = new Float32Array(TRAIL_MAX * 3);
  const tLife = new Float32Array(TRAIL_MAX);
  const tSeed = new Float32Array(TRAIL_MAX);
  const trailVel = new Float32Array(TRAIL_MAX * 3);
  for (let i = 0; i < TRAIL_MAX; i++) {
    tPos[i * 3 + 1] = -500;
    tLife[i] = 0;
    tSeed[i] = Math.random();
  }
  trailGeo.setAttribute("position", new THREE.BufferAttribute(tPos, 3).setUsage(THREE.DynamicDrawUsage));
  trailGeo.setAttribute("aLife", new THREE.BufferAttribute(tLife, 1).setUsage(THREE.DynamicDrawUsage));
  trailGeo.setAttribute("aSeed", new THREE.BufferAttribute(tSeed, 1));

  const trailMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uDpr: { value: Math.min(window.devicePixelRatio || 1, 2) } },
    vertexShader: /* glsl */ `
      attribute float aLife;
      attribute float aSeed;
      uniform float uDpr;
      varying float vLife;
      varying float vSeed;
      void main() {
        vLife = aLife;
        vSeed = aSeed;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = aLife > 0.0 ? (2.0 + aSeed * 1.4) * uDpr * (42.0 / max(-mv.z, 1.0)) : 0.0;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vLife;
      varying float vSeed;
      void main() {
        if (vLife <= 0.0) discard;
        float d = length(gl_PointCoord - 0.5);
        float a = smoothstep(0.5, 0.0, d) * pow(vLife, 1.9) * 0.7;
        vec3 col = mix(vec3(1.0, 0.42, 0.1), vec3(1.0, 0.68, 0.26), vSeed);
        gl_FragColor = vec4(col * 1.15 * a, a);
      }
    `,
  });
  const trailPoints = new THREE.Points(trailGeo, trailMat);
  trailPoints.frustumCulled = false;
  scene.add(trailPoints);
  let trailCursor = 0;

  function spawnTrail(x, y, z, spread = 0.25) {
    const i = trailCursor;
    trailCursor = (trailCursor + 1) % TRAIL_MAX;
    tPos[i * 3] = x + (Math.random() - 0.5) * spread;
    tPos[i * 3 + 1] = y;
    tPos[i * 3 + 2] = z + (Math.random() - 0.5) * spread;
    trailVel[i * 3] = (Math.random() - 0.5) * 0.4;
    trailVel[i * 3 + 1] = -0.5 - Math.random() * 0.8;
    trailVel[i * 3 + 2] = (Math.random() - 0.5) * 0.4;
    tLife[i] = 1.0;
  }

  let seaBoost = 0;

  const dummy = new THREE.Object3D();

  function writeLanternMatrix(i, targetMesh, attrArray, x, y, z, scale, rotY, tiltX, tiltZ, bright, seed) {
    dummy.position.set(x, y, z);
    dummy.rotation.set(tiltX, rotY, tiltZ);
    dummy.scale.set(scale, scale, scale);
    dummy.updateMatrix();
    targetMesh.setMatrixAt(i, dummy.matrix);
    if (targetMesh === mesh) baseMesh.setMatrixAt(i, dummy.matrix);
    else heroBaseMesh.setMatrixAt(i, dummy.matrix);
    attrArray[i * 2] = bright;
    attrArray[i * 2 + 1] = seed;
  }

  return {
    mesh,
    update(dt, t) {
      uniforms.uTime.value = t;
      seaBoost = Math.max(0, seaBoost - dt * 0.32);
      const speedMul = 1 + seaBoost * 2.4;

      // 远景灯群
      for (let i = 0; i < AMBIENT_COUNT; i++) {
        const L = ambient[i];
        L.age += dt;
        L.y += L.rise * dt * speedMul;
        L.x += wind.x * dt * L.rise * 0.65 * speedMul;
        L.z += wind.z * dt * L.rise * 0.5 * speedMul;

        // 点亮撑开动画：前 3 秒从折起小团展开为饱满天灯
        const unfold = THREE.MathUtils.smoothstep(L.age, 0, 3.2);
        const s = L.baseScale * (0.06 + 0.94 * unfold);

        if (L.y > 102 || L.x > 225) {
          L.y = rand(1.0, 4.0);
          L.x = rand(-170, 140);
          L.z = rand(-88, -12);
          L.age = 0;
        }

        const sway = Math.sin(t * 0.65 + L.phase) * L.swayAmp;
        const bob = Math.cos(t * 0.5 + L.phase * 1.3) * 0.35;
        writeLanternMatrix(
          i,
          mesh,
          lampAttr.array,
          L.x + sway,
          L.y + bob,
          L.z + Math.cos(t * 0.42 + L.phase) * 0.4,
          s,
          t * L.spin + L.phase,
          Math.sin(t * 0.7 + L.phase) * 0.06,
          Math.cos(t * 0.55 + L.phase) * 0.07,
          L.brightness * (1 + seaBoost * 0.85) * Math.min(1, L.age * 0.8 + 0.2),
          L.seed
        );
      }
      mesh.instanceMatrix.needsUpdate = true;
      lampAttr.needsUpdate = true;
      baseMesh.instanceMatrix.needsUpdate = true;

      // 近景亲手放的灯
      for (let i = 0; i < HERO_POOL; i++) {
        const H = heroes[i];
        if (!H.active) {
          writeLanternMatrix(i, heroMesh, heroLampAttr.array, 0, -300, 0, 0.001, 0, 0, 0, 0, H.seed);
          continue;
        }
        H.age += dt;
        const unfold = THREE.MathUtils.smoothstep(H.age, 0, 2.6);
        const s = H.targetScale * (0.16 + 0.84 * unfold);
        // 先慢后稳的升空速度曲线
        const accel = 0.55 + 0.45 * Math.min(1, H.age / 4.5);
        H.pos.y += H.riseSpeed * accel * dt * (1 + seaBoost * 1.4);
        H.pos.x += (wind.x * 0.55 + Math.sin(t * 0.55 + H.phase) * 0.45) * dt * Math.min(1, H.age / 3);
        H.pos.z += (wind.z * 0.85 - H.age * 0.05) * dt * Math.min(1, H.age / 2.5);

        const swayX = Math.sin(t * 0.85 + H.phase) * 0.55 * Math.min(1, H.age / 2);
        const swayZ = Math.cos(t * 0.62 + H.phase) * 0.3 * Math.min(1, H.age / 2);
        writeLanternMatrix(
          i,
          heroMesh,
          heroLampAttr.array,
          H.pos.x + swayX,
          H.pos.y,
          H.pos.z + swayZ,
          s,
          t * 0.18 + H.phase,
          Math.sin(t * 0.9 + H.phase) * 0.045,
          Math.cos(t * 0.75 + H.phase) * 0.05,
          (1.08 + seaBoost * 0.7) * Math.min(1, H.age * 1.4 + 0.3),
          H.seed
        );

        H.trailAcc += dt;
        if (H.trailAcc > 0.07 && H.pos.y < 92 && H.age < 16) {
          H.trailAcc = 0;
          spawnTrail(H.pos.x + swayX, H.pos.y - 0.62 * s, H.pos.z + swayZ, s * 0.38);
        }

        if (H.age > H.life || H.pos.y > 118) {
          H.active = false;
        }
      }
      heroMesh.instanceMatrix.needsUpdate = true;
      heroLampAttr.needsUpdate = true;
      heroBaseMesh.instanceMatrix.needsUpdate = true;

      // 尾迹粒子衰减
      for (let i = 0; i < TRAIL_MAX; i++) {
        if (tLife[i] > 0) {
          tLife[i] = Math.max(0, tLife[i] - dt * 1.35);
          tPos[i * 3] += trailVel[i * 3] * dt + wind.x * dt * 0.3;
          tPos[i * 3 + 1] += trailVel[i * 3 + 1] * dt;
          tPos[i * 3 + 2] += trailVel[i * 3 + 2] * dt;
          if (tLife[i] <= 0) tPos[i * 3 + 1] = -500;
        }
      }
      trailGeo.attributes.position.needsUpdate = true;
      trailGeo.attributes.aLife.needsUpdate = true;
    },

    /**
     * 放一盏近景心愿灯：从江面或观众前方水面亮起、撑开，缓缓升向夜空。
     * origin 可选 { x, z }（世界坐标江面位置）；默认在镜头前江心偏近处。
     */
    release({ x, z } = {}) {
      // 优先挑选空闲槽位，避免连点覆盖正在升空的灯（只有满池时才复用最老的一盏）
      let slot = -1;
      for (let k = 0; k < HERO_POOL; k++) {
        const idx = (heroCursor + k) % HERO_POOL;
        if (!heroes[idx].active) { slot = idx; break; }
      }
      if (slot < 0) slot = heroCursor;
      heroCursor = (slot + 1) % HERO_POOL;
      const H = heroes[slot];
      H.active = true;
      H.age = 0;
      H.seed = Math.random();
      H.startPos.set(
        x != null ? THREE.MathUtils.clamp(x, -95, 110) : rand(-26, 26),
        0.9,
        z != null ? THREE.MathUtils.clamp(z, -108, 72) : rand(-36, 8)
      );
      H.pos.copy(H.startPos);
      H.targetScale = rand(1.85, 2.4);
      H.riseSpeed = rand(2.5, 3.2);
      // 初始就在江面撒一小把暖光尘
      for (let k = 0; k < 10; k++) spawnTrail(H.pos.x, H.pos.y + rand(-0.3, 0.8), H.pos.z, 0.8);
      return { x: H.pos.x, y: H.pos.y, z: H.pos.z };
    },

    /** 挥手触发：灯海整体点亮并加速升腾 */
    illuminate() {
      seaBoost = 1.0;
      // 额外放飞 5 盏近景灯形成小高潮
      for (let k = 0; k < 5; k++) {
        setTimeout(() => this.release({ x: (k - 2) * 11 + rand(-3, 3), z: rand(-24, -6) }), k * 180);
      }
    },

    get activeHeroCount() {
      return heroes.filter((h) => h.active).length;
    },
  };
}
