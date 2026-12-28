// 服务端集成测试：真实启动 server.js 子进程（PORT=5197），全部离线。
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { rawRequest, decodeBody, startServer, repoRoot } from "./_helpers.mjs";

const PORT = 5197;
const HOST = "127.0.0.1";

// PWA 产物由并行任务生成；offline.html 缺失时跳过对应断言而不是让整套失败
const HAS_OFFLINE = fs.existsSync(path.join(repoRoot, "offline.html"));

describe("server.js 静态服务与 API", () => {
  let srv;

  beforeAll(async () => {
    srv = await startServer({ port: PORT, host: HOST, timeoutMs: 10000 });
  }, 20000);

  afterAll(async () => {
    if (srv) await srv.stop();
  });

  it("GET / 返回 200 HTML，Accept-Encoding: gzip 时使用压缩编码", async () => {
    const res = await rawRequest({
      port: PORT,
      path: "/",
      headers: { "Accept-Encoding": "gzip, br" },
    });
    expect(res.status).toBe(200);
    expect(String(res.headers["content-type"] || "")).toContain("text/html");

    const enc = String(res.headers["content-encoding"] || "").toLowerCase();
    expect(["gzip", "br"], `GET / 应返回压缩编码，实际 content-encoding=${JSON.stringify(enc)}`).toContain(enc);

    const html = decodeBody(res).toString("utf8");
    expect(html).toMatch(/<!DOCTYPE html/i);
    expect(html).toMatch(/<html/i);
  });

  it("GET / 带 ETag；If-None-Match 命中时返回 304 且 body 为空", async () => {
    const first = await rawRequest({ port: PORT, path: "/" });
    expect(first.status).toBe(200);
    const etag = first.headers["etag"];
    expect(etag, "GET / 响应应包含 etag 头").toBeTruthy();

    const second = await rawRequest({
      port: PORT,
      path: "/",
      headers: { "If-None-Match": String(etag) },
    });
    expect(second.status).toBe(304);
    expect(second.body.length).toBe(0);
  });

  it("HEAD / 返回 200、无响应体、带 content-length", async () => {
    const res = await rawRequest({ port: PORT, method: "HEAD", path: "/" });
    expect(res.status).toBe(200);
    expect(res.body.length).toBe(0);
    expect(res.headers["content-length"], "HEAD / 应包含 content-length 头").toBeTruthy();
    expect(Number(res.headers["content-length"])).toBeGreaterThan(0);
  });

  it("GET /app.js 带 Accept-Encoding 时压缩，且 Vary 含 Accept-Encoding", async () => {
    const res = await rawRequest({
      port: PORT,
      path: "/app.js",
      headers: { "Accept-Encoding": "gzip, br" },
    });
    expect(res.status).toBe(200);
    expect(String(res.headers["content-type"] || "")).toMatch(/javascript/i);

    const enc = String(res.headers["content-encoding"] || "").toLowerCase();
    expect(["gzip", "br"], `/app.js 应压缩返回，实际 content-encoding=${JSON.stringify(enc)}`).toContain(enc);
    expect(String(res.headers["vary"] || "").toLowerCase()).toContain("accept-encoding");

    const body = decodeBody(res).toString("utf8");
    expect(body.length).toBeGreaterThan(1000);
  });

  it("GET /api/photos 返回 JSON 照片清单（允许公开仓库为空，每项含 file 与地址字段，且跳过 _/. 前缀）", async () => {
    const res = await rawRequest({
      port: PORT,
      path: "/api/photos",
      headers: { "Accept-Encoding": "identity" },
    });
    expect(res.status).toBe(200);
    expect(String(res.headers["content-type"] || "")).toContain("application/json");

    const data = JSON.parse(res.body.toString("utf8"));
    const list = Array.isArray(data) ? data : data.photos;
    expect(Array.isArray(list), "/api/photos 应返回数组或 { photos: [] }").toBe(true);

    for (const item of list) {
      expect(item && typeof item).toBe("object");
      expect(typeof item.file, `每项应有 file 字段: ${JSON.stringify(item)}`).toBe("string");
      expect(item.file.length).toBeGreaterThan(0);
      expect(item.file.startsWith("_") || item.file.startsWith(".")).toBe(false);
      const src = item.src || item.url;
      expect(typeof src, `每项应有 src（或 url）字段: ${JSON.stringify(item)}`).toBe("string");
      expect(src.length).toBeGreaterThan(0);
    }

    // 有照片时（例如本地根目录放了私人图片）第一张照片应能真正取到
    if (list.length > 0) {
      const first = list[0];
      const src = String(first.src || first.url);
      const p = src.startsWith("/") ? src : "/" + src.replace(/^\.\//, "");
      const imgPath = /%[0-9A-Fa-f]{2}/.test(p) ? p : encodeURI(p);
      const img = await rawRequest({ port: PORT, path: imgPath });
      expect(img.status, `照片 ${p} 应可访问`).toBe(200);
    }
  });

  it("拒绝路径穿越与空字节路径，且服务不崩溃", async () => {
    for (const bad of ["/..%2f..%2fpackage.json", "/%2e%2e/package.json"]) {
      const res = await rawRequest({ port: PORT, path: bad });
      expect([400, 403, 404], `${bad} 应被拒绝，实际状态码 ${res.status}`).toContain(res.status);
      expect(res.body.toString("utf8"), `${bad} 不应泄露 package.json 内容`).not.toContain("devDependencies");
    }

    const nul = await rawRequest({ port: PORT, path: "/%00" });
    expect([400, 404], `/%00 应返回 400/404，实际 ${nul.status}`).toContain(nul.status);

    // 服务仍然存活
    const after = await rawRequest({ port: PORT, path: "/" });
    expect(after.status).toBe(200);
  });

  it("GET /manifest.webmanifest 返回 manifest+json 且 no-cache", async () => {
    const res = await rawRequest({ port: PORT, path: "/manifest.webmanifest" });
    expect(res.status, "manifest.webmanifest 应存在且可访问").toBe(200);
    expect(String(res.headers["content-type"] || "")).toContain("application/manifest+json");
    expect(String(res.headers["cache-control"] || "")).toContain("no-cache");
    // 内容应是合法 JSON
    const json = JSON.parse(decodeBody(res).toString("utf8"));
    expect(json && typeof json).toBe("object");
  });

  it("GET /sw.js 返回 no-cache + Service-Worker-Allowed，gzip 时可解压", async () => {
    const plain = await rawRequest({ port: PORT, path: "/sw.js" });
    expect(plain.status, "sw.js 应存在且可访问").toBe(200);
    expect(String(plain.headers["cache-control"] || "")).toContain("no-cache");
    expect(
      String(plain.headers["service-worker-allowed"] || ""),
      "sw.js 应带 Service-Worker-Allowed 响应头"
    ).toBeTruthy();

    const gz = await rawRequest({
      port: PORT,
      path: "/sw.js",
      headers: { "Accept-Encoding": "gzip" },
    });
    expect(gz.status).toBe(200);
    expect(String(gz.headers["content-encoding"] || "").toLowerCase()).toBe("gzip");
    expect(gz.body.length).toBeLessThan(plain.body.length);

    const text = decodeBody(gz).toString("utf8");
    expect(text, "解压后的 sw.js 应包含 self.addEventListener").toContain("self.addEventListener");
  });

  it("GET /package.json 返回 no-cache JSON，旧 gift.json 已移除返回 404", async () => {
    const res = await rawRequest({ port: PORT, path: "/package.json" });
    expect(res.status).toBe(200);
    expect(String(res.headers["cache-control"] || "")).toContain("no-cache");
    expect(String(res.headers["content-type"] || "")).toContain("application/json");
    const json = JSON.parse(res.body.toString("utf8"));
    expect(json && typeof json).toBe("object");
    const legacy = await rawRequest({ port: PORT, path: "/gift.json" });
    expect(legacy.status).toBe(404);
  });

  it("GET /icons/icon-192.png 返回 image/png 且 body 为 PNG 魔数开头", async () => {
    const res = await rawRequest({ port: PORT, path: "/icons/icon-192.png" });
    expect(res.status, "icons/icon-192.png 应存在且可访问").toBe(200);
    expect(String(res.headers["content-type"] || "")).toBe("image/png");
    expect(res.body.length).toBeGreaterThan(24);
    const magic = res.body.subarray(0, 4);
    expect([...magic], `PNG 魔数应为 89 50 4E 47，实际 ${magic.toString("hex")}`).toEqual([0x89, 0x50, 0x4e, 0x47]);
    // icons/ 走 30 天长缓存
    expect(String(res.headers["cache-control"] || "")).toContain("max-age=2592000");
  });

  it.skipIf(!HAS_OFFLINE)("GET /offline.html 返回 200 text/html", async () => {
    const res = await rawRequest({ port: PORT, path: "/offline.html" });
    expect(res.status).toBe(200);
    expect(String(res.headers["content-type"] || "")).toContain("text/html");
    expect(String(res.headers["cache-control"] || "")).toContain("no-cache");
  });

  if (!HAS_OFFLINE) {
    console.warn("[server.test] 未发现 offline.html，已跳过 /offline.html 断言（等待 PWA 产物落盘）");
  }
});
