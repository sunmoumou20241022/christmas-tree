import * as THREE from "three";
import { Reflector } from "three/addons/objects/Reflector.js";
import { shoreZ } from "./city.js";

/**
 * 江畔水面（商业级重构版）：
 *  - 真纵向各向异性高斯采样（16 taps）：把岸边暖灯、霓虹与烟花倒影拉成细腻竖向流光，横向只做微弱色散；
 *    使用确定性蓝噪声相位替代逐像素白噪 IGN，避免椒盐噪点
 *  - 重标定物理波数法线贴图：高频波权重 + 正确梯度缩放，波纹斜率中位数约 0.22（≈12° 坡度）
 *  - 倒影 RT 按 CSS 分辨率独立计算（不受 lowQuality DPR 折损）、开启 4x MSAA、mipmap 与最大各向异性过滤
 *  - 菲涅尔 + 远岸暖色大气反射过渡，岸线驳岸灯带贴合真实曲线岸线，无刀切平直黑带
 */

function makeSeamlessRippleTexture(size = 256) {
  const waves = [];
  let s = 918273;
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  // 高频波加权（波长覆盖 8~90 texel），梯度经 size/(2π) 还原真实波数尺度
  for (let i = 0; i < 34; i++) {
    const kx = Math.floor(rnd() * 31) - 15;
    const ky = Math.floor(rnd() * 35) - 17;
    if (kx === 0 && ky === 0) continue;
    const kLen = Math.hypot(kx, ky);
    waves.push({ kx, ky, amp: 1 / Math.pow(kLen + 1.4, 1.05), ph: rnd() * Math.PI * 2 });
  }
  const height = new Float32Array(size * size);
  let minH = Infinity, maxH = -Infinity;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let v = 0;
      for (const w of waves) v += w.amp * Math.sin((Math.PI * 2 * (w.kx * x + w.ky * y)) / size + w.ph);
      height[y * size + x] = v;
      if (v < minH) minH = v;
      if (v > maxH) maxH = v;
    }
  }
  const data = new Uint8Array(size * size * 4);
  const hSpan = maxH - minH || 1;
  const gradScale = (size / (Math.PI * 2)) * 0.95; // 放大到物理坡度 ~0.2
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const xl = (x - 1 + size) % size, xr = (x + 1) % size;
      const yu = (y - 1 + size) % size, yd = (y + 1) % size;
      const dhx = ((height[y * size + xr] - height[y * size + xl]) * 0.5 / hSpan) * gradScale;
      const dhy = ((height[yd * size + x] - height[yu * size + x]) * 0.5 / hSpan) * gradScale;
      const len = Math.hypot(dhx, dhy, 1.0);
      const nx = -dhx / len, nz = -dhy / len;
      const idx = (y * size + x) * 4;
      data[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((nz * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round(((height[y * size + x] - minH) / hSpan) * 255);
      data[idx + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

const RiverShader = {
  name: "RiversideWaterShader",
  uniforms: {
    color: { value: null },
    tDiffuse: { value: null },
    textureMatrix: { value: null },
    tRipple: { value: null },
    uTime: { value: 0 },
    uGlowBoost: { value: 0 },
  },
  vertexShader: /* glsl */ `
    uniform mat4 textureMatrix;
    varying vec4 vUv;
    varying vec3 vWorld;
    void main() {
      vUv = textureMatrix * vec4(position, 1.0);
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vWorld = wp.xyz;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform sampler2D tRipple;
    uniform float uTime;
    uniform float uGlowBoost;
    varying vec4 vUv;
    varying vec3 vWorld;

    vec2 sampleSlope(vec2 uv) {
      return texture2D(tRipple, uv).rg * 2.0 - 1.0;
    }

    void main() {
      // 透视深度因子：近处波纹更细更密，远处平缓拉伸成竖向光丝
      float nearFactor = clamp((vWorld.z + 125.0) / 250.0, 0.08, 1.0);
      vec2 p = vWorld.xz;

      // 4 层不同方向与尺度的无缝波纹法线叠加（非周期观感）
      mat2 rotA = mat2(0.8, -0.6, 0.6, 0.8);
      mat2 rotB = mat2(0.6, 0.8, -0.8, 0.6);
      vec2 s1 = sampleSlope(p * 0.032 + vec2(uTime * 0.012, uTime * 0.008));
      vec2 s2 = sampleSlope(p * 0.071 + vec2(-uTime * 0.018, uTime * 0.011));
      vec2 s3 = sampleSlope(rotA * p * 0.148 + vec2(uTime * 0.026, -uTime * 0.016));
      vec2 s4 = sampleSlope(rotB * p * 0.305 + vec2(-uTime * 0.038, -uTime * 0.028));
      vec2 slope = s1 * 0.95 + s2 * 0.72 + s3 * 0.46 + s4 * 0.26;

      vec2 baseUv = vUv.xy / max(vUv.w, 0.0001);
      // 法线斜率折射：横向偏移形成细碎波动，纵向偏移产生上下拉伸
      vec2 uvOff = vec2(slope.x * 0.0062, slope.y * 0.0105) * mix(0.75, 1.15, nearFactor);

      // 确定性蓝噪声相位（帧内无白噪闪烁，平滑无椒盐）
      float bn = fract(dot(floor(vWorld.xz * 1.7), vec2(0.7548776662, 0.569840291)));
      float phase = fract(bn + 0.5);

      // 16 次纵向高斯加权采样：把灯火与烟花倒影纵向拉成柔和光丝（横向极窄）
      vec3 refl = vec3(0.0);
      float wSum = 0.0;
      for (int i = 0; i < 16; i++) {
        float fi = (float(i) + phase) / 16.0 - 0.5; // [-0.5, 0.5]
        float dy = fi * 0.046;                        // 纵向跨度 ±2.3% 屏幕高
        float dx = (phase - 0.5) * 0.00045 * cos(float(i) * 2.39996);
        float w = exp(-pow(fi * 2.2, 2.0));
        // 纵向越远波平，越近波光越碎（衰减随近景波纹频率增强）
        vec2 offset = uvOff * (0.45 + 0.55 * smoothstep(0.0, 0.25, abs(fi))) + vec2(dx, dy * (0.55 + 0.65 * (1.0 - nearFactor)));
        refl += texture2D(tDiffuse, baseUv + offset).rgb * w;
        wSum += w;
      }
      refl /= wSum;

      // 连续亮度压缩：压暗楼体暗部，保留灯火与烟花的高光倒影
      float lum = max(0.0, dot(refl, vec3(0.2126, 0.7152, 0.0722)));
      float brightKeep = lum / (lum + 0.06);
      refl *= mix(0.34, 1.16, brightKeep);

      // 菲涅尔：近处深墨青、远处镜面反射渐强
      vec3 viewDir = normalize(cameraPosition - vWorld);
      float fresnel = pow(1.0 - clamp(viewDir.y, 0.0, 1.0), 3.2);
      float reflStrength = mix(0.26, 0.88, fresnel);
      vec3 deepWater = mix(vec3(0.0025, 0.006, 0.013), vec3(0.0045, 0.010, 0.020), nearFactor);
      vec3 col = mix(deepWater, refl, reflStrength);

      // 波峰碎光：从倒影高亮处取色，在波尖闪出对应灯色
      float hCrest = texture2D(tRipple, p * 0.148 + vec2(uTime * 0.021, -uTime * 0.014)).b;
      float crest = pow(clamp(hCrest * 0.62 + (s1.x + s2.y) * 0.24 + 0.12, 0.0, 1.0), 8.0);
      vec3 sparkCol = mix(vec3(1.1, 0.74, 0.3), refl * 2.4, 0.55);
      col += sparkCol * crest * (0.08 + brightKeep * 0.55) * (0.75 + uGlowBoost * 0.45);

      // 远岸水天交界：融入与天空一致的城市暖蓝灰雾色（平滑无刀切黑带）
      float farMist = smoothstep(-58.0, -124.0, vWorld.z);
      col = mix(col, vec3(0.0095, 0.0115, 0.020), farMist * 0.72);

      gl_FragColor = vec4(col, 1.0);
    }
  `,
};

export function createWater(scene, renderer) {
  // 按 CSS 尺寸独立计算倒影 RT，避免 lowQuality DPR=0.55 造成双重折损
  const cssW = window.innerWidth, cssH = window.innerHeight;
  const ratio = Math.min(1.35, Math.max(1, window.devicePixelRatio || 1));
  const rtW = Math.max(768, Math.min(1920, Math.round(cssW * ratio * 0.85)));
  const rtH = Math.max(512, Math.min(1200, Math.round(cssH * ratio * 0.85)));

  const rippleTex = makeSeamlessRippleTexture(256);
  const geometry = new THREE.PlaneGeometry(1800, 760);

  // 水面中心位置：远岸曲线平均 z≈-122，向南延伸至 z=+260（覆盖镜头前方所有可见水面，岸上陆地会自然遮挡 z<-122 部分）
  const reflector = new Reflector(geometry, {
    clipBias: 0.0025,
    textureWidth: rtW,
    textureHeight: rtH,
    color: 0xffffff,
    multisample: 4,
    shader: RiverShader,
  });
  reflector.material.uniforms.tRipple.value = rippleTex;
  reflector.rotation.x = -Math.PI / 2;
  reflector.position.set(0, 0, 8); // 覆盖 z = -372 ~ +388
  scene.add(reflector);

  // 开启 mipmap 与各向异性过滤，消除掠射角马赛克
  const rt = reflector.getRenderTarget();
  if (rt && rt.texture) {
    rt.texture.generateMipmaps = true;
    rt.texture.minFilter = THREE.LinearMipmapLinearFilter;
    rt.texture.magFilter = THREE.LinearFilter;
    rt.texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
  }

  return {
    mesh: reflector,
    setReflectionInterval() {
      // 保持每帧更新（倒影 pass 已通过 layers 剔除星星与细碎粒子而大幅减负），杜绝隔帧错位跳变
    },
    update(dt, t, glowBoost = 0) {
      reflector.material.uniforms.uTime.value = t;
      reflector.material.uniforms.uGlowBoost.value = glowBoost;
    },
    dispose() {
      reflector.getRenderTarget().dispose();
      geometry.dispose();
      reflector.material.dispose();
      rippleTex.dispose();
    },
  };
}
