// 【追加 0.1046】比べ合わせで PDF・Word・Excel の違いを並べる (使う人の目で通しで使った確認_1011 の #9)
import { expect, test } from 'vitest';
import { docxParagraphs, pdfDiff, seqDiff, xlsxCells, xlsxDiff, xlsxSharedStrings, xlsxSheets } from '../../src/common/delivery/office-diff';

test('PDF: ページ数・用紙・文書の情報', () => {
  const a = { pages: 2, papers: ['A4 縦', 'A4 縦'], info: { Producer: 'X 1.0', ModDate: '2026-06-01' } };
  expect(pdfDiff(a, { ...a, info: { Producer: 'X 1.0', ModDate: '2026-06-02' } })).toEqual(['更新日時: 「2026-06-01」 ← 相手 「2026-06-02」',
    'ページ数・用紙は同じです (ページの中の文字・絵は比べていません。「開く」で見比べてください)']);
  expect(pdfDiff(a, { pages: 3, papers: ['A4 縦', 'A3 横', 'A4 縦'], info: a.info })).toEqual(['ページ数: こちら 2・相手 3', '2 ページの用紙: こちら A4 縦・相手 A3 横']);
});
test('Word: 段落の違い', () => {
  const p = (...t: string[]) => '<w:body>' + t.map(x => '<w:p><w:r><w:t>' + x + '</w:t></w:r></w:p>').join('') + '<w:p/></w:body>';
  expect(docxParagraphs(p('一', '二&amp;', '三'))).toEqual(['一', '二&', '三']);
  expect(docxParagraphs('<w:p><w:r><w:t xml:space="preserve">側溝 </w:t></w:r><w:del><w:r><w:t>旧</w:t></w:r></w:del><w:r><w:t>480m</w:t></w:r></w:p>')).toEqual(['側溝 480m']);
  expect(seqDiff(docxParagraphs(p('一', '延長 450m', '三')), docxParagraphs(p('一', '延長 480m', '三')), '段落')).toEqual(['2 番目の段落: 「延長 450m」 ← 相手 「延長 480m」']);
  expect(seqDiff(['a', 'b'], ['a', 'x', 'b'], '段落')).toEqual(['段落の数: こちら 2・相手 3', '2 番目の段落: (無い) ← 相手 「x」']);
});
test('Excel: シートとセルの値', () => {
  const shared = xlsxSharedStrings('<sst><si><t>延長</t></si><si><r><t>側</t></r><r><t>溝</t></r><rPh><t>ソッコウ</t></rPh></si></sst>');
  expect(shared).toEqual(['延長', '側溝']);
  const sheets = xlsxSheets('<workbook><sheets><sheet name="出来形" sheetId="1" r:id="rId1"/></sheets></workbook>',
    '<Relationships><Relationship Id="rId1" Type="x" Target="worksheets/sheet1.xml"/></Relationships>');
  expect(sheets).toEqual([{ name: '出来形', path: 'xl/worksheets/sheet1.xml' }]);
  const a = xlsxCells('<sheetData><row><c r="A1" t="s"><v>1</v></c><c r="B1"><v>450</v></c><c r="C1" t="inlineStr"><is><t>m</t></is></c></row></sheetData>', shared);
  expect([...a]).toEqual([['A1', '側溝'], ['B1', '450'], ['C1', 'm']]);
  const b = new Map(a); b.set('B1', '480');
  expect(xlsxDiff([{ name: '出来形', cells: a }], [{ name: '出来形', cells: b }, { name: '集計', cells: new Map() }]))
    .toEqual(['シート「集計」は相手だけにあります', '出来形!B1: 「450」 ← 相手 「480」']);
  expect(xlsxDiff([{ name: 'S', cells: a }], [{ name: 'S', cells: a }])).toEqual(['シートとセルの値は同じです (書式・数式・図などだけが違います)']);
});
