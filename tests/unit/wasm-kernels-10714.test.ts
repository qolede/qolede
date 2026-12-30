// 【追加 0.10714】図面で測るときの線の形の計算 (rust/kernels/src/cad_pick.rs) を、0.10713 までの TypeScript (tests/unit/ref/cad-pick-ts.ts) と比べる。
// 乱した線分・円弧 (重なる・接する・同じ円・長さ 0・半径の大きな円・全周・逆回り・NaN と無限)、押すだけの印、カーソルの位置と半径で、
// 近い形の番号と順・いちばん近い交点・押して当たる図形・交点の関数・角の範囲・点と線分の離れ・折れ線の長さと面積が同じかを見る。
// 回数は KERNELS_FUZZ (既定 3000)、種は KERNELS_SEED。
import { describe, expect, test } from 'vitest';
import * as N from '../../src/cad-engine/common/pick';
import * as R from './ref/cad-pick-ts';
import type { CadEntity, CadPolyline } from '../../src/cad-engine/common/model';

const FUZZ = Number(process.env.KERNELS_FUZZ || 3000);
let seed = Number(process.env.KERNELS_SEED || 10714) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: readonly T[]): T => a[rnd(a.length)]!;
const ODD = [NaN, Infinity, -Infinity, 1e300, 0, -0];
const v = (s = 100) => (rnd(60) ? (rnd(2001) - 1000) * s / 1000 : pick(ODD));
const ang = () => pick([0, Math.PI / 2, Math.PI, -Math.PI, 2 * Math.PI, -2 * Math.PI, 7, 1e-13, (rnd(2001) - 1000) / 100]);
type Item = ['s' | 'a', number[], number];

function items(): Item[] {
  const out: Item[] = [], n = pick([0, 1, 2, 5, 20, 80, 400]);
  const pts = [[0, 0], [10, 0], [10, 10], [0, 10], [5, 5]];
  for (let i = 0; i < n; i++) {
    const fl = rnd(6) ? 0 : pick([1, 2]);
    if (rnd(2)) {
      const p = rnd(3) ? [v(), v(), v(), v()] : [...pick(pts), ...pick(pts)];
      out.push(['s', p, fl]);
    } else out.push(['a', [rnd(3) ? v() : 5, rnd(3) ? v() : 5, rnd(4) ? Math.abs(v(50)) : pick([5, 0, 1e-300]), ang(), ang()], fl]);
  }
  return out;
}
const ENT = Array.from({ length: 50 }, (_, i) => ({ id: i }) as unknown as CadEntity);
function sets(it: Item[]) {
  const a = new N.PieceSet(1e6), b = new R.PieceSet(1e6);
  it.forEach(([k, p, fl], i) => {
    const e = ENT[i % ENT.length]!, f = 1 + (i % 3);
    if (k === 's') { a.seg(e, p[0]!, p[1]!, p[2]!, p[3]!, f, fl); b.seg(e, p[0]!, p[1]!, p[2]!, p[3]!, f, fl); }
    else { a.arc(e, p[0]!, p[1]!, p[2]!, p[3]!, p[4]!, f, fl); b.arc(e, p[0]!, p[1]!, p[2]!, p[3]!, p[4]!, f, fl); }
  });
  return { a, b, ga: N.pieceGrid(a), gb: R.pieceGrid(b) };
}

describe('0.10714 図面で測るときの線の形 (Rust と前の TypeScript)', () => {
  test('近い形・交点・押して当たる図形', () => {
    for (let t = 0; t < FUZZ / 10; t++) {
      const { a, b, ga, gb } = sets(items());
      for (let q = 0; q < 15; q++) {
        const x = rnd(4) ? v(20) : 5, y = rnd(4) ? v(20) : 5, r = pick([0.5, 3, 30, 200, 0, Infinity, NaN]), m = pick([48, 1, 3]);
        const tag = JSON.stringify([x, y, r, m]);
        expect(N.piecesNear(a, ga, x, y, r, m), tag).toEqual(R.piecesNear(b, gb, x, y, r, m));
        expect(N.nearestIntersection(a, ga, x, y, r, m), tag).toEqual(R.nearestIntersection(b, gb, x, y, r, m));
        const pa = N.pickEntity(a, ga, x, y, r), pb = R.pickEntity(b, gb, x, y, r);
        expect(pa ? [pa.e, pa.idx] : null, tag).toEqual(pb ? [pb.e, pb.idx] : null);
      }
    }
  });
  test('交点の関数・角の範囲・点と線分の離れ', () => {
    for (let t = 0; t < FUZZ; t++) {
      const s1 = [v(), v(), v(), v()], s2 = rnd(4) ? [v(), v(), v(), v()] : [s1[2]!, s1[3]!, s1[0]!, s1[1]!];
      const c1 = [v(), v(), Math.abs(v()), ang(), ang()], c2 = rnd(4) ? [v(), v(), Math.abs(v()), ang(), ang()] : [c1[0]!, c1[1]! + 1, c1[2]!, ang(), ang()];
      const o1: number[] = [], o2: number[] = [];
      N.segSeg(...(s1.concat(s2) as [number, number, number, number, number, number, number, number]), o1); R.segSeg(...(s1.concat(s2) as [number, number, number, number, number, number, number, number]), o2);
      N.segArc(...(s1.concat(c1) as [number, number, number, number, number, number, number, number, number]), o1); R.segArc(...(s1.concat(c1) as [number, number, number, number, number, number, number, number, number]), o2);
      N.arcArc(...(c1.concat(c2) as [number, number, number, number, number, number, number, number, number, number]), o1); R.arcArc(...(c1.concat(c2) as [number, number, number, number, number, number, number, number, number, number]), o2);
      expect(o1).toEqual(o2);
      const a = ang(), a0 = ang(), sw = ang(), e = pick([1e-9, 0, 0.1]);
      expect(N.inSweep(a, a0, sw, e)).toBe(R.inSweep(a, a0, sw, e));
    }
  });
  test('点と線分の離れ', () => {
    for (let t = 0; t < FUZZ; t++) {
      const p = [v(), v(), v(), v(), v(), v()] as [number, number, number, number, number, number];
      expect(N.segDist(...p)).toBe(R.segDist(...p));
    }
  });
  test('折れ線の長さと面積', () => {
    for (let t = 0; t < FUZZ; t++) {
      const n = pick([0, 1, 2, 3, 5, 12]);
      const vs = Array.from({ length: n }, () => ({ point: { x: v(), y: v() }, bulge: rnd(3) ? 0 : pick([1, -1, 0.5, 1e-11, NaN, 3, undefined as unknown as number]) }));
      const e = { vertices: () => vs, closed: () => rnd(2) === 1 } as unknown as CadPolyline;
      const c = rnd(2) === 1;
      (e as unknown as { closed: () => boolean }).closed = () => c;
      expect(N.polylineMeasure(e)).toEqual(R.polylineMeasure(e));
    }
  });
});
