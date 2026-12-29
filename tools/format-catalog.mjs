// 対応拡張子の一覧 (docs/format-catalog.md、正本) から、起動画面が使うデータ (src/scripts/format-catalog.ts の印の間) を作る。
//   node tools/format-catalog.mjs          (書き換える)
//   node tools/format-catalog.mjs --check  (正本とデータが合っているかだけ確かめる。合わなければ 1 で終わる)
// 【追加 0.840】md を直したら、これを走らせてデータを作り直す (データの側は直接直さない)。
import fs from 'node:fs';
import path from 'node:path';
import { root } from './assemble.mjs';

// md の誤りを知らせて 1 で終わる
function fail(msg) { console.error('docs/format-catalog.md: ' + msg); process.exit(1); }
const md = fs.readFileSync(path.join(root, 'docs', 'format-catalog.md'), 'utf8').replaceAll('\r\n', '\n');
// 【変更 0.13411】md の表は中身の種類ごとの分類 (人が読む並び)。起動画面の群 (FileTypeConfig と同じ) と群の中の並びは、
// md の末尾の「起動画面のまとまり」の節の「並び」(行の 1 つ目の拡張子) で決める
const [body, screen, ...rest] = md.split('\n## 起動画面のまとまり\n');
if (screen === undefined || rest.length) fail('「起動画面のまとまり」の節が 1 つではありません');
const rows = new Map();   // 行の 1 つ目の拡張子 → 行
for (const line of body.split('\n')) {
  if (!/^\| /.test(line) || /^\| (拡張子|小分類) /.test(line)) continue;
  const c = line.split('|').slice(1, -1).map(s => s.trim());
  if (c.length < 5) continue;
  // 【変更 0.946】参考 URL の欄に、空白で区切って複数の URL を書ける (データでは空白 1 つで区切った 1 つの文字列)
  const urls = c[4].split(/\s+/).filter(Boolean);
  const url = urls.length && urls.every(u => /^https?:\/\/\S+$/.test(u)) ? urls.join(' ') : '';
  const ext = c[0].split(/,\s*/).filter(Boolean);
  if (rows.has(ext[0])) fail('同じ拡張子の行が 2 つあります: ' + ext[0]);
  rows.set(ext[0], { ext, name: c[1], desc: c[2], spec: c[3], url });
}
const groups = [];
const left = new Set(rows.keys());   // まだどの群にも入っていない行
let g = null;
for (const line of screen.split('\n')) {
  const h = /^### (\w+)（(.+)）\s*$/.exec(line);
  if (h) { g = { id: h[1], name: h[2], note: '', rows: [] }; groups.push(g); continue; }
  if (!g) continue;
  const n = /^Qolédé での扱い: (.+)$/.exec(line);
  if (n) { g.note = n[1].trim(); continue; }
  const o = /^並び: (.+)$/.exec(line);
  if (!o) continue;
  for (const e of o[1].split(/,\s*/).map(s => s.trim()).filter(Boolean)) {
    if (!left.delete(e)) fail('「並び」の ' + e + ' は、表に無いか 2 回書かれています');
    g.rows.push(rows.get(e));
  }
}
if (left.size) fail('「並び」に無い行があります: ' + [...left].join(', '));
const fmts = groups;   // 【変更 0.912】形式の区分の表 (standard) は無くした
const data = JSON.stringify(fmts, null, 0).replaceAll('},{"ext"', '},\n  {"ext"').replaceAll(']},{"id"', ']},\n {"id"');
const file = path.join(root, 'src', 'scripts', 'format-catalog.ts');
const src = fs.readFileSync(file, 'utf8');
const A = '      // ==== データ (tools/format-catalog.mjs が作る。ここは直接直さない) ====\n', B = '      // ==== データここまで ====\n';
const i = src.indexOf(A), j = src.indexOf(B);
if (i < 0 || j < 0) { console.error('印が見つかりません'); process.exit(1); }
const next = src.slice(0, i + A.length) + '      const QD_FORMATS = ' + data + ';\n' + src.slice(j);
if (process.argv.includes('--check')) {
  if (next !== src) { console.error('docs/format-catalog.md と src/scripts/format-catalog.ts が合いません。node tools/format-catalog.mjs で作り直してください'); process.exit(1); }
  console.log('合っています (' + fmts.length + ' 群、' + fmts.reduce((s, x) => s + x.rows.length, 0) + ' 行)');
} else {
  fs.writeFileSync(file, next);
  console.log('書きました (' + fmts.length + ' 群、' + fmts.reduce((s, x) => s + x.rows.length, 0) + ' 行)');
}
