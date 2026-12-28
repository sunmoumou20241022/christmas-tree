# 第三方依赖声明 / Third-Party Notices

本项目使用了以下第三方开源组件。它们的版权与许可归各自所有者所有，在此表示感谢。

## Three.js

- **版本**：r160（本地文件 `vendor/three/`）
- **许可**：MIT License
- **版权**：Copyright © 2010-2024 three.js authors
- **主页**：https://threejs.org/
- **用途**：WebGL 3D 场景、跨江水面平面反射（Reflector）、辉光后处理（EffectComposer / UnrealBloomPass / OutputPass）与相机轨道控制（OrbitControls，位于 `vendor/three/addons/`）。

## MediaPipe Tasks Vision

- **版本**：0.10.21（本地文件 `vendor/mediapipe/`）
- **许可**：Apache License 2.0
- **版权**：Copyright © Google LLC
- **主页**：https://ai.google.dev/edge/mediapipe
- **许可证全文**：https://www.apache.org/licenses/LICENSE-2.0
- **用途**：浏览器端本地手部关键点检测（Hand Landmarker）。摄像头画面仅在本地浏览器实时处理，不上传任何服务器。

## hand_landmarker.task 模型

- **来源**：Google MediaPipe 官方预训练手部关键点模型
- **许可**：Apache License 2.0
- **说明**：模型文件仅用于浏览器端本地推理，随项目一同分发以便离线使用。

---

上述第三方组件的原始版权声明与许可条款仍然有效。本项目自己的源代码采用 [MIT License](./LICENSE)。
