#!/usr/bin/env node
/**
 * 生成 PWA 烟花图标（深蓝夜色底 + 金色烟花绽放 + 江面倒影弧线）：
 *   icons/icon-192.png, icons/icon-512.png, icons/maskable-512.png
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const { chromium } = require("@playwright/test");

const svg = fs.readFileSync(path.join(root, "favicon.svg"), "utf8");
const browser = await chromium.launch({ headless: true, channel: "chromium", args: ["--use-gl=angle", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
try {
  for (const { file, size, maskable } of [
    { file: "icon-192.png", size: 192, maskable: false },
    { file: "icon-512.png", size: 512, maskable: false },
    { file: "maskable-512.png", size: 512, maskable: true },
  ]) {
    const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
    const inner = size * (maskable ? 0.78 : 1);
    const sizedSvg = svg.replace("<svg ", `<svg width="${inner}" height="${inner}" `);
    const html = `<!doctype html><html><body style="margin:0;width:${size}px;height:${size}px;overflow:hidden;background:${maskable ? "#050b1a" : "transparent"};display:flex;align-items:center;justify-content:center">${sizedSvg}</body></html>`;
    await page.setContent(html);
    await page.screenshot({ path: path.join(root, "icons", file), omitBackground: !maskable });
    await page.close();
    console.log(`generated icons/${file} (${size}x${size})`);
  }
} finally {
  await browser.close();
}
