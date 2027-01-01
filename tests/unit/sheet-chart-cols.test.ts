// @vitest-environment happy-dom
// グラフを置くためだけに広げた列は、最初に作る行の数を減らさない
import { expect, test } from 'vitest';
import { SheetView } from '../../src/office-core/common/sheet-view';

test('最初の塊の行数は、元の表の列の数で決める', () => {
  const o = { countCols: 31, vc: Array(41).fill(0), vr: Array.from({ length: 188 }, (_, i) => i + 1), next: 0, thumbPx: 0, rules: [], tbody: document.createElement('tbody'), _row: () => document.createElement('tr') };
  (SheetView.prototype as unknown as { _renderChunk(this: object, first: boolean): void })._renderChunk.call(o, true);
  expect(o.tbody.children.length).toBe(188);
});
