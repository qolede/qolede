// JWW の寸法データ (CDataSunpou) の読み取り (0.602)。jwdatafmt.txt のとおりに作った小さな列を読み、
// Ver4.20 以降の続き (SXF のモード・補助線 2 本・点 4 つ) まで読み切ることを確かめる。見本の .jww に寸法データが無いための合成。
import { JwwBinaryReader, JwwReader as JwwRef } from './ref/jww-9851-ts'
import { describe, expect, test } from 'vitest';
import { JwwReader } from '../../src/cad-engine/jww/reader';

function bytes(parts: number[][]): ArrayBuffer {
  return new Uint8Array(parts.flat()).buffer;
}
const w = (v: number) => [v & 255, (v >> 8) & 255];
const d = (v: number) => Array.from(new Uint8Array(new Float64Array([v]).buffer));
const dw = (v: number) => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255];
const base = (pen = 1) => [...dw(0), 0, pen, 0, ...w(2), ...w(0), ...w(0), ...w(0)];   // 15 バイト (Ver3.51 以降)
const line = (x1: number, y1: number, x2: number, y2: number) => [...base(), ...d(x1), ...d(y1), ...d(x2), ...d(y2)];
const str = (s: string) => [s.length, ...Array.from(s).map(c => c.charCodeAt(0))];
const moji = (s: string) => [...base(), ...d(0), ...d(0), ...d(1), ...d(0), ...dw(0), ...d(3), ...d(3), ...d(0), ...d(0), ...str('MS'), ...str(s)];
const ten = () => [...base(), ...d(5), ...d(5), ...dw(0)];

describe('JWW 寸法データ (CDataSunpou)', () => {
  test('Ver4.20 以降は文字のあとの続きまで読み切る', () => {
    const buf = bytes([
      base(), line(0, 0, 100, 0), moji('100'),
      w(0), line(0, 0, 0, 10), line(5, 5, 5, 5), ten(), ten(), ten(), ten(),
      line(1, 2, 3, 4),   // 次の図形
    ]);
    const r = new JwwBinaryReader(buf);
    const out: any[] = [];
    (JwwRef as any).parseEntityInto(r, 'CDataSunpou', 700, out);
    // 線 + 文字 + 長さのある補助線 1 本 (長さ 0 の補助線は描かない)
    expect(out.length).toBe(3);
    const next = (JwwRef as any).parseCDataSen(r, 700);
    expect(next.end().x).toBe(3);
    expect(r.remaining()).toBe(0);
  });

  test('Ver4.20 より前は線と文字だけ', () => {
    const buf = bytes([base(), line(0, 0, 100, 0), moji('100')]);
    const r = new JwwBinaryReader(buf);
    const out: any[] = [];
    (JwwRef as any).parseEntityInto(r, 'CDataSunpou', 351, out);
    expect(out.length).toBe(2);
    expect(r.remaining()).toBe(0);
  });
});
