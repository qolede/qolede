// @vitest-environment happy-dom
// 【追加 0.886】追加レビュー (0.800・0.802・0.813・0.822・0.847・0.856) から採った指摘の直しを確かめる
import { describe, expect, test } from 'vitest';
import { jxrHead } from '../../src/app/formats/image/jxl-jxr';
import { sniffNativeFmt } from '../../src/app/formats/image/native-img';
import { failReason, failText } from '../../src/common/errors';

// JPEG XR の先頭 (II BC 01・IFD の位置 8) と、幅・高さの 2 つの欄
const jxr = (type: number, w: number, h: number, junk: number) => {
  const u8 = new Uint8Array(8 + 2 + 2 * 12 + 4);
  const dv = new DataView(u8.buffer);
  u8.set([0x49, 0x49, 0xBC, 0x01]);
  dv.setUint32(4, 8, true);
  dv.setUint16(8, 2, true);
  const ent = (i: number, tag: number, v: number) => {
    const e = 10 + i * 12;
    dv.setUint16(e, tag, true); dv.setUint16(e + 2, type, true); dv.setUint32(e + 4, 1, true);
    if (type === 1) { u8[e + 8] = v; u8[e + 9] = junk; } else dv.setUint32(e + 8, v, true);
  };
  ent(0, 0xBC80, w); ent(1, 0xBC81, h);
  return u8;
};

describe('0.800 JPEG XR の BYTE 型の寸法', () => {
  test('BYTE は 1 バイトだけ読む (使わないバイトが 0 でなくても)', () => {
    expect(jxrHead(jxr(1, 32, 24, 1))).toMatchObject({ width: 32, height: 24 });
    expect(jxrHead(jxr(4, 320, 240, 0))).toMatchObject({ width: 320, height: 240 });
  });
});

describe('0.802-01 AVIF の互換の銘柄が 64 バイト目より後ろ', () => {
  test('ftyp の終わりまで読めば AVIF', () => {
    const brands = ['mif1', 'miaf', 'MA1B', 'mif1', 'miaf', 'mif1', 'miaf', 'mif1', 'miaf', 'mif1', 'miaf', 'mif1', 'avif'];
    const size = 16 + brands.length * 4;
    const u8 = new Uint8Array(size);
    new DataView(u8.buffer).setUint32(0, size);
    const put = (at: number, s: string) => { for (let i = 0; i < 4; i++) u8[at + i] = s.charCodeAt(i); };
    put(4, 'ftyp'); put(8, 'mif1');
    brands.forEach((b, i) => put(16 + i * 4, b));
    expect(sniffNativeFmt(u8.subarray(0, 64))).toBe('heic');   // 0.885 までの読み方 (64 バイト)
    expect(sniffNativeFmt(u8)).toBe('avif');
  });
});

describe('0.847 ファイルを読めないときの文言', () => {
  test('NotReadableError・NotFoundError は不具合と言わない', () => {
    const e = Object.assign(new Error('The file could not be read'), { name: 'NotReadableError' });
    expect(failText('この JPEG 2000 ファイル', e)).toBe('この JPEG 2000 ファイルを表示できません。ファイルが移動・削除・変更されたかもしれません (The file could not be read)。');
    expect(failReason(Object.assign(new Error(''), { name: 'NotFoundError' }))).toBe('ファイルが移動・削除・変更されたかもしれません。');
    expect(failReason(new Error('x'))).toBe('ビューワの不具合かもしれません (x)。');
  });
});
