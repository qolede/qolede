// 【追加 0.1077】点群から格子を作る (formats/points/point-grid) の試験
import { describe, expect, test } from 'vitest';
import { cloudToGrid, gridAsc } from '../../src/app/formats/points/point-grid';
import { zoneOfEpsg } from '../../src/app/formats/geo/plane-coords';   // 【変更 0.1513】point-grid の zoneOfEpsg は plane-coords のものに 1 つにした
import type { PointSet } from '../../src/app/formats/points/point-read';

// 東 100〜104・北 200〜203 に 0.5 m 間隔の点 (高さ = 東 − 100)。升 (102, 201) の 4 点は除いて穴にする
function set(): PointSet {
  const a: number[] = [];
  for (let n = 200.25; n < 203; n += 0.5) for (let e = 100.25; e < 104; e += 0.5) a.push(e - 100, n - 200, e - 100);
  const pos = new Float32Array(a);
  return { n: a.length / 3, total: a.length / 3, pos, col: null, inten: null, cls: null, org: [100, 200, 0], min: [100, 200, 0], max: [104, 203, 4], format: 't', notes: [] };
}
const crs = { kind: 'plane' as const, zone: 9, label: '' };

describe('点群から格子', () => {
  const ps = set();
  const hole = Uint8Array.from({ length: ps.n }, (_, i) => +!(ps.pos[i * 3] >= 2 && ps.pos[i * 3] < 3 && ps.pos[i * 3 + 1] >= 1 && ps.pos[i * 3 + 1] < 2));   // 【変更 0.9811】印の並び
  test('升 1 m: 4 × 3、北の行が先、平均の高さ', () => {
    const g = cloudToGrid(ps, 1, 'mean', null, false, crs)!;
    expect([g.nx, g.ny]).toEqual([4, 3]);
    expect(g.aff).toEqual({ a: 1, b: 0, c: 100, d: 0, e: -1, f: 203 });
    expect(g.z[0]).toBeCloseTo(0.5, 6);     // 北西の升 (東 100〜101)
    expect(g.z[3]).toBeCloseTo(3.5, 6);     // 北東
    expect(g.valid).toBe(12);
    expect(g.zmin).toBeCloseTo(0.5, 6); expect(g.zmax).toBeCloseTo(3.5, 6);
  });
  test('最低・最高', () => {
    expect(cloudToGrid(ps, 1, 'min', null, false, crs)!.z[0]).toBeCloseTo(0.25, 6);
    expect(cloudToGrid(ps, 1, 'max', null, false, crs)!.z[0]).toBeCloseTo(0.75, 6);
  });
  test('1 升の穴は周りで埋める', () => {
    const g = cloudToGrid(ps, 1, 'mean', hole, false, crs)!;
    // 升 (東 102〜103, 北 201〜202) は 2 行目 (row 1) の 3 列目 (col 2)
    expect(g.z[1 * 4 + 2]).toBeCloseTo(2.5, 6);
    expect(g.notes[0]).toMatch(/埋めました/);
  });
  test('X↔Y (x が北) なら入れ替えて並べる', () => {
    const g = cloudToGrid(ps, 1, 'mean', null, true, crs)!;
    expect([g.nx, g.ny]).toEqual([3, 4]);
    expect(g.aff.c).toBe(200); expect(g.aff.f).toBe(104);
    expect(g.z[0]).toBeCloseTo(3.5, 6);     // 北 (= x が大きい) の行
  });
  test('升が多すぎれば大きくする', () => {
    const g = cloudToGrid(ps, 0.1, 'mean', null, false, crs, 20)!;
    expect(g.aff.a).toBeCloseTo(0.8, 9);
    expect(g.nx * g.ny).toBeLessThanOrEqual(20);
  });
  test('点が無ければ null', () => {
    expect(cloudToGrid(ps, 1, 'mean', new Uint8Array(ps.n), false, crs)).toBeNull();
  });
  test('ESRI ASCII グリッド', () => {
    const g = cloudToGrid(ps, 1, 'mean', null, false, crs)!;
    g.z[5] = NaN;
    const t = new TextDecoder().decode(gridAsc(g)[0] as Uint8Array).split('\r\n');   // 【変更 0.9811】バイトで返す
    expect(t.slice(0, 6)).toEqual(['ncols 4', 'nrows 3', 'xllcorner 100', 'yllcorner 200', 'cellsize 1', 'NODATA_value -9999']);
    expect(t[6]).toBe('0.5 1.5 2.5 3.5');
    expect(t[7]).toBe('0.5 -9999 2.5 3.5');
  });
  test('EPSG から系', () => {
    expect(zoneOfEpsg(6677)?.zone).toBe(9);
    expect(zoneOfEpsg(6669)?.zone).toBe(1);
    expect(zoneOfEpsg(2451)?.zone).toBe(9);
    expect(zoneOfEpsg(4326)).toBeNull();
    expect(zoneOfEpsg(10170)).toEqual({ zone: 9, tokyo: false });   // 【追加 0.1513】JGD2024 の複合の座標系も
    expect(zoneOfEpsg(30169)).toEqual({ zone: 9, tokyo: true });    // 旧日本測地系
  });
});
