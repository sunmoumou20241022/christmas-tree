"use strict";
// ============================================================
// server.js — 零依赖静态服务器（生产化版本）
// 只用 Node 内置模块：静态文件 + /api/photos + 预压缩内存缓存 + ETag/304。
// 启动：node server.js   （可用 PORT / HOST 环境变量覆盖监听地址）
// ============================================================
const http = require("http");
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const PORT = Number(process.env.PORT) || 5173;
const HOST = process.env.HOST || "127.0.0.1";
const ROOT = __dirname;
const ROOT_PREFIX = ROOT.endsWith(path.sep) ? ROOT : ROOT + path.sep;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".bmp": "image/bmp",
  ".ico": "image/x-icon",
  ".wasm": "application/wasm",
  ".task": "application/octet-stream",
  ".tgz": "application/gzip",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
};
const IMAGE_EXT = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp"]);
// 文本类资源：gzip + brotli 双份预压缩
const TEXT_EXT = new Set([".html", ".htm", ".css", ".js", ".mjs", ".json", ".map", ".svg", ".txt", ".xml", ".webmanifest"]);
// 体积大、压缩收益高但只做 gzip 的二进制资源（wasm / MediaPipe 模型）
const GZIP_ONLY_EXT = new Set([".wasm", ".task"]);
const SMALL_FILE = 2 * 1024 * 1024; // 2MB：gzip 级别与是否缓存原始缓冲的分界
const BR_Q11_MAX = 512 * 1024; // 512KB 以下才用 brotli quality 11（1MB+ 文件 q11 要 2s+，会卡住首次请求）
// 仓库自带的图片不是「回忆」，不能被当成照片挂上树
const SKIP_FILES = new Set(["preview.png"]);

// 所有响应统一附带的基础安全头
const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
};

// 压缩结果内存缓存：绝对路径 -> { mtimeMs, size, etag, raw, gz, br, gzType, brType }
const cache = new Map();

/** 扫描根目录里的图片，作为「自动上树」的照片列表（结构与去重逻辑保持不变） */
function scanRootPhotos() {
  const out = [];
  try {
    let names = [];
    try { names = fs.readdirSync(ROOT); } catch (e) { console.error("扫描目录失败", e && e.message ? e.message : e); return out; }
    for (const name of names) {
      const ext = path.extname(name).toLowerCase();
      if (!IMAGE_EXT.has(ext)) continue;
      // 跳过 _ 或 . 开头的临时截图 / 隐藏文件，避免开发测试截图被当成回忆挂上树
      if (name.startsWith("_") || name.startsWith(".")) continue;
      if (SKIP_FILES.has(name.toLowerCase())) continue;
      const abs = path.join(ROOT, name);
      try {
        const st = fs.statSync(abs);
        if (!st.isFile()) continue;
        // 只回传原始文件名，标题（相框上的那行字）统一由前端 deriveCaption() 推导。
        out.push({
          file: name.replace(/\.[^.]+$/, ""),
          url: "/" + encodeURIComponent(name), // 中文文件名安全编码
          mtime: st.mtimeMs,
        });
      } catch (e) { /* 跳过无法读取的文件 */ }
    }
    // 按修改时间排序，先放的图在前面，顺序稳定
    out.sort((a, b) => a.mtime - b.mtime);

    // 再合并仓库自带的 photos/photos.json（可选静态清单；公开仓库默认为空以保护隐私）：
    // 根目录里已有同名照片就跳过，避免同一张图在本地被挂两次。
    // 清单读取失败时忽略即可，目录扫描结果仍然有效。
    try {
      const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "photos", "photos.json"), "utf8"));
      const have = new Set(out.map((p) => p.file));
      for (const item of (manifest && Array.isArray(manifest.photos) ? manifest.photos : [])) {
        if (!item || !item.url) continue;
        const file = item.file || String(item.url).replace(/\.[^.]+$/, "");
        if (have.has(file) || (item.orig && have.has(String(item.orig).replace(/\.[^.]+$/, "")))) continue;
        have.add(file);
        out.push({ file, url: "/" + String(item.url).replace(/^\.?\//, ""), mtime: 0 });
      }
    } catch (e) { /* 没有清单就只用根目录照片 */ }
  } catch (e) {
    console.error("生成照片列表失败", e && e.message ? e.message : e);
  }
  return out;
}

function cacheControlFor(fp, ext) {
  const rel = path.relative(ROOT, fp).split(path.sep).join("/");
  // Service Worker 脚本必须每次校验更新，否则用户会长期卡在旧缓存策略上
  if (rel === "sw.js") return "no-cache";
  if (ext === ".html" || ext === ".htm") return "no-cache";
  // 清单 / 礼物配置 / 任意 JSON 静态文件：改了刷新即生效（photos/ 图片仍走 7 天缓存）
  if (ext === ".json" || ext === ".webmanifest") return "no-cache";
  if (rel.startsWith("icons/")) return "public, max-age=2592000";
  if (rel.startsWith("photos/")) return "public, max-age=604800";
  if (rel.startsWith("fonts/") || rel.startsWith("vendor/") || rel.startsWith("assets/")) return "public, max-age=2592000";
  if (IMAGE_EXT.has(ext)) return "public, max-age=604800";
  if (ext === ".wasm" || ext === ".task" || ext === ".woff2" || ext === ".woff" || ext === ".ttf" || ext === ".otf") {
    return "public, max-age=2592000";
  }
  if (ext === ".js" || ext === ".mjs" || ext === ".css") return "public, max-age=300, must-revalidate";
  return "no-cache";
}

/** 个别静态文件的附加响应头（200 与 304 都要带） */
function extraHeadersFor(fp) {
  const rel = path.relative(ROOT, fp).split(path.sep).join("/");
  if (rel === "sw.js") return { "Service-Worker-Allowed": "/" };
  return null;
}

/** 读取文件并生成压缩版本；结果按 mtime/size 校验，文件改动后自动重建 */
function buildResource(fp, st) {
  const ext = path.extname(fp).toLowerCase();
  const isText = TEXT_EXT.has(ext);
  const gzipOnly = GZIP_ONLY_EXT.has(ext);
  const raw = fs.readFileSync(fp);
  const small = raw.length < SMALL_FILE;
  let gz = null;
  let br = null;
  if (isText || gzipOnly) {
    try {
      const gzBuf = zlib.gzipSync(raw, { level: gzipOnly ? 6 : (small ? 9 : 6) });
      if (gzBuf.length < raw.length) gz = gzBuf;
    } catch (e) { /* 压缩失败则退回原始内容 */ }
  }
  if (isText) {
    try {
      const quality = raw.length <= BR_Q11_MAX ? 11 : (small ? 9 : 6);
      const brBuf = zlib.brotliCompressSync(raw, {
        params: {
          [zlib.constants.BROTLI_PARAM_QUALITY]: quality,
          [zlib.constants.BROTLI_PARAM_SIZE_HINT]: raw.length,
        },
      });
      if (brBuf.length < raw.length) br = brBuf;
    } catch (e) { /* 压缩失败则退回 gzip / 原始内容 */ }
  }
  const etag = `W/"${raw.length.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`;
  return {
    mtimeMs: st.mtimeMs,
    size: st.size,
    etag,
    // 大文件不常驻原始缓冲（wasm/task 走 gzip 即可，identity 请求时再按需读取）
    raw: small ? raw : null,
    gz,
    br,
  };
}

/** 解析 Accept-Encoding，返回 "br" | "gzip" | "identity"（br 优先于 gzip） */
function pickEncoding(header, entry) {
  if (!header) return "identity";
  let brQ = null;
  let gzQ = null;
  let starQ = null;
  for (const part of String(header).split(",")) {
    const bits = part.trim().split(";");
    const name = (bits[0] || "").trim().toLowerCase();
    if (!name) continue;
    let q = 1;
    for (let i = 1; i < bits.length; i++) {
      const m = /^\s*q\s*=\s*([0-9.]+)\s*$/i.exec(bits[i]);
      if (m) {
        const n = Number(m[1]);
        q = Number.isFinite(n) ? n : 0;
      }
    }
    if (name === "br") brQ = brQ === null ? q : Math.max(brQ, q);
    else if (name === "gzip" || name === "x-gzip") gzQ = gzQ === null ? q : Math.max(gzQ, q);
    else if (name === "*") starQ = q;
  }
  const brOk = entry.br && (brQ !== null ? brQ : (starQ !== null ? starQ : 0)) > 0;
  const gzOk = entry.gz && (gzQ !== null ? gzQ : (starQ !== null ? starQ : 0)) > 0;
  if (brOk) return "br";
  if (gzOk) return "gzip";
  return "identity";
}

/** If-None-Match 弱比较（支持多值与 *） */
function etagMatches(header, etag) {
  if (!header) return false;
  const strip = (s) => s.trim().replace(/^W\//i, "");
  const target = strip(etag);
  for (const raw of String(header).split(",")) {
    const token = raw.trim();
    if (!token) continue;
    if (token === "*") return true;
    if (strip(token) === target) return true;
  }
  return false;
}

function isNotModified(req, entry) {
  const inm = req.headers["if-none-match"];
  if (inm) return etagMatches(inm, entry.etag);
  const ims = req.headers["if-modified-since"];
  if (ims) {
    const t = Date.parse(ims);
    if (Number.isFinite(t) && Math.floor(entry.mtimeMs / 1000) * 1000 <= t) return true;
  }
  return false;
}

function sendText(res, status, text, extraHeaders) {
  const body = Buffer.from(text, "utf8");
  res.writeHead(status, Object.assign({
    "Content-Type": "text/plain; charset=utf-8",
    "Content-Length": String(body.length),
    "Cache-Control": "no-cache",
  }, SECURITY_HEADERS, extraHeaders || {}));
  res.end(body);
}

function sendFsError(res, err) {
  const code = err && err.code;
  if (code === "ENOENT" || code === "ENOTDIR" || code === "EISDIR" || code === "ENAMETOOLONG") {
    sendText(res, 404, "404 Not Found");
  } else {
    console.error("读取文件失败", code || (err && err.message) || err);
    sendText(res, 500, "500 Internal Server Error");
  }
}

function handleRequest(req, res) {
  const method = String(req.method || "GET").toUpperCase();
  const head = method === "HEAD";
  if (method !== "GET" && !head) {
    sendText(res, 405, "405 Method Not Allowed", { Allow: "GET, HEAD" });
    return;
  }

  const rawUrl = req.url || "/";
  const qIdx = rawUrl.indexOf("?");
  const rawPath = qIdx >= 0 ? rawUrl.slice(0, qIdx) : rawUrl;
  // 空字节（明文或 %00）直接拒绝
  if (rawPath.indexOf("\0") !== -1 || /%00/i.test(rawPath)) {
    sendText(res, 400, "400 Bad Request");
    return;
  }
  let urlPath;
  try {
    urlPath = decodeURIComponent(rawPath);
  } catch (e) {
    sendText(res, 400, "400 Bad Request");
    return;
  }
  if (urlPath.indexOf("\0") !== -1) {
    sendText(res, 400, "400 Bad Request");
    return;
  }
  // 统一用正斜杠，避免 Windows 下反斜杠被当作路径分隔符
  urlPath = urlPath.replace(/\\/g, "/");
  if (urlPath === "/") urlPath = "/index.html";

  // API：列出根目录图片（no-store，不缓存）
  if (urlPath === "/api/photos") {
    const body = Buffer.from(JSON.stringify({ photos: scanRootPhotos() }), "utf8");
    res.writeHead(200, Object.assign({
      "Content-Type": "application/json; charset=utf-8",
      "Content-Length": String(body.length),
      "Cache-Control": "no-store",
    }, SECURITY_HEADERS));
    if (head) res.end(); else res.end(body);
    return;
  }

  // 静态文件：限制在根目录内，防止路径穿越与隐藏文件访问
  const fp = path.resolve(ROOT, "." + urlPath);
  if (fp !== ROOT && !fp.startsWith(ROOT_PREFIX)) {
    sendText(res, 403, "403 Forbidden");
    return;
  }
  const rel = path.relative(ROOT, fp);
  if (rel) {
    for (const seg of rel.split(path.sep)) {
      if (seg.startsWith(".")) {
        sendText(res, 403, "403 Forbidden");
        return;
      }
    }
  }

  let st;
  try {
    st = fs.statSync(fp);
  } catch (e) {
    sendFsError(res, e);
    return;
  }
  if (!st.isFile()) {
    sendText(res, 404, "404 Not Found");
    return;
  }

  const ext = path.extname(fp).toLowerCase();
  const ctype = MIME[ext] || "application/octet-stream";
  const cc = cacheControlFor(fp, ext);
  const extra = extraHeadersFor(fp);

  let entry = cache.get(fp);
  if (!entry || entry.mtimeMs !== st.mtimeMs || entry.size !== st.size) {
    try {
      entry = buildResource(fp, st);
      cache.set(fp, entry);
    } catch (e) {
      sendFsError(res, e);
      return;
    }
  }

  // 条件请求：命中则 304，无 body，仍带 ETag / Cache-Control / Vary
  if (isNotModified(req, entry)) {
    res.writeHead(304, Object.assign({
      "ETag": entry.etag,
      "Cache-Control": cc,
      "Vary": "Accept-Encoding",
    }, SECURITY_HEADERS, extra || {}));
    res.end();
    return;
  }

  const enc = pickEncoding(req.headers["accept-encoding"], entry);
  let body = null;
  let contentEncoding = null;
  if (enc === "br" && entry.br) {
    body = entry.br;
    contentEncoding = "br";
  } else if (enc === "gzip" && entry.gz) {
    body = entry.gz;
    contentEncoding = "gzip";
  } else {
    body = entry.raw;
    if (!body) {
      try { body = fs.readFileSync(fp); } catch (e) { sendFsError(res, e); return; }
    }
  }

  const headers = Object.assign({
    "Content-Type": ctype,
    "Content-Length": String(body.length),
    "Cache-Control": cc,
    "ETag": entry.etag,
    "Vary": "Accept-Encoding",
  }, SECURITY_HEADERS, extra || {});
  if (contentEncoding) headers["Content-Encoding"] = contentEncoding;

  res.writeHead(200, headers);
  if (head) res.end(); else res.end(body);
}

const server = http.createServer((req, res) => {
  // 客户端提前断开 / 写响应失败时不让未捕获异常拖垮进程
  res.on("error", () => {});
  req.on("error", () => {});
  try {
    handleRequest(req, res);
  } catch (e) {
    console.error("请求处理异常:", e && e.stack ? e.stack : e);
    try {
      if (!res.headersSent) sendText(res, 500, "500 Internal Server Error");
      else res.end();
    } catch (_) { /* 忽略 */ }
  }
});

server.on("clientError", (err, socket) => {
  if (socket && socket.writable) {
    socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
  }
});

server.on("error", (err) => {
  if (err && err.code === "EADDRINUSE") {
    console.error(`❌ 端口 ${PORT} 已被占用（${HOST}:${PORT}）。请关闭占用该端口的程序，或换端口启动，例如：PORT=5188 node server.js`);
    process.exit(1);
  }
  if (err && err.code === "EACCES") {
    console.error(`❌ 没有权限监听 ${HOST}:${PORT}，请换一个大于 1024 的端口，或检查防火墙/权限设置。`);
    process.exit(1);
  }
  console.error("❌ 服务启动失败:", err && err.message ? err.message : err);
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  const addr = server.address();
  const port = addr && typeof addr === "object" ? addr.port : PORT;
  const shownHost = (HOST === "0.0.0.0" || HOST === "::") ? "127.0.0.1" : HOST;
  console.log(`✅ Server running at http://${shownHost}:${port} (listening on ${HOST}:${port})`);
  const n = scanRootPhotos().length;
  console.log(`🖼️  根目录检测到 ${n} 张图片，将自动挂到树上`);
});
