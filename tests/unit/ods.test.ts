// @vitest-environment happy-dom
// 【追加 0.614】OpenDocument の表計算 (ods・fods) の読み取り。ZIP は手で組んだ最小の ods (表示は試さない。回帰試験・煙試験で見る)
// happy-dom は属性の localName に接頭辞を残すが、ods は接頭辞を落として比べるので、そのまま読める。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { ODS_CELLS } from '../../src/common/limits';
import { OfficeCore } from '../../src/office-core/index';
import { readOds, odfCellAddress } from '../../src/office-core/odf/ods';
import { odfBorder, odfDateSerial, odfFormulaText, odfTimeFraction } from './ref/ods-ts';   // 【変更 0.9911】rust/kernels に移した (突き合わせは wasm-kernels-9911)
import { odfFormatCode } from './ods-fmt-live';
import { odfLenPx } from '../../src/office-core/odf/xml';   // 【変更 0.1012】0.1011 までは ods が中継して出していた
import { NumFmt } from '../../src/office-core/common/numfmt';
// @ts-ignore 試験用の書庫を作る道具 (.mjs)
import { buildZip } from '../fixtures/zip-make.mjs';

const NS = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" ' +
  'xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" ' +
  'xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:number="urn:oasis:names:tc:opendocument:xmlns:datastyle:1.0" ' +
  'xmlns:calcext="urn:org:documentfoundation:names:experimental:calc:xmlns:calcext:1.0" xmlns:config="urn:oasis:names:tc:opendocument:xmlns:config:1.0" ' +
  'xmlns:ooo="http://openoffice.org/2004/office" xmlns:meta="urn:oasis:names:tc:opendocument:xmlns:meta:1.0" xmlns:dc="http://purl.org/dc/elements/1.1/" ' +
  'xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink"';
const STYLES = '<office:font-face-decls><style:font-face style:name="Calibri" svg:font-family="Calibri"/></office:font-face-decls>' +
  '<office:styles><style:default-style style:family="table-cell"><style:text-properties style:font-name="Calibri" fo:font-size="11pt"/></style:default-style>' +
  '<style:style style:name="Default" style:family="table-cell"/>' +
  '<number:number-style style:name="N152"><number:text>¥</number:text><number:number number:decimal-places="0" number:min-integer-digits="1" number:grouping="true"/></number:number-style>' +
  '<number:date-style style:name="N153"><number:year number:style="long"/><number:text>年</number:text><number:month/><number:text>月</number:text><number:day/><number:text>日</number:text></number:date-style>' +
  '<number:percentage-style style:name="N10"><number:number number:decimal-places="1" number:min-integer-digits="1"/><number:text>%</number:text></number:percentage-style>' +
  '<number:number-style style:name="N99"><number:quarter/></number:number-style>' +
  '</office:styles>';
const AUTO = '<office:automatic-styles>' +
  '<style:style style:name="co1" style:family="table-column"><style:table-column-properties style:column-width="0.6689in"/></style:style>' +
  '<style:style style:name="co2" style:family="table-column"><style:table-column-properties style:column-width="2.54cm"/></style:style>' +
  '<style:style style:name="ro1" style:family="table-row"><style:table-row-properties style:row-height="0.2083in"/></style:style>' +
  '<style:style style:name="ta1" style:family="table"><style:table-properties table:display="true"/></style:style>' +
  '<style:style style:name="ta2" style:family="table"><style:table-properties table:display="false"/></style:style>' +
  '<style:style style:name="ce1" style:family="table-cell" style:parent-style-name="Default"><style:table-cell-properties fo:background-color="#ffff00" fo:border="0.74pt solid #ff0000" style:vertical-align="middle"/>' +
  '<style:paragraph-properties fo:text-align="center"/><style:text-properties fo:font-weight="bold" fo:color="#0000ff"/></style:style>' +
  '<style:style style:name="ce4" style:family="table-cell" style:parent-style-name="Default" style:data-style-name="N152"/>' +
  '<style:style style:name="ce5" style:family="table-cell" style:parent-style-name="Default" style:data-style-name="N153"/>' +
  '<style:style style:name="ce6" style:family="table-cell" style:parent-style-name="Default" style:data-style-name="N10"/>' +
  '<style:style style:name="ce7" style:family="table-cell" style:parent-style-name="Default" style:data-style-name="N99"/>' +
  '<style:style style:name="T1" style:family="text"><style:text-properties fo:font-style="italic"/></style:style>' +
  '</office:automatic-styles>';
const BODY = '<office:body><office:spreadsheet>' +
  '<table:table table:name="数量総括表" table:style-name="ta1">' +
  '<table:table-column table:style-name="co1" table:number-columns-repeated="2" table:default-cell-style-name="Default"/>' +
  '<table:table-column table:style-name="co2" table:visibility="collapse" table:default-cell-style-name="Default"/>' +
  '<table:table-column table:style-name="co1" table:number-columns-repeated="16381" table:default-cell-style-name="Default"/>' +
  '<table:table-row table:style-name="ro1">' +
  '<table:table-cell table:style-name="ce1" office:value-type="string" calcext:value-type="string"><text:p>工種</text:p></table:table-cell>' +
  '<table:table-cell office:value-type="float" office:value="120.5" calcext:value-type="float"><text:p>120.5</text:p></table:table-cell>' +
  '<table:table-cell table:style-name="ce4" table:formula="of:=[.B1]*[$表2.C3];1" office:value-type="float" office:value="180750" calcext:value-type="float"><text:p>¥180,750</text:p></table:table-cell>' +
  '<table:table-cell table:number-columns-repeated="16381"/></table:table-row>' +
  '<table:table-row table:style-name="ro1" table:number-rows-repeated="1048570"><table:table-cell table:number-columns-repeated="16384"/></table:table-row>' +
  '</table:table>' +
  '<table:table table:name="2枚目" table:style-name="ta1">' +
  '<table:table-column table:style-name="co1" table:number-columns-repeated="16384"/>' +
  '<table:table-row table:style-name="ro1">' +
  '<table:table-cell office:value-type="string" table:number-columns-spanned="2" table:number-rows-spanned="2"><text:p>結合<text:span text:style-name="T1">した</text:span><text:s text:c="2"/>セル</text:p><text:p>2 行目</text:p></table:table-cell>' +
  '<table:covered-table-cell/>' +
  '<table:table-cell table:style-name="ce5" office:value-type="date" office:date-value="2026-11-06"><text:p>2026年11月6日</text:p></table:table-cell>' +
  '<table:table-cell office:value-type="time" office:time-value="PT12H30M00S"><text:p>12:30:00</text:p></table:table-cell>' +
  '</table:table-row>' +
  '<table:table-row table:style-name="ro1" table:visibility="collapse">' +
  '<table:covered-table-cell table:number-columns-repeated="2"/>' +
  '<table:table-cell table:style-name="ce6" office:value-type="percentage" office:value="0.255"><text:p>25.5%</text:p></table:table-cell>' +
  '<table:table-cell office:value-type="boolean" office:boolean-value="true"><text:p>TRUE</text:p></table:table-cell>' +
  '<table:table-cell table:style-name="ce7" office:value-type="float" office:value="3"><text:p>第1四半期</text:p></table:table-cell>' +
  '<table:table-cell table:formula="of:=1/0" office:value-type="float" office:value="0" calcext:value-type="error"><text:p>#DIV/0!</text:p></table:table-cell>' +
  '</table:table-row>' +
  '<table:table-row table:number-rows-repeated="3"><table:table-cell office:value-type="string" table:number-columns-repeated="2"><text:p>くり返し</text:p></table:table-cell></table:table-row>' +
  '</table:table>' +
  '<table:table table:name="隠し" table:style-name="ta2"><table:table-row><table:table-cell office:value-type="string"><text:p>x</text:p></table:table-cell></table:table-row></table:table>' +
  '</office:spreadsheet></office:body>';
const CONTENT = '<?xml version="1.0" encoding="UTF-8"?><office:document-content ' + NS + ' office:version="1.3">' + AUTO + BODY + '</office:document-content>';
const STYLES_XML = '<?xml version="1.0" encoding="UTF-8"?><office:document-styles ' + NS + ' office:version="1.3">' + STYLES + '</office:document-styles>';
const SETTINGS = '<?xml version="1.0" encoding="UTF-8"?><office:document-settings ' + NS + '><office:settings><config:config-item-set config:name="ooo:view-settings">' +
  '<config:config-item-map-indexed config:name="Views"><config:config-item-map-entry>' +
  '<config:config-item config:name="ActiveTable" config:type="string">2枚目</config:config-item>' +
  '<config:config-item-map-named config:name="Tables"><config:config-item-map-entry config:name="数量総括表">' +
  '<config:config-item config:name="HorizontalSplitMode" config:type="short">2</config:config-item><config:config-item config:name="HorizontalSplitPosition" config:type="int">1</config:config-item>' +
  '<config:config-item config:name="VerticalSplitMode" config:type="short">2</config:config-item><config:config-item config:name="VerticalSplitPosition" config:type="int">1</config:config-item>' +
  '<config:config-item config:name="ShowGrid" config:type="boolean">false</config:config-item>' +
  '</config:config-item-map-entry></config:config-item-map-named></config:config-item-map-entry></config:config-item-map-indexed></config:config-item-set></office:settings></office:document-settings>';
const META = '<?xml version="1.0" encoding="UTF-8"?><office:document-meta ' + NS + '><office:meta><dc:title>数量総括表</dc:title><meta:initial-creator>作成者</meta:initial-creator>' +
  '<dc:creator>更新者</dc:creator><meta:creation-date>2026-11-06T10:00:00</meta:creation-date></office:meta></office:document-meta>';
const B = (s: string) => Buffer.from(s, 'utf8');
function odsBytes(mime = 'application/vnd.oasis.opendocument.spreadsheet') {
  const z = buildZip([
    { name: 'mimetype', data: B(mime), method: 0 },
    { name: 'content.xml', data: B(CONTENT) }, { name: 'styles.xml', data: B(STYLES_XML) },
    { name: 'settings.xml', data: B(SETTINGS) }, { name: 'meta.xml', data: B(META) },
    { name: 'META-INF/manifest.xml', data: B('<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"/>') }
  ]);
  return z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength) as ArrayBuffer;
}
const text = (doc: any, si: number, r: number, c: number) => doc.sheets[si].load().then((sh: any) => sh.rows.get(r)?.cells.get(c));

describe('ODF の値と書式の小道具', () => {
  test('長さ・日付・時刻・番地・罫線・数式', () => {
    expect(odfLenPx('1in')).toBe(96);
    expect(odfLenPx('2.54cm')).toBeCloseTo(96, 6);
    expect(odfLenPx('72pt')).toBe(96);
    expect(odfDateSerial('2026-11-06')).toBe(46332);
    expect(odfDateSerial('1900-01-01')).toBe(1);
    expect(odfTimeFraction('PT12H30M00S')).toBeCloseTo(0.5208333, 6);
    expect(odfTimeFraction('PT36H')).toBe(1.5);
    expect(odfCellAddress("'表 1'.$E$10")).toEqual({ r: 10, c: 5 });
    expect(odfBorder('0.74pt solid #808080')).toEqual({ style: 'thin', color: '#808080' });
    expect(odfBorder('2.5pt double #000000')).toMatchObject({ style: 'double' });
    expect(odfBorder('none')).toBeNull();
    expect(odfFormulaText('of:=SUM([.B2:.B9]);[$表2.C3]')).toBe('=SUM(B2:B9),表2!C3');
  });
  test('表示形式を Excel の書式記号に直し、numfmt で同じ見た目になる', () => {
    const doc = new DOMParser().parseFromString('<r ' + NS + '>' + STYLES + '</r>', 'application/xml');
    const map = new Map<string, Element>();
    for (const e of Array.from(doc.documentElement.children).filter(e => e.localName === 'styles').flatMap(e => Array.from(e.children))) {
      const n = Array.from(e.attributes).find(a => /name$/.test(a.name))?.value;
      if (n && /style$/.test(e.localName)) map.set(n, e);
    }
    const code = (n: string) => odfFormatCode(n, map) || '';
    expect(odfFormatCode('N152', map)).toBe('"¥"#,##0');
    expect(NumFmt.format(180750, code('N152')).text).toBe('¥180,750');
    expect(NumFmt.format(46332, code('N153')).text).toBe('2026年11月6日');
    expect(NumFmt.format(0.255, code('N10')).text).toBe('25.5%');
    expect(odfFormatCode('N99', map)).toBeNull();   // 四半期は直さない (表示の文字を使う)
  });
});

describe('ods を開く', () => {
  test('種類・プロパティ・シート (非表示・開いていたシート)', async () => {
    const buf = odsBytes();
    const sn: any = await OfficeCore.sniff(buf);
    expect([sn.zip, sn.kind, sn.odf]).toEqual([true, null, 'ods']);
    const doc: any = await OfficeCore.open(new File([buf], 'a.ods'), buf);
    try {
      expect([doc.kind, doc.format]).toEqual(['sheet', 'ods']);
      expect(doc.info).toMatchObject({ title: '数量総括表', creator: '作成者', lastModifiedBy: '更新者' });
      expect(doc.sheets.map((s: any) => [s.name, s.state])).toEqual([['数量総括表', 'visible'], ['2枚目', 'visible'], ['隠し', 'hidden']]);
      expect(doc.active).toBe(1);
    } finally { doc.destroy(); }
  });
  test('1 枚目: 値・書式・数式・列幅・固定・100 万行の空白の繰り返し', async () => {
    const buf = odsBytes();
    const doc: any = await OfficeCore.open(new File([buf], 'a.ods'), buf);
    try {
      const sh = await doc.sheets[0].load();
      const a1 = sh.rows.get(1).cells.get(1), b1 = sh.rows.get(1).cells.get(2), c1 = sh.rows.get(1).cells.get(3);
      expect([a1.v, a1.t]).toEqual(['工種', 's']);
      expect([b1.v, b1.t]).toEqual([120.5, 'n']);
      expect([c1.v, c1.f]).toEqual([180750, '=B1*表2!C3,1']);
      expect(sh.rows.size).toBeLessThan(2000);   // 空白の 1,048,570 行は並べない (高さだけ先頭の分を残す)
      expect(sh.cols[0]).toMatchObject({ min: 1, max: 2 });
      expect(sh.cols[1]).toMatchObject({ min: 3, max: 3, hidden: true });
      expect(Math.round(sh.cols[0].width * 8)).toBeGreaterThan(0);
      expect(sh.freeze).toEqual({ rows: 1, cols: 1 });
      expect(sh.showGrid).toBe(false);
      expect(sh.rows.get(1).ht).toBeCloseTo(15, 0);
    } finally { doc.destroy(); }
  });
  test('2 枚目: 結合・書式付きの文字・日付・時刻・割合・真偽・直せない書式・エラー・行の繰り返し・非表示の行', async () => {
    const buf = odsBytes();
    const doc: any = await OfficeCore.open(new File([buf], 'a.ods'), buf);
    try {
      const sh = await doc.sheets[1].load();
      expect(sh.merges).toEqual([{ r1: 1, c1: 1, r2: 2, c2: 2 }]);
      const a1 = sh.rows.get(1).cells.get(1);
      expect(a1.v).toBe('結合した  セル\n2 行目');
      expect(a1.rich.map((r: any) => [r.text, !!(r.font && r.font.i)])).toEqual([['結合', false], ['した', true], ['  セル\n2 行目', false]]);
      expect(sh.rows.get(1).cells.get(3).v).toBe(46332);
      expect([sh.rows.get(1).cells.get(4).v, sh.rows.get(1).cells.get(4).t]).toEqual(['12:30:00', 's']);   // 表示形式の無い時刻は、書かれた表示の文字
      expect(sh.rows.get(2).hidden).toBe(true);
      expect(sh.rows.get(2).cells.get(3).v).toBe(0.255);
      expect([sh.rows.get(2).cells.get(4).v, sh.rows.get(2).cells.get(4).t]).toEqual([true, 'b']);
      expect([sh.rows.get(2).cells.get(5).v, sh.rows.get(2).cells.get(5).t]).toEqual(['第1四半期', 's']);   // 直せない書式は表示の文字
      expect([sh.rows.get(2).cells.get(6).v, sh.rows.get(2).cells.get(6).t]).toEqual(['#DIV/0!', 'e']);
      for (const r of [3, 4, 5]) expect(sh.rows.get(r).cells.get(2).v).toBe('くり返し');
      expect(sh.rows.has(6)).toBe(false);
    } finally { doc.destroy(); }
  });
  test('セルの書式 (塗り・罫線・揃え・太字・色) と既定の書体', async () => {
    const { wb } = readOds({ content: CONTENT, styles: STYLES_XML, settings: null, meta: null, flat: false, media: null, urls: [], format: 'ods' });
    expect(wb.defaultFont).toEqual({ name: 'Calibri', sz: 11 });
    const load = wb.sheets[0].load;
    if (!load) throw new Error('シートが読めない');
    const sh: any = await load();
    const xf = wb.xfs[sh.rows.get(1).cells.get(1).s];
    expect(xf.fill).toBe('#FFFF00');
    expect(xf.border).toEqual({ l: { style: 'thin', color: '#FF0000' }, r: { style: 'thin', color: '#FF0000' }, t: { style: 'thin', color: '#FF0000' }, b: { style: 'thin', color: '#FF0000' } });
    expect(xf.align).toMatchObject({ h: 'center', v: 'center' });
    expect(xf.font).toMatchObject({ name: 'Calibri', sz: 11, b: true, color: '#0000FF' });
    expect(wb.xfs[sh.rows.get(1).cells.get(3).s].fmt).toBe('"¥"#,##0');
  });
  test('データベースの odb は開かない (案内の文言。odt は 0.684・odp と odg は 0.824・odc は 0.854・odf は 0.855 から読む)', async () => {
    for (const [mime, word] of [['application/vnd.oasis.opendocument.database', 'odb']]) {
      const buf = odsBytes(mime);
      await expect(OfficeCore.open(new File([buf], 'a.' + word), buf)).rejects.toThrow(word);
    }
  });
  test('fods (1 つの XML) も同じ読みで開く', async () => {
    const flat = '<?xml version="1.0" encoding="UTF-8"?><office:document ' + NS + ' office:version="1.3" office:mimetype="application/vnd.oasis.opendocument.spreadsheet">' +
      STYLES.replace('<office:font-face-decls>', '<office:font-face-decls>') + AUTO + BODY + '</office:document>';
    const buf = B(flat);
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
    const doc: any = await OfficeCore.open(new File([ab], 'a.fods'), ab);
    try {
      expect([doc.kind, doc.format]).toEqual(['sheet', 'fods']);
      expect(doc.sheets.length).toBe(3);
      expect((await text(doc, 0, 1, 3)).v).toBe(180750);
    } finally { doc.destroy(); }
  });
});

describe('画像と広い繰り返し', () => {
  test('セルに付いた画像 (Pictures/ の PNG) と、塗りだけの行の 100 万回の繰り返し', async () => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    const auto = '<office:automatic-styles><style:style style:name="ceF" style:family="table-cell"><style:table-cell-properties fo:background-color="#ff0000"/></style:style></office:automatic-styles>';
    const body = '<office:body><office:spreadsheet><table:table table:name="図">' +
      '<table:table-row><table:table-cell office:value-type="string"><text:p>図の下</text:p>' +
      '<draw:frame table:end-cell-address="図.C3" table:end-x="0.1in" table:end-y="0.1in" svg:width="1in" svg:height="0.5in" svg:x="0.05in" svg:y="0.02in"><draw:image xlink:href="Pictures/p.png"/></draw:frame>' +
      '</table:table-cell></table:table-row>' +
      '<table:table-row table:number-rows-repeated="1048575"><table:table-cell table:style-name="ceF" table:number-columns-repeated="16384"/></table:table-row>' +
      '</table:table></office:spreadsheet></office:body>';
    const content = '<?xml version="1.0" encoding="UTF-8"?><office:document-content ' + NS + '>' + auto + body + '</office:document-content>';
    const z = buildZip([{ name: 'mimetype', data: B('application/vnd.oasis.opendocument.spreadsheet'), method: 0 },
      { name: 'content.xml', data: B(content) }, { name: 'Pictures/p.png', data: png }]);
    const ab = z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength) as ArrayBuffer;
    const doc: any = await OfficeCore.open(new File([ab], 'b.ods'), ab);
    try {
      const sh = await doc.sheets[0].load();
      expect(sh.drawings.length).toBe(1);
      expect(sh.drawings[0]).toMatchObject({ kind: 'twoCellAnchor', from: { c: 0, r: 0 }, to: { c: 2, r: 2 } });
      expect(sh.drawings[0].pic.kind).toBe('png');
      expect(sh.rows.size).toBe(1);   // 塗りだけの 1,048,575 行は並べない
    } finally { doc.destroy(); }
  });
});

describe('細工した表 (N1)', () => {
  test('結合と繰り返しが 999999999 でも、すぐに読み終えて丸める', async () => {
    const body = '<office:body><office:spreadsheet><table:table table:name="悪"><table:table-column table:number-columns-repeated="999999999"/>' +
      '<table:table-row><table:table-cell office:value-type="string" table:number-columns-spanned="999999999" table:number-rows-spanned="999999999"><text:p>悪</text:p></table:table-cell></table:table-row>' +
      '<table:table-row table:number-rows-repeated="999999999"><table:table-cell office:value-type="string" table:number-columns-repeated="999999999"><text:p>x</text:p></table:table-cell></table:table-row>' +
      '</table:table></office:spreadsheet></office:body>';
    const content = '<?xml version="1.0" encoding="UTF-8"?><office:document-content ' + NS + '>' + body + '</office:document-content>';
    const t0 = Date.now();
    const { wb } = readOds({ content, styles: null, settings: null, meta: null, flat: false, media: null, urls: [], format: 'ods' });
    const load = wb.sheets[0].load;
    if (!load) throw new Error('シートが読めない');
    const sh: any = await load();
    expect(Date.now() - t0).toBeLessThan(10000);
    // 【変更 0.5551】結合はシートの端 (16,384 列・1,048,576 行) で抑える。大きすぎる結合は表 (sheet-view) が使わない (xlsx と同じ)
    expect(sh.merges[0].c2 - sh.merges[0].c1 + 1).toBeLessThanOrEqual(16384);
    expect(sh.merges[0].r2 - sh.merges[0].r1 + 1).toBeLessThanOrEqual(1048576);
    // 中身のある行の繰り返しは、シートのセルの数の上限 (ODS_CELLS) まで並べる (0.820 から。それまでは 1,024 回)
    expect(sh.rows.size * 1024).toBeLessThanOrEqual(ODS_CELLS + 2 * 1024);
    expect(sh.rows.get(2).cells.size).toBeLessThanOrEqual(1024);
  });
});

// 外の見本 (電子成果品ビューワー/ODF見本/a.ods。LibreOffice で作った数量総括表)。無ければ飛ばす
const SAMPLE = path.resolve(__dirname, '../../../ODF見本/a.ods');
describe.skipIf(!fs.existsSync(SAMPLE))('外の見本 (ODF見本/a.ods)', () => {
  test('2 枚のシート・結合・数式の結果・日付', async () => {
    const u8 = fs.readFileSync(SAMPLE);
    const ab = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer;
    const doc: any = await OfficeCore.open(new File([ab], 'a.ods'), ab);
    try {
      expect(doc.sheets.map((s: any) => s.name)).toEqual(['数量総括表', '2枚目']);
      const sh = await doc.sheets[0].load();
      expect(sh.rows.get(2).cells.get(4).v).toBe(180750);
      expect(sh.merges).toEqual([{ r1: 5, c1: 1, r2: 5, c2: 4 }]);
      expect(sh.rows.get(7).cells.get(6).v).toBe(46332);
    } finally { doc.destroy(); }
  });
});
