// 【追加 0.2661】EXIF の読み取りは、切れた・壊れた写真でも投げずに null か読めた分を返す (19 回目のレビューで見送った RangeError の直し)
import { describe, expect, test } from 'vitest';
import { Exif } from '../../src/app/formats/image/exif';

function jpeg(): Uint8Array {
  const tiff = [0x49, 0x49, 42, 0, 8, 0, 0, 0, 1, 0, 0x0F, 0x01, 2, 0, 4, 0, 0, 0, 0x41, 0x42, 0x43, 0, 0, 0, 0, 0];
  const app1 = [...'Exif'].map(c => c.charCodeAt(0)).concat([0, 0], tiff);
  const len = app1.length + 2;
  return new Uint8Array([0xFF, 0xD8, 0xFF, 0xE1, len >> 8, len & 255, ...app1, 0xFF, 0xDA, 0, 2]);
}

describe('Exif の範囲の確かめ (0.2661)', () => {
  test('ふつうの写真はメーカーを読む', () => {
    expect(Exif.fromJpeg(jpeg().slice().buffer)).toEqual({ 'メーカー': 'ABC' });
  });
  test('どこで切れても投げない', () => {
    const b = jpeg();
    for (let n = 0; n <= b.length; n++) expect(() => Exif.fromJpeg(b.slice(0, n).buffer)).not.toThrow();
  });
  test('詰め物の FF が終わりまで続く切れ端', () => {
    for (let k = 1; k < 8; k++) {
      const b = new Uint8Array(2 + k).fill(0xFF); b[1] = 0xD8;
      expect(Exif.fromJpeg(b.buffer)).toBeNull();
    }
  });
  test('1 バイトずつ壊しても投げない (決まった乱数で 3,000 回)', () => {
    let seed = 2661;
    const rnd = () => (seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32;
    const base = jpeg();
    for (let i = 0; i < 3000; i++) {
      const b = base.slice(0, 4 + Math.floor(rnd() * (base.length - 3)));
      for (let k = 0; k < 3; k++) b[Math.floor(rnd() * b.length)] = rnd() < 0.3 ? 0xFF : Math.floor(rnd() * 256);
      b[0] = 0xFF; b[1] = 0xD8;
      expect(() => Exif.fromJpeg(b.buffer)).not.toThrow();
    }
  });
});
