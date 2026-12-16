#!/usr/bin/env node
/**
 * 从 app.html 提取核心算法段 → kernel/core.generated.js（可重复、可审计）。
 * 来源：app.html 中 6363-25678 行（const 应用脚本段，含全部确定性算法模块）。
 * 前端剥壳后，此脚本用于从旧版前端一次性提取算法内核；之后算法在服务端独立演进。
 *
 * 用法: node kernel/extract-core.mjs [app.html 路径]
 */
import fs from 'fs';
import path from 'path';

const APP = process.argv[2] || '/workspace/agi-engine-landing/app.html';
const OUT = path.join(path.dirname(new URL(import.meta.url).pathname), 'core.generated.js');
const START_MARK = 'AGI Engine v3.0 — First-Principles Optimized'; // 核心段起始标志
const END_MARK = '<!-- analytics.js inlined -->';

const raw = fs.readFileSync(APP, 'utf-8');
const lines = raw.split('\n');

// 定位核心 <script> 段：含 START_MARK 的 <script> 到其后第一个 </script>
let begin = -1, end = -1;
for (let i = 0; i < lines.length; i++) {
  if (begin < 0 && lines[i].includes(START_MARK)) {
    // 向上找最近的 <script>
    for (let j = i; j >= 0; j--) { if (lines[j].trim() === '<script>') { begin = j + 1; break; } }
  }
  if (begin >= 0 && end < 0 && i > begin && lines[i].trim() === '</script>') { end = i; break; }
}
if (begin < 0 || end < 0) { console.error('定位核心脚本段失败'); process.exit(1); }

const core = lines.slice(begin, end).join('\n');
fs.writeFileSync(OUT, core, 'utf-8');
console.log(`提取完成: ${OUT}`);
console.log(`源行 ${begin + 1}-${end} | ${core.split('\n').length} 行 | ${Buffer.byteLength(core)} 字节`);

// 同时生成 ESM 版：把所有顶层大写 const/var/let 声明导出为模块（供 Worker import）
const exported = core.split('\n').map((l) => {
  if (/^(const|var|let)\s+[A-Z][A-Za-z0-9_]*\s*=/.test(l)) return 'export ' + l;
  return l;
}).join('\n');
const MJS = path.join(path.dirname(OUT), 'core.module.mjs');
fs.writeFileSync(MJS, exported, 'utf-8');
console.log(`ESM 导出完成: ${MJS} (${(exported.match(/^export /gm)||[]).length} 个导出)`);
