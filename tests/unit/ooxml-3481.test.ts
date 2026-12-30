// 0.3481 OOXML を OSS と比べた結果_20261212 の E1〜E3・I2・I3 (本文で探す・比べ合わせ)
import { describe, expect, it } from 'vitest';
import { docxParagraphs, xlsxCells, xlsxCommentTexts, xlsxDiff, xlsxNumFmts, xlsxSharedStrings, xlsxSheets } from '../../src/common/delivery/office-diff';
import { docxExtras, docxText, pptxSlides, xlsxBook } from '../../src/common/delivery/office-text';
import { resolvePart, unescapeX } from '../../src/common/text/ooxml-escape';
import { cellNumberText } from '../../src/office-core/ooxml/xlsx';

const reader = (parts: Record<string, string>) => async (n: string) => (n in parts ? parts[n] : null);
const rel = (id: string, type: string, target: string) => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"/>`;
const rels = (...r: string[]) => `<Relationships>${r.join('')}</Relationships>`;

describe('E2 移動元 (w:moveFrom) は数えない', () => {
  it('移動した文は移動先の 1 回だけ', () => {
    const xml = '<w:body><w:p><w:moveFrom w:id="1"><w:r><w:t>移動した文</w:t></w:r></w:moveFrom><w:r><w:t>前の段落</w:t></w:r></w:p>'
      + '<w:p><w:moveFromRangeStart w:id="2"/><w:r><w:t>後の段落</w:t></w:r><w:moveTo w:id="3"><w:r><w:t>移動した文</w:t></w:r></w:moveTo></w:p></w:body>';
    expect(docxParagraphs(xml)).toEqual(['前の段落', '後の段落移動した文']);
  });
});

describe('E3 _x000D_ を戻す', () => {
  it('共有文字列・inlineStr・str', () => {
    expect(unescapeX('a_x000D_b_x0009_c')).toBe('a\rb\tc');
    expect(xlsxSharedStrings('<sst><si><t>1行目_x000D_</t></si></sst>')).toEqual(['1行目\r']);
    const sh = '<sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>x_x0009_y</t><rPh><t>ふり</t></rPh></is></c><c r="B1" t="str"><v>p_x000A_q</v></c></row></sheetData>';
    const m = xlsxCells(sh, []);
    expect(m.get('A1')).toBe('x\ty');
    expect(m.get('B1')).toBe('p\nq');
  });
});

describe('I3 数値を表示形式どおりに', () => {
  const styles = '<styleSheet><numFmts count="1"><numFmt numFmtId="176" formatCode="#,##0&quot;円&quot;"/></numFmts>'
    + '<cellXfs count="3"><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="176"/></cellXfs></styleSheet>';
  it('cellXfs と numFmts を読む', () => {
    const st = xlsxNumFmts(styles);
    expect(st.xf).toEqual([0, 14, 176]);
    expect(st.custom.get(176)).toBe('#,##0"円"');
  });
  it('日付・自前の書式・標準 (保存した値のまま)', async () => {
    const read = reader({
      '_rels/.rels': rels(rel('r1', 'officeDocument', 'xl/workbook.xml')),
      'xl/workbook.xml': '<workbook><sheets><sheet name="出来形" sheetId="1" r:id="rId1"/></sheets></workbook>',
      'xl/_rels/workbook.xml.rels': rels(rel('rId1', 'worksheet', 'worksheets/sheet1.xml'), rel('rId2', 'styles', 'styles.xml')),
      'xl/styles.xml': styles,
      'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row r="1"><c r="A1" s="1"><v>45383</v></c><c r="B1" s="2"><v>1234567</v></c><c r="C1"><v>0.5</v></c></row></sheetData></worksheet>',
    });
    const book = (await xlsxBook(read, cellNumberText))!;
    expect(book[0].cells.get('A1')).toBe(cellNumberText(45383, 14, new Map(), false));
    expect(book[0].cells.get('A1')).toMatch(/2024/);
    expect(book[0].cells.get('B1')).toBe('1,234,567円');
    expect(book[0].cells.get('C1')).toBe('0.5');
    const raw = (await xlsxBook(read))!;   // 口が無ければ 0.2480 までと同じ
    expect(raw[0].cells.get('A1')).toBe('45383');
  });
});

describe('I2 本文の外の文字', () => {
  it('Word のヘッダー・脚注・コメント (本文の部品は _rels/.rels から)', async () => {
    const read = reader({
      '_rels/.rels': rels(rel('r1', 'officeDocument', '/word/document2.xml')),
      'word/document2.xml': '<w:document><w:body><w:p><w:r><w:t>本文</w:t></w:r></w:p></w:body></w:document>',
      'word/_rels/document2.xml.rels': rels(rel('h1', 'header', 'header1.xml'), rel('f1', 'footnotes', 'footnotes.xml'), rel('c1', 'comments', 'comments.xml'), rel('x', 'hyperlink', 'https://example.com/').replace('/>', ' TargetMode="External"/>')),
      'word/header1.xml': '<w:hdr><w:p><w:r><w:t>○○工事</w:t></w:r></w:p></w:hdr>',
      'word/footnotes.xml': '<w:footnotes><w:footnote><w:p><w:r><w:t>出典</w:t></w:r></w:p></w:footnote></w:footnotes>',
      'word/comments.xml': '<w:comments><w:comment><w:p><w:r><w:t>要確認</w:t></w:r></w:p></w:comment></w:comments>',
    });
    expect(await docxText(read)).toEqual(['本文']);
    expect(await docxExtras(read)).toEqual([{ label: 'ヘッダー・フッター', paras: ['○○工事'] }, { label: '脚注', paras: ['出典'] }, { label: 'コメント', paras: ['要確認'] }]);
  });
  it('Excel のコメント・スレッドのコメント・図形の文字と比べ合わせ', async () => {
    expect(xlsxCommentTexts('<comments><commentList><comment ref="A1"><text><r><t>メモ</t></r><r><t>です</t></r></text></comment></commentList></comments>')).toEqual(['メモです']);
    expect(xlsxCommentTexts('<ThreadedComments><threadedComment ref="A1"><text>返信</text></threadedComment></ThreadedComments>')).toEqual(['返信']);
    const read = reader({
      'xl/workbook.xml': '<workbook><sheets><sheet name="S" r:id="rId1"/></sheets></workbook>',
      'xl/_rels/workbook.xml.rels': rels(rel('rId1', 'worksheet', 'worksheets/sheet1.xml')),
      'xl/worksheets/sheet1.xml': '<worksheet/>',
      'xl/worksheets/_rels/sheet1.xml.rels': rels(rel('d', 'drawing', '../drawings/drawing1.xml'), rel('c', 'comments', '../comments1.xml')),
      'xl/drawings/drawing1.xml': '<xdr:wsDr><xdr:sp><xdr:txBody><a:p><a:r><a:t>注意書き</a:t></a:r></a:p></xdr:txBody></xdr:sp></xdr:wsDr>',
      'xl/comments1.xml': '<comments><commentList><comment ref="A1"><text><t>確認</t></text></comment></commentList></comments>',
    });
    const book = (await xlsxBook(read))!;
    expect(book[0].extra).toEqual(['注意書き', '確認']);
    const other = [{ ...book[0], extra: ['注意書き', '確認済み'] }];
    expect(xlsxDiff(book, other)).toEqual(['2 番目のシート「S」の図形・コメントの文字: 「確認」 ← 相手 「確認済み」']);
  });
});

describe('E1 スライドは presentation.xml の並び', () => {
  it('並べ替え・非表示', async () => {
    const read = reader({
      'ppt/presentation.xml': '<p:presentation><p:sldIdLst><p:sldId id="257" r:id="rId3"/><p:sldId id="256" r:id="rId2"/></p:sldIdLst></p:presentation>',
      'ppt/_rels/presentation.xml.rels': rels(rel('rId2', 'slide', 'slides/slide1.xml'), rel('rId3', 'slide', 'slides/slide2.xml')),
      'ppt/slides/slide1.xml': '<p:sld><a:p><a:r><a:t>一</a:t></a:r></a:p></p:sld>',
      'ppt/slides/slide2.xml': '<p:sld show="0"><a:p><a:r><a:t>二</a:t></a:r></a:p></p:sld>',
    });
    expect(await pptxSlides(read, ['ppt/slides/slide1.xml', 'ppt/slides/slide2.xml'])).toEqual([{ text: '二', hidden: true }, { text: '一', hidden: false }]);
  });
  it('並びが無ければ名前の番号の順', async () => {
    const read = reader({ 'ppt/slides/slide10.xml': '<p:sld><a:t>十</a:t></p:sld>', 'ppt/slides/slide2.xml': '<p:sld><a:p><a:t>二</a:t></a:p></p:sld>' });
    expect((await pptxSlides(read, ['ppt/slides/slide10.xml', 'ppt/slides/slide2.xml'])).map(s => s.text)).toEqual(['二', '']);
  });
});

describe('部品の名前を解く', () => {
  it('../・先頭の /・%20', () => {
    expect(resolvePart('xl/worksheets/sheet1.xml', '../drawings/drawing1.xml')).toBe('xl/drawings/drawing1.xml');
    expect(resolvePart('xl/workbook.xml', '/xl/worksheets/sheet%201.xml')).toBe('xl/worksheets/sheet 1.xml');
    expect(xlsxSheets('<workbook><sheets><sheet name="A" r:id="r1"/></sheets></workbook>', rels(rel('r1', 'worksheet', '/xl/worksheets/sheet1.xml')))).toEqual([{ name: 'A', path: 'xl/worksheets/sheet1.xml' }]);
  });
});
