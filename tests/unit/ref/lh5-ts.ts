// =================================================================================================
// 【追加 0.959】LHA の CRC-16 と -lh5-・-lh6-・-lh7- の展開。0.406 から office-core/jtd-lh5.ts (圧縮した一太郎文書) にあったものを
// 移した (フォルダの中の LZH。common/archive/archive.ts)。辞書 8 KB (lh5)・32 KB (lh6)・64 KB (lh7)、符号表は 3 種類のハフマン符号。
// 表が足りない・余る・展開済みより前を指す・本文が余るものは断る。ほかの分野を読まない。
// =================================================================================================
import { FormatError } from '../../../src/common/errors';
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

// =================================================================================================
// 【追加 0.1110】-lh1- の展開 (LHarc 1.x の既定の方式。平成の初めの書庫に多い)。辞書 4 KB (最初はすべて空白 0x20)、一致の長さ 3〜60。
// 文字と長さ (314 記号) は使うたびに頻度を足して組み替える適応型のハフマン符号、距離は上の 6 ビットを決まった表の符号 (3〜8 ビット)、
// 下の 6 ビットをそのまま。奥村晴彦氏の LZHUF と同じ組み方 (lhasa (ISC) の lh1_decoder.c の説明と表で確かめた。コードは写していない)。
// =================================================================================================
const LH1_CODES = 314, LH1_T = LH1_CODES * 2 - 1, LH1_ROOT = LH1_T - 1, LH1_MAX_FREQ = 0x8000, LH1_RING = 4096;
// 距離の上の 6 ビットの符号: 長さ 3 ビットが 1 個、4 が 3 個、5 が 8 個、6 が 12 個、7 が 24 個、8 が 16 個 (合わせて 64)
const LH1_OFFSET_COUNTS = [1, 3, 8, 12, 24, 16];
const LH1_OFFSET = (() => {
  const value = new Uint8Array(256), len = new Uint8Array(256);
  let code = 0, off = 0;
  LH1_OFFSET_COUNTS.forEach((n, i) => {
    const bits = i + 3, step = 1 << (8 - bits);
    for (let j = 0; j < n; j++, off++, code += step) for (let k = 0; k < step; k++) { value[code + k] = off; len[code + k] = bits; }
  });
  return { value, len };
})();
export function lh1Decode(data: Uint8Array, size: number, opts: { fail?: (s: string) => never } = {}): Uint8Array {
  const fail = opts.fail ?? defaultFail;
  let bit = 0;
  const total = data.length * 8;
  const bitAt = (b: number) => (b < total ? (data[b >>> 3] >>> (7 - (b & 7))) & 1 : 0);
  const read = (n: number) => {
    if (bit + n > total) fail('途中で終わっている');
    let v = 0;
    for (let k = 0; k < n; k++, bit++) v = (v << 1) | bitAt(bit);
    return v;
  };
  // 木: freq は頻度 (LH1_T 番目は番兵)、son は子 (葉なら LH1_T + 記号)、prnt は親 (葉の親は LH1_T + 記号の所)
  const freq = new Uint32Array(LH1_T + 1), son = new Int32Array(LH1_T), prnt = new Int32Array(LH1_T + LH1_CODES);
  for (let i = 0; i < LH1_CODES; i++) { freq[i] = 1; son[i] = i + LH1_T; prnt[i + LH1_T] = i; }
  for (let i = 0, j = LH1_CODES; j <= LH1_ROOT; i += 2, j++) { freq[j] = freq[i] + freq[i + 1]; son[j] = i; prnt[i] = prnt[i + 1] = j; }
  freq[LH1_T] = 0xffffffff; prnt[LH1_ROOT] = 0;
  // 頻度が上限に届いたら、葉の頻度を半分にして木を組み直す
  const reconst = () => {
    let j = 0;
    for (let i = 0; i < LH1_T; i++) if (son[i] >= LH1_T) { freq[j] = (freq[i] + 1) >>> 1; son[j] = son[i]; j++; }
    for (let i = 0, k = LH1_CODES; k < LH1_T; i += 2, k++) {
      const f = freq[i] + freq[i + 1];
      let at = k - 1;
      while (f < freq[at]) at--;
      at++;
      freq.copyWithin(at + 1, at, k); freq[at] = f;
      son.copyWithin(at + 1, at, k); son[at] = i;
    }
    for (let i = 0; i < LH1_T; i++) { const s = son[i]; if (s >= LH1_T) prnt[s] = i; else prnt[s] = prnt[s + 1] = i; }
  };
  // 記号 c の頻度を 1 足し、頻度の順が崩れた所は入れ替える
  const update = (c: number) => {
    if (freq[LH1_ROOT] === LH1_MAX_FREQ) reconst();
    let n = prnt[c + LH1_T];
    do {
      const k = ++freq[n];
      let l = n + 1;
      if (k > freq[l]) {
        while (k > freq[++l]);
        l--;
        freq[n] = freq[l]; freq[l] = k;
        const i = son[n]; prnt[i] = l; if (i < LH1_T) prnt[i + 1] = l;
        const j = son[l]; son[l] = i; prnt[j] = n; if (j < LH1_T) prnt[j + 1] = n;
        son[n] = j;
        n = l;
      }
      n = prnt[n];
    } while (n !== 0);
  };
  const ring = new Uint8Array(LH1_RING).fill(0x20);
  let r = 0, pos = 0;
  const out = new Uint8Array(size);
  while (pos < size) {
    let c = son[LH1_ROOT];
    while (c < LH1_T) c = son[c + read(1)];
    c -= LH1_T;
    update(c);
    if (c < 256) { out[pos++] = c; ring[r] = c; r = (r + 1) & (LH1_RING - 1); continue; }
    // 距離: 先の 8 ビットを覗いて上の 6 ビットと符号の長さを決め、その長さだけ進めて下の 6 ビットを読む
    let peek = 0;
    for (let k = 0; k < 8; k++) peek = (peek << 1) | bitAt(bit + k);
    const hi = LH1_OFFSET.value[peek];
    read(LH1_OFFSET.len[peek]);
    const offset = (hi << 6) | read(6);
    const len = c - 256 + 3;
    if (pos + len > size) fail('長さを越える');
    let from = (r - offset - 1) & (LH1_RING - 1);
    for (let k = 0; k < len; k++) {
      const b = ring[from]; from = (from + 1) & (LH1_RING - 1);
      out[pos++] = b; ring[r] = b; r = (r + 1) & (LH1_RING - 1);
    }
  }
  return out;
}
