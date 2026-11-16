// @vitest-environment happy-dom
// 【追加 0.784】0.720・0.721・0.723・0.740 のレビューの OpenDocument の文書 (N1 の結合の数・番号付きの段落・番号の継続元・画像の IRI・FODT の種類の判定)。
// レビューの台本は 0.762 からの組み立てでは中を取り出せないので、同じ入力をここで試す
import { describe, expect, test } from 'vitest';
import { OfficeCore } from '../../src/office-core/index';
import { readOdt } from '../../src/office-core/21-odt';

const NS = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" ' +
  'xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" ' +
  'xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" ' +
  'xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:xml="http://www.w3.org/XML/1998/namespace"';
const STY = '<office:document-styles ' + NS + '><office:styles><text:list-style style:name="Numbers"><text:list-level-style-number text:level="1" style:num-suffix="." style:num-format="1"/></text:list-style></office:styles></office:document-styles>';
const parse = (x: string) => new DOMParser().parseFromString(x, 'application/xml');
const body = (x: string) => '<office:document-content ' + NS + '><office:body><office:text>' + x + '</office:text></office:body></office:document-content>';
const textOf = (p: any) => p.items.map((it: any) => it.text !== undefined ? it.text : (it.img ? '[図]' : '')).join('').replace(/\s+/g, ' ');
const read = async (x: string, media: any = null) => readOdt({ content: parse(body(x)), styles: parse(STY), media, urls: [] });
const paras = async (x: string, media: any = null) => (await read(x, media)).blocks.filter((b: any) => b.para).map((b: any) => textOf(b.para));

describe('文書', () => {
  test('番号付きの段落 (text:numbered-paragraph) の本文を出す', async () => {
    expect(await paras('<text:p>Before</text:p><text:numbered-paragraph text:style-name="Numbers" text:level="1"><text:p>Inspect anchor bolts</text:p></text:numbered-paragraph><text:p>After</text:p>'))
      .toEqual(['Before', '1. Inspect anchor bolts', 'After']);
  });
  test('text:continue-list はその xml:id のリストから続ける', async () => {
    const li = (t: string) => '<text:list-item><text:p>' + t + '</text:p></text:list-item>';
    const x = '<text:list xml:id="ListA" text:style-name="Numbers">' + li('a1') + li('a2') + '</text:list>' +
      '<text:list xml:id="ListB" text:style-name="Numbers"><text:list-item text:start-value="10"><text:p>b10</text:p></text:list-item>' + li('b11') + '</text:list>' +
      '<text:list text:style-name="Numbers" text:continue-list="ListA">' + li('a3') + '</text:list>';
    expect(await paras(x)).toEqual(['1. a1', '2. a2', '10. b10', '11. b11', '3. a3']);
  });
  test('画像の参照は ./ を繰り返し外し、%xx を戻した名前でも探す', async () => {
    const asked: string[] = [];
    const media = { get: async (n: string) => { asked.push(n); return n === 'Pictures/red image.png' ? { url: 'blob:x', kind: 'png', w: 3, h: 2 } : null; } };
    const x = '<text:p><draw:frame svg:width="1cm" svg:height="1cm"><draw:image xlink:href="././Pictures/red%20image.png"/></draw:frame></text:p>';
    expect(await paras(x, media)).toEqual(['[図]']);
    expect(asked).toEqual(['Pictures/red%20image.png', 'Pictures/red image.png']);
  });
  test('N1: 縦の結合の横の数がとても大きくても固まらない (1,024 まで)', async () => {
    const x = '<table:table><table:table-column/><table:table-row><table:table-cell table:number-columns-spanned="1000000000" table:number-rows-spanned="2"><text:p>x</text:p></table:table-cell></table:table-row>' +
      '<table:table-row><table:covered-table-cell/></table:table-row></table:table>';
    const t0 = Date.now();
    const m = await read(x);
    expect(m.blocks.length).toBeGreaterThan(0);
    expect(Date.now() - t0).toBeLessThan(5000);
  });
});

describe('FODT の種類の判定', () => {
  test.each([
    'office:mimetype="application/vnd.oasis.opendocument.text"',
    "office:mimetype='application/vnd.oasis.opendocument.text'",
    'office:mimetype = "application/vnd.oasis.opendocument.text"',
  ])('%s', async attr => {
    const flat = '<?xml version="1.0" encoding="UTF-8"?><office:document ' + NS + ' ' + attr + '><office:body><office:text><text:p>FODT content</text:p></office:text></office:body></office:document>';
    const u8 = new TextEncoder().encode(flat);
    const ab = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer;
    const doc: any = await OfficeCore.open(new File([ab], 'a.fodt'), ab);
    try { expect(doc.format).toBe('fodt'); } finally { doc.destroy(); }
  });
  test('別の接頭辞 (同じ名前空間) でも文書として開く', async () => {
    const flat = '<?xml version="1.0" encoding="UTF-8"?><o:document xmlns:o="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" o:mimetype="application/vnd.oasis.opendocument.text"><o:body><o:text><text:p>FODT content</text:p></o:text></o:body></o:document>';
    const u8 = new TextEncoder().encode(flat);
    const ab = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer;
    const doc: any = await OfficeCore.open(new File([ab], 'a.fodt'), ab);
    try { expect(doc.format).toBe('fodt'); } finally { doc.destroy(); }
  });
});
