/* 江畔 2027 · 跨年烟花盛典 — Service Worker
 *
 * 缓存策略：
 *   1. 安装时预缓存应用外壳（index、样式、全部场景 ES 模块、three vendor、字体、图标）
 *   2. 页面导航：网络优先 → 成功写回缓存；离线回退缓存的 index.html → offline.html
 *   3. 同源静态脚本/样式/字体/vendor：stale-while-revalidate（更新后下次访问即新版）
 *   4. 手势模型 .task 与 .wasm：首次在线使用时按需缓存（cache-first），使手势功能可离线使用
 *   5. 激活时彻底清理旧版本缓存以及历史 xmas- 缓存，确保老访客不会再看到旧版页面
 */
const VERSION = "nye-v3";
const CACHE_PREFIX = "nye-";
const CACHE_NAME = VERSION;
const RUNTIME_CACHE = `${VERSION}-runtime`;

const PRECACHE = [
  "./",
  "./index.html",
  "./offline.html",
  "./styles.css",
  "./app.js",
  "./js/scene.js",
  "./js/city.js",
  "./js/water.js",
  "./js/lanterns.js",
  "./js/fireworks.js",
  "./js/sky.js",
  "./js/audio.js",
  "./js/gestures.js",
  "./js/poster.js",
  "./favicon.svg",
  "./manifest.webmanifest",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/maskable-512.png",
  "./fonts/cormorant-garamond-latin-400-normal.woff2",
  "./fonts/cormorant-garamond-latin-600-normal.woff2",
  "./fonts/outfit-latin-300-normal.woff2",
  "./fonts/outfit-latin-400-normal.woff2",
  "./vendor/three/three.module.js",
  "./vendor/three/addons/controls/OrbitControls.js",
  "./vendor/three/addons/objects/Reflector.js",
  "./vendor/three/addons/postprocessing/Pass.js",
  "./vendor/three/addons/postprocessing/EffectComposer.js",
  "./vendor/three/addons/postprocessing/RenderPass.js",
  "./vendor/three/addons/postprocessing/ShaderPass.js",
  "./vendor/three/addons/postprocessing/MaskPass.js",
  "./vendor/three/addons/postprocessing/UnrealBloomPass.js",
  "./vendor/three/addons/postprocessing/OutputPass.js",
  "./vendor/three/addons/shaders/CopyShader.js",
  "./vendor/three/addons/shaders/LuminosityHighPassShader.js",
  "./vendor/three/addons/shaders/OutputShader.js",
];

function abs(rel) {
  return new URL(rel, self.registration.scope).href;
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      await Promise.allSettled(
        PRECACHE.map((rel) => cache.add(new Request(abs(rel), { cache: "reload" })))
      );
      await self.skipWaiting();
    })()
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((k) => k !== CACHE_NAME && k !== RUNTIME_CACHE)
          .filter((k) => k.startsWith("xmas-") || k.startsWith("nye-"))
          .map((k) => caches.delete(k))
      );
      await self.clients.claim();
    })()
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;

  // 页面导航：网络优先，离线回退缓存外壳
  if (req.mode === "navigate") {
    event.respondWith(
      (async () => {
        try {
          const fresh = await fetch(req);
          if (fresh && fresh.ok) {
            const cache = await caches.open(CACHE_NAME);
            cache.put(abs("./index.html"), fresh.clone()).catch(() => {});
            return fresh;
          }
        } catch (_) { /* 走离线缓存 */ }
        const cache = await caches.open(CACHE_NAME);
        return (await cache.match(abs("./index.html"))) || (await cache.match(abs("./offline.html"))) || Response.error();
      })()
    );
    return;
  }

  // 模型、wasm 与 MediaPipe 运行时：按需缓存优先（首次使用手势时缓存，之后可离线）
  if (url.pathname.endsWith(".task") || url.pathname.endsWith(".wasm") || url.pathname.includes("/vendor/mediapipe/")) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(RUNTIME_CACHE);
        const cached = await cache.match(req);
        if (cached) return cached;
        const fresh = await fetch(req);
        if (fresh && fresh.ok && fresh.type === "basic") {
          cache.put(req, fresh.clone()).catch(() => {});
        }
        return fresh;
      })()
    );
    return;
  }

  // 其余同源静态资源：stale-while-revalidate
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(req);
      const network = fetch(req)
        .then((res) => {
          if (res && res.ok && res.type === "basic") cache.put(req, res.clone()).catch(() => {});
          return res;
        })
        .catch(() => null);
      event.waitUntil(network.then(() => {}).catch(() => {}));
      return cached || (await network) || new Response("", { status: 504, statusText: "Offline" });
    })()
  );
});
