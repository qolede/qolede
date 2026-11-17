// @vitest-environment node
// 【追加 0.871】展開しながら間引いて縮める (decode の opts.maxOut)。1.2 億画素を超えて PDFium で描けない TIFF を、原寸の絵を作らずに
// 出すためのもの。小さな見本で maxOut を小さくして、縮めた絵が「原寸の絵を k 画素ごとに拾ったもの」と同じになることを確かめる。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { TiffDecoder } from '../../src/tiff/tiff-decoder';

const fx = (sub: string, name: string) => { const b = fs.readFileSync(path.join(__dirname, '..', 'fixtures', sub, name)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; };

async function check(sub: string, name: string, maxOut: number, sampleTol = 0) {
  const full = await TiffDecoder.decode(fx(sub, name), 0);
  const red = await TiffDecoder.decode(fx(sub, name), 0, { maxOut });
  const k = red.info.reducedBy;
  expect(k).toBeGreaterThan(1);
  expect(red.width * red.height).toBeLessThanOrEqual(maxOut);
  expect([red.info.fullWidth, red.info.fullHeight]).toEqual([full.width, full.height]);
  expect([red.width, red.height]).toEqual([Math.ceil(full.width / k), Math.ceil(full.height / k)]);
  let max = 0;
  for (let y = 0; y < red.height; y++) for (let x = 0; x < red.width; x++) for (let c = 0; c < 4; c++) {
    max = Math.max(max, Math.abs(red.rgba[(y * red.width + x) * 4 + c] - full.rgba[((y * k) * full.width + x * k) * 4 + c]));
  }
  expect(max).toBeLessThanOrEqual(sampleTol);
  return k;
}
// 【変更 0.910】見本 (tests/fixtures/tiff6・tiff-pdf) はリポジトリに入れない。手元で作ってあるときだけ試す (無ければ飛ばす)。
const HAVE_FX = fs.existsSync(path.join(__dirname, '..', 'fixtures', 'tiff6')) && fs.existsSync(path.join(__dirname, '..', 'fixtures', 'tiff-pdf'));

describe.skipIf(!HAVE_FX)('間引いて縮める', () => {
  test('カラーの LZW', async () => { expect(await check('tiff-pdf', 'rgb-lzw.tif', 1000)).toBe(2); });
  test('タイル', async () => { await check('tiff-pdf', 'rgb-tiles.tif', 500); });
  test('16 ビット (リトルエンディアンの無圧縮)', async () => { await check('tiff-pdf', 'gray16-le-none.tif', 900); });
  test('白黒の G4', async () => { await check('tiff-pdf', 'g4.tif', 1000); });
  test('YCbCr の 2×2 間引き (16×16)', async () => { await check('tiff6', 'ycbcr-sub2.tif', 100); });
  test('32 ビットの浮動小数点 (0〜1)', async () => { await check('tiff6', 'float32.tif', 300); });
  test('向き 6 (幅と高さが入れ替わる。原寸も入れ替えて返す)', async () => { await check('tiff6', 'orient6.tif', 300); });
  test('maxOut 以下なら間引かない', async () => {
    const r = await TiffDecoder.decode(fx('tiff-pdf', 'rgb-lzw.tif'), 0, { maxOut: 1e6 });
    expect([r.width, r.height, r.info.reducedBy]).toEqual([77, 45, undefined]);
  });
  test('JPEG 圧縮は間引けないので断る', async () => {
    await expect(TiffDecoder.decode(fx('tiff-pdf', 'rgb-jpeg.tif'), 0, { maxOut: 500 })).rejects.toThrow(/縮めて表示できません/);
  });
});
