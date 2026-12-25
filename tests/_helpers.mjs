// 测试公用工具：启动 repo/server.js 子进程、发原始 HTTP 请求（可控制请求头、不解压响应）。
import http from "node:http";
import zlib from "node:zlib";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** 发送原始 HTTP 请求，返回 { status, headers, body(Buffer) }，响应体保持原始字节（不自动解压） */
export function rawRequest({
  port,
  host = "127.0.0.1",
  method = "GET",
  path: reqPath = "/",
  headers = {},
  timeout = 5000,
}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host, port, method, path: reqPath, headers }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        resolve({
          status: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks),
        });
      });
    });
    req.setTimeout(timeout, () => req.destroy(new Error(`请求超时: ${method} ${reqPath}`)));
    req.on("error", reject);
    req.end();
  });
}

/** 按 Content-Encoding 解压响应体 */
export function decodeBody(res) {
  const enc = String(res.headers["content-encoding"] || "").toLowerCase();
  if (enc.includes("br")) return zlib.brotliDecompressSync(res.body);
  if (enc.includes("gzip")) return zlib.gunzipSync(res.body);
  if (enc.includes("deflate")) return zlib.inflateSync(res.body);
  return res.body;
}

/**
 * 以 `PORT`/`HOST` 环境变量启动 server.js，轮询直到端口就绪（最多 timeoutMs）。
 * 失败时抛出包含子进程输出的错误，方便定位是 server.js 不支持环境变量还是启动崩溃。
 */
export async function startServer({ port, host = "127.0.0.1", timeoutMs = 10000 }) {
  const logs = [];
  const proc = spawn(process.execPath, ["server.js"], {
    cwd: repoRoot,
    env: { ...process.env, PORT: String(port), HOST: host },
    stdio: ["ignore", "pipe", "pipe"],
  });
  proc.stdout.on("data", (d) => logs.push(String(d)));
  proc.stderr.on("data", (d) => logs.push(String(d)));

  let exited = false;
  let exitInfo = null;
  proc.on("exit", (code, signal) => {
    exited = true;
    exitInfo = { code, signal };
  });

  const deadline = Date.now() + timeoutMs;
  let ready = false;
  while (Date.now() < deadline) {
    if (exited) break;
    try {
      const res = await rawRequest({ port, host, method: "GET", path: "/", timeout: 800 });
      if (res.status) {
        ready = true;
        break;
      }
    } catch (e) {
      /* 还没起来，继续等 */
    }
    await new Promise((r) => setTimeout(r, 100));
  }

  if (!ready) {
    try {
      proc.kill();
    } catch (e) {
      /* ignore */
    }
    const why = exitInfo
      ? `进程已退出 (code=${exitInfo.code}, signal=${exitInfo.signal})`
      : `进程仍在运行但未监听该端口（server.js 是否读取 PORT/HOST 环境变量？）`;
    throw new Error(
      `server.js 未能在 ${timeoutMs}ms 内就绪于 http://${host}:${port}/ —— ${why}\n--- 子进程输出 ---\n${logs.join("")}`
    );
  }

  return {
    proc,
    logs,
    port,
    host,
    async stop() {
      if (exited) return;
      await new Promise((resolve) => {
        const t = setTimeout(() => {
          try {
            proc.kill("SIGKILL");
          } catch (e) {
            /* ignore */
          }
          resolve();
        }, 1500);
        proc.once("exit", () => {
          clearTimeout(t);
          resolve();
        });
        try {
          proc.kill();
        } catch (e) {
          clearTimeout(t);
          resolve();
        }
      });
    },
  };
}
