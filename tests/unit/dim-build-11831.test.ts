// 【追加 0.11054】寸法のブロックの無い寸法の組み立て (buildDimension) を rust/kernels の cad_dim.rs に移した答え合わせ。
//   前の TypeScript (凍結した tests/unit/ref/dxf-ts/dim-build.ts) と、乱数の寸法・寸法スタイルの値で、組み立てた図形の並びが同じか比べる。
//   KERNELS_FUZZ で回数、KERNELS_SEED で乱数の種を変えられる
import { describe, expect, test } from 'vitest';
import { buildDimension } from '../../src/cad-engine/common/dim-build';
import { buildDimension as refBuild } from './ref/dxf-ts/dim-build';
import { CadColor, EntityProperties, Point2D } from '../../src/cad-engine/common/model';

const N = Number(process.env.KERNELS_FUZZ || 4000);
let seed = Number(process.env.KERNELS_SEED || 11831) >>> 0;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed >>> 8; };   // 【変更 0.11181】下の桁は周期が短いので上の桁を使う
const pick = <T,>(a: readonly T[]): T => a[rnd() % a.length];
const SPECIAL = [0, -0, 1, -1, 2.5, 0.5, 0.125, 1e-9, 90, 180, 45, 1e6, 1e21, 1e-7, NaN, Infinity, -Infinity, 12.345, 0.0005, 99.995];
const num = () => { const r = rnd() % 10; return r < 3 ? pick(SPECIAL) : r < 7 ? (rnd() % 801 - 400) / 8 : (rnd() / 2 ** 24 - 0.5) * 10 ** (rnd() % 9 - 3); };
const P = () => new Point2D(num(), num());
const opt = <T,>(f: () => T): T | undefined => (rnd() % 3 ? f() : undefined);
const NAMES = [null, undefined, '', 'OPEN', '_open30', 'OPEN90', 'ArchTick', 'oblique', 'INTEGRAL', 'NONE', 'DOT', 'dotsmall', 'DOTBLANK', 'ORIGIN', 'ORIGIN2',
  'SMALL', 'CLOSED', '_ClosedBlank', 'CLOSEDFILLED', 'MYARROW', 'closedf\u0131lled', '\ufb01x', 'ARCHT\u0131CK', '\u017fmall', '_', 'BLK', '\u0143LOSED', '_\u0143LOSEDBLANK'];
const TEXTS = ['', ' ', '<>', 'A<>B<>', '\\A1;x{y}%%c全角ｱ', '\ud800z', '\\P;', '%%%dx', '\\fArial|b1;<>mm', 'abc', '<<>>', '\u2e80\u2e7f<>', '\uff61\uff9f\uffa0', '\ud83d\ude00'];
const BLOCKS = new Set(['MYARROW', 'BLK', 'OPEN', 'closedf\u0131lled', '\ufb01x', 'CLOSED', 'ARCHT\u0131CK', '\u0143LOSED', '_\u0143LOSEDBLANK']);

// 同じ物を 2 度指すのも区別する (前の TypeScript は同じ Point2D を幾つもの図形に渡した。入力の点は名前で)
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
const serOut = (g: Record<string, unknown>, out: unknown) => {
  const seen = new Map<object, string>();
  for (const k of ['p10', 'p11', 'p13', 'p14', 'p15', 'p16']) if (g[k] && !seen.has(g[k] as object)) seen.set(g[k] as object, k);
  return JSON.stringify(ser(out, seen));
};

describe('寸法の組み立て (cad_dim.rs) と前の TypeScript', () => {
  test(`乱数の寸法 ${N} 個`, () => {
    let made = 0;
    for (let i = 0; i < N; i++) {
      const g = {
        type: pick([0, 1, 2, 3, 4, 5, 6, 70, 32 + 6, 64 + 6, 129, num()]),
        p10: P(), p11: rnd() & 1 ? P() : null, p13: rnd() % 5 ? P() : null, p14: rnd() % 5 ? P() : null, p15: rnd() % 5 ? P() : null, p16: rnd() & 1 ? P() : null,
        rot50: num(), rot53: pick([0, num(), NaN]), meas: pick([NaN, num(), 1.5, 0]), text: pick(TEXTS),
      };
      const vars = {
        txt: num(), scale: pick([1, 0, -1, 100, num()]), gap: num(), asz: pick([2.5, 0, -1, num()]), ldrBlk: null,
        exo: opt(num), exe: opt(num), dle: opt(num), tsz: pick([undefined, 0, 1, num()]), lfac: opt(() => pick([1, -2, 0, 0.001, num()])),
        rnd: opt(() => pick([0, 0.5, 0.25, 1e-300, 5, num()])), dec: opt(() => pick([0, 1, 2, 3, 4, 8, 2.5, -1, 9, NaN])), adec: opt(() => pick([0, 1, 2, 3.7, 9])),
        zin: opt(() => rnd() % 16 + (rnd() & 1 ? 0 : 0.5)), azin: opt(() => rnd() % 4), dsep: opt(() => pick([44, 46, 0, 0xd800, 32.5, 46.5, 0x3001, 65580])),
        post: opt(() => pick(['', 'mm', '<>m', '[<>]<>', '\ud800'])), sah: opt(() => rnd() & 1), blk: pick(NAMES), blk1: pick(NAMES), blk2: pick(NAMES),
        clrd: opt(() => pick([0, 1, 256, 7])), clre: opt(() => pick([3, 0])), clrt: opt(() => pick([5, 300])),
        se1: opt(() => rnd() & 1), se2: opt(() => rnd() & 1), sd1: opt(() => pick([0, 1, NaN])), sd2: opt(() => rnd() & 1), tad: opt(() => rnd() & 1),
      } as any;
      const props = EntityProperties.of('H1', 'DIM', CadColor.byIndex(2), 'CONTINUOUS', 0.25);
      if (rnd() & 1) props.alpha = 0.5;
      const has = (n: string) => BLOCKS.has(n);
      const a = serOut(g, refBuild(g as any, vars, props, has));
      const b = serOut(g, buildDimension(g as any, vars, props, has));
      if (a.length > 50) made++;
      expect(b, `組 ${i}`).toBe(a);
    }
    expect(made).toBeGreaterThan(N / 3);
  }, 600_000);
});
