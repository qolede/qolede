// 【追加 0.6343】rust/kernels の adpcm (IMA ADPCM・Microsoft ADPCM) が、0.6342 までの TypeScript の版
// (tests/unit/ref/adpcm-ts.ts に凍結) を塊ごとに呼んでつないだものと同じ標本を返すかを比べる。回数は KERNELS_FUZZ (既定 1500)。
// 小数の標本数 (AVI)・壊れた塊・大きな係数 (32 ビットの折り返し) も入れる。
import crypto from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { adpcmBlocks, WAVE_IMA_ADPCM, WAVE_MS_ADPCM } from '../../src/app/formats/media/wav-adpcm';
import * as Ref from './ref/adpcm-ts';

const N = Number(process.env.KERNELS_FUZZ || 1500);
const sha = (a: Int16Array) => crypto.createHash('sha256').update(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)).digest('hex');
let seed = 5893;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
const randBytes = (n: number) => { const b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = rnd(256); return b; };

function refBlocks(b: Uint8Array, align: number, kind: number, ch: number, spb: number, coefs: number[][]) {
  const parts: Int16Array[] = [];
  for (let p = 0; p < b.length; p += align) {
    const blk = b.subarray(p, Math.min(b.length, p + align));
    parts.push(kind === WAVE_IMA_ADPCM ? Ref.imaBlock(blk, ch, spb) : Ref.msAdpcmBlock(blk, ch, spb, coefs));
  }
  const o = new Int16Array(parts.reduce((s, x) => s + x.length, 0));
  let k = 0; for (const x of parts) { o.set(x, k); k += x.length; }
  return o;
}

describe('kernels の adpcm', () => {
  for (const kind of [WAVE_IMA_ADPCM, WAVE_MS_ADPCM]) {
    test(`${kind === WAVE_IMA_ADPCM ? 'IMA' : 'MS'} ${N} 回`, () => {
      for (let i = 0; i < N; i++) {
        const ch = 1 + rnd(4);
        const align = rnd(8) === 0 ? 1 + rnd(40) : (kind === WAVE_IMA_ADPCM ? 4 * ch * (1 + rnd(64)) : 7 * ch + ch * rnd(256));
        const calc = kind === WAVE_IMA_ADPCM ? ((align - 4 * ch) * 8) / (4 * ch) + 1 : ((align - 7 * ch) * 2) / ch + 2;
        const r = rnd(6);
        const spb = r === 0 ? rnd(5) : r === 1 ? Math.max(0, calc) * Math.random() : r === 2 ? Math.max(0, calc) + 0.5 : Math.max(0, Math.floor(calc));
        const coefs = rnd(3) === 0 ? Array.from({ length: 1 + rnd(9) }, () => [rnd(65536) - 32768, rnd(65536) - 32768]) : Ref.MS_COEFS;
        const b = randBytes(rnd(4) === 0 ? rnd(200) : align * (1 + rnd(8)) + (rnd(2) ? rnd(align) : 0));
        // MS は delta を大きくして折り返しも通す
        if (kind === WAVE_MS_ADPCM && rnd(2)) for (let p = 0; p + 7 * ch <= b.length; p += align) for (let c = 0; c < ch; c++) b[p + ch + 2 * c + 1] = 0x7f;
        const got = adpcmBlocks(b, align, kind, ch, spb, coefs), exp = refBlocks(b, align, kind, ch, spb, coefs);
        expect(got.length, `i=${i} ch=${ch} align=${align} spb=${spb}`).toBe(exp.length);
        expect(sha(got), `i=${i}`).toBe(sha(exp));
      }
    });
  }
  test('空・ch 0', () => {
    expect(adpcmBlocks(new Uint8Array(0), 36, WAVE_IMA_ADPCM, 1, 65).length).toBe(0);
    expect(adpcmBlocks(new Uint8Array(100), 36, WAVE_IMA_ADPCM, 0, 65).length).toBe(Ref.imaBlock(new Uint8Array(36), 0, 65).length);
  });
});
