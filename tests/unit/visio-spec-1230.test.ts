// @vitest-environment happy-dom
// Visio の図面の描き方 (テーマの色・線の模様・矢印の番号・文字の背景と段落) の試験。図面は架空の最小の物。
import { describe, expect, test } from 'vitest';
import { layoutPage } from '../../src/office-core/visio/model';
import type { DrawPath, DrawText, VDoc, VPage, VShape } from '../../src/office-core/visio/model';
import { arrowShape } from '../../src/office-core/visio/arrows';
import { renderVisio } from '../../src/office-core/visio/render';

const cells = (o: Record<string, string>) => new Map(Object.entries(o));
function page(shapeCells: Record<string, string>, text: string | null = null, theme: VDoc['theme'] = null): { doc: VDoc; page: VPage } {
  const geom = { n: 'Geometry', ix: '0', cells: cells({}), rows: new Map([
    ['1', { t: 'MoveTo', cells: cells({ X: '0', Y: '0' }) }],
    ['2', { t: 'LineTo', cells: cells({ X: '2', Y: '0' }) }],
  ]) };
  const shape: VShape = {
    id: 1, type: 'Shape', master: null, masterShape: null, lineStyle: null, fillStyle: null, textStyle: null,
    cells: cells({ PinX: '2', PinY: '2', Width: '2', Height: '1', LocPinX: '1', LocPinY: '0.5', ...shapeCells }),
    sections: new Map([['Geometry:0', geom]]), text: text === null ? null : [{ cp: '0', pp: '0', text }], children: [], foreign: null,
  };
  const p: VPage = { id: 0, name: 'p', background: false, backPage: null, cells: cells({ PageWidth: '4', PageHeight: '4' }), sections: new Map(), shapes: [shape] };
  return { doc: { pages: [p], masters: new Map(), styles: new Map(), colors: [], fonts: new Map(), theme }, page: p };
}
const draw = (d: { doc: VDoc; page: VPage }) => layoutPage(d.doc, d.page, { maxItems: 100 });
const line = (d: { doc: VDoc; page: VPage }) => draw(d).items.find(i => i.kind === 'path' && i.stroke) as DrawPath;
const textOf = (d: { doc: VDoc; page: VPage }) => draw(d).items.find(i => i.kind === 'text') as DrawText;

describe('Visio の描き方', () => {
  test('テーマの暗さ (shade) は線形の RGB で掛ける', () => {
    const theme = {
      colors: ['#000000', '#FFFFFF'], variations: [], fills: [],
      lines: [{ color: '#FFFFFF', ph: false, tint: 1, shade: 0.58, w: 9525 }], varStyles: [[{ fill: 0, line: 1 }]],
    };
    expect(line(page({ LineColor: 'Themed', QuickStyleLineMatrix: '100' }, null, theme)).stroke).toBe('#C8C8C8');
  });
  test('線の模様・端の形・矢印の番号', () => {
    const it = line(page({ LinePattern: '9', LineWeight: '0.01', LineCap: '1', EndArrow: '20', BeginArrow: '0' }));
    expect(it.dash).toBe('3.00 2.00');
    expect(it.cap).toBe(1);
    expect(it.arrows.map(a => a.shape)).toEqual([20]);
    expect(arrowShape(20)[0]).toMatchObject({ kind: 'hollow' });
    expect(arrowShape(254)[0]).toMatchObject({ kind: 'fill' });
    const all = Array.from({ length: 46 }, (_, n) => arrowShape(n));
    expect(all.every(a => a.length > 0)).toBe(true);
  });
  test('文字の背景・縦書き・描画', async () => {
    const d = page({ TextBkgnd: '3', TextDirection: '1' }, 'あい');
    d.doc.colors = ['#000000', '#FFFFFF', '#FF0000'];
    const t = textOf(d);
    expect(t.bg).toBe('#FF0000');
    expect(t.vertical).toBe(true);
    const host = document.createElement('div');
    await renderVisio([() => draw(d)], ['p'], host, {} as never, []);
    expect(host.querySelector('rect[fill="#FF0000"]')).not.toBeNull();
    expect(textOf(page({ TextBkgnd: '0' }, 'a')).bg).toBeNull();
  });
  test('テーマの塗りがグラデーションなら、停止点の色で塗る', () => {
    const theme = {
      colors: ['#000000', '#FFFFFF', '#4372C4'], variations: [], lines: [], varStyles: [],
      fills: [{ color: null, ph: true, tint: 1, shade: 0.75 }],
      fillGrads: [{ ang: 250, path: false, stops: [[0, null, 1, 1, 0.75, 1], [0.82, null, 1, 1, 1, 1]] as [number, string | null, number, number, number, number][] }],
    };
    const d = page({ FillForegnd: 'Themed', FillPattern: '1', QuickStyleFillMatrix: '1', QuickStyleFillColor: '2' }, null, theme);
    d.page.shapes[0].sections.get('Geometry:0')!.rows.set('3', { t: 'LineTo', cells: cells({ X: '2', Y: '1' }) });
    d.page.shapes[0].sections.get('Geometry:0')!.rows.set('4', { t: 'LineTo', cells: cells({ X: '0', Y: '0' }) });
    const it = draw(d).items.find(i => i.kind === 'path' && i.fill) as DrawPath;
    expect(it.paint).toMatch(/^L [^|]+\|0\.0000 #3A64AC 1\.000\|0\.8200 #4372C4 1\.000$/);
  });
});
