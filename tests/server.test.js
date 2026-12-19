// 服务端集成测试：真实启动 server.js 子进程（PORT=5197），全部离线。
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { rawRequest, decodeBody, startServer } from "./_helpers.mjs";

const PORT = 5197;
const HOST = "127.0.0.1";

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

  it("GET /api/photos 返回 JSON 照片清单（>= 20 项，每项含 file 与地址字段）", async () => {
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
    console.log(`[api/photos] 实际返回 ${list.length} 条`);

    expect(list.length).toBeGreaterThanOrEqual(20);
    for (const item of list) {
      expect(item && typeof item).toBe("object");
      expect(typeof item.file, `每项应有 file 字段: ${JSON.stringify(item)}`).toBe("string");
      expect(item.file.length).toBeGreaterThan(0);
      const src = item.src || item.url;
      expect(typeof src, `每项应有 src（或 url）字段: ${JSON.stringify(item)}`).toBe("string");
      expect(src.length).toBeGreaterThan(0);
    }

    // 第一张照片应能真正取到
    const first = list[0];
    const src = String(first.src || first.url);
    const p = src.startsWith("/") ? src : "/" + src.replace(/^\.\//, "");
    const imgPath = /%[0-9A-Fa-f]{2}/.test(p) ? p : encodeURI(p);
    const img = await rawRequest({ port: PORT, path: imgPath });
    expect(img.status, `照片 ${p} 应可访问`).toBe(200);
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
});
