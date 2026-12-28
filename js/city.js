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
    vec3 base = mix(vec3(0.007, 0.015, 0.034), vec3(0.016, 0.032, 0.066), clamp(vWorld.y / 70.0, 0.0, 1.0));
    vec3 col = base;

    if (abs(n.y) < 0.5) {
      float along = abs(n.z) > 0.5 ? vWorld.x : vWorld.z;
      float colId = floor(along / 2.25);
      float rowId = floor(vWorld.y / 3.2);
      vec2 cell = vec2(fract(along / 2.25), fract(vWorld.y / 3.2));
      float h = hash21(vec2(colId, rowId) + vSeed * 97.0);
      float h2 = hash21(vec2(rowId, colId) + vSeed * 13.0);
      float inWin = step(0.30, cell.x) * step(cell.x, 0.68) * step(0.32, cell.y) * step(cell.y, 0.64);
      float bandMask = step(2.4, vWorld.y) * step(vUv.y, 0.968);
      float floorOn = step(0.24, hash21(vec2(rowId, vSeed * 41.0)));
      float lit = step(1.0 - (0.13 + vTint * 0.13), h) * inWin * bandMask * floorOn;

      vec3 warmGold = vec3(1.0, 0.62, 0.24);
      vec3 amber = vec3(1.0, 0.76, 0.40);
      vec3 iceBlue = vec3(0.46, 0.76, 1.0);
      vec3 winCol = vTint > 0.86 ? iceBlue : (vTint > 0.45 ? warmGold : amber);
      float bright = 0.32 + 0.55 * h2;
      float breathe = 0.92 + 0.08 * sin(uTime * 0.4 + h * 40.0);
      col += winCol * lit * bright * breathe;

      col += vec3(1.0, 0.58, 0.2) * exp(-vWorld.y * 0.2) * 0.07;

      float edge = smoothstep(0.987, 0.99, vUv.y) * (1.0 - smoothstep(0.993, 0.996, vUv.y));
      vec3 rimCol = mix(vec3(1.0, 0.64, 0.24), vec3(0.35, 0.72, 1.0), step(0.88, vTint));
      col += rimCol * edge * (0.2 + uPulse * 0.85);

      float wave = sin(vWorld.y * 0.14 - uTime * 4.5 + vSeed * 6.28);
      col += vec3(1.0, 0.64, 0.2) * smoothstep(0.86, 1.0, wave) * uPulse * 0.2;
    } else {
      col = vec3(0.004, 0.007, 0.015);
    }

    float dist = length(vWorld.xz);
    float haze = smoothstep(95.0, 250.0, -vWorld.z);
    col = mix(col, vec3(0.022, 0.036, 0.072), haze * 0.62);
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
          float lit = step(0.80, hw) * step(0.28, cell.x) * step(cell.x, 0.72) * step(0.3, cell.y) * step(cell.y, 0.66);
          vec3 wCol = mix(vec3(1.0, 0.62, 0.25), vec3(0.55, 0.8, 1.0), uFacadeTint);
          totalEmissiveRadiance += wCol * lit * (0.35 + 0.45 * hw);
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
  const edgeMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.95, 0.62, 0.24) });
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const p0 = new THREE.Vector3(sx * rBot, 0, sz * rBot);
      const p1 = new THREE.Vector3(sx * rTop, TOWER_H, sz * rTop);
      const len = p0.distanceTo(p1);
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.2, len, 0.2), edgeMat);
      bar.position.copy(p0).add(p1).multiplyScalar(0.5);
      bar.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), p1.clone().sub(p0).normalize());
      landmark.add(bar);
    }
  }
  const topRing = new THREE.Mesh(new THREE.BoxGeometry(rTop * 2 + 0.3, 0.35, rTop * 2 + 0.3), edgeMat);
  topRing.position.y = TOWER_H;
  landmark.add(topRing);

  const crown = new THREE.Mesh(
    new THREE.ConeGeometry(rTop * 1.25, 10, 4),
    new THREE.MeshStandardMaterial({ color: 0x2b3a58, metalness: 0.85, roughness: 0.25, emissive: 0x8a5a1c, emissiveIntensity: 0.4 })
  );
  crown.rotation.y = Math.PI / 4;
  crown.position.y = TOWER_H + 5;
  landmark.add(crown);

  const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.34, 9, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.35, 0.92, 0.38) }));
  spire.position.y = TOWER_H + 14;
  landmark.add(spire);

  const ledCanvas = document.createElement("canvas");
  ledCanvas.width = 512;
  ledCanvas.height = 1024;
  const ledCtx = ledCanvas.getContext("2d");
  const ledTex = new THREE.CanvasTexture(ledCanvas);
  ledTex.colorSpace = THREE.SRGBColorSpace;
  ledTex.anisotropy = 4;
  const ledMat = new THREE.MeshBasicMaterial({ map: ledTex, color: new THREE.Color(1.0, 1.0, 1.0) });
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
    const key = `${mode}|${val}|${ledYearText}|${Math.floor(nowSec * 10)}`;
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
      ctx.strokeStyle = "rgba(236,196,112,0.26)";
      ctx.lineWidth = 2.5;
      for (let r = 118; r <= 190; r += 36) {
        ctx.beginPath();
        ctx.arc(W / 2, H * 0.45, r, nowSec * 0.15, nowSec * 0.15 + Math.PI * 1.4);
        ctx.stroke();
      }
      if (phase === 0) {
        ctx.fillStyle = "#f4d186";
        ctx.font = "600 118px 'Cormorant Garamond', Georgia, serif";
        ctx.fillText(ledYearText, W / 2, H * 0.45);
        ctx.fillStyle = "#f0e2c6";
        ctx.font = "400 52px 'Microsoft YaHei', 'PingFang SC', sans-serif";
        ctx.fillText("江畔跨年", W / 2, H * 0.63);
      } else if (phase === 1) {
        ctx.fillStyle = "#f4d186";
        ctx.font = "700 88px 'Microsoft YaHei', 'PingFang SC', sans-serif";
        ctx.fillText("辞旧迎新", W / 2, H * 0.4);
        ctx.font = "400 78px 'Microsoft YaHei', 'PingFang SC', sans-serif";
        ctx.fillStyle = "#f0e2c6";
        ctx.fillText("万事胜意", W / 2, H * 0.53);
        ctx.fillStyle = "#e6bf6d";
        ctx.font = "400 30px 'Outfit', sans-serif";
        ctx.fillText("HAPPY NEW YEAR", W / 2, H * 0.67);
      } else {
        ctx.fillStyle = "#f4d186";
        ctx.font = "400 64px 'Microsoft YaHei', 'PingFang SC', sans-serif";
        ctx.fillText("平安喜乐", W / 2, H * 0.39);
        ctx.font = "400 52px 'Microsoft YaHei', 'PingFang SC', sans-serif";
        ctx.fillStyle = "#f0e2c6";
        ctx.fillText("岁岁常欢", W / 2, H * 0.52);
        ctx.fillStyle = "#e6bf6d";
        ctx.font = "400 30px 'Outfit', sans-serif";
        ctx.fillText("HELLO NEW YEAR", W / 2, H * 0.66);
      }
    }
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
    color: 0x2c3b56,
    roughness: 0.44,
    metalness: 0.3,
    emissive: 0x3b2d18,
    emissiveIntensity: 0.38,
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
  for (const t of towerTs) {
    const localZ = (t - 0.5) * bridgeLen;
    const towerH = 46;
    for (const side of [-1, 1]) {
      // A 字流线塔腿：底部外展 ±6.2，顶部向内收拢到 ±1.6，顶上加香槟金塔冠
      const p0 = new THREE.Vector3(side * 6.2, 0, localZ);
      const p1 = new THREE.Vector3(side * 1.6, towerH, localZ);
      const legLen = p0.distanceTo(p1);
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 1.35, legLen, 4), towerPylonMat);
      leg.rotation.y = Math.PI / 4;
      leg.position.copy(p0).add(p1).multiplyScalar(0.5);
      leg.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), p1.clone().sub(p0).normalize());
      bridgeDeck.add(leg);
      // 拉索锚点沿塔身上段（z 方向前后扇形展开，每侧 5 根细索，克制的真实结构感）
      for (let kk = 0; kk < 5; kk++) {
        const topH = 25 + kk * 4.0;
        const anchorOffset = 11 + kk * 6.0;
        for (const dirSign of [-1, 1]) {
          const anchorZ = localZ + dirSign * anchorOffset;
          if (anchorZ < -bridgeLen / 2 + 2 || anchorZ > bridgeLen / 2 - 2) continue;
          cablePts.push(side * 3.8, topH, localZ, side * 4.5, deckY + 0.9, anchorZ);
        }
      }
    }
    // 塔顶香槟金小塔冠
    const cap = new THREE.Mesh(new THREE.ConeGeometry(1.5, 2.4, 4), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.55, 0.38, 0.16) }));
    cap.rotation.y = Math.PI / 4;
    cap.position.set(0, towerH + 1.4, localZ);
    bridgeDeck.add(cap);
    // 下横梁装饰金线
    const crossMid = new THREE.Mesh(new THREE.BoxGeometry(11.5, 0.9, 1.3), towerPylonMat);
    crossMid.position.set(0, deckY + 3.5, localZ);
    bridgeDeck.add(crossMid);
  }
  const bridgeLightGeo = new THREE.BufferGeometry();
  bridgeLightGeo.setAttribute("position", new THREE.Float32BufferAttribute([...bridgeLightPos, ...cableLightPos], 3));
  // 塔顶金色竖向轮廓灯带（细面片自发光，确保桥塔在深蓝夜色中清晰挺拔）
  const pylonStripMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.95, 0.68, 0.28) });
  for (const t of towerTs) {
    const localZ = (t - 0.5) * bridgeLen;
    for (const side of [-1, 1]) {
      const p0 = new THREE.Vector3(side * 6.2 - side * 0.18, 0.5, localZ + 1.02);
      const p1 = new THREE.Vector3(side * 1.6 - side * 0.18, 45.5, localZ + 0.72);
      const len = p0.distanceTo(p1);
      const strip = new THREE.Mesh(new THREE.BoxGeometry(0.13, len, 0.08), pylonStripMat);
      strip.position.copy(p0).add(p1).multiplyScalar(0.5);
      strip.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), p1.clone().sub(p0).normalize());
      bridgeDeck.add(strip);
    }
  }
  bridgeDeck.add(
    new THREE.Points(
      bridgeLightGeo,
      new THREE.PointsMaterial({
        color: new THREE.Color(1.25, 0.88, 0.38),
        size: 0.55,
        sizeAttenuation: true,
        transparent: true,
        opacity: 0.92,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    )
  );

  const cableGeo = new THREE.BufferGeometry();
  cableGeo.setAttribute("position", new THREE.Float32BufferAttribute(cablePts, 3));
  bridgeDeck.add(new THREE.LineSegments(cableGeo, new THREE.LineBasicMaterial({ color: 0x8c744c, transparent: true, opacity: 0.11 })));

  const CAR_COUNT = 70;
  const carPositions = new Float32Array(CAR_COUNT * 3);
  const carColors = new Float32Array(CAR_COUNT * 3);
  const carData = [];
  for (let i = 0; i < CAR_COUNT; i++) {
    const dir = i % 2 === 0 ? 1 : -1;
    const lane = dir > 0 ? 2.3 + rand() * 1.2 : -2.3 - rand() * 1.2;
    carData.push({ z: rand() * bridgeLen, speed: (12 + rand() * 8) * dir, lane });
    const c = dir > 0 ? [1.4, 1.2, 0.85] : [1.5, 0.22, 0.14];
    carColors[i * 3] = c[0];
    carColors[i * 3 + 1] = c[1];
    carColors[i * 3 + 2] = c[2];
  }
  const carGeo = new THREE.BufferGeometry();
  carGeo.setAttribute("position", new THREE.BufferAttribute(carPositions, 3));
  carGeo.setAttribute("color", new THREE.BufferAttribute(carColors, 3));
  bridgeDeck.add(
    new THREE.Points(
      carGeo,
      new THREE.PointsMaterial({
        size: 0.8,
        vertexColors: true,
        sizeAttenuation: true,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    )
  );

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
  const properBeamGeo = new THREE.CylinderGeometry(2.4, 0.2, 170, 24, 1, true);
  properBeamGeo.translate(0, 85, 0);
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
      float softEdge = pow(facing, 4.5);
      float fadeLen = pow(1.0 - clamp(vUv.y, 0.0, 1.0), 2.6) * smoothstep(0.0, 0.2, vUv.y);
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
  const beamColors = [0xffd28c, 0xf6e0b4, 0xffc879, 0xd8ecff, 0xffcf82, 0xf7dc9c];
  const beamAnchors = [
    [-68, 30, -120],
    [-44, 40, -126],
    [16, 38, -122],
    [38, 30, -116],
    [62, 36, -124],
    [88, 28, -118],
  ];
  beamAnchors.forEach((a, i) => {
    const pivot = new THREE.Group();
    pivot.position.set(a[0], a[1], a[2]);
    const mat = makeBeamMat(beamColors[i], 0.032);
    pivot.add(new THREE.Mesh(properBeamGeo, mat));
    group.add(pivot);
    beams.push({ pivot, mat, phase: i * 1.05, baseX: -0.32 + (i % 3) * 0.3 });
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

      const speed = 0.3 + pulseLevel * 1.4;
      beams.forEach((b, i) => {
        b.pivot.rotation.z = Math.sin(t * speed + b.phase) * (0.32 + pulseLevel * 0.14) + b.baseX;
        b.pivot.rotation.x = Math.cos(t * speed * 0.8 + b.phase) * 0.18;
        b.mat.uniforms.uIntensity.value = 0.032 + pulseLevel * 0.06 + 0.012 * Math.sin(t * 1.3 + i);
      });

      const posAttr = carGeo.attributes.position;
      for (let i = 0; i < CAR_COUNT; i++) {
        const c = carData[i];
        c.z = (((c.z + c.speed * dt) % bridgeLen) + bridgeLen) % bridgeLen;
        posAttr.array[i * 3] = c.lane;
        posAttr.array[i * 3 + 1] = deckY + 1.2;
        posAttr.array[i * 3 + 2] = c.z - bridgeLen / 2;
      }
      posAttr.needsUpdate = true;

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
