// @vitest-environment happy-dom
// ODF のレーダーは 12 時から反時計回り (19.15.1)。表示用ライブラリは時計回りに描くので、渡す前の控えの表を並べ替える (lib-radar)
import { describe, expect, test } from 'vitest';
import { readOdfChart } from '../../src/office-core/odf/chart';
import { looksRadar, radarXml } from '../../src/office-core/odf/lib-radar';

const NS = ['office', 'style', 'text', 'table', 'chart', 'drawing:draw', 'svg-compatible:svg'].map(n => { const [u, p = u] = n.split(':'); return ` xmlns:${p}="urn:oasis:names:tc:opendocument:xmlns:${u}:1.0"`; }).join('');
const cell = (v: string | number) => typeof v === 'number' ? `<table:table-cell office:value-type="float" office:value="${v}"/>` : `<table:table-cell><text:p>${v}</text:p></table:table-cell>`;
const chart = (kind: string, props = '') => {
  const rows = [['', 'S1', 'S2'], ['a', 1, 5], ['b', 2, 6], ['c', 3, 7], ['d', 4, 8]];
  // LibreOffice と同じく、元のシートの番地は控えの表の desc で結び付ける
  const desc = (r: string) => `<draw:g><svg:desc>${r}</svg:desc></draw:g>`;
  const tag = (row: number, col: number) => row === 1 && col === 0 ? desc(`Sheet1.A2:Sheet1.A5`) : row === 0 && col > 0 ? desc(`Sheet1.${'ABC'[col]}1:Sheet1.${'ABC'[col]}1`) : row === 1 ? desc(`Sheet1.${'ABC'[col]}2:Sheet1.${'ABC'[col]}5`) : '';
  const body = rows.map((r, i) => `<table:table-row>${r.map((v, j) => cell(v).replace(/(\/?)>/, (_, self) => self ? `>${tag(i, j)}</table:table-cell>` : '>' + tag(i, j))).join('')}</table:table-row>`).join('');
  const ser = (c: string) => `<chart:series chart:values-cell-range-address="Sheet1.${c}2:Sheet1.${c}5" chart:label-cell-address="Sheet1.${c}1:Sheet1.${c}1"/>`;
  return `<office:document-content${NS}><office:automatic-styles><style:style style:name="pa" style:family="chart"><style:chart-properties ${props}/></style:style></office:automatic-styles>`
    + `<office:body><office:chart><chart:chart chart:class="chart:${kind}"><chart:legend/><chart:plot-area chart:style-name="pa"><chart:axis chart:dimension="x"><chart:categories table:cell-range-address="Sheet1.A2:Sheet1.A5"/></chart:axis>`
    + `<chart:axis chart:dimension="y"/>${ser('B')}${ser('C')}</chart:plot-area><table:table table:name="local-table">${body}</table:table></chart:chart></office:chart></office:body></office:document-content>`;
};
const read = (x: string) => readOdfChart(new DOMParser().parseFromString(x, 'application/xml'), null)!;

describe('レーダーの向き', () => {
  test('先頭の項目はそのまま、2 番目から後ろを逆順にする。系列の順と名前は変えない', () => {
    for (const kind of ['radar', 'filled-radar']) {
      const x = radarXml(chart(kind))!;
      expect(looksRadar(chart(kind))).toBe(true);
      expect(x).toContain('local-table.$B$2:.$B$5');
      expect(x).not.toContain('Sheet1.');
      const c = read(x);
      expect(c.categories).toEqual(['a', 'd', 'c', 'b']);
      expect(c.series.map(s => [s.name, s.values])).toEqual([['S1', [1, 4, 3, 2]], ['S2', [5, 8, 7, 6]]]);
    }
  });
  test('元のシートとの対応が分からない番地は直さない', () => {
    expect(radarXml(chart('radar').replace(/<svg:desc>[^<]*<\/svg:desc>/g, ''))).toBe(null);
  });
  test('ほかの種類と、向きを逆にする指定のあるレーダーは直さない', () => {
    expect(radarXml(chart('bar'))).toBe(null);
    expect(radarXml(chart('radar', 'chart:reverse-direction="true"'))).toBe(null);
  });
});
