// @vitest-environment happy-dom
// 【追加 0.11321】OpenDocument のグラフの読み (控えの表・範囲の番地・系列・書式の名前引き) を rust/kernels/src/odf_chart.rs の odf_chart_read にした
// (odf-chart.ts の readOdfChart は根の要素を渡して JSON を受けるだけ)。0.11213 の TypeScript (tests/unit/ref/odf-chart-11254-ts.ts に凍結) と、
// 乱数のグラフの文書 (範囲の書き方・desc・繰り返し・変な値・data-point・styles.xml の書式・深い入れ子の表) で読んだ模型を比べる
import { describe, expect, test } from 'vitest';
import { readOdfChart } from '../../src/office-core/odf-chart';
import { chartRange as refRange, readOdfChart as refRead } from './ref/odf-chart-11254-ts';

const NS = 'xmlns:office="o" xmlns:chart="c" xmlns:style="s" xmlns:table="t" xmlns:text="x" xmlns:svg="v" xmlns:draw="d" xmlns:fo="f"';
let seed = 11;
const r = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
const ri = (n: number) => Math.floor(r() * n);
const pick = <T>(a: T[]): T => a[ri(a.length)];
const esc = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
const RANGES = ['local-table.$B$2:.$B$5', 'local-table.A1:A3', "'表 1'.B2:B5", 'Sheet1.$A$1:$A$4', 'Sheet1.$B$1:.$B$3', 'A0', 'AAAA1', '', 'x:y', "'a b'.C3 D4", '$A$1', '.B2:.C3', 'local-table.$A$2:.$A$4',
  'Local-Table.B1:B2', '.A1:.A9', 'local-table.$C$1:.$C$3', "'a:b'.A1:A2", 'a.b.C1', 'B2:C3', 'local-table.A1:ZZ1', 'local-table.A99999999', 'local-table.A1234567', 'local-table.$A$1:$A$1234567', 'local-table.AB12.5', 'local-table.$$A1', 'local-table.$A$0:.$A$2', "'unclosed.A1", '   local-table.A2:A3  ', 'ＡＢ1', 'local-table.\nA1', "'x\ny'.A1:A2"];
const NUMS = ['1', '2.5', '-0', '0', 'abc', '', '1e3', '0x10', ' 7 ', 'Infinity', '1,5', '-3', '1e400', '.5', '1_0'];
const TEXTS = ['a', '項目', '  ', '12', ' 3 ', '1e2', '日本語', 'x y', '0x1F', 'Infinity', '😀'];
const COLORS = ['#ff0000', 'FF00AA', '#12345678', '12345678', 'red', '', '#abc', ' #00ff00 ', '#GG0000', '0000ff', '#00FF00FF'];
const LENS = ['10cm', '12in', '300px', '50mm', '9pt', '1pc', '5', '', 'x', '1e2cm', '-3cm', '1.2.3cm', ' 4in ', '.5in', '0cm', '5 cm', '5em'];
const STYLE_KEYS = ['fill-color', 'stroke-color', 'symbol-type', 'stroke', 'vertical', 'stacked', 'percentage', 'lines', 'other'];
const STYLE_VALS = ['true', 'false', 'none', 'automatic', 'solid', '#ff0000', 'FF00AA', 'dash', '', 'x'];
const REPS = ['', '1', '2', '3', '0', '-2', '5000', 'x', '2.5', '1e2'];
function styles(names: string[]): string {
  let s = '';
  for (const n of names) {
    s += '<style:style style:name="' + n + '" style:family="chart">';
    for (let k = ri(3); k >= 0; k--) {
      let a = '';
      for (let j = ri(4); j >= 0; j--) a += ' ' + pick(['style', 'fo', 'svg', 'chart']) + ':' + pick(STYLE_KEYS) + '="' + esc(pick(STYLE_VALS.concat(COLORS))) + '"';
      s += '<style:' + pick(['chart-properties', 'graphic-properties', 'text-properties']) + a + '/>';
    }
    s += '</style:style>';
  }
  return s;
}
function cell(): string {
  const t = r();
  const rep = r() < 0.2 ? ' table:number-columns-repeated="' + pick(REPS) + '"' : '';
  const desc = r() < 0.25 ? '<draw:g><svg:desc>' + esc(pick(RANGES)) + '</svg:desc></draw:g>' : '';
  const tag = r() < 0.1 ? 'table:covered-table-cell' : 'table:table-cell';
  if (t < 0.5) return '<' + tag + ' office:value-type="' + pick(['float', 'percentage', 'currency', 'float']) + '" office:value="' + esc(pick(NUMS)) + '"' + rep + '>' + desc + '<text:p>' + esc(pick(NUMS)) + '</text:p></' + tag + '>';
  if (t < 0.9) { let p = ''; for (let k = ri(3); k > 0; k--) p += '<text:p>' + esc(pick(TEXTS)) + '</text:p>'; return '<' + tag + ' office:value-type="string"' + rep + '>' + desc + p + '</' + tag + '>'; }
  return '<' + tag + rep + '>' + desc + '</' + tag + '>';
}
function rowOf(w: number): string { let s = ''; for (let i = 0; i < w; i++) s += cell(); return '<table:table-row' + (r() < 0.15 ? ' table:number-rows-repeated="' + pick(REPS) + '"' : '') + '>' + s + '</table:table-row>'; }
function table(): string {
  const w = 1 + ri(5), h = ri(7);
  let body = '';
  for (let i = 0; i < h; i++) body += r() < 0.15 ? '<table:table-row-group>' + rowOf(w) + rowOf(w) + '</table:table-row-group>' : r() < 0.1 ? '<table:table-header-rows>' + rowOf(w) + '</table:table-header-rows>' : rowOf(w);
  if (r() < 0.2) body = '<table:table-rows>' + body + '</table:table-rows>';
  return '<table:table table:name="' + pick(['local-table', 'local-table', 'other']) + '">' + body + '</table:table>';
}
function series(sn: string[]): string {
  let s = '';
  for (let i = ri(5); i > 0; i--) {
    let a = '';
    if (r() < 0.7) a += ' chart:values-cell-range-address="' + esc(pick(RANGES)) + '"';
    if (r() < 0.6) a += ' chart:label-cell-address="' + esc(pick(RANGES)) + '"';
    if (r() < 0.5) a += ' chart:class="' + pick(['chart:bar', 'chart:line', 'area', '']) + '"';
    if (r() < 0.6) a += ' chart:style-name="' + pick(sn) + '"';
    let inner = r() < 0.4 ? '<chart:domain chart:cell-range-address="' + esc(pick(RANGES)) + '"/>' : '';
    for (let k = ri(4); k > 0; k--) inner += '<chart:data-point' + (r() < 0.7 ? ' chart:style-name="' + pick(sn) + '"' : '') + (r() < 0.6 ? ' chart:repeated="' + pick(REPS) + '"' : '') + '/>';
    s += '<chart:series' + a + '>' + inner + '</chart:series>';
  }
  return s;
}
const txt = (tag: string) => r() < 0.7 ? '<chart:' + tag + '>' + (r() < 0.8 ? '<text:p>' + esc(pick(TEXTS)) + '</text:p>' : '') + (r() < 0.3 ? '<text:p> ' + esc(pick(TEXTS)) + ' </text:p>' : '') + '</chart:' + tag + '>' : '';
function mk(): { content: string; styles: string | null } {
  const names = ['a1', 'a2', 'a3', 'a4', 'b1'];
  const sn = names.concat(['nope', '']);
  let axes = '';
  for (let k = ri(4); k > 0; k--) axes += '<chart:axis chart:dimension="' + pick(['x', 'y', 'z']) + '">' + txt('title') + (r() < 0.6 ? '<chart:categories table:cell-range-address="' + esc(pick(RANGES)) + '"/>' : '') + '</chart:axis>';
  const plot = '<chart:plot-area chart:style-name="' + pick(sn) + '">' + axes + series(sn) + '</chart:plot-area>';
  const leg = r() < 0.6 ? '<chart:legend' + (r() < 0.6 ? ' chart:legend-position="' + pick(['bottom', 'top', 'start', 'end', '']) + '"' : '') + '/>' : '';
  const chart = '<chart:chart chart:class="' + pick(['chart:bar', 'chart:line', 'chart:circle', 'chart:ring', 'chart:scatter', 'area', '']) + '"' +
    (r() < 0.7 ? ' svg:width="' + pick(LENS) + '"' : '') + (r() < 0.7 ? ' svg:height="' + pick(LENS) + '"' : '') + ' chart:style-name="' + pick(sn) + '">' + txt('title') + txt('subtitle') + leg + plot + (r() < 0.9 ? table() : '') + (r() < 0.2 ? table() : '') + '</chart:chart>';
  const where = r();
  const auto = '<office:automatic-styles>' + styles(names.slice(0, 1 + ri(5))) + '</office:automatic-styles>';
  const stl = '<office:document-styles ' + NS + '><office:styles>' + styles(names.slice(ri(5))) + '</office:styles></office:document-styles>';
  if (where < 0.1) return { content: '<office:document ' + NS + '>' + auto + '<office:body><office:chart>' + chart + '</office:chart></office:body></office:document>', styles: null };
  if (where < 0.15) return { content: '<chart:chart ' + NS + ' ' + chart.slice('<chart:chart '.length), styles: null };
  if (where < 0.2) return { content: '<office:document-content ' + NS + '><office:body><office:text/></office:body></office:document-content>', styles: null };
  return { content: '<office:document-content ' + NS + '>' + auto + '<office:body><office:chart>' + chart + '</office:chart></office:body></office:document-content>', styles: r() < 0.5 ? stl : null };
}
const parse = (x: string) => new DOMParser().parseFromString(x, 'application/xml');
const run = (f: () => unknown) => { try { return { v: f() }; } catch (e) { return { e: (e as Error).constructor.name }; } };
const N = Number(process.env.KERNELS_FUZZ || 3000);
describe('OpenDocument のグラフの読みを rust/kernels に (0.11321)', () => {
  test('乱数のグラフ文書で 0.11213 の TypeScript と同じ模型 (投げる種類も同じ)', () => {
    let nulls = 0, throws = 0, series = 0, pcs = 0;
    for (let i = 0; i < N; i++) {
      const m = mk();
      const cd = parse(m.content), sd = m.styles ? parse(m.styles) : null;
      const a = run(() => refRead(cd, sd)), b = run(() => readOdfChart(cd, sd));
      expect(b, m.content).toEqual(a);
      if ('e' in a) throws++; else if (a.v === null) nulls++; else { series += (a.v as { series: unknown[] }).series.length; if ((a.v as { series: { pointColors?: unknown }[] }).series.some(s => s.pointColors)) pcs++; }
    }
    expect(nulls).toBeGreaterThan(N / 50);
    expect(throws).toBeGreaterThan(0);
    expect(series).toBeGreaterThan(N);
    expect(pcs).toBeGreaterThan(5);
  });
  test('範囲の番地の読み (chartRange は読みの中。TypeScript の凍結版と同じ答えの作り方)', () => {
    // 読みの中の範囲は系列の値で見える。各範囲を 1 つの系列にして、1 行 1 列の表を組んで値を比べる
    let rows = '';
    for (let i = 0; i < 5; i++) { rows += '<table:table-row>'; for (let j = 0; j < 5; j++) rows += '<table:table-cell office:value-type="float" office:value="' + (i * 10 + j) + '"/>'; rows += '</table:table-row>'; }
    for (const rg of RANGES) {
      const x = '<office:document-content ' + NS + '><office:body><office:chart><chart:chart chart:class="chart:bar"><chart:plot-area><chart:series chart:values-cell-range-address="' + esc(rg) + '"/></chart:plot-area><table:table table:name="local-table">' + rows + '</table:table></chart:chart></office:chart></office:body></office:document-content>';
      const d = parse(x);
      expect(readOdfChart(d, null), rg).toEqual(refRead(d, null));
      expect(refRange(rg) === null || typeof refRange(rg) === 'object').toBe(true);
    }
  });
});
