// @vitest-environment node
// 【追加 0.870】自前のデコーダーで BigTIFF (64 ビットの IFD) を読む。0.869 までは「BigTIFF形式には対応していません」と断っていた。
// 縮小画像を自前で作るときの概算メモリの上限は、本体が PC のメモリーで上げられる (check-memory の thumbLimitIn)
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { TiffDecoder, listPages } from '../../src/tiff/tiff-decoder';
import { checkTiffMemory } from '../../src/tiff/check-memory';
import { wrapTiffPage } from '../../src/tiff/tiff-pdf';

const dir = path.join(__dirname, '..', 'fixtures', 'tiff-pdf');
const load = (name: string) => { const b = fs.readFileSync(path.join(dir, name)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; };
// 【変更 0.910】見本 (tests/fixtures/tiff-pdf) はリポジトリに入れない。手元で作ってあるときだけ試す (無ければ飛ばす)。
const HAVE_FX = fs.existsSync(path.join(__dirname, '..', 'fixtures', 'tiff-pdf'));

describe.skipIf(!HAVE_FX)('BigTIFF', () => {
  test('自前で展開でき、同じ絵の普通の TIFF と同じ画素', async () => {
    const big = await TiffDecoder.decode(load('rgb-bigtiff.tif'), 0);
    const classic = await TiffDecoder.decode(load('rgb-lzw.tif'), 0);
    expect([big.width, big.height]).toEqual([77, 45]);
    expect(Buffer.from(big.rgba).equals(Buffer.from(classic.rgba))).toBe(true);
    expect(big.pageCount).toBe(1);
  });
  test('ページの一覧と包む関数は、同じ読み取り (listPages) を使う', () => {
    expect(listPages(load('rgb-bigtiff.tif')).length).toBe(1);
    const w = wrapTiffPage(load('rgb-bigtiff.tif'), 0);
    expect(w && w.big).toBe(true);
  });
});

describe.skipIf(!HAVE_FX)('縮小画像の概算メモリの上限', () => {
  test('既定 (384 MB) では 3000 万画素のカラーは省略、上げれば通る', () => {
    expect(() => checkTiffMemory(10e6, 6000, 5000, 256, 0)).toThrow(/省略/);
    expect(() => checkTiffMemory(10e6, 6000, 5000, 256, 0, 1024 * 1024 * 1024)).not.toThrow();
  });
  test('下げることはできない (384 MB より小さい値は無視する)', () => {
    expect(() => checkTiffMemory(1e6, 2000, 2000, 256, 0, 1)).not.toThrow();
  });
});
