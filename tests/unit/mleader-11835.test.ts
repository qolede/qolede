// 【追加 0.11112】マルチ引出線の組み立て (buildMLeader) を rust/kernels の cad_build.rs (種類 9) に移した答え合わせ。
//   凍結した前の TypeScript (tests/unit/ref/annot-ts.ts) と乱数の入力で、図形の並びと点・性質の物の分け合いが同じか比べる。
//   KERNELS_FUZZ で回数、KERNELS_SEED で乱数の種
import { describe, expect, test } from 'vitest';
import * as Now from '../../src/cad-engine/common/annot';
import * as Ref from './ref/annot-ts';
import { CadColor, EntityProperties, Point2D } from '../../src/cad-engine/common/model';

const N = Number(process.env.KERNELS_FUZZ || 3000);
let seed = Number(process.env.KERNELS_SEED || 11835) >>> 0;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed >>> 8; };   // 【変更 0.11181】下の桁は周期が短いので上の桁を使う
const pick = <T,>(a: readonly T[]): T => a[rnd() % a.length];
const SPECIAL = [0, -0, 1, -1, 0.5, 2, 9, 10, NaN, Infinity, -Infinity, 1e300, 1e-9];
const num = () => { const r = rnd() % 10; return r < 2 ? pick(SPECIAL) : r < 7 ? (rnd() % 41 - 20) / 4 : (rnd() / 2 ** 24 - 0.5) * 10 ** (rnd() % 6 - 2); };
const P = () => new Point2D(num(), num());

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
const COLORS = [null, undefined, CadColor.byIndex(1), new CadColor(CadColor.RGB, 1, 2, 3)];

describe('マルチ引出線の組み立て (cad_build.rs の種類 9) と前の TypeScript', () => {
  test(`乱数の入力 ${N} 組`, () => {
    let made = 0;
    for (let t = 0; t < N; t++) {
      const s0 = seed;
      const run = (M: typeof Now) => {
        seed = s0;
        const props = EntityProperties.of('H', 'L', CadColor.byIndex(2), 'CONT', 0.25);
        const all: Point2D[] = [];
        const leaders = Array.from({ length: rnd() % 4 }, () => {
          const pts: Point2D[] = [];
          for (let i = rnd() % 6; i > 0; i--) {
            const r = rnd() % 8;
            const q = r === 0 && pts.length ? pts[pts.length - 1] : r === 1 && pts[0] ? new Point2D(pts[0].x, pts[0].y) : r === 2 ? null as unknown as Point2D : P();
            pts.push(q); if (q) all.push(q);
          }
          return { pts: rnd() % 9 ? pts : undefined as unknown as Point2D[], arrow: !!(rnd() % 3) };
        });
        const ins = P(), bins = P();
        all.push(ins, bins);
        const m: Now.MLeaderSpec = {
          leaders: rnd() % 15 ? leaders : undefined as unknown as Now.MLeaderSpec['leaders'],
          arrowSize: pick([1, 2.5, 0, -1, NaN, num()]),
          arrowBlock: pick([null, undefined, '', '_None', '_NONE', 'ARROW', '_ArchTick']),
          spline: !!(rnd() & 1),
          lineColor: pick(COLORS),
          text: rnd() % 4 ? { ins, height: num(), content: pick(['', 'abc', '\\P x']), width: num(), attachment: pick([0, 1, 5, 9, 10, 2.5, NaN, num()]), rotation: num(), color: pick(COLORS) } : pick([null, undefined]),
          block: rnd() % 3 ? { name: pick(['', 'BLK']), ins: bins, sx: num(), sy: num(), rot: num() } : pick([null, undefined]),
          color: pick(COLORS),
        };
        let out: unknown;
        try { out = M.buildMLeader(m, props); } catch (e) { out = 'E:' + (e as Error).message; }
        const seen = new Map<object, string>();
        all.forEach((q, i) => { if (!seen.has(q)) seen.set(q, 'in' + i); });
        seen.set(props, 'props');
        return JSON.stringify(ser(out, seen));
      };
      const a = run(Ref as unknown as typeof Now);
      const b = run(Now);
      if (a.includes('CadSpline')) made++;
      expect(b, `組 ${t} (種 ${s0})`).toBe(a);
    }
    expect(made).toBeGreaterThan(N / 20);
  }, 600_000);
});
