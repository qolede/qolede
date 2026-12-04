// =================================================================================================
// 【追加 0.959】LHA の CRC-16 と -lh5-・-lh6-・-lh7- の展開。0.406 から office-core/15-jtd-lh5.ts (圧縮した一太郎文書) にあったものを
// 移した (フォルダの中の LZH。common/archive.ts)。辞書 8 KB (lh5)・32 KB (lh6)・64 KB (lh7)、符号表は 3 種類のハフマン符号。
// 表が足りない・余る・展開済みより前を指す・本文が余るものは断る。ほかの分野を読まない。
// =================================================================================================
import { FormatError } from './errors';
const defaultFail = (s: string): never => { throw new FormatError('LZH の中身を展開できませんでした (' + s + ')。'); };
export function crc16(b: Uint8Array): number {
  let c = 0;
  for (let i = 0; i < b.length; i++) {
    c ^= b[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xa001 : 0);
  }
  return c;
}
// -lh5- の本体 (data) を size バイトに展開する
// opts.np・opts.pbit を渡すと -lh6- (16・5、辞書 32 KB)・-lh7- (17・5、辞書 64 KB) も展開する (違うのは距離の符号表の記号の数と、
// その数を表すビット数だけ)。opts.fail は失敗の例外を作る関数 (既定は「LZH の中身を展開できませんでした (…)」)
export function lh5Decode(data: Uint8Array, size: number, opts: { np?: number; pbit?: number; fail?: (s: string) => never } = {}): Uint8Array {
  const np = opts.np ?? 14, pbit = opts.pbit ?? 4, fail = opts.fail ?? defaultFail;
  let bit = 0;
  const total = data.length * 8;
  const read = (n: number) => {
    if (bit + n > total) fail('途中で終わっている');
    let v = 0;
    for (let k = 0; k < n; k++, bit++) v = (v << 1) | ((data[bit >>> 3] >>> (7 - (bit & 7))) & 1);
    return v;
  };
  // 符号の長さの並びからハフマン符号の読み手を作る (短い符号から、同じ長さは記号の番号の順に符号を振る)
  const tree = (lens: number[]) => {
    const count = new Array<number>(17).fill(0);
    for (const n of lens) { if (n > 16) fail('符号の長さ'); if (n) count[n]++; }
    let left = 1, used = 0;
    for (let n = 1; n <= 16; n++) { left = left * 2 - count[n]; if (left < 0) fail('符号表が余る'); used += count[n]; }
    if (!used) fail('空の符号表');
    if (left !== 0) fail('符号表が足りない');
    const order: number[] = [];
    for (let n = 1; n <= 16; n++) lens.forEach((m, s) => { if (m === n) order.push(s); });
    return () => {
      let code = 0, first = 0, index = 0;
      for (let n = 1; n <= 16; n++) {
        code |= read(1);
        const c = count[n];
        if (code - first < c) return order[index + code - first];
        index += c; first = (first + c) << 1; code <<= 1;
      }
      return fail('符号');
    };
  };
  const single = (v: number, symbols: number) => { if (v >= symbols) fail('記号の番号'); return () => v; };
  // 符号の長さの表 (PT: 記号の数 symbols、数を表すビット数 bits、special 番目の後に 0 の並びの長さが 2 ビット)
  const ptTree = (symbols: number, bits: number, special: number) => {
    const n = read(bits);
    if (!n) return single(read(bits), symbols);
    if (n > symbols) fail('符号の長さの表の数');
    const lens = new Array<number>(symbols).fill(0);
    let i = 0;
    while (i < n) {
      let c = read(3);
      if (c === 7) while (read(1)) { if (++c > 16) fail('符号の長さ'); }
      lens[i++] = c;
      if (i === special) { i += read(2); if (i > n) fail('0 の並び'); }
    }
    return tree(lens);
  };
  // 文字と一致の長さの表 (510 記号)。長さは PT の符号で読み、0〜2 は 0 の並び
  const cTree = (pt: () => number) => {
    const n = read(9);
    if (!n) return single(read(9), 510);
    if (n > 510) fail('文字の表の数');
    const lens = new Array<number>(510).fill(0);
    let i = 0;
    while (i < n) {
      const c = pt();
      if (c <= 2) { i += c === 0 ? 1 : c === 1 ? read(4) + 3 : read(9) + 20; if (i > n) fail('0 の並び'); }
      else lens[i++] = c - 2;
    }
    return tree(lens);
  };
  const out = new Uint8Array(size);
  let pos = 0, remaining = 0, codes: () => number = () => 0, dists: () => number = () => 0;
  while (pos < size) {
    if (!remaining) {
      remaining = read(16);
      if (!remaining) fail('空の塊');
      codes = cTree(ptTree(19, 5, 3));
      dists = ptTree(np, pbit, -1);
    }
    remaining--;
    const c = codes();
    if (c < 256) { out[pos++] = c; continue; }
    const len = c - 253, p = dists();
    const dist = (p === 0 ? 0 : (1 << (p - 1)) + read(p - 1)) + 1;
    if (dist > pos) fail('展開済みより前を指している');
    if (pos + len > size) fail('長さを越える');
    for (let k = 0; k < len; k++, pos++) out[pos] = out[pos - dist];
  }
  if (remaining) fail('塊の残り');
  const pad = total - bit;
  if (pad > 7) fail('本文が余る');
  if (pad && (data[data.length - 1] & ((1 << pad) - 1))) fail('最後の詰め物');
  return out;
}
