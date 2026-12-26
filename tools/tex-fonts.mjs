// 【追加 0.17171】DVI の表示に使う AMS の Computer Modern などの字体 (Type 1、62 書体) を 1 つの部品にまとめる。
//   node tools/tex-fonts.mjs <AMSFonts の pfb のフォルダー>   → src/vendor/texfonts/texfonts.bin.br.b64.txt
// 元は CTAN の amsfonts (https://ctan.org/pkg/amsfonts、3.04)。使用許諾は SIL Open Font License 1.1 (rust/tex/OFL.txt)。
// Type 1 の字形は暗号 (eexec・charstring) が掛かっていて縮まないので、解いた形で入れる。解くときに頭の 4 バイトも残すので、
// rust/tex の fonts.rs が掛け直すと元の pfb の中身と同じバイトに戻る (この道具が 1 書体ずつ確かめる)。
// 末尾の 0 の並びと cleartomark は PDF に要らないので入れない。
// 部品の形: "QDTF" + 書体の数 (u16 LE) + 書体ごとに [名前の長さ u8・名前・平文の長さ u32・暗号の部分の長さ u32・中身]
import fs from 'node:fs';
import path from 'node:path';
import { root } from './assemble.mjs';
import { encodePack } from './pack-codec.mjs';

const FACES = ('cmr5 cmr6 cmr7 cmr8 cmr9 cmr10 cmr12 cmr17 cmmi5 cmmi6 cmmi7 cmmi8 cmmi9 cmmi10 cmmi12 cmsy5 cmsy6 cmsy7 cmsy8 cmsy9 cmsy10 cmex10 '
  + 'cmbx5 cmbx6 cmbx7 cmbx8 cmbx9 cmbx10 cmbx12 cmti7 cmti8 cmti9 cmti10 cmti12 cmtt8 cmtt9 cmtt10 cmtt12 cmsl8 cmsl9 cmsl10 cmsl12 '
  + 'cmss8 cmss9 cmss10 cmss12 cmss17 cmssbx10 cmcsc10 cmbsy10 cmmib10 msam10 msbm10 msam7 msbm7 lasy10 line10 linew10 lcircle1 lcirclew eufm10 cmbxti10').split(' ');

// Type 1 の暗号を解く・掛ける (長さは変わらない。頭の 4 バイトも変えて残す)
function crypt(b, r, enc) {
  const o = Buffer.alloc(b.length);
  for (let i = 0; i < b.length; i++) {
    o[i] = b[i] ^ (r >> 8);
    r = (((enc ? o[i] : b[i]) + r) * 52845 + 22719) & 65535;
  }
  return o;
}
// 中の charstring (「長さ RD 」か「長さ -| 」の後) を解く・掛ける
function strings(b, enc) {
  const o = Buffer.from(b), re = /(\d+) (?:RD|-\|) /g, t = b.toString('latin1');
  let m;
  while ((m = re.exec(t))) {
    const at = re.lastIndex, n = +m[1];
    crypt(b.subarray(at, at + n), 4330, enc).copy(o, at);
    re.lastIndex = at + n;
  }
  return o;
}

const dir = process.argv[2];
if (!dir) { console.error('使い方: node tools/tex-fonts.mjs <AMSFonts の pfb のフォルダー>'); process.exit(1); }
const parts = [Buffer.from('QDTF', 'latin1'), Buffer.from([FACES.length & 255, FACES.length >> 8])];
for (const name of FACES) {
  const f = fs.readFileSync(path.join(dir, name + '.pfb'));
  const seg = [];
  for (let p = 0; f[p] === 128 && f[p + 1] !== 3;) { const n = f.readUInt32LE(p + 2); seg.push(f.subarray(p + 6, p + 6 + n)); p += 6 + n; }
  if (seg.length !== 3) throw new Error(name + ': 区切りが 3 つではありません');
  const bin = strings(crypt(seg[1], 55665, false), false);
  if (Buffer.compare(crypt(strings(bin, true), 55665, true), seg[1]) !== 0) throw new Error(name + ': 元に戻りません');
  const head = Buffer.alloc(9 + name.length);
  head[0] = name.length;
  head.write(name, 1, 'latin1');
  head.writeUInt32LE(seg[0].length, 1 + name.length);
  head.writeUInt32LE(bin.length, 5 + name.length);
  parts.push(head, seg[0], bin);
}
const all = Buffer.concat(parts), pack = encodePack(all);
const out = path.join(root, 'src', 'vendor', 'texfonts', 'texfonts.bin.br.b64.txt');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, pack);
console.log(FACES.length + ' 書体、広げて ' + all.length + ' バイト、部品 ' + pack.length + ' 字');
