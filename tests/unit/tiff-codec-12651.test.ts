// @vitest-environment node
// 【追加 0.12651】ZSTD・LZMA・PNG・CCITT (語の境界)・JPEG 2000・LERC・PixarLog・SGILog で圧縮した TIFF と、複素数の値の TIFF。
// 見本は tests/fixtures/tiff-codec-make.py が作る (無ければ飛ぶ。npm run fixtures)。正解は、ほかの実装 (imagecodecs・libtiff) で読んだ値を
// 無圧縮で書いた TIFF (名前.ref.tif) を同じデコーダーで読んだ絵か、libtiff の表示用の RGBA (名前.rgba)。
// PNG はブラウザーが読むので、Node のこの試験には無い (tests/regress/tiff-codec-smoke.mjs)
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, test } from 'vitest';
import { TiffDecoder, isJp2k, jxlPagePixels, provideJpx } from '../../src/tiff/tiff-decoder';
import { unpackGzipBase64 } from '../../src/common/wasm/base64';

const dir = path.resolve(__dirname, '../fixtures/tiff-codec');
const have = fs.existsSync(path.join(dir, 'zstd-rgb.tif'));
const load = (n: string) => { const b = fs.readFileSync(path.join(dir, n)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const decode = async (n: string, opts?: { maxOut?: number }) => TiffDecoder.decode(load(n + '.tif'), 0, opts);
function maxDiff(a: Uint8Array, b: Uint8Array) {
  expect(a.length).toBe(b.length);
  let max = 0;
  for (let i = 0; i < a.length; i++) max = Math.max(max, Math.abs(a[i] - b[i]));
  return max;
}
async function same(name: string, tolerance = 0) {
  const r = await decode(name), ref = await decode(name + '.ref');
  expect([r.width, r.height]).toEqual([ref.width, ref.height]);
  expect(maxDiff(r.rgba, ref.rgba)).toBeLessThanOrEqual(tolerance);
}

describe.skipIf(!have)('圧縮の方式を増やした TIFF (0.12650 までは「未対応の圧縮方式」)', () => {
  beforeAll(async () => {
    const b64 = fs.readFileSync(path.resolve(__dirname, '../../src/vendor/jpx/jpx.wasm.br.b64.txt'), 'utf8');
    provideJpx(await WebAssembly.compile(await unpackGzipBase64(b64)));
  });
  test.each(['zstd-rgb', 'zstd-u16-tiled', 'lzma-rgb', 'lzma-f32', 'ccittrlew',
    'jp2k-rgb-tiled', 'jp2k-jp2',
    'lerc-u8-rgb', 'lerc-u8-huffman', 'lerc-u8-noise', 'lerc-rgba', 'lerc-u16', 'lerc-i16', 'lerc-i32', 'lerc-f32', 'lerc-f64', 'lerc-f32-nan',
    'lerc-f32-maxz', 'lerc-f32-rgb', 'lerc-planar', 'lerc-deflate', 'lerc-zstd', 'lerc-const',
    'pixarlog-u8', 'complex128', 'complex-int16'])('%s', async (n) => { await same(n); });
  // 16 ビットを 8 ビットにする丸め方 (JPEG 2000)・大きさの丸め (複素数) の違いは 1 まで
  test.each(['jp2k-gray16', 'complex64'])('%s', async (n) => { await same(n, 1); });
  test.each(['pixarlog-u16', 'pixarlog-f32'])('%s (書く前の値と比べる。対数の符号の分の差は許す)', async (n) => { await same(n, 2); });
  test('Aperio の YCbCr の JPEG 2000 (33003) は RGB に直す', async () => { await same('jp2k-aperio-ycc', 1); });
  test.each(['sgilog-logl', 'sgilog-logluv', 'sgilog-logluv24'])('%s (libtiff の表示用の RGBA と比べる)', async (n) => {
    const r = await decode(n);
    expect(maxDiff(r.rgba, new Uint8Array(load(n + '.rgba')))).toBeLessThanOrEqual(0);
  });
  test('本体は JPEG 2000 のページのときだけ部品を渡す', () => {
    expect(jxlPagePixels(load('jp2k-jp2.tif'), 0, isJp2k)).toBe(200 * 150);
    expect(jxlPagePixels(load('zstd-rgb.tif'), 0, isJp2k)).toBe(0);
  });
  test('諸元の圧縮の名前と、元の色の形式', async () => {
    expect((await decode('zstd-rgb')).info.compression).toBe('ZSTD');
    expect((await decode('lerc-f32')).info.compression).toBe('LERC');
    expect((await decode('sgilog-logluv')).info.photometric).toBe('LogLuv');
    expect((await decode('complex64')).info.bitsPerSample).toBe(64);
  });
  test('間引いても同じ画素を拾う', async () => {
    const full = await decode('lerc-u8-rgb'), r = await decode('lerc-u8-rgb', { maxOut: 200 * 150 / 4 });
    expect([r.width, r.height]).toEqual([100, 75]);
    for (const [x, y] of [[0, 0], [33, 40], [99, 74]]) {
      expect(Array.from(r.rgba.subarray((y * 100 + x) * 4, (y * 100 + x) * 4 + 4))).toEqual(Array.from(full.rgba.subarray((y * 2 * 200 + x * 2) * 4, (y * 2 * 200 + x * 2) * 4 + 4)));
    }
  });
  test.each(['zstd-rgb', 'lzma-rgb', 'lerc-f32', 'sgilog-logluv', 'pixarlog-u8'])('壊れた・切れた %s は知らせるか残りを描く (止まらない)', async (n) => {
    const src = new Uint8Array(load(n + '.tif'));
    for (let k = 0; k < 40; k++) {
      const b = src.slice();
      // 画素のデータのあるあたり (ファイルの中ほど) を書き換える
      for (let i = 0; i < 8; i++) b[(((k + 1) * 977 + i * 131) % (b.length - 8))] ^= 0x5a;
      try { await TiffDecoder.decode(b.buffer, 0); } catch (e) { expect((e as Error).message).not.toMatch(/unreachable|RuntimeError/); }
    }
    for (const len of [src.length >> 1, src.length - 7]) {
      try { await TiffDecoder.decode(src.slice(0, len).buffer, 0); } catch (e) { expect((e as Error).message).not.toMatch(/unreachable/); }
    }
  });
});
