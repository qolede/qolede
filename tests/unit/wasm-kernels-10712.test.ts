// 【追加 0.10712】格子の索引 (rust/kernels/src/box_grid.rs の grid_build・grid_query) を、0.10711 までの TypeScript
// (tests/unit/ref/cad-grid-ts.ts の CadGrid・box-grid-ts.ts の BoxGrid) と比べる。乱した外接矩形 (null・NaN・最小 > 最大・無限・
// 大きな図形・同じ点・細長い範囲) と乱した問い合わせの矩形 (NaN・無限・範囲の外) で、返す番号と順が同じかを見る。
// 回数は KERNELS_FUZZ (既定 3000)、種は KERNELS_SEED。
import { describe, expect, test } from 'vitest';
import { CadGrid, type Box4 } from '../../src/app/formats/cad/cad-grid';
import { BoxGrid } from '../../src/cad-engine/common/box-grid';
import { CadGrid as RefCad } from './ref/cad-grid-ts';
import { BoxGrid as RefBox } from './ref/box-grid-ts';

const FUZZ = Number(process.env.KERNELS_FUZZ || 3000);
let seed = Number(process.env.KERNELS_SEED || 10712) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: T[]): T => a[rnd(a.length)]!;
const ODD = [NaN, Infinity, -Infinity, 0, -0, 1e300, -1e300, 5e-324];
function num(scale: number): number { return rnd(30) ? (rnd(2000) - 1000) * scale / 1000 + (rnd(2) ? 0.5 : 0) : pick(ODD); }
function box(scale: number): Box4 | null {
  if (!rnd(15)) return null;
  const x = num(scale), y = num(scale), w = rnd(10) ? rnd(100) * scale / 1000 : rnd(3) ? scale * 2 : -rnd(10), h = rnd(10) ? rnd(100) * scale / 1000 : rnd(3) ? scale * 3 : -rnd(10);
  return { minX: x, minY: y, maxX: rnd(40) ? x + w : num(scale), maxY: rnd(40) ? y + h : num(scale) };
}
function rect(scale: number): Box4 {
  const x = num(scale), y = num(scale);
  return { minX: x, minY: y, maxX: rnd(20) ? x + rnd(500) * scale / 1000 : num(scale), maxY: rnd(20) ? y + rnd(500) * scale / 1000 : num(scale) };
}
const scales = () => pick([1, 1000, 1e-6, 1e9]);
const sizes = () => pick([0, 1, 2, 7, 50, 300, 3000, 20000]);

describe('0.10712 格子の索引 (Rust と前の TypeScript)', () => {
  test('CadGrid', () => {
    for (let t = 0; t < FUZZ / 10; t++) {
      const s = scales(), boxes = Array.from({ length: sizes() }, () => box(s));
      const a = new CadGrid(boxes), b = new RefCad(boxes);
      for (let q = 0; q < 20; q++) {
        const r = rect(s);
        expect(Array.from(a.query(r)), JSON.stringify(r)).toEqual(Array.from(b.query(r)));
      }
    }
  });
  test('BoxGrid (順と途中で止める所)', () => {
    for (let t = 0; t < FUZZ / 10; t++) {
      const s = scales(), n = sizes(), bb = new Float64Array(n * 4);
      for (let i = 0; i < n; i++) { const b = box(s) ?? { minX: NaN, minY: NaN, maxX: NaN, maxY: NaN }; bb.set([b.minX, b.minY, b.maxX, b.maxY], i * 4); }
      const per = pick([8, 1, 3]), side = pick([2048, 4, 1]), big = pick([64, 1, 4]);
      const a = new BoxGrid(bb, n, per, side, big), b = new RefBox(bb, n, per, side, big);
      for (let q = 0; q < 20; q++) {
        const r = rect(s), stop = rnd(3) ? -1 : rnd(20);
        const got: number[] = [], want: number[] = [];
        a.query(r.minX, r.minY, r.maxX, r.maxY, i => { got.push(i); return got.length !== stop; });
        b.query(r.minX, r.minY, r.maxX, r.maxY, i => { want.push(i); return want.length !== stop; });
        expect(got, JSON.stringify(r)).toEqual(want);
      }
    }
  });
});
