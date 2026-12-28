// 静态资产与页面契约测试：直接读取仓库文件，不启动浏览器、不依赖端口。
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(repoRoot, rel), "utf8");
const exists = (rel) => fs.existsSync(path.join(repoRoot, rel));

/** 读取必需文件；缺失时给出指向并行产物/具体文件的清晰失败信息 */
function readRequired(rel, hint) {
  const abs = path.join(repoRoot, rel);
  expect(fs.existsSync(abs), `缺少 ${rel}${hint ? `（${hint}）` : ""}`).toBe(true);
  return fs.readFileSync(abs, "utf8");
}

/** 取出所有指定标签（粗粒度正则，足够覆盖手写 HTML） */
function tags(html, name) {
  const re = new RegExp(`<${name}\\b[^>]*>`, "gi");
  return html.match(re) || [];
}

/** 解析标签属性为小写 key 的对象 */
function attrs(tag) {
  const out = {};
  const body = tag.replace(/^<\s*[a-zA-Z0-9-]+/, "").replace(/\/?>$/, "");
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m;
  while ((m = re.exec(body))) {
    out[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? "";
  }
  return out;
}

describe("index.html 页面契约", () => {
  const html = read("index.html");
  const metas = tags(html, "meta").map(attrs);
  const links = tags(html, "link").map(attrs);
  const scripts = tags(html, "script").map(attrs);

  it("语言为 zh-CN", () => {
    const htmlTag = (tags(html, "html")[0] || "");
    expect(attrs(htmlTag).lang).toBe("zh-CN");
  });

  it("包含 SEO / 社交分享 meta 与 canonical / icon 链接", () => {
    const hasMetaName = (n) =>
      metas.some((a) => (a.name || "").toLowerCase() === n && (a.content || "").trim().length > 0);
    const hasMetaProp = (p) =>
      metas.some((a) => (a.property || "").toLowerCase() === p && (a.content || "").trim().length > 0);

    expect(hasMetaName("description"), "缺少 meta[name=description]").toBe(true);
    expect(hasMetaProp("og:title"), "缺少 meta[property=\"og:title\"]").toBe(true);
    expect(hasMetaProp("og:description"), "缺少 meta[property=\"og:description\"]").toBe(true);
    expect(hasMetaName("twitter:card"), "缺少 meta[name=\"twitter:card\"]").toBe(true);

    const relTokens = (a) => String(a.rel || "").toLowerCase().split(/\s+/).filter(Boolean);
    const canonical = links.find((a) => relTokens(a).includes("canonical"));
    expect(canonical, "缺少 link[rel=canonical]").toBeTruthy();
    expect(String(canonical.href || "").trim().length, "canonical 的 href 不能为空").toBeGreaterThan(0);

    const icon = links.find((a) => relTokens(a).some((t) => t === "icon" || t.endsWith("-icon")));
    expect(icon, "缺少 link[rel=icon]").toBeTruthy();
    expect(String(icon.href || "").trim().length, "icon 的 href 不能为空").toBeGreaterThan(0);
  });

  it("年份由 data-year 动态填充，页面中不再硬编码 2026", () => {
    expect(html, "应存在 data-year 属性/元素").toMatch(/\bdata-year\b/);

    // 去掉 HTML 注释与 <script> 内联脚本体后再检查（脚本里的注释/逻辑不算页面文本）
    const visiblePart = html
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/(<script\b[^>]*>)[\s\S]*?(<\/script>)/gi, "$1$2");
    const hits = visiblePart.match(/\b2026\b/g) || [];
    expect(hits, `index.html 可见文本/属性中仍有硬编码 2026（${hits.length} 处）`).toHaveLength(0);
  });

  it("包含快捷交互按钮 #btn-wish 与 #btn-firework", () => {
    expect(html, "缺少 id=\"btn-wish\"").toMatch(/\bid\s*=\s*["']btn-wish["']/);
    expect(html, "缺少 id=\"btn-firework\"").toMatch(/\bid\s*=\s*["']btn-firework["']/);
  });

  it("不引用 Google Fonts 外链（字体已自托管）", () => {
    expect(html).not.toMatch(/fonts\.googleapis\.com/);
    expect(html).not.toMatch(/fonts\.gstatic\.com/);
  });

  it("社交分享卡片使用干净的 preview.png，不引用 photos/ 私人照片且本地文件存在", () => {
    const ogImage = metas.find((a) => (a.property || "").toLowerCase() === "og:image");
    const twImage = metas.find((a) => (a.name || "").toLowerCase() === "twitter:image");
    expect(ogImage && ogImage.content, "缺少 og:image").toBeTruthy();
    expect(twImage && twImage.content, "缺少 twitter:image").toBeTruthy();
    for (const u of [ogImage.content, twImage.content]) {
      expect(u, `分享卡片不应引用 photos/ 下的照片: ${u}`).not.toMatch(/\/photos\/[^/]+\.(jpe?g|png|webp)/i);
      expect(u, `分享卡片应指向 preview.png: ${u}`).toMatch(/\/preview\.png$/i);
    }
    expect(exists("preview.png"), "仓库根目录应存在 preview.png 作为分享封面").toBe(true);
  });

  it("所有 <script src> / <link href> 资源均为相对路径（外链除外）", () => {
    const urls = [
      ...scripts.map((a) => a.src).filter(Boolean),
      ...links.map((a) => a.href).filter(Boolean),
    ];
    const isExternal = (u) =>
      /^(https?:)?\/\//i.test(u) || /^(data:|blob:|mailto:|tel:|#|javascript:)/i.test(u);
    const absolute = urls.filter((u) => !isExternal(u) && u.startsWith("/"));
    expect(absolute, `存在以 / 开头的站内绝对路径资源: ${absolute.join(", ")}`).toEqual([]);
    expect(scripts.filter((a) => a.src).length, "应至少有一个外部脚本（app.js）").toBeGreaterThan(0);
    expect(links.filter((a) => a.href).length, "应至少有样式表或图标链接").toBeGreaterThan(0);
  });
});

describe("styles.css 可读性与动效偏好", () => {
  const css = read("styles.css");
  const cssNoComments = css.replace(/\/\*[\s\S]*?\*\//g, "");

  it("所有 font-size 均 >= 11px", () => {
    const matches = [...cssNoComments.matchAll(/font-size\s*:\s*([\d.]+)px/gi)];
    expect(matches.length, "未提取到任何 font-size 声明").toBeGreaterThan(0);
    const tooSmall = matches
      .map((m) => ({ px: parseFloat(m[1]), raw: m[0].trim() }))
      .filter((s) => s.px < 11);
    expect(
      tooSmall.map((s) => s.raw),
      `存在小于 11px 的 font-size（${tooSmall.length} 处）`
    ).toEqual([]);
  });

  it("包含自托管 @font-face", () => {
    expect(cssNoComments).toMatch(/@font-face\s*\{/);
  });

  it("包含 prefers-reduced-motion 媒体查询", () => {
    expect(cssNoComments).toMatch(/prefers-reduced-motion\s*:\s*reduce/);
  });

  it("深色主题声明 color-scheme: dark、按钮触控无延迟、弹层滚动防穿透", () => {
    expect(cssNoComments).toMatch(/:root\s*\{[^}]*color-scheme\s*:\s*dark/);
    expect(cssNoComments).toMatch(/touch-action\s*:\s*manipulation/);
    expect(cssNoComments).toMatch(/overscroll-behavior\s*:\s*contain/);
  });

  it("输入框占位文字对比度达标（透明度不低于 0.48，避免深底浅字不足 4.5:1）", () => {
    const blocks = cssNoComments.match(/[^{}]*::placeholder\s*\{[^}]*\}/g) || [];
    expect(blocks.length).toBeGreaterThan(0);
    for (const block of blocks) {
      const colorDecl = /(?:^|[;\s{])color\s*:\s*([^;}]+)/i.exec(block);
      if (!colorDecl) continue;
      const m = /rgba\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*([\d.]+)\s*\)/.exec(colorDecl[1]);
      if (m) expect(Number(m[1]), `占位文字透明度过低: ${block.trim()}`).toBeGreaterThanOrEqual(0.48);
    }
  });
});

describe("main.js 本轮新增标记（宽松匹配）", () => {
  it("包含 forceSinglePass、samples 与 __xmasCapture 捕获接口", () => {
    const mainJs = read("main.js");
    const appJs = read("app.js");
    const checks = [
      ["forceSinglePass（main.js）", /forceSinglePass/, mainJs],
      ["samples 渲染目标选项（main.js）", /\bsamples\s*:/, mainJs],
      ["__xmasCapture 捕获接口（main.js 或 app.js）", /__xmasCapture/, mainJs + "\n" + appJs],
    ];
    const missing = checks.filter(([, re, src]) => !re.test(src)).map(([name]) => name);
    expect(missing, `缺少标记：${missing.join("；")}`).toEqual([]);
  });
});

describe("静态资源完整性", () => {
  it("photos/photos.json 中每张照片都在 photos/ 下存在", () => {
    const photosDir = path.join(repoRoot, "photos");
    const manifest = JSON.parse(fs.readFileSync(path.join(photosDir, "photos.json"), "utf8"));
    const entries = fs.readdirSync(photosDir);
    const fileSet = new Set(entries);

    const missing = [];
    for (const item of manifest.photos || []) {
      const urlBase = item.url ? path.basename(String(item.url)) : null;
      const candidates = [item.file, `${item.file}.jpg`, `${item.file}.jpeg`, `${item.file}.png`, urlBase].filter(
        Boolean
      );
      if (!candidates.some((c) => fileSet.has(c))) missing.push(item.file || item.url);
    }
    expect(missing, `photos/ 下缺少这些清单文件: ${missing.join(", ")}`).toEqual([]);
    // 隐私防线：公开仓库 photos/ 目录不得直接存放未在清单声明的图片；声明为空时目录里只应出现 photos.json
    const strayImages = entries.filter((name) => /\.(jpe?g|png|webp|gif|bmp|avif|heic)$/i.test(name));
    expect(strayImages, `photos/ 目录不应直接存放图片文件: ${strayImages.join(", ")}`).toEqual([]);
  });

  it("favicon.svg 与 robots.txt 存在", () => {
    expect(fs.existsSync(path.join(repoRoot, "favicon.svg")), "缺少 favicon.svg").toBe(true);
    expect(fs.existsSync(path.join(repoRoot, "robots.txt")), "缺少 robots.txt").toBe(true);
  });
});

describe("PWA 清单 manifest.webmanifest", () => {
  it("是合法 JSON，字段满足安装契约，且 start_url / scope 子路径安全", () => {
    const text = readRequired("manifest.webmanifest", "PWA 清单尚未产出");
    let m;
    try {
      m = JSON.parse(text);
    } catch (e) {
      throw new Error(`manifest.webmanifest 不是合法 JSON: ${e && e.message ? e.message : e}`);
    }
    expect(m && typeof m === "object" && !Array.isArray(m), "manifest 应为 JSON 对象").toBe(true);

    for (const key of ["name", "short_name", "start_url", "display", "background_color", "theme_color"]) {
      expect(
        typeof m[key] === "string" && m[key].trim().length > 0,
        `manifest.${key} 应为非空字符串，实际 ${JSON.stringify(m[key])}`
      ).toBe(true);
    }
    expect(m.display, "display 应为 standalone").toBe("standalone");

    // 子路径部署安全：start_url / scope 不能以 / 开头
    expect(String(m.start_url).startsWith("/"), `start_url 不能以 / 开头: ${m.start_url}`).toBe(false);
    expect(typeof m.scope === "string" && m.scope.length > 0, "manifest 应声明 scope").toBe(true);
    expect(String(m.scope).startsWith("/"), `scope 不能以 / 开头: ${m.scope}`).toBe(false);

    expect(Array.isArray(m.icons), "manifest.icons 应为数组").toBe(true);
    const sizesOf = (icon) => String((icon && icon.sizes) || "").trim();
    const hasSize = (want) => m.icons.some((icon) => sizesOf(icon).split(/\s+/).includes(want));
    expect(hasSize("192x192"), `icons 应包含 192x192 图标: ${JSON.stringify(m.icons)}`).toBe(true);
    expect(hasSize("512x512"), `icons 应包含 512x512 图标: ${JSON.stringify(m.icons)}`).toBe(true);

    // 每个图标的 src 文件都应真实存在（相对 manifest 所在目录，即仓库根）
    const missing = [];
    for (const icon of m.icons) {
      const src = String((icon && icon.src) || "");
      if (!src) {
        missing.push("(空 src)");
        continue;
      }
      const rel = src.replace(/^\.\//, "").replace(/^\//, "");
      if (!exists(rel)) missing.push(`${src} -> ${rel}`);
    }
    expect(missing, `manifest.icons 引用的文件不存在: ${missing.join(", ")}`).toEqual([]);
  });
});

describe("Service Worker sw.js 契约", () => {
  // 延迟读取：sw.js 缺失时只让本组用例失败，不影响同文件其它用例收集
  const swText = () => readRequired("sw.js", "Service Worker 尚未产出");

  it("注册 install / activate / fetch 监听", () => {
    const sw = swText();
    for (const ev of ["install", "activate", "fetch"]) {
      expect(sw, `sw.js 缺少 addEventListener("${ev}")`).toMatch(
        new RegExp(`addEventListener\\(\\s*["']${ev}["']`)
      );
    }
  });

  it("VERSION 已递增（xmas-v2 及以上，不等于上一轮的 xmas-v1）", () => {
    const sw = swText();
    const m = /const\s+VERSION\s*=\s*["'`]([^"'`]+)["'`]/.exec(sw);
    expect(m, "sw.js 中应存在 const VERSION = \"xmas-vN\"").toBeTruthy();
    const vm = /^xmas-v(\d+)$/.exec(m[1]);
    expect(vm, `VERSION 应形如 xmas-vN，实际 ${m[1]}`).toBeTruthy();
    expect(Number(vm[1]), `VERSION 应 >= 2（不能停留在 xmas-v1），实际 ${m[1]}`).toBeGreaterThanOrEqual(2);
  });

  it("PRECACHE 中的 ./ 资源均在磁盘存在；允许默认相册（photos.json + 清单内照片）与 vendor/qrcode，禁止 wasm / task 与清单外 photos", () => {
    const sw = swText();
    const m = /PRECACHE\s*=\s*\[([\s\S]*?)\]/.exec(sw);
    expect(m, "sw.js 中应存在 PRECACHE 数组").toBeTruthy();
    const items = [...m[1].matchAll(/["'`]([^"'`]+)["'`]/g)].map((x) => x[1]);
    const local = items.filter((p) => p.startsWith("./"));
    expect(local.length, "PRECACHE 应包含若干 ./ 相对路径").toBeGreaterThan(0);

    // 禁止 wasm / task 二进制
    const forbiddenBinary = items.filter((p) => /\.(?:wasm|task)(?:\?|$)/i.test(p));
    expect(
      forbiddenBinary,
      `PRECACHE 不应预缓存 wasm / task 资源: ${forbiddenBinary.join(", ")}`
    ).toEqual([]);

    // 默认相册清单：photos/photos.json 中 photos[].url 声明的全部照片
    const manifest = JSON.parse(read("photos/photos.json"));
    const manifestUrls = (manifest.photos || []).map((p) => String(p.url || "").replace(/^\.\//, ""));
    expect(Array.isArray(manifest.photos), "photos/photos.json 的 photos 应为数组（公开仓库允许为空）").toBe(true);
    const allowedPhotos = new Set(manifestUrls);

    // photos/ 下的条目只允许 photos/photos.json 与清单声明的照片；其余一律失败
    const photosEntries = items.filter((p) => {
      const clean = p.split(/[?#]/)[0].replace(/^\.\//, "").replace(/^\//, "");
      return /(?:^|\/)photos\//i.test(clean);
    });
    const illegalPhotos = photosEntries.filter((p) => {
      const clean = p.split(/[?#]/)[0].replace(/^\.\//, "").replace(/^\//, "");
      return clean !== "photos/photos.json" && !allowedPhotos.has(clean);
    });
    expect(
      illegalPhotos,
      `PRECACHE 中 photos/ 只允许 ./photos/photos.json 与 photos.json 声明的照片，以下条目非法: ${illegalPhotos.join(", ")}`
    ).toEqual([]);

    // 清单与默认相册必须完整预缓存
    expect(local, "PRECACHE 应包含 ./photos/photos.json").toContain("./photos/photos.json");
    expect(local, "PRECACHE 应包含 ./vendor/qrcode/qrcode.js").toContain("./vendor/qrcode/qrcode.js");
    const missingManifestPhotos = manifestUrls.filter((u) => !local.includes(`./${u}`));
    expect(
      missingManifestPhotos,
      `PRECACHE 缺少 photos.json 声明的照片: ${missingManifestPhotos.join(", ")}`
    ).toEqual([]);
    const precachedPhotos = local.filter((p) => {
      const clean = p.replace(/^\.\//, "");
      return allowedPhotos.has(clean);
    });
    expect(
      precachedPhotos.length,
      `PRECACHE 中默认照片数量应与 photos.json 一致（${manifestUrls.length} 张），实际 ${precachedPhotos.length}`
    ).toBe(manifestUrls.length);

    const missing = local.filter((p) => {
      const clean = p.split(/[?#]/)[0];
      if (clean === "./" || clean === "./index.html" || clean === ".") return false;
      return !exists(clean.replace(/^\.\//, ""));
    });
    expect(missing, `PRECACHE 中这些文件在磁盘不存在: ${missing.join(", ")}`).toEqual([]);
  });

  it("fetch 处理器不拦截 /api/：遇到 /api/ 直接 return 放行", () => {
    const sw = swText();
    // 去掉注释，避免注释里提到的 /api/ 让断言假通过
    const code = sw.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
    const fetchPos = code.search(/addEventListener\(\s*["']fetch["']/);
    expect(fetchPos, "sw.js 应有 fetch 监听").toBeGreaterThan(-1);
    const fetchBody = code.slice(fetchPos);
    const firstRespondWith = fetchBody.indexOf("respondWith");
    expect(firstRespondWith, "fetch 处理器应有 respondWith 调用").toBeGreaterThan(-1);
    // respondWith 之前的所有早退守卫
    const guardRegion = fetchBody.slice(0, firstRespondWith);

    let ok = false;
    // 形式 A：守卫里直接判断 /api/ 后 return
    if (/["'`]\/api\/["'`][\s\S]{0,200}?\breturn\b/.test(guardRegion)) ok = true;
    // 形式 B：守卫调用辅助函数（如 isApiRequest(url)），该函数体内判断 /api/ 并 return true
    if (!ok) {
      const called = new Set([...guardRegion.matchAll(/\b([A-Za-z_$][\w$]*)\s*\(/g)].map((m) => m[1]));
      for (const name of called) {
        const defRe = new RegExp(`(?:function\\s+${name}\\b|(?:const|let|var)\\s+${name}\\s*=)[\\s\\S]{0,800}?\\n\\}`);
        const def = defRe.exec(code);
        if (def && /["'`]\/api\/["'`]/.test(def[0]) && /\breturn\s+true\b/.test(def[0])) {
          ok = true;
          break;
        }
      }
    }
    expect(
      ok,
      "fetch 处理器应在 respondWith 之前对 /api/ 请求直接 return 放行（不缓存、不拦截）"
    ).toBe(true);
  });
});

describe("PWA 接入契约（index.html）", () => {
  const html = read("index.html");

  it("声明 manifest / apple-touch-icon / apple-mobile-web-app-capable", () => {
    expect(html, "缺少 <link rel=\"manifest\">").toMatch(/rel\s*=\s*["'][^"']*\bmanifest\b[^"']*["']/i);
    expect(html, "缺少 <link rel=\"apple-touch-icon\">").toMatch(
      /rel\s*=\s*["'][^"']*\bapple-touch-icon\b[^"']*["']/i
    );
    expect(html, "缺少 meta[name=\"apple-mobile-web-app-capable\"]").toMatch(
      /name\s*=\s*["']apple-mobile-web-app-capable["']/i
    );
  });

  it("注册 Service Worker，并带 #btn-install 与 maker.html 入口", () => {
    expect(html, "缺少 navigator.serviceWorker.register").toMatch(/navigator\.serviceWorker\.register/);
    expect(html, "缺少 id=\"btn-install\"").toMatch(/\bid\s*=\s*["']btn-install["']/);
    expect(html, "缺少指向 ./maker.html 的链接").toMatch(/href\s*=\s*["']\.\/maker\.html["']/);
  });

  it("包含 SW 更新提示 #sw-update 与 iOS 安装引导 #ios-install 及其脚本标记", () => {
    expect(html, "缺少 id=\"sw-update\"").toMatch(/\bid\s*=\s*["']sw-update["']/);
    expect(html, "缺少 id=\"ios-install\"").toMatch(/\bid\s*=\s*["']ios-install["']/);
    expect(html, "内联脚本应包含 SKIP_WAITING 消息").toMatch(/SKIP_WAITING/);
    expect(html, "内联脚本应监听 controllerchange").toMatch(/controllerchange/);
  });
});

describe("PWA v2 样式契约（styles.css）", () => {
  const css = read("styles.css");
  it("包含 .sw-update 与 .ios-install 样式", () => {
    expect(css, "styles.css 缺少 .sw-update").toMatch(/\.sw-update\b/);
    expect(css, "styles.css 缺少 .ios-install").toMatch(/\.ios-install\b/);
  });
});

describe("PWA 离线页与图标", () => {
  it("offline.html 存在且 lang=\"zh-CN\"", () => {
    const html = readRequired("offline.html", "离线回退页尚未产出");
    expect(html, "offline.html 应声明 lang=\"zh-CN\"").toMatch(/<html\b[^>]*\blang\s*=\s*["']zh-CN["']/i);
  });

  it("icons/ 三个 PNG 存在、魔数正确、IHDR 尺寸分别为 192 / 512 / 512", () => {
    const specs = [
      ["icons/icon-192.png", 192, 192],
      ["icons/icon-512.png", 512, 512],
      ["icons/maskable-512.png", 512, 512],
    ];
    const problems = [];
    for (const [rel, w, h] of specs) {
      const abs = path.join(repoRoot, rel);
      if (!fs.existsSync(abs)) {
        problems.push(`${rel} 不存在`);
        continue;
      }
      const buf = fs.readFileSync(abs);
      if (buf.length < 24) {
        problems.push(`${rel} 文件过短（${buf.length} 字节）`);
        continue;
      }
      const magic = buf.subarray(0, 8).toString("hex");
      if (magic !== "89504e470d0a1a0a") {
        problems.push(`${rel} PNG 魔数错误: ${magic}`);
        continue;
      }
      const bw = buf.readUInt32BE(16);
      const bh = buf.readUInt32BE(20);
      if (bw !== w || bh !== h) problems.push(`${rel} 尺寸应为 ${w}x${h}，实际 ${bw}x${bh}`);
    }
    expect(problems, problems.join("；")).toEqual([]);
  });
});

describe("辅助功能标签契约", () => {
  it("训练师引擎下拉框具有可访问名称 aria-label", () => {
    const src = read("gesture-learn.js");
    expect(src).toMatch(/<select[^>]*id="trainer-engine"[^>]*aria-label="[^"]+"/);
  });
});

describe("礼物制作器 maker.* 契约", () => {
  it("maker.html 存在且包含 theme 选择与 to / from / msg 输入", () => {
    const html = readRequired("maker.html", "礼物制作器页面尚未产出");
    expect(html, "maker.html 应包含 theme 相关表单/参数").toMatch(/theme/i);
    expect(html, "maker.html 应包含 to 输入").toMatch(/\b(?:name|id)\s*=\s*["'](?:to|gift-to|maker-to)["']/i);
    expect(html, "maker.html 应包含 from 输入").toMatch(/\b(?:name|id)\s*=\s*["'](?:from|gift-from|maker-from)["']/i);
    expect(html, "maker.html 应包含 msg 输入").toMatch(/\b(?:name|id)\s*=\s*["'](?:msg|message|gift-msg|maker-msg)["']/i);
  });

  it("maker.js 与 maker.css 存在", () => {
    expect(fs.existsSync(path.join(repoRoot, "maker.js")), "缺少 maker.js（礼物制作器脚本）").toBe(true);
    expect(fs.existsSync(path.join(repoRoot, "maker.css")), "缺少 maker.css（礼物制作器样式）").toBe(true);
  });
});

describe("main.js 主题与动态分辨率标记", () => {
  it("支持 ?theme= URL 参数解析与 quality.scale", () => {
    const mainJs = read("main.js");
    const themeOk =
      /\.get\(\s*["']theme["']\s*\)/.test(mainJs) ||
      (/URLSearchParams/.test(mainJs) && /["']theme["']/.test(mainJs));
    expect(themeOk, "main.js 应解析 ?theme= URL 参数（URLSearchParams + theme）").toBe(true);
    expect(mainJs, "main.js 应包含 quality.scale 动态分辨率缩放").toMatch(/quality\.scale\b/);
  });
});

describe("跨年心愿夜契约（newyear.js / 天灯 / 倒计时）", () => {
  const html = read("index.html");
  const cssNoComments = read("styles.css").replace(/\/\*[\s\S]*?\*\//g, "");
  const swText = () => read("sw.js");

  it("index.html 提供模式切换、倒计时 HUD 与心愿弹层，且心愿输入有字数上限", () => {
    expect(html).toContain('id="start-newyear"');
    expect(html).toContain('id="scene-mode-btn"');
    expect(html).toContain('id="nye-hud"');
    expect(html).toContain('id="wish-dialog"');
    expect(html).toContain('id="wish-text"');
    expect(html).toMatch(/id="wish-text"[^>]*maxlength="40"|maxlength="40"[^>]*id="wish-text"/);
    expect(html).toContain('id="wish-release"');
    expect(html).toContain('id="wish-share"');
  });

  it("newyear.js 存在，安全处理用户心愿文本并支持 URL 模式参数", () => {
    const ny = read("newyear.js");
    expect(ny.length).toBeGreaterThan(5000);
    expect(ny).toContain("export function initNewYear");
    expect(ny).toContain("export function isNewYearMode");
    expect(ny).toContain("textContent");
    // 心愿文本不得通过 innerHTML 注入 DOM
    expect(ny).not.toMatch(/innerHTML\s*=\s*[^;\n]*(?:cleanText|lastTypedWish|input\.value|item\.t)\b/);
  });

  it("newyear.js 已纳入 SW 预缓存与生产构建内联清单，心愿夜控件纳入净屏隐藏", () => {
    expect(swText()).toContain('"./newyear.js"');
    expect(swText()).toMatch(/const VERSION = "xmas-v(?:1[6-9]|[2-9]\d)"/);
    expect(cssNoComments).toContain(".nye-hud");
    expect(cssNoComments).toContain(".wish-dialog");
    expect(cssNoComments).toMatch(/#experience\.is-cinema[^{}]*\.nye-hud[^{}]*\{[^}]*visibility:[ ]+hidden/);
  });

  it("礼物制作器支持跨年心愿灯模式并生成 mode=newyear 链接", () => {
    const mh = read("maker.html");
    const mj = read("maker.js");
    expect(mh).toMatch(/name="mode"[^>]*value="newyear"|value="newyear"[^>]*name="mode"/);
    expect(mj).toContain('url.searchParams.set("mode", "newyear")');
  });
});
