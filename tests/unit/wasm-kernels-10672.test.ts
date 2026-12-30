// @vitest-environment happy-dom
// 【追加 0.10672】Excel のシートの図の部品の読み (xlsx.ts の readSheetDrawing) を rust/kernels/src/dml_sp.rs の xlsx_drawing にした。
// 0.10671 の TypeScript (tests/unit/ref/xlsx-drawing-ts.ts に凍結) と、図の位置 (from・to・ext・pos) と、描いた要素 (HTML) が同じになるかを、
// 作った部品 (tests/unit/xlsx-drawing-gen.ts) で比べる。要素の木の字そのもの (xmlns の属性も入る) は Chromium で比べる。回数は KERNELS_FUZZ
import { beforeAll, describe, expect, test } from 'vitest';
import { Dml } from '../../src/office-core/dml/render';
import { readXlsxSheet } from '../../src/office-core/ooxml/xlsx';
import { parseTheme } from '../../src/office-core/common/prelude';
import { RefDml } from './ref/dml-render-ts';
import { refSheetDrawing } from './ref/xlsx-drawing-ts';
import { presetNames } from '../../src/office-core/dml/geom';
import { drawingGen } from './xlsx-drawing-gen';
import { spGen } from './dml-sp-gen';
import { fixNs, patchHappyDom, zipOf } from './xlsx-gen';
import { canonIds } from './dml-node-help';
import type { OfficeMedia, OfficeRel } from '../../src/office-core/common/prelude';

const N = Number(process.env.KERNELS_FUZZ || 300);
const rels = new Map<string, OfficeRel>([['rId1', { type: 'image', target: 'a.png', external: false } as OfficeRel]]);
const media = { get: async (t: string) => (t === 'a.png' ? { url: 'blob:a', kind: 'png' } : null) } as unknown as OfficeMedia;
beforeAll(() => patchHappyDom());

const WB = '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>';
const WBR = '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>';
const WS = '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetData/><drawing r:id="rId1"/></worksheet>';
const WSR = '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/></Relationships>';

const styles = { xfs: [], defaultFont: { name: 'x', sz: 11 }, indexed: null } as any;
const sheet = (parts: Record<string, string>) => readXlsxSheet(zipOf(parts, true), 'xl/worksheets/sheet1.xml', [], parseTheme(null), styles, media, false);
describe('Excel のシートの図の部品の読みを rust/kernels に (0.10672)', () => {
  test('作った部品で 0.10671 の TypeScript と同じ位置・同じ図', async () => {
    const names = presetNames();
    let fails = 0, drawn = 0, skipped = 0;
    const ex: string[] = [];
    for (let i = 0; i < N; i++) {
      const xml = drawingGen(i, names);
      const parts = { 'xl/workbook.xml': WB, 'xl/_rels/workbook.xml.rels': WBR, 'xl/worksheets/sheet1.xml': WS, 'xl/worksheets/_rels/sheet1.xml.rels': WSR, 'xl/drawings/drawing1.xml': xml };
      // happy-dom は Chromium が読める文書の一部を壊れていると見る (parsererror を足す)。その文書は Chromium の突き合わせに任せる
      if (new DOMParser().parseFromString(xml, 'application/xml').getElementsByTagName('parsererror').length) { skipped++; continue; }
      const ref = refSheetDrawing(xml, 'x');
      for (const d of ref) fixNs(d.node.ownerDocument);
      const got = (await sheet(parts)).drawings;
      const pos = (x: any) => ({ kind: x.kind, from: x.from, to: x.to, ext: x.ext, pos: x.pos });
      try { expect(got.map(pos)).toEqual(ref.map(pos)); } catch (e) { fails++; if (ex.length < 2) ex.push('i=' + i + ' 位置\n' + String(e).slice(0, 600) + '\n' + xml); continue; }
      const theme = spGen(i).theme;
      for (let j = 0; j < ref.length; j++) {
        const box = { x: i % 7, y: 3.25, w: [100, 33.3, 640][j % 3], h: [80, 7.77, 480][i % 3] };
        const ctx = () => ({ theme, rels, media, defaultSz: 11, defaultFont: 'X' });
        const a = canonIds((await RefDml.render(ref[j].node, box, ctx()))?.outerHTML ?? 'null');
        const b = canonIds((await Dml.renderTree(got[j].tree!, box, ctx()))?.outerHTML ?? 'null');
        if (b !== 'null') drawn++;
        if (a !== b) { fails++; if (ex.length < 2) { let k = 0; while (a[k] === b[k]) k++; ex.push('i=' + i + ' j=' + j + '\n' + a.slice(Math.max(0, k - 200), k + 200) + '\n≠\n' + b.slice(Math.max(0, k - 200), k + 200) + '\n' + xml); } }
      }
    }
    expect(ex).toEqual([]);
    expect(fails).toBe(0);
    expect(drawn).toBeGreaterThan(N / 2);
    expect(skipped).toBeLessThan(N / 5);
  });
  test('根から壊れた部品は前と同じ知らせ', async () => {
    const parts = { 'xl/workbook.xml': WB, 'xl/_rels/workbook.xml.rels': WBR, 'xl/worksheets/sheet1.xml': WS, 'xl/worksheets/_rels/sheet1.xml.rels': WSR, 'xl/drawings/drawing1.xml': '<a' };
    await expect(sheet(parts)).rejects.toThrow('xl/drawings/drawing1.xml を読めませんでした (XML として壊れています)。');
    expect(() => refSheetDrawing('<a', 'xl/drawings/drawing1.xml')).toThrow('xl/drawings/drawing1.xml を読めませんでした (XML として壊れています)。');
  });
});
