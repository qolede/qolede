// 【追加 0.1072】点群の測定の計算 (formats/points/point-measure) の試験
import { describe, expect, test } from 'vitest';
import { measure, measureCsv, measureValues } from '../../src/app/formats/points/point-measure';

// 【変更 0.13006】計算は部品 (point_measure.rs)。数のままの値を受け取る
const distance = (a: number[], b: number[]) => { const [slope, horiz, dz, g] = measure('dist', [a, b]).nums; return { slope, horiz, dz, grade: Number.isNaN(g) ? null : g }; };
const angleAt = (a: number[], b: number[], c: number[]) => { const [deg3, degH] = measure('angle', [a, b, c]).nums; return { deg3, degH }; };
const areaXY = (p: number[][]) => measure('area', p).nums[0];
const area3D = (p: number[][]) => measure('area', p).nums[1];
const pathLength = (p: number[][], closed = false) => { const n = measure(closed ? 'area' : 'line', p).nums; return closed ? { len3: n[2], lenH: n[3] } : { len3: n[0], lenH: n[1] }; };

describe('距離・角度', () => {
  test('斜距離・水平・高低差・勾配', () => {
    const d = distance([0, 0, 0], [3, 4, 1]);
    expect(d.horiz).toBe(5);
    expect(d.slope).toBeCloseTo(Math.sqrt(26));
    expect(d.dz).toBe(1);
    expect(d.grade).toBeCloseTo(0.2);
    expect(distance([1, 1, 0], [1, 1, 5]).grade).toBeNull();
  });
  test('3 点の角 (頂点は 2 点目)。3D と水平', () => {
    const a = angleAt([1, 0, 0], [0, 0, 0], [0, 1, 0]);
    expect(a.deg3).toBeCloseTo(90);
    expect(a.degH).toBeCloseTo(90);
    const b = angleAt([1, 0, 1], [0, 0, 0], [0, 1, 0]);
    expect(b.deg3).toBeCloseTo(90);
    expect(b.degH).toBeCloseTo(90);
    const c = angleAt([1, 0, 1], [0, 0, 0], [1, 0, 0]);
    expect(c.deg3).toBeCloseTo(45);
    expect(c.degH).toBeCloseTo(0);
    expect(angleAt([0, 0, 0], [0, 0, 0], [1, 0, 0]).deg3).toBeNaN();
  });
});

describe('面積・延長', () => {
  const sq = [[0, 0, 0], [10, 0, 0], [10, 5, 0], [0, 5, 0]];
  test('水平の四角', () => {
    expect(areaXY(sq)).toBe(50);
    expect(area3D(sq)).toBeCloseTo(50);
    expect(pathLength(sq, true)).toEqual({ len3: 30, lenH: 30 });
  });
  test('傾いた面は斜めの面積が大きい (水平に写した面積はそのまま)', () => {
    const tilt = [[0, 0, 0], [10, 0, 10], [10, 5, 10], [0, 5, 0]];
    expect(areaXY(tilt)).toBe(50);
    expect(area3D(tilt)).toBeCloseTo(50 * Math.SQRT2);
  });
  test('向き (時計回り) は問わない', () => {
    expect(areaXY(sq.toReversed())).toBe(50);
  });
  test('平らでない多角形も 0 にならない', () => {
    const saddle = [[0, 0, 0], [1, 0, 1], [1, 1, 0], [0, 1, 1]];
    expect(area3D(saddle)).toBeGreaterThan(1);
  });
  test('折れ線は閉じない', () => {
    expect(pathLength([[0, 0, 0], [3, 4, 0], [3, 4, 12]]).len3).toBe(17);
    expect(pathLength([[0, 0, 0], [3, 4, 0], [3, 4, 12]]).lenH).toBe(5);
  });
});

describe('結果の文字と CSV', () => {
  test('点は原点を足した座標と、点の値', () => {
    const v = measureValues('point', [[1.5, 2, 3]], [1000, 2000, 0], 'm', [['分類', '2 地表']]);
    expect(v[0]).toEqual(['x', '1,001.5']);
    expect(v[3]).toEqual(['分類', '2 地表']);
  });
  test('距離・面積の単位', () => {
    expect(measureValues('dist', [[0, 0, 0], [0, 3, 4]], [0, 0, 0], 'm')[0]).toEqual(['斜距離', '5 m']);
    expect(measureValues('area', [[0, 0, 0], [2, 0, 0], [2, 2, 0]], [0, 0, 0], 'ft')[0]).toEqual(['水平の面積', '2 ft²']);
  });
  test('CSV は 1 行に 1 つ、点は空白区切り、カンマを含む値は引用符', () => {
    const csv = measureCsv([{ kind: 'dist', pts: [[0, 0, 0], [3, 4, 0]], values: [['斜距離', '1,234 m']] }], [100, 200, 10], 'm');
    const rows = csv.trim().split('\r\n');
    expect(rows.length).toBe(2);
    expect(rows[1]).toBe('1,距離,"斜距離 1,234 m",100.000 200.000 10.000 ; 103.000 204.000 10.000');
  });
});
