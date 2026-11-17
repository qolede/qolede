// 【追加 0.639】TIFF の LZW と CCITT (MH・G4) の復号。0.639 で速くした所が、前と同じバイト列を出すことを確かめる。
// LZW は 0.638 までの関数 (下の lzwBefore。辞書を配列で持つ) と、壊れた入力も含めて比べる。
// CCITT は、ここで作った符号 (MH と G4 の水平モード) を、元の画素と比べる。
import { describe, expect, test } from 'vitest';
import { TiffDecoder } from '../../src/tiff/tiff-decoder';

const { decodeLZW, decodeCCITT } = TiffDecoder._internal;

/** 0.638 までの decodeLZW (符号の数の上限は小さくしてある) */
function lzwBefore(u8: Uint8Array, expected: number, maxCodes = 1 << 26) {
  const out = new Uint8Array(expected);
  let o = 0;
  const dict: (number[] | null)[] = new Array(4096);
  let dictLen = 0;
  const resetDict = () => { dict.length = 0; for (let i = 0; i < 256; i++) dict[i] = [i]; dict[256] = null; dict[257] = null; dictLen = 258; };
  resetDict();
  let bitLen = 9, bitPos = 0, prev: number[] | null = null;
  const total = u8.length * 8;
  const next = () => {
    if (bitPos + bitLen > total) return 257;
    let v = 0;
    for (let i = 0; i < bitLen; i++) { const p = bitPos + i; v = (v << 1) | ((u8[p >> 3] >> (7 - (p & 7))) & 1); }
    bitPos += bitLen;
    return v;
  };
  for (let guard = 0; guard < maxCodes; guard++) {
    const code = next();
    if (code === 257) break;
    if (code === 256) { resetDict(); bitLen = 9; prev = null; continue; }
    let entry: number[];
    if (code < dictLen && dict[code]) entry = dict[code]!;
    else if (prev) entry = prev.concat([prev[0]]);
    else break;
    for (let i = 0; i < entry.length; i++) { if (o < expected) out[o++] = entry[i]; }
    if (prev && dictLen < 4096) dict[dictLen++] = prev.concat([entry[0]]);
    prev = entry;
    if (dictLen + 1 >= 512 && bitLen === 9) bitLen = 10;
    else if (dictLen + 1 >= 1024 && bitLen === 10) bitLen = 11;
    else if (dictLen + 1 >= 2048 && bitLen === 11) bitLen = 12;
    if (o >= expected) break;
  }
  return out;
}

/** TIFF の LZW (MSB first、early change) で符号化する。Clear を時々入れる */
export function encodeLZW(src: Uint8Array) {
  const out: number[] = [];
  let acc = 0, nb = 0, width = 9;
  const put = (c: number) => { acc = acc * (1 << width) + c; nb += width; while (nb >= 8) { out.push(Math.floor(acc / 2 ** (nb - 8)) & 255); nb -= 8; } acc %= 2 ** nb; };
  let dict = new Map<number, number>(), next = 258;
  put(256);
  if (!src.length) { put(257); if (nb) out.push((acc * 2 ** (8 - nb)) & 255); return Uint8Array.from(out); }
  let w = src[0];
  for (let i = 1; i < src.length; i++) {
    const c = src[i], key = w * 256 + c, hit = dict.get(key);
    if (hit !== undefined) { w = hit; continue; }
    put(w);
    dict.set(key, next++);
    if (next >= (1 << width) && width < 12) width++;
    if (next >= 4094) { put(256); dict = new Map(); next = 258; width = 9; }
    w = c;
  }
  put(w);
  put(257);
  if (nb) out.push((acc * 2 ** (8 - nb)) & 255);
  return Uint8Array.from(out);
}

let seed = 1;
const rnd = (k: number) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) % k);
const eq = (a: Uint8Array, b: Uint8Array) => a.length === b.length && Buffer.from(a).equals(Buffer.from(b));

describe('LZW', () => {
  const samples = [
    new Uint8Array(0),
    Uint8Array.from([7]),
    new Uint8Array(20000).fill(0x41),                                       // 長い語ができる
    Uint8Array.from({ length: 60000 }, (_, i) => (i * 7 + (i >> 9)) & 255),
    Uint8Array.from({ length: 60000 }, () => rnd(256)),                       // 圧縮が効かない
    Uint8Array.from({ length: 200000 }, (_, i) => ((i % 640) >> 3) ^ ((i / 640) >> 4)),
  ];
  test('作った流れは元に戻り、前の関数と同じ', () => {
    for (const s of samples) {
      const z = encodeLZW(s);
      expect(eq(decodeLZW(z, s.length), s)).toBe(true);
      for (const n of [s.length, s.length + 100, s.length >> 1, 1]) expect(eq(decodeLZW(z, n), lzwBefore(z, n))).toBe(true);
    }
  });
  test('壊れた入力 (ビット反転・切り詰め・でたらめ) でも前の関数と同じ', () => {
    let n = 0;
    for (const s of samples.slice(2)) {
      const z = encodeLZW(s);
      for (let t = 0; t < 400; t++) {
        const c = Uint8Array.from(z);
        for (let k = 1 + rnd(4); k > 0; k--) c[rnd(c.length)] ^= 1 << rnd(8);
        expect(eq(decodeLZW(c, s.length), lzwBefore(c, s.length))).toBe(true);
        n++;
      }
      for (let i = 0; i < z.length; i += Math.max(1, z.length >> 6)) { expect(eq(decodeLZW(z.subarray(0, i), s.length), lzwBefore(z.subarray(0, i), s.length))).toBe(true); n++; }
    }
    for (let t = 0; t < 2000; t++) {
      const c = Uint8Array.from({ length: 1 + rnd(400) }, () => rnd(256));
      const m = rnd(3000);
      expect(eq(decodeLZW(c, m), lzwBefore(c, m))).toBe(true);
      n++;
    }
    expect(n).toBeGreaterThan(3000);
  });
});

// ---- CCITT: 白・黒の長さの符号 (T.4 の表から、試験で使う分) ----
const WT = ['00110101', '000111', '0111', '1000', '1011', '1100', '1110', '1111', '10011', '10100', '00111', '01000', '001000', '000011', '110100', '110101', '101010', '101011', '0100111', '0001100', '0001000', '0010111', '0000011', '0000100', '0101000', '0101011', '0010011', '0100100', '0011000', '00000010', '00000011', '00011010', '00011011', '00010010', '00010011', '00010100', '00010101', '00010110', '00010111', '00101000', '00101001', '00101010', '00101011', '00101100', '00101101', '00000100', '00000101', '00001010', '00001011', '01010010', '01010011', '01010100', '01010101', '00100100', '00100101', '01011000', '01011001', '01011010', '01011011', '01001010', '01001011', '00110010', '00110011', '00110100'];
const WM64 = '11011';   // 白 64 (何回でも重ねられる)
const BT: Record<number, string> = { 0: '0000110111', 1: '010', 2: '11', 3: '10', 4: '011', 5: '0011', 6: '0010', 7: '00011' };
const runCode = (white: boolean, r: number) => {
  if (!white) return BT[r];
  let s = '';
  for (; r >= 64; r -= 64) s += WM64;
  return s + WT[r];
};
/** 1 行を白・黒の長さの並びにする (白から始まる) */
function makeRows(width: number, height: number) {
  const rows: number[][] = [];
  for (let y = 0; y < height; y++) {
    const runs: number[] = [];
    let x = 0;
    while (x < width) {
      const w = Math.min(width - x, rnd(4) ? rnd(40) : 64 + rnd(400));
      const b = Math.min(width - x - w, rnd(8));
      runs.push(w, b);
      x += w + b;
    }
    rows.push(runs);
  }
  return rows;
}
const pixels = (rows: number[][], width: number) => {
  const out = new Uint8Array(width * rows.length);
  rows.forEach((runs, y) => { let x = 0; runs.forEach((r, i) => { if (i & 1) out.fill(1, y * width + x, y * width + x + r); x += r; }); });
  return out;
};
const bitsToBytes = (s: string) => Uint8Array.from({ length: Math.ceil(s.length / 8) }, (_, i) => parseInt(s.slice(i * 8, i * 8 + 8).padEnd(8, '0'), 2));

describe('CCITT', () => {
  test('MH (行ごとにバイトを揃える)', () => {
    const W = 1000, rows = makeRows(W, 60);
    // 復号は幅に届いた所で行を終えるので、届いた後の長さ (黒 0) は書かない
    const bits = rows.map(runs => { let x = 0; const s = runs.map((r, i) => { if (x >= W) return ''; x += r; return runCode(!(i & 1), r); }).join(''); return s.padEnd(Math.ceil(s.length / 8) * 8, '0'); }).join('');
    expect(eq(decodeCCITT(bitsToBytes(bits), W, rows.length, 2, 0, false), pixels(rows, W))).toBe(true);
  });
  test('G4 (水平モードだけで作った行)', () => {
    const W = 2000, rows = makeRows(W, 80);
    const bits = rows.map(runs => { let s = ''; for (let i = 0; i < runs.length; i += 2) s += '001' + runCode(true, runs[i]) + runCode(false, runs[i + 1]); return s; }).join('');
    expect(eq(decodeCCITT(bitsToBytes(bits), W, rows.length, 4, 0, false), pixels(rows, W))).toBe(true);
    // 途中で切れた流れでも、読めた行までは同じ
    const cut = decodeCCITT(bitsToBytes(bits).subarray(0, 900), W, rows.length, 4, 0, false);
    expect(eq(cut.subarray(0, W * 3), pixels(rows, W).subarray(0, W * 3))).toBe(true);
  });
});
