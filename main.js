// ============================================================
// main.js — Three.js 螺旋发光粒子圣诞树
// 纯发光点粒子 + 自定义 shader（位置插值在 GPU 完成，极致丝滑）
// ============================================================
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { gesture, photos, bus, nextPhotoId } from "./store.js";

console.log("✅ main.js loaded (螺旋发光粒子版)");

export let scene, camera, renderer, controls;
/** 画质运行态，供调试面板与外部读取（只读用途） */
export { quality };

let booted = false;
let treeRoot;
let treePoints, treeUniforms;
let ringGroup;
let heartGroup, heartLight, heartGlow, heartAura, heartFlare;
let photoObjects = [];

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const rand = (a, b) => a + Math.random() * (b - a);

/* ---- 性能打点：仅 ?perf=1 时记录，平时完全不执行 ---- */
const PERF_ON = typeof location !== "undefined" && /[?&]perf=1\b/.test(location.search);
/* ---- 无障碍：系统要求减少动态效果时，关闭待机漂移 / 风摆 / 加速揭示 ---- */
const REDUCED_MOTION = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
function perfMark(name, t0) {
  if (!PERF_ON) return;
  const now = performance.now();
  (window.__perf || (window.__perf = [])).push({ name, at: +now.toFixed(0), ms: +(now - t0).toFixed(1) });
}

/* ============================================================
   一、程序化贴图
   ============================================================ */
function radialTexture(inner = "rgba(255,255,255,0.95)", mid = "rgba(180,220,255,0.35)", outer = "rgba(120,180,255,0)") {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const ctx = c.getContext("2d");
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, inner);
  g.addColorStop(0.3, mid);
  g.addColorStop(1, outer);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/* ---- 柔环贴图：径向柔和的环形光带（地面光环用） ---- */
function ringGlowTexture() {
  if (texCache.has("ringglow")) return texCache.get("ringglow");
  const c = document.createElement("canvas"); c.width = c.height = 256;
  const ctx = c.getContext("2d");
  const g = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
  g.addColorStop(0.0, "rgba(255,255,255,0)");
  g.addColorStop(0.58, "rgba(255,255,255,0)");
  g.addColorStop(0.74, "rgba(255,244,224,0.30)");
  g.addColorStop(0.80, "rgba(255,250,236,0.85)");
  g.addColorStop(0.86, "rgba(255,238,210,0.28)");
  g.addColorStop(0.94, "rgba(255,230,190,0.06)");
  g.addColorStop(1.0, "rgba(255,230,190,0)");
  ctx.fillStyle = g; ctx.fillRect(0, 0, 256, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  texCache.set("ringglow", t);
  return t;
}

/* ---- 十字星芒贴图：树顶星的镜头光斑（柔光核心 + 一长一短两条亮线 + 45° 细芒） ---- */
function starFlareTexture() {
  if (texCache.has("starflare")) return texCache.get("starflare");
  const c = document.createElement("canvas"); c.width = c.height = 256;
  const ctx = c.getContext("2d");
  const cx = 128, cy = 128;
  const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, 128);
  g.addColorStop(0, "rgba(255,255,255,0.95)");
  g.addColorStop(0.12, "rgba(255,244,220,0.55)");
  g.addColorStop(0.34, "rgba(255,230,190,0.16)");
  g.addColorStop(1, "rgba(255,220,170,0)");
  ctx.fillStyle = g; ctx.fillRect(0, 0, 256, 256);
  ctx.globalCompositeOperation = "lighter";
  // 只沿渐变轴画「两端收尖的梭形」光芒：亮度与宽度一起向尖端收掉，末端停在画幅之内，
  // 不再出现等亮竖条画到纹理边缘硬切的那根「激光天线」。
  const ray = (len, w, alpha, rot) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rot);
    const lg = ctx.createLinearGradient(-len, 0, len, 0);
    lg.addColorStop(0, "rgba(255,240,214,0)");
    lg.addColorStop(0.35, "rgba(255,246,228," + (alpha * 0.55).toFixed(3) + ")");
    lg.addColorStop(0.5, "rgba(255,250,236," + alpha + ")");
    lg.addColorStop(0.65, "rgba(255,246,228," + (alpha * 0.55).toFixed(3) + ")");
    lg.addColorStop(1, "rgba(255,240,214,0)");
    ctx.fillStyle = lg;
    ctx.beginPath();
    ctx.moveTo(-len, 0);
    ctx.quadraticCurveTo(0, -w, len, 0);
    ctx.quadraticCurveTo(0, w, -len, 0);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  };
  ray(112, 3.4, 0.88, 0);                 // 横向主芒：保留标志性水平星光
  ray(54, 2.6, 0.52, Math.PI / 2);        // 竖向主芒：收短到五角星顶角之内，不再伸出「白色天线」
  ray(60, 7.5, 0.24, 0);                  // 横向柔雾
  ray(42, 5.5, 0.13, Math.PI / 2);        // 竖向柔雾：同步缩短，避免顶部细光柱外露
  ray(40, 2.2, 0.34, Math.PI / 4);        // 45° 对称细芒
  ray(40, 2.2, 0.34, -Math.PI / 4);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  texCache.set("starflare", t);
  return t;
}

/* ------------------------------------------------------------
   相框贴图
   ------------------------------------------------------------
   原来相框固定 512×640、照片区固定 452×500（宽高比 0.904），所有照片一律
   居中裁切。实测这批照片里：
     - 9:16 竖图（0.56）会被砍掉约 40% 的高度 —— 头顶直接没了
     - 3:4 横图（1.33）两侧被砍 —— 合影里两个人会被切掉一边
   现在相框的**照片区**宽高比跟随原图（钳制在 0.62~1.0 之间），
   整体相框宽度固定、高度自适应：树上的相框高低略有错落，
   这比统一裁切更能保住每张照片的构图。
   ------------------------------------------------------------ */
const FRAME_W = 512;              // 相框贴图宽度（像素）
const FRAME_PAD = 30;             // 相框边距
const FRAME_CAP_H = 62;           // 标题条高度
const FRAME_BOTTOM_PAD = 32;      // 标题条下方留白
const FRAME_PHOTO_W = FRAME_W - FRAME_PAD * 2;   // 452
const ASPECT_MIN = 0.62, ASPECT_MAX = 1.0;       // 照片区允许的宽高比范围

/** 相框贴图高度：照片区高度 + 边距 + 标题条 */
function frameHeightFor(aspect) {
  return Math.round(FRAME_PAD + FRAME_PHOTO_W / aspect + 16 + FRAME_CAP_H + FRAME_BOTTOM_PAD);
}

/** 根据原图宽高比决定照片区宽高比（钳制到允许范围） */
function clampAspect(a) {
  if (!(a > 0)) return 0.8;
  return Math.min(ASPECT_MAX, Math.max(ASPECT_MIN, a));
}

/**
 * 相框对象：自带一张 canvas 贴图，尺寸与内容都可以事后调整。
 *
 * 关键点是相框的**照片区宽高比要跟随原图**（钳制在 0.62~1.0）。原来固定 0.904
 * 并一律居中裁切，实测这批照片里 9:16 竖图会被砍掉约 40% 高度（头顶没了），
 * 3:4 横图两侧被砍（合影里一边的人被切掉）。现在相框宽度固定、高度自适应，
 * 树上相框高低略有错落，但每张照片的构图都保住了。
 */
function makeFrame(initialAspect = 0.8) {
  const c = document.createElement("canvas");
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  // 斜着看的相框全靠各向异性过滤保持清晰：默认 4 在侧角会发糊，取设备上限（封顶 8）
  let aniso = 4;
  try {
    const m = renderer && renderer.capabilities ? renderer.capabilities.getMaxAnisotropy() : 4;
    if (m > 0) aniso = Math.min(8, m);
  } catch (e) { /* 忽略：退回 4 */ }
  tex.anisotropy = aniso;

  let aspect = clampAspect(initialAspect);
  let natural = aspect;   // 原图真实宽高比（未钳制），大图查看器按它显示，不裁切
  let caption = "";
  let failed = false;     // 图片读不出来时相框里显示「无法读取」而不是占位图案
  let drawn = null;
  let H = 0, photoH = 0;

  const layout = () => {
    H = frameHeightFor(aspect);
    photoH = Math.round(FRAME_PHOTO_W / aspect);
    // 改 canvas 尺寸会清空内容，所以 layout 之后必须紧跟一次 draw
    c.width = FRAME_W; c.height = H;
  };

  const draw = () => {
    const ctx = c.getContext("2d");
    const capY = FRAME_PAD + photoH + 16;
    ctx.clearRect(0, 0, FRAME_W, H);

    // 画框：象牙 → 香槟的柔和渐变，边角收圆。原来是三段高对比金渐变 + 3px 深色描边，
    // 在暗背景上像一块块贴上去的金属牌；现在压平对比，只留两道细线做精致感。
    const g = ctx.createLinearGradient(0, 0, FRAME_W * 0.6, H);
    g.addColorStop(0, "#faf4e7"); g.addColorStop(0.55, "#eadcbf"); g.addColorStop(1, "#c9ae83");
    ctx.fillStyle = g; roundRect(ctx, 3, 3, FRAME_W - 6, H - 6, 12); ctx.fill();
    // 倒角：左上迎光一条亮线、右下背光一条暗线，相框立刻有了厚度
    ctx.save();
    roundRect(ctx, 6, 6, FRAME_W - 12, H - 12, 10); ctx.clip();
    const bev = ctx.createLinearGradient(0, 0, FRAME_W, H);
    bev.addColorStop(0, "rgba(255,253,246,0.92)");
    bev.addColorStop(0.42, "rgba(255,253,246,0)");
    bev.addColorStop(0.58, "rgba(56,34,10,0)");
    bev.addColorStop(1, "rgba(56,34,10,0.55)");
    ctx.strokeStyle = bev; ctx.lineWidth = 6;
    roundRect(ctx, 5, 5, FRAME_W - 10, H - 10, 11); ctx.stroke();
    ctx.restore();
    // 外沿压一圈深色细边：树身很亮，象牙色相框没有描边会融进光里，照片显得发虚
    ctx.strokeStyle = "rgba(46,28,8,0.68)"; ctx.lineWidth = 6;
    roundRect(ctx, 3, 3, FRAME_W - 6, H - 6, 12); ctx.stroke();
    ctx.strokeStyle = "rgba(255,251,240,0.72)"; ctx.lineWidth = 2;
    roundRect(ctx, 8, 8, FRAME_W - 16, H - 16, 9); ctx.stroke();
    ctx.strokeStyle = "rgba(96,68,30,0.32)"; ctx.lineWidth = 1.5;
    roundRect(ctx, 13, 13, FRAME_W - 26, H - 26, 6); ctx.stroke();

    // 照片区
    ctx.fillStyle = "#0b1610"; roundRect(ctx, FRAME_PAD, FRAME_PAD, FRAME_PHOTO_W, photoH, 4); ctx.fill();
    if (drawn) {
      ctx.save(); roundRect(ctx, FRAME_PAD, FRAME_PAD, FRAME_PHOTO_W, photoH, 4); ctx.clip();
      if ("imageSmoothingQuality" in ctx) ctx.imageSmoothingQuality = "high";
      // 照片本身也做一次轻调色：对比 +5%、饱和 -8%，和场景的电影感对齐，不抢挂饰的颜色
      try { ctx.filter = "contrast(1.05) saturate(0.92)"; } catch (e) { /* 忽略 */ }
      drawCover(ctx, drawn, FRAME_PAD, FRAME_PAD, FRAME_PHOTO_W, photoH);
      try { ctx.filter = "none"; } catch (e) { /* 忽略 */ }
      // 玻璃斜光：从左上斜下来的一条柔光带，让相片像压在玻璃下面
      const gl = ctx.createLinearGradient(FRAME_PAD, FRAME_PAD, FRAME_PAD + FRAME_PHOTO_W * 0.85, FRAME_PAD + photoH);
      gl.addColorStop(0, "rgba(255,255,255,0.15)");
      gl.addColorStop(0.3, "rgba(255,255,255,0.05)");
      gl.addColorStop(0.33, "rgba(255,255,255,0)");
      gl.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = gl; ctx.fillRect(FRAME_PAD, FRAME_PAD, FRAME_PHOTO_W, photoH);
      ctx.restore();
    } else if (failed) {
      ctx.fillStyle = "rgba(255,225,170,0.5)";
      ctx.font = '500 30px "Songti SC","SimSun",serif';
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText("照片无法读取", FRAME_W / 2, FRAME_PAD + photoH / 2 - 10);
      ctx.font = '400 22px "Songti SC","SimSun",serif';
      ctx.fillStyle = "rgba(255,225,170,0.28)";
      ctx.fillText("IMAGE UNAVAILABLE", FRAME_W / 2, FRAME_PAD + photoH / 2 + 28);
    } else {
      // 加载中占位：暖色暗底 + 一颗小金星，避免照片还在解码时树上出现一块纯黑方框
      const cx = FRAME_W / 2, cy = FRAME_PAD + photoH / 2;
      const pg = ctx.createRadialGradient(cx, cy, 8, cx, cy, Math.max(FRAME_PHOTO_W, photoH) * 0.72);
      pg.addColorStop(0, "#3b2d1a"); pg.addColorStop(0.58, "#1d1811"); pg.addColorStop(1, "#0e0d0b");
      ctx.fillStyle = pg; ctx.fillRect(FRAME_PAD, FRAME_PAD, FRAME_PHOTO_W, photoH);
      ctx.strokeStyle = "rgba(255,226,170,0.20)"; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(cx, cy, 42, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const ang = (Math.PI / 4) * i - Math.PI / 2;
        const rad = i % 2 === 0 ? 24 : 5.5;
        const px = cx + Math.cos(ang) * rad, py = cy + Math.sin(ang) * rad;
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fillStyle = "rgba(255,226,170,0.58)";
      ctx.fill();
    }
    // 照片内沿的一圈压暗，让相片「嵌」进画框而不是贴在上面
    ctx.save();
    roundRect(ctx, FRAME_PAD, FRAME_PAD, FRAME_PHOTO_W, photoH, 4); ctx.clip();
    ctx.strokeStyle = "rgba(20,12,4,0.56)"; ctx.lineWidth = 6;
    roundRect(ctx, FRAME_PAD, FRAME_PAD, FRAME_PHOTO_W, photoH, 4); ctx.stroke();
    ctx.restore();

    // 标题直接印在相框上（原来是一条深色底条 + 白字，像模板）
    ctx.fillStyle = "#3c2a11";
    ctx.font = '500 25px "Songti SC","SimSun",serif';
    if ("letterSpacing" in ctx) ctx.letterSpacing = "2px";
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    let text = String(caption || "圣诞回忆");
    if (text.length > 12) text = text.slice(0, 11) + "…";
    ctx.fillText(text, FRAME_W / 2, capY + FRAME_CAP_H / 2 + 1);
    if ("letterSpacing" in ctx) ctx.letterSpacing = "0px";
    tex.needsUpdate = true;
  };

  layout(); draw();

  return {
    tex, canvas: c,
    get aspect() { return aspect; },
    /** 原图真实宽高比（树上相框会钳制，大图查看器不钳制） */
    get naturalAspect() { return natural; },
    /** 相框贴图的高宽比（决定 3D 平面的高矮） */
    get frameAspect() { return H / FRAME_W; },
    setCaption(text) { caption = text; draw(); },
    /** 图片加载失败：相框里明确写出「无法读取」 */
    setError() { failed = true; draw(); },
    /**
     * 换上真实照片；aspect 变化时会重排相框并通知外部调整 3D 尺寸。
     * 位图的所有权从调用方转到相框：改标题会整张重画，位图必须一直活着，
     * 所以调用方不要再 close（否则第二次 drawImage 会抛 detached）。
     */
    setPhoto(bitmap, a) {
      if (drawn && drawn !== bitmap) drawn.close?.();
      drawn = bitmap;
      if (a > 0) natural = a;
      const next = clampAspect(a);
      const changed = Math.abs(next - aspect) > 0.02;
      if (changed) {
        aspect = next;
        // three r160 首次上传时用 texStorage2D 分配不可变显存，之后再改 canvas
        // 尺寸只会走 texSubImage2D —— 新尺寸比旧的大就直接上传失败，贴图悄悄
        // 停在旧内容（也就是占位图案）。必须先 dispose 掉旧显存，让下次
        // needsUpdate 重新分配。
        tex.dispose();
        layout();
      }
      draw();
      return changed;
    },
    dispose() {
      drawn?.close?.();
      drawn = null;
      tex.dispose();
    },
  };
}

/**
 * 读取图片并解成不超过 targetW 宽的位图，返回 { bitmap, aspect }。
 *
 * 用 createImageBitmap 一步完成「解码 + 缩放」：2592×4608 的原图完整解码是
 * 47 MB RGBA，24 张并行加载会把内存顶得很高；这里原图位图从不落地，
 * 只解出相框真正需要的尺寸。跨域图片取不到 blob 时退回 <img>。
 */
async function loadPhoto(src, targetW) {
  try {
    const res = await fetch(src);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const blob = await res.blob();
    // 只解一张目标宽度的位图：resizeWidth 按原比例缩放，宽高比直接由它得到。
    // （之前还多解一张 64px 探针图拿宽高比，24 张照片就是多 24 次解码，纯浪费。）
    const bitmap = await createImageBitmap(blob, { resizeWidth: targetW, resizeQuality: "high" });
    return { bitmap, aspect: bitmap.width / bitmap.height };
  } catch (e) {
    // 退回 <img>：跨域链接 / 不支持 createImageBitmap 的环境
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.crossOrigin = "anonymous";
      el.onload = () => resolve(el);
      el.onerror = () => reject(e);
      el.src = src;
    });
    return { bitmap: img, aspect: img.width / img.height };
  }
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath(); ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function drawCover(ctx, img, x, y, w, h) {
  const ir = img.width / img.height, br = w / h;
  let sw, sh, sx, sy;
  if (ir > br) { sh = img.height; sw = sh * br; sx = (img.width - sw) / 2; sy = 0; }
  else { sw = img.width; sh = sw / br; sx = 0; sy = (img.height - sh) / 2; }
  ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
}

/* ============================================================
   二、树的形态：螺旋丝带 + 层叠环
   ============================================================ */
const TREE_H = 9.6;
const TREE_BOTTOM = -4.8;
const TREE_R = 4.5;

function coneRadius(t) { return TREE_R * Math.pow(1 - t, 0.86); }
function treePoint(t, angle, jitter = 0) {
  const r = coneRadius(t) + jitter;
  return { x: Math.cos(angle) * r, y: TREE_BOTTOM + t * TREE_H, z: Math.sin(angle) * r };
}
function scatterPoint() {
  const u = Math.random(), v = Math.random();
  const theta = u * Math.PI * 2, phi = Math.acos(2 * v - 1);
  const r = rand(5.5, 12);
  return {
    x: Math.sin(phi) * Math.cos(theta) * r,
    y: Math.cos(phi) * r * 0.7 + rand(-1, 1),
    z: Math.sin(phi) * Math.sin(theta) * r,
  };
}

/* ------------------------------------------------------------
   发光丝带：树的主结构
   原来是 2.8 万个点堆出一个锥形，远看是一团发光的噪点，没有造型。
   现在用真正的 3D 螺旋带（4 条主带 + 2 条细带）绕出树形：带子贴着锥面走，
   自带纵向渐变、中轴亮线与沿带流动的微光；粒子退居为丝带上的闪粉。
   ------------------------------------------------------------ */
const RIBBON_TURNS = 4.5;
const RIBBON_PHASES = [0, Math.PI * 0.5, Math.PI, Math.PI * 1.5];
const RIBBON_DEFS = [
  ...RIBBON_PHASES.map((phase) => ({ phase, turns: RIBBON_TURNS, width: 0.5, energy: 1.0 })),
  { phase: 0.9, turns: 7.4, width: 0.2, energy: 0.5 },
  { phase: 3.9, turns: 7.4, width: 0.2, energy: 0.5 },
];
let ribbonUniforms = null;

const RIBBON_VERT = `
  attribute float aEnergy;
  varying vec2 vUv;
  varying float vEnergy;
  void main() {
    vUv = uv;
    vEnergy = aEnergy;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const RIBBON_FRAG = `
  precision mediump float;
  uniform float uTime;
  uniform float uFade;
  uniform float uSpread;
  uniform float uEnergy;
  uniform float uSweep;
  uniform vec3 uC0, uC1, uC2, uC3, uC4;
  varying vec2 vUv;
  varying float vEnergy;
  void main() {
    float t = vUv.y;
    vec3 c;
    if (t < 0.28) c = mix(uC0, uC1, smoothstep(0.0, 0.28, t));
    else if (t < 0.55) c = mix(uC1, uC2, smoothstep(0.28, 0.55, t));
    else if (t < 0.82) c = mix(uC2, uC3, smoothstep(0.55, 0.82, t));
    else c = mix(uC3, uC4, smoothstep(0.82, 1.0, t));

    float u = clamp(vUv.x, 0.0, 1.0);
    float across = pow(sin(3.14159265 * u), 1.8);          // 两侧柔化
    float core = smoothstep(0.18, 0.0, abs(u - 0.5));      // 中轴亮线
    float flow = 0.80 + 0.20 * sin(t * 46.0 - uTime * 1.7); // 沿带流动的微光
    float a = (across * 0.42 + core * 0.48) * flow * vEnergy * uEnergy * uFade;
    // 点灯波：uSweep 以下的带子才亮（uSweep >= 1.2 时整条亮）
    a *= 1.0 - smoothstep(uSweep - 0.12, uSweep, t);
    a *= 1.0 - smoothstep(0.05, 0.5, uSpread);             // 手势散开时丝带隐去
    a *= smoothstep(0.0, 0.10, t) * smoothstep(1.0, 0.90, t);   // 首尾收口：带子两端不再硬切
    gl_FragColor = vec4(c * (0.55 + 0.75 * core), a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/**
 * 程序化环境贴图（PMREM）。
 * 金属挂饰没有环境可反射就是一团黑；这里用一个渐变天球 + 几块高亮灯板
 * 现场烘一张环境图，金属球上才有高光和冷暖层次（对应参考项目里的 HDRI）。
 */
function buildEnvironment() {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();

  const g = new THREE.SphereGeometry(40, 32, 16);
  const pos = g.attributes.position;
  const col = new Float32Array(pos.count * 3);
  const cBottom = new THREE.Color(0x07110d), cMid = new THREE.Color(0x3a2a18), cTop = new THREE.Color(0xffd9a0);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i) / 40;            // -1..1
    if (y < 0) c.copy(cMid).lerp(cBottom, clamp(-y));
    else c.copy(cMid).lerp(cTop, clamp(y));
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  envScene.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));

  // 几块高亮灯板：金属球要有东西可反射，高光才会亮
  const spot = (x, y, z, r, hex, k) => {
    const m = new THREE.Mesh(
      new THREE.SphereGeometry(r, 12, 8),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(hex).multiplyScalar(k) })
    );
    m.position.set(x, y, z);
    envScene.add(m);
  };
  spot(0, 26, 6, 7, 0xfff0d0, 3.2);
  spot(-20, 8, 14, 6, 0xbfe0ff, 1.6);
  spot(18, 4, 12, 5, 0xffb070, 1.8);
  spot(0, -12, 10, 8, 0x2a1a0e, 0.6);
  // 地平线暖带：一圈低角度灯板，让金属球侧面有连续的暖反射而不是孤立光斑
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2 + 0.4;
    spot(Math.cos(a) * 27, 2 + (i % 3), Math.sin(a) * 27, 4.4, i % 2 ? 0xffb878 : 0xffd9a8, 1.15);
  }
  // 高空冷光：给挂饰顶部一层月色轮廓
  spot(-6, 34, -8, 9, 0x9fc4ff, 1.5);
  spot(12, 30, 14, 6, 0x7fa8e0, 1.1);

  const rt = pmrem.fromScene(envScene, 0.03);
  scene.environment = rt.texture;
  pmrem.dispose();
  g.dispose();
}

/* ------------------------------------------------------------
   真实光源：环境贴图只解决「反射什么」，不解决「从哪边被照亮」。
   挂饰、礼物盒、树干都是 PBR 材质，只靠树顶一盏点光会显得平；
   这里补三盏方向/半球光 —— 冷月光做轮廓、暖侧光做体积、半球光托底。
   （雪地与雪人是烘焙顶点色 + 自定义着色器，不吃实时阴影，所以不开阴影贴图：
     没有受影面，开阴影只会白多一趟阴影渲染。）
   ------------------------------------------------------------ */
let hemiLight = null, moonLight = null, warmLight = null;
function buildLights() {
  hemiLight = new THREE.HemisphereLight(0x33485f, 0x0d1c28, 0.42);
  scene.add(hemiLight);
  moonLight = new THREE.DirectionalLight(0xfff0d2, 1.15);
  moonLight.position.set(-15, 23, 9);
  moonLight.target.position.set(0, 4, 0);
  scene.add(moonLight, moonLight.target);
  warmLight = new THREE.DirectionalLight(0xff9a4a, 0.5);
  warmLight.position.set(13, 2.5, 15);
  warmLight.target.position.set(0, 3.5, 0);
  scene.add(warmLight, warmLight.target);
  paintLights(theme());
}
function paintLights(T) {
  if (!T || !T.sky) return;
  if (hemiLight) {
    hemiLight.color.setHex(T.sky.haze);
    hemiLight.groundColor.setHex(T.sky.ground);
  }
  if (moonLight) moonLight.color.setHex(T.sky.moon);
  if (warmLight) warmLight.color.setHex(T.sky.glow);
}

/* ------------------------------------------------------------
   3D 挂饰：金属球 + 礼物盒（InstancedMesh）
   参考 GitHub 同类头部项目（500★ / 160★ / 80★），这个品类的「标准答案」
   是真实受光的立体挂饰，而不是抽象光带。这里用叶序（黄金角）把 120 颗
   金属球与 26 个礼物盒铺在锥面上，配合环境贴图与 bloom 出高光。
   ------------------------------------------------------------ */
let ornaments = null;

/** 把多个几何体拼成一个（各自先摆好位置），少一个 draw call 也少一套变换 */
function mergeGeos(list) {
  const parts = list.map((g) => (g.index ? g.toNonIndexed() : g));
  let count = 0;
  for (const g of parts) count += g.attributes.position.count;
  const pos = new Float32Array(count * 3), nor = new Float32Array(count * 3), uv = new Float32Array(count * 2);
  let o = 0;
  for (const g of parts) {
    pos.set(g.attributes.position.array, o * 3);
    if (g.attributes.normal) nor.set(g.attributes.normal.array, o * 3);
    if (g.attributes.uv) uv.set(g.attributes.uv.array, o * 2);
    o += g.attributes.position.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  out.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
  out.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  return out;
}

/* ---------- 程序化贴图（按主题缓存） ---------- */
const texCache = new Map();
const hexOf = (c) => "#" + new THREE.Color(c).getHexString();

/** 拐杖糖斜条纹 */
function caneTexture(T) {
  const k = "cane:" + T.key;
  if (texCache.has(k)) return texCache.get(k);
  const c = document.createElement("canvas"); c.width = 128; c.height = 128;
  const ctx = c.getContext("2d");
  ctx.fillStyle = hexOf(T.cane[1]); ctx.fillRect(0, 0, 128, 128);
  ctx.fillStyle = hexOf(T.cane[0]);
  for (let i = -256; i < 256; i += 36) {
    ctx.beginPath();
    ctx.moveTo(i, 0); ctx.lineTo(i + 18, 0); ctx.lineTo(i + 18 + 128, 128); ctx.lineTo(i + 128, 128);
    ctx.closePath(); ctx.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(2, 1);
  texCache.set(k, t);
  return t;
}

/** 彩绘球花纹：底色 + 金腰带 + 圆点 + 雪花纹 */
function baublePatternTexture(T) {
  const k = "pattern:" + T.key;
  if (texCache.has(k)) return texCache.get(k);
  const c = document.createElement("canvas"); c.width = 512; c.height = 256;
  const ctx = c.getContext("2d");
  ctx.fillStyle = hexOf(T.pattern[0]); ctx.fillRect(0, 0, 512, 256);
  ctx.fillStyle = hexOf(T.pattern[1]);
  ctx.fillRect(0, 108, 512, 22);          // 腰带
  ctx.fillRect(0, 190, 512, 6);           // 细线
  for (let i = 0; i < 16; i++) {           // 圆点
    ctx.beginPath(); ctx.arc(16 + i * 32, 152, 6.5, 0, 6.2832); ctx.fill();
  }
  for (let i = 0; i < 8; i++) {            // 雪花（三条交叉细线）
    const cx = 32 + i * 64, cy = 56;
    ctx.strokeStyle = hexOf(T.pattern[1]); ctx.lineWidth = 2.5; ctx.lineCap = "round";
    for (let j = 0; j < 3; j++) {
      const a = (j / 3) * Math.PI;
      ctx.beginPath();
      ctx.moveTo(cx - Math.cos(a) * 11, cy - Math.sin(a) * 11);
      ctx.lineTo(cx + Math.cos(a) * 11, cy + Math.sin(a) * 11);
      ctx.stroke();
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  texCache.set(k, t);
  return t;
}

/** 包装纸底纹：白底 + 暗纹（由实例色染色） */
function wrappingTexture() {
  if (texCache.has("wrap")) return texCache.get("wrap");
  const c = document.createElement("canvas"); c.width = 128; c.height = 128;
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, 128, 128);
  ctx.fillStyle = "rgba(0,0,0,0.17)";
  for (let i = -128; i < 256; i += 32) {
    ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i + 12, 0); ctx.lineTo(i + 12 + 128, 128); ctx.lineTo(i + 128, 128); ctx.closePath(); ctx.fill();
  }
  ctx.fillStyle = "rgba(255,255,255,0.55)";
  for (let y = 0; y < 128; y += 32) for (let x = 0; x < 128; x += 32) {
    ctx.beginPath(); ctx.arc(x + 16, y + 16, 2.6, 0, 6.2832); ctx.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(2, 2);
  texCache.set("wrap", t);
  return t;
}

/** 闪粉颗粒噪点（凹凸贴图用） */
function glitterTexture() {
  if (texCache.has("glitter")) return texCache.get("glitter");
  const c = document.createElement("canvas"); c.width = 64; c.height = 64;
  const ctx = c.getContext("2d");
  const img = ctx.createImageData(64, 64);
  for (let i = 0; i < 64 * 64; i++) {
    const v = Math.random() < 0.5 ? 30 : 225;
    img.data[i * 4] = v; img.data[i * 4 + 1] = v; img.data[i * 4 + 2] = v; img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(6, 4);
  texCache.set("glitter", t);
  return t;
}

/* ---------- 挂饰几何 ---------- */
/** 挂球：Lathe 旋转体（圆球 / 洋葱水滴），顶部收颈以便接帽扣 */
function makeBaubleGeo(kind) {
  const pts = [];
  if (kind === "onion") {
    const N = 12;
    for (let i = 0; i <= N; i++) {
      const a = -Math.PI / 2 + (i / N) * Math.PI * 0.6;
      pts.push(new THREE.Vector2(Math.max(0.001, Math.cos(a) * 0.98), Math.sin(a) * 0.98));
    }
    pts.push(new THREE.Vector2(0.34, 0.74));
    pts.push(new THREE.Vector2(0.16, 0.97));
    pts.push(new THREE.Vector2(0.14, 1.04));
    pts.push(new THREE.Vector2(0.001, 1.04));
  } else {
    const N = 14;
    for (let i = 0; i <= N; i++) {
      const a = -Math.PI / 2 + (i / N) * Math.PI * 0.84;
      pts.push(new THREE.Vector2(Math.max(0.001, Math.cos(a) * 0.96), Math.sin(a) * 0.96));
    }
    pts.push(new THREE.Vector2(0.19, 0.94));
    pts.push(new THREE.Vector2(0.14, 1.04));
    pts.push(new THREE.Vector2(0.001, 1.04));
  }
  return new THREE.LatheGeometry(pts, 28);
}

/** 金属帽扣：带收口的皇冠帽 + 挂环 */
function makeCapGeo() {
  const pts = [
    new THREE.Vector2(0.001, 0.97), new THREE.Vector2(0.24, 0.97),
    new THREE.Vector2(0.255, 1.02), new THREE.Vector2(0.19, 1.06),
    new THREE.Vector2(0.19, 1.19), new THREE.Vector2(0.14, 1.22),
    new THREE.Vector2(0.001, 1.22),
  ];
  const crown = new THREE.LatheGeometry(pts, 20);
  const ring = new THREE.TorusGeometry(0.125, 0.032, 8, 16); ring.translate(0, 1.31, 0);
  return mergeGeos([crown, ring]);
}

/** 圆角礼盒（Extrude 圆角矩形 + 倒角） */
function makeRoundedBoxGeo(s, r, d) {
  const h = s / 2 - r;
  const shape = new THREE.Shape();
  shape.moveTo(-h, -s / 2);
  shape.lineTo(h, -s / 2); shape.absarc(h, -h, r, -Math.PI / 2, 0);
  shape.lineTo(s / 2, h); shape.absarc(h, h, r, 0, Math.PI / 2);
  shape.lineTo(-h, s / 2); shape.absarc(-h, h, r, Math.PI / 2, Math.PI);
  shape.lineTo(-s / 2, -h); shape.absarc(-h, -h, r, Math.PI, Math.PI * 1.5);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: d - 2 * r, bevelEnabled: true, bevelThickness: r, bevelSize: r, bevelSegments: 2, curveSegments: 4,
  });
  geo.center();
  return geo;
}

/**
 * 丝带 + 蝴蝶结 + 飘带：贴合礼盒真实外轮廓的三轴十字缎带。
 * 礼盒 makeRoundedBoxGeo(0.8, 0.09, 0.8) 的倒角会把 X/Y 各撑大 2r（外半宽 hx=hy=0.49），
 * 而 Z 向深度是 0.8（hz=0.40）。旧版把两块 0.84 的实心厚板塞进盒内，结果 X/Y 方向完全埋进盒体、
 * 只在 Z 面露出 0.02 细边，形成「十字偏到侧面」的错位。现在改为包裹在表面外侧的薄片闭环：
 * 每个面都有正交十字，顶面十字交汇处系蝴蝶结；三轴环外表面依次抬高 3mm，避免十字交点 z-fighting。
 */
const _ribbonIvory = new THREE.Color(0xf8efe0);   // 暖象牙丝带：在黄/金礼盒上也能看清，混 28% 主题金属色随主题微变

function makeRibbonGeo() {
  const hx = 0.49, hy = 0.49, hz = 0.40, w = 0.12, t = 0.016;
  const parts = [];
  // 环 A（YZ 平面，x=0）：前后竖带 + 顶底沿 Z 带
  const a = 0.004, e = 0.002;
  parts.push(new THREE.BoxGeometry(w, 2 * hy + 0.02, t).translate(0, 0, hz + a));
  parts.push(new THREE.BoxGeometry(w, 2 * hy + 0.02, t).translate(0, 0, -hz - a));
  parts.push(new THREE.BoxGeometry(w, t, 2 * hz + 0.02).translate(0, hy + a, 0));
  parts.push(new THREE.BoxGeometry(w, t, 2 * hz + 0.02).translate(0, -hy - a, 0));
  // 环 B（XZ 平面，y=0）：左右竖带 + 前后沿 X 带（绕侧面一圈的横束带）
  const b = a + e;
  parts.push(new THREE.BoxGeometry(t, 2 * hy + 0.02, w).translate(hx + b, 0, 0));
  parts.push(new THREE.BoxGeometry(t, 2 * hy + 0.02, w).translate(-hx - b, 0, 0));
  parts.push(new THREE.BoxGeometry(2 * hx + 0.02, t, w).translate(0, hy + b, 0));
  parts.push(new THREE.BoxGeometry(2 * hx + 0.02, t, w).translate(0, -hy - b, 0));
  // 环 C（XY 平面，z=0）：让左右侧面与背面也形成完整十字（外表面再抬高一点点消除交点共面）
  const c = b + e;
  parts.push(new THREE.BoxGeometry(2 * hx + 0.02, w, t).translate(0, 0, hz + c));
  parts.push(new THREE.BoxGeometry(2 * hx + 0.02, w, t).translate(0, 0, -hz - c));
  parts.push(new THREE.BoxGeometry(t, w, 2 * hz + 0.02).translate(hx + c, 0, 0));
  parts.push(new THREE.BoxGeometry(t, w, 2 * hz + 0.02).translate(-hx - c, 0, 0));
  // 顶面蝴蝶结：两只平贴在盒盖上的缎带环 + 中心小结 + 两条顺盒顶垂角的飘带
  const bowY = hy + 0.065;
  const bow1 = new THREE.TorusGeometry(0.12, 0.036, 8, 16); bow1.scale(1.15, 0.8, 1); bow1.rotateX(Math.PI / 2 - 0.32); bow1.rotateY(0.28); bow1.translate(-0.12, bowY, 0);
  const bow2 = new THREE.TorusGeometry(0.12, 0.036, 8, 16); bow2.scale(1.15, 0.8, 1); bow2.rotateX(Math.PI / 2 - 0.32); bow2.rotateY(-0.28); bow2.translate(0.12, bowY, 0);
  const knot = new THREE.SphereGeometry(0.055, 10, 8); knot.scale(1.2, 0.85, 1); knot.translate(0, bowY - 0.01, 0);
  const tail1 = new THREE.BoxGeometry(0.34, 0.014, 0.085); tail1.rotateY(0.42); tail1.translate(-0.2, hy + 0.024, 0.13);
  const tail2 = new THREE.BoxGeometry(0.34, 0.014, 0.085); tail2.rotateY(-0.42); tail2.translate(0.2, hy + 0.024, 0.13);
  return mergeGeos([...parts, bow1, bow2, knot, tail1, tail2]);
}

/** 六角雪花挂饰：三条长臂 + 十二根枝杈 */
function makeSnowflakeGeo() {
  const parts = [];
  for (let i = 0; i < 3; i++) {
    const b = new THREE.BoxGeometry(1.9, 0.13, 0.06);
    b.rotateZ((i / 3) * Math.PI);
    parts.push(b);
  }
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    for (const sgn of [-1, 1]) {
      const tw = new THREE.BoxGeometry(0.5, 0.09, 0.05);
      tw.translate(0.25, 0, 0);
      tw.rotateZ(a + sgn * 0.9);
      tw.translate(Math.cos(a) * 0.55, Math.sin(a) * 0.55, 0);
      parts.push(tw);
    }
  }
  return mergeGeos(parts);
}

/* ------------------------------------------------------------
   3D 挂饰（按专业资产标准做的细节，而不是裸球 + 素方块）：
   - 挂球：Lathe 旋转体（圆球 / 洋葱），带收颈；顶部金属帽扣（Lathe 皇冠 + 挂环）；
   - 表面：漆面 MeshPhysicalMaterial（clearcoat 1.0）/ 珠光 iridescence / 闪粉 bumpMap / 彩绘贴图；
   - 棱面宝石球：Icosahedron + 平面着色 + 纯金属；
   - 礼盒：Extrude 圆角 + 倒角，包装纸暗纹贴图，缎面丝带（sheen）+ 蝴蝶结 + 飘带；
   - 拐杖糖：TubeGeometry + 斜条纹贴图；雪花挂饰：六角挤出；灯泡：自发光小球。
   每种造型一个 InstancedMesh；同类的不同实例只差矩阵与实例色。
   ------------------------------------------------------------ */
function buildOrnaments() {
  const dummy = new THREE.Object3D();
  const data = [];
  const threadTops = [];
  const mkInst = (geo, mat, count) => {
    const m = new THREE.InstancedMesh(geo, mat, count);
    m.frustumCulled = false;
    treeRoot.add(m);
    return m;
  };
  const T = theme();

  const ballGeo = makeBaubleGeo("round");
  const onionGeo = makeBaubleGeo("onion");
  // 二十面体宝石球本身顶面低于金属帽底（0.97）：原来 24 颗宝石球的帽扣都悬空一截。
  // 在球顶合并一段金属质感收颈圆柱到 y=1.03（与帽底重叠），零新增 draw call 让帽扣坐实。
  const jewelRaw = new THREE.IcosahedronGeometry(0.96, 0);
  jewelRaw.computeBoundingBox();
  const jewelTop = jewelRaw.boundingBox.max.y;
  const jewelNeckH = 1.04 - (jewelTop - 0.12);
  const jewelNeck = new THREE.CylinderGeometry(0.14, 0.22, jewelNeckH, 10);
  jewelNeck.translate(0, (jewelTop - 0.12) + jewelNeckH / 2, 0);
  const jewelGeo = mergeGeos([jewelRaw, jewelNeck]);
  const capGeo = makeCapGeo();
  const giftGeo = makeRoundedBoxGeo(0.8, 0.09, 0.8);
  const ribbonGeo = makeRibbonGeo();
  // 拐杖糖：直杆 + 180° 圆弧弯头 + 短收尾，密点 CatmullRom + 48 段管身、12 边形截面，弯头圆润不折角
  const canePts = [];
  for (let i = 0; i <= 6; i++) canePts.push(new THREE.Vector3(0, -0.62 + (i / 6) * 0.86, 0));
  for (let i = 1; i <= 18; i++) {
    const a = Math.PI - (i / 18) * Math.PI * 1.06;
    canePts.push(new THREE.Vector3(0.2 + Math.cos(a) * 0.2, 0.24 + Math.sin(a) * 0.2, 0));
  }
  const caneCurve = new THREE.CatmullRomCurve3(canePts);
  const caneGeo = new THREE.TubeGeometry(caneCurve, 48, 0.072, 12, false);
  const flakeGeo = makeSnowflakeGeo();
  const lightGeo = new THREE.SphereGeometry(1, 12, 10);
  lightGeo.scale(0.82, 1.16, 0.82);   // 微水滴形圣诞小灯珠，而不是通用圆点

  const lacquerMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff, metalness: 0.15, roughness: 0.16,
    clearcoat: 1.0, clearcoatRoughness: 0.06, envMapIntensity: 1.5,
    emissive: 0x0d0803, emissiveIntensity: 0.3,
  });
  const glitterMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff, metalness: 0.65, roughness: 0.42, clearcoat: 0.35,
    envMapIntensity: 1.6, bumpMap: glitterTexture(), bumpScale: 0.02,
  });
  const jewelMat = new THREE.MeshStandardMaterial({
    color: 0xffffff, metalness: 0.88, roughness: 0.13, envMapIntensity: 2.0, flatShading: true,
  });
  const iridMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff, metalness: 0.0, roughness: 0.06,
    clearcoat: 1.0, clearcoatRoughness: 0.04,
    iridescence: 1.0, iridescenceIOR: 1.4, iridescenceThicknessRange: [120, 480],
    envMapIntensity: 1.6,
  });
  const patternMat = new THREE.MeshPhysicalMaterial({
    map: baublePatternTexture(T), roughness: 0.18, metalness: 0.2,
    clearcoat: 1.0, clearcoatRoughness: 0.08, envMapIntensity: 1.4,
  });
  const capMat = new THREE.MeshStandardMaterial({ color: T.metal, metalness: 1.0, roughness: 0.12, envMapIntensity: 2.0 });
  const paperMat = new THREE.MeshStandardMaterial({ map: wrappingTexture(), roughness: 0.6, metalness: 0.05 });
  const satinMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(T.metal).lerp(_ribbonIvory, 0.72), metalness: 0.05, roughness: 0.48,
    sheen: 1.0, sheenColor: new THREE.Color(T.metal), sheenRoughness: 0.35, envMapIntensity: 1.0,
  });
  const caneMat = new THREE.MeshStandardMaterial({ map: caneTexture(T), roughness: 0.2, metalness: 0.04, envMapIntensity: 1.2 });
  const flakeMat = new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0.9, roughness: 0.15, envMapIntensity: 2.0 });
  const lightMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.1, 1.02, 0.88) });

  // 每种挂饰的名额与归属（palette 决定换主题时用哪组实例色）
  const kinds = [
    { key: "ball",    count: 70, geo: ballGeo,  mat: lacquerMat, palette: "balls" },
    { key: "glitter", count: 30, geo: ballGeo,  mat: glitterMat, palette: "balls" },
    { key: "onion",   count: 30, geo: onionGeo, mat: lacquerMat, palette: "balls" },
    { key: "jewel",   count: 24, geo: jewelGeo, mat: jewelMat,   palette: "balls" },
    { key: "pattern", count: 24, geo: ballGeo,  mat: patternMat, palette: null },
    { key: "irid",    count: 16, geo: ballGeo,  mat: iridMat,    palette: "balls" },
    { key: "gift",    count: 30, geo: giftGeo,  mat: paperMat,   palette: "gifts" },
    { key: "cane",    count: 20, geo: caneGeo,  mat: caneMat,    palette: null },
    { key: "flake",   count: 16, geo: flakeGeo, mat: flakeMat,   palette: "balls" },
  ];
  const baubleKeys = new Set(["ball", "glitter", "onion", "jewel", "pattern", "irid"]);
  const total = kinds.reduce((a, k) => a + k.count, 0);
  const capTotal = kinds.filter((k) => baubleKeys.has(k.key)).reduce((a, k) => a + k.count, 0);

  // 每个种类一个 InstancedMesh
  for (const k of kinds) { k.mesh = mkInst(k.geo, k.mat, k.count); k.used = 0; }
  const caps = mkInst(capGeo, capMat, capTotal);
  let capUsed = 0;
  // 树上 30 只礼盒原来只实例化了盒身，建好的 ribbonGeo 根本没用上（光盒子没有丝带）。
  // 丝带实例矩阵与对应礼盒共享，并加进 item.meshes → 摆动、散开、换主题全部自动跟随。
  const giftCount = kinds.find((k) => k.key === "gift").count;
  const giftRibbons = mkInst(ribbonGeo, satinMat, giftCount);
  let giftRibbonUsed = 0;

  // 名额洗牌：让各种类沿叶序螺旋均匀交错，而不是各自扎堆
  const order = [];
  for (const k of kinds) for (let i = 0; i < k.count; i++) order.push(k);
  let seed = 20261225;
  const srand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(srand() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }

  for (let s = 0; s < total; s++) {
    const k = order[s];
    const u = (s + 0.5) / total;
    const t = 1 - Math.pow(1 - u, 0.62);
    // 在黄金角骨架上叠确定性抖动与更大的高度起伏：保留分散均匀，又看不出机械螺旋行
    const theta = s * 2.399963 + (srand() - 0.5) * 0.62;
    const tj = clamp(t + (srand() - 0.5) * 0.05, 0.025, 0.965);
    const r = coneRadius(tj) + (k.key === "cane" ? rand(0.16, 0.24) : rand(0.1, 0.2));
    const tree = new THREE.Vector3(Math.cos(theta) * r, TREE_BOTTOM + tj * TREE_H + rand(-0.08, 0.08), Math.sin(theta) * r);
    const sct = scatterPoint();
    const scatter = new THREE.Vector3(sct.x, sct.y, sct.z);

    let sc;
    if (k.key === "cane") sc = rand(0.7, 0.95);
    else if (k.key === "flake") sc = rand(0.16, 0.24);
    else if (k.key === "gift") sc = rand(0.21, 0.31);
    else if (k.key === "jewel") sc = rand(0.15, 0.21);
    else sc = rand(0.11, 0.19) * (0.82 + 0.36 * (1 - t));

    let rot;
    // 拐杖糖弯头在局部 +X：Euler Y = -theta 时局部 +X 恰指向径向朝外（cos theta, 0, sin theta），
    // 弯钩一律挂在树外一侧，不再随机朝内钩进松枝里。
    if (k.key === "cane") rot = new THREE.Euler(rand(-0.06, 0.06), -theta, rand(-0.05, 0.05));
    else if (k.key === "flake") rot = new THREE.Euler(rand(-0.25, 0.25), rand(0, 6.28), rand(-0.25, 0.25));
    else if (k.key === "gift") rot = new THREE.Euler(rand(-0.16, 0.16), rand(0, 6.28), rand(-0.12, 0.12));
    else rot = new THREE.Euler(0, rand(0, 6.28), 0);   // 挂球只绕 Y 转，帽扣朝上

    const i = k.used++;
    dummy.position.copy(tree); dummy.rotation.copy(rot); dummy.scale.set(sc, sc, sc); dummy.updateMatrix();
    k.mesh.setMatrixAt(i, dummy.matrix);
    const meshes = [{ mesh: k.mesh, i }];
    if (baubleKeys.has(k.key)) {
      caps.setMatrixAt(capUsed, dummy.matrix);
      meshes.push({ mesh: caps, i: capUsed });
      capUsed++;
    } else if (k.key === "gift") {
      giftRibbons.setMatrixAt(giftRibbonUsed, dummy.matrix);
      meshes.push({ mesh: giftRibbons, i: giftRibbonUsed });
      giftRibbonUsed++;
    }
    const item = {
      meshes, colorMesh: k.palette ? k.mesh : null, i,
      slot: k.palette === "gifts" ? s % 4 : s % 4,
      tree, scatter, rot, scale: new THREE.Vector3(sc, sc, sc), h: t,
      off: rand(-0.16, 0.2),
    };
    // 挂线：底端落在帽环内顶（球 1.40 / 蝴蝶结结顶 0.63 / 糖顶弧背 0.50 / 雪花上尖 0.95），
    // 顶端锚点沿径向往枝芯内收 0.46（高于挂点 0.24~0.36），保证锚点藏在裙层内部而不是悬空指向天空。
    if (baubleKeys.has(k.key) || k.key === "flake" || k.key === "gift" || k.key === "cane") {
      const topY = k.key === "flake" ? 0.95 * sc : k.key === "gift" ? 0.63 * sc : k.key === "cane" ? 0.5 * sc : 1.4 * sc;
      const anchorR = Math.max(0.06, r - 0.46);
      const ax = Math.cos(theta) * anchorR + (srand() - 0.5) * 0.04;
      const az = Math.sin(theta) * anchorR + (srand() - 0.5) * 0.04;
      const ay = tree.y + topY + rand(0.24, 0.36);
      item.thread = {
        idx: threadTops.length,
        topY,
        offX: tree.x - ax, offY: tree.y - ay, offZ: tree.z - az,   // 锚点 → 挂饰中心的局部向量（钟摆半径）
        ax, ay, az,   // 枝内固定锚点
      };
      threadTops.push(item.thread);
    }
    data.push(item);
  }
  giftRibbons.instanceMatrix.needsUpdate = true;

  /* ---- 悬挂细线：每根两个端点，随散开收拢到一点 ---- */
  const threadGeo = new THREE.BufferGeometry();
  const threadArr = new Float32Array(threadTops.length * 6);
  for (let i = 0; i < threadTops.length; i++) {
    const th = threadTops[i];
    threadArr[i * 6] = th.ax; threadArr[i * 6 + 1] = th.ay; threadArr[i * 6 + 2] = th.az;
    threadArr[i * 6 + 3] = th.ax + th.offX; threadArr[i * 6 + 4] = th.ay + th.offY + th.topY; threadArr[i * 6 + 5] = th.az + th.offZ;
  }
  const threadAttr = new THREE.BufferAttribute(threadArr, 3);
  threadGeo.setAttribute("position", threadAttr);
  const threadMat = new THREE.LineBasicMaterial({ color: T.metal, transparent: true, opacity: 0.24, depthWrite: false });
  const threads = new THREE.LineSegments(threadGeo, threadMat);
  threads.frustumCulled = false;
  treeRoot.add(threads);

  /* ---- 灯泡（独立分布） ---- */
  const LIGHTS = 130;
  const lights = mkInst(lightGeo, lightMat, LIGHTS);
  const lightBase = new Float32Array(LIGHTS * 3);
  const lightPhase = new Float32Array(LIGHTS);
  const lightSpeed = new Float32Array(LIGHTS);
  for (let i = 0; i < LIGHTS; i++) { lightPhase[i] = rand(0, Math.PI * 2); lightSpeed[i] = rand(0.9, 3.4); }
  for (let i = 0; i < LIGHTS; i++) {
    const u = (i + 0.5) / LIGHTS;
    const t = 1 - Math.pow(1 - u, 0.62);
    const theta = i * 2.399963 + 4.0;
    const r = coneRadius(t) + rand(0.2, 0.32);   // 略向外落在枝裙外沿，避免灯珠被裙瓣咬成月牙缺口
    const sc = rand(0.034, 0.052);
    const tree = new THREE.Vector3(Math.cos(theta) * r, TREE_BOTTOM + t * TREE_H + rand(-0.08, 0.08), Math.sin(theta) * r);
    const sct = scatterPoint();
    const scatter = new THREE.Vector3(sct.x, sct.y, sct.z);
    const rot = new THREE.Euler(0, 0, 0);
    dummy.position.copy(tree); dummy.rotation.copy(rot); dummy.scale.set(sc, sc, sc); dummy.updateMatrix();
    lights.setMatrixAt(i, dummy.matrix);
    data.push({ meshes: [{ mesh: lights, i }], colorMesh: lights, i, slot: i % 3, tree, scatter, rot, scale: new THREE.Vector3(sc, sc, sc), h: t, off: rand(-0.14, 0.16) });
  }

  ornaments = {
    balls: kinds[0].mesh, caps, gifts: kinds[6].mesh, canes: kinds[7].mesh, lights,
    caneMat, capMat, ribbonMat: satinMat, patternMat, data, lastK: -1,
    threads, threadAttr, threadMat, threadTops, lightBase, lightPhase, lightSpeed,
  };
  // 立刻按主题上色：既让挂饰从入场第一帧起就有颜色（此前要等第一次演出 / 换主题才上色），
  // 也让各 InstancedMesh 的 instanceColor 在第一帧渲染前就存在 —— 否则首次演出
  // paintOrnaments 时才新建 instanceColor，会触发 6 个着色器程序重新编译，卡一下。
  paintOrnaments(null);
}

const _ornDummy = new THREE.Object3D();
const _ornPendOff = new THREE.Vector3();
const _ornCapPos = new THREE.Vector3();
/**
 * 挂饰与粒子用同一套「双坐标」：树位 ↔ 散开位按 spreadCur 插值。
 * 静止时也保留一层极轻的风摆（按高度分相位，越高摆得越明显，散开时渐弱）；
 * 低档位与 reduced-motion 下不摆，退回「只在进度变化时重算」。
 */
// 每帧复用同一个 Set，避免 60fps 下持续产生短命对象
const _ornDirty = new Set();
function updateOrnaments(k, time = 0) {
  if (!ornaments) return;
  const swayOn = !REDUCED_MOTION && !LITE_MODE && time > 0 && quality.tier < 2;
  if (!swayOn && Math.abs(k - ornaments.lastK) < 0.0005) return;
  ornaments.lastK = k;
  const dirty = _ornDirty;
  dirty.clear();
  const tArr = ornaments.threadAttr ? ornaments.threadAttr.array : null;
  const sinK = Math.sin(Math.PI * k);
  for (const d of ornaments.data) {
    // 错峰：k 不变时静止，运动中途每件按自己的 off 提前/滞后，轻重感不同
    const ki = d.off ? clamp(k + d.off * sinK, 0, 1) : k;
    const ph = d.i * 0.73 + d.h * 5.1;
    const w = (1 - ki) * (0.35 + d.h * 0.8);
    const az = swayOn ? Math.sin(time * 1.15 + ph) * 0.055 * w : 0;
    const ax = swayOn ? Math.cos(time * 0.87 + ph * 1.31) * 0.04 * w : 0;
    _ornDummy.rotation.set(d.rot.x + ax, d.rot.y, d.rot.z + az);
    if (d.thread) {
      // 有挂线的挂饰绕枝上锚点摆动：线顶固定在枝上不动，球与帽扣作为整体钟摆轻晃
      const th = d.thread;
      _ornPendOff.set(th.offX, th.offY, th.offZ).applyEuler(_ornDummy.rotation);
      _ornDummy.position.set(
        th.ax + _ornPendOff.x,
        th.ay + _ornPendOff.y,
        th.az + _ornPendOff.z
      );
      if (ki > 0) {
        _ornDummy.position.x = lerp(_ornDummy.position.x, d.scatter.x, ki);
        _ornDummy.position.y = lerp(_ornDummy.position.y, d.scatter.y, ki);
        _ornDummy.position.z = lerp(_ornDummy.position.z, d.scatter.z, ki);
      }
    } else {
      _ornDummy.position.lerpVectors(d.tree, d.scatter, ki);
    }
    _ornDummy.scale.copy(d.scale);
    _ornDummy.updateMatrix();
    for (const m of d.meshes) { m.mesh.setMatrixAt(m.i, _ornDummy.matrix); dirty.add(m.mesh); }
    if (d.thread && tArr) {
      const th = d.thread, o = th.idx * 6;
      // 底端精确贴在摆动后的帽环顶，顶端固定在枝上锚点（散开时缩回帽环）
      _ornCapPos.set(0, th.topY, 0).applyMatrix4(_ornDummy.matrix);
      tArr[o + 3] = _ornCapPos.x; tArr[o + 4] = _ornCapPos.y; tArr[o + 5] = _ornCapPos.z;
      tArr[o] = lerp(th.ax, _ornCapPos.x, ki);
      tArr[o + 1] = lerp(th.ay, _ornCapPos.y, ki);
      tArr[o + 2] = lerp(th.az, _ornCapPos.z, ki);
    }
  }
  for (const m of dirty) m.instanceMatrix.needsUpdate = true;
  if (ornaments.threadAttr) ornaments.threadAttr.needsUpdate = true;
}

/** 灯泡逐颗闪烁：亮度在 0.45–1.2 之间呼吸；演出期间由光波接管 */
function updateLightTwinkle(time) {
  if (!ornaments || !ornaments.lightBase || show.active) return;
  const L = ornaments.lights;
  if (!L.instanceColor) return;
  const arr = L.instanceColor.array, base = ornaments.lightBase;
  const ph = ornaments.lightPhase, sp = ornaments.lightSpeed;
  for (let i = 0; i < L.count; i++) {
    const w = 0.5 + 0.5 * Math.sin(time * sp[i] + ph[i]);
    const b = 0.45 + 0.75 * w * w;
    const o = i * 3;
    arr[o] = base[o] * b; arr[o + 1] = base[o + 1] * b; arr[o + 2] = base[o + 2] * b;
  }
  L.instanceColor.needsUpdate = true;
}

/** 树干：让树立在雪地上而不是悬空；张开散开时随树冠一起沉入雪地隐去 */
let trunkMesh = null;
const TRUNK_BASE_Y = TREE_BOTTOM - 0.62;
function buildTrunk() {
  const geo = new THREE.CylinderGeometry(0.44, 0.68, 2.1, 20);
  const mat = new THREE.MeshStandardMaterial({ color: 0x4a3420, metalness: 0.12, roughness: 0.88, envMapIntensity: 0.6 });
  const trunk = new THREE.Mesh(geo, mat);
  trunk.position.set(0, TRUNK_BASE_Y, 0);
  trunkMesh = trunk;
  treeRoot.add(trunk);
}

/* ------------------------------------------------------------
   雪地庭院：树周围的场景布置
   ------------------------------------------------------------
   只有一棵树立在空地上，四周会显得空。这里在雪地上补几层东西：
   ① 雪堆（穹顶带受光渐变，贴地一圈羽化融入雪面）  ② 树下礼物堆（圆角礼盒 + 缎面丝带）
   ③ 小松树（四层带枝层起伏 / 裙边下垂的针叶裙摆，枝脊挂霜，部分缠灯串）
   ④ 六盏灯笼柱（木柱 + 石墩 + 四角灯架 + 发光灯罩 + 屋檐积雪 + 地面光斑）
   ⑤ 雪人（三球雪身 + 围巾 / 礼帽 / 树枝手臂）  ⑥ 树后木栅栏（方柱 + 横档 + 尖头栅栏板 + 柱顶积雪）
   除礼盒 / 丝带外，其余几何体把光照烘进顶点色、用不受光材质：
   便宜、稳定，且能靠 material.color × 顶点色整体随主题换色。
   ------------------------------------------------------------ */
const YARD_Y = TREE_BOTTOM - 0.34;
let yard = null;

/** 合并多个几何体并保留顶点色 */
function mergeColored(list) {
  const parts = list.map((g) => (g.index ? g.toNonIndexed() : g));
  let count = 0;
  for (const g of parts) count += g.attributes.position.count;
  const pos = new Float32Array(count * 3), nor = new Float32Array(count * 3), col = new Float32Array(count * 3);
  let o = 0;
  for (const g of parts) {
    const n = g.attributes.position.count;
    pos.set(g.attributes.position.array, o * 3);
    if (g.attributes.normal) nor.set(g.attributes.normal.array, o * 3);
    if (g.attributes.color) col.set(g.attributes.color.array, o * 3);
    else col.fill(1, o * 3, (o + n) * 3);
    o += n;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  out.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
  out.setAttribute("color", new THREE.BufferAttribute(col, 3));
  return out;
}

/** 把光照烘进顶点色：k = ambient + diffuse·max(0,n·L) + rim·(1-|n.y|)² + bounce·max(0,-n.y)，乘上 albedo */
function bakeLight(geo, { ambient = 0.42, diffuse = 0.6, rim = 0.22, bounce = 0.1, light = [-0.52, 0.8, 0.31], albedo = [1, 1, 1] } = {}) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const nor = g.attributes.normal, cnt = g.attributes.position.count;
  const col = new Float32Array(cnt * 3);
  const L = new THREE.Vector3(light[0], light[1], light[2]).normalize();
  const n = new THREE.Vector3();
  for (let i = 0; i < cnt; i++) {
    n.fromBufferAttribute(nor, i).normalize();
    const d = Math.max(0, n.dot(L));
    const r = Math.pow(1 - Math.min(1, Math.abs(n.y)), 2);
    // bounce：雪地会把光反到物体朝下的面上，避免底面死黑
    const k = ambient + diffuse * d + rim * r + bounce * Math.max(0, -n.y);
    col[i * 3] = albedo[0] * k; col[i * 3 + 1] = albedo[1] * k; col[i * 3 + 2] = albedo[2] * k;
  }
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  return g;
}

/**
 * 软边圆盘贴图：雪堆的俯视 alpha。
 * 中间大片保持不透明（雪堆本体要有体积感），只有贴地的一圈羽化淡出，
 * 这样雪堆和雪地是「融在一起」，而不是一块半透明灰饼或一个硬边白盘。
 */
function softDiscTexture() {
  if (texCache.has("softdisc")) return texCache.get("softdisc");
  const c = document.createElement("canvas"); c.width = 128; c.height = 128;
  const ctx = c.getContext("2d");
  const g = ctx.createRadialGradient(64, 64, 6, 64, 64, 64);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.52, "rgba(255,255,255,1)");
  g.addColorStop(0.72, "rgba(255,255,255,0.72)");
  g.addColorStop(0.88, "rgba(255,255,255,0.24)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g; ctx.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  texCache.set("softdisc", t);
  return t;
}

/** 主题雪色：主题雪色往地面反光色偏一半，再压暗到雪地亮度 */
function snowTone(T, k = 1) {
  return new THREE.Color(T.snow).lerp(new THREE.Color(T.sky.groundGlow), 0.38).multiplyScalar(0.82 * k);
}

const PINE_TIERS = [
  { r: 1.02, h: 1.24, y: 0.86, branches: 8, phase: 0.3, a: [0.030, 0.048, 0.040] },
  { r: 0.86, h: 1.18, y: 1.46, branches: 7, phase: 1.1, a: [0.034, 0.054, 0.045] },
  { r: 0.68, h: 1.10, y: 2.04, branches: 6, phase: 2.4, a: [0.038, 0.060, 0.050] },
  { r: 0.47, h: 1.02, y: 2.64, branches: 5, phase: 0.8, a: [0.042, 0.068, 0.056] },
];
// 第二套轮廓：枝层数 ±1、相位错开、各层半径与高度略有出入 —— 两套混种，松林不再像复制粘贴
const PINE_TIERS_B = PINE_TIERS.map((t, i) => ({
  ...t,
  r: t.r * [0.94, 1.05, 0.90, 1.08][i],
  h: t.h * [1.06, 0.95, 1.04, 0.93][i],
  y: t.y * [0.98, 1.02, 0.99, 1.01][i],
  branches: t.branches + (i % 2 ? -1 : 1),
  phase: t.phase + 1.7,
  a: [t.a[0] * 1.05, t.a[1] * 0.95, t.a[2] * 1.02],
}));

/**
 * 一层枝叶：锥形裙摆 + 径向枝层起伏 + 裙边下垂。
 * 不用 ConeGeometry 直接改顶点：它的接缝处顶点是断开的，位移后 computeVertexNormals
 * 会在接缝两侧算出不同法线，近看有一条竖棱。这里自己按环形索引建面，法线天然连续。
 */
function makePineTierGeo(t, seg = 40, rows = 6) {
  const pos = [], idx = [];
  for (let j = 0; j <= rows; j++) {
    const f = j / rows;                       // 0 = 裙边，1 = 锥尖
    const rad = t.r * (1 - f);
    const y = f * t.h;
    for (let i = 0; i < seg; i++) {
      const th = (i / seg) * Math.PI * 2;
      // 枝条尖端化的星形横截面（主枝尖 + 次级细枝齿），不再是光滑的正弦「蛋糕裙摆」
      const a1 = t.branches * th + t.phase;
      const tip = Math.pow(0.5 + 0.5 * Math.cos(a1), 1.5);
      const sub = Math.sin((t.branches * 2 + 3) * th + t.phase * 1.7) * 0.06;
      const lobe = 1 + ((tip - 0.42) * 0.44 + sub) * (1 - f * 0.8);
      // 裙边下垂：枝尖被雪压弯，且各枝垂得不一样多
      const droop = -0.18 * t.r * Math.pow(1 - f, 2) * (0.35 + 0.65 * tip);
      const rr = rad * lobe;
      pos.push(Math.cos(th) * rr, t.y + y + droop, Math.sin(th) * rr);
    }
  }
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < seg; i++) {
      const a = j * seg + i, b = j * seg + (i + 1) % seg, c = a + seg, d = b + seg;
      idx.push(a, c, b, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/** 小松树：树干 + 四层带枝层的裙摆，枝脊朝上的地方挂霜（颜色与光照都烘进顶点色） */
function makePineGeo(tiers = PINE_TIERS) {
  const parts = [];
  const trunk = new THREE.CylinderGeometry(0.085, 0.14, 0.98, 8);
  trunk.translate(0, 0.49, 0);
  parts.push(bakeLight(trunk, { ambient: 0.3, diffuse: 0.5, rim: 0.1, bounce: 0.08, albedo: [0.16, 0.1, 0.06] }));
  const L = new THREE.Vector3(-0.52, 0.85, 0.31).normalize(), n = new THREE.Vector3();
  for (const t of tiers) {
    const g = makePineTierGeo(t).toNonIndexed();
    const pos = g.attributes.position, nor = g.attributes.normal, cnt = pos.count;
    const col = new Float32Array(cnt * 3);
    for (let i = 0; i < cnt; i++) {
      const f = clamp((pos.getY(i) - t.y) / t.h);
      n.fromBufferAttribute(nor, i).normalize();
      const ny = n.y;
      // 霜只落在朝上的枝脊上：法线越朝上、越靠锥尖，积雪越厚
      const frost = smoothstep(0.2, 0.78, ny) * (0.3 + 0.7 * f) * 0.9;
      const lit = 0.3 + 0.74 * Math.max(0, n.dot(L)) + 0.14 * Math.max(0, -ny);
      const under = ny < 0 ? 1 - 0.4 * Math.min(1, -ny) : 1;   // 枝底压暗，层次更清楚
      const grain = 0.93 + 0.14 * Math.sin(pos.getX(i) * 9.1 + pos.getZ(i) * 7.3 + f * 11.0);
      const k = lit * under * grain;
      col[i * 3]     = (t.a[0] * (1 - frost) + 0.74 * frost) * k;
      col[i * 3 + 1] = (t.a[1] * (1 - frost) + 0.82 * frost) * k;
      col[i * 3 + 2] = (t.a[2] * (1 - frost) + 0.92 * frost) * k;
    }
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    parts.push(g);
  }
  return mergeColored(parts);
}

/** 雪人：三球雪身 + 煤眼 / 微笑 / 纽扣 + 胡萝卜鼻 + 礼帽 + 围巾 + 树枝手臂 */
function buildSnowman(T) {
  const g = new THREE.Group();
  const light = [-0.52, 0.8, 0.31];

  // 雪身：三段圆润的雪球（脚边的雪堆交给庭院雪堆统一铺，不再单独垫一块扁圆盘）
  const s1 = new THREE.SphereGeometry(1.15, 32, 20); s1.scale(1, 0.94, 1); s1.translate(0, 1.06, 0);
  const s2 = new THREE.SphereGeometry(0.82, 26, 18); s2.translate(0, 2.3, 0);
  const s3 = new THREE.SphereGeometry(0.6, 26, 18); s3.translate(0, 3.26, 0);
  const snowMat = new THREE.MeshBasicMaterial({ vertexColors: true, color: snowTone(T, 0.7) });
  g.add(new THREE.Mesh(bakeLight(mergeGeos([s1, s2, s3]), { ambient: 0.4, diffuse: 0.56, rim: 0.18, bounce: 0.12, light }), snowMat));

  // 煤块：眼睛、微笑、纽扣
  const coals = [];
  for (const sx of [-1, 1]) { const e = new THREE.SphereGeometry(0.06, 8, 6); e.translate(sx * 0.2, 3.42, 0.535); coals.push(e); }
  for (let i = 0; i < 5; i++) {
    const a = -0.56 + i * 0.28, p = -0.4;
    const m = new THREE.SphereGeometry(0.042, 7, 5);
    m.translate(Math.sin(a) * Math.cos(p) * 0.585, 3.26 + Math.sin(p) * 0.585, Math.cos(a) * Math.cos(p) * 0.585);
    coals.push(m);
  }
  for (const by of [2.0, 2.28, 2.54]) {
    const b = new THREE.SphereGeometry(0.062, 8, 6);
    b.translate(0, by, Math.sqrt(Math.max(0.05, 0.82 * 0.82 - (by - 2.3) * (by - 2.3))) - 0.01);
    coals.push(b);
  }
  g.add(new THREE.Mesh(mergeGeos(coals), new THREE.MeshBasicMaterial({ color: 0x0b0b0e })));

  // 胡萝卜鼻
  const nose = new THREE.ConeGeometry(0.075, 0.44, 8);
  nose.rotateX(Math.PI / 2);
  nose.translate(0, 3.22, 0.82);
  g.add(new THREE.Mesh(bakeLight(nose, { ambient: 0.45, diffuse: 0.55, rim: 0.15, light, albedo: [0.78, 0.3, 0.07] }), new THREE.MeshBasicMaterial({ vertexColors: true })));

  // 礼帽：帽檐 + 帽筒 + 帽带（一起倾斜一点；略下沉贴住头顶，消除帽檐悬浮缝）
  const tilt = (geo) => { geo.rotateZ(-0.09); geo.rotateX(-0.05); geo.translate(0, 3.8, 0); return geo; };
  const brim = new THREE.CylinderGeometry(0.56, 0.56, 0.06, 22);
  const crown = new THREE.CylinderGeometry(0.36, 0.39, 0.56, 22); crown.translate(0, 0.31, 0);
  g.add(new THREE.Mesh(bakeLight(tilt(mergeGeos([brim, crown])), { ambient: 0.36, diffuse: 0.5, rim: 0.3, light, albedo: [0.06, 0.06, 0.075] }), new THREE.MeshBasicMaterial({ vertexColors: true })));
  const band = new THREE.CylinderGeometry(0.4, 0.405, 0.12, 22); band.translate(0, 0.11, 0);
  const bandMat = new THREE.MeshBasicMaterial({ vertexColors: true, color: T.gifts[1] });
  g.add(new THREE.Mesh(bakeLight(tilt(band), { ambient: 0.45, diffuse: 0.55, rim: 0.15, light }), bandMat));

  // 围巾：颈圈半径按脖腰真实半径放（s2 肚球 r=0.82 在 y=2.8 处截面半径约 0.64），
  // 旧版环半径 0.5 且结/飘带 z=0.43 全部埋进肚球表面 z≈0.80 之内（领结 100% 被吞掉）。
  // 现在结和两条飘带按肚球表面方程 z(y)=sqrt(0.82²-(y-2.3)²)+外偏量 逐段贴着胸口垂下来。
  const ring = new THREE.TorusGeometry(0.63, 0.115, 12, 32); ring.rotateX(Math.PI / 2); ring.translate(0, 2.82, 0);
  const frontZ = (y, lift) => Math.sqrt(Math.max(0.04, 0.82 * 0.82 - (y - 2.3) * (y - 2.3))) + lift;
  const knot = new THREE.SphereGeometry(0.145, 12, 10); knot.scale(1.05, 0.92, 0.85); knot.translate(0.2, 2.74, frontZ(2.74, 0.03));
  const tailPart = (x0, yTop, yBot, w, lift) => {
    const segs = 4, out = [];
    for (let s = 0; s < segs; s++) {
      const y0 = lerp(yTop, yBot, s / segs), y1 = lerp(yTop, yBot, (s + 1) / segs), ym = (y0 + y1) / 2;
      const seg = new THREE.BoxGeometry(w, (y0 - y1) + 0.025, 0.075);
      // 贴合球面倾角，避免竖直板插进凸出的肚子
      const slope = Math.atan2(-(ym - 2.3), Math.sqrt(Math.max(0.04, 0.6724 - (ym - 2.3) * (ym - 2.3))));
      seg.rotateX(-slope * 0.85);
      seg.rotateZ((x0 > 0.1 ? -0.06 : 0.04));
      seg.translate(x0 + (s * (x0 > 0.1 ? 0.016 : -0.006)), ym, frontZ(ym, lift));
      out.push(seg);
    }
    return out;
  };
  const tailA = tailPart(0.28, 2.66, 2.14, 0.22, 0.055);
  const tailB = tailPart(0.07, 2.62, 2.26, 0.18, 0.04);
  const scarfMat = new THREE.MeshBasicMaterial({ vertexColors: true, color: T.gifts[1] });
  g.add(new THREE.Mesh(bakeLight(mergeGeos([ring, knot, ...tailA]), { ambient: 0.42, diffuse: 0.58, rim: 0.18, light }), scarfMat));
  const scarfTipMat = new THREE.MeshBasicMaterial({ vertexColors: true, color: new THREE.Color(T.gifts[1]).multiplyScalar(0.68) });
  g.add(new THREE.Mesh(bakeLight(mergeGeos(tailB), { ambient: 0.42, diffuse: 0.58, rim: 0.18, light }), scarfTipMat));

  // 树枝手臂 + 两根小叉
  const arms = [];
  for (const side of [-1, 1]) {
    const a = new THREE.CylinderGeometry(0.035, 0.055, 1.25, 6);
    a.translate(0, 0.625, 0); a.rotateZ(side * -1.05); a.translate(side * 0.72, 2.42, 0.05);
    arms.push(a);
    for (const [da, len] of [[0.62, 0.34], [-0.5, 0.28]]) {
      const tw = new THREE.CylinderGeometry(0.02, 0.028, len, 5);
      tw.translate(0, len / 2, 0); tw.rotateZ(side * -1.05 + side * da);
      tw.translate(side * 1.42, 2.86, 0.05);
      arms.push(tw);
    }
  }
  g.add(new THREE.Mesh(bakeLight(mergeGeos(arms), { ambient: 0.36, diffuse: 0.55, rim: 0.12, light, albedo: [0.2, 0.13, 0.075] }), new THREE.MeshBasicMaterial({ vertexColors: true })));

  return { group: g, mats: { snowMat, bandMat, scarfMat, scarfTipMat } };
}

function buildYard() {
  const T = theme();
  const grp = new THREE.Group();
  grp.name = "yard";
  scene.add(grp);
  const d = new THREE.Object3D();
  const c = new THREE.Color();

  /* ---- 落位：松树 / 灯笼 / 雪人（先定位置，雪堆才好垫到它们脚下） ---- */
  const PINES = 32;
  const pineDefs = [];
  for (let i = 0; i < PINES; i++) {
    const rawPhi = (i / PINES) * Math.PI * 2 + rand(-0.08, 0.08);
    // 近排 / 远排交错，远近各有一层松林，轮廓才有纵深
    const rad = i % 2 === 0 ? rand(11.5, 16.5) : rand(17, 27);
    // 正前方 ±52° 视线走廊内不留树：竖屏手机相机会后退到 30 以外、入场运镜也会穿行其间，
    // 原先推到「半径 17–25」的前排树反而会插到镜头与主树之间。把这一段松树平移到两侧翼区，
    // 森林密度不变，手机与桌面任何机位下主树正前方都不挡视线。
    const phi = Math.abs(rawPhi) < 0.9
      ? (rawPhi < 0 ? -1 : 1) * (0.95 + (Math.abs(rawPhi) / 0.9) * 1.15)
      : rawPhi;
    const far = rad > 17;
    const sc = rand(0.74, 1.06) * (far ? 1.28 : 1.0);
    pineDefs.push({ phi, rad, sc, yaw: rand(0, 6.28), x: Math.sin(phi) * rad, z: Math.cos(phi) * rad, bright: rand(0.84, 1.06), sx: rand(0.86, 1.1), sy: rand(0.82, 1.22), sz: rand(0.86, 1.1) });
  }
  const lanternDefs = [30, 68, 112, -30, -68, -112].map((deg) => {
    const phi = (deg * Math.PI) / 180 + rand(-0.05, 0.05);
    const rad = rand(8.8, 10.2);
    return { x: Math.sin(phi) * rad, z: Math.cos(phi) * rad };
  });
  const smPhi = -0.82, smRad = 8.6;
  const smPos = { x: Math.sin(smPhi) * smRad, z: Math.cos(smPhi) * smRad };

  /* ---- ① 雪堆：松树 / 雪人 / 灯笼脚下各垫一圈，再在空地上补几片缓坡 ---- */
  const MOUNDS = 16 + PINES + 1 + lanternDefs.length;
  const moundSrc = new THREE.SphereGeometry(1, 24, 12);
  {
    // 把 UV 改成俯视投影：顶部中心 → (0.5,0.5)，赤道边缘 → 半径 0.5
    const mp = moundSrc.attributes.position, muv = moundSrc.attributes.uv;
    for (let i = 0; i < mp.count; i++) muv.setXY(i, mp.getX(i) * 0.5 + 0.5, mp.getZ(i) * 0.5 + 0.5);
  }
  const moundGeo = bakeLight(moundSrc, { ambient: 0.5, diffuse: 0.52, rim: 0.14, bounce: 0.14 });
  const moundMat = new THREE.MeshBasicMaterial({
    vertexColors: true, color: snowTone(T, 0.78), map: softDiscTexture(),
    transparent: true, depthWrite: false,
  });
  const mounds = new THREE.InstancedMesh(moundGeo, moundMat, MOUNDS);
  mounds.frustumCulled = false;
  mounds.renderOrder = -5;
  let moundIdx = 0;
  const setMound = (x, z, rx, ry, rz, b, yOff = -0.1) => {
    d.position.set(x, YARD_Y + yOff, z);
    d.rotation.set(0, rand(0, 6.28), 0);
    d.scale.set(rx, ry, rz);
    d.updateMatrix();
    mounds.setMatrixAt(moundIdx, d.matrix);
    mounds.setColorAt(moundIdx, c.setRGB(b, b, b));
    moundIdx++;
  };
  for (let i = 0; i < 16; i++) {
    const near = i < 9;
    const phi = (i / (near ? 9 : 7)) * Math.PI * 2 + (near ? 0.3 : 1.1) + rand(-0.22, 0.22);
    const rad = near ? rand(6.8, 8.8) : rand(11, 18);
    const rx = near ? rand(1.5, 2.5) : rand(2.8, 4.8);
    const ry = near ? rand(0.14, 0.26) : rand(0.2, 0.42);
    const rz = near ? rand(1.2, 2.0) : rand(1.9, 3.3);
    setMound(Math.sin(phi) * rad, Math.cos(phi) * rad, rx, ry, rz, near ? rand(0.6, 0.76) : rand(0.4, 0.56));
  }
  pineDefs.forEach((p) => {
    // 松树脚下的雪堆：让树「长」在雪里，而不是插在深色地面上
    setMound(p.x, p.z, p.sc * rand(1.25, 1.6), p.sc * rand(0.18, 0.3), p.sc * rand(1.25, 1.6), rand(0.58, 0.74));
  });
  setMound(smPos.x, smPos.z, 2.15, 0.3, 1.95, 0.72, -0.12);                 // 雪人脚下
  lanternDefs.forEach((p) => setMound(p.x, p.z, rand(0.62, 0.8), rand(0.1, 0.16), rand(0.62, 0.8), 0.64, -0.06));
  mounds.count = moundIdx;
  mounds.instanceMatrix.needsUpdate = true;
  if (mounds.instanceColor) mounds.instanceColor.needsUpdate = true;
  grp.add(mounds);

  /* ---- ② 树下礼物堆：9 件落地 + 2 件叠在最大的两件上 ---- */
  const giftGeo = makeRoundedBoxGeo(0.8, 0.09, 0.8);
  const ribbonGeo = makeRibbonGeo();
  const giftMat = new THREE.MeshStandardMaterial({ map: wrappingTexture(), roughness: 0.55, metalness: 0.05, envMapIntensity: 1.8, emissive: 0x120c06, emissiveIntensity: 0.5 });
  const ribbonMat = new THREE.MeshPhysicalMaterial({
    color: T.metal, metalness: 0.1, roughness: 0.45,
    sheen: 1.0, sheenColor: new THREE.Color(T.metal), sheenRoughness: 0.35, envMapIntensity: 1.3,
  });
  const GIFT_N = 11;
  const gifts = new THREE.InstancedMesh(giftGeo, giftMat, GIFT_N);
  const ribbons = new THREE.InstancedMesh(ribbonGeo, ribbonMat, GIFT_N);
  gifts.frustumCulled = false; ribbons.frustumCulled = false;
  const giftSlots = [];
  const ground = [];
  const placeGift = (i, x, z, sz, baseY) => {
    d.position.set(x, baseY + 0.4 * sz, z);
    d.rotation.set(rand(-0.05, 0.05), rand(0, 6.28), rand(-0.05, 0.05));
    d.scale.set(sz, sz * rand(0.84, 1.0), sz);
    d.updateMatrix();
    gifts.setMatrixAt(i, d.matrix);
    ribbons.setMatrixAt(i, d.matrix);
    const slot = i % 4;
    giftSlots.push(slot);
    gifts.setColorAt(i, c.setHex(T.gifts[slot]));
  };
  for (let i = 0; i < 9; i++) {
    const phi = (i / 9) * Math.PI * 2 + 0.35 + rand(-0.16, 0.16);
    const rad = rand(4.8, 6.6);
    const x = Math.sin(phi) * rad, z = Math.cos(phi) * rad;
    const sz = rand(0.62, 1.05);
    placeGift(i, x, z, sz, YARD_Y - 0.03);
    ground.push({ x, z, sz, top: YARD_Y - 0.03 + 0.8 * sz });
  }
  const hosts = ground.slice().sort((a, b) => b.sz - a.sz).slice(0, 2);
  for (let k = 0; k < 2; k++) {
    const h = hosts[k];
    placeGift(9 + k, h.x + rand(-0.05, 0.05), h.z + rand(-0.05, 0.05), Math.min(0.46, h.sz * 0.58), h.top - 0.02);
  }
  gifts.instanceMatrix.needsUpdate = true; ribbons.instanceMatrix.needsUpdate = true;
  if (gifts.instanceColor) gifts.instanceColor.needsUpdate = true;
  grp.add(gifts); grp.add(ribbons);

  /* ---- ③ 小松树 + 灯串 ---- */
  const PINES_A = Math.ceil(PINES / 2), PINES_B = PINES - PINES_A;
  const pineMat = new THREE.MeshBasicMaterial({ vertexColors: true });
  const pines = new THREE.InstancedMesh(makePineGeo(PINE_TIERS), pineMat, PINES_A);
  const pinesB = new THREE.InstancedMesh(makePineGeo(PINE_TIERS_B), pineMat, PINES_B);
  pines.frustumCulled = false; pinesB.frustumCulled = false;
  let pa = 0, pb = 0;
  const fPos = [], fCol = [], fPhase = [], fSize = [], fSpeed = [], fTw = [];
  for (let i = 0; i < PINES; i++) {
    const { sc, yaw, x: px, z: pz, bright, sx, sy, sz } = pineDefs[i];
    const mesh = i % 2 === 0 ? pines : pinesB;
    const idx = i % 2 === 0 ? pa++ : pb++;
    d.position.set(px, YARD_Y - 0.08, pz);
    d.rotation.set(0, yaw, 0);
    d.scale.set(sc * sx, sc * sy, sc * sz);
    d.updateMatrix();
    mesh.setMatrixAt(idx, d.matrix);
    mesh.setColorAt(idx, c.setRGB(bright, bright, bright));   // 每棵树明暗略有差别，不是复制粘贴
    if (i % 2 === 0 && sc > 0.9) {
      const n = 10 + Math.floor(rand(0, 5));
      const cy = Math.cos(yaw), sy = Math.sin(yaw);
      for (let k = 0; k < n; k++) {
        const tr = PINE_TIERS[Math.floor(Math.random() * PINE_TIERS.length)];
        const f = rand(0.1, 0.78), a = rand(0, 6.28);
        const rr = tr.r * (1 - f) + 0.045;
        const lx = Math.cos(a) * rr, ly = tr.y + f * tr.h - 0.03, lz = Math.sin(a) * rr;
        fPos.push(px + (lx * cy + lz * sy) * sc, YARD_Y - 0.08 + ly * sc, pz + (-lx * sy + lz * cy) * sc);
        fCol.push(1, 0.96, 0.88);
        fPhase.push(rand(0, 6.28)); fSpeed.push(rand(1.0, 3.2)); fTw.push(rand(0.7, 1)); fSize.push(rand(0.34, 0.6));
      }
    }
  }
  pines.instanceMatrix.needsUpdate = true; pinesB.instanceMatrix.needsUpdate = true;
  if (pines.instanceColor) pines.instanceColor.needsUpdate = true;
  if (pinesB.instanceColor) pinesB.instanceColor.needsUpdate = true;
  grp.add(pines); grp.add(pinesB);

  let fairyUniforms = null;
  if (fPos.length) {
    const fg = new THREE.BufferGeometry();
    fg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(fPos), 3));
    fg.setAttribute("aColor", new THREE.BufferAttribute(new Float32Array(fCol), 3));
    fg.setAttribute("aPhase", new THREE.BufferAttribute(new Float32Array(fPhase), 1));
    fg.setAttribute("aSize", new THREE.BufferAttribute(new Float32Array(fSize), 1));
    fg.setAttribute("aSpeed", new THREE.BufferAttribute(new Float32Array(fSpeed), 1));
    fg.setAttribute("aTw", new THREE.BufferAttribute(new Float32Array(fTw), 1));
    fairyUniforms = { uTime: { value: 0 }, uDpr: { value: quality.dpr }, uFade: { value: 1 }, uTint: { value: new THREE.Color(T.lights[0]) } };
    const fp = new THREE.Points(fg, new THREE.ShaderMaterial({
      uniforms: fairyUniforms, vertexShader: STAR_VERT, fragmentShader: STAR_FRAG,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    fp.frustumCulled = false;
    grp.add(fp);
  }

  /* ---- ④ 六盏灯笼柱 ---- */
  const LN = lanternDefs.length;
  const woodBasic = new THREE.MeshBasicMaterial({ vertexColors: true });
  const woodAlbedo = [0.25, 0.16, 0.095];
  const darkAlbedo = [0.085, 0.08, 0.078];
  // 立柱：下粗上细的木柱 + 底部石墩 + 顶部箍环
  const postParts = [];
  const postCyl = new THREE.CylinderGeometry(0.045, 0.07, 1.82, 10); postCyl.translate(0, 0.91, 0);
  postParts.push(bakeLight(postCyl, { ambient: 0.34, diffuse: 0.55, rim: 0.15, bounce: 0.08, albedo: woodAlbedo }));
  const collar = new THREE.CylinderGeometry(0.078, 0.078, 0.05, 10); collar.translate(0, 1.84, 0);
  postParts.push(bakeLight(collar, { ambient: 0.38, diffuse: 0.5, rim: 0.15, albedo: darkAlbedo }));
  const baseStone = new THREE.CylinderGeometry(0.12, 0.16, 0.12, 10); baseStone.translate(0, 0.06, 0);
  postParts.push(bakeLight(baseStone, { ambient: 0.34, diffuse: 0.5, rim: 0.1, albedo: [0.2, 0.21, 0.24] }));
  const postGeo = mergeColored(postParts);
  // 灯架：底板 + 四角立柱 + 顶板 + 四角攒尖屋檐 + 顶珠
  const frameParts = [];
  const plateB = new THREE.BoxGeometry(0.36, 0.035, 0.36); plateB.translate(0, 1.885, 0);
  frameParts.push(bakeLight(plateB, { ambient: 0.4, diffuse: 0.5, rim: 0.15, albedo: darkAlbedo }));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const bar = new THREE.BoxGeometry(0.032, 0.44, 0.032); bar.translate(sx * 0.155, 2.115, sz * 0.155);
    frameParts.push(bakeLight(bar, { ambient: 0.4, diffuse: 0.5, rim: 0.15, albedo: darkAlbedo }));
  }
  const plateT = new THREE.BoxGeometry(0.38, 0.035, 0.38); plateT.translate(0, 2.34, 0);
  frameParts.push(bakeLight(plateT, { ambient: 0.4, diffuse: 0.5, rim: 0.2, albedo: darkAlbedo }));
  const roof = new THREE.ConeGeometry(0.34, 0.2, 4); roof.rotateY(Math.PI / 4); roof.translate(0, 2.46, 0);
  frameParts.push(bakeLight(roof, { ambient: 0.38, diffuse: 0.5, rim: 0.25, albedo: [0.11, 0.1, 0.095] }));
  const finial = new THREE.SphereGeometry(0.045, 8, 6); finial.translate(0, 2.58, 0);
  frameParts.push(bakeLight(finial, { ambient: 0.42, diffuse: 0.5, rim: 0.2, albedo: [0.5, 0.36, 0.16] }));
  const frameGeo = mergeColored(frameParts);
  // 灯芯：整块发光灯罩（比原来大一圈，bloom 会给它一圈柔光）
  const coreGeo = new THREE.BoxGeometry(0.27, 0.42, 0.27); coreGeo.translate(0, 2.115, 0);
  const lanternBase = new THREE.Color(T.pool);
  const lanternCoreMat = new THREE.MeshBasicMaterial({ color: lanternBase.clone().multiplyScalar(1.55) });
  const glowMat = new THREE.MeshBasicMaterial({
    map: radialTexture("rgba(255,255,255,0.55)", "rgba(255,255,255,0.16)", "rgba(255,255,255,0)"),
    color: T.pool, transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false,
  });
  const glowGeo = new THREE.PlaneGeometry(3.6, 3.6); glowGeo.rotateX(-Math.PI / 2);
  const posts = new THREE.InstancedMesh(postGeo, woodBasic, LN);
  const frames = new THREE.InstancedMesh(frameGeo, woodBasic, LN);
  const cores = new THREE.InstancedMesh(coreGeo, lanternCoreMat, LN);
  posts.frustumCulled = false; frames.frustumCulled = false; cores.frustumCulled = false;
  lanternDefs.forEach((p, i) => {
    d.position.set(p.x, YARD_Y, p.z); d.rotation.set(0, 0, 0); d.scale.set(1, 1, 1); d.updateMatrix();
    posts.setMatrixAt(i, d.matrix); frames.setMatrixAt(i, d.matrix); cores.setMatrixAt(i, d.matrix);
    const glow = new THREE.Mesh(glowGeo, glowMat);
    glow.position.set(p.x, YARD_Y + 0.035, p.z);
    glow.renderOrder = -4;
    grp.add(glow);
  });
  posts.instanceMatrix.needsUpdate = true; frames.instanceMatrix.needsUpdate = true; cores.instanceMatrix.needsUpdate = true;
  grp.add(posts); grp.add(frames); grp.add(cores);

  /* ---- ⑤ 雪人 ---- */
  const snowman = buildSnowman(T);
  snowman.group.position.set(smPos.x, YARD_Y - 0.06, smPos.z);
  snowman.group.rotation.y = 0.42;
  snowman.group.scale.setScalar(0.98);
  grp.add(snowman.group);

  /* ---- ⑥ 树后木栅栏（142°–218° 弧段）：方柱 + 两道横档 + 尖头栅栏板 ---- */
  const FENCE_N = 11, FENCE_R = 14.4;
  const fenceMat = new THREE.MeshBasicMaterial({ vertexColors: true });
  const fPostParts = [];
  const fPost = new THREE.BoxGeometry(0.16, 1.2, 0.16); fPost.translate(0, 0.6, 0);
  fPostParts.push(bakeLight(fPost, { ambient: 0.34, diffuse: 0.55, rim: 0.15, bounce: 0.08, albedo: woodAlbedo }));
  const fCap = new THREE.ConeGeometry(0.135, 0.12, 4); fCap.rotateY(Math.PI / 4); fCap.translate(0, 1.26, 0);
  fPostParts.push(bakeLight(fCap, { ambient: 0.36, diffuse: 0.55, rim: 0.2, albedo: [0.26, 0.17, 0.105] }));
  const fPostGeo = mergeColored(fPostParts);
  const fRailGeo = bakeLight(new THREE.BoxGeometry(0.06, 0.1, 1), { ambient: 0.34, diffuse: 0.55, rim: 0.1, bounce: 0.06, albedo: woodAlbedo });
  // 栅栏板：厚 0.035（局部 x）× 宽 0.085（局部 z，沿栅栏方向），顶端削成四棱尖
  const pkBody = new THREE.BoxGeometry(0.035, 0.86, 0.085); pkBody.translate(0, 0.43, 0);
  const pkTip = new THREE.ConeGeometry(0.085, 0.14, 4); pkTip.rotateY(Math.PI / 4); pkTip.scale(0.3, 1, 0.72); pkTip.translate(0, 0.93, 0);
  const picketGeo = bakeLight(mergeColored([pkBody, pkTip]), { ambient: 0.34, diffuse: 0.55, rim: 0.14, bounce: 0.06, albedo: [0.34, 0.23, 0.145] });
  const PICKETS_PER_GAP = 6;
  const fPosts = new THREE.InstancedMesh(fPostGeo, fenceMat, FENCE_N);
  const fRails = new THREE.InstancedMesh(fRailGeo, fenceMat, (FENCE_N - 1) * 2);
  const fPickets = new THREE.InstancedMesh(picketGeo, fenceMat, (FENCE_N - 1) * PICKETS_PER_GAP);
  fPosts.frustumCulled = false; fRails.frustumCulled = false; fPickets.frustumCulled = false;
  const fPts = [];
  for (let i = 0; i < FENCE_N; i++) {
    const a = ((142 + i * 7.6) * Math.PI) / 180;
    const p = { x: Math.sin(a) * FENCE_R, z: Math.cos(a) * FENCE_R };
    fPts.push(p);
    d.position.set(p.x, YARD_Y - 0.04, p.z); d.rotation.set(0, -a, 0); d.scale.set(1, 1, 1); d.updateMatrix();
    fPosts.setMatrixAt(i, d.matrix);
  }
  let fri = 0, pki = 0;
  for (let i = 0; i < FENCE_N - 1; i++) {
    const p0 = fPts[i], p1 = fPts[i + 1];
    const mx = (p0.x + p1.x) / 2, mz = (p0.z + p1.z) / 2;
    const len = Math.hypot(p1.x - p0.x, p1.z - p0.z);
    const yaw = Math.atan2(p1.x - p0.x, p1.z - p0.z);
    for (const h of [0.42, 0.84]) {
      d.position.set(mx, YARD_Y + h, mz); d.rotation.set(0, yaw, 0); d.scale.set(1, 1, len + 0.08); d.updateMatrix();
      fRails.setMatrixAt(fri++, d.matrix);
    }
    for (let k = 0; k < PICKETS_PER_GAP; k++) {
      const t = (k + 1) / (PICKETS_PER_GAP + 1);
      const px = p0.x + (p1.x - p0.x) * t, pz = p0.z + (p1.z - p0.z) * t;
      const hgt = rand(0.92, 1.05);   // 板高略有参差，不像工业制品
      d.position.set(px, YARD_Y - 0.04, pz); d.rotation.set(0, yaw, 0); d.scale.set(1, hgt, 1); d.updateMatrix();
      fPickets.setMatrixAt(pki++, d.matrix);
    }
  }
  fPosts.instanceMatrix.needsUpdate = true; fRails.instanceMatrix.needsUpdate = true; fPickets.instanceMatrix.needsUpdate = true;
  grp.add(fPosts); grp.add(fRails); grp.add(fPickets);

  /* ---- ⑦ 屋顶与柱顶的积雪（和雪地同一套雪色，随主题变化） ---- */
  const snowCapMat = new THREE.MeshBasicMaterial({ vertexColors: true, color: snowTone(T, 0.88) });
  const roofSnowGeo = bakeLight(new THREE.ConeGeometry(0.31, 0.1, 4).rotateY(Math.PI / 4).translate(0, 2.5, 0), { ambient: 0.62, diffuse: 0.4, rim: 0.1, bounce: 0.04, albedo: [0.9, 0.94, 1.0] });
  const roofSnows = new THREE.InstancedMesh(roofSnowGeo, snowCapMat, LN);
  lanternDefs.forEach((p, i) => {
    d.position.set(p.x, YARD_Y, p.z); d.rotation.set(0, 0, 0); d.scale.set(1, 1, 1); d.updateMatrix();
    roofSnows.setMatrixAt(i, d.matrix);
  });
  roofSnows.instanceMatrix.needsUpdate = true; roofSnows.frustumCulled = false;
  const postSnowGeo = bakeLight(new THREE.SphereGeometry(1, 10, 7).scale(0.12, 0.075, 0.12).translate(0, 1.31, 0), { ambient: 0.62, diffuse: 0.4, rim: 0.1, bounce: 0.04, albedo: [0.9, 0.94, 1.0] });
  const postSnows = new THREE.InstancedMesh(postSnowGeo, snowCapMat, FENCE_N);
  for (let i = 0; i < FENCE_N; i++) {
    const a = ((142 + i * 7.6) * Math.PI) / 180;
    d.position.set(fPts[i].x, YARD_Y - 0.04, fPts[i].z); d.rotation.set(0, -a, 0); d.scale.set(1, 1, 1); d.updateMatrix();
    postSnows.setMatrixAt(i, d.matrix);
  }
  postSnows.instanceMatrix.needsUpdate = true; postSnows.frustumCulled = false;
  grp.add(roofSnows); grp.add(postSnows);

  /* ---- ⑧ 接触阴影：松树 / 灯笼 / 雪人 / 礼盒脚下一圈柔和的冷色暗影，把物件按在雪地上 ---- */
  const shadowTex = (() => {
    const sc2 = document.createElement("canvas"); sc2.width = 128; sc2.height = 128;
    const sx = sc2.getContext("2d");
    const sg = sx.createRadialGradient(64, 64, 4, 64, 64, 64);
    sg.addColorStop(0, "rgba(0,0,0,0.92)");
    sg.addColorStop(0.42, "rgba(0,0,0,0.60)");
    sg.addColorStop(0.78, "rgba(0,0,0,0.15)");
    sg.addColorStop(1, "rgba(0,0,0,0)");
    sx.fillStyle = sg; sx.fillRect(0, 0, 128, 128);
    return new THREE.CanvasTexture(sc2);
  })();
  const shadowDefs = [];
  // 影子整体向月光反方向（-x, -z）偏一点：既交代光源方向，又不像贴纸一样居中
  pineDefs.forEach((p) => shadowDefs.push({ x: p.x - 0.55 * p.sc, z: p.z - 0.36 * p.sc, rx: 1.55 * p.sc, rz: 1.02 * p.sc }));
  lanternDefs.forEach((p) => shadowDefs.push({ x: p.x - 0.26, z: p.z - 0.18, rx: 0.62, rz: 0.46 }));
  shadowDefs.push({ x: smPos.x - 0.76, z: smPos.z - 0.49, rx: 1.85, rz: 1.36 });
  ground.forEach((g2) => shadowDefs.push({ x: g2.x - 0.24 * g2.sz, z: g2.z - 0.16 * g2.sz, rx: 0.66 * g2.sz, rz: 0.54 * g2.sz }));
  const shadowMat = new THREE.MeshBasicMaterial({
    map: shadowTex, color: 0x0a1220, transparent: true, opacity: 0.55, depthWrite: false,
  });
  const shadowGeo = new THREE.PlaneGeometry(2, 2); shadowGeo.rotateX(-Math.PI / 2);
  const shadows = new THREE.InstancedMesh(shadowGeo, shadowMat, shadowDefs.length);
  shadows.frustumCulled = false;
  shadows.renderOrder = -4.9;
  shadowDefs.forEach((sd, i) => {
    d.position.set(sd.x, YARD_Y + 0.03, sd.z); d.rotation.set(0, 0, 0); d.scale.set(sd.rx, 1, sd.rz); d.updateMatrix();
    shadows.setMatrixAt(i, d.matrix);
  });
  shadows.instanceMatrix.needsUpdate = true;
  grp.add(shadows);

  yard = {
    group: grp, moundMat, mounds, gifts, ribbons, giftMat, ribbonMat, giftSlots,
    pines, fairyUniforms, posts, frames, cores, lanternCoreMat, lanternBase, glowMat,
    snowman, fenceMat, snowCapMat,
  };
  paintYard(T);
}

/** 按主题给庭院换色 */
function paintYard(T) {
  if (!yard) return;
  yard.moundMat.color.copy(snowTone(T, 0.78));
  yard.snowCapMat.color.copy(snowTone(T, 0.88));
  yard.snowman.mats.snowMat.color.copy(snowTone(T, 0.7));
  yard.snowman.mats.bandMat.color.setHex(T.gifts[1]);
  yard.snowman.mats.scarfMat.color.setHex(T.gifts[1]);
  yard.snowman.mats.scarfTipMat.color.setHex(T.gifts[1]).multiplyScalar(0.62);
  yard.ribbonMat.color.setHex(T.metal).lerp(_ribbonIvory, 0.72);
  yard.ribbonMat.sheenColor.setHex(T.metal);
  yard.lanternBase.setHex(T.pool);
  yard.glowMat.color.setHex(T.pool);
  if (yard.fairyUniforms) yard.fairyUniforms.uTint.value.setHex(T.lights[0]);
  if (yard.pines) yard.pines.material.color.setHex(T.sky && T.sky.pine !== undefined ? T.sky.pine : 0xffffff);
  const c = new THREE.Color();
  yard.giftSlots.forEach((slot, i) => { c.setHex(T.gifts[slot % T.gifts.length]); yard.gifts.setColorAt(i, c); });
  if (yard.gifts.instanceColor) yard.gifts.instanceColor.needsUpdate = true;
}

/** 灯笼呼吸 + 灯串时间推进 */
function updateYard(time) {
  if (!yard) return;
  const fl = 0.9 + 0.1 * Math.sin(time * 2.3) * Math.sin(time * 1.31 + 1.2);
  yard.lanternCoreMat.color.copy(yard.lanternBase).multiplyScalar(1.55 * fl);
  yard.glowMat.opacity = 0.22 * (0.85 + 0.15 * fl);
  if (yard.fairyUniforms) yard.fairyUniforms.uTime.value = time;
}

function buildTreeRibbons() {
  const SEG = 340;
  const n = RIBBON_DEFS.length;
  const vertCount = n * (SEG + 1) * 2;
  const pos = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const energy = new Float32Array(vertCount);
  const index = [];
  let vi = 0;

  /** 锥面上的一点（含角度），out 为沿半径向外的偏移 */
  const P = (t, phase, turns, out) => {
    const theta = phase + turns * Math.PI * 2 * t;
    const r = coneRadius(t) + out;
    return [Math.cos(theta) * r, TREE_BOTTOM + t * TREE_H, Math.sin(theta) * r, theta];
  };

  for (const def of RIBBON_DEFS) {
    const base = vi;
    for (let s = 0; s <= SEG; s++) {
      const t = s / SEG;
      const c = P(t, def.phase, def.turns, 0.14);
      const e = 0.004;
      const a = P(Math.max(0, t - e), def.phase, def.turns, 0.14);
      const b = P(Math.min(1, t + e), def.phase, def.turns, 0.14);

      // 切线 T
      let tx = b[0] - a[0], ty = b[1] - a[1], tz = b[2] - a[2];
      const tl = Math.hypot(tx, ty, tz) || 1;
      tx /= tl; ty /= tl; tz /= tl;

      // 锥面外法线 N（略向上倾，带子才贴着锥面而不是悬空）
      let nx = Math.cos(c[3]), ny = 0.42, nz = Math.sin(c[3]);
      const nl = Math.hypot(nx, ny, nz) || 1;
      nx /= nl; ny /= nl; nz /= nl;

      // 带宽方向 B = T × N
      let bx = ty * nz - tz * ny, by = tz * nx - tx * nz, bz = tx * ny - ty * nx;
      const bl = Math.hypot(bx, by, bz) || 1;
      bx /= bl; by /= bl; bz /= bl;

      // 底部带宽、顶部收窄
      const half = def.width * (0.5 + 0.5 * (1 - t)) * 0.5;

      pos[vi * 3]     = c[0] + bx * half; pos[vi * 3 + 1]     = c[1] + by * half; pos[vi * 3 + 2]     = c[2] + bz * half;
      uvs[vi * 2]     = 0;                uvs[vi * 2 + 1]     = t;                energy[vi] = def.energy;
      vi++;
      pos[vi * 3]     = c[0] - bx * half; pos[vi * 3 + 1]     = c[1] - by * half; pos[vi * 3 + 2]     = c[2] - bz * half;
      uvs[vi * 2]     = 1;                uvs[vi * 2 + 1]     = t;                energy[vi] = def.energy;
      vi++;
    }
    for (let s = 0; s < SEG; s++) {
      const i0 = base + s * 2, i1 = i0 + 1, i2 = i0 + 2, i3 = i0 + 3;
      index.push(i0, i2, i1, i1, i2, i3);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute("aEnergy", new THREE.BufferAttribute(energy, 1));
  geo.setIndex(index);

  ribbonUniforms = {
    uTime: { value: 0 },
    uFade: { value: 1 },
    uSpread: { value: 0 },
    uEnergy: { value: 0.38 },
    uSweep: { value: 1.2 },
    uC0: { value: new THREE.Color(0x2f6fa8) },
    uC1: { value: new THREE.Color(0x8cc9ea) },
    uC2: { value: new THREE.Color(0xffe6c8) },
    uC3: { value: new THREE.Color(0xffd3a4) },
    uC4: { value: new THREE.Color(0xffb98c) },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms: ribbonUniforms,
    vertexShader: RIBBON_VERT,
    fragmentShader: RIBBON_FRAG,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  treeRoot.add(mesh);
}

/* ------------------------------------------------------------
   枝叶 + 垂坠灯串
   只有螺旋丝带时，树的轮廓是一条光滑的圆锥曲线，像弹簧不像树。
   这里补两层细节：
   - 枝叶：1400 根从锥面向外、略向下垂的细线，根部亮、梢部暗，撑出针叶树的锯齿轮廓；
   - 灯串：80 条从丝带上垂下来的短链，末端与中段各挂一颗暖光灯珠。
   两者都挂在 treeRoot 下随树旋转，手势散开时淡出。
   ------------------------------------------------------------ */
let foliage = null;

function buildTreeFoliage() {
  /* ---- 枝叶（LineSegments） ---- */
  const NB = 2200;
  const bPos = new Float32Array(NB * 2 * 3);
  const bCol = new Float32Array(NB * 2 * 3);
  foliageTs = new Float32Array(NB);
  const c = new THREE.Color();
  for (let i = 0; i < NB; i++) {
    const t = 1 - Math.pow(1 - Math.random(), 0.54);
    foliageTs[i] = t;
    const theta = Math.random() * Math.PI * 2;
    const r0 = coneRadius(t) * 0.9;
    const len = (0.26 + 0.32 * (1 - t)) * rand(0.6, 1.2);
    const droop = len * rand(0.28, 0.55);
    const bx = Math.cos(theta), bz = Math.sin(theta);
    const y0 = TREE_BOTTOM + t * TREE_H + rand(-0.04, 0.04);
    const o = i * 6;
    bPos[o] = bx * r0; bPos[o + 1] = y0; bPos[o + 2] = bz * r0;
    bPos[o + 3] = bx * (r0 + len); bPos[o + 4] = y0 - droop; bPos[o + 5] = bz * (r0 + len);
  }
  foliageColorsArr = bCol;
  paintFoliage();
  const bGeo = new THREE.BufferGeometry();
  bGeo.setAttribute("position", new THREE.BufferAttribute(bPos, 3));
  foliageColorAttr = new THREE.BufferAttribute(bCol, 3);
  bGeo.setAttribute("color", foliageColorAttr);
  const bMat = new THREE.LineBasicMaterial({
    vertexColors: true, transparent: true, opacity: 0.62,
    blending: THREE.NormalBlending, depthWrite: false,
  });
  const branches = new THREE.LineSegments(bGeo, bMat);
  branches.frustumCulled = false;
  treeRoot.add(branches);

  /* ---- 垂坠灯串（折线 + 灯珠） ---- */
  const NG = 44, SEG = 7;
  const gPos = new Float32Array(NG * SEG * 2 * 3);
  const beadPos = [];
  for (let i = 0; i < NG; i++) {
    const t0 = rand(0.16, 0.92);
    const k = i % RIBBON_PHASES.length;
    const theta = RIBBON_PHASES[k] + RIBBON_TURNS * Math.PI * 2 * t0;
    const r0 = coneRadius(t0) + 0.12;
    const y0 = TREE_BOTTOM + t0 * TREE_H;
    const len = rand(0.45, 0.95);
    // 自然垂坠弧线：顺着枝梢微斜向外鼓再收梢，不再是 SEG=3 的硬折线
    const twist = rand(-0.12, 0.12);
    const pts = [];
    for (let j = 0; j <= SEG; j++) {
      const u = j / SEG;
      const r = r0 + 0.22 * Math.sin(u * Math.PI * 0.85) - 0.06 * u;
      const th = theta + twist * u * u;
      pts.push([Math.cos(th) * r, y0 - len * u, Math.sin(th) * r]);
    }
    for (let j = 0; j < SEG; j++) {
      const o = (i * SEG + j) * 6;
      gPos[o] = pts[j][0]; gPos[o + 1] = pts[j][1]; gPos[o + 2] = pts[j][2];
      gPos[o + 3] = pts[j + 1][0]; gPos[o + 4] = pts[j + 1][1]; gPos[o + 5] = pts[j + 1][2];
    }
    beadPos.push(pts[SEG][0], pts[SEG][1], pts[SEG][2]);
    beadPos.push(pts[SEG - 1][0], pts[SEG - 1][1], pts[SEG - 1][2]);
  }
  const gGeo = new THREE.BufferGeometry();
  gGeo.setAttribute("position", new THREE.BufferAttribute(gPos, 3));
  const gMat = new THREE.LineBasicMaterial({
    color: 0xd9b77a, transparent: true, opacity: 0.34,
    blending: THREE.AdditiveBlending, depthWrite: false,
  });
  const garlands = new THREE.LineSegments(gGeo, gMat);
  garlands.frustumCulled = false;
  treeRoot.add(garlands);

  const beadGeo = new THREE.BufferGeometry();
  beadGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(beadPos), 3));
  const beadMat = new THREE.PointsMaterial({
    color: 0xffd898, size: 0.14, map: photoGlowTexture(),
    transparent: true, opacity: 0.68, blending: THREE.AdditiveBlending,
    depthWrite: false, sizeAttenuation: true,
  });
  const beads = new THREE.Points(beadGeo, beadMat);
  beads.frustumCulled = false;
  treeRoot.add(beads);

  foliage = { branches, garlands, beads };
}

/* ------------------------------------------------------------
   实体针叶树冠（xmas-v12）
   原来树身只有 900 根加色线 + 16000 颗加色粒子 + 6 条丝带，全是 depthWrite:false 的
   半透明叠加，近看是发光渔网、树身一片白雾。这里补 14 层枝瓣起伏的深松绿针叶裙层：
   - Lambert 材质受场景月光/暖光/顶星点光照，枝尖朝向与背光面有真实明暗；
   - 顶点色烘入裙层遮蔽与枝尖少量雪霜，枝瓣之间形成自然深浅层次；
   - 透明排序排在最前（renderOrder = -1）并写深度，把树背面的粒子与丝带逐像素挡住；
   - 随散开手势按 vis 淡出，保留原有「张开散开成星光」交互。
   ------------------------------------------------------------ */
let treeCanopy = null;
function buildTreeCanopy() {
  const TIERS = 14, ROWS = 5;
  const parts = [];
  let seed = 20261224;
  const crand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const cDeep = new THREE.Color(0x133822), cFresh = new THREE.Color(0x2b6a40);
  const cFrost = new THREE.Color(0xa8cbb4), cCore = new THREE.Color(0x0a1e11);
  const tmpC = new THREE.Color();

  for (let k = 0; k < TIERS; k++) {
    const hemT = 0.05 + (k / (TIERS - 1)) * 0.885;   // 0.05 ~ 0.935，最低枝离地约 0.5 单位
    const hemY = TREE_BOTTOM + hemT * TREE_H;
    const hemR = (coneRadius(hemT) + 0.06) * (0.98 + 0.04 * crand());
    // 每层裙顶贴着外锥面收上去，最高不超过 t=0.985（顶星托柄正好落在绿尖上）
    const tTop = Math.min(0.985, hemT + 0.095);
    const rInner = Math.max(0.012, coneRadius(tTop) * 0.72);   // 顶圈收紧包住松尖，不露出平顶圆环
    const B = Math.round(30 + 14 * (1 - hemT));      // 主枝数 30~44，更细密的枝瓣
    const ph = k * 2.399963 + crand() * 0.6;
    const seg = B * 4;
    const pos = [], idx = [], metaF = [], metaTip = [];

    for (let j = 0; j <= ROWS; j++) {
      const f = j / ROWS;
      const tAtY = lerp(hemT, tTop, f);
      const rCone = coneRadius(tAtY);
      const lobeAmp = 1 - f * 0.86;
      for (let i = 0; i < seg; i++) {
        const th = (i / seg) * Math.PI * 2;
        const a1 = B * th + ph;
        const tip = Math.pow(0.5 + 0.5 * Math.cos(a1), 1.25);
        const sub = Math.sin((B * 3) * th + ph * 2.3) * 0.5 + 0.5;      // 每主枝 3 根侧枝
        const needle = Math.sin((B * 7) * th + ph * 5.1) * 0.5 + 0.5;   // 细针叶齿
        // 外轮廓从裙边外沿（hemR 略外展）平滑收向该高度的锥面内径
        const rBase = lerp(rInner, rCone * 0.97 + 0.06, Math.pow(1 - f, 0.85)) * 0.5
                    + lerp(coneRadius(tAtY), hemR, 1 - f) * 0.5;
        const lobe = 1 + ((tip - 0.45) * 0.115 + (sub - 0.5) * 0.065 + (needle - 0.5) * 0.04) * lobeAmp;
        const rr = rBase * lobe;
        const yy = hemY + (TREE_BOTTOM + tTop * TREE_H - hemY) * f
                 - 0.06 * hemR * Math.pow(1 - f, 2) * (0.4 + 0.6 * tip)
                 + (sub - 0.5) * 0.05 * (1 - f);
        pos.push(Math.cos(th) * rr, yy, Math.sin(th) * rr);
        metaF.push(f); metaTip.push(tip);
      }
    }
    for (let j = 0; j < ROWS; j++) {
      for (let i = 0; i < seg; i++) {
        const a = j * seg + i, b = j * seg + (i + 1) % seg, c = a + seg, d = b + seg;
        idx.push(a, c, b, b, c, d);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();

    // 顶点色：外枝尖鲜亮、裙层深处与枝间凹谷压暗，朝上枝尖带一点薄霜
    const nor = g.attributes.normal, cnt = nor.count;
    const col = new Float32Array(cnt * 3);
    for (let i = 0; i < cnt; i++) {
      const f = metaF[i], tip = metaTip[i];
      const ny = nor.getY(i);
      const ao = (0.52 + 0.48 * (1 - f)) * (0.74 + 0.26 * tip);
      const shade = ao * (0.88 + 0.22 * smoothstep(-0.2, 0.8, ny));
      tmpC.copy(cDeep).lerp(cFresh, clamp(0.2 + 0.45 * tip + 0.2 * (1 - f))).multiplyScalar(shade);
      const frost = smoothstep(0.35, 0.9, ny) * (1 - f) * tip * 0.26;
      tmpC.lerp(cFrost, frost);
      col[i * 3] = tmpC.r; col[i * 3 + 1] = tmpC.g; col[i * 3 + 2] = tmpC.b;
    }
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    parts.push(g);
  }

  // 内芯锥：深墨绿实芯，彻底封死裙层缝隙的透光针孔
  const coreGeo = new THREE.ConeGeometry(coneRadius(0.03) * 0.86, TREE_H * 1.016, 36, 1, false);
  coreGeo.translate(0, TREE_BOTTOM + TREE_H * 0.502, 0);   // 松尖收至树冠顶略上方，伸进托杯与星底，消除平顶切面
  const coreCol = new Float32Array(coreGeo.attributes.position.count * 3);
  for (let i = 0; i < coreGeo.attributes.position.count; i++) {
    coreCol[i * 3] = cCore.r; coreCol[i * 3 + 1] = cCore.g; coreCol[i * 3 + 2] = cCore.b;
  }
  coreGeo.setAttribute("color", new THREE.BufferAttribute(coreCol, 3));
  parts.push(coreGeo);

  const geo = mergeColored(parts);
  geo.computeBoundingSphere();
  const mat = new THREE.MeshLambertMaterial({
    vertexColors: true, side: THREE.DoubleSide, transparent: true, opacity: 1,
  });
  treeCanopy = new THREE.Mesh(geo, mat);
  treeCanopy.frustumCulled = false;
  treeCanopy.renderOrder = -1;   // 先于其它加色粒子/丝带渲染并写入深度，遮挡树背面光效
  treeRoot.add(treeCanopy);
}


/** 生成闪粉粒子的树形坐标：大部分贴着丝带走，少量做锥面针叶与内部体积 */
function spiralTreePoint(i, total) {
  const rnd = Math.random();
  // 按「锥面面积」均匀取样：锥面周长 ∝ (1-t)^0.86，所以 t 的密度也该正比于 (1-t)^0.86。
  const t = 1 - Math.pow(1 - Math.random(), 0.54);
  const baseR = coneRadius(t);
  let angle, r, kind;
  if (rnd < 0.62) {
    // 贴着丝带：与 RIBBON_DEFS 同一组相位与圈数，粒子就是丝带上的闪粉
    const k = i % RIBBON_PHASES.length;
    angle = RIBBON_PHASES[k] + RIBBON_TURNS * Math.PI * 2 * t + rand(-0.05, 0.05);
    r = baseR * (0.97 + 0.06 * Math.random()) + 0.04;
    kind = 0;
  } else if (rnd < 0.86) {
    // 锥面上的稀疏针叶
    angle = Math.random() * Math.PI * 2;
    r = baseR * (0.9 + 0.12 * Math.random());
    kind = 1;
  } else {
    // 锥体内部的体积尘
    angle = Math.random() * Math.PI * 2;
    r = baseR * Math.sqrt(Math.random()) * 0.92;
    kind = 2;
  }
  return { x: Math.cos(angle) * r, y: TREE_BOTTOM + t * TREE_H + rand(-0.06, 0.06), z: Math.sin(angle) * r, t, kind };
}

/* ============================================================
   三、发光粒子系统（GPU 插值，丝滑）
   ============================================================ */
const PARTICLE_COUNT = 16000;

/**
 * 粒子整体能量标定值。
 * 加色混合会把成千上万个粒子累加进同一个像素：单粒子 alpha 看着正常，
 * 2.8 万个叠起来就直接顶到 1.0 被裁掉。改造前实测树身约 28% 的像素是纯白
 * （1240px 宽窗口），五段渐变和挂在树上的照片都被烧没了。
 *
 * 1.05 是配合「线性累加 + bloom + 合成时色调映射」（见 buildComposite）标定的：
 * 树身结构改由发光丝带承担之后，粒子退为丝带上的闪粉，能量要略高于原来
 * （0.9）才闪得出来，同时不至于让丝带区域过曝。改动粒子数 / 尺寸分布 /
 * 丝带亮度 / 相机机位后都需要重新标定。
 */
const TREE_ENERGY = 0.62;

/* ------------------------------------------------------------
   画质档位：28000 粒子 + DPR 2 + 全屏抗锯齿在集显 / 手机上是偏重的组合，
   而原来对所有设备一刀切。现在按设备信号选一个起始档，再由运行期
   帧率看门狗在掉帧时逐级下调。
   ------------------------------------------------------------ */
const QUALITY_TIERS = [
  { name: "high",   particles: PARTICLE_COUNT, dpr: 2,    antialias: true },
  { name: "medium", particles: 10000,           dpr: 1.5,  antialias: true },
  { name: "low",    particles: 6000,            dpr: 1,    antialias: false },
];

/** 按设备信号挑起始档位：移动端 / 低端机直接降档，其余走最高档。 */
function pickInitialTier() {
  const coarse = window.matchMedia?.("(pointer: coarse)").matches;
  const small = Math.min(window.innerWidth, window.innerHeight) <= 820;
  const cores = navigator.hardwareConcurrency || 4;
  const mem = navigator.deviceMemory || 4;
  // 触屏 + 小屏基本就是手机 / 平板，粒子数对这类设备最敏感
  if (coarse && small) return 2;
  if (cores <= 4 || mem <= 4) return 1;
  return 0;
}

/**
 * 可用 ?quality=high|medium|low 手动锁定档位（同时关掉自动降档）。
 * 想在自己机器上对比不同档位、或者排除看门狗干扰时用。
 */
function pinnedTier() {
  const q = new URLSearchParams(location.search).get("quality");
  const i = QUALITY_TIERS.findIndex(t => t.name === q);
  return i < 0 ? null : i;
}

/**
 * ?lite=1：精简模式 —— 给极低端设备 / 省电场景。
 * 强制最低画质档并关闭自动降档，渲染比例再收 15%，同时停掉自动烟花、流星、
 * 雪橇、挂饰风摆与待机镜头漂移（用户手动触发的演出不受影响）。
 */
const LITE_MODE = (() => {
  try {
    const raw = new URLSearchParams(location.search).get("lite");
    return raw !== null && raw !== "0" && raw !== "false";
  } catch (e) { return false; }
})();

const quality = {
  tier: 0,
  particles: 0,
  dpr: 1,
  scale: 1,            // 动态渲染比例：掉帧时先降它（无感），降到下限还慢才降档
  fps: 0,
  auto: true,          // 是否还在由看门狗自动降档
  get name() { return QUALITY_TIERS[this.tier].name; },
};

/**
 * 像素预算：DPR 不再无脑跟到 2，而是同时受总像素数约束。
 * 高分屏按 DPR 2 全量渲染是 500 万像素以上，柔光粒子 + 多趟 bloom + 后处理
 * 直接压垮填充率；这里把绘制缓冲钳在约 260 万像素（1080p 量级），
 * 视觉上几乎无差，GPU 像素工作量却能降一半以上。
 * 再乘上动态渲染比例 quality.scale（1 → 0.72），让看门狗在牺牲粒子 / bloom
 * 之前先把分辨率往下收一点。
 */
const PIXEL_BUDGET = 2.6e6;
function budgetDpr(t) {
  const w = Math.max(1, window.innerWidth), h = Math.max(1, window.innerHeight);
  const cap = Math.sqrt(PIXEL_BUDGET / (w * h));
  const base = Math.max(0.7, Math.min(window.devicePixelRatio || 1, t.dpr, cap));
  return Math.max(0.5, base * (quality.scale || 1));
}

/** 按当前档位 / 窗口尺寸 / 渲染比例重算 quality.dpr，并同步到渲染器与所有按 DPR 缩放的 uniform */
function applyDpr() {
  quality.dpr = budgetDpr(QUALITY_TIERS[quality.tier]);
  if (renderer) renderer.setPixelRatio(quality.dpr);
  if (treeUniforms) treeUniforms.uDpr.value = quality.dpr;
  if (snowUniforms) snowUniforms.uDpr.value = quality.dpr;
  if (starUniforms) starUniforms.uDpr.value = quality.dpr;
  if (glintUniforms) glintUniforms.uDpr.value = quality.dpr;
  if (yard && yard.fairyUniforms) yard.fairyUniforms.uDpr.value = quality.dpr;
  try {
    if (santa && santa.trail && santa.trail.material) santa.trail.material.size = 1.3 * quality.dpr;
  } catch (e) { /* 雪橇尚未构建时忽略 */ }
}

{
  const pinned = pinnedTier();
  quality.tier = LITE_MODE ? 2 : (pinned ?? pickInitialTier());
  quality.auto = !LITE_MODE && pinned === null;
  quality.scale = LITE_MODE ? 0.85 : 1;
  const t = QUALITY_TIERS[quality.tier];
  quality.particles = t.particles;
  quality.dpr = budgetDpr(t);
}

/** 场景线性目标的 MSAA 采样数：高档 4×、中档 2×、低档关（WebGL2 才支持） */
function msaaSamples() {
  if (!renderer || !renderer.capabilities.isWebGL2) return 0;
  return quality.tier === 0 ? 4 : quality.tier === 1 ? 2 : 0;
}

/** 降一档；已是最低档则返回 false。 */
function stepDownQuality() {
  if (quality.tier >= QUALITY_TIERS.length - 1) return false;
  quality.tier++;
  const t = QUALITY_TIERS[quality.tier];
  quality.particles = t.particles;
  quality.scale = 1;              // 降档后重新从满分辨率开始，必要时看门狗再往下收
  applyDpr();
  if (treePoints) treePoints.geometry.setDrawRange(0, quality.particles);
  // MSAA 采样数是渲染目标创建期属性：改完要 dispose 让下一帧按新采样数重建
  if (sceneRT) {
    try {
      const s = msaaSamples();
      if (sceneRT.samples !== s) { sceneRT.samples = s; sceneRT.dispose(); }
    } catch (e) { /* 忽略：最坏情况保持原采样数 */ }
  }
  return true;
}

/**
 * 帧率看门狗：每 2 秒统计一次平均帧率，连续两个窗口低于 42fps 才动手。
 * 两级策略：先把渲染比例按 14% 一档往下收（1 → 0.86 → 0.72，几乎看不出来），
 * 收到 0.72 还慢才降画质档（减粒子 / 关 bloom / 关 MSAA）。
 * 只降不升 —— 升回去容易在临界点来回抖动，反而比稳定在低档更难受。
 */
const RES_MIN = 0.72;
const watchdog = { frames: 0, elapsed: 0, slowWindows: 0 };
function feedWatchdog(dt) {
  if (!quality.auto) return;
  watchdog.frames++;
  watchdog.elapsed += dt;
  if (watchdog.elapsed < 2) return;
  quality.fps = watchdog.frames / watchdog.elapsed;
  watchdog.frames = 0;
  watchdog.elapsed = 0;
  if (quality.fps < 42) {
    if (++watchdog.slowWindows < 2) return;
    if (quality.scale > RES_MIN + 0.001) {
      quality.scale = Math.max(RES_MIN, quality.scale - 0.14);
      applyDpr();
      watchdog.slowWindows = 0;
      console.info(`[quality] 帧率 ${quality.fps.toFixed(0)}fps，渲染分辨率降到 ${(quality.scale * 100).toFixed(0)}%`);
    } else if (stepDownQuality()) {
      watchdog.slowWindows = 0;
      console.info(`[quality] 帧率 ${quality.fps.toFixed(0)}fps，自动降到 ${quality.name} 档`);
    }
  } else {
    watchdog.slowWindows = 0;
  }
}

const VERT = `
  attribute vec3 aTree;
  attribute vec3 aScatter;
  attribute float aSize;
  attribute float aPhase;
  attribute vec3 aColor;
  uniform float uSpread;
  uniform float uTime;
  uniform float uDpr;
  uniform float uFade;
  uniform float uEnergy;
  uniform vec3 uPtr;
  uniform float uPtrAmt;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vec3 pos = mix(aTree, aScatter, uSpread);
    // 散开时的漂浮扰动
    float w = uSpread * 0.5;
    pos.x += sin(uTime * 0.7 + aPhase) * w;
    pos.y += cos(uTime * 0.55 + aPhase) * w;
    pos.z += sin(uTime * 0.65 + aPhase * 1.4) * w;
    // 手势吸引子：附近粒子朝指尖/掌心轻轻聚拢，形成一团跟着手走的光涡
    if (uPtrAmt > 0.001) {
      vec3 dp = uPtr - pos;
      float pull = uPtrAmt * exp(-dot(dp, dp) * 0.022);
      pos += dp * pull * 0.42;
    }
    vColor = aColor;
    vec4 mv = modelViewMatrix * vec4(pos, 1.0);
    gl_PointSize = aSize * uDpr * (72.0 / max(-mv.z, 0.1)) * (1.0 - 0.25 * uSpread);
    // 闪烁 × 整体淡出（OK 文案时粒子隐去）
    float twinkle = 0.55 + 0.45 * sin(uTime * 2.2 + aPhase * 2.0);
    // 能量按粒子尺寸部分归一化：大精灵覆盖的像素面积是平方增长，
    // 不补偿的话 8% 的大亮点会吃掉近一半的叠加能量，把树烧成一片白。
    // 这里只做部分补偿 —— 大粒子仍然是更亮的星点，但不再压倒性过曝。
    float sizeNorm = clamp(1.25 / aSize, 0.4, 1.0);
    vAlpha = twinkle * uFade * uEnergy * sizeNorm;
    gl_Position = projectionMatrix * mv;
  }
`;
const FRAG = `
  precision mediump float;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float d = length(uv);
    if (d > 0.5) discard;
    // 双层辉光：紧致亮核 + 柔和外晕，让粒子像真正的发光星点而非硬白点
    float core = smoothstep(0.17, 0.0, d);              // 中心亮点
    float halo = pow(smoothstep(0.5, 0.0, d), 1.6);     // 外围柔光（指数略高，晕更收）
    float glow = core * 0.8 + halo * 0.42;
    // 亮核处只微微提亮：叠加是累加的，核心若直接洗白，密集处就只剩纯白、
    // 五段渐变全丢。保留本色才能让「深冰蓝 → 银白 → 粉金」在树上读得出来。
    vec3 lit = mix(vColor, vec3(1.0), core * 0.06);
    gl_FragColor = vec4(lit, glow * clamp(vAlpha, 0.0, 1.0));
    // 这两行在渲染到线性浮点目标（见 buildComposite）时会被 three 自动置为
    // NoToneMapping + LinearSRGB，等于空操作；保留是为了让材质在直接上屏的
    // 降级路径下也自洽。
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/* ------------------------------------------------------------
   配色主题：四套，运行时可切（按钮 / T 键）
   每套只换颜色，不动结构：丝带渐变、粒子/枝叶着色、挂饰调色板、
   光环、地面光池、星形、雪、背景与雾。
   ------------------------------------------------------------ */
const THEMES = [
  {
    key: "gold", name: "鎏金",
    ramp: [0x2f6fa8, 0x8cc9ea, 0xffe6c8, 0xffd3a4, 0xffb98c],
    bg: 0x030a10,
    sky: { zenith: 0x010207, mid: 0x040b16, horizon: 0x0c2030, glow: 0xff9a4a, haze: 0x33485f, auroraA: 0x1f8a7a, auroraB: 0x9fe0c8, moon: 0xfff0d2, moonHalo: 0xffd9a0, ridgeFar: 0x08161f, ridgeNear: 0x040c12, ground: 0x0d1c28, groundGlow: 0x9fc6d8, pine: 0xdce6d6 },
    rings: [0xffd9a8, 0xffe6c8, 0xffd2a0, 0xfff1dd],
    pool: 0xffce96,
    star: { color: 0xffd27a, emissive: 0xffb347, light: 0xffc88a, glow: 0xffe0b8, aura: 0xffdcb4 },
    balls: [[0xffc76a, 0.52], [0xd8452f, 0.2], [0xf6ead6, 0.16], [0x1e6f58, 0.12]],
    gifts: [0x1d7a5c, 0xc23a2e, 0xd9a441, 0x2b5a86],
    cane: [0xc0392b, 0xf6ead6],
    lights: [0xffe6b0, 0xffd27a, 0xfff2d8],
    metal: 0xffcf7a,
    pattern: [0x8e1f1a, 0xe8c27a],
    snow: 0xfff2e0,
    firework: [0xffd27a, 0xffb347, 0xffe6c8, 0xff8a5c],
  },
  {
    key: "midnight", name: "星夜",
    ramp: [0x1b3b8a, 0x4f7fd6, 0xc9dcff, 0xdfe9ff, 0xffffff],
    bg: 0x04070f,
    sky: { zenith: 0x01020c, mid: 0x040b1e, horizon: 0x0a1c3a, glow: 0x5f8cff, haze: 0x3d5690, auroraA: 0x3a6fd0, auroraB: 0x8fe0ff, moon: 0xeef4ff, moonHalo: 0x9fc2ff, ridgeFar: 0x071230, ridgeNear: 0x030918, ground: 0x0b1830, groundGlow: 0x9fc2ff, pine: 0xb6c9f5 },
    rings: [0x9fc2ff, 0xc4d9ff, 0x7fa8f0, 0xe3ecff],
    pool: 0x8fb6ff,
    star: { color: 0xdfe9ff, emissive: 0x9fc2ff, light: 0xbcd4ff, glow: 0xd8e6ff, aura: 0xc4d9ff },
    balls: [[0xdfe9ff, 0.45], [0x8fb6ff, 0.25], [0x5c7fd6, 0.2], [0xf6f8ff, 0.1]],
    gifts: [0x2b4a8a, 0x5c7fd6, 0x9fc2ff, 0x1b2c5c],
    cane: [0x4f7fd6, 0xeaf1ff],
    lights: [0xdfe9ff, 0xbfe0ff, 0xffffff],
    metal: 0xdfe9ff,
    pattern: [0x1b3b8a, 0xc9dcff],
    snow: 0xeef4ff,
    firework: [0x9fc2ff, 0xd8e6ff, 0x6fa0ff, 0xffffff],
  },
  {
    key: "classic", name: "经典",
    ramp: [0x0f5132, 0x2e8b57, 0xf6f1e0, 0xffd9a0, 0xffb347],
    bg: 0x050b07,
    sky: { zenith: 0x010604, mid: 0x04100a, horizon: 0x0c2216, glow: 0xffa850, haze: 0x33563c, auroraA: 0x2a9a52, auroraB: 0xcfe8a0, moon: 0xfff2d8, moonHalo: 0xffd28a, ridgeFar: 0x08180f, ridgeNear: 0x040c07, ground: 0x0c1c14, groundGlow: 0xb8d8a8, pine: 0xcfe8c2 },
    rings: [0xffd9a0, 0xffe9c4, 0xf2c76b, 0xfff3d9],
    pool: 0xffc27a,
    star: { color: 0xffd76a, emissive: 0xffb02e, light: 0xffc46a, glow: 0xffe2a8, aura: 0xffd28a },
    balls: [[0xd6452f, 0.4], [0xf2c76b, 0.34], [0x1e7a4f, 0.16], [0xf6ead6, 0.1]],
    gifts: [0xb02a20, 0x1d7a5c, 0xd9a441, 0x8f1f18],
    cane: [0xc0392b, 0xf6f1e0],
    lights: [0xffe6a8, 0xffd27a, 0xfff3d0],
    metal: 0xffd76a,
    pattern: [0x0f5132, 0xf2c76b],
    snow: 0xffffff,
    firework: [0xffd76a, 0xff5a3c, 0xfff0c8, 0x7fe0a8],
  },
  {
    key: "rose", name: "樱粉",
    ramp: [0x6a4a7a, 0xc79ad6, 0xffe4ee, 0xffc2d4, 0xffa6c0],
    bg: 0x0d0710,
    sky: { zenith: 0x05030c, mid: 0x10081a, horizon: 0x26102c, glow: 0xff7fa8, haze: 0x5a4478, auroraA: 0xa87ab8, auroraB: 0xffb6d0, moon: 0xffeef2, moonHalo: 0xffc2d4, ridgeFar: 0x1a0b20, ridgeNear: 0x0c0512, ground: 0x24142c, groundGlow: 0xffc2d4, pine: 0xefd0dd },
    rings: [0xffc9d8, 0xffdde8, 0xf5b0c4, 0xfff0f4],
    pool: 0xffb6c8,
    star: { color: 0xffd0dc, emissive: 0xff8fb0, light: 0xffb6c8, glow: 0xffdce6, aura: 0xffc6d6 },
    balls: [[0xffb6c8, 0.45], [0xf6ead6, 0.25], [0xc79ad6, 0.18], [0xd6452f, 0.12]],
    gifts: [0xd07a94, 0xc79ad6, 0xf6ead6, 0x9a5a78],
    cane: [0xd07a94, 0xffe4ee],
    lights: [0xffdce6, 0xffc2d4, 0xffffff],
    metal: 0xffd0dc,
    pattern: [0xb85a78, 0xffe4ee],
    snow: 0xfff0f4,
    firework: [0xffb6c8, 0xffdce6, 0xff8fb0, 0xffffff],
  },
];
let themeIndex = 0;
try {
  // 分享链接 / 礼物制作器可以用 ?theme=gold|midnight|classic|rose 指定配色，优先级高于本地记住的
  const qTheme = new URLSearchParams(location.search).get("theme");
  const qi = qTheme ? THEMES.findIndex((t) => t.key === qTheme) : -1;
  if (qi >= 0) {
    themeIndex = qi;
  } else {
    const saved = localStorage.getItem("xmas-theme");
    const i = THEMES.findIndex((t) => t.key === saved);
    if (i >= 0) themeIndex = i;   // 记住上次选的配色
  }
} catch (e) { /* 忽略 */ }

/* ---- 主题转场：换主题时把所有颜色在 0.9 秒内插值过去，而不是硬切 ----
   四套主题结构完全同构（颜色全是 0xRRGGBB 整数、balls 是 [色, 权重]），
   所以可以逐字段混色：theme() 在转场期间返回插值出来的中间主题，
   所有按 theme() 取色的 paint* 函数不用改一行就自动跟着渐变。 */
let themeBlend = null;   // { from, to, mix, k }
const cloneTheme = (T) => JSON.parse(JSON.stringify(T));
function mixHex(a, b, k) {
  if (a === b) return a;
  const ar = (a >> 16) & 255, ag = (a >> 8) & 255, ab = a & 255;
  const br = (b >> 16) & 255, bg = (b >> 8) & 255, bb = b & 255;
  return (Math.round(ar + (br - ar) * k) << 16) | (Math.round(ag + (bg - ag) * k) << 8) | Math.round(ab + (bb - ab) * k);
}
/** 把 a→b 按 k 插值写进 o（o 是预分配的、与主题同构的对象） */
function mixThemeInto(o, a, b, k) {
  o.key = b.key; o.name = b.name;
  o.bg = mixHex(a.bg, b.bg, k);
  o.pool = mixHex(a.pool, b.pool, k);
  o.metal = mixHex(a.metal, b.metal, k);
  o.snow = mixHex(a.snow, b.snow, k);
  for (let i = 0; i < o.ramp.length; i++) o.ramp[i] = mixHex(a.ramp[i], b.ramp[i], k);
  for (let i = 0; i < o.rings.length; i++) o.rings[i] = mixHex(a.rings[i], b.rings[i], k);
  for (let i = 0; i < o.gifts.length; i++) o.gifts[i] = mixHex(a.gifts[i], b.gifts[i], k);
  for (let i = 0; i < o.cane.length; i++) o.cane[i] = mixHex(a.cane[i], b.cane[i], k);
  for (let i = 0; i < o.lights.length; i++) o.lights[i] = mixHex(a.lights[i], b.lights[i], k);
  for (let i = 0; i < o.pattern.length; i++) o.pattern[i] = mixHex(a.pattern[i], b.pattern[i], k);
  for (let i = 0; i < o.firework.length; i++) o.firework[i] = mixHex(a.firework[i], b.firework[i], k);
  for (let i = 0; i < o.balls.length; i++) o.balls[i][0] = mixHex(a.balls[i][0], b.balls[i][0], k);
  for (const key in o.sky) o.sky[key] = mixHex(a.sky[key], b.sky[key], k);
  for (const key in o.star) o.star[key] = mixHex(a.star[key], b.star[key], k);
  return o;
}
const theme = () => (themeBlend ? themeBlend.mix : THEMES[themeIndex]);

// 换主题时需要就地重算颜色的几处（构建时存下来）
let treeColorsArr = null, treeColorAttr = null, treeTs = null, treeKinds = null;
let foliageColorsArr = null, foliageColorAttr = null, foliageTs = null;
let ringMats = [], poolMat = null, starMat = null;

const _tc = new THREE.Color(), _tc2 = new THREE.Color();
function treeColor(t, out = _tc) {
  const r = theme().ramp;
  const c = out, d = _tc2;
  if (t < 0.28) c.setHex(r[0]).lerp(d.setHex(r[1]), smoothstep(0, 0.28, t));
  else if (t < 0.55) c.setHex(r[1]).lerp(d.setHex(r[2]), smoothstep(0.28, 0.55, t));
  else if (t < 0.82) c.setHex(r[2]).lerp(d.setHex(r[3]), smoothstep(0.55, 0.82, t));
  else c.setHex(r[3]).lerp(d.setHex(r[4]), smoothstep(0.82, 1, t));
  c.offsetHSL(rand(-0.012, 0.012), rand(-0.035, 0.035), rand(-0.05, 0.07));
  return c;
}

// 换色路径复用的临时对象（主题转场期间每帧调用一次 paintThemeColors）
const _paintCol = new THREE.Color();
const _paintDirty = new Set();

/** 粒子着色：按 t 取色 + 按类型分级亮度 + 顶部收光（与构建时同一套规则） */
function paintTreeParticles() {
  if (!treeColorsArr) return;
  const c = _paintCol;
  for (let i = 0; i < PARTICLE_COUNT; i++) {
    const t = treeTs[i];
    c.copy(treeColor(t));
    const gain = (treeKinds[i] === 0 ? 0.92 : treeKinds[i] === 1 ? 0.46 : 0.06)
      * (0.62 + 0.34 * (1 - smoothstep(0.58, 0.98, t)));
    treeColorsArr[i * 3] = c.r * gain; treeColorsArr[i * 3 + 1] = c.g * gain; treeColorsArr[i * 3 + 2] = c.b * gain;
  }
  if (treeColorAttr) treeColorAttr.needsUpdate = true;
}

/** 枝叶着色：根部亮、梢部暗 */
let _needleRootCol = null, _needleTipCol = null;
function paintFoliage() {
  if (!foliageColorsArr) return;
  if (!_needleRootCol) { _needleRootCol = new THREE.Color(); _needleTipCol = new THREE.Color(); }
  for (let i = 0; i < foliageTs.length; i++) {
    const t = foliageTs[i];
    const k = 0.78 + 0.32 * (1 - t);   // 下枝略深、上枝略鲜，普通混合下呈现针叶深浅而不是白光
    _needleRootCol.setHex(0x173e26).multiplyScalar(k);
    _needleTipCol.setHex(0x4c8f5c).multiplyScalar(k);
    const o = i * 6;
    foliageColorsArr[o] = _needleRootCol.r; foliageColorsArr[o + 1] = _needleRootCol.g; foliageColorsArr[o + 2] = _needleRootCol.b;
    foliageColorsArr[o + 3] = _needleTipCol.r * 0.86; foliageColorsArr[o + 4] = _needleTipCol.g * 0.86; foliageColorsArr[o + 5] = _needleTipCol.b * 0.86;
  }
  if (foliageColorAttr) foliageColorAttr.needsUpdate = true;
}

/** 按主题调色板重上色；pulseFn 可选，返回亮度倍率（演出光波用） */
function paintOrnaments(pulseFn) {
  if (!ornaments) return;
  const T = theme();
  const c = _paintCol;
  const dirty = _paintDirty;
  dirty.clear();
  for (const d of ornaments.data) {
    if (!d.colorMesh) continue;
    const pal = d.colorMesh === ornaments.gifts ? T.gifts : d.colorMesh === ornaments.lights ? T.lights : T.balls;
    const slot = d.slot % pal.length;
    c.setHex(Array.isArray(pal[slot]) ? pal[slot][0] : pal[slot]);
    if (d.colorMesh === ornaments.lights && ornaments.lightBase) {
      const o = d.i * 3;
      ornaments.lightBase[o] = c.r; ornaments.lightBase[o + 1] = c.g; ornaments.lightBase[o + 2] = c.b;
    }
    if (pulseFn) { const k = pulseFn(d); if (k !== 1) c.multiplyScalar(k); }
    d.colorMesh.setColorAt(d.i, c);
    dirty.add(d.colorMesh);
  }
  for (const m of dirty) if (m.instanceColor) m.instanceColor.needsUpdate = true;
}

/** 两张按主题重绘的贴图（拐杖糖 / 彩绘球）缓存起来：来回切主题不必重复画 canvas */
const _themeTexCache = new Map();
function themeTexture(kind, T, make) {
  const key = kind + ":" + T.key;
  let tex = _themeTexCache.get(key);
  if (!tex) { tex = make(T); _themeTexCache.set(key, tex); }
  return tex;
}

/** 按一份主题（可能是转场中的插值主题）把所有颜色刷一遍 */
function paintThemeColors(T) {
  if (ribbonUniforms) {
    ribbonUniforms.uC0.value.setHex(T.ramp[0]);
    ribbonUniforms.uC1.value.setHex(T.ramp[1]);
    ribbonUniforms.uC2.value.setHex(T.ramp[2]);
    ribbonUniforms.uC3.value.setHex(T.ramp[3]);
    ribbonUniforms.uC4.value.setHex(T.ramp[4]);
  }
  paintTreeParticles();
  paintFoliage();
  ringMats.forEach((m, i) => m.color.setHex(T.rings[i % T.rings.length]));
  if (poolMat) poolMat.color.setHex(T.pool);
  if (starMat) {
    starMat.color.setHex(T.star.color);
    starMat.emissive.setHex(T.star.emissive);
  }
  if (heartLight) heartLight.color.setHex(T.star.light);
  paintLights(T);
  if (heartGlow) heartGlow.material.color.setHex(T.star.glow);
  if (heartAura) heartAura.material.color.setHex(T.star.aura);
  if (heartFlare) heartFlare.material.color.setHex(T.star.glow);
  paintOrnaments(null);
  if (ornaments) {
    ornaments.capMat.color.setHex(T.metal);
    ornaments.ribbonMat.color.setHex(T.metal).lerp(_ribbonIvory, 0.72);
    ornaments.ribbonMat.sheenColor.setHex(T.metal);
    if (ornaments.threadMat) ornaments.threadMat.color.setHex(T.metal);
  }
  paintSky(T);
  paintYard(T);
  paintSanta(T);
  paintReveal(T);
  if (snowUniforms) snowUniforms.uColor.value.setHex(T.snow);
  if (scene) {
    scene.background.setHex(T.bg);
    if (scene.fog) scene.fog.color.setHex(T.sky && T.sky.horizon !== undefined ? T.sky.horizon : T.bg);
  }
}

const THEME_FADE_DUR = 0.9;
function applyTheme(index, opts = {}) {
  const next = ((index % THEMES.length) + THEMES.length) % THEMES.length;
  const prevT = theme();          // 若上一轮转场还没走完，从当前插值出来的中间态接着走
  const instant = !!opts.instant || REDUCED_MOTION || !booted || next === themeIndex;
  themeIndex = next;
  const T = THEMES[themeIndex];
  // 贴图没法插值：立刻换成新主题的那两张
  if (ornaments) {
    ornaments.caneMat.map = themeTexture("cane", T, caneTexture);
    ornaments.patternMat.map = themeTexture("pattern", T, baublePatternTexture);
  }
  if (instant) {
    themeBlend = null;
    paintThemeColors(T);
  } else {
    themeBlend = { from: cloneTheme(prevT), to: T, mix: cloneTheme(T), k: 0 };
    mixThemeInto(themeBlend.mix, themeBlend.from, T, 0);
    paintThemeColors(themeBlend.mix);
  }
  try { localStorage.setItem("xmas-theme", T.key); } catch (e) { /* 忽略 */ }
  bus.emit("theme:changed", T);
}

function buildTreeParticles() {
  const geo = new THREE.BufferGeometry();
  const tree = new Float32Array(PARTICLE_COUNT * 3);
  const scatter = new Float32Array(PARTICLE_COUNT * 3);
  const colors = new Float32Array(PARTICLE_COUNT * 3);
  const sizes = new Float32Array(PARTICLE_COUNT);
  const phases = new Float32Array(PARTICLE_COUNT);
  // 记下每粒子的高度与类型：换主题时要按同一套规则重算颜色
  treeTs = new Float32Array(PARTICLE_COUNT);
  treeKinds = new Uint8Array(PARTICLE_COUNT);

  for (let i = 0; i < PARTICLE_COUNT; i++) {
    const tp = spiralTreePoint(i, PARTICLE_COUNT);
    const sc = scatterPoint();
    tree[i * 3] = tp.x; tree[i * 3 + 1] = tp.y; tree[i * 3 + 2] = tp.z;
    scatter[i * 3] = sc.x; scatter[i * 3 + 1] = sc.y; scatter[i * 3 + 2] = sc.z;
    treeTs[i] = tp.t; treeKinds[i] = tp.kind;
    // 大小分层：多数细密星点 + 少量较大亮点，制造闪烁层次
    sizes[i] = Math.random() < 0.08 ? rand(2.2, 3.4) : rand(0.7, 1.7);
    phases[i] = rand(0, Math.PI * 2);
  }
  treeColorsArr = colors;
  paintTreeParticles();

  // position 与 aTree 复用同一个 BufferAttribute：three 的 WebGLAttributes 以
  // attribute 对象为键缓存 GL buffer，共用实例只上传一份，省掉 28000×3×4 ≈ 336 KB
  // 的重复显存。position 仍需存在，渲染器靠它决定绘制顶点数。
  const treeAttr = new THREE.BufferAttribute(tree, 3);
  geo.setAttribute("position", treeAttr);
  geo.setAttribute("aTree", treeAttr);
  geo.setAttribute("aScatter", new THREE.BufferAttribute(scatter, 3));
  treeColorAttr = new THREE.BufferAttribute(colors, 3);
  geo.setAttribute("aColor", treeColorAttr);
  geo.setAttribute("aSize", new THREE.BufferAttribute(sizes, 1));
  geo.setAttribute("aPhase", new THREE.BufferAttribute(phases, 1));

  treeUniforms = {
    uSpread: { value: 0 },
    uTime: { value: 0 },
    uDpr: { value: quality.dpr },
    uFade: { value: 1 },
    // 整体能量标定：加色混合会把成千上万个粒子累加在一起，单粒子看着正常、
    // 叠起来就过曝成一片白。uEnergy 就是用来把「累加后的和」拉回可读区间的
    // 那一个旋钮，数值由 analyze 截图实测标定（见 OPTIMIZATION.md）。
    uEnergy: { value: TREE_ENERGY },
    // 手势吸引子：uPtr 是树根局部坐标里的目标点，uPtrAmt 是吸引强度（0=关闭）
    uPtr: { value: new THREE.Vector3(0, 4, 0) },
    uPtrAmt: { value: 0 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms: treeUniforms,
    vertexShader: VERT,
    fragmentShader: FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  treePoints = new THREE.Points(geo, mat);
  treePoints.frustumCulled = false;
  // 粒子按 i 随机取 t（高度），所以用 drawRange 截断前 N 个 = 整棵树均匀抽稀，
  // 画质降级时可以逐级减粒子而不必重建几何体。
  geo.setDrawRange(0, quality.particles);
  treeRoot.add(treePoints);
}

/** 底部同心光环 */
function buildGroundRings() {
  ringGroup = new THREE.Group();
  const radii = [2.6, 3.4, 4.3, 5.4];
  const glowTex = radialTexture("rgba(255,255,255,0.95)", "rgba(255,255,255,0.35)", "rgba(255,255,255,0)");
  radii.forEach((radius, ri) => {
    const count = 500;   // 点阵从 900+ 减到 500：剩下的闪光交给下面的柔环面片
    const pos = new Float32Array(count * 3);
    const sizes = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + rand(-0.01, 0.01);
      const r = radius + rand(-0.12, 0.12);
      pos[i * 3] = Math.cos(a) * r;
      pos[i * 3 + 1] = TREE_BOTTOM - 0.15 + rand(-0.05, 0.05);
      pos[i * 3 + 2] = Math.sin(a) * r;
      sizes[i] = rand(0.7, 1.5);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("aSize", new THREE.BufferAttribute(sizes, 1));
    // 原来是蓝 / 粉交替的四圈，和树顶的品红一起把画面拉成三种色相。
    // 统一到香槟金：从内到外逐渐变淡，像雪地上的暖光。
    const ringColors = [0xffd9a8, 0xffe6c8, 0xffd2a0, 0xfff1dd];
    const mat = new THREE.PointsMaterial({
      color: ringColors[ri % ringColors.length],
      size: 0.11, map: glowTex, transparent: true, opacity: 0.24,
      blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true,
    });
    ringMats.push(mat);
    const ring = new THREE.Points(geo, mat);
    ring.userData.speed = (ri % 2 === 0 ? 1 : -1) * (0.03 + ri * 0.012);
    ringGroup.add(ring);
  });

  // 柔环面片：两张径向柔和的环形光带，让雪面是一圈雾状暖光，而不是「撒了一把盐」的点阵
  const ringTex = ringGlowTexture();
  [[3.3, 8.3, 0.16], [4.6, 11.5, 0.09]].forEach(([r0, size, op], i) => {
    const mat = new THREE.MeshBasicMaterial({
      map: ringTex, color: 0xffe2bc, transparent: true, opacity: op,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: true,
    });
    ringMats.push(mat);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
    m.rotation.x = -Math.PI / 2;
    m.scale.set(size, size, 1);
    m.position.y = TREE_BOTTOM - 0.27 + i * 0.006;
    m.userData.softRing = true;
    m.userData.baseOp = op;
    ringGroup.add(m);
  });

  // 地面光池：一圈大而淡的暖光铺在树脚下，把树和地面「接」起来，
  // 否则光环像悬在黑色里的一圈点。
  poolMat = new THREE.MeshBasicMaterial({
    map: radialTexture("rgba(255,255,255,0.42)", "rgba(255,255,255,0.14)", "rgba(255,255,255,0)"),
    color: theme().pool,
    transparent: true, opacity: 0.26, blending: THREE.AdditiveBlending,
    depthWrite: false, toneMapped: true,
  });
  const pool = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), poolMat);
  pool.rotation.x = -Math.PI / 2;
  pool.scale.set(14, 14, 1);
  pool.position.y = TREE_BOTTOM - 0.3;
  pool.userData.isPool = true;
  ringGroup.add(pool);

  treeRoot.add(ringGroup);
}

/** 树顶金星：五角星实体（挤出几何体）+ 暖光核心 */
function buildTopHeart() {
  heartGroup = new THREE.Group();

  const R = 0.62, r = 0.25;
  const shape = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    // +Y 为正上方：起始角 +π/2 让单尖朝正上方（原来写 -π/2 把单尖朝下插进树冠、两只角朝上像恶魔角）
    const a = Math.PI / 2 + i * Math.PI / 5;
    const rad = i % 2 === 0 ? R : r;
    const x = Math.cos(a) * rad, y = Math.sin(a) * rad;
    if (i === 0) shape.moveTo(x, y); else shape.lineTo(x, y);
  }
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.14, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.055, bevelSegments: 3,
  });
  geo.center();
  starMat = new THREE.MeshStandardMaterial({
    color: 0xffd27a, emissive: 0xffb347, emissiveIntensity: 0.36,
    metalness: 0.9, roughness: 0.24, envMapIntensity: 1.4,
  });
  const star = new THREE.Mesh(geo, starMat);
  heartGroup.add(star);
  // 金属托杯：上大下小的收口杯楔进五角星底部 V 凹口两侧星脚之间，下端扎进松尖，不再有「细棍挑棒棒糖」缝隙
  const cup = new THREE.Mesh(
    new THREE.CylinderGeometry(0.13, 0.075, 0.32, 14),
    new THREE.MeshStandardMaterial({ color: 0xd8a84e, metalness: 0.88, roughness: 0.26 })
  );
  cup.position.y = -0.49;
  heartGroup.add(cup);
  heartGroup.position.set(0, TREE_BOTTOM + TREE_H + 0.47, 0);

  heartLight = new THREE.PointLight(0xffc88a, 2.8, 26, 1.7);
  // 放在星体正上方外侧（原来默认在 (0,0,0) 星体几何中心内部，距内表面仅约 0.15，近场光强把星面冲成平涂色块）
  heartLight.position.set(0, 0.95, 0.3);
  heartGroup.add(heartLight);

  heartGlow = new THREE.Sprite(new THREE.SpriteMaterial({
    map: radialTexture("rgba(255,255,255,0.95)", "rgba(255,255,255,0.36)", "rgba(255,255,255,0)"),
    color: theme().star.glow, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.5,
  }));
  heartGlow.scale.set(2.6, 2.6, 1);
  heartGroup.add(heartGlow);

  // 第二层更大更淡的外晕，营造柔和光雾
  heartAura = new THREE.Sprite(new THREE.SpriteMaterial({
    map: radialTexture("rgba(255,255,255,0.42)", "rgba(255,255,255,0.15)", "rgba(255,255,255,0)"),
    color: theme().star.aura, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.28,
  }));
  heartAura.scale.set(4.6, 4.6, 1);
  heartGroup.add(heartAura);

  // 第三层：十字星芒 —— 树顶真正的高光主角，比单纯一圈圆形光晕更有「星」的形状
  heartFlare = new THREE.Sprite(new THREE.SpriteMaterial({
    map: starFlareTexture(),
    color: theme().star.glow, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.55,
  }));
  heartFlare.scale.set(4.6, 4.6, 1);
  heartGroup.add(heartFlare);

  treeRoot.add(heartGroup);
}

/* ------------------------------------------------------------
   夜空背景：渐变天穹 + 极光 + 银河星带 + 闪烁星点 + 月亮 + 远山剪影 + 雪地反光 + 流星
   ------------------------------------------------------------
   原来只有「一个纯色 + 一层静止星点」，背景是平的。现在按纵深拆成多层：
   最远是天穹（竖向渐变 + 地平线辉光 + 缓慢起伏的极光 + 银河薄雾），
   往里是月亮与两层远山剪影，再近是闪烁星点与流星，
   地面是随主题染色的雪地反光与细碎雪晶。全部随主题换色。
   ------------------------------------------------------------ */
let skyUniforms = null, starUniforms = null, glintUniforms = null;
let moonMat = null, moonHaloNear = null, moonHaloFar = null, groundUniforms = null;
const ridgeMats = [];
/* ---- 流星编队 ----
   单颗细线划过去又小又快，看不清；改成「成组出现的大彗星」：
   - 每颗流星是一张朝向相机的长条面片，片元着色器画出亮核 + 柔晕 + 逐渐收窄淡出的长尾；
   - 常规每 6–11 秒来一小群（2–4 颗，常带一颗主角大彗星），同向、错峰 0–0.9 秒出现；
   - 每 38–72 秒来一场大流星雨：连续 2–3 批、每批 4–6 颗，从同一片天区依次划过；
   - 主角偶尔分裂出 1–2 颗小碎片，方向略微岔开，像《你的名字》里散开的尾迹。 */
const meteorPool = [];
const METEOR_POOL = 18;
const meteorPending = [];      // 待出现的流星：{ at, preset, dir, origin, spread, jitter }
let meteorTimer = 4.5;         // 距下一小群流星
let showerTimer = 26;          // 距下一场大流星雨
const METEOR_HERO   = { len: [20, 30], thick: [1.0, 1.35], dur: [2.4, 3.4], dist: [48, 68], size: [1.2, 1.45] };
const METEOR_NORMAL = { len: [13, 20], thick: [0.62, 0.95], dur: [2.0, 3.0], dist: [36, 56], size: [0.85, 1.1] };
const METEOR_SMALL  = { len: [8, 13],  thick: [0.40, 0.62], dur: [1.6, 2.5], dist: [28, 46], size: [0.55, 0.75] };
const METEOR_FRAGMENT = { len: [9, 15],  thick: [0.34, 0.52], dur: [1.5, 2.3], dist: [26, 40], size: [0.5, 0.72] };

const SKY_VERT = `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const SKY_FRAG = `
  precision highp float;
  uniform float uTime;
  uniform float uAurora;
  uniform vec3 uZenith, uMid, uHorizon, uGlow, uHaze, uAurA, uAurB;
  varying vec3 vDir;

  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
               mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
  }
  float fbm(vec2 p) {
    float v = 0.0, a = 0.5;
    for (int i = 0; i < 4; i++) { v += a * noise(p); p = p * 2.03 + 7.1; a *= 0.5; }
    return v;
  }

  void main() {
    vec3 d = normalize(vDir);
    float h = d.y;
    float az = atan(d.x, -d.z);   // 接缝转到默认机位背后，画面里不再出现方位角断线

    // 竖向渐变：地平线 → 中层 → 天顶
    vec3 col = mix(uHorizon, uMid, smoothstep(-0.02, 0.2, h));
    col = mix(col, uZenith, smoothstep(0.14, 0.58, h));
    // 地平线辉光（贴着一圈暖/冷光带，把树和天空接起来）
    float glow = pow(max(0.0, 1.0 - abs(h + 0.01) * 2.6), 5.0);
    col += uGlow * glow * 0.11;
    // 地平线以下压暗，避免出现「亮底」
    col *= mix(0.3, 1.0, smoothstep(-0.3, 0.0, h));

    // 银河薄雾：沿一条倾斜大圆的淡淡云带
    vec3 axis = normalize(vec3(0.55, 0.38, -0.74));
    float band = 1.0 - abs(dot(d, axis));
    float mw = smoothstep(0.9, 0.995, band);
    float cloud = fbm(vec2(az * 2.4, h * 5.5 + 3.0));
    col += uHaze * mw * (0.3 + 0.7 * cloud) * 0.42 * smoothstep(0.0, 0.12, h);

    // 极光：3 道沿方位角舒展的光幕。
    // 真实极光的几个特征：下沿清晰、向上拉出竖条光柱（越往上越斜、缓慢流动）、
    // 亮度沿帘面成段起伏、底部青绿而顶部偏紫，整条帘子像被风吹动一样缓慢起伏。
    float t = uTime * 0.05;
    vec3 aurSum = vec3(0.0);
    vec3 cHigh = mix(uAurB, vec3(0.72, 0.42, 0.95), 0.55);   // 帘顶的紫调
    for (int i = 0; i < 3; i++) {
      float fi = float(i);
      float spd = 0.55 + fi * 0.22;
      // 帘底高度：大尺度起伏 + 中尺度褶皱，随方位角与时间缓慢漂移
      float fold = 0.080 * sin(az * (1.2 + fi * 0.30) + t * spd * 1.3 + fi * 2.1)
                 + 0.044 * sin(az * (2.6 + fi * 0.45) - t * spd * 1.0 + fi * 4.3)
                 + 0.022 * sin(az * (5.3 + fi * 0.80) + t * spd * 2.0 + fi);
      float base = 0.265 + fi * 0.095 + fold + 0.014 * sin(az * 9.0 + t * 2.3 + fi * 3.1);
      float dy = h - base;                       // > 0 表示在帘底之上
      // 下沿锐利、向上指数衰减：帘子薄而清楚，三道之间留出夜空
      float hk = 7.4 + fi * 2.0;
      // 下沿留一段柔和过渡（真实极光的下缘是弥散的，不是刀切的一条线）
      float curtain = smoothstep(-0.05, 0.045, dy) * exp(-max(dy, 0.0) * hk);
      // 竖条光柱：随高度倾斜（帘面被拉开的感觉），粗细两层噪声叠加后拉高对比
      float tilt = dy * (2.2 + 1.0 * sin(az * 2.1 + fi * 1.7 + t * 0.8));
      float n1 = noise(vec2((az + tilt * 0.10) * 13.0 + fi * 11.3 + t * 0.30, 3.1 + fi * 2.7 + dy * 0.9));
      float n2 = noise(vec2((az + tilt * 0.18) * 38.0 - fi * 4.7 + t * 0.85, 7.4 + dy * 1.8));
      float rays = smoothstep(0.30, 0.78, n1 * 0.55 + n2 * 0.45);
      rays = 0.16 + 0.84 * rays;
      // 沿帘面的亮度分段：有的地方亮、有的地方淡，并随时间缓慢移动
      float seg = noise(vec2(az * 1.05 + fi * 3.7 - t * spd * 0.5, 1.7 + fi))
                + 0.5 * noise(vec2(az * 2.2 - fi * 1.9 + t * spd * 0.3, 5.2 + fi));
      seg = smoothstep(0.34, 0.95, seg);
      // 沿高度向上飘的微光
      float shimmer = 0.80 + 0.20 * sin(dy * 54.0 - uTime * (1.7 + fi * 0.4) + az * 9.0 + n1 * 5.0);
      float a = curtain * rays * seg * shimmer * (1.0 - fi * 0.14);
      // 帘底贴着一条更亮的光边（极光最亮处就在下沿）
      float rim = exp(-max(dy, 0.0) * 26.0) * smoothstep(-0.03, 0.02, dy);
      a += rim * (0.35 + 0.65 * rays) * seg * 0.35;
      // 颜色：帘底主题青绿 → 中段亮色 → 帘顶偏紫
      float grad = clamp(dy * (3.4 + fi * 0.8), 0.0, 1.0);
      vec3 ac = mix(uAurA, uAurB, smoothstep(0.0, 0.36, grad));
      ac = mix(ac, cHigh, smoothstep(0.52, 1.0, grad) * 0.62);
      aurSum += ac * a;
      // 帘底的一条柔光带（极光最亮的部分贴着下沿）
      aurSum += mix(uAurA, uAurB, 0.35) * exp(-abs(dy) * 34.0) * 0.14 * seg * (0.45 + 0.55 * rays);
    }
    // 贴地压暗、天顶淡出，避免极光压住远山或糊满天顶
    aurSum *= smoothstep(0.04, 0.15, h) * (1.0 - smoothstep(0.78, 0.96, h));
    // 强度随时间呼吸 + 偶发增强
    float breathe = 0.70 + 0.30 * sin(uTime * 0.19 + 1.4);
    float surge = pow(0.5 + 0.5 * sin(uTime * 0.083 + 2.1), 4.0);
    col += aurSum * uAurora * (0.75 + 0.45 * breathe + 1.15 * surge);

    // 抖动：8bit 输出下把暗部渐变压住，夜空不再出现一圈圈色带
    col += (hash(gl_FragCoord.xy) - 0.5) / 255.0;
    gl_FragColor = vec4(col, 1.0);
  }
`;

/* ---- 星点：顶点着色器里做闪烁，比 PointsMaterial 多一层「呼吸」 ---- */
const STAR_VERT = `
  attribute vec3 aColor;
  attribute float aPhase;
  attribute float aSize;
  attribute float aSpeed;
  attribute float aTw;
  uniform float uTime;
  uniform float uDpr;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = aSize * uDpr * (170.0 / max(-mv.z, 8.0));
    float tw = 0.6 + 0.4 * sin(uTime * aSpeed + aPhase);
    vAlpha = mix(1.0, tw, aTw);
    vColor = aColor;
    gl_Position = projectionMatrix * mv;
  }
`;
const STAR_FRAG = `
  precision mediump float;
  uniform float uFade;
  uniform vec3 uTint;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float d = length(uv);
    if (d > 0.5) discard;
    float core = pow(smoothstep(0.5, 0.0, d), 2.2);
    gl_FragColor = vec4(vColor * uTint * (0.55 + 0.9 * core), core * vAlpha * uFade);
  }
`;

/** 远山 / 针叶林剪影：一圈起伏的山脊 + 细碎树尖 */
const RIDGE_VERT = `
  attribute float aMix;
  varying float vMix;
  void main() {
    vMix = aMix;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const RIDGE_FRAG = `
  precision mediump float;
  uniform vec3 uTop;
  uniform vec3 uFoot;
  varying float vMix;
  void main() {
    gl_FragColor = vec4(mix(uFoot, uTop, vMix), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;
/* 远山三层：aMix = 0 在山脚、1 在山脊。山脚融进夜雾、山脊回到山脊色，
   剪影就有了大气透视的层次，而不是一张平涂的黑纸片。 */
function buildRidge(radius, color, baseH, treeH, seed, freq) {
  const SEG = 900;
  const pos = [], mix = [];
  const yBottom = -12;
  const hAt = (a) => {
    // 用整数周期角频率保证 0~2π 接缝严丝合缝（原来 a*freq 非 2π 周期导致接缝错位）
    const u = a / (Math.PI * 2);
    const tau = Math.PI * 2;
    const roll = 0.56 + 0.27 * Math.sin(tau * 3 * u + seed) + 0.17 * Math.sin(tau * 7 * u + seed * 2.1) + 0.09 * Math.sin(tau * 13 * u + seed * 3.7);
    // 树冠齿距按 freq 个整数周期分布，齿高叠加逐齿伪随机起伏与宽簇包络：不再是 150 个一模一样高的尖锯条
    const s = (((u * freq + seed * 13.7) % 1) + 1) % 1;
    const tri = 1 - Math.abs(s * 2 - 1);
    const toothIdx = Math.floor(u * freq + seed * 13.7);
    const h1 = Math.abs(Math.sin(toothIdx * 12.9898 + seed * 78.233) * 43758.5453) % 1;
    const h2 = Math.abs(Math.sin((toothIdx >> 2) * 39.346 + seed * 11.1) * 12345.678) % 1;
    const treeAmp = (0.25 + 0.75 * h1) * (0.45 + 0.55 * h2) * (0.55 + 0.45 * Math.sin(tau * 17 * u + seed));
    // 圆润山体为主，树尖只作柔和点缀（降低三角尖锐系数，看起来是远山林线而非纸板锯条）
    return Math.max(0.05, baseH * roll) + treeH * Math.pow(tri, 1.7) * treeAmp * 0.85;
  };
  for (let i = 0; i < SEG; i++) {
    const a0 = (i / SEG) * Math.PI * 2, a1 = ((i + 1) / SEG) * Math.PI * 2;
    const x0 = Math.cos(a0) * radius, z0 = Math.sin(a0) * radius;
    const x1 = Math.cos(a1) * radius, z1 = Math.sin(a1) * radius;
    const h0 = hAt(a0), h1 = hAt(a1);
    pos.push(x0, yBottom, z0, x1, yBottom, z1, x1, h1, z1);
    mix.push(0, 0, 1);
    pos.push(x0, yBottom, z0, x1, h1, z1, x0, h0, z0);
    mix.push(0, 1, 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute("aMix", new THREE.BufferAttribute(new Float32Array(mix), 1));
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTop: { value: new THREE.Color(color) }, uFoot: { value: new THREE.Color(color) } },
    vertexShader: RIDGE_VERT, fragmentShader: RIDGE_FRAG,
    side: THREE.DoubleSide, fog: false,
  });
  ridgeMats.push(mat);
  return new THREE.Mesh(g, mat);
}

/** 三层山脊随主题重新上色：山脊色向地平线色靠拢（越远越淡），山脚再压进夜色里 */
function paintRidges(T) {
  const S = T.sky;
  if (!S) return;
  const horizon = new THREE.Color(S.horizon);
  const bg = new THREE.Color(T.bg);
  const lay = [[0, S.ridgeFar, 0.72], [1, S.ridgeNear, 0.50], [2, S.ridgeNear, 0.28]];
  for (const [i, hex, k] of lay) {
    const m = ridgeMats[i];
    if (!m) continue;
    const top = new THREE.Color(hex).lerp(horizon, k);
    const foot = top.clone().lerp(bg, 0.62);
    m.uniforms.uTop.value.copy(top);
    m.uniforms.uFoot.value.copy(foot);
  }
}

function moonTexture() {
  // 旧版在透明画布上只画了一个圆贴到球面 UV 上：正方形四角全透明，球面经线一圈会采到透明角，
  // 于是月亮被咬出「吃豆人」大缺口外加一条分离月牙。改为整张画布不透明（铺满底色 + 全幅月海斑），
  // 球面任何位置都采样到实体月面，再配合 material.transparent=false / depthWrite=true 彻底杜绝缺口。
  const c = document.createElement("canvas"); c.width = 512; c.height = 256;
  const ctx = c.getContext("2d");
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, "#efe8da"); g.addColorStop(0.45, "#fbf6ea"); g.addColorStop(1, "#e9e1cf");
  ctx.fillStyle = g; ctx.fillRect(0, 0, 512, 256);
  const maria = [[150, 96, 38, 24, 0.34], [198, 118, 42, 28, 0.32], [168, 154, 36, 22, 0.3], [236, 158, 24, 18, 0.28], [136, 148, 20, 15, 0.26], [260, 92, 22, 16, 0.24]];
  for (const [mx, my, rx, ry, al] of maria) {
    // 画 3 份横向平铺副本，保证经度 u=0/1 接缝处月海连续不切断
    for (const ox of [-512, 0, 512]) {
      const rg = ctx.createRadialGradient(mx + ox, my, 2, mx + ox, my, Math.max(rx, ry));
      rg.addColorStop(0, `rgba(128,118,102,${al})`);
      rg.addColorStop(1, "rgba(128,118,102,0)");
      ctx.save();
      ctx.translate(mx + ox, my); ctx.rotate(0.35); ctx.scale(rx / Math.max(rx, ry), ry / Math.max(rx, ry)); ctx.translate(-(mx + ox), -my);
      ctx.fillStyle = rg;
      ctx.beginPath(); ctx.arc(mx + ox, my, Math.max(rx, ry), 0, 6.2832); ctx.fill();
      ctx.restore();
    }
  }
  // 细碎石坑微斑，近看有月面质感
  for (let i = 0; i < 70; i++) {
    const cx = (i * 73.17) % 512, cy = 20 + ((i * 41.93) % 216), r = 1.5 + (i % 5) * 0.9;
    ctx.fillStyle = "rgba(130,120,105,0.12)";
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, 6.2832); ctx.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/* ---- 雪地：程序化着色器雪面（大尺度雪坡明暗 + 细碎风纹 + 径向淡出），
        不再是放大的径向渐变贴图 —— 贴图放大后是一圈圈灰斑，像水泥地 ---- */
const GROUND_VERT = `
  varying vec2 vPos;
  void main() {
    vPos = position.xy;      // 平面局部坐标：半径 = length(vPos)
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const GROUND_FRAG = `
  precision highp float;
  uniform vec3 uSnow;
  uniform vec3 uTint;
  uniform vec3 uWarm;
  uniform float uFade;
  varying vec2 vPos;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
               mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
  }
  float fbm(vec2 p) {
    float v = 0.0, a = 0.5;
    for (int i = 0; i < 4; i++) { v += a * noise(p); p = p * 2.03 + 5.3; a *= 0.5; }
    return v;
  }
  void main() {
    float r = length(vPos);
    // 径向淡出：树底最实，往外围逐渐融进夜色
    float fade = smoothstep(125.0, 30.0, r);
    fade *= fade;
    // 雪面起伏：大尺度明暗（雪坡 / 风纹）+ 细碎纹理
    float big = fbm(vPos * 0.045 + 2.3);
    float fine = fbm(vPos * 0.21 - 4.1);
    float shade = 0.80 + 0.36 * (big - 0.5) + 0.12 * (fine - 0.5);
    // 月光塑形：用 fbm 的梯度当伪法线，雪坡朝月的一面银白、背月的一面落进冷蓝阴影
    float e = 0.45;
    float hX = fbm((vPos + vec2(e, 0.0)) * 0.045 + 2.3);
    float hY = fbm((vPos + vec2(0.0, e)) * 0.045 + 2.3);
    vec3 nrm = normalize(vec3(-(hX - big) * 9.0, -(hY - big) * 9.0, 1.0));
    float ndl = clamp(dot(nrm, normalize(vec3(-0.52, -0.31, 0.80))), 0.0, 1.0);
    vec3 cool = uSnow * vec3(0.50, 0.64, 0.96);
    vec3 col = mix(cool, uSnow, 0.28 + 0.72 * ndl) * shade;
    // 远处偏冷偏暗（月光下的雪原）；近树处被树底暖光轻轻染一点
    float far = smoothstep(10.0, 52.0, r);
    col = mix(col, col * 0.55 + uTint * 0.13, far * 0.6);
    col += uWarm * smoothstep(12.0, 2.0, r) * 0.08;
    gl_FragColor = vec4(col, fade * 0.96 * uFade);
  }
`;

/** 雪地：程序化雪面 + 细碎雪晶 */
function buildGround(T) {
  groundUniforms = {
    uSnow: { value: snowTone(T, 0.52) },
    uTint: { value: new THREE.Color(T.sky.groundGlow) },
    uWarm: { value: new THREE.Color(T.sky.glow) },
    uFade: { value: 1 },
  };
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(250, 250),
    new THREE.ShaderMaterial({
      uniforms: groundUniforms, vertexShader: GROUND_VERT, fragmentShader: GROUND_FRAG,
      transparent: true, depthWrite: false,
    })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = TREE_BOTTOM - 0.34;
  ground.renderOrder = -6;
  scene.add(ground);

  // 雪晶：贴地的一层细碎反光，随主题染色
  const N = 2000;
  const pos = new Float32Array(N * 3), col = new Float32Array(N * 3);
  const phase = new Float32Array(N), size = new Float32Array(N), speed = new Float32Array(N), tw = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const a = Math.random() * Math.PI * 2;
    const r = 2.4 + Math.pow(Math.random(), 0.7) * 30;
    pos[i * 3] = Math.cos(a) * r;
    pos[i * 3 + 1] = TREE_BOTTOM - 0.3 + rand(0, 0.08);
    pos[i * 3 + 2] = Math.sin(a) * r;
    col[i * 3] = 1; col[i * 3 + 1] = 1; col[i * 3 + 2] = 1;
    phase[i] = rand(0, 6.28);
    speed[i] = rand(0.5, 2.2);
    tw[i] = rand(0.55, 1.0);
    size[i] = rand(0.20, 0.52);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("aColor", new THREE.BufferAttribute(col, 3));
  geo.setAttribute("aPhase", new THREE.BufferAttribute(phase, 1));
  geo.setAttribute("aSize", new THREE.BufferAttribute(size, 1));
  geo.setAttribute("aSpeed", new THREE.BufferAttribute(speed, 1));
  geo.setAttribute("aTw", new THREE.BufferAttribute(tw, 1));
  glintUniforms = {
    uTime: { value: 0 }, uDpr: { value: quality.dpr }, uFade: { value: 1 },
    uTint: { value: new THREE.Color(T.sky.groundGlow) },
  };
  const glints = new THREE.Points(geo, new THREE.ShaderMaterial({
    uniforms: glintUniforms, vertexShader: STAR_VERT, fragmentShader: STAR_FRAG,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  glints.frustumCulled = false;
  glints.renderOrder = -5;
  scene.add(glints);
}

/* ---- 流星：着色器画出的「亮核 + 柔晕 + 渐隐长尾」大彗星 ---- */
const METEOR_VERT = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const METEOR_FRAG = `
  precision highp float;
  uniform vec3 uHead;
  uniform vec3 uTail;
  uniform float uOpacity;
  uniform float uAspect;   // 长度 / 厚度：把 uv 换算成以厚度为单位的坐标
  varying vec2 vUv;
  void main() {
    float x = vUv.x;              // 0 = 尾端，1 = 头部
    float y = vUv.y - 0.5;        // -0.5 .. 0.5（以厚度为单位）
    float headX = 0.952;
    // 头部：亮核 + 柔晕
    vec2 hp = vec2((x - headX) * uAspect, y);
    float hr = length(hp);
    float core = exp(-hr * hr * 50.0);
    float halo = exp(-hr * hr * 6.5) * 0.40;
    // 尾巴：从头部向尾端收窄、衰减；外层是宽而柔的光带，内芯是一条更细更亮的亮线
    float t = clamp((headX - x) / headX, 0.0, 1.0);
    float mask = smoothstep(0.0, 0.012, headX - x);
    float halfW = mix(0.40, 0.015, pow(t, 0.6));
    float band = exp(-pow(abs(y) / max(halfW, 0.001), 2.0) * 1.8) * 0.58;
    float soft = exp(-pow(abs(y) / max(halfW * 1.75, 0.001), 2.0) * 2.2) * 0.26;
    float along = pow(1.0 - t, 1.72);
    float tail = (band + soft) * along * mask;
    float spineW = mix(0.075, 0.008, t);
    float spine = exp(-pow(abs(y) / spineW, 2.0)) * pow(1.0 - t, 2.2) * mask * 0.78;
    vec3 col = uTail * (tail + spine * 0.45) + uHead * (core * 1.35 + halo + spine * 0.5);
    // 加色混合：alpha 固定为 1，亮度全部由 col 携带（线性 HDR 目标里可超过 1，进入 bloom）
    gl_FragColor = vec4(col * uOpacity, 1.0);
  }
`;

function buildMeteors(T) {
  const S = T.sky;
  for (let i = 0; i < METEOR_POOL; i++) {
    const uniforms = {
      uHead: { value: new THREE.Color(S.moonHalo) },
      uTail: { value: new THREE.Color(S.auroraB) },
      uOpacity: { value: 0 },
      uAspect: { value: 20 },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms, vertexShader: METEOR_VERT, fragmentShader: METEOR_FRAG,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
    mesh.visible = false;
    mesh.frustumCulled = false;
    mesh.renderOrder = -4;
    scene.add(mesh);
    meteorPool.push({
      mesh, active: false, t: 0, dur: 1, dist: 30, len: 9, thick: 0.5, gain: 1,
      start: new THREE.Vector3(), dir: new THREE.Vector3(),
    });
  }
}

const _meteorCamQ = new THREE.Quaternion();
const _meteorDirCam = new THREE.Vector3();
const _meteorZ = new THREE.Vector3(0, 0, 1);

/** 从池里取一个空闲槽，按预设与尺寸系数初始化一颗流星 */
function launchMeteor(opt) {
  const m = meteorPool.find((x) => !x.active);
  if (!m) return false;
  const p = opt.preset, size = rand(p.size[0], p.size[1]);
  m.dir.copy(opt.dir);
  if (opt.jitter) {
    m.dir.x += rand(-opt.jitter, opt.jitter);
    m.dir.y += rand(-opt.jitter, opt.jitter) * 0.7;
    m.dir.normalize();
  }
  m.start.copy(opt.origin);
  if (opt.spread) {
    m.start.x += rand(-opt.spread.x, opt.spread.x);
    m.start.y += rand(-opt.spread.y, opt.spread.y);
    m.start.z += rand(-opt.spread.z, opt.spread.z);
  }
  m.dist = rand(p.dist[0], p.dist[1]);
  m.len = rand(p.len[0], p.len[1]) * size;
  m.thick = rand(p.thick[0], p.thick[1]) * Math.pow(size, 0.85);
  m.dur = rand(p.dur[0], p.dur[1]) * (0.88 + 0.12 * size);
  m.gain = 0.66 + 0.34 * Math.min(1, size);
  m.t = 0;
  m.active = true;
  m.mesh.visible = true;
  m.mesh.material.uniforms.uAspect.value = m.len / m.thick;
  return true;
}

/**
 * 排一批流星：同一片天区、同一方向，按 0.1–0.7 秒的间隔错峰出现。
 * @param strength 0 = 小群（2–3 颗）  1 = 常规群（3–4 颗，带主角）  2 = 流星雨批次（4–6 颗）
 * @param delay    多少秒后开始出现（流星雨用它串起连续几批）
 * @param shared   共享的辐射点 { dir, origin }（流星雨各批共用）
 */
function queueBatch(strength, delay = 0, shared = null) {
  let dir, origin;
  if (shared) { dir = shared.dir; origin = shared.origin; }
  else {
    const side = Math.random() < 0.5 ? -1 : 1;
    const ang = rand(0.40, 0.60);                 // 下坠角约 23°–34°
    dir = new THREE.Vector3(side * Math.cos(ang), -Math.sin(ang), rand(-0.10, 0.16)).normalize();
    origin = new THREE.Vector3(-side * rand(16, 40), rand(34, 50), rand(-76, -46));
  }
  const n = strength >= 2 ? Math.floor(rand(4, 7)) : strength === 1 ? Math.floor(rand(3, 5)) : Math.floor(rand(2, 4));
  const spread = strength >= 2 ? { x: 17, y: 10, z: 12 } : { x: 13, y: 7, z: 9 };
  let t = delay;
  for (let i = 0; i < n; i++) {
    const hero = i === 0 && (strength >= 1 || Math.random() < 0.35);
    const preset = hero ? METEOR_HERO : (Math.random() < 0.55 ? METEOR_NORMAL : METEOR_SMALL);
    meteorPending.push({ at: t, preset, dir, origin, spread, jitter: shared ? 0.07 : 0.045 });
    if (hero && Math.random() < 0.8) {
      // 主角偶尔「分裂」出 1–2 颗小碎片，方向略微岔开、晚半拍出现
      const fr = Math.floor(rand(1, 3));
      for (let k = 0; k < fr; k++) {
        const fdir = dir.clone();
        fdir.x += rand(-0.14, 0.14); fdir.y += rand(-0.08, 0.08);
        fdir.normalize();
        const fori = origin.clone();
        fori.x += rand(-6, 6); fori.y += rand(-4, 4);
        meteorPending.push({
          at: t + rand(0.28, 0.85), preset: METEOR_FRAGMENT, dir: fdir, origin: fori,
          spread: { x: 3, y: 2, z: 3 }, jitter: 0.03,
        });
      }
    }
    t += hero ? rand(0.25, 0.7) : rand(0.12, 0.55);
  }
}

/** 一场大流星雨：2–3 批共用同一辐射点，每批间隔 1.5–2.4 秒 */
function queueShower() {
  const side = Math.random() < 0.5 ? -1 : 1;
  const ang = rand(0.42, 0.60);
  const shared = {
    dir: new THREE.Vector3(side * Math.cos(ang), -Math.sin(ang), rand(-0.08, 0.16)).normalize(),
    origin: new THREE.Vector3(-side * rand(14, 34), rand(36, 50), rand(-74, -48)),
  };
  const batches = Math.floor(rand(2, 4));
  let delay = 0;
  for (let i = 0; i < batches; i++) {
    queueBatch(2, delay, shared);
    delay += rand(1.5, 2.4);
  }
}
/** 手动触发一场流星雨（调试 / 扩展用） */
export function triggerMeteorShower() { queueShower(); }

function updateSky(dt, time, fade) {
  if (skyUniforms) skyUniforms.uTime.value = time;
  if (starUniforms) { starUniforms.uTime.value = time; starUniforms.uFade.value = fade; }
  if (glintUniforms) { glintUniforms.uTime.value = time; glintUniforms.uFade.value = fade; }
  if (groundUniforms) groundUniforms.uFade.value = fade;
  // 流星编队调度（精简模式下不再自动排新流星，已在飞的照常飞完）
  if (!LITE_MODE) {
    meteorTimer -= dt;
    if (meteorTimer <= 0) {
      meteorTimer = rand(6, 11);
      queueBatch(Math.random() < 0.4 ? 1 : 0);
    }
    showerTimer -= dt;
    if (showerTimer <= 0) {
      showerTimer = rand(38, 72);
      queueShower();
    }
  }
  for (let i = meteorPending.length - 1; i >= 0; i--) {
    const p = meteorPending[i];
    p.at -= dt;
    if (p.at <= 0) { launchMeteor(p); meteorPending.splice(i, 1); }
  }
  for (const m of meteorPool) {
    if (!m.active) continue;
    m.t += dt / m.dur;
    if (m.t >= 1) { m.active = false; m.mesh.visible = false; continue; }
    const k = m.t;
    const u = m.mesh.material.uniforms;
    // 淡入 → 平稳 → 淡出；尾巴在起步阶段逐渐展开
    u.uOpacity.value = smoothstep(0, 0.14, k) * (1 - smoothstep(0.72, 1, k)) * m.gain * fade;
    const grow = 0.42 + 0.58 * smoothstep(0, 0.28, k);
    const sx = m.len * grow, sy = m.thick * (0.82 + 0.18 * smoothstep(0, 0.2, k));
    m.mesh.scale.set(sx, sy, 1);
    // 头部（uv.x≈0.952）沿轨迹匀速前进：面片中心要往回让出头部到中心的距离
    m.mesh.position.copy(m.start).addScaledVector(m.dir, m.dist * k - 0.452 * sx);
    // 让长轴对齐运动方向：换算到相机空间取 2D 角度
    _meteorDirCam.copy(m.dir).applyQuaternion(_meteorCamQ.copy(camera.quaternion).invert());
    const ang = Math.atan2(_meteorDirCam.y, _meteorDirCam.x);
    m.mesh.quaternion.copy(camera.quaternion).multiply(_meteorCamQ.setFromAxisAngle(_meteorZ, ang));
  }
}

/** 按主题给整套夜空上色（applyTheme 与构建时都会调用） */
function paintSky(T) {
  const S = T.sky;
  if (!S) return;
  if (skyUniforms) {
    skyUniforms.uZenith.value.setHex(S.zenith);
    skyUniforms.uMid.value.setHex(S.mid);
    skyUniforms.uHorizon.value.setHex(S.horizon);
    skyUniforms.uGlow.value.setHex(S.glow);
    skyUniforms.uHaze.value.setHex(S.haze);
    skyUniforms.uAurA.value.setHex(S.auroraA);
    skyUniforms.uAurB.value.setHex(S.auroraB);
  }
  if (moonMat) moonMat.color.setHex(S.moon);
  if (moonHaloNear) moonHaloNear.material.color.setHex(S.moonHalo);
  if (moonHaloFar) moonHaloFar.material.color.setHex(S.moonHalo);
  paintRidges(T);
  if (groundUniforms) {
    groundUniforms.uSnow.value.copy(snowTone(T, 0.52));
    groundUniforms.uTint.value.setHex(S.groundGlow);
    groundUniforms.uWarm.value.setHex(S.glow);
  }
  if (glintUniforms) glintUniforms.uTint.value.setHex(S.groundGlow);
  if (meteorPool.length) {
    // 头部偏白（带一点月光色），尾巴取极光冷色与月晕的混合：既有主题感，又不会糊成一团暖黄
    const tail = new THREE.Color(S.auroraB).lerp(new THREE.Color(S.moonHalo), 0.3);
    const head = new THREE.Color(S.moonHalo).lerp(new THREE.Color(0xffffff), 0.5);
    for (const m of meteorPool) {
      const u = m.mesh.material.uniforms;
      u.uHead.value.copy(head);
      u.uTail.value.copy(tail);
    }
  }
}

function buildSky() {
  const T = theme();

  /* ---- ① 天穹 ---- */
  skyUniforms = {
    uTime: { value: 0 }, uAurora: { value: 0.38 },
    uZenith: { value: new THREE.Color(T.sky.zenith) },
    uMid: { value: new THREE.Color(T.sky.mid) },
    uHorizon: { value: new THREE.Color(T.sky.horizon) },
    uGlow: { value: new THREE.Color(T.sky.glow) },
    uHaze: { value: new THREE.Color(T.sky.haze) },
    uAurA: { value: new THREE.Color(T.sky.auroraA) },
    uAurB: { value: new THREE.Color(T.sky.auroraB) },
  };
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(150, 48, 32),
    new THREE.ShaderMaterial({
      uniforms: skyUniforms, vertexShader: SKY_VERT, fragmentShader: SKY_FRAG,
      side: THREE.BackSide, depthWrite: false, fog: false,
    })
  );
  dome.renderOrder = -10;
  dome.frustumCulled = false;
  scene.add(dome);

  /* ---- ② 闪烁星点：上半球均匀星 + 沿银河带聚集的细星 ---- */
  const N_MAIN = 2800, N_BAND = 1800, N_STAR = N_MAIN + N_BAND;
  const sPos = new Float32Array(N_STAR * 3), sCol = new Float32Array(N_STAR * 3);
  const sPhase = new Float32Array(N_STAR), sSize = new Float32Array(N_STAR);
  const sSpeed = new Float32Array(N_STAR), sTw = new Float32Array(N_STAR);
  const warm = new THREE.Color(0xffd9b8), cool = new THREE.Color(0xbfe0ff), white = new THREE.Color(0xffffff);
  const bandAxis = new THREE.Vector3(0.55, 0.38, -0.74).normalize();
  const bv = new THREE.Vector3();
  for (let i = 0; i < N_STAR; i++) {
    let x, y, z;
    if (i < N_MAIN) {
      const th = Math.random() * Math.PI * 2;
      const yy = Math.pow(Math.random(), 0.85) * 0.97 + 0.03;
      const rr = Math.sqrt(1 - yy * yy);
      x = Math.cos(th) * rr; y = yy; z = Math.sin(th) * rr;
    } else {
      const th = Math.random() * Math.PI * 2;
      bv.set(Math.cos(th), 0, Math.sin(th));
      bv.addScaledVector(bandAxis, -bv.dot(bandAxis)).normalize();
      const gauss = (Math.random() + Math.random() + Math.random() - 1.5) * 0.16;
      bv.addScaledVector(bandAxis, gauss).normalize();
      if (bv.y < 0.05) { bv.y = 0.05 + Math.random() * 0.06; bv.normalize(); }
      x = bv.x; y = bv.y; z = bv.z;
    }
    const r = rand(46, 105);
    sPos[i * 3] = x * r; sPos[i * 3 + 1] = y * r; sPos[i * 3 + 2] = z * r;
    const roll = Math.random();
    const base = roll < 0.14 ? warm : roll < 0.36 ? cool : white;
    const inBand = i >= N_MAIN;
    const w = inBand ? rand(0.16, 0.42) : rand(0.42, 1.0);
    sCol[i * 3] = base.r * w; sCol[i * 3 + 1] = base.g * w; sCol[i * 3 + 2] = base.b * w;
    sPhase[i] = rand(0, Math.PI * 2);
    sSpeed[i] = rand(0.5, 2.6);
    sTw[i] = inBand ? rand(0.2, 0.6) : rand(0.45, 1.0);
    const big = !inBand && Math.random() < 0.07;
    sSize[i] = inBand ? rand(0.18, 0.45) : big ? rand(1.05, 1.55) : rand(0.34, 0.95);
  }
  const sg = new THREE.BufferGeometry();
  sg.setAttribute("position", new THREE.BufferAttribute(sPos, 3));
  sg.setAttribute("aColor", new THREE.BufferAttribute(sCol, 3));
  sg.setAttribute("aPhase", new THREE.BufferAttribute(sPhase, 1));
  sg.setAttribute("aSize", new THREE.BufferAttribute(sSize, 1));
  sg.setAttribute("aSpeed", new THREE.BufferAttribute(sSpeed, 1));
  sg.setAttribute("aTw", new THREE.BufferAttribute(sTw, 1));
  starUniforms = { uTime: { value: 0 }, uDpr: { value: quality.dpr }, uFade: { value: 1 }, uTint: { value: new THREE.Color(0xffffff) } };
  const stars = new THREE.Points(sg, new THREE.ShaderMaterial({
    uniforms: starUniforms, vertexShader: STAR_VERT, fragmentShader: STAR_FRAG,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
  }));
  stars.frustumCulled = false;
  stars.renderOrder = -3;
  scene.add(stars);

  /* ---- ③ 月亮 + 两层光晕 ---- */
  const moonDir = new THREE.Vector3(0.36, 0.27, -0.78).normalize();
  moonMat = new THREE.MeshBasicMaterial({
    map: moonTexture(), color: T.sky.moon, fog: false, transparent: false, depthWrite: true,
  });
  const moon = new THREE.Mesh(new THREE.SphereGeometry(3.2, 24, 16), moonMat);
  moon.position.copy(moonDir).multiplyScalar(125);
  moon.renderOrder = -9;
  scene.add(moon);
  const haloMap = radialTexture("rgba(255,255,255,0.85)", "rgba(255,255,255,0.26)", "rgba(255,255,255,0)");
  const mkHalo = (scale, opacity) => {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({
      map: haloMap, color: T.sky.moonHalo, transparent: true, opacity,
      blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
    }));
    sp.scale.set(scale, scale, 1);
    sp.position.copy(moon.position);
    sp.renderOrder = -9;
    scene.add(sp);
    return sp;
  };
  moonHaloNear = mkHalo(16, 0.22);   // 月晕收敛一点，不再盖住月海细节
  moonHaloFar = mkHalo(58, 0.1);

  /* ---- ④ 两层远山 / 针叶林剪影 ---- */
  const ridgeY = TREE_BOTTOM - 0.3;
  const far = buildRidge(118, T.sky.ridgeFar, 5.5, 2.4, 1.7, 110);
  far.position.y = ridgeY; far.renderOrder = -8; scene.add(far);
  const mid = buildRidge(92, T.sky.ridgeNear, 3.8, 2.6, 2.9, 130);
  mid.position.y = ridgeY; mid.renderOrder = -7.5; scene.add(mid);
  const near = buildRidge(70, T.sky.ridgeNear, 2.6, 2.4, 4.3, 150);
  near.position.y = ridgeY; near.renderOrder = -7; scene.add(near);

  /* ---- ⑤ 雪地反光 + 雪晶 ---- */
  buildGround(T);

  /* ---- ⑥ 流星池 ---- */
  buildMeteors(T);

  paintSky(T);
}

/* ------------------------------------------------------------
   烟花：OK 手势 / 定时 / 换主题时在夜空绽放
   每个 burst 是一组 Points，位置在顶点着色器里按「初速 × t + 重力」算，
   CPU 每帧只推进一个 uT，零逐粒子计算。
   ------------------------------------------------------------ */
const FW_BURSTS = 5, FW_COUNT = 110;
const fwPool = [];
let fwTimer = 6;

const FW_VERT = `
  attribute vec3 aVel;
  attribute vec3 aColor;
  attribute float aPhase;
  attribute float aSize;
  uniform float uT;
  uniform float uLife;
  uniform float uDpr;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vec3 p = position + aVel * uT + vec3(0.0, -1.85, 0.0) * uT * uT;
    float k = clamp(uT / uLife, 0.0, 1.0);
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_PointSize = aSize * uDpr * (155.0 / max(-mv.z, 1.0)) * (1.0 - 0.16 * k);
    vColor = aColor;
    // 前段亮度撑住、尾段柔和熄灭，闪烁只在后半段渐入（旧版 (1-k)^2 从第 0.5 秒就快速变暗像一团浮尘）
    vAlpha = pow(max(0.0, 1.0 - k), 1.25) * mix(1.0, 0.68 + 0.32 * sin(uT * 24.0 + aPhase), smoothstep(0.4, 1.0, k));
    gl_Position = projectionMatrix * mv;
  }
`;
const FW_FRAG = `
  precision mediump float;
  uniform float uFade;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float d = length(uv);
    if (d > 0.5) discard;
    float a = pow(smoothstep(0.5, 0.0, d), 1.2) * vAlpha * uFade;
    gl_FragColor = vec4(vColor * (0.7 + 0.5 * a), a);
  }
`;

function buildFireworks() {
  for (let b = 0; b < FW_BURSTS; b++) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(FW_COUNT * 3), 3));
    geo.setAttribute("aVel", new THREE.BufferAttribute(new Float32Array(FW_COUNT * 3), 3));
    geo.setAttribute("aColor", new THREE.BufferAttribute(new Float32Array(FW_COUNT * 3), 3));
    geo.setAttribute("aPhase", new THREE.BufferAttribute(new Float32Array(FW_COUNT), 1));
    geo.setAttribute("aSize", new THREE.BufferAttribute(new Float32Array(FW_COUNT), 1));
    const uniforms = { uT: { value: 0 }, uLife: { value: 1.8 }, uDpr: { value: quality.dpr }, uFade: { value: 1 } };
    const mat = new THREE.ShaderMaterial({
      uniforms, vertexShader: FW_VERT, fragmentShader: FW_FRAG,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    pts.visible = false;
    scene.add(pts);
    fwPool.push({ pts, geo, uniforms, t: 0, life: 1.8, active: false, delay: 0 });
  }
}

/** 放 n 朵烟花（夜空随机位置） */
export function launchFireworks(n = 1) {
  if (!scene || !fwPool.length) return;
  const T = theme();
  for (let i = 0; i < n; i++) {
    const slot = fwPool.find((b) => !b.active);
    if (!slot) return;
    // 放到树后高空天幕（避开树顶正上方遮挡，同时距离适中让爆开角直径足够饱满，不再贴着相机也不像远处小糖豆）
    const ox = rand(-22, 22), oy = rand(12.5, 19), oz = rand(-34, -22);
    const pos = slot.geo.attributes.position.array;
    const vel = slot.geo.attributes.aVel.array;
    const col = slot.geo.attributes.aColor.array;
    const ph = slot.geo.attributes.aPhase.array;
    const sz = slot.geo.attributes.aSize.array;
    const baseIdx = Math.floor(Math.random() * T.firework.length);
    const base = new THREE.Color(T.firework[baseIdx]);
    const accent = new THREE.Color(T.firework[(baseIdx + 1) % T.firework.length]).lerp(new THREE.Color(0xffffff), 0.3);
    const speed = rand(6.2, 8.2);
    const c2 = new THREE.Color();
    for (let j = 0; j < FW_COUNT; j++) {
      pos[j * 3] = ox; pos[j * 3 + 1] = oy; pos[j * 3 + 2] = oz;
      const u = Math.random() * 2 - 1, th = Math.random() * Math.PI * 2;
      const sxy = Math.sqrt(1 - u * u);
      // 菊花壳层（82% 速度收紧在 0.86~1.0 薄球壳）+ 撞色内芯（18% 慢速内芯），不再填成实心球
      const shell = j % 6 !== 0;
      const sp = shell ? speed * rand(0.86, 1.0) : speed * rand(0.32, 0.48);
      vel[j * 3] = sxy * Math.cos(th) * sp; vel[j * 3 + 1] = u * sp; vel[j * 3 + 2] = sxy * Math.sin(th) * sp;
      if (shell) c2.copy(base).offsetHSL(rand(-0.02, 0.02), 0, rand(-0.05, 0.1)); else c2.copy(accent);
      col[j * 3] = c2.r; col[j * 3 + 1] = c2.g; col[j * 3 + 2] = c2.b;
      ph[j] = rand(0, 6.28);
      sz[j] = shell ? rand(1.8, 2.9) : rand(1.3, 2.0);
    }
    for (const k of ["position", "aVel", "aColor", "aPhase", "aSize"]) slot.geo.attributes[k].needsUpdate = true;
    slot.life = rand(1.9, 2.5);
    slot.t = 0;
    // 多朵烟花错峰绽放（n=1 时 delay=0 即时绽放，点灯 show 节奏完全不受影响）
    slot.delay = i * rand(0.22, 0.36);
    slot.uniforms.uT.value = 0;
    slot.uniforms.uLife.value = slot.life;
    slot.pts.visible = slot.delay <= 0;
    slot.active = true;
  }
}

/* ------------------------------------------------------------
   演出编排：约 6.8 秒的「点灯仪式」
   0.0  星芒先亮（星形光晕与点光放大）
   0.4  丝带自下而上点亮（uSweep 0 → 1.15）
   1.0  挂饰光波自下而上扫过（逐颗提亮）
   0.9  起放烟花，3.0–5.2 加密
   全程  树加速旋转 + 轻微缩放脉冲
   ------------------------------------------------------------ */
const SHOW = {
  dur: 6.8, sweepStart: 0.4, sweepDur: 1.6, waveStart: 1.0, waveDur: 1.8,
  fw: [0.9, 1.6, 2.3, 3.0, 3.5, 4.0, 4.6, 5.2],
};
const show = { active: false, t: 0, fired: 0, flare: 0, sleigh: false, meteor: false };

/** 播放一次点亮演出（会打断正在进行的同一场） */
export function startShow() {
  if (!ribbonUniforms) return;
  if (PERF_ON) perfMark("show:start", performance.now());
  show.active = true; show.t = 0; show.fired = 0; show.sleigh = false; show.meteor = false;
  ribbonUniforms.uSweep.value = 0;
}

function updateShow(dt) {
  if (!show.active) return;
  show.t += dt;
  const t = show.t;
  const sweep = clamp((t - SHOW.sweepStart) / SHOW.sweepDur) * 1.15;
  ribbonUniforms.uSweep.value = sweep;
  while (show.fired < SHOW.fw.length && t >= SHOW.fw[show.fired]) { launchFireworks(1); show.fired++; }
  // 点灯仪式彩蛋：1.1 秒时圣诞老人驾雪橇飞越夜空，2.6 秒时一小群流星跟着划过
  // 若定时雪橇刚起飞（未过半）就让它继续飞完；已过半则强制换向重飞，避免演出中雪橇提前离场
  if (!show.sleigh && t >= 1.1) {
    show.sleigh = true;
    if (sceneMode === "tree") {
      if (!santa.active) launchSleigh();
      else if (santa.t > santa.dur * 0.5) launchSleigh(-santa.dir);
    }
  }
  if (!show.meteor && t >= 2.6) { show.meteor = true; queueBatch(1); }
  const w = (t - SHOW.waveStart) / SHOW.waveDur;
  if (t < SHOW.dur) {
    // 点灯：丝带以下的挂饰逐渐亮起（sweep 以上的先压暗）；光波扫过时再额外提亮
    paintOrnaments((d) => {
      // 开场 0.35s 内先把树平缓压暗再点亮，避免点灯瞬间整棵树「突然熄灯」
      const dim = 1 - 0.88 * smoothstep(0, 0.35, t);
      const base = dim + (1 - dim) * clamp((sweep - d.h) * 8);
      const pulse = (w > -0.2 && w < 1.4) ? 1 + 2.8 * Math.exp(-Math.pow((w - d.h) / 0.09, 2)) : 1;
      return base * pulse;
    });
  }
  show.flare = smoothstep(0, 0.5, t) * (1 - smoothstep(5.4, SHOW.dur, t));
  if (t >= SHOW.dur) {
    show.active = false;
    show.flare = 0;
    ribbonUniforms.uSweep.value = 1.2;
    paintOrnaments(null);
  }
}

/* ------------------------------------------------------------
   圣诞老人雪橇：定时从左 / 右飞越夜空
   - 全部用烘焙顶点色（与庭院同一套 bakeLight），合并成 1 个雪橇网格 + 3 只驯鹿网格；
   - 红金配色不随主题变，灯晕与尾迹星尘取主题辉光色；
   - 亮核反照率 > 1（车灯 1.7、红鼻子 2.2），线性缓冲里会自然进入 bloom；
   - 尾迹是 96 粒加法混合 Points，每帧只更新位置 / 颜色数组。
   ------------------------------------------------------------ */
const santa = {
  group: null, reindeer: [], lanternGlow: null, noseGlow: null, reinMat: null,
  trail: null, trailPos: null, trailCol: null, trailParts: [], trailColor: null,
  emitAcc: 0, emitCursor: 0, active: false, t: 0, dur: 15, dir: 1, lastDir: -1, xr: 40,
};
let sleighTimer = 9;
const SANTA_TRAIL_N = 150;
const _santaV = new THREE.Vector3();
const _reinP0 = new THREE.Vector3(), _reinP1 = new THREE.Vector3();
const _santaFallbackCol = new THREE.Color(1, 0.85, 0.6);

function buildSanta() {
  const g = new THREE.Group();
  g.name = "santa";
  g.visible = false;
  g.frustumCulled = false;
  scene.add(g);
  const light = [0.35, 0.8, 0.5];
  // 色板按 sRGB 直觉给出，而 Three.js 顶点色按线性空间解释：必须先转线性，否则红橇发粉、棕鹿变土黄。
  // HDR 自发光值（>1 的车灯/红鼻子）保持原值，仍能进 bloom。
  const s2l = (v) => (v > 1 ? v : v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
  const bake = (geo, albedo, opt = {}) => {
    const lin = opt.raw ? albedo : [s2l(albedo[0]), s2l(albedo[1]), s2l(albedo[2])];
    return bakeLight(geo, { ambient: 0.34, diffuse: 0.72, rim: 0.18, bounce: 0.1, light, albedo: lin, ...opt });
  };
  // 经典圣诞红金色板（不随主题换色）：深圣诞红、暖棕驯鹿、真金色轨道（峰值不过曝）
  const RED = [0.58, 0.07, 0.08], DEEP = [0.34, 0.05, 0.06], GOLD = [0.86, 0.65, 0.28];
  const WHITE = [0.92, 0.9, 0.85], SKIN = [0.93, 0.69, 0.52], BLACK = [0.05, 0.05, 0.06];
  const BROWN = [0.44, 0.28, 0.17], BELLY = [0.54, 0.41, 0.28], BONE = [0.66, 0.57, 0.44];
  // 精确连接两点 A→B 的锥台几何（起点 A 半径 rA、终点 B 半径 rB），杜绝欧拉角猜错导致的悬空分叉
  const segGeo = (a, b, rA, rB, radial = 8) => {
    const va = new THREE.Vector3(a[0], a[1], a[2]), vb = new THREE.Vector3(b[0], b[1], b[2]);
    const dir = vb.clone().sub(va), len = dir.length();
    const g = new THREE.CylinderGeometry(rB, rA, len, radial);
    g.translate(0, len / 2, 0);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    g.applyMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(q));
    g.translate(va.x, va.y, va.z);
    return g;
  };

  /* ---- 雪橇（车头朝 +x） ---- */
  const parts = [];
  // 滑轨：两条沿 x 的弧线，前端向上卷起
  for (const z of [-0.36, 0.36]) {
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-2.35, 0.06, z), new THREE.Vector3(-1.3, 0.02, z), new THREE.Vector3(-0.1, 0.04, z),
      new THREE.Vector3(0.52, 0.16, z), new THREE.Vector3(0.9, 0.54, z), new THREE.Vector3(0.72, 0.92, z), new THREE.Vector3(0.46, 0.88, z),
    ]);
    parts.push(bake(new THREE.TubeGeometry(curve, 36, 0.052, 8, false), GOLD));
    // TubeGeometry 开口两端用同半径金珠封口（原先是 openEnded=false 但 Tube 端面本就不封口，卷尖露出黑洞缺口）
    for (const p of [curve.getPoint(0), curve.getPoint(1)]) {
      const cap = new THREE.SphereGeometry(0.054, 10, 8); cap.translate(p.x, p.y, p.z);
      parts.push(bake(cap, GOLD));
    }
  }
  // 滑轨支架
  for (const x of [-1.95, -0.75, 0.2]) for (const z of [-0.36, 0.36]) {
    const s = new THREE.CylinderGeometry(0.035, 0.035, 0.46, 6); s.translate(x, 0.26, z);
    parts.push(bake(s, DEEP));
  }
  // 车厢主体 + 前后挡板
  const tub = new THREE.BoxGeometry(1.95, 0.56, 0.96); tub.translate(-1.02, 0.72, 0);
  parts.push(bake(tub, RED));
  const front = new THREE.BoxGeometry(0.13, 0.62, 0.96); front.translate(-0.04, 0.92, 0);
  parts.push(bake(front, RED));
  const back = new THREE.BoxGeometry(0.14, 0.98, 0.96); back.rotateZ(0.16); back.translate(-2.02, 1.1, 0);
  parts.push(bake(back, RED));
  // 金边饰条
  for (const z of [-0.49, 0.49]) {
    const trim = new THREE.BoxGeometry(1.98, 0.07, 0.05); trim.translate(-1.02, 0.98, z);
    parts.push(bake(trim, GOLD));
  }
  const trimF = new THREE.BoxGeometry(0.16, 0.07, 1.0); trimF.translate(-0.04, 1.24, 0);
  parts.push(bake(trimF, GOLD));
  const trimB = new THREE.BoxGeometry(0.16, 0.07, 1.0); trimB.rotateZ(0.16); trimB.translate(-2.1, 1.6, 0);
  parts.push(bake(trimB, GOLD));
  // 靠背顶端的卷涡
  const scroll = new THREE.TorusGeometry(0.15, 0.055, 8, 16, Math.PI * 1.45);
  scroll.rotateY(Math.PI / 2); scroll.rotateX(-0.5); scroll.translate(-2.12, 1.72, 0);
  parts.push(bake(scroll, GOLD));

  // 后座礼物袋 + 两只礼盒
  const sack = new THREE.SphereGeometry(0.36, 14, 10); sack.scale(1, 1.05, 0.95); sack.translate(-1.6, 1.38, 0.02);
  parts.push(bake(sack, [0.46, 0.3, 0.17]));
  const sackNeck = new THREE.CylinderGeometry(0.09, 0.15, 0.2, 8); sackNeck.translate(-1.68, 1.78, 0.02);
  parts.push(bake(sackNeck, [0.4, 0.26, 0.14]));
  const giftA = new THREE.BoxGeometry(0.26, 0.26, 0.26); giftA.rotateY(0.4); giftA.rotateZ(0.16); giftA.translate(-1.28, 1.42, 0.2);
  parts.push(bake(giftA, [0.92, 0.84, 0.64]));
  const giftARib = new THREE.BoxGeometry(0.28, 0.07, 0.07); giftARib.rotateY(0.4); giftARib.rotateZ(0.16); giftARib.translate(-1.28, 1.42, 0.2);
  parts.push(bake(giftARib, RED));
  const giftB = new THREE.BoxGeometry(0.22, 0.22, 0.22); giftB.rotateY(-0.3); giftB.translate(-1.0, 1.3, -0.24);
  parts.push(bake(giftB, [0.16, 0.46, 0.3]));

  // 圣诞老人（坐在车厢里，面朝 +x）
  const skirt = new THREE.CylinderGeometry(0.28, 0.4, 0.52, 14); skirt.translate(-0.78, 1.12, 0);
  parts.push(bake(skirt, RED));
  const coat = new THREE.SphereGeometry(0.33, 14, 10); coat.scale(0.92, 1.12, 0.86); coat.translate(-0.74, 1.42, 0);
  parts.push(bake(coat, RED));
  const hem = new THREE.TorusGeometry(0.37, 0.06, 8, 18); hem.rotateX(Math.PI / 2); hem.translate(-0.78, 0.88, 0);
  parts.push(bake(hem, WHITE));
  const belt = new THREE.TorusGeometry(0.33, 0.05, 8, 18); belt.rotateX(Math.PI / 2); belt.translate(-0.76, 1.24, 0);
  parts.push(bake(belt, BLACK));
  const buckle = new THREE.BoxGeometry(0.08, 0.1, 0.06); buckle.translate(-0.42, 1.24, 0.02);
  parts.push(bake(buckle, GOLD));
  const head = new THREE.SphereGeometry(0.2, 14, 10); head.translate(-0.68, 1.88, 0);
  parts.push(bake(head, SKIN));
  const beard = new THREE.SphereGeometry(0.2, 12, 10); beard.scale(1.0, 1.1, 0.8); beard.translate(-0.62, 1.72, 0.03);
  parts.push(bake(beard, WHITE));
  // 鼻子移到胡子上沿前方（原先 x=-0.5 陷在白胡子内部只露一半），补两颗煤黑眼睛，不再是「无脸白蛋」
  const nose = new THREE.SphereGeometry(0.046, 10, 8); nose.translate(-0.455, 1.87, 0);
  parts.push(bake(nose, [0.88, 0.45, 0.36]));
  for (const ez of [-0.072, 0.072]) {
    const eye = new THREE.SphereGeometry(0.023, 8, 6); eye.translate(-0.492, 1.925, ez);
    parts.push(bake(eye, BLACK));
  }
  const hat = new THREE.ConeGeometry(0.2, 0.46, 14); hat.rotateZ(0.42); hat.translate(-0.88, 2.26, 0);
  parts.push(bake(hat, RED));
  const brim = new THREE.TorusGeometry(0.2, 0.062, 10, 20); brim.rotateX(Math.PI / 2); brim.translate(-0.72, 2.06, 0);
  parts.push(bake(brim, WHITE));
  // 帽尖精确坐标：局部 (0, 0.23) 随帽 rotateZ(0.42) 旋转再平移到帽心，绒球嵌在尖上不再悬空掉球
  const hatTip = new THREE.Vector3(0, 0.23, 0).applyAxisAngle(new THREE.Vector3(0, 0, 1), 0.42).add(new THREE.Vector3(-0.88, 2.26, 0));
  const pom = new THREE.SphereGeometry(0.082, 10, 8); pom.translate(hatTip.x - 0.012, hatTip.y + 0.028, hatTip.z);
  parts.push(bake(pom, WHITE));
  // 双臂对称（原先只建了 z=+0.2 单侧手臂，另一侧看是独臂老人）
  for (const sgn of [1, -1]) {
    const arm = segGeo([-0.6, 1.6, sgn * 0.18], [-0.24, 1.51, sgn * 0.21], 0.09, 0.072, 10);
    parts.push(bake(arm, RED));
    const hand = new THREE.SphereGeometry(0.074, 10, 8); hand.translate(-0.2, 1.5, sgn * 0.21);
    parts.push(bake(hand, WHITE));
  }

  // 车头小灯：灯柱 + 四棱灯帽 + 亮核
  const lampPost = new THREE.CylinderGeometry(0.03, 0.04, 0.34, 6); lampPost.translate(0.02, 1.28, 0.3);
  parts.push(bake(lampPost, GOLD));
  const lampCap = new THREE.ConeGeometry(0.11, 0.12, 4); lampCap.rotateY(Math.PI / 4); lampCap.translate(0.02, 1.62, 0.3);
  parts.push(bake(lampCap, GOLD));
  const lampCore = new THREE.BoxGeometry(0.13, 0.18, 0.13); lampCore.translate(0.02, 1.46, 0.3);
  parts.push(bake(lampCore, [1.7, 1.32, 0.78], { ambient: 1, diffuse: 0.3, rim: 0 }));

  const sledMesh = new THREE.Mesh(mergeColored(parts), new THREE.MeshBasicMaterial({ vertexColors: true }));
  sledMesh.frustumCulled = false;
  g.add(sledMesh);

  /* ---- 驯鹿 ×3（最前面那只红鼻子） ---- */
  const makeReindeer = (rudolph) => {
    const rg = new THREE.Group();
    const rp = [];
    let vCursor = 0;
    const add = (geo, col, opt) => { const b = bake(geo, col, opt); rp.push(b); vCursor += b.attributes.position.count; return vCursor; };
    // 躯干略修长收紧，避免「圆胖胶囊比圣诞老人还大一圈」
    const body = new THREE.SphereGeometry(0.4, 18, 14); body.scale(1.45, 0.8, 0.7);
    add(body, BROWN);
    const belly = new THREE.SphereGeometry(0.31, 14, 10); belly.scale(1.3, 0.62, 0.64); belly.translate(0.03, -0.11, 0);
    add(belly, BELLY);
    add(segGeo([0.38, 0.15, 0], [0.86, 0.66, 0], 0.18, 0.125, 12), BROWN);
    const head = new THREE.SphereGeometry(0.2, 14, 10); head.scale(1.22, 0.92, 0.86); head.translate(0.97, 0.77, 0);
    add(head, BROWN);
    // 吻部用锥台连接到头前侧，不再用黑色直筒圆柱像戴黑口罩
    add(segGeo([1.05, 0.72, 0], [1.28, 0.665, 0], 0.11, 0.082, 10), BELLY);
    const rNose = new THREE.SphereGeometry(0.072, 10, 8); rNose.translate(1.3, 0.66, 0);
    add(rNose, rudolph ? [2.2, 0.32, 0.24] : [0.08, 0.06, 0.05], rudolph ? { ambient: 1, diffuse: 0.25, rim: 0 } : undefined);
    // 鹿眼
    for (const sgn of [-1, 1]) { const eye = new THREE.SphereGeometry(0.024, 8, 6); eye.translate(1.07, 0.81, sgn * 0.135); add(eye, BLACK); }
    // 耳朵：根部埋进颅骨侧上方（深约 0.1），锥尖朝外后上伸出——旧版 rotateX 反向导致内扣成悬空三角
    for (const sgn of [-1, 1]) {
      add(segGeo([0.88, 0.85, sgn * 0.1], [0.8, 1.05, sgn * 0.25], 0.052, 0.012, 7), BROWN);
    }
    // 鹿角：主干底部深埋进颅骨顶（修掉头顶黑孔），分叉起点用 lerp 精确取在主干轴线上
    const lerp3 = (p, q, t) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t];
    for (const sgn of [-1, 1]) {
      const b0 = [0.92, 0.87, sgn * 0.07], b1 = [0.84, 1.34, sgn * 0.13];
      add(segGeo(b0, b1, 0.034, 0.018, 7), BONE);
      const tA = lerp3(b0, b1, 0.36), tB = lerp3(b0, b1, 0.68);
      add(segGeo(tA, [tA[0] + 0.2, tA[1] + 0.12, tA[2] + sgn * 0.03], 0.024, 0.012, 6), BONE);   // 眉叉朝前
      add(segGeo(tB, [tB[0] + 0.13, tB[1] + 0.22, tB[2] + sgn * 0.05], 0.021, 0.01, 6), BONE);   // 中叉朝上外
      add(segGeo(b1, [b1[0] - 0.08, b1[1] + 0.13, b1[2] + sgn * 0.03], 0.018, 0.009, 6), BONE);  // 顶叉向后分尖
    }
    // 尾巴：根部深埋在臀部里（原 x=-0.68 在体长半径 0.63 之外，成了一枚悬空三角箭头），向后略上扬
    add(segGeo([-0.48, 0.12, 0], [-0.7, 0.23, 0], 0.065, 0.018, 8), BELLY);

    // 四条腿：大腿+小腿+顺腿轴的深色小蹄，记录髋部枢轴供飞行时 CPU 摆腿（对角成组交错迈步）
    const legDefs = [
      { hip: [0.38, -0.08, 0.17], knee: [0.52, -0.34, 0.17], ank: [0.68, -0.56, 0.17], phase: 0, front: true },
      { hip: [0.38, -0.08, -0.17], knee: [0.52, -0.34, -0.17], ank: [0.68, -0.56, -0.17], phase: Math.PI * 0.9, front: true },
      { hip: [-0.38, -0.08, 0.17], knee: [-0.54, -0.34, 0.17], ank: [-0.68, -0.56, 0.17], phase: Math.PI, front: false },
      { hip: [-0.38, -0.08, -0.17], knee: [-0.54, -0.34, -0.17], ank: [-0.68, -0.56, -0.17], phase: Math.PI * 0.1, front: false },
    ];
    const legsMeta = [];
    for (const L of legDefs) {
      const start = vCursor;
      add(segGeo(L.hip, L.knee, 0.05, 0.036, 8), BROWN);
      add(segGeo(L.knee, L.ank, 0.036, 0.026, 8), BROWN);
      const dir = new THREE.Vector3(L.ank[0] - L.knee[0], L.ank[1] - L.knee[1], L.ank[2] - L.knee[2]).normalize();
      const hTop = [L.ank[0] - dir.x * 0.06, L.ank[1] - dir.y * 0.06, L.ank[2] - dir.z * 0.06];
      const hBot = [L.ank[0] + dir.x * 0.07, L.ank[1] + dir.y * 0.07, L.ank[2] + dir.z * 0.07];
      add(segGeo(hTop, hBot, 0.03, 0.038, 8), [0.12, 0.08, 0.055]);
      const count = vCursor - start;
      legsMeta.push({ start, count, px: L.hip[0], py: L.hip[1], phase: L.phase, front: L.front, rx: new Float32Array(count), ry: new Float32Array(count) });
    }
    const geo = mergeColored(rp);
    const pos = geo.attributes.position.array;
    for (const L of legsMeta) {
      for (let v = 0; v < L.count; v++) {
        L.rx[v] = pos[(L.start + v) * 3] - L.px;
        L.ry[v] = pos[(L.start + v) * 3 + 1] - L.py;
      }
    }
    const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true }));
    mesh.frustumCulled = false;
    rg.add(mesh);
    rg.userData.geo = geo;
    rg.userData.legs = legsMeta;
    return rg;
  };

  const sparkTex = radialTexture("rgba(255,255,255,1)", "rgba(255,232,180,0.55)", "rgba(255,190,110,0)");
  const mkGlow = (color, scale, x, y, z) => {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({
      map: sparkTex, color, transparent: true, opacity: 0.85,
      blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
    }));
    sp.scale.set(scale, scale, 1);
    sp.position.set(x, y, z);
    sp.renderOrder = 4;
    return sp;
  };

  // 三只驯鹿排成一列（雪橇 → 中间 → 领头红鼻子），抬高基础高度让鹿蹄离开滑轨高度，比例缩小到 0.9
  const deerX = [1.9, 3.8, 5.7], deerY = [0.82, 0.86, 0.82];
  santa.reindeer = [];
  for (let i = 0; i < 3; i++) {
    const r = makeReindeer(i === 2);
    r.position.set(deerX[i], deerY[i], 0);
    r.userData.baseY = deerY[i];
    r.scale.setScalar(0.9);
    g.add(r);
    santa.reindeer.push(r);
    if (i === 2) {
      santa.noseGlow = mkGlow(0xff5a3c, 0.48, 1.32, 0.66, 0);
      r.add(santa.noseGlow);
    }
  }

  // 动态挽具绳：左右双手 → 第一只鹿两侧胸挽具；相邻鹿之间从侧腹挽具拉到下一鹿肩挽具。
  // 全部合进 1 个 LineSegments（1 次 draw call），每帧按鹿当前位置/俯仰重算端点，绝不脱开或横穿鹿身。
  santa.reinMat = new THREE.LineBasicMaterial({
    color: 0xffd9a0, transparent: true, opacity: 0.62,
    blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
  });
  const reinSpecs = [];
  for (const sgn of [-1, 1]) {
    reinSpecs.push({ fromObj: null, fromLocal: new THREE.Vector3(-0.2, 1.5, sgn * 0.21), toObj: santa.reindeer[0], toLocal: new THREE.Vector3(0.36, 0.22, sgn * 0.16), sag: 0.2 });
  }
  for (let i = 0; i < 2; i++) {
    for (const sgn of [-1, 1]) {
      reinSpecs.push({ fromObj: santa.reindeer[i], fromLocal: new THREE.Vector3(-0.32, 0.1, sgn * 0.2), toObj: santa.reindeer[i + 1], toLocal: new THREE.Vector3(0.36, 0.22, sgn * 0.16), sag: 0.12 });
    }
  }
  const reinSegs = 10;
  const reinGeo = new THREE.BufferGeometry();
  const reinArr = new Float32Array(reinSpecs.length * reinSegs * 6);
  reinGeo.setAttribute("position", new THREE.BufferAttribute(reinArr, 3));
  const reinLines = new THREE.LineSegments(reinGeo, santa.reinMat);
  reinLines.frustumCulled = false;
  g.add(reinLines);
  santa.reinLines = reinLines; santa.reinGeo = reinGeo; santa.reinArr = reinArr;
  santa.reinSpecs = reinSpecs; santa.reinSegs = reinSegs;

  // 车头灯晕（缩小一点，露出灯柱灯帽造型而不是一团白光盖过去）
  santa.lanternGlow = mkGlow(0xffcf8a, 0.44, 0.02, 1.47, 0.34);
  g.add(santa.lanternGlow);

  /* ---- 尾迹星尘 ---- */
  const tGeo = new THREE.BufferGeometry();
  const tPos = new Float32Array(SANTA_TRAIL_N * 3), tCol = new Float32Array(SANTA_TRAIL_N * 3);
  tGeo.setAttribute("position", new THREE.BufferAttribute(tPos, 3));
  tGeo.setAttribute("color", new THREE.BufferAttribute(tCol, 3));
  const tMat = new THREE.PointsMaterial({
    map: sparkTex, size: 0.55, sizeAttenuation: true, vertexColors: true,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
  });
  const trail = new THREE.Points(tGeo, tMat);
  trail.frustumCulled = false;
  trail.renderOrder = 3;
  trail.visible = false;
  scene.add(trail);
  santa.trail = trail; santa.trailPos = tPos; santa.trailCol = tCol;
  santa.trailParts = Array.from({ length: SANTA_TRAIL_N }, () => ({ life: 0, max: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 }));

  santa.group = g;
  paintSanta(theme());
}

/** 主题换色：灯晕 / 尾迹 / 缰绳取主题辉光与金属色，雪橇本体保持经典红金 */
function paintSanta(T) {
  if (!santa.group) return;
  const warm = new THREE.Color(T.glow).lerp(new THREE.Color(0xffffff), 0.22);
  if (santa.lanternGlow) santa.lanternGlow.material.color.copy(new THREE.Color(T.pool).lerp(new THREE.Color(0xffffff), 0.25));
  if (santa.noseGlow) santa.noseGlow.material.color.setHex(0xff7a5a);
  if (santa.reinMat) santa.reinMat.color.setHex(T.metal);
  santa.trailColor = warm;
}

/** 让圣诞老人出发飞一趟（forceDir: 1 左→右 / -1 右→左；不传则与上一趟反向） */
function launchSleigh(forceDir) {
  if (!santa.group) return;
  if (santa.active && forceDir === undefined) return;
  // 按当前相机到雪橇航迹平面（z=-34）的真实半幅宽度推算起终点，再外加编队全长余量（雪橇+3鹿约 9.5 单位），
  // 保证雪橇和鹿队完全飞出画面两侧再隐藏，不会在屏幕边缘凭空消失（原固定 xr 上限 50 在广角/拉近机位下会提前消失）。
  const halfW = camera ? Math.abs(camera.position.z + 34) * Math.tan(THREE.MathUtils.degToRad(camera.fov) * 0.5) * camera.aspect : 26;
  const camShiftX = camera ? Math.abs(camera.position.x) * 0.6 : 0;
  santa.xr = clamp(halfW + camShiftX + 11, 24, 90);
  santa.active = true;
  santa.t = 0;
  santa.dur = rand(13, 16);
  santa.dir = forceDir || (santa.lastDir === 1 ? -1 : 1);
  santa.lastDir = santa.dir;
  santa.emitAcc = 0;
  santa.group.visible = true;
  santa.group.position.set(-santa.dir * santa.xr, 13.2, -34);
  santa.group.rotation.set(0, santa.dir > 0 ? 0 : Math.PI, 0);
}

function updateSanta(dt, time, fade) {
  if (!santa.group) return;
  // 定时：入场后约 9 秒第一次，此后每 34–58 秒一趟（精简模式与跨年心愿夜不再自动起飞）
  if (!LITE_MODE && sceneMode === "tree") {
    sleighTimer -= dt;
    if (sleighTimer <= 0) { sleighTimer = rand(34, 58); launchSleigh(); }
  }

  // —— 尾迹粒子：先推进已有的 ——
  const parts = santa.trailParts, pos = santa.trailPos, colArr = santa.trailCol;
  const baseCol = santa.trailColor || _santaFallbackCol;
  let anyAlive = false;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (p.life <= 0) { colArr[i * 3] = colArr[i * 3 + 1] = colArr[i * 3 + 2] = 0; continue; }
    anyAlive = true;
    p.life -= dt;
    p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
    p.vy -= 0.25 * dt;
    const k = clamp(p.life / p.max);
    const tw = 0.65 + 0.35 * Math.sin(time * 18 + i * 2.1);
    // 刚喷出时偏白（像被雪橇灯照亮的冰晶），随后过渡到尾迹主题色
    const born = smoothstep(0.70, 1.0, k) * 0.55;
    pos[i * 3] = p.x; pos[i * 3 + 1] = p.y; pos[i * 3 + 2] = p.z;
    colArr[i * 3]     = (baseCol.r * (1 - born) + 0.92 * born) * k * tw;
    colArr[i * 3 + 1] = (baseCol.g * (1 - born) + 0.94 * born) * k * tw;
    colArr[i * 3 + 2] = (baseCol.b * (1 - born) + 1.00 * born) * k * tw;
  }

  if (santa.active) {
    santa.t += dt;
    const k = clamp(santa.t / santa.dur, 0, 1);
    const dir = santa.dir, xr = santa.xr;
    const x = dir * lerp(-xr, xr, k);
    const y = 13.2 + Math.sin(k * Math.PI) * 3.0 + Math.sin(time * 1.7) * 0.24;
    const z = -34 + Math.sin(k * Math.PI) * 3.2;
    santa.group.position.set(x, y, z);
    santa.group.rotation.set(Math.sin(time * 1.15) * 0.035, dir > 0 ? 0 : Math.PI, Math.sin(time * 1.5) * 0.045);
    santa.group.scale.setScalar(1.12);
    santa.group.updateMatrixWorld(true);
    // 驯鹿奔跑：整只轻起伏 + 四条腿绕髋部枢轴前后摆动（对角腿相位交错），不再像钉死的木棍木偶
    for (let i = 0; i < santa.reindeer.length; i++) {
      const r = santa.reindeer[i];
      const ph = time * 8.0 - i * 0.85;
      r.position.y = r.userData.baseY + Math.abs(Math.sin(ph)) * 0.13;
      r.rotation.z = Math.sin(ph) * 0.055;
      const legs = r.userData.legs;
      if (legs && !REDUCED_MOTION) {
        const pos = r.userData.geo.attributes.position.array;
        for (let li = 0; li < legs.length; li++) {
          const L = legs[li];
          const swing = Math.sin(ph + L.phase) * 0.36 * (L.front ? 1 : -1);
          const cs = Math.cos(swing), sn = Math.sin(swing);
          for (let v = 0; v < L.count; v++) {
            const k = (L.start + v) * 3, rx = L.rx[v], ry = L.ry[v];
            pos[k] = L.px + rx * cs - ry * sn;
            pos[k + 1] = L.py + rx * sn + ry * cs;
          }
        }
        r.userData.geo.attributes.position.needsUpdate = true;
      }
      r.updateMatrix();   // 供下方缰绳端点按当前鹿位计算（g 局部空间）
    }
    // 动态缰绳：左右双手到第一只鹿、相邻鹿之间的挽具绳全部跟随当前鹿身，端点不再悬空脱开
    if (santa.reinGeo) {
      const arr = santa.reinArr, segs = santa.reinSegs, specs = santa.reinSpecs;
      for (let sIdx = 0; sIdx < specs.length; sIdx++) {
        const s = specs[sIdx];
        _reinP0.copy(s.fromLocal); if (s.fromObj) _reinP0.applyMatrix4(s.fromObj.matrix);
        _reinP1.copy(s.toLocal).applyMatrix4(s.toObj.matrix);
        for (let k2 = 0; k2 < segs; k2++) {
          const u0 = k2 / segs, u1 = (k2 + 1) / segs, o = (sIdx * segs + k2) * 6;
          arr[o]     = lerp(_reinP0.x, _reinP1.x, u0);
          arr[o + 1] = lerp(_reinP0.y, _reinP1.y, u0) - s.sag * 4 * u0 * (1 - u0);
          arr[o + 2] = lerp(_reinP0.z, _reinP1.z, u0);
          arr[o + 3] = lerp(_reinP0.x, _reinP1.x, u1);
          arr[o + 4] = lerp(_reinP0.y, _reinP1.y, u1) - s.sag * 4 * u1 * (1 - u1);
          arr[o + 5] = lerp(_reinP0.z, _reinP1.z, u1);
        }
      }
      santa.reinGeo.attributes.position.needsUpdate = true;
    }
    // 尾迹发射：每秒约 58 粒，从雪橇尾部喷出。
    // 用游标找空闲粒子（原来每粒 parts.find(闭包) 会持续产生短命闭包）
    santa.emitAcc += dt * 105;
    while (santa.emitAcc >= 1) {
      santa.emitAcc -= 1;
      const nParts = parts.length;
      let p = null;
      for (let j = 0; j < nParts; j++) {
        const idx = (santa.emitCursor + j) % nParts;
        if (parts[idx].life <= 0) { p = parts[idx]; santa.emitCursor = (idx + 1) % nParts; break; }
      }
      if (!p) p = parts[(Math.random() * nParts) | 0];
      _santaV.set(-2.35 + rand(-0.15, 0.25), 0.75 + rand(-0.35, 0.45), rand(-0.35, 0.35)).applyMatrix4(santa.group.matrixWorld);
      p.x = _santaV.x; p.y = _santaV.y; p.z = _santaV.z;
      p.vx = dir * rand(-1.2, 0.2) + rand(-0.35, 0.35);
      p.vy = rand(-0.55, 0.1);
      p.vz = rand(-0.35, 0.35);
      p.max = p.life = rand(0.8, 1.6);
    }
    if (santa.lanternGlow) santa.lanternGlow.material.opacity = 0.55 * fade;
    if (santa.noseGlow) santa.noseGlow.material.opacity = 0.68 * fade;
    santa.trail.material.size = 0.55;   // Three 的 sizeAttenuation 内部已按画布物理高度缩放，不能再乘 dpr 把尾迹缩小
    if (k >= 1) {
      santa.active = false;
      santa.group.visible = false;
    }
  }
  if (anyAlive || santa.active) {
    santa.trail.visible = true;
    santa.trail.geometry.attributes.position.needsUpdate = true;
    santa.trail.geometry.attributes.color.needsUpdate = true;
  } else if (santa.trail.visible) {
    santa.trail.visible = false;
  }
}

/* ------------------------------------------------------------
   近景飘雪：给画面纵深
   只有远景星点和树本身时，空间是「平」的。加一层缓慢下落、带横向漂移的
   雪花（世界坐标，不随树旋转），树前后就有了层次。
   ------------------------------------------------------------ */
let snowUniforms = null;
const SNOW_VERT = `
  attribute float aPhase;
  attribute float aSpeed;
  attribute float aSize;
  uniform float uTime;
  uniform float uDpr;
  varying float vAlpha;
  void main() {
    vec3 p = position;
    // y 在 [-8.5, 8.5] 之间循环下落
    p.y = mod(p.y - uTime * aSpeed + 8.5, 17.0) - 8.5;
    p.x += sin(uTime * 0.32 + aPhase) * 0.55;
    p.z += cos(uTime * 0.26 + aPhase * 1.3) * 0.55;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_PointSize = aSize * uDpr * (150.0 / max(-mv.z, 1.0));
    // 太近的雪花淡出，避免糊在镜头前；上下两端也淡出
    vAlpha = smoothstep(1.5, 4.0, -mv.z) * (0.55 + 0.45 * sin(uTime * 1.1 + aPhase));
    vAlpha *= smoothstep(0.0, 1.2, p.y + 8.5) * smoothstep(0.0, 1.2, 8.5 - p.y);
    gl_Position = projectionMatrix * mv;
  }
`;
const SNOW_FRAG = `
  precision mediump float;
  uniform float uFade;
  uniform vec3 uColor;
  varying float vAlpha;
  void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float d = length(uv);
    if (d > 0.5) discard;
    float a = pow(smoothstep(0.5, 0.0, d), 1.6) * vAlpha * uFade * 0.5;
    gl_FragColor = vec4(uColor, a);
  }
`;
function buildSnow() {
  const N = 520;
  const pos = new Float32Array(N * 3);
  const phase = new Float32Array(N);
  const speed = new Float32Array(N);
  const size = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const r = rand(3.5, 15), a = Math.random() * Math.PI * 2;
    pos[i * 3] = Math.cos(a) * r;
    pos[i * 3 + 1] = rand(-8.5, 8.5);
    pos[i * 3 + 2] = Math.sin(a) * r;
    phase[i] = rand(0, Math.PI * 2);
    speed[i] = rand(0.25, 0.75);
    size[i] = rand(0.035, 0.085);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("aPhase", new THREE.BufferAttribute(phase, 1));
  g.setAttribute("aSpeed", new THREE.BufferAttribute(speed, 1));
  g.setAttribute("aSize", new THREE.BufferAttribute(size, 1));
  snowUniforms = { uTime: { value: 0 }, uDpr: { value: quality.dpr }, uFade: { value: 1 }, uColor: { value: new THREE.Color(theme().snow) } };
  const mat = new THREE.ShaderMaterial({
    uniforms: snowUniforms,
    vertexShader: SNOW_VERT,
    fragmentShader: SNOW_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const pts = new THREE.Points(g, mat);
  pts.frustumCulled = false;
  scene.add(pts);

  // 前景虚化雪：贴近镜头的几十片大而淡的雪影，给画面一层「镜头前的空气」，
  // 树（中景）与夜空（远景）之外多出第三层纵深
  const NB = 48;
  const bPos = new Float32Array(NB * 3), bPhase = new Float32Array(NB), bSpeed = new Float32Array(NB), bSize = new Float32Array(NB);
  for (let i = 0; i < NB; i++) {
    const r = rand(2.2, 6.5), a = Math.random() * Math.PI * 2;
    bPos[i * 3] = Math.cos(a) * r; bPos[i * 3 + 1] = rand(-6, 6); bPos[i * 3 + 2] = rand(4.5, 11.5);
    bPhase[i] = rand(0, Math.PI * 2); bSpeed[i] = rand(0.18, 0.5); bSize[i] = rand(0.32, 0.85);
  }
  const bg = new THREE.BufferGeometry();
  bg.setAttribute("position", new THREE.BufferAttribute(bPos, 3));
  bg.setAttribute("aPhase", new THREE.BufferAttribute(bPhase, 1));
  bg.setAttribute("aSpeed", new THREE.BufferAttribute(bSpeed, 1));
  bg.setAttribute("aSize", new THREE.BufferAttribute(bSize, 1));
  const bMat = new THREE.ShaderMaterial({
    uniforms: snowUniforms,
    vertexShader: `
      attribute float aPhase; attribute float aSpeed; attribute float aSize;
      uniform float uTime; uniform float uDpr; varying float vAlpha;
      void main() {
        vec3 p = position;
        p.y = mod(p.y - uTime * aSpeed + 6.0, 12.0) - 6.0;
        p.x += sin(uTime * 0.24 + aPhase) * 0.9;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = aSize * uDpr * (150.0 / max(-mv.z, 1.0));
        vAlpha = smoothstep(0.8, 2.6, -mv.z) * (0.6 + 0.4 * sin(uTime * 0.8 + aPhase));
        vAlpha *= smoothstep(0.0, 1.4, p.y + 6.0) * smoothstep(0.0, 1.4, 6.0 - p.y);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      precision mediump float;
      uniform float uFade; uniform vec3 uColor; varying float vAlpha;
      void main() {
        vec2 uv = gl_PointCoord - 0.5; float d = length(uv);
        if (d > 0.5) discard;
        float a = pow(smoothstep(0.5, 0.0, d), 1.9) * vAlpha * uFade * 0.11;
        gl_FragColor = vec4(uColor, a);
      }
    `,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const bokeh = new THREE.Points(bg, bMat);
  bokeh.frustumCulled = false;
  bokeh.renderOrder = 4;
  scene.add(bokeh);
}

/* ============================================================
   三·五、线性累加 + 色调映射合成
   ------------------------------------------------------------
   问题：加色混合必须在线性空间累加。如果每个粒子各自先做 sRGB 编码再叠加，
   弱通道会被编码曲线抬起来（线性 0.047 的红 → sRGB 0.24），十几个粒子叠上去
   三个通道一起顶到 1.0，树就成了一片没有色相的白。反过来若完全不编码，
   颜色偏暗且与内置材质不在同一条管线上。

   做法：把发光层（粒子 / 星点 / 光环 / 心形）先画进一张半浮点线性目标，
   让它们在线性空间里累加，最后用一屏 quad 对「累加后的和」做一次 ACES
   色调映射 + sRGB 编码。色调映射作用在总和上，亮部有真正的肩部滚降，
   既能把能量调高让树重新发光，又不会把结构烧平。

   照片相框不走这条路径 —— 它们不是加色的，需要保持原色、清晰、不被压暗，
   所以单独一个 layer 在合成之后直接上屏。
   ============================================================ */
const PHOTO_LAYER = 1;
let sceneRT = null;
let photoRT = null;                                              // 照片层独立目标（与场景同尺寸、线性 HDR）
let bloomA = null, bloomB = null, bloomC = null, bloomD = null;   // 半分辨率 / 四分之一分辨率
let fsScene = null, fsCamera = null, fsQuad = null;
let matBright = null, matBlur = null, matComposite = null, matOverlay = null;
const _fsSize = new THREE.Vector2();

/**
 * Bloom 参数（线性 HDR 空间，累加后的和）。
 * 阈值 0.62 是「只有真正发亮的部分才溢光」—— 树身主体亮度约 0.3~0.5，
 * 不会被糊成一片雾；阈值太低会让整棵树变成一团柔光，结构全丢。
 */
const BLOOM_THRESHOLD = 0.74;
const BLOOM_KNEE = 0.36;
const BLOOM_TIGHT = 0.44;   // 半分辨率两趟高斯：贴边的光晕
const BLOOM_WIDE = 0.44;    // 四分之一分辨率：大范围外晕

/** 当前设备是否支持半浮点颜色缓冲；不支持就退回直接上屏。 */
function canUseLinearTarget() {
  try {
    if (!renderer.capabilities.isWebGL2) return false;
    const ext = renderer.extensions;
    return ext.has("EXT_color_buffer_float") || ext.has("EXT_color_buffer_half_float");
  } catch (e) {
    return false;
  }
}

const FS_VERT = `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

// 亮部提取 + 4 点盒式降采样
const BRIGHT_FRAG = `
  uniform sampler2D tSrc;
  uniform vec2 uTexel;
  uniform float uThreshold;
  uniform float uKnee;
  varying vec2 vUv;
  void main() {
    vec3 c = texture2D(tSrc, vUv + uTexel * vec2(-0.5, -0.5)).rgb
           + texture2D(tSrc, vUv + uTexel * vec2( 0.5, -0.5)).rgb
           + texture2D(tSrc, vUv + uTexel * vec2(-0.5,  0.5)).rgb
           + texture2D(tSrc, vUv + uTexel * vec2( 0.5,  0.5)).rgb;
    c *= 0.25;
    float l = max(c.r, max(c.g, c.b));
    // 软膝：低于阈值不发光，越过 knee 后全额通过，避免亮部边缘出现硬边
    float k = smoothstep(uThreshold, uThreshold + uKnee, l);
    gl_FragColor = vec4(c * k, 1.0);
  }
`;

// 可分离高斯：5 个采样点覆盖 6.5 个纹素（权重取自 9 抽头核的对称合并）
const BLUR_FRAG = `
  uniform sampler2D tSrc;
  uniform vec2 uDir;
  varying vec2 vUv;
  void main() {
    vec3 s = texture2D(tSrc, vUv).rgb * 0.2270270270;
    s += texture2D(tSrc, vUv + uDir * 1.3846153846).rgb * 0.3162162162;
    s += texture2D(tSrc, vUv - uDir * 1.3846153846).rgb * 0.3162162162;
    s += texture2D(tSrc, vUv + uDir * 3.2307692308).rgb * 0.0702702703;
    s += texture2D(tSrc, vUv - uDir * 3.2307692308).rgb * 0.0702702703;
    gl_FragColor = vec4(s, 1.0);
  }
`;

const COMPOSITE_FRAG = `
  uniform sampler2D tScene;
  uniform sampler2D tBloomTight;
  uniform sampler2D tBloomWide;
  uniform sampler2D tPhoto;     // 照片层（预乘 alpha，线性 HDR）
  uniform float uPhotoMix;      // 0 = 这一帧没有照片层
  uniform float uExposure;
  uniform float uTight;
  uniform float uWide;
  uniform float uReveal;        // 0..1 光幕自下而上揭示的进度；>=1 表示已完全揭开
  uniform float uRevealTime;
  uniform vec3 uRevealColor;
  uniform float uTime;          // 颗粒随机相位
  uniform float uVignette;      // 暗角强度
  uniform float uGrain;         // 胶片颗粒强度（显示空间）
  uniform float uAberration;    // 边缘色差 UV 偏移
  uniform float uFxaa;          // 低档位（无 MSAA）时用 FXAA 补抗锯齿
  uniform vec2 uTexel;          // 场景目标的一个纹素
  varying vec2 vUv;

  float rhash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
  float rnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(rhash(i), rhash(i + vec2(1.0, 0.0)), u.x),
               mix(rhash(i + vec2(0.0, 1.0)), rhash(i + vec2(1.0, 1.0)), u.x), u.y);
  }
  float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
  // 紧凑版 FXAA：3×3 亮度找边缘方向，再沿垂直方向做一次受限混合
  vec3 fxaaSample(vec2 uv) {
    vec3 rgbM = texture2D(tScene, uv).rgb;
    float lM = luma(rgbM);
    float lNW = luma(texture2D(tScene, uv + vec2(-1.0, -1.0) * uTexel).rgb);
    float lNE = luma(texture2D(tScene, uv + vec2( 1.0, -1.0) * uTexel).rgb);
    float lSW = luma(texture2D(tScene, uv + vec2(-1.0,  1.0) * uTexel).rgb);
    float lSE = luma(texture2D(tScene, uv + vec2( 1.0,  1.0) * uTexel).rgb);
    float lMin = min(lM, min(min(lNW, lNE), min(lSW, lSE)));
    float lMax = max(lM, max(max(lNW, lNE), max(lSW, lSE)));
    if (lMax - lMin < max(0.0312, lMax * 0.125)) return rgbM;
    vec2 dir = vec2(-((lNW + lNE) - (lSW + lSE)), ((lNW + lSW) - (lNE + lSE)));
    float dirReduce = max((lNW + lNE + lSW + lSE) * 0.25 * 0.125, 0.0078125);
    float rcp = 1.0 / (min(abs(dir.x), abs(dir.y)) + dirReduce);
    dir = clamp(dir * rcp, vec2(-8.0), vec2(8.0)) * uTexel;
    vec3 rgbA = 0.5 * (texture2D(tScene, uv + dir * (1.0 / 3.0 - 0.5)).rgb
                     + texture2D(tScene, uv + dir * (2.0 / 3.0 - 0.5)).rgb);
    vec3 rgbB = rgbA * 0.5 + 0.25 * (texture2D(tScene, uv - dir * 0.5).rgb
                                   + texture2D(tScene, uv + dir * 0.5).rgb);
    float lB = luma(rgbB);
    return (lB < lMin || lB > lMax) ? rgbA : rgbB;
  }

  void main() {
    vec2 uv = vUv;
    // 光幕只在揭示期间存在；uReveal>=1 后整段分支被跳过，不再每像素算噪声
    bool revealing = uReveal < 0.9999;
    vec2 dis = vec2(0.0);
    float below = 0.0, vis = 1.0, glowAmt = 0.0;
    if (revealing) {
      // 光幕前沿：线性上升 + 中间略高（像穹顶一样先把树包住）+ 轻微起伏
      float wave = 0.016 * sin(uv.x * 9.0 + uRevealTime * 1.3)
                 + 0.009 * sin(uv.x * 23.0 - uRevealTime * 2.1)
                 + 0.005 * sin(uv.x * 47.0 + uRevealTime * 3.4);
      float dome = 0.050 * (1.0 - pow(abs(uv.x - 0.5) * 2.0, 1.6)) * (1.0 - smoothstep(0.70, 1.0, uReveal));
      float edge = -0.015 + uReveal * 1.03 + dome * (0.35 + 0.65 * uReveal) + wave * (0.5 + 0.5 * uReveal);
      below = edge - uv.y;       // > 0 表示在前沿之下（已被光照亮）
      vis = smoothstep(-0.012, 0.03, below);
      glowAmt = smoothstep(0.0, 0.05, uReveal) * (1.0 - smoothstep(0.86, 1.0, uReveal));
      // 贴近前沿的轻微纵向折射，让画面像隔着热浪浮出来
      dis = vec2(0.0, 0.004 * exp(-abs(below) * 26.0) * sin(uv.x * 30.0 + uRevealTime * 2.4));
    }

    // 镜头色差：越靠边缘 RGB 分离越明显，只留极轻的一点暖边
    vec2 ca = uv - 0.5;
    float caAmt = uAberration * (0.25 + dot(ca, ca) * 2.2);
    vec2 suv = uv + dis;
    vec3 c;
    if (uFxaa > 0.5) {
      c = fxaaSample(suv);
    } else {
      c = vec3(
        texture2D(tScene, suv + ca * caAmt).r,
        texture2D(tScene, suv).g,
        texture2D(tScene, suv - ca * caAmt).b
      );
    }
    c += texture2D(tBloomTight, suv).rgb * uTight;
    c += texture2D(tBloomWide, suv).rgb * uWide;
    c *= uExposure;

    // 照片层并入合成：和场景一起吃曝光 / 分离色调 / 暗角 / ACES 色调映射 / 胶片颗粒，
    // 不再像一张贴在调好色的画面上的贴纸（photoRT 里是预乘 alpha，按 over 合成）
    if (uPhotoMix > 0.5) {
      vec4 ph = texture2D(tPhoto, uv);
      c = c * (1.0 - ph.a) + ph.rgb * 1.08;
    }

    // 分离色调：暗部压一点青蓝、亮部提一点暖金，夜色有冷暖层次而不是死黑
    float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
    c *= mix(vec3(0.92, 0.97, 1.07), vec3(1.06, 1.0, 0.93), smoothstep(0.04, 0.55, lum));

    if (revealing) {
      // 光幕前沿：白芯 + 暖亮带 + 柔晕 + 竖向光线（线性 HDR 里叠加，色调映射后自然出白芯）
      float band = exp(-abs(below) * 46.0);
      float halo = exp(-abs(below) * 9.0);
      float core = exp(-abs(below) * 120.0);
      float rays = 0.72 + 0.28 * rnoise(vec2(uv.x * 58.0 + uRevealTime * 0.7, 3.0 + uRevealTime * 0.5));
      rays *= 0.78 + 0.22 * rnoise(vec2(uv.x * 19.0 - uRevealTime * 0.4, 9.0));
      vec3 lightCol = uRevealColor * (core * 1.9 * rays + band * 0.95 * rays + halo * 0.18 * rays);
      // 余晖：前沿扫过之后，下方留一层正在褪去的暖光，像光真的「照过」
      float after = exp(-max(below, 0.0) * 11.0) * smoothstep(0.0, 0.04, below);
      // 星屑：贴在前沿上的细碎闪点，让光幕有颗粒而不是一条干净的白线
      float sparkle = pow(rnoise(vec2(uv.x * 160.0 + uRevealTime * 2.4, uv.y * 120.0 - uRevealTime * 3.2)), 14.0) * band;
      // 光幕之上留一层极暗的夜色而不是纯黑，避免硬边
      vec3 night = vec3(0.004, 0.008, 0.016);
      c = mix(night, c, vis);
      // 前沿上方的余辉只留很窄一段，避免在未揭示区形成一条条竖向亮柱
      float aboveFade = smoothstep(-0.055, 0.004, below);
      c += lightCol * glowAmt * aboveFade;
      c += uRevealColor * (halo * 0.12 * vis + after * 0.14) * glowAmt;
      c += uRevealColor * sparkle * 2.0 * glowAmt;
    }

    // 暗角：四角轻压，把视线收拢到树与星顶
    float rr = length((uv - 0.5) * vec2(1.06, 1.0));
    float vig = 1.0 - smoothstep(0.26, 0.86, rr);
    c *= mix(1.0 - uVignette, 1.0, vig);

    gl_FragColor = vec4(c, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    // 胶片颗粒：放在 sRGB 编码之后，压掉暗部色带，也把照片层之外的画面统一成一种质感
    float g = rhash(gl_FragCoord.xy + floor(uTime * 24.0) * 17.0) - 0.5;
    gl_FragColor.rgb += g * uGrain;
  }
`;

// 照片层之后叠一层极轻的胶片颗粒：让照片和场景共享同一种颗粒质感，不再像贴上去的
const OVERLAY_FRAG = `
  uniform float uTime;
  uniform float uGrain;
  varying vec2 vUv;
  float ohash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
  void main() {
    float n = ohash(gl_FragCoord.xy + floor(uTime * 24.0) * 17.0) - 0.5;
    gl_FragColor = vec4(vec3(n > 0.0 ? 1.0 : 0.0), abs(n) * uGrain);
  }
`;

function buildComposite() {
  if (!canUseLinearTarget()) return false;  const rt = (extra) => new THREE.WebGLRenderTarget(4, 4, {
    type: THREE.HalfFloatType,   // 线性、高动态范围，累加不提前裁切
    colorSpace: THREE.LinearSRGBColorSpace,
    depthBuffer: false,
    ...extra,
  });
  sceneRT = rt({ depthBuffer: true, samples: msaaSamples() });   // MSAA 按档位开：实体挂饰/礼物盒/树干的边缘不再锯齿
  photoRT = rt({ depthBuffer: true, samples: msaaSamples() });   // 照片层：单独一趟渲染后再并入合成
  bloomA = rt(); bloomB = rt(); bloomC = rt(); bloomD = rt();

  fsScene = new THREE.Scene();
  fsCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  fsQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), null);
  fsQuad.frustumCulled = false;
  fsScene.add(fsQuad);

  const pass = (frag, uniforms, toneMapped = false) => new THREE.ShaderMaterial({
    uniforms, vertexShader: FS_VERT, fragmentShader: frag,
    depthTest: false, depthWrite: false, toneMapped,
  });

  matBright = pass(BRIGHT_FRAG, {
    tSrc: { value: null }, uTexel: { value: new THREE.Vector2() },
    uThreshold: { value: BLOOM_THRESHOLD }, uKnee: { value: BLOOM_KNEE },
  });
  matBlur = pass(BLUR_FRAG, { tSrc: { value: null }, uDir: { value: new THREE.Vector2() } });
  matComposite = pass(COMPOSITE_FRAG, {
    tScene: { value: sceneRT.texture },
    tBloomTight: { value: bloomA.texture },
    tBloomWide: { value: bloomC.texture },
    tPhoto: { value: photoRT.texture },
    uPhotoMix: { value: 0 },
    uExposure: { value: renderer.toneMappingExposure },
    uTight: { value: BLOOM_TIGHT },
    uWide: { value: BLOOM_WIDE },
    uReveal: { value: 1 },
    uRevealTime: { value: 0 },
    uRevealColor: { value: new THREE.Color(0xffe2b0) },
    uTime: { value: 0 },
    uVignette: { value: 0.34 },
    uGrain: { value: 0.024 },
    uAberration: { value: 0.0018 },
    uFxaa: { value: 0 },
    uTexel: { value: new THREE.Vector2(1 / 1920, 1 / 1080) },
  }, true);
  matOverlay = pass(OVERLAY_FRAG, { uTime: { value: 0 }, uGrain: { value: 0.03 } });
  matOverlay.transparent = true;
  matOverlay.blending = THREE.NormalBlending;
  return true;
}

/** 渲染目标跟随画布尺寸（窗口缩放 / 画质降档都会改到绘制缓冲尺寸）。 */
function syncRenderTarget() {
  if (!sceneRT) return;
  const size = renderer.getDrawingBufferSize(_fsSize);
  const w = Math.max(2, Math.floor(size.x)), h = Math.max(2, Math.floor(size.y));
  if (sceneRT.width === w && sceneRT.height === h) return;
  sceneRT.setSize(w, h);
  if (photoRT) photoRT.setSize(w, h);
  const bw = Math.max(2, w >> 1), bh = Math.max(2, h >> 1);
  bloomA.setSize(bw, bh); bloomB.setSize(bw, bh);
  const cw = Math.max(2, bw >> 1), ch = Math.max(2, bh >> 1);
  bloomC.setSize(cw, ch); bloomD.setSize(cw, ch);
}

/** 跑一个全屏 pass，输出到 target（null = 屏幕） */
function renderPass(mat, target) {
  fsQuad.material = mat;
  renderer.setRenderTarget(target);
  renderer.render(fsScene, fsCamera);
}

/** 一帧：发光层线性累加 → bloom → 合成上屏 → 照片层直接上屏。 */
function renderFrame() {
  if (!sceneRT) {
    // 降级路径：设备不支持浮点颜色缓冲，回到单次直接渲染（照片层仍单独补一趟）
    renderer.render(scene, camera);
    if (sceneMode === "tree" && photoObjects.length) {
      const bg0 = scene.background;
      scene.background = null;
      renderer.autoClear = false;
      renderer.clearDepth();
      camera.layers.set(PHOTO_LAYER);
      renderer.render(scene, camera);
      camera.layers.set(0);
      scene.background = bg0;
      renderer.autoClear = true;
    }
    return;
  }
  syncRenderTarget();

  // ① 发光层 → 线性浮点目标
  camera.layers.set(0);
  renderer.autoClear = true;
  renderer.setRenderTarget(sceneRT);
  const _p0 = PERF_ON ? performance.now() : 0;
  renderer.render(scene, camera);
  if (PERF_ON) perfMark("pass:scene", _p0);

  // ② Bloom：低档位关掉（两档模糊对集显 / 手机不划算），高档位才开
  const useBloom = quality.tier < 2;
  if (useBloom) {
    // 亮部提取 + 降采样到半分辨率
    matBright.uniforms.tSrc.value = sceneRT.texture;
    matBright.uniforms.uTexel.value.set(1 / sceneRT.width, 1 / sceneRT.height);
    matBright.uniforms.uThreshold.value = BLOOM_THRESHOLD;
    matBright.uniforms.uKnee.value = BLOOM_KNEE;
    renderPass(matBright, bloomA);

    // 半分辨率：横向 → 纵向
    matBlur.uniforms.tSrc.value = bloomA.texture;
    matBlur.uniforms.uDir.value.set(1 / bloomA.width, 0);
    renderPass(matBlur, bloomB);
    matBlur.uniforms.tSrc.value = bloomB.texture;
    matBlur.uniforms.uDir.value.set(0, 1 / bloomA.height);
    renderPass(matBlur, bloomA);

    // 再降一倍，做更宽的外晕（盒式降采样时不做阈值，直接取模糊后的亮部）
    matBright.uniforms.tSrc.value = bloomA.texture;
    matBright.uniforms.uTexel.value.set(1 / bloomA.width, 1 / bloomA.height);
    matBright.uniforms.uThreshold.value = 0;
    matBright.uniforms.uKnee.value = 0.0001;
    renderPass(matBright, bloomC);

    matBlur.uniforms.tSrc.value = bloomC.texture;
    matBlur.uniforms.uDir.value.set(1 / bloomC.width, 0);
    renderPass(matBlur, bloomD);
    matBlur.uniforms.tSrc.value = bloomD.texture;
    matBlur.uniforms.uDir.value.set(0, 1 / bloomC.height);
    renderPass(matBlur, bloomC);
  }

  // ③ 照片层 → 独立线性目标（清成透明黑，预乘 alpha）。光幕揭示期间先不画，
  //    等光幕完全揭开后再逐张挂上。
  const hasPhotos = sceneMode === "tree" && revealCur >= 1 && photoObjects.length > 0;
  if (hasPhotos) {
    const bg = scene.background;
    scene.background = null;
    renderer.autoClear = true;
    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(photoRT);
    camera.layers.set(PHOTO_LAYER);
    const _p2 = PERF_ON ? performance.now() : 0;
    renderer.render(scene, camera);
    if (PERF_ON) perfMark("pass:photos", _p2);
    camera.layers.set(0);
    renderer.setClearColor(0x000000, 1);
    scene.background = bg;
  }

  // ④ 合成：场景 + 两级 bloom + 照片层，对总和做一次 ACES 色调映射 + sRGB 编码 + 胶片颗粒
  matComposite.uniforms.uTight.value = useBloom ? BLOOM_TIGHT : 0;
  matComposite.uniforms.uWide.value = useBloom ? BLOOM_WIDE : 0;
  matComposite.uniforms.uReveal.value = revealCur;
  matComposite.uniforms.uRevealTime.value = elapsed;
  matComposite.uniforms.uRevealColor.value.copy(revealColor);
  matComposite.uniforms.uTime.value = elapsed;
  matComposite.uniforms.uPhotoMix.value = hasPhotos ? 1 : 0;
  // 低档位关掉色差与颗粒，省两次采样与一次噪声
  const postFx = quality.tier < 2;
  matComposite.uniforms.uAberration.value = postFx ? 0.0018 : 0;
  matComposite.uniforms.uGrain.value = postFx ? 0.016 : 0;
  matComposite.uniforms.uVignette.value = postFx ? 0.34 : 0.26;
  // 低档位 sceneRT 没有 MSAA：用 FXAA 在合成里补一层抗锯齿
  matComposite.uniforms.uFxaa.value = postFx ? 0 : 1;
  matComposite.uniforms.uTexel.value.set(1 / sceneRT.width, 1 / sceneRT.height);
  const _p1 = PERF_ON ? performance.now() : 0;
  renderPass(matComposite, null);
  if (PERF_ON) perfMark("pass:composite", _p1);
}

/* ============================================================
   三·五、开场光幕：一束自下而上围着场景升起的暖光
   - 合成着色器里的 uReveal 负责屏幕空间的揭示遮罩与前沿亮带；
   - 这里再放一圈 3D 光幕圆柱（加法混合、竖向光柱 + 亮边），与遮罩同步上升，
     让光不只是屏幕特效，而是真的从雪地一路扫上去、绕着树与庭院升起来。
   ------------------------------------------------------------ */
const REVEAL_DUR = 3.4;
const REVEAL_DELAY = 0.06;       // 请帖刚开始淡出就让光幕从雪地升起，不留黑屏空档
const REVEAL_BEAM_H = 36;
const reveal = { active: false, t: 0, startMs: 0 };
let revealCur = 1;              // 0..1：揭示进度（初始 1，未播开场时场景完整可见）
let revealBeam = null, revealMat = null;
const revealColor = new THREE.Color(0xffe2b0);

const REVEAL_BEAM_VERT = `
  varying float vH;
  varying float vU;
  void main() {
    vH = clamp(position.y / ${REVEAL_BEAM_H}.0 + 0.5, 0.0, 1.0);
    vU = uv.x;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const REVEAL_BEAM_FRAG = `
  precision highp float;
  uniform float uTime;
  uniform float uStrength;
  uniform vec3 uColor;
  varying float vH;
  varying float vU;
  float hash(float n) { return fract(sin(n) * 43758.5453); }
  float noise1(float x) {
    float i = floor(x), f = fract(x);
    float u = f * f * (3.0 - 2.0 * f);
    return mix(hash(i), hash(i + 1.0), u);
  }
  void main() {
    float h = vH;
    // 竖向光柱：沿弧面粗细两层光条叠加，并随时间缓慢向上流动
    float n1 = noise1(vU * 30.0 + uTime * 0.30);
    float n2 = noise1(vU * 86.0 - uTime * 0.65 + 17.0);
    float rays = 0.58 + 0.42 * (n1 * 0.6 + n2 * 0.4);
    float body = exp(-h * 5.2);          // 向上快速衰减
    float rim = exp(-h * 30.0);          // 贴着底边的一条亮环
    float flow = 0.86 + 0.14 * sin(h * 24.0 - uTime * 2.2 + vU * 14.0);
    // 弧面两端渐隐，避免出现竖直的硬切边
    float edgeFade = smoothstep(0.0, 0.30, vU) * smoothstep(1.0, 0.70, vU);
    float a = (body * 0.30 + rim * 0.75) * rays * flow * edgeFade * uStrength;
    gl_FragColor = vec4(uColor * a, 1.0);
  }
`;

function buildRevealBeam() {
  // 只取朝向树后方的约 140° 弧面：光像一面竖起来的帘子，从树后绕着树升上去
  const geo = new THREE.CylinderGeometry(12.0, 13.0, REVEAL_BEAM_H, 96, 1, true, Math.PI * 0.525, Math.PI * 0.95);
  revealMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uStrength: { value: 0 },
      uColor: { value: revealColor.clone() },
    },
    vertexShader: REVEAL_BEAM_VERT,
    fragmentShader: REVEAL_BEAM_FRAG,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
  });
  revealBeam = new THREE.Mesh(geo, revealMat);
  revealBeam.name = "reveal-beam";
  revealBeam.frustumCulled = false;
  revealBeam.renderOrder = 4;
  revealBeam.position.y = REVEAL_BEAM_H * 0.5 - 12;
  scene.add(revealBeam);
  paintReveal(theme());
}

/** 主题换色：光幕与合成前沿取主题辉光与白混合的暖色 */
function paintReveal(T) {
  revealColor.setHex(T.glow).lerp(new THREE.Color(0xffffff), 0.26);
  if (revealMat) revealMat.uniforms.uColor.value.copy(revealColor);
}

function updateReveal(time) {
  if (!revealBeam) return;
  if (revealCur >= 1) {
    // 揭示结束后整块弧面直接移出渲染队列：加法混合的透明面留着每帧都要跑一遍片元
    if (revealBeam.visible) {
      revealBeam.visible = false;
      revealMat.uniforms.uStrength.value = 0;
    }
    return;
  }
  if (!revealBeam.visible) revealBeam.visible = true;
  // 光幕底边从雪地以下一路升到夜空之上，并随进度略微外扩（「围着」场景升起来）
  const baseY = lerp(-12, 30, revealCur);
  revealBeam.position.y = baseY + REVEAL_BEAM_H * 0.5;
  const s = 0.7 + 0.3 * revealCur;
  revealBeam.scale.set(s, 1, s);
  revealMat.uniforms.uTime.value = time;
  revealMat.uniforms.uStrength.value = smoothstep(0, 0.06, revealCur) * (1 - smoothstep(0.68, 0.90, revealCur));
}

/* ============================================================
   四、照片（相框 + 光晕 + 各自出场动效）
   ============================================================ */
const ENTRANCES = [
  (p) => ({ s: 0.25 + 0.75 * smoothstep(0, 1, p) + Math.sin(p * Math.PI) * 0.28, ry: 0, rz: 0, y: 0, o: smoothstep(0, 0.25, p) }),
  (p) => ({ s: smoothstep(0, 1, p), ry: (1 - p) * Math.PI, rz: 0, y: 0, o: smoothstep(0, 0.4, p) }),
  (p) => ({ s: smoothstep(0, 1, p), ry: 0, rz: (1 - p) * Math.PI * 2, y: (1 - p) * 5, o: smoothstep(0, 0.5, p) }),
  (p) => ({ s: 1, ry: p < 0.5 ? (0.5 - p) * Math.PI * 2 : 0, rz: 0, y: 0, o: smoothstep(0, 0.2, p) }),
  (p) => {
    const c = 1.70158, c3 = c + 1;
    const e = 1 + c3 * Math.pow(p - 1, 3) + c * Math.pow(p - 1, 2);
    return { s: clamp(e, 0, 1.45), ry: 0, rz: 0, y: (1 - p) * -2, o: smoothstep(0, 0.3, p) };
  },
  (p) => ({ s: smoothstep(0, 1, p) * (1 + Math.sin(p * Math.PI * 3) * 0.06), ry: 0, rz: (1 - p) * 0.5, y: (1 - p) * -3.5, o: smoothstep(0, 0.45, p) }),
];

// 照片光晕贴图每张都新建一张 128px canvas，其实全树共用一张就够
let sharedPhotoGlow = null;
function photoGlowTexture() {
  return (sharedPhotoGlow ??= radialTexture("rgba(255,240,220,0.9)", "rgba(255,200,150,0.35)", "rgba(255,170,110,0)"));
}

// 照片相框尺寸（世界单位）。宽度固定，高度跟随相框贴图的宽高比。
// 0.80 宽配合最多 24 张、≤4 行的疏排：行间留出真正的针叶与挂饰，不再把树裹成照片展板。
const PHOTO_W = 0.8;
const MAX_TREE_FRAMES = 24;   // 树上同时最多展示的相框数；超出的留在相册里，新上传的优先上树

/**
 * 照片在树上的落位（每张照片一张相框，绕锥面分层铺开）。
 *
 * 原来是「随机高度 + 随机角度」，照片一多就成团重叠。中间试过黄金角螺旋，
 * 但角度与高度用了同一个无理数序列，两者完全相关，结果排成一条斜线。
 * 现在按「该高度锥面的周长」算每层能挂几张 —— 越靠下树越粗挂得越多 ——
 * 再按容量比例分配，层内均分角度并逐层错开。
 *
 * 落位结果是目标值 gx/gy/gz，实际位置 tx/ty/tz 每帧向它靠拢，
 * 所以增删照片时已有的相框是滑到新位置而不是瞬移。
 */
/** 由 id 得到稳定的 0..1 伪随机数：重排时每张照片的位置不会跟着变 */
function hash01(n) {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

function layoutPhotos(snapId = null) {
  const all = photoObjects;
  if (!all.length) return;
  // 树上最多同时展示 MAX_TREE_FRAMES 个相框：超出的相框隐藏（仍在相册里、pick 跳过），
  // 新上传的排在数组末尾优先占位。相框对象照常全部创建并触发 photo:loaded，不影响加载进度计数。
  const active = all.length > MAX_TREE_FRAMES ? all.slice(-MAX_TREE_FRAMES) : all.slice();
  const activeIds = new Set(active.map(o => o.id));
  for (const o of all) {
    o.onTree = activeIds.has(o.id);
    if (!o.onTree) {
      o.group.visible = false;
      o.plane.material.opacity = 0;
      o.halo.material.opacity = 0;
      o.hang.material.opacity = 0;
      if (o.back) { o.back.material.opacity = 0; o.back.visible = false; }
    } else {
      o.group.visible = true;
      if (o.back) o.back.visible = true;
    }
  }
  const N = active.length;
  if (!N) return;
  const T_MIN = 0.15, T_MAX = 0.78;   // 顶部太细，再往上相框会伸出锥面；拉大上下层间距露出针叶
  const rows = clamp(Math.round(Math.sqrt(N) * 0.88), 2, 4);

  const ts = [], caps = [];
  let total = 0;
  for (let j = 0; j < rows; j++) {
    const t = T_MIN + (j / (rows - 1)) * (T_MAX - T_MIN);
    const circ = 2 * Math.PI * coneRadius(t);
    const cap = Math.max(1, Math.floor(circ / (PHOTO_W * 1.7)));
    ts.push(t); caps.push(cap); total += cap;
  }

  // 按容量比例分配，余数从下往上补
  const counts = caps.map(c => Math.floor(N * c / total));
  let left = N - counts.reduce((a, b) => a + b, 0);
  for (let j = 0; left > 0; j = (j + 1) % rows) {
    if (counts[j] < caps[j]) { counts[j]++; left--; }
  }

  let i = 0;
  for (let j = 0; j < rows; j++) {
    const n = counts[j];
    for (let k = 0; k < n; k++, i++) {
      const o = active[i];
      if (!o) continue;
      // 层内均分 + 逐层错开黄金角 + id 固定抖动，破除表格感
      const h1 = hash01(o.id * 1.37), h2 = hash01(o.id * 2.11 + 5.3), h3 = hash01(o.id * 0.73 + 9.1);
      const t = clamp(ts[j] + (h1 - 0.5) * 0.04, 0.09, 0.84);
      const angle = (k / Math.max(1, n)) * Math.PI * 2 + j * 2.399963 + (h2 - 0.5) * 0.32;
      const out = 0.22 + (1 - t) * 0.22 + (h3 - 0.5) * 0.14;
      const p = treePoint(t, angle, out);
      o.gx = p.x; o.gy = p.y; o.gz = p.z;
      if (o.id === snapId) { o.tx = p.x; o.ty = p.y; o.tz = p.z; }   // 新照片直接落位，不滑行
    }
  }
}

/* ---- 照片异步加载队列 ----
   一次把 24 张照片的 fetch + 解码全发出去，会有两处卡顿：
   ① 解码结果在同一两帧里集中返回，多张相框 canvas 同时重绘、纹理同时上传；
   ② 多张大图并行解码互相抢带宽。
   现在：解码并发上限 2；每帧最多把 1 张已解码的照片换进相框，重绘与上传被摊到多帧。 */
const photoJobs = [];        // { rec, frame, applyFrameSize, state: 0 待解码 / 1 解码中 / 2 完成, bitmap, aspect, error }
let PHOTO_DECODE_MAX = 2;

function pumpPhotoDecode() {
  let active = 0;
  for (const j of photoJobs) if (j.state === 1) active++;
  for (const job of photoJobs) {
    if (active >= PHOTO_DECODE_MAX) break;
    if (job.state !== 0) continue;
    job.state = 1;
    active++;
    const t0 = PERF_ON ? performance.now() : 0;
    loadPhoto(job.rec.src, FRAME_W)
      .then(({ bitmap, aspect }) => {
        // 解码期间照片已被删除：位图直接关掉，不再写进任何相框
        if (job.cancelled) { try { bitmap.close?.(); } catch (e) { /* 忽略 */ } return; }
        job.bitmap = bitmap; job.aspect = aspect; job.state = 2; perfMark("photo-decode", t0);
      })
      .catch((e) => { if (job.cancelled) return; job.error = e; job.state = 2; });
  }
}

/** 每帧最多落地一张已解码的照片 */
function flushPhotoJobs() {
  for (let i = 0; i < photoJobs.length; i++) {
    const job = photoJobs[i];
    if (job.state !== 2) continue;
    photoJobs.splice(i, 1);
    if (job.cancelled) {
      try { job.bitmap?.close?.(); } catch (e) { /* 忽略 */ }
      pumpPhotoDecode();
      return;
    }
    const rec = job.rec;
    const _st = PERF_ON ? performance.now() : 0;
    if (job.error) {
      console.warn("[photo] 读图失败", rec.src, job.error);
      job.frame.setError();
      bus.emit("photo:loaded", { id: rec.id, ok: false });
    } else {
      if (job.frame.setPhoto(job.bitmap, job.aspect)) job.applyFrameSize();
      bus.emit("photo:loaded", { id: rec.id, ok: true });
    }
    perfMark("photo-setPhoto", _st);
    pumpPhotoDecode();
    return;
  }
}

function createPhotoObject(rec) {
  const glowTex = photoGlowTexture();
  const frame = makeFrame(0.8);
  frame.setCaption(rec.caption);

  const group = new THREE.Group();
  // 平面用单位几何体 + scale，照片区宽高比变化时只需改 scale，不用重建几何体
  const plane = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    // 只画正面（相框始终朝向镜头，背面由薄背板遮挡），保留 forceSinglePass 单趟绘制
    new THREE.MeshBasicMaterial({ map: frame.tex, transparent: true, side: THREE.FrontSide, toneMapped: false, forceSinglePass: true })
  );
  // 深胡桃木色薄背板：让相框有真实厚度，背面与侧棱不再露透明平面或镜像内容。
  // 注意用纯色 MeshBasicMaterial（不带 map，避免与拾取/测试里的相框平面计数混淆）。
  const back = new THREE.Mesh(
    new THREE.BoxGeometry(1, 1, 0.035),
    new THREE.MeshBasicMaterial({ color: 0x3a2a16, transparent: true, opacity: 1, toneMapped: false })
  );
  const halo = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({ map: glowTex, transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true })
  );
  // 吊绳：窄收口短挂环（两端落在相框上沿内侧，而不是比相框还宽的大 ∧ 帐篷绳）
  const hang = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-0.26, 0, 0), new THREE.Vector3(0, 1, -0.6), new THREE.Vector3(0.26, 0, 0),
    ]),
    new THREE.LineBasicMaterial({ color: 0xd9b678, transparent: true, opacity: 0.62, depthWrite: false })
  );
  /** 按相框贴图的宽高比摆好平面、背板、光晕与吊绳 */
  const applyFrameSize = () => {
    const h = PHOTO_W * frame.frameAspect;
    plane.scale.set(PHOTO_W, h, 1);
    back.scale.set(PHOTO_W * 0.99, h * 0.99, 1);
    // 光晕收小：原来 2.3 倍的柔光在暗背景上像给每张照片套了个白框
    halo.scale.set(PHOTO_W * 1.5, h * 1.4, 1);
    hang.position.y = h / 2;
    hang.scale.set(PHOTO_W, 0.3, PHOTO_W);
  };
  applyFrameSize();
  halo.renderOrder = 19;
  plane.renderOrder = 20;
  back.renderOrder = 19;
  hang.renderOrder = 18;
  // 光晕是加色发光，留在场景层随 bloom 一起发光；相框、薄背板与吊绳进照片层
  plane.layers.set(PHOTO_LAYER);
  back.layers.set(PHOTO_LAYER);
  hang.layers.set(PHOTO_LAYER);
  back.position.z = -0.022;
  halo.position.z = -0.05;
  group.add(halo, back, hang, plane);
  treeRoot.add(group);

  // 起始落点只是占位：真正的位置由下面的 layoutPhotos(rec.id) 算出来并直接写入
  // tx/ty/tz（snapId 命中即不滑行），所以这里给一个有限的中间值即可。
  const tree = treePoint(0.45, 0, 0.3);
  const sc = scatterPoint();
  const obj = {
    id: rec.id, group, plane, back, halo, hang, frame, onTree: true,
    tx: tree.x, ty: tree.y, tz: tree.z,
    gx: tree.x, gy: tree.y, gz: tree.z,   // 落位目标（layoutPhotos 维护）
    sx: sc.x, sy: sc.y, sz: sc.z,
    baseRotY: rand(-0.12, 0.12), phase: rand(0, 6.28),
    style: rec.id % ENTRANCES.length,
    enterStart: booted ? elapsed : 0,
    enterDur: rand(0.85, 1.35),
    highlight: 0, highlightTarget: 0,
    hover: 0, hoverTarget: 0,
    /** 外部改了标题时调用（setPhotoCaption） */
    refreshCaption() { frame.setCaption(rec.caption); },
  };
  rec._obj = obj;
  photoObjects.push(obj);
  layoutPhotos(rec.id);   // 新照片直接落到自己的位置；其余相框滑向新布局

  // 异步读图：解出位图后换进相框，真实宽高比与默认不同时重排相框尺寸。
  // 位图交给相框保管（改标题要重画），不要在这里 close。
  // 解码与落地都进队列：并发受限、每帧最多落地一张（见 flushPhotoJobs）。
  if (rec.src) {
    photoJobs.push({ rec, frame, applyFrameSize, state: 0, bitmap: null, aspect: 0, error: null });
    pumpPhotoDecode();
  } else {
    bus.emit("photo:loaded", { id: rec.id, ok: true });
  }
  return obj;
}

/**
 * 挂一张照片上树。
 * @param src      图片地址（本地路径 / data: / blob: / 远程链接）
 * @param caption  相框标题
 * @param extra    { key, file } —— key 用于标题覆盖持久化，file 用于标题推导
 */
export function addPhoto(src, caption, extra = {}) {
  const rec = { id: nextPhotoId(), src, caption: caption || "圣诞回忆", key: extra.key || src, file: extra.file || "" };
  photos.push(rec);
  if (booted) createPhotoObject(rec);
  bus.emit("photo:added", rec);
  return rec;
}
export function removePhoto(id) {
  const i = photos.findIndex(p => p.id === id);
  if (i >= 0) photos.splice(i, 1);
  const oi = photoObjects.findIndex(o => o.id === id);
  // 取消仍在排队/解码中的任务：否则解码完成后还会往已释放的相框里写位图
  for (let j = photoJobs.length - 1; j >= 0; j--) {
    if (photoJobs[j].rec.id !== id) continue;
    const job = photoJobs[j];
    job.cancelled = true;
    if (job.state === 2) { photoJobs.splice(j, 1); try { job.bitmap?.close?.(); } catch (e) { /* 忽略 */ } }
  }
  if (oi >= 0) {
    const o = photoObjects[oi];
    treeRoot.remove(o.group);
    o.plane.geometry.dispose(); o.plane.material.dispose();
    o.halo.geometry.dispose(); o.halo.material.dispose();
    o.hang.geometry.dispose(); o.hang.material.dispose();
    if (o.back) { o.back.geometry.dispose(); o.back.material.dispose(); }
    // 光晕贴图是全树共用的（photoGlowTexture），这里不能 dispose，
    // 否则其余照片的光晕会一起失效。
    o.frame.dispose();
    photoObjects.splice(oi, 1);
    layoutPhotos();   // 少了一张，其余相框滑向新的均分位置
  }
  bus.emit("photo:removed", id);
}
/** 换主题（0..3），会同步重算粒子 / 枝叶 / 挂饰 / 光环 / 背景等颜色 */
export function setTheme(i) { applyTheme(i); }
/** 切到下一套配色，返回新的主题对象 */
export function nextTheme() { applyTheme(themeIndex + 1); return theme(); }
export function getTheme() { return { index: themeIndex, key: theme().key, name: theme().name }; }

export function highlightPhoto(id, on) {
  const o = photoObjects.find(x => x.id === id);
  if (o) o.highlightTarget = on ? 1 : 0;
}

/**
 * 入场编排：镜头从更近、略低的位置缓缓拉回取景位，同时照片按顺序错峰挂上来。
 * 由 app.js 在用户点「进入」时调用（bootScene 之后）。
 */
export function playEntrance() {
  if (!camera || !controls) return;
  introCur = 0;
  const reduced = REDUCED_MOTION || window.__xmasReducedMotion;
  const order = photoObjects.slice().sort((a, b) => a.gy - b.gy);
  if (reduced) {
    // 减少动态：不做光幕与镜头拉近，场景直接完整呈现，照片快速落位
    reveal.active = false;
    revealCur = 1;
    if (revealBeam) revealBeam.visible = false;
    if (revealMat) revealMat.uniforms.uStrength.value = 0;
    entrance = null;
    controls.enabled = true;
    introCur = 1;
    const st = Math.min(0.012, 0.30 / Math.max(1, order.length - 1));
    order.forEach((o, i) => { o.enterStart = elapsed + 0.02 + i * st; o.enterDur = 0.22; });
    bus.emit("reveal:done", {
      reduced: true,
      now: elapsed,
      photoDoneAt: elapsed + 0.02 + Math.max(0, order.length - 1) * st + 0.22,
    });
    return;
  }
  // 开场光幕：从雪地以下自下而上扫过，把树、庭院与夜空慢慢照出来
  reveal.active = true;
  reveal.startMs = 0;        // 首帧渲染时按真实时钟起算（不受被 clamp 的 dt 影响）
  reveal.t = -REVEAL_DELAY;
  revealCur = 0;
  if (revealBeam) revealBeam.visible = true;
  const to = camera.position.clone();
  const from = to.clone().multiplyScalar(0.66);
  from.y = to.y - 1.5;
  camera.position.copy(from);
  camera.lookAt(controls.target);
  controls.enabled = false;
  entrance = { from, to, startMs: 0, dur: 3.4 };
  // 照片等光幕完全揭开后再逐张挂上（enterStart 在揭示结束时统一分配）
  photoObjects.forEach((o) => { o.enterStart = -1; });
}

/* ============================================================
   跨年心愿夜 · 3D 子系统
   - 远景孔明灯群（InstancedMesh 灯身 + 共享坐标光晕点，逐帧无分配更新）
   - 心愿孔明灯（Canvas 灯纸书写心愿 + 红印章/署名 + 竹圈底座 + 烛火光核 + 光晕）
   - 跨年篝火（炉火 Shader 粒子 + 石圈柴堆 + 雪地暖光池）
   - 镜头平滑切换：圣诞树 ↔ 跨年心愿夜互不破坏状态
   ============================================================ */
let sceneMode = "tree";   // "tree" | "newyear"
let lanternRoot = null;
let ambientLanterns = null;   // { mesh, glow, data, posArr, count }
let campfire = null;          // { group, flame, flameU, glowDisc, glowMat, lightCore }
const heroLanterns = [];
const lanternQueue = [];      // 错峰批量放飞队列 [{ at, text, author, opts }]（elapsed 时钟）
const wishTexCache = new Map();   // LRU：key -> THREE.CanvasTexture（上限 16，淘汰即释放显存）
let lanternShadeGeo = null, lanternRingGeo = null, lanternRingMat = null, lanternHaloTex = null, lanternCoreTex = null;
let modeCamFly = null;        // { fromPos, toPos, fromTgt, toTgt, startMs, dur }
let _lanternId = 0;

const LANTERN_MAX_HERO = () => (LITE_MODE ? 10 : 16);
const CAMPFIRE_Y = TREE_BOTTOM - 0.34 + 0.02;   // 紧贴地面雪面网格（TREE_BOTTOM - 0.34）

function makeLanternShadeGeo() {
  const pts = [
    new THREE.Vector2(0.205, -0.34),
    new THREE.Vector2(0.242, -0.24),
    new THREE.Vector2(0.318, -0.06),
    new THREE.Vector2(0.336, 0.08),
    new THREE.Vector2(0.30, 0.22),
    new THREE.Vector2(0.20, 0.32),
    new THREE.Vector2(0.06, 0.355),
    new THREE.Vector2(0.0, 0.358),
  ];
  const geo = new THREE.LatheGeometry(pts, 24);
  // Lathe u=0.25 / 0.75 默认落在 ±X 两侧；绕 Y 转 -π/2 后灯纸文字面位于 ±Z 正反面，正对镜头的即为正面
  geo.rotateY(-Math.PI / 2);
  return geo;
}

/** 灯纸贴图：暖色宣纸渐变 + 纵向竹篾暗纹 + 心愿文字（正反两侧各印一份，转到哪面都能读）+ 红印章/署名 */
function getWishLanternTexture(text, author) {
  const cleanText = String(text || "").replace(/\s+/g, " ").trim().slice(0, 40) || "平安喜乐";
  const cleanAuthor = String(author || "").replace(/\s+/g, " ").trim().slice(0, 16);
  const key = cleanText + "|" + cleanAuthor;
  if (wishTexCache.has(key)) {
    const hit = wishTexCache.get(key);
    wishTexCache.delete(key); wishTexCache.set(key, hit);   // LRU 提到最新
    return hit;
  }
  const W = 512, H = 384;
  const c = document.createElement("canvas"); c.width = W; c.height = H;
  const ctx = c.getContext("2d");
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, "#ffdf9b"); g.addColorStop(0.45, "#ffc062"); g.addColorStop(0.82, "#ee9236"); g.addColorStop(1, "#cc6420");
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  // 灯心暖光透过纸罩的亮斑（克制强度，给墨色文字留足对比度）
  const rg = ctx.createRadialGradient(128, 190, 8, 128, 190, 170);
  rg.addColorStop(0, "rgba(255,244,206,0.45)"); rg.addColorStop(1, "rgba(255,240,190,0)");
  ctx.fillStyle = rg; ctx.fillRect(0, 0, W / 2, H);
  const rg2 = ctx.createRadialGradient(384, 190, 8, 384, 190, 170);
  rg2.addColorStop(0, "rgba(255,244,206,0.45)"); rg2.addColorStop(1, "rgba(255,240,190,0)");
  ctx.fillStyle = rg2; ctx.fillRect(W / 2, 0, W / 2, H);
  // 竹篾骨架细竖纹
  ctx.strokeStyle = "rgba(168, 82, 22, 0.11)"; ctx.lineWidth = 2;
  for (let i = 0; i <= 16; i++) {
    const x = (i / 16) * W;
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
  }
  // 底部灯口一圈暗金包边（对应 uv v 接近 0 的画布底部）
  ctx.fillStyle = "rgba(128, 52, 14, 0.42)"; ctx.fillRect(0, H - 16, W, 16);

  // 文字排版：按字数分行，用 measureText 收敛到最大 146px 宽、总高不超 150px
  const len = cleanText.length;
  const perLine = len <= 6 ? 3 : len <= 12 ? 4 : 6;
  // 数字与英文单词视作整体原子词（避免 2027 被拆成 2 和 027），中文与标点逐字排布
  const tokens = cleanText.match(/[0-9A-Za-z.]+|[\s\S]/g) || [];
  const lines = [];
  let cur = "", curW = 0;
  const weight = (t) => (/^[0-9A-Za-z]/.test(t) ? t.length * 0.62 : 1);
  for (const tk of tokens) {
    const w = weight(tk);
    if (cur && curW + w > perLine + 0.5 && lines.length < 4) { lines.push(cur); cur = tk; curW = w; }
    else { cur += tk; curW += w; }
  }
  if (cur) lines.push(cur);
  const shown = lines.join("");
  if (shown.length < cleanText.length) {
    const last = lines[lines.length - 1];
    lines[lines.length - 1] = last.slice(0, Math.max(0, last.length - 1)) + "…";
  }
  const font0 = perLine === 3 ? 50 : perLine === 4 ? 44 : 35;
  ctx.font = `700 ${font0}px "Noto Serif SC", "Songti SC", "SimSun", serif`;
  let maxW = 0;
  for (const ln of lines) maxW = Math.max(maxW, ctx.measureText(ln).width);
  const lh0 = font0 * 1.28;
  const scale = Math.min(1, 130 / Math.max(1, maxW), 146 / (lines.length * lh0));
  const fs = Math.max(18, Math.floor(font0 * scale));
  const lh = Math.floor(fs * 1.28);
  ctx.font = `700 ${fs}px "Noto Serif SC", "Songti SC", "SimSun", serif`;
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.lineJoin = "round";

  for (const cx of [128, 384]) {
    const topY = 214 - (lines.length * lh) / 2;
    for (let i = 0; i < lines.length; i++) {
      const ly = topY + i * lh + lh / 2;
      ctx.strokeStyle = "rgba(255, 236, 190, 0.85)"; ctx.lineWidth = 4;
      ctx.strokeText(lines[i], cx, ly);
      ctx.fillStyle = "#591207";
      ctx.fillText(lines[i], cx, ly);
    }
    const bottomY = 214 + (lines.length * lh) / 2 + 20;
    if (cleanAuthor) {
      let af = 20;
      ctx.font = `600 ${af}px "Noto Serif SC", "Songti SC", "SimSun", serif`;
      while (ctx.measureText("— " + cleanAuthor).width > 132 && af > 12) { af--; ctx.font = `600 ${af}px "Noto Serif SC", "Songti SC", "SimSun", serif`; }
      ctx.fillStyle = "#7c2612";
      ctx.fillText("— " + cleanAuthor, cx, Math.min(338, bottomY));
    } else {
      const sy = Math.min(336, bottomY - 16);
      ctx.fillStyle = "#b8291e";
      ctx.fillRect(cx - 16, sy - 17, 32, 32);
      ctx.fillStyle = "#fff3da";
      ctx.font = '700 21px "Noto Serif SC", "Songti SC", "SimSun", serif';
      ctx.fillText("福", cx, sy);
    }
    ctx.font = `700 ${fs}px "Noto Serif SC", "Songti SC", "SimSun", serif`;
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 2;
  wishTexCache.set(key, tex);
  while (wishTexCache.size > 16) {
    const oldestKey = wishTexCache.keys().next().value;
    const oldTex = wishTexCache.get(oldestKey);
    // 只有不在场景里被引用的贴图才销毁（正在飞的灯继续用它原本的贴图，换到缓存上限外再自然回收）
    const inUse = heroLanterns.some((l) => l.tex === oldTex);
    if (inUse) { wishTexCache.delete(oldestKey); continue; }
    wishTexCache.delete(oldestKey);
    oldTex.dispose();
  }
  return tex;
}

function ensureLanternScene() {
  if (lanternRoot) return;
  lanternRoot = new THREE.Group();
  lanternRoot.name = "wish-lanterns";
  lanternRoot.visible = false;
  scene.add(lanternRoot);

  lanternShadeGeo = makeLanternShadeGeo();
  lanternRingGeo = new THREE.TorusGeometry(0.208, 0.013, 6, 22);
  lanternRingGeo.rotateX(Math.PI / 2);
  lanternRingMat = new THREE.MeshBasicMaterial({ color: 0x3b2112 });
  lanternHaloTex = radialTexture("rgba(255,236,180,0.95)", "rgba(255,168,66,0.42)", "rgba(255,110,20,0)");
  lanternCoreTex = radialTexture("rgba(255,252,225,1)", "rgba(255,188,88,0.7)", "rgba(255,120,30,0)");

  /* ---- 1. 远景天灯群：InstancedMesh 灯身 + 光晕 Points 共用坐标数组 ---- */
  const N = LITE_MODE ? 48 : 92;
  const inst = new THREE.InstancedMesh(lanternShadeGeo, new THREE.MeshBasicMaterial({ color: new THREE.Color(1.5, 1.18, 0.85), side: THREE.DoubleSide }), N);
  inst.frustumCulled = false;
  const posArr = new Float32Array(N * 3);
  const glowGeo = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(posArr, 3);
  posAttr.setUsage(THREE.DynamicDrawUsage);
  glowGeo.setAttribute("position", posAttr);
  const glowMat = new THREE.PointsMaterial({
    size: 2.3, map: lanternHaloTex, color: 0xffa040, transparent: true, opacity: 0.62,
    depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const glow = new THREE.Points(glowGeo, glowMat);
  glow.frustumCulled = false;

  const data = [];
  const col = new THREE.Color();
  for (let i = 0; i < N; i++) {
    const a = rand(0, Math.PI * 2);
    const r = i % 3 === 0 ? rand(13, 23) : rand(24, 66);
    const d = {
      a, r, y: rand(-8, 36), speed: rand(0.28, 0.66), phase: rand(0, 6.28),
      s: r < 23 ? rand(0.52, 0.82) : rand(0.36, 0.64),
    };
    data.push(d);
    const warm = rand(0, 1);
    col.setHSL(0.075 + warm * 0.035, 0.92, 0.54 + warm * 0.14);
    inst.setColorAt(i, col);
  }
  if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  lanternRoot.add(inst, glow);
  ambientLanterns = { mesh: inst, glow, data, posArr, count: N, dummy: new THREE.Object3D() };

  /* ---- 2. 跨年篝火：石圈 + 柴堆 + 火焰粒子 Shader + 雪地暖光池 ---- */
  const cg = new THREE.Group();
  cg.name = "nye-campfire";
  cg.position.set(0, CAMPFIRE_Y, 0);

  const stoneMat = new THREE.MeshBasicMaterial({ color: 0x272422 });
  const stoneGeo = new THREE.DodecahedronGeometry(0.24, 0);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const st = new THREE.Mesh(stoneGeo, stoneMat);
    st.position.set(Math.cos(a) * 1.08, 0.09, Math.sin(a) * 1.08);
    st.scale.set(1.2, 0.72, 1.0); st.rotation.set(rand(0, 2), rand(0, 2), rand(0, 2));
    cg.add(st);
  }
  const logMat = new THREE.MeshBasicMaterial({ color: 0x2e190c });
  const logGeo = new THREE.CylinderGeometry(0.075, 0.095, 1.45, 7);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.2;
    const lg = new THREE.Mesh(logGeo, logMat);
    lg.position.set(Math.cos(a) * 0.26, 0.42, Math.sin(a) * 0.26);
    lg.rotation.set(Math.sin(a) * 0.85, 0, -Math.cos(a) * 0.85);
    cg.add(lg);
  }

  // 炉火粒子（暖黄亮核 → 橙焰 → 红烬 + 少量高处火星）
  const FN = LITE_MODE ? 110 : 190;
  const fGeo = new THREE.BufferGeometry();
  const fPos = new Float32Array(FN * 3);
  const fSeed = new Float32Array(FN * 4);
  for (let i = 0; i < FN; i++) {
    fSeed[i * 4] = Math.random();
    fSeed[i * 4 + 1] = rand(0, Math.PI * 2);
    fSeed[i * 4 + 2] = Math.random();
    fSeed[i * 4 + 3] = Math.random();
  }
  fGeo.setAttribute("position", new THREE.BufferAttribute(fPos, 3));
  fGeo.setAttribute("aSeed", new THREE.BufferAttribute(fSeed, 4));
  const flameU = {
    uTime: { value: 0 }, uDpr: { value: quality.dpr }, uFade: { value: 1 }, uBoost: { value: 0 },
  };
  const flameMat = new THREE.ShaderMaterial({
    uniforms: flameU, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `
      attribute vec4 aSeed;
      uniform float uTime, uDpr, uFade, uBoost;
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        float life = fract(uTime * (0.78 + aSeed.w * 0.55) + aSeed.x);
        float r0 = sqrt(aSeed.z) * 0.62;
        float shrink = pow(1.0 - life, 1.15);
        float ang = aSeed.y + uTime * 1.3 + life * 2.6;
        vec3 p;
        p.x = cos(ang) * r0 * shrink + sin(uTime * 2.3 + aSeed.x * 31.0) * 0.14 * life;
        p.z = sin(ang) * r0 * shrink + cos(uTime * 2.0 + aSeed.y * 23.0) * 0.14 * life;
        p.y = 0.08 + life * (2.5 + aSeed.w * 1.7 + uBoost * 0.8);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = (2.2 + aSeed.w * 1.2) * (0.45 + 0.55 * shrink) * uDpr * (235.0 / max(-mv.z, 1.0));
        vec3 c1 = vec3(2.5, 1.8, 0.62);
        vec3 c2 = vec3(2.0, 0.56, 0.08);
        vec3 c3 = vec3(0.72, 0.13, 0.03);
        vColor = life < 0.42 ? mix(c1, c2, life / 0.42) : mix(c2, c3, (life - 0.42) / 0.58);
        vAlpha = (1.0 - life) * smoothstep(0.0, 0.1, life) * uFade * (0.8 + 0.2 * uBoost);
      }
    `,
    fragmentShader: `
      precision mediump float;
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        float d = length(gl_PointCoord - 0.5);
        if (d > 0.5) discard;
        float g = pow(smoothstep(0.5, 0.0, d), 1.6);
        gl_FragColor = vec4(vColor, g * vAlpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  const flame = new THREE.Points(fGeo, flameMat);
  flame.frustumCulled = false;
  cg.add(flame);

  // 地面暖光池（两层柔光贴地圆片）
  const glowGeoD = new THREE.PlaneGeometry(10.5, 10.5); glowGeoD.rotateX(-Math.PI / 2);
  const poolGlowMat = new THREE.MeshBasicMaterial({ map: lanternCoreTex, color: 0xff8a32, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false });
  const glowDisc = new THREE.Mesh(glowGeoD, poolGlowMat);
  glowDisc.position.y = 0.015;
  cg.add(glowDisc);

  lanternRoot.add(cg);
  campfire = { group: cg, flame, flameU, glowDisc, glowMat: poolGlowMat };
}

function makeWishLanternObject(text, author, opts = {}) {
  ensureLanternScene();
  const grp = new THREE.Group();
  const tex = getWishLanternTexture(text, author);
  // 纸罩亮度收在辉光阈值附近：纸面温润发光而不冲白，墨色心愿字清晰可读
  const shadeMat = new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide, color: new THREE.Color(0.88, 0.8, 0.68) });
  const shade = new THREE.Mesh(lanternShadeGeo, shadeMat);
  grp.add(shade);

  const ring = new THREE.Mesh(lanternRingGeo, lanternRingMat);
  ring.position.y = -0.34;
  grp.add(ring);

  const coreMat = new THREE.SpriteMaterial({ map: lanternCoreTex, color: 0xffd28a, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false });
  const core = new THREE.Sprite(coreMat);
  core.position.y = -0.26; core.scale.setScalar(0.72);
  grp.add(core);

  const haloMat = new THREE.SpriteMaterial({ map: lanternHaloTex, color: 0xffb254, transparent: true, opacity: 0.42, blending: THREE.AdditiveBlending, depthWrite: false });
  const halo = new THREE.Sprite(haloMat);
  halo.position.y = -0.02; halo.scale.setScalar(2.7);
  grp.add(halo);

  // 出生点：默认在相机正前方地面升起（无论用户转到哪个角度都能看见自己放的灯）
  let sx, sz;
  if (opts.front !== false && camera && controls) {
    let fx = controls.target.x - camera.position.x, fz = controls.target.z - camera.position.z;
    const fl = Math.hypot(fx, fz) || 1; fx /= fl; fz /= fl;
    const rightX = -fz, rightZ = fx;
    const ahead = opts.ahead !== undefined ? opts.ahead : rand(11.5, 15.5);
    const side = opts.side !== undefined ? opts.side : rand(-3.8, 3.8);
    sx = camera.position.x + fx * ahead + rightX * side;
    sz = camera.position.z + fz * ahead + rightZ * side;
  } else {
    const a = rand(0, Math.PI * 2), r = rand(6, 22);
    sx = Math.cos(a) * r; sz = Math.sin(a) * r;
  }

  // 初始朝向正对相机（灯罩上印字居中），随后极慢摆动
  let yaw = 0;
  if (camera) yaw = Math.atan2(camera.position.x - sx, camera.position.z - sz);

  const baseScale = opts.scale !== undefined ? opts.scale : rand(1.25, 1.5);
  grp.position.set(sx, CAMPFIRE_Y + 0.3, sz);
  grp.rotation.y = yaw;
  grp.scale.setScalar(0.001);
  lanternRoot.add(grp);

  return {
    id: ++_lanternId, group: grp, shadeMat, coreMat, haloMat, tex,
    sx, sz, yaw, baseScale, age: 0, rise: rand(0.78, 1.12), phase: rand(0, 6.28),
    text: String(text || "").slice(0, 40), author: String(author || "").slice(0, 16),
  };
}

function disposeWishLantern(l) {
  lanternRoot.remove(l.group);
  l.shadeMat.dispose();
  l.coreMat.dispose();
  l.haloMat.dispose();
}

/** 放飞一盏心愿灯：立即从前景暖光中点亮升空，返回记录供 UI 使用 */
export function releaseWishLantern(text, author = "", opts = {}) {
  if (!scene || !booted) return null;
  ensureLanternScene();
  const cleanText = String(text || "").replace(/\s+/g, " ").trim().slice(0, 40) || "平安喜乐";
  const cleanAuthor = String(author || "").replace(/\s+/g, " ").trim().slice(0, 16);
  const maxH = LANTERN_MAX_HERO();
  while (heroLanterns.length >= maxH) disposeWishLantern(heroLanterns.shift());
  const l = makeWishLanternObject(cleanText, cleanAuthor, opts);
  heroLanterns.push(l);
  if (sceneMode !== "newyear") l.group.visible = false;
  bus.emit("lantern:released", { id: l.id, text: cleanText, author: cleanAuthor });
  return { id: l.id, text: cleanText, author: cleanAuthor };
}

/** 批量错峰放飞（用于跨零点万灯齐放 / 心愿夜入场暖场）：队列按真实帧推进，不会一帧内建几十个 Canvas */
export function releaseLanternBatch(count = 12, interval = 0.28, opts = {}) {
  if (!scene || !booted) return;
  const n = Math.min(40, Math.max(1, Math.floor(count)));
  const pool = opts.texts && opts.texts.length ? opts.texts : ["平安喜乐", "万事胜意", "所愿皆成真", "岁岁常安", "前程似锦", "所行皆坦途", "平安顺遂", "心想好事成"];
  for (let i = 0; i < n; i++) {
    const t = opts.texts ? pool[i % pool.length] : pool[Math.floor(Math.random() * pool.length)];
    lanternQueue.push({
      at: elapsed + i * interval,
      text: t,
      author: opts.author || "",
      opts: { front: opts.front !== undefined ? opts.front : true, scale: opts.scale || rand(0.95, 1.4), ahead: opts.ahead !== undefined ? opts.ahead : rand(13, 22), side: opts.side !== undefined ? opts.side : rand(-8, 8) },
    });
  }
}

const _lanternDummyM = new THREE.Matrix4();
function updateLanternWorld(dt, time, nowMs) {
  if (!lanternRoot || !lanternRoot.visible) return;
  const open = gesture && gesture.handPresent ? clamp(gesture.openness) : 0;
  const boost = show.active ? show.flare : 0;
  const riseBoost = 1 + boost * 1.4 + open * 0.25;

  // 错峰放飞队列
  while (lanternQueue.length && lanternQueue[0].at <= elapsed) {
    const item = lanternQueue.shift();
    releaseWishLantern(item.text, item.author, item.opts);
  }

  // 远景天灯群更新
  const amb = ambientLanterns;
  if (amb) {
    const d3 = amb.dummy;
    for (let i = 0; i < amb.count; i++) {
      const d = amb.data[i];
      d.y += d.speed * dt * riseBoost;
      if (d.y > 38) { d.y = -8; d.a = rand(0, Math.PI * 2); }
      const aa = d.a + time * 0.008;
      const x = Math.cos(aa) * d.r, z = Math.sin(aa) * d.r;
      d3.position.set(x, d.y, z);
      d3.rotation.set(Math.cos(time * 0.6 + d.phase) * 0.06, time * 0.08 + d.phase, Math.sin(time * 0.5 + d.phase) * 0.06);
      d3.scale.setScalar(d.s * (0.92 + 0.08 * Math.sin(time * 1.7 + d.phase)));
      d3.updateMatrix();
      amb.mesh.setMatrixAt(i, d3.matrix);
      amb.posArr[i * 3] = x; amb.posArr[i * 3 + 1] = d.y - 0.08 * d.s; amb.posArr[i * 3 + 2] = z;
    }
    amb.mesh.instanceMatrix.needsUpdate = true;
    amb.glow.geometry.attributes.position.needsUpdate = true;
    amb.glow.material.opacity = (0.5 + 0.16 * open + 0.2 * boost) * introCur;
  }

  // 篝火跳动与火焰
  if (campfire) {
    const flick = 0.88 + 0.08 * Math.sin(time * 13.1) + 0.06 * Math.sin(time * 21.7 + 1.3);
    campfire.flameU.uTime.value = time;
    campfire.flameU.uDpr.value = quality.dpr;
    campfire.flameU.uFade.value = introCur;
    campfire.flameU.uBoost.value = boost + open * 0.4;
    campfire.glowMat.opacity = (0.46 + 0.12 * flick + 0.12 * boost) * introCur;
  }

  // 心愿灯：点火暖起 → 平滑加速升空 → 随风轻摆 → 高空缩小隐去回收
  for (let i = heroLanterns.length - 1; i >= 0; i--) {
    const l = heroLanterns[i];
    l.age += dt;
    const t = l.age;
    const v = l.rise * riseBoost * 1.05;
    const ramp = t < 2.2 ? (0.28 * t + (0.72 / (2 * 2.2)) * t * t) : (0.28 * 2.2 + 0.36 * 2.2 + (t - 2.2));
    const y = CAMPFIRE_Y + 0.35 + v * ramp;
    const swayX = Math.sin(time * 0.52 + l.phase) * 0.55 + Math.sin(l.phase) * 0.06 * t;
    const swayZ = Math.cos(time * 0.44 + l.phase) * 0.35;
    l.group.position.set(l.sx + swayX, y, l.sz + swayZ);
    l.group.rotation.set(Math.cos(time * 0.58 + l.phase) * 0.05, l.yaw + Math.sin(time * 0.24 + l.phase) * 0.42, Math.sin(time * 0.68 + l.phase) * 0.065);

    const ignite = smoothstep(0, 1.35, t);
    const topFade = 1 - smoothstep(25, 31, y);   // 升到高空柔和缩小融入星海
    const sc = l.baseScale * Math.max(0.001, (0.2 + 0.8 * ignite) * (0.3 + 0.7 * topFade));
    l.group.scale.setScalar(sc);
    const breathe = 0.88 + 0.12 * Math.sin(time * 3.6 + l.phase);
    l.coreMat.opacity = 0.95 * ignite * breathe * topFade;
    l.haloMat.opacity = (0.42 + 0.16 * boost) * ignite * breathe * topFade * introCur;
    if (y > 33 || t > 42 || topFade <= 0.02) {
      disposeWishLantern(l);
      heroLanterns.splice(i, 1);
    }
  }
  void nowMs; void _lanternDummyM;
}

/** 计算指定模式下的目标取景（target 与相机位置），供切换/resize 共用 */
function modeFramingTarget(mode) {
  if (mode === "newyear") {
    const portrait = camera && camera.aspect < 0.78;
    return { target: new THREE.Vector3(0, 2.4, 0), dist: portrait ? 30 : 23, camY: 3.1 };
  }
  return { target: new THREE.Vector3(0, 0.4, 0), dist: fitDistance(), camY: null };
}

function applySceneModeVisibility() {
  if (treeRoot) treeRoot.visible = sceneMode === "tree";
  if (sceneMode === "newyear") ensureLanternScene();
  if (lanternRoot) lanternRoot.visible = sceneMode === "newyear";
  for (const l of heroLanterns) l.group.visible = sceneMode === "newyear";
}

/** 切换 3D 场景模式："tree"（圣诞树）或 "newyear"（跨年心愿夜） */
export function setSceneMode3D(mode, opts = {}) {
  const next = mode === "newyear" ? "newyear" : "tree";
  const changed = next !== sceneMode;
  sceneMode = next;
  if (!scene || !treeRoot) return sceneMode;
  applySceneModeVisibility();
  if (next === "newyear" && santa) {
    santa.active = false;
    santa.group.visible = false;
  }

  // 取消开场镜头动画（用户切换模式时避免镜头被旧动画拉走）
  entrance = null;
  controls.enabled = true;
  const frame = modeFramingTarget(next);
  if (!opts.keepCamera) {
    if (opts.instantCamera || REDUCED_MOTION || !started) {
      modeCamFly = null;
      controls.target.copy(frame.target);
      _fitDir.copy(camera.position).sub(controls.target);
      if (_fitDir.lengthSq() < 0.001) _fitDir.set(0, 0, 1);
      _fitDir.y = 0; _fitDir.normalize();
      if (_fitDir.lengthSq() < 0.001) _fitDir.set(0, 0, 1);
      camera.position.set(frame.target.x + _fitDir.x * frame.dist, frame.camY !== null ? frame.camY : frame.target.y + 1.5, frame.target.z + _fitDir.z * frame.dist);
      controls.update();
    } else {
      let fx = camera.position.x - controls.target.x, fz = camera.position.z - controls.target.z;
      const fl = Math.hypot(fx, fz) || 1; fx /= fl; fz /= fl;
      const toPos = new THREE.Vector3(frame.target.x + fx * frame.dist, frame.camY !== null ? frame.camY : frame.target.y + 2.0, frame.target.z + fz * frame.dist);
      modeCamFly = { fromPos: camera.position.clone(), toPos, fromTgt: controls.target.clone(), toTgt: frame.target.clone(), startMs: performance.now(), dur: 1.45 };
    }
  }
  bus.emit("scenemode:changed", { mode: sceneMode, changed });
  return sceneMode;
}

export function getSceneMode3D() { return sceneMode; }

/* ============================================================
   五、主循环
   ============================================================ */
let spreadCur = 0;
let scaleCur = 1;
let spinCur = 0;   // 手掌旋转驱动的角速度
let fadeCur = 1;   // 整体淡出：1=完整显示，≈0=隐去（OK文案时）
let introCur = 0;  // 入场淡入：0=还没进场，1=完全显示
let entrance = null;   // 入场镜头：{ from, to, t, dur }
let lastFrameMs = 0;
let elapsed = 0;   // 累计运行秒数，替代 THREE.Clock
const _camLocal = new THREE.Vector3();
const _hoverDir = new THREE.Vector3();

function updatePhotos(time, fade = 1, dt = 0.016) {
  // 落位目标是 gx/gy/gz（layoutPhotos 维护）。实际位置每帧向它靠拢，
  // 所以增删照片时其余相框是滑到新位置，而不是瞬移。
  const settle = 1 - Math.exp(-dt * 3.2);
  // 相机在树的局部坐标系里的方位（树在自转，得先换算），用来判断相框在正面还是背面
  treeRoot.updateWorldMatrix(true, false);
  treeRoot.worldToLocal(_camLocal.copy(camera.position));
  const camLen = Math.hypot(_camLocal.x, _camLocal.z) || 1;
  const spreadK = clamp(spreadCur, 0, 1);
  for (const o of photoObjects) {
    if (o.onTree === false) {
      if (o.group.visible) o.group.visible = false;
      o.plane.material.opacity = 0;
      o.halo.material.opacity = 0;
      o.hang.material.opacity = 0;
      if (o.back) { o.back.material.opacity = 0; o.back.visible = false; }
      continue;
    }
    if (!o.group.visible) o.group.visible = true;
    let s = 1, ry = 0, rz = 0, oy = 0, opa = 1;
    if (o.enterStart >= 0) {
      const p = clamp((time - o.enterStart) / o.enterDur);
      // 入场动效只在播的那一秒左右算；播完就不再调用，也就没有每帧分配
      const st = ENTRANCES[o.style](p);
      s = st.s; ry = st.ry; rz = st.rz; oy = st.y; opa = st.o;
      if (p >= 1) o.enterStart = -1;
    }
    o.tx += (o.gx - o.tx) * settle;
    o.ty += (o.gy - o.ty) * settle;
    o.tz += (o.gz - o.tz) * settle;
    o.highlight += (o.highlightTarget - o.highlight) * (1 - Math.exp(-dt * 8));
    o.hover += (o.hoverTarget - o.hover) * (1 - Math.exp(-dt * 9));
    const k = spreadK;
    // 钟摆：左右轻摆 ±1.3°（绕 Z 轴），比单纯上下浮动更像挂着的东西
    const sway = Math.sin(time * 0.72 + o.phase) * 0.023 * (1 - k);
    const bob = Math.sin(time * 0.9 + o.phase) * 0.09;
    o.group.position.set(
      lerp(o.tx, o.sx, k),
      lerp(o.ty, o.sy, k) + oy + bob,
      lerp(o.tz, o.sz, k)
    );
    // 悬停时沿视线朝相机前移一小步：被指尖/鼠标指到的照片会「凑过来」一点
    if (o.hover > 0.002) {
      _hoverDir.copy(camera.position).sub(o.group.position);
      const hl = _hoverDir.length() || 1;
      o.group.position.addScaledVector(_hoverDir, (0.35 * o.hover) / hl);
    }
    // 朝向：正面的相框略大、背面的略小，配合淡出形成纵深
    const nl = Math.hypot(o.tx, o.tz) || 1;
    const facing = (o.tx * _camLocal.x + o.tz * _camLocal.z) / (nl * camLen);
    const depth = 1 - (1 - spreadK) * (1 - (0.88 + 0.12 * smoothstep(-0.12, 0.5, facing)));
    o.group.scale.setScalar(s * depth * (1 + 0.35 * o.highlight + 0.22 * o.hover));
    o.group.lookAt(camera.position);
    // 不再完全正对镜头：按相框在树上的方位朝树面法线偏转 42%，像侧挂在锥面上，而不是贴纸
    let dAz = Math.atan2(o.tx, o.tz) - Math.atan2(_camLocal.x, _camLocal.z);
    dAz = Math.atan2(Math.sin(dAz), Math.cos(dAz));
    o.group.rotateY(clamp(dAz, -1.6, 1.6) * 0.42 + o.baseRotY + ry);
    o.group.rotateZ(rz + sway);
    // 背面的相框直接淡出到 0。之前压到 26% 的半透明矩形在屏幕上就是一块灰斑，
    // 看着像渲染残留；真正转到背面就看不见，才是「挂在树上」的物理直觉。
    // 相框永远面向相机（billboard），侧面并不存在「看不清」的物理原因 —— 所以淡化带
    // 收窄到正/背面交界（±0.06），只隐藏真正在树背面的，两侧的相框保持全亮不发虚。
    // 散开时每张都是主角，淡化取消；被点名的照片始终全亮。
    const front = smoothstep(-0.06, 0.06, facing);
    const vis = Math.max(1 - (1 - spreadK) * (1 - front), o.highlight);
    o.plane.material.opacity = opa * fade * vis;
    if (o.back) { o.back.material.opacity = opa * fade * vis; o.back.visible = vis > 0.01 && opa * fade > 0.02; }
    o.halo.material.opacity = ((0.11 + 0.05 * Math.sin(time * 1.8 + o.phase)) * opa + o.highlight * 0.3 + o.hover * 0.40) * fade * vis;
    o.halo.visible = revealCur >= 1;   // 光晕在场景层：揭示期间先藏起来，别让光斑先于照片出现
    o.hang.material.opacity = 0.62 * opa * fade * vis;
  }
}

/* ---- 手势连续量：app.js 每帧写入 window.__xmasPointer（屏幕归一化坐标 + 捏合/双手量） ----
   这里把它投到过树心、朝向相机的平面上，转成树根局部坐标，作为粒子吸引子的目标点；
   双手连线角度驱动树的旋转，捏合与双手间距加强吸引强度。没有手势输入时平滑衰减到 0。 */
const ptrState = { x: 0, y: 0, amt: 0, spin: 0, active: false };
const _ptrWorld = new THREE.Vector3();
const _ptrLocal = new THREE.Vector3();
const _ptrRay = new THREE.Raycaster();
const _ptrNdc = new THREE.Vector2();
const _ptrPlane = new THREE.Plane();
const _ptrNormal = new THREE.Vector3();

function updatePointer(dt) {
  const p = window.__xmasPointer;
  const on = !!(p && p.active);
  ptrState.active = on;
  if (!on) {
    ptrState.amt += (0 - ptrState.amt) * (1 - Math.exp(-dt * 3));
    ptrState.spin *= Math.exp(-dt * 4);
    if (treeUniforms) treeUniforms.uPtrAmt.value = ptrState.amt;
    return;
  }
  const tx = clamp(Number(p.x) || 0, -1, 1);
  const ty = clamp(Number(p.y) || 0, -1, 1);
  const k = 1 - Math.exp(-dt * 8);
  ptrState.x += (tx - ptrState.x) * k;
  ptrState.y += (ty - ptrState.y) * k;
  const pinch = clamp(Number(p.pinch) || 0, 0, 1);
  const spread = Number.isFinite(p.spread) ? clamp(p.spread, 0.4, 2.2) : 1;
  const strength = clamp(0.5 + pinch * 0.45 + (spread - 1) * 0.35, 0.25, 1.25);
  ptrState.amt += (strength - ptrState.amt) * (1 - Math.exp(-dt * 4));
  ptrState.spin = clamp(Number(p.rotate) || 0, -0.8, 0.8);
  if (!treeUniforms || !camera || !controls) return;
  camera.getWorldDirection(_ptrNormal);
  _ptrPlane.setFromNormalAndCoplanarPoint(_ptrNormal, controls.target);
  _ptrNdc.set(ptrState.x, ptrState.y);
  _ptrRay.setFromCamera(_ptrNdc, camera);
  if (_ptrRay.ray.intersectPlane(_ptrPlane, _ptrWorld)) {
    _ptrLocal.copy(_ptrWorld);
    treeRoot.worldToLocal(_ptrLocal);
    treeUniforms.uPtr.value.lerp(_ptrLocal, 1 - Math.exp(-dt * 10));
    treeUniforms.uPtrAmt.value = ptrState.amt;
  }
}

/* ---- 待机镜头漂移：用户松手几秒后镜头极慢地绕树呼吸摆动，避免画面完全凝固 ---- */
let lastInteract = -1e9;
const _driftOff = new THREE.Vector3();
const _upAxis = new THREE.Vector3(0, 1, 0);
function applyIdleDrift(time) {
  if (REDUCED_MOTION || LITE_MODE || entrance || ptrState.active) return;
  if (time - lastInteract < 6) return;
  const drift = Math.sin(time * 0.16) * 0.0016 + Math.sin(time * 0.07 + 1.3) * 0.0009;
  _driftOff.copy(camera.position).sub(controls.target).applyAxisAngle(_upAxis, drift);
  camera.position.copy(controls.target).add(_driftOff);
  camera.position.y += Math.sin(time * 0.23) * 0.006;
  camera.lookAt(controls.target);
}

function animate() {
  requestAnimationFrame(animate);
  const _f0 = PERF_ON ? performance.now() : 0;
  // 不用 THREE.Clock：getElapsedTime() 内部会再调一次 getDelta()，一帧里连着调
  // 两个等于把计时器拨了两次，dt 与 time 的关系全靠调用顺序兜着。这里自己算。
  const nowMs = performance.now();
  const rawDt = lastFrameMs ? (nowMs - lastFrameMs) / 1000 : 0;
  lastFrameMs = nowMs;
  const dt = Math.min(rawDt, 0.05);
  elapsed += rawDt;
  const time = elapsed;
  feedWatchdog(rawDt);
  updatePointer(dt);

  // 演出推进与包络：必须在使用 showEnv 之前算出来
  const _s0 = PERF_ON ? performance.now() : 0;
  updateShow(dt);
  const _showMs = PERF_ON ? performance.now() - _s0 : 0;
  const showEnv = show.active ? Math.sin(clamp(show.t / SHOW.dur) * Math.PI) : 0;

  // 开场光幕进度：屏幕遮罩与 3D 光幕共用同一个 revealCur。
  // 用真实时钟推进（而不是被 clamp 到 0.05s 的 dt）：低帧率设备上光幕、照片、点灯与欢迎卡
  // 也不会互相错位；揭示完成时发事件通知 UI 层，不再两边各算一套定时器。
  if (reveal.active) {
    if (!reveal.startMs) reveal.startMs = nowMs;
    reveal.t = (nowMs - reveal.startMs) / 1000 - REVEAL_DELAY;
    if (reveal.t < 0) {
      revealCur = 0;
    } else if (reveal.t >= REVEAL_DUR) {
      reveal.active = false;
      revealCur = 1;
      // 光幕揭开后照片按挂点高度从低到高错峰挂上（呼应光幕自下而上的方向）；
      // 照片多时自动压缩间隔，避免最后几张拖到 4 秒以后
      const order = photoObjects.slice().sort((a, b) => a.gy - b.gy);
      const st = Math.min(0.055, 1.5 / Math.max(1, order.length - 1));
      order.forEach((o, i) => {
        o.enterStart = elapsed + 0.10 + i * st;
        o.enterDur = 0.9;
      });
      bus.emit("reveal:done", {
        reduced: false,
        now: elapsed,
        photoDoneAt: elapsed + 0.10 + Math.max(0, order.length - 1) * st + 0.9,
      });
    } else {
      // easeInOutQuad：起势蓄力、中段扫过、收尾放缓，比匀速更有电影感
      const k = reveal.t / REVEAL_DUR;
      revealCur = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
    }
  }

  // 手势 → 形态
  let target = smoothstep(0.16, 0.82, gesture.openness);
  if (!gesture.handPresent) target = 0;
  if (gesture.pinch) target = Math.max(target, 0.9);   // 捏合：保持散开
  if (gesture.ok) target = 1;                          // OK：粒子彻底四散
  spreadCur += (target - spreadCur) * (1 - Math.exp(-dt * 4.2));

  // 整体淡出：OK 文案展示期间粒子几乎隐去，让文案成为绝对主角
  let fadeTarget = 1;
  if (gesture.wishActive) fadeTarget = 0.06;          // 文案：粒子隐去
  fadeCur += (fadeTarget - fadeCur) * (1 - Math.exp(-dt * (gesture.wishActive ? 4.5 : 3.2)));

  const sTarget = gesture.handPresent ? clamp(gesture.scale, 0.55, 1.75) : 1;
  scaleCur += (sTarget - scaleCur) * (1 - Math.exp(-dt * 4));
  treeRoot.scale.setScalar(scaleCur * (1 + 0.05 * showEnv));

  // 旋转：基础缓慢旋转 + 手掌顺逆时针控制；OK 四散时轻微加速，营造绽放感
  spinCur += (gesture.spin - spinCur) * (1 - Math.exp(-dt * 6));
  const spinBoost = gesture.ok ? 0.5 : 0;
  treeRoot.rotation.y += dt * (0.06 + spreadCur * 0.12 + spinCur + spinBoost + showEnv * 0.55 + ptrState.spin * 0.9);
  treeRoot.position.y = Math.sin(time * 0.7) * 0.1;

  // 更新 shader uniform（位置插值全在 GPU）
  treeUniforms.uSpread.value = spreadCur;
  treeUniforms.uTime.value = time;
  const sceneFade = fadeCur * introCur;   // 入场淡入 × 手势淡出
  treeUniforms.uFade.value = sceneFade;
  updateOrnaments(clamp(spreadCur, 0, 1), time);
  updateLightTwinkle(time);

  // 烟花：定时放一朵，同时推进正在燃放的（精简模式不再自动放）
  if (!LITE_MODE) {
    fwTimer -= dt;
    if (fwTimer <= 0) { fwTimer = rand(9, 16); launchFireworks(1); }
  }
  for (const b of fwPool) {
    if (!b.active) continue;
    b.uniforms.uFade.value = introCur;
    b.uniforms.uDpr.value = quality.dpr;
    if (b.delay > 0) {
      b.delay -= dt;
      if (b.delay <= 0) { b.delay = 0; b.pts.visible = true; }
      continue;   // 等待绽放期间不推进 uT，保持原点待命
    }
    b.t += dt;
    b.uniforms.uT.value = b.t;
    if (b.t >= b.life) { b.active = false; b.pts.visible = false; }
  }
  if (foliage) {
    const vis = sceneFade * (1 - smoothstep(0, 0.45, spreadCur));
    foliage.branches.material.opacity = 0.62 * vis;
    foliage.garlands.material.opacity = 0.34 * vis;
    foliage.beads.material.opacity = 0.62 * vis;
  }
  if (treeCanopy) {
    const cv = sceneFade * (1 - smoothstep(0, 0.45, spreadCur));
    treeCanopy.material.opacity = cv;
    treeCanopy.material.depthWrite = cv > 0.5;
    treeCanopy.visible = cv > 0.012;
  }
  if (trunkMesh) {
    const tk = 1 - smoothstep(0, 0.38, spreadCur);
    trunkMesh.scale.setScalar(Math.max(0.001, tk));
    trunkMesh.position.y = TRUNK_BASE_Y - (1 - tk) * 1.1;
    trunkMesh.visible = tk > 0.02;
  }
  ribbonUniforms.uTime.value = time;
  ribbonUniforms.uFade.value = sceneFade;
  ribbonUniforms.uSpread.value = spreadCur;
  snowUniforms.uTime.value = time;
  snowUniforms.uFade.value = sceneFade;
  // 主题转场：换主题时把所有颜色在 THEME_FADE_DUR 内平滑插值过去（而不是硬切）
  if (themeBlend) {
    themeBlend.k = Math.min(1, themeBlend.k + dt / THEME_FADE_DUR);
    const e = smoothstep(0, 1, themeBlend.k);
    mixThemeInto(themeBlend.mix, themeBlend.from, themeBlend.to, e);
    paintThemeColors(themeBlend.mix);
    if (themeBlend.k >= 1) themeBlend = null;
  }
  updateSky(dt, time, sceneFade);
  updateYard(time);
  updateSanta(dt, time, sceneFade);
  updateReveal(time);
  updateLanternWorld(dt, time, nowMs);

  // 光环随散开淡入并反向缓慢旋转（跟随整体淡出）
  ringGroup.children.forEach(r => {
    if (r.userData.isPool) {
      // 地面光池是静态的，只跟着整体淡出
      r.material.opacity = (0.24 + spreadCur * 0.16) * sceneFade;
      return;
    }
    if (r.userData.softRing) {
      // 柔环面片：不旋转（径向对称），散开时稍微亮一点
      r.material.opacity = r.userData.baseOp * (1 + spreadCur * 0.9) * sceneFade;
      return;
    }
    r.rotation.y += dt * r.userData.speed * (1 + spreadCur);
    r.material.opacity = (0.18 + spreadCur * 0.24) * sceneFade;
  });

  // 心形呼吸（跟随整体淡出）
  const pulse = 0.85 + 0.15 * Math.sin(time * 2.1);
  heartLight.intensity = (2.2 + pulse * 0.9) * sceneFade * (1 + 0.9 * show.flare);
  heartGlow.material.opacity = (0.22 + pulse * 0.1) * sceneFade;
  heartAura.material.opacity = 0.13 * sceneFade;
  heartGlow.scale.setScalar((1.5 + pulse * 0.25) * (1 + 0.4 * show.flare));
  if (heartFlare) {
    heartFlare.material.opacity = (0.32 + 0.12 * pulse) * sceneFade;
    heartFlare.material.rotation = Math.sin(time * 0.35) * 0.03;   // 仅极轻微呼吸，不左右晃出「摇摆天线」
    heartFlare.scale.setScalar(2.5 * (1 + 0.2 * show.flare));      // 收在星尖高度内，保留横向十字星光
  }
  // 心形是画在 XY 平面上的二维点阵，必须始终正对相机：它挂在 treeRoot 下面，
  // 而 treeRoot 在自转，不反向补偿的话转到侧面就成了一条竖线。
  heartGroup.rotation.y = -treeRoot.rotation.y;
  heartGroup.rotation.z = Math.sin(time * 0.5) * 0.06;

  flushPhotoJobs();          // 每帧最多把一张已解码的照片换进相框
  updatePhotos(time, fadeCur * introCur, dt);

  // 入场镜头：从更近、略低的位置缓缓拉回到取景位
  if (entrance) {
    if (!entrance.startMs) entrance.startMs = nowMs;
    const p = clamp((nowMs - entrance.startMs) / 1000 / entrance.dur);
    const e = 1 - Math.pow(1 - p, 3);
    camera.position.lerpVectors(entrance.from, entrance.to, e);
    camera.lookAt(controls.target);
    if (p >= 1) { entrance = null; controls.enabled = true; }
  }
  // 场景本体很快到全亮（0.6 秒）：开场的「慢慢出来」交给光幕遮罩（revealCur）负责
  introCur = Math.min(1, introCur + dt / 0.6);
  if (!entrance) {
    if (modeCamFly) {
      const p = clamp((nowMs - modeCamFly.startMs) / 1000 / modeCamFly.dur);
      const e = 1 - Math.pow(1 - p, 3);
      camera.position.lerpVectors(modeCamFly.fromPos, modeCamFly.toPos, e);
      controls.target.lerpVectors(modeCamFly.fromTgt, modeCamFly.toTgt, e);
      camera.lookAt(controls.target);
      if (p >= 1) { modeCamFly = null; autoDistance = camera.position.distanceTo(controls.target); }
      controls.update();
    } else {
      applyIdleDrift(time);
      controls.update();
    }
  }
  const _r0 = PERF_ON ? performance.now() : 0;
  renderFrame();
  if (PERF_ON) {
    const end = performance.now();
    const rec = { t: +elapsed.toFixed(2), dt: +(rawDt * 1000).toFixed(1), work: +(end - _f0).toFixed(1), render: +(end - _r0).toFixed(1), show: +_showMs.toFixed(1), prog: renderer.info.programs.length, tex: renderer.info.memory.textures, geo: renderer.info.memory.geometries };
    const frames = window.__frames || (window.__frames = []);
    const prev = frames[frames.length - 1];
    if (prev && rec.prog !== prev.prog) rec.newProg = renderer.info.programs.slice(prev.prog).map((p) => String(p.name || "?").slice(0, 28) + "|" + String(p.cacheKey || "").slice(0, 90));
    frames.push(rec);
    if (frames.length > 900) frames.shift();
  }
}

/* ============================================================
   六、启动
   ============================================================ */
/**
 * 相机取景：竖屏下水平视场会变得很窄，固定机位（距离 19）会把树和底部光环
 * 切出屏幕两侧。这里按宽高比反推「刚好装下整棵树」的距离：
 *   横屏宽高比下算出来都小于 19，沿用原来的 19 不动，桌面观感零变化；
 *   竖屏 / 超窄窗口下自动后退到能装下 5.6 的半宽（光环半径 5.4 + 余量）。
 */
const TREE_FIT = { halfW: 5.6, halfH: 6.0, marginX: 0.88, marginY: 0.85, base: 19 };
let autoDistance = 0;
const _fitDir = new THREE.Vector3();

function fitDistance() {
  if (sceneMode === "newyear") return camera.aspect < 0.78 ? 30 : 23;
  const vTan = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
  const hTan = vTan * camera.aspect;
  const needH = TREE_FIT.halfW / (TREE_FIT.marginX * hTan);
  const needV = TREE_FIT.halfH / (TREE_FIT.marginY * vTan);
  return clamp(Math.max(TREE_FIT.base, needH, needV), controls.minDistance, controls.maxDistance);
}

/**
 * 应用取景距离。force=false 时只在「相机距离仍是我们上次设的那个值」时生效 ——
 * 用户自己滚轮缩放过就不再覆盖他的选择。
 */
function applyFit(force) {
  const d = fitDistance();
  const current = camera.position.distanceTo(controls.target);
  if (!force && autoDistance && Math.abs(current - autoDistance) > 0.05) return;
  autoDistance = d;
  // 沿当前视线方向调整距离，保留用户已经转到的观察角度
  _fitDir.copy(camera.position).sub(controls.target).normalize();
  camera.position.copy(controls.target).addScaledVector(_fitDir, d);
}

/* ------------------------------------------------------------
   树上的照片可点击
   照片是挂在树上的实体，用户的第一反应就是去点它。用 Raycaster 打相框平面，
   命中即通过事件总线通知 UI 打开大图。按下与抬起之间位移超过 6px 视为拖动
   （OrbitControls 转视角），不触发点击。
   ------------------------------------------------------------ */
const _pickRay = new THREE.Raycaster();
const _pickPtr = new THREE.Vector2();
// 悬停高亮的来源：鼠标 / 触摸悬停优先，其次手势指尖指向（由 setGestureFocus 写入）
let mouseHoverId = -1;
let gestureHoverId = -1;

function applyHoverTargets() {
  const id = mouseHoverId >= 0 ? mouseHoverId : gestureHoverId;
  for (const o of photoObjects) o.hoverTarget = o.id === id ? 1 : 0;
}

function pickPhotoNdc(nx, ny) {
  if (!renderer || !camera) return null;
  // 开场光幕未揭开 / 照片还在错峰挂上时不参与命中：避免点到尚不可见的相框
  if (reveal.active || revealCur < 1) return null;
  _pickPtr.set(nx, ny);
  _pickRay.setFromCamera(_pickPtr, camera);
  _pickRay.layers.set(PHOTO_LAYER);   // 相框只在 PHOTO_LAYER 上，默认的 layer 0 打不到
  const targets = [];
  for (const o of photoObjects) {
    if (o.onTree === false || !o.group.visible) continue;   // 超出上树名额被隐藏的相框不参与命中
    if (o.enterStart >= 0) continue;    // 还在入场动效中的相框不参与命中
    // 转到背面淡出的相框不参与命中
    if (o.plane.material.opacity < 0.25) continue;
    targets.push(o.plane);
  }
  if (!targets.length) return null;
  const hits = _pickRay.intersectObjects(targets, false);
  if (!hits.length) return null;
  return photoObjects.find((o) => o.plane === hits[0].object) || null;
}

function pickPhotoAt(clientX, clientY) {
  if (!renderer || !camera) return null;
  const rect = renderer.domElement.getBoundingClientRect();
  return pickPhotoNdc(
    ((clientX - rect.left) / rect.width) * 2 - 1,
    -((clientY - rect.top) / rect.height) * 2 + 1
  );
}

/**
 * 手势指尖指向的「宽容命中」：射线没打中相框时，退而求其次选离指尖最近的
 * 一张正面相框（按相框在屏幕上的投影尺寸 + 22px 余量做椭圆范围）。
 * 相框在默认机位下只有约 90px 宽，要求指尖严丝合缝压在相框上太难了；
 * 有这张最近的候选 + 高亮反馈，用户看到哪张亮起再捏合即可。
 */
const _focusV = new THREE.Vector3();
function pickPhotoNearNdc(nx, ny, marginPx = 22) {
  if (!renderer || !camera) return null;
  if (reveal.active || revealCur < 1) return null;
  const W = window.innerWidth, H = window.innerHeight;
  const px = (nx * 0.5 + 0.5) * W;
  const py = (-ny * 0.5 + 0.5) * H;
  const tanHalf = Math.tan((camera.fov * Math.PI) / 360);
  let best = null, bestScore = Infinity;
  for (const o of photoObjects) {
    if (o.onTree === false || !o.group.visible) continue;   // 隐藏相框不参与
    if (o.plane.material.opacity < 0.25) continue;   // 转到背面淡出的不参与
    o.plane.getWorldPosition(_focusV);
    const dist = _focusV.distanceTo(camera.position);
    if (dist < 0.05) continue;
    _focusV.project(camera);
    if (_focusV.z <= -1 || _focusV.z >= 1) continue;
    const cx = (_focusV.x * 0.5 + 0.5) * W;
    const cy = (-_focusV.y * 0.5 + 0.5) * H;
    const worldPerPx = (2 * dist * tanHalf) / H;
    const halfW = (PHOTO_W * 0.5) / worldPerPx;
    const halfH = (PHOTO_W * (o.frame.frameAspect || 1.2) * 0.5) / worldPerPx;
    const rx = Math.max(halfW, 24) + marginPx;
    const ry = Math.max(halfH, 24) + marginPx;
    const dx = (px - cx) / rx, dy = (py - cy) / ry;
    const score = dx * dx + dy * dy;
    if (score <= 1 && score < bestScore) { bestScore = score; best = o; }
  }
  return best;
}

/**
 * 手势指尖指向：app.js 每帧把食指指尖的镜像归一化屏幕坐标（0..1，左上角原点）
 * 传进来，命中树上的相框就给那张照片悬停高亮，并返回它的 id（没命中返回 -1）。
 * 精确射线没打中时用 pickPhotoNearNdc 取最近的一张（宽容命中）。
 * active=false 时清掉手势高亮。鼠标悬停优先，由 applyHoverTargets 统一裁决。
 */
export function setGestureFocus(nx, ny, active) {
  let id = -1;
  if (active && renderer && camera) {
    const x = clamp(Number(nx), 0, 1) * 2 - 1;
    const y = 1 - clamp(Number(ny), 0, 1) * 2;
    const hit = pickPhotoNdc(x, y) || pickPhotoNearNdc(x, y);
    if (hit) id = hit.id;
  }
  if (id !== gestureHoverId) {
    gestureHoverId = id;
    applyHoverTargets();
  }
  return id;
}

function bindPhotoPicking() {
  const dom = renderer.domElement;
  let down = null;                 // 当前按下的第一根指针
  const pointers = new Set();      // 同时按下的指针：第二根手指落下即视为缩放/双指操作
  let hoverRaf = 0;
  let hoverEvt = null;

  const clearHover = () => {
    if (mouseHoverId === -1) return;
    mouseHoverId = -1;
    applyHoverTargets();
  };

  dom.addEventListener("pointerdown", (e) => {
    pointers.add(e.pointerId);
    // 鼠标只认左键（右键菜单 / 中键滚轮拖动不算）
    if (e.pointerType === "mouse" && e.button !== 0) return;
    // 已经有一根手指/一个按键按着：这是双指缩放或多键操作，取消本次点击判定
    if (pointers.size > 1) {
      if (down) down.multi = true;
      return;
    }
    down = {
      id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(),
      type: e.pointerType || "mouse", moved: false, multi: false,
    };
  });

  dom.addEventListener("pointermove", (e) => {
    if (down && e.pointerId === down.id) {
      // 只要中途离开过起点超过阈值就永远算拖动 —— 拖出去再拖回来也不能误判成点击
      const lim = down.type === "touch" ? 16 : 10;
      if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > lim) down.moved = true;
    }
    if (e.pointerType === "touch") return;
    hoverEvt = e;
    if (hoverRaf) return;
    hoverRaf = requestAnimationFrame(() => {
      hoverRaf = 0;
      const ev = hoverEvt; hoverEvt = null;
      if (!ev) return;
      const hit = pickPhotoAt(ev.clientX, ev.clientY);
      dom.style.cursor = hit ? "pointer" : "";
      // 悬停的那张轻轻放大一点：既告诉用户「点它」，也能看清画面
      const id = hit ? hit.id : -1;
      if (id !== mouseHoverId) {
        mouseHoverId = id;
        applyHoverTargets();
      }
    });
  });

  dom.addEventListener("pointerup", (e) => {
    pointers.delete(e.pointerId);
    if (!down || e.pointerId !== down.id) return;
    const d = down;
    down = null;
    if (d.multi) return;
    // 拖动 / 双指 / 长按都不算点击；触摸的抖动比鼠标大，位移阈值放宽到 16px（鼠标 10px）
    if (d.moved || performance.now() - d.t > 500) return;
    const lim = d.type === "touch" ? 16 : 10;
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > lim) return;
    const hit = pickPhotoAt(e.clientX, e.clientY);
    if (!hit) return;
    const rec = photos.find((p) => p.id === hit.id);
    if (!rec) return;
    clearHover();
    dom.style.cursor = "";
    bus.emit("photo:open", rec);
  });

  dom.addEventListener("pointercancel", (e) => {
    pointers.delete(e.pointerId);
    if (down && e.pointerId === down.id) down = null;
  });
  dom.addEventListener("pointerleave", () => {
    dom.style.cursor = "";
    clearHover();
  });
  window.addEventListener("blur", () => {
    pointers.clear();
    down = null;
  });
}

/* ------------------------------------------------------------
   启动：构建 → 预热 → 开跑
   入场卡顿的根源不在渲染循环里，而在「第一次」：第一次建 WebGL 上下文、
   第一次编译 40 多个着色器程序、第一次把几十组几何体 / 纹理上传到显存、
   第一次真正把整条合成管线跑一遍。这些一次性开销如果全堆在用户点「进入」
   之后的第一帧上，就是一秒多的冻结（实测 1.3~1.8s）。
   所以拆成两段：
     · prebootScene()：页面加载完、入场遮罩还盖着的时候在后台调用，把场景建好、
       着色器编好，并完整渲染一帧到离屏 sceneRT（只上传、不出画面），把一次性
       开销全部提前消化；
     · bootScene()：用户点「进入」时调用，置 entered 标记并启动渲染循环；若预热
       还没结束，就等它结束的那一刻自动接上。
   ------------------------------------------------------------ */
let entered = false;      // 用户已点「进入」
let warmDone = false;     // 构建 + 着色器编译 + 预热帧已完成
let started = false;      // 渲染循环已启动
let bootLog = "";

/**
 * 预热「照片层」的着色器变体。
 * 照片画在默认帧缓冲（sRGB + ACES 输出），与发光层（线性 sceneRT）不是同一个
 * 程序变体，compileAsync(scene) 绑在 sceneRT 上编不到它；第一张照片落地时现场
 * 编译实测要 400ms 以上。这里用参数完全一致的占位材质，绑默认帧缓冲 compile
 * 一遍把变体编出来 —— 只编译、不绘制，一个像素都不动。
 */
let warmKeep = null;   // 预热用的占位材质要一直留着：dispose 会把刚编好的程序一起释放

function warmPhotoLayer() {
  const tex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  const quad = new THREE.PlaneGeometry(1, 1);
  const lineGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(-0.72, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0.72, 0, 0),
  ]);
  // 与 createPhotoObject 里的三份材质逐项对齐（贴图 / 双面 / 混合 / 不受色调映射）。
  // 透明双面材质在 three 里按「背面一遍 + 正面一遍」分两趟画，compile 会把两个变体都编出来。
  const mats = [
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, side: THREE.DoubleSide, toneMapped: false }),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
    new THREE.LineBasicMaterial({ color: 0xe2c188, transparent: true, opacity: 0.5, depthWrite: false }),
  ];
  const tmp = new THREE.Scene();
  tmp.fog = scene.fog;   // 雾开关也进程序缓存键，要和主场景一致
  tmp.add(new THREE.Mesh(quad, mats[0]), new THREE.Mesh(quad, mats[1]), new THREE.Line(lineGeo, mats[2]));
  const cam = new THREE.PerspectiveCamera(55, 1, 0.1, 10);
  renderer.setRenderTarget(null);
  renderer.compile(tmp, cam);
  warmKeep = { tmp, mats, tex, quad, lineGeo, cam };
}

/**
 * 预热帧：把主场景按正式路径完整渲染一次到离屏 sceneRT。
 * 几何体 / 纹理上传、驱动层首次绘制都在这一步发生；结果不合成、不上屏。
 */
function warmSceneFrame() {
  if (!sceneRT) return;   // 不支持浮点目标的降级路径：没有离屏目标可预热
  syncRenderTarget();
  camera.layers.set(0);
  renderer.autoClear = true;
  renderer.setRenderTarget(sceneRT);
  renderer.render(scene, camera);
  renderer.setRenderTarget(null);
}

/** 页面空闲时调用：只构建 + 预热，不出画面、不启动循环。 */
export function prebootScene() {
  buildScene();
}

/** 场景是否已经预热完成并开始渲染（app.js 用来决定立刻开场还是等预热）。 */
export function isSceneReady() { return started; }

/** 用户点「进入」时调用：启动渲染循环（预热已完成则立即启动）。 */
export function bootScene() {
  entered = true;
  if (!booted) buildScene();
  else tryStart();
}

function tryStart() {
  if (!entered || !warmDone || started) return;
  started = true;
  perfMark("loop-start", performance.now());
  animate();
  bus.emit("scene:ready");
  if (bootLog) console.log(bootLog);
}

/**
 * WebGL 上下文丢失 / 恢复（手机切后台被系统回收显存、GPU 驱动重置时常见）。
 * 不 preventDefault 的话浏览器不会尝试恢复；这里阻止默认行为并显示一条轻提示，
 * 恢复后 Three.js 会自动重建着色器 / 纹理 / 缓冲，我们只需要把提示收起来。
 * 提示用内联样式创建，不依赖 styles.css，也不影响正常路径。
 */
function installContextGuard(canvas) {
  let tip = null;
  const show = (text) => {
    if (!tip) {
      tip = document.createElement("div");
      tip.id = "xmas-gl-tip";
      tip.setAttribute("role", "status");
      tip.style.cssText = "position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:9500;padding:14px 22px;border-radius:12px;background:rgba(8,14,22,.86);border:1px solid rgba(240,214,160,.4);color:#f6ecd8;font-size:14px;letter-spacing:.06em;pointer-events:none;backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);transition:opacity .3s ease";
      document.body.appendChild(tip);
    }
    tip.textContent = text;
    tip.style.opacity = "1";
  };
  const hide = () => { if (tip) tip.style.opacity = "0"; };
  canvas.addEventListener("webglcontextlost", (e) => {
    e.preventDefault();
    window.__xmasContextLost = true;
    show("图形上下文丢失，正在恢复…");
  }, false);
  canvas.addEventListener("webglcontextrestored", () => {
    window.__xmasContextLost = false;
    hide();
  }, false);
}

function buildScene() {
  if (booted) return;
  booted = true;

  const canvas = document.getElementById("scene-canvas");
  // antialias 只能在创建上下文时决定，所以档位必须在这里就用上
  renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: QUALITY_TIERS[quality.tier].antialias,
    alpha: false,
    powerPreference: "high-performance",
  });
  renderer.setPixelRatio(quality.dpr);
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  installContextGuard(renderer.domElement);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;

  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x030a10);
  scene.fog = new THREE.FogExp2(0x030a10, 0.017);

  camera = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.1, 400);
  camera.position.set(0, 1.2, 19);

  controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.06;
  controls.enablePan = false;
  controls.minDistance = 8;
  controls.maxDistance = 40;
  controls.maxPolarAngle = Math.PI * 0.88;
  controls.target.set(0, 0.4, 0);
  // 记录用户最后一次操作时间：待机镜头漂移只在长时间无操作后才接管
  controls.addEventListener("start", () => { lastInteract = elapsed; });
  controls.addEventListener("end", () => { lastInteract = elapsed; });
  applyFit(true);

  treeRoot = new THREE.Group();
  scene.add(treeRoot);
  if (sceneMode !== "tree") treeRoot.visible = false;

  const _t0 = performance.now();
  buildLights();
  buildEnvironment(); perfMark("env", _t0);
  let _tb = performance.now(); buildSky(); perfMark("sky", _tb);
  _tb = performance.now(); buildSnow(); perfMark("snow", _tb);
  _tb = performance.now(); buildFireworks(); perfMark("fireworks", _tb);
  _tb = performance.now(); buildSanta(); perfMark("santa", _tb);
  _tb = performance.now(); buildTreeRibbons(); perfMark("ribbons", _tb);
  _tb = performance.now(); buildTreeFoliage(); perfMark("foliage", _tb);   _tb = performance.now(); buildTreeCanopy(); perfMark("canopy", _tb);
  _tb = performance.now(); buildOrnaments(); perfMark("ornaments", _tb);
  _tb = performance.now(); buildTrunk(); perfMark("trunk", _tb);
  _tb = performance.now(); buildYard(); perfMark("yard", _tb);
  _tb = performance.now(); buildTreeParticles(); perfMark("particles", _tb);
  _tb = performance.now(); buildGroundRings(); perfMark("rings", _tb);
  _tb = performance.now(); buildTopHeart(); perfMark("heart", _tb);
  _tb = performance.now(); buildRevealBeam(); perfMark("reveal", _tb);
  _tb = performance.now(); const linear = buildComposite(); perfMark("composite", _tb);

  // 照片由 app.js 在启动时从 /api/photos 自动加载，这里不再塞默认示例图。
  // 若调用方已提前 addPhoto（如 localStorage 恢复），则正常创建其 3D 对象。
  _tb = performance.now(); photos.forEach(createPhotoObject); perfMark("photos", _tb);

  // 拖动窗口时 resize 会每帧触发好几次，而 setSize 会重新分配整块帧缓冲；
  // 合并到下一帧再执行一次，拖拽过程就只剩最后一次真实分配。
  let resizePending = 0;
  window.addEventListener("resize", () => {
    if (resizePending) return;
    resizePending = requestAnimationFrame(() => {
      resizePending = 0;
      camera.aspect = window.innerWidth / window.innerHeight;
      camera.updateProjectionMatrix();
      // 窗口尺寸变了，像素预算对应的 DPR 也要重算（横竖屏切换时尤其明显）
      applyDpr();
      renderer.setSize(window.innerWidth, window.innerHeight, false);
      applyFit(false);
    });
  });

  bindPhotoPicking();

  bootLog = `✅ 螺旋发光粒子场景就绪（画质 ${quality.name} · ${quality.particles} 粒子 · DPR ${quality.dpr.toFixed(2)} × 渲染比例 ${(quality.scale * 100).toFixed(0)}% · ${linear ? "线性累加合成" : "直接渲染"}${LITE_MODE ? " · 精简模式" : ""}）`;
  if (PERF_ON) window.__xmas = { camera, controls, scene, renderer, triggerMeteorShower, startShow, quality, launchSleigh, launchFireworks, santa, reveal, playEntrance, lite: LITE_MODE, setSceneMode3D, getSceneMode3D, releaseWishLantern, releaseLanternBatch, lanternStats: () => ({ active: heroLanterns.length, ambient: ambientLanterns ? ambientLanterns.count : 0, mode: sceneMode }) };
  applySceneModeVisibility();
  // 贺卡导出：同步渲染一帧后立刻取像素。同一任务内浏览器还没合成，绘制缓冲仍在，
  // 所以不需要 preserveDrawingBuffer（常驻开启会拖慢每帧的交换）。
  window.__xmasCapture = () => {
    try {
      renderFrame();
      return renderer.domElement.toDataURL("image/png");
    } catch (e) {
      return null;
    }
  };

  // 预热：先把场景里所有材质的着色器并行编译好，再把整帧真正渲染一次到离屏目标。
  // 若直接渲染第一帧，30 多个着色器程序要现场编译、几何体与纹理要在第一帧上传，
  // 实测首帧 1.3s 以上；这两步挪到入场遮罩后面完成，用户点「进入」时场景已经是热的。
  const _warm0 = performance.now();
  const finishWarm = () => {
    const _fw = PERF_ON ? performance.now() : 0;
    try { warmPhotoLayer(); } catch (e) { if (PERF_ON) console.warn("[warm] photo layer", e); }
    try { warmSceneFrame(); } catch (e) { if (PERF_ON) console.warn("[warm] scene frame", e); }
    perfMark("warm-frame", _fw);
    warmDone = true;
    perfMark("warmup-done", _warm0);
    tryStart();
  };
  // ?warm=0 关掉全部预热，用来对比首帧耗时（调试用）
  const noWarm = /[?&]warm=0\b/.test(location.search);
  if (noWarm) {
    warmDone = true;
    tryStart();
  } else if (typeof renderer.compileAsync === "function") {
    // 关键：编译时要先绑到线性累加目标 sceneRT 上。着色器程序的缓存键里带着
    // 「输出色彩空间 / 色调映射」—— 绑默认帧缓冲编译出来的是 sRGB + ACES 变体，
    // 而发光层是渲染进 sceneRT 的（线性、不做色调映射），变体对不上等于白编一遍。
    renderer.setRenderTarget(sceneRT || null);
    renderer.compileAsync(scene, camera).then(
      () => { renderer.setRenderTarget(null); finishWarm(); },
      () => { renderer.setRenderTarget(null); finishWarm(); },
    );
  } else {
    finishWarm();
  }
}
