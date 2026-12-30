// 【追加 0.11113】ビューポートの切り抜きの形を点の列にする所 (DocumentPostProcessor.viewportClips) を rust/kernels の cad_geom.rs の
//   cad_vp_clip に移した答え合わせ。凍結した前の TypeScript (tests/unit/ref/post-process-ts.ts) と乱数の図形で、切り抜きの点と点の物が同じか比べる。
//   KERNELS_FUZZ で回数、KERNELS_SEED で乱数の種
import { describe, expect, test } from 'vitest';
import { DocumentPostProcessor as Now } from '../../src/cad-engine/common/post-process';
import { DocumentPostProcessor as Ref } from './ref/post-process-ts';
import { CadCircle, CadColor, CadEllipse, CadLine, CadPolyline, CadSpline, CadViewport, EntityProperties, Point2D } from '../../src/cad-engine/common/model';
import type { CadEntity } from '../../src/cad-engine/common/model';

const N = Number(process.env.KERNELS_FUZZ || 2000);
let seed = Number(process.env.KERNELS_SEED || 11836) >>> 0;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed >>> 8; };   // 【変更 0.11181】下の桁は周期が短いので上の桁を使う
const pick = <T,>(a: readonly T[]): T => a[rnd() % a.length];
const SPECIAL = [0, -0, 1, -1, 0.5, 2, NaN, Infinity, -Infinity, 1e300];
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

describe('ビューポートの切り抜きの形 (cad_vp_clip) と前の TypeScript', () => {
  test(`乱数の図形 ${N} 組`, () => {
    let made = 0;
    for (let t = 0; t < N; t++) {
      const s0 = seed;
      const run = (M: typeof Now) => {
        seed = s0;
        const ents: CadEntity[] = [];
        const nE = 1 + rnd() % 4;
        for (let i = 0; i < nE; i++) {
          const pr = EntityProperties.of(pick(['1A', '1a', '2B', '', '3C']), 'L', CadColor.byIndex(2), 'CONT', 0.25);
          const first = P();
          const pts = () => { const a: Point2D[] = []; for (let j = rnd() % 7; j > 0; j--) a.push(rnd() % 6 === 0 ? first : rnd() % 7 === 0 ? new Point2D(first.x, first.y) : P()); return a; };
          switch (rnd() % 5) {
            case 0: ents.push(new CadCircle(P(), num(), pr)); break;
            case 1: ents.push(new CadEllipse(P(), P(), num(), num(), num(), pr)); break;
            case 2: { const ps = pts(); if (rnd() & 1) ps.push(ps[0] ?? first); ents.push(new CadPolyline(ps.map(q => new CadPolyline.Vertex(q, rnd() % 3 ? 0 : num())), !!(rnd() & 1), pr)); break; }
            case 3: ents.push(new CadSpline(3, 0, [0, 0, 0, 0, 1, 1, 1, 1], pts(), rnd() & 1 ? pts() : [], pr)); break;
            default: ents.push(new CadLine(P(), P(), pr));
          }
        }
        const vps = Array.from({ length: 1 + rnd() % 3 }, (_, i) => { const v = new CadViewport(i + 1, P(), 10, 10, P(), 5); if (rnd() % 4) v.clipHandle = pick(['1A', '2B', '3C', '9Z']); return v; });
        let out: unknown;
        try { M.viewportClips(vps, ents); out = vps.map(v => v.clip ?? null); } catch (e) { out = 'E:' + (e as Error).message; }
        const seen = new Map<object, string>();
        ents.forEach((e, i) => { if (e instanceof CadSpline) { e.controlPoints().forEach((q, j) => seen.has(q) || seen.set(q, `c${i}.${j}`)); (e.fitPoints?.() ?? []).forEach((q, j) => seen.has(q) || seen.set(q, `f${i}.${j}`)); } });
        return JSON.stringify(ser(out, seen));
      };
      const a = run(Ref as unknown as typeof Now), b = run(Now);
      if (a.includes('Point2D')) made++;
      expect(b, `組 ${t} (種 ${s0})`).toBe(a);
    }
    expect(made).toBeGreaterThan(N / 10);
  }, 600_000);
});
