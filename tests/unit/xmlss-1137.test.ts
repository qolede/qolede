// @vitest-environment happy-dom
// 【追加 0.1137】Excel の XML スプレッドシート 2003 (src/office-core/xmlss.ts)。見本はここで組み立てる。
import { describe, expect, it } from 'vitest';
import { isSpreadsheetMl, readSpreadsheetMl } from '../../src/office-core/ooxml/xmlss';
import { xmlssBorder, xmlssDateSerial, xmlssFormulaText } from './ref/xmlss-ts';   // 【変更 0.9839】小さな読みは rust/kernels に移した (凍結した TS と突き合わせるのは wasm-kernels-9839)
import { officeXmlKindOf } from '../../src/office-core/ooxml/flat-opc';
import { openOfficeFile } from '../../src/office-core/office-open';

const BOOK = `<?xml version="1.0"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:o="urn:schemas-microsoft-com:office:office"
 xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet" xmlns:html="http://www.w3.org/TR/REC-html40">
 <DocumentProperties xmlns="urn:schemas-microsoft-com:office:office"><Title>表題</Title><Author>作成者</Author><Created>2026-12-05T01:02:03Z</Created></DocumentProperties>
 <ExcelWorkbook xmlns="urn:schemas-microsoft-com:office:excel"><ActiveSheet>1</ActiveSheet></ExcelWorkbook>
 <Styles>
  <Style ss:ID="Default" ss:Name="Normal"><Alignment ss:Vertical="Center"/><Font ss:FontName="ＭＳ Ｐゴシック" ss:Size="11"/></Style>
  <Style ss:ID="s1"><Font ss:Bold="1" ss:Color="#FF0000"/><Interior ss:Color="#FFFF00" ss:Pattern="Solid"/>
   <Borders><Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="2"/><Border ss:Position="Left" ss:LineStyle="Dash" ss:Weight="1"/></Borders></Style>
  <Style ss:ID="s2" ss:Parent="s1"><Alignment ss:Horizontal="Center" ss:WrapText="1" ss:Rotate="-45"/><NumberFormat ss:Format="Short Date"/></Style>
  <Style ss:ID="s3"><NumberFormat ss:Format="0.0"/></Style>
 </Styles>
 <Worksheet ss:Name="隠し"><Table/><WorksheetOptions xmlns="urn:schemas-microsoft-com:office:excel"><Visible>SheetHidden</Visible></WorksheetOptions></Worksheet>
 <Worksheet ss:Name="表">
  <Table ss:DefaultColumnWidth="54" ss:DefaultRowHeight="13.5">
   <Column ss:Width="96"/><Column ss:Index="3" ss:Span="1" ss:Hidden="1"/>
   <Row ss:Height="18">
    <Cell ss:MergeAcross="1" ss:StyleID="s1"><Data ss:Type="String">見出し</Data></Cell>
    <Cell ss:StyleID="s3"><Data ss:Type="Number">3.25</Data></Cell>
    <Cell ss:Index="6" ss:StyleID="s2"><Data ss:Type="DateTime">2024-04-01T00:00:00.000</Data></Cell>
   </Row>
   <Row ss:Index="4">
    <Cell ss:Formula="=R[-3]C[2]*2"><Data ss:Type="Number">6.5</Data></Cell>
    <Cell ss:MergeDown="2"><ss:Data ss:Type="String" xmlns="http://www.w3.org/TR/REC-html40"><B>太</B>普通<Font html:Color="#0000FF">青</Font></ss:Data></Cell>
    <Cell ss:HRef="https://example.com/"><Data ss:Type="Boolean">1</Data></Cell>
    <Cell><Data ss:Type="Error">#DIV/0!</Data></Cell>
   </Row>
  </Table>
  <WorksheetOptions xmlns="urn:schemas-microsoft-com:office:excel"><FreezePanes/><SplitHorizontal>1</SplitHorizontal><SplitVertical>2</SplitVertical><DoNotDisplayGridlines/></WorksheetOptions>
 </Worksheet>
</Workbook>`;

describe('XML スプレッドシート 2003 (0.1137)', () => {
  it('見分ける', () => {
    expect(isSpreadsheetMl(BOOK)).toBe(true);
    expect(isSpreadsheetMl('<?xml version="1.0"?><INDEX/>')).toBe(false);
    expect(officeXmlKindOf(new TextEncoder().encode(BOOK))).toBe('xmlss');
  });
  it('日付・数式・罫線の小道具', () => {
    expect(xmlssDateSerial('2024-04-01T00:00:00.000')).toBe(45383);
    expect(xmlssDateSerial('1900-01-01T00:00:00')).toBe(1);
    expect(xmlssDateSerial('1900-03-01T12:00:00')).toBe(61.5);
    expect(xmlssDateSerial('1899-12-31T06:00:00.000')).toBe(0.25);
    expect(xmlssFormulaText('=R[-3]C[2]*2+SUM(R1C1:R2C3)+"RC"', 4, 1)).toBe('=C1*2+SUM($A$1:$C$2)+"RC"');
    expect(xmlssFormulaText('=RC[-1]', 5, 3)).toBe('=B5');
    expect(xmlssBorder('Continuous', null, null)).toEqual({ style: 'hair', color: '#000000' });
    expect(xmlssBorder('Continuous', '3', '#FF0000')).toEqual({ style: 'thick', color: '#FF0000' });
    expect(xmlssBorder('Dash', '2', null)!.style).toBe('mediumDashed');
    expect(xmlssBorder('None', '1', null)).toBeNull();
  });
  it('ブックとシートを読む', async () => {
    const { wb, props } = readSpreadsheetMl(BOOK);
    expect(props.title).toBe('表題');
    expect(props.creator).toBe('作成者');
    expect(wb.sheets.map(s => [s.name, s.state])).toEqual([['隠し', 'hidden'], ['表', 'visible']]);
    expect(wb.active).toBe(1);
    expect(wb.defaultFont.name).toBe('ＭＳ Ｐゴシック');
    const sh = await wb.sheets[1].load!();
    expect(sh.freeze).toEqual({ rows: 1, cols: 2 });
    expect(sh.showGrid).toBe(false);
    expect(sh.cols[0].min).toBe(1);
    expect(sh.cols[1]).toMatchObject({ min: 3, max: 4, hidden: true });
    expect(sh.rows.get(1)!.ht).toBe(18);
    const r1 = sh.rows.get(1)!.cells;
    expect(r1.get(1)!.v).toBe('見出し');
    expect(r1.get(3)!.v).toBe(3.25);   // 結合の次 (C 列)
    expect(wb.xfs[r1.get(3)!.s].fmt).toBe('0.0');
    expect(r1.get(6)!.v).toBe(45383);
    const x2 = wb.xfs[r1.get(6)!.s];
    expect(x2.fmt).toBe('yyyy/m/d');
    expect(x2.fill).toBe('#FFFF00');   // 親 (s1) から
    expect(x2.font!.b).toBe(true);
    expect(x2.font!.color).toBe('#FF0000');
    expect(x2.align).toMatchObject({ h: 'center', v: 'center', wrap: true, rot: 135 });
    expect(x2.border!.t!.style).toBe('medium');
    expect(x2.border!.l!.style).toBe('dashed');
    expect(sh.merges).toContainEqual({ r1: 1, c1: 1, r2: 1, c2: 2 });
    expect(sh.merges).toContainEqual({ r1: 4, c1: 2, r2: 6, c2: 2 });
    const r4 = sh.rows.get(4)!.cells;
    expect(r4.get(1)).toMatchObject({ v: 6.5, f: '=C1*2' });
    expect(r4.get(2)!.v).toBe('太普通青');
    expect(r4.get(2)!.rich!.map(r => [r.text, r.font!.b, r.font!.color])).toEqual([['太', true, null], ['普通', false, null], ['青', false, '#0000FF']]);
    expect(r4.get(3)).toMatchObject({ v: true, t: 'b' });
    expect(sh.links.get('4,3')).toBe('https://example.com/');
    expect(r4.get(4)).toMatchObject({ v: '#DIV/0!', t: 'e' });
  });
  it('OfficeCore で表として開ける', async () => {
    const u8 = new TextEncoder().encode(BOOK);
    const doc = await openOfficeFile(new File([u8], 'a.xml'), u8.buffer as ArrayBuffer);
    expect(doc.kind).toBe('sheet');
    expect(doc.format).toBe('xmlss');
    doc.destroy();
  });
});
