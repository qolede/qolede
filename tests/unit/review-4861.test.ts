// @vitest-environment happy-dom
// 【追加 0.4861】仮想化した表で一度に作るセルの数 (SHEET_WINDOW_CELLS) を 30000 から 6000 にした (83 回目のコード全体レビュー、速さ 1/2)。
// 30 万行の CSV で、つまみを動かすたびに作り直す行が 5,000 行 (3 万セル) あり、1 回 1.1〜1.3 秒止まっていた。
// 作る行が減っても、見ている所の行と上下の余白 (見える高さの半分ずつ) は必ず作ることを確かめる
import { describe, expect, test } from 'vitest';
import { SHEET_WINDOW_CELLS } from '../../src/common/limits';
import { SheetView } from '../../src/office-core/common/sheet-view';
import { defaultXf } from '../../src/office-core/ooxml/xlsx';

const wb: any = { format: 'csv', date1904: false, sheets: [], active: 0, xfs: [defaultXf()], defaultFont: { name: 'x', sz: 11 } };
function sheet(rows: number, cols: number) {
  const m = new Map();
  for (let r = 1; r <= rows; r++) {
    const cells = new Map();
    for (let c = 1; c <= cols; c++) cells.set(c, { v: String(r * 100 + c), t: 's', s: 0 });
    m.set(r, { cells, ht: null, hidden: false, s: null });
  }
  return { rows: m, cols: [], merges: [], links: new Map(), drawings: [], freeze: null, showGrid: true, showZeros: true, defRowHt: null, defColW: null, baseColW: 8, zeroHeight: false };
}
async function view(rows: number, cols: number, vh = 800) {
  const scroller = document.createElement('div');
  document.body.appendChild(scroller);
  const v: any = new SheetView(wb, sheet(rows, cols) as any, scroller);
  scroller.appendChild(await v.build());
  let y = 0;
  scroller.getBoundingClientRect = () => ({ top: 0, bottom: vh, height: vh, left: 0, right: 1000, width: 1000, x: 0, y: 0, toJSON() {} }) as DOMRect;
  v.wrap.getBoundingClientRect = () => ({ top: -y, bottom: v.totalH - y, height: v.totalH, left: 0, right: v.totalW, width: v.totalW, x: 0, y: -y, toJSON() {} }) as DOMRect;
  return { v, at: (yy: number) => { y = yy; v._window(); } };
}
const rowNums = (v: any) => [...v.tbody.children].filter((tr: Element) => !tr.classList.contains('ocs-spacer')).map((tr: Element) => Number(tr.firstElementChild!.textContent));

describe('作るセルの数', () => {
  test('めやすは 6000 セル', () => { expect(SHEET_WINDOW_CELLS).toBe(6000); });
  test('6 列の表: 中ほどへ動かしても作る行は 1,000 行ほど。見ている所と上下の余白は作る', async () => {
    const { v, at } = await view(40000, 6);
    expect(v.virtual).toBe(true);
    const y = v.rowTop[20000];
    at(y);
    const n = rowNums(v);
    expect(n.length).toBeLessThanOrEqual(1000 + 2);
    const lo = v.rowTop[n[0]], hi = v.rowTop[n[n.length - 1]] + v.rowPx(n[n.length - 1]);
    expect(lo).toBeLessThanOrEqual(y - 400);
    expect(hi).toBeGreaterThanOrEqual(y + 800 + 400);
  });
  test('列の多い表 (100 列): めやすを超えても、見ている所と上下の余白は作る', async () => {
    const { v, at } = await view(2000, 100);
    const y = v.rowTop[1000];
    at(y);
    const n = rowNums(v);
    const lo = v.rowTop[n[0]], hi = v.rowTop[n[n.length - 1]] + v.rowPx(n[n.length - 1]);
    expect(lo).toBeLessThanOrEqual(y - 400);
    expect(hi).toBeGreaterThanOrEqual(y + 800 + 400);
  });
});
