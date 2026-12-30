// 【追加 0.11261】幅のある折れ線を塗りの帯にする計算 (wide-polyline.ts の expandWidePolyline) を rust/kernels の cad_geom.rs (cad_wide_pl) に
//   移した答え合わせ。凍結した前の TypeScript (tests/unit/ref/wide-polyline-ts.ts) と乱数の頂点の列で、できた図形が同じか比べる。
//   KERNELS_FUZZ で回数、KERNELS_SEED で乱数の種
import { describe, expect, test } from 'vitest';
import { expandWidePolyline } from '../../src/cad-engine/common/wide-polyline';
import { expandWidePolyline as Ref } from './ref/wide-polyline-ts';
import { CadColor, CadPolyline, CadSolid, EntityProperties } from '../../src/cad-engine/common/model';
import type { CadEntity } from '../../src/cad-engine/common/model';

const N = Number(process.env.KERNELS_FUZZ || 3000);
let seed = Number(process.env.KERNELS_SEED || 11845) >>> 0;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed >>> 8; };   // 下の桁は周期が短いので上の桁を使う
const pick = <T,>(a: readonly T[]): T => a[rnd() % a.length];
const P = EntityProperties.of('1', '0', CadColor.byIndex(1), '', 0);
const ODD = [0, -0, 1, -1, 1e-13, 1e-11, 1e300, -1e300, NaN, Infinity, -Infinity, 0.5, 2];
const W = [0, 0, 0, 1, 1, 2, 0.5, -1, NaN, 1e-12, 1 + 1e-10, Infinity, 0.3, 1 / 3, 0.7, 0.1];
const B = [0, 0, 0, 1, -1, 0.414, -0.414, 1e-11, 1e-9, 1e300, Infinity, NaN, 3];
const show = (r: CadEntity[] | null) => r === null ? 'null' : r.map(e =>
  e instanceof CadSolid ? 'S' + [e.p1, e.p2, e.p3, e.p4].map(q => q.x + ',' + q.y).join(' ')
  : e instanceof CadPolyline ? 'L' + e.vertices().map(v => v.point.x + ',' + v.point.y + ',' + v.bulge).join(' ') + (e.closed() ? 'C' : '') : '?').join('\n');

describe('幅のある折れ線の帯 (0.11261)', () => {
  test('乱数の頂点で前の TypeScript と同じ図形になる', () => {
    let diff = 0, first = '', solids = 0, mitre = 0;
    for (let i = 0; i < N; i++) {
      const n = rnd() % 7, vs: { x: number; y: number; bulge: number; sw: number; ew: number }[] = [];
      const grid = rnd() % 3 === 0, same = rnd() % 2 === 0, w0 = pick(W);
      for (let k = 0; k < n; k++) {
        const c = () => (grid ? (rnd() % 5) - 2 : rnd() % 9 === 0 ? pick(ODD) : (rnd() / 2 ** 24 - 0.5) * 100);
        const sw = same ? w0 : pick(W), ew = same ? w0 : pick(W);
        const near = k > 0 && rnd() % 6 === 0, pv = vs[k - 1], tiny = pick([1e-13, 5e-13, 2e-12, 0]);   // とても近い頂点 (区間を捨てる閾)
        vs.push({ x: near ? pv.x + tiny : c(), y: near ? pv.y : c(), bulge: rnd() % 3 === 0 ? pick(B) : 0, sw, ew });
      }
      const closed = rnd() % 2 === 0;
      const A = show(expandWidePolyline(vs, closed, P)), R0 = Ref(vs, closed, P), Bs = show(R0);
      if (R0) { solids += R0.filter(e => e instanceof CadSolid).length; if (same && closed && R0.length > 2) mitre++; }
      if (A !== Bs) { diff++; if (!first) first = `#${i} ${closed} ${JSON.stringify(vs)}\n${A}\n---\n${Bs}`; }
    }
    expect(first).toBe('');
    expect(diff).toBe(0);
    expect(solids).toBeGreaterThan(N);   // 帯を十分に作った
    expect(mitre).toBeGreaterThan(N / 50);   // 角を接ぐ場合も
  });
});
