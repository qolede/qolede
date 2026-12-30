// 【追加 0.997】docs/renames.tsv の種類 file の行を、作業ツリーに当てる (docs/naming.md)。
//   node tools/rename-apply.mjs 0998            (0.998 の行を当てる: git mv と、import・道筋の書き換え)
//   node tools/rename-apply.mjs 0998 --dry      (何をするかを出すだけ)
// 名前の整理の段を作るときと、他の枝 (古い名前のまま作った枝) を新しい main に載せ直すときに使う。
// 書き換えるもの:
//   ・src・tests・tools と直下の設定の、相対の import (from・import()・require・vi.mock)。動かしたファイルの中の import も直す
//   ・直下からの道筋で書いた文字 (src/app/shell/start.ts、'../../src/app/23-start' など)。試験・BUILD.md・docs/*.md
// 書き換えないもの: docs/changes/ と docs/releases.txt・docs/renames.tsv (履歴)、src/vendor/、注釈の中の番号付きの名前だけの記述
// (「52-geo-overlay と同じ形」など)。最後に、古い名前が残っている所を一覧に出す。今を説明している所は手で直し、
// 【追加 0.xxx】などの履歴は残す。
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { root } from './assemble.mjs';
import { HISTORY_LINE, readRenames, rewriteBareNames, rewriteImports, rewritePathStrings } from './rename-lib.mjs';

const args = process.argv.slice(2);
const ver = (args.find(a => /^\d{3,4}$/.test(a)) || '').padStart(4, '0');
const dry = args.includes('--dry');
if (ver === '0000') { console.error('usage: node tools/rename-apply.mjs <版 0NNN> [--dry]'); process.exit(2); }

const rows = readRenames(root, ver).filter(r => r.kind === 'file');
if (!rows.length) { console.error(`docs/renames.tsv に 0.${Number(ver)} の file の行が無い`); process.exit(1); }
// git を走らせて出力を返す。tracked = git が知っているファイルの道筋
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

// import を書き換えるファイル、道筋の文字を書き換えるファイル、書き換えないファイル
const CODE = /\.(ts|mts|js|mjs|cjs)$/;
const TEXT = /\.(ts|mts|js|mjs|cjs|json|md|html|css|py)$/;   // 【変更 0.1001】py (試験の見本を作る台本) も
const skip = (f) => f.startsWith('docs/changes/') || f === 'docs/releases.txt' || f === 'docs/renames.tsv' ||   // 書き換えないファイルか
  f.startsWith('src/vendor/') || f === 'package-lock.json' || f.startsWith('rust/') ||
  // 【追加 0.998】名前の整理の道具とその試験・決まりは、例として古い名前を書いているので書き換えない
  f.startsWith('tools/rename-') || f === 'tests/unit/rename-tools.test.ts' || f === 'docs/naming.md';
// 【追加 0.998】注釈の中の番号付きの名前だけの記述も直す。src/app の名前は app の中の新しい道筋 (shell/start)、ほかはファイル名。
// 2 つのフォルダーにある名前 (00-prelude は app と office-core) はどちらを指すか分からないので直さず、残りの一覧に出す。
// 出力の HTML に入る src/html・src/styles・src/scripts の注釈は、段 4 でまとめて直す。
const stem = (f) => path.posix.basename(f).replace(/\.[a-z]+$/, '');
const stems = new Map();
for (const f of tracked) if (f.startsWith('src/') && !f.startsWith('src/vendor/')) stems.set(stem(f), (stems.get(stem(f)) || 0) + 1);
const bare = new Map();
for (const [a, b] of moves) {
  if (!/[a-z]/i.test(stem(a))) continue;   // 【追加 0.1001】番号だけの名前 (html/06) は注釈の数と見分けられないので直さない
  if (stems.get(stem(a)) > 1) { console.log(`2 か所にある名前なので注釈は直さない: ${stem(a)}`); continue; }
  bare.set(stem(a), a.startsWith('src/app/') && b.startsWith('src/app/') ? b.slice(8).replace(/\.[a-z]+$/, '') : stem(b));
}
const outputSide = (f) => /^src\/(html|styles|scripts)\//.test(f);
let keptHistory = 0;
const changed = [];
const outputs = new Map();   // 新しい道筋 → 中身
for (const f of tracked) {
  if (skip(f) || !TEXT.test(f)) continue;
  const nf = moves.get(f) || f;
  const before = fs.readFileSync(path.join(root, f), 'utf8');
  // 【変更 0.998】UTF-8 で読み書きする (0.997 は latin1 で、注釈の日本語の履歴の行を見分けられなかった)
  let after = CODE.test(f) ? rewriteImports(before, f, nf, moves, (p) => have.has(p)) : before;
  after = rewritePathStrings(after, moves);
  if (!outputSide(f)) { const r = rewriteBareNames(after, bare); after = r.text; keptHistory += r.kept; }
  if (after !== before || nf !== f) { outputs.set(nf, { from: f, text: after }); if (after !== before) changed.push(nf); }
}
console.log(`動かす: ${moves.size} ファイル / 中身を書き換える: ${changed.length} ファイル / 履歴として残した行: ${keptHistory} 行`);
for (const [a, b] of moves) console.log(`  ${a} → ${b}`);
if (dry) { for (const f of changed) console.log('  書き換え: ' + f); process.exit(0); }

for (const [a, b] of moves) {
  fs.mkdirSync(path.dirname(path.join(root, b)), { recursive: true });
  git('mv', a, b);
}
for (const [nf, { text }] of outputs) fs.writeFileSync(path.join(root, nf), text, 'utf8');

// 古い名前 (番号付きの名前など、ファイル名から拡張子を除いたもの) が残っている所を出す
const olds = [...moves.keys()].map(f => path.posix.basename(f).replace(/\.[a-z]+$/, '')).filter(o => /[a-z]/i.test(o));
// 【追加 0.998】2 か所にある名前は、動かさなかった方のフォルダー (office-core の 00-prelude など) の中の行・その道筋を書いた行は出さない
const otherDirs = new Map(olds.map(o => [o, tracked.filter(f => f.startsWith('src/') && !moves.has(f) && stem(f) === o).map(f => path.posix.dirname(f))]));
// 名前 o が、動かさなかった方のフォルダーの同じ名前を指しているか (そのファイルの中か、その道筋を書いた行)
const otherSide = (o, f, l) => otherDirs.get(o).some(d => f.startsWith(d + '/') || l.includes(d.slice(4) + '/' + o));
const now = git('ls-files', '-z').split('\0').filter(f => f && !skip(f) && TEXT.test(f));
const left = [];
for (const f of now) {
  const lines = fs.readFileSync(path.join(root, f), 'utf8').split('\n');
  lines.forEach((l, i) => {
    if (HISTORY_LINE.test(l)) return;   // 【追加 0.998】履歴の行は出さない
    for (const o of olds) if (!otherSide(o, f, l) && new RegExp('(?<![A-Za-z0-9_-])' + o.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![A-Za-z0-9_-])').test(l)) {
      left.push(`${f}:${i + 1}: ${l.trim().slice(0, 120)}`); break;
    }
  });
}
console.log(`古い名前が残っている行 (履歴の行を除く): ${left.length} 行${left.length ? ' (今を説明している所・組み立てた道筋を手で直す)' : ''}`);
for (const l of left) console.log('  ' + l);
