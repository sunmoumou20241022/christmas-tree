#!/usr/bin/env node
// 逐个对核心脚本执行 `node --check`，任一失败则以非 0 退出码退出。
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const targets = [
  "app.js",
  "js/scene.js",
  "js/city.js",
  "js/water.js",
  "js/lanterns.js",
  "js/fireworks.js",
  "js/sky.js",
  "js/audio.js",
  "js/gestures.js",
  "js/poster.js",
  "server.js",
  "sw.js",
];

let failed = 0;
for (const rel of targets) {
  const abs = path.join(root, rel);
  if (!fs.existsSync(abs)) { console.warn(`skip ${rel}`); continue; }
  const r = spawnSync(process.execPath, ["--check", abs], { encoding: "utf8" });
  if (r.status === 0) console.log(`ok   ${rel}`);
  else { failed++; console.error(`FAIL ${rel}\n${r.stderr || ""}`); }
}
if (failed > 0) process.exit(1);
console.log(`\nAll ${targets.length} files passed syntax check.`);
