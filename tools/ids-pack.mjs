// 【追加 0.12391】漢字の部品の表 (IDS) を、青空文庫の外字に使う分だけの 1 つのファイルに詰める (rust/kernels/src/book/aozora_ids.rs が読む)。
//   git clone https://github.com/cjkvi/cjkvi-ids <フォルダー>   (使うのは ids.txt だけ。CHISE の IDS をもとにした表、GPL-2.0 以降)
//   node tools/ids-pack.mjs <フォルダー>/ids.txt
// 出力: rust/kernels/src/book/ids.bin。生の Deflate で、中は UTF-8 の文字列。範囲 (統合漢字・拡張 A・拡張 B) ごとに、符号の順に 1 字ずつの
// 組み立て (「⿰魚昜」。書き方が 2 つ以上あれば続けて並べる) を改行で終える。組み立ての無い字は改行だけ。範囲の並びは aozora_ids.rs の RANGES と同じ
import fs from 'node:fs';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const RANGES = [[0x4E00, 0x9FFF], [0x3400, 0x4DBF], [0x20000, 0x2A6DF]];
const map = new Map();
for (const l of fs.readFileSync(process.argv[2], 'utf8').split('\n')) {
  if (l[0] === '#') continue;
  const [code, ch, ...ids] = l.trimEnd().split('\t');
  if (!ch) continue;
  const list = ids.map(s => s.replace(/\[[A-Z]*\]/g, '')).filter(s => s && s !== ch && !/[&;]/.test(s));
  if (list.length) map.set(parseInt(code.slice(2), 16), Array.from(new Set(list)).join(''));
}
let out = '';
for (const [a, b] of RANGES) for (let c = a; c <= b; c++) out += (map.get(c) || '') + '\n';
const z = zlib.deflateRawSync(out, { level: 9, memLevel: 9 });
fs.writeFileSync(fileURLToPath(new URL('../rust/kernels/src/book/ids.bin', import.meta.url)), z);
console.log(map.size + ' 字、' + Buffer.byteLength(out) + ' → ' + z.length + ' バイト');
