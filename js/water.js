import * as THREE from "three";
import { Reflector } from "three/addons/objects/Reflector.js";

/**
 * 江畔水面：基于 Reflector 的实时镜面反射，叠加透视校正的多频波纹扰动、
 * 纵向拖影柔化、菲涅尔深浅水色与细碎金色波光，呈现真实夜江倒影质感。
 */

const RiverShader = {
  name: "RiversideWaterShader",
  uniforms: {
    color: { value: null },
    tDiffuse: { value: null },
    textureMatrix: { value: null },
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
    uniform float uTime;
    uniform float uGlowBoost;
    varying vec4 vUv;
    varying vec3 vWorld;

    float hash21(vec2 p) {
      p = fract(p * vec2(123.34, 456.21));
      p += dot(p, p + 45.32);
      return fract(p.x * p.y);
    }
    float vnoise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      vec2 u = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
                 mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x), u.y);
    }

    void main() {
      // 近大远小的波纹幅度系数
      float nearFactor = clamp((vWorld.z + 92.0) / 128.0, 0.12, 1.0);
      float roughScale = 0.35 + 0.65 * nearFactor;

      // 多频风纹：正弦交叉波（低指令开销）叠加一层细噪声，横向剪切打破建筑水平边界
      float w1 = sin(vWorld.z * 0.86 + vWorld.x * 0.13 - uTime * 1.15);
      float w2 = sin(vWorld.z * 2.1 - vWorld.x * 0.34 + uTime * 1.65);
      float w3 = sin(vWorld.z * 4.3 + vWorld.x * 0.57 - uTime * 2.4);
      float nFine = vnoise(vec2(vWorld.x * 0.3, vWorld.z * 1.5 - uTime * 1.1)) - 0.5;
      float offsetX = (w1 * 0.0048 + w2 * 0.0032 + w3 * 0.0016 + nFine * 0.009) * roughScale;
      float waveY = (w2 * 0.0016 + w3 * 0.0008) * roughScale;

      // 7 次纵向高斯加权采样：竖向拉伸柔化，把硬边色块拉成连续光影渐变
      vec3 refl = vec3(0.0);
      float wSum = 0.0;
      for (int i = -3; i <= 3; i++) {
        float fi = float(i);
        float w = exp(-fi * fi * 0.18);
        float dy = fi * 0.0056 * (0.45 + nearFactor);
        float shearJitter = sin(fi * 2.3 + uTime * 2.0 + vWorld.z * 3.0) * 0.0007;
        vec4 pUv = vec4(vUv.x + (offsetX + shearJitter) * vUv.w, vUv.y + (waveY + dy) * vUv.w, vUv.z, vUv.w);
        refl += texture2DProj(tDiffuse, pUv).rgb * w;
        wSum += w;
      }
      refl /= wSum;

      // 暗部吸收 / 高光保留：压掉未点亮楼体的灰褐反射色块，只让灯火、窗光与烟花在水面闪耀
      float lum = dot(refl, vec3(0.2126, 0.7152, 0.0722));
      float brightKeep = smoothstep(0.012, 0.14, lum);
      refl *= mix(0.2, 1.32, brightKeep);

      // 菲涅尔：近处深邃墨色水面，远处反射更完整
      vec3 viewDir = normalize(cameraPosition - vWorld);
      float fresnel = pow(1.0 - clamp(viewDir.y, 0.0, 1.0), 3.2);
      float reflStrength = mix(0.2, 0.76, fresnel);
      vec3 deepWater = mix(vec3(0.0008, 0.0024, 0.008), vec3(0.0025, 0.007, 0.018), nearFactor);
      vec3 col = mix(deepWater, refl, reflStrength);

      // 碎金波光水路：在灯火倒影与桥塔金带下方生成细碎的暖金闪烁
      float lanes = exp(-pow((vWorld.x + 10.0) / 17.0, 2.0)) * 0.62
                  + exp(-pow((vWorld.x - 42.0) / 13.0, 2.0)) * 0.5
                  + exp(-pow((vWorld.x + 48.0) / 13.0, 2.0)) * 0.48
                  + exp(-pow((vWorld.x - 105.0) / 12.0, 2.0)) * 0.34
                  + exp(-pow((vWorld.x + 108.0) / 12.0, 2.0)) * 0.34;
      float glintNoise = vnoise(vec2(vWorld.x * 1.25, vWorld.z * 3.6 - uTime * 1.9)) * vnoise(vec2(vWorld.x * 0.6 + uTime * 0.4, vWorld.z * 1.9));
      float glint = pow(glintNoise, 5.5);
      col += vec3(1.35, 0.82, 0.28) * lanes * glint * (0.11 + uGlowBoost * 0.14) * nearFactor;

      // 远端水天交界融入城市金色地平雾光
      float farMist = smoothstep(-40.0, -92.0, vWorld.z);
      col = mix(col, vec3(0.008, 0.011, 0.022), farMist * 0.42);

      gl_FragColor = vec4(col, 1.0);
    }
  `,
};

export function createWater(scene, renderer) {
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  const rtW = Math.max(384, Math.min(960, Math.floor(size.x * 0.62)));
  const rtH = Math.max(256, Math.min(600, Math.floor(size.y * 0.62)));

  const geometry = new THREE.PlaneGeometry(1100, 700);
  const reflector = new Reflector(geometry, {
    clipBias: 0.003,
    textureWidth: rtW,
    textureHeight: rtH,
    color: 0xffffff,
    multisample: 0,
    shader: RiverShader,
  });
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
    },
  };
}
