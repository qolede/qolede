// 【追加 0.11260】DWF の形 → 図形・範囲 (rust/kernels/src/w2d_emit.rs) を、0.11259 までの TypeScript (tests/unit/ref/dwf-11260-ts.ts) と、
// 乱数の形 (線・複数の線・折れ線・ベジエ・点・三角・塗り・楕円・文字・画像、白い書式・倍率の違う変換・NaN・奇数の長さ) で比べる。図形は順・属性の分け合い・座標まで同じ
import { describe, expect, test } from 'vitest';
import * as N from '../../src/cad-engine/dwf/reader';
import * as R from './ref/dwf-11260-ts';
import type { W2dShape, W2dStyle } from '../../src/cad-engine/dwf/w2d';

let seed = Number(process.env.KERNELS_SEED || 20261230);
const r = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
const ri = (n: number) => Math.floor(r() * n);
const pick = <T,>(a: T[]): T => a[ri(a.length)];
const T = Number(process.env.KERNELS_FUZZ || 600);
const num = () => pick([0, 1, -1, r() * 2000 - 1000, r() * 1e-3, 65536, -65536, r() * 70000 - 5000, NaN]);
const xy = (n: number) => Array.from({ length: n }, () => (r() < 0.02 ? NaN : r() * 2000 - 1000));
const styles: W2dStyle[] = Array.from({ length: 6 }, (_, i) => ({
  color: i === 0 ? null : i === 1 ? [255, 255, 255] : [ri(256), ri(256), ri(256)], layer: 'L' + (i % 3), weight: pick([0, 1, -2.5, 0.35, NaN]),
  pattern: pick(['', 'DWF_DOT', 'DWF_DASH']), fontH: pick([0, 0, 12, -7, NaN]), fontRot: pick([0, 30, -90, 180.5]), fontWidth: pick([1, 0.7, 0, 2]),
}));
const shape = (): W2dShape => {
  const s = pick(styles), k = ri(11);
  if (k === 0) return { k: 'line', p: xy(4), s };
  if (k === 1) return { k: 'lines', p: xy(4 * (1 + ri(4))), s };
  if (k === 2) return { k: 'poly', p: xy(ri(12)), s };
  if (k === 3) return { k: 'bez', p: xy(pick([0, 1, 2, 8, 14, 20, 21])), s };
  if (k === 4) return { k: 'mark', p: xy(ri(7)), s };
  if (k === 5) return { k: 'tri', p: xy(pick([0, 6, 8, 10, 13])), s };
  if (k === 6) return { k: 'fill', loops: Array.from({ length: ri(4) }, () => xy(pick([0, 2, 6, 9, 12]))), s };
  if (k === 7) return { k: 'ell', c: xy(2), a: Math.abs(num()), b: Math.abs(num()), start: pick([0, 100, 65536, num()]), end: pick([0, 65536, 30000, num()]), tilt: num(), s };
  if (k === 8) return { k: 'image', p: xy(4), format: 'x', cols: 1, rows: 1, map: [], data: new Uint8Array(0), s };
  return { k: 'text', p: xy(2), text: pick(['', 'abc', '日本語']), h: pick([0, 3, -2, NaN, 8]), s };
};
const MS = [[1, 0, 0, 1, 0, 0], [0.5, 0.25, -0.25, 0.5, 7, -3], [2, 0, 0, 1, 5, 5], [1, 0, 0, 3, 0, 0], [0, 1, -1, 0, 10, 20], [1e-3, 0, 0, -1e-3, 0, 0], [NaN, 0, 0, 1, 0, 0]];
const ents = (b: { entities: any[] }) => {
  const props: unknown[] = [];
  return b.entities.map((e: any) => {
    const p = e.properties();
    let k = props.indexOf(p);
    if (k < 0) { k = props.length; props.push(p); }
    return [e.constructor.name, k, p.layerName, p.color?.r, p.lineWeightMm, JSON.stringify(e, (key, v) => (key === '_props' ? undefined : Number.isNaN(v) ? 'NaN' : v))];
  });
};

describe('DWF の形 → 図形 (0.11260)', () => {
  test('乱数の形・変換で前の TypeScript と同じ図形と範囲', () => {
    const seen = new Set<string>();
    for (let t = 0; t < T; t++) {
      const shapes = Array.from({ length: 1 + ri(25) }, shape), m = pick(MS);
      const a = new N.Builder(), b = new R.Builder();
      N.shapesToEntities(shapes, m, a);
      R.shapesToEntities(shapes, m, b);
      expect(ents(a)).toEqual(ents(b));
      expect([...a.layerNames]).toEqual([...b.layerNames]);
      for (const e of a.entities) seen.add(e.constructor.name);
    }
    expect(seen.size).toBeGreaterThanOrEqual(5);
  });
  test('範囲', () => {
    for (let t = 0; t < T; t++) {
      const shapes = Array.from({ length: ri(20) }, shape);
      expect(N.shapesBounds(shapes)).toEqual(R.shapesBounds(shapes));
    }
  });
});
