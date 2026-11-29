// src/manifest.json の順に src/ のファイルをつないで、単一の HTML を作る (Vite を通さない組み立て)。
//   node tools/build.mjs [出力先]            (既定は dist/Qolede.html)
//   node tools/build.mjs --check <元の HTML>  (作ったものが元とバイト単位で同じか確かめる)
//   node tools/build.mjs --same <HTML>        (Vite の出力などが、src/ をつないだものと同じか確かめる)
// 版を上げた HTML を出すときも、既にあるファイルは上書きしない。
import fs from 'node:fs';
import path from 'node:path';
import { assemble, root } from './assemble.mjs';
import { compareFiles } from './compare-bytes.mjs';

const out = assemble();
const args = process.argv.slice(2);
if (args[0] === '--check' || args[0] === '--same') process.exit(compareFiles(fs.readFileSync(args[1]), out) ? 0 : 1);
const dest = path.resolve(args[0] || path.join(root, 'dist', 'Qolede.html'));
if (args[0] && fs.existsSync(dest)) { console.error('既にある: ' + dest); process.exit(1); }
fs.mkdirSync(path.dirname(dest), { recursive: true });
fs.writeFileSync(dest, out);
console.log(dest + ' ' + out.length + ' バイト');
