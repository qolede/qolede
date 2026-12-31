// @vitest-environment happy-dom
// Visio の図形集の一覧の試験。中身は架空の最小の物。
import { readVsx } from '../../src/office-core/visio/vsx';
import { openOfficeFile } from '../../src/office-core/office-open';
import { describe, expect, test } from 'vitest';
import type { VDoc, VMaster, VShape } from '../../src/office-core/visio/model';
import { renderVisio } from '../../src/office-core/visio/render';
import { itemsBox, stencilPages } from '../../src/office-core/visio/stencil';

const cells = (o: Record<string, string>) => new Map(Object.entries(o));
function square(id: number): VShape {
  const rows = new Map([['MoveTo', 0, 0], ['LineTo', 1, 0], ['LineTo', 1, 1], ['LineTo', 0, 0]].map(([t, x, y], i) => [String(i + 1), { t: String(t), del: false, cells: cells({ X: String(x), Y: String(y) }) }]));
  return { id, type: 'Shape', master: null, masterShape: null, lineStyle: null, fillStyle: null, textStyle: null, text: null, children: [], foreign: null,
    cells: cells({ PinX: '0.5', PinY: '0.5', Width: '1', Height: '1', LocPinX: '0.5', LocPinY: '0.5' }),
    sections: new Map([['Geometry:0', { n: 'Geometry', ix: '0', del: false, cells: new Map(), rows }]]) };
}
const master = (id: number, name: string, shapes: VShape[]): VMaster => ({ id, name, shapes, byId: new Map() });

describe('Visio の図形集の一覧', () => {
  test('絵が無くても名前は出す。隠すマスターは出さない', () => {
    const doc: VDoc = { pages: [], masters: new Map([[1, master(1, '名前だけ', [])], [2, { ...master(2, '隠す', [square(1)]), hidden: true }]]), styles: new Map(), colors: [], fonts: new Map(), theme: null };
    const p = stencilPages(doc, { maxItems: 10 }).pages[0]();
    expect(p.items.map(x => x.kind === 'text' && x.paras[0].runs[0].text)).toEqual(['名前だけ']);
  });
  test('図形を描けないマスターはアイコンを出す', () => {
    const icon = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>');
    const doc: VDoc = { pages: [], masters: new Map([[1, { ...master(1, '絵札', []), icon }]]), styles: new Map(), colors: [], fonts: new Map(), theme: null };
    const p = stencilPages(doc, { maxItems: 10 }).pages[0]();
    expect(p.items.filter(x => x.kind === 'image').map(x => x.kind === 'image' && [x.imgKind, x.w, x.h])).toEqual([['svg', 64, 64]]);
  });
  test('絵にできない画像だけのマスターはアイコンに替える', async () => {
    const bad: VShape = { ...square(1), type: 'Foreign', sections: new Map(), foreign: { bytes: new Uint8Array([1, 2, 3, 4]), kind: 'emf' } };
    const icon = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>');
    const doc: VDoc = { pages: [], masters: new Map([[1, { ...master(1, '画像', [bad]), icon }]]), styles: new Map(), colors: [], fonts: new Map(), theme: null };
    const { names, pages } = stencilPages(doc, { maxItems: 10 }), host = document.createElement('div');
    await renderVisio(pages, names, host, [], []);
    expect(host.querySelectorAll('.ofd-noimg').length).toBe(0);
    expect(host.querySelectorAll('image').length).toBe(1);
  });
  test('マスターの絵と名前を 24 個ずつのページに並べる', async () => {
    const list = Array.from({ length: 26 }, (_, i) => master(i, i === 1 ? '' : '見本' + i, [square(i + 1)]));
    const doc: VDoc = { pages: [], masters: new Map([...list, master(99, '', [])].map(m => [m.id, m])), styles: new Map(), colors: [], fonts: new Map(), theme: null };
    const s = stencilPages(doc, { maxItems: 1000 });
    expect(s.names).toEqual(['図形の一覧 1〜24', '図形の一覧 25〜26']);
    const p = s.pages[0]();
    const groups = p.items.filter(x => x.kind === 'group');
    expect(groups.length).toBe(24);
    // 1 インチ (96 px) の見本は、枠の高さ 116 px に合わせて大きくする
    const g = groups[0] as Extract<typeof p.items[number], { kind: 'group' }>, box = itemsBox(g.items)!;
    expect(g.m[0]).toBeCloseTo(116 / (box[3] - box[1]), 5);
    const host = document.createElement('div');
    await renderVisio(s.pages, s.names, host, { push() {}, closed: false } as never, []);
    expect(host.querySelectorAll('g[transform^="matrix"]').length).toBe(26);
    for (const t of ['見本0', '図形 2', '見本25']) expect(host.textContent).toContain(t);
    expect(host.textContent).not.toContain('図形 27');
  });
});

describe('Visio の XML の図形集 (.vsx)', () => {
  const ico = Buffer.from([0, 0, 1, 0, 1, 0, 32, 32, 16, 0]).toString('base64');
  const xml = `<?xml version="1.0"?><VisioDocument xmlns="http://schemas.microsoft.com/visio/2003/core"><Masters>
    <Master ID="0" NameU="Box" Name="箱"><Icon>\n ${ico}\n </Icon></Master>
    <Master ID="1" NameU="Only"/><Master ID="2" Name="隠す" Hidden="1"/></Masters></VisioDocument>`;
  test('名前とアイコンの一覧にする。隠すマスターは出さない', async () => {
    const d = await openOfficeFile(new File([xml], 'a.vsx'));
    const host = document.createElement('div');
    await (d as { render(h: HTMLElement): Promise<unknown> }).render(host);
    expect(host.textContent).toContain('箱');
    expect(host.textContent).toContain('Only');
    expect(host.textContent).not.toContain('隠す');
    expect(host.querySelectorAll('image').length).toBe(1);
  });
  test('要素で書いた図形を描く', async () => {
    const line = (t: string, ix: number, x: number, y: number) => `<${t} IX="${ix}"><X>${x}</X><Y>${y}</Y></${t}>`;
    const shape = `<Shape ID="5" Type="Shape"><XForm><PinX>0.5</PinX><PinY>0.5</PinY><Width>1</Width><Height>1</Height><LocPinX>0.5</LocPinX><LocPinY>0.5</LocPinY></XForm>`
      + `<Geom IX="0"><NoFill>0</NoFill>${line('MoveTo', 1, 0, 0)}${line('LineTo', 2, 1, 0)}${line('LineTo', 3, 1, 1)}${line('LineTo', 4, 0, 0)}</Geom></Shape>`;
    const { doc } = await readVsx(`<VisioDocument xmlns="http://schemas.microsoft.com/visio/2003/core"><Masters><Master ID="2" Name="三角"><Shapes>${shape}</Shapes></Master></Masters></VisioDocument>`);
    const p = stencilPages(doc, { maxItems: 100 }).pages[0]();
    const group = p.items.find(x => x.kind === 'group');
    expect(group?.kind === 'group' && group.items.some(x => x.kind === 'path')).toBe(true);
  });
  test('図面の .vdx は読まない', async () => {
    await expect(openOfficeFile(new File([xml], 'a.vdx'))).rejects.toThrow();
  });
});
