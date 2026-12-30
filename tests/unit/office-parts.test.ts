// 【追加 0.442】Office の読み取りの小さな部品 (0.441 までは 07-docx・09-doc の中にあったもの) の試験
import { expect, test } from 'vitest';
import { TWIPS_PER_PT, twPx } from '../../src/office-core/common/units';
import { dibToBmp } from '../../src/office-core/common/dib';

test('twip の換算 (1pt = 20 twip、96 dpi)', () => {
  expect(TWIPS_PER_PT).toBe(20);
  expect(twPx(1440)).toBe(96);   // 1 インチ
});

test('dibToBmp は DIB に BMP の頭 (14 バイト) を付け、画素の位置を書く', () => {
  const dib = new Uint8Array(40 + 4 * 2 + 4);   // 頭 40 バイト・1 ビット (色 2 つ)・画素 4 バイト
  const dv = new DataView(dib.buffer);
  dv.setUint32(0, 40, true); dv.setUint16(14, 1, true);
  const bmp = dibToBmp(dib), o = new DataView(bmp.buffer);
  expect([bmp[0], bmp[1]]).toEqual([0x42, 0x4D]);
  expect(o.getUint32(2, true)).toBe(14 + dib.length);
  expect(o.getUint32(10, true)).toBe(14 + 40 + 8);
  expect(bmp.subarray(14)).toEqual(dib);
  expect(dibToBmp(new Uint8Array(10)).length).toBe(10);   // 短すぎるものはそのまま
});
