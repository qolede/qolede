// 【追加 0.686】主表示の TIFF を BMP にする (src/tiff/bmp.ts) の試験。BMP を読み戻して元の RGBA と比べる。
// <img> で出したときの画素は、Edge で tests/regress/tiff-pdf-smoke.mjs が確かめる。
import { describe, expect, test } from 'vitest';
import { bmpBitsFor, rgbaToBmp } from '../../src/tiff/bmp';

/** BMP (下から上、BITMAPINFOHEADER、1・8・24 ビット) を RGBA に読み戻す */
function readBmp(u8: Uint8Array) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  expect(String.fromCharCode(u8[0], u8[1])).toBe('BM');
  expect(dv.getUint32(2, true)).toBe(u8.length);
  const off = dv.getUint32(10, true), w = dv.getInt32(18, true), h = dv.getInt32(22, true), bits = dv.getUint16(28, true);
  const row = Math.ceil(w * bits / 32) * 4;
  expect(off + row * h).toBe(u8.length);
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const r0 = off + (h - 1 - y) * row, o = (y * w + x) * 4;
    let rgb: number[];
    if (bits === 24) rgb = [u8[r0 + x * 3 + 2], u8[r0 + x * 3 + 1], u8[r0 + x * 3]];
    else {
      const idx = bits === 8 ? u8[r0 + x] : (u8[r0 + (x >> 3)] >> (7 - (x & 7))) & 1;
      const p = 54 + idx * 4;
      rgb = [u8[p + 2], u8[p + 1], u8[p]];
    }
    out.set([...rgb, 255], o);
  }
  return { w, h, bits, rgba: out };
}
function pattern(w: number, h: number, kind: 'mono' | 'gray' | 'rgb') {
  const a = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    const g = kind === 'mono' ? (((x * 7 + y * 3) % 5) < 2 ? 0 : 255) : (x * 13 + y * 29) & 255;
    a.set(kind === 'rgb' ? [(x * 31) & 255, (y * 17) & 255, (x ^ y) & 255, 255] : [g, g, g, 255], i);
  }
  return a;
}

describe('BMP にする', () => {
  for (const [w, h] of [[1, 1], [7, 3], [8, 2], [9, 5], [33, 17], [64, 4]]) {
    test(w + '×' + h + ' の 1・8・24 ビットを読み戻すと元と同じ', () => {
      for (const [bits, kind] of [[1, 'mono'], [8, 'gray'], [24, 'rgb']] as const) {
        const src = pattern(w, h, kind);
        const back = readBmp(rgbaToBmp(src, w, h, bits));
        expect([back.w, back.h, back.bits]).toEqual([w, h, bits]);
        expect(Buffer.from(back.rgba).equals(Buffer.from(src))).toBe(true);
      }
    });
  }
  test('1 ビットは 128 以上を白にする', () => {
    const src = new Uint8Array([127, 127, 127, 255, 128, 128, 128, 255]);
    expect([...readBmp(rgbaToBmp(src, 2, 1, 1)).rgba]).toEqual([0, 0, 0, 255, 255, 255, 255, 255]);
  });
  test('色の深さの決め方 (アルファのありうるものは 0 = PNG のまま)', () => {
    expect(bmpBitsFor({ bitsPerSample: 1, samplesPerPixel: 1, photometric: 'WhiteIsZero' })).toBe(1);
    expect(bmpBitsFor({ bitsPerSample: 1, samplesPerPixel: 1, photometric: 'BlackIsZero' })).toBe(1);
    expect(bmpBitsFor({ bitsPerSample: 8, samplesPerPixel: 1, photometric: 'BlackIsZero' })).toBe(8);
    expect(bmpBitsFor({ bitsPerSample: 16, samplesPerPixel: 1, photometric: 'WhiteIsZero' })).toBe(8);
    expect(bmpBitsFor({ bitsPerSample: 8, samplesPerPixel: 1, photometric: 'パレット' })).toBe(24);
    expect(bmpBitsFor({ bitsPerSample: 4, samplesPerPixel: 1, photometric: 'パレット' })).toBe(24);
    expect(bmpBitsFor({ bitsPerSample: 8, samplesPerPixel: 3, photometric: 'RGB' })).toBe(24);
    expect(bmpBitsFor({ bitsPerSample: 8, samplesPerPixel: 3, photometric: 'YCbCr' })).toBe(24);
    expect(bmpBitsFor({ bitsPerSample: 8, samplesPerPixel: 4, photometric: 'CMYK' })).toBe(24);
    expect(bmpBitsFor({ bitsPerSample: 8, samplesPerPixel: 4, photometric: 'RGB' })).toBe(0);
    expect(bmpBitsFor({ bitsPerSample: 8, samplesPerPixel: 2, photometric: 'BlackIsZero' })).toBe(0);
    expect(bmpBitsFor(null)).toBe(0);
  });
});
