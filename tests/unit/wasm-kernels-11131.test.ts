// 【追加 0.11131】表のセルの条件付き書式の当たりを rust/kernels/src/docx.rs の docx_tbl_conds にした。
// 0.11101 の TypeScript (tests/unit/ref/docx-conds-ts.ts に凍結) と、乱数の行・列・結合・縞の大きさ (0・負・小数・NaN も) で比べる
import { describe, expect, test } from 'vitest';
import { tblConds } from '../../src/office-core/ooxml/docx';
import { refConds } from './ref/docx-conds-ts';

let seed = 12345;
const r = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
const ri = (n: number) => Math.floor(r() * n);
const N = Number(process.env.KERNELS_FUZZ || 3000);
describe('表のセルの条件付き書式の当たりを rust/kernels に (0.11131)', () => {
  test('乱数で 0.11101 の TypeScript と同じ', () => {
    for (let i = 0; i < N; i++) {
      const nRows = ri(8) + 1, gEnd = ri(8) + 1;
      const cells: number[][] = [];
      for (let k = ri(12); k > 0; k--) { const row = ri(nRows); cells.push([row, ri(gEnd + 1), 1 + ri(3), 1 + ri(Math.max(1, nRows - row))]); }
      const look = { firstRow: r() < 0.5, lastRow: r() < 0.5, firstCol: r() < 0.5, lastCol: r() < 0.5, noH: r() < 0.3, noV: r() < 0.3 };
      const band = () => [1, 2, 3, 0, -1, 1.5, NaN, 100][ri(8)];
      const rb = band(), cb = band();
      const a = refConds(cells, look, rb, cb, gEnd, nRows);
      const b = Array.from(tblConds(new Float64Array(cells.flat()), look, rb, cb, gEnd, nRows));
      expect(b, JSON.stringify({ cells, look, rb, cb, gEnd, nRows })).toEqual(a);
    }
  }, 120000);
});
