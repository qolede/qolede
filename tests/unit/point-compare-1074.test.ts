// 【追加 0.1074】点群と設計面を比べる計算 (formats/points/point-compare) の試験
import { describe, expect, test } from 'vitest';
import { NO_DIFF, TinIndex, isNoDiff, detectFlip, diffRgb, diffStats, diffStatsCsv, surfaceDiff, surfaceMesh } from '../../src/app/formats/points/point-compare';

// 東 1000〜1010・北 2000〜2020 の 1 m 格子の面。高さ = 0.1 × 東 + 0.01 × 北 (平面なので三角形の補間は正確)
const E0 = 1000, N0 = 2000, NE = 11, NN = 21;
const zf = (e: number, n: number) => 0.1 * (e - E0) + 0.01 * (n - N0) + 50;
const sp: number[] = [], st: number[] = [];
for (let j = 0; j < NN; j++) for (let i = 0; i < NE; i++) sp.push(E0 + i, N0 + j, zf(E0 + i, N0 + j));
for (let j = 0; j + 1 < NN; j++) for (let i = 0; i + 1 < NE; i++) { const a = j * NE + i; st.push(a, a + 1, a + NE + 1, a, a + NE + 1, a + NE); }
const surf = new Float64Array(sp), tri = new Uint32Array(st);

describe('面の高さを引く', () => {
  const idx = new TinIndex(surf, tri);
  test('格子の中の点は平面の式と同じ高さ', () => {
    for (const [e, n] of [[1000.3, 2000.7], [1004.5, 2010.25], [1009.99, 2019.99], [1010, 2020], [1000, 2000]]) expect(idx.zAt(e, n)).toBeCloseTo(zf(e, n), 9);
  });
  test('面の外は NaN', () => {
    expect(idx.zAt(999.9, 2005)).toBeNaN();
    expect(idx.zAt(1005, 2020.1)).toBeNaN();
  });
  test('升の数を絞っても同じ', () => {
    const small = new TinIndex(surf, tri, 3);
    expect(small.zAt(1004.5, 2010.25)).toBeCloseTo(zf(1004.5, 2010.25), 9);
  });
});

// 点群: 面の上の 200 点 (+3 cm、うち 20 点は +30 cm) と面の外の 10 点。原点は (1000, 2000, 50)
const org = [1000, 2000, 50];
const pp: number[] = [];
for (let k = 0; k < 200; k++) { const e = E0 + (k % 10) + 0.5, n = N0 + Math.floor(k / 10) + 0.5; pp.push(e - org[0], n - org[1], zf(e, n) + (k < 20 ? 0.3 : 0.03) - org[2]); }
for (let k = 0; k < 10; k++) pp.push(-5 - k, -5, 0);
const pos = new Float32Array(pp), n = pp.length / 3;

describe('点と面の差', () => {
  const idx = new TinIndex(surf, tri);
  test('向きはそのまま (入れ替えなし) と分かる', () => {
    const f = detectFlip(pos, n, org, idx);
    expect(f.flip).toBe(false);
    expect(f.hits).toBe(200);
  });
  test('入れ替えた点群は flip と分かり、差は同じ', () => {
    const sw = new Float32Array(pos.length), org2 = [org[1], org[0], org[2]];
    for (let i = 0; i < n; i++) { sw[i * 3] = pos[i * 3 + 1]; sw[i * 3 + 1] = pos[i * 3]; sw[i * 3 + 2] = pos[i * 3 + 2]; }
    const f = detectFlip(sw, n, org2, idx);
    expect(f.flip).toBe(true);
    const a = surfaceDiff(pos, n, org, idx, false)!, b = surfaceDiff(sw, n, org2, idx, true)!;
    for (let i = 0; i < n; i++) expect(b[i]).toBeCloseTo(a[i], 4);
  });
  test('差と集計', () => {
    const d = surfaceDiff(pos, n, org, idx, false)!;
    expect(d[0]).toBeCloseTo(0.3, 4);
    expect(d[50]).toBeCloseTo(0.03, 4);
    expect(isNoDiff(d[205])).toBe(true);
    expect(isNoDiff(d[0])).toBe(false);
    const s = diffStats(d, n, 0.05);
    expect(s.n).toBe(200);
    expect(s.outside).toBe(10);
    expect(s.within).toBe(180);
    expect(s.mean).toBeCloseTo((20 * 0.3 + 180 * 0.03) / 200, 4);
    expect(s.max).toBeCloseTo(0.3, 4);
    expect(s.min).toBeCloseTo(0.03, 4);
    let tot = 0; for (const c of s.hist.bins) tot += c;
    expect(tot).toBe(200);
    expect(s.hist.bins[39]).toBe(20);   // 規格値の 2 倍より上は右の端
  });
  test('升ごとの平均 (5 m の升: 2 × 4 = 8 升。+30 cm の点は最初の 2 行 = 南の 2 升に入る)', () => {
    const d = surfaceDiff(pos, n, org, idx, false)!;
    const s = diffStats(d, n, 0.05, 5, pos);
    expect(s.cells!.n).toBe(8);
    expect(s.cells!.within).toBe(6);
    expect(s.cells!.max).toBeCloseTo((10 * 0.3 + 15 * 0.03) / 25, 4);
  });
  test('見せない点は数えない', () => {
    const d = surfaceDiff(pos, n, org, idx, false)!;
    const s = diffStats(d, n, 0.05, 0, undefined, i => i >= 20);
    expect(s.n).toBe(180);
    expect(s.within).toBe(180);
  });
  test('集計の CSV', () => {
    const d = surfaceDiff(pos, n, org, idx, false)!;
    const csv = diffStatsCsv(diffStats(d, n, 0.05, 5, pos), 'm', '設計, "面"');
    const rows = csv.split('\r\n');
    expect(rows[0]).toBe('項目,値');
    expect(rows[1]).toBe('比べた相手,"設計, ""面"""');
    expect(csv).toContain('比べた点,200');
    expect(csv).toContain('規格値の内の割合 (%),90');
    expect(csv).toContain('升の数,8');
  });
});

describe('面を描く形と色', () => {
  test('原点からの差に直し、高さの無い点の三角形は除く', () => {
    const p = new Float64Array([0, 0, 1, 10, 0, 2, 0, 10, 3, 10, 10, NaN]);
    const m = surfaceMesh(p, new Uint32Array([0, 1, 2, 1, 3, 2]), [5, 5, 1], false);
    expect(Array.from(m.i)).toEqual([0, 1, 2]);
    expect(Array.from(m.v.slice(0, 6))).toEqual([-5, -5, 0, 5, -5, 1]);
    const f = surfaceMesh(p, new Uint32Array([0, 1, 2]), [0, 0, 0], true);
    expect(Array.from(f.v.slice(3, 6))).toEqual([0, 10, 2]);
  });
  test('色: 面の外は灰色、規格値の外は紺・赤紫、0 は緑', () => {
    expect(diffRgb(NO_DIFF, 0.05)).toEqual([115, 115, 115]);
    expect(diffRgb(0.06, 0.05)).toEqual([217, 26, 153]);
    expect(diffRgb(-0.06, 0.05)).toEqual([26, 26, 115]);
    const g = diffRgb(0, 0.05);
    expect(g[1]).toBeGreaterThan(g[0]);
    expect(g[1]).toBeGreaterThan(g[2]);
  });
});
