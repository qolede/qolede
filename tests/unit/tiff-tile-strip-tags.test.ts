// @vitest-environment node
// 【追加 0.868】タイルの位置を StripOffsets・StripByteCounts (273・279) に書いたタイルの TIFF (tiff viewer の cramps-tile.tif の形)。
// 0.867 までは「画像データの位置 (StripOffsets/TileOffsets) がありません」で開けなかった。正しく TileOffsets・TileByteCounts
// (324・325) に書いたものと同じ絵になること、PDF に包む関数も同じ数の部分で包めることを確かめる。
import { describe, expect, test } from 'vitest';
import { TiffDecoder } from '../../src/tiff/tiff-decoder';
import { wrapTiffPage } from '../../src/tiff/tiff-pdf';

// 20×20 の 8 ビット灰色を 16×16 のタイル 4 枚 (2×2) で、無圧縮で書く。画素 (x, y) の値は (x * 7 + y * 11) & 255
function tiledTiff(useStripTags: boolean) {
  const W = 20, H = 20, T = 16, across = 2, down = 2;
  const tiles: Uint8Array[] = [];
  for (let ty = 0; ty < down; ty++) for (let tx = 0; tx < across; tx++) {
    const t = new Uint8Array(T * T);
    for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) t[y * T + x] = ((tx * T + x) * 7 + (ty * T + y) * 11) & 255;
    tiles.push(t);
  }
  const offTag = useStripTags ? 273 : 324, cntTag = useStripTags ? 279 : 325;
  const entries: Array<[number, number, number[]]> = [
    [256, 3, [W]], [257, 3, [H]], [258, 3, [8]], [259, 3, [1]], [262, 3, [1]], [277, 3, [1]], [322, 3, [T]], [323, 3, [T]],
    [offTag, 4, [0, 0, 0, 0]], [cntTag, 4, tiles.map(t => t.length)],
  ];
  entries.sort((a, b) => a[0] - b[0]);
  const ifd = 8, ext = ifd + 2 + entries.length * 12 + 4, dataAt = ext + 32;
  const u8 = new Uint8Array(dataAt + tiles.length * T * T), dv = new DataView(u8.buffer);
  u8.set([0x49, 0x49, 42, 0]); dv.setUint32(4, ifd, true); dv.setUint16(ifd, entries.length, true);
  let extAt = ext;
  entries.forEach(([tag, type, vals0], i) => {
    const vals = tag === offTag ? tiles.map((_, k) => dataAt + k * T * T) : vals0;
    const e = ifd + 2 + i * 12;
    dv.setUint16(e, tag, true); dv.setUint16(e + 2, type, true); dv.setUint32(e + 4, vals.length, true);
    if (vals.length === 1) { if (type === 3) dv.setUint16(e + 8, vals[0], true); else dv.setUint32(e + 8, vals[0], true); }
    else { dv.setUint32(e + 8, extAt, true); vals.forEach(v => { dv.setUint32(extAt, v, true); extAt += 4; }); }
  });
  tiles.forEach((t, k) => u8.set(t, dataAt + k * T * T));
  return u8.buffer as ArrayBuffer;
}

describe('タイルの位置をストリップの欄に書いた TIFF', () => {
  test('自前のデコーダー: 正しく書いたものと同じ絵', async () => {
    const good = await TiffDecoder.decode(tiledTiff(false), 0);
    const odd = await TiffDecoder.decode(tiledTiff(true), 0);
    expect([odd.width, odd.height]).toEqual([20, 20]);
    expect(Buffer.from(odd.rgba).equals(Buffer.from(good.rgba))).toBe(true);
    expect(odd.rgba[(19 * 20 + 19) * 4]).toBe((19 * 7 + 19 * 11) & 255);   // 右下のタイルの端
  });
  test('PDF に包む関数: タイル 4 枚で包める', () => {
    const w = wrapTiffPage(tiledTiff(true), 0);
    expect(w).not.toBeNull();
    expect(w && [w.tiled, w.blocks]).toEqual([true, 4]);
  });
});
