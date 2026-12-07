// 21 回目のレビュー: Excel の .Text (excel-out.tsv) と、アプリの表示形式 (numfmt.mjs = src/office-core/numfmt.ts を 1 つにしたもの) の食い違いだけを書き出す
// 使い方: node compare.mjs <excel-out.tsv のあるフォルダ>  → そのフォルダに diff-1391.tsv
import { readFileSync, writeFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { NumFmt } from './numfmt.mjs';
const here = dirname(fileURLToPath(import.meta.url));
const dir = process.argv[2] || here;
const cases = JSON.parse(readFileSync(join(here, 'cases.json'), 'utf8'));
const lines = readFileSync(join(dir, 'excel-out.tsv'), 'utf8').replace(/^﻿/, '').split(/\r?\n/);
const out = [lines[0]];
let n = 0, same = 0;
for (const l of lines.slice(1)) {
  if (!l) continue;
  const [i, j, ...rest] = l.split('\t');
  const ex = rest.join('\t');
  const f = cases.fmts[+i], v = cases.vals[+j];
  let q; try { q = NumFmt.format(v, f, {}).text; } catch (e) { q = 'EXC ' + e.message; }
  q = q.replace(/\t/g, '\\t').replace(/\r?\n/g, '\\n');
  n++;
  if (q === ex) { same++; continue; }
  out.push(JSON.stringify(f) + '\t' + JSON.stringify(v) + '\tX=' + JSON.stringify(ex) + '\tQ=' + JSON.stringify(q));
}
out.splice(1, 0, 'cases ' + n + ' same ' + same + ' diff ' + (n - same));
writeFileSync(join(dir, 'diff-1391.tsv'), out.join('\n') + '\n');
console.log(out[1]);
