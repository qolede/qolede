// 1 つのファイルについて、厳しい検査 (【変更 0.353】--strictNullChecks。0.352 までは --noImplicitAny) の指摘を、元の行と並べて出す (型を手で書くときの手元の一覧)。
//   node tools/strict-lines.mjs src/cad-engine/sxf-p21.ts
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { root } from './assemble.mjs';

const target = process.argv[2].replaceAll('\\', '/');
let out = '';
try { execFileSync(process.execPath, [path.join(root, 'node_modules/typescript/bin/tsc'), '-p', path.join(root, 'tsconfig.json'), '--pretty', 'false', '--strictNullChecks'], { encoding: 'utf8', maxBuffer: 1 << 27 }); }
catch (e) { out = (e.stdout || '') + (e.stderr || ''); }
const lines = fs.readFileSync(path.join(root, target), 'utf8').split('\n');
const seen = new Map();
// tsc の指摘のうち、そのファイルのものを行ごとにまとめる (型の無い所の決まり文句は短くする)
for (const l of out.split('\n')) {
  const m = /^(.+?)\((\d+),\d+\): error (TS\d+): (.*)$/.exec(l);
  if (!m || m[1] !== target) continue;
  const n = +m[2];
  if (!seen.has(n)) seen.set(n, []);
  seen.get(n).push(m[4].replace(/ implicitly has an? '?any(\[\])?'? type\.?/, '').replace(/^Parameter /, '').slice(0, 60));
}
console.log(seen.size + ' 行');
for (const [n, msgs] of [...seen].sort((a, b) => a[0] - b[0])) console.log(String(n).padStart(5) + ' | ' + msgs.join('; ') + ' | ' + lines[n - 1].trim().slice(0, 150));
