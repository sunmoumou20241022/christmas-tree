// 生产构建（scripts/build.mjs）测试：构建到系统临时目录，校验带哈希产物、HTML/SW 重写与确定性。
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "nye-build-test-"));
const outDir = path.join(tmpRoot, "dist");
const outDir2 = path.join(tmpRoot, "dist-repeat");

let first = null;
let manifest = null;

function runBuild(dir) {
  return spawnSync(process.execPath, ["scripts/build.mjs", "--out", dir], {
    cwd: repoRoot,
    encoding: "utf8",
    timeout: 90000,
  });
}

const distPath = (rel) => path.join(outDir, rel);
const distExists = (rel) => fs.existsSync(distPath(rel));
const readDist = (rel) => fs.readFileSync(distPath(rel), "utf8");

function parsePrecache(swText) {
  const m = /const\s+PRECACHE\s*=\s*\[([\s\S]*?)\]\s*;/.exec(swText);
  if (!m) return null;
  const body = m[1].replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
  return [...body.matchAll(/["'`]([^"'`]+)["'`]/g)].map((x) => x[1]);
}

beforeAll(() => {
  first = runBuild(outDir);
  if (first.status === 0 && distExists("build-manifest.json")) {
    manifest = JSON.parse(readDist("build-manifest.json"));
  }
}, 90000);

afterAll(() => {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

describe("scripts/build.mjs 生产构建（江畔跨年）", () => {
  it("退出码为 0，输出带哈希的 app 与 styles 及合法 build-manifest.json", () => {
    expect(first.error).toBeUndefined();
    expect(first.status, `构建失败:\n${first.stderr}\n${first.stdout}`).toBe(0);
    expect(first.stdout).toMatch(/\[build\]/);
    expect(first.stdout).toMatch(/app\.[0-9a-f]{8}\.js/);

    expect(manifest).toBeTruthy();
    expect(manifest.hash).toMatch(/^[0-9a-f]{8}$/);
    expect(Object.keys(manifest.files).sort()).toEqual(["app.js", "styles.css"]);
    expect(manifest.files["app.js"]).toMatch(/^app\.[0-9a-f]{8}\.js$/);
    expect(manifest.files["styles.css"]).toMatch(/^styles\.[0-9a-f]{8}\.css$/);
    expect(Array.isArray(manifest.precache)).toBe(true);
    expect(manifest.totalBytes).toBeGreaterThan(0);

    for (const old of ["app.js", "styles.css", "main.js", "maker.html", "maker.js", "maker.css", "gift.json", "photos/photos.json"]) {
      expect(distExists(old), `dist 不应包含旧产物 ${old}`).toBe(false);
    }
  });

  it("dist/index.html 引用带哈希的 app/styles，保留江畔跨年标记、importmap 与 PWA", () => {
    const html = readDist("index.html");
    expect(html).toContain(`./${manifest.files["app.js"]}`);
    expect(html).toContain(`./${manifest.files["styles.css"]}`);
    expect(html).not.toContain('"./app.js"');
    expect(html).not.toContain('"./styles.css"');
    expect(html).toContain('id="btn-enter"');
    expect(html).toContain('id="countdown-layer"');
    expect(html).toContain('id="finale"');
    expect(html).toContain("江畔 2027");
    expect(html).not.toContain("圣诞");
    expect(html).toContain("manifest.webmanifest");
    expect(html).toContain("importmap");
    expect(html).toContain("./vendor/three/three.module.js");
  });

  it("dist/sw.js VERSION 为 nye-<hash>，PRECACHE 指向真实存在的 dist 文件且不含已打包模块", () => {
    const sw = readDist("sw.js");
    const m = /const\s+VERSION\s*=\s*["']([^"']+)["']/.exec(sw);
    expect(m).toBeTruthy();
    expect(m[1]).toBe(`nye-${manifest.hash}`);

    const precache = parsePrecache(sw);
    expect(precache).toContain("./");
    expect(precache).toContain("./index.html");
    expect(precache).toContain("./offline.html");
    expect(precache).toContain(`./${manifest.files["app.js"]}`);
    expect(precache).toContain(`./${manifest.files["styles.css"]}`);
    expect(precache).toContain("./vendor/three/three.module.js");
    expect(precache).toContain("./vendor/three/addons/objects/Reflector.js");
    expect(precache).toContain("./vendor/three/addons/postprocessing/UnrealBloomPass.js");

    for (const banned of ["./app.js", "./styles.css", "./maker.js", "./maker.html", "./js/scene.js", "./js/city.js", "./photos/photos.json"]) {
      expect(precache).not.toContain(banned);
    }

    const missing = precache
      .filter((p) => p.startsWith("./") && p !== "./")
      .filter((p) => !distExists(p.slice(2)));
    expect(missing).toEqual([]);
    expect(manifest.precache).toEqual(precache);
  });

  it("app bundle 体积合理、压缩且保留按需加载的 MediaPipe 路径与本地依赖资源", () => {
    for (const file of Object.values(manifest.files)) {
      expect(fs.statSync(distPath(file)).size).toBeGreaterThan(1000);
    }
    const appSize = fs.statSync(distPath(manifest.files["app.js"])).size;
    expect(appSize).toBeGreaterThan(300 * 1024);
    expect(appSize).toBeLessThan(1.2 * 1024 * 1024);

    const appText = readDist(manifest.files["app.js"]);
    expect(appText.includes("./vendor/mediapipe/vision_bundle.mjs")).toBe(true);
    expect(appText.includes("./hand_landmarker.task")).toBe(true);
    expect(appText.includes("Invalid UTF8")).toBe(false);
    expect(fs.readdirSync(outDir).filter((f) => /^chunk[-.]/i.test(f))).toEqual([]);

    expect(distExists("vendor/mediapipe/vision_bundle.mjs")).toBe(true);
    expect(distExists("vendor/mediapipe/wasm/vision_wasm_internal.wasm")).toBe(true);
    expect(distExists("hand_landmarker.task")).toBe(true);
    expect(distExists("offline.html")).toBe(true);
    expect(distExists("manifest.webmanifest")).toBe(true);
    expect(distExists("favicon.svg")).toBe(true);
    expect(distExists("icons/icon-192.png")).toBe(true);

    const cssText = readDist(manifest.files["styles.css"]);
    expect(cssText).toContain("./fonts/");
    for (const font of cssText.match(/\.\/fonts\/[A-Za-z0-9._-]+/g) || []) {
      expect(distExists(font.slice(2)), `CSS 引用字体 ${font} 应在 dist 中存在`).toBe(true);
    }
  });

  it("构建是确定性的：重复构建 manifest 与全部文件列表完全一致", () => {
    const second = runBuild(outDir2);
    expect(second.status, second.stderr).toBe(0);
    const manifest2Text = fs.readFileSync(path.join(outDir2, "build-manifest.json"), "utf8");
    const manifest2 = JSON.parse(manifest2Text);
    expect(manifest2.hash).toBe(manifest.hash);
    expect(manifest2.files).toEqual(manifest.files);
    expect(manifest2Text).toBe(readDist("build-manifest.json"));

    const listFiles = (dir, base = dir) => {
      const out = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const abs = path.join(dir, entry.name);
        if (entry.isDirectory()) out.push(...listFiles(abs, base));
        else out.push(path.relative(base, abs).split(path.sep).join("/"));
      }
      return out.sort();
    };
    expect(listFiles(outDir2)).toEqual(listFiles(outDir));
  });
});
