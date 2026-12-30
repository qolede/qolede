// @vitest-environment happy-dom
// 【追加 0.651】0.630 の広範囲詳細レビュー (reports/コードレビュー_Qolédé0630_広範囲詳細_20261107.md) の W01・W02・W03。表 (XLSX・CSV)。
// 入力はレビューの台本 (reports/review-0630-wide-check.cjs) と同じ形。
import { describe, expect, test } from 'vitest';
import { parseTheme } from '../../src/office-core/common/prelude';
import { defaultXf, readXlsxSheet } from '../../src/office-core/ooxml/xlsx';
import { xsdBool } from './ref/xlsx-ts';   // 【変更 0.9915】読みは部品 (xlsx.rs の xsd_bool) に移した。0.9914 までのもので試す
import { parseDelimited } from '../../src/office-core/office-open';

const xml = (s: string) => new DOMParser().parseFromString(s, 'application/xml');
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
/** 部品の名前 → XML の小さな書庫の代わり。関係 (rels) は happy-dom が名前空間付きの要素を拾わないので、要素の代わりを渡す */
const relsText = (rels: Record<string, string>[]) => '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + rels.map(a => '<Relationship' + Object.entries(a).map(([k, v]) => ' ' + k + '="' + v.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;') + '"').join('') + '/>').join('') + '</Relationships>';   // 【追加 0.9914】関係は部品が文字で読む
function zipOf(sheet: string, rels: Record<string, string>[] = []): any {
  const rel = (a: Record<string, string>) => ({ getAttribute: (k: string) => (k in a ? a[k] : null) });
  const relDoc = { getElementsByTagNameNS: () => rels.map(rel), getElementsByTagName: () => rels.map(rel) };
  // happy-dom の DOMParser は属性の名前空間を付けないので、r:id を名前空間付きで付け直す
  const sheetDoc = () => {
    const d = xml(sheet);
    for (const h of Array.from(d.getElementsByTagName('hyperlink'))) {
      const v = h.getAttribute('r:id');
      if (v !== null) { h.removeAttribute('r:id'); h.setAttributeNS(R_NS, 'r:id', v); }
    }
    return d;
  };
  return {
    xml: async (p: string) => (p.endsWith('.rels') ? relDoc : p === 'xl/worksheets/sheet1.xml' ? sheetDoc() : null),
    text: async (p: string) => (p.endsWith('.rels') ? relsText(rels) : p === 'xl/worksheets/sheet1.xml' ? sheet : null),
    bytes: async () => null,
    size: () => 0,   // 【追加 0.904】シートの大きさ (小さなシートは丸ごと解析する)
  };
}
const styles = { xfs: [defaultXf(), defaultXf(), defaultXf()], defaultFont: { name: 'x', sz: 11 }, indexed: null };
const media: any = { get: async () => null };
const read = (sheet: string, rels: Record<string, string>[] = []) => readXlsxSheet(zipOf(sheet, rels), 'xl/worksheets/sheet1.xml', [], parseTheme(null), styles, media, false);
const ws = (body: string) => '<worksheet xmlns:r="' + R_NS + '">' + body + '</worksheet>';

describe('W01 XLSX のリンクの範囲がシートの外なら、そのリンクだけ飛ばす', () => {
  const link = [{ Id: 'r1', Type: 'http://x/hyperlink', Target: 'https://example.invalid/', TargetMode: 'External' }];
  test('行が 2^53 のリンクでも終わり、ほかのリンクは残す', async () => {
    const sh = await read(ws('<sheetData/><hyperlinks><hyperlink ref="A9007199254740992" r:id="r1"/><hyperlink ref="B2" r:id="r1"/></hyperlinks>'), link);
    expect([...sh.links.keys()]).toEqual(['2,2']);
  });
  test('範囲の外・桁の多すぎる列も飛ばす。シートの端を越える範囲は端までにする', async () => {
    const sh = await read(ws('<sheetData/><hyperlinks><hyperlink ref="A1048577" r:id="r1"/><hyperlink ref="ZZZZZZZZ1" r:id="r1"/>' +
      '<hyperlink ref="A1048575:A1048599" r:id="r1"/></hyperlinks>'), link);
    expect([...sh.links.keys()]).toEqual(['1048575,1', '1048576,1']);
  });
  test('普通の範囲は今までどおり (1 つのリンクで最大 1,001 行 × 101 列)', async () => {
    const sh = await read(ws('<sheetData/><hyperlinks><hyperlink ref="A1:B3" r:id="r1"/></hyperlinks>'), link);
    expect(sh.links.size).toBe(6);
  });
});

describe('W02 CSV のセルの数の上限は、セルを足すたびに確かめる', () => {
  test('上限を超える行は入れずに止め、cut を立てる (1 行の中・最後の行・改行なしでも)', () => {
    expect(parseDelimited('a,b,c,d', ',', 3)).toEqual({ rows: [], cut: true });
    expect(parseDelimited('a,b,c,d\n', ',', 3)).toEqual({ rows: [], cut: true });
    expect(parseDelimited('a,b\nc,d\n', ',', 3)).toEqual({ rows: [['a', 'b']], cut: true });
    expect(parseDelimited('a,b,', ',', 2)).toEqual({ rows: [], cut: true });   // 末尾のカンマの空のセルも数える
  });
  test('上限ちょうど・上限より少ないときは全部読み、cut は立てない', () => {
    expect(parseDelimited('a,b\nc', ',', 3)).toEqual({ rows: [['a', 'b'], ['c']], cut: false });
    expect(parseDelimited('a,b\r\nc,d\r\n', ',', 4)).toEqual({ rows: [['a', 'b'], ['c', 'd']], cut: false });
    expect(parseDelimited('"x\ny",b', ',', 2)).toEqual({ rows: [['x\ny', 'b']], cut: false });
  });
  test('台帳の上限 (300 万) で、カンマ 300 万個の 1 行は 300 万 1 セルにならない', () => {
    const r = parseDelimited(','.repeat(3000000), ',', 3000000);
    expect(r.cut).toBe(true);
    expect(r.rows.reduce((a, x) => a + x.length, 0)).toBeLessThanOrEqual(3000000);
  });
});

describe('W03 XLSX の boolean の属性は "1" と "true" を同じに読む', () => {
  test('xsdBool', () => {
    expect(['1', 'true', ' true ', '0', 'false', '', 'yes', null, undefined].map(v => xsdBool(v, false))).toEqual([true, true, true, false, false, false, false, false, false]);
    expect(xsdBool(null, true)).toBe(true);
    expect(xsdBool('false', true)).toBe(false);
  });
  test('zeroHeight・customFormat・hidden', async () => {
    for (const v of ['1', 'true']) {
      const sh = await read(ws('<sheetFormatPr zeroHeight="' + v + '"/><cols><col min="1" max="1" hidden="' + v + '"/></cols>' +
        '<sheetData><row r="1" s="2" customFormat="' + v + '" hidden="' + v + '"/></sheetData>'));
      expect(sh.zeroHeight).toBe(true);
      expect(sh.cols[0].hidden).toBe(true);
      const row = sh.rows.get(1);
      expect(row && row.s).toBe(2);
      expect(row && row.hidden).toBe(true);
    }
    for (const v of ['0', 'false']) {
      const sh = await read(ws('<sheetFormatPr zeroHeight="' + v + '"/><sheetData><row r="1" s="2" customFormat="' + v + '"/></sheetData>'));
      expect(sh.zeroHeight).toBe(false);
      expect(sh.rows.get(1)?.s).toBeNull();
    }
  });
});
