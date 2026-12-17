// 【追加 0.997】名前の整理の段で「出力の HTML が変わっていない」ことを確かめる (docs/naming.md)。
//   node tools/rename-check.mjs <前の版の git の参照>          例: node tools/rename-check.mjs main
//   node tools/rename-check.mjs <参照> --ver 0998               (対応表のどの版の行を当てるか。既定は今の APP_VERSION)
//   node tools/rename-check.mjs <参照> --keep                    (組み立てた 2 つを .rename-check/ に残す)
// 前の版のソースを git archive で .rename-check/base に取り出し、版番号の行だけ今のものにそろえて Vite で組み立てる。
// 今のソースも組み立てる。前の出力を docs/renames.tsv の行で置き換えてから、バイト単位で比べる。
// 同じなら 0、違えば最初に違う所を出して 1 で終わる。
// ファイル名だけの段 (種類 file・text) は同じになるはず。識別子の段 (種類 id) は、Vite が名前のぶつかりを避けて付ける $1 などが
// 動くと違いが出る。そのときは単語ごとに比べ、違う単語が対応表の「古い → 新しい」だけかを見る (0.1002 から)。
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { build } from 'vite';
import { root, srcDir } from './assemble.mjs';
import { compareIdTokens, compareMovedModules, firstDiff, normalizeOutput, readRenames } from './rename-lib.mjs';

const args = process.argv.slice(2);
const ref = args.find(a => !a.startsWith('--') && args[args.indexOf(a) - 1] !== '--ver');
if (!ref) { console.error('usage: node tools/rename-check.mjs <前の版の git の参照> [--ver 0NNN] [--keep]'); process.exit(2); }
const landingRel = 'src/scripts/landing.ts', headRel = 'src/html/00-head-changelog.html';
const landing = fs.readFileSync(path.join(root, landingRel), 'utf8');
const curVer = /const APP_VERSION = '0\.(\d+)';/.exec(landing)[1];
const verArg = args.indexOf('--ver');
const ver = (verArg >= 0 ? args[verArg + 1] : curVer).padStart(4, '0');

const work = path.join(root, '.rename-check');
const baseDir = path.join(work, 'base');
fs.rmSync(work, { recursive: true, force: true });
fs.mkdirSync(baseDir, { recursive: true });
execSync(`git archive --format=tar ${JSON.stringify(ref)} | tar -x -C ${JSON.stringify(baseDir)}`, { cwd: root, stdio: ['ignore', 'inherit', 'inherit'], shell: '/bin/sh' });

// 版番号・更新日・<title>・変更点のファイルは今のものにそろえる (名前の整理とは関係なく、版ごとに必ず違うので)
{
  const bl = path.join(baseDir, landingRel);
  let s = fs.readFileSync(bl, 'utf8');
  for (const re of [/const APP_VERSION = '[^']*';/, /const APP_UPDATED = '[^']*';/]) s = s.replace(re, re.exec(landing)[0]);
  fs.writeFileSync(bl, s);
  const bh = path.join(baseDir, headRel);
  const title = /<title>[^<]*<\/title>/.exec(fs.readFileSync(path.join(root, headRel), 'utf8'))[0];
  fs.writeFileSync(bh, fs.readFileSync(bh, 'utf8').replace(/<title>[^<]*<\/title>/, title));
  const ch = path.join('docs', 'changes', curVer.padStart(4, '0') + '.md');
  if (fs.existsSync(path.join(root, ch))) fs.copyFileSync(path.join(root, ch), path.join(baseDir, ch));
}
// node_modules は今のものを使う (道筋が出力の印 // node_modules/… に出るので、取り出した所の下に見えるように繋ぐ)
fs.symlinkSync(path.join(root, 'node_modules'), path.join(baseDir, 'node_modules'), 'junction');

// jsdoc: false のときは /** … */ の注釈を出力に残さない (Vite は既定で JSDoc の注釈を出力に残す。名前を説明した注釈を
// 直すと、その文字だけが違ってくる)。【追加 0.998】
const once = async (dir, jsdoc = true) => {
  const outDir = path.join(work, (path.basename(dir) === 'base' ? 'out-base' : 'out-now') + (jsdoc ? '' : '-nojsdoc'));
  const comments = jsdoc ? undefined : { output: { comments: { jsdoc: false } } };
  // Worker の印 (// src/tiff/worker.ts?worker&inline) は今いるフォルダーからの道筋になるので、組み立てる間はそこへ移る
  const cwd = process.cwd();
  process.chdir(dir);
  try {
    await build({ root: dir, configFile: path.join(dir, 'vite.config.js'), logLevel: 'warn', resolve: { preserveSymlinks: true },
      build: { outDir, emptyOutDir: true, ...(comments ? { rolldownOptions: comments } : {}) },
      ...(comments ? { worker: { rolldownOptions: comments } } : {}) });
  } finally { process.chdir(cwd); }
  return fs.readFileSync(path.join(outDir, 'index.html'));
};
const before = await once(baseDir);
const now = await once(root);

const rows = readRenames(root, ver);
const { buf, counts } = normalizeOutput(before, rows);
console.log(`対応表の 0.${Number(ver)} の行: ${rows.length} 行 (file ${rows.filter(r => r.kind === 'file').length}・id ${rows.filter(r => r.kind === 'id').length}・text ${rows.filter(r => r.kind === 'text').length}・move ${rows.filter(r => r.kind === 'move').length})`);
const unused = rows.filter((r, i) => counts[i] === 0 && r.kind !== 'file' && r.kind !== 'move' && !rows.slice(0, i).some(q => q.kind === 'id' && q.from === r.from));   // 2 か所にある名前の 2 行目は、1 行目が先に置き換えている
for (const r of unused) console.log(`  出力に出てこない行 (書き違いかもしれない): ${r.kind} ${r.from} → ${r.to}`);
// 2 つの出力の最初に違う所の前後を出す
const show = (label, a, b) => {
  const i = firstDiff(a, b);
  console.error(`${label}: ${i} バイト目から (大きさ 前 ${a.length} / 今 ${b.length})`);
  console.error('  前: ' + JSON.stringify(a.subarray(Math.max(0, i - 80), i + 80).toString('utf8')));
  console.error('  今: ' + JSON.stringify(b.subarray(Math.max(0, i - 80), i + 80).toString('utf8')));
};
// 終わる (同じで --keep が無ければ組み立てたものを消す)
const done = (ok) => {
  if (ok && !args.includes('--keep')) fs.rmSync(work, { recursive: true, force: true });
  else console.error(`組み立てたものは ${path.relative(root, work)}/ にある`);
  process.exit(ok ? 0 : 1);
};
if (firstDiff(buf, now) < 0) {
  console.log(`同じ: 前の版 (${ref}) の出力を対応表で置き換えると、今の出力とバイト単位で同じ (${now.length} バイト)`);
  done(true);
}
// 【追加 0.998】違うときは、JSDoc の注釈を残さずに両方を組み立て直して比べる。同じなら、違いは注釈の文字だけ
show('JSDoc の注釈を含めると違う', buf, now);
const before2 = normalizeOutput(await once(baseDir, false), rows).buf;
const now2 = await once(root, false);
if (firstDiff(before2, now2) < 0) {
  console.log(`同じ (JSDoc の注釈を除けば): 違いは /** … */ の注釈の中の文字だけ (${now2.length} バイト)`);
  done(true);
}
show('違う (JSDoc の注釈を除いても)', before2, now2);
// 【追加 0.1002】識別子の段: 対応表の id の行は名前で置き換えず、単語ごとに「古い → 新しい」の対応だけが違うことを見る
const idRows = rows.filter(r => r.kind === 'id');
if (idRows.length) {
  const before3 = normalizeOutput(await once(baseDir, false), rows.filter(r => r.kind !== 'id')).buf;
  const r = compareIdTokens(before3, now2, idRows);
  if (r.ok) {
    console.log(`同じ (JSDoc の注釈を除き、名前の違いは対応表どおり): 違う単語 ${r.pairs.length} 種類`);
    for (const [x, y, k] of r.pairs) console.log(`  ${x} → ${y} (${k} か所)`);
    done(true);
  }
  console.error('名前の対応で比べても違う: ' + r.bad);
}
// 【追加 0.1007】中身の移し替えの段: モジュールごとに分けて、移したものが置き場だけ違うことを見る
const moveRows = rows.filter(r => r.kind === 'move');
if (moveRows.length) {
  const r = compareMovedModules(before2, now2, moveRows);
  if (r.ok) {
    console.log(`同じ (JSDoc の注釈を除き、移したものは置き場だけが違う): 移し替え ${moveRows.length} 件`);
    if (r.reordered.length) console.log(`  並びの変わったモジュール ${r.reordered.length} 個: ${r.reordered.map(k => k.slice(3)).join('・')}`);
    for (const k of r.sideEffects) console.log(`  目で確かめる (一番外側に宣言でない文がある): ${k.slice(3)}`);
    done(true);
  }
  console.error('移し替えとして比べても違う: ' + r.bad);
}
done(false);
