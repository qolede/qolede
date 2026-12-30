// 【追加 0.11511】3DFACE の見える辺 (faceEdges)・3D メッシュの面と格子の線 (buildMeshEntities)・外部の画像の枠と切り抜き (imageOutline・
//   imageEntities) の計算を rust/kernels の cad_geom.rs (cad_mesh) に移した答え合わせ。凍結した前の TypeScript (tests/unit/ref/mesh-ts.ts) と
//   乱数の入力 (同じ点・-0・NaN・負の番号・範囲の外の番号・閉じる旗・四角の切り抜き・四角でない切り抜き・相対の道) で、答えの図形・ラスタの表が
//   同じか比べる。KERNELS_FUZZ で回数、KERNELS_SEED で種
import { describe, expect, test } from 'vitest';
import { DwgHelpers } from '../../src/cad-engine/dwg/helpers';
import { EntityProperties } from '../../src/cad-engine/common/model';
import type { SxfRaster } from '../../src/cad-engine/common/model';
import { buildMeshEntitiesTs, faceEdgesTs, imageEntitiesTs, imageOutlineTs } from './ref/mesh-ts';

const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = Number(process.env.KERNELS_SEED || 11511) >>> 0;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed >>> 8; };
const pick = <T,>(a: readonly T[]): T => a[rnd() % a.length];
const fr = () => rnd() / 2 ** 24;
const ODD = [0, -0, NaN, Infinity, -Infinity, 1e300, -1e-300, 1e20];
const num = (s = 100) => (rnd() % 20 === 0 ? pick(ODD) : rnd() % 4 === 0 ? (rnd() % 7) - 3 : (fr() - 0.5) * 2 * s);
const props = () => EntityProperties.of('1A', 'L', '#ff0000', 'DASHED', 0.35);

/** 値を並べた文字 (-0 と NaN を区別する。rasterIdx も見る。同じ物をもう一度指したら最初の番号 (#n) にする: 前の TS は点を折れ線どうしで共有した) */
function ser(v: unknown, seen = new Map<object, number>(), depth = 0): string {
  if (typeof v === 'number') return Object.is(v, -0) ? '-0' : String(v);
  if (v === null || v === undefined || typeof v !== 'object') return String(v);
  if (depth > 6) return '…';
  if (seen.has(v)) return '#' + seen.get(v);
  seen.set(v, seen.size);
  if (Array.isArray(v)) return '[' + v.map(x => ser(x, seen, depth + 1)).join(',') + ']';
  const o = v as Record<string, unknown>;
  const ri = typeof (o as { properties?: unknown }).properties === 'function' ? 'ri=' + ser((o as unknown as { properties(): EntityProperties }).properties().rasterIdx) : '';
  return (v.constructor?.name || '') + ri + '{' + Object.keys(o).filter(k => k !== '_props').sort().map(k => k + ':' + ser(o[k], seen, depth + 1)).join(',') + '}';
}
function run(f: () => unknown) { try { return ser(f()); } catch { return 'throw'; } }

function face() {
  const p = Array.from({ length: 4 }, () => [num(), num(), 0]);
  if (rnd() % 3 === 0) p[3] = rnd() % 2 ? [p[2][0], p[2][1], 0] : [Object.is(p[2][0], 0) ? -0 : p[2][0], p[2][1], 0];
  const inv = rnd() % 4 === 0 ? 0 : rnd() % 8 === 0 ? pick([NaN, -1, 16, 15, 2 ** 32 + 3, 1.7]) : rnd() % 16;
  return { p, inv };
}
type VRec = { x: number; y: number; b: number; flags: number; idx: number[] };
function mesh() {
  const kind = rnd() % 3, recs: VRec[] = [];
  const m = rnd() % 10 === 0 ? pick([NaN, -1, Infinity]) : kind === 1 && rnd() % 2 ? 2 + rnd() % 3 : rnd() % 5;
  const n = rnd() % 10 === 0 ? pick([NaN, 0, Infinity]) : kind === 1 && rnd() % 2 ? 2 + rnd() % 3 : rnd() % 5;
  const nv = kind === 1 && Number.isFinite(m * n) && rnd() % 2 ? Math.max(0, m * n) + rnd() % 4 : rnd() % 14;
  const npt = Math.max(1, nv);
  for (let i = 0; i < nv; i++) {
    const flags = kind === 0 ? pick([192, 128, 64, 0, 16, 128, 192, 192, 128 | 16]) : pick([0, 0, 0, 0, 64, 128, 192, 16, 32]);
    const ni = rnd() % 6;
    const idx = Array.from({ length: ni }, () => rnd() % 9 === 0 ? 0 : (rnd() % 2 ? 1 : -1) * (1 + rnd() % (npt + 2)));
    const x = rnd() % 5 === 0 ? pick([1, 2]) : num(), y = rnd() % 5 === 0 ? pick([1, 2]) : num();
    recs.push({ x, y, b: 0, flags, idx });
  }
  const pf = kind === 0 ? 64 | (rnd() % 2 ? 16 : 0) : kind === 1 ? 16 | pick([0, 1, 32, 33]) : pick([0, 1, 32, 8, 2 ** 31 + 16]);
  return { recs, pf, m, n };
}
const NAMES = ['', 'a.jpg', 'C:\\x\\b.png', '.\\img\\c.tif', '../d.jpg', 'sub/./e.jpg', '/abs/f.png', 'g\\..\\h.jpg'];
function image() {
  const ins = [num(), num()], u = [num(2), num(2)], v = [num(2), num(2)];
  const size = [rnd() % 8 === 0 ? pick([0, -5, NaN]) : 1 + rnd() % 640, rnd() % 8 === 0 ? pick([0, -5, NaN]) : 1 + rnd() % 480];
  const name = pick(NAMES), show = rnd() % 5 !== 0, rasters = rnd() % 6 === 0 ? null : [] as SxfRaster[];
  let clip: number[][] | null = null;
  const c = rnd() % 8;
  const px = () => rnd() % 10 === 0 ? pick([NaN, -10, 1e9]) : (fr() * 1.4 - 0.2) * 640 - 0.5;
  if (c === 1) clip = [];
  else if (c === 2 || c === 3) clip = [[px(), px()], [px(), px()]];
  else if (c === 4) { const a = px(), b = px(), x = px(), y = px(); clip = [[a, b], [x, b], [x, y], [a, y]]; }
  else if (c === 5) { const a = px(), b = px(); clip = [[a, b], [a + 1e-7, b + 2], [a + 3, b + 2], [a + 3, b]]; }
  else if (c === 6) clip = Array.from({ length: pick([1, 3, 4, 5]) }, () => [px(), px()]);
  else if (c === 7) clip = [[-0.5, -0.5], [-0.5, -0.5]];
  return { ins, u, v, size, name, show, rasters, clip };
}

describe('3DFACE の辺・3D メッシュ・画像の枠 (0.11511)', () => {
  test('faceEdges', () => {
    for (let i = 0; i < N; i++) {
      const { p, inv } = face();
      expect(run(() => DwgHelpers.faceEdges(p, inv, props())), `${i}`).toBe(run(() => faceEdgesTs(p, inv, props())));
    }
  });
  test('buildMeshEntities', () => {
    let some = 0;
    for (let i = 0; i < N; i++) {
      const { recs, pf, m, n } = mesh();
      // 無限大 × NaN は前の TS の行の輪が終わらないので、前の TS は呼ばず null になるのを見る
      const a = (pf & 64) === 0 && (pf & 16) !== 0 && !(m < 2) && !(n < 2) && Number.isNaN(m * n) ? 'null' : run(() => buildMeshEntitiesTs(recs, pf, m, n, props())), b = run(() => DwgHelpers.buildMeshEntities(recs, pf, m, n, props()));
      if (a !== 'null') some++;
      expect(b, `${i}`).toBe(a);
    }
    expect(some).toBeGreaterThan(N / 10);
  });
  test('imageOutline・imageEntities', () => {
    let crop = 0;
    for (let i = 0; i < N; i++) {
      const g = image();
      expect(run(() => DwgHelpers.imageOutline(g.ins, g.u, g.v, g.size, g.name, props())), `${i}`).toBe(run(() => imageOutlineTs(g.ins, g.u, g.v, g.size, g.name, props())));
      const ra = g.rasters && [] as SxfRaster[], rb = g.rasters && [] as SxfRaster[];
      const a = run(() => imageEntitiesTs(g.ins, g.u, g.v, g.size, g.name, g.clip, g.show, props(), ra));
      const b = run(() => DwgHelpers.imageEntities(g.ins, g.u, g.v, g.size, g.name, g.clip, g.show, props(), rb));
      expect(b, `${i}`).toBe(a);
      expect(ser(rb), `${i}`).toBe(ser(ra));
      if (ra?.[0]?.crop) crop++;
    }
    expect(crop).toBeGreaterThan(0);
  });
  test('とても多い切り抜きの点・メッシュの番号の端', () => {
    const big = Array.from({ length: 200000 }, (_, i) => [i, i]);
    const ra: SxfRaster[] = [], rb: SxfRaster[] = [];
    expect(ser(DwgHelpers.imageEntities([0, 0], [1, 0], [0, 1], [10, 10], 'a.jpg', big, true, props(), rb))).toBe(ser(imageEntitiesTs([0, 0], [1, 0], [0, 1], [10, 10], 'a.jpg', big, true, props(), ra)));
    expect(rb.length).toBe(0);
    // 番号がちょうど頂点の数・その 1 つ先・負の番号だけの面
    const pts = [{ x: 0, y: 0, b: 0, flags: 192, idx: [] }, { x: 1, y: 0, b: 0, flags: 192, idx: [] }, { x: 1, y: 1, b: 0, flags: 192, idx: [] }];
    for (const idx of [[1, 2, 3], [1, 2, 4], [-1, -2, -3], [1, -2, 3, 0, 2], [3, 3, 3], [2, -2], [-1, 1]]) {
      const recs = [...pts, { x: 0, y: 0, b: 0, flags: 128, idx }];
      expect(ser(DwgHelpers.buildMeshEntities(recs, 64, 0, 0, props())), idx.join()).toBe(ser(buildMeshEntitiesTs(recs, 64, 0, 0, props())));
    }
    // 違う頂点が同じ座標 (続けて同じ点は 1 つにする、同じ座標の辺は引かない)・NaN の番号 (そこで面の終わり)
    const dup = [{ x: 0, y: 0, b: 0, flags: 192, idx: [] }, { x: 0, y: 0, b: 0, flags: 192, idx: [] }, { x: 1, y: 1, b: 0, flags: 192, idx: [] }, { x: 1, y: 1, b: 0, flags: 192, idx: [] }];
    for (const idx of [[1, 2, 3], [1, -2, 3, 4], [-1, 2, -3, 4], [1, 2, NaN, 3], [2, NaN, -3, 4], [1, 3, 2, 4]]) {
      const recs = [...dup, { x: 0, y: 0, b: 0, flags: 128, idx }];
      expect(ser(DwgHelpers.buildMeshEntities(recs, 64, 0, 0, props())), idx.join()).toBe(ser(buildMeshEntitiesTs(recs, 64, 0, 0, props())));
    }
    // 4 点の切り抜きが四角かどうかの境目 (1e-6)
    for (const e of [5e-7, 2e-6, 5e-6, 1e-6]) {
      const clip = [[9.5, 9.5], [9.5 + e, 99.5], [199.5, 99.5], [199.5, 9.5]];
      const ra: SxfRaster[] = [], rb: SxfRaster[] = [];
      expect(ser(DwgHelpers.imageEntities([0, 0], [1, 0], [0, 1], [640, 480], 'a.jpg', clip, true, props(), rb)), String(e)).toBe(ser(imageEntitiesTs([0, 0], [1, 0], [0, 1], [640, 480], 'a.jpg', clip, true, props(), ra)));
      expect(ser(rb)).toBe(ser(ra));
    }
    // M・N の片方が無限大で片方が NaN (前の TS は止まらない) は何も描かない
    expect(DwgHelpers.buildMeshEntities([{ x: 0, y: 0, b: 0, flags: 0, idx: [] }], 16, Infinity, NaN, props())).toBe(null);
    expect(DwgHelpers.buildMeshEntities([{ x: 0, y: 0, b: 0, flags: 0, idx: [] }], 16, NaN, Infinity, props())).toBe(null);
  });
});
