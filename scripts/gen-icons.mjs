#!/usr/bin/env node
/**
 * 生成 PWA 图标（零第三方依赖）：
 *   深松绿 / 夜色渐变底 + 金色五角星 + 简化圣诞树轮廓 + 暖金径向光晕 + 少量挂饰与星点。
 *   - icons/icon-192.png      192×192（purpose: any）
 *   - icons/icon-512.png      512×512（purpose: any）
 *   - icons/maskable-512.png  512×512（purpose: maskable，图案缩进中心安全区）
 *
 * 用法：node scripts/gen-icons.mjs
 * PNG 编码全部手写：RGBA 像素缓冲 → IHDR / IDAT(zlib.deflateSync) / IEND + CRC32。
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(__dirname, "..", "icons");

/* ============================================================
   PNG 编码（RGBA8，无滤波，单 IDAT）
   ============================================================ */
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePNG(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  // 统一用 Up 滤波（当前行 - 上一行）：纵向渐变残差接近 0，体积比不滤波小一个量级
  for (let y = 0; y < height; y++) {
    const row = y * (stride + 1);
    raw[row] = y === 0 ? 0 : 2;
    const src = y * stride;
    if (y === 0) {
      rgba.copy(raw, row + 1, src, src + stride);
    } else {
      const prev = src - stride;
      for (let i = 0; i < stride; i++) raw[row + 1 + i] = (rgba[src + i] - rgba[prev + i]) & 0xff;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type: RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/* ============================================================
   绘制基础工具
   ============================================================ */
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const mix = (a, b, t) => a + (b - a) * t;
const smoothstep = (a, b, x) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

function inPolygon(px, py, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0];
    const yi = poly[i][1];
    const xj = poly[j][0];
    const yj = poly[j][1];
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const l2 = dx * dx + dy * dy || 1e-12;
  let t = ((px - ax) * dx + (py - ay) * dy) / l2;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function distToPolygonEdge(px, py, poly) {
  let d = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const dd = distToSegment(px, py, poly[j][0], poly[j][1], poly[i][0], poly[i][1]);
    if (dd < d) d = dd;
  }
  return d;
}

/* ============================================================
   图案定义（内容坐标系：0..1，原点左上，中心 (0.5, 0.5)）
   ============================================================ */
const CX = 0.5;
const STAR = { x: 0.5, y: 0.205, R: 0.102, r: 0.044 };

/** 金色五角星（尖角朝上） */
const STAR_POLY = (() => {
  const pts = [];
  for (let k = 0; k < 10; k++) {
    const radius = k % 2 === 0 ? STAR.R : STAR.r;
    const ang = -Math.PI / 2 + (k * Math.PI) / 5;
    pts.push([STAR.x + Math.cos(ang) * radius, STAR.y + Math.sin(ang) * radius]);
  }
  return pts;
})();

/** 三层三角形树冠（从上层到下层；绘制时倒序，让上层压在下层之上） */
const TIERS = [
  { apexY: 0.295, baseY: 0.505, halfW: 0.135, poly: [[CX, 0.295], [CX + 0.135, 0.505], [CX - 0.135, 0.505]] },
  { apexY: 0.405, baseY: 0.668, halfW: 0.2, poly: [[CX, 0.405], [CX + 0.2, 0.668], [CX - 0.2, 0.668]] },
  { apexY: 0.525, baseY: 0.848, halfW: 0.272, poly: [[CX, 0.525], [CX + 0.272, 0.848], [CX - 0.272, 0.848]] },
];

/** 挂饰：金 / 暖红 / 奶白交替，带柔光 */
const GOLD = [1.0, 0.84, 0.52];
const BERRY = [0.96, 0.44, 0.36];
const CREAM = [1.0, 0.93, 0.78];
const ORNAMENTS = [
  { x: 0.5, y: 0.452, r: 0.013, c: GOLD },
  { x: 0.428, y: 0.512, r: 0.011, c: BERRY },
  { x: 0.572, y: 0.515, r: 0.011, c: CREAM },
  { x: 0.5, y: 0.572, r: 0.012, c: GOLD },
  { x: 0.392, y: 0.598, r: 0.013, c: GOLD },
  { x: 0.608, y: 0.606, r: 0.012, c: BERRY },
  { x: 0.5, y: 0.672, r: 0.013, c: CREAM },
  { x: 0.352, y: 0.732, r: 0.012, c: BERRY },
  { x: 0.648, y: 0.742, r: 0.013, c: GOLD },
  { x: 0.5, y: 0.786, r: 0.014, c: GOLD },
  { x: 0.425, y: 0.818, r: 0.01, c: CREAM },
  { x: 0.578, y: 0.82, r: 0.01, c: BERRY },
];

/** 背景星点（内容坐标） */
const SPARKLES = [
  [0.155, 0.225, 0.0065],
  [0.835, 0.155, 0.0055],
  [0.885, 0.375, 0.0045],
  [0.115, 0.52, 0.005],
  [0.905, 0.66, 0.005],
  [0.095, 0.775, 0.0045],
  [0.225, 0.1, 0.0045],
  [0.775, 0.905, 0.0045],
];

/* ============================================================
   单采样点着色
   u, v：输出像素坐标（0..1）；scale：图案缩放（maskable 用 0.8 缩进安全区）
   ============================================================ */
function shade(u, v, scale) {
  // ① 夜色 / 深松绿纵向渐变
  let r = mix(0.010, 0.032, smoothstep(0.0, 1.0, v));
  let g = mix(0.043, 0.126, smoothstep(0.0, 1.0, v));
  let b = mix(0.032, 0.082, smoothstep(0.0, 1.0, v));

  // ② 内容坐标（maskable 时图案整体缩小并居中）
  const cu = 0.5 + (u - 0.5) / scale;
  const cv = 0.5 + (v - 0.5) / scale;

  // ③ 背景光晕：星与树在输出坐标里的位置
  const sy = 0.5 + (STAR.y - 0.5) * scale;
  const ds = Math.hypot(u - 0.5, v - sy);
  const starGlow = 0.3 * Math.exp(-(ds * ds) / (2 * (0.22 * scale + 0.09) ** 2));
  r += 1.0 * starGlow;
  g += 0.78 * starGlow;
  b += 0.42 * starGlow;

  const ty = 0.5 + (0.64 - 0.5) * scale;
  const dt = Math.hypot((u - 0.5) * 1.15, v - ty);
  const treeGlow = 0.17 * Math.exp(-(dt * dt) / (2 * (0.3 * scale) ** 2));
  r += 0.2 * treeGlow;
  g += 0.7 * treeGlow;
  b += 0.42 * treeGlow;

  // ④ 四周轻微暗角
  const dv = Math.hypot(u - 0.5, v - 0.5);
  const vig = 1 - 0.4 * smoothstep(0.42, 0.84, dv);
  r *= vig;
  g *= vig;
  b *= vig;

  // ⑤ 背景星点
  for (let i = 0; i < SPARKLES.length; i++) {
    const [px, py, pr] = SPARKLES[i];
    const dx = cu - px;
    const dy = cv - py;
    const lim = pr * 3.6;
    if (dx > -lim && dx < lim && dy > -lim && dy < lim) {
      const d2 = dx * dx + dy * dy;
      const a = Math.exp(-d2 / (2 * pr * pr)) * 0.55;
      r += 1.0 * a;
      g += 0.9 * a;
      b += 0.68 * a;
    }
  }

  // ⑥ 树干
  if (cu > CX - 0.035 && cu < CX + 0.035 && cv > 0.83 && cv < 0.912) {
    const t = clamp01((cv - 0.83) / 0.082);
    r = mix(0.3, 0.15, t);
    g = mix(0.18, 0.09, t);
    b = mix(0.1, 0.055, t);
  }

  // ⑦ 三层树冠：先下后上，金色描边 + 轻微立体受光
  for (let i = TIERS.length - 1; i >= 0; i--) {
    const tier = TIERS[i];
    const pad = 0.03;
    if (cu < CX - tier.halfW - pad || cu > CX + tier.halfW + pad) continue;
    if (cv < tier.apexY - pad || cv > tier.baseY + pad) continue;

    const inside = inPolygon(cu, cv, tier.poly);
    if (inside) {
      const t = clamp01((cv - tier.apexY) / (tier.baseY - tier.apexY));
      // 纵向渐变：树梢偏亮，树裙偏深
      r = mix(0.11, 0.032, t);
      g = mix(0.37, 0.155, t);
      b = mix(0.25, 0.1, t);
      // 左侧受星光提亮
      const side = clamp01(0.5 - ((cu - CX) / tier.halfW) * 0.5);
      const lift = 0.11 * side * (1 - t * 0.55);
      r += lift * 0.85;
      g += lift * 0.95;
      b += lift * 0.55;
    }

    // 枝层边缘的柔金描边（内外两侧都有一点微光）
    const d = distToPolygonEdge(cu, cv, tier.poly);
    if (d < 0.04) {
      const line = Math.exp(-(d * d) / (2 * 0.0075 * 0.0075));
      const edgeA = line * (inside ? 0.36 : 0.12);
      r = mix(r, 1.0, edgeA);
      g = mix(g, 0.85, edgeA);
      b = mix(b, 0.54, edgeA);
    }
  }

  // ⑧ 挂饰：柔光 + 小球明暗
  for (let i = 0; i < ORNAMENTS.length; i++) {
    const o = ORNAMENTS[i];
    const dx = cu - o.x;
    const dy = cv - o.y;
    const lim = o.r * 5.5;
    if (dx < -lim || dx > lim || dy < -lim || dy > lim) continue;
    const d2 = dx * dx + dy * dy;
    const halo = Math.exp(-d2 / (2 * (o.r * 1.9) ** 2)) * 0.42;
    r += o.c[0] * halo;
    g += o.c[1] * halo;
    b += o.c[2] * halo;
    if (d2 < o.r * o.r) {
      const t = clamp01(((dx + dy) / (2 * o.r)) * 0.5 + 0.5);
      r = mix(o.c[0], o.c[0] * 0.52, t);
      g = mix(o.c[1], o.c[1] * 0.52, t);
      b = mix(o.c[2], o.c[2] * 0.52, t);
    }
  }

  // ⑨ 顶部金色五角星：光晕 + 中心向边缘的暖金渐变
  {
    const dx = cu - STAR.x;
    const dy = cv - STAR.y;
    if (dx > -0.24 && dx < 0.24 && dy > -0.24 && dy < 0.24) {
      const d = distToPolygonEdge(cu, cv, STAR_POLY);
      const halo = Math.exp(-(d * d) / (2 * 0.048 * 0.048)) * 0.5;
      r += 1.0 * halo;
      g += 0.8 * halo;
      b += 0.42 * halo;
      if (inPolygon(cu, cv, STAR_POLY)) {
        const t = clamp01(Math.hypot(dx, dy) / STAR.R);
        r = mix(1.0, 0.95, t);
        g = mix(0.96, 0.73, t);
        b = mix(0.8, 0.34, t);
      }
    }
  }

  return [clamp01(r), clamp01(g), clamp01(b)];
}

/* ============================================================
   渲染（超采样抗锯齿）
   ============================================================ */
function render(size, scale) {
  const rgba = Buffer.alloc(size * size * 4);
  const SS = size >= 512 ? 2 : 3; // 512 用 2×2、192 用 3×3，边缘足够平滑且生成够快
  const inv = 1 / (SS * SS);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const u = (x + (sx + 0.5) / SS) / size;
          const v = (y + (sy + 0.5) / SS) / size;
          const c = shade(u, v, scale);
          r += c[0];
          g += c[1];
          b += c[2];
        }
      }
      const o = (y * size + x) * 4;
      rgba[o] = Math.round(clamp01(r * inv) * 255);
      rgba[o + 1] = Math.round(clamp01(g * inv) * 255);
      rgba[o + 2] = Math.round(clamp01(b * inv) * 255);
      rgba[o + 3] = 255;
    }
  }
  return rgba;
}

/* ============================================================
   输出 + 自检
   ============================================================ */
const TARGETS = [
  { file: "icon-192.png", size: 192, scale: 1 },
  { file: "icon-512.png", size: 512, scale: 1 },
  // maskable：图案缩到 80%，最大外接半径 ≈ 0.35（< 0.4 的安全圆半径）
  { file: "maskable-512.png", size: 512, scale: 0.8 },
];

function verifyPNG(buf, expectSize) {
  const SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < SIG.length; i++) {
    if (buf[i] !== SIG[i]) throw new Error("PNG 魔数不正确");
  }
  if (buf.toString("ascii", 12, 16) !== "IHDR") throw new Error("缺少 IHDR");
  const w = buf.readUInt32BE(16);
  const h = buf.readUInt32BE(20);
  if (w !== expectSize || h !== expectSize) throw new Error(`尺寸不符：${w}x${h}`);
  if (buf[24] !== 8 || buf[25] !== 6) throw new Error("不是 RGBA8 PNG");
  if (buf.toString("ascii", buf.length - 8, buf.length - 4) !== "IEND") throw new Error("缺少 IEND");
  return { w, h };
}

fs.mkdirSync(OUT_DIR, { recursive: true });
for (const target of TARGETS) {
  const pixels = render(target.size, target.scale);
  const png = encodePNG(target.size, target.size, pixels);
  const outPath = path.join(OUT_DIR, target.file);
  fs.writeFileSync(outPath, png);
  const check = verifyPNG(fs.readFileSync(outPath), target.size);
  console.log(
    `[ok] icons/${target.file}  ${check.w}x${check.h}  ${(png.length / 1024).toFixed(1)} KB`
  );
}
