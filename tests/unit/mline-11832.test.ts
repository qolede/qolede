// 【追加 0.11055】多重線の組み立て (buildMline) を rust/kernels の cad_mline.rs に移した答え合わせ。凍結した前の TypeScript
//   (tests/unit/ref/mline-ts.ts) と、乱数の頂点・線の値・スタイル (オフセットの NaN・要素の数の食い違い・端の閉じの印) で、
//   図形の並びと、点・属性の物の分け合いが同じか比べる。KERNELS_FUZZ で回数、KERNELS_SEED で乱数の種
import { describe, expect, test } from 'vitest';
import { buildMline } from '../../src/cad-engine/common/mline';
import { buildMline as refBuild } from './ref/mline-ts';
import { CadColor, EntityProperties, Point2D } from '../../src/cad-engine/common/model';

const N = Number(process.env.KERNELS_FUZZ || 3000);
let seed = Number(process.env.KERNELS_SEED || 11832) >>> 0;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed >>> 8; };   // 【変更 0.11181】下の桁は周期が短いので上の桁を使う
const pick = <T,>(a: readonly T[]): T => a[rnd() % a.length];
const SPECIAL = [0, -0, 1, -1, 0.5, 1e-13, 2, NaN, Infinity, -Infinity, 10];
const num = () => { const r = rnd() % 10; return r < 2 ? pick(SPECIAL) : r < 7 ? (rnd() % 81 - 40) / 4 : (rnd() / 2 ** 24 - 0.5) * 10 ** (rnd() % 6 - 2); };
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

describe('多重線の組み立て (cad_mline.rs) と前の TypeScript', () => {
  test(`乱数の多重線 ${N} 本`, () => {
    let made = 0;
    for (let t = 0; t < N; t++) {
      const nEl = pick([1, 2, 3, 4, 5, 7, 64, 70, 0, 2.5, NaN, -1]);
      const ne = Math.max(0, Math.min(64, nEl)) || 0;
      const nv = pick([0, 1, 2, 3, 4, 6]);
      const verts = Array.from({ length: nv }, () => ({
        pos: P(), dir: rnd() % 6 ? P() : new Point2D(0, 0), miter: P(),
        params: Array.from({ length: rnd() % 5 ? Math.ceil(ne) : rnd() % 4 }, () => {
          const r = rnd() % 6;
          return r < 3 ? [num()] : r === 3 ? [] : Array.from({ length: 1 + rnd() % 6 }, () => num());
        }),
      }));
      const elCount = rnd() % 4 ? ne : pick([1, 3, 64]);
      const style = rnd() % 6 ? {
        name: 'S', flags: rnd() % 2048 + (rnd() % 9 ? 0 : 0.5), fill: rnd() & 1 ? CadColor.byIndex(4) : null, fillByBlock: !!(rnd() % 4 === 0),
        elements: Array.from({ length: Number.isInteger(elCount) ? elCount : 0 }, () => ({
          offset: rnd() % 7 ? (rnd() % 9) - 4 : pick([NaN, Infinity, -Infinity]), color: rnd() & 1 ? CadColor.byIndex(1 + rnd() % 7) : null,
          byBlock: !!(rnd() % 3 === 0), ltype: pick(['BYLAYER', 'ByBlock', 'DASHED', '']),
        })),
      } : null;
      const flags71 = rnd() % 16;
      const run = (f: typeof buildMline) => {
        const p = EntityProperties.of('H', 'L', CadColor.byIndex(3), 'CONT', 0.25);
        if (rnd() & 1) p.ltScale = 2;
        return JSON.stringify(ser(f(verts, nEl, flags71, style as any, p), new Map()));
      };
      const s0 = seed;
      const a = run(refBuild as unknown as typeof buildMline);
      seed = s0;
      const b = run(buildMline);
      if (a.length > 100) made++;
      expect(b, `組 ${t}`).toBe(a);
    }
    expect(made).toBeGreaterThan(N / 3);
  }, 600_000);
});
