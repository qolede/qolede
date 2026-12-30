// @vitest-environment happy-dom
// 【追加 0.13091】内蔵の表の表示で、列の幅を超えて桁が切れる数は ### にする
import { expect, test } from 'vitest';
import { readSpreadsheetMl } from '../../src/office-core/ooxml/xmlss';
import { SheetView } from '../../src/office-core/common/sheet-view';

const BOOK = `<?xml version="1.0"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Styles><Style ss:ID="Default"><Font ss:FontName="Arial" ss:Size="11"/></Style>
  <Style ss:ID="n"><NumberFormat ss:Format="#,##0.00"/></Style>
  <Style ss:ID="s"><NumberFormat ss:Format="#,##0.00"/><Alignment ss:ShrinkToFit="1"/></Style></Styles>
 <Worksheet ss:Name="S"><Table><Column ss:Width="40" ss:Span="5"/><Row>
  <Cell ss:StyleID="n"><Data ss:Type="Number">123456789</Data></Cell>
  <Cell ss:StyleID="n"><Data ss:Type="Number">1</Data></Cell>
  <Cell ss:StyleID="s"><Data ss:Type="Number">123456789</Data></Cell>
  <Cell><Data ss:Type="Number">123456789012</Data></Cell>
  <Cell><Data ss:Type="Number">1.23456789012</Data></Cell>
  <Cell><Data ss:Type="String">abcdefghijklmnop</Data></Cell>
 </Row></Table></Worksheet>
</Workbook>`;

test('Excel の数だけを ### にする', async () => {
  HTMLCanvasElement.prototype.getContext = (() => ({ font: '', measureText: (t: string) => ({ width: t.length * 7 }) })) as never;
  const texts = async (format: string) => {
    const { wb } = readSpreadsheetMl(BOOK);
    wb.format = format as typeof wb.format;
    const v: any = new SheetView(wb, await wb.sheets[0].load!(), document.createElement('div'));
    await v.build().catch(() => undefined);
    return [...v._row(1).querySelectorAll('td div.cv')].map(d => (d as HTMLElement).textContent);
  };
  const x = await texts('xlsx');
  expect(x[0]).toMatch(/^#+$/);
  expect(x[1]).toBe('1.00');
  expect(x[2]).toBe('123,456,789.00');
  expect(x[3]).toMatch(/^#+$|E\+/);
  expect(x[4]).not.toMatch(/^#+$/);
  expect(x[5]).toBe('abcdefghijklmnop');
  expect((await texts('fods'))[0]).toBe('123,456,789.00');
});
