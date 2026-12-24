// 【追加 0.565】再現ビルドの確認。Vite で 2 回組み立て、バイト単位で同じかを確かめる。
//   npm run repro            (作業ツリーがきれいなときだけ。git の HEAD のソースで組み立てたと言えるように)
//   npm run repro -- --dirty (直している途中でも走らせる)
// 版の HTML (../Qolede0NNN.html。0.944 までは ../Qolédé0NNN.html) があれば、それとも比べる。版の HTML を作った後でソースを直していなければ同じになる。
// APP_UPDATED はソースに書いてあるので、組み立て直しても変わらない。揺れがあれば最初に違う位置を出して 1 で終わる。
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { build } from 'vite';
import { releaseName, root, srcDir } from './assemble.mjs';
import { manifestEntry, sha256Of } from './release-hash.mjs';

if (!process.argv.includes('--dirty')) {
  const st = execSync('git status --porcelain', { cwd: root, encoding: 'utf8' }).trim();
  if (st) { console.error('作業ツリーがきれいではありません (--dirty で走らせられます):\n' + st); process.exit(1); }
}
// Vite で組み立てて dist/index.html を返す
const once = async () => {
  await build({ root, logLevel: 'warn' });
  return fs.readFileSync(path.join(root, 'dist', 'index.html'));
};
// 2 つのバイト列の最初に違う位置
const where = (a, b) => {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return i;
  return n;
};
const show = (label, a, b) => {   // 最初に違う位置と、その前後の文字を出す
  const i = where(a, b);
  console.error(`${label}: ${i} バイト目から違う (大きさ ${a.length} / ${b.length})`);
  console.error('  A: ' + JSON.stringify(a.subarray(Math.max(0, i - 40), i + 60).toString('utf8')));
  console.error('  B: ' + JSON.stringify(b.subarray(Math.max(0, i - 40), i + 60).toString('utf8')));
};
const a = await once(), b = await once();
let ok = true;
if (!a.equals(b)) { show('2 回の組み立て', a, b); ok = false; }
else console.log(`2 回の組み立ては同じ: ${a.length} バイト sha256 ${sha256Of(a)}`);

// 今の版の番号 (landing.ts の APP_VERSION) と、手元の版の HTML (今の名前か 0.944 までの名前)
const ver = /const APP_VERSION = '0\.(\d+)';/.exec(fs.readFileSync(path.join(srcDir, 'scripts', 'landing.ts'), 'utf8'))[1];
const rel = [releaseName(ver), 'Qolédé' + ver.padStart(4, '0') + '.html'].map(n => path.resolve(root, '..', n)).find(f => fs.existsSync(f)) || path.resolve(root, '..', releaseName(ver));
if (fs.existsSync(rel)) {
  const c = fs.readFileSync(rel);
  if (!a.equals(c)) { show('版の HTML との比較', a, c); ok = false; }
  else console.log('版の HTML と同じ: ' + path.basename(rel));
} else console.log('版の HTML はまだありません: ' + path.basename(rel));
// 【追加 0.948】docs/releases.txt に書いたハッシュとも比べる (版の HTML が手元に無い、取ってきたばかりのリポジトリでも確かめられる)。
// 0.946 までは記録を書くだけで、どこからも読んでいなかった
{
  const rec = manifestEntry(path.join(root, 'docs', 'releases.txt'), String(Number(ver)));
  if (rec) {
    const h = sha256Of(a);
    if (h !== rec.hash || a.length !== rec.bytes) { console.error(`docs/releases.txt の 0.${Number(ver)} の記録 (${rec.hash} ${rec.bytes} バイト) と違う: ${h} ${a.length} バイト`); ok = false; }
    else console.log('docs/releases.txt の記録と同じ: 0.' + Number(ver));
  } else console.log('docs/releases.txt にはまだ 0.' + Number(ver) + ' がありません');
}
if (!ok) process.exit(1);
console.log('再現できました');
