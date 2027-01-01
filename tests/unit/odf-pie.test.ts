// @vitest-environment happy-dom
// ODF の円・ドーナツは 12 時から反時計回り (ODF 1.4 Part 3 19.15.1)。向き (chart:reverse-direction) と始まりの角度 (chart:angle-offset) に従う
import { describe, expect, test } from 'vitest';
import { chartSvg, readOdfChartShown } from '../../src/office-core/odf/chart';
import { ringXml } from '../../src/office-core/odf/lib-radar';

const NS = ['office', 'style', 'text', 'table', 'chart'].map(n => ` xmlns:${n}="urn:oasis:names:tc:opendocument:xmlns:${n}:1.0"`).join('');
const chart = (kind: string, yProps = '', plotProps = '') => {
  const row = (a: string, b: number) => `<table:table-row><table:table-cell><text:p>${a}</text:p></table:table-cell><table:table-cell office:value-type="float" office:value="${b}"/></table:table-row>`;
  return `<office:document-content${NS}><office:automatic-styles><style:style style:name="y"><style:chart-properties ${yProps}/></style:style><style:style style:name="p"><style:chart-properties ${plotProps}/></style:style></office:automatic-styles>`
    + `<office:body><office:chart><chart:chart chart:class="chart:${kind}"><chart:plot-area chart:style-name="p"><chart:axis chart:dimension="x"><chart:categories table:cell-range-address="local-table.A2:.A3"/></chart:axis><chart:axis chart:dimension="y" chart:style-name="y"/>`
    + `<chart:series chart:values-cell-range-address="local-table.B2:.B3"/></chart:plot-area><table:table table:name="local-table"><table:table-row><table:table-cell/><table:table-cell><text:p>S</text:p></table:table-cell></table:table-row>${row('a', 1)}${row('b', 3)}</table:table></chart:chart></office:chart></office:body></office:document-content>`;
};
const read = (x: string) => readOdfChartShown(new DOMParser().parseFromString(x, 'application/xml'), null)!;
// 1 つ目の扇 (全体の 4 分の 1) の弧の始まりと終わり。中心は (200, 150)
const first = (x: string) => {
  const d = /<path d="([^"]+)"/.exec(chartSvg(read(x), 400, 300))![1]!;
  const n = d.match(/-?[\d.]+/g)!.map(Number);
  const dir = (px: number, py: number) => [Math.sign(Math.round(px - 200)), Math.sign(Math.round(py - 150))];
  return [dir(n[2]!, n[3]!), dir(n[9]!, n[10]!)];
};

describe('ODF の円グラフの並べ方', () => {
  test('既定は 12 時から反時計回り (1 つ目は 9 時から 12 時までを占める)', () => {
    expect(read(chart('circle')).pieTurn).toEqual({ angle: 90, cw: false, outerFirst: false });
    expect(first(chart('circle'))).toEqual([[-1, 0], [0, -1]]);
  });
  test('reverse-direction は時計回り、angle-offset は始まりの角度', () => {
    expect(first(chart('circle', 'chart:reverse-direction="true"'))).toEqual([[0, -1], [1, 0]]);
    expect(first(chart('circle', '', 'chart:angle-offset="0"'))).toEqual([[0, -1], [1, 0]]);
  });
  test('ドーナツは系列ごとの輪で、既定は最初の系列が内側。通常の表示には系列の順を逆にして渡す', () => {
    const two = chart('ring').replace('</chart:plot-area>', '<chart:series chart:values-cell-range-address="local-table.B3:.B2"/></chart:plot-area>');
    const c = read(two);
    expect(c.series.length).toBe(2);
    expect([...chartSvg(c, 400, 300).matchAll(/<path d=/g)].length).toBe(4);
    const order = (x: string) => [...x.matchAll(/values-cell-range-address="([^"]+)"/g)].map(m => m[1]);
    expect(order(ringXml(two)!)).toEqual([...order(two)].reverse());
    expect(ringXml(chart('ring'))).toBeNull();
  });
  test('円・ドーナツ以外には付けない', () => {
    expect(read(chart('bar')).pieTurn).toBeUndefined();
  });
});
