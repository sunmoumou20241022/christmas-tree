# 距离「最强」还有多远 · 现状评估、差距归因与行动路线图

> 评估对象：A Christmas Wish（`repo/`，commit `33303d5`）
> 评估方式：五路并行审计（渲染与视觉资产 / 手势与交互 / 性能与工程 / 行业标杆调研 / 产品体验与叙事）+ 本地实测（`?perf=1&quality=high`，1440×900）+ 代码取证
> 评估时间：2026-12-18

---

## 一、结论先行

**一句话**：这是一个「交互深度超过绝大多数开源同类、开场叙事接近入围线、但渲染物理可信度与工程底盘仍停在个人项目」的作品。

**综合评分：5.5 / 10**（以商业获奖级 / Awwwards SOTD 级作品为 9–10 分标尺）。

**三个坐标系里的位置**：

| 对标层级 | 位置 | 说明 |
| --- | --- | --- |
| 开源同类（Three.js 手势圣诞树） | **第一梯队偏上（8 / 10）** | 8 种手势 + kNN/MLP 训练师 + 4 主题 + 合成音效 + 请帖开场 + 光幕揭示，交互深度明显高于同类常见的 3 手势 + 照片方案 |
| 个人作品集主推项目 | **可以拿得出手（6.5 / 10）** | 技术完成度接近 Awwwards 提名线；差在美术统一、声音设计、细节打磨与可访问性 |
| 商业 / 获奖级互动站点 | **不在同一量级（3.5 / 10）** | 工程不落后，差在「系统」：定制资产、原创配乐、跨端 QA、传播运营、内容策划 |

**差多远（按维度）**：

| 维度 | 评分 | 一句话判断 |
| --- | --- | --- |
| 渲染与视觉资产 | 5.5 | 夜氛围与层次做到 80 分，但缺真实光照/阴影、有效抗锯齿、贴图维度与调色 |
| 手势与交互 | 6.0 | 「手势彩蛋秀」完成度高，「手势操作系统」尚未建成 |
| 性能与工程化 | 4.5 | 运行时优化做得细，但首屏默认下载 17.4 MB、零压缩零缓存零测试零 CI |
| 产品体验与叙事 | 6.0 | 请帖→光幕→点灯是电影级开场，但没有送礼人本人、没有结局、没有回执 |
| 音频与声音设计 | 3.5 | 只有程序化底噪与提示音，没有旋律、没有音乐记忆点 |
| 传播与复用 | 3.0 | 无 OG/描述/favicon，无贺卡导出、无二维码、无模板化 |
| 可访问性与包容性 | 4.5 | 70 处 ≤10px 小字、无摄像头/手机用户被 `.is-live` 门控挡在核心体验之外 |

---

## 二、为什么：五条根因

差距不是单点问题，可归因为 **35% 资产与预算、40% 方法与工艺、25% 内容与传播**。落到工程上是五条根因：

1. **首屏与工程底盘「欠债」**：`app.js:360` 顶层无条件调用 `loadHandModel()`，打开请帖就拉 9.35 MB WASM + 7.64 MB 模型，漫游用户也照付；本地服务器无 gzip / 缓存头，线上无内容哈希、无 Service Worker。这直接拖垮「打开第一秒」的体感，也与 README 的描述相反。
2. **渲染管线缺三块基石**：没有有效抗锯齿（`sceneRT` 是 `samples: 0`，`antialias: true` 只作用在几乎无几何的默认帧缓冲）、没有真实光照与阴影（全场景 1 盏 `PointLight`、0 个 `shadowMap`、庭院全是烘焙顶点色的 `MeshBasicMaterial`）、没有贴图维度（0 张 normal/roughness/metalness 贴图，环境贴图是 40 半径渐变球烘出的低频图）。后处理只有 bloom，照片层还独立于合成之外。
3. **输入层只做了「离散触发」，没做「连续操控」**：8 个手势都是开关式彩蛋，关键点零滤波，`pointX/pointY` 只画 2D 拖尾没驱动 3D，捏合只随机弹一张照片，双手缩放没按掌长归一化。用户能「触发」，但不能「操控」。
4. **产品定位停在「可玩的 Demo」，不是「送给具体之人的礼物」**：请帖落款是「为你而备」而不是送礼人；58 条心愿都是通用句；点灯之后进入无限沙盒，没有终章、没有「已签收」回执；访客上传的照片刷新即失；无摄像头/手机用户看不到欢迎卡与手势栏，也触发不了心愿、烟花、流星。
5. **「被感知的完成度」缺失**：字体只声明不加载（跨机器回退到宋体/雅黑）、没有音乐记忆点、没有分享成品（贺卡图/链接预览）、没有 OG 元信息、没有空状态、文案里还有硬编码 `2026` 与「写一句只给她的话」。

---

## 三、本地实测数据（证据基线）

| 指标 | 实测值 | 备注 |
| --- | --- | --- |
| 单帧 draw calls | **410** | 照片层约 120（24 张 × plane+halo 双趟 + 吊线） |
| 单帧 triangles | **785,084** | high 档 |
| 单帧 points / lines | 56,134 / 2,856 | 粒子 + 星点 + 雪 + 尾迹 |
| 几何体 / 纹理 / 着色器程序 | 149 / 44 / 47 | 唯一材质 157 个 |
| 场景对象 | Mesh 117 + InstancedMesh 23 + Points 16 + Sprite 6 + Line 30 + PointLight 1 | 阴影贴图 0 |
| 首屏默认拉取（原始） | **约 17.4 MB** | `vision_wasm_internal.wasm` 9.35 MB + `hand_landmarker.task` 7.64 MB + JS/WASM glue 0.33 MB |
| 首屏默认拉取（gzip 后） | **约 8.6 MB** | 上述两项 gzip 后仍 2.85 MB + 5.72 MB |
| 页面壳资源（gzip） | 约 0.43 MB | HTML 6.6 + CSS 16.8 + app 29.1 + main 65.8 + three 254.6 + 其他约 58 |
| 线上响应头 | `main.js` gzip 68 KB、`app.js` gzip 30 KB、`Cache-Control: max-age=600` | Pages 对 `.wasm/.task` 不压缩 |
| 本地响应头 | 无 `Content-Encoding`、无 `Cache-Control`、无 `ETag` | `server.js` 直接 `fs.readFile` |
| 字体 | `@font-face` 数量 **0** | 声明了 Cormorant Garamond / Noto Serif SC / Outfit，实际回退系统字体 |
| CSS 小字 | `font-size ≤ 10px` 共 **70 处**；`--ivory-faint` 透明度 0.38 | 移动端 toast 仅 8.5px |
| JS 堆 | 24.6 MB | 1440×900 DPR1；DPR2/4K 下 RT 显存估算 141–270 MB |
| 构建打点 | 雪橇 33 ms、预热帧 270 ms、入场后无新增程序 | 这部分工程做得很好 |
| 页面 head | 无 description / OG / Twitter / favicon / canonical / robots / sitemap | 转发只有裸链 |

---

## 四、核心差距清单（按影响排序，均已代码取证）

### A. 渲染与视觉资产

| # | 差距 | 证据 | 一流站点怎么做 |
| --- | --- | --- | --- |
| A1 | **抗锯齿形同虚设** | `main.js:3487` `sceneRT = rt({ depthBuffer: true, samples: 0 })`，3D 场景全部渲染进 sceneRT；`antialias: true` 只作用于默认帧缓冲 | sceneRT 开 WebGL2 MSAA `samples: 4`（或后置 FXAA/SMAA） |
| A2 | **真实光照与阴影缺席** | 全项目仅 `main.js:2091` 一盏 `PointLight`；无 `shadowMap` / `castShadow`；`bakeLight()`（871）把固定方向光烘进顶点色；庭院全部 `MeshBasicMaterial`，雪地是自发光 fbm 着色器 | 主光 + 补光 + HDRI，2048 阴影贴图 + 接触阴影/SSAO，雪地与庭院用受光材质 |
| A3 | **材质缺贴图维度** | 全文件 0 个 normal/roughness/metalness 贴图；唯一 `bumpMap` 是 64px 随机噪点（473–487）；envMap 来自 40 半径渐变球 + 4 个发光球 | 2K–4K HDRI + 扫描级 roughness/normal；挂球加 transmission/ior |
| A4 | **角色资产是「积木人」** | 雪人（988–1056）围巾是 Torus + Box；雪橇（2947–3044）与驯鹿（3049–3078）全是 Sphere/Cylinder/Box/Cone 拼装，无骨骼，奔跑靠整组上下摆（3221–3227） | Blender glTF + 烘焙 AO/法线 + SkinnedMesh |
| A5 | **照片层割裂** | `renderFrame` 照片 pass（3600–3614）在合成后单独上屏，不参与 bloom、不参与 `uReveal` 遮罩、`toneMapped: false`（3854）；相框是 512px 纯平面 canvas | 照片并入场景/合成目标，共享调色与颗粒；相框有厚度/玻璃/高光 |
| A6 | **后处理只有 bloom** | 半/四分之一两级 5 抽头高斯（3407–3419），无 mip 金字塔、无 DOF、无运动模糊、无 LUT/色调分级、无镜头光晕、无 SSAO | mip 链 bloom（Karis 平均）+ 景深 + LUT + 暗角/颗粒/色差 |
| A7 | **动态与镜头语言单薄** | 挂饰只在 `spreadCur` 变化时重算矩阵（781–807）；松树/枝叶无风摆；主题切换 `applyTheme`（1909）瞬时改色无过渡；只有 OrbitControls + 一次性拉回 | 挂饰弹簧滞后、植被顶点风摆、待机镜头漂移、主题 0.6s 插值转场 |
| A8 | **字体未落地** | `styles.css:15–17` 声明三套字体，`@font-face` 为 0 | 自托管 woff2 子集 + `font-display: swap` |

### B. 手势与交互

| # | 差距 | 证据 | 一流做法 |
| --- | --- | --- | --- |
| B1 | **关键点零滤波、无置信度门控** | `classifyHand`（`app.js:380–512`）吃原始 2D 点；只有 `openness/scale/spin` 做 EMA；`minHand*Confidence`（334–336）只是内部阈值，逐帧 score 未读 | One-Euro / EMA 逐点滤波 + 置信度门控 + 预测级平滑 |
| B2 | **连续量断链** | `app.js:647–652` 写入 `pointX/pointY/pinchX/pinchY`，`main.js` 只消费 `openness/pinch(布尔)/ok/scale/spin`；指尖只是 2D 拖尾（819–939）；捏合仅随机弹照片（568–570） | 指尖作 3D 吸引子；捏合抓取-拖动-释放；双手旋转/缩放 |
| B3 | **手势词汇偏彩蛋、缺操作原语** | OK/比耶/点赞/挥手挤在单手靠记忆；无悬停/确认/滑动切主题/合影倒计时/UI 点击；训练师类表仅 6 类（`gesture-learn.js:18–25`），缺 `victory/thumbsup/wave` | 3 连续原语 + 3 彩蛋；Dwell 悬停光标；训练师覆盖全部手势 |
| B4 | **摄像头生命周期缺失** | `cameraClose`（`app.js:1774`）只隐藏面板；`cameraToggle`（1766）只切 class；全项目 `getTracks` 出现 0 次；`facingMode: "user"` 写死（1737）；错误只弹原始 `e.message` | 可真正关闭/切换摄像头、按错误类型给中文指引、`is-live` 状态同步 |
| B5 | **推理与兜底** | `detectForVideo` 同步跑在每个新视频帧（1812–1820），与渲染同挤主线程；触屏只有 OrbitControls + 点照片；`prefers-reduced-motion` 只停 CSS（`styles.css:2934–2952`），3D 照旧；手势栏是不可聚焦的 `div` | Worker + 自适应推理帧率；触屏/键盘覆盖全部核心动作；reduced-motion 覆盖 3D |

### C. 性能与工程

| # | 差距 | 证据 | 影响 |
| --- | --- | --- | --- |
| C1 | **首屏默认加载手势模型** | `app.js:360` 顶层 `loadHandModel()`，与 README「点签收再加载」相反 | 首屏 17.4 MB；漫游路径多等 10–30 s |
| C2 | **传输层零优化** | `server.js:95–104` 无压缩/ETag/Cache-Control；Pages 对 wasm/task 不压缩；无内容哈希，发版后 10 分钟内可能拿旧版 | wasm gzip 可 9.57→2.90 MB、task 7.82→5.82 MB，一刀省 8.7 MB |
| C3 | **4K/DPR2 显存与填充率失控** | DPR 上限固定 2；4K 屏 sceneRT（RGBA16F 66 MB + 深度 33 MB）+ bloom 41 MB + 默认帧缓冲 4×MSAA 约 133 MB；而 MSAA 基本白付 | 4K/集显掉帧；DPR 应改「像素预算」 |
| C4 | **每帧白算的 pass** | `COMPOSITE_FRAG` 的 `rnoise`（3461–3465）reveal 结束后仍每像素计算；`revealBeam` 强度归零后 `visible` 从不置 false（3702–3704）；照片材质 DoubleSide 双趟 120 calls；`SKY_FRAG` 16 次 noise/px | 约 48 个多余 draw call + 2 次全屏 fbm + 一个大圆柱覆盖 |
| C5 | **单文件与零保障** | main.js 4491 行 / app.js 1890 行 / styles.css 3693 行；无测试、无 lint、无 CI、无构建（three 1.29 MB 全量引入，代码不 minify） | 维护成本高、回归靠人工截图 |
| C6 | **细节缺陷** | `removePhoto` 不取消未完成 `photoJobs`；上传照片用完整 data URL 当 localStorage 键（`app.js:1439`）；`server.js` 未包 try（`/%00` 可崩进程）且绑全网卡；`INDEX.md` 未跟踪 | 真实用户可触发的崩溃/丢数据风险 |
| C7 | **SEO 与分享空白** | `index.html:1–19` 只有 `<title>` | 转发是裸链，无预览图 |

### D. 产品体验与内容

| # | 差距 | 证据 | 顶级做法 |
| --- | --- | --- | --- |
| D1 | **送礼人「不在场」** | 请帖落款「—— 圣诞夜 · 为你而备」（`index.html:447`）；58 条心愿是通用句库；题字只有一个称呼（`app.js:237`） | 开场/心愿/终章各出现一次送礼人亲笔话与署名、日期 |
| D2 | **没有结局与回执** | 点灯 6.8 s 后进入无限沙盒（`main.js:2891`），无终章、无「已签收」回执 | 翻完照片或再点「演出」触发终章信 + 落款 + 回信/留念 |
| D3 | **无摄像头/手机用户是二等公民** | `.is-live` 门控（`styles.css:446/3603`）让「直接拆开」的人看不到手势栏与欢迎卡；`showWishQuote` 只由 OK 触发，无摄像头时心愿/烟花/流星不可达 | 触屏手势 + 桌面也有「心愿 / 烟花」按钮；手势模式按需加载 |
| D4 | **没有声音记忆点** | `audio.js` 共 107 行：底噪 + 随机风铃 + 4 个提示音，无旋律、无点灯高潮 | 音乐盒旋律 + 状态化混音（环境层 / 反馈层 / 高潮层） |
| D5 | **无法真正送出定制** | 线上改照片需改仓库 `photos/photos.json`；访客上传只存内存（README 明示）；无 URL 参数、无贺卡导出、无二维码 | `gift.json` / `?to=&from=&theme=`、贺卡 PNG、Web Share、制作器 |
| D6 | **过载与拖沓** | 打开到可操作约 13 s；请帖列 8 条手势；进入后 8 项手势栏 + 14 s 欢迎卡 + 6.8 s 演出；训练师是开发者工具却与「净屏观赏」并列顶栏 | 请帖只讲签收/拆开；手势渐进解锁；训练师收进设置或 `?dev=1` |
| D7 | **可访问性与文案细节** | 70 处 ≤10px 字号、`--ivory-faint` 38%、移动端图标 30px、弹窗无 `role=dialog`/焦点陷阱；硬编码 `2026`（4 处）；「写一句只给她的话」（`index.html:275`）；欢迎卡底部开发黑话「照片丢进项目根目录」（394）；`viewerDesc` 恒定一句（`app.js:1239`） | 正文 ≥12px、对比度 ≥4.5:1、44px 触控、JS 层降级、文案去性别化/去技术化 |

---

## 五、行业标杆对照（调研摘要）

**标杆案例（节选）**：

| 名称 | 强在哪 | 来源 |
| --- | --- | --- |
| Google Santa Tracker | 场景解耦、46 种语言明信片、键鼠/触屏/手柄全输入、旧浏览器降级、自动化测试 | github.com/google/santa-tracker-web |
| NORAD Tracks Santa | Cesium + 3D 地球 + glTF 动画雪橇，年度仪式感，每年约 2000 万访问 | cesium.com/blog/2017/12/05/norad-history/ |
| Take Me To Christmas 2024（Riven） | 选图/选色/写祝福 → 生成可分享卡片，7000+ 卡片被创建寄送；Awwwards SOTD + Developer Award | awwwards.com/sites/take-me-to-christmas-2024 |
| 3D Snow Globe（Ubilabs） | Google Photorealistic 3D Tiles 裁进 Three.js 雪球 + 物理雪，可搜任意地址定制并寄送 | ubilabs.com/en/insights/christmas-2025-3d-snow-globe |
| Kipling 互动圣诞卡（Glitchi） | 视频 + 实时 3D 同步、深度遮挡藏祝福、两周交付、低端机可跑 | glitchi.be/cases/kipling |
| Bruno Simon folio-2025 | 可驾驶 3D 世界、TSL 同源 WebGL/WebGPU、原创配乐 + 完整音效、质量档、MIT 开源含 Blender 源文件 | bruno-simon.com |
| Active Theory v4 / Nomadic Tribe | 交互排版开场、拖拽/长按叙事节奏（SOTD 8.2 / 8.3） | awwwards.com/sites/active-theory-v4 · awwwards.com/sites/nomadic-tribe |
| MediaPipe Hand Landmarker / Move Mirror | 官方 21 关键点、Pixel 6 GPU 12.27 ms；Move Mirror 用摄像头 + 8 万张图实时匹配姿势 | ai.google.dev/edge/mediapipe/solutions/vision/hand_landmarker/web_js · experiments.withgoogle.com/move-mirror |
| 开源同类（Timo8848 / moleculemmeng / anvaka） | 532★ / 1323★ / 2497★；Timo8848 有 3 手势 + 照片 + Save Image + `?demo=1` + 个位数 draw call，并明确「拒绝摄像头仍可玩」 | github.com/Timo8848/gesture-Christmas_tree-3d_with_photo · github.com/moleculemmeng020425/christmas-tree · github.com/anvaka/atree |

**「最强」的 8 个定义性特征**：

1. **美术统一性优先于多边形数量**（WILD 维也纳插画、Bruno Simon 自建世界）。
2. **声音是叙事骨架**（Bruno Simon 原创配乐 + 状态化环境音；Incredibox 7 声部循环叠加）。
3. **情绪曲线靠剧本**（digitalists 先写剧本再搭 3D 剧场；Nomadic Tribe 用拖拽/长按控制节奏）。
4. **分享闭环**（Riven 7000+ 卡片、Kipling 个性化祝福、Ubilabs 可寄送雪球——都产出「可送人的成品」）。
5. **概念/内容先行**（Weird Christmas 用真实古董贺卡，内容分高于设计分）。
6. **工程兜底与跨端**（Santa Tracker 46 语言 + 旧浏览器降级；Timo8848 拒绝摄像头仍可玩）。
7. **仪式感与运营节奏**（WILD 每日解锁新装饰；NORAD 每年固定回归）。
8. **可访问性是行业洼地**：Awwwards 开发者奖 accessibility 普遍 5.2–6.8，也是最容易超过平均线的维度。

**结论**：商业奖级的「最强」= 大团队资产 + 原创音乐 + 长期运营，个人复刻边际收益极低。最划算的路线是 **「单点极致 + 完整闭环」**：手势与情感叙事做到开源同类之上、SOTD 入围线的体验密度；停止线是不追写实模型、大编制配乐、多语言与年度运营，用风格化与程序化替代。

---

## 六、怎么做：三档路线图

### P0 · 一周内（低成本高收益，先补「体感欠债」）

| 优先级 | 动作 | 涉及 | 预期收益 |
| --- | --- | --- | --- |
| P0-1 | **延迟加载手势模型**：删 `app.js:360` 顶层调用，改到点「签收礼物」时加载；demo 路径完全不拉；按钮 hover/触摸时预热 | `app.js:328–360`、`startCamera` | 首屏 17.4 MB → 约 0.43 MB（文本 gz），请帖出现时间从数十秒降到 1–2 s；与 README 描述一致 |
| P0-2 | **server.js 补 gzip/br + ETag + Cache-Control + HEAD**，`listen(PORT, "127.0.0.1")`、`fs` 包 try；线上把 `photos/` 转 WebP | `server.js` | 本地 wasm+task 17.2 MB → 约 8.7 MB；重复访问 0 传输；修 `%00` 崩溃 |
| P0-3 | **渲染白送优化**：reveal 结束 `revealBeam.visible = false`；`COMPOSITE_FRAG` 用 `if (uReveal < 1.0)` 包住 `rnoise`；照片材质 `forceSinglePass = true`；`dpr` 改像素预算 `min(devicePixelRatio, tier.dpr, sqrt(2.2e6/(w*h)))` | `main.js:3421–3465`、`3702`、`renderFrame` | 省约 48 draw call、2 次全屏 fbm、大圆柱覆盖与大量显存 |
| P0-4 | **修抗锯齿**：`sceneRT` 按档位 `samples: 4/2/0`（WebGL2），最低档加 FXAA | `main.js:3487` | 挂球/礼盒/雪人/栅栏边缘立即干净，性价比最高的画质补丁 |
| P0-5 | **合成后处理补全**：暗角、动态颗粒、轻微色差、split-tone 各 3–4 行；照片层并入合成（最后画、关深度、共享调色/遮罩） | `COMPOSITE_FRAG`、`renderFrame` | 消除「贴纸感」与照片层割裂 |
| P0-6 | **字体落地**：自托管 3 个子集 woff2 + `font-display: swap` | `styles.css`、新增 `fonts/` | 跨机器排版一致，美术统一性立升一档 |
| P0-7 | **补 head 元信息**：description、OG/Twitter、canonical、复用品牌 SVG 做 favicon、robots.txt | `index.html` | 转发有卡片，分享不再白屏 |
| P0-8 | **扶正无摄像头/手机用户**：`.is-live .welcome-card.is-visible` → `.welcome-card.is-visible`；右下加「心愿」「烟花」按钮；欢迎卡底部开发黑话改掉 | `styles.css:3603`、`index.html`、`app.js` | 直接拆开的人也能经历心愿与高潮 |
| P0-9 | **文案修正**：`2026` 改动态或去掉；「写一句只给她的话」→「写给 TA 的落款」；请帖落款留送礼人署名位；空状态文案 | `index.html:42/117/275/297/394/414/447`、`app.js:1239` | 收礼人视角的尊重与完整 |
| P0-10 | **修 3 个真 bug**：`removePhoto` 清 `photoJobs` 并 `bitmap.close()`；上传照片 caption 键改 id 而非 data URL；`server.js` try/HEAD | `main.js:3937`、`app.js:1439/1538`、`server.js:97` | 消除真实可触发崩溃/丢数据 |

### P1 · 2–4 周（体验跃迁，从「能玩」到「被记住」）

1. **光照重构 + HDRI**：月光 `DirectionalLight`（2048 阴影）+ 树顶 `PointLight` + `HemisphereLight`；庭院改 `MeshStandardMaterial`（`bakeLight` 保留作 AO 乘项）；雪地接入真实光照；换 2K/4K HDRI 经 PMREM 替换 `buildEnvironment()`。
2. **输入升级**：One-Euro 滤波（minCutoff≈1.2、beta≈0.04）+ 置信度门控；`pointX/pointY` 转 NDC 驱动粒子 3D 吸引子；捏合改为抓取-拖动-释放照片；双手按掌长归一化做缩放/旋转；`drawTrail` 改用 `leadHandIdx`。
3. **手势收敛与训练师补全**：收敛为「握拳/张开、旋掌、指尖」三个连续原语 + OK/比耶/点赞/挥手彩蛋；训练师类表补 `victory/thumbsup/wave` 并屏蔽规则双触发；加留一法准确率与混淆矩阵。
4. **音频三层**：`audio.js` 加音序器合成五声版《Jingle Bells》《Silent Night》，三态「环境音 / 音乐盒 / 静音」，点灯时 8 小节高潮；环境底噪 + 事件反馈 + 音乐层经增益节点自适应混入。
5. **让送礼人在场**：新增 `gift.json`（称呼 / 署名 / 日期 / 一段话 / 专属心愿 / 主题），OK 优先抽专属心愿再回落 58 条通用库；支持 `?to=&from=&theme=` 覆盖；请帖、主屏题字、终章各出现一次署名。
6. **终章与回执**：新增 `playFinale()`——翻到最后一张照片或再次点「演出」触发约 20 秒终章（全灯 + 雪橇 + 一封信展开 + 落款 + 「回一封信 / 保存这一刻」）；canvas 生成贺卡 PNG，接 Web Share API。
7. **摄像头生命周期**：`cameraClose`/`pagehide` 调 `track.stop()` 并暂停推理；加「关闭摄像头」「切换前后摄」；按 `e.name` 给中文指引；同步 `.camera-panel.is-live`。
8. **上传照片持久化**：IndexedDB 存压缩后 blob（非 localStorage data URL）。
9. **可访问性**：JS 读 `prefers-reduced-motion` 关自动演出与长动画；相册/大图加 `role="dialog"` 与焦点陷阱；正文/手势栏/toast 字号提到 11–12px；`--ivory-faint` 提到 0.55；移动端图标 ≥40px。
10. **测试与 CI 门禁**：`classifyHand`、`deriveCaption`、`layoutPhotos` 等抽纯函数 → Vitest；Playwright 冒烟断言「首屏 < 1 MB、0 console error、不点签收不请求 .wasm/.task」；GitHub Actions 跑 `node --check` + lint + test + size-limit。

### P2 · 1–2 月（结构性升级，可选）

1. **轻构建**：Vite/esbuild 只做打包 + minify + 内容哈希 + chunk 拆分（MediaPipe 独立 chunk 点击才载），Pages 设 immutable 缓存；main.js gz 67→约 45 KB，three 按需 import 再省约 30%。
2. **MediaPipe 入 Worker**：传 `ImageBitmap`/OffscreenCanvas，推理可配 15/30 fps，主线程不再被同步推理卡住。
3. **照片层合批**：相框/光晕改 InstancedMesh 或 2048 图集，显存 45→约 16 MB、draw call 120→约 26。
4. **模块拆分**：main.js 拆 `src/scene/*` + `src/shaders/*`，app.js 拆 `src/ui/*` + `src/vision/*`，状态收敛进 store 分片。
5. **真 PWA**：Service Worker 预缓存指纹资源 + manifest + 图标，让「完全离线」可验证。
6. **资产管线（风格化路线）**：Blender 制作雪人/圣诞老人/雪橇/驯鹿 glTF（烘焙 AO/法线 + 驯鹿骨骼动画 + LOD），GLTFLoader + Draco/Meshopt 替换拼装；挂球加 transmission/ior。
7. **后处理升级**：bloom mip 金字塔（5 级 down/up、Karis 平均）+ Bokeh DOF + SMAA + LUT + 镜头光晕；主题 0.6s 颜色插值转场、挂饰弹簧滞后、植被顶点风摆、待机镜头漂移。
8. **礼物制作器**：`create.html` 填称呼/署名/三句话/照片/主题/音乐 → 生成分享链接或导出 `gift.json + photos/`。

---

## 七、如果只能做 5 件事

1. **把 17.4 MB 移出首屏 + 压缩缓存**（P0-1、P0-2）——打开速度从数十秒到 1–2 秒，全局收益最大的一刀。
2. **渲染三补丁：有效 MSAA/FXAA + 合成后处理（暗角/颗粒/色差）+ 照片并入合成 + HDRI**（P0-4、P0-5、P1-1）——直接消除「廉价感」，把夜景从贴纸变成有光的场景。
3. **输入升级：One-Euro 滤波 + 连续量接 3D + 捏合拖拽 / 双手缩放**（P1-2）——从「能触发」变成「能操控」。
4. **让送礼人在场 + 终章回执**（P1-5、P1-6）——把 Demo 变成一份真正送出去的礼物：署名、专属心愿、一封信、贺卡 PNG。
5. **声音记忆点 + 无摄像头完整可玩 + 分享卡**（P1-4、P0-8、P0-7）——旋律、按钮兜底与 OG/贺卡，补齐「被感知的完成度」。

---

## 八、目标标尺：追到什么程度最划算

- **礼物路线（推荐作为主目标）**：目标不是获奖，而是「收礼人在 10 分钟内被击中」。达标线：打开 ≤2 s 看到请帖；签收后 3.4 s 光幕揭示；点灯 + 终章有署名与亲笔话；无摄像头也能触发全部效果；手机可完整经历；可保存一张贺卡。**完成 P0 + P1 的第 1、4、5、6 项即可达到。**
- **作品路线（有余力再做）**：目标开源同类第一梯队 + Awwwards 提名线。达标线：P0 + P1 全部 + P2 的 1、3、6、7。综合评分可从 5.5 提到约 7.5。
- **不建议追的**：写实扫描级角色资产、大编制原创配乐、多语言、年度运营、全球 CDN——边际收益低且不可持续；用风格化、程序化与单点极致替代。

> 与其做一个「更小的 Santa Tracker」，不如做「只有这棵树能给的 3 分钟」。

---

## 九、修复进展（2026-12-19 落地记录）

本轮按第六节路线图逐条修复，详细实现与实测数据见 `OPTIMIZATION.md` 第二十节。状态：✅ 已完成 / ◐ 部分完成（说明见备注）。

### P0（全部完成）

| 编号 | 状态 | 落地位置与要点 |
| --- | --- | --- |
| P0-1 延迟加载手势模型 | ✅ | `app.js` 顶层调用删除，`ensureHandModel()` 只在 `startCamera()` 点击后触发；E2E 断言 demo 路径零 `.wasm/.task/vision_bundle` 请求 |
| P0-2 服务端生产化 | ✅ | `server.js`：`PORT/HOST`、br+gzip 懒加载预压缩与内存缓存、弱 ETag/304、分级 `Cache-Control`、HEAD/405、`%00`/越界/点开头路径防护、fs 全 try/catch |
| P0-3 渲染白送优化 | ✅ | `revealBeam.visible=false`、揭示分支条件化（`rnoise` 只在揭示期间算）、照片 `forceSinglePass`、无照片跳过照片 pass、DPR 像素预算（2.6e6） |
| P0-4 抗锯齿 | ✅ | `sceneRT` 按档位 4×/2×/0 MSAA（WebGL2），低档 `COMPOSITE_FRAG` 内置 FXAA |
| P0-5 合成后处理 | ✅ | 暗角、动态颗粒、边缘色差、分离色调；照片层保持独立 pass（不改其原色与清晰度） |
| P0-6 字体落地 | ✅ | `fonts/` 5 个 latin woff2 自托管 + preload + `font-display: swap`，移除 Google Fonts；中文走系统衬线栈 |
| P0-7 head 元信息 | ✅ | description / theme-color / robots / OG / Twitter / canonical / `favicon.svg` / `robots.txt` |
| P0-8 无摄像头用户扶正 | ✅ | 去 `.is-live` 门控；`#quick-actions`（许个愿 / 放烟花 / 收下祝福）；欢迎卡去黑话 |
| P0-9 文案修正 | ✅ | `[data-year]` 动态年份；「写给 TA 的落款」；`#invite-sign` / `#invite-to`；空状态 `#gallery-empty`；`viewerDesc` 动态生成 |
| P0-10 三个真 bug | ✅ | `main.js` 取消/回收 `photoJobs` 与位图；上传标题按 id 持久化；`server.js` try/HEAD |

### P1（主体完成）

| 方向 | 状态 | 说明 |
| --- | --- | --- |
| 输入质量 | ✅ | One-Euro 滤波 + 置信度门控 + `window.__xmasPointer` 连续量接 3D（粒子吸引子 / 树旋转）+ `drawTrail` 用 `leadHandIdx` |
| 手势训练师 | ✅ | 类表补 `victory / thumbsup / wave`，ML 接管时规则引擎不再双触发 |
| 摄像头生命周期 | ✅ | `track.stop()`、前后置切换、中文错误指引、页面隐藏暂停 |
| 音频 | ✅ | 三层音乐盒（低音铺底 + 3/4 拍旋律 + 铃音点缀） |
| 送礼人在场 | ✅ | `?to=&from=&msg=` 与 `gift.json` 覆盖请帖称呼 / 落款 / 题字 |
| 终章 + 贺卡 | ✅ | `playFinale()` + `__xmasCapture()` + 2D canvas 贺卡 PNG |
| 持久化 | ✅ | 上传照片 Blob 与题字存 IndexedDB，配额异常降级 |
| 可访问性 | ✅ | 焦点陷阱 / Esc / 焦点归还、`prefers-reduced-motion`、字号 ≥11px、触控 ≥40px、对比度、`noscript` |
| 视觉资产 | ◐ | 程序化环境贴图由 4 块灯板扩到 13 块 + 三盏真实光源；**未引入外部 HDRI 文件**（保持零外部请求）；**未开阴影贴图**（雪地 / 雪人 / 松树是烘焙顶点色 + 自定义着色器，无受影面，开阴影只多一趟阴影渲染） |
| 次级运动 | ✅ | 挂饰微风摆动、待机镜头呼吸漂移、手势吸引子；主题换色仍是瞬时切换（未做颜色插值转场） |
| 测试与 CI | ✅ | Vitest 18 项 + Playwright 3 项 + GitHub Actions（unit / e2e） |

### P2（第二轮的进展见第十节）

Vite / esbuild 打包与内容哈希、MediaPipe Worker 化、照片合批、模块拆分、glTF 资产、bloom mip + DOF + LUT 仍留作后续；PWA、礼物制作器、主题转场、动态分辨率、照片工作流增强已在第二轮完成。其中构建化会改变 GitHub Pages 的部署形态（当前从 main 根目录直接托管、零构建），需要单独立项。

---

## 十、第二轮进展（2026-12-19，P2 级体验补完）

详细实现与实测数据见 `OPTIMIZATION.md` 第二十一节。状态：✅ 已完成 / ◐ 部分完成 / ⬜ 仍留后续。

| 方向 | 状态 | 说明 |
| --- | --- | --- |
| PWA（可安装 + 离线） | ✅ | `manifest.webmanifest` + 3 个自绘 PNG 图标（`scripts/gen-icons.mjs` 零依赖生成）+ `sw.js`（25 项预缓存、导航离线回退、图片缓存优先、SWR、不拦截 wasm/task/api）+ `offline.html` + `#btn-install` + 安装/独立窗口安全区样式；服务端 `sw.js` no-cache + `Service-Worker-Allowed` |
| 礼物制作器 | ✅ | `maker.html / maker.js / maker.css`：表单 + 四主题色卡 + 实时请帖预览 + 专属链接生成 + 复制 / 草稿 / 重置，与主站 `?theme=&to=&from=&msg=` 完全对接 |
| 主题转场 | ✅ | 换主题 0.9 秒逐字段颜色插值（`themeBlend` + `paintThemeColors`），贴图按主题缓存；`?theme=` 链接自带主题；`prefers-reduced-motion` 下瞬时切换 |
| 动态分辨率 | ✅ | `quality.scale` 1 → 0.86 → 0.72 先降渲染比例，再降画质档；`applyDpr()` 同步所有 `uDpr` 与雪橇尾迹；像素预算 2.6e6 |
| 画面质感 | ✅ | 新增透明颗粒叠加层 `matOverlay` 贯通照片层；合成颗粒下调；WebGL 上下文丢失 / 恢复保护 |
| 照片工作流 | ✅ | 整页拖拽 / `Ctrl+V` 粘贴上传；上传前压缩（1600px / 1.5MB / JPEG 0.86）；按日期自动中文标题；HEIC / AVIF 明确提示 |
| 大图与分享 | ✅ | 幻灯片自动播放（3.5s）、`D` 下载、回忆面板「分享这份礼物」（系统分享优先、剪贴板兜底） |
| 快捷键速查 | ✅ | `?` / `H` 浮层，接入焦点陷阱与 Esc |
| 测试与 CI | ✅ | Vitest 18 → 34 项；Playwright 3 → 5 项（新增 SW 离线回退与 manifest 用例）；`lint:js` 纳入 `sw.js` / `maker.js` |
| 打包与内容哈希 | ⬜ | 仍为零构建原生 ES Module；Pages 从 main 根目录直接托管，构建化需单独立项（注意 Service Worker 缓存版本随资源变更递增） |
| MediaPipe Worker 化 | ⬜ | 推理仍在主线程 rAF 内节流执行；Worker + OffscreenCanvas 可进一步隔离掉帧，但改动面大 |
| 照片合批 | ⬜ | 每张照片仍是独立网格 + 贴图，24 张规模下绘制调用可接受 |
| 模块拆分 | ⬜ | `main.js` 约 4900 行、`app.js` 约 3500 行，按场景 / 后处理 / UI 拆分可读性更好但风险高 |
| 外部 HDRI / glTF 资产 | ⬜ | 保持零外部资源与程序化几何，不引入二进制资产 |
| bloom mip + DOF + LUT | ⬜ | 现有两级 bloom + ACES 已够用，景深与 LUT 属锦上添花 |

**离「最强」还剩什么**：工程上，构建化 + 内容哈希、MediaPipe Worker、模块拆分是最后三块硬骨头；体验上，离线时的默认照片清单（`photos/photos.json` 未预缓存，离线打开树在但默认照片为空，已看过的图仍走缓存）、iOS Safari 无安装按钮（系统限制）、手势在极端光照下的鲁棒性（依赖 MediaPipe 模型本身）是已知边界。

---

## 十一、第三轮进展（2026-12-19，离线完整化 / 二维码分享 / 生产构建 / 精简模式）

详细实现与实测数据见 `OPTIMIZATION.md` 第二十二节。状态：✅ 已完成 / ◐ 部分完成 / ⬜ 仍留后续。

| 方向 | 状态 | 说明 |
| --- | --- | --- |
| 离线完整相册 | ✅ | `sw.js` 升至 `xmas-v2`，PRECACHE 25 → 51 项（新增 `vendor/qrcode/qrcode.js`、`photos/photos.json` 与 24 张默认照片约 2.5MB）；断网刷新后默认相册完整可用，E2E 验证离线可取清单与照片 |
| SW 更新提示 | ✅ | `#sw-update` 仅在有 controller 且新 worker 就绪时显示，点击 `SKIP_WAITING` + `controllerchange` 刷新；首次安装不提示 |
| iOS 安装引导 | ✅ | iOS Safari（排除微信/QQ/第三方壳）显示安装入口并弹出「分享 → 添加到主屏幕」图文弹层，焦点陷阱 / Esc / 遮罩 / 滚动锁定齐全 |
| 二维码分享 | ✅ | vendor `qrcode-generator` 2.0.4（MIT，离线）；制作器输出二维码卡片 + 下载 PNG；主站分享弹层含二维码 / 链接 / 复制 / 系统分享；jsQR 独立反解与链接逐字一致 |
| 生产构建 + 内容哈希 | ✅ | `npm run build`（esbuild 0.28.2）：app/styles/maker 四个入口 8 位内容哈希、HTML 重写、`sw.js` 版本与预缓存映射（47 项）、`build-manifest.json` 可复现；`dist/` 可浏览器运行；CI 增加构建步骤；**部署形态仍为 main 根目录零构建**，dist 为可选产物 |
| 精简模式 | ✅ | `?lite=1`：低档 + 关自动降档 + 渲染比例 0.85 + 停自动烟花/流星/雪橇/风摆/漂移；实测场景完整 0 错误 |
| 帧循环分配 | ✅ | 复用 Set / Color 临时对象，雪橇尾迹发射去闭包 |
| 测试与 CI | ✅ | Vitest 34 → 43 项（新增构建测试 6 项与 PWA 新契约）；Playwright 5 → 12 项（PWA 3 + 新功能 6 + 冒烟 3） |
| MediaPipe Worker 化 | ⬜ | 推理仍在主线程 rAF 内节流执行；Worker + OffscreenCanvas 可进一步隔离掉帧，但 MediaPipe 的 DOM 依赖与验证成本高，暂留后续 |
| 照片合批 | ⬜ | 每张照片仍是独立网格 + 贴图，24 张规模下绘制调用可接受 |
| 模块拆分 | ⬜ | `main.js` 约 4900 行、`app.js` 约 3900 行；已有 esbuild 打包能力，后续可按场景 / 后处理 / UI 渐进拆分 |
| 外部 HDRI / glTF 资产 | ⬜ | 保持零外部资源与程序化几何，不引入二进制资产 |
| bloom mip + DOF + LUT | ⬜ | 现有两级 bloom + ACES 已够用，景深与 LUT 属锦上添花 |
| 线上部署切换到 dist | ⬜ | 生产构建已就绪，但把 GitHub Pages 切到 Actions 产物需要改仓库 Pages 设置与部署流水线，风险高，留待单独决策（当前线上仍是 main 根目录零构建，功能与 dist 一致） |

**离「最强」还剩什么**：构建能力已补齐（可选 dist 产物 + CI 验证），最后两块工程硬骨头是 MediaPipe Worker 化与模块拆分；体验上，手势在极端光照 / 遮挡下的鲁棒性取决于 MediaPipe 模型本身，iOS 安装引导已补但真机菜单文案会随系统版本略有差异，二维码已用 jsQR 独立反解验证。
