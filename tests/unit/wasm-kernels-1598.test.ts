// 【追加 0.1598】rust/kernels (WebAssembly) の TIFF の CCITT (MH・G3・G4) と LZW の展開が、0.1597 までの TypeScript
// (tests/unit/ref/tiff-ccitt-ts.ts に凍結) と同じ変化点・同じバイトを返すことを、作った流れ・壊した流れ・でたらめなバイトで確かめる。
import { describe, expect, test } from 'vitest';
import { TiffDecoder } from '../../src/tiff/tiff-decoder';
import { decodeCCITT as ccittTs, decodeLZW as lzwTs } from './ref/tiff-ccitt-ts';

const { decodeCCITT, decodeLZW } = TiffDecoder._internal;
// LZW の符号器 (tiff-codec.test.ts と同じ)
function encodeLZW(src: Uint8Array) {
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

const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = 1598;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
const rows = (f: (onRow: (y: number, c: ArrayLike<number>) => void) => void) => { const r: string[] = []; f((y, c) => r.push(y + ':' + Array.from(c).join(','))); return r.join('|'); };

// 白黒の絵を G4 (水平モードと垂直 V0 を混ぜる) にする代わりに、TS の版で読める流れを「でたらめ + 有効な頭」で作る:
// 水平モードだけの G4 (perf-0986 と同じ符号)
const WT = ['00110101', '000111', '0111', '1000', '1011', '1100', '1110', '1111', '10011', '10100', '00111', '01000', '001000', '000011', '110100', '110101', '101010', '101011', '0100111', '0001100', '0001000', '0010111', '0000011', '0000100', '0101000', '0101011', '0010011', '0100100', '0011000', '00000010', '00000011', '00011010', '00011011', '00010010', '00010011', '00010100', '00010101', '00010110', '00010111', '00101000', '00101001', '00101010', '00101011', '00101100', '00101101', '00000100', '00000101', '00001010', '00001011', '01010010', '01010011', '01010100', '01010101', '00100100', '00100101', '01011000', '01011001', '01011010', '01011011', '01001010', '01001011', '00110010', '00110011', '00110100'];
const BT = ['0000110111', '010', '11', '10', '011', '0011', '0010', '00011'];
const white = (r: number) => { let s = ''; for (; r >= 64; r -= 64) s += '11011'; return s + WT[r]; };
function g4(w: number, h: number) {
  let bits = '';
  for (let y = 0; y < h; y++) {
    let x = 0;
    while (x < w) {
      const a = Math.min(w - x, rnd(rnd(2) ? 30 : 200)), b = Math.min(w - x - a, rnd(8));
      bits += rnd(6) ? '001' + white(a) + BT[b] : '1';   // ときどき V0
      x += a + b;
      if (a + b === 0) x++;
    }
  }
  return Uint8Array.from({ length: Math.ceil(bits.length / 8) }, (_, i) => parseInt(bits.slice(i * 8, i * 8 + 8).padEnd(8, '0'), 2));
}
const noise = (n: number) => Uint8Array.from({ length: n }, () => rnd(256));
const corrupt = (b: Uint8Array) => { const c = Uint8Array.from(b); for (let k = 1 + rnd(3); k > 0 && c.length; k--) c[rnd(c.length)] ^= 1 << rnd(8); return rnd(4) ? c : c.subarray(0, rnd(c.length + 1)); };

describe('kernels の CCITT', () => {
  test(`作った G4・壊した G4・でたらめなバイト (MH・G3・G4) ${N} 回`, () => {
    for (let i = 0; i < N; i++) {
      const w = 1 + rnd(300), h = 1 + rnd(40);
      const kind = rnd(3);
      const data = kind === 0 ? g4(w, h) : kind === 1 ? corrupt(g4(w, h)) : noise(rnd(400));
      const mode = kind < 2 ? 4 : [2, 3, 4][rnd(3)], t4 = [0, 1, 4, 5][rnd(4)], align = rnd(4) === 0;
      const a = rows(on => decodeCCITT(data, w, h, mode, t4, align, on)), b = rows(on => ccittTs(data, w, h, mode, t4, align, on as any));
      expect(a, `i=${i} mode=${mode}`).toBe(b);
      if (i % 50 === 0) expect(Buffer.from(decodeCCITT(data, w, h, mode, t4, align)).equals(Buffer.from(ccittTs(data, w, h, mode, t4, align)))).toBe(true);
    }
  });
});

describe('kernels の LZW', () => {
  test(`作った流れ・壊した流れ・でたらめなバイト・古い形 ${N} 回`, () => {
    for (let i = 0; i < N; i++) {
      const src = rnd(2) ? noise(rnd(5000)) : Uint8Array.from({ length: rnd(20000) }, (_, k) => (k * 7 + (k >> 5)) % 13);
      const kind = rnd(3);
      const data = kind === 0 ? encodeLZW(src) : kind === 1 ? corrupt(encodeLZW(src)) : noise(rnd(2000));
      const exp = [src.length, src.length + 10, src.length >> 1, rnd(3000)][rnd(4)], compat = rnd(5) === 0;
      expect(Buffer.from(decodeLZW(data, exp, compat)).equals(Buffer.from(lzwTs(data, exp, compat))), 'i=' + i).toBe(true);
    }
  });
});
