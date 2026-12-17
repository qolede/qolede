// @vitest-environment node
// 【追加 0.7972】ブラウザーが読めない JPEG で圧縮した TIFF (12 ビット・可逆・Adobe の印の無い CMYK) を rust/kernels の JPEG の復号で読む所と、
// JPEG の TIFF を間引いて縮めて出す所の試験。見本は tests/fixtures/tiff-jpeg-make.py が作る (無ければ飛ぶ。npm run fixtures)。
// 正解は tifffile (libjpeg-turbo) で読んだ値。Node にはブラウザーの JPEG の復号が無いので、8 ビットの JPEG の画素はここでは見ない
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { TiffDecoder } from '../../src/tiff/tiff-decoder';

const dir = path.resolve(__dirname, '../fixtures/tiff-jpeg');
const have = fs.existsSync(path.join(dir, 'j12-gray.tif'));
const load = (n: string) => { const b = fs.readFileSync(path.join(dir, n)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
function diff(name: string, rgba: Uint8Array) {
  const ref = fs.readFileSync(path.join(dir, name + '.rgb'));
  let max = 0;
  for (let i = 0, j = 0; j < ref.length; i += 4, j += 3) for (let c = 0; c < 3; c++) max = Math.max(max, Math.abs(rgba[i + c] - ref[j + c]));
  return max;
}

describe.skipIf(!have)('ブラウザーが読めない JPEG の TIFF (0.7971 までは断っていた)', () => {
  test('12 ビットの JPEG (灰色、3 本のストリップ)', async () => {
    const r = await TiffDecoder.decode(load('j12-gray.tif'), 0);
    expect([r.width, r.height]).toEqual([128, 96]);
    expect(diff('j12-gray.tif', r.rgba)).toBeLessThanOrEqual(1);   // 12 ビット → 8 ビットの丸めだけ
  });
  test('可逆の JPEG (12 ビットの RGB)', async () => {
    const r = await TiffDecoder.decode(load('jll-rgb.tif'), 0);
    expect(diff('jll-rgb.tif', r.rgba)).toBeLessThanOrEqual(1);
  });
  test('Adobe の印の無い CMYK の JPEG (インクの量のまま。自前の CMYK と同じ掛け算の式)', async () => {
    const r = await TiffDecoder.decode(load('jcmyk-noadobe.tif'), 0);
    expect(diff('jcmyk-noadobe.tif', r.rgba)).toBeLessThanOrEqual(1);
  });
  test('JPEG の TIFF も間引いて縮めて出す (k 画素ごとに 1 画素。0.7971 までは断っていた)', async () => {
    const full = await TiffDecoder.decode(load('j12-gray.tif'), 0);
    const r = await TiffDecoder.decode(load('j12-gray.tif'), 0, { maxOut: 128 * 96 / 9 });
    expect([r.width, r.height, r.info.reducedBy, r.info.fullWidth]).toEqual([43, 32, 3, 128]);
    for (const [x, y] of [[0, 0], [10, 7], [42, 31]]) {
      expect(Array.from(r.rgba.subarray((y * 43 + x) * 4, (y * 43 + x) * 4 + 4))).toEqual(Array.from(full.rgba.subarray((y * 3 * 128 + x * 3) * 4, (y * 3 * 128 + x * 3) * 4 + 4)));
    }
  });
});
