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

    void main() {
      // 近大远小的波纹幅度系数
      float nearFactor = clamp((vWorld.z + 90.0) / 125.0, 0.15, 1.0);
      // 缓慢横向长波（不产生细碎噪点）
      float waveSlow = sin(vWorld.z * 0.42 + uTime * 0.85) * 0.5 + sin(vWorld.z * 0.93 - uTime * 1.2 + vWorld.x * 0.08) * 0.3;
      float offsetX = waveSlow * 0.0016 * nearFactor;
      float waveY = sin(vWorld.z * 0.7 - uTime * 1.1) * 0.0011 * nearFactor;

      // 9 次纵向高斯加权采样：把楼窗倒影纵向拉成柔滑的光丝，消除马赛克颗粒
      vec3 refl = vec3(0.0);
      float wSum = 0.0;
      for (int i = -4; i <= 4; i++) {
        float fi = float(i);
        float w = exp(-fi * fi * 0.16);
        float dy = fi * 0.0036 * (0.4 + nearFactor);
        vec4 pUv = vec4(vUv.x + (offsetX + fi * 0.00012) * vUv.w, vUv.y + (waveY + dy) * vUv.w, vUv.z, vUv.w);
        refl += texture2DProj(tDiffuse, pUv).rgb * w;
        wSum += w;
      }
      refl /= wSum;

      // 菲涅尔：近处深邃墨色水面，远处反射更完整
      vec3 viewDir = normalize(cameraPosition - vWorld);
      float fresnel = pow(1.0 - clamp(viewDir.y, 0.0, 1.0), 3.0);
      float reflStrength = mix(0.26, 0.66, fresnel);
      vec3 deepWater = mix(vec3(0.0015, 0.005, 0.014), vec3(0.004, 0.012, 0.028), nearFactor);
      vec3 col = mix(deepWater, refl * 1.08, reflStrength);

      // 几道柔和的竖向金色水波光路（对应江岸与主塔灯火的倒影水路）
      float lanes = exp(-pow((vWorld.x + 8.0) / 16.0, 2.0)) * 0.5
                  + exp(-pow((vWorld.x - 34.0) / 14.0, 2.0)) * 0.35
                  + exp(-pow((vWorld.x + 48.0) / 15.0, 2.0)) * 0.32;
      float ripple = 0.5 + 0.5 * sin(vWorld.z * 2.2 + uTime * 1.6 + sin(vWorld.x * 0.6) * 2.0);
      col += vec3(1.0, 0.62, 0.22) * lanes * pow(ripple, 3.0) * (0.014 + uGlowBoost * 0.02) * nearFactor;

      // 远端水天交界微融城市夜色
      float farMist = smoothstep(-40.0, -92.0, vWorld.z);
      col = mix(col, vec3(0.01, 0.014, 0.03), farMist * 0.35);

      gl_FragColor = vec4(col, 1.0);
    }
  `,
};

export function createWater(scene, renderer) {
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  const rtW = Math.max(320, Math.min(1152, Math.floor(size.x * 0.85)));
  const rtH = Math.max(256, Math.min(900, Math.floor(size.y * 0.85)));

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
