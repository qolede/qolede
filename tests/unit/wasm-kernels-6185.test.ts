// 【追加 0.6185】rust/kernels の tiff_color・tiff_gray を画素の範囲ごとに呼ぶ TIFF の色の変換 (colorToRgba・grayToRgba) が、
// 0.6184 までの TypeScript の版 (tests/unit/ref/tiff-rgba-ts.ts に凍結) と同じ RGBA を返すかを比べる。回数は KERNELS_FUZZ (既定 1500)。
// 透明度 (掛けた・掛けていない)・ReferenceBlackWhite (ふつう・逆・NaN・無限大)・反転・区切りをまたぐ大きな絵も入れる。
import crypto from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { TiffDecoder } from '../../src/tiff/tiff-decoder';
import * as Ref from './ref/tiff-rgba-ts';

type Fn = (S: Ref.SampleSet, out: Uint8Array, n: number) => void;
const I = (TiffDecoder as unknown as { _internal: { colorToRgba: Fn; grayToRgba: Fn } })._internal;
const N = Number(process.env.KERNELS_FUZZ || 1500);
const sha = (b: Uint8Array) => crypto.createHash('sha256').update(b).digest('hex');
let seed = 6045;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
const pick = <T>(a: T[]) => a[rnd(a.length)];

function randSet(n: number, gray: boolean): Ref.SampleSet {
  const spp = gray ? 1 + rnd(3) : 3 + rnd(3);
  const samples = new Uint8Array(n * spp);
  for (let i = 0; i < samples.length; i++) samples[i] = rnd(4) === 0 ? pick([0, 1, 254, 255]) : rnd(256);
  const extraSamples = rnd(4) === 0 ? [] : [pick([0, 1, 2, 3])];
  const bps = pick([8, 8, 16, 1, 0, 32]);
  const tags: Record<number, any> = {};
  if (rnd(2)) {
    const f = 2 ** bps - 1;
    tags[532] = pick([
      () => [0, f, 0, f, 0, f],
      () => [16 * f / 255, 235 * f / 255, 16 * f / 255, 240 * f / 255, 16 * f / 255, 240 * f / 255],
      () => Array.from({ length: 6 }, () => rnd(2 * f + 2) - f / 2),
      () => [0, f, 128 * f / 255, f, 128 * f / 255, f],
      () => [NaN, 1, Infinity, -Infinity, 3, 3],
      () => [5, 5, 200, 10, 0, 0],
    ])();
  }
  return { samples, spp, extraSamples, photometric: gray ? pick([0, 1]) : pick([2, 6, 2]), tags, bps };
}
function same(fnNew: Fn, fnRef: Fn, S: Ref.SampleSet, n: number, tag: string) {
  const a = new Uint8Array(n * 4), b = new Uint8Array(n * 4);
  fnNew(S, a, n); fnRef(S, b, n);
  expect(sha(a), tag).toBe(sha(b));
}

describe('kernels の tiff_color・tiff_gray', () => {
  test(`RGB ${N} 回`, () => {
    for (let i = 0; i < N; i++) { const n = rnd(300); same(I.colorToRgba, Ref.colorToRgba, randSet(n, false), n, 'i=' + i); }
  });
  test(`灰色 ${N} 回`, () => {
    for (let i = 0; i < N; i++) { const n = rnd(300); same(I.grayToRgba, Ref.grayToRgba, randSet(n, true), n, 'i=' + i); }
  });
  test('灰色の透明度は 256 × 256 通り全部', () => {
    const n = 65536, samples = new Uint8Array(n * 2);
    for (let i = 0; i < n; i++) { samples[2 * i] = i & 255; samples[2 * i + 1] = i >> 8; }
    for (const photometric of [0, 1]) same(I.grayToRgba, Ref.grayToRgba, { samples, spp: 2, extraSamples: [1], photometric, tags: {}, bps: 8 }, n, 'gray ' + photometric);
    const s4 = new Uint8Array(n * 4);
    for (let i = 0; i < n; i++) { s4[4 * i] = s4[4 * i + 1] = s4[4 * i + 2] = i & 255; s4[4 * i + 3] = i >> 8; }
    same(I.colorToRgba, Ref.colorToRgba, { samples: s4, spp: 4, extraSamples: [1], photometric: 2, tags: { 532: [16, 235, 16, 240, 16, 240] }, bps: 8 }, n, 'rgba');
  });
  test('区切りをまたぐ大きな絵 (300 万画素)', () => {
    for (const gray of [false, true]) {
      const n = 3_000_001, S = randSet(n, gray);
      same(gray ? I.grayToRgba : I.colorToRgba, gray ? Ref.grayToRgba : Ref.colorToRgba, S, n, 'big ' + gray);
    }
  }, 120000);
});
