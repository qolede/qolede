// src/manifest.json の順に src/ のファイルをつないで、単一の HTML を作る。
//   node tools/build.mjs [出力先]            (既定は dist/Qolédé.html)
//   node tools/build.mjs --check <元の HTML>  (作ったものが元とバイト単位で同じか確かめる)
// 版を上げた HTML を出すときも、既にあるファイルは上書きしない。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const srcDir = path.join(root, 'src');
const { files } = JSON.parse(fs.readFileSync(path.join(srcDir, 'manifest.json'), 'utf8'));
const out = Buffer.concat(files.map(f => fs.readFileSync(path.join(srcDir, f))));

const args = process.argv.slice(2);
if (args[0] === '--check') {
  const orig = fs.readFileSync(args[1]);
  if (Buffer.compare(orig, out) === 0) { console.log('同じ: ' + out.length + ' バイト'); process.exit(0); }
  let i = 0; while (i < orig.length && orig[i] === out[i]) i++;
  console.error('違う: ' + i + ' バイト目から (元 ' + orig.length + ' / 組み立て ' + out.length + ')');
  process.exit(1);
}
const dest = path.resolve(args[0] || path.join(root, 'dist', 'Qolédé.html'));
if (args[0] && fs.existsSync(dest)) { console.error('既にある: ' + dest); process.exit(1); }
fs.mkdirSync(path.dirname(dest), { recursive: true });
fs.writeFileSync(dest, out);
console.log(dest + ' ' + out.length + ' バイト');
