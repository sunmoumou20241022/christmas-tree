/**
 * 精简摄像头手势模块（本地 MediaPipe HandLandmarker，模型与 wasm 全部本地离线加载）。
 * 只识别 4 个清晰、低误判的手势：
 *   - open    张开手掌（静止 0.5s） → 放飞一盏心愿灯
 *   - victory 比耶（食中指伸直）   → 在该手势上空绽放烟花
 *   - wave    左右挥手              → 点亮整片灯海并升空
 *   - point   伸出食指              → 移动空中指引准星（配准星处比耶可定点放烟花）
 * 绝不弹满屏说明条；小窗镜像预览带金色骨架，方便用户对准手部。
 */

const HAND_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

function dist2d(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function createGestureController({ onGesture, onAim, onStatus, previewCanvas }) {
  let landmarker = null;
  let video = null;
  let stream = null;
  let active = false;
  let starting = false;
  let lastVideoTime = -1;
  let lastDetectMs = 0;

  // 触发冷却（毫秒）
  const cooldown = { open: 0, victory: 0, wave: 0 };
  const palmTrail = []; // { x, t } 镜像后的掌心 x 轨迹
  let lastLm = null;
  let currentLabel = "抬起手试试";

  const previewCtx = previewCanvas ? previewCanvas.getContext("2d") : null;

  function fingerExtended(lm, tip, pip, mcp) {
    const w = lm[0];
    const tipD = dist2d(lm[tip], w);
    const pipD = dist2d(lm[pip], w);
    const tipMcp = dist2d(lm[tip], lm[mcp]);
    const pipMcp = dist2d(lm[pip], lm[mcp]);
    return tipD > pipD * 1.16 && tipMcp > pipMcp * 1.22;
  }

  function classify(lm, nowMs) {
    // 镜像坐标（摄像头 selfie 视角）：屏幕左 = 手右移
    const px = 1 - lm[9].x;
    palmTrail.push({ x: px, t: nowMs });
    while (palmTrail.length && nowMs - palmTrail[0].t > 900) palmTrail.shift();

    const idx = fingerExtended(lm, 8, 6, 5);
    const mid = fingerExtended(lm, 12, 10, 9);
    const ring = fingerExtended(lm, 16, 14, 13);
    const pink = fingerExtended(lm, 20, 18, 17);
    const extCount = [idx, mid, ring, pink].filter(Boolean).length;

    // 挥手：在 0.9s 窗口内掌心 x 多次反向摆动且幅度足够
    let dirChanges = 0;
    let lastDir = 0;
    let minX = Infinity;
    let maxX = -Infinity;
    for (let i = 0; i < palmTrail.length; i++) {
      const x = palmTrail[i].x;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      if (i > 0) {
        const dx = x - palmTrail[i - 1].x;
        const d = Math.abs(dx) > 0.004 ? Math.sign(dx) : 0;
        if (d !== 0 && lastDir !== 0 && d !== lastDir) dirChanges++;
        if (d !== 0) lastDir = d;
      }
    }
    const recentSpan = nowMs - (palmTrail[0]?.t ?? nowMs);
    const isWave = extCount >= 4 && recentSpan > 420 && dirChanges >= 3 && maxX - minX > 0.14;

    if (isWave && nowMs > cooldown.wave) {
      cooldown.wave = nowMs + 3200;
      cooldown.open = nowMs + 2200; // 挥手期间抑制张手连发
      onGesture?.("wave", { label: "挥手 · 灯海点亮" });
      return "挥手 · 灯海点亮";
    }
    if (nowMs < cooldown.wave - 2500) {
      // 挥手冷却前 0.7s 内不把张开的挥手误判为放灯
      return "保持";
    }

    if (idx && mid && !ring && !pink) {
      const mx = 1 - (lm[8].x + lm[12].x) / 2;
      const my = (lm[8].y + lm[12].y) / 2;
      onAim?.({ x: mx * window.innerWidth, y: my * window.innerHeight });
      if (nowMs > cooldown.victory) {
        cooldown.victory = nowMs + 1500;
        onGesture?.("victory", { label: "比耶 · 烟花绽放", x: mx * window.innerWidth, y: my * window.innerHeight });
        return "比耶 · 烟花绽放";
      }
      return "比耶 · 烟花";
    }

    if (idx && !mid && !ring && !pink) {
      onAim?.({ x: (1 - lm[8].x) * window.innerWidth, y: lm[8].y * window.innerHeight });
      return "食指 · 指引准星";
    }

    onAim?.(null);

    if (extCount === 4) {
      // 张手且近期相对稳定 → 放灯（防误触）
      const recent = palmTrail.filter((p) => nowMs - p.t < 450);
      const spread = recent.length ? Math.max(...recent.map((p) => p.x)) - Math.min(...recent.map((p) => p.x)) : 1;
      if (spread < 0.075 && nowMs > cooldown.open) {
        cooldown.open = nowMs + 2600;
        onGesture?.("open", { label: "张开手掌 · 心愿灯升空" });
        return "张开手掌 · 放灯";
      }
      return "张开手掌";
    }

    return extCount === 0 ? "握拳 · 收束心愿" : "识别中…";
  }

  // 镜像 cover 绘制视频并叠加金色手部骨架
  function renderPreviewClean(lm, label, handDetected) {
    if (!previewCtx || !previewCanvas) return;
    const W = previewCanvas.width;
    const H = previewCanvas.height;
    previewCtx.clearRect(0, 0, W, H);
    previewCtx.fillStyle = "#060d1d";
    previewCtx.fillRect(0, 0, W, H);
    if (video && video.readyState >= 2) {
      const vw = video.videoWidth || 640;
      const vh = video.videoHeight || 480;
      const scale = Math.max(W / vw, H / vh);
      const dw = vw * scale;
      const dh = vh * scale;
      previewCtx.save();
      previewCtx.translate(W / 2, H / 2);
      previewCtx.scale(-1, 1);
      previewCtx.drawImage(video, -dw / 2, -dh / 2, dw, dh);
      previewCtx.restore();
      previewCtx.fillStyle = "rgba(4,9,22,0.28)";
      previewCtx.fillRect(0, 0, W, H);
    }
    if (lm && handDetected) {
      // 骨架点映射必须与 cover + 镜像公式完全一致
      const vw = video.videoWidth || 640;
      const vh = video.videoHeight || 480;
      const scale = Math.max(W / vw, H / vh);
      const dw = vw * scale;
      const dh = vh * scale;
      const mapPt = (p) => {
        // 原图 x 在 video 内像素为 p.x * vw，镜像后为 W/2 - ((p.x*vw - dw/2)) ... 直接用 W/2 偏移
        const pxRaw = p.x * vw - vw / 2; // 相对原图中心的像素
        return [W / 2 - pxRaw * scale, H / 2 + (p.y * vh - vh / 2) * scale];
      };
      previewCtx.strokeStyle = "rgba(244,207,125,0.92)";
      previewCtx.lineWidth = 2;
      previewCtx.beginPath();
      for (const [a, b] of HAND_CONNECTIONS) {
        const [x1, y1] = mapPt(lm[a]);
        const [x2, y2] = mapPt(lm[b]);
        previewCtx.moveTo(x1, y1);
        previewCtx.lineTo(x2, y2);
      }
      previewCtx.stroke();
      previewCtx.fillStyle = "#fff3d1";
      for (const p of lm) {
        const [x, y] = mapPt(p);
        previewCtx.beginPath();
        previewCtx.arc(x, y, 2.4, 0, Math.PI * 2);
        previewCtx.fill();
      }
    }
    previewCtx.fillStyle = "rgba(246,236,212,0.95)";
    previewCtx.font = "12px 'Outfit', 'Microsoft YaHei', sans-serif";
    previewCtx.textBaseline = "top";
    previewCtx.fillText(label, 10, 9);
  }

  async function start() {
    if (active || starting) return true;
    starting = true;
    onStatus?.("starting");
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new Error("当前浏览器不支持摄像头访问（需在 HTTPS 或 localhost 环境打开）");
      }
      stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: "user" },
        audio: false,
      });
      video = document.createElement("video");
      video.playsInline = true;
      video.muted = true;
      video.srcObject = stream;
      await video.play();

      if (!landmarker) {
        const visionBase = new URL("./vendor/mediapipe/wasm", document.baseURI).href;
        const modelPath = new URL("./hand_landmarker.task", document.baseURI).href;
        const visionUrl = new URL("./vendor/mediapipe/vision_bundle.mjs", document.baseURI).href;
        const mod = await import(/* @vite-ignore */ visionUrl);
        const { FilesetResolver, HandLandmarker } = mod;
        const files = await FilesetResolver.forVisionTasks(visionBase);
        try {
          landmarker = await HandLandmarker.createFromOptions(files, {
            baseOptions: { modelAssetPath: modelPath, delegate: "GPU" },
            runningMode: "VIDEO",
            numHands: 1,
          });
        } catch (gpuErr) {
          landmarker = await HandLandmarker.createFromOptions(files, {
            baseOptions: { modelAssetPath: modelPath, delegate: "CPU" },
            runningMode: "VIDEO",
            numHands: 1,
          });
        }
      }

      active = true;
      starting = false;
      lastLm = null;
      palmTrail.length = 0;
      onStatus?.("active");
      renderPreviewClean(null, "对准手掌 · 识别已开启", false);
      return true;
    } catch (err) {
      starting = false;
      stop();
      const msg = err && err.name === "NotAllowedError"
        ? "摄像头权限被拒绝，可点击按钮开启或直接在屏幕放灯"
        : err && err.message ? err.message : "摄像头暂时不可用，仍可直接点击放灯与放烟花";
      onStatus?.("error", msg);
      return false;
    }
  }

  function stop() {
    active = false;
    if (stream) {
      stream.getTracks().forEach((t) => t.stop());
      stream = null;
    }
    if (video) {
      video.srcObject = null;
      video = null;
    }
    lastLm = null;
    onAim?.(null);
    onStatus?.("idle");
    if (previewCtx && previewCanvas) {
      previewCtx.fillStyle = "#060d1d";
      previewCtx.fillRect(0, 0, previewCanvas.width, previewCanvas.height);
    }
  }

  return {
    get active() { return active; },
    get starting() { return starting; },
    start,
    stop,
    update(nowMs) {
      if (!active || !video || video.readyState < 2) return;
      if (nowMs - lastDetectMs < 55) return; // 约 18fps 足够流畅，控制 CPU 占用
      lastDetectMs = nowMs;
      if (video.currentTime === lastVideoTime) return;
      lastVideoTime = video.currentTime;
      try {
        const res = landmarker.detectForVideo(video, nowMs);
        const lm = res && res.landmarks && res.landmarks.length ? res.landmarks[0] : null;
        lastLm = lm;
        if (lm) {
          const label = classify(lm, nowMs);
          currentLabel = label;
          renderPreviewClean(lm, label, true);
        } else {
          onAim?.(null);
          renderPreviewClean(null, "抬起手，让镜头看到你", false);
        }
      } catch (_) {
        // 单帧检测异常忽略，保持下一帧继续
      }
    },
  };
}
