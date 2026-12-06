// 【追加 0.1191】LAS 1.5 (見出し 393 バイト、Offset GPS Time) の読み取り
import { describe, expect, test } from 'vitest';
import { PointRead, lasNotes } from '../../src/app/formats/points/point-read';

(globalThis as unknown as { window: unknown }).window = globalThis;
const file = (bytes: Uint8Array, name: string) => new File([bytes as BlobPart], name);
const gpsOf = (iso: string) => (Date.parse(iso) - Date.UTC(1980, 0, 6)) / 1000 + 18;

function makeLas15(n: number, o: { pdrf?: number; ge?: number; tOff?: number; t0?: string; t1?: string } = {}) {
  const pdrf = o.pdrf ?? 7, recLen = pdrf === 7 ? 36 : 30, H = 393;
  const buf = new ArrayBuffer(H + n * recLen);
  const dv = new DataView(buf);
  'LASF'.split('').forEach((c, i) => dv.setUint8(i, c.charCodeAt(0)));
  dv.setUint16(6, o.ge ?? (1 | 0x10 | 0x40), true);
  dv.setUint8(24, 1); dv.setUint8(25, 5);
  dv.setUint16(94, H, true); dv.setUint32(96, H, true); dv.setUint32(100, 0, true);
  dv.setUint8(104, pdrf); dv.setUint16(105, recLen, true); dv.setUint32(107, 0, true);
  [0.001, 0.001, 0.001].forEach((v, i) => dv.setFloat64(131 + i * 8, v, true));
  [-12000, -34000, 0].forEach((v, i) => dv.setFloat64(155 + i * 8, v, true));
  dv.setFloat64(179, -12000 + n, true); dv.setFloat64(187, -12000, true);
  dv.setFloat64(195, -34000 + n, true); dv.setFloat64(203, -34000, true);
  dv.setFloat64(211, 10, true); dv.setFloat64(219, 0, true);
  dv.setBigUint64(247, BigInt(n), true);
  const tOff = o.tOff ?? 1500, base = (dv.getUint16(6, true) & 0x40) ? tOff * 1e6 : 1e9;
  dv.setFloat64(375, gpsOf(o.t1 ?? '2026-04-01T03:00:00Z') - base, true);
  dv.setFloat64(383, gpsOf(o.t0 ?? '2026-04-01T01:30:00Z') - base, true);
  dv.setUint16(391, tOff, true);
  for (let i = 0; i < n; i++) {
    const p = H + i * recLen;
    dv.setInt32(p, i * 1000, true); dv.setInt32(p + 4, i * 1000, true); dv.setInt32(p + 8, (i % 10) * 1000, true);
    dv.setUint16(p + 12, i % 100, true); dv.setUint8(p + 16, 2);
    if (pdrf === 7) { dv.setUint16(p + 30, 200, true); dv.setUint16(p + 32, 100, true); dv.setUint16(p + 34, 50, true); }
  }
  return new Uint8Array(buf);
}

describe('LAS 1.5', () => {
  test('393 バイトの見出しの後ろの点を読み、64 ビットの点数を使う', async () => {
    const ps = await PointRead.read(file(makeLas15(500), 'a.las'));
    expect(ps).not.toBeNull();
    expect(ps!.n).toBe(500);
    expect(ps!.format).toBe('LAS 1.5 (点形式 7)');
    expect(Array.from(ps!.col.slice(0, 3))).toEqual([200, 100, 50]);
  });
  test('計測の日時を UTC で出す (Offset GPS Time)', async () => {
    const ps = await PointRead.read(file(makeLas15(10), 'a.las'));
    expect(ps!.notes).toContain('計測の日時 (GPS 時刻の範囲、UTC): 2026-04-01 01:30:00 〜 2026-04-01 03:00:00 (時刻の基準 Time Offset 1500)');
  });
  test('Adjusted Standard GPS Time (bit 6 なし)', () => {
    const n = lasNotes(makeLas15(1, { ge: 1 | 0x10 }).buffer as ArrayBuffer);
    expect(n).toContain('計測の日時 (GPS 時刻の範囲、UTC): 2026-04-01 01:30:00 〜 2026-04-01 03:00:00');
  });
  test('週の秒 (bit 0 なし) は日付にしない。WKT の印が無ければ知らせる', () => {
    const n = lasNotes(makeLas15(1, { ge: 0 }).buffer as ArrayBuffer);
    expect(n.some(m => m.startsWith('計測の日時'))).toBe(false);
    expect(n.some(m => m.includes('WKT の印'))).toBe(true);
  });
  test('1.5 で無効の点形式 0〜5 は知らせて読む', () => {
    const b = makeLas15(1);
    new DataView(b.buffer).setUint8(104, 3);
    expect(lasNotes(b.buffer as ArrayBuffer)[0]).toMatch(/点形式 3 は無効/);
  });
  test('1.4 以前は何も足さない', () => {
    const b = makeLas15(1);
    new DataView(b.buffer).setUint8(25, 4);
    expect(lasNotes(b.buffer as ArrayBuffer)).toEqual([]);
  });
});
