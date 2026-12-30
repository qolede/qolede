// 【追加 0.858】0.802 のレビューの C2: MFC の大きいクラス番号 (WORD 0x7FFF + DWORD)。
import { JwwBinaryReader, MfcClassTracker, JwwReader as JwwRef } from './ref/jww-9851-ts'
import { describe, expect, test } from 'vitest';
import { JwwReader } from '../../src/cad-engine/jww/reader';

describe('JWW のクラスの印', () => {
  test('通し番号が 0x7FFF 以上のクラスは WORD 0x7FFF + DWORD で読む', () => {
    const mfc = new MfcClassTracker();
    for (let i = 0; i < 40000; i++) mfc.registerObject();          // 4 万個の図形を読んだ後
    const name = 'CDataList';
    const b: number[] = [0xff, 0xff, 0x58, 0x02, name.length, 0, ...[...name].map(c => c.charCodeAt(0))];
    const big = (0x80000000 | 40001) >>> 0;                         // このクラスの番号 (1 + 40000)
    b.push(0xff, 0x7f, big & 255, (big >> 8) & 255, (big >> 16) & 255, (big >>> 24) & 255);
    const r = new JwwBinaryReader(Uint8Array.from(b).buffer as ArrayBuffer);
    expect((JwwRef as any).readMfcClassTag(r, mfc)).toBe('CDataList');
    expect((JwwRef as any).readMfcClassTag(r, mfc)).toBe('CDataList');    // 0.857 までは null で、DWORD の 4 バイトを読み残した
    expect(r.remaining()).toBe(0);
  });
  test('小さい番号 (0x8000 | 番号) は今までどおり', () => {
    const mfc = new MfcClassTracker();
    const b = [0xff, 0xff, 0x58, 0x02, 3, 0, 0x43, 0x44, 0x53, 0x01, 0x80];
    const r = new JwwBinaryReader(Uint8Array.from(b).buffer as ArrayBuffer);
    expect((JwwRef as any).readMfcClassTag(r, mfc)).toBe('CDS');
    expect((JwwRef as any).readMfcClassTag(r, mfc)).toBe('CDS');
  });
});
