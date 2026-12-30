// @vitest-environment happy-dom
// 【追加 0.795】0.680・0.701・0.720 のレビューの FODS (表示形式 8 件・繰り返し行 2 件・非表示のグループ・非表示の文字・文字スタイルの継承・BOM・数式のヒント)。
// 入力はレビューの台本 (reports/review-0680-fods-*-check.cjs など) と同じ形の、平らな FODS
import { describe, expect, test } from 'vitest';
import { OfficeCore } from '../../src/office-core/index';
import { odfDateSerial, odfFormulaText } from './ref/ods-ts';   // 【変更 0.9911】ods.ts から rust/kernels に移した (凍結した TS と突き合わせる: wasm-kernels-9911)
import { odfFormatCode } from './ods-fmt-live';
import { NumFmt } from '../../src/office-core/common/numfmt';

const NS = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" ' +
  'xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" ' +
  'xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:number="urn:oasis:names:tc:opendocument:xmlns:datastyle:1.0"';
const fods = (styles: string, body: string, decl = '<?xml version="1.0" encoding="UTF-8"?>') =>
  decl + '<office:document ' + NS + ' office:version="1.3" office:mimetype="application/vnd.oasis.opendocument.spreadsheet">' +
  '<office:styles>' + styles + '</office:styles><office:body><office:spreadsheet><table:table table:name="S">' + body + '</table:table></office:spreadsheet></office:body></office:document>';
const open = async (xml: string | Uint8Array) => {
  const u8 = typeof xml === 'string' ? new TextEncoder().encode(xml) : xml;
  const buf = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer;
  const doc: any = await OfficeCore.open(new File([buf], 'a.fods'), buf);
  const sh = await doc.sheets[0].load();
  return { doc, sh };
};
const cell = (v: string, extra = '') => '<table:table-cell office:value-type="string"' + extra + '><text:p>' + v + '</text:p></table:table-cell>';
/** 表示形式だけを読んで書式記号にする */
const code = (styleXml: string) => {
  const d = new DOMParser().parseFromString('<r ' + NS + '>' + styleXml + '</r>', 'application/xml');
  const map = new Map<string, Element>();
  for (const e of Array.from(d.documentElement.children)) { const n = Array.from(e.attributes).find(a => /name$/.test(a.name))?.value; if (n) map.set(n, e); }
  return (name: string) => odfFormatCode(name, map);
};
const fmt = (c: string | null, v: number) => (c === null ? null : NumFmt.format(v, c).text);

describe('表示形式', () => {
  test('表示倍率 100 は書式で表せないので表示の文字 (null)。1,000 は今までどおり ,', () => {
    const c = code('<number:number-style style:name="A"><number:number number:decimal-places="0" number:display-factor="100"/></number:number-style>' +
      '<number:number-style style:name="B"><number:number number:decimal-places="0" number:display-factor="1000"/></number:number-style>');
    expect(c('A')).toBeNull();
    expect(fmt(c('B'), 12500000)).toBe('12500');
  });
  test('埋め込みの文字を桁の間に置く (12345 の位置 3 の - は 12-345)', () => {
    const c = code('<number:number-style style:name="A"><number:number number:decimal-places="0" number:min-integer-digits="1"><number:embedded-text number:position="3">-</number:embedded-text></number:number></number:number-style>');
    expect(fmt(c('A'), 12345)).toBe('12-345');
  });
  test('指数の間隔 3 と、正の指数の + を出さない指定', () => {
    const c = code('<number:number-style style:name="A"><number:scientific-number number:decimal-places="2" number:min-exponent-digits="2" number:exponent-interval="3"/></number:number-style>' +
      '<number:number-style style:name="B"><number:scientific-number number:decimal-places="2" number:min-exponent-digits="2" number:forced-exponent-sign="false"/></number:number-style>');
    expect(fmt(c('A'), 12345)).toBe('12.35E+03');
    expect(fmt(c('B'), 12345)).toBe('1.23E04');
  });
  test('分数の分母の上限: 9 は ?、3 は表せないので表示の文字', () => {
    const c = code('<number:number-style style:name="A"><number:fraction number:min-numerator-digits="1" number:max-denominator-value="9"/></number:number-style>' +
      '<number:number-style style:name="B"><number:fraction number:min-numerator-digits="1" number:max-denominator-value="3"/></number:number-style>');
    expect(c('A')).toBe('?/?');
    expect(c('B')).toBeNull();
  });
  test('分だけの書式は表示の文字。累積の分:秒は 1 時間 30 分を 90:00', () => {
    const c = code('<number:time-style style:name="A"><number:minutes/><number:text> 分</number:text></number:time-style>' +
      '<number:time-style style:name="B" number:truncate-on-overflow="false"><number:minutes number:style="long"/><number:text>:</number:text><number:seconds number:style="long"/></number:time-style>' +
      '<number:time-style style:name="C"><number:minutes number:style="long"/><number:text>:</number:text><number:seconds number:style="long"/></number:time-style>');
    expect(c('A')).toBeNull();
    expect(fmt(c('B'), 1.5 / 24)).toBe('90:00');
    expect(fmt(c('C'), 1.5 / 24)).toBe('30:00');
  });


  test('数式のヒント: 二重引用符の中はそのまま', () => {
    expect(odfFormulaText('of:=IF([.A1]>0;"[A;B]";"なし")')).toBe('=IF(A1>0,"[A;B]","なし")');
    expect(odfFormulaText('of:=SUM([.A1];[.A2])')).toBe('=SUM(A1,A2)');
    expect(odfFormulaText('of:="a""b;"&[.A1]')).toBe('="a""b;"&A1');
  });
});

describe('表の作り', () => {
  test('1,025 回繰り返した中身のある行も全部読む', async () => {
    const { doc, sh } = await open(fods('', '<table:table-row table:number-rows-repeated="1025">' + cell('v') + '</table:table-row><table:table-row>' + cell('end') + '</table:table-row>'));
    try {
      expect(sh.rows.get(1025)?.cells.get(1)?.v).toBe('v');
      expect(sh.rows.get(1026)?.cells.get(1)?.v).toBe('end');
    } finally { doc.destroy(); }
  });
  test('繰り返しの行の横の結合は各行に付く', async () => {
    const { doc, sh } = await open(fods('', '<table:table-row table:number-rows-repeated="3">' + cell('H', ' table:number-columns-spanned="2"') + '<table:covered-table-cell/>' + cell('x') + '</table:table-row>'));
    try { expect(sh.merges.map((m: any) => [m.r1, m.c1, m.r2, m.c2])).toEqual([[1, 1, 1, 2], [2, 1, 2, 2], [3, 1, 3, 2]]); } finally { doc.destroy(); }
  });
  test('table:display="false" の行・列のグループの中を隠す', async () => {
    const body = '<table:table-column-group table:display="false"><table:table-column/></table:table-column-group><table:table-column/>' +
      '<table:table-row-group table:display="false"><table:table-row>' + cell('Detail A') + cell('Detail B') + '</table:table-row></table:table-row-group>' +
      '<table:table-row>' + cell('Detail C') + cell('Total') + '</table:table-row>';
    const { doc, sh } = await open(fods('', body));
    try {
      expect(sh.rows.get(1)?.hidden).toBe(true);
      expect(sh.rows.get(2)?.hidden).toBe(false);
      expect(sh.cols.map((c: any) => c.hidden)).toEqual([true, false]);
    } finally { doc.destroy(); }
  });
  test('文字スタイル: 親の赤・太字を継ぎ、text:display="none" の文字は出さない', async () => {
    const styles = '<style:style style:name="Parent" style:family="text"><style:text-properties fo:color="#ff0000" fo:font-weight="bold"/></style:style>' +
      '<style:style style:name="Child" style:family="text" style:parent-style-name="Parent"><style:text-properties fo:font-style="italic"/></style:style>' +
      '<style:style style:name="Hide" style:family="text"><style:text-properties text:display="none"/></style:style>';
    const body = '<table:table-row><table:table-cell office:value-type="string"><text:p>a<text:span text:style-name="Child">B</text:span></text:p></table:table-cell>' +
      '<table:table-cell office:value-type="string"><text:p>Accepted <text:span text:style-name="Hide">DraftOnly</text:span> value</text:p></table:table-cell></table:table-row>';
    const { doc, sh } = await open(fods(styles, body));
    try {
      const c1 = sh.rows.get(1)?.cells.get(1);
      const run = (c1?.rich || []).find((r: any) => r.text === 'B');
      expect(run?.font).toMatchObject({ b: true, i: true });
      expect(String(run?.font?.color || '').toLowerCase()).toContain('ff0000');
      expect(sh.rows.get(1)?.cells.get(2)?.v).toBe('Accepted  value');
    } finally { doc.destroy(); }
  });
  test('BOM 付きの FODS (UTF-8・UTF-16LE) も開く', async () => {
    const x = fods('', '<table:table-row>' + cell('BOM test') + '</table:table-row>');
    const u8 = new TextEncoder().encode(x);
    const withBom = new Uint8Array(u8.length + 3); withBom.set([0xEF, 0xBB, 0xBF]); withBom.set(u8, 3);
    const a = await open(withBom);
    try { expect(a.sh.rows.get(1)?.cells.get(1)?.v).toBe('BOM test'); } finally { a.doc.destroy(); }
    const x16 = x.replace('encoding="UTF-8"', 'encoding="UTF-16"');
    const le = new Uint8Array(2 + x16.length * 2); le.set([0xFF, 0xFE]);
    for (let i = 0; i < x16.length; i++) { const c = x16.charCodeAt(i); le[2 + i * 2] = c & 255; le[3 + i * 2] = c >> 8; }
    const b = await open(le);
    try { expect(b.sh.rows.get(1)?.cells.get(1)?.v).toBe('BOM test'); } finally { b.doc.destroy(); }
  });
});
