// 21 回目のレビュー (2 回目): excel-out2.tsv とアプリの表示形式 (numfmt.mjs) の食い違いを、書式ごとの件数と見本 (最大 4 つ) にまとめる。
// 使い方: node compare2.mjs <excel-out2.tsv のあるフォルダ>  → そのフォルダに diff2-all.tsv (全部) と diff2-summary.txt (まとめ)
import { readFileSync, writeFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { NumFmt } from './numfmt.mjs';
const here = dirname(fileURLToPath(import.meta.url));
const dir = process.argv[2] || here;
const cases = JSON.parse(readFileSync(join(here, 'cases2.json'), 'utf8'));
const lines = readFileSync(join(dir, 'excel-out2.tsv'), 'utf8').replace(/^﻿/, '').split(/\r?\n/);
const all = [], by = new Map();
let n = 0, same = 0;
for (const l of lines.slice(1)) {
  if (!l) continue;
  const [i, j, ...rest] = l.split('\t');
  let ex = rest.join('\t');
  if (/^#{8,}$/.test(ex)) ex = '#…';
  const f = cases.fmts[+i], v = cases.vals[+j];
  let q; try { q = NumFmt.format(v, f, {}).text; } catch (e) { q = 'EXC ' + e.message; }
  q = q.replace(/\t/g, '\\t').replace(/\r?\n/g, '\\n');
  n++;
  if (q === ex) { same++; continue; }
  const row = JSON.stringify(v) + ' X=' + JSON.stringify(ex) + ' Q=' + JSON.stringify(q);
  all.push(JSON.stringify(f) + '\t' + row);
  let a = by.get(f); if (!a) by.set(f, a = []); a.push(row);
}
const sum = [lines[0], 'cases ' + n + ' same ' + same + ' diff ' + (n - same)];
for (const [f, a] of by) sum.push('[' + a.length + '] ' + JSON.stringify(f) + ' :: ' + a.slice(0, 4).join(' | '));
writeFileSync(join(dir, 'diff2-all.tsv'), all.join('\n') + '\n');
writeFileSync(join(dir, 'diff2-summary.txt'), sum.join('\n') + '\n');
console.log(sum[1], 'formats', by.size, 'bytes', Buffer.byteLength(sum.join('\n')));
