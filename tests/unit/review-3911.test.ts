// 【追加 0.3911】64 回目のコード全体レビュー (誤り・安定 6/10: 点群・表・文書を laspy・openpyxl・python-docx と突き合わせ) で直した所の試験
import { describe, expect, test } from 'vitest';
import { LAZ_POINT_FORMATS, PointRead, lazFail } from '../../src/app/formats/points/point-read';
import { FormatError, UserError } from '../../src/common/errors';

/** 点の無い LAZ の見出し (LAS 1.2・laszip の VLR 1 つ)。pdrf は点形式 (圧縮の印 0x80 を付けて書く) */
function lazHead(pdrf: number, recLen: number): File {
  const vlrLen = 34, size = 227 + 54 + vlrLen;
  const u8 = new Uint8Array(size), dv = new DataView(u8.buffer);
  u8.set([0x4C, 0x41, 0x53, 0x46]);   // LASF
  u8[24] = 1; u8[25] = 2;
  dv.setUint16(94, 227, true); dv.setUint32(96, size, true); dv.setUint32(100, 1, true);
  u8[104] = pdrf | 0x80; dv.setUint16(105, recLen, true); dv.setUint32(107, 1, true);
  for (const at of [131, 139, 147]) dv.setFloat64(at, 0.01, true);
  const v = 227;
  u8.set(Array.from('laszip encoded', c => c.charCodeAt(0)), v + 2);
  dv.setUint16(v + 18, 22204, true); dv.setUint16(v + 20, vlrLen, true);
  return new File([u8], 'w.laz');
}

describe('LAZ の点形式', () => {
  test('波形の欄を持つ点形式 4・5・9・10 は、展開を始める前に分かる言葉で断る (0.3901 までは WASM の読み外しで「不具合かもしれません」)', async () => {
    for (const [f, len] of [[4, 57], [5, 63], [9, 59], [10, 67]]) {
      const e = await PointRead.read(lazHead(f, len)).catch(x => x);
      expect(e).toBeInstanceOf(UserError);
      expect(String(e.message)).toContain('点形式 ' + f + ' の LAZ は展開できません');
    }
  });
  test('展開できる点形式は 0〜3・6〜8', () => {
    expect([...LAZ_POINT_FORMATS].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 6, 7, 8]);
  });
  test('WASM の読み外し (RuntimeError) は壊れたデータとして知らせる', () => {
    expect(lazFail(new WebAssembly.RuntimeError('memory access out of bounds'))).toBeInstanceOf(FormatError);
    const plain = new TypeError('x');
    expect(lazFail(plain)).toBe(plain);
    expect(lazFail('std::exception')).toBeInstanceOf(FormatError);
  });
});
