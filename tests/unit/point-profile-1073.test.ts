// 【追加 0.1073】点群の断面図 (formats/points/point-profile) の計算の試験
import { describe, expect, test } from 'vitest';
import { bandCsv, extractBand, shiftLine } from '../../src/app/formats/points/point-profile';

// 10 m × 10 m の 1 m 格子 (高さ = x)
const pts: number[] = [];
for (let y = 0; y <= 10; y++) for (let x = 0; x <= 10; x++) pts.push(x, y, x);
const pos = new Float32Array(pts), n = pts.length / 3;

describe('帯の点を取り出す', () => {
  test('東西の線の上の幅 1 m の帯は、y = 5 の行の 11 点', () => {
    const b = extractBand(pos, n, [0, 5, 0], [10, 5, 0], 1);
    expect(b.n).toBe(11);
    expect(Array.from(b.t).sort((p, q) => p - q)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(Array.from(b.z)).toEqual(Array.from(b.t));
  });
  test('幅 2.2 m は 3 行。左 (北) のずれが正', () => {
    const b = extractBand(pos, n, [0, 5, 0], [10, 5, 0], 2.2);
    expect(b.n).toBe(33);
    const offs = new Set(Array.from(b.off));
    expect(offs).toEqual(new Set([-1, 0, 1]));
    const k = Array.from(b.idx).indexOf(6 * 11 + 3);   // (3, 6) は線の北
    expect(b.off[k]).toBe(1);
  });
  test('斜めの線は線に沿った距離。端より外は入れない', () => {
    const b = extractBand(pos, n, [0, 0, 0], [4, 4, 0], 0.5);
    expect(b.n).toBe(5);
    expect(Math.max(...b.t)).toBeCloseTo(Math.hypot(4, 4));
  });
  test('隠した点は入れない・長さ 0 や幅 0 は空', () => {
    expect(extractBand(pos, n, [0, 5, 0], [10, 5, 0], 1, Uint8Array.from({ length: n }, (_, i) => +(pos[i * 3] < 5))).n).toBe(5);
    expect(extractBand(pos, n, [1, 1, 0], [1, 1, 0], 1).n).toBe(0);
    expect(extractBand(pos, n, [0, 5, 0], [10, 5, 0], 0).n).toBe(0);
  });
});

describe('線をずらす・CSV', () => {
  test('左へ (A から B を見て左) ずらす', () => {
    const [a, b] = shiftLine([0, 0, 1], [10, 0, 2], 3);
    expect(a).toEqual([0, 3, 1]);
    expect(b).toEqual([10, 3, 2]);
    const [c] = shiftLine([0, 0, 0], [0, 10, 0], 2);
    expect(c[0]).toBeCloseTo(-2);
  });
  test('CSV は距離の順で、座標に原点を足す', () => {
    const b = extractBand(pos, n, [10, 5, 0], [0, 5, 0], 1);
    const p = bandCsv(b, pos, [1000, 2000, 50], 'm');   // 【変更 0.9811】見出しの文字と行のバイト
    const rows = (p[0] as string + new TextDecoder().decode(p[1] as Uint8Array)).trim().split('\r\n');
    expect(rows.length).toBe(12);
    expect(rows[1]).toBe('0.000,60.000,1010.000,2005.000,60.000,0.000');
    expect(rows[11].startsWith('10.000,50.000,1000.000')).toBe(true);
  });
});
