// [MS-OLEPS] 概要の情報の文字は CodePage の符号で読む (1200 は UTF-16、936 は GBK)
import { describe, expect, test } from 'vitest';
import { readSummaryInfo } from '../../src/office-core/common/cfb';

function info(cp: number, title: number[]): Uint8Array {
  const b = new Uint8Array(48 + 8 + 16 + 8 + 8 + title.length + 4);
  const v = new DataView(b.buffer);
  v.setUint32(44, 48, true);
  v.setUint32(52, 2, true);
  v.setUint32(56, 1, true); v.setUint32(60, 24, true);
  v.setUint32(64, 2, true); v.setUint32(68, 32, true);
  v.setUint32(72, 2, true); v.setUint16(76, cp, true);
  v.setUint32(80, 30, true); v.setUint32(84, title.length, true);
  b.set(title, 88);
  return b;
}

describe('概要の情報の CodePage', () => {
  test('UTF-16 (1200)', () => { expect(readSummaryInfo(info(1200, [0x42, 0x30, 0x41, 0, 0, 0])).title).toBe('あA'); });
  test('GBK (936)', () => { expect(readSummaryInfo(info(936, [0xd6, 0xd0, 0])).title).toBe('中'); });
  test('Shift_JIS (932)', () => { expect(readSummaryInfo(info(932, [0x82, 0xa0, 0])).title).toBe('あ'); });
});
