// 画面电影质感下限守护：烟花光丝带与暖金配比、水面暗部吸收、黑金夜空与自动演示契约。
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

describe("电影质感优化：确定性下限守护（SC-004 / SC-005 / SC-006 / SC-007）", () => {
  it("烟花采用双面屏幕空间曲线光丝带，环境暖金配色占比 >=75%", () => {
    const src = read("js/fireworks.js");
    expect(src).toContain("InstancedBufferGeometry");
    expect(src).toMatch(/side:\s*THREE\.DoubleSide/);
    const segs = /const\s+RIBBON_SEGMENTS\s*=\s*(\d+)/.exec(src);
    expect(segs && Number(segs[1])).toBeGreaterThanOrEqual(6);

    const keysM = /const\s+PALETTE_KEYS\s*=\s*\[([\s\S]*?)\]/.exec(src);
    expect(keysM).toBeTruthy();
    const keys = [...keysM[1].matchAll(/["']([a-zA-Z]+)["']/g)].map((m) => m[1]);
    expect(keys.length).toBeGreaterThan(0);
    const warm = keys.filter((k) => ["champagne", "gold", "amberGold"].includes(k)).length;
    expect(warm / keys.length).toBeGreaterThanOrEqual(0.75);
  });

  it("水面片元包含暗部吸收与纵向多点柔化采样，夜空贴地平色为暖调不泛紫", () => {
    const water = read("js/water.js");
    expect(water).toContain("brightKeep");
    expect(water).toMatch(/smoothstep\(\s*0\.0[0-9]+\s*,\s*0\.1[0-9]+\s*,\s*lum\s*\)/);
    const loopM = /for\s*\(\s*int\s+i\s*=\s*(-\d+)\s*;\s*i\s*<=\s*(\d+)\s*;/.exec(water);
    expect(loopM).toBeTruthy();
    expect(Number(loopM[2]) - Number(loopM[1]) + 1).toBeGreaterThanOrEqual(5);

    const sky = read("js/sky.js");
    const hm = /horizon\s*=\s*vec3\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*\)/.exec(sky);
    expect(hm).toBeTruthy();
    const [, r, g, b] = hm.map(Number);
    expect(b).toBeLessThanOrEqual(r); // 暖金地平面而非蓝紫剪纸空隙
  });

  it("主塔 LED 主题巨字排版与自动演示进出清理逻辑就位", () => {
    const city = read("js/city.js");
    const fontM = /(\d+)px\s+Didot/.exec(city);
    expect(fontM && Number(fontM[1])).toBeGreaterThanOrEqual(200);

    const app = read("app.js");
    for (const ev of ["pointerdown", "keydown", "touchstart"]) expect(app).toContain(`"${ev}"`);
    expect(app).toContain("startAutoDemo");
    expect(app).toContain("stopAutoDemo");
    expect(app).toContain("finishBoot");
  });
});
