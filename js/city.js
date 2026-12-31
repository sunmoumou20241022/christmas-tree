import * as THREE from "three";

/**
 * 江畔都市模块（商业级重构版）：
 *  - 城市总规：内凹海湾曲线岸线 + 三峰簇群 CBD（地标核心、双子副峰、外围梯度衰减）+ 街块共享裙房界面与街道峡谷
 *  - 5 类建筑原型（切角玻璃幕墙、退台 Art Deco、错位堆叠、双子连体、滨水裙房），全部 InstancedMesh 实例化
 *  - 立面材质基于 MeshStandardMaterial + onBeforeCompile：吃 PMREM 城市夜景环境反射、月光、统一雾效与色调映射；
 *    注入带 fwidth 抗锯齿与距离 LOD 的 1.5m×4.1m 幕墙单元、楼层成片亮灭逻辑、2.5D 室内视差纵深与金属竖梃分格
 *  - 地标主塔：圆角方截面扭转收分超高层 + 双层退台内透塔冠 + 尖针 + 媒体立面 LED（倒数时大屏亮巨字，绝不熄屏）
 *  - 跨江斜拉桥：连接远岸与右侧江心岛的跨海汊通道，两端落在真实陆地并延伸引桥；纵桥向 A 字浅色混凝土塔身（不重叠）、
 *    钢灰色细拉索（非发光金蛛网）、桥底暖色洗水灯带、桥面长曝光细车流与入水桥墩
 */

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 远岸海湾曲线（江水沿 X 流动，水在 z > zShore(x) 一侧）
export function shoreZ(x) {
  return -122 + 13 * Math.sin((x - 20) / 115) + 6.5 * Math.cos(x / 48);
}

// 右侧江心岛（承接跨江大桥另一端与滨水低层建筑群），椭圆缓坡陆地
const ISLAND = { cx: 178, cz: -30, rx: 72, rz: 46 };
export function isOnIsland(x, z, margin = 0) {
  const dx = (x - ISLAND.cx) / (ISLAND.rx - margin);
  const dz = (z - ISLAND.cz) / (ISLAND.rz - margin);
  return dx * dx + dz * dz < 1;
}

/* ============================================================================
 * 幕墙 PBR 材质（MeshStandardMaterial + 注入幕墙单元、室内视差、楼层亮灯逻辑）
 * geometry 的 uv 直接记录「局部真实米数」：u=沿立面米数，v=离地面/构件底米数
 * instance 属性：aBldg = (建筑种子, 业态类型 0办公/1酒店/2裙房, 亮灯倍率, 屋顶标识用不到)
 * ========================================================================== */
function createFacadeMaterial(sharedUniforms, { envMapIntensity = 1.0 } = {}) {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.85,
    metalness: 0.05,
    envMapIntensity,
  });

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = sharedUniforms.uTime;
    shader.uniforms.uPulse = sharedUniforms.uPulse;
    shader.uniforms.uSkyFlash = sharedUniforms.uSkyFlash;
    shader.uniforms.uShowEnergy = sharedUniforms.uShowEnergy;
    shader.uniforms.uShowBeat = sharedUniforms.uShowBeat;
    shader.uniforms.uShowStep = sharedUniforms.uShowStep;
    shader.uniforms.uShowMidnight = sharedUniforms.uShowMidnight;

    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
        attribute vec4 aBldg;
        varying vec2 vMeters;
        varying vec4 vBldg;
        varying vec3 vLocalNormal;
        varying vec3 vViewLocal;
        varying float vWorldHeight;
        varying float vBldgCenterX;`
      )
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        vMeters = uv;
        vBldg = aBldg;
        vLocalNormal = normal;
        vec4 originWorld = modelMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        vec3 viewW = cameraPosition - originWorld.xyz;
        // 将观察方向变换到实例局部空间（考虑旋转与缩放），供室内视差求交使用
        #ifdef USE_INSTANCING
          mat3 im3 = mat3(instanceMatrix);
        #else
          mat3 im3 = mat3(1.0);
        #endif
        vec3 iscale = vec3(max(length(im3[0]), 1e-4), max(length(im3[1]), 1e-4), max(length(im3[2]), 1e-4));
        vec3 vx = im3[0] / (iscale.x * iscale.x);
        vec3 vy = im3[1] / (iscale.y * iscale.y);
        vec3 vz = im3[2] / (iscale.z * iscale.z);
        vViewLocal = vec3(dot(viewW, vx), dot(viewW, vy), dot(viewW, vz));
        #ifdef USE_INSTANCING
          vWorldHeight = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).y;
          vBldgCenterX = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).x;
        #else
          vWorldHeight = (modelMatrix * vec4(transformed, 1.0)).y;
          vBldgCenterX = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).x;
        #endif`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        uniform float uTime;
        uniform float uPulse;
        uniform float uSkyFlash;
        uniform float uShowEnergy;
        uniform float uShowBeat;
        uniform float uShowStep;
        uniform float uShowMidnight;
        varying float vBldgCenterX;
        varying vec2 vMeters;
        varying vec4 vBldg;
        varying vec3 vLocalNormal;
        varying vec3 vViewLocal;
        varying float vWorldHeight;

        float fHash21(vec2 p) {
          p = fract(p * vec2(127.1, 311.7));
          p += dot(p, p + 34.23);
          return fract(p.x * p.y);
        }
        float aaStep(float e, float x, float fw) {
          return smoothstep(e - fw * 0.6, e + fw * 0.6, x);
        }`
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        float isWall = 1.0 - smoothstep(0.35, 0.55, abs(vLocalNormal.y));
        float along = abs(vLocalNormal.x) > 0.5 ? vMeters.x : vMeters.x; // vMeters.x 已在几何里按立面周长/面宽展开
        // 对称开间：以构件中心为基准排布 1.52m 单元，mullion 落在沿面坐标的 colW 整数倍上
        float colW = 1.52;
        float rowH = 4.12;
        float fwX = max(fwidth(vMeters.x), 0.001);
        float distFade = smoothstep(520.0, 1150.0, length(vViewLocal)); // 远景抗摩尔纹 LOD

        float uCell = vMeters.x / colW;
        float bayDist = abs(fract(uCell + 0.5) - 0.5); // 0 在竖梃中心，0.5 在玻璃中心
        float bay = bayDist;
        float fl = fract(vMeters.y / rowH);
        float colId = floor(uCell + 0.5);
        float rowId = floor(vMeters.y / rowH);
        float seed = vBldg.x;
        float bType = vBldg.y; // 0 办公, 1 酒店公寓, 2 商业裙房

        // 玻璃幕墙占开间 ~88%（竖梃 0.18m），层高内玻璃占 ~80%（楼板层间铝板 0.8m），无十字窗棂
        float mx = bay * colW; // 距最近竖梃中心的米数（0~0.76）
        float glassY = smoothstep(0.13, 0.17, fl) * (1.0 - smoothstep(0.83, 0.87, fl));
        float glassX = smoothstep(0.035, 0.06, mx);
        float glass = glassX * glassY;

        // 抗锯齿软混合：当窗格小于像素时玻璃占比收敛到均值 0.65
        float pxBay = fwX / colW;
        glass = mix(glass, 0.68, clamp(pxBay * 1.8, 0.0, 0.85));

        // 楼层级亮灯成组（写字楼同层成片亮、部分楼层全灭；酒店楼层内零散）
        float floorH = fHash21(vec2(rowId, floor(seed * 997.0)));
        float floorOccupied = step(0.24, floorH); // 24% 楼层整层暗
        float floorDensityOffice = floorOccupied * (0.2 + 0.34 * fHash21(vec2(rowId * 1.7, seed * 31.0)));
        float floorDensityHotel = 0.1 + 0.16 * floorH;
        float density = mix(floorDensityOffice, floorDensityHotel, step(0.5, bType) * (1.0 - step(1.5, bType)));
        if (bType > 1.5) density = 0.92;

        // 室内 2.5D 视差：用局部观察方向在窗洞内偏移采样点，制造房间深度与室内分隔墙滑动
        // 室内纵深视差：视线的切向分量在侧立面与正立面都成立（按面法线取切向分量）
        float isSide = step(0.5, abs(vLocalNormal.x));
        float viewTangent = mix(vViewLocal.x, vViewLocal.z, isSide);
        float viewNormal = mix(abs(vViewLocal.z), abs(vViewLocal.x), isSide);
        float vSlope = viewTangent / max(viewNormal, 0.35);
        // 视差偏移必须远小于一个开间（否则掠射侧立面整面墙采样同一房间而变成大块奶油亮板）
        float depthMeters = 1.2 + 1.8 * fHash21(vec2(colId + seed * 17.0, rowId));
        float parallaxShift = clamp(vSlope * depthMeters * 0.035, -0.38, 0.38);
        float rColId = floor(uCell + 0.5 + parallaxShift);
        float rBay = fract(uCell + 0.5 + parallaxShift);

        float hRoom = fHash21(vec2(rColId, rowId) + seed * 113.0);
        float lit = step(1.0 - density, hRoom);
        // 房间纵深遮蔽：远离视线一侧墙略暗、顶板反射柔光、室内隔断暗条
        float roomShade = (0.72 + 0.28 * rBay) * (0.84 + 0.16 * sin(fl * 3.14159));

        // 色温：办公 3600K 暖白、酒店 2900K 琥珀暖、裙房 2700K 暖金（线性空间近似）
        vec3 officeC = vec3(1.0, 0.83, 0.62);
        vec3 hotelC = vec3(1.0, 0.68, 0.36);
        vec3 retailC = vec3(1.0, 0.72, 0.38);
        vec3 warmC = bType > 1.5 ? retailC : mix(officeC, hotelC, step(0.5, bType));
        // 少量楼层的冷暖微差（不做随机霓虹粉/青像素）
        if (fHash21(vec2(floor(rowId * 0.5), seed * 71.0)) > 0.88) warmC = vec3(0.86, 0.92, 1.0);

        float bScale = vBldg.z;
        float winIntensity = (0.095 + 0.19 * hRoom) * roomShade * bScale * (bType > 1.5 ? 1.85 : 1.0);
        // 极少量精品高亮窗进入软膝 Bloom 边缘，绝不整片糊白
        float sparkle = step(0.972, fHash21(vec2(colId * 3.3, rowId * 2.1) + seed * 5.0)) * 0.28;

        // 玻璃底色与金属层间板/竖梃颜色（线性的深冷灰蓝玻璃，配合 IBL 反射产生体积）
        vec3 glassAlbedo = vec3(0.013, 0.022, 0.042);
        vec3 spandrelAlbedo = vec3(0.013, 0.018, 0.028);
        vec3 mullionAlbedo = vec3(0.032, 0.038, 0.05);
        vec3 baseWall = mix(spandrelAlbedo, glassAlbedo, glass);
        float mullion = 1.0 - glassX;
        baseWall = mix(baseWall, mullionAlbedo, mullion * 0.7);

        // 室内光作为自发光透出（受玻璃菲涅尔与室内折射衰减，不靠墙面漆）
        vec3 interiorEmissive = warmC * (lit * winIntensity + sparkle * bScale) * glass * roomShade;
        // 裙房橱窗：整跨连续明亮橱窗 + 竖向店招柱间节奏
        if (bType > 1.5) {
          float shopSpan = fract(vMeters.x / 7.6);
          float pier = smoothstep(0.88, 0.95, shopSpan);
          interiorEmissive *= (1.0 - pier * 0.85);
          // 底层骑楼暖色灯槽
          float eave = exp(-pow((fl - 0.9) / 0.035, 2.0));
          interiorEmissive += vec3(1.0, 0.66, 0.3) * eave * 0.45;
        }

        // 屋顶 / 地面面：石材深灰金属屋顶，不是纯黑
        vec3 roofAlbedo = vec3(0.045, 0.052, 0.066);
        diffuseColor.rgb = mix(roofAlbedo, baseWall, isWall);
        vec3 facadeEmissive = mix(vec3(0.0), interiorEmissive, isWall);

        // 距离 LOD：远景窗户平滑收敛到整层平均辉度，消除闪烁
        float avgFloorLum = density * 0.16 * bScale * (bType > 1.5 ? 1.8 : 1.0);
        facadeEmissive = mix(facadeEmissive, warmC * avgFloorLum * glass * 0.85, distFade * 0.6);

        // 烟花绽放时玻璃幕墙反射天空闪光（让全城玻璃同步回应烟花）
        facadeEmissive += vec3(0.45, 0.36, 0.22) * uSkyFlash * 0.16 * glass * isWall;

        // 全城灯光秀（倒数与零点）：横向彩虹金光波浪 + 跳字瞬间自下而上的光柱冲刷 + 随秒数递进升温
        if (uShowEnergy > 0.002) {
          float waveX = fract(uTime * 0.32) * 620.0 - 310.0;
          float band = exp(-pow((vBldgCenterX - waveX) / 34.0, 2.0));
          float waveX2 = fract(uTime * 0.32 + 0.5) * 620.0 - 310.0;
          float band2 = exp(-pow((vBldgCenterX - waveX2) / 26.0, 2.0));
          float beatFlash = exp(-uShowBeat * 5.5);
          // 楼体自下而上的上升光潮（每层错开，像 LED 像素柱往上点亮）
          float rise = fract(vWorldHeight / 96.0 - uShowBeat * 0.95);
          float riseBand = exp(-pow((rise - 0.5) / 0.11, 2.0));
          float warmProgress = (10.0 - uShowStep) / 10.0; // 0 -> 1 越接近零点越亮
          vec3 goldWash = vec3(1.0, 0.66, 0.22);
          vec3 redWash = vec3(1.0, 0.2, 0.08);
          vec3 showWash = mix(goldWash, redWash, clamp(band2 * 1.25, 0.0, 1.0) * 0.75);

          float amp = min(1.35, uShowEnergy) * (0.5 + warmProgress * 0.45 + uShowMidnight * 0.3);
          // 保留暗玻璃体积：只让移动波浪带掠过窗户，不对整栋楼做均匀提亮
          facadeEmissive *= (1.0 + beatFlash * 0.1 + warmProgress * 0.03);
          facadeEmissive += (showWash * (band * 0.32 + riseBand * beatFlash * 0.3 + band2 * 0.2) * glass) * amp;
          facadeEmissive += showWash * (band * 0.006 + beatFlash * 0.003 * glass) * amp * isWall;
        }`
      )
      .replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>
        roughnessFactor = mix(0.92, mix(0.88, 0.42, glass), isWall);`
      )
      .replace(
        "#include <metalnessmap_fragment>",
        `#include <metalnessmap_fragment>
        metalnessFactor = mix(0.02, mix(0.02, 0.16, glass), isWall);`
      )
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
        totalEmissiveRadiance += facadeEmissive;`
      );
  };
  return mat;
}

/* ============================================================================
 * 几何工具：给几何体写入「立面展开米数 UV」与合并
 * ========================================================================== */
function setBoxFacadeUVs(geo, width, height, depth, offsetY = 0) {
  const pos = geo.attributes.position;
  const nor = geo.attributes.normal;
  const uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    const nx = Math.abs(nor.getX(i)), ny = Math.abs(nor.getY(i));
    const x = pos.getX(i), y = pos.getY(i) + offsetY, z = pos.getZ(i);
    if (ny > 0.5) {
      uv.setXY(i, x, z);
    } else if (nx > 0.5) {
      // 侧面沿 Z 展开，面宽 depth 对称分布：以 ±depth/2 为中心
      uv.setXY(i, (z >= 0 ? depth * 0.5 - z : -depth * 0.5 - z) * -1 + (z >= 0 ? depth : -depth) * 0 + (z - (z >= 0 ? 0 : 0)), y);
      // 直接使立面局部沿面内米数居中，窗格按模数对齐即可：
      uv.setXY(i, z, y);
    } else {
      uv.setXY(i, x, y);
    }
  }
  uv.needsUpdate = true;
  return geo;
}

function makeBox(w, h, d, yBase = 0, xOff = 0, zOff = 0, rotY = 0) {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(0, h / 2, 0);
  if (rotY) g.rotateY(rotY);
  g.translate(xOff, yBase, zOff);
  setBoxFacadeUVs(g, w, h, d);
  // 平移后重新计算立面 UV 的局部高度（扣除 yBase 以构件自身底为起始，裙房则从地面起算）
  const pos = g.attributes.position, nor = g.attributes.normal, uv = g.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    if (Math.abs(nor.getY(i)) < 0.5) {
      uv.setY(i, pos.getY(i));
      const localU = Math.abs(nor.getX(i)) > 0.5 ? pos.getZ(i) - zOff : pos.getX(i) - xOff;
      uv.setX(i, localU);
    }
  }
  return g;
}

// 合并多个非索引 BufferGeometry（position/normal/uv）
function mergeGeometries(geos) {
  let total = 0;
  const nonIdx = geos.map((g) => {
    const ng = g.index ? g.toNonIndexed() : g;
    if (ng !== g) g.dispose();
    total += ng.attributes.position.count;
    return ng;
  });
  const pos = new Float32Array(total * 3);
  const nor = new Float32Array(total * 3);
  const uv = new Float32Array(total * 2);
  let o = 0;
  for (const g of nonIdx) {
    const n = g.attributes.position.count;
    pos.set(g.attributes.position.array, o * 3);
    nor.set(g.attributes.normal.array, o * 3);
    if (g.attributes.uv) uv.set(g.attributes.uv.array, o * 2);
    o += n;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  out.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
  out.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  out.computeBoundingSphere();
  return out;
}

// 圆角矩形截面（superellipse）扭转收分塔身：周长弧长作 u，高度作 v，确保曲面幕墙开间连续均匀
function makeTwistedSuperellipseTower(wBottom, wTop, height, radialSegs = 64, heightSegs = 32, twistDeg = 14, pExp = 3.4, yUvOffset = 0) {
  const positions = [];
  const uvs = [];
  const indices = [];
  const perimeter = [];
  // 单位宽（w=1，全宽）超椭圆的精确弧长表，再乘以对应高度处的实际宽度 w 得到真实米数 u
  let arc = 0;
  let prevX = null, prevZ = null;
  for (let i = 0; i <= radialSegs; i++) {
    const a = (i / radialSegs) * Math.PI * 2;
    const ca = Math.cos(a), sa = Math.sin(a);
    const sx = Math.sign(ca) * Math.pow(Math.abs(ca), 2 / pExp) * 0.5;
    const sz = Math.sign(sa) * Math.pow(Math.abs(sa), 2 / pExp) * 0.5;
    if (prevX !== null) arc += Math.hypot(sx - prevX, sz - prevZ);
    perimeter.push(arc);
    prevX = sx; prevZ = sz;
  }

  for (let j = 0; j <= heightSegs; j++) {
    const t = j / heightSegs;
    const w = THREE.MathUtils.lerp(wBottom, wTop, t);
    const twist = THREE.MathUtils.degToRad(twistDeg * t);
    const ct = Math.cos(twist), st = Math.sin(twist);
    for (let i = 0; i <= radialSegs; i++) {
      const a = (i / radialSegs) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      const sx = Math.sign(ca) * Math.pow(Math.abs(ca), 2 / pExp) * (w * 0.5);
      const sz = Math.sign(sa) * Math.pow(Math.abs(sa), 2 / pExp) * (w * 0.5);
      const rx = sx * ct - sz * st;
      const rz = sx * st + sz * ct;
      positions.push(rx, t * height, rz);
      // 顶点高度从 y=0 开始；塔身整体抬高 BODY_BASE 后，窗格楼层底界与基座对齐（基座顶 13.6 / 4.12 = 3.3）
      uvs.push(perimeter[i] * w, t * height + yUvOffset);
    }
  }
  for (let j = 0; j < heightSegs; j++) {
    for (let i = 0; i < radialSegs; i++) {
      const a = j * (radialSegs + 1) + i;
      const b = a + radialSegs + 1;
      indices.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  // 修正侧边索引顺序确保法线朝外
  const nor = geo.attributes.normal;
  if (nor.getX(0) * positions[0] + nor.getZ(0) * positions[2] < 0) {
    const idx = geo.index.array;
    for (let i = 0; i < idx.length; i += 3) { const tmp = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = tmp; }
    geo.index.needsUpdate = true;
    geo.computeVertexNormals();
  }
  return geo;
}

/* ============================================================================
 * 5 类建筑原型几何（基准尺寸约 24~30m 宽，非均匀实例缩放范围控制在 0.72~1.35）
 * ========================================================================== */
function buildArchetypes() {
  // A. 切角玻璃幕墙超高层：切角八角平面（旋转盒子 45° 组合代价高，直接构造切角棱柱）
  function chamferPrism(w, d, cut, h) {
    const hw = w / 2, hd = d / 2;
    const pts = [
      [-hw + cut, -hd], [hw - cut, -hd], [hw, -hd + cut], [hw, hd - cut],
      [hw - cut, hd], [-hw + cut, hd], [-hw, hd - cut], [-hw, -hd + cut],
    ];
    const pos = [], uvs = [], idx = [];
    let arc = 0;
    for (let i = 0; i < pts.length; i++) {
      const p0 = pts[i], p1 = pts[(i + 1) % pts.length];
      const len = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
      const base = pos.length / 3;
      // 每个面独立 4 顶点，u 从面局部坐标展开保证角部不开半窗：直接用全局弧长即可
      pos.push(p0[0], 0, p0[1], p1[0], 0, p1[1], p1[0], h, p1[1], p0[0], h, p0[1]);
      uvs.push(arc, 0, arc + len, 0, arc + len, h, arc, h);
      idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
      arc += len;
    }
    // 顶盖
    const topCenter = pos.length / 3;
    pos.push(0, h, 0); uvs.push(0, 0);
    for (let i = 0; i < pts.length; i++) { pos.push(pts[i][0], h, pts[i][1]); uvs.push(pts[i][0], pts[i][1]); }
    for (let i = 0; i < pts.length; i++) idx.push(topCenter, topCenter + 1 + ((i + 1) % pts.length), topCenter + 1 + i);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  }

  const A = mergeGeometries([
    chamferPrism(26, 24, 4.2, 68),
    chamferPrism(21, 19, 3.4, 8).translate(0, 68, 0), // 顶部退台机房层（也走幕墙或暗色顶）
  ]);
  // 屋顶盖默认材质即走屋顶逻辑，塔冠亮带由冠层材质单独加

  // B. 退台 Art Deco 摩天楼：四级收分 1 : 0.82 : 0.64 : 0.46
  const B = mergeGeometries([
    makeBox(28, 36, 24, 0),
    makeBox(23, 16, 19.5, 36),
    makeBox(18, 12, 15.5, 52),
    makeBox(13, 9, 11.5, 64),
    makeBox(7.5, 5, 7, 73),
  ]);

  // C. 错位堆叠体块塔（雕塑感现代高层，体块交接处带通高避难层凹槽）
  const C = mergeGeometries([
    makeBox(28, 30, 22, 0, -1.5, 0, 0),
    makeBox(25, 24, 21, 30, 2.5, 1.2, 0.06),
    makeBox(22, 22, 20, 54, -1.0, -0.8, -0.05),
    makeBox(17, 9, 16, 76, 0.5, 0, 0),
  ]);

  // D. 双子连体塔（两栋平行四棱塔 + 中部通透玻璃空中连廊，城市记忆点）
  const D = mergeGeometries([
    makeBox(15, 74, 20, 0, -11, 0),
    makeBox(15, 66, 20, 0, 11, 0),
    makeBox(9, 5.5, 16, 38, 0, 0), // 空中连廊
    makeBox(13, 6, 18, 74, -11, 0),
  ]);

  // E. 滨水商业裙房 / 街区街墙（3~5 层，明亮橱窗与骑楼柱廊）
  const E = mergeGeometries([
    makeBox(30, 15, 24, 0),
    makeBox(24, 5, 19, 15, 1.5, -1),
  ]);

  return [
    { geo: A, key: "glass", bType: 0, env: 1.25, crownY: 68, w: 26, d: 24 },
    { geo: B, key: "artdeco", bType: 1, env: 1.0, crownY: 64, w: 28, d: 24 },
    { geo: C, key: "stacked", bType: 0, env: 1.1, crownY: 76, w: 28, d: 22 },
    { geo: D, key: "twin", bType: 0, env: 1.15, crownY: 74, w: 37, d: 20 },
    { geo: E, key: "podium", bType: 2, env: 0.95, crownY: 15, w: 30, d: 24 },
  ];
}

export function createCity(scene) {
  const group = new THREE.Group();
  group.name = "city";
  scene.add(group);
  const rand = mulberry32(20271231);

  const sharedUniforms = {
    uTime: { value: 0 },
    uPulse: { value: 0 },
    uSkyFlash: { value: 0 },
    uShowEnergy: { value: 0 },     // 灯光秀平滑强度 0~1
    uShowBeat: { value: 99 },      // 距上一次倒数跳字的秒数
    uShowStep: { value: 10 },      // 当前倒数数字（10~1）
    uShowMidnight: { value: 0 },   // 零点模式 0~1
  };

  const dummy = new THREE.Object3D();

  // ================= 1. 城市地块规划（街区 + 三峰簇群 + 地标视线走廊） =================
  const LANDMARK_POS = new THREE.Vector3(-28, 0, -168);
  const peaks = [
    { x: -28, z: -168, amp: 1.0, r: 70 },      // 主地标核心
    { x: -102, z: -182, amp: 0.66, r: 62 },    // 左翼次峰
    { x: 54, z: -186, amp: 0.72, r: 66 },      // 右翼次峰
    { x: -178, z: -204, amp: 0.42, r: 75 },
    { x: 136, z: -214, amp: 0.4, r: 78 },
  ];

  const buildings = [[], [], [], [], []]; // 按原型分桶 {x,y,z,sx,sy,sz,rotY,seed,bType,tint}
  const placedAABB = [];

  function overlaps(x, z, w, d) {
    for (const b of placedAABB) {
      if (Math.abs(x - b.x) < (w + b.w) * 0.5 + 5.5 && Math.abs(z - b.z) < (d + b.d) * 0.5 + 5.5) return true;
    }
    return false;
  }

  // 沿海湾法向排布 4 排街区，街区内部有裙房街墙
  for (let ring = 0; ring < 5; ring++) {
    const xMin = -330, xMax = 340;
    const step = 36 + (ring % 2) * 6;
    for (let x = xMin + (ring % 2) * 17; x < xMax; x += step) {
      const jx = x + (rand() - 0.5) * 8;
      const zLine = shoreZ(jx);
      const z = zLine - 16 - ring * 42 - rand() * 10;
      // 主塔正前方留 62m 宽滨水视线通廊：只放低层商业裙房，让主塔完整倒映江面
      const inCorridor = Math.abs(jx - LANDMARK_POS.x) < 31 && z > -166;
      const minShoreZ = shoreZ(jx) - 10;
      if (z > minShoreZ) continue;

      const wJ = 0.85 + rand() * 0.35;
      if (inCorridor) {
        // 滨水低层商业街（裙房）
        const sx = 0.75 + rand() * 0.25, sz = 0.65 + rand() * 0.2;
        const w = 30 * sx, d = 24 * sz;
        if (!overlaps(jx, z, w, d)) {
          placedAABB.push({ x: jx, z, w, d });
          buildings[4].push({ x: jx, y: 2.4, z, sx, sy: 0.75 + rand() * 0.35, sz, rotY: (rand() - 0.5) * 0.12, seed: rand(), bType: 2 });
        }
        continue;
      }

      // 计算簇群峰值强度决定高度与原型
      let pBest = 0;
      for (const p of peaks) {
        const dist = Math.hypot(jx - p.x, z - p.z);
        pBest = Math.max(pBest, p.amp * Math.exp(-(dist * dist) / (p.r * p.r * 1.35)));
      }
      const ringDecay = 1 - ring * 0.13;
      let hTarget = (18 + Math.pow(pBest, 1.25) * 76 + rand() * 16) * ringDecay;
      if (ring >= 3) hTarget *= 0.78; // 远景楼不要高过近景簇群

      // 原型选择：高层按比例分到切角玻璃 / Art Deco / 错位体块 / 双子塔；中低层与裙房街块补全
      let archIdx = 0;
      const pick = rand();
      if (hTarget < 23) archIdx = 4;
      else if (pick < 0.34) archIdx = 0;
      else if (pick < 0.56) archIdx = 1;
      else if (pick < 0.8) archIdx = 2;
      else archIdx = 3;

      // 不许多个地标高度接近主塔：主塔塔身 106m，背景塔身软封顶 92m
      const protoH = [68, 64, 76, 74, 15][archIdx];
      const maxBodyH = 74;
      const sy = Math.min(hTarget / protoH, maxBodyH / protoH, archIdx === 4 ? 1.45 : 1.25);
      const archW = [26, 28, 28, 37, 30][archIdx];
      const archD = [24, 24, 22, 20, 24][archIdx];
      const sx = Math.min(1.22, Math.max(0.72, (0.92 + rand() * 0.28) * (archIdx === 3 ? 0.95 : 1)));
      const sz = 0.82 + rand() * 0.34;
      const rotY = (rand() - 0.5) * (ring === 0 ? 0.22 : 0.16); // 临水街块顺岸线微转角

      // 严格检查与已放置楼体的 AABB 包围（含旋转外扩余量），杜绝穿模互嵌
      const effW = archW * sx + Math.abs(Math.sin(rotY)) * archD * sz;
      const effD = archD * sz + Math.abs(Math.sin(rotY)) * archW * sx;
      if (overlaps(jx, z, effW, effD)) continue;

      // 避开主塔本体占用区
      if (Math.hypot(jx - LANDMARK_POS.x, z - LANDMARK_POS.z) < 32) continue;

      placedAABB.push({ x: jx, z, w: effW, d: effD });
      buildings[archIdx].push({ x: jx, y: 2.4, z, sx, sy, sz, rotY, seed: rand(), bType: [0, 1, 0, 0, 2][archIdx] });
    }
  }

  // 左侧副地标：双子连体塔与 Art Deco 塔特意摆放在次峰位置（强化三峰轮廓）
  // 先清掉占据次峰核心点的普通楼，再摆手工指定的地标塔
  function clearAt(cx, cz, rad) {
    for (let k = 0; k < buildings.length; k++) {
      buildings[k] = buildings[k].filter((b) => Math.hypot(b.x - cx, b.z - cz) > rad);
    }
    for (let i = placedAABB.length - 1; i >= 0; i--) {
      if (Math.hypot(placedAABB[i].x - cx, placedAABB[i].z - cz) < rad) placedAABB.splice(i, 1);
    }
  }
  clearAt(-104, -184, 26);
  buildings[3].push({ x: -104, y: 2.4, z: -184, sx: 1.08, sy: 1.22, sz: 1.08, rotY: 0.14, seed: 0.42, bType: 0 });
  clearAt(56, -188, 24);
  buildings[1].push({ x: 56, y: 2.4, z: -188, sx: 1.12, sy: 1.38, sz: 1.12, rotY: -0.08, seed: 0.77, bType: 1 });

  const archDefs = buildArchetypes();
  const facadeMaterials = [];
  const buildingMeshes = [];
  archDefs.forEach((def, idx) => {
    const list = buildings[idx];
    if (!list.length) return;
    const mat = createFacadeMaterial(sharedUniforms, { envMapIntensity: def.env });
    facadeMaterials.push(mat);
    const mesh = new THREE.InstancedMesh(def.geo, mat, list.length);
    const bldgAttr = new Float32Array(list.length * 4);
    list.forEach((b, i) => {
      dummy.position.set(b.x, b.y, b.z);
      dummy.rotation.set(0, b.rotY, 0);
      dummy.scale.set(b.sx, b.sy, b.sz);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      bldgAttr[i * 4] = b.seed;
      bldgAttr[i * 4 + 1] = b.bType;
      bldgAttr[i * 4 + 2] = 0.85 + b.seed * 0.4;
      bldgAttr[i * 4 + 3] = 0;
    });
    def.geo.setAttribute("aBldg", new THREE.InstancedBufferAttribute(bldgAttr, 4));
    mesh.instanceMatrix.needsUpdate = true;
    mesh.frustumCulled = false;
    group.add(mesh);
    buildingMeshes.push(mesh);
  });

  // 地标塔冠暖光晕环（Art Deco 副地标 + 少数高层顶部的柔和冠部光，不做全城勾金边）
  const crownGlowList = [];
  buildings[1].forEach((b) => {
    const topY = b.y + 73 * b.sy;
    crownGlowList.push({ x: b.x, y: topY, z: b.z, w: 13 * b.sx, h: 9 * b.sy, d: 11 * b.sz, rotY: b.rotY });
  });
  buildings[3].forEach((b) => {
    const topY = b.y + 74 * b.sy;
    crownGlowList.push({ x: b.x - 11 * b.sx, y: topY - 6 * b.sy, z: b.z, w: 15.2 * b.sx, h: 6.2 * b.sy, d: 20.2 * b.sz, rotY: b.rotY });
    crownGlowList.push({ x: b.x + 11 * b.sx, y: topY - 10 * b.sy, z: b.z, w: 15.2 * b.sx, h: 6.2 * b.sy, d: 20.2 * b.sz, rotY: b.rotY });
  });
  const crownGlowMat = new THREE.MeshStandardMaterial({
    color: 0x1c2536,
    emissive: new THREE.Color(1.0, 0.66, 0.26),
    emissiveIntensity: 0.28,
    roughness: 0.3,
    metalness: 0.4,
  });
  const crownGlowMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), crownGlowMat, crownGlowList.length);
  crownGlowList.forEach((c, i) => {
    dummy.position.set(c.x, c.y - c.h * 0.5 + 0.7, c.z);
    dummy.rotation.set(0, c.rotY, 0);
    dummy.scale.set(c.w * 0.96, 1.2, c.d * 0.96);
    dummy.updateMatrix();
    crownGlowMesh.setMatrixAt(i, dummy.matrix);
  });
  crownGlowMesh.instanceMatrix.needsUpdate = true;
  group.add(crownGlowMesh);

  // 航空障碍灯（极小红点，缓慢呼吸，不刺眼）
  const beaconPos = [];
  buildings.forEach((list, ai) => {
    if (ai === 4) return;
    list.forEach((b) => {
      const h = b.y + [76, 78, 85, 80, 20][ai] * b.sy;
      if (h > 58) beaconPos.push(b.x, h + 0.6, b.z);
    });
  });
  const beaconGeo = new THREE.BufferGeometry();
  beaconGeo.setAttribute("position", new THREE.Float32BufferAttribute(beaconPos, 3));
  const beaconMat = new THREE.PointsMaterial({
    color: new THREE.Color(1.6, 0.12, 0.08), size: 1.15, sizeAttenuation: true, transparent: true, opacity: 0.85, depthWrite: false,
  });
  group.add(new THREE.Points(beaconGeo, beaconMat));

  // ================= 2. 地形：曲线岸线驳岸 + 远岸陆地 + 右侧江心岛 =================
  const groundMat = new THREE.MeshStandardMaterial({ color: 0x0b1220, roughness: 0.88, metalness: 0.08, emissive: 0x060a14, emissiveIntensity: 0.4 });
  // 远岸陆地网格：随 shoreZ(x) 曲线闭合到 -620
  function buildLandStrip(zBack, y) {
    const segs = 180;
    const xs = [];
    for (let i = 0; i <= segs; i++) xs.push(-600 + (1200 * i) / segs);
    const pos = [], uvs = [], idx = [];
    for (let i = 0; i <= segs; i++) {
      const x = xs[i];
      const zf = shoreZ(x) - 0.4;
      pos.push(x, y, zf, x, y, zBack);
      uvs.push(x, zf, x, zBack);
      if (i < segs) {
        const a = i * 2;
        idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  }
  group.add(new THREE.Mesh(buildLandStrip(-620, 2.4), groundMat));

  // 驳岸压顶与两道暖色灯槽（沿曲线的连续细长条带，取代 900m 硬直方盒）
  function makeCurveStrip(zOffset, y, width, height, mat, xStart = -600, xEnd = 600, segs = 240) {
    const pos = [], idx = [];
    for (let i = 0; i <= segs; i++) {
      const x = THREE.MathUtils.lerp(xStart, xEnd, i / segs);
      const z = shoreZ(x) + zOffset;
      pos.push(x, y, z - width * 0.5, x, y, z + width * 0.5);
      if (i < segs) {
        const a = i * 2;
        idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, mat);
    if (height) {
      // 如需有厚度可叠加，这里灯槽用微抬平面即可（带 polygonOffset 防闪烁）
    }
    return m;
  }
  const seawallStoneMat = new THREE.MeshStandardMaterial({ color: 0x1d2636, roughness: 0.75, metalness: 0.2 });
  // 驳岸立面墙（垂直面）
  {
    const pos = [], idx = [];
    const segs = 240;
    for (let i = 0; i <= segs; i++) {
      const x = THREE.MathUtils.lerp(-600, 600, i / segs);
      const z = shoreZ(x);
      pos.push(x, 2.45, z, x, -1.5, z + 0.6);
      if (i < segs) { const a = i * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx); g.computeVertexNormals();
    const wall = new THREE.Mesh(g, seawallStoneMat);
    wall.material.side = THREE.DoubleSide;
    group.add(wall);
  }
  const promenadeGlowMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.15, 0.76, 0.34), side: THREE.DoubleSide });
  const waterlineGlowMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.85, 0.56, 0.24), side: THREE.DoubleSide });
  group.add(makeCurveStrip(-0.2, 2.48, 0.22, 0, promenadeGlowMat));
  group.add(makeCurveStrip(0.35, 0.55, 0.2, 0, waterlineGlowMat));

  // 右侧江心岛地形（带石砌驳岸圆环与暖色环岛灯带）
  {
    const segs = 72;
    const shape = new THREE.Shape();
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const rWobble = 1 + 0.05 * Math.sin(a * 3 + 0.8) + 0.03 * Math.cos(a * 5);
      const x = ISLAND.cx + Math.cos(a) * ISLAND.rx * rWobble;
      const z = ISLAND.cz + Math.sin(a) * ISLAND.rz * rWobble;
      if (i === 0) shape.moveTo(x, -z); else shape.lineTo(x, -z);
    }
    const geo = new THREE.ShapeGeometry(shape);
    geo.rotateX(-Math.PI / 2);
    geo.translate(0, 2.4, 0);
    group.add(new THREE.Mesh(geo, groundMat));

    // 岛驳岸立面与环岛灯带
    const ringPts = [];
    const wPos = [], wIdx = [];
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const rWobble = 1 + 0.05 * Math.sin(a * 3 + 0.8) + 0.03 * Math.cos(a * 5);
      const x = ISLAND.cx + Math.cos(a) * ISLAND.rx * rWobble;
      const z = ISLAND.cz + Math.sin(a) * ISLAND.rz * rWobble;
      ringPts.push(new THREE.Vector3(x, 2.5, z));
      wPos.push(x, 2.4, z, x, -1.2, z);
      if (i < segs) { const k = i * 2; wIdx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3); }
    }
    const wg = new THREE.BufferGeometry();
    wg.setAttribute("position", new THREE.Float32BufferAttribute(wPos, 3));
    wg.setIndex(wIdx); wg.computeVertexNormals();
    group.add(new THREE.Mesh(wg, seawallStoneMat));
    const islandRingCurve = new THREE.CatmullRomCurve3(ringPts, true);
    const ringTube = new THREE.TubeGeometry(islandRingCurve, 120, 0.12, 5, true);
    group.add(new THREE.Mesh(ringTube, promenadeGlowMat));
  }

  // 岛上的低层滨水建筑（让岛屿有内容，支撑桥东岸端点）
  const islandBuildings = [];
  for (let i = 0; i < 14; i++) {
    const a = -2.5 + (i / 13) * 4.4;
    const x = ISLAND.cx + Math.cos(a) * ISLAND.rx * 0.62;
    const z = ISLAND.cz + Math.sin(a) * ISLAND.rz * 0.6;
    if (Math.hypot(x - 128, z - (-48)) < 20) continue; // 让开桥西桥头
    islandBuildings.push({ x, y: 2.4, z, sx: 0.42 + rand() * 0.3, sy: 0.5 + rand() * 0.45, sz: 0.42 + rand() * 0.3, rotY: a, seed: rand(), bType: 2 });
  }
  if (islandBuildings.length) {
    const ibGeo = mergeGeometries([makeBox(26, 12, 20, 0), makeBox(18, 5, 15, 12)]);
    const bAttr = new Float32Array(islandBuildings.length * 4);
    const ibMat = createFacadeMaterial(sharedUniforms, { envMapIntensity: 0.9 });
    const ibMesh = new THREE.InstancedMesh(ibGeo, ibMat, islandBuildings.length);
    islandBuildings.forEach((b, i) => {
      dummy.position.set(b.x, b.y, b.z);
      dummy.rotation.set(0, b.rotY, 0);
      dummy.scale.set(b.sx, b.sy, b.sz);
      dummy.updateMatrix();
      ibMesh.setMatrixAt(i, dummy.matrix);
      bAttr.set([b.seed, b.bType, 1.0, 0], i * 4);
    });
    ibGeo.setAttribute("aBldg", new THREE.InstancedBufferAttribute(bAttr, 4));
    group.add(ibMesh);
    buildingMeshes.push(ibMesh);
  }

  // 行道树冠与滨水灯柱（全部沿曲线岸线排布，实例化 3 次 draw call）
  const treeList = [];
  for (let x = -320; x <= 320; x += 4.8) {
    if (Math.abs(x - LANDMARK_POS.x) < 26 && rand() < 0.7) continue;
    const z = shoreZ(x) - 5.2 + (rand() - 0.5) * 1.4;
    treeList.push({ x: x + (rand() - 0.5) * 1.4, z, r: 1.5 + rand() * 1.2 });
  }
  const treeMesh = new THREE.InstancedMesh(
    new THREE.IcosahedronGeometry(1, 1),
    new THREE.MeshStandardMaterial({ color: 0x142822, roughness: 0.9, metalness: 0.0 }),
    treeList.length
  );
  treeList.forEach((t, i) => {
    dummy.position.set(t.x, 2.4 + t.r * 0.85, t.z);
    dummy.scale.set(t.r * 1.2, t.r, t.r * 1.1);
    dummy.rotation.set(0, rand() * 3.14, 0);
    dummy.updateMatrix();
    treeMesh.setMatrixAt(i, dummy.matrix);
  });
  group.add(treeMesh);

  const lampPositions = [];
  for (let x = -320; x <= 320; x += 6.5) lampPositions.push(x, 5.0, shoreZ(x) - 2.2);
  const lampGeo = new THREE.BufferGeometry();
  lampGeo.setAttribute("position", new THREE.Float32BufferAttribute(lampPositions, 3));
  group.add(new THREE.Points(lampGeo, new THREE.PointsMaterial({
    color: new THREE.Color(1.4, 1.0, 0.52), size: 0.72, sizeAttenuation: true, transparent: true, opacity: 0.9,
    blending: THREE.AdditiveBlending, depthWrite: false,
  })));

  // 滨水驳岸前亲水平台/栈桥（少量、低矮，不挡主塔视线）
  const pierGroup = new THREE.Group();
  const pierMat = new THREE.MeshStandardMaterial({ color: 0x232b3a, roughness: 0.7, metalness: 0.3 });
  for (const px of [-82, 64]) {
    const z0 = shoreZ(px);
    const deck = new THREE.Mesh(new THREE.BoxGeometry(8, 0.7, 14), pierMat);
    deck.position.set(px, 1.5, z0 + 6);
    pierGroup.add(deck);
    const edge = new THREE.Mesh(new THREE.BoxGeometry(8.2, 0.08, 0.12), promenadeGlowMat);
    edge.position.set(px, 1.9, z0 + 12.8);
    pierGroup.add(edge);
  }
  group.add(pierGroup);

  // ================= 3. 地标主塔（圆角方截面扭转超高层 + 双层灯笼塔冠 + 媒体立面巨屏） =================
  const landmark = new THREE.Group();
  landmark.position.copy(LANDMARK_POS);
  group.add(landmark);

  // 裙房基座：3 层退台石材基座 + 暖色商业内透
  const podiumStoneMat = new THREE.MeshStandardMaterial({ color: 0x222d40, roughness: 0.55, metalness: 0.3, envMapIntensity: 1.1 });
  const podiumGlowMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.05, 0.68, 0.3) });
  for (const [pw, ph, pd, py] of [[52, 4.2, 46, 2.4], [44, 3.6, 39, 6.6], [37, 3.4, 33, 10.2]]) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(pw, ph, pd), podiumStoneMat);
    m.position.y = py + ph * 0.5;
    landmark.add(m);
  }
  // 裙房外圈橱窗灯带（横向细光槽而非金框）
  for (const yy of [5.8, 9.5, 12.8]) {
    const ring = new THREE.Mesh(new THREE.BoxGeometry(44.4 - (yy - 6) * 1.8, 0.65, 39.4 - (yy - 6) * 1.5), podiumGlowMat);
    ring.position.y = yy;
    ring.scale.setScalar(1);
    // 用 4 条细带替代实心盒子防止侧面挡死塔身
    landmark.remove(ring);
  }
  for (const [yy, span] of [[6.65, 43.6], [10.25, 37.2]]) {
    const w = span, d = span * 0.88;
    const stripF = new THREE.Mesh(new THREE.BoxGeometry(w, 0.42, 0.1), podiumGlowMat);
    stripF.position.set(0, yy, d * 0.5 + 0.05);
    const stripB = stripF.clone(); stripB.position.z = -d * 0.5 - 0.05;
    const stripL = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.42, d), podiumGlowMat); stripL.position.set(-w * 0.5 - 0.05, yy, 0);
    const stripR = stripL.clone(); stripR.position.x = w * 0.5 + 0.05;
    landmark.add(stripF, stripB, stripL, stripR);
  }

  // 扭转超高层塔身（y=13.6 到 108）
  const BODY_BASE = 13.6;
  const BODY_H = 118.4;
  const towerGeo = makeTwistedSuperellipseTower(34, 22.6, BODY_H, 64, 48, 0, 3.5, BODY_BASE);
  towerGeo.translate(0, BODY_BASE, 0);
  const towerMat = createFacadeMaterial(sharedUniforms, { envMapIntensity: 1.35 });
  // 非 InstancedMesh 兼容：给普通 Mesh 使用的材质把 instanceMatrix 分支拿掉 —— 直接用 1 个实例的 InstancedMesh 保证 shader 一致
  const towerIM = new THREE.InstancedMesh(towerGeo, towerMat, 1);
  dummy.position.set(0, 0, 0); dummy.rotation.set(0, 0, 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix();
  towerIM.setMatrixAt(0, dummy.matrix);
  towerGeo.setAttribute("aBldg", new THREE.InstancedBufferAttribute(new Float32Array([0.618, 0, 1.12, 0]), 4));
  landmark.add(towerIM);

  // 塔身底部暖金洗墙泛光（用一层半透明渐变外壳模拟向上照亮的建筑泛光，非描边硬线）
  const washMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.BackSide,
    uniforms: { uIntensity: { value: 0.09 }, uPulse: sharedUniforms.uPulse },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec2 vUv;
      uniform float uIntensity;
      uniform float uPulse;
      void main() {
        // 底部与塔冠两端微暖，中段极弱（洗墙灯上照效果）
        float g = exp(-vUv.y * 7.5) * 0.9 + smoothstep(0.9, 1.0, vUv.y) * 0.5;
        gl_FragColor = vec4(vec3(1.0, 0.62, 0.24) * g * (uIntensity + uPulse * 0.12), 1.0);
      }
    `,
  });
  const washGeo = makeTwistedSuperellipseTower(33.6, 22.2, BODY_H, 48, 24, 0, 3.5);
  washGeo.translate(0, BODY_BASE - 0.02, 0);
  // 不开启背面，用正常外表面壳做极淡外发光包络
  washMat.side = THREE.FrontSide;
  landmark.add(new THREE.Mesh(washGeo, washMat));

  // 双层退台内透玻璃灯笼塔冠（带竖向金属格栅发光贴图，只玻璃透光，不是实心奶油块）
  const crownCanvas = document.createElement("canvas");
  crownCanvas.width = 256; crownCanvas.height = 64;
  const cctx = crownCanvas.getContext("2d");
  cctx.fillStyle = "#101722"; cctx.fillRect(0, 0, 256, 64);
  for (let i = 0; i < 32; i++) {
    const litT = 0.65 + 0.35 * Math.sin(i * 1.7) * Math.cos(i * 0.9);
    cctx.fillStyle = `rgba(255, ${Math.round(188 + litT * 35)}, ${Math.round(115 + litT * 45)}, ${0.75 + litT * 0.25})`;
    cctx.fillRect(i * 8 + 1.6, 8, 4.8, 48);
  }
  const crownTex = new THREE.CanvasTexture(crownCanvas);
  crownTex.colorSpace = THREE.SRGBColorSpace;
  crownTex.wrapS = THREE.RepeatWrapping;
  crownTex.repeat.set(4, 1);
  const crownMat = new THREE.MeshStandardMaterial({
    color: 0x182334,
    metalness: 0.5,
    roughness: 0.28,
    emissive: new THREE.Color(1.0, 0.78, 0.46),
    emissiveMap: crownTex,
    emissiveIntensity: 0.85,
    envMapIntensity: 1.2,
  });
  const TOP_BODY = BODY_BASE + BODY_H; // 132
  // Cylinder(r, r, h, 4) 旋转 45° 后为轴对齐正方形：半边长 = r * cos(45°)
  const c1r = 11.4, c2r = 9.2;
  const crown1 = new THREE.Mesh(new THREE.CylinderGeometry(c1r * 0.92, c1r, 5.6, 4), crownMat);
  crown1.rotation.y = Math.PI / 4;
  crown1.position.y = TOP_BODY + 2.8;
  landmark.add(crown1);

  const crown2 = new THREE.Mesh(new THREE.CylinderGeometry(c2r * 0.86, c2r, 4.6, 4), crownMat);
  crown2.rotation.y = Math.PI / 4;
  crown2.position.y = TOP_BODY + 5.6 + 2.3;
  landmark.add(crown2);

  // 塔冠金属压顶环（精确贴 4 边形棱边外侧 0.06m，绝不外飘）
  const trimMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.3, 0.92, 0.42) });
  const addSquareTrim = (yy, radius) => {
    const half = radius * Math.SQRT1_2 + 0.06;
    const len = half * 2;
    for (const sgn of [-1, 1]) {
      const a = new THREE.Mesh(new THREE.BoxGeometry(len + 0.1, 0.1, 0.1), trimMat);
      a.position.set(0, yy, sgn * half);
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, len + 0.1), trimMat);
      b.position.set(sgn * half, yy, 0);
      landmark.add(a, b);
    }
  };
  addSquareTrim(TOP_BODY + 5.62, c1r * 0.92);
  addSquareTrim(TOP_BODY + 10.22, c2r * 0.86);

  const capMat = new THREE.MeshStandardMaterial({ color: 0x2a3548, roughness: 0.38, metalness: 0.68 });
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(2.6, c2r * 0.82, 3.2, 4), capMat);
  cap.rotation.y = Math.PI / 4;
  cap.position.y = TOP_BODY + 10.2 + 1.6;
  // c2r 对齐收顶
  landmark.add(cap);

  const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.5, 12, 10), new THREE.MeshStandardMaterial({
    color: 0x9aa5b5, metalness: 0.85, roughness: 0.3, emissive: 0x33240e, emissiveIntensity: 0.4,
  }));
  spire.position.y = TOP_BODY + 13.4 + 6;
  landmark.add(spire);
  const tipBeacon = new THREE.Mesh(new THREE.SphereGeometry(0.28, 10, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.8, 0.2, 0.12) }));
  tipBeacon.position.y = TOP_BODY + 13.4 + 12.05;
  landmark.add(tipBeacon);

  // 主立面媒体 LED 巨屏（严格按塔面收分斜率贴合，中心对准 +Z 面中心，绝不嵌进塔内）
  const ledCanvas = document.createElement("canvas");
  ledCanvas.width = 768;
  ledCanvas.height = 1536;
  const ledCtx = ledCanvas.getContext("2d");
  const ledTex = new THREE.CanvasTexture(ledCanvas);
  ledTex.colorSpace = THREE.SRGBColorSpace;
  ledTex.anisotropy = 8;
  const ledMat = new THREE.MeshBasicMaterial({ map: ledTex, color: new THREE.Color(1.02, 1.0, 0.96) });

  const screenMidY = TOP_BODY * 0.47;
  const halfBot = 17.0, halfTop = 11.3; // 超椭圆正平面 (sx=0, sz=+w/2) 位于 ±z 面半宽 = w/2
  const halfAtMid = THREE.MathUtils.lerp(halfBot, halfTop, (screenMidY - BODY_BASE) / BODY_H);
  // 平面法线倾斜角：塔面向内收，正面法线向上倾斜 atan((halfBot-halfTop)/BODY_H)
  const slopeTilt = Math.atan((halfBot - halfTop) / BODY_H);
  const screenW = 12.6, screenH = 44;
  const screenGroup = new THREE.Group();
  screenGroup.position.set(0, screenMidY, halfAtMid + 1.35);
  screenGroup.rotation.x = -slopeTilt;
  const ledScreen = new THREE.Mesh(new THREE.PlaneGeometry(screenW, screenH), ledMat);
  screenGroup.add(ledScreen);
  const ledBezel = new THREE.Mesh(new THREE.BoxGeometry(screenW + 0.44, screenH + 0.44, 0.12), new THREE.MeshStandardMaterial({
    color: 0x18202e, metalness: 0.6, roughness: 0.4, emissive: 0x4a3412, emissiveIntensity: 0.45,
  }));
  ledBezel.position.z = -0.07;
  screenGroup.add(ledBezel);
  landmark.add(screenGroup);

  const ledState = { mode: "theme", value: null, progress: 0, yearText: "2027", lastKey: "", beatAt: -99, lastValKey: "" };

  function drawLed(nowSec) {
    const ctx = ledCtx;
    const W = ledCanvas.width, H = ledCanvas.height;
    const mode = ledState.mode;
    const val = ledState.value;
    const rate = mode === "countdown" || mode === "newyear" ? 12 : 4;
    if (val !== ledState.lastValKey) {
      ledState.lastValKey = val;
      ledState.beatAt = nowSec;
    }
    const key = `${mode}|${val}|${ledState.yearText}|${Math.floor(nowSec * rate)}`;
    if (key === ledState.lastKey) return;
    ledState.lastKey = key;

    // 深邃墨蓝黑底 + 细腻流光（亮度压低，让金色大字清晰发光而不糊）
    const grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, "#081326");
    grad.addColorStop(0.5, "#0d1e3b");
    grad.addColorStop(1, "#071022");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    ctx.save();
    ctx.globalAlpha = mode === "countdown" ? 0.08 : 0.12;
    for (let i = 0; i < 4; i++) {
      const y = ((nowSec * 55 + i * 410) % (H + 300)) - 150;
      const g = ctx.createLinearGradient(0, y - 30, 0, y + 30);
      g.addColorStop(0, "rgba(240,196,110,0)");
      g.addColorStop(0.5, "rgba(240,196,110,0.9)");
      g.addColorStop(1, "rgba(240,196,110,0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(0, y); ctx.lineTo(W, y - 120); ctx.lineTo(W, y - 70); ctx.lineTo(0, y + 50);
      ctx.closePath(); ctx.fill();
    }
    ctx.restore();

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    if (mode === "countdown") {
      const n = String(val ?? 10);
      const ageB = Math.max(0, nowSec - ledState.beatAt);
      const pop = Math.exp(-ageB * 5.5); // 跳字瞬间缩放弹跳
      const cx = W / 2, cy = H * 0.45;

      // 外框呼吸金线
      ctx.strokeStyle = `rgba(246,206,122,${0.35 + pop * 0.5})`;
      ctx.lineWidth = 4;
      ctx.strokeRect(24, 24, W - 48, H - 48);

      // 背景放射光束（跳字瞬间亮金扇形射线旋转展开）
      ctx.save();
      ctx.translate(cx, cy);
      const rayCount = 24;
      for (let r = 0; r < rayCount; r++) {
        const a0 = (r / rayCount) * Math.PI * 2 + nowSec * 0.35;
        const a1 = a0 + Math.PI * 2 / rayCount * 0.35;
        const gR = ctx.createRadialGradient(0, 0, 140, 0, 0, 560);
        gR.addColorStop(0, `rgba(255,200,96,${0.08 + pop * 0.22})`);
        gR.addColorStop(1, "rgba(255,200,96,0)");
        ctx.fillStyle = gR;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.arc(0, 0, 560, a0, a1);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();

      // 秒进度外环（半径 360，足够包容大号数字，绝不套在数字上）
      ctx.strokeStyle = "rgba(232,190,108,0.18)";
      ctx.lineWidth = 8;
      ctx.beginPath(); ctx.arc(cx, cy, 356, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = "rgba(246,206,122,0.88)";
      ctx.lineWidth = 11;
      ctx.beginPath(); ctx.arc(cx, cy, 356, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0.04, ledState.progress || 0.9)); ctx.stroke();

      if (ageB < 0.95) {
        ctx.strokeStyle = `rgba(255,222,150,${(1 - ageB / 0.95) * 0.7})`;
        ctx.lineWidth = 6 * (1 - ageB / 0.95) + 1;
        ctx.beginPath(); ctx.arc(cx, cy, 356 + ageB * 170, 0, Math.PI * 2); ctx.stroke();
      }

      ctx.save();
      ctx.translate(cx, cy + 10);
      ctx.scale(1 + pop * 0.14, 1 + pop * 0.14);
      ctx.shadowColor = "rgba(255,186,72,0.7)";
      ctx.shadowBlur = 32 + pop * 28;
      ctx.fillStyle = "#ffe29c";
      ctx.font = `700 ${n.length > 1 ? 420 : 560}px 'Bodoni MT', Didot, Georgia, serif`;
      ctx.fillText(n, 0, 0);
      ctx.restore();

      ctx.fillStyle = "#ecd29a";
      ctx.font = "600 44px 'Outfit', sans-serif";
      ctx.fillText(`COUNTDOWN TO ${ledState.yearText}`, cx, H * 0.825);
      ctx.fillStyle = "#fff0d4";
      ctx.font = "700 88px 'PingFang SC', 'Microsoft YaHei', sans-serif";
      ctx.fillText(n === "1" ? "新岁临门" : "共赴新岁", cx, H * 0.9);
    } else if (mode === "newyear") {
      const cx = W / 2;
      ctx.save();
      ctx.translate(cx, 560);
      for (let r = 0; r < 32; r++) {
        const a0 = (r / 32) * Math.PI * 2 + nowSec * 0.22;
        const a1 = a0 + 0.11;
        const gR = ctx.createRadialGradient(0, 0, 120, 0, 0, 820);
        gR.addColorStop(0, "rgba(255,200,96,0.22)");
        gR.addColorStop(1, "rgba(255,200,96,0)");
        ctx.fillStyle = gR;
        ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, 820, a0, a1); ctx.closePath(); ctx.fill();
      }
      ctx.restore();
      ctx.fillStyle = "#ffe092";
      ctx.shadowColor = "rgba(255,186,60,0.85)";
      ctx.shadowBlur = 40;
      ctx.font = "700 360px 'Bodoni MT', Didot, Georgia, serif";
      ctx.fillText(ledState.yearText.slice(0, 2), cx, 480);
      ctx.fillText(ledState.yearText.slice(2), cx, 860);
      ctx.shadowBlur = 0;
      ctx.fillStyle = "#fff2d8";
      ctx.font = "700 108px 'PingFang SC', 'Microsoft YaHei', sans-serif";
      ctx.fillText("新年快乐", cx, 1090);
      ctx.fillStyle = "#f0c66e";
      ctx.font = "600 44px 'Outfit', sans-serif";
      ctx.fillText("HAPPY NEW YEAR", cx, 1180);
      ctx.strokeStyle = "rgba(236,196,112,0.65)";
      ctx.lineWidth = 4;
      ctx.strokeRect(24, 24, W - 48, H - 48);
      // 平时主题：低亮度循环艺术排版，不抢夜景整体氛围
      const phase = Math.floor(nowSec / 12) % 3;
      ctx.strokeStyle = "rgba(232,190,108,0.4)";
      ctx.lineWidth = 2;
      ctx.strokeRect(24, 24, W - 48, H - 48);
      ctx.fillStyle = "rgba(232,190,108,0.75)";
      ctx.font = "500 32px 'Outfit', sans-serif";
      ctx.fillText("RIVERSIDE · NYE", W / 2, 130);
      if (phase === 0) {
        ctx.fillStyle = "#f2cf84";
        ctx.font = "700 250px Didot, Georgia, serif";
        ctx.fillText(ledState.yearText.slice(0, 2), W / 2, 470);
        ctx.fillText(ledState.yearText.slice(2), W / 2, 780);
        ctx.fillStyle = "#efe2c4";
        ctx.font = "600 64px 'PingFang SC', 'Microsoft YaHei', sans-serif";
        ctx.fillText("江畔跨年", W / 2, 1010);
      } else if (phase === 1) {
        ctx.fillStyle = "#f3d18a";
        ctx.font = "700 150px 'PingFang SC', 'Microsoft YaHei', sans-serif";
        "江畔灯火".split("").forEach((ch, i) => ctx.fillText(ch, W / 2, 340 + i * 200));
      } else {
        ctx.fillStyle = "#f3d18a";
        ctx.font = "700 150px 'PingFang SC', 'Microsoft YaHei', sans-serif";
        "万事胜意".split("").forEach((ch, i) => ctx.fillText(ch, W / 2, 340 + i * 200));
      }
    }

    ledTex.needsUpdate = true;
  }
  drawLed(0);

  // 两岸第二块联动媒体立面（右侧副峰楼体正面，倒数与零点同步打数字，制造全城联动）
  const sideLedCanvas = document.createElement("canvas");
  sideLedCanvas.width = 512; sideLedCanvas.height = 1024;
  const sCtx = sideLedCanvas.getContext("2d");
  const sTex = new THREE.CanvasTexture(sideLedCanvas);
  sTex.colorSpace = THREE.SRGBColorSpace;
  sTex.anisotropy = 4;
  const sideLedMat = new THREE.MeshBasicMaterial({ map: sTex, color: new THREE.Color(1.02, 1.0, 0.98), transparent: true, opacity: 0.0 });
  const sideLedScreen = new THREE.Mesh(new THREE.PlaneGeometry(14, 36), sideLedMat);
  // 放在右侧 Art Deco 副地标正面
  sideLedScreen.position.set(56, 56, -188 + 13.2);
  sideLedScreen.rotation.y = -0.08;
  group.add(sideLedScreen);
  let sideLedKey = "";
  function drawSideLed(nowSec) {
    const active = ledState.mode === "countdown" || ledState.mode === "newyear";
    sideLedMat.opacity = THREE.MathUtils.lerp(sideLedMat.opacity, active ? 0.96 : 0.0, 0.18);
    if (sideLedMat.opacity < 0.02) return;
    const key = `${ledState.mode}|${ledState.value}|${Math.floor(nowSec * 2)}`;
    if (key === sideLedKey) return;
    sideLedKey = key;
    sCtx.fillStyle = "#0a1528";
    sCtx.fillRect(0, 0, 512, 1024);
    sCtx.textAlign = "center"; sCtx.textBaseline = "middle";
    sCtx.fillStyle = "#f5d286";
    if (ledState.mode === "countdown") {
      sCtx.font = "700 420px Didot, Georgia, serif";
      sCtx.fillText(String(ledState.value ?? 10), 256, 470);
      sCtx.font = "600 44px sans-serif";
      sCtx.fillText("2027", 256, 860);
    } else {
      sCtx.font = "700 150px Didot, Georgia, serif";
      sCtx.fillText(ledState.yearText.slice(0, 2), 256, 350);
      sCtx.fillText(ledState.yearText.slice(2), 256, 560);
      sCtx.font = "700 58px sans-serif";
      sCtx.fillText("新年快乐", 256, 780);
    }
    sTex.needsUpdate = true;
  }
  drawSideLed(0);

  // ================= 4. 跨江斜拉桥：远岸 → 右侧江心岛（两端真接岸） =================
  const bridge = new THREE.Group();
  group.add(bridge);

  const bStart = new THREE.Vector3(28, 10.5, -123);   // 远岸侧桥台（落在远岸陆地内）
  const bEnd = new THREE.Vector3(128, 10.5, -48);     // 江心岛侧桥台（落在岛体陆地内）
  const spanVec = new THREE.Vector3().subVectors(bEnd, bStart);
  const bridgeLen = spanVec.length();
  const bDir = spanVec.clone().normalize();
  // 桥面组的局部 Z 沿桥轴、局部 Y 向上、局部 X 为桥面横向
  const bridgeMid = bStart.clone().addScaledVector(bDir, bridgeLen / 2);
  bridge.position.copy(bridgeMid);
  bridge.rotation.y = Math.atan2(bDir.x, bDir.z);

  const deckMat = new THREE.MeshStandardMaterial({ color: 0x283242, roughness: 0.6, metalness: 0.35, envMapIntensity: 0.8 });
  const deckH = 1.4;
  const bridgeExt = 14; // 引桥外延到两岸陆地内部，消除桥头悬空感
  const totalDeckLen = bridgeLen + bridgeExt * 2;
  const deckMesh = new THREE.Mesh(new THREE.BoxGeometry(12.5, deckH, totalDeckLen), deckMat);
  deckMesh.position.y = -deckH * 0.5; // 顶面在局部 y=0（桥面标高 10.5m）
  bridge.add(deckMesh);

  // 桥栏灯带：连续柔和细条（替代离散白珠链）
  const railStripMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.05, 0.74, 0.38) });
  for (const side of [-6.15, 6.15]) {
    const strip = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, totalDeckLen), railStripMat);
    strip.position.set(side, 0.55, 0);
    bridge.add(strip);
    // 桥底板下暖色洗水灯带（映在江面上拉成金线）
    const soffit = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.12, totalDeckLen * 0.94), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.95, 0.6, 0.25) }));
    soffit.position.set(side * 0.92, -deckH - 0.04, 0);
    bridge.add(soffit);
  }

  // 桥墩（伸入水下 y=-2，撑起桥面；两端引桥段也有桥墩落到两岸）
  const bridgePierMat = new THREE.MeshStandardMaterial({ color: 0x3a4454, roughness: 0.72, metalness: 0.2 });
  for (let z = -totalDeckLen / 2 + 8; z <= totalDeckLen / 2 - 6; z += 21) {
    const pier = new THREE.Mesh(new THREE.BoxGeometry(8.5, 11.5, 2.4), bridgePierMat);
    pier.position.set(0, -deckH - 5.4, z);
    bridge.add(pier);
  }

  // A 字桥塔（双腿沿 local Z 前后分开——从斜侧视角呈现清晰 A 字雕塑轮廓，绝不重叠成黑柱）
  const pylonConcreteMat = new THREE.MeshStandardMaterial({
    color: 0x7a8494, roughness: 0.55, metalness: 0.22, envMapIntensity: 1.0,
    emissive: new THREE.Color(0.32, 0.23, 0.12), emissiveIntensity: 0.35,
  });
  const pylonWashMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.25, 0.86, 0.44) });

  const pylonTs = [0.2, 0.56]; // 主跨桥塔位置（都在水域内）
  const cableMatrices = [];
  const cableDummy = new THREE.Object3D();
  const upVec = new THREE.Vector3(0, 1, 0);

  for (const t of pylonTs) {
    const lz = (t - 0.5) * bridgeLen;
    const towerH = 46; // 塔顶 y = 10.5 + 46 = 56.5m（显著低于主塔 128m，主次分明）
    // 桥塔中心立柱（上塔柱）+ 双腿向前后外撇（A 字开口在纵桥向）
    for (const dirSign of [-1, 1]) {
      const p0 = new THREE.Vector3(0, -deckH - 8.5, lz + dirSign * 8.5); // 从水面承台向上收拢
      const p1 = new THREE.Vector3(0, towerH, lz);
      const legLen = p0.distanceTo(p1);
      const leg = new THREE.Mesh(new THREE.BoxGeometry(2.3, legLen, 2.3), pylonConcreteMat);
      leg.position.copy(p0).add(p1).multiplyScalar(0.5);
      leg.quaternion.setFromUnitVectors(upVec, p1.clone().sub(p0).normalize());
      bridge.add(leg);

      // 内侧面窄洗光条（低饱和暖光，不是粗金框）
      const wash = new THREE.Mesh(new THREE.BoxGeometry(0.12, legLen * 0.86, 0.12), pylonWashMat);
      wash.position.copy(leg.position).add(new THREE.Vector3(1.18, 1.0, 0));
      wash.quaternion.copy(leg.quaternion);
      bridge.add(wash);
    }
    // 塔顶横梁小冠与上塔柱延长尖顶
    const crown = new THREE.Mesh(new THREE.BoxGeometry(2.8, 1.4, 3.6), pylonConcreteMat);
    crown.position.set(0, towerH + 0.5, lz);
    bridge.add(crown);

    // 扇形钢拉索（两侧索面，各 9 根；只拉向水域方向避免拉索穿过陆地与岸楼）
    for (let kk = 0; kk < 9; kk++) {
      const topH = towerH - 2 - kk * 2.6;
      const anchorOffset = 7 + kk * 5.4;
      for (const dirSign of [-1, 1]) {
        const anchorZ = lz + dirSign * anchorOffset;
        if (Math.abs(anchorZ) > bridgeLen / 2 - 3) continue;
        for (const laneX of [-5.6, 5.6]) {
          const start = new THREE.Vector3(laneX * 0.22, topH, lz + dirSign * 0.3);
          const end = new THREE.Vector3(laneX, 0.35, anchorZ);
          const d = new THREE.Vector3().subVectors(end, start);
          const len = d.length();
          cableDummy.position.copy(start).addScaledVector(d, 0.5);
          cableDummy.quaternion.setFromUnitVectors(upVec, d.normalize());
          cableDummy.scale.set(1, len, 1);
          cableDummy.updateMatrix();
          cableMatrices.push(cableDummy.matrix.clone());
        }
      }
    }
  }

  // 拉索用普通 PBR 钢材质细圆柱实例化（非加色亮线，不再织金网）
  const cableGeo = new THREE.CylinderGeometry(0.045, 0.045, 1, 5, 1, true);
  const cableMat = new THREE.MeshStandardMaterial({ color: 0x6a7688, roughness: 0.42, metalness: 0.65, envMapIntensity: 1.2 });
  const cableMesh = new THREE.InstancedMesh(cableGeo, cableMat, cableMatrices.length);
  cableMatrices.forEach((m, i) => cableMesh.setMatrixAt(i, m));
  cableMesh.instanceMatrix.needsUpdate = true;
  bridge.add(cableMesh);

  // 桥面车流长曝光光带（低亮度细长，贴合桥面）
  const CAR_COUNT = 44;
  const carGeo = new THREE.BoxGeometry(0.26, 0.14, 3.4);
  const carMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const carMesh = new THREE.InstancedMesh(carGeo, carMat, CAR_COUNT);
  carMesh.frustumCulled = false;
  const carData = [];
  for (let i = 0; i < CAR_COUNT; i++) {
    const dir = i % 2 === 0 ? 1 : -1;
    const lane = dir > 0 ? 2.0 + rand() * 1.4 : -2.0 - rand() * 1.4;
    carData.push({ z: rand() * totalDeckLen, speed: (11 + rand() * 7) * dir, lane });
    carMesh.setColorAt(i, new THREE.Color(...(dir > 0 ? [0.95, 0.78, 0.52] : [1.0, 0.2, 0.12])));
  }
  if (carMesh.instanceColor) carMesh.instanceColor.needsUpdate = true;
  bridge.add(carMesh);

  // 江面观光游轮（流线型多层甲板船体，不用方盒子）
  function makeCruiseShip() {
    const ship = new THREE.Group();
    const hullMat = new THREE.MeshStandardMaterial({ color: 0x1a2436, roughness: 0.45, metalness: 0.4 });
    const hullGeo = new THREE.CylinderGeometry(3.2, 2.4, 2.2, 12);
    hullGeo.rotateZ(Math.PI / 2);
    hullGeo.scale(2.6, 1, 1);
    const hull = new THREE.Mesh(hullGeo, hullMat);
    hull.position.y = 0.8;
    ship.add(hull);
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(12, 2.2, 4.2), new THREE.MeshStandardMaterial({
      color: 0x25334a, roughness: 0.4, emissive: new THREE.Color(0.55, 0.36, 0.15), emissiveIntensity: 0.22,
    }));
    cabin.position.y = 2.6;
    ship.add(cabin);
    const upperDeck = new THREE.Mesh(new THREE.BoxGeometry(8.5, 1.6, 3.4), hullMat);
    upperDeck.position.y = 4.2;
    ship.add(upperDeck);
    const rail = new THREE.Mesh(new THREE.BoxGeometry(12.4, 0.06, 4.24), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.95, 0.64, 0.28) }));
    rail.position.y = 3.75;
    ship.add(rail);
    group.add(ship);
    return ship;
  }
  const ships = [
    { mesh: makeCruiseShip(), z: -56, speed: 2.6, offset: 130, dir: 1 },
    { mesh: makeCruiseShip(), z: 36, speed: 2.1, offset: 40, dir: -1 },
  ];

  // ================= 5. 扫天光束（体积感 billboard 软光柱，替代棕色圆锥硬棍） =================
  // 使用围绕光束轴向相机对齐的四边形，片元做高斯横截面与距离衰减，低亮度时是柔雾而不是棕色实体棍
  const beams = [];
  const beamVert = /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `;
  const beamFrag = /* glsl */ `
    uniform vec3 uColor;
    uniform float uIntensity;
    varying vec2 vUv;
    void main() {
      float x = (vUv.x - 0.5) * 2.0;
      float profile = exp(-x * x * 5.5);
      float along = smoothstep(0.0, 0.06, vUv.y) * exp(-vUv.y * 3.2);
      float a = profile * along * uIntensity;
      gl_FragColor = vec4(uColor * a, 1.0);
    }
  `;
  // 探照灯光幕：6 道来自高层楼顶 + 8 道来自滨江堤岸 + 4 道来自江心岛，组成完整扇形光幕
  const anchorCandidates = [];
  for (let i = 0; i < buildings[0].length; i += Math.max(1, Math.floor(buildings[0].length / 6))) {
    const b = buildings[0][i];
    if (b) anchorCandidates.push([b.x, b.y + 68 * b.sy + 1.5, b.z]);
  }
  for (let k = anchorCandidates.length; k < 6; k++) anchorCandidates.push([(k - 2.5) * 36, 62, -185]);
  for (const sx of [-185, -135, -82, 24, 74, 122, 168, 205]) {
    anchorCandidates.push([sx, 4.2, shoreZ(sx) - 3.5]);
  }
  for (const [ix, iz] of [[128, -62], [156, -68], [188, -64], [214, -50]]) {
    anchorCandidates.push([ix, 4.2, iz]);
  }
  const beamCount = anchorCandidates.length;
  const beamColors = [
    [0.95, 0.9, 0.8], [0.78, 0.88, 1.0], [1.0, 0.88, 0.66],
    [0.85, 0.92, 1.0], [1.0, 0.92, 0.76], [0.82, 0.9, 1.0],
  ];
  const beamGeo = new THREE.PlaneGeometry(1, 1);
  beamGeo.translate(0, 0.5, 0); // 底部在原点，沿 +Y 延伸

  for (let i = 0; i < beamCount; i++) {
    const a = anchorCandidates[i];
    const pivot = new THREE.Group();
    pivot.position.set(a[0], a[1], a[2]);
    const mat = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Vector3(...beamColors[i % beamColors.length]) }, uIntensity: { value: 0.03 } },
      vertexShader: beamVert,
      fragmentShader: beamFrag,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const quad = new THREE.Mesh(beamGeo, mat);
    quad.scale.set(8.5, 230, 1);
    quad.frustumCulled = false;
    pivot.add(quad);
    group.add(pivot);
    const normPos = beamCount > 1 ? (i / (beamCount - 1) - 0.5) * 2 : 0; // -1 ~ 1
    beams.push({
      pivot, quad, mat,
      phase: i * 0.73,
      homeAngleZ: normPos * 0.62, // 扇形张开：从左倾 35° 到右倾 35°
      normPos,
      baseX: -0.1 + (i % 3) * 0.07,
    });
  }

  const tmpCamLocal = new THREE.Vector3();
  const tmpInv = new THREE.Matrix4();
  let pulseLevel = 0;

  return {
    group,
    landmarkPos: LANDMARK_POS.clone(),
    update(dt, t, pulse = 0, skyFlash = 0, showState = null) {
      const nowMs = performance.now();
      if (!this._lastWallMs) this._lastWallMs = nowMs;
      const wDt = Math.min(1.0, Math.max(0.001, (nowMs - this._lastWallMs) / 1000));
      this._lastWallMs = nowMs;

      sharedUniforms.uTime.value = t;
      pulseLevel = THREE.MathUtils.lerp(pulseLevel, pulse, Math.min(1, wDt * 6));
      sharedUniforms.uPulse.value = pulseLevel;
      sharedUniforms.uSkyFlash.value = skyFlash;

      const targetEnergy = showState ? (showState.energy || 0) : 0;
      sharedUniforms.uShowEnergy.value = THREE.MathUtils.lerp(sharedUniforms.uShowEnergy.value, targetEnergy, Math.min(1, wDt * 4));
      sharedUniforms.uShowBeat.value = showState ? (showState.beatAge ?? 99) : 99;
      sharedUniforms.uShowStep.value = showState ? (showState.step ?? 10) : 10;
      sharedUniforms.uShowMidnight.value = THREE.MathUtils.lerp(sharedUniforms.uShowMidnight.value, showState?.midnight ? 1 : 0, Math.min(1, wDt * 3));

      // 江岸灯带与大桥护栏灯：倒数跳字瞬间红金交替闪耀，平时恒定暖金
      const beatFlash = Math.exp(-sharedUniforms.uShowBeat.value * 6.0) * sharedUniforms.uShowEnergy.value;
      const stepParity = (showState && showState.step !== null && Math.floor(showState.step) % 2 === 0) ? 1 : 0;
      promenadeGlowMat.color.setRGB(
        1.15 + beatFlash * 0.45,
        THREE.MathUtils.lerp(0.76, stepParity ? 0.2 : 0.82, beatFlash),
        THREE.MathUtils.lerp(0.34, stepParity ? 0.12 : 0.42, beatFlash)
      );
      railStripMat.color.setRGB(1.05 + beatFlash * 0.5, THREE.MathUtils.lerp(0.74, stepParity ? 0.18 : 0.8, beatFlash), 0.38);

      beaconMat.opacity = 0.45 + 0.45 * Math.sin(t * 2.0);
      crownMat.emissiveIntensity = 0.85 + sharedUniforms.uShowEnergy.value * 0.9 + beatFlash * 0.8;
      tipBeacon.visible = Math.sin(t * 2.4) > -0.3;

      // 光束：平时极淡呼吸；倒数时扇形开合摆动，最后 3 秒向主塔尖汇聚；零点向外放射暴涨
      const energy = sharedUniforms.uShowEnergy.value;
      const converge = showState ? (showState.converge || 0) : 0;
      const isMidnight = sharedUniforms.uShowMidnight.value;
      const baseI = 0.028 + energy * 0.11 + isMidnight * 0.16 * Math.exp(-Math.max(0, showState?.midnightAge || 0) * 0.06);
      const cam = group.parent?.userData?.camera || null;
      for (let i = 0; i < beams.length; i++) {
        const b = beams[i];
        const p = b.pivot.position;
        // 向主塔尖 (-28, 158, -168) 汇聚的目标倾角（绕 Z 轴使 +Y 指向目标方向）
        const dxL = LANDMARK_POS.x - p.x;
        const dyL = 158 - p.y;
        const dzL = LANDMARK_POS.z - p.z;
        // 向主塔尖汇聚（在屏幕空间汇聚到塔顶上方，交叉点恰在塔冠上方形成一个光之冠）
        const targetZConv = -Math.atan2(dxL * 0.55, Math.max(60, dyL));
        // 扇形开合：底部左右张开，扫动幅度优雅克制，Z 向只做小角度前后微摆不穿插成乱 X
        const fanOsc = b.homeAngleZ * (0.55 + 0.45 * Math.sin(t * (0.75 + energy * 1.5) + b.phase)) + Math.sin(t * 0.8 + b.phase) * 0.12;
        const radZ = THREE.MathUtils.lerp(fanOsc, targetZConv, converge);
        const midOutX = isMidnight > 0.2 ? b.homeAngleZ * 1.35 : fanOsc;
        b.pivot.rotation.z = THREE.MathUtils.lerp(radZ, midOutX, isMidnight * 0.55);
        b.pivot.rotation.x = b.baseX * 0.6 + Math.sin(t * 0.4 + b.phase) * 0.05;
        if (cam) {
          b.pivot.updateMatrixWorld();
          tmpInv.copy(b.pivot.matrixWorld).invert();
          tmpCamLocal.copy(cam.position).applyMatrix4(tmpInv);
          // 四边形默认朝 +Z，绕局部 Y 轴转向相机
          b.quad.rotation.y = Math.atan2(tmpCamLocal.x, tmpCamLocal.z);
        }
      }

      for (let i = 0; i < CAR_COUNT; i++) {
        const c = carData[i];
        c.z = (((c.z + c.speed * wDt) % totalDeckLen) + totalDeckLen) % totalDeckLen;
        carDummyPos.set(c.lane, 0.12, c.z - totalDeckLen / 2);
        dummy.position.copy(carDummyPos);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        carMesh.setMatrixAt(i, dummy.matrix);
      }
      carMesh.instanceMatrix.needsUpdate = true;

      for (const s of ships) {
        const span = 420;
        const x = (((t * s.speed + s.offset) % span) + span) % span - span / 2;
        const wx = s.dir > 0 ? x : -x;
        s.mesh.position.set(wx, 0.08 + Math.sin(t * 1.2 + s.z) * 0.05, s.z);
        s.mesh.rotation.z = Math.sin(t * 1.1 + s.z) * 0.012;
        s.mesh.rotation.y = s.dir > 0 ? 0 : Math.PI;
      }

      drawLed(t);
      drawSideLed(t);
    },
    get ledModeName() { return ledState.mode; },
    setLedMode(mode, value = null, progress = 0, yearText = null) {
      ledState.mode = mode;
      ledState.value = value;
      ledState.progress = progress;
      if (yearText) ledState.yearText = String(yearText);
      ledState.lastKey = ""; // 强制立即重绘
    },
    setYearText(text) {
      ledState.yearText = String(text);
      ledState.lastKey = "";
    },
  };
}

const carDummyPos = new THREE.Vector3();
