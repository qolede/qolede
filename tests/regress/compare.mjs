// 2 つの出力フォルダの画像を画素で比べる。違いがあれば diff-<名前>.png を比べる側に書く。
//   node tests/regress/compare.mjs <基準> <比べる側>
// 版番号の表示 (起動画面の隅など) は違って当然なので、違う画素の数と場所を出して人が判断する。
import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';

const [a, b] = process.argv.slice(2).map(p => path.resolve(p));
if (!a || !b) { console.error('usage: node tests/regress/compare.mjs <base> <new>'); process.exit(1); }
const ra = JSON.parse(fs.readFileSync(path.join(a, 'results.json'), 'utf8')).results;
const rb = JSON.parse(fs.readFileSync(path.join(b, 'results.json'), 'utf8')).results;
let bad = 0;
for (const name of Object.keys(ra)) {
  const pa = path.join(a, name + '.png'), pb = path.join(b, name + '.png');
  let line = name.padEnd(16);
  if (!rb[name]) { console.log(line + 'なし'); bad++; continue; }
  if (!fs.existsSync(pa) || !fs.existsSync(pb)) { console.log(line + '画像なし ' + (rb[name].note || '')); bad++; continue; }
  const ia = PNG.sync.read(fs.readFileSync(pa)), ib = PNG.sync.read(fs.readFileSync(pb));
  if (ia.width !== ib.width || ia.height !== ib.height) { console.log(line + '大きさが違う'); bad++; continue; }
  const diff = new PNG({ width: ia.width, height: ia.height });
  const n = pixelmatch(ia.data, ib.data, diff.data, ia.width, ia.height, { threshold: 0.05 });
  const errA = ra[name].errors.length, errB = rb[name].errors.length;
  line += n === 0 ? '同じ' : '違う画素 ' + n;
  if (errA !== errB) line += ` / エラー ${errA} → ${errB}`;
  if (n) { fs.writeFileSync(path.join(b, 'diff-' + name + '.png'), PNG.sync.write(diff)); bad++; }
  console.log(line);
}
process.exitCode = bad ? 1 : 0;
