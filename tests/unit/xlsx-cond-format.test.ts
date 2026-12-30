// @vitest-environment happy-dom
// 0.14011 Excel の条件付き書式 (ECMA-376 Part 1 の 18.3.1.18) を簡易表示に当てる
import { describe, expect, it } from 'vitest';
import { buildZip } from '../fixtures/zip-make.mjs';
import { openZip } from '../../src/office-core/common/prelude';
import { SheetView } from '../../src/office-core/common/sheet-view';
import { readXlsx } from '../../src/office-core/ooxml/xlsx';
import { makeCondFormat } from '../../src/office-core/ooxml/xlsx-cf';

const sample = new DOMParser().parseFromString('<a><b/></a>', 'application/xml');
for (const proto of [Object.getPrototypeOf(sample), Object.getPrototypeOf(sample.documentElement), Document.prototype, Element.prototype] as any[]) {
  const orig = proto.getElementsByTagNameNS;
  proto.getElementsByTagNameNS = function (ns: string, name: string) {
    if (ns !== '*') return orig.call(this, ns, name);
    const out: Element[] = [];
    const walk = (n: Element) => { for (let c = n.firstElementChild; c; c = c.nextElementSibling) { if (c.localName === name) out.push(c); walk(c); } };
    walk(this.documentElement ? this.documentElement.parentNode : this);
    return out;
  };
}
const M = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const B = (s: string) => Buffer.from(s, 'utf8');
export function cfBook() {
  const rows = [1, 2, 3, 4, 5].map(r => `<row r="${r}"><c r="A${r}"><v>${r * 10}</v></c><c r="B${r}" t="str"><v>${r % 2 ? '完了' : '未'}</v></c><c r="C${r}"><v>${r}</v></c><c r="D${r}"><v>${r}</v></c><c r="E${r}"><v>${r}</v></c></row>`).join('');
  const rule = (sq: string, attrs: string, inner: string) => `<conditionalFormatting sqref="${sq}"><cfRule ${attrs}>${inner}</cfRule></conditionalFormatting>`;
  const sheet = `<worksheet xmlns="${M}"><sheetData>${rows}</sheetData>`
    + rule('A1:A5', 'type="cellIs" dxfId="0" priority="1" operator="greaterThan"', '<formula>25</formula>')
    + rule('B1:B5', 'type="expression" dxfId="1" priority="2"', '<formula>AND($B1="完了",MOD(ROW(),2)=1)</formula>')
    + rule('C1:C5', 'type="colorScale" priority="3"', '<colorScale><cfvo type="min"/><cfvo type="max"/><color rgb="FFFFFFFF"/><color rgb="FF000000"/></colorScale>')
    + rule('D1:D5', 'type="dataBar" priority="4"', '<dataBar><cfvo type="min"/><cfvo type="max"/><color rgb="FF638EC6"/></dataBar>')
    + rule('E1:E5', 'type="iconSet" priority="5"', '<iconSet iconSet="3Arrows"><cfvo type="percent" val="0"/><cfvo type="percent" val="33"/><cfvo type="percent" val="67"/></iconSet>')
    + '</worksheet>';
  const styles = `<styleSheet xmlns="${M}"><fonts><font><sz val="11"/></font></fonts><fills><fill/></fills><borders><border/></borders><cellXfs><xf/></cellXfs>`
    + '<dxfs><dxf><font><b/><color rgb="FF9C0006"/></font><fill><patternFill><bgColor rgb="FFFFC7CE"/></patternFill></fill></dxf><dxf><fill><patternFill><bgColor rgb="FFC6EFCE"/></patternFill></fill></dxf></dxfs></styleSheet>';
  const rel = (id: string, type: string, target: string) => `<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"/>`;
  const rels = (s: string) => B('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + s + '</Relationships>');
  const z = buildZip([
    { name: '[Content_Types].xml', data: B('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>') },
    { name: '_rels/.rels', data: rels(rel('rId1', 'officeDocument', 'xl/workbook.xml')) },
    { name: 'xl/workbook.xml', data: B(`<workbook xmlns="${M}" xmlns:r="${REL}"><sheets><sheet name="S" sheetId="1" r:id="rId1" id="rId1"/></sheets></workbook>`) },
    { name: 'xl/_rels/workbook.xml.rels', data: rels(rel('rId1', 'worksheet', 'sheet1.xml') + rel('rId2', 'styles', 'styles.xml')) },
    { name: 'xl/sheet1.xml', data: B(sheet) },
    { name: 'xl/styles.xml', data: B(styles) },
  ]);
  return z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength) as ArrayBuffer;
}

describe('条件付き書式 (18.3.1.18)', () => {
  it('セルの値・式・色の濃淡・データバー・アイコン', async () => {
    const buf = cfBook();
    const wb = await readXlsx((await openZip(buf))!, { urls: { make: () => '', revokeAll: () => {} } as any });
    const v: any = new SheetView(wb, await wb.sheets[0]!.load!(), document.createElement('div'));
    await v.build().catch(() => undefined);
    const rows = [1, 2, 3, 4, 5].map(r => v._row(r) as HTMLElement);
    const td = (r: number, c: number) => rows[r - 1]!.querySelectorAll('td')[c - 1] as HTMLElement;
    expect(td(2, 1).style.fontWeight).toBe('');
    expect(td(3, 1).style.fontWeight).toBe('bold');
    expect(td(3, 1).style.backgroundColor.toLowerCase()).toBe('#ffc7ce');
    expect(td(1, 2).style.backgroundColor.toLowerCase()).toBe('#c6efce');
    expect(td(2, 2).style.backgroundColor).toBe('');
    expect(td(3, 3).style.backgroundColor.toLowerCase()).toBe('#808080');
    expect((td(5, 4).firstElementChild as HTMLElement).style.backgroundImage).toContain('90.0%');
    expect([td(1, 5).textContent, td(5, 5).textContent]).toEqual(['↓1', '↑5']);
  });
  it('上位・平均より上・重複・文字を含む・読めない式', () => {
    const cells = [5, 1, 4, 4, 'abc'].map((v, i) => [i + 1, { ht: null, hidden: false, s: null, cells: new Map([[1, { v, t: typeof v === 'number' ? 'n' : 's', s: 0, rich: null }]]) }] as const);
    const on = (rule: object) => {
      const f = makeCondFormat({ rows: new Map(cells), condFmt: [{ sqref: 'A1:A5', rules: [{ priority: 1, f: [], dxf: { b: true }, ...rule }] }] } as any, false)!;
      return [1, 2, 3, 4, 5].filter(r => f(r, 1));
    };
    expect(on({ type: 'top10', rank: 1 })).toEqual([1]);
    expect(on({ type: 'aboveAverage', above: true })).toEqual([1, 3, 4]);
    expect(on({ type: 'duplicateValues' })).toEqual([3, 4]);
    expect(on({ type: 'containsText', text: 'B' })).toEqual([5]);
    expect(on({ type: 'cellIs', op: 'between', f: ['4', '5'] })).toEqual([1, 3, 4]);
    expect(on({ type: 'expression', f: ['VLOOKUP(A1,B:C,2)=1'] })).toEqual([]);
  });
});
