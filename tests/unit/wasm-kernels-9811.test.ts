// 【追加 0.9811】点群の画面の操作 (rust/kernels の pts_view.rs) を、移す前の TypeScript (tests/unit/ref/point-ops-ts.ts) と比べる。
// 乱数の点群 (KERNELS_FUZZ 組、既定 300) で、描く点の印・数え・断面の帯と CSV・格子と ASCII グリッド・多角形の切り出し・選ぶ点・LAS・CSV を 1 バイトまで比べる。
// JS の数の文字 (String(x)・x.toFixed(3)) も乱数の数で比べる。
import { describe, expect, test } from 'vitest';
import * as Ref from './ref/point-ops-ts';
import { cropKeep, insidePolygon, lasBytes, pointsCsv, polygonMask } from '../../src/app/formats/points/point-crop';
import { cloudToGrid, gridAsc, type GridStat } from '../../src/app/formats/points/point-grid';
import { bandCsv, extractBand } from '../../src/app/formats/points/point-profile';
import { classBits, withPts } from '../../src/app/formats/points/point-wasm';
import { openKernels } from '../../src/common/wasm/kernels';
import type { PointSet } from '../../src/app/formats/points/point-read';

const N = Number(process.env.KERNELS_FUZZ || 300);
let seed = Number(process.env.KERNELS_SEED || 9811);
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const frac = () => rnd(1 << 30) / (1 << 30);
const pick = <T>(a: T[]): T => a[rnd(a.length)];
const dec = (p: BlobPart[]) => p.map((x) => typeof x === 'string' ? x : new TextDecoder().decode(x as Uint8Array)).join('');

function cloud(nan = false): PointSet {
  const n = rnd(300);
  const pos = new Float32Array(n * 3);
  const sc = pick([1, 10, 100, 0.01]);
  for (let i = 0; i < n * 3; i++) pos[i] = pick([frac() * sc - sc / 2, rnd(8) - 4, (rnd(40) - 20) / 4, frac() * sc, nan && rnd(40) === 0 ? NaN : 0.5]);
  const has = rnd(8);
  const org: [number, number, number] = [pick([0, -12000.25, 35000.5, 1e6 + 0.123]), pick([0, -36000, 0.3]), pick([0, 30, -1.5])];
  return {
    n, total: n, pos, org, min: [0, 0, 0], max: [1, 1, 1], format: 't', notes: [],
    col: has & 1 ? Uint8Array.from({ length: n * 3 }, () => rnd(256)) : null,
    inten: has & 2 ? Float32Array.from({ length: n }, () => pick([frac(), 0, 1, 1.5, -0.2, 0.33333, nan ? NaN : 0.5])) : null,
    cls: has & 4 ? Uint8Array.from({ length: n }, () => pick([0, 1, 2, 6, 31, 32, 40, 255])) : null,
  };
}
const maskOf = (n: number, f: ((i: number) => boolean) | null) => f ? Uint8Array.from({ length: n }, (_, i) => +f(i)) : null;
function vpRand(): Float32Array {
  const v = new Float32Array(16);
  for (let i = 0; i < 16; i++) v[i] = pick([0, 1, -1, frac() * 2 - 1, frac() * 0.2]);
  v[15] = pick([1, 2, 0.5, frac() * 3]);
  return v;
}

describe('点群の画面の操作 (0.9811) と凍結した TypeScript', () => {
  test('String(x)・x.toFixed(3) の文字', () => {
    const k = openKernels();
    const text = (x: number, m: number) => { const n = k.js_num_text(x, m); return new TextDecoder().decode(new Uint8Array(k.memory.buffer, k.result_ptr() >>> 0, n)); };
    const f64 = new Float64Array(1), u32 = new Uint32Array(f64.buffer);
    const xs: number[] = [0, -0, NaN, Infinity, -Infinity, 1e21, 1e-7, 1e-6, 123456789012345680000, 0.1, 0.0625, 1.0005, 2.5e-4, -0.0004, 5e-324, 1.7976931348623157e308];
    for (let i = 0; i < 20000; i++) {
      u32[0] = rnd(2 ** 32); u32[1] = rnd(2 ** 32); xs.push(f64[0]);
      xs.push(rnd(100000) / 16 * pick([1, -1]), Math.round((frac() * 2e4 - 1e4) * 1000) / 1000, (frac() - 0.5) * 10 ** (rnd(40) - 20), rnd(1e6) / 1000 + 0.0005);
    }
    for (const x of xs) {
      expect(text(x, 0), `String(${x})`).toBe(String(x));
      expect(text(x, 1), `toFixed(${x})`).toBe(x.toFixed(3));
    }
  });

  test(`描く点・数え・断面・格子・切り出し・選ぶ点・書き出し: 乱数 ${N} 組`, () => {
    for (let r = 0; r < N; r++) {
      const nan = rnd(4) === 0;
      const ps = cloud(nan);
      const n = ps.n;
      const hid = new Set<number>(); for (let j = rnd(4); j > 0; j--) hid.add(pick([0, 1, 2, 6, 32, 40, 255]));
      const byRange = rnd(2) === 0, height = rnd(2) === 0;
      const lo = pick([-Infinity, -1, 0, 0.25, frac() * 10 - 5]), hi = lo + pick([0, 0.5, 2, 100, Infinity]);
      const keep = rnd(3) === 0 ? Uint8Array.from({ length: n }, () => pick([0, 1, 1, 2])) : null;
      const tag = `組 ${r}`;
      // 描く点の印
      const refShown = Ref.shownTest(ps, hid, byRange, lo, hi, height, keep);
      const m = (!hid.size && !byRange && !keep) ? null : withPts((q) => {
        q.k.pts_view_shown(n, q.put(ps.pos), q.put(keep), q.put(ps.cls), q.put(classBits(hid)), hid.size ? 1 : 0, hid.has(0) ? 1 : 0, byRange ? 1 : 0, lo, hi, height ? 1 : 0, ps.org[2], q.put(ps.inten));
        return q.u8();
      });
      expect(Array.from(m ?? []), tag).toEqual(Array.from(maskOf(n, refShown) ?? []));
      // 数え
      expect(withPts((q) => q.k.pts_view_count(n, q.put(keep), q.put(m))), tag).toBe(Ref.countKept(n, keep, refShown));
      // 断面の帯と CSV
      const a = [frac() * 4 - 2, frac() * 4 - 2, 0], b = rnd(10) === 0 ? a.slice() : [frac() * 4 - 2, frac() * 4 - 2, 0];
      const w = pick([0, 0.5, 1, 3, frac() * 2, -1]);
      const band = extractBand(ps.pos, n, a, b, w, m), rb = Ref.extractBand(ps.pos, n, a, b, w, refShown);
      expect(band.n, tag).toBe(rb.n);
      for (const key of ['t', 'z', 'off', 'idx'] as const) expect(Array.from(band[key]), tag + key).toEqual(Array.from(rb[key]));
      if (!Array.from(rb.t).some((t) => t !== t)) expect(dec(bandCsv(band, ps.pos, ps.org, 'm')), tag).toBe(Ref.bandCsv(rb, ps.pos, ps.org, 'm'));
      // 格子と ASCII グリッド (座標が NaN の点群は前の TypeScript が止まることがあるので、NaN の無い組だけ)
      if (!nan) {
        const stat = pick<GridStat>(['mean', 'min', 'max']), cell = pick([0.1, 0.25, 0.5, 1, 2]), swap = rnd(2) === 0, max = pick([20, 100, 5000]);
        const crs = { epsg: 0 } as never;
        const g = cloudToGrid(ps, cell, stat, m, swap, crs, max), rg = Ref.cloudToGrid(ps, cell, stat, refShown, swap, crs, max);
        expect(JSON.stringify(g && { ...g, z: Array.from(g.z, String) }), tag).toBe(JSON.stringify(rg && { ...rg, z: Array.from(rg.z, String) }));
        if (g && rg) expect(dec(gridAsc(g)), tag).toBe(Ref.gridAsc(rg).join(''));
      }
      // 多角形の切り出し
      const vp = vpRand(), W = pick([200, 640, 1]), H = pick([100, 480]);
      const poly: number[] = []; for (let j = pick([0, 2, 3, 4, 5, 8]) * 2 + (rnd(10) === 0 ? 1 : 0); j > 0; j--) poly.push(frac() * W * 1.2 - W * 0.1);
      const swap = rnd(2) === 0, inside = rnd(2) === 0;
      expect(Array.from(cropKeep(ps.pos, n, vp, swap, W, H, poly, keep, inside)), tag).toEqual(Array.from(Ref.applyCrop(ps, vp, swap, W, H, poly, keep && keep.slice(), inside)));
      expect(Array.from(polygonMask(ps.pos, n, vp, swap, W, H, poly)), tag).toEqual(Array.from(Ref.polygonMask(ps.pos, n, vp, swap, W, H, poly)));
      const x = frac() * W, y = frac() * H;
      expect(insidePolygon(x, y, poly), tag).toBe(Ref.insidePolygon(x, y, poly));
      // 選ぶ点
      const ca = pick([-1, 0, 1, 2]), cl: [number, number] = [frac() - 1, frac() * 3], size = pick([1, 3, 8]);
      const R2 = 14 * 14, hit = Math.max(1, size) / 2 + 1;
      const best = withPts((q) => q.k.pts_view_pick(n, q.put(ps.pos), ca, cl[0], cl[1], q.put(m), swap ? 1 : 0, q.f64(vp), W, H, x, y, R2, hit * hit));
      expect(best, tag).toBe(Ref.pickIndex(ps, vp, W, H, x, y, cl, ca, size, swap, refShown));
      // LAS・CSV
      const epsg = pick([0, 6677, 0, 70000]);
      expect(Buffer.from(lasBytes(ps, m, epsg)).toString('hex'), tag).toBe(Buffer.from(Ref.lasBytes(ps, refShown ?? (() => true), epsg)).toString('hex'));
      const diff = rnd(2) === 0 ? Float32Array.from({ length: n }, () => pick([frac() - 0.5, 3e38, -0.0004, 1e37, 2e37])) : null;
      expect(dec(pointsCsv(ps, m, 'm', diff)), tag).toBe(Ref.pointsCsv(ps, refShown ?? (() => true), 'm', diff, (d) => d > 1e37).join(''));
    }
  });

  test('大きな点群の CSV は 10 万行ずつ', () => {
    const n = 250_000, pos = new Float32Array(n * 3).map((_, i) => (i % 997) / 7);
    const ps: PointSet = { n, total: n, pos, org: [1, 2, 3], min: [0, 0, 0], max: [1, 1, 1], format: 't', notes: [], col: null, inten: null, cls: null };
    const p = pointsCsv(ps, null, 'm');
    expect(p.length).toBe(4);
    expect(dec(p)).toBe(Ref.pointsCsv(ps, () => true, 'm').join(''));
  });
});
