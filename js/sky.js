import * as THREE from "three";

/**
 * 江畔夜空与无人机编队灯光秀：
 *  - 深邃夜空穹顶（地平线城市暖光污染 → 高空午夜深蓝渐变，纯粹都市跨年夜空）
 *  - 闪烁繁星、皎洁明月与月晕、偶发流星
 *  - 900 架无人机灯光编队：平时组成旋转星环，倒数/零点时精准拼出数字（10..1 / 2027）
 */

const DRONE_COUNT = 900;

export function createSky(scene) {
  // ---------------- 1. 夜空穹顶 ----------------
  const skyGeo = new THREE.SphereGeometry(520, 32, 24);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uGlow: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uGlow;
      varying vec3 vWorld;
      void main() {
        vec3 dir = normalize(vWorld);
        float h = clamp(dir.y, -0.1, 1.0);
        // 墨青夜色（与楼群空气雾色一致，地平线暖金污染过渡自然不发土棕）
        vec3 horizon = vec3(0.011, 0.013, 0.023);
        vec3 midSky = vec3(0.005, 0.011, 0.026);
        vec3 zenith = vec3(0.0015, 0.0032, 0.009);
        vec3 col = mix(horizon, midSky, smoothstep(0.0, 0.16, h));
        col = mix(col, zenith, smoothstep(0.14, 0.58, h));
        // 紧贴天际线的暖金大气辉光（低饱和、宽过渡，与雾色统一）
        float centerGlow = exp(-pow(dir.x * 1.6, 2.0)) * exp(-pow((h - 0.025) * 8.0, 2.0));
        col += vec3(0.028, 0.018, 0.007) * centerGlow * (1.0 + uGlow * 2.0);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const skyDome = new THREE.Mesh(skyGeo, skyMat);
  skyDome.renderOrder = -10;
  scene.add(skyDome);

  // ---------------- 2. 繁星 ----------------
  const starN = 1800;
  const starPos = new Float32Array(starN * 3);
  const starSeed = new Float32Array(starN);
  for (let i = 0; i < starN; i++) {
    const theta = Math.random() * Math.PI * 2;
    const elev = Math.asin(0.08 + Math.random() * 0.9); // 仰角高于地平线
    const r = 470;
    starPos[i * 3] = r * Math.cos(elev) * Math.cos(theta);
    starPos[i * 3 + 1] = r * Math.sin(elev);
    starPos[i * 3 + 2] = r * Math.cos(elev) * Math.sin(theta);
    starSeed[i] = Math.random();
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute("position", new THREE.BufferAttribute(starPos, 3));
  starGeo.setAttribute("aSeed", new THREE.BufferAttribute(starSeed, 1));
  const starMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uTime: { value: 0 } },
    vertexShader: /* glsl */ `
      attribute float aSeed;
      uniform float uTime;
      varying float vAlpha;
      varying float vWarm;
      void main() {
        vWarm = aSeed;
        vAlpha = (0.35 + 0.65 * aSeed) * (0.65 + 0.35 * sin(uTime * (1.2 + aSeed * 2.5) + aSeed * 50.0));
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = 1.2 + aSeed * 2.2;
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vAlpha;
      varying float vWarm;
      void main() {
        float d = length(gl_PointCoord - 0.5);
        float a = smoothstep(0.5, 0.0, d) * vAlpha;
        vec3 col = mix(vec3(0.72, 0.86, 1.0), vec3(1.0, 0.9, 0.72), vWarm);
        gl_FragColor = vec4(col * a, 1.0);
      }
    `,
  });
  scene.add(new THREE.Points(starGeo, starMat));

  // ---------------- 3. 明月与大气月晕 ----------------
  function makeMoonTexture() {
    const size = 256;
    const haloCv = document.createElement("canvas");
    haloCv.width = size; haloCv.height = size;
    const hctx = haloCv.getContext("2d");
    const g = hctx.createRadialGradient(128, 128, 22, 128, 128, 126);
    g.addColorStop(0, "rgba(255,228,172,0.28)");
    g.addColorStop(0.35, "rgba(255,220,160,0.08)");
    g.addColorStop(1, "rgba(255,220,160,0)");
    hctx.fillStyle = g;
    hctx.fillRect(0, 0, size, size);

    // 月牙在独立透明画布上切出，再叠加到月晕上，避免 destination-out 擦掉月晕留下暗洞
    const crescentCv = document.createElement("canvas");
    crescentCv.width = size; crescentCv.height = size;
    const cctx = crescentCv.getContext("2d");
    cctx.fillStyle = "#e6efff";
    cctx.beginPath();
    cctx.arc(128, 128, 38, 0, Math.PI * 2);
    cctx.fill();
    cctx.globalCompositeOperation = "destination-out";
    cctx.beginPath();
    cctx.arc(143, 116, 35, 0, Math.PI * 2);
    cctx.fill();

    hctx.drawImage(crescentCv, 0, 0);
    const tex = new THREE.CanvasTexture(haloCv);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }
  const moonSprite = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: makeMoonTexture(),
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  moonSprite.position.set(-138, 142, -270);
  moonSprite.scale.set(21, 21, 1);
  scene.add(moonSprite);

  // ---------------- 4. 偶发流星 ----------------
  const meteors = [];
  const meteorGroup = new THREE.Group();
  scene.add(meteorGroup);
  function spawnMeteor() {
    const start = new THREE.Vector3(-80 + Math.random() * 260, 145 + Math.random() * 40, -260);
    const dir = new THREE.Vector3(-0.8 - Math.random() * 0.5, -0.42 - Math.random() * 0.2, 0).normalize();
    const len = 34 + Math.random() * 20;
    const pts = new Float32Array([0, 0, 0, -dir.x * len, -dir.y * len, 0]);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pts, 3));
    const mat = new THREE.LineBasicMaterial({
      color: 0xdfeaff,
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const line = new THREE.Line(geo, mat);
    line.position.copy(start);
    meteorGroup.add(line);
    meteors.push({ line, dir, age: 0, life: 1.3, speed: 95 });
  }
  let meteorTimer = 6 + Math.random() * 8;

  // ---------------- 5. 无人机编队（900 架暖金/冰蓝光点，排列成疏朗有留白的几何阵型） ----------------
  const droneGeo = new THREE.BufferGeometry();
  const dPos = new Float32Array(DRONE_COUNT * 3);
  const dHome = new Float32Array(DRONE_COUNT * 3); // 平时阵型位置
  const dTarget = new Float32Array(DRONE_COUNT * 3);
  const dColor = new Float32Array(DRONE_COUNT * 3);
  const dBaseColor = new Float32Array(DRONE_COUNT * 3);
  const dSeed = new Float32Array(DRONE_COUNT);

  const cx = 0;
  const cy = 66;
  const cz = -130;

  // 平时阵型：三层倾斜同心椭圆星环（有留白、有疏密层次，绝不是天顶随机噪点带）
  const ringSpecs = [
    { rx: 78, ry: 20, n: 420, tilt: 0.18 },
    { rx: 64, ry: 16, n: 300, tilt: 0.18 },
    { rx: 50, ry: 12, n: 180, tilt: 0.18 },
  ];
  let dIdx = 0;
  for (const rs of ringSpecs) {
    for (let k = 0; k < rs.n && dIdx < DRONE_COUNT; k++, dIdx++) {
      const a = (k / rs.n) * Math.PI * 2 + (randHash(dIdx) - 0.5) * 0.03;
      const jitterR = (randHash(dIdx + 3000) - 0.5) * 1.6;
      const lx = Math.cos(a) * (rs.rx + jitterR);
      const ly = Math.sin(a) * (rs.ry + jitterR * 0.5);
      dHome[dIdx * 3] = lx;
      dHome[dIdx * 3 + 1] = 96 + ly + lx * rs.tilt;
      dHome[dIdx * 3 + 2] = cz - 18 + (randHash(dIdx + 6000) - 0.5) * 3;
      dPos[dIdx * 3] = dHome[dIdx * 3];
      dPos[dIdx * 3 + 1] = dHome[dIdx * 3 + 1];
      dPos[dIdx * 3 + 2] = dHome[dIdx * 3 + 2];
      dTarget[dIdx * 3] = dHome[dIdx * 3];
      dTarget[dIdx * 3 + 1] = dHome[dIdx * 3 + 1];
      dTarget[dIdx * 3 + 2] = dHome[dIdx * 3 + 2];
      const c = k % 7 < 5 ? [0.42, 0.3, 0.13] : [0.2, 0.3, 0.48];
      dBaseColor[dIdx * 3] = c[0]; dBaseColor[dIdx * 3 + 1] = c[1]; dBaseColor[dIdx * 3 + 2] = c[2];
      dColor[dIdx * 3] = c[0]; dColor[dIdx * 3 + 1] = c[1]; dColor[dIdx * 3 + 2] = c[2];
      dSeed[dIdx] = randHash(dIdx + 9000);
    }
  }

  function randHash(n) {
    const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
    return x - Math.floor(x);
  }
  droneGeo.setAttribute("position", new THREE.BufferAttribute(dPos, 3).setUsage(THREE.DynamicDrawUsage));
  droneGeo.setAttribute("aDroneColor", new THREE.BufferAttribute(dColor, 3));
  droneGeo.setAttribute("aSeed", new THREE.BufferAttribute(dSeed, 1));

  const droneMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uTime: { value: 0 }, uDpr: { value: Math.min(window.devicePixelRatio || 1, 2) }, uPointScale: { value: 1 } },
    vertexShader: /* glsl */ `
      attribute vec3 aDroneColor;
      attribute float aSeed;
      uniform float uTime;
      uniform float uDpr;
      uniform float uPointScale;
      varying vec3 vColor;
      void main() {
        float twinkle = 0.55 + 0.45 * sin(uTime * (1.8 + aSeed * 2.0) + aSeed * 40.0);
        vColor = aDroneColor * twinkle * (uPointScale > 1.8 ? 2.4 : (uPointScale > 1.05 && uPointScale < 1.6 ? 1.8 : (uPointScale >= 1.6 ? 1.1 : 2.0)));
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = (2.0 + aSeed * 1.1) * uPointScale * uDpr * (125.0 / max(-mv.z, 10.0));
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      void main() {
        float d = length(gl_PointCoord - 0.5);
        float a = exp(-d * d * 22.0) * smoothstep(0.5, 0.2, d);
        gl_FragColor = vec4(vColor * a, 1.0);
      }
    `,
  });
  const drones = new THREE.Points(droneGeo, droneMat);
  drones.frustumCulled = false;
  scene.add(drones);

  // 文字采样（无人机用紧凑粗无衬线字体，点数贴合 900 架无人机的容量）
  const droneTextCache = new Map();
  function sampleDroneTextOffsets(text) {
    if (droneTextCache.has(text)) return droneTextCache.get(text);
    const cw = 320, ch = 176;
    const cv = document.createElement("canvas");
    cv.width = cw; cv.height = ch;
    const ctx = cv.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = "900 148px 'Arial Black', 'Impact', Arial, Helvetica, sans-serif";
    ctx.fillText(String(text), cw / 2, ch / 2 + 8);
    const img = ctx.getImageData(0, 0, cw, ch).data;
    let minX = cw, maxX = 0, minY = ch, maxY = 0;
    for (let y = 0; y < ch; y += 2) {
      for (let x = 0; x < cw; x += 2) {
        if (img[(y * cw + x) * 4 + 3] > 140) {
          if (x < minX) minX = x; if (x > maxX) maxX = x;
          if (y < minY) minY = y; if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX <= minX || maxY <= minY) { minX = 110; maxX = 210; minY = 30; maxY = 146; }
    const boxW = maxX - minX, boxH = maxY - minY;
    const raw = [];
    for (let y = minY; y <= maxY; y += 3) {
      for (let x = minX; x <= maxX; x += 3) {
        if (img[(y * cw + x) * 4 + 3] > 130) raw.push([x, y]);
      }
    }
    const cap = 900;
    const out = [];
    const stride = raw.length > cap ? raw.length / cap : 1;
    for (let i = 0; i < raw.length && out.length < cap; i += stride) {
      const [x, y] = raw[Math.floor(i)];
      out.push([(x - minX) / boxW - 0.5, 0.5 - (y - minY) / boxH, boxW / boxH]);
    }
    droneTextCache.set(text, out);
    return out;
  }

  function sampleDroneText(text, worldH) {
    const unit = sampleDroneTextOffsets(String(text));
    const ratio = unit.length ? unit[0][2] : 0.5;
    const worldW = ratio * worldH;
    return unit.map(([ux, uy]) => [textCenter.x + ux * worldW, textCenter.y + uy * worldH, textCenter.z]);
  }

  let droneMode = "ring";
  let ringAngle = 0;
  let droneModeValue = "";
  const textCenter = { x: 6, y: 102, z: -132 };

  function applyDroneFormation() {
    const isHalo = droneMode === "halo";
    droneMat.uniforms.uPointScale.value = isHalo ? 1.45 : (droneMode === "text" ? 1.85 : 1.0);
    for (let i = 0; i < DRONE_COUNT; i++) {
      if (isHalo) {
        dColor[i * 3] = 1.25; dColor[i * 3 + 1] = 0.86; dColor[i * 3 + 2] = 0.32;
      } else if (droneMode === "text") {
        const warm = i % 5 !== 0;
        dColor[i * 3] = warm ? 1.35 : 0.68; dColor[i * 3 + 1] = warm ? 0.92 : 0.95; dColor[i * 3 + 2] = warm ? 0.36 : 1.35;
      } else {
        dColor[i * 3] = dBaseColor[i * 3]; dColor[i * 3 + 1] = dBaseColor[i * 3 + 1]; dColor[i * 3 + 2] = dBaseColor[i * 3 + 2];
      }
    }
    droneGeo.attributes.aDroneColor.needsUpdate = true;

    if (droneMode === "ring") {
      for (let i = 0; i < DRONE_COUNT; i++) {
        dTarget[i * 3] = dHome[i * 3];
        dTarget[i * 3 + 1] = dHome[i * 3 + 1];
        dTarget[i * 3 + 2] = dHome[i * 3 + 2];
      }
    } else if (isHalo) {
      // 无人机金色光环环绕高空年份文字烟花（环绕中心随视口类型对齐 celebrateTextFirework 的位置）
      const portrait = window.innerHeight > window.innerWidth;
      const hcx = portrait ? 22 : 50;
      const hcy = portrait ? 128 : 110;
      const rx = portrait ? 41 : 66;
      const ry = portrait ? 16 : 24;
      const ringZ = (portrait ? -112 : -104) - 7;
      for (let i = 0; i < DRONE_COUNT; i++) {
        const a = (i / DRONE_COUNT) * Math.PI * 2;
        const jitter = (dSeed[i] - 0.5) * 0.5;
        dTarget[i * 3] = hcx + Math.cos(a) * (rx + jitter);
        dTarget[i * 3 + 1] = hcy + Math.sin(a) * (ry + jitter * 0.45);
        dTarget[i * 3 + 2] = ringZ + (dSeed[i] - 0.5) * 1.2;
      }
    } else if (droneMode === "text") {
      const pts = sampleDroneText(droneModeValue, droneModeValue.length > 3 ? 36 : 40);
      for (let i = 0; i < DRONE_COUNT; i++) {
        if (i < pts.length) {
          dTarget[i * 3] = pts[i][0];
          dTarget[i * 3 + 1] = pts[i][1];
          dTarget[i * 3 + 2] = pts[i][2];
        } else {
          // 剩余无人机紧贴文字外围细环（圆心与文字中心完全一致，且高度上限不超过文字顶部）
          const a = ((i - pts.length) / Math.max(1, DRONE_COUNT - pts.length)) * Math.PI * 2 + ringAngle * 0.4;
          dTarget[i * 3] = textCenter.x + Math.cos(a) * (droneModeValue.length > 3 ? 32 : 16);
          dTarget[i * 3 + 1] = textCenter.y + Math.sin(a) * 25;
          dTarget[i * 3 + 2] = textCenter.z - 1.5;
        }
      }
    }
  }

  applyDroneFormation();

  return {
    prewarmDroneDigits() {
      for (let n = 10; n >= 1; n--) sampleDroneTextOffsets(String(n));
    },
    setDroneRing() {
      droneMode = "ring";
      applyDroneFormation();
    },
    setDroneHalo() {
      droneMode = "halo";
      applyDroneFormation();
    },
    setDroneText(text, center = null) {
      if (center) {
        textCenter.x = center.x;
        textCenter.y = center.y;
        textCenter.z = center.z;
      }
      droneMode = "text";
      droneModeValue = String(text);
      applyDroneFormation();
    },
    get droneModeValue() {
      return droneMode === "ring" ? null : droneModeValue;
    },
    update(dt, t, glow = 0) {
      skyMat.uniforms.uGlow.value = glow;
      starMat.uniforms.uTime.value = t;
      droneMat.uniforms.uTime.value = t;

      // 流星
      meteorTimer -= dt;
      if (meteorTimer <= 0) {
        spawnMeteor();
        meteorTimer = 14 + Math.random() * 16;
      }
      for (let i = meteors.length - 1; i >= 0; i--) {
        const m = meteors[i];
        m.age += dt;
        m.line.position.addScaledVector(m.dir, m.speed * dt);
        m.line.material.opacity = Math.sin(Math.min(1, m.age / m.life) * Math.PI) * 0.75;
        if (m.age >= m.life) {
          meteorGroup.remove(m.line);
          m.line.geometry.dispose();
          m.line.material.dispose();
          meteors.splice(i, 1);
        }
      }

      ringAngle += dt * 0.16;
      if (droneMode === "ring") {
        // 星环整体极缓呼吸（去掉 ((t*0.35)%4) 的 11.4 秒瞬移跳变）
        const driftX = Math.sin(t * 0.08) * 3.5;
        for (let i = 0; i < DRONE_COUNT; i++) {
          dTarget[i * 3] = dHome[i * 3] + driftX + Math.sin(t * 0.25 + dSeed[i] * 6.28) * 0.6;
          dTarget[i * 3 + 1] = dHome[i * 3 + 1] + Math.sin(t * 0.4 + i * 0.03) * 0.45;
          dTarget[i * 3 + 2] = dHome[i * 3 + 2];
        }
      } else if (droneMode === "text") {
        // 文字模式外圈小星环围绕文字中心缓慢旋转（圆心与文字一致，不再偏低 24m）
        const isLong = droneModeValue.length > 3;
        const ptsLen = sampleDroneText(droneModeValue, isLong ? 36 : 40).length;
        for (let i = ptsLen; i < DRONE_COUNT; i++) {
          const a = ((i - ptsLen) / Math.max(1, DRONE_COUNT - ptsLen)) * Math.PI * 2 + ringAngle * 0.4;
          dTarget[i * 3] = textCenter.x + Math.cos(a) * (isLong ? 32 : 16);
          dTarget[i * 3 + 1] = textCenter.y + Math.sin(a) * 25 + Math.sin(t * 1.4 + i) * 0.15;
        }
      }

      const nowMs = performance.now();
      if (!this._lastWallMs) this._lastWallMs = nowMs;
      const wDt = Math.min(1.0, Math.max(0.001, (nowMs - this._lastWallMs) / 1000));
      this._lastWallMs = nowMs;
      const lerpK = 1 - Math.exp(-wDt * 2.7);
      for (let i = 0; i < DRONE_COUNT; i++) {
        dPos[i * 3] += (dTarget[i * 3] - dPos[i * 3]) * lerpK;
        dPos[i * 3 + 1] += (dTarget[i * 3 + 1] - dPos[i * 3 + 1]) * lerpK;
        dPos[i * 3 + 2] += (dTarget[i * 3 + 2] - dPos[i * 3 + 2]) * lerpK;
      }
      droneGeo.attributes.position.needsUpdate = true;
    },
  };
}
