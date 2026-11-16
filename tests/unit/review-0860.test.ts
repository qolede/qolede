// @vitest-environment node
// 【追加 0.860】TIFF の読み違いを断る・直す (過去のレビューの T6・680-029・680-031・X26) の試験。
import { describe, expect, test } from 'vitest';
import { TiffDecoder } from '../../src/tiff/tiff-decoder';

// 小さな TIFF (リトルエンディアン、1 本のストリップ)。tiff6.test.ts の mkTiff と同じ作り
function mkTiff(w: number, h: number, data: Uint8Array, extra: Record<number, [number, number[]]> = {}) {
  const tags: Record<number, [number, number[]]> = {
    256: [3, [w]], 257: [3, [h]], 258: [3, [8]], 259: [3, [1]], 262: [3, [1]], 273: [4, [0]], 277: [3, [1]], 278: [3, [h]], 279: [4, [data.length]], ...extra,
  };
  const ids = Object.keys(tags).map(Number).sort((a, b) => a - b);
  const SZ: Record<number, number> = { 3: 2, 4: 4 };
  const ifd = 8, extAt = ifd + 2 + ids.length * 12 + 4;
  let ext = extAt;
  const extLen = ids.reduce((s, id) => s + (tags[id][1].length * SZ[tags[id][0]] > 4 ? tags[id][1].length * SZ[tags[id][0]] : 0), 0);
  const dataAt = extAt + extLen;
  const u8 = new Uint8Array(dataAt + data.length), dv = new DataView(u8.buffer);
  u8.set([0x49, 0x49, 42, 0]); dv.setUint32(4, ifd, true); dv.setUint16(ifd, ids.length, true);
  ids.forEach((id, i) => {
    const [type, vals0] = tags[id];
    const vals = id === 273 ? [dataAt] : vals0;
    const e = ifd + 2 + i * 12, size = SZ[type] * vals.length;
    dv.setUint16(e, id, true); dv.setUint16(e + 2, type, true); dv.setUint32(e + 4, vals.length, true);
    let p = e + 8;
    if (size > 4) { dv.setUint32(e + 8, ext, true); p = ext; ext += size; }
    vals.forEach((v, k) => { if (type === 3) dv.setUint16(p + k * 2, v, true); else dv.setUint32(p + k * 4, v, true); });
  });
  u8.set(data, dataAt);
  return u8.buffer as ArrayBuffer;
}
const alphas = async (buf: ArrayBuffer) => { const r = await TiffDecoder.decode(buf, 0); return Array.from(r.rgba).filter((_, i) => i % 4 === 3); };

describe('TIFF', () => {
  // 2×1 のグレー + 補助の標本 (値 0)
  const gray2 = new Uint8Array([100, 0, 200, 0]);
  test('T6 グレーの補助の標本: ExtraSamples が 0 (意味なし) なら透明度にしない', async () => {
    expect(await alphas(mkTiff(2, 1, gray2, { 258: [3, [8, 8]], 277: [3, [2]], 338: [3, [0]] }))).toEqual([255, 255]);   // 0.859 までは [0, 0] (丸ごと透明)
  });
  test('T6 ExtraSamples が 1・2 (透明度) なら今までどおり透明度', async () => {
    expect(await alphas(mkTiff(2, 1, gray2, { 258: [3, [8, 8]], 277: [3, [2]], 338: [3, [2]] }))).toEqual([0, 0]);
    expect(await alphas(mkTiff(2, 1, gray2, { 258: [3, [8, 8]], 277: [3, [2]], 338: [3, [1]] }))).toEqual([0, 0]);
  });
  test('680-031 16 ビットのパレットは断る', async () => {
    const pal = new Array(3 * 65536).fill(0);
    await expect(TiffDecoder.decode(mkTiff(1, 1, new Uint8Array([1, 0]), { 258: [3, [16]], 262: [3, [3]], 320: [3, pal] }), 0)).rejects.toThrow('パレット');
  });
  test('X26 古い形の LZW (先頭が 0x00 で次のバイトの最下位が 1) は断る', async () => {
    await expect(TiffDecoder.decode(mkTiff(2, 1, new Uint8Array([0x00, 0x01, 0x40, 0x40]), { 259: [3, [5]] }), 0)).rejects.toThrow('古い形の LZW');
  });
  test('680-029 面ごとに分けた JPEG 圧縮は断る', async () => {
    await expect(TiffDecoder.decode(mkTiff(2, 1, new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), { 258: [3, [8, 8, 8]], 259: [3, [7]], 262: [3, [2]], 277: [3, [3]], 284: [3, [2]] }), 0)).rejects.toThrow('面順次');
  });
});
