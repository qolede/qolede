// 【追加 0.13401】速さと安定性の見直し (6 巡目) の試験
import { describe, expect, test } from 'vitest';
import { TiffDecoder } from '../../src/tiff/tiff-decoder';

const b32 = (v: number) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
/** 1 ストリップの白黒の TIFF (リトルエンディアン) */
function tiff(comp: number, w: number, h: number, data: number[]) {
  const tags = [[256, 3, w], [257, 3, h], [258, 3, 1], [259, 3, comp], [262, 3, 0], [273, 4, 8], [277, 3, 1], [278, 3, h], [279, 4, data.length]];
  const ifd = 8 + data.length + (data.length & 1), b = new Uint8Array(ifd + 2 + tags.length * 12 + 4), v = new DataView(b.buffer);
  b.set([0x49, 0x49, 42, 0]); v.setUint32(4, ifd, true); b.set(data, 8); v.setUint16(ifd, tags.length, true);
  tags.forEach(([t, k, x], i) => { const e = ifd + 2 + i * 12; v.setUint16(e, t!, true); v.setUint16(e + 2, k!, true); v.setUint32(e + 4, 1, true); if (k === 3) v.setUint16(e + 8, x!, true); else v.setUint32(e + 8, x!, true); });
  return b.buffer;
}

describe('TIFF の中の JBIG・JBIG2', () => {
  test('ブロックより桁違いに大きい絵を書いた JBIG は、解かずに断る', async () => {
    const jbig = [0, 0, 1, 0, ...b32(40000), ...b32(40000), ...b32(40000), 8, 0, 3, 0, 1, 2, 3, 0xFF, 0x02];
    await expect(TiffDecoder.decode(tiff(34661, 64, 64, jbig), 0)).rejects.toThrow('ブロックより大きすぎます');
  });
  test('ブロックより桁違いに大きいページを書いた JBIG2 は、解かずに断る', async () => {
    const info = [...b32(20000), ...b32(20000), ...b32(0), ...b32(0), 0, 0, 0];
    const jbig2 = [...b32(0), 48, 0, 1, ...b32(info.length), ...info];
    await expect(TiffDecoder.decode(tiff(34715, 64, 64, jbig2), 0)).rejects.toThrow();
  });
});
