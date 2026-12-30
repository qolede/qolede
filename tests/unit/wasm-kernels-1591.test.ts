// 【追加 0.1591】rust/kernels (WebAssembly) の展開が、0.1590 までの TypeScript の版 (tests/unit/ref に凍結) と同じ結果を返すかを
// 作った流れ・壊した流れで比べる。結果 (中身・consumed) も例外 (種類と文言) も同じであること。
// 【変更 0.9951】展開は zlib-rs と deflate64 crate に換えた (rust/kernels/src/inflate.rs)。凍結した前の TypeScript と同じ結果になることをここで確かめる。
// 回数は KERNELS_FUZZ (既定 1500)。移す前の確かめは 10 万回で行った。
import crypto from 'node:crypto';
import { constants, deflateRawSync } from 'node:zlib';
import { describe, expect, test } from 'vitest';
import { inflateRaw } from '../../src/cad-engine/common/inflate-raw';
import { inflate64 } from '../../src/common/archive/inflate64';
import { inflateRaw as inflateRawTs } from './ref/inflate-raw-ts';
import { inflate64 as inflate64Ts } from './ref/inflate64-ts';
// @ts-expect-error 型の無い .mjs
import { deflate64Fixed } from '../fixtures/zip-crypt-make.mjs';

const N = Number(process.env.KERNELS_FUZZ || 1500);
const sha = (b: Uint8Array) => crypto.createHash('sha256').update(b).digest('hex');
const show = (f: () => { bytes: Uint8Array; consumed: number }) => {
  try { const r = f(); return 'ok ' + r.consumed + ' ' + r.bytes.length + ' ' + sha(r.bytes); } catch (e) { return (e as Error).constructor.name + ' ' + (e as Error).message; }
};
let seed = 12345;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
const sources = (() => {
  const text = Buffer.from('(Layer 1 abc)'.repeat(300) + Array.from({ length: 3000 }, (_, i) => (i * 7919) % 251).join(','));
  const rand = Buffer.alloc(20000);
  for (let i = 0; i < rand.length; i++) rand[i] = rnd(256);
  const opts = [{ level: 0 }, { level: 1 }, { level: 9 }, { strategy: constants.Z_FIXED }, { strategy: constants.Z_HUFFMAN_ONLY }, { strategy: constants.Z_RLE }];
  return [text, rand, Buffer.from('a'), Buffer.alloc(0)].flatMap(s => opts.map(o => deflateRawSync(s, o)));
})();
// 壊す: ビットを反転・バイトを書き換え・途中で切る・でたらめ
const corrupt = (z: Uint8Array) => {
  const b = Buffer.from(z);
  switch (rnd(4)) {
    case 0: for (let k = 1 + rnd(3); k > 0 && b.length; k--) b[rnd(b.length)] ^= 1 << rnd(8); return b;
    case 1: for (let k = 1 + rnd(3); k > 0 && b.length; k--) b[rnd(b.length)] = rnd(256); return b;
    case 2: return b.subarray(0, rnd(b.length + 1));
    default: { const r = Buffer.alloc(1 + rnd(200)); for (let i = 0; i < r.length; i++) r[i] = rnd(256); return r; }
  }
};

describe('kernels の inflate_raw (W2D・DGN)', () => {
  test('作った流れ・辞書・途中から・上限', () => {
    const dict = Buffer.from('dictionary '.repeat(50));
    for (const z of sources) {
      for (const [input, start, prefix, limit] of [[z, 0, Buffer.alloc(0), undefined], [Buffer.concat([Buffer.from([9, 9]), z, Buffer.from([1])]), 2, dict, undefined], [z, 0, dict, 600], [z, 0, Buffer.alloc(0), 10], [z, z.length + 5, Buffer.alloc(0), undefined]] as const) {
        expect(show(() => inflateRaw(input, start, prefix, limit))).toBe(show(() => inflateRawTs(input, start, prefix, limit)));
      }
    }
  });
  test(`壊した流れ ${N} 回`, () => {
    for (let i = 0; i < N; i++) {
      const c = corrupt(sources[rnd(sources.length)]);
      const pre = rnd(3) ? Buffer.alloc(0) : Buffer.alloc(rnd(40000), 7);
      const lim = rnd(4) ? undefined : rnd(100000);
      expect(show(() => inflateRaw(c, 0, pre, lim)), 'i=' + i).toBe(show(() => inflateRawTs(c, 0, pre, lim)));
    }
  });
});

describe('kernels の inflate64 (Deflate64・gzip の続き)', () => {
  const both = (c: Uint8Array, cap: number, d64: boolean) => {
    const a = { consumed: -1 }, b = { consumed: -1 };
    const x = show(() => ({ bytes: inflate64(c, cap, d64, a), consumed: a.consumed }));
    const y = show(() => ({ bytes: inflate64Ts(c, cap, d64, b), consumed: b.consumed }));
    // 【変更 0.9951】上限 (cap) で止めたときの consumed は決まりが無い (zlib-rs は先まで読む。呼ぶ側は上限に届いたら大きすぎとして捨てる) ので比べない
    const atCap = (s: string) => { const m = /^ok (\d+) (\d+) /.exec(s); return m && Number(m[2]) === cap ? s.replace(/^ok \d+/, 'ok -') : s; };
    return [atCap(x), atCap(y)];
  };
  // 【変更 0.9951】Deflate64 は deflate64 crate (.NET の展開を写したもの)。前の作りより壊れの見分けがゆるく、出力の前を指す距離を誤りにせず
  // 0 として読み進める (ZIP の方式 9 は展開の後に CRC-32 を確かめるので、そこで壊れと分かる)。前の作りが壊れとした流れは、どちらでもよい。
  // 前の作りが読めた流れは、同じ中身であること (使った入力のバイト数は先読みの分だけ違うことがある。ZIP の方式 9 では使わない)
  const noUsed = (s: string) => s.replace(/^ok \S+/, 'ok -');
  const same64 = (x: string, y: string, d64: boolean) => (!d64 ? x : y.startsWith('FormatError') && x.startsWith('ok ') ? y : noUsed(x));
  const want64 = (y: string, d64: boolean) => (d64 ? noUsed(y) : y);
  test('作った流れ (Deflate・Deflate64)・上限で止める', () => {
    const r = Buffer.alloc(70000);
    for (let i = 0; i < r.length; i++) r[i] = rnd(256);
    const d64 = [deflate64Fixed(Buffer.concat([r.subarray(0, 40000), r.subarray(0, 30000)]), [{ lit: 40000 }, { len: 30000, dist: 40000 }]),
      deflate64Fixed(Buffer.concat([r.subarray(0, 1000), r.subarray(0, 1000), r.subarray(0, 1000), r.subarray(0, 1000)]), [{ lit: 1000 }, { len: 3000, dist: 1000 }])];
    for (const z of [...sources, ...d64]) for (const d of [true, false]) for (const cap of [1 << 24, 5000, 0, 1]) {
      const [x, y] = both(z, cap, d);
      expect(same64(x, y, d)).toBe(want64(y, d));
    }
  });
  test(`壊した流れ ${N} 回`, () => {
    for (let i = 0; i < N; i++) {
      const c = corrupt(sources[rnd(sources.length)]);
      const d = rnd(2) === 0;
      const [x, y] = both(c, rnd(3) ? 1 << 24 : rnd(30000), d);
      expect(same64(x, y, d), 'i=' + i).toBe(want64(y, d));
    }
  });
});
