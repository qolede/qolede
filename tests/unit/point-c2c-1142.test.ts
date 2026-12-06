// 【追加 0.1142】最も近い点との距離 (formats/points/point-compare の NearIndex・c2cRange) の試験
import { describe, expect, test } from 'vitest';
import { NO_DIFF, NearIndex, c2cRange, isNoDiff } from '../../src/app/formats/points/point-compare';

// 相手: 東 0〜10・北 0〜10 の 1 m 間隔の点 (高さ 0) と、x = 20 の縦の壁 (北 0〜10、高さ 0〜5、0.5 m 間隔)
const org = [1000, 2000, 50];
const a: number[] = [];
for (let y = 0; y <= 10; y++) for (let x = 0; x <= 10; x++) a.push(x, y, 0);
for (let y = 0; y <= 10; y += 0.5) for (let z = 0; z <= 5; z += 0.5) a.push(20, y, z);
const ref = new Float32Array(a), rn = a.length / 3;

/** 総当たりの最も近い距離 (確かめ用) */
function brute(X: number, Y: number, Z: number): number {
  let b = Infinity, dz = 0;
  for (let i = 0; i < rn; i++) { const d = Math.hypot(ref[i * 3] + org[0] - X, ref[i * 3 + 1] + org[1] - Y, ref[i * 3 + 2] + org[2] - Z); if (d < b) { b = d; dz = Z - (ref[i * 3 + 2] + org[2]); } }
  return dz < 0 ? -b : b;
}
describe('最も近い点', () => {
  const idx = new NearIndex(ref, rn, org, 1);
  test('格子の上 0.3 m は +0.3、下は −0.3', () => {
    expect(idx.nearest(1003, 2004, 50.3, 5)).toBeCloseTo(0.3, 6);
    expect(idx.nearest(1003, 2004, 49.7, 5)).toBeCloseTo(-0.3, 6);
  });
  test('総当たりと同じ (いろいろな所)', () => {
    for (const [x, y, z] of [[1003.4, 2004.6, 50.2], [1010.9, 2010.9, 51], [1015, 2005, 52], [1019.2, 2003.3, 53.1], [1000, 2000, 50], [1012.5, 2012.5, 50]]) {
      expect(idx.nearest(x, y, z, 10)).toBeCloseTo(brute(x, y, z), 5);
    }
  });
  test('壁の前の点は壁までの横の距離 (高さの差ではない)', () => {
    expect(Math.abs(idx.nearest(1019.6, 2005, 52.5, 5))).toBeCloseTo(0.4, 5);
  });
  test('遠ければ NaN、升を大きくしても同じ', () => {
    expect(idx.nearest(1050, 2050, 50, 5)).toBeNaN();
    const big = new NearIndex(ref, rn, org, 0.1, null, 50);
    expect(big.cell).toBeGreaterThan(0.1);
    expect(big.nearest(1003.4, 2004.6, 50.2, 10)).toBeCloseTo(brute(1003.4, 2004.6, 50.2), 5);
  });
  test('使わない点は探さない', () => {
    const only = new NearIndex(ref, rn, org, 1, i => ref[i * 3] !== 20);
    expect(Math.abs(only.nearest(1019.6, 2005, 52.5, 30))).toBeCloseTo(Math.hypot(9.6, 2.5), 4);   // 壁を除くと、地面の端 (10, 5, 0) まで
  });
  test('点ごとに (遠い点は比べられない)', () => {
    const pos = new Float32Array([3, 4, 0.25, 100, 100, 0]);
    const out = new Float32Array(2);
    c2cRange(pos, org, idx, 5, out, 0, 2);
    expect(out[0]).toBeCloseTo(0.25, 6);
    expect(isNoDiff(out[1])).toBe(true);
    expect(NO_DIFF).toBeGreaterThan(1e37);
  });
});
