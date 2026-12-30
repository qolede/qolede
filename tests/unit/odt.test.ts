// @vitest-environment happy-dom
// 【追加 0.684】OpenDocument の文書 (odt・fodt) の読み取り。ZIP は手で組んだ最小の odt (描画は試さない。回帰試験・煙試験で見る)
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { OfficeCore } from '../../src/office-core/index';
import { readOdt } from '../../src/office-core/odf/odt';
import { odfNumber } from './odf-number-live';   // 【変更 0.9913】番号の字は部品で作る
import { docBorder } from './ref/odt-ts';   // 【変更 0.9912】罫線の読みは rust/kernels/src/odt.rs (wasm-kernels-9912 で 0.9911 と突き合わせ)
// @ts-ignore 試験用の書庫を作る道具 (.mjs)
import { buildZip } from '../fixtures/zip-make.mjs';

const NS = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" ' +
  'xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" ' +
  'xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" ' +
  'xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink" ' +
  'xmlns:meta="urn:oasis:names:tc:opendocument:xmlns:meta:1.0" xmlns:dc="http://purl.org/dc/elements/1.1/"';
const STYLES = '<office:font-face-decls><style:font-face style:name="Cambria" svg:font-family="Cambria"/><style:font-face style:name="ＭＳ 明朝" svg:font-family="\'ＭＳ 明朝\'"/></office:font-face-decls>' +
  '<office:styles>' +
  '<style:default-style style:family="paragraph"><style:text-properties style:use-window-font-color="true" style:font-name="Cambria" fo:font-size="11pt" style:font-name-asian="ＭＳ 明朝" style:font-size-asian="10.5pt"/></style:default-style>' +
  '<style:style style:name="Standard" style:family="paragraph"><style:paragraph-properties fo:margin-bottom="0.139in" fo:line-height="115%"/></style:style>' +
  '<style:style style:name="Heading_20_1" style:family="paragraph" style:parent-style-name="Standard"><style:paragraph-properties fo:text-align="center"/><style:text-properties fo:color="#365f91" fo:font-size="14pt" style:font-size-asian="14pt" fo:font-weight="bold"/></style:style>' +
  '<text:list-style style:name="L1"><text:list-level-style-bullet text:level="1" text:bullet-char="&#xF0B7;"><style:list-level-properties text:list-level-position-and-space-mode="label-alignment"><style:list-level-label-alignment fo:text-indent="-0.25in" fo:margin-left="0.25in"/></style:list-level-properties></text:list-level-style-bullet></text:list-style>' +
  '<text:list-style style:name="L2"><text:list-level-style-number text:level="1" style:num-suffix="." style:num-format="1"/><text:list-level-style-number text:level="2" style:num-prefix="(" style:num-suffix=")" style:num-format="a"/></text:list-style>' +
  '</office:styles>' +
  '<office:automatic-styles><style:page-layout style:name="pm1"><style:page-layout-properties fo:page-width="21cm" fo:page-height="29.7cm" fo:margin-top="2cm" fo:margin-bottom="2cm" fo:margin-left="2.5cm" fo:margin-right="2.5cm"><style:columns fo:column-count="1"/></style:page-layout-properties></style:page-layout>' +
  '<style:page-layout style:name="pm2"><style:page-layout-properties fo:page-width="29.7cm" fo:page-height="21cm" fo:margin="1cm"/></style:page-layout></office:automatic-styles>' +
  '<office:master-styles><style:master-page style:name="Standard" style:page-layout-name="pm1"/><style:master-page style:name="Landscape" style:page-layout-name="pm2"/></office:master-styles>';
const AUTO = '<office:automatic-styles>' +
  '<style:style style:name="T1" style:family="text"><style:text-properties fo:color="#c80000" fo:font-weight="bold" style:font-weight-asian="bold" style:text-underline-style="solid"/></style:style>' +
  '<style:style style:name="P9" style:family="paragraph" style:parent-style-name="Standard" style:master-page-name="Landscape"><style:paragraph-properties fo:break-before="page"/></style:style>' +
  '<style:style style:name="Tb" style:family="table"><style:table-properties style:width="6in" fo:margin-left="0.1in"/></style:style>' +
  '<style:style style:name="Tb.A" style:family="table-column"><style:table-column-properties style:column-width="2in"/></style:style>' +
  '<style:style style:name="Tb.1" style:family="table-row"><style:table-row-properties style:min-row-height="0.5in"/></style:style>' +
  '<style:style style:name="Tb.c" style:family="table-cell"><style:table-cell-properties fo:border="0.5pt solid #000000" fo:background-color="#ffff00" style:vertical-align="middle"/></style:style>' +
  '<style:style style:name="Tb.d" style:family="table-cell"><style:table-cell-properties fo:border-top="1.5pt double #ff0000" fo:border-bottom="none"/></style:style>' +
  '</office:automatic-styles>';
const BODY = '<office:body><office:text>' +
  '<text:h text:style-name="Heading_20_1" text:outline-level="1">見出し</text:h>' +
  '<text:p text:style-name="Standard">本文<text:span text:style-name="T1">太字赤</text:span>、<text:s text:c="2"/>空白<text:tab/>タブ<text:line-break/>改行<text:note text:note-class="footnote"><text:note-citation>1</text:note-citation><text:note-body><text:p>脚注の文</text:p></text:note-body></text:note></text:p>' +
  '<text:list text:style-name="L1"><text:list-item><text:p>記号の一</text:p></text:list-item></text:list>' +
  '<text:list text:style-name="L2"><text:list-item><text:p>番号の一</text:p></text:list-item><text:list-item><text:p>番号の二</text:p>' +
  '<text:list><text:list-item><text:p>入れ子の一</text:p></text:list-item><text:list-item><text:p>入れ子の二</text:p></text:list-item></text:list></text:list-item></text:list>' +
  '<table:table table:name="表1" table:style-name="Tb"><table:table-column table:style-name="Tb.A" table:number-columns-repeated="3"/>' +
  '<table:table-row table:style-name="Tb.1"><table:table-cell table:style-name="Tb.c" table:number-columns-spanned="2" table:number-rows-spanned="2"><text:p>結合</text:p></table:table-cell><table:covered-table-cell/><table:table-cell table:style-name="Tb.d"><text:p>右上</text:p></table:table-cell></table:table-row>' +
  '<table:table-row><table:covered-table-cell table:number-columns-repeated="2"/><table:table-cell><text:p>右中</text:p></table:table-cell></table:table-row>' +
  '<table:table-row><table:table-cell><text:p>左下</text:p></table:table-cell><table:table-cell><text:p>中下</text:p></table:table-cell><table:table-cell><text:p>右下</text:p></table:table-cell></table:table-row>' +
  '</table:table>' +
  '<text:p text:style-name="Standard"><draw:frame text:anchor-type="as-char" svg:width="2in" svg:height="1in"><draw:image xlink:href="Pictures/p.png"/></draw:frame></text:p>' +
  '<text:p text:style-name="P9">横の用紙</text:p>' +
  '</office:text></office:body>';
const CONTENT = '<?xml version="1.0" encoding="UTF-8"?><office:document-content ' + NS + '>' + AUTO + BODY + '</office:document-content>';
const STYLES_XML = '<?xml version="1.0" encoding="UTF-8"?><office:document-styles ' + NS + '>' + STYLES + '</office:document-styles>';
const META = '<?xml version="1.0" encoding="UTF-8"?><office:document-meta ' + NS + '><office:meta><dc:title>打合せ簿</dc:title><meta:initial-creator>作成者</meta:initial-creator></office:meta></office:document-meta>';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const B = (s: string) => Buffer.from(s, 'utf8');
function odtBytes(mime = 'application/vnd.oasis.opendocument.text') {
  const z = buildZip([{ name: 'mimetype', data: B(mime), method: 0 }, { name: 'content.xml', data: B(CONTENT) }, { name: 'styles.xml', data: B(STYLES_XML) },
    { name: 'meta.xml', data: B(META) }, { name: 'Pictures/p.png', data: PNG }]);
  return z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength) as ArrayBuffer;
}
const textOf = (p: any) => p.items.map((it: any) => it.text !== undefined ? it.text : (it.br ? '\n' : (it.note ? '[' + it.note + ']' : (it.img ? '[図]' : '')))).join('');

describe('ODT の小道具', () => {
  test('番号の形式と罫線', () => {
    expect([1, 2, 27].map(n => odfNumber(n, 'a'))).toEqual(['a', 'b', 'aa']);
    expect(odfNumber(4, 'I')).toBe('IV');
    expect(odfNumber(3, '①')).toBe('③');
    expect(odfNumber(12, '１')).toBe('１２');
    expect(odfNumber(2, 'イ')).toBe('ロ');
    expect(docBorder('0.5pt solid #000000')).toEqual({ w: 4, type: 1, ico: 0, color: '#000000' });
    expect(docBorder('1.5pt double #ff0000')).toMatchObject({ type: 3, color: '#FF0000' });
    expect(docBorder('none').type).toBe(0);
  });
});

describe('odt を読む', () => {
  test('段落・書式・箇条書き・表・図・脚注・用紙', async () => {
    const m = await readOdt({ content: CONTENT, styles: STYLES_XML, meta: null, flat: false, media: null, urls: [] });
    const paras = m.blocks.filter(b => b.para).map(b => b.para as any);
    expect(paras.map(textOf)).toEqual(['見出し', '本文太字赤、  空白\tタブ\n改行[1]', '• 記号の一', '1. 番号の一', '2. 番号の二', '(a) 入れ子の一', '(b) 入れ子の二', '[図]', '横の用紙']);
    // 見出し: 中央・14pt・太字・色 (既定の「自動の色」より子の色)
    const h = paras[0];
    expect(h.P.jc).toBe(1);
    expect(h.items[0].R).toMatchObject({ sz: 28, b: true, color: '#365F91', fA: 'Cambria', fE: 'ＭＳ 明朝' });
    // 本文: 全角の大きさ 10.5pt、行間 115%、段落の後 0.139in、書式付きの文字
    expect(paras[1].items[0].R).toMatchObject({ sz: 21, b: false, color: null });
    expect(paras[1].P).toMatchObject({ line: 276, mult: true, spA: 200 });
    expect(paras[1].items[1].R).toMatchObject({ b: true, color: '#C80000', u: 1 });
    expect(m.notes).toEqual(['脚注の文']);
    // 箇条書きの字下げ (0.25in = 360 twip)
    expect(paras[2].P).toMatchObject({ indL: 360, indF: -360 });
    // 表: 3 行。1 行目は 2×2 の結合の頭、2 行目は縦の続き
    const rows = m.blocks.filter(b => b.row) as any[];
    expect(rows.length).toBe(3);
    expect(rows[0].tap.left).toBe(144);
    expect(rows[0].tap.cells.map((c: any) => [c.w, c.first, c.merged, c.vmerge, c.vrestart])).toEqual([[2880, true, false, true, true], [2880, false, true, false, false], [2880, false, false, false, false]]);
    expect(rows[1].tap.cells.map((c: any) => [c.merged, c.vmerge, c.vrestart])).toEqual([[false, true, false], [true, false, false], [false, false, false]]);
    expect(rows[0].tap.cells[0]).toMatchObject({ shd: '#FFFF00', valign: 1, brc: { t: { w: 4, type: 1 } } });
    expect(rows[0].tap.cells[2].brc).toMatchObject({ t: { type: 3, color: '#FF0000' }, b: { type: 0 } });
    expect(rows[0].tap.rowH).toBe(720);
    expect(rows[0].cells[0].map(textOf)).toEqual(['結合']);
    // 用紙: A4 縦 → 改ページで A4 横 (マスターページ Landscape)
    expect(m.sects.length).toBe(2);
    expect(m.sects[0]).toMatchObject({ pgW: 11906, pgH: 16838, mT: 1134, mL: 1417 });
    expect(m.sects[1]).toMatchObject({ pgW: 16838, pgH: 11906, mT: 567, mL: 567 });
    expect(paras[8].P.pbb).toBe(true);
    expect(m.stats).toMatchObject({ tables: 1, rows: 3, notes: 1 });
  });
  test('ZIP の odt を開く (種類・プロパティ・画像)', async () => {
    const buf = odtBytes();
    const sn: any = await OfficeCore.sniff(buf);
    expect([sn.zip, sn.kind, sn.odf]).toEqual([true, null, 'odt']);
    const doc: any = await OfficeCore.open(new File([buf], 'a.odt'), buf);
    try {
      expect([doc.kind, doc.format]).toEqual(['word', 'odt']);
      expect(doc.info).toMatchObject({ title: '打合せ簿', creator: '作成者' });
      expect(doc.stats.images).toBe(1);
    } finally { doc.destroy(); }
  });
  test('データベースの odb は開かない、fodt は同じ読みで開く', async () => {
    const odb = odtBytes('application/vnd.oasis.opendocument.database');
    await expect(OfficeCore.open(new File([odb], 'a.odb'), odb)).rejects.toThrow('odb');
    const flat = '<?xml version="1.0" encoding="UTF-8"?><office:document ' + NS + ' office:mimetype="application/vnd.oasis.opendocument.text">' + STYLES + AUTO + BODY + '</office:document>';
    const u8 = B(flat);
    const ab = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer;
    const doc: any = await OfficeCore.open(new File([ab], 'a.fodt'), ab);
    try {
      expect([doc.kind, doc.format]).toEqual(['word', 'fodt']);
      expect(doc.stats).toMatchObject({ tables: 1, notes: 1 });
    } finally { doc.destroy(); }
  });
});

describe('マスター文書 (odm)', () => {
  test('中身の控えのある節は本文を出し、リンクだけの節は名前を出す', async () => {
    const body = '<office:body><office:text><text:p>総括</text:p>' +
      '<text:section text:name="第1章"><text:section-source xlink:href="../%E7%AC%AC1%E7%AB%A0.odt" text:filter-name="writer8"/><text:p>第 1 章の本文</text:p></text:section>' +
      '<text:section text:name="第2章"><text:section-source xlink:href="../第2章.odt"/></text:section>' +
      '<text:section text:name="壊れ"><text:section-source xlink:href="%E3%81"/></text:section>' +
      '</office:text></office:body>';
    const content = '<?xml version="1.0" encoding="UTF-8"?><office:document-content ' + NS + '>' + body + '</office:document-content>';
    const z = buildZip([{ name: 'mimetype', data: B('application/vnd.oasis.opendocument.text-master'), method: 0 }, { name: 'content.xml', data: B(content) }]);
    const ab = z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength) as ArrayBuffer;
    expect((await OfficeCore.sniff(ab) as any).odf).toBe('odm');
    const doc: any = await OfficeCore.open(new File([ab], 'a.odm'), ab);
    try {
      expect([doc.kind, doc.format]).toEqual(['word', 'odm']);
      expect(doc.stats.subDocs).toBe(3);
      const host = document.createElement('div');
      await doc.render(host);
      expect(host.textContent).toContain('第 1 章の本文');
      expect(host.textContent).toContain('[サブ文書: 第2章.odt (中身はこのファイルに無いため表示できません)]');
      expect(host.textContent).toContain('[サブ文書: %E3%81');
    } finally { doc.destroy(); }
  });
});

describe('LibreOffice のマスター文書 (控えの無いリンク)', () => {
  test('空の見出しだけの節は、リンクだけとみなして名前を出す', async () => {
    const body = '<office:body><office:text><text:p>報告書</text:p><text:section text:name="S"><text:section-source xlink:href="../sub1.odt" text:filter-name="writer8"/>' +
      '<text:h text:outline-level="1"/><text:h text:outline-level="2"/></text:section></office:text></office:body>';
    const content = '<?xml version="1.0" encoding="UTF-8"?><office:document-content ' + NS + '>' + body + '</office:document-content>';
    const m = await readOdt({ content, styles: null, meta: null, flat: false, media: null, urls: [] });
    const texts = m.blocks.filter(b => b.para).map(b => (b.para as any).items.map((it: any) => it.text || '').join(''));
    expect(texts).toEqual(['報告書', '[サブ文書: sub1.odt (中身はこのファイルに無いため表示できません)]']);
  });
});

describe('細工した表 (N1)', () => {
  test('結合と繰り返しが 999999999 でも、すぐに読み終えて丸める', async () => {
    const body = '<office:body><office:text><table:table><table:table-column table:number-columns-repeated="999999999"/>' +
      '<table:table-row><table:table-cell table:number-columns-spanned="999999999" table:number-rows-spanned="999999999"><text:p>悪</text:p></table:table-cell></table:table-row>' +
      '<table:table-row table:number-rows-repeated="999999999"><table:table-cell table:number-columns-repeated="999999999"><text:p>x</text:p></table:table-cell></table:table-row>' +
      '</table:table></office:text></office:body>';
    const content = '<?xml version="1.0" encoding="UTF-8"?><office:document-content ' + NS + '>' + body + '</office:document-content>';
    const t0 = Date.now();
    const m = await readOdt({ content, styles: null, meta: null, flat: false, media: null, urls: [] });
    expect(Date.now() - t0).toBeLessThan(10000);
    const rows = m.blocks.filter(b => b.row) as any[];
    expect(rows.length).toBeLessThanOrEqual(101);
    for (const r of rows) expect(r.tap.cells.length).toBeLessThanOrEqual(1024);
    expect(rows[0].tap.cells[0]).toMatchObject({ first: true, vrestart: true });
  });
});

// 外の見本 (電子成果品ビューワー/ODF見本/a.odt。LibreOffice で作った打合せ簿のテスト)。無ければ飛ばす
const SAMPLE = path.resolve(__dirname, '../../../ODF見本/a.odt');
describe.skipIf(!fs.existsSync(SAMPLE))('外の見本 (ODF見本/a.odt)', () => {
  test('見出し・書式・箇条書き・番号・結合のある表・画像', async () => {
    const u8 = fs.readFileSync(SAMPLE);
    const ab = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer;
    const doc: any = await OfficeCore.open(new File([ab], 'a.odt'), ab);
    try {
      expect(doc.stats).toMatchObject({ tables: 1, rows: 3, images: 1 });
    } finally { doc.destroy(); }
  });
});
