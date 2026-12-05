// 【追加 0.997】docs/renames.tsv の種類 file の行を、作業ツリーに当てる (docs/naming.md)。
//   node tools/rename-apply.mjs 0998            (0.998 の行を当てる: git mv と、import・道筋の書き換え)
//   node tools/rename-apply.mjs 0998 --dry      (何をするかを出すだけ)
// 名前の整理の段を作るときと、他の枝 (古い名前のまま作った枝) を新しい main に載せ直すときに使う。
// 書き換えるもの:
//   ・src・tests・tools と直下の設定の、相対の import (from・import()・require・vi.mock)。動かしたファイルの中の import も直す
//   ・直下からの道筋で書いた文字 (src/app/23-start.ts、'../../src/app/23-start' など)。試験・strict-files.json・BUILD.md・docs/*.md
// 書き換えないもの: docs/changes/ と docs/releases.txt・docs/renames.tsv (履歴)、src/vendor/、注釈の中の番号付きの名前だけの記述
// (「52-geo-overlay と同じ形」など)。最後に、古い名前が残っている所を一覧に出す。今を説明している所は手で直し、
// 【追加 0.xxx】などの履歴は残す。
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { root } from './assemble.mjs';
import { readRenames, rewriteImports, rewritePathStrings } from './rename-lib.mjs';

const args = process.argv.slice(2);
const ver = (args.find(a => /^\d{3,4}$/.test(a)) || '').padStart(4, '0');
const dry = args.includes('--dry');
if (ver === '0000') { console.error('usage: node tools/rename-apply.mjs <版 0NNN> [--dry]'); process.exit(2); }

const rows = readRenames(root, ver).filter(r => r.kind === 'file');
if (!rows.length) { console.error(`docs/renames.tsv に 0.${Number(ver)} の file の行が無い`); process.exit(1); }
const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8' });
const tracked = git('ls-files', '-z').split('\0').filter(Boolean);
const have = new Set(tracked);
const moves = new Map();
for (const r of rows) {
  if (!have.has(r.from)) {
    if (have.has(r.to)) { console.log(`済み: ${r.from} → ${r.to}`); continue; }
    console.error(`見つからない: ${r.from}`); process.exit(1);
  }
  if (have.has(r.to)) { console.error(`行き先が既にある: ${r.to}`); process.exit(1); }
  moves.set(r.from, r.to);
}
if (!moves.size) { console.log('当てる行はありません'); process.exit(0); }

const CODE = /\.(ts|mts|js|mjs|cjs)$/;
const TEXT = /\.(ts|mts|js|mjs|cjs|json|md|html|css)$/;
const skip = (f) => f.startsWith('docs/changes/') || f === 'docs/releases.txt' || f === 'docs/renames.tsv' ||
  f.startsWith('src/vendor/') || f === 'package-lock.json' || f.startsWith('rust/');
const changed = [];
const outputs = new Map();   // 新しい道筋 → 中身
for (const f of tracked) {
  if (skip(f) || !TEXT.test(f)) continue;
  const nf = moves.get(f) || f;
  const before = fs.readFileSync(path.join(root, f), 'latin1');
  // latin1 で読み書きして、UTF-8 の文字も制御文字もバイトのまま残す (道筋は ASCII だけなので latin1 のまま比べられる)
  let after = CODE.test(f) ? rewriteImports(before, f, nf, moves, (p) => have.has(p)) : before;
  after = rewritePathStrings(after, moves);
  if (after !== before || nf !== f) { outputs.set(nf, { from: f, text: after }); if (after !== before) changed.push(nf); }
}
console.log(`動かす: ${moves.size} ファイル / 中身を書き換える: ${changed.length} ファイル`);
for (const [a, b] of moves) console.log(`  ${a} → ${b}`);
if (dry) { for (const f of changed) console.log('  書き換え: ' + f); process.exit(0); }

for (const [a, b] of moves) {
  fs.mkdirSync(path.dirname(path.join(root, b)), { recursive: true });
  git('mv', a, b);
}
for (const [nf, { text }] of outputs) fs.writeFileSync(path.join(root, nf), text, 'latin1');

// 古い名前 (番号付きの名前など、ファイル名から拡張子を除いたもの) が残っている所を出す
const olds = [...moves.keys()].map(f => path.posix.basename(f).replace(/\.[a-z]+$/, ''));
const now = git('ls-files', '-z').split('\0').filter(f => f && !skip(f) && TEXT.test(f));
const left = [];
for (const f of now) {
  const lines = fs.readFileSync(path.join(root, f), 'latin1').split('\n');
  lines.forEach((l, i) => {
    for (const o of olds) if (new RegExp('(?<![A-Za-z0-9_-])' + o.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![A-Za-z0-9_-])').test(l)) {
      left.push(`${f}:${i + 1}: ${Buffer.from(l.trim().slice(0, 160), 'latin1').toString('utf8')}`); break;
    }
  });
}
console.log(`古い名前が残っている行: ${left.length} 行${left.length ? ' (今を説明している所は直す。履歴の注釈は残す)' : ''}`);
for (const l of left) console.log('  ' + l);
