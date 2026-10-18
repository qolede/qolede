// Vite で組み立てて、版の HTML (../Qolédé0NNN.html) を出す。既にあるファイルは上書きしない。
//   node tools/release.mjs
// 版番号は src/scripts/landing.js の APP_VERSION から取る (先に node tools/bump.mjs で上げておく)。
// 先頭の変更履歴の一番上の版が APP_VERSION と合っているかも確かめる。
import fs from 'node:fs';
import path from 'node:path';
import { build } from 'vite';
import { root, srcDir } from './assemble.mjs';

const js = fs.readFileSync(path.join(srcDir, 'scripts', 'landing.js'), 'utf8');
const ver = /const APP_VERSION = '0\.(\d+)';/.exec(js)[1];
const nnnn = ver.padStart(4, '0');
const head = fs.readFileSync(path.join(srcDir, 'html', '00-head-changelog.html'), 'utf8');
const top = /Qolédé 0\.(\d+) \(/.exec(head);
if (!top || top[1] !== ver) { console.error(`変更履歴の一番上 (0.${top && top[1]}) と APP_VERSION (0.${ver}) が合わない`); process.exit(1); }
if (head.includes('(ここに、何をなぜ変えたかを書く。')) { console.error('変更履歴の欄がまだ書かれていない (src/html/00-head-changelog.html)'); process.exit(1); }

const dest = path.resolve(root, '..', 'Qolédé' + nnnn + '.html');
const other = path.resolve(root, '..', '..', '一太郎文書ファイル解析', 'Qolédé' + nnnn + '.html');
if (fs.existsSync(dest) || fs.existsSync(other)) { console.error('既にある: Qolédé' + nnnn + '.html (版を上げてください)'); process.exit(1); }

await build({ root, logLevel: 'warn' });
const out = fs.readFileSync(path.join(root, 'dist', 'index.html'));
if (out.includes(13)) { console.error('CR が含まれている (改行は LF のはず)'); process.exit(1); }
fs.writeFileSync(dest, out, { flag: 'wx' });
console.log(dest + ' ' + out.length + ' バイト');
console.log('次: 回帰試験 (node tests/regress/run.mjs ...) で前の版と比べ、git commit する');
