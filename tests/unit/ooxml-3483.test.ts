// @vitest-environment happy-dom
// 0.3483 Excel・表の様式 (OOXML を OSS と比べた結果_20261212 の E7・E8・I4・I5)
import { describe, expect, it } from 'vitest';
import { diagonalLinesCss, parseTheme } from '../../src/office-core/common/prelude';
import { defaultXf, readXlsxSheet, readXlsxStyles, sheetLinkTarget } from '../../src/office-core/ooxml/xlsx';
import { diagonalCss } from '../../src/office-core/common/sheet-view';

const xml = (s: string) => new DOMParser().parseFromString(s, 'application/xml');
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const relsText = (rels: Record<string, string>[]) => '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + rels.map(a => '<Relationship' + Object.entries(a).map(([k, v]) => ' ' + k + '="' + v.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;') + '"').join('') + '/>').join('') + '</Relationships>';   // 【追加 0.9914】関係は部品が文字で読む

describe('I5 斜線', () => {
  it('xlsx の diagonalUp・diagonalDown', () => {
    const st = readXlsxStyles(('<styleSheet><borders count="2"><border/><border diagonalUp="true" diagonalDown="1"><left/><right/><top/><bottom/><diagonal style="thin"><color rgb="FFFF0000"/></diagonal></border></borders>'
      + '<cellXfs count="2"><xf borderId="0"/><xf borderId="1"><alignment shrinkToFit="true" horizontal="distributed"/></xf></cellXfs></styleSheet>'));
    const b = st.xfs[1].border!;
    expect(b.up).toEqual({ style: 'thin', color: '#FF0000' });
    expect(b.down).toEqual({ style: 'thin', color: '#FF0000' });
    expect(st.xfs[0].border && st.xfs[0].border.up).toBeFalsy();
    // E7 shrinkToFit="true" も真
    expect(st.xfs[1].align!.shrink).toBe(true);
  });
  it('向きだけで斜線の無い枠は引かない', () => {
    const st = readXlsxStyles(('<styleSheet><borders count="1"><border diagonalUp="1"><diagonal/></border></borders><cellXfs count="1"><xf borderId="0"/></cellXfs></styleSheet>'));
    expect(st.xfs[0].border!.up).toBeUndefined();
  });
  it('背景の線: up は to bottom right、down は to top right', () => {
    expect(diagonalCss({ style: 'thin', color: '#FF0000' }, null)).toMatch(/^linear-gradient\(to bottom right, transparent calc\(50% - 0\.6px\), #FF0000/);
    expect(diagonalLinesCss(null, { w: 2, color: '#000' })).toMatch(/^linear-gradient\(to top right/);
    expect(diagonalLinesCss({ w: 1, color: '#000' }, { w: 1, color: '#000' }).split('linear-gradient').length).toBe(3);
  });
});

describe('I4 ブックの中へのリンク', () => {
  it('場所を読む', () => {
    expect(sheetLinkTarget('Sheet2!B3')).toEqual({ sheet: 'Sheet2', r: 3, c: 2 });
    expect(sheetLinkTarget("'出来形 管理'!$AA$10")).toEqual({ sheet: '出来形 管理', r: 10, c: 27 });
    expect(sheetLinkTarget("'It''s'!A1:C4")).toEqual({ sheet: "It's", r: 1, c: 1 });
    expect(sheetLinkTarget('集計')).toEqual({ sheet: '集計', r: 0, c: 0 });
    expect(sheetLinkTarget('A5')).toEqual({ sheet: null, r: 5, c: 1 });
  });
  it('関係 ID の無い location は "#" + 場所、外へのリンクは URL#場所', async () => {
    const rel = (a: Record<string, string>) => ({ getAttribute: (k: string) => (k in a ? a[k] : null) });
    const rels = [{ Id: 'r1', Type: 'http://x/hyperlink', Target: 'https://example.invalid/a', TargetMode: 'External' }];
    const relDoc = { getElementsByTagNameNS: () => rels.map(rel), getElementsByTagName: () => rels.map(rel) };
    const sheet = '<worksheet xmlns:r="' + R_NS + '"><sheetData/><hyperlinks><hyperlink ref="A1" location="Sheet2!B3"/><hyperlink ref="A2" r:id="r1" location="top"/></hyperlinks></worksheet>';
    const sheetDoc = () => { const d = xml(sheet); for (const h of Array.from(d.getElementsByTagName('hyperlink'))) { const v = h.getAttribute('r:id'); if (v !== null) { h.removeAttribute('r:id'); h.setAttributeNS(R_NS, 'r:id', v); } } return d; };
    const z: any = { xml: async (p: string) => (p.endsWith('.rels') ? relDoc : sheetDoc()), text: async (p: string) => (p.endsWith('.rels') ? relsText(rels) : sheet), bytes: async () => null, size: () => 0 };
    const styles = { xfs: [defaultXf()], defaultFont: { name: 'x', sz: 11 }, indexed: null };
    const sh = await readXlsxSheet(z, 'xl/worksheets/sheet1.xml', [], parseTheme(null), styles, { get: async () => null }, false);
    expect(sh.links.get('1,1')).toBe('#Sheet2!B3');
    expect(sh.links.get('2,1')).toBe('https://example.invalid/a#top');
  });
});
