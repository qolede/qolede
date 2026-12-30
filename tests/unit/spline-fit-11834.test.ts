// 【追加 0.11111】通過点のスプライン (SplineEvaluator.fromFitPoints) を rust/kernels の cad_spline.rs に移した答え合わせ。
//   凍結した前の TypeScript (tests/unit/ref/spline-fit-ts.ts) と乱数の入力で、ノット・制御点と点の物の分け合いが同じか比べる。
//   KERNELS_FUZZ で回数、KERNELS_SEED で乱数の種
import { describe, expect, test } from 'vitest';
import { SplineEvaluator } from '../../src/cad-engine/common/transform';
import { fromFitPointsRef } from './ref/spline-fit-ts';
import { Point2D } from '../../src/cad-engine/common/model';

const N = Number(process.env.KERNELS_FUZZ || 3000);
let seed = Number(process.env.KERNELS_SEED || 11834) >>> 0;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed >>> 8; };   // 【変更 0.11181】下の桁は周期が短いので上の桁を使う
const pick = <T,>(a: readonly T[]): T => a[rnd() % a.length];
const SPECIAL = [0, -0, 1, -1, 0.5, 2, NaN, Infinity, -Infinity, 1e300, 1e-300, 1e-9];
const num = () => { const r = rnd() % 12; return r < 1 ? pick(SPECIAL) : r < 6 ? (rnd() % 41 - 20) / 4 : (rnd() / 2 ** 24 - 0.5) * 10 ** (rnd() % 8 - 3); };

function ser(v: unknown, seen: Map<object, string>): unknown {
  if (typeof v === 'number') return Object.is(v, -0) ? '-0' : Number.isNaN(v) ? 'NaN' : v === Infinity ? 'Inf' : v === -Infinity ? '-Inf' : v;
  if (v === null || typeof v !== 'object') return v;
  const s = seen.get(v);
  if (s !== undefined) return '[seen ' + s + ']';
  seen.set(v, String(seen.size));
  if (Array.isArray(v)) return v.map(x => ser(x, seen));
  const o: Record<string, unknown> = { $: v.constructor?.name };
  for (const k of Object.keys(v).sort()) { const x = (v as Record<string, unknown>)[k]; if (typeof x !== 'function') o[k] = ser(x, seen); }
  return o;
}
/** 入力の点も並べて、答えの制御点が入力の物そのものか (どれか) まで比べる */
const pack = (fit: unknown[], r: unknown) => { const seen = new Map<object, string>(); return [ser(fit, seen), ser(r, seen)]; };

describe('通過点のスプライン (cad_spline.rs) と前の TypeScript', () => {
  test(`乱数の入力 ${N} 組`, () => {
    let made = 0;
    for (let t = 0; t < N; t++) {
      const s0 = seed;
      const run = (f: typeof fromFitPointsRef) => {
        seed = s0;
        const n = rnd() % 9, fit: Point2D[] = [];
        for (let i = 0; i < n; i++) {
          const r = rnd() % 10;
          if (r === 0 && i) fit.push(fit[i - 1]);                                       // 同じ物が続く
          else if (r === 1 && i && fit[i - 1]) fit.push(new Point2D(fit[i - 1].x, fit[i - 1].y));    // 同じ位置が続く
          else if (r === 2 && i > 1) fit.push(fit[0]);                                  // 頭に戻る
          else if (r === 3) fit.push(null as unknown as Point2D);
          else fit.push(new Point2D(num(), num()));
        }
        const tan = () => { const r = rnd() % 4; return r === 0 ? null : r === 1 ? new Point2D(0, 0) : new Point2D(num(), num()); };
        const t0 = tan(), t1 = tan(), closed = !!(rnd() & 1);
        const o = rnd() % 4;
        const opt = o === 0 ? undefined : {
          z: rnd() % 3 ? Array.from({ length: rnd() % 3 ? n : rnd() % 9 }, () => (rnd() % 3 ? 0 : num())) : undefined,
          t0z: rnd() & 1 ? num() : undefined, t1z: rnd() & 1 ? num() : undefined,
          param: pick([undefined, 0, 1, 2, 3, NaN, 1.5]),
        };
        const r = f(fit, t0, t1, closed, opt);
        return { r: pack(fit, r), ok: !!r };
      };
      const a = run(fromFitPointsRef), b = run((...x) => SplineEvaluator.fromFitPoints(...x));
      if (a.ok) made++;
      expect(b.r, `組 ${t} (種 ${s0})`).toEqual(a.r);
    }
    expect(made).toBeGreaterThan(N / 4);
  });
  test('多い通過点 (2,000 点) も同じ', () => {
    const fit = Array.from({ length: 2000 }, (_, i) => new Point2D(i * 0.37 + Math.sin(i) * 3, Math.cos(i * 0.1) * 50));
    const z = fit.map((_, i) => i % 7);
    expect(pack(fit, SplineEvaluator.fromFitPoints(fit, null, new Point2D(1, 1), false, { z, param: 1 })))
      .toEqual(pack(fit, fromFitPointsRef(fit, null, new Point2D(1, 1), false, { z, param: 1 })));
  });
});
