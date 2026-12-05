// @vitest-environment happy-dom
// 【追加 0.1119】ODF 1.4 の下から上へ読む縦書き (style:writing-mode="bt-lr") と、ODS の数の書式の [DBNum]
import { describe, expect, test } from 'vitest';
import { OfficeCore } from '../../src/office-core/index';
import { readOds } from '../../src/office-core/ods';
import { NumFmt } from '../../src/office-core/numfmt';

const NS = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" ' +
  'xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" ' +
  'xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0"';
async function open(xml: string, name: string) {
  const b = Buffer.from(xml, 'utf8');
  const ab = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
  return OfficeCore.open(new File([ab], name), ab) as Promise<any>;
}
const cellStyle = (name: string, wm: string) => `<style:style style:name="${name}" style:family="table-cell"><style:paragraph-properties style:writing-mode="${wm}"/></style:style>`;

describe('ODS のセル', () => {
  const xml = '<?xml version="1.0" encoding="UTF-8"?><office:document ' + NS + ' office:version="1.4" office:mimetype="application/vnd.oasis.opendocument.spreadsheet"><office:automatic-styles>' +
    cellStyle('ce1', 'bt-lr') + cellStyle('ce2', 'tb-rl') + cellStyle('ce3', 'lr-tb') +
    '</office:automatic-styles><office:body><office:spreadsheet><table:table table:name="S"><table:table-row>' +
    ['ce1', 'ce2', 'ce3'].map(s => `<table:table-cell table:style-name="${s}" office:value-type="string"><text:p>縦</text:p></table:table-cell>`).join('') +
    '</table:table-row></table:table></office:spreadsheet></office:body></office:document>';
  test('bt-lr は左へ 90 度、tb-rl は縦積み、lr-tb は回さない', async () => {
    const wb = await readOds({ content: new DOMParser().parseFromString(xml, 'application/xml'), styles: null, settings: null, media: null, urls: [], format: 'ods' });
    const sh: any = await wb.sheets[0].load!();
    const rot = (c: number) => { const xf = wb.xfs[sh.rows.get(1).cells.get(c).s]; return (xf && xf.align && xf.align.rot) || 0; };
    expect([rot(1), rot(2), rot(3)]).toEqual([90, 255, 0]);
  });
});

describe('ODT の表のセル', () => {
  const NS2 = NS + ' xmlns:xlink="http://www.w3.org/1999/xlink"';
  const xml = '<?xml version="1.0" encoding="UTF-8"?><office:document ' + NS2 + ' office:version="1.4" office:mimetype="application/vnd.oasis.opendocument.text"><office:automatic-styles>' +
    `<style:style style:name="c1" style:family="table-cell"><style:table-cell-properties style:writing-mode="bt-lr"/></style:style>` +
    `<style:style style:name="c2" style:family="table-cell"><style:table-cell-properties style:writing-mode="tb-rl"/></style:style>` +
    '</office:automatic-styles><office:body><office:text><table:table table:name="T"><table:table-column table:number-columns-repeated="2"/><table:table-row>' +
    '<table:table-cell table:style-name="c1"><text:p>下から</text:p></table:table-cell><table:table-cell table:style-name="c2"><text:p>上から</text:p></table:table-cell>' +
    '</table:table-row></table:table></office:text></office:body></office:document>';
  test('bt-lr は縦書きを 180 度回した箱に、tb-rl はそのまま縦書き', async () => {
    const doc = await open(xml, 'a.fodt');
    try {
      const host = document.createElement('div');
      await doc.render(host);
      const tds = [...host.querySelectorAll('td')];
      const a = tds.find(td => td.textContent!.includes('下から'))!, b = tds.find(td => td.textContent!.includes('上から'))!;
      expect(a.style.writingMode).toBe('vertical-rl');
      expect(a.querySelector('.ofd-btlr')?.textContent).toContain('下から');
      expect(b.style.writingMode).toBe('vertical-rl');
      expect(b.querySelector('.ofd-btlr')).toBeNull();
    } finally { doc.destroy(); }
  });
});

describe('ODS の漢数字の書式 (LibreOffice が [DBNum] を書く形)', () => {
  const NSN = NS + ' xmlns:number="urn:oasis:names:tc:opendocument:xmlns:datastyle:1.0"';
  const ns = (name: string, tf: string, ts: string, body: string) => `<number:number-style style:name="${name}" number:language="ja" number:country="JP" number:transliteration-format="${tf}" number:transliteration-style="${ts}">${body}</number:number-style>`;
  const xml = '<?xml version="1.0" encoding="UTF-8"?><office:document ' + NSN + ' office:version="1.4" office:mimetype="application/vnd.oasis.opendocument.spreadsheet"><office:automatic-styles>' +
    ns('N1', '一', 'long', '<number:number number:min-integer-digits="1"/>') +
    ns('N2', '壱', 'long', '<number:number number:min-integer-digits="1"/>') +
    ns('N3', '１', 'short', '<number:number number:min-integer-digits="1" number:grouping="true"/>') +
    ns('N4', '一', 'short', '<number:number number:decimal-places="2" number:min-decimal-places="2" number:min-integer-digits="1"/>') +
    [1, 2, 3, 4].map(i => `<style:style style:name="ce${i}" style:family="table-cell" style:data-style-name="N${i}"/>`).join('') +
    '</office:automatic-styles><office:body><office:spreadsheet><table:table table:name="S"><table:table-row>' +
    [1, 2, 3, 4].map(i => `<table:table-cell table:style-name="ce${i}" office:value-type="float" office:value="1234"><text:p>1234</text:p></table:table-cell>`).join('') +
    '</table:table-row></table:table></office:spreadsheet></office:body></office:document>';
  test('long は位取り、short は 1 字ずつ', async () => {
    const wb = await readOds({ content: new DOMParser().parseFromString(xml, 'application/xml'), styles: null, settings: null, media: null, urls: [], format: 'ods' });
    const sh: any = await wb.sheets[0].load!();
    const txt = (c: number) => NumFmt.format(1234, wb.xfs[sh.rows.get(1).cells.get(c).s].fmt).text;
    expect([txt(1), txt(2), txt(3), txt(4)]).toEqual(['千二百三十四', '壱阡弐百参拾四', '１,２３４', '一二三四.〇〇']);
  });
});

describe('小数の桁の指定の無い number:number (LibreOffice の「標準」)', () => {
  test('1.5 を 2 にしない', async () => {
    const NSN = NS + ' xmlns:number="urn:oasis:names:tc:opendocument:xmlns:datastyle:1.0"';
    const xml = '<?xml version="1.0" encoding="UTF-8"?><office:document ' + NSN + ' office:mimetype="application/vnd.oasis.opendocument.spreadsheet"><office:automatic-styles>' +
      '<number:number-style style:name="N1"><number:number number:min-integer-digits="1"/></number:number-style>' +
      '<number:number-style style:name="N2"><number:number number:decimal-places="0" number:min-integer-digits="1"/></number:number-style>' +
      '<style:style style:name="ce1" style:family="table-cell" style:data-style-name="N1"/><style:style style:name="ce2" style:family="table-cell" style:data-style-name="N2"/>' +
      '</office:automatic-styles><office:body><office:spreadsheet><table:table table:name="S"><table:table-row>' +
      '<table:table-cell table:style-name="ce1" office:value-type="float" office:value="1.5"/><table:table-cell table:style-name="ce2" office:value-type="float" office:value="1.5"/>' +
      '</table:table-row></table:table></office:spreadsheet></office:body></office:document>';
    const wb = await readOds({ content: new DOMParser().parseFromString(xml, 'application/xml'), styles: null, settings: null, media: null, urls: [], format: 'ods' });
    const sh: any = await wb.sheets[0].load!();
    const txt = (c: number) => NumFmt.format(1.5, wb.xfs[sh.rows.get(1).cells.get(c).s].fmt).text;
    expect([txt(1), txt(2)]).toEqual(['1.5', '2']);
  });
});
