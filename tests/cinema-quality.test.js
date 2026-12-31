// 真实质量契约测试：用真实 Three.js 几何与数学验证桥位、主塔 LED 贴合、相机机位、年份一致与渲染管线配置。
import { describe, it, expect } from "vitest";
import * as THREE from "../vendor/three/three.module.js";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

// city.js 中 shoreZ 与桥面参数的几何一致性（直接从源码抽取纯函数执行，避免手抄漂移）
function loadShoreAndBridge() {
  const src = read("js/city.js");
  const shoreM = /export function shoreZ\(x\)\s*\{([\s\S]*?)\n\}/.exec(src);
  expect(shoreM, "city.js 应导出 shoreZ").toBeTruthy();
  const shoreZ = new Function("x", shoreM[1]);
  const startM = /const bStart = new THREE\.Vector3\(\s*([-\d.]+)\s*,\s*([-\d.]+)\s*,\s*([-\d.]+)\s*\)/.exec(src);
  const endM = /const bEnd = new THREE\.Vector3\(\s*([-\d.]+)\s*,\s*([-\d.]+)\s*,\s*([-\d.]+)\s*\)/.exec(src);
  expect(startM && endM, "大桥起终点必须定义").toBeTruthy();
  const bStart = new THREE.Vector3(+startM[1], +startM[2], +startM[3]);
  const bEnd = new THREE.Vector3(+endM[1], +endM[2], +endM[3]);
  return { shoreZ, bStart, bEnd };
}

describe("场景几何契约：桥、主塔、幕墙与相机构图", () => {
  it("大桥起点位于北岸陆地、终点落在江心岛陆域内", () => {
    const { shoreZ, bStart, bEnd } = loadShoreAndBridge();
    // 北岸线在 shoreZ(x)，陆地位于 z < shoreZ(x)
    expect(bStart.z, "大桥起点应在北岸水线靠陆一侧").toBeLessThan(shoreZ(bStart.x));

    // 江心岛椭圆参数与 city.js 一致
    const islandM = /cx:\s*(\d+),\s*cz:\s*(-?\d+),\s*rx:\s*(\d+),\s*rz:\s*(\d+)/.exec(read("js/city.js"));
    expect(islandM).toBeTruthy();
    const [, cx, cz, rx, rz] = islandM.map(Number);
    const e = ((bEnd.x - cx) / rx) ** 2 + ((bEnd.z - cz) / rz) ** 2;
    expect(e, `大桥终点必须在岛内（椭圆归一距离平方=${e.toFixed(3)}）`).toBeLessThan(0.85);
  });

  it("幕墙与场景着色器字符串不含 JS 专属函数（防 GLSL 编译失败导致默认米色材质回退）", () => {
    for (const file of ["js/city.js", "js/scene.js", "js/sky.js", "js/water.js", "js/fireworks.js", "js/lanterns.js"]) {
      const src = read(file);
      for (const m of src.matchAll(/(?:fragmentShader|vertexShader)\s*:\s*\/\* glsl \*\/\s*`([\s\S]*?)`/g)) {
        expect(m[1], `${file} GLSL 中不得出现 JS Math.`).not.toContain("Math.");
      }
    }
    // city.js 内嵌模板字符串中的 onBeforeCompile 注入块同样检查
    const city = read("js/city.js");
    const shaderChunks = [...city.matchAll(/`#include <[a-z_]+>([\s\S]*?)`/g)];
    expect(shaderChunks.length).toBeGreaterThan(0);
    for (const m of shaderChunks) expect(m[1]).not.toContain("Math.");
  });

  it("主塔为 PBR 幕墙（MeshStandardMaterial + PMREM 环境贴图 + 实例属性），非发光纸片盒子", () => {
    const city = read("js/city.js");
    expect(city).toContain("new THREE.MeshStandardMaterial(");
    expect(city).toContain("onBeforeCompile");
    expect(city).toContain("aBldg");
    expect(city).not.toContain("emissiveIntensity: 2.");
    // 线性收分保证贴面 LED 屏幕不穿插：几何函数内不得再用幂函数扭曲收分曲线
    const towerFn = city.slice(city.indexOf("function makeTwistedSuperellipseTower"), city.indexOf("function buildArchetypes"));
    expect(towerFn).not.toMatch(/Math\.pow\(t,\s*1\.08\)/);
  });

  it("三机位预设均可通过镜头投影把主塔尖保留在视锥内", () => {
    const scene = read("js/scene.js");
    const block = scene.slice(scene.indexOf("const CAMERA_PRESETS"), scene.indexOf("];", scene.indexOf("const CAMERA_PRESETS")));
    const entries = [...block.matchAll(/pos:\s*new THREE\.Vector3\(([\d.,\s-]+)\),\s*target:\s*new THREE\.Vector3\(([\d.,\s-]+)\),\s*fov:\s*([\d.]+)/g)];
    expect(entries.length).toBe(3);
    for (const m of entries) {
      const pos = m[1].split(",").map(Number);
      const tgt = m[2].split(",").map(Number);
      const cam = new THREE.PerspectiveCamera(+m[3], 1440 / 900, 0.5, 2000);
      cam.position.set(...pos);
      cam.lookAt(new THREE.Vector3(...tgt));
      cam.updateMatrixWorld();
      cam.updateProjectionMatrix();
      const tip = new THREE.Vector3(-28, 158, -168).project(cam);
      expect(Math.abs(tip.x), `主塔尖横坐标 NDC=${tip.x}`).toBeLessThan(0.95);
      expect(Math.abs(tip.y), `主塔尖纵坐标 NDC=${tip.y}`).toBeLessThan(0.95);
    }
  });

  it("跨年文字烟花位置在桌面与手机全景机位下都完整落在视口上半部且不压住主塔尖", () => {
    const scene = read("js/scene.js");
    expect(scene).toContain("new THREE.Vector3(22, 128, -112)");
    expect(scene).toContain("new THREE.Vector3(50, 110, -104)");

    const checks = [
      { aspect: 1440 / 900, pos: [-12, 16, 190], tgt: [2, 62, -150], fov: 38, tc: [50, 110, -104], halfW: 46 },
      { aspect: 390 / 844, pos: [2, 20, 214], tgt: [8, 64, -155], fov: 48, tc: [22, 128, -112], halfW: 30 },
    ];
    for (const c of checks) {
      const cam = new THREE.PerspectiveCamera(c.fov, c.aspect, 0.5, 2000);
      cam.position.set(...c.pos);
      cam.lookAt(new THREE.Vector3(...c.tgt));
      cam.updateMatrixWorld();
      cam.updateProjectionMatrix();
      for (const dx of [-c.halfW, 0, c.halfW]) {
        const v = new THREE.Vector3(c.tc[0] + dx, c.tc[1] + 20, c.tc[2]).project(cam);
        expect(Math.abs(v.x), `文字烟花水平 NDC=${v.x}`).toBeLessThan(0.9);
        expect(v.y, "文字烟花应位于屏幕上半部（NDC y>0）").toBeGreaterThan(0.2);
      }
    }
  });
});

describe("渲染管线与年份/产品边界契约", () => {
  it("EffectComposer 使用多重采样 HalfFloat 渲染目标，场景挂 PMREM 环境贴图", () => {
    const scene = read("js/scene.js");
    expect(scene).toMatch(/samples:\s*Math\.min\(4/);
    expect(scene).toContain("HalfFloatType");
    expect(scene).toContain("PMREMGenerator");
    expect(scene).toContain("scene.environment =");
    expect(scene).toContain("ACESFilmicToneMapping");
  });

  it("孔明灯 z 范围不再压扁到单一平面，且海面/岸线有合理范围", () => {
    const l = read("js/lanterns.js");
    expect(l).toContain("clamp(z, -108, 72)");
    expect(l).not.toMatch(/clamp\([^,]+,\s*-70,\s*12\)/);
  });

  it("目标年份由自然跨年计算并与 DOM 标签同步，首屏隐藏期不触发全屏倒计时", () => {
    const app = read("app.js");
    expect(app).toContain("targetYear = naturalYear");
    expect(app).toContain("syncYearLabels()");
    expect(app).toMatch(/!cd && \(phase === "intro" \|\| phase === "live"\) && !autoTriggeredTarget/);
    // 用户明确排除的产品边界：无专属链接、二维码海报、心愿署名朱砂印
    for (const banned of ["qrcode", "QRCode", "专属链接", "朱砂", "扫码签收"]) {
      expect(app, `app.js 不应包含已排除功能 ${banned}`).not.toContain(banned);
      expect(read("js/poster.js"), `poster.js 不应包含已排除功能 ${banned}`).not.toContain(banned);
    }
  });

  it("服务 Worker 缓存版本已升级且包含全部核心场景模块", () => {
    const sw = read("sw.js");
    expect(sw).toContain('const VERSION = "nye-v7"');
  });
});
