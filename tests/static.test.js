// 静态资产与页面契约测试：直接读取仓库文件，不启动浏览器、不依赖端口。
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(repoRoot, rel), "utf8");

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
  });

  it("favicon.svg 与 robots.txt 存在", () => {
    expect(fs.existsSync(path.join(repoRoot, "favicon.svg")), "缺少 favicon.svg").toBe(true);
    expect(fs.existsSync(path.join(repoRoot, "robots.txt")), "缺少 robots.txt").toBe(true);
  });
});
