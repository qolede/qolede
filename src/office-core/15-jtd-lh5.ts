import { JTDC_EXPANDED_BYTES } from '../common/limits';   // 【変更 0.516】上限は台帳から
import { FormatError } from '../common/errors';   // 【追加 0.874】
// -------------------------------------------------------------------------------------------------
// 【追加 0.406】圧縮した一太郎文書 (.jtdc・.jttc) の中身を取り出す
//
// 圧縮した一太郎文書は、複合文書 (CFB) の /JSCompDocument に、38 バイトの頭 (先頭の LE u16 = 38、続いて
// "JustCompressedDocument") と LHA (ヘッダーのレベル 1、-lh5- の 1 つだけの中身) が入っていて、展開すると普通の一太郎文書の
// 複合文書になる。一太郎文書ファイル解析フォルダの analysis_result/z_drive/round49〜52 の解析知見.md (sample の 31 件を
// 7-Zip の展開結果と全バイト照合)。
// -lh5- の展開は LHA の標準の方式 (辞書 8 KB、符号表は 3 種類のハフマン符号) をここで書いたもの。表が足りない・余る・
// 展開済みより前を指す・本文が余る・CRC が合わないものは断る (round50〜52 で 7-Zip が断った形)
// -------------------------------------------------------------------------------------------------
// 【修正 0.874】(0.848 のレビュー D7) 素の Error だったので、壊れた .jtdc が「ビューワの不具合かもしれません」と出ていた。ファイルの壊れとして伝える
const fail = (s: string): never => { throw new FormatError('圧縮した一太郎文書を展開できませんでした (' + s + ')。'); };
const MAX_OUT = JTDC_EXPANDED_BYTES;   // 展開後の上限 (読める大きさの上限 300 MB の内側)
export function crc16(b: Uint8Array): number {
  let c = 0;
  for (let i = 0; i < b.length; i++) {
    c ^= b[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xa001 : 0);
  }
  return c;
}
// -lh5- の本体 (data) を size バイトに展開する
export function lh5Decode(data: Uint8Array, size: number): Uint8Array {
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
      dists = ptTree(14, 4, -1);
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
// /JSCompDocument → 中の一太郎文書 (複合文書) のバイト列
export function unwrapJtdc(b: Uint8Array): Uint8Array {
  const MARK = 'JustCompressedDocument';
  if (b.length < 38 || b[0] !== 38 || b[1] !== 0) fail('頭');
  for (let i = 0; i < MARK.length; i++) if (b[2 + i] !== MARK.charCodeAt(i)) fail('頭');
  const a = b.subarray(38);
  if (a.length < 25) fail('LHA の頭が短い');
  const h = a[0] + 2, level = a[20], nameLen = a[21];
  if (level !== 1) fail('LHA の頭のレベル ' + level);
  if (String.fromCharCode(a[2], a[3], a[4], a[5], a[6]) !== '-lh5-') fail('LHA の方式');
  if (h > a.length || h < 27 + nameLen) fail('LHA の頭の長さ');
  let sum = 0;
  for (let i = 2; i < h; i++) sum = (sum + a[i]) & 255;
  if (sum !== a[1]) fail('LHA の頭の検査値');
  const u16 = (i: number) => a[i] | (a[i + 1] << 8);
  const u32 = (i: number) => (a[i] | (a[i + 1] << 8) | (a[i + 2] << 16) | (a[i + 3] << 24)) >>> 0;
  if (u16(h - 2) !== 0) fail('拡張ヘッダー');   // 見た 31 件は拡張ヘッダーの長さが 0
  const packed = u32(7), size = u32(11);
  if (size > MAX_OUT) fail('展開後が大きすぎる');
  if (h + packed > a.length) fail('圧縮の本体の長さ');
  const tail = a.subarray(h + packed);
  if (tail.length > 1 || (tail.length === 1 && tail[0] !== 0)) fail('後ろに余り');
  const out = lh5Decode(a.subarray(h, h + packed), size);
  if (crc16(out) !== u16(22 + nameLen)) fail('CRC');
  return out;
}
