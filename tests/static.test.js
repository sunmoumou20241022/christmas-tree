// 静态守护测试：零圣诞/制作器遗留、PRECACHE 完整、本地 three/addons 可解析、DOM id 引用一致与隐私保护。
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const exists = (rel) => fs.existsSync(path.join(ROOT, rel));

const JS_MODULES = ["app.js", "sw.js", ...fs.readdirSync(path.join(ROOT, "js")).filter((f) => f.endsWith(".js")).map((f) => `js/${f}`)];
const SHIPPED_TEXT = ["index.html", "styles.css", "manifest.webmanifest", "offline.html", ...JS_MODULES];

function parsePrecache() {
  const sw = read("sw.js");
  const m = /const\s+PRECACHE\s*=\s*\[([\s\S]*?)\]\s*;/.exec(sw);
  const body = m[1].replace(/\/\*[\s\S]*?\*\//g, "");
  return [...body.matchAll(/["'`]([^"'`]+)["'`]/g)].map((x) => x[1]);
}

describe("静态守护：彻底告别圣诞与制作器遗留", () => {
  it("线上源码不含任何圣诞文案、雪人/极光或旧模块/制作器引用", () => {
    for (const rel of SHIPPED_TEXT) {
      let text = read(rel);
      if (rel === "index.html") text = text.split("https://sunmoumou20241022.github.io/christmas-tree/").join("");
      expect(text, `${rel} 不应包含“圣诞”`).not.toContain("圣诞");
      expect(text, `${rel} 不应残留 christmas`).not.toMatch(/christmas/i);
      expect(text, `${rel} 不应残留旧入口或制作器`).not.toMatch(/maker\.(html|js|css)|gift\.json|gesture-learn|store\.js|main\.js|newyear\.js/);
      expect(text, `${rel} 不应出现雪人/极光/圣诞请帖`).not.toMatch(/雪人|驯鹿|圣诞请帖|极光/);
    }
  });

  it("已删除的旧文件确实不存在，package.json 与 package-lock.json 名称同步", () => {
    for (const rel of ["maker.html", "maker.js", "maker.css", "gift.json", "main.js", "store.js", "newyear.js", "audio.js", "gesture-learn.js", "photos/photos.json", "vendor/qrcode/qrcode.js", "vendor/three/OrbitControls.js"]) {
      expect(exists(rel), `${rel} 应已移除`).toBe(false);
    }
    const pkg = JSON.parse(read("package.json"));
    const lock = JSON.parse(read("package-lock.json"));
    expect(pkg.name).toBe("riverside-new-year-2027");
    expect(lock.name).toBe(pkg.name);
    expect(lock.packages[""].name).toBe(pkg.name);
  });

  it("不引用任何私人照片文件名", () => {
    for (const rel of SHIPPED_TEXT) {
      expect(read(rel)).not.toMatch(/IMG_\d|mmexport\d|inedit_\d|Burst\d/);
    }
  });
});

describe("静态守护：资源完整性与 DOM 契约", () => {
  it("SW PRECACHE 条目全部存在于仓库，且包含全部 three/addons 依赖", () => {
    const precache = parsePrecache();
    for (const entry of precache) {
      const rel = entry === "./" ? "index.html" : entry.replace(/^\.\//, "");
      expect(exists(rel), `PRECACHE 条目缺失文件：${entry}`).toBe(true);
    }
    const sw = read("sw.js");
    expect(sw).toContain('const CACHE_PREFIX = "nye-"');
    expect(sw).toMatch(/const VERSION = "nye-/);
    expect(sw).toContain('k.startsWith("xmas-")');
    expect(sw).toContain('req.mode === "navigate"');
  });

  it("importmap 配置正确，js/ 中所有 three/addons 导入均映射到本地已存在文件", () => {
    const html = read("index.html");
    const m = /<script type="importmap">([\s\S]*?)<\/script>/.exec(html);
    expect(m).toBeTruthy();
    const map = JSON.parse(m[1]);
    expect(map.imports.three).toBe("./vendor/three/three.module.js");
    expect(map.imports["three/addons/"]).toBe("./vendor/three/addons/");

    for (const rel of JS_MODULES) {
      const text = read(rel);
      for (const im of text.matchAll(/from\s+["']three\/addons\/([^"']+)["']/g)) {
        expect(exists(`vendor/three/addons/${im[1]}`), `${rel} 导入的 addon 不存在：${im[1]}`).toBe(true);
      }
    }
  });

  it("styles.css 字体引用存在且最小像素字号不低于 11px", () => {
    const css = read("styles.css");
    for (const u of css.matchAll(/url\(["']?(\.\/fonts\/[^)"']+)["']?\)/g)) {
      expect(exists(u[1].slice(2)), `字体文件缺失 ${u[1]}`).toBe(true);
    }
    const sizes = [...css.matchAll(/font-size:\s*([0-9.]+)px/g)].map((m) => Number(m[1]));
    expect(sizes.length).toBeGreaterThan(10);
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(11);
  });

  it("index.html 无重复 id，app.js 中 $(...) 引用的 id 全部存在", () => {
    const html = read("index.html");
    const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
    expect(new Set(ids).size).toBe(ids.length);

    const appSrc = read("app.js");
    const usedIds = [...appSrc.matchAll(/\$\("([^"]+)"\)/g)].map((m) => m[1]);
    expect(usedIds.length).toBeGreaterThan(20);
    for (const id of new Set(usedIds)) {
      expect(ids, `app.js 引用了不存在的 DOM id：${id}`).toContain(id);
    }
    expect(ids).toContain("scene-canvas");
    expect(ids).toContain("btn-enter");
    expect(ids).toContain("btn-release");
    expect(ids).toContain("btn-firework");
    expect(ids).toContain("btn-countdown");
    expect(ids).toContain("btn-save-poster");
  });

  it("manifest.webmanifest 配置与图标有效", () => {
    const mf = JSON.parse(read("manifest.webmanifest"));
    expect(mf.name).toContain("江畔");
    expect(mf.theme_color).toBe("#050b1a");
    expect(mf.icons.length).toBeGreaterThanOrEqual(2);
    for (const ic of mf.icons) {
      expect(exists(ic.src.replace(/^\.\//, ""))).toBe(true);
    }
  });
});
