import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { createCity } from "./city.js";
import { createWater } from "./water.js";
import { createLanterns } from "./lanterns.js";
import { createFireworks } from "./fireworks.js";
import { createSky } from "./sky.js";

/**
 * 江畔 2027 跨年烟花盛典 —— 3D 世界门面（商业级重构版）
 *  - PMREM 城市夜景环境贴图（scene.environment）：金属与玻璃幕墙 IBL 反射的第一物理保障
 *  - EffectComposer 使用 4x MSAA HalfFloat RenderTarget：修复 antialias:true 在后处理链中完全失效的问题
 *  - 软膝 Bloom + 线性色彩分级（冷阴影/暖高光分离、轻胶片颗粒防 banding）+ OutputPass
 *  - 首屏「灯火散景合焦」光学感（自定义低分辨率 bokeh 高光圆盘扩散 pass，光圈缓动收敛）替代全屏 CSS blur
 *  - 导演机位预设（滨水主景 / 主塔仰拍 / 高空灯海）平滑过渡；点击夜空与江面用射线求交定位，所见即所得
 *  - 海报离屏高分辨率重渲染（1800×1800 专用构图相机 + MSAA），不再截低清屏幕中央硬拉放大
 */

// 夜景 PMREM 环境场景：深蓝天顶渐变 + 地平线暖金城市辉光带 + 冷青霓虹长条反光板（供玻璃幕墙拉出城市光带）
function buildNightEnvironment(renderer) {
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x020611);

  const domeGeo = new THREE.SphereGeometry(50, 32, 20);
  const domeMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    uniforms: {},
    vertexShader: `
      varying vec3 vP;
      void main() { vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
    `,
    fragmentShader: `
      varying vec3 vP;
      void main() {
        vec3 d = normalize(vP);
        float h = d.y;
        vec3 col = mix(vec3(0.065, 0.06, 0.05), vec3(0.018, 0.04, 0.10), smoothstep(-0.08, 0.32, h));
        col = mix(col, vec3(0.008, 0.018, 0.05), smoothstep(0.32, 0.9, h));
        if (h < 0.0) col = mix(vec3(0.14, 0.09, 0.04), vec3(0.015, 0.022, 0.045), clamp(-h * 3.0, 0.0, 1.0));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  envScene.add(new THREE.Mesh(domeGeo, domeMat));

  // 地平线一圈暖琥珀城市灯带（让玻璃幕墙映出金黄色城市地平线反射）
  const warmBand = new THREE.Mesh(
    new THREE.CylinderGeometry(42, 42, 6, 48, 1, true),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(0.3, 0.2, 0.1), side: THREE.DoubleSide })
  );
  warmBand.position.y = 1.5;
  envScene.add(warmBand);

  // 几组模拟邻楼灯火的长条竖向发光板（产生玻璃上的竖向暖/冷高光条纹）
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2;
    const r = 36;
    const isCool = i % 4 === 0;
    const strip = new THREE.Mesh(
      new THREE.PlaneGeometry(2.2 + (i % 3) * 1.4, 14 + (i % 4) * 5),
      new THREE.MeshBasicMaterial({
        color: isCool ? new THREE.Color(0.3, 0.62, 1.2) : new THREE.Color(0.85, 0.62, 0.34),
        side: THREE.DoubleSide,
      })
    );
    strip.position.set(Math.cos(a) * r, 6 + (i % 3) * 3, Math.sin(a) * r);
    strip.lookAt(0, strip.position.y, 0);
    envScene.add(strip);
  }

  const pmrem = new THREE.PMREMGenerator(renderer);
  const rt = pmrem.fromScene(envScene, 0.04);
  pmrem.dispose();
  envScene.traverse((o) => {
    if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); }
  });
  return rt.texture;
}

// 首屏灯火散景扩散 Pass：在四分之一分辨率上做 24 次黄金角圆盘散景核，把远处灯光晕开成柔光圆斑
const IntroBokehShader = {
  uniforms: {
    tDiffuse: { value: null },
    uAmount: { value: 0.0 },
    uResolution: { value: new THREE.Vector2(1440, 900) },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float uAmount;
    uniform vec2 uResolution;
    varying vec2 vUv;
    void main() {
      vec4 base = texture2D(tDiffuse, vUv);
      if (uAmount <= 0.001) { gl_FragColor = base; return; }
      // 散景半径（像素）随光圈收敛减小：近处与远端扩散最大，中间地平线略保留轮廓
      float horizonBand = abs(vUv.y - 0.34);
      float radiusPx = (4.5 + 7.0 * smoothstep(0.0, 0.3, horizonBand)) * uAmount;
      vec2 px = radiusPx / uResolution;
      vec3 acc = base.rgb * 0.6;
      float wSum = 0.6;
      for (int i = 0; i < 28; i++) {
        float fi = float(i) + 0.5;
        float r = sqrt(fi / 28.0);
        float a = fi * 2.39996323;
        vec2 uv = vUv + vec2(cos(a), sin(a)) * r * px;
        vec3 s = texture2D(tDiffuse, clamp(uv, 0.001, 0.999)).rgb;
        // 高光散景亮度提升：灯火点扩散成圆形亮斑（bokeh highlight boost）
        float lum = dot(s, vec3(0.2126, 0.7152, 0.0722));
        acc += s * (1.0 + lum * 0.9);
        wSum += 1.0 + lum * 0.9;
      }
      vec3 blurred = acc / wSum;
      vec3 mixed = mix(base.rgb, blurred, clamp(uAmount * 1.12, 0.0, 0.92)) * (1.0 - 0.2 * uAmount);
      gl_FragColor = vec4(mixed, base.a);
    }
  `,
};

// 线性空间色彩分级（放在 OutputPass 之前）：阴影偏青蓝、高光暖金，轻颗粒防夜空色带
const ColorGradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uGrain: { value: 0.0045 },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uGrain;
    varying vec2 vUv;
    float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      vec3 col = max(c.rgb, vec3(0.0));
      float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
      float shadowW = 1.0 - smoothstep(0.0, 0.08, lum);
      float hiW = smoothstep(0.3, 2.0, lum);
      // 暗部提一丝墨青，亮部保留香槟暖金
      col *= mix(vec3(1.0), vec3(0.92, 1.01, 1.12), shadowW * 0.55);
      col *= mix(vec3(1.0), vec3(1.05, 1.0, 0.91), hiW * 0.45);
      // 轻对比度 S 曲线（线性区）
      col = col * (0.94 + 0.06 * clamp(lum, 0.0, 1.0));
      // 轻胶片颗粒防止深蓝夜空 8bit 色带
      float g = (hash(vUv * 1913.0 + fract(uTime * 0.37) * 97.0) - 0.5) * uGrain;
      col += g * (0.35 + 0.65 * (1.0 - clamp(lum, 0.0, 1.0)));
      gl_FragColor = vec4(max(col, vec3(0.0)), c.a);
    }
  `,
};

// 导演机位预设
const CAMERA_PRESETS = [
  { name: "滨水全景", pos: new THREE.Vector3(-12, 16, 190), target: new THREE.Vector3(2, 62, -150), fov: 38 },
  { name: "主塔仰拍", pos: new THREE.Vector3(-62, 10, -30), target: new THREE.Vector3(-26, 88, -168), fov: 50 },
  { name: "高空灯海", pos: new THREE.Vector3(40, 116, 152), target: new THREE.Vector3(-4, 74, -158), fov: 46 },
];

export function createWorld({ canvas, onLaunchSound, onExplodeSound, onReadyPosterFireworks } = {}) {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    preserveDrawingBuffer: false,
    powerPreference: "high-performance",
  });
  let softwareGL = false;
  try {
    const gl = renderer.getContext();
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    const gpuName = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    softwareGL = /swiftshader|llvmpipe|software|basic render/i.test(gpuName);
  } catch { /* 忽略驱动信息读取失败 */ }

  const params = new URLSearchParams(window.location.search);
  const forceLow = params.get("quality") === "low";
  const forceHigh = params.get("quality") === "high";
  const lowQuality = !forceHigh && (softwareGL || forceLow);

  const maxDpr = lowQuality ? 0.85 : Math.min(window.devicePixelRatio || 1, 2);
  renderer.setPixelRatio(maxDpr);
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x040914);
  scene.fog = new THREE.FogExp2(new THREE.Color(0x0e1626), 0.00155);

  const camera = new THREE.PerspectiveCamera(40, window.innerWidth / window.innerHeight, 0.8, 1600);

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.05;
  controls.enablePan = false;
  controls.rotateSpeed = 0.36;
  controls.zoomSpeed = 0.5;
  controls.minPolarAngle = 1.12;  // 允许仰望高空烟花，但不翻过头顶
  controls.maxPolarAngle = 1.72;  // 最低不钻到水面以下看黑底
  controls.minAzimuthAngle = -0.42;
  controls.maxAzimuthAngle = 0.42;
  controls.minDistance = 55;
  controls.maxDistance = 300;

  let activePresetIdx = 0;
  function homePresetForAspect(aspect) {
    if (aspect >= 1) return CAMERA_PRESETS[0];
    // 竖屏专用机位：FOV 收窄到 50（而非旧版拉远+60°超广角），让主塔与桥清晰可读
    return { pos: new THREE.Vector3(2, 20, 214), target: new THREE.Vector3(8, 64, -155), fov: 48 };
  }

  let camAnim = null;
  function applyHomeFraming(resetPosition = true, instant = true) {
    const aspect = window.innerWidth / Math.max(1, window.innerHeight);
    camera.aspect = aspect;
    const preset = activePresetIdx === 0 ? homePresetForAspect(aspect) : CAMERA_PRESETS[activePresetIdx];
    camera.fov = preset.fov;
    camera.updateProjectionMatrix();
    if (resetPosition) {
      if (instant) {
        controls.target.copy(preset.target);
        camera.position.copy(preset.pos);
        controls.update();
      } else {
        camAnim = {
          fromPos: camera.position.clone(),
          toPos: preset.pos.clone(),
          fromTarget: controls.target.clone(),
          toTarget: preset.target.clone(),
          fromFov: camera.fov,
          toFov: preset.fov,
          t: 0,
          dur: 2.4,
        };
      }
    }
  }
  applyHomeFraming(true, true);

  // 灯光：IBL 环境光为主，半球补光 + 月光方向光勾勒暗部轮廓（不再把一颗大暖灯泡塞进城市中央）
  const hemi = new THREE.HemisphereLight(0x47689e, 0x6b4423, 0.5);
  scene.add(hemi);
  const moonLight = new THREE.DirectionalLight(0xa9c4ff, 0.6);
  moonLight.position.set(-140, 180, 80);
  scene.add(moonLight);
  const warmRim = new THREE.DirectionalLight(0xffb469, 0.34);
  warmRim.position.set(120, 40, -260);
  scene.add(warmRim);

  // 环境贴图（城市夜景 IBL）
  const envTex = buildNightEnvironment(renderer);
  scene.environment = envTex;
  scene.environmentIntensity = 1.0;

  // 子模块（为 city.update 提供相机引用用于光束 billboard 朝向对齐）
  scene.userData.camera = camera;
  const sky = createSky(scene);
  const city = createCity(scene);
  const water = createWater(scene, renderer);
  const lanterns = createLanterns(scene);

  let skyFlash = 0;
  const fireworks = createFireworks(scene, {
    renderer,
    onLaunch: () => onLaunchSound?.(),
    onExplode: (power, delay) => {
      skyFlash = Math.min(0.85, skyFlash + power * 0.22);
      onExplodeSound?.(power, delay);
    },
  });

  // 后期链：Scene(线性 HDR) → RenderPass(4x MSAA HalfFloat RT) → IntroBokeh(首屏合焦) → UnrealBloom(软膝) → ColorGrade → OutputPass(ACES+sRGB)
  const maxSamples = renderer.capabilities.maxSamples || 4;
  const msaaSamples = Math.min(4, maxSamples);
  const composerRT = new THREE.WebGLRenderTarget(window.innerWidth, window.innerHeight, {
    type: THREE.HalfFloatType,
    samples: msaaSamples,
  });
  const composer = new EffectComposer(renderer, composerRT);
  composer.setPixelRatio(maxDpr);
  composer.setSize(window.innerWidth, window.innerHeight);

  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);

  const introBokeh = new ShaderPass(IntroBokehShader);
  introBokeh.uniforms.uAmount.value = 0.32;
  composer.addPass(introBokeh);

  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(window.innerWidth, window.innerHeight),
    0.46,
    0.56,
    0.74
  );
  bloomPass.highPassUniforms.smoothWidth.value = 0.42;
  composer.addPass(bloomPass);

  const gradePass = new ShaderPass(ColorGradeShader);
  composer.addPass(gradePass);
  composer.addPass(new OutputPass());

  // 首屏光圈收敛动画
  let introAperture = 0.32;
  let introTargetAperture = 0.32;
  let lastWallMs = performance.now();

  function onResize() {
    const w = window.innerWidth, h = window.innerHeight;
    renderer.setSize(w, h, false);
    composer.setSize(w, h);
    introBokeh.uniforms.uResolution.value.set(w * currentDpr, h * currentDpr);
    applyHomeFraming(false);
  }
  window.addEventListener("resize", onResize);

  // 自适应画质：不再把 DPR 砍到 0.42（那会让画面彻底糊掉），底线 0.85
  let baseDpr = maxDpr;
  let currentDpr = maxDpr;
  let perfWindowStart = performance.now();
  let perfFrames = 0;
  let perfWarmupUntil = performance.now() + 2500;
  let lowFpsWindows = 0;
  function applyRenderDpr(dpr) {
    currentDpr = dpr;
    renderer.setPixelRatio(dpr);
    composer.setPixelRatio(dpr);
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    composer.setSize(window.innerWidth, window.innerHeight);
    introBokeh.uniforms.uResolution.value.set(window.innerWidth * dpr, window.innerHeight * dpr);
    fireworks.setDpr(dpr);
  }
  function watchPerformance() {
    const now = performance.now();
    perfFrames += 1;
    const elapsed = now - perfWindowStart;
    if (elapsed < 1600) return;
    const fps = (perfFrames * 1000) / elapsed;
    perfFrames = 0;
    perfWindowStart = now;
    if (now < perfWarmupUntil || document.hidden) return;
    if (fps < 42) lowFpsWindows += 1;
    else lowFpsWindows = Math.max(0, lowFpsWindows - 1);
    if (lowFpsWindows >= 3 && currentDpr > 0.85) {
      applyRenderDpr(Math.max(0.85, currentDpr - 0.15));
      lowFpsWindows = 0;
      perfWarmupUntil = now + 3000;
    }
  }

  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const waterPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

  // 环境烟花（平时克制、优雅、有留白，不是每 1.7s 乱炸 3 个大球）
  let pulse = 0;
  let autoFireworkTimer = 1.8;
  let ambientFireworksEnabled = true;
  const AMBIENT_TYPES = ["peony", "willow", "champagne", "palm", "willow", "peony"];

  return {
    renderer,
    scene,
    camera,
    controls,
    lanterns,
    fireworks,
    sky,
    city,
    water,
    lowQuality,

    /** 进入体验：光圈由 f/1.4 虚化缓动合焦，同时镜头柔和前推 */
    enterExperience() {
      introTargetAperture = 0.0;
      const aspect = camera.aspect;
      const preset = homePresetForAspect(aspect);
      camAnim = {
        fromPos: camera.position.clone().add(new THREE.Vector3(0, 6, 24)),
        toPos: preset.pos.clone(),
        fromTarget: preset.target.clone().add(new THREE.Vector3(0, 10, 0)),
        toTarget: preset.target.clone(),
        fromFov: preset.fov + 5,
        toFov: preset.fov,
        t: 0,
        dur: 2.8,
      };
    },

    setCameraPreset(idx) {
      activePresetIdx = ((idx % CAMERA_PRESETS.length) + CAMERA_PRESETS.length) % CAMERA_PRESETS.length;
      applyHomeFraming(true, false);
      return CAMERA_PRESETS[activePresetIdx].name;
    },
    get cameraPresetName() { return CAMERA_PRESETS[activePresetIdx].name; },

    update(dt, t, { pulseTarget = 0, allowAmbientFireworks = true, suppressAmbient = false } = {}) {
      const nowWall = performance.now();
      const wallDt = Math.min(1.0, Math.max(0.001, (nowWall - lastWallMs) / 1000));
      lastWallMs = nowWall;
      pulse = THREE.MathUtils.lerp(pulse, pulseTarget, Math.min(1, wallDt * 3));
      skyFlash *= Math.exp(-dt * 3.8);
      hemi.intensity = 0.5 + skyFlash * 0.65;

      // 光圈收敛（首屏 CSS blur 已移除，完全由此光学散景 Pass 承担）
      introAperture = THREE.MathUtils.lerp(introAperture, introTargetAperture, 1 - Math.exp(-wallDt * 2.2));
      if (Math.abs(introAperture - introTargetAperture) < 0.004) introAperture = introTargetAperture;
      introBokeh.uniforms.uAmount.value = introAperture;
      introBokeh.enabled = introAperture > 0.005;

      // 导演机位过渡
      if (camAnim) {
        camAnim.t += wallDt;
        const k = Math.min(1, camAnim.t / camAnim.dur);
        const ease = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
        camera.position.lerpVectors(camAnim.fromPos, camAnim.toPos, ease);
        controls.target.lerpVectors(camAnim.fromTarget, camAnim.toTarget, ease);
        camera.fov = THREE.MathUtils.lerp(camAnim.fromFov, camAnim.toFov, ease);
        camera.updateProjectionMatrix();
        if (k >= 1) camAnim = null;
      }

      city.update(dt, t, pulse + skyFlash * 0.3, skyFlash);
      sky.update(dt, t, skyFlash);
      water.update(dt, t, pulse + skyFlash * 0.5);
      lanterns.update(dt, t);
      fireworks.update(wallDt, t);

      if (allowAmbientFireworks && ambientFireworksEnabled && !suppressAmbient && !fireworks.textProtected) {
        autoFireworkTimer -= dt;
        if (autoFireworkTimer <= 0) {
          const aspect = camera.aspect;
          const spread = aspect < 1 ? 38 : 118;
          // 平时 1~2 朵雅致主花 + 偶发垂柳，主色香槟金，穿插朱红或冰蓝点缀
          const count = Math.random() < 0.35 ? 1 : 2;
          for (let b = 0; b < count; b++) {
            const side = b === 0 ? -1 : 1;
            const x = side * (34 + Math.random() * (spread - 34)) + (Math.random() - 0.5) * 24;
            const type = AMBIENT_TYPES[Math.floor(Math.random() * AMBIENT_TYPES.length)];
            const y = (type === "willow" ? 112 : 104) + Math.random() * 22;
            fireworks.launch({
              type: type === "champagne" ? "peony" : type,
              target: new THREE.Vector3(x, y, -108 - Math.random() * 30),
              scale: type === "willow" ? 1.2 : 1.05,
              paletteKey: type === "champagne" ? "champagne" : (Math.random() < 0.18 ? "crimsonGold" : undefined),
              delay: b * 0.42,
            });
          }
          autoFireworkTimer = 3.2 + Math.random() * 2.8;
        }
      }

      controls.update();
      watchPerformance();
      gradePass.uniforms.uTime.value = t;
    },

    render() {
      composer.render();
    },

    resetView() {
      activePresetIdx = 0;
      applyHomeFraming(true, true);
    },

    releaseLantern(pos) {
      return lanterns.release(pos || {});
    },

    /** 屏幕点 → 天空射线求交（固定高度 y≈118 平面），实现点哪里就在哪里附近绽放 */
    launchFireworks({ originScreen, count = 4, grand = false } = {}) {
      if (originScreen) {
        ndc.set((originScreen.x / window.innerWidth) * 2 - 1, -((originScreen.y / window.innerHeight) * 2 - 1));
        raycaster.setFromCamera(ndc, camera);
        const planeY = new THREE.Plane(new THREE.Vector3(0, 1, 0), -118);
        const hit = new THREE.Vector3();
        const ok = raycaster.ray.intersectPlane(planeY, hit);
        const cx = ok && Number.isFinite(hit.x) ? THREE.MathUtils.clamp(hit.x, -95, 105) : 0;
        const cz = ok ? THREE.MathUtils.clamp(hit.z, -170, -70) : -115;
        const types = ["peony", "willow", "champagne", "palm", "crimson"];
        for (let i = 0; i < (grand ? 4 : 3); i++) {
          const pick = types[Math.floor(Math.random() * types.length)];
          fireworks.launch({
            type: pick === "champagne" || pick === "crimson" ? "peony" : pick,
            target: new THREE.Vector3(cx + (Math.random() - 0.5) * 34, 108 + Math.random() * 24, cz - Math.random() * 18),
            scale: (grand ? 1.1 : 0.98) + Math.random() * 0.16,
            paletteKey: pick === "champagne" ? "champagne" : pick === "crimson" ? "crimsonGold" : undefined,
            delay: i * 0.26,
          });
        }
        return;
      }
      const n = grand ? count + 2 : count;
      const span = camera.aspect < 1 ? 58 : 150;
      for (let i = 0; i < n; i++) {
        let tx = (Math.random() - 0.5) * span + (camera.aspect < 1 ? 6 : 8);
        let ty = (grand ? 118 : 110) + Math.random() * 26;
        if (fireworks.textProtected) {
          // 净空期陪衬烟花只放在字烟花两侧远端或更高处，且避开文字中心 z 深度
          const side = tx < 24 ? -1 : 1;
          tx = side < 0 ? -78 - Math.random() * 30 : 106 + Math.random() * 26;
          ty = 102 + Math.random() * 26;
        }
        const types = ["peony", "willow", "champagne", "palm", "peony", "crimson"];
        const pick = types[Math.floor(Math.random() * types.length)];
        const type = pick === "champagne" || pick === "crimson" ? "peony" : pick;
        fireworks.launch({
          type,
          target: new THREE.Vector3(tx, type === "willow" ? ty + 6 : ty, -112 - Math.random() * 24),
          paletteKey: pick === "champagne" ? "champagne" : pick === "crimson" ? "crimsonGold" : undefined,
          scale: (grand ? 1.12 : 1.0) + Math.random() * 0.18,
          delay: i * (grand ? 0.28 : 0.34),
        });
      }
    },

    /** 江面点击放灯：射线与 y=0 水面求交，灯从点击处真实水面升起 */
    releaseLanternAtScreen(originScreen) {
      ndc.set((originScreen.x / window.innerWidth) * 2 - 1, -((originScreen.y / window.innerHeight) * 2 - 1));
      raycaster.setFromCamera(ndc, camera);
      const hit = new THREE.Vector3();
      if (raycaster.ray.intersectPlane(waterPlane, hit)) {
        // 避开远岸陆地（岸线以北不放水上灯）
        return lanterns.release({ x: THREE.MathUtils.clamp(hit.x, -95, 110), z: THREE.MathUtils.clamp(hit.z, -108, 70) });
      }
      return lanterns.release();
    },

    illuminateLanternSea() {
      lanterns.illuminate();
    },

    /** 招牌年份文字烟花：放在干净高层空域（横屏右上方、竖屏主塔上方高空），配无人机 halo 环绕 */
    celebrateTextFirework(textScale = 1.0, yearText = "2027", posOverride = null, burstScale = null) {
      const portrait = camera.aspect < 1;
      const pos = posOverride || (portrait
        ? new THREE.Vector3(22, 128, -112)
        : new THREE.Vector3(50, 110, -104));
      fireworks.burst("text", pos, burstScale || textScale * (portrait ? 0.64 : 1.05), yearText);
      sky.setDroneHalo();
      return pos;
    },

    setBuildingLed(mode, value = null, progress = 0, yearText = null) {
      city.setLedMode(mode, value, progress, yearText);
    },
    setDroneText(text, center = null) { sky.setDroneText(text, center); },
    setDroneRing() { sky.setDroneRing(); },
    setDroneHalo() { sky.setDroneHalo(); },
    setAmbientFireworks(enabled) { ambientFireworksEnabled = enabled; },

    /** 高分辨率离屏原生 3:4 海报渲染（1080×1440，完整一体构图，非截屏拉伸或方图硬拼） */
    renderPosterSceneDataUrl(width = 1080, height = 1440) {
      const sizeW = Array.isArray(width) ? width[0] : (height ? width : 1080);
      const sizeH = Array.isArray(width) ? width[1] : (height || Math.round(sizeW * 4 / 3));
      const prevDpr = renderer.getPixelRatio();
      const prevSize = renderer.getSize(new THREE.Vector2());
      const prevFov = camera.fov;
      const prevAspect = camera.aspect;
      const prevPos = camera.position.clone();
      const prevTarget = controls.target.clone();
      const prevIntroEnabled = introBokeh.enabled;
      const prevIntroAmount = introBokeh.uniforms.uAmount.value;
      const prevLedMode = city.ledModeName;

      introBokeh.enabled = false;
      introBokeh.uniforms.uAmount.value = 0;
      const prevAutoRotate = controls.autoRotate;
      controls.autoRotate = false;
      camera.fov = 56;
      camera.aspect = sizeW / sizeH;
      camera.position.set(4, 28, 254);
      controls.target.set(20, 76, -158);
      camera.updateProjectionMatrix();
      controls.update();
      camera.aspect = sizeW / sizeH;
      camera.updateProjectionMatrix();

      renderer.setPixelRatio(1);
      renderer.setSize(sizeW, sizeH, false);

      const rt = new THREE.WebGLRenderTarget(sizeW, sizeH, {
        type: THREE.HalfFloatType,
        samples: Math.min(4, renderer.capabilities.maxSamples || 4),
      });
      const posterComposer = new EffectComposer(renderer, rt);
      posterComposer.setPixelRatio(1);
      posterComposer.setSize(sizeW, sizeH);
      posterComposer.addPass(new RenderPass(scene, camera));
      const bp = new UnrealBloomPass(new THREE.Vector2(sizeW, sizeH), 0.48, 0.56, 0.76);
      bp.highPassUniforms.smoothWidth.value = 0.35;
      posterComposer.addPass(bp);
      posterComposer.addPass(new OutputPass());

      // 定格一帧已收敛的 2027 文字烟花放在主塔右侧上空，保证海报成品构图稳定
      const restoreText = fireworks.burstFrozenText
        ? fireworks.burstFrozenText(new THREE.Vector3(44, 115, -112), String(document.querySelector(".js-year")?.textContent?.trim() || "2027"), 0.9)
        : null;
      posterComposer.render();
      const url = renderer.domElement.toDataURL("image/png");
      if (restoreText) restoreText();

      posterComposer.dispose();
      rt.dispose();
      camera.position.copy(prevPos);
      controls.target.copy(prevTarget);
      camera.fov = prevFov;
      camera.aspect = prevAspect;
      camera.updateProjectionMatrix();
      controls.autoRotate = prevAutoRotate;
      controls.update();
      introBokeh.enabled = prevIntroEnabled;
      introBokeh.uniforms.uAmount.value = prevIntroAmount;
      renderer.setPixelRatio(prevDpr);
      renderer.setSize(prevSize.x, prevSize.y, false);
      composer.setPixelRatio(prevDpr);
      composer.setSize(prevSize.x, prevSize.y);
      return url;
    },

    captureDataUrl() {
      composer.render();
      return renderer.domElement.toDataURL("image/png");
    },
  };
}
