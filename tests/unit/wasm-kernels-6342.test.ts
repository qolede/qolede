// 【追加 0.6342】rust/kernels の TIFF の PackBits と横の差分 (Predictor 2) が、0.6341 までの TypeScript の版
// (tests/unit/ref/tiff-more-ts.ts に凍結) と同じ結果を返すかを、作った入力・壊した入力で比べる。回数は KERNELS_FUZZ (既定 1500)。
import crypto from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { TiffDecoder } from '../../src/tiff/tiff-decoder';
import * as Ref from './ref/tiff-more-ts';

const N = Number(process.env.KERNELS_FUZZ || 1500);
const sha = (b: Uint8Array) => crypto.createHash('sha256').update(b).digest('hex');
let seed = 5892;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
const randBytes = (n: number) => { const b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = rnd(256); return b; };
const I = (TiffDecoder as unknown as { _internal: { decodePackBits: (u: Uint8Array, n: number) => Uint8Array } })._internal;

describe('kernels の packbits', () => {
  test(`作った流れ・でたらめ ${N} 回`, () => {
    for (let i = 0; i < N; i++) {
      let src: Uint8Array;
      if (rnd(2)) {
        const parts: number[] = [];
        for (let k = rnd(60); k > 0; k--) {
          const r = rnd(3);
          if (r === 0) { const c = 2 + rnd(127); parts.push(257 - c, rnd(256)); } else if (r === 1) { const c = 1 + rnd(128); parts.push(c - 1); for (let j = 0; j < c; j++) parts.push(rnd(256)); } else parts.push(128);
        }
        src = Uint8Array.from(parts);
        if (rnd(4) === 0) src = src.subarray(0, rnd(src.length + 1));
      } else src = randBytes(rnd(500));
      const exp = rnd(3000);
      expect(sha(I.decodePackBits(src, exp)), 'i=' + i).toBe(sha(Ref.decodePackBits(src, exp)));
    }
  });
});

describe('kernels の predictor2', () => {
  // applyPredictor は中で使うだけなので、同じ入力を 2 つ作り、片方を TS の版、片方を部品で戻す
  const run = (TiffDecoder as unknown as { _internal: Record<string, unknown> })._internal.applyPredictor as ((b: Uint8Array, p: number, w: number, s: number, bps: number, le: boolean) => Uint8Array) | undefined;
  test.skipIf(!run)(`8・16・32・64 ビット ${N} 回`, () => {
    for (let i = 0; i < N; i++) {
      const bps = [8, 16, 32, 64, 4][rnd(5)], spp = 1 + rnd(5), w = 1 + rnd(70), le = !!rnd(2);
      const len = rnd(3) ? w * spp * (bps / 8) * (1 + rnd(6)) : rnd(4000);
      const a = randBytes(Math.floor(len)), b = Uint8Array.from(a);
      const ra = run!(a, 2, w, spp, bps, le), rb = Ref.applyPredictor(b, 2, w, spp, bps, le);
      expect(ra).toBe(a);   // その場で書き換えて同じものを返す
      expect(sha(ra), 'i=' + i).toBe(sha(rb));
    }
  });
});
