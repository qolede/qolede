// @vitest-environment happy-dom
// ODF 1.4 のグラフの種類 (19.15.1 chart:class) のうち、レーダー・株価・バブル・ガントを定義どおりの形で描くことの確かめ
import { describe, expect, test } from 'vitest';
import { chartSvg, readOdfChart } from '../../src/office-core/odf/chart';

const NS = ['office', 'style', 'text', 'table', 'drawing:draw', 'svg-compatible:svg', 'chart']
  .map(n => { const [u, p = u] = n.split(':'); return ` xmlns:${p}="urn:oasis:names:tc:opendocument:xmlns:${u}:1.0"`; }).join('');
const L = 'ABCDE';
const rng = (c: number, n: number) => `local-table.$${L[c]}$2:.$${L[c]}$${n + 1}`;
function chart(kind: string, rows: (string | number)[][], series: { col: number; domains?: number[] }[], props = '', plot = '', styles = '') {
  const cell = (v: string | number) => typeof v === 'number' ? `<table:table-cell office:value-type="float" office:value="${v}"/>` : `<table:table-cell><text:p>${v}</text:p></table:table-cell>`;
  const n = rows.length - 1;
  const ser = series.map(s => `<chart:series chart:values-cell-range-address="${rng(s.col, n)}">${(s.domains || []).map(d => `<chart:domain table:cell-range-address="${rng(d, n)}"/>`).join('')}</chart:series>`).join('');
  const x = `<office:document${NS}><office:automatic-styles><style:style style:name="pa" style:family="chart"><style:chart-properties ${props}/></style:style>${styles}</office:automatic-styles>`
    + `<office:body><office:chart><chart:chart chart:class="chart:${kind}"><chart:plot-area chart:style-name="pa"><chart:axis chart:dimension="x"><chart:categories table:cell-range-address="${rng(0, n)}"/></chart:axis>`
    + `<chart:axis chart:dimension="y"/>${ser}${plot}</chart:plot-area><table:table table:name="local-table">${rows.map(r => `<table:table-row>${r.map(cell).join('')}</table:table-row>`).join('')}</table:table></chart:chart></office:chart></office:body></office:document>`;
  return readOdfChart(new DOMParser().parseFromString(x, 'application/xml'), null)!;
}
const svg = (c: ReturnType<typeof chart>) => new DOMParser().parseFromString(chartSvg(c, 400, 300), 'image/svg+xml');
const attrs = (d: Document, tag: string, a: string[]) => Array.from(d.getElementsByTagName(tag)).map(e => a.map(n => e.getAttribute(n)));

describe('ODF のグラフの種類', () => {
  test('レーダー: 12 時から反時計回り。塗りのレーダーは中を塗る', () => {
    const rows = [['', 'S'], ['a', 4], ['b', 4], ['c', 4], ['d', 4]];
    const d = svg(chart('radar', rows, [{ col: 1 }]));
    const pts = Array.from(d.getElementsByTagName('polygon')).at(-1)!.getAttribute('points')!.split(' ').map(p => p.split(',').map(Number));
    expect(pts[0]![1]!).toBeLessThan(pts[2]![1]!);   // 1 番目は上
    expect(pts[1]![0]!).toBeLessThan(pts[3]![0]!);   // 2 番目は左
    expect(Array.from(d.getElementsByTagName('polygon')).at(-1)!.getAttribute('fill')).toBe('none');
    expect(Array.from(svg(chart('filled-radar', rows, [{ col: 1 }])).getElementsByTagName('polygon')).at(-1)!.getAttribute('fill')).not.toBe('none');
  });
  test('バブル: values は面積、1 つ目の domain が y、2 つ目が x', () => {
    const c = chart('bubble', [['x', 'y', 's'], [1, 3, 10], [2, 6, 40]], [{ col: 2, domains: [1, 0] }]);
    expect(c.series[0]).toMatchObject({ values: [3, 6], xs: [1, 2], sizes: [10, 40] });
    const r = attrs(svg(c), 'circle', ['r']).map(a => Number(a[0]));
    expect(r[1]! / r[0]!).toBeCloseTo(2, 1);
  });
  test('株価: 箱は始値から終値。箱でなければ左右の印。系列が 3 つなら始値なし', () => {
    const rows = [['', 'o', 'l', 'h', 'c'], ['d1', 10, 8, 15, 13], ['d2', 13, 9, 16, 10]];
    const all = [1, 2, 3, 4].map(col => ({ col }));
    const marks = '<chart:stock-gain-marker chart:style-name="g"/>';
    const green = '<style:style style:name="g" style:family="chart"><style:graphic-properties draw:fill-color="#00ff00"/></style:style>';
    const box = svg(chart('stock', rows, all, 'chart:japanese-candle-stick="true"', marks, green));
    expect(attrs(box, 'rect', ['fill']).flat().filter(f => f === '#00FF00' || f === '#000000').length).toBe(2);
    const black = (d: Document) => attrs(d, 'line', ['stroke']).filter(a => a[0] === '#000000').length;
    expect(black(svg(chart('stock', rows, all)))).toBe(6);
    expect(black(svg(chart('stock', rows, [2, 3, 4].map(col => ({ col })))))).toBe(4);
  });
  test('ガント: 開始から終了の棒。終了が小さければ 2 つ目の系列の色', () => {
    const d = svg(chart('gantt', [['', 's', 'e'], ['a', 1, 4], ['b', 6, 5]], [{ col: 1 }, { col: 2 }]));
    const bars = attrs(d, 'rect', ['fill', 'stroke']).filter(a => a[1] === '#000000').map(a => a[0]);
    expect(bars).toEqual(['#004586', '#FF420E']);
  });
});
