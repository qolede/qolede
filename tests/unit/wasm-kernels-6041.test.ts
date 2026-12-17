// 【追加 0.6041】rust/kernels の DWG のページの展開 (R2004 以降の LZ77、R2007 の並べ替えと LZ77) が、0.6040 までの TypeScript の版
// (tests/unit/ref/dwg-pages-ts.ts に凍結) と同じ結果 (中身・誤りの種類と文言・ParseWarn の数) を返すかを、作った流れ・壊した流れで比べる。
// 回数は KERNELS_FUZZ (既定 1500)。移す前の確かめは 10 万回で行った。KERNELS_DWG に DWG のフォルダーを渡すと、実物のページも比べる。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { DwgDecompressor } from '../../src/cad-engine/dwg-bits';
import { Dwg2007Parser } from '../../src/cad-engine/dwg-2007';
import { DwgReader } from '../../src/cad-engine/dwg';
import { ParseWarn } from '../../src/cad-engine/model';
import * as Ref from './ref/dwg-pages-ts';

const N = Number(process.env.KERNELS_FUZZ || 1500);
const sha = (b: Uint8Array) => crypto.createHash('sha256').update(b).digest('hex');
const show = (f: () => Uint8Array) => {
  ParseWarn.reset();
  let s: string;
  try { const r = f(); s = 'ok ' + r.length + ' ' + sha(r); } catch (e) { s = (e as Error).constructor.name + ' ' + (e as Error).message; }
  return s + ' warn ' + ParseWarn.count + ' ' + ParseWarn.samples.join('|');
};
let seed = 5891;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
const randBytes = (n: number, bias: number[] = []) => { const b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = bias.length && rnd(3) === 0 ? bias[rnd(bias.length)] : rnd(256); return b; };
const corrupt = (z: Uint8Array) => {
  const b = Uint8Array.from(z);
  switch (rnd(4)) {
    case 0: for (let k = 1 + rnd(3); k > 0 && b.length; k--) b[rnd(b.length)] ^= 1 << rnd(8); return b;
    case 1: for (let k = 1 + rnd(3); k > 0 && b.length; k--) b[rnd(b.length)] = rnd(256); return b;
    case 2: return b.subarray(0, rnd(b.length + 1));
    default: return randBytes(1 + rnd(300), [0, 0x10, 0x11, 0x20, 0x0F, 0x21, 0x40, 0xFF]);
  }
};
// R2004 の LZ77 の流れを作る (字そのまま・近い写し・遠い写し・長い 0 の並び・終わりの印の有無)
function makeLz77(): { comp: Uint8Array; size: number } {
  const out: number[] = [];
  let size = 0;
  const lit = (n: number) => { // 最初の字の長さ (3 以上)
    if (n - 3 <= 0x0F - 1 && n >= 4) out.push(n - 3);
    else { out.push(0); let r = n - 3 - 0x0F; while (r > 0xFF) { out.push(0); r -= 0xFF; } out.push(Math.max(1, r)); n = 0x0F + 3 + Math.max(1, r) + 0xFF * Math.floor((n - 3 - 0x0F) / 0xFF); }
    for (let i = 0; i < n; i++) out.push(rnd(4) ? 0x41 + rnd(26) : rnd(256));
    size += n;
  };
  lit(4 + rnd(40));
  for (let k = rnd(30); k > 0; k--) {
    const kind = rnd(4);
    const nl = rnd(4);
    if (kind === 0) { const cb = 3 + rnd(12), off = rnd(Math.min(size, 0x3FF)); out.push(0x40 | ((cb + 1) << 4) & 0xF0 | (off & 3) << 2 | nl, off >> 2); size += cb; }
    else if (kind === 1) { const cb = 3 + rnd(30), off = rnd(Math.min(size, 0x3FFF)); out.push(0x1E + cb, (off & 0x3F) << 2 | nl, off >> 6); size += cb; }
    else if (kind === 2) { const cb = 0x21 + rnd(600); out.push(0x20); let r = cb - 0x21; while (r > 0xFE) { out.push(0); r -= 0xFF; } out.push(r + 0 || 1); const off = rnd(Math.max(1, size)); out.push((off & 0x3F) << 2 | nl, off >> 6); size += cb; }
    else { const cb = 2 + rnd(15), off = rnd(200); out.push(0x10 | (cb - 2), (off & 0x3F) << 2 | nl, off >> 6); size += cb; }
    for (let i = 0; i < nl; i++) out.push(rnd(256));
    size += nl;
  }
  if (rnd(2)) out.push(0x11);
  return { comp: Uint8Array.from(out), size: size + rnd(3) * rnd(50) };
}

describe('kernels の dwg_lz77 (R2004 以降)', () => {
  test(`作った流れ・壊した流れ ${N} 回`, () => {
    for (let i = 0; i < N; i++) {
      const { comp, size } = makeLz77();
      const c = rnd(3) ? comp : corrupt(comp);
      const dec = rnd(5) ? size : rnd(size * 2 + 1);
      expect(show(() => DwgDecompressor.decompress(c, dec)), 'i=' + i).toBe(show(() => Ref.decompress(c, dec)));
    }
  });
  test('大きさの記録の確かめ・空', () => {
    for (const [c, d] of [[new Uint8Array(0), 0], [new Uint8Array(0), 5], [Uint8Array.from([0x11]), 0], [Uint8Array.from([5, 1, 2, 3, 4, 5, 6, 7, 8]), 3], [Uint8Array.from([1]), 1e9]] as [Uint8Array, number][])
      expect(show(() => DwgDecompressor.decompress(c, d))).toBe(show(() => Ref.decompress(c, d)));
  });
});

describe('kernels の dwg_rs・dwg_r2007 (R2007)', () => {
  test(`並べ替え ${N} 回`, () => {
    for (let i = 0; i < N; i++) {
      const blocks = rnd(20), size = [239, 251, 1 + rnd(300)][rnd(3)], src = randBytes(rnd(blocks * 255 + 50));
      expect(show(() => Dwg2007Parser.decodeRs(src, blocks, size)), 'i=' + i).toBe(show(() => Ref.decodeRs(src, blocks, size)));
    }
  });
  test(`LZ77 (でたらめ・壊した流れ) ${N * 4} 回`, () => {
    for (let i = 0; i < N * 4; i++) {
      const src = randBytes(rnd(4) ? 2 + rnd(400) : rnd(4), [0x20, 0x00, 0x0F, 0x10, 0x2F, 0xF0, 0xFF, 0x07, 0x08]);
      const size = [0, 1, 272, rnd(3000), src.length * 3][rnd(5)];
      expect(show(() => Dwg2007Parser.decompressR2007(src, size)), 'i=' + i).toBe(show(() => Ref.decompressR2007(src, size)));
    }
  });
});

// 実物の DWG のページ (KERNELS_DWG のフォルダーの .dwg を読み、展開に渡るページを両方で展開して比べる)
const dir = process.env.KERNELS_DWG;
describe.skipIf(!dir)('実物の DWG のページ', () => {
  test('同じ中身', async () => {
    const files = fs.readdirSync(dir!, { recursive: true }).map(String).filter(f => /\.dwg$/i.test(f));
    const D = DwgDecompressor as unknown as { decompress: (c: Uint8Array, n: number) => Uint8Array };
    const P = Dwg2007Parser as unknown as { decompressR2007: (c: Uint8Array, n: number) => Uint8Array; decodeRs: (c: Uint8Array, b: number, s: number) => Uint8Array };
    const o1 = D.decompress, o2 = P.decompressR2007, o3 = P.decodeRs;
    let pages = 0;
    D.decompress = (c, n) => { const r = o1(c, n); expect(sha(r)).toBe(sha(Ref.decompress(c, n))); pages++; return r; };
    P.decompressR2007 = (c, n) => { const r = o2(c, n); expect(sha(r)).toBe(sha(Ref.decompressR2007(c, n))); pages++; return r; };
    P.decodeRs = (c, b, s) => { const r = o3(c, b, s); expect(sha(r)).toBe(sha(Ref.decodeRs(c, b, s))); pages++; return r; };
    try {
      for (const f of files) { const b = fs.readFileSync(path.join(dir!, f)); try { await DwgReader.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.length), f); } catch { /* 読めない図面は飛ばす */ } }
    } finally { D.decompress = o1; P.decompressR2007 = o2; P.decodeRs = o3; }
    expect(pages).toBeGreaterThan(0);
  }, 600000);
});
