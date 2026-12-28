/**
 * 新年祝福海报生成：1080×1440（3:4 竖版，适合朋友圈与社交分享）。
 * 构图：上方 1080×1080 正方形实时江畔 3D 画面（中央裁切，完整保留烟花与江影），
 * 下方 360px 深海军蓝金线排版区（祝福语清晰锐利，不被背景烟花干扰）。
 */

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("画面加载失败，请重试"));
    img.src = src;
  });
}

export async function generatePosterDataUrl(world, { year = 2027, blessing = "愿新岁，山河璀璨，灯火可亲，万事皆如愿。" } = {}) {
  const dataUrl = world.captureDataUrl();
  const sceneImg = await loadImage(dataUrl);

  const W = 1080;
  const H = 1440;
  const TOP = 1080;
  const cv = document.createElement("canvas");
  cv.width = W;
  cv.height = H;
  const ctx = cv.getContext("2d");

  // 1. 背景底色
  ctx.fillStyle = "#050b1a";
  ctx.fillRect(0, 0, W, H);

  // 2. 上方正方形：取 3D 画面中央正方形区域绘制
  const iw = sceneImg.width;
  const ih = sceneImg.height;
  const side = Math.min(iw, ih);
  const sx = (iw - side) / 2;
  const sy = Math.max(0, (ih - side) * 0.38); // 稍微偏上，多留天空烟花
  ctx.drawImage(sceneImg, sx, sy, side, side, 0, 0, W, TOP);

  // 画面与文字区的柔和过渡（底部微暗渐变）
  const fade = ctx.createLinearGradient(0, TOP - 140, 0, TOP + 40);
  fade.addColorStop(0, "rgba(5,11,26,0)");
  fade.addColorStop(1, "rgba(5,11,26,1)");
  ctx.fillStyle = fade;
  ctx.fillRect(0, TOP - 140, W, 180);

  // 左上精致小角标
  ctx.fillStyle = "rgba(6,12,26,0.45)";
  ctx.fillRect(44, 44, 196, 44);
  ctx.strokeStyle = "rgba(232,196,122,0.45)";
  ctx.lineWidth = 1.5;
  ctx.strokeRect(44, 44, 196, 44);
  ctx.fillStyle = "#f0cf88";
  ctx.font = "400 22px 'Microsoft YaHei', 'PingFang SC', sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("江畔跨年", 142, 67);

  // 3. 下方排版区渐变背景
  const bg = ctx.createLinearGradient(0, TOP, 0, H);
  bg.addColorStop(0, "#071024");
  bg.addColorStop(1, "#040916");
  ctx.fillStyle = bg;
  ctx.fillRect(0, TOP - 2, W, H - TOP + 2);

  // 金色细分隔线与中心小菱形
  const lineY = TOP + 28;
  const lg = ctx.createLinearGradient(220, lineY, 860, lineY);
  lg.addColorStop(0, "rgba(232,196,122,0)");
  lg.addColorStop(0.5, "rgba(232,196,122,0.85)");
  lg.addColorStop(1, "rgba(232,196,122,0)");
  ctx.fillStyle = lg;
  ctx.fillRect(220, lineY, 640, 1.6);
  ctx.save();
  ctx.translate(W / 2, lineY);
  ctx.rotate(Math.PI / 4);
  ctx.fillStyle = "#ecc878";
  ctx.fillRect(-5, -5, 10, 10);
  ctx.restore();

  // 主标题（按实测宽度精确居中排列）
  ctx.textBaseline = "middle";
  ctx.font = "600 74px 'Cormorant Garamond', Georgia, serif";
  const yearStr = String(year);
  const wYear = ctx.measureText(yearStr).width;
  ctx.font = "400 62px 'Microsoft YaHei', 'PingFang SC', sans-serif";
  const cnStr = "新年快乐";
  const wCn = ctx.measureText(cnStr).width;
  const gap = 42;
  const totalW = wYear + gap + wCn;
  const startX = (W - totalW) / 2;

  ctx.textAlign = "left";
  ctx.fillStyle = "#f4d388";
  ctx.font = "600 74px 'Cormorant Garamond', Georgia, serif";
  ctx.fillText(yearStr, startX, TOP + 118);
  ctx.fillStyle = "#fbf3e2";
  ctx.font = "400 62px 'Microsoft YaHei', 'PingFang SC', sans-serif";
  ctx.fillText(cnStr, startX + wYear + gap, TOP + 118);
  ctx.textAlign = "center";

  ctx.fillStyle = "#dfbc72";
  ctx.font = "400 22px 'Outfit', 'Microsoft YaHei', sans-serif";
  ctx.fillText("H A P P Y   N E W   Y E A R", W / 2, TOP + 186);

  // 祝福语（自适应字号，避免超宽）
  let bSize = 31;
  ctx.font = `400 ${bSize}px 'Microsoft YaHei', 'PingFang SC', sans-serif`;
  while (ctx.measureText(blessing).width > W - 140 && bSize > 22) {
    bSize -= 1;
    ctx.font = `400 ${bSize}px 'Microsoft YaHei', 'PingFang SC', sans-serif`;
  }
  ctx.fillStyle = "#efe4cb";
  ctx.fillText(blessing, W / 2, TOP + 250);

  ctx.fillStyle = "rgba(226,198,138,0.55)";
  ctx.font = "400 18px 'Outfit', 'Microsoft YaHei', sans-serif";
  ctx.fillText("RIVERSIDE NEW YEAR EVE · 江畔烟花盛典", W / 2, H - 40);

  return cv.toDataURL("image/png");
}
