// 生产构建（scripts/build.mjs）测试：构建到系统临时目录，校验带哈希产物、HTML/SW 重写与确定性。
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "xmas-build-test-"));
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

describe("scripts/build.mjs 生产构建", () => {
  it("退出码为 0，stdout 含构建摘要，build-manifest.json 合法", () => {
    expect(first.error, `spawn 失败: ${first.error && first.error.message}`).toBeUndefined();
    expect(first.status, `构建失败（stderr）:\n${first.stderr}\nstdout:\n${first.stdout}`).toBe(0);
    expect(first.stdout, "stdout 应含 [build] 摘要").toMatch(/\[build\]/);
    expect(first.stdout, "stdout 应列出带哈希的 app 产物").toMatch(/app\.[0-9a-f]{8}\.js/);
    expect(first.stdout, "stdout 应给出 dist 总大小").toMatch(/dist/i);

    expect(manifest, "缺少或无法解析 build-manifest.json").toBeTruthy();
    expect(manifest.hash, "manifest.hash 应为 8 位十六进制").toMatch(/^[0-9a-f]{8}$/);
    expect(Object.keys(manifest.files).sort()).toEqual(["app.js", "maker.css", "maker.js", "styles.css"]);
    expect(manifest.files["app.js"]).toMatch(/^app\.[0-9a-f]{8}\.js$/);
    expect(manifest.files["styles.css"]).toMatch(/^styles\.[0-9a-f]{8}\.css$/);
    expect(manifest.files["maker.js"]).toMatch(/^maker\.[0-9a-f]{8}\.js$/);
    expect(manifest.files["maker.css"]).toMatch(/^maker\.[0-9a-f]{8}\.css$/);
    expect(Array.isArray(manifest.precache), "manifest.precache 应为数组").toBe(true);
    expect(manifest.totalBytes, "manifest.totalBytes 应为正数").toBeGreaterThan(0);
    // 不应输出未带哈希的旧入口文件
    for (const old of ["app.js", "styles.css", "maker.js", "maker.css", "main.js", "store.js", "audio.js", "gesture-learn.js"]) {
      expect(distExists(old), `dist 不应包含未哈希/已打包的旧文件 ${old}`).toBe(false);
    }
  });

  it("dist/index.html 引用带哈希的 app / styles，且保留页面关键标记", () => {
    const html = readDist("index.html");
    const app = manifest.files["app.js"];
    const css = manifest.files["styles.css"];

    expect(html, `index.html 应引用 ./${app}`).toContain(`./${app}`);
    expect(html, `index.html 应引用 ./${css}`).toContain(`./${css}`);
    expect(html, "index.html 不应再含 ./app.js").not.toContain("./app.js");
    expect(html, "index.html 不应再含 ./styles.css").not.toContain("./styles.css");

    // 关键标记与内联 PWA 脚本保留
    expect(html, "缺少 id=\"start-demo\"").toMatch(/\bid\s*=\s*["']start-demo["']/);
    expect(html, "缺少 manifest.webmanifest 引用").toContain("manifest.webmanifest");
    expect(html, "缺少 serviceWorker 注册脚本").toContain("serviceWorker");
    expect(html, "importmap 应保留").toContain("importmap");
    expect(html, "importmap 的 three 映射应保留").toContain("./vendor/three/three.module.js");
  });

  it("dist/maker.html 引用带哈希的 maker.js / maker.css，并保留 vendor/qrcode 引用", () => {
    const html = readDist("maker.html");
    const js = manifest.files["maker.js"];
    const css = manifest.files["maker.css"];

    expect(html, `maker.html 应引用 ./${js}`).toContain(`./${js}`);
    expect(html, `maker.html 应引用 ./${css}`).toContain(`./${css}`);
    expect(html, "maker.html 不应再含 ./maker.js").not.toContain("./maker.js");
    expect(html, "maker.html 不应再含 ./maker.css").not.toContain("./maker.css");
    expect(html, "maker.html 应保留 ./vendor/qrcode/qrcode.js").toContain("./vendor/qrcode/qrcode.js");
    expect(html, "maker.html 应保留 ./favicon.svg").toContain("./favicon.svg");
  });

  it("dist/sw.js 注入构建版本号，PRECACHE 完成逻辑→哈希映射且条目均存在", () => {
    const sw = readDist("sw.js");
    const m = /const\s+VERSION\s*=\s*["']([^"']+)["']/.exec(sw);
    expect(m, "dist/sw.js 中找不到 VERSION 声明").toBeTruthy();
    expect(m[1], "VERSION 应为 xmas-<8位hex>").toMatch(/^xmas-[0-9a-f]{8}$/);
    expect(m[1], "VERSION 不应再是 xmas-v1").not.toBe("xmas-v1");
    expect(m[1], "VERSION 应与 manifest.hash 一致").toBe(`xmas-${manifest.hash}`);

    const precache = parsePrecache(sw);
    expect(precache, "dist/sw.js 中无法解析 PRECACHE").toBeTruthy();
    expect(precache, "PRECACHE 应含 ./").toContain("./");
    expect(precache, "PRECACHE 应含 ./index.html").toContain("./index.html");
    expect(precache, "PRECACHE 应含 ./offline.html").toContain("./offline.html");
    expect(precache, "PRECACHE 应含带哈希 app").toContain(`./${manifest.files["app.js"]}`);
    expect(precache, "PRECACHE 应含带哈希 styles").toContain(`./${manifest.files["styles.css"]}`);
    expect(precache, "PRECACHE 应含带哈希 maker.js").toContain(`./${manifest.files["maker.js"]}`);
    expect(precache, "PRECACHE 应含带哈希 maker.css").toContain(`./${manifest.files["maker.css"]}`);
    expect(precache, "PRECACHE 应含 vendor/qrcode/qrcode.js").toContain("./vendor/qrcode/qrcode.js");
    expect(precache, "PRECACHE 应含 photos/photos.json").toContain("./photos/photos.json");
    expect(precache, "PRECACHE 不应再含 ./app.js").not.toContain("./app.js");
    expect(precache, "PRECACHE 不应再含 ./styles.css").not.toContain("./styles.css");
    expect(precache, "PRECACHE 不应再含 ./main.js").not.toContain("./main.js");
    expect(precache, "PRECACHE 不应再含 ./maker.js").not.toContain("./maker.js");
    expect(precache, "PRECACHE 不应再含 ./maker.css").not.toContain("./maker.css");
    for (const bundled of ["./store.js", "./audio.js", "./gesture-learn.js", "./newyear.js"]) {
      expect(precache, `PRECACHE 不应再含已打包的 ${bundled}`).not.toContain(bundled);
    }

    const missing = precache
      .filter((p) => p.startsWith("./") && p !== "./")
      .filter((p) => !distExists(p.slice(2)));
    expect(missing, `PRECACHE 中这些条目在 dist 中不存在: ${missing.join(", ")}`).toEqual([]);

    // manifest.precache 与 dist/sw.js 保持一致
    expect(manifest.precache).toEqual(precache);
  });

  it("带哈希产物存在且非空；app bundle 体积合理、已压缩且保留按需加载的 MediaPipe 路径", () => {
    for (const [logical, file] of Object.entries(manifest.files)) {
      const abs = distPath(file);
      expect(fs.existsSync(abs), `${logical} 产物 ${file} 不存在`).toBe(true);
      const size = fs.statSync(abs).size;
      expect(size, `${logical} 产物 ${file} 不应为空`).toBeGreaterThan(100);
    }

    const appSize = fs.statSync(distPath(manifest.files["app.js"])).size;
    // 实测 minify 后约 750–800KB（含 three.js + 全部业务逻辑）；范围给足余量
    expect(appSize, `app bundle 体积过小（${appSize} 字节），可能未正确打包 three/main.js`).toBeGreaterThan(300 * 1024);
    expect(appSize, `app bundle 体积过大（${appSize} 字节），可能误打包了 mediapipe/大资源`).toBeLessThan(1.5 * 1024 * 1024);

    const appText = readDist(manifest.files["app.js"]);
    expect(appText, "app bundle 不应保留未压缩的源码横幅注释").not.toContain("app.js — MediaPipe");
    expect(appText, "app bundle 不应保留 legal comments（/*! ... */）").not.toMatch(/\/\*!/);
    expect(appText, "app bundle 应保留运行时动态 import 的 MediaPipe 路径").toContain(
      "./vendor/mediapipe/vision_bundle.mjs"
    );
    expect(appText, "app bundle 不应把 vision_bundle 源码内联进来").not.toContain("Invalid UTF8");
    expect(fs.readdirSync(outDir).filter((f) => /^chunk[-.]/i.test(f)), "不应产生未预期的 chunk 文件").toEqual([]);
    expect(distExists("vendor/mediapipe/vision_bundle.mjs"), "应复制 vendor/mediapipe/vision_bundle.mjs").toBe(true);
    expect(distExists("vendor/mediapipe/wasm/vision_wasm_internal.wasm"), "应复制 mediapipe wasm").toBe(true);
    expect(distExists("hand_landmarker.task"), "应复制 hand_landmarker.task").toBe(true);

    // CSS 压缩后仍保留指向 ./fonts/ 的相对 url()
    const cssText = readDist(manifest.files["styles.css"]);
    expect(cssText, "styles 产物应保留 ./fonts/ 相对路径").toContain("./fonts/");
    expect(cssText, "styles 产物应保留 @font-face").toContain("@font-face");
    for (const font of cssText.match(/\.\/fonts\/[A-Za-z0-9._-]+/g) || []) {
      expect(distExists(font.slice(2)), `CSS 引用的字体 ${font} 应存在于 dist`).toBe(true);
    }
    const makerCssText = readDist(manifest.files["maker.css"]);
    for (const font of makerCssText.match(/\.\/fonts\/[A-Za-z0-9._-]+/g) || []) {
      expect(distExists(font.slice(2)), `maker.css 引用的字体 ${font} 应存在于 dist`).toBe(true);
    }

    // 运行时需要的静态资源
    for (const rel of [
      "offline.html",
      "manifest.webmanifest",
      "favicon.svg",
      "gift.json",
      "robots.txt",
      "photos/photos.json",
      "vendor/three/three.module.js",
      "vendor/three/OrbitControls.js",
      "vendor/qrcode/qrcode.js",
    ]) {
      expect(distExists(rel), `dist 缺少 ${rel}`).toBe(true);
    }
  });

  it("构建是确定性的：重复构建的 manifest（hash / files）与产物列表完全一致", () => {
    const second = runBuild(outDir2);
    expect(second.error, `spawn 失败: ${second.error && second.error.message}`).toBeUndefined();
    expect(second.status, `第二次构建失败（stderr）:\n${second.stderr}`).toBe(0);

    const manifest2Text = fs.readFileSync(path.join(outDir2, "build-manifest.json"), "utf8");
    const manifest2 = JSON.parse(manifest2Text);
    expect(manifest2.hash, "两次构建的 hash 应一致").toBe(manifest.hash);
    expect(manifest2.files, "两次构建的 files 映射应一致").toEqual(manifest.files);
    expect(manifest2Text, "两次构建的 build-manifest.json 应逐字节一致").toBe(readDist("build-manifest.json"));

    // dist 文件集合也一致
    const listFiles = (dir, base = dir) => {
      const out = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const abs = path.join(dir, entry.name);
        if (entry.isDirectory()) out.push(...listFiles(abs, base));
        else out.push(path.relative(base, abs).split(path.sep).join("/"));
      }
      return out.sort();
    };
    expect(listFiles(outDir2), "两次构建的 dist 文件列表应一致").toEqual(listFiles(outDir));
  });
});
