// 対応拡張子の一覧 (docs/format-catalog.md、正本) から、起動画面が使うデータ (src/scripts/format-catalog.js の印の間) を作る。
//   node tools/format-catalog.mjs          (書き換える)
//   node tools/format-catalog.mjs --check  (正本とデータが合っているかだけ確かめる。合わなければ 1 で終わる)
// 【追加 0.840】md を直したら、これを走らせてデータを作り直す (データの側は直接直さない)。
import fs from 'node:fs';
import path from 'node:path';
import { root } from './assemble.mjs';

const md = fs.readFileSync(path.join(root, 'docs', 'format-catalog.md'), 'utf8').replace(/\r\n/g, '\n');
const groups = [];
let g = null;
for (const line of md.split('\n')) {
  const h = /^## (\w+)（(.+)）\s*$/.exec(line);
  if (h) { g = { id: h[1], name: h[2], note: '', rows: [] }; groups.push(g); continue; }
  if (!g) continue;
  const n = /^Qolédé での扱い: (.+)$/.exec(line);
  if (n) { g.note = n[1].trim(); continue; }
  if (!/^\| /.test(line) || /^\| 拡張子 /.test(line) || /^\|---/.test(line)) continue;
  const c = line.split('|').slice(1, -1).map(s => s.trim());
  if (c.length < 5) continue;
  // 【追加 0.842】標準的フォーマットの区分 (判定キー・区分・理由・一覧での名前・出典)
  if (g.id === 'standard') { if (c[0] !== '判定キー') g.rows.push({ key: c[0], level: c[1], why: c[2], listed: c[3], source: c[4] }); continue; }
  const url = /^https?:\/\/\S+$/.test(c[4]) ? c[4] : '';
  g.rows.push({ ext: c[0].split(/,\s*/).filter(Boolean), name: c[1], desc: c[2], spec: c[3], url });
}
const std = groups.find(x => x.id === 'standard');
const fmts = groups.filter(x => x.id !== 'standard');
const data = JSON.stringify(fmts, null, 0).replace(/\},\{"ext"/g, '},\n  {"ext"').replace(/\]\},\{"id"/g, ']},\n {"id"');
const file = path.join(root, 'src', 'scripts', 'format-catalog.js');
const src = fs.readFileSync(file, 'utf8');
const A = '      // ==== データ (tools/format-catalog.mjs が作る。ここは直接直さない) ====\n', B = '      // ==== データここまで ====\n';
const i = src.indexOf(A), j = src.indexOf(B);
if (i < 0 || j < 0) { console.error('印が見つかりません'); process.exit(1); }
const stdData = JSON.stringify(std ? std.rows : []).replace(/\},\{"key"/g, '},\n  {"key"');
const next = src.slice(0, i + A.length) + '      const QD_FORMATS = ' + data + ';\n' +
  '      const QD_FORMAT_STD = ' + stdData + ';\n' + src.slice(j);
if (process.argv.includes('--check')) {
  if (next !== src) { console.error('docs/format-catalog.md と src/scripts/format-catalog.js が合いません。node tools/format-catalog.mjs で作り直してください'); process.exit(1); }
  console.log('合っています (' + fmts.length + ' 群、' + fmts.reduce((s, x) => s + x.rows.length, 0) + ' 行、標準的フォーマットの区分 ' + (std ? std.rows.length : 0) + ' 行)');
} else {
  fs.writeFileSync(file, next);
  console.log('書きました (' + fmts.length + ' 群、' + fmts.reduce((s, x) => s + x.rows.length, 0) + ' 行、標準的フォーマットの区分 ' + (std ? std.rows.length : 0) + ' 行)');
}
