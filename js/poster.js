/**
 * 新年祝福海报生成（1080×1440，3:4 竖版）：
 *  - 整张主视觉由 world.renderPosterSceneDataUrl(1080, 1440) 原生 3:4 离屏渲染（无方图裁切拼接、无拉伸）
 *  - 底部使用长距离柔和渐变融入深海军墨蓝承载祝福语，零硬边界；无署名、无二维码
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
  const W = 1080;
  const H = 1440;
  const dataUrl = typeof world.renderPosterSceneDataUrl === "function"
    ? world.renderPosterSceneDataUrl(W, H)
    : world.captureDataUrl();
  const sceneImg = await loadImage(dataUrl);

  const cv = document.createElement("canvas");
  cv.width = W;
  cv.height = H;
  const ctx = cv.getContext("2d");

  ctx.fillStyle = "#050b18";
  ctx.fillRect(0, 0, W, H);

  // 等比 cover 绘制整张 3:4 主视觉
  const iw = sceneImg.naturalWidth || sceneImg.width;
  const ih = sceneImg.naturalHeight || sceneImg.height;
  const scale = Math.max(W / iw, H / ih);
  const dw = iw * scale, dh = ih * scale;
  ctx.drawImage(sceneImg, (W - dw) * 0.5, (H - dh) * 0.5, dw, dh);

  // 底部渐变压暗（从江面倒影下缘柔和过渡到底部纯色排版区，全程无可见分界线）
  const fade = ctx.createLinearGradient(0, H * 0.6, 0, H * 0.84);
  fade.addColorStop(0, "rgba(5, 11, 24, 0)");
  fade.addColorStop(0.45, "rgba(5, 11, 24, 0.62)");
  fade.addColorStop(0.85, "rgba(5, 11, 24, 0.95)");
  fade.addColorStop(1, "#050b18");
  ctx.fillStyle = fade;
  ctx.fillRect(0, H * 0.6, W, H * 0.4);

  // 顶部极浅暗角让左上角品牌标识清晰
  const topShade = ctx.createLinearGradient(0, 0, 0, 170);
  topShade.addColorStop(0, "rgba(4, 8, 18, 0.5)");
  topShade.addColorStop(1, "rgba(4, 8, 18, 0)");
  ctx.fillStyle = topShade;
  ctx.fillRect(0, 0, W, 170);

  // 左上角品牌小标
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = "rgba(238, 204, 134, 0.92)";
  ctx.font = "500 26px 'Outfit', 'PingFang SC', sans-serif";
  ctx.fillText(`RIVERSIDE · 江畔跨年`, 64, 86);

  // 底部居中排版：细分隔线 + 年份与标题 + 英文副题 + 祝福语
  const lineY = Math.round(H * 0.775);
  const lg = ctx.createLinearGradient(W / 2 - 200, lineY, W / 2 + 200, lineY);
  lg.addColorStop(0, "rgba(235, 196, 110, 0)");
  lg.addColorStop(0.5, "rgba(235, 196, 110, 0.65)");
  lg.addColorStop(1, "rgba(235, 196, 110, 0)");
  ctx.fillStyle = lg;
  ctx.fillRect(W / 2 - 200, lineY, 400, 1.6);

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#f0cb78";
  ctx.font = "600 88px 'Cormorant Garamond', 'Didot', Georgia, serif";
  ctx.fillText(String(year), W / 2 - 132, lineY + 88);
  ctx.fillStyle = "#f5f1e8";
  ctx.font = "400 64px 'Songti SC', 'STSong', 'Noto Serif SC', 'SimSun', serif";
  ctx.fillText("新年快乐", W / 2 + 92, lineY + 88);

  ctx.fillStyle = "rgba(236, 198, 118, 0.82)";
  ctx.font = "500 25px 'Outfit', sans-serif";
  ctx.save();
  if ("letterSpacing" in ctx) ctx.letterSpacing = "5px";
  ctx.fillText("HAPPY NEW YEAR", W / 2, lineY + 150);
  ctx.restore();

  ctx.fillStyle = "rgba(248, 244, 236, 0.94)";
  ctx.font = "400 34px 'Songti SC', 'STSong', 'Noto Serif SC', 'PingFang SC', serif";
  ctx.fillText(blessing, W / 2, lineY + 214);

  ctx.fillStyle = "rgba(222, 198, 144, 0.5)";
  ctx.font = "400 20px 'Outfit', 'PingFang SC', sans-serif";
  ctx.fillText(`RIVERSIDE NEW YEAR'S EVE · 共赴 ${year}`, W / 2, H - 44);

  return cv.toDataURL("image/png");
}
