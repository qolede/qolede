// @vitest-environment happy-dom
// 【追加 0.1139】内蔵の表の表示で「選択範囲内で中央」を、右に続く同じ揃えの空のセルまでの幅の真ん中に置く (src/office-core/sheet-view.ts)
import { describe, expect, it } from 'vitest';
import { readSpreadsheetMl } from '../../src/office-core/ooxml/xmlss';
import { SheetView } from '../../src/office-core/common/sheet-view';

const BOOK = (row: string) => `<?xml version="1.0"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Styles><Style ss:ID="Default"><Font ss:FontName="Arial" ss:Size="11"/></Style>
  <Style ss:ID="cc"><Alignment ss:Horizontal="CenterAcrossSelection" ss:WrapText="1"/></Style></Styles>
 <Worksheet ss:Name="S"><Table><Column ss:Width="60" ss:Span="5"/>${row}<Row><Cell ss:Index="6"><Data ss:Type="Number">1</Data></Cell></Row></Table></Worksheet>
</Workbook>`;
async function firstDiv(row: string) {
  const { wb } = readSpreadsheetMl(BOOK(row));
  const sh = await wb.sheets[0].load!();
  const v: any = new SheetView(wb, sh, document.createElement('div'));
  await v.build().catch(() => undefined);
  const tr: HTMLElement = v._row(1);
  const td = tr.querySelectorAll('td')[0] as HTMLElement;
  return { v, td, div: td.querySelector('div.cv') as HTMLElement };
}

describe('選択範囲内で中央 (0.1139)', () => {
  it('右に続く同じ揃えの空のセル (B・C) までを 1 つの幅にする。揃えの違うセル (D) で止まる', async () => {
    const { v, td, div } = await firstDiv('<Row><Cell ss:StyleID="cc"><Data ss:Type="String">見出し</Data></Cell><Cell ss:StyleID="cc"/><Cell ss:StyleID="cc"/><Cell/></Row>');
    expect(td.classList.contains('ov')).toBe(true);
    expect(div.style.width).toBe((v.colPx(1) + v.colPx(2) + v.colPx(3)) + 'px');
    expect(div.style.justifyContent).toBe('center');
  });
  it('右のセルに値があればそこで止まる (そのセルの中の中央)', async () => {
    const { td, div } = await firstDiv('<Row><Cell ss:StyleID="cc"><Data ss:Type="String">見出し</Data></Cell><Cell ss:StyleID="cc"><Data ss:Type="String">x</Data></Cell></Row>');
    expect(td.classList.contains('ov')).toBe(false);
    expect(div.style.width).toBe('');
    expect(div.style.justifyContent).toBe('center');
  });
});
