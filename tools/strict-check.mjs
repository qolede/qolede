// 型を書き終えたファイルを、厳しい検査で見張る (0.309 で作った)。
// 【変更 0.353】tsconfig.json を strict にした (null の検査 strictNullChecks だけは外してある)。ここでは null の検査
// (--strictNullChecks: null・undefined かもしれない値をそのまま使うことを許さない) を足して、済んだファイルを見張る。
// 【変更 0.373】すべてのファイルが済み、tsconfig.json にも strictNullChecks が入った。この検査はモジュールの欄と同じになったが、
// 新しく足したファイルを strict-files.json に載せる目印として残す。
//   node tools/strict-check.mjs            (strict-files.json に載っているファイルだけの指摘を出す。0 件でなければ終了コード 1)
//   node tools/strict-check.mjs --all      (すべてのファイルの件数。次にどれを詰めるか決めるとき)
// 型を書き終えたファイルは strict-files.json に足す。npm run typecheck の中でも走る。
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { root } from './assemble.mjs';

const list = JSON.parse(fs.readFileSync(path.join(root, 'strict-files.json'), 'utf8')).files;
let out = '', failed = null;
try { execFileSync(process.execPath, [path.join(root, 'node_modules/typescript/bin/tsc'), '-p', path.join(root, 'tsconfig.json'), '--pretty', 'false', '--strictNullChecks'], { encoding: 'utf8', maxBuffer: 1 << 27 }); }
catch (e) { out = (e.stdout || '') + (e.stderr || ''); failed = e; }
const errs = out.split('\n').filter(l => / error TS/.test(l)).map(l => l.replace(/\((\d+),\d+\)/, ':$1'));
// 【追加 0.860】tsc が動かなかった・ファイルに結び付かないエラーは、0 件と数えずに止める (0.802 のレビューの D5)
if (failed && (errs.length === 0 || /^error TS\d+/m.test(out))) {
  console.log('!! 厳しい検査: tsc が動かなかったか、読み取れないエラーがあります (0 件とは数えません)');
  console.log((out || String(failed.message || failed)).split('\n').filter(l => l.trim()).slice(0, 12).map(l => '   ' + l.slice(0, 300)).join('\n'));
  process.exit(1);
}
if (process.argv.includes('--all')) {
  const by = {};
  for (const l of errs) { const f = l.split(':')[0]; by[f] = (by[f] || 0) + 1; }
  console.log('厳しい検査の指摘 (全体) ' + errs.length + ' 件');
  for (const [k, v] of Object.entries(by).sort((a, b) => a[1] - b[1])) console.log(String(v).padStart(6) + '  ' + k + (list.includes(k) ? '  (見張り中)' : ''));
} else {
  const mine = errs.filter(l => list.includes(l.split(':')[0]));
  console.log('-- 厳しい検査 (strict-files.json の ' + list.length + ' ファイル): 指摘 ' + mine.length + ' 件');
  for (const l of mine) console.log('  ' + l.slice(0, 200));
  process.exitCode = mine.length ? 1 : 0;
}
