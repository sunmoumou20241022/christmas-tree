import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { createCity } from "./city.js";
import { createWater } from "./water.js";
import { createLanterns } from "./lanterns.js";
import { createFireworks } from "./fireworks.js";
import { createSky } from "./sky.js";

/**
 * 江畔 2027 跨年烟花盛典 —— 3D 世界门面。
 * 对外提供：更新/渲染、亲手放灯、烟花齐放、灯海点亮、楼宇 LED 倒数、无人机编队与画面截取。
 */
export function createWorld({ canvas, onLaunchSound, onExplodeSound } = {}) {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    preserveDrawingBuffer: true,
    powerPreference: "high-performance",
  });
  // 软件渲染器（如 CI 无 GPU 环境的 SwiftShader / llvmpipe）或显式 ?quality=low 时启用低负载画质
  let softwareGL = false;
  try {
    const gl = renderer.getContext();
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    const gpuName = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    softwareGL = /swiftshader|llvmpipe|software|basic render/i.test(gpuName);
  } catch { /* 忽略驱动信息读取失败 */ }
  const forceLow = new URLSearchParams(window.location.search).get("quality") === "low";
  const lowQuality = softwareGL || forceLow;
  const maxDpr = lowQuality ? 0.55 : Math.min(window.devicePixelRatio || 1, 2);
  renderer.setPixelRatio(maxDpr);
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x050b19);

  const camera = new THREE.PerspectiveCamera(52, window.innerWidth / window.innerHeight, 0.5, 1400);
  const HOME_TARGET = new THREE.Vector3(0, 36, -90);
  const HOME_POS = new THREE.Vector3(0, 20, 62);

  const controls = new OrbitControls(camera, canvas);
  controls.target.copy(HOME_TARGET);
  controls.enableDamping = true;
  controls.dampingFactor = 0.045;
  controls.enablePan = false;
  controls.rotateSpeed = 0.45;
  controls.zoomSpeed = 0.6;
  controls.minPolarAngle = 1.05; // 保持江面在视野内，允许仰望高空烟花
  controls.maxPolarAngle = 1.9;
  controls.minAzimuthAngle = -0.55;
  controls.maxAzimuthAngle = 0.55;
  controls.minDistance = 28;
  controls.maxDistance = 320;

  function applyHomeFraming(resetPosition = true) {
    const aspect = window.innerWidth / Math.max(1, window.innerHeight);
    camera.aspect = aspect;
    camera.fov = aspect < 1 ? 60 : 52;
    camera.updateProjectionMatrix();
    if (resetPosition) {
      const dir = HOME_POS.clone().sub(HOME_TARGET);
      const scale = aspect < 1 ? THREE.MathUtils.clamp(Math.pow(1 / aspect, 0.62), 1, 1.85) : 1;
      controls.target.copy(HOME_TARGET);
      camera.position.copy(HOME_TARGET).addScaledVector(dir, scale);
      controls.maxDistance = aspect < 1 ? 320 : 195;
      controls.update();
    }
  }
  applyHomeFraming(true);

  // 灯光
  const ambient = new THREE.AmbientLight(0x334a78, 1.05);
  scene.add(ambient);
  const moonLight = new THREE.DirectionalLight(0x9db8ff, 0.85);
  moonLight.position.set(-60, 120, 60);
  scene.add(moonLight);
  const cityWarm = new THREE.PointLight(0xffb35c, 1800, 260, 1.6);
  cityWarm.position.set(0, 30, -95);
  scene.add(cityWarm);

  // 子模块
  const sky = createSky(scene);
  const city = createCity(scene);
  const water = createWater(scene, renderer);
  if (lowQuality) water.setReflectionInterval(2);
  const lanterns = createLanterns(scene);

  let skyFlash = 0;
  const fireworks = createFireworks(scene, {
    renderer,
    onLaunch: () => onLaunchSound?.(),
    onExplode: (power, delay) => {
      skyFlash = Math.min(1.1, skyFlash + power * 0.32);
      onExplodeSound?.(power, delay);
    },
  });

  // 后期辉光
  const composer = new EffectComposer(renderer);
  composer.setPixelRatio(maxDpr);
  composer.setSize(window.innerWidth, window.innerHeight);
  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);
  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(window.innerWidth, window.innerHeight),
    0.34, // strength：克制细腻的辉光，避免整屏奶白过曝
    0.3,  // radius
    1.0   // threshold：普通楼窗低于阈值，只有灯芯与烟花核心发光
  );
  composer.addPass(bloomPass);
  composer.addPass(new OutputPass());

  // 自适应事件
  function onResize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    renderer.setSize(w, h, false);
    composer.setSize(w, h);
    applyHomeFraming(false);
  }
  window.addEventListener("resize", onResize);

  // 状态控制
  let pulse = 0; // 楼宇/光束脉冲强度（倒数与零点时升高）
  let autoFireworkTimer = 1.4; // 下一发环境自动烟花倒计时
  let ambientFireworksEnabled = true;

  // 自适应画质守护：以真实墙钟帧间隔评估性能，带迟滞回差防抖动
  // 第 1 档：倒影隔帧复用；第 2 档：进一步降低渲染像素比；外部负载消失后可缓慢回升
  const baseDpr = maxDpr;
  const minTier = lowQuality ? 1 : 0;
  let currentDpr = maxDpr;
  let qualityTier = minTier;
  let perfWindowStart = performance.now();
  let perfFrames = 0;
  let perfWarmupUntil = performance.now() + 1800;
  let lowFpsWindows = 0;
  let highFpsWindows = 0;
  function applyRenderDpr(dpr) {
    currentDpr = dpr;
    renderer.setPixelRatio(dpr);
    composer.setPixelRatio(dpr);
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    composer.setSize(window.innerWidth, window.innerHeight);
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
    if (fps < 52) lowFpsWindows += 1;
    else lowFpsWindows = Math.max(0, lowFpsWindows - 1);

    if (lowFpsWindows >= 2 && qualityTier === 0) {
      qualityTier = 1;
      water.setReflectionInterval(2);
      lowFpsWindows = 0;
      highFpsWindows = 0;
      perfWarmupUntil = now + 2000;
    } else if (lowFpsWindows >= 2 && qualityTier === 1) {
      qualityTier = 2;
      applyRenderDpr(Math.max(lowQuality ? 0.42 : 0.72, currentDpr * 0.8));
      lowFpsWindows = 0;
      highFpsWindows = 0;
      perfWarmupUntil = now + 2000;
    } else if (fps >= 57 && qualityTier > minTier && now >= perfWarmupUntil) {
      highFpsWindows += 1;
      if (highFpsWindows >= 4) {
        qualityTier -= 1;
        if (qualityTier === 0) {
          water.setReflectionInterval(1);
          applyRenderDpr(baseDpr);
        } else {
          applyRenderDpr(baseDpr);
        }
        highFpsWindows = 0;
        lowFpsWindows = 0;
        perfWarmupUntil = now + 6000;
      }
    } else {
      highFpsWindows = 0;
    }
  }

  return {
    renderer,
    scene,
    camera,
    controls,
    lanterns,
    fireworks,
    sky,
    city,
    lowQuality,
    get qualityTier() { return qualityTier; },

    update(dt, t, { pulseTarget = 0, allowAmbientFireworks = true } = {}) {
      pulse = THREE.MathUtils.lerp(pulse, pulseTarget, Math.min(1, dt * 3));
      skyFlash *= Math.exp(-dt * 3.4);
      ambient.intensity = 1.05 + skyFlash * 0.9;

      // 极缓慢的呼吸运镜感（不影响用户拖拽）
      sky.update(dt, t, skyFlash);
      city.update(dt, t, pulse + skyFlash * 0.25);
      water.update(dt, t, pulse + skyFlash * 0.4);
      lanterns.update(dt, t);
      fireworks.update(dt, t);

      if (allowAmbientFireworks && ambientFireworksEnabled) {
        autoFireworkTimer -= dt;
        if (autoFireworkTimer <= 0) {
          const aspect = camera.aspect;
          const spread = aspect < 1 ? 32 : 108;
          // 环境烟花一次小连发 2~3 朵，炸点位于天际线上方的开阔夜空
          const types = ["peony", "willow", "peony", "palm", "goldStrobe"];
          const burstN = 2 + Math.floor(Math.random() * 2);
          for (let b = 0; b < burstN; b++) {
            let x = (Math.random() - 0.5) * spread * 2.2;
            if (fireworks.textProtected && Math.abs(x) < 52) x = (x < 0 ? -1 : 1) * (56 + Math.random() * 24);
            const type = types[Math.floor(Math.random() * types.length)];
            const isWillow = type === "willow";
            const y = (isWillow ? 90 : 80) + Math.random() * 20;
            const z = -76 - Math.random() * 24;
            fireworks.launch({
              type: type === "goldStrobe" ? "strobe" : type,
              target: new THREE.Vector3(x, y, z),
              scale: 0.86 + Math.random() * 0.28,
              paletteKey: type === "goldStrobe" ? "champagne" : undefined,
              delay: b * 0.34,
            });
          }
          autoFireworkTimer = 1.7 + Math.random() * 1.6;
        }
      }

      controls.update();
      watchPerformance();
    },

    render() {
      composer.render();
    },

    resetView() {
      applyHomeFraming(true);
    },

    /** 在江面/指定位置放一盏心愿灯 */
    releaseLantern(pos) {
      return lanterns.release(pos || {});
    },

    /** 放一轮烟花（可选屏幕点击位置） */
    launchFireworks({ originScreen, count = 5, grand = false } = {}) {
      const aspect = camera.aspect;
      const spreadScale = aspect < 1 ? 0.42 : 1;
      if (originScreen) {
        const tx = THREE.MathUtils.clamp((originScreen.x / window.innerWidth - 0.5) * 170 * spreadScale, -82, 82);
        const ty = THREE.MathUtils.clamp((0.78 - originScreen.y / window.innerHeight) * 185, 72, 116);
        for (let i = 0; i < (grand ? 5 : 3); i++) {
          const types = ["peony", "willow", "palm", "strobe", "heart"];
          fireworks.launch({
            type: types[Math.floor(Math.random() * types.length)],
            target: new THREE.Vector3(tx + (Math.random() - 0.5) * 24 * spreadScale, ty + (Math.random() - 0.5) * 12, -84 - Math.random() * 24),
            scale: (grand ? 1.08 : 0.92) + Math.random() * 0.2,
            delay: i * 0.24,
          });
        }
      } else {
        const n = grand ? count + 2 : count;
        const span = 185;
        for (let i = 0; i < n; i++) {
          let tx = (Math.random() - 0.5) * span * spreadScale;
          if (fireworks.textProtected && Math.abs(tx) < 52) tx = (tx < 0 ? -1 : 1) * (56 + Math.random() * 24);
          const types = ["peony", "willow", "champagnePeony", "peony", "palm", "willow", "heart"];
          const pick = types[Math.floor(Math.random() * types.length)];
          const type = grand && i % 4 === 0 ? "willow" : (pick === "champagnePeony" ? "peony" : pick);
          const ty = (type === "willow" ? 88 : 78) + Math.random() * 20;
          const tz = -76 - Math.random() * 24;
          fireworks.launch({
            type,
            target: new THREE.Vector3(tx, ty, tz),
            paletteKey: pick === "champagnePeony" ? "champagne" : undefined,
            scale: (grand ? 1.05 : 0.94) + Math.random() * 0.2,
            delay: i * (grand ? 0.26 : 0.32),
          });
        }
      }
    },

    illuminateLanternSea() {
      lanterns.illuminate();
    },

    /** 高空中直接绽放年份文字烟花（零点仪式招牌） */
    celebrateTextFirework(textScale = 1.12, yearText = "2027") {
      const portrait = camera.aspect < 1;
      const s = portrait ? 1.24 : 1.0;
      fireworks.burst("text", new THREE.Vector3(0, portrait ? 99 : 88, -96), textScale * s, yearText);
      sky.setDroneHalo();
    },

    setBuildingLed(mode, value = null, progress = 0, yearText = null) {
      city.setLedMode(mode, value, progress, yearText);
    },

    setDroneText(text) {
      sky.setDroneText(text);
    },
    setDroneRing() {
      sky.setDroneRing();
    },

    setAmbientFireworks(enabled) {
      ambientFireworksEnabled = enabled;
    },

    /** 截取当前 3D 画面为 PNG dataURL（用于新年海报） */
    captureDataUrl() {
      composer.render();
      return renderer.domElement.toDataURL("image/png");
    },
  };
}
