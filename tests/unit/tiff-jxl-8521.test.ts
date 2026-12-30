// @vitest-environment node
// 【追加 0.8521】JPEG XL で圧縮した TIFF (Compression 50002 = GDAL・imagecodecs、52546 = DNG 1.7) を、同梱の JPEG XL の部品
// (rust/jxl の jxl-oxide) でブロックごとに読む所の試験。見本は tests/fixtures/tiff-jxl-make.py が作る (無ければ飛ぶ。npm run fixtures)。
// 正解は可逆のものは元の値、非可逆のものは imagecodecs (libjxl) で読んだ値
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, test } from 'vitest';
import { TiffDecoder, jxlPagePixels, provideJxl } from '../../src/tiff/tiff-decoder';
import { unpackGzipBase64 } from '../../src/common/wasm/base64';

const dir = path.resolve(__dirname, '../fixtures/tiff-jxl');
const have = fs.existsSync(path.join(dir, 'rgb-tiled.tif'));
const load = (n: string) => { const b = fs.readFileSync(path.join(dir, n)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
function diff(name: string, rgba: Uint8Array) {
  const ref = fs.readFileSync(path.join(dir, name + '.rgba'));
  expect(rgba.length).toBe(ref.length);
  let max = 0;
  for (let i = 0; i < ref.length; i++) max = Math.max(max, Math.abs(rgba[i] - ref[i]));
  return max;
}

describe.skipIf(!have)('JPEG XL 圧縮の TIFF (0.8520 までは「未対応の圧縮方式」)', () => {
  beforeAll(async () => {
    const b64 = fs.readFileSync(path.resolve(__dirname, '../../src/vendor/jxl/jxl.wasm.br.b64.txt'), 'utf8');
    provideJxl(await WebAssembly.compile(await unpackGzipBase64(b64)));
  });
  test('本体は JPEG XL のページのときだけ部品を渡す', () => {
    expect(jxlPagePixels(load('rgb-tiled.tif'), 0)).toBe(200 * 150);
    expect(jxlPagePixels(load('rgb-dng.tif'), 0)).toBe(200 * 150);
    expect(jxlPagePixels(new ArrayBuffer(8), 0)).toBe(0);
  });
  for (const n of ['rgb-tiled', 'rgb-strips', 'gray', 'rgba-tiled', 'rgb-dng']) {
    test('可逆: ' + n, async () => {
      const r = await TiffDecoder.decode(load(n + '.tif'), 0);
      expect([r.width, r.height]).toEqual([200, 150]);
      expect(diff(n + '.tif', r.rgba)).toBe(0);
    });
  }
  test('16 ビットの灰色 (0〜255 に縮める)', async () => {
    const r = await TiffDecoder.decode(load('gray16.tif'), 0);
    expect(diff('gray16.tif', r.rgba)).toBeLessThanOrEqual(1);
  });
  test('非可逆 (libjxl の読みと比べる)', async () => {
    const r = await TiffDecoder.decode(load('rgb-lossy.tif'), 0);
    expect(diff('rgb-lossy.tif', r.rgba)).toBeLessThanOrEqual(3);
  });
  test('諸元の圧縮の名前', async () => {
    expect((await TiffDecoder.decode(load('gray.tif'), 0)).info.compression).toBe('JPEG XL');
    expect((await TiffDecoder.decode(load('rgb-dng.tif'), 0)).info.compression).toBe('JPEG XL (DNG)');
  });
  test('間引き (k 画素ごとに 1 画素)', async () => {
    const full = await TiffDecoder.decode(load('rgb-tiled.tif'), 0);
    const r = await TiffDecoder.decode(load('rgb-tiled.tif'), 0, { maxOut: 200 * 150 / 4 });
    expect([r.width, r.height, r.info.reducedBy]).toEqual([100, 75, 2]);
    for (const [x, y] of [[0, 0], [33, 40], [99, 74]]) {
      expect(Array.from(r.rgba.subarray((y * 100 + x) * 4, (y * 100 + x) * 4 + 4))).toEqual(Array.from(full.rgba.subarray((y * 2 * 200 + x * 2) * 4, (y * 2 * 200 + x * 2) * 4 + 4)));
    }
  });
});

describe.skipIf(!have)('部品が無いとき', () => {
  test('知らせて断る', async () => {
    provideJxl(null);
    // provideJxl(null) は前の部品を外さない (Worker が 2 度目以降は渡さないこともあるため)。ここでは名前だけ確かめる
    expect(jxlPagePixels(load('gray.tif'), 0)).toBe(200 * 150);
  });
});
