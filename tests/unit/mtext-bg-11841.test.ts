// 【追加 0.11181】MTEXT の背景と文字の枠 (annot.ts の mtextBackground) の箱の計算を rust/kernels の cad_build.rs (種類 10) に移した答え合わせ。
//   凍結した前の TypeScript (tests/unit/ref/annot-ts.ts) と乱数の MTEXT で、作った図形 (種類・点・色・順) が同じか比べる。
//   KERNELS_FUZZ で回数、KERNELS_SEED で乱数の種
import { describe, expect, test } from 'vitest';
import { mtextBackground } from '../../src/cad-engine/common/annot';
import { mtextBackground as ref } from './ref/annot-ts';
import { CadColor, CadMtext, EntityProperties, Point2D } from '../../src/cad-engine/common/model';

const N = Number(process.env.KERNELS_FUZZ || 20000);
let seed = Number(process.env.KERNELS_SEED || 11841) >>> 0;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed >>> 8; };   // 下の桁は周期が短いので上の桁を使う
const pick = <T,>(a: readonly T[]): T => a[rnd() % a.length];
const TXT = ['abc', ' ', '\\P', '漢字', '\u3000', '\n', 'Long text here', '\\S1^2;', '{\\H2x;big}', '\ud83d\ude00', '\ud800', '\t', '\u00a0', 'x'];

function mtext(): CadMtext {
  let s = '';
  const n = rnd() % 8;
  for (let i = 0; i < n; i++) s += pick(TXT);
  const p = EntityProperties.of('1A', '0', CadColor.byIndex(3), '', 0);
  const mt = new CadMtext(new Point2D(pick([0, 10, -3.5]), pick([0, 7, 1e6])), pick([2.5, 1, 0, -1, NaN]), s, pick([0, 30, 90, -45, NaN]), pick([0, 10, 3, NaN]), pick([1, 2, 3, 4, 5, 6, 7, 8, 9, 0, 10, 2.5, NaN]), '', p);
  if (rnd() % 2) mt.spacing = pick([1, 1.5, 0, 0.25, NaN]);
  if (rnd() % 3 === 0) mt.back = true;
  if (rnd() % 3 === 0) mt.cols = { type: pick([0, 1, 2]), count: pick([0, 1, 3, NaN, -2]), width: pick([0, 8, 5]), gutter: pick([0, 1]), heights: pick([[], [4], [2, 6], [0]]), auto: rnd() % 2 === 0 };
  if (rnd() % 3 === 0) mt.colH = pick([0, 5, -1, NaN]);
  if (rnd() % 3 === 0) mt.defH = pick([0, 9, NaN]);
  return mt;
}
const ser = (v: unknown) => JSON.stringify(v, (k, x) => {
  if (typeof x === 'number') return Object.is(x, -0) ? '-0' : Number.isFinite(x) ? x : String(x);
  if (x && typeof x === 'object' && !Array.isArray(x) && k !== '') return { _c: x.constructor?.name, ...x };
  return x;
});
describe('MTEXT の背景と文字の枠 (0.11181)', () => {
  test('乱数の MTEXT で前の TypeScript と同じ', () => {
    let diff = 0, first = '';
    for (let i = 0; i < N; i++) {
      const flags = pick([0, 1, 2, 3, 16, 17, 18, 19, 4, 32]), scale = pick([1.5, 1, 2, 0, -1, NaN]), fill = pick([null, CadColor.byIndex(5)]);
      const s0 = seed;   // 同じ乱数で MTEXT を 2 つ作る (前と後に 1 つずつ)
      const m1 = mtext();
      const s1 = seed;
      seed = s0;
      const m2 = mtext();
      seed = s1;
      const p = EntityProperties.of('1A', 'L', CadColor.byIndex(2), 'DASHED', 0.25);
      let a: unknown, b: unknown;
      try { a = mtextBackground(m1, flags, scale, fill, p); } catch (e) { a = 'E:' + (e as Error).message; }
      try { b = ref(m2, flags, scale, fill, p); } catch (e) { b = 'E:' + (e as Error).message; }
      const A = ser(a), B = ser(b);
      if (A !== B) { diff++; if (!first) first = `#${i}\n${A.slice(0, 1500)}\n${B.slice(0, 1500)}`; }
    }
    expect(first).toBe('');
    expect(diff).toBe(0);
  });
});
