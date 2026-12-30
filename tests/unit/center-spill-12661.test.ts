// @vitest-environment happy-dom
// 【追加 0.12661】Lotus 1-2-3 の中央寄せの長い文字は、片側がふさがっていても、空いた側へはみ出す (src/office-core/sheet-view.ts)
import { describe, expect, it } from 'vitest';
import { readSpreadsheetMl } from '../../src/office-core/ooxml/xmlss';
import { SheetView } from '../../src/office-core/common/sheet-view';

const BOOK = `<?xml version="1.0"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Styles><Style ss:ID="Default"><Font ss:FontName="Arial" ss:Size="11"/></Style>
  <Style ss:ID="c"><Alignment ss:Horizontal="Center"/></Style></Styles>
 <Worksheet ss:Name="S"><Table><Column ss:Width="60" ss:Span="5"/><Row><Cell><Data ss:Type="String">x</Data></Cell><Cell ss:StyleID="c"><Data ss:Type="String">長い表題の文字</Data></Cell></Row><Row><Cell ss:Index="6"><Data ss:Type="Number">1</Data></Cell></Row></Table></Worksheet>
</Workbook>`;
async function secondCell(format?: string) {
  const { wb } = readSpreadsheetMl(BOOK);
  if (format) (wb as any).format = format;
  const sh = await wb.sheets[0].load!();
  const v: any = new SheetView(wb, sh, document.createElement('div'));
  await v.build().catch(() => undefined);
  const td = (v._row(1) as HTMLElement).querySelectorAll('td')[1] as HTMLElement;
  return { v, td, div: td.querySelector('div.cv') as HTMLElement };
}

describe('中央寄せの文字のはみ出し (0.12661)', () => {
  it('Lotus 1-2-3 は、左がふさがっていても右へはみ出す。位置はセルの中央のままで、左の分は切る', async () => {
    const { v, td, div } = await secondCell('lotus');
    const right = v.colPx(3) + v.colPx(4) + v.colPx(5) + v.colPx(6);
    expect(td.classList.contains('ov')).toBe(true);
    expect(div.style.width).toBe((v.colPx(2) + right * 2) + 'px');
    expect(div.style.marginLeft).toBe((-right) + 'px');
    expect(div.style.clipPath).toBe('inset(0 0px 0 ' + right + 'px)');
  });
  it('ほかの形式の表は、これまでどおり両側の狭い方に合わせる', async () => {
    const { td, div } = await secondCell();
    expect(td.classList.contains('ov')).toBe(false);
    expect(div.style.clipPath).toBe('');
  });
});
