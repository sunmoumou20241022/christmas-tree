/* A Christmas Wish · Service Worker
 *
 * 缓存策略：
 *   1. 安装时预缓存应用外壳 + 默认相册（逐个 add，单个缺失不会拖垮整次安装）
 *      · 应用外壳：页面、脚本、样式、字体、图标、vendor（three / qrcode）…
 *      · 默认相册：photos/photos.json 与其中声明的 24 张默认照片（约 2.5MB）
 *        —— 离线时默认相册也完整可用；用户自己上传的照片仍只在运行时按
 *        下面的图片 cache-first 策略缓存，不进入预缓存清单。
 *   2. 页面导航：网络优先 → 成功写回缓存；失败回退缓存的 index.html → offline.html
 *   3. 静态资源（js/css/fonts/vendor/icons/manifest/json…）：stale-while-revalidate
 *   4. 图片（photos/ 与根目录图片）：cache-first，未命中再走网络并写入缓存
 *   5. 放行（不拦截、不缓存）：非 GET、跨域、/api/ 动态接口、.wasm 与 .task 大文件
 *
 * 注意：只要改动了上面这些静态资源，就请递增 VERSION（xmas-v1 → xmas-v2 …），
 *       旧版本缓存在 activate 阶段会被自动清理。
 */

const VERSION = "xmas-v2";
const CACHE_PREFIX = "xmas-";
const CACHE_NAME = VERSION;

/** 预缓存清单：全部是相对路径，保证 GitHub Pages 子路径部署下同样有效 */
const PRECACHE = [
  "./",
  "./index.html",
  "./offline.html",
  "./styles.css",
  "./app.js",
  "./main.js",
  "./store.js",
  "./audio.js",
  "./gesture-learn.js",
  "./maker.html",
  "./maker.js",
  "./maker.css",
  "./favicon.svg",
  "./manifest.webmanifest",
  "./gift.json",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/maskable-512.png",
  "./fonts/cormorant-garamond-latin-400-normal.woff2",
  "./fonts/cormorant-garamond-latin-600-normal.woff2",
  "./fonts/outfit-latin-300-normal.woff2",
  "./fonts/outfit-latin-400-normal.woff2",
  "./fonts/outfit-latin-500-normal.woff2",
  "./vendor/three/three.module.js",
  "./vendor/three/OrbitControls.js",
  "./vendor/qrcode/qrcode.js",
  /* 默认相册：清单 + photos/photos.json 声明的全部照片（顺序与清单一致） */
  "./photos/photos.json",
  "./photos/mmexport1732261348100.jpg",
  "./photos/IMG_20241231_223431.jpg",
  "./photos/IMG_20250307_182308.jpg",
  "./photos/IMG_20250406_153445.jpg",
  "./photos/IMG_20260509_145611_Burst10.jpg",
  "./photos/IMG_20260509_145843_Burst03.jpg",
  "./photos/IMG_20261007_180528.jpg",
  "./photos/inedit_1753208153310.jpg",
  "./photos/mmexport1736429356157.jpg",
  "./photos/mmexport1740126893778.jpg",
  "./photos/mmexport1776686100049.jpg",
  "./photos/mmexport1776686102056.jpg",
  "./photos/mmexport1776686104205.jpg",
  "./photos/mmexport1776686106255.jpg",
  "./photos/mmexport1776686108186.jpg",
  "./photos/mmexport1776686110194.jpg",
  "./photos/mmexport1776686112074.jpg",
  "./photos/mmexport1776686116452.jpg",
  "./photos/mmexport1787124636366.jpg",
  "./photos/mmexport1787124643904.jpg",
  "./photos/mmexport1787124646554.jpg",
  "./photos/mmexport1787124670863.jpg",
  "./photos/mmexport1787124673694.jpg",
  "./photos/mmexport1787124678475.jpg",
];

const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 单张图片缓存上限 5MB，避免异常大图撑爆配额
const IMAGE_EXT = /\.(?:jpe?g|png|webp|gif|avif|bmp)$/i;
const BYPASS_EXT = /\.(?:wasm|task)$/i;

/** 把相对路径解析成 SW 作用域下的绝对地址（子路径部署也正确） */
function abs(rel) {
  return new URL(rel, self.registration.scope).href;
}

/** 写入缓存：任何配额 / 序列化异常都静默吞掉，不影响页面 */
function putSafe(cache, request, response) {
  cache.put(request, response).catch(() => {});
}

function isApiRequest(url) {
  if (url.pathname.startsWith("/api/")) return true;
  const scopePath = new URL(self.registration.scope).pathname;
  return url.pathname.startsWith(scopePath + "api/");
}

/* ---------------- install：逐个预缓存 + 立即接管 ---------------- */
self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      // 用 allSettled 逐个缓存：某一个资源 404（例如尚未就绪）不会让整次安装失败
      await Promise.allSettled(
        PRECACHE.map((rel) => cache.add(new Request(abs(rel), { cache: "reload" })))
      );
      await self.skipWaiting();
    })()
  );
});

/* ---------------- activate：清理旧版本缓存 + 接管页面 ---------------- */
self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      try {
        const keys = await caches.keys();
        await Promise.all(
          keys
            .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        );
      } catch (e) {
        /* 清理失败不影响激活 */
      }
      await self.clients.claim();
    })()
  );
});

/* ---------------- message：支持页面主动触发更新 ---------------- */
self.addEventListener("message", (event) => {
  const data = event.data;
  if (data && data.type === "SKIP_WAITING") self.skipWaiting();
});

/* ---------------- 导航请求：网络优先，离线回退 ---------------- */
async function handleNavigate(request) {
  let cache = null;
  try {
    cache = await caches.open(CACHE_NAME);
    const res = await fetch(request);
    if (res && res.ok) {
      putSafe(cache, request, res.clone());
      return res;
    }
    // 网络返回非 2xx：先看同地址是否已有缓存
    const same = await cache.match(request, { ignoreSearch: true });
    if (same) return same;
  } catch (e) {
    /* 离线或网络失败：继续走下面的缓存兜底 */
  }

  try {
    const c = cache || (await caches.open(CACHE_NAME));
    const shell = await c.match(abs("./index.html"));
    if (shell) return shell;
    const offline = await c.match(abs("./offline.html"));
    if (offline) return offline;
  } catch (e) {
    /* 缓存不可用 */
  }

  return new Response("离线中，请联网后刷新页面。", {
    status: 503,
    statusText: "Offline",
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}

/* ---------------- 图片：cache-first ---------------- */
async function handleImage(request) {
  try {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(request);
    if (cached) return cached;

    const res = await fetch(request);
    if (res && res.ok && res.type === "basic") {
      const len = Number(res.headers.get("content-length") || 0);
      if (!len || len < MAX_IMAGE_BYTES) putSafe(cache, request, res.clone());
    }
    return res;
  } catch (e) {
    return new Response("", { status: 504, statusText: "Offline" });
  }
}

/* ---------------- fetch 总调度 ---------------- */
self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  let url;
  try {
    url = new URL(request.url);
  } catch (e) {
    return;
  }

  // 跨域、动态接口、超大模型文件：不拦截，交给网络 / 浏览器 HTTP 缓存
  if (url.origin !== self.location.origin) return;
  if (isApiRequest(url)) return;
  if (BYPASS_EXT.test(url.pathname)) return;

  // 1) 页面导航
  if (request.mode === "navigate") {
    event.respondWith(handleNavigate(request));
    return;
  }

  // 2) 图片（photos/ 与根目录图片；icons/ 走下面的静态资源策略）
  if (IMAGE_EXT.test(url.pathname) && !/\/icons\//.test(url.pathname)) {
    event.respondWith(handleImage(request));
    return;
  }

  // 3) 其余同源静态资源：stale-while-revalidate
  const network = fetch(request)
    .then(async (res) => {
      if (res && res.ok && res.type === "basic") {
        const cache = await caches.open(CACHE_NAME);
        putSafe(cache, request, res.clone());
      }
      return res;
    })
    .catch(() => null);

  // 命中缓存立即返回时，后台更新仍要跑完，所以用 waitUntil 延长事件生命周期
  event.waitUntil(network.then(() => {}));

  event.respondWith(
    (async () => {
      try {
        const cache = await caches.open(CACHE_NAME);
        const cached = await cache.match(request);
        if (cached) return cached;
      } catch (e) {
        /* 缓存不可用则直接等网络 */
      }
      const res = await network;
      if (res) return res;
      return new Response("", { status: 504, statusText: "Offline" });
    })()
  );
});
