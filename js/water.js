import * as THREE from "three";
import { Reflector } from "three/addons/objects/Reflector.js";

/**
 * 江畔水面（第三版）：基于 Reflector 的实时镜面反射 + 预生成无缝多尺度波纹法线纹理。
 * 设计要点（针对「水面硬色块 / 塑料感」根因）：
 *  - 预生成严格周期无缝的多频波法线贴图（RG=法线斜率，B=波峰高度），GPU 仅做纹理采样，开销远低于多层 ALU 噪声；
 *  - 4 个不同方向、尺度、流速的法线层叠加，打破规则正弦横向拉丝（正弦波条纹是塑料感的来源）；
 *  - 5 次黄金角螺旋 + IGN 抖动柔化采样，消除规则竖条拖影与 banding，呈镜头散景式柔化；
 *  - 连续有理函数 lum/(lum+k) 亮度压缩替代陡峭 smoothstep 阈值，彻底消除明暗二值化硬色块边界；
 *  - 波峰碎光颜色部分取自倒影本身（霓虹/灯火下自然映出对应颜色），不再使用写死位置的假光路 lanes。
 */

function makeSeamlessRippleTexture(size = 256) {
  const waves = [];
  let s = 918273;
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  for (let i = 0; i < 22; i++) {
    const kx = Math.floor(rnd() * 13) - 6;
    const ky = Math.floor(rnd() * 13) - 6;
    if (kx === 0 && ky === 0) continue;
    const kLen = Math.hypot(kx, ky);
    waves.push({ kx, ky, amp: 1 / Math.pow(kLen + 1.2, 1.32), ph: rnd() * Math.PI * 2 });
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
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const xl = (x - 1 + size) % size, xr = (x + 1) % size;
      const yu = (y - 1 + size) % size, yd = (y + 1) % size;
      const dhx = (height[y * size + xr] - height[y * size + xl]) * 0.5;
      const dhy = (height[yd * size + x] - height[yu * size + x]) * 0.5;
      // 归一化为单位法线后取切向分量
      const len = Math.hypot(dhx * 1.6, dhy * 1.6, 1.0);
      const nx = -(dhx * 1.6) / len, nz = -(dhy * 1.6) / len;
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
      vec4 s = texture2D(tRipple, uv);
      return s.rg * 2.0 - 1.0;
    }

    void main() {
      float nearFactor = clamp((vWorld.z + 92.0) / 128.0, 0.14, 1.0);
      float roughScale = 0.42 + 0.58 * nearFactor;

      // 4 层不同方向与尺度的无缝波纹法线叠加（非周期观感，无规则正弦条纹）
      vec2 p = vWorld.xz;
      mat2 rotA = mat2(0.8, -0.6, 0.6, 0.8);
      mat2 rotB = mat2(0.6, 0.8, -0.8, 0.6);
      vec2 s1 = sampleSlope(p * 0.021 + vec2(uTime * 0.010, uTime * 0.006));
      vec2 s2 = sampleSlope(p * 0.047 + vec2(-uTime * 0.014, uTime * 0.009));
      vec2 s3 = sampleSlope(rotA * p * 0.105 + vec2(uTime * 0.021, -uTime * 0.013));
      vec2 s4 = sampleSlope(rotB * p * 0.235 + vec2(-uTime * 0.033, -uTime * 0.024));
      vec2 slope = (s1 * 1.0 + s2 * 0.78 + s3 * 0.52 + s4 * 0.32) * roughScale;

      // 先透视除法得到归一化 UV，再叠加非均匀 UV 偏移与螺旋散景采样
      vec2 baseUv = vUv.xy / max(vUv.w, 0.0001);
      vec2 uvOff = slope * vec2(0.022, 0.013);
      float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));

      // 5 次黄金角螺旋 + 抖动柔化采样：自然散景模糊，消除拖影硬条
      vec3 refl = vec3(0.0);
      float wSum = 0.0;
      float blurR = 0.0016 + 0.0012 * (1.0 - nearFactor);
      for (int i = 0; i < 5; i++) {
        float fi = float(i) + ign;
        float r = sqrt(fi / 5.0) * blurR;
        float a = fi * 2.39996323;
        vec2 disc = vec2(cos(a), sin(a)) * vec2(r, r * 1.45);
        float w = 1.0 - (r / blurR) * 0.28;
        refl += texture2D(tDiffuse, baseUv + uvOff + disc).rgb * w;
        wSum += w;
      }
      refl /= wSum;

      // 连续有理函数亮度映射：无阈值、无硬边，压暗未点亮楼体底色，保留灯火与烟花高光
      float lum = max(0.0, dot(refl, vec3(0.2126, 0.7152, 0.0722)));
      float brightKeep = lum / (lum + 0.075);
      refl *= mix(0.38, 1.12, brightKeep);

      // 菲涅尔：近处深墨水色、远处完整反射
      vec3 viewDir = normalize(cameraPosition - vWorld);
      float fresnel = pow(1.0 - clamp(viewDir.y, 0.0, 1.0), 3.6);
      float reflStrength = mix(0.24, 0.86, fresnel);
      vec3 deepWater = mix(vec3(0.001, 0.0024, 0.007), vec3(0.0022, 0.0055, 0.014), nearFactor);
      vec3 col = mix(deepWater, refl, reflStrength);

      // 波峰碎光闪烁：以倒影高光色自然着色（霓虹招牌与灯火在波纹尖峰上闪出本色）
      float hCrest = texture2D(tRipple, p * 0.105 + vec2(uTime * 0.019, -uTime * 0.012)).b;
      float crest = pow(clamp(hCrest * 0.65 + (s1.x + s2.y) * 0.28 + 0.18, 0.0, 1.0), 7.0);
      vec3 sparkCol = mix(vec3(1.35, 0.88, 0.34), refl * 3.2, 0.52);
      col += sparkCol * crest * (0.18 + brightKeep * 0.95) * roughScale * (0.85 + uGlowBoost * 0.5);

      // 远端水天交界融入城市金色地平雾光（平滑过渡）
      float farMist = smoothstep(-30.0, -96.0, vWorld.z);
      col = mix(col, vec3(0.007, 0.009, 0.018), farMist * 0.48);

      gl_FragColor = vec4(col, 1.0);
    }
  `,
};

export function createWater(scene, renderer) {
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  const rtW = Math.max(384, Math.min(1024, Math.floor(size.x * 0.68)));
  const rtH = Math.max(256, Math.min(640, Math.floor(size.y * 0.68)));
  const rippleTex = makeSeamlessRippleTexture(256);

  const geometry = new THREE.PlaneGeometry(1100, 700);
  const reflector = new Reflector(geometry, {
    clipBias: 0.003,
    textureWidth: rtW,
    textureHeight: rtH,
    color: 0xffffff,
    multisample: 0,
    shader: RiverShader,
  });
  reflector.material.uniforms.tRipple.value = rippleTex;
  reflector.rotation.x = -Math.PI / 2;
  reflector.position.set(0, 0, -35); // 覆盖 z=-385 至 +315
  scene.add(reflector);

  // 低性能设备可隔帧复用上一帧倒影纹理，显著降低软件渲染/低端 GPU 的绘制开销
  let reflectionInterval = 1;
  let reflectionTick = 0;
  const baseBeforeRender = reflector.onBeforeRender;
  reflector.onBeforeRender = function (r, s, c) {
    reflectionTick += 1;
    if (reflectionInterval > 1 && reflectionTick % reflectionInterval !== 1) return;
    baseBeforeRender.call(this, r, s, c);
  };

  return {
    mesh: reflector,
    setReflectionInterval(n) {
      reflectionInterval = Math.max(1, Math.floor(Number(n) || 1));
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
