// 使われていない変数・関数・import を TypeScript の検査 (--noUnusedLocals) で探す (0.308 で作った)。
//   node tools/unused.mjs          (ファイル別の件数と一覧)
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { root } from './assemble.mjs';

let out = '';
try { execFileSync(process.execPath, [path.join(root, 'node_modules/typescript/bin/tsc'), '-p', path.join(root, 'tsconfig.json'), '--pretty', 'false', '--noUnusedLocals'], { encoding: 'utf8', maxBuffer: 1 << 26 }); }
catch (e) { out = (e.stdout || '') + (e.stderr || ''); }
// 使われていないものの指摘の番号だけを拾い、ファイル:行 の形にする
const lines = out.split('\n').filter(l => / error TS(6133|6192|6196|6198|6199|6205)/.test(l)).map(l => l.replace(/\((\d+),\d+\)/, ':$1'));
const by = {};
for (const l of lines) { const f = l.split(':')[0]; by[f] = (by[f] || 0) + 1; }
console.log('使われていないもの ' + lines.length + ' 件');
for (const [k, v] of Object.entries(by).sort((a, b) => b[1] - a[1])) console.log(String(v).padStart(5) + '  ' + k);
for (const l of lines) console.log(l.slice(0, 160));
