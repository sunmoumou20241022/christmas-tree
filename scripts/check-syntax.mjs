#!/usr/bin/env node
// 逐个对核心脚本执行 `node --check`，任一失败则以非 0 退出码结束。
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const targets = ["app.js", "main.js", "audio.js", "gesture-learn.js", "server.js"];

let failed = 0;
for (const rel of targets) {
  const abs = path.join(root, rel);
  const r = spawnSync(process.execPath, ["--check", abs], { encoding: "utf8" });
  if (r.status === 0) {
    console.log(`ok   ${rel}`);
  } else {
    failed++;
    console.error(`FAIL ${rel}`);
    if (r.stderr) console.error(r.stderr.trim());
  }
}

if (failed > 0) {
  console.error(`\n${failed} file(s) failed syntax check`);
  process.exit(1);
}
console.log(`\nAll ${targets.length} files passed syntax check.`);
