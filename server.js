const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = 5173;
const ROOT = __dirname;
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".bmp": "image/bmp",
  ".wasm": "application/wasm",
  ".task": "application/octet-stream",
  ".tgz": "application/gzip",
};
const IMAGE_EXT = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp"]);
// 仓库自带的图片不是「回忆」，不能被当成照片挂上树
const SKIP_FILES = new Set(["preview.png"]);

/** 扫描根目录里的图片，作为「自动上树」的照片列表 */
function scanRootPhotos() {
  const out = [];
  let names = [];
  try { names = fs.readdirSync(ROOT); } catch (e) { console.error("扫描目录失败", e); return out; }
  for (const name of names) {
    const ext = path.extname(name).toLowerCase();
    if (!IMAGE_EXT.has(ext)) continue;
    if (SKIP_FILES.has(name.toLowerCase())) continue;
    const abs = path.join(ROOT, name);
    try {
      const st = fs.statSync(abs);
      if (!st.isFile()) continue;
      // 只回传原始文件名，标题（相框上的那行字）统一由前端 deriveCaption() 推导。
      // 之前服务端在这里做了一半的判断（只挡纯十六进制哈希），结果
      // mmexport1787124678475 / UUID 这类文件名会原样印到相框上。
      out.push({
        file: name.replace(/\.[^.]+$/, ""),
        url: "/" + encodeURIComponent(name),   // 中文文件名安全编码
        mtime: st.mtimeMs,
      });
    } catch (e) { /* 跳过无法读取的文件 */ }
  }
  // 按修改时间排序，先放的图在前面，顺序稳定
  out.sort((a, b) => a.mtime - b.mtime);

  // 再合并仓库自带的 photos/photos.json（线上静态托管用同一份清单）：
  // 根目录里已有同名照片就跳过，避免同一张图在本地被挂两次。
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "photos", "photos.json"), "utf8"));
    const have = new Set(out.map((p) => p.file));
    for (const item of (manifest.photos || [])) {
      if (!item || !item.url) continue;
      const file = item.file || String(item.url).replace(/\.[^.]+$/, "");
      if (have.has(file) || (item.orig && have.has(String(item.orig).replace(/\.[^.]+$/, "")))) continue;
      have.add(file);
      out.push({ file, url: "/" + String(item.url).replace(/^\.?\//, ""), mtime: 0 });
    }
  } catch (e) { /* 没有清单就只用根目录照片 */ }
  return out;
}

const server = http.createServer((req, res) => {
  // 统一解码 URL（支持中文文件名），去掉查询串
  let urlPath;
  try { urlPath = decodeURIComponent((req.url || "/").split("?")[0]); }
  catch (e) { urlPath = req.url || "/"; }
  if (urlPath === "/") urlPath = "/index.html";

  // API：列出根目录图片
  if (urlPath === "/api/photos") {
    const body = JSON.stringify({ photos: scanRootPhotos() });
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    res.end(body);
    return;
  }

  // 静态文件：限制在根目录内，防止路径穿越
  const fp = path.resolve(ROOT, "." + urlPath);
  if (fp !== ROOT && !fp.startsWith(ROOT + path.sep)) {
    res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("403 Forbidden");
    return;
  }
  const ext = path.extname(fp).toLowerCase();
  const ctype = MIME[ext] || "application/octet-stream";
  // 图片是静态资源：相框贴图和面板缩略图会各自取一次同一张图，给个缓存期，
  // 省掉重复传输（实测首屏图片流量能减一半）。改动图片后刷新两次即可生效。
  const headers = { "Content-Type": ctype };
  if (IMAGE_EXT.has(ext)) headers["Cache-Control"] = "public, max-age=3600";
  fs.readFile(fp, (err, data) => {
    if (err) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("404 Not Found");
      return;
    }
    res.writeHead(200, headers);
    res.end(data);
  });
});

server.listen(PORT, () => {
  console.log(`✅ Server running at http://127.0.0.1:${PORT}`);
  const n = scanRootPhotos().length;
  console.log(`🖼️  根目录检测到 ${n} 张图片，将自动挂到树上`);
});
