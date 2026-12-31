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
        // 电影概念片黑金夜空：高空深墨近黑留白，地平低处一线暖金城市光晕（消除楼间紫灰亮剪纸感）
        vec3 horizon = vec3(0.026, 0.016, 0.012);
        vec3 midSky = vec3(0.0055, 0.010, 0.026);
        vec3 zenith = vec3(0.0012, 0.0025, 0.007);
        vec3 col = mix(horizon, midSky, smoothstep(0.0, 0.15, h));
        col = mix(col, zenith, smoothstep(0.13, 0.58, h));
        // 紧贴天际线的暖金大气辉光，向上迅速衰减
        float centerGlow = exp(-pow(dir.x * 1.9, 2.0)) * exp(-pow((h - 0.035) * 11.0, 2.0));
        col += vec3(0.075, 0.038, 0.011) * centerGlow * (1.0 + uGlow * 2.0);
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
    cctx.fillStyle = "#fff3d6";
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
  moonSprite.position.set(-96, 112, -260);
  moonSprite.scale.set(26, 26, 1);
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

  // ---------------- 5. 无人机编队（900 架暖金/冰蓝光点） ----------------
  const droneGeo = new THREE.BufferGeometry();
  const dPos = new Float32Array(DRONE_COUNT * 3);
  const dHome = new Float32Array(DRONE_COUNT * 3); // 初始星环位置
  const dTarget = new Float32Array(DRONE_COUNT * 3);
  const dColor = new Float32Array(DRONE_COUNT * 3);
  const dBaseColor = new Float32Array(DRONE_COUNT * 3);
  const dSeed = new Float32Array(DRONE_COUNT);

  const cx = 0; // 编队中心对准视野正中
  const cy = 66;
  const cz = -92;

  for (let i = 0; i < DRONE_COUNT; i++) {
    const u = Math.random();
    const spread = (Math.random() + Math.random() + Math.random() - 1.5) * 7.5; // 高斯式厚薄分布，不排成整齐虚线
    const bx = cx - 88 + u * 176;
    const by = cy + 44 + Math.sin(u * Math.PI) * 8 + spread;
    dHome[i * 3] = bx;
    dHome[i * 3 + 1] = by;
    dHome[i * 3 + 2] = cz - 8 + (Math.random() - 0.5) * 10;
    dPos[i * 3] = dHome[i * 3];
    dPos[i * 3 + 1] = dHome[i * 3 + 1] - 55 - Math.random() * 20;
    dPos[i * 3 + 2] = dHome[i * 3 + 2];
    dTarget[i * 3] = dHome[i * 3];
    dTarget[i * 3 + 1] = dHome[i * 3 + 1];
    dTarget[i * 3 + 2] = dHome[i * 3 + 2];
    const c = Math.random() < 0.72 ? [0.82, 0.58, 0.24] : [0.34, 0.52, 0.78];
    dBaseColor[i * 3] = c[0]; dBaseColor[i * 3 + 1] = c[1]; dBaseColor[i * 3 + 2] = c[2];
    dColor[i * 3] = c[0]; dColor[i * 3 + 1] = c[1]; dColor[i * 3 + 2] = c[2];
    dSeed[i] = Math.random();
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
        vColor = aDroneColor * twinkle;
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

  // 文字采样（无人机用较粗字体与较少采样点）
  const droneTextCache = new Map();
  function sampleDroneText(text, worldW) {
    const key = `${text}|${worldW}`;
    if (droneTextCache.has(key)) return droneTextCache.get(key);
    const cw = 640;
    const ch = 220;
    const cv = document.createElement("canvas");
    cv.width = cw;
    cv.height = ch;
    const ctx = cv.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = text.length > 3 ? "700 168px Georgia, serif" : "700 196px Georgia, serif";
    ctx.fillText(String(text), cw / 2, ch / 2 + 8);
    const img = ctx.getImageData(0, 0, cw, ch).data;
    const raw = [];
    const step = String(text).length > 2 ? 3 : 4;
    for (let y = 0; y < ch; y += step) {
      for (let x = 0; x < cw; x += step) {
        if (img[(y * cw + x) * 4 + 3] > 140) raw.push([x, y]);
      }
    }
    const pts = raw.slice(0, 740);
    const worldH = (ch / cw) * worldW;
    const out = pts.map(([x, y]) => [cx + (x / cw - 0.5) * worldW, cy + 22 + (0.5 - y / ch) * worldH, cz]);
    droneTextCache.set(key, out);
    return out;
  }

  let droneMode = "ring";
  let ringAngle = 0;
  let droneModeValue = "";

  function applyDroneFormation() {
    const isHalo = droneMode === "halo";
    droneMat.uniforms.uPointScale.value = isHalo ? 1.65 : 1.0;
    for (let i = 0; i < DRONE_COUNT; i++) {
      if (isHalo) {
        dColor[i * 3] = 1.55; dColor[i * 3 + 1] = 1.08; dColor[i * 3 + 2] = 0.38;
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
      // 单层主金环 + 外层散落星尘，环绕高空年份文字烟花
      const portrait = window.innerHeight > window.innerWidth;
      const hcy = portrait ? 99 : 88;
      const rx = portrait ? 64 : 56;
      const ry = portrait ? 27 : 25;
      for (let i = 0; i < DRONE_COUNT; i++) {
        const a = (i / DRONE_COUNT) * Math.PI * 2;
        const jitter = (dSeed[i] - 0.5) * 0.7;
        dTarget[i * 3] = cx + Math.cos(a) * (rx + jitter);
        dTarget[i * 3 + 1] = hcy + Math.sin(a) * (ry + jitter * 0.45);
        dTarget[i * 3 + 2] = -102 + (dSeed[i] - 0.5) * 1.2;
      }
    } else if (droneMode === "text") {
      const pts = sampleDroneText(droneModeValue, droneModeValue.length > 3 ? 56 : 32);
      for (let i = 0; i < DRONE_COUNT; i++) {
        if (i < pts.length) {
          dTarget[i * 3] = pts[i][0];
          dTarget[i * 3 + 1] = pts[i][1];
          dTarget[i * 3 + 2] = pts[i][2];
        } else {
          const a = ((i - pts.length) / (DRONE_COUNT - pts.length)) * Math.PI * 2 + ringAngle * 0.4;
          dTarget[i * 3] = cx + Math.cos(a) * 44;
          dTarget[i * 3 + 1] = cy - 2 + Math.sin(a) * 22;
          dTarget[i * 3 + 2] = cz - 4;
        }
      }
    }
  }

  applyDroneFormation();

  return {
    setDroneRing() {
      droneMode = "ring";
      applyDroneFormation();
    },
    setDroneHalo() {
      droneMode = "halo";
      applyDroneFormation();
    },
    setDroneText(text) {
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
        // 远景银河星尘带：柔和厚薄、缓慢漂移呼吸，不形成规整虚线
        for (let i = 0; i < DRONE_COUNT; i++) {
          const bx = dHome[i * 3] + Math.sin(t * 0.12 + dSeed[i] * 6.28) * 3.5 + ((t * 0.35) % 4);
          dTarget[i * 3] = bx;
          dTarget[i * 3 + 1] = dHome[i * 3 + 1] + Math.sin(bx * 0.045 - t * 0.35) * 3.2 + Math.sin(t * 0.5 + dSeed[i] * 20) * 0.8;
          dTarget[i * 3 + 2] = dHome[i * 3 + 2];
        }
      } else if (droneMode === "text") {
        // 文字模式外圈星环轻微呼吸，文字内部保持稳定
        const ptsLen = sampleDroneText(droneModeValue, droneModeValue.length > 3 ? 56 : 32).length;
        for (let i = ptsLen; i < DRONE_COUNT; i++) {
          const a = ((i - ptsLen) / (DRONE_COUNT - ptsLen)) * Math.PI * 2 + ringAngle * 0.4;
          dTarget[i * 3] = cx + Math.cos(a) * 44;
          dTarget[i * 3 + 1] = cy - 2 + Math.sin(a) * 22 + Math.sin(t * 1.4 + i) * 0.25;
        }
      }

      const lerpK = 1 - Math.exp(-dt * 2.7);
      for (let i = 0; i < DRONE_COUNT; i++) {
        dPos[i * 3] += (dTarget[i * 3] - dPos[i * 3]) * lerpK;
        dPos[i * 3 + 1] += (dTarget[i * 3 + 1] - dPos[i * 3 + 1]) * lerpK;
        dPos[i * 3 + 2] += (dTarget[i * 3 + 2] - dPos[i * 3 + 2]) * lerpK;
      }
      droneGeo.attributes.position.needsUpdate = true;
    },
  };
}
