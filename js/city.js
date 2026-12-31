import * as THREE from "three";

/**
 * 江畔都市模块（第二版）：
 *  - 深邃蓝黑玻璃幕墙 + 低亮灯率琥珀金窗格，天际线高低错落留白
 *  - 地标主塔：连续微收分四棱摩天塔、立面暖金窗格、正立面连续 LED 长屏、金色锥顶尖针
 *  - 横跨江心的跨江斜拉桥（两座暖金泛光 A 字桥塔 + 金色拉索与桥身灯串 + 红白车流）
 *  - 两岸堤岸细金灯带、江面观光游轮、细腻暖金扫天细光束
 */

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const buildingVertex = /* glsl */ `
  attribute float aSeed;
  attribute float aTint;
  varying vec3 vWorld;
  varying vec3 vNormalW;
  varying vec2 vUv;
  varying float vSeed;
  varying float vTint;
  void main() {
    vUv = uv;
    vSeed = aSeed;
    vTint = aTint;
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

const buildingFragment = /* glsl */ `
  uniform float uTime;
  uniform float uPulse;
  varying vec3 vWorld;
  varying vec3 vNormalW;
  varying vec2 vUv;
  varying float vSeed;
  varying float vTint;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  void main() {
    vec3 n = normalize(vNormalW);
    // 正立面与侧立面受光差强化体量层次（不是平板色块）
    float sideShade = abs(n.z) > 0.5 ? 1.0 : 0.58;
    vec3 glassDark = mix(vec3(0.004, 0.009, 0.022), vec3(0.01, 0.021, 0.044), clamp(vWorld.y / 80.0, 0.0, 1.0)) * sideShade;
    vec3 col = glassDark;

    if (abs(n.y) < 0.5) {
      float along = abs(n.z) > 0.5 ? vWorld.x : vWorld.z;
      float colW = 1.32;
      float rowH = 2.35;
      float colId = floor(along / colW);
      float rowId = floor(vWorld.y / rowH);
      vec2 cell = vec2(fract(along / colW), fract(vWorld.y / rowH));

      // 结构开间竖向凹槽（每 4 窗 5.28m 一组结构分格）
      float bay = fract(along / 5.28);
      float bayGroove = clamp(step(bay, 0.022) + step(0.978, bay), 0.0, 1.0);

      // 机电设备层（约每 11 层一层百叶机房，不打窗孔）
      float mechFloor = step(10.4, mod(rowId + floor(vSeed * 7.0), 11.0));

      // 窗洞、外扩窗套 AO 与层间金属墙板
      float inWin = step(0.14, cell.x) * step(cell.x, 0.86) * step(0.24, cell.y) * step(cell.y, 0.76);
      float outer = step(0.07, cell.x) * step(cell.x, 0.93) * step(0.16, cell.y) * step(cell.y, 0.84);
      float frameBand = clamp(outer - inWin, 0.0, 1.0);

      float h = hash21(vec2(colId, rowId) + vSeed * 97.0);
      float h2 = hash21(vec2(rowId * 1.7, colId * 0.3) + vSeed * 31.0);
      float floorOcc = step(0.18, hash21(vec2(rowId, vSeed * 53.0)));
      float podiumMask = step(6.6, vWorld.y) * step(vUv.y, 0.962);

      // 窗内百叶帘遮挡高度 + 十字中梃分割窗玻璃（细节密度参照赛博朋克2077 幕墙）
      float blindTop = 0.28 + 0.48 * hash21(vec2(colId * 3.1, rowId * 1.9) + vSeed);
      float blindPass = 1.0 - step(blindTop, cell.y) * step(0.42, h2);
      float crossBar = step(abs(cell.x - 0.5), 0.022) + step(abs(cell.y - 0.52), 0.03);
      float lit = step(1.0 - (0.25 + vTint * 0.16), h) * inWin * blindPass * (1.0 - clamp(crossBar, 0.0, 1.0))
                * (1.0 - mechFloor) * floorOcc * podiumMask;

      // 色温：暖金/香槟/琥珀为主（>86%），少量冷青与霓虹粉作 2077 式立面点缀
      float cPick = hash21(vec2(colId * 0.7, rowId * 2.3) + vSeed * 11.0);
      vec3 wCol = vec3(1.06, 0.66, 0.25);
      if (cPick > 0.78) wCol = vec3(1.0, 0.86, 0.62);
      else if (cPick > 0.64) wCol = vec3(1.0, 0.46, 0.13);
      if (cPick < 0.032) wCol = vec3(0.28, 0.85, 0.88);
      else if (cPick > 0.976) wCol = vec3(1.0, 0.34, 0.52);
      col += wCol * lit * (0.34 + 0.74 * h2) * sideShade;

      // 层间金属墙板与窗套暗框、机房百叶、结构凹槽
      vec3 spandrelCol = vec3(0.014, 0.022, 0.038) * sideShade;
      col = mix(col, spandrelCol, (1.0 - outer) * podiumMask * (1.0 - mechFloor) * 0.78);
      col *= (1.0 - frameBand * 0.62);
      float louver = step(0.5, fract(vWorld.y * 3.4));
      col = mix(col, vec3(0.008, 0.012, 0.022) + vec3(0.028, 0.034, 0.048) * louver * sideShade, mechFloor * podiumMask);
      col = mix(col, col * 0.3 + vec3(0.014, 0.02, 0.034) * sideShade, bayGroove);

      // 底部商业裙房：大面积玻璃橱窗 + 竖向店招分格 + 水平霓虹灯槽
      if (vWorld.y > 0.25 && vWorld.y < 6.7) {
        float shopX = fract(along / 4.6);
        float shopGlass = step(0.08, shopX) * step(shopX, 0.92) * step(0.6, vWorld.y) * step(vWorld.y, 4.55);
        float shopOn = step(0.16, hash21(vec2(floor(along / 4.6), floor(vSeed * 100.0))));
        vec3 shopCol = vSeed > 0.5 ? vec3(1.35, 0.88, 0.42) : vec3(1.25, 0.62, 0.22);
        col += shopCol * shopGlass * shopOn * (0.42 + 0.32 * step(0.45, fract(shopX * 3.0))) * sideShade;
        float neonBar = smoothstep(4.95, 5.06, vWorld.y) * (1.0 - smoothstep(5.22, 5.34, vWorld.y));
        vec3 neonCol = vTint > 0.9 ? vec3(0.28, 1.15, 1.05) : (vTint > 0.76 ? vec3(1.3, 0.36, 0.28) : vec3(1.5, 0.96, 0.34));
        col += neonCol * neonBar * 0.85;
      }

      // 底部暖金反照与顶部细双线轮廓（细金线而非宽色带）
      col += vec3(1.0, 0.55, 0.16) * exp(-vWorld.y * 0.15) * 0.065 * sideShade;
      float rim1 = smoothstep(0.985, 0.988, vUv.y) * (1.0 - smoothstep(0.990, 0.992, vUv.y));
      float rim2 = smoothstep(0.996, 0.998, vUv.y);
      vec3 rimCol = vTint > 0.9 ? vec3(0.42, 0.8, 0.9) : vec3(1.2, 0.78, 0.3);
      col += rimCol * (rim1 * 0.45 + rim2 * 0.8) * (0.6 + uPulse * 1.1);

      float wave = sin(vWorld.y * 0.14 - uTime * 4.5 + vSeed * 6.28);
      col += vec3(1.0, 0.64, 0.2) * smoothstep(0.86, 1.0, wave) * uPulse * 0.2;
    } else {
      col = vec3(0.005, 0.008, 0.016);
    }

    float haze = smoothstep(95.0, 265.0, -vWorld.z);
    col = mix(col, vec3(0.008, 0.012, 0.026), haze * 0.72);
    gl_FragColor = vec4(col, 1.0);
  }
`;

function applyFacadeWindows(material, { tintMix = 0.2, density = 2.4 } = {}) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uFacadeTint = { value: tintMix };
    shader.uniforms.uFacadeDensity = { value: density };
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vFacWorld;\nvarying vec3 vFacNormal;")
      .replace(
        "#include <worldpos_vertex>",
        "#include <worldpos_vertex>\nvec4 fwPos = modelMatrix * vec4(transformed, 1.0);\nvFacWorld = fwPos.xyz;\nvFacNormal = normalize(mat3(modelMatrix) * objectNormal);"
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        varying vec3 vFacWorld;
        varying vec3 vFacNormal;
        uniform float uFacadeTint;
        uniform float uFacadeDensity;
        float facHash(vec2 p) { p = fract(p * vec2(127.1, 311.7)); p += dot(p, p + 19.19); return fract(p.x * p.y); }`
      )
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
        if (abs(vFacNormal.y) < 0.5) {
          float along = abs(vFacNormal.z) > 0.5 ? vFacWorld.x : vFacWorld.z;
          float colId = floor(along / uFacadeDensity);
          float rowId = floor(vFacWorld.y / 2.8);
          vec2 cell = vec2(fract(along / uFacadeDensity), fract(vFacWorld.y / 2.8));
          float hw = facHash(vec2(colId, rowId) + 3.7);
          float blind = 1.0 - step(0.35 + 0.4 * facHash(vec2(colId * 2.1, rowId) + 9.3), cell.y) * step(0.5, hw);
          float crossBar = step(abs(cell.x - 0.5), 0.028) + step(abs(cell.y - 0.5), 0.034);
          float inPane = step(0.2, cell.x) * step(cell.x, 0.8) * step(0.26, cell.y) * step(cell.y, 0.74);
          float lit = step(0.72, hw) * inPane * blind * (1.0 - clamp(crossBar, 0.0, 1.0)) * step(0.5, mod(rowId, 13.0));
          vec3 wCol = mix(vec3(1.0, 0.64, 0.26), vec3(0.6, 0.82, 1.0), uFacadeTint);
          totalEmissiveRadiance += wCol * lit * (0.3 + 0.5 * hw);
        }`
      );
  };
  return material;
}

export function createCity(scene) {
  const group = new THREE.Group();
  group.name = "city";
  scene.add(group);
  const rand = mulberry32(20271231);

  const sharedUniforms = {
    uTime: { value: 0 },
    uPulse: { value: 0 },
  };

  const boxGeo = new THREE.BoxGeometry(1, 1, 1);
  boxGeo.translate(0, 0.5, 0);
  const specs = [];

  const rows = [
    { z: -104, count: 32, hMin: 14, hMax: 32, spread: 8, xRange: [-300, 300] },
    { z: -134, count: 26, hMin: 24, hMax: 56, spread: 12, xRange: [-290, 290] },
    { z: -172, count: 24, hMin: 34, hMax: 72, spread: 14, xRange: [-320, 320] },
  ];
  for (const r of rows) {
    for (let i = 0; i < r.count; i++) {
      const t = (i + 0.5) / r.count;
      let x = THREE.MathUtils.lerp(r.xRange[0], r.xRange[1], t) + (rand() - 0.5) * 6;
      const centerBoost = Math.exp(-Math.pow((x + 10) / 90, 2));
      const w = 9 + rand() * 9;
      const d = 10 + rand() * 10;
      const h = (r.hMin + rand() * (r.hMax - r.hMin)) * (0.62 + centerBoost * 0.55);
      if (Math.abs(x + 10) < 20 && r.z > -150) {
        x += x < -10 ? -26 : 26;
      }
      specs.push({ x, z: r.z + (rand() - 0.5) * r.spread, w, h, d, seed: rand(), tint: rand() });
    }
  }

  const bGeo = boxGeo.clone();
  const seeds = new Float32Array(specs.length);
  const tints = new Float32Array(specs.length);
  specs.forEach((s, i) => { seeds[i] = s.seed; tints[i] = s.tint; });
  bGeo.setAttribute("aSeed", new THREE.InstancedBufferAttribute(seeds, 1));
  bGeo.setAttribute("aTint", new THREE.InstancedBufferAttribute(tints, 1));

  const bMat = new THREE.ShaderMaterial({
    uniforms: sharedUniforms,
    vertexShader: buildingVertex,
    fragmentShader: buildingFragment,
  });
  const buildings = new THREE.InstancedMesh(bGeo, bMat, specs.length);
  const dummy = new THREE.Object3D();
  specs.forEach((s, i) => {
    dummy.position.set(s.x, 0, s.z);
    dummy.scale.set(s.w, s.h, s.d);
    dummy.rotation.set(0, 0, 0);
    dummy.updateMatrix();
    buildings.setMatrixAt(i, dummy.matrix);
  });
  buildings.instanceMatrix.needsUpdate = true;
  buildings.frustumCulled = false;
  group.add(buildings);

  const beaconPositions = [];
  specs.forEach((s) => { if (s.h > 52) beaconPositions.push(s.x, s.h + 0.4, s.z); });
  const beaconGeo = new THREE.BufferGeometry();
  beaconGeo.setAttribute("position", new THREE.Float32BufferAttribute(beaconPositions, 3));
  const beaconMat = new THREE.PointsMaterial({
    color: new THREE.Color(1.3, 0.14, 0.1),
    size: 0.9,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0.8,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  group.add(new THREE.Points(beaconGeo, beaconMat));

  // ---------------- 建筑立体构件细节（赛博朋克2077 细节密度参照，全部实例化控制 draw calls） ----------------
  // 1) 屋顶退台阁楼层（复用窗格 ShaderMaterial，轮廓不再一刀切）
  const setbackSpecs = [];
  specs.forEach((s, idx) => {
    if (s.h > 26 && idx % 2 === 0 && Math.abs(s.x + 10) > 16) {
      setbackSpecs.push({ x: s.x, z: s.z, w: s.w * (0.6 + rand() * 0.12), d: s.d * (0.62 + rand() * 0.12), h: 6 + rand() * 9, y: s.h, seed: (s.seed + 0.37) % 1, tint: s.tint });
    }
  });
  const sGeo = bGeo.clone();
  sGeo.setAttribute("aSeed", new THREE.InstancedBufferAttribute(new Float32Array(setbackSpecs.map((s) => s.seed)), 1));
  sGeo.setAttribute("aTint", new THREE.InstancedBufferAttribute(new Float32Array(setbackSpecs.map((s) => s.tint)), 1));
  const setbacks = new THREE.InstancedMesh(sGeo, bMat, setbackSpecs.length);
  setbackSpecs.forEach((s, i) => {
    dummy.position.set(s.x, s.y, s.z);
    dummy.scale.set(s.w, s.h, s.d);
    dummy.rotation.set(0, 0, 0);
    dummy.updateMatrix();
    setbacks.setMatrixAt(i, dummy.matrix);
  });
  setbacks.instanceMatrix.needsUpdate = true;
  setbacks.frustumCulled = false;
  group.add(setbacks);

  // 2) 屋顶机电设备/冷却塔体块（建筑顶部丰富的天际线细节）
  const hvacList = [];
  for (const s of specs) {
    const count = s.h > 40 ? 3 : 2;
    for (let k = 0; k < count; k++) {
      const bw = 1.6 + rand() * 2.6, bd = 1.6 + rand() * 2.4, bh = 1.2 + rand() * 2.6;
      hvacList.push({ x: s.x + (rand() - 0.5) * s.w * 0.46, z: s.z + (rand() - 0.5) * s.d * 0.46, y: s.h + bh / 2, w: bw, h: bh, d: bd });
    }
  }
  const hvacMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: 0x1c283e, roughness: 0.62, metalness: 0.55 }), hvacList.length);
  hvacList.forEach((h, i) => {
    dummy.position.set(h.x, h.y, h.z);
    dummy.scale.set(h.w, h.h, h.d);
    dummy.rotation.set(0, 0, 0);
    dummy.updateMatrix();
    hvacMesh.setMatrixAt(i, dummy.matrix);
  });
  hvacMesh.instanceMatrix.needsUpdate = true;
  group.add(hvacMesh);

  // 3) 立面凸出竖向金属翼板（真实几何遮挡与侧光，破开平面贴图感）
  const finList = [];
  specs.forEach((s, idx) => {
    if (s.z > -156 || idx % 2 === 0) {
      const step = 2.4;
      const n = Math.floor((s.w - 1.6) / step);
      for (let k = 0; k <= n; k++) {
        const xOff = -s.w / 2 + 0.8 + k * step;
        finList.push({ x: s.x + xOff, y: s.h * 0.48 + 3.2, z: s.z + s.d / 2 + 0.28, h: s.h * 0.88 });
      }
    }
  });
  const finMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.22, 1, 0.72), new THREE.MeshStandardMaterial({ color: 0x2c3c58, roughness: 0.36, metalness: 0.78 }), finList.length);
  finList.forEach((f, i) => {
    dummy.position.set(f.x, f.y, f.z);
    dummy.scale.set(1, f.h, 1);
    dummy.rotation.set(0, 0, 0);
    dummy.updateMatrix();
    finMesh.setMatrixAt(i, dummy.matrix);
  });
  finMesh.instanceMatrix.needsUpdate = true;
  finMesh.frustumCulled = false;
  group.add(finMesh);

  // 4) 霓虹灯箱招牌（参考赛博朋克2077 立面灯箱质感：深底霓虹灯管 + 亮白灯芯 + 外发光，黑金为主少量青粉点缀）
  function makeNeonCanvas(w, h, drawFn) {
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#050913";
    ctx.fillRect(0, 0, w, h);
    // 背板细金属格栅肌理
    ctx.fillStyle = "rgba(120,150,200,0.055)";
    for (let y = 0; y < h; y += 6) ctx.fillRect(0, y, w, 1);
    drawFn(ctx, w, h);
    // 内框高光细线
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  }
  function neonBorder(ctx, w, h, color, pad = 14) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.shadowColor = color;
    ctx.shadowBlur = 18;
    ctx.lineWidth = 4.5;
    ctx.strokeRect(pad, pad, w - pad * 2, h - pad * 2);
    ctx.shadowBlur = 6;
    ctx.strokeStyle = "#fff6de";
    ctx.lineWidth = 1.6;
    ctx.strokeRect(pad, pad, w - pad * 2, h - pad * 2);
    ctx.restore();
  }
  function neonText(ctx, text, x, y, font, glow, core = "#fff7e2", blur = 18) {
    ctx.save();
    ctx.font = font;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.shadowColor = glow;
    ctx.shadowBlur = blur;
    ctx.fillStyle = glow;
    ctx.fillText(text, x, y);
    ctx.shadowBlur = 3;
    ctx.fillStyle = core;
    ctx.fillText(text, x, y);
    ctx.restore();
  }
  // 灯管式霓虹大字：描边灯管发光 + 明亮灯芯，避免粗体实心字模糊成一团光斑
  function neonGlyph(ctx, ch, x, y, font, glow, core = "#fff8ea") {
    ctx.save();
    ctx.font = font;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    ctx.shadowColor = glow;
    ctx.shadowBlur = 16;
    ctx.strokeStyle = glow;
    ctx.lineWidth = 4.2;
    ctx.strokeText(ch, x, y);
    ctx.shadowBlur = 0;
    ctx.strokeStyle = core;
    ctx.lineWidth = 1.9;
    ctx.strokeText(ch, x, y);
    ctx.restore();
  }

  const signTextures = [
    makeNeonCanvas(256, 640, (ctx, w, h) => {
      neonBorder(ctx, w, h, "#f5b942", 14);
      ctx.strokeStyle = "rgba(245,185,66,0.5)"; ctx.lineWidth = 2; ctx.strokeRect(26, 26, w - 52, h - 52);
      neonGlyph(ctx, "江", w / 2, 168, "700 126px 'Microsoft YaHei', 'PingFang SC', sans-serif", "#f5a623");
      neonGlyph(ctx, "畔", w / 2, 328, "700 126px 'Microsoft YaHei', 'PingFang SC', sans-serif", "#f5a623");
      neonText(ctx, "RIVERSIDE", w / 2, 505, "600 32px Georgia, serif", "#e8a33a", "#ffe7b8", 12);
      ctx.fillStyle = "rgba(245,185,66,0.8)"; ctx.fillRect(54, 548, w - 108, 3);
      neonText(ctx, "2027", w / 2, 584, "700 36px Georgia, serif", "#f5b942", "#fff3cf", 12);
    }),
    makeNeonCanvas(256, 640, (ctx, w, h) => {
      neonBorder(ctx, w, h, "#ff7a2e", 14);
      const chars = ["新", "年", "大", "吉"];
      chars.forEach((ch, idx) => neonGlyph(ctx, ch, w / 2, 126 + idx * 132, "700 106px 'Microsoft YaHei', 'PingFang SC', sans-serif", "#ff6a1f"));
      ctx.fillStyle = "rgba(255,138,46,0.85)"; ctx.fillRect(56, 588, w - 112, 3);
    }),
    makeNeonCanvas(512, 224, (ctx, w, h) => {
      neonBorder(ctx, w, h, "#f6c454", 12);
      neonText(ctx, "2027", w / 2, 96, "700 118px Didot, 'Bodoni MT', Georgia, serif", "#f0ad2d", "#fff6da", 24);
      neonText(ctx, "HAPPY NEW YEAR", w / 2, 182, "700 28px 'Outfit', Georgia, sans-serif", "#f5b942", "#ffe9bd", 10);
    }),
    makeNeonCanvas(256, 640, (ctx, w, h) => {
      neonBorder(ctx, w, h, "#34d9c8", 14);
      ctx.strokeStyle = "rgba(246,196,84,0.75)"; ctx.lineWidth = 2; ctx.strokeRect(26, 26, w - 52, h - 52);
      neonGlyph(ctx, "花", w / 2, 176, "700 124px 'Microsoft YaHei', 'PingFang SC', sans-serif", "#22cdbd", "#e6fffb");
      neonGlyph(ctx, "火", w / 2, 344, "700 124px 'Microsoft YaHei', 'PingFang SC', sans-serif", "#22cdbd", "#e6fffb");
      neonText(ctx, "璀璨江畔", w / 2, 508, "700 36px 'Microsoft YaHei', sans-serif", "#f5b942", "#fff2d0", 12);
    }),
    makeNeonCanvas(640, 200, (ctx, w, h) => {
      neonBorder(ctx, w, h, "#e8b84b", 12);
      neonText(ctx, "江畔 · 共赴跨年", w / 2, 86, "700 64px 'Microsoft YaHei', 'PingFang SC', sans-serif", "#f2b23c", "#fff4d6", 22);
      neonText(ctx, "RIVERSIDE GALA 2027", w / 2, 158, "600 26px 'Outfit', sans-serif", "#e8a83a", "#ffe6b4", 12);
    }),
  ];
  // 每种招牌一个 InstancedMesh（共 5 次 draw call）+ 1 个金属背箱 InstancedMesh
  const signBuckets = signTextures.map(() => []);
  const cabinetList = [];
  const candidateBuildings = specs.filter((s, idx) => s.z > -152 && Math.abs(s.x + 10) > 22 && idx % 2 === 1);
  candidateBuildings.forEach((s, i) => {
    const verticalType = i % 3; // 0,1 金/橙与 3 青（映射 0,1,3）
    const typeIdx = verticalType === 0 ? 0 : verticalType === 1 ? 1 : 3;
    const sw = Math.min(s.w * 0.42, 6.2);
    const sh = sw * 2.5;
    const yMax = Math.min(s.h - sh / 2 - 4, 48);
    const yPos = Math.max(11 + sh / 2, Math.min(yMax, s.h * 0.62));
    if (yPos + sh / 2 < s.h - 1.5) {
      const zFront = s.z + s.d / 2 + 0.62;
      const xPos = s.x + (i % 2 === 0 ? -s.w * 0.16 : s.w * 0.16);
      signBuckets[typeIdx].push({ x: xPos, y: yPos, z: zFront, w: sw, h: sh });
      cabinetList.push({ x: xPos, y: yPos, z: zFront - 0.2, w: sw + 0.42, h: sh + 0.42, d: 0.32 });
    }
    // 横向 2027 灯箱挂在中下部立面
    if (i % 2 === 0 && s.w >= 10) {
      const hw = Math.min(s.w * 0.78, 13.5), hh = hw * (224 / 512);
      const zFront = s.z + s.d / 2 + 0.66;
      const yPos2 = Math.min(22, s.h * 0.38);
      signBuckets[2].push({ x: s.x, y: yPos2, z: zFront, w: hw, h: hh });
      cabinetList.push({ x: s.x, y: yPos2, z: zFront - 0.2, w: hw + 0.45, h: hh + 0.45, d: 0.34 });
    }
  });
  // 屋顶大型霓虹看板（带支撑钢架，丰富天际线）
  const roofBoardSpecs = specs.filter((s, idx) => s.h > 34 && s.h < 58 && idx % 7 === 3 && Math.abs(s.x + 10) > 28).slice(0, 7);
  roofBoardSpecs.forEach((s) => {
    const bw = Math.min(s.w * 1.1, 15.5), bh = bw * (200 / 640);
    signBuckets[4].push({ x: s.x, y: s.h + bh / 2 + 2.2, z: s.z + s.d * 0.2, w: bw, h: bh });
    for (const sx of [-1, 1]) cabinetList.push({ x: s.x + sx * bw * 0.32, y: s.h + 1.2, z: s.z + s.d * 0.2, w: 0.22, h: 2.6, d: 0.22 });
  });

  signTextures.forEach((tex, ti) => {
    const list = signBuckets[ti];
    if (!list.length) return;
    const mat = new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color(1.28, 1.28, 1.28) });
    const im = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), mat, list.length);
    list.forEach((p, i) => {
      dummy.position.set(p.x, p.y, p.z);
      dummy.scale.set(p.w, p.h, 1);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      im.setMatrixAt(i, dummy.matrix);
    });
    im.instanceMatrix.needsUpdate = true;
    im.frustumCulled = false;
    group.add(im);
  });
  const cabMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.5, metalness: 0.7 }), cabinetList.length);
  cabinetList.forEach((c, i) => {
    dummy.position.set(c.x, c.y, c.z);
    dummy.scale.set(c.w, c.h, c.d);
    dummy.rotation.set(0, 0, 0);
    dummy.updateMatrix();
    cabMesh.setMatrixAt(i, dummy.matrix);
  });
  cabMesh.instanceMatrix.needsUpdate = true;
  cabMesh.frustumCulled = false;
  group.add(cabMesh);

  // 5) 滨水堤岸立体细节：石材驳岸压顶 + 水线灯槽 + 景观灯柱 + 亲水栈桥 + 行道树冠（破开岸线暗箱边）
  const seawallMat = new THREE.MeshStandardMaterial({ color: 0x1e2738, roughness: 0.82, metalness: 0.15 });
  const seawall = new THREE.Mesh(new THREE.BoxGeometry(900, 2.6, 2.6), seawallMat);
  seawall.position.set(0, 1.15, -86.8);
  const seawallCap = new THREE.Mesh(new THREE.BoxGeometry(900, 0.32, 3.2), new THREE.MeshStandardMaterial({ color: 0x2c374c, roughness: 0.65 }));
  seawallCap.position.set(0, 2.55, -86.8);
  group.add(seawall, seawallCap);
  const railGlowMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.65, 1.08, 0.38) });
  for (const [yy, zz, ww] of [[2.72, -86.0, 0.09], [0.42, -85.4, 0.12]]) {
    const strip = new THREE.Mesh(new THREE.BoxGeometry(900, ww, ww), railGlowMat);
    strip.position.set(0, yy, zz);
    group.add(strip);
  }

  // 计算某 x 位置最靠前的楼立面 z，避免灯柱/树木插进楼里
  function frontFaceAt(x) {
    let fz = -96;
    for (const s of specs) if (Math.abs(s.x - x) < s.w / 2 + 1.4) fz = Math.max(fz, s.z + s.d / 2);
    return Math.min(fz, -88.4);
  }
  const lampXs = [];
  for (let x = -215; x <= 215; x += 5.2) if (frontFaceAt(x) < -90.4) lampXs.push(x);
  const poleMesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.055, 0.075, 3.4, 6), new THREE.MeshStandardMaterial({ color: 0x273349, roughness: 0.4, metalness: 0.8 }), lampXs.length);
  const globePositions = lampXs.map((x) => [x, 5.35, -89.8]);
  lampXs.forEach((x, i) => {
    dummy.position.set(x, 3.7, -89.8);
    dummy.scale.set(1, 1, 1);
    dummy.rotation.set(0, 0, 0);
    dummy.updateMatrix();
    poleMesh.setMatrixAt(i, dummy.matrix);
  });
  poleMesh.instanceMatrix.needsUpdate = true;
  poleMesh.frustumCulled = false;

  // 亲水栈桥（4 座伸入湖面的木平台）+ 栈桥端头灯球
  const pierXs = [-74, -36, 24, 68];
  const pierMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: 0x2a221a, roughness: 0.85 }), pierXs.length);
  pierXs.forEach((x, i) => {
    dummy.position.set(x, 0.85, -77.5);
    dummy.scale.set(6.2, 0.5, 16.5);
    dummy.rotation.set(0, 0, 0);
    dummy.updateMatrix();
    pierMesh.setMatrixAt(i, dummy.matrix);
    for (const dx of [-2.6, 2.6]) for (const zz of [-83, -77.5, -70.2]) globePositions.push([x + dx, 2.35, zz]);
  });
  pierMesh.instanceMatrix.needsUpdate = true;
  group.add(pierMesh, poleMesh);
  const globeMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(0.24, 10, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.1, 1.42, 0.58) }), globePositions.length);
  globePositions.forEach((g, i) => {
    dummy.position.set(g[0], g[1], g[2]);
    dummy.scale.set(1, 1, 1);
    dummy.rotation.set(0, 0, 0);
    dummy.updateMatrix();
    globeMesh.setMatrixAt(i, dummy.matrix);
  });
  globeMesh.instanceMatrix.needsUpdate = true;
  group.add(globeMesh);
  // 栈桥灯柱杆（与灯球共用实例矩阵缩放简单圆柱）
  const pierPoleList = globePositions.slice(lampXs.length);
  const pierPoleMesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.045, 0.055, 1.35, 5), seawallMat, pierPoleList.length);
  pierPoleList.forEach((g, i) => {
    dummy.position.set(g[0], g[1] - 0.75, g[2]);
    dummy.scale.set(1, 1, 1);
    dummy.rotation.set(0, 0, 0);
    dummy.updateMatrix();
    pierPoleMesh.setMatrixAt(i, dummy.matrix);
  });
  pierPoleMesh.instanceMatrix.needsUpdate = true;
  group.add(pierPoleMesh);

  const treeList = [];
  for (let x = -210; x <= 210; x += 4.4) {
    const jx = x + (rand() - 0.5) * 1.5;
    const frontZ = frontFaceAt(jx);
    if (frontZ > -92.5) continue;
    if (rand() < 0.16) continue; // 留疏密节奏
    treeList.push({ x: jx, z: Math.min(-91.6, frontZ - 0.9), r: 1.6 + rand() * 1.3 });
  }
  const treeMesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), new THREE.MeshStandardMaterial({ color: 0x0c1c16, roughness: 0.92 }), treeList.length);
  treeList.forEach((t, i) => {
    dummy.position.set(t.x, 2.2 + t.r * 0.85, t.z);
    dummy.scale.set(t.r * 1.15, t.r * 1.2, t.r);
    dummy.rotation.set(0, rand() * 3.14, 0);
    dummy.updateMatrix();
    treeMesh.setMatrixAt(i, dummy.matrix);
  });
  treeMesh.instanceMatrix.needsUpdate = true;
  group.add(treeMesh);

  // ---------------- 地标主塔 ----------------
  const landmark = new THREE.Group();
  landmark.position.set(-10, 0, -124);
  group.add(landmark);

  const TOWER_H = 64;
  const towerGeo = new THREE.CylinderGeometry(8.4, 12.4, TOWER_H, 4, 1, false);
  towerGeo.rotateY(Math.PI / 4);
  towerGeo.translate(0, TOWER_H / 2, 0);
  const towerMat = applyFacadeWindows(
    new THREE.MeshStandardMaterial({ color: 0x0a1528, roughness: 0.35, metalness: 0.72, emissive: 0x040b18, emissiveIntensity: 0.5 }),
    { tintMix: 0.15, density: 2.1 }
  );
  landmark.add(new THREE.Mesh(towerGeo, towerMat));

  const rBot = 8.77;
  const rTop = 5.94;
  const edgeMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.32, 0.86, 0.32) });
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const p0 = new THREE.Vector3(sx * rBot, 0, sz * rBot);
      const p1 = new THREE.Vector3(sx * rTop, TOWER_H, sz * rTop);
      const len = p0.distanceTo(p1);
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.24, len, 0.24), edgeMat);
      bar.position.copy(p0).add(p1).multiplyScalar(0.5);
      bar.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), p1.clone().sub(p0).normalize());
      landmark.add(bar);
    }
  }
  // 正立面左右竖向金属灯肋，框出巨幕仪式感（沿收分斜率贴合塔面）
  for (const sx of [-1, 1]) {
    const p0 = new THREE.Vector3(sx * 6.55, 1.5, THREE.MathUtils.lerp(rBot, rTop, 1.5 / TOWER_H) + 0.16);
    const p1 = new THREE.Vector3(sx * 4.55, TOWER_H - 1, THREE.MathUtils.lerp(rBot, rTop, (TOWER_H - 1) / TOWER_H) + 0.16);
    const len = p0.distanceTo(p1);
    const rib = new THREE.Mesh(new THREE.BoxGeometry(0.14, len, 0.14), edgeMat);
    rib.position.copy(p0).add(p1).multiplyScalar(0.5);
    rib.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), p1.clone().sub(p0).normalize());
    landmark.add(rib);
  }
  // 镂空方框金檐工具：4 根细条围合，中心留空不发白
  function makeSquareFrame(size, thick, barH, mat) {
    const g = new THREE.Group();
    for (const s of [-1, 1]) {
      const a = new THREE.Mesh(new THREE.BoxGeometry(size, barH, thick), mat);
      a.position.set(0, 0, s * (size - thick) / 2);
      const b = new THREE.Mesh(new THREE.BoxGeometry(thick, barH, size - thick * 2), mat);
      b.position.set(s * (size - thick) / 2, 0, 0);
      g.add(a, b);
    }
    return g;
  }
  const topRing = makeSquareFrame(rTop * 2 + 0.3, 0.22, 0.35, edgeMat);
  topRing.position.y = TOWER_H;
  landmark.add(topRing);

  // 黑金阶梯收分塔冠：双层退台 + 深色灯笼体四角金骨 + 镂空金檐 + 细长尖针
  const crownGlassMat = new THREE.MeshStandardMaterial({ color: 0x101c33, metalness: 0.85, roughness: 0.28, emissive: 0x1d1408, emissiveIntensity: 0.5 });
  const tier1 = new THREE.Mesh(new THREE.CylinderGeometry(4.1, 5.85, 4.6, 4), crownGlassMat);
  tier1.rotation.y = Math.PI / 4;
  tier1.position.y = TOWER_H + 2.3;
  landmark.add(tier1);

  const lanternCrown = new THREE.Mesh(new THREE.CylinderGeometry(2.5, 3.7, 3.8, 4), crownGlassMat);
  lanternCrown.rotation.y = Math.PI / 4;
  lanternCrown.position.y = TOWER_H + 6.5;
  landmark.add(lanternCrown);

  // 灯笼体四角暖金灯骨（四棱柱旋转 45° 后角点半边长 = r * sqrt(0.5)）
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const q0 = new THREE.Vector3(sx * 2.62, TOWER_H + 4.6, sz * 2.62);
      const q1 = new THREE.Vector3(sx * 1.77, TOWER_H + 8.4, sz * 1.77);
      const len = q0.distanceTo(q1);
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.15, len, 0.15), edgeMat);
      bar.position.copy(q0).add(q1).multiplyScalar(0.5);
      bar.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), q1.clone().sub(q0).normalize());
      landmark.add(bar);
    }
  }

  const ringA = makeSquareFrame(5.75, 0.18, 0.24, edgeMat);
  ringA.position.y = TOWER_H + 4.6;
  const ringB = makeSquareFrame(3.95, 0.18, 0.24, edgeMat);
  ringB.position.y = TOWER_H + 8.4;
  landmark.add(ringA, ringB);
  const upperCap = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 2.4, 2.4, 4), crownGlassMat);
  upperCap.rotation.y = Math.PI / 4;
  upperCap.position.y = TOWER_H + 9.6;
  landmark.add(upperCap);

  const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.26, 11, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.4, 0.96, 0.4) }));
  spire.position.y = TOWER_H + 16.2;
  landmark.add(spire);

  const ledCanvas = document.createElement("canvas");
  ledCanvas.width = 512;
  ledCanvas.height = 1024;
  const ledCtx = ledCanvas.getContext("2d");
  // 预生成 3x3 LED 像素点阵遮罩图案，一次填充模拟真实 LED 巨幕灯珠颗粒感
  const ledGridTile = document.createElement("canvas");
  ledGridTile.width = 3; ledGridTile.height = 3;
  const gtCtx = ledGridTile.getContext("2d");
  gtCtx.fillStyle = "rgba(0,0,0,0.34)";
  gtCtx.fillRect(0, 2, 3, 1);
  gtCtx.fillRect(2, 0, 1, 3);
  const ledGridPattern = ledCtx.createPattern(ledGridTile, "repeat");
  const ledTex = new THREE.CanvasTexture(ledCanvas);
  ledTex.colorSpace = THREE.SRGBColorSpace;
  ledTex.anisotropy = 4;
  const ledMat = new THREE.MeshBasicMaterial({ map: ledTex, color: new THREE.Color(1.16, 1.1, 0.98) });
  const ledScreen = new THREE.Mesh(new THREE.PlaneGeometry(11.2, 38), ledMat);
  const screenMidY = 31;
  const halfAtScreen = THREE.MathUtils.lerp(rBot, rTop, screenMidY / TOWER_H);
  const slopeTilt = Math.atan((rBot - rTop) / TOWER_H);
  ledScreen.position.set(0, screenMidY, halfAtScreen + 0.32);
  ledScreen.rotation.x = -slopeTilt;
  landmark.add(ledScreen);

  const ledFrame = new THREE.Mesh(new THREE.PlaneGeometry(11.75, 38.7), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.72, 0.5, 0.2) }));
  ledFrame.position.set(0, screenMidY, halfAtScreen + 0.26);
  ledFrame.rotation.x = -slopeTilt;
  landmark.add(ledFrame);

  const ledState = { mode: "theme", value: null, progress: 0, lastKey: "" };
  let ledYearText = "2027";

  function drawLed(nowSec) {
    const ctx = ledCtx;
    const W = 512;
    const H = 1024;
    const mode = ledState.mode;
    const val = ledState.value;
    // 主题模式文案 10s 一换，仅背景流光缓慢移动，4Hz 刷新足够；倒数/零点模式保持 10Hz 流畅
    const rate = mode === "countdown" || mode === "newyear" ? 10 : 4;
    const key = `${mode}|${val}|${ledYearText}|${Math.floor(nowSec * rate)}`;
    if (key === ledState.lastKey) return;
    ledState.lastKey = key;

    const grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, "#060d1d");
    grad.addColorStop(0.5, "#0b1833");
    grad.addColorStop(1, "#050b19");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    ctx.save();
    ctx.globalAlpha = 0.16;
    for (let i = 0; i < 5; i++) {
      const y = ((nowSec * 48 + i * 230) % (H + 260)) - 130;
      const g = ctx.createLinearGradient(0, y - 26, 0, y + 26);
      g.addColorStop(0, "rgba(240,196,110,0)");
      g.addColorStop(0.5, "rgba(240,196,110,0.8)");
      g.addColorStop(1, "rgba(240,196,110,0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y - 110);
      ctx.lineTo(W, y - 60);
      ctx.lineTo(0, y + 50);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    ctx.strokeStyle = mode === "countdown" || mode === "newyear" ? "rgba(232,190,108,0.28)" : "rgba(232,190,108,0.62)";
    ctx.lineWidth = 4;
    ctx.strokeRect(12, 12, W - 24, H - 24);

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    if (mode === "countdown" || mode === "newyear") {
      // 倒数与零点时主屏退为深邃低亮流光背景，绝不与高空大数字 / 2027 字烟花争夺视觉焦点
      ctx.fillStyle = "rgba(4,9,22,0.88)";
      ctx.fillRect(0, 0, W, H);
      ctx.strokeStyle = "rgba(232,190,108,0.18)";
      ctx.lineWidth = 3;
      ctx.strokeRect(12, 12, W - 24, H - 24);
      const cx = W / 2;
      for (let i = 0; i < 4; i++) {
        const y = ((nowSec * 34 + i * 290) % (H + 200)) - 100;
        const g = ctx.createLinearGradient(0, y - 40, 0, y + 40);
        g.addColorStop(0, "rgba(240,196,110,0)");
        g.addColorStop(0.5, mode === "countdown" ? "rgba(240,196,110,0.10)" : "rgba(240,196,110,0.22)");
        g.addColorStop(1, "rgba(240,196,110,0)");
        ctx.fillStyle = g;
        ctx.fillRect(24, y - 40, W - 48, 80);
      }
      ctx.strokeStyle = "rgba(244,204,124,0.2)";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(cx, H * 0.5, 96 + Math.sin(nowSec * 3) * 10, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      const phase = Math.floor(nowSec / 10) % 3;
      // 深邃黑金底上的细金框线与装饰光弧
      ctx.strokeStyle = "rgba(236,196,112,0.34)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(W / 2, 290, 190, nowSec * 0.18, nowSec * 0.18 + Math.PI * 1.35);
      ctx.stroke();
      ctx.fillStyle = "#e8bf6a";
      ctx.font = "500 25px 'Outfit', 'Georgia', sans-serif";
      ctx.fillText("RIVERSIDE · NYE", W / 2, 118);
      ctx.fillStyle = "rgba(232,190,108,0.72)";
      ctx.fillRect(W * 0.2, 152, W * 0.6, 2);

      if (phase === 0) {
        // 双行巨字 20 / 27：在窄高巨幕上主视觉高度占比 >42%
        ctx.fillStyle = "#f8d88c";
        ctx.font = "700 252px Didot, 'Bodoni MT', Georgia, serif";
        ctx.fillText(ledYearText.slice(0, 2) || "20", W / 2, 352);
        ctx.fillText(ledYearText.slice(2, 4) || "27", W / 2, 608);
        ctx.fillStyle = "rgba(232,190,108,0.85)";
        ctx.fillRect(W * 0.18, 696, W * 0.64, 2.5);
        ctx.fillStyle = "#f5e6c8";
        ctx.font = "700 64px 'Microsoft YaHei', 'PingFang SC', sans-serif";
        ctx.fillText("江畔跨年", W / 2, 788);
        ctx.fillStyle = "#e6bf6d";
        ctx.font = "500 26px 'Outfit', sans-serif";
        ctx.fillText("COUNTDOWN TO 2027", W / 2, 868);
      } else if (phase === 1) {
        // 竖排巨字「辞旧迎新」：纵向单字直书填满窄高屏体，主文案跨度约 56%
        const chars = "辞旧迎新".split("");
        ctx.fillStyle = "#f7d788";
        ctx.font = "700 126px 'Microsoft YaHei', 'PingFang SC', sans-serif";
        chars.forEach((ch, idx) => ctx.fillText(ch, W / 2, 268 + idx * 152));
        ctx.fillStyle = "#f2e3c2";
        ctx.font = "500 44px 'Microsoft YaHei', 'PingFang SC', sans-serif";
        ctx.fillText("万事胜意", W / 2, 872);
      } else {
        const chars = "平安喜乐".split("");
        ctx.fillStyle = "#f7d788";
        ctx.font = "700 126px 'Microsoft YaHei', 'PingFang SC', sans-serif";
        chars.forEach((ch, idx) => ctx.fillText(ch, W / 2, 268 + idx * 152));
        ctx.fillStyle = "#f2e3c2";
        ctx.font = "500 46px 'Microsoft YaHei', 'PingFang SC', sans-serif";
        ctx.fillText("岁岁常欢", W / 2, 872);
      }
      ctx.fillStyle = "rgba(232,190,108,0.55)";
      ctx.fillRect(W * 0.18, 912, W * 0.64, 2);
    }

    // 叠加 LED 灯珠网格遮罩，形成真实屏幕肌理
    ctx.fillStyle = ledGridPattern;
    ctx.fillRect(0, 0, W, H);
    ledTex.needsUpdate = true;
  }
  drawLed(0);

  // ---------------- 横跨江心斜拉桥 ----------------
  const bridge = new THREE.Group();
  group.add(bridge);
  const bStart = new THREE.Vector3(-108, 0, -50);
  const bEnd = new THREE.Vector3(108, 0, -74);
  const bridgeLen = bStart.distanceTo(bEnd);
  const bDir = bEnd.clone().sub(bStart).normalize();
  const bridgeAngle = Math.atan2(bDir.x, bDir.z);

  const bridgeDeck = new THREE.Group();
  bridgeDeck.position.copy(bStart).addScaledVector(bDir, bridgeLen / 2);
  bridgeDeck.rotation.y = bridgeAngle;
  bridge.add(bridgeDeck);

  const deckMat = new THREE.MeshStandardMaterial({
    color: 0x263247,
    roughness: 0.5,
    metalness: 0.4,
    emissive: 0x3d2e18,
    emissiveIntensity: 0.28,
  });
  const towerPylonMat = new THREE.MeshStandardMaterial({
    color: 0x1d2a40,
    roughness: 0.44,
    metalness: 0.62,
    emissive: 0x1f180e,
    emissiveIntensity: 0.22,
  });
  const deckY = 10.5;
  const deckMesh = new THREE.Mesh(new THREE.BoxGeometry(9.5, 1.6, bridgeLen), deckMat);
  deckMesh.position.y = deckY;
  bridgeDeck.add(deckMesh);

  const bridgeLightPos = [];
  for (let s = 0; s <= bridgeLen; s += 1.6) {
    for (const side of [-4.8, 4.8]) bridgeLightPos.push(side, deckY + 1.05, s - bridgeLen / 2);
  }

  const towerTs = [0.31, 0.69];
  const cablePts = [];
  const cableLightPos = [];
  const pylonGoldMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.25, 0.85, 0.34) });
  const collarMatrices = [];
  const collarDummy = new THREE.Object3D();
  const collarGeo = new THREE.BoxGeometry(2.2, 0.36, 1.92);
  const collarMat = new THREE.MeshStandardMaterial({ color: 0x2d3b55, roughness: 0.38, metalness: 0.8 });
  for (const t of towerTs) {
    const localZ = (t - 0.5) * bridgeLen;
    const towerH = 49;
    for (const side of [-1, 1]) {
      // 门型斜拉桥塔：矩形钢箱立柱（平面法线清晰）+ 分段结构环箍细节 + 金色轮廓灯带
      const p0 = new THREE.Vector3(side * 6.4, 0, localZ);
      const p1 = new THREE.Vector3(side * 4.4, towerH, localZ);
      const legLen = p0.distanceTo(p1);
      const legQuat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), p1.clone().sub(p0).normalize());
      const leg = new THREE.Mesh(new THREE.BoxGeometry(1.9, legLen, 1.62), towerPylonMat);
      leg.position.copy(p0).add(p1).multiplyScalar(0.5);
      leg.quaternion.copy(legQuat);
      bridgeDeck.add(leg);
      for (let cy = 3.6; cy < towerH - 2.2; cy += 3.8) {
        const pos = p0.clone().lerp(p1, cy / towerH);
        collarDummy.position.copy(pos);
        collarDummy.quaternion.copy(legQuat);
        collarDummy.scale.set(1, 1, 1);
        collarDummy.updateMatrix();
        collarMatrices.push(collarDummy.matrix.clone());
      }

      // 立柱前后两侧金色轮廓灯带（内外侧各一条）
      for (const zOff of [-0.82, 0.82]) {
        const q0 = new THREE.Vector3(side * 6.4 - side * 0.1, 0.8, localZ + zOff);
        const q1 = new THREE.Vector3(side * 4.4 - side * 0.05, towerH - 0.6, localZ + zOff * 0.86);
        const len = q0.distanceTo(q1);
        const strip = new THREE.Mesh(new THREE.BoxGeometry(0.15, len, 0.12), pylonGoldMat);
        strip.position.copy(q0).add(q1).multiplyScalar(0.5);
        strip.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), q1.clone().sub(q0).normalize());
        bridgeDeck.add(strip);
      }

      // 扇形/竖琴拉索：每塔腿前后各 7 根，构图饱满
      for (let kk = 0; kk < 7; kk++) {
        const topH = 24 + kk * 3.5;
        const anchorOffset = 10 + kk * 5.4;
        for (const dirSign of [-1, 1]) {
          const anchorZ = localZ + dirSign * anchorOffset;
          if (anchorZ < -bridgeLen / 2 + 2 || anchorZ > bridgeLen / 2 - 2) continue;
          const legXAtTop = THREE.MathUtils.lerp(6.4, 4.4, topH / towerH) * side;
          cablePts.push(legXAtTop, topH, localZ, side * 4.7, deckY + 0.85, anchorZ);
        }
      }
    }
    // 门型双横梁（上横梁 + 桥下装饰横梁），形成清晰的建筑门户剪影
    const crossTop = new THREE.Mesh(new THREE.BoxGeometry(10.6, 1.5, 1.8), towerPylonMat);
    crossTop.position.set(0, towerH - 1.4, localZ);
    bridgeDeck.add(crossTop);
    const crossTopLight = new THREE.Mesh(new THREE.BoxGeometry(10.7, 0.2, 1.85), pylonGoldMat);
    crossTopLight.position.set(0, towerH - 0.65, localZ);
    bridgeDeck.add(crossTopLight);

    const crossMid = new THREE.Mesh(new THREE.BoxGeometry(11.2, 1.1, 1.5), towerPylonMat);
    crossMid.position.set(0, deckY + 5.2, localZ);
    bridgeDeck.add(crossMid);
    const crossMidLight = new THREE.Mesh(new THREE.BoxGeometry(11.3, 0.16, 1.55), pylonGoldMat);
    crossMidLight.position.set(0, deckY + 5.8, localZ);
    bridgeDeck.add(crossMidLight);

    // 塔顶金色灯珠
    const cap = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.55, 2.2), pylonGoldMat);
    cap.position.set(0, towerH + 0.1, localZ);
    bridgeDeck.add(cap);
  }
  const collarMesh = new THREE.InstancedMesh(collarGeo, collarMat, collarMatrices.length);
  collarMatrices.forEach((m, i) => collarMesh.setMatrixAt(i, m));
  collarMesh.instanceMatrix.needsUpdate = true;
  bridgeDeck.add(collarMesh);
  const bridgeLightGeo = new THREE.BufferGeometry();
  bridgeLightGeo.setAttribute("position", new THREE.Float32BufferAttribute([...bridgeLightPos, ...cableLightPos], 3));
  bridgeDeck.add(
    new THREE.Points(
      bridgeLightGeo,
      new THREE.PointsMaterial({
        color: new THREE.Color(1.35, 0.92, 0.4),
        size: 0.62,
        sizeAttenuation: true,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    )
  );

  const cableGeo = new THREE.BufferGeometry();
  cableGeo.setAttribute("position", new THREE.Float32BufferAttribute(cablePts, 3));
  bridgeDeck.add(
    new THREE.LineSegments(
      cableGeo,
      new THREE.LineBasicMaterial({ color: 0xe0b363, transparent: true, opacity: 0.34, blending: THREE.AdditiveBlending, depthWrite: false })
    )
  );

  // 桥面车流长曝光光轨（InstancedMesh 细长发亮条，1 次 draw call）
  const CAR_COUNT = 76;
  const carGeo = new THREE.BoxGeometry(0.2, 0.2, 5.2);
  const carMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const carMesh = new THREE.InstancedMesh(carGeo, carMat, CAR_COUNT);
  carMesh.frustumCulled = false;
  const carData = [];
  const carDummy = new THREE.Object3D();
  for (let i = 0; i < CAR_COUNT; i++) {
    const dir = i % 2 === 0 ? 1 : -1;
    const lane = dir > 0 ? 2.1 + rand() * 1.4 : -2.1 - rand() * 1.4;
    carData.push({ z: rand() * bridgeLen, speed: (14 + rand() * 9) * dir, lane });
    carMesh.setColorAt(i, new THREE.Color(...(dir > 0 ? [1.5, 1.15, 0.62] : [1.45, 0.22, 0.12])));
  }
  if (carMesh.instanceColor) carMesh.instanceColor.needsUpdate = true;
  bridgeDeck.add(carMesh);

  const shorePts = [];
  for (let x = -340; x <= 340; x += 0.9) shorePts.push(x, 1.0, -88 + Math.sin(x * 0.012) * 2);
  const shoreGeo = new THREE.BufferGeometry();
  shoreGeo.setAttribute("position", new THREE.Float32BufferAttribute(shorePts, 3));
  group.add(
    new THREE.Points(
      shoreGeo,
      new THREE.PointsMaterial({
        color: new THREE.Color(1.5, 0.95, 0.36),
        size: 1.0,
        sizeAttenuation: true,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    )
  );
  const shoreGround = new THREE.Mesh(new THREE.BoxGeometry(900, 2.2, 140), new THREE.MeshBasicMaterial({ color: 0x030813 }));
  shoreGround.position.set(0, 0.9, -158);
  group.add(shoreGround);

  const beams = [];
  const properBeamGeo = new THREE.CylinderGeometry(3.4, 0.22, 195, 24, 1, true);
  properBeamGeo.translate(0, 97.5, 0);
  const beamVertexShader = `
    varying vec2 vUv;
    varying vec3 vNormalV;
    varying vec3 vViewDir;
    void main() {
      vUv = uv;
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      vNormalV = normalize(normalMatrix * normal);
      vViewDir = normalize(-mv.xyz);
      gl_Position = projectionMatrix * mv;
    }
  `;
  const beamFragmentShader = `
    uniform vec3 uColor;
    uniform float uIntensity;
    varying vec2 vUv;
    varying vec3 vNormalV;
    varying vec3 vViewDir;
    void main() {
      float facing = abs(dot(normalize(vNormalV), normalize(vViewDir)));
      float softEdge = pow(facing, 6.5);
      float fadeLen = pow(1.0 - clamp(vUv.y, 0.0, 1.0), 2.2) * smoothstep(0.0, 0.1, vUv.y);
      float a = softEdge * fadeLen * uIntensity;
      gl_FragColor = vec4(uColor * a, 1.0);
    }
  `;
  function makeBeamMat(hex, intensity) {
    return new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color(hex) }, uIntensity: { value: intensity } },
      vertexShader: beamVertexShader,
      fragmentShader: beamFragmentShader,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
  }
  const beamColors = [0xffb84d, 0xffcf70, 0xf5a623, 0xffd27a, 0xffbe5c, 0xe8962e];
  const beamAnchors = [
    [-74, 28, -120],
    [-48, 40, -126],
    [-22, 36, -122],
    [14, 38, -122],
    [42, 30, -116],
    [68, 36, -124],
    [96, 28, -118],
  ];
  beamAnchors.forEach((a, i) => {
    const pivot = new THREE.Group();
    pivot.position.set(a[0], a[1], a[2]);
    const mat = makeBeamMat(beamColors[i % beamColors.length], 0.07);
    pivot.add(new THREE.Mesh(properBeamGeo, mat));
    group.add(pivot);
    beams.push({ pivot, mat, phase: i * 0.95, baseX: -0.38 + (i % 4) * 0.25 });
  });



  function makeCruiseShip() {
    const ship = new THREE.Group();
    const hull = new THREE.Mesh(new THREE.BoxGeometry(15, 1.8, 4.2), new THREE.MeshStandardMaterial({ color: 0x162238, roughness: 0.5, metalness: 0.5 }));
    hull.position.y = 0.9;
    ship.add(hull);
    const upper = new THREE.Mesh(new THREE.BoxGeometry(11.5, 2.4, 3.4), new THREE.MeshStandardMaterial({ color: 0x1e2d48, roughness: 0.45, emissive: 0x2a1c0c, emissiveIntensity: 0.4 }));
    upper.position.y = 2.9;
    ship.add(upper);
    const lights = [];
    for (let x = -6.8; x <= 6.8; x += 0.9) for (const z of [-2.15, 2.15]) lights.push(x, 1.8, z, x, 3.3, z * 0.84);
    const lg = new THREE.BufferGeometry();
    lg.setAttribute("position", new THREE.Float32BufferAttribute(lights, 3));
    ship.add(
      new THREE.Points(
        lg,
        new THREE.PointsMaterial({
          color: new THREE.Color(1.5, 1.0, 0.42),
          size: 0.52,
          sizeAttenuation: true,
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      )
    );
    group.add(ship);
    return ship;
  }
  const ships = [
    { mesh: makeCruiseShip(), z: -22, speed: 3.0, offset: 40, dir: 1 },
    { mesh: makeCruiseShip(), z: -84, speed: 2.3, offset: 150, dir: -1 },
  ];

  let pulseLevel = 0;

  return {
    group,
    update(dt, t, pulse = 0) {
      sharedUniforms.uTime.value = t;
      pulseLevel = THREE.MathUtils.lerp(pulseLevel, pulse, Math.min(1, dt * 4));
      sharedUniforms.uPulse.value = pulseLevel;

      beaconMat.opacity = 0.3 + 0.5 * (0.5 + 0.5 * Math.sin(t * 2.2));

      const speed = 0.32 + pulseLevel * 1.3;
      beams.forEach((b, i) => {
        b.pivot.rotation.z = Math.sin(t * speed + b.phase) * (0.34 + pulseLevel * 0.12) + b.baseX;
        b.pivot.rotation.x = Math.cos(t * speed * 0.8 + b.phase) * 0.16;
        b.mat.uniforms.uIntensity.value = 0.072 + pulseLevel * 0.085 + 0.018 * Math.sin(t * 1.3 + i);
      });

      for (let i = 0; i < CAR_COUNT; i++) {
        const c = carData[i];
        c.z = (((c.z + c.speed * dt) % bridgeLen) + bridgeLen) % bridgeLen;
        carDummy.position.set(c.lane, deckY + 1.2, c.z - bridgeLen / 2);
        carDummy.updateMatrix();
        carMesh.setMatrixAt(i, carDummy.matrix);
      }
      carMesh.instanceMatrix.needsUpdate = true;

      for (const s of ships) {
        const span = 320;
        const x = (((t * s.speed + s.offset) % span) + span) % span - span / 2;
        s.mesh.position.set(s.dir > 0 ? x : -x, 0.12 + Math.sin(t * 1.2 + s.z) * 0.06, s.z);
        s.mesh.rotation.z = Math.sin(t * 1.1 + s.z) * 0.01;
      }

      drawLed(t);
    },
    setLedMode(mode, value = null, progress = 0, yearText = null) {
      ledState.mode = mode;
      ledState.value = value;
      ledState.progress = progress;
      if (yearText) ledYearText = String(yearText);
    },
  };
}
