// 【追加 0.9381】【変更 0.9752】目次を読む所を全部 rust/kernels の disc.rs に移したもの (disc_open・disc_step) も同じく比べる。CD・DVD・BD のイメージの目次 (common/disc-image の discList) のうちバイトをなめる所を rust/kernels の disc.rs に移したものが、
// 0.9380 までの TypeScript (tests/unit/ref/disc-image-ts.ts に凍結) と同じ目次 (名前・大きさ・日時・中身の範囲・壊れの数) か、同じ知らせで断るかを比べる。
// 見本は tests/fixtures/disc-images.mjs の 16 個 (ISO 9660・Joliet・Rock Ridge・UDF 1.50〜2.60・スペアリング・VAT・メタデータ) と、その見出しの区画
// (16 区画目からの 0 でない区画) のバイトを乱数で書き換えたもの・途中で切ったもの。回数は KERNELS_FUZZ (既定 1500)、種は KERNELS_SEED。
import zlib from 'node:zlib';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { discList } from '../../src/common/archive/disc-image';
import * as Ref from './ref/disc-image-ts';
// @ts-ignore 試験の見本 (.mjs)
import * as D from '../fixtures/disc-images.mjs';

const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = Number(process.env.KERNELS_SEED || 9381) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const images = Object.entries(D as Record<string, string>).map(([k, v]) => {
  const b = new Uint8Array(zlib.gunzipSync(Buffer.from(v, 'base64')));
  const meta: number[] = [];
  for (let s = 16; (s + 1) * 2048 <= b.length; s++) if (b.subarray(s * 2048, (s + 1) * 2048).some(x => x)) meta.push(s);
  return { k, b, meta };
});

async function both(b: Uint8Array, limit: number) {
  const run = async (f: (blob: Blob, limit: number) => Promise<unknown>) => {
    try { return { ok: await f(new Blob([b as BlobPart]), limit) }; } catch (e) { return { err: String((e as Error)?.message ?? e) }; }
  };
  return { ref: await run(Ref.discList), got: await run(discList) };
}

describe('kernels の disc (ISO 9660・UDF の目次)', () => {
  beforeAll(() => { vi.spyOn(console, 'warn').mockImplementation(() => {}); });
  afterAll(() => { vi.restoreAllMocks(); });
  test('見本 16 個がそのままで同じ', async () => {
    for (const im of images) {
      for (const limit of [100000, 3, 1, 0]) {
        const r = await both(im.b, limit);
        expect(r.got, im.k + ' ' + limit).toStrictEqual(r.ref);
      }
    }
  });
  test(`見出しの区画を書き換えたもの ${N} 個`, async () => {
    let failed = 0;
    for (let i = 0; i < N; i++) {
      const im = images[rnd(images.length)];
      const b = im.b.slice();
      const k = 1 + rnd(rnd(4) === 0 ? 40 : 6);
      for (let j = 0; j < k; j++) {
        const s = im.meta[rnd(im.meta.length)], at = s * 2048 + rnd(2048);
        const m = rnd(4);
        b[at] = m === 0 ? b[at] ^ (1 << rnd(8)) : m === 1 ? 0xFF : m === 2 ? 0 : rnd(256);
      }
      const cut = rnd(10) === 0 ? b.subarray(0, rnd(b.length)) : b;
      const r = await both(cut, rnd(5) === 0 ? rnd(10) : 100000);
      if ('err' in r.ref) failed++;
      expect(r.got, `i=${i} ${im.k}`).toStrictEqual(r.ref);
    }
    expect(failed).toBeLessThan(N);   // 読めたものもある
  });
});
