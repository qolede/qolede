// @vitest-environment happy-dom
// 【追加 0.962】大きな表の行の仮想化 (sheet-view。0.877 のレビューの P7)
// 試験用の DOM には画面の大きさが無いので、スクロールする箱と表の位置 (getBoundingClientRect) を差し替えて、見ている所を決める
import { describe, expect, test } from 'vitest';
import { SHEET_MERGE_PULL_ROWS, SHEET_PRINT_CELLS, SHEET_VIRTUAL_CELLS, SHEET_WINDOW_CELLS } from '../../src/common/limits';
import { SheetView } from '../../src/office-core/common/sheet-view';
import { defaultXf } from '../../src/office-core/ooxml/xlsx';

const wb: any = { format: 'xlsx', date1904: false, sheets: [], active: 0, xfs: [defaultXf()], defaultFont: { name: 'x', sz: 11 } };
function sheet(rows: number, cols: number, merges: any[] = [], freeze: any = null) {
  const m = new Map();
  for (let r = 1; r <= rows; r++) {
    const cells = new Map();
    for (let c = 1; c <= cols; c++) cells.set(c, { v: r * 100 + c, t: 'n', s: 0 });
    m.set(r, { cells, ht: null, hidden: false, s: null });
  }
  return { rows: m, cols: [], merges, links: new Map(), drawings: [], freeze, showGrid: true, showZeros: true, defRowHt: null, defColW: null, baseColW: 8, zeroHeight: false };
}
async function view(rows: number, cols: number, merges: any[] = [], freeze: any = null) {
  const scroller = document.createElement('div');
  document.body.appendChild(scroller);
  const v: any = new SheetView(wb, sheet(rows, cols, merges, freeze) as any, scroller);
  const root = await v.build();
  scroller.appendChild(root);
  let y = 0;
  scroller.getBoundingClientRect = () => ({ top: 0, bottom: 600, height: 600, left: 0, right: 1000, width: 1000, x: 0, y: 0, toJSON() {} }) as DOMRect;
  v.wrap.getBoundingClientRect = () => ({ top: -y, bottom: v.totalH - y, height: v.totalH, left: 0, right: v.totalW, width: v.totalW, x: 0, y: -y, toJSON() {} }) as DOMRect;
  const at = (yy: number) => { y = yy; v._window(); };
  return { v, at, scroller };
}
const rowNums = (v: any) => [...v.tbody.children].filter((tr: Element) => !tr.classList.contains('ocs-spacer')).map((tr: Element) => Number(tr.firstElementChild!.textContent));
const spacer = (v: any) => [...v.tbody.children].find((tr: Element) => tr.classList.contains('ocs-spacer')) as HTMLElement | undefined;

describe('仮想化するかどうか', () => {
  test('セルの数が SHEET_VIRTUAL_CELLS 以下の表は今までどおり', async () => {
    const { v } = await view(Math.floor(SHEET_VIRTUAL_CELLS / 10), 10);
    expect(v.virtual).toBe(false);
  });
  test('超える表は仮想化する', async () => {
    const { v } = await view(Math.floor(SHEET_VIRTUAL_CELLS / 10) + 1, 10);
    expect(v.virtual).toBe(true);
    expect(v.wrap.classList.contains('ocs-virtual')).toBe(true);
  });
});

describe('見ている所の行だけを作る', () => {
  test('先頭・中ほど・末尾 (末尾へ一気に動かしても、作る行は一定)', async () => {
    const { v, at } = await view(20000, 10);
    const maxRows = Math.ceil(SHEET_WINDOW_CELLS / 10) + 200;
    at(0);
    let n = rowNums(v);
    expect(n[0]).toBe(1);
    expect(n.length).toBeLessThanOrEqual(maxRows);
    expect(spacer(v)).toBeUndefined();
    // 末尾
    at(v.totalH - 600);
    n = rowNums(v);
    expect(n[n.length - 1]).toBe(20000);
    expect(n.length).toBeLessThanOrEqual(maxRows);
    // 空けた所の高さ = 最初に作った行の上端 - 列見出し
    expect(spacer(v)!.style.height).toBe((v.rowTop[n[0]] - v.hdrH) + 'px');
    // 中ほど: 見ている行 (上端の行) は必ず作ってある
    const mid = v.rowTop[10000];
    at(mid);
    n = rowNums(v);
    expect(n).toContain(10000);
    expect(n).toContain(10025);
    expect(n.length).toBeLessThanOrEqual(maxRows);
  });
  test('作ってある範囲の中で少し動かしても作り直さない', async () => {
    const { v, at } = await view(20000, 10);
    at(v.rowTop[8000]);
    const first = v.tbody.children[1];
    at(v.rowTop[8000] + 100);
    expect(v.tbody.children[1]).toBe(first);
  });
  test('固定した行は、いつも先頭に作る', async () => {
    const { v, at } = await view(20000, 10, [], { rows: 2, cols: 0 });
    at(v.rowTop[12000]);
    const n = rowNums(v);
    expect(n.slice(0, 2)).toEqual([1, 2]);
    expect(n[2]).toBeGreaterThan(9000);
    expect(spacer(v)!.style.height).toBe((v.rowTop[n[2]] - v.rowTop[3]) + 'px');
  });
});

describe('結合', () => {
  test('上端にかかる短い結合は、始まりの行から作る', async () => {
    const { v, at } = await view(20000, 10);
    at(v.rowTop[12000]);
    const a = rowNums(v)[0];
    // 上端の 5 行上から始まる 10 行の結合を足して作り直す
    const m = { r1: a - 5, c1: 2, r2: a + 4, c2: 3 };
    const { v: v2, at: at2 } = await view(20000, 10, [m]);
    at2(v2.rowTop[12000]);
    const n2 = rowNums(v2);
    expect(n2[0]).toBe(a - 5);
    const td = [...v2.tbody.querySelectorAll('td')].find((t: any) => t.rowSpan === 10 && t.colSpan === 2);
    expect(td).toBeTruthy();
  });
  test('上端にかかる高い結合は、上端で切って作る', async () => {
    const tall = SHEET_MERGE_PULL_ROWS + 5000;
    const m = { r1: 10000, c1: 1, r2: 10000 + tall, c2: 2 };
    const { v, at } = await view(20000, 10, [m]);
    at(v.rowTop[13000]);
    const n = rowNums(v);
    expect(n[0]).toBeGreaterThan(10000);
    const first = v.tbody.children[1] as HTMLTableRowElement;   // 0 は空けた所
    const td = first.children[1] as HTMLTableCellElement;
    expect(td.colSpan).toBe(2);
    expect(td.rowSpan).toBeGreaterThan(1);
    expect(td.textContent).toBe(String(10000 * 100 + 1));   // 結合の左上のセルの値
  });
  test('下端を越える長い結合は、下端で切る', async () => {
    const m = { r1: 100, c1: 1, r2: 100 + SHEET_MERGE_PULL_ROWS + 15000, c2: 1 };
    const { v, at } = await view(20000, 10, [m]);
    at(0);
    const n = rowNums(v);
    const td = [...v.tbody.querySelectorAll('td')].find((t: any) => t.rowSpan > 1) as HTMLTableCellElement;
    expect(td.rowSpan).toBe(n[n.length - 1] - 100 + 1);
  });
});

describe('印刷', () => {
  test('先頭から決まった数の行を作り、終わったら見ている所に戻す', async () => {
    const { v, at } = await view(20000, 10);
    at(v.rowTop[15000]);
    const pr = v.printRows(3000);   // 試験用の DOM は重いので、上限を小さくして試す (既定は SHEET_PRINT_CELLS)
    expect(pr.total).toBe(20000);
    expect(pr.rows).toBe(300);
    expect(SHEET_PRINT_CELLS).toBeGreaterThan(SHEET_WINDOW_CELLS);
    expect(rowNums(v)[0]).toBe(1);
    expect(rowNums(v).length).toBe(pr.rows);
    v._window();   // 印刷の間はスクロールしても作り直さない (_schedule が止まる)
    pr.end();
    expect(rowNums(v)).toContain(15000);
  });
});
