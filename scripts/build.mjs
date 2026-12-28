#!/usr/bin/env node
/**
 * 生产构建脚本：把零构建源码打包成带内容哈希的 dist/ 产物。
 *
 * 用法：
 *   node scripts/build.mjs                 # 输出到仓库下 dist/
 *   node scripts/build.mjs --out <dir>     # 输出到指定目录（仓库内或系统临时目录）
 *   node scripts/build.mjs --no-minify     # 关闭 JS/CSS 压缩（仍计算哈希）
 *
 * 说明：
 *   - 不改变线上 GitHub Pages 从仓库根目录直接托管的部署形态；
 *   - 构建结果完全确定（无时间戳），同样的源码两次构建产物字节一致；
 *   - 依赖 package.json 的 devDependencies.esbuild。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";
import esbuild from "esbuild";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/* 逻辑入口 → 带哈希产物名的映射键 */
const LOGICAL = {
  "./styles.css": "styles.css",
  "./app.js": "app.js",
  "./maker.js": "maker.js",
  "./maker.css": "maker.css",
};

/* 已打进 app bundle，不再单独输出 */
const BUNDLED_ONLY = new Set(["./main.js", "./store.js", "./audio.js", "./gesture-learn.js", "./newyear.js"]);

/* 由构建脚本生成/重写，不从源仓库直接复制 */
const GENERATED = new Set(["./", "./index.html", "./maker.html", "./offline.html", "./sw.js"]);

/* 运行时需要但不在 PRECACHE 里的文件（相对仓库根） */
const EXTRA_FILES = ["hand_landmarker.task", "robots.txt"];
const EXTRA_DIRS = ["vendor/mediapipe"];

/* ------------------------------ 工具函数 ------------------------------ */

const sha256 = (data) => crypto.createHash("sha256").update(data).digest("hex");
const hash8 = (data) => sha256(data).slice(0, 8);

function fail(message) {
  console.error(`\n[build] 错误：${message}\n`);
  process.exit(1);
}

function parseArgs(argv) {
  const opts = { out: null, minify: true, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--out") {
      const val = argv[++i];
      if (!val) fail("--out 需要一个目录参数");
      opts.out = val;
    } else if (arg.startsWith("--out=")) {
      opts.out = arg.slice("--out=".length);
      if (!opts.out) fail("--out 需要一个目录参数");
    } else if (arg === "--no-minify") {
      opts.minify = false;
    } else if (arg === "--help" || arg === "-h") {
      opts.help = true;
    } else {
      fail(`未知参数：${arg}（可用：--out <dir>、--no-minify、--help）`);
    }
  }
  return opts;
}

/** child 是否位于 parent 之内（或等于 parent）；入参应已规范化（Windows 下为小写） */
function isInsideOrSame(parent, child) {
  const rel = path.relative(parent, child);
  if (rel === "") return true;
  if (path.isAbsolute(rel)) return false;
  return rel !== ".." && !rel.startsWith(`..${path.sep}`);
}

/** 规范化路径：解析符号链接/8.3 短路径（Windows 上 os.tmpdir() 可能是 ADMINI~1 形式） */
function canonicalPath(p) {
  let abs = path.resolve(p);
  const tail = [];
  let cur = abs;
  while (!fs.existsSync(cur)) {
    const parent = path.dirname(cur);
    if (parent === cur) break;
    tail.unshift(path.basename(cur));
    cur = parent;
  }
  let real = cur;
  try {
    real = fs.realpathSync.native(cur);
  } catch (e) {
    try {
      real = fs.realpathSync(cur);
    } catch (e2) {
      real = cur;
    }
  }
  return path.join(real, ...tail);
}

/** 校验并解析输出目录：必须在仓库内或系统临时目录，且绝不能是仓库根 / 主目录 / 盘符根 */
function resolveOutDir(outArg) {
  const raw = outArg == null ? "dist" : outArg;
  const outDir = path.resolve(ROOT, raw);
  // 比较时统一用规范化路径（Windows 下大小写不敏感）
  const norm = (p) => {
    const c = canonicalPath(p);
    return process.platform === "win32" ? c.toLowerCase() : c;
  };
  const cmpOut = norm(outDir);
  const cmpRoot = norm(ROOT);
  const cmpHome = norm(os.homedir());
  const cmpTmp = norm(os.tmpdir());
  const cmpDrive = norm(path.parse(canonicalPath(outDir)).root);
  const same = (a, b) => a === b;

  if (cmpOut === cmpDrive || cmpOut === path.dirname(cmpOut)) {
    fail(`拒绝把输出目录设为磁盘根目录：${outDir}`);
  }
  if (same(cmpOut, cmpRoot) || isInsideOrSame(cmpOut, cmpRoot)) {
    fail(`拒绝把输出目录设为仓库根目录或其上级：${outDir}`);
  }
  if (same(cmpOut, cmpHome) || isInsideOrSame(cmpOut, cmpHome)) {
    fail(`拒绝把输出目录设为用户主目录或其上级：${outDir}`);
  }
  if (same(cmpOut, cmpTmp) || isInsideOrSame(cmpOut, cmpTmp)) {
    fail(`拒绝把输出目录设为系统临时目录本身或其上级：${outDir}`);
  }
  if (!isInsideOrSame(cmpRoot, cmpOut) && !isInsideOrSame(cmpTmp, cmpOut)) {
    fail(`输出目录必须位于仓库内或系统临时目录内：${outDir}\n  仓库：${ROOT}\n  临时目录：${os.tmpdir()}`);
  }
  return outDir;
}

function readSource(rel) {
  const abs = path.join(ROOT, rel);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
    fail(`缺少源文件：${rel}（${abs}）`);
  }
  return fs.readFileSync(abs);
}

function readText(rel) {
  return readSource(rel).toString("utf8");
}

function writeFile(outDir, rel, data) {
  const abs = path.join(outDir, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, data);
  return abs;
}

/** 递归列出目录下所有文件（相对 base 的 POSIX 路径，排序保证确定性） */
function listFiles(dir, base = dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFiles(abs, base));
    else if (entry.isFile()) out.push(path.relative(base, abs).split(path.sep).join("/"));
  }
  return out.sort();
}

function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}

/* ------------------------------ 解析 sw.js ------------------------------ */

/** 从 sw.js 源码提取 PRECACHE 字符串数组（保持原顺序） */
function parsePrecache(swText) {
  const m = /const\s+PRECACHE\s*=\s*\[([\s\S]*?)\]\s*;/.exec(swText);
  if (!m) fail("sw.js 中找不到 `const PRECACHE = [ ... ];` 数组，无法解析预缓存清单");
  const body = m[1]
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
  const entries = [...body.matchAll(/["'`]([^"'`]+)["'`]/g)].map((x) => x[1]);
  if (entries.length === 0) fail("sw.js 的 PRECACHE 数组为空或格式无法识别");
  const seen = new Set();
  const list = [];
  for (const e of entries) {
    if (seen.has(e)) continue;
    seen.add(e);
    list.push(e);
  }
  return list;
}

/* ------------------------------ 主流程 ------------------------------ */

async function build() {
  const t0 = performance.now();
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log("用法：node scripts/build.mjs [--out <dir>] [--no-minify]");
    return;
  }
  const outDir = resolveOutDir(opts.out);
  const minify = opts.minify;

  /* 1. 读取并校验源文件（缺失时给出明确错误） */
  const swSrc = readText("sw.js");
  const indexSrc = readText("index.html");
  const makerHtmlSrc = readText("maker.html");
  const offlineSrc = readSource("offline.html");
  const stylesSrc = readText("styles.css");
  const makerCssSrc = readText("maker.css");
  readSource("app.js");
  readSource("maker.js");

  const precacheSrc = parsePrecache(swSrc);

  /* 2. 打包 JS / 压缩 CSS，计算内容哈希 */
  const commonJs = {
    absWorkingDir: ROOT,
    format: "esm",
    minify,
    target: ["es2020"],
    legalComments: "none",
    write: false,
    logLevel: "silent",
  };

  let appResult;
  try {
    appResult = await esbuild.build({
      ...commonJs,
      entryPoints: [path.join(ROOT, "app.js")],
      bundle: true,
      alias: {
        three: path.join(ROOT, "vendor/three/three.module.js"),
        "three/addons/controls/OrbitControls.js": path.join(ROOT, "vendor/three/OrbitControls.js"),
      },
      // MediaPipe 运行时按 URL 动态加载，不打包进 bundle
      external: ["./vendor/mediapipe/vision_bundle.mjs"],
    });
  } catch (e) {
    fail(`esbuild 打包 app.js 失败：\n${e && e.message ? e.message : e}`);
  }
  if (!appResult.outputFiles || appResult.outputFiles.length !== 1) {
    fail(
      `app.js 打包应只产出一个文件，实际产出 ${appResult.outputFiles ? appResult.outputFiles.length : 0} 个：` +
        `${(appResult.outputFiles || []).map((f) => f.path).join(", ")}`
    );
  }
  const appBytes = Buffer.from(appResult.outputFiles[0].contents);

  let makerResult;
  try {
    makerResult = await esbuild.build({
      ...commonJs,
      entryPoints: [path.join(ROOT, "maker.js")],
      bundle: false,
    });
  } catch (e) {
    fail(`esbuild 处理 maker.js 失败：\n${e && e.message ? e.message : e}`);
  }
  if (!makerResult.outputFiles || makerResult.outputFiles.length !== 1) {
    fail(`maker.js 应只产出一个文件，实际产出 ${makerResult.outputFiles ? makerResult.outputFiles.length : 0} 个`);
  }
  const makerJsBytes = Buffer.from(makerResult.outputFiles[0].contents);

  async function buildCss(src, name) {
    try {
      const res = await esbuild.transform(src, {
        loader: "css",
        minify,
        legalComments: "none",
      });
      return Buffer.from(res.code, "utf8");
    } catch (e) {
      fail(`esbuild 压缩 ${name} 失败：\n${e && e.message ? e.message : e}`);
    }
  }
  const stylesBytes = await buildCss(stylesSrc, "styles.css");
  const makerCssBytes = await buildCss(makerCssSrc, "maker.css");

  const hashed = {
    "app.js": `app.${hash8(appBytes)}.js`,
    "styles.css": `styles.${hash8(stylesBytes)}.css`,
    "maker.js": `maker.${hash8(makerJsBytes)}.js`,
    "maker.css": `maker.${hash8(makerCssBytes)}.css`,
  };

  /* buildHash：所有带哈希产物名排序后拼接的 sha256 前 8 位 */
  const buildHash = hash8(Buffer.from(Object.values(hashed).sort().join("\n"), "utf8"));

  /* 3. 清理并准备输出目录（只删 outDir 自身，已通过安全校验） */
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  /* 4. 写出带哈希的 JS / CSS */
  const written = [];
  const emit = (rel, data) => {
    writeFile(outDir, rel, data);
    written.push({ rel, bytes: Buffer.isBuffer(data) ? data.length : Buffer.byteLength(data) });
  };
  emit(hashed["app.js"], appBytes);
  emit(hashed["maker.js"], makerJsBytes);
  emit(hashed["styles.css"], stylesBytes);
  emit(hashed["maker.css"], makerCssBytes);

  /* 5. 重写 HTML */
  function replaceExactlyOnce(html, re, replacement, label, file) {
    const matches = html.match(new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g"));
    if (!matches || matches.length === 0) {
      fail(`${file} 中找不到 ${label}，无法重写为带哈希的产物引用（其他改动是否改变了标签写法？）`);
    }
    return html.replace(re, replacement);
  }

  let indexOut = indexSrc;
  indexOut = replaceExactlyOnce(
    indexOut,
    /href\s*=\s*(["'])\.\/styles\.css\1/g,
    `href="./${hashed["styles.css"]}"`,
    'href="./styles.css"',
    "index.html"
  );
  indexOut = replaceExactlyOnce(
    indexOut,
    /src\s*=\s*(["'])\.\/app\.js\1/g,
    `src="./${hashed["app.js"]}"`,
    'src="./app.js"',
    "index.html"
  );
  if (indexOut.includes("./styles.css") || indexOut.includes("./app.js")) {
    fail("index.html 重写后仍残留 ./styles.css 或 ./app.js 引用，请检查是否有额外引用点");
  }
  emit("index.html", indexOut);

  let makerOut = makerHtmlSrc;
  makerOut = replaceExactlyOnce(
    makerOut,
    /href\s*=\s*(["'])\.\/maker\.css\1/g,
    `href="./${hashed["maker.css"]}"`,
    'href="./maker.css"',
    "maker.html"
  );
  makerOut = replaceExactlyOnce(
    makerOut,
    /src\s*=\s*(["'])\.\/maker\.js\1/g,
    `src="./${hashed["maker.js"]}"`,
    'src="./maker.js"',
    "maker.html"
  );
  if (makerOut.includes("./maker.css") || makerOut.includes("./maker.js")) {
    fail("maker.html 重写后仍残留 ./maker.css 或 ./maker.js 引用，请检查是否有额外引用点");
  }
  emit("maker.html", makerOut);

  /* offline.html 原样复制 */
  emit("offline.html", offlineSrc);

  /* 6. 生成 dist/sw.js：替换 VERSION 与 PRECACHE */
  const precacheDist = [];
  const copyList = [];
  for (const entry of precacheSrc) {
    if (GENERATED.has(entry)) {
      precacheDist.push(entry);
    } else if (Object.prototype.hasOwnProperty.call(LOGICAL, entry)) {
      precacheDist.push(`./${hashed[LOGICAL[entry]]}`);
    } else if (BUNDLED_ONLY.has(entry)) {
      // 已打进 app bundle，从 PRECACHE 中移除
    } else if (entry.startsWith("./")) {
      precacheDist.push(entry);
      copyList.push(entry.slice(2));
    } else {
      fail(`sw.js 的 PRECACHE 中存在无法处理的条目：${entry}（应以 ./ 开头）`);
    }
  }
  // 去重并保序
  const precacheFinal = [...new Set(precacheDist)];

  // 检查待复制文件是否存在，一次性列出所有缺失
  const missing = [];
  for (const rel of copyList) {
    const abs = path.join(ROOT, rel);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) missing.push(`PRECACHE 条目 ./${rel}`);
  }
  for (const rel of EXTRA_FILES) {
    const abs = path.join(ROOT, rel);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) missing.push(rel);
  }
  for (const rel of EXTRA_DIRS) {
    const abs = path.join(ROOT, rel);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) missing.push(`${rel}/`);
  }
  if (missing.length > 0) {
    fail(`以下待复制资源在源仓库中不存在：\n  - ${missing.join("\n  - ")}`);
  }

  const versionRe = /const\s+VERSION\s*=\s*["'][^"']+["'];?/;
  if (!versionRe.test(swSrc)) {
    fail('sw.js 中找不到 `const VERSION = "...";` 声明，无法注入构建版本号');
  }
  let swOut = swSrc.replace(versionRe, `const VERSION = "xmas-${buildHash}";`);

  const precacheRe = /const\s+PRECACHE\s*=\s*\[[\s\S]*?\];/;
  if (!precacheRe.test(swOut)) {
    fail("sw.js 中找不到完整的 PRECACHE 数组，无法重写预缓存清单");
  }
  const precacheBlock = `const PRECACHE = [\n${precacheFinal.map((e) => `  "${e}",`).join("\n")}\n];`;
  swOut = swOut.replace(precacheRe, precacheBlock);
  emit("sw.js", swOut);

  /* 7. 复制静态资源（保持相对路径） */
  let copiedFiles = 0;
  const copyFile = (rel) => {
    const src = path.join(ROOT, rel);
    const dest = path.join(outDir, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
    copiedFiles++;
  };
  for (const rel of copyList) copyFile(rel);
  for (const rel of EXTRA_FILES) copyFile(rel);
  for (const dirRel of EXTRA_DIRS) {
    const srcDir = path.join(ROOT, dirRel);
    for (const rel of listFiles(srcDir)) {
      copyFile(path.posix.join(dirRel, rel));
    }
  }

  /* 8. 写 build-manifest.json（不含时间戳，保证确定性） */
  const allDistFiles = listFiles(outDir).filter((f) => f !== "build-manifest.json");
  const totalBytes = allDistFiles.reduce((sum, rel) => sum + fs.statSync(path.join(outDir, rel)).size, 0);
  const manifest = {
    hash: buildHash,
    files: hashed,
    precache: precacheFinal,
    totalBytes,
  };
  const manifestText = JSON.stringify(manifest, null, 2) + "\n";
  fs.writeFileSync(path.join(outDir, "build-manifest.json"), manifestText, "utf8");

  /* 9. 控制台摘要 */
  const elapsed = Math.round(performance.now() - t0);
  const lines = [];
  lines.push(`[build] 输出目录：${outDir}`);
  lines.push(`[build] 构建哈希：xmas-${buildHash}（minify=${minify}）`);
  for (const [src, out] of Object.entries(hashed)) {
    const bytes = fs.statSync(path.join(outDir, out)).size;
    lines.push(`  · ${src.padEnd(11)} → ${out.padEnd(24)} ${formatBytes(bytes)}`);
  }
  lines.push(`  · sw.js       → VERSION=xmas-${buildHash}，PRECACHE ${precacheFinal.length} 项`);
  lines.push(`[build] 复制静态文件：${copiedFiles} 个；dist 共 ${allDistFiles.length + 1} 个文件，总计 ${formatBytes(totalBytes)}`);
  lines.push(`[build] 完成，用时 ${elapsed} ms`);
  console.log(lines.join("\n"));
}

build().catch((e) => {
  fail(`构建异常：${e && e.stack ? e.stack : e}`);
});
