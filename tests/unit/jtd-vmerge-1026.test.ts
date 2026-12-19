// @vitest-environment happy-dom
// 【追加 0.1026】一太郎の表のセルの縦の結合 (jtdlib (Apache-2.0) の RFC 0010 の「論理セルの再構成」)
import { describe, expect, test } from 'vitest';
// 【変更 0.9861】セルの縦の結合は rust/kernels (jtdx.rs) の中だけになった。決まりは移す前の TypeScript (ref/jtdx-ts.ts) で確かめ、
//   Rust が同じに結合するかは wasm-kernels-9861.test.ts の乱数の突き合わせが見る
import { JtdX } from './ref/jtdx-ts';
import { renderJtd } from '../../src/office-core/jtd-layout';

const para = (t: string) => ({ type: 'paragraph' as const, runs: t ? [{ text: t, style: {}, ruby: null, inline: false }] : [] });
const cell = (left: number, right: number, t = '') => ({ left, right, paragraphs: t ? [para(t)] : [] }) as any;
// 罫線: below は行の下の横罫 [x1, x2, 線種]
const lines = (below: [number, number][]) => ({ verticals: [], below: below.map(([a, b]) => [a, b, 0, null]), middle: [] }) as any;
const row = (cells: any[], l: any) => ({ cells, x0: 0, rules: [], ruled: true, feed: null, lines: l }) as any;

describe('セルの縦の結合', () => {
  test('前の行に同じ左右の断片があり、その下に横罫が無ければ続き。0x0010 の無い行は前の罫線のまま', () => {
    const t: any = { type: 'table', width: 40, rows: [
      row([cell(2, 16, '規格番'), cell(18, 34, '年号'), cell(36, 38)], lines([[17, 35]])),   // 左のセルの下は開き、右は閉じる
      row([cell(2, 16, '号'), cell(18, 34, '2008'), cell(36, 38)], null),                    // 0x0010 なし → 前の行の罫線
      row([cell(2, 16, '続き'), cell(18, 34)], lines([[1, 35]])),
      row([cell(2, 16, '次'), cell(18, 34)], null)
    ] };
    JtdX.mergeCells(t);
    const r = t.rows;
    expect([r[1].cells[0].up, r[2].cells[0].up, r[3].cells[0].up]).toEqual([true, true, undefined]);
    expect(r[0].cells[0].rows).toBe(3);
    expect(r[1].cells[1].up).toBeUndefined();   // 右のセルの下には横罫
    expect(r[2].cells[1].up).toBeUndefined();   // 「年号」「2008」の行は閉じたまま (前の行の罫線を受け継ぐ)
    expect(r[1].cells[2].up).toBeUndefined();   // 幅 2 以下の断片は右罫線の位置だけ
  });
  test('罫線の一つも無い表は結合しない', () => {
    const t: any = { type: 'table', width: 40, rows: [row([cell(2, 16, 'あ'), cell(18, 34)], null), row([cell(2, 16, 'い'), cell(18, 34)], null)] };
    JtdX.mergeCells(t);
    expect(t.rows[1].cells[0].up).toBeUndefined();
  });
  test('書式付きの表示では rowspan の 1 つのセルにし、断片は元の行の高さの箱に積む。網掛けの違う断片は結合しない', async () => {
    const page = { paperMm: [210, 297], marginsMm: [30, 30, 30, 30], charsPerLine: 40, linesPerPage: 40, fontPt: 10.5, columns: 1, colGapMm: 0, vertical: false, pageStart: 1, headers: [] };
    const t: any = { type: 'table', width: 40, rows: [
      row([cell(2, 16, '規格番'), cell(18, 34, '年号')], lines([[17, 35]])),
      row([cell(2, 16, '号'), cell(18, 34, '2008')], lines([[1, 35]])),
      row([cell(2, 16, '網'), cell(18, 34, 'x')], lines([[17, 35]])),
      row([Object.assign(cell(2, 16, '違う色'), { shade: '#ff0000' }), cell(18, 34, 'y')], lines([[1, 35]]))
    ] };
    JtdX.mergeCells(t);
    const model: any = { formatted: { page, blocks: Object.assign([t], { tabMm: null }), fonts: new Map() }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], snapTexts: [], warnings: [], stats: {} };
    const host = document.createElement('div');
    document.body.appendChild(host);
    await renderJtd(model, host, null, null, '');
    const m = [...host.querySelectorAll<HTMLTableCellElement>('td.jtd-vmerge')];
    expect(m.length).toBe(1);
    expect(m[0].rowSpan).toBe(2);
    expect([...m[0].querySelectorAll('.jtd-vpart')].map(e => e.textContent)).toEqual(['規格番', '号']);
    const trs = host.querySelectorAll('table.jtd-ftbl tr');
    expect(trs[1].querySelectorAll('td:not(.gap)').length).toBe(1);   // 「号」の td は消えて「2008」だけ
    expect(trs[3].querySelectorAll('td:not(.gap)').length).toBe(2);   // 網掛けの違う断片はそのまま
  });
});
