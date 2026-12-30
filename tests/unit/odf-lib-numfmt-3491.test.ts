// @vitest-environment happy-dom
// 【追加 0.3491】表示用ライブラリで開く ODS の表示形式 (src/office-core/odf-lib-numfmt.ts)。
// 漢数字・元号の略記・日本語の午前/午後は、変換の部品が落とすので、渡す前に内蔵の読み取りの書式記号の印にし、描き手の口で内蔵の計算で出す。
// 期待の値は LibreOffice 24.2 が出したもの (0.3384 の突き合わせの numfmt.ods を CSV に書き出して確かめた)
import { describe, expect, it } from 'vitest';
import { storedZip } from '../../src/office-core/ooxml/flat-opc';
import { odfLibFormat, odfLibMark, odfLibUnmark, odfLibNumFmtZip, rewriteDataStyles } from '../../src/office-core/odf/lib-numfmt';
import { BUILD_PATCHES } from '../../src/common/lib-patches.mjs';

const NS = ' xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0"' +
  ' xmlns:number="urn:oasis:names:tc:opendocument:xmlns:datastyle:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0"' +
  ' xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"';
const enc = (s: string) => new TextEncoder().encode(s);
const dec = (b: Uint8Array) => new TextDecoder().decode(b);
const nat = (name: string, fmt: string, style: string) => '<number:number-style style:name="' + name + '" number:language="ja" number:country="JP" number:transliteration-format="' + fmt +
  '" number:transliteration-language="ja" number:transliteration-country="JP" number:transliteration-style="' + style + '"><number:number number:decimal-places="0" number:min-decimal-places="0" number:min-integer-digits="1"/></number:number-style>';
const STYLES = '<?xml version="1.0" encoding="UTF-8"?><office:document-styles' + NS + '><office:styles>' +
  nat('N1', '一', 'short') + nat('N4', '一', 'long') + nat('N3', '１', 'short') +
  '<number:number-style style:name="N9" number:language="ja" number:country="JP"><number:number number:decimal-places="2" number:min-decimal-places="2" number:min-integer-digits="1"/></number:number-style>' +
  '</office:styles></office:document-styles>';
const CONTENT = '<?xml version="1.0" encoding="UTF-8"?><office:document-content' + NS + '><office:automatic-styles>' +
  '<number:date-style style:name="N10" number:language="ja" number:country="JP"><number:era/><number:year number:calendar="gengou"/><number:text>.</number:text><number:month number:calendar="gengou"/><number:text>.</number:text><number:day number:calendar="gengou"/></number:date-style>' +
  '<number:date-style style:name="N11" number:language="ja" number:country="JP"><number:era number:style="long" number:calendar="gengou"/><number:year number:calendar="gengou"/><number:text>年</number:text></number:date-style>' +
  '<number:time-style style:name="N12" number:language="ja" number:country="JP"><number:am-pm/><number:text> </number:text><number:hours/><number:text>:</number:text><number:minutes number:style="long"/></number:time-style>' +
  '<number:time-style style:name="N13" number:language="en" number:country="US"><number:hours/><number:text>:</number:text><number:minutes number:style="long"/><number:text> </number:text><number:am-pm/></number:time-style>' +
  '<number:number-style style:name="N14P0" style:volatile="true" number:language="ja" number:country="JP"><number:number number:decimal-places="0" number:min-decimal-places="0" number:min-integer-digits="1"/></number:number-style>' +
  nat('N14', '一', 'short').replace('</number:number-style>', '<style:map style:condition="value()&gt;=100" style:apply-style-name="N14P0"/></number:number-style>') +
  '<style:style style:name="ce1" style:family="table-cell" style:data-style-name="N10"/>' +
  '</office:automatic-styles><office:body><office:spreadsheet><table:table table:name="S"><table:table-row><table:table-cell office:value-type="float" office:value="1">' +
  '<text:p>&lt;number:am-pm/&gt; は本文の文字</text:p></table:table-cell></table:table-row></table:table></office:spreadsheet></office:body></office:document-content>';
const MIME = 'application/vnd.oasis.opendocument.spreadsheet';
const ods = (styles = STYLES, content = CONTENT) => storedZip([
  { name: 'META-INF/manifest.xml', data: enc('<manifest/>') }, { name: 'styles.xml', data: enc(styles) },
  { name: 'mimetype', data: enc(MIME) }, { name: 'content.xml', data: enc(content) }, { name: 'Pictures/a.png', data: new Uint8Array([1, 2, 3]) }]);
function entries(zip: Uint8Array) {
  const dv = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const out: Record<string, Uint8Array> = {};
  const order: string[] = [];
  let p = 0;
  while (p + 30 <= zip.length && dv.getUint32(p, true) === 0x04034b50) {
    const size = dv.getUint32(p + 18, true), nl = dv.getUint16(p + 26, true), xl = dv.getUint16(p + 28, true);
    const name = dec(zip.subarray(p + 30, p + 30 + nl));
    order.push(name);
    out[name] = zip.subarray(p + 30 + nl + xl, p + 30 + nl + xl + size);
    p += 30 + nl + xl + size;
  }
  return { out, order };
}
/** 印にした表示形式の名前 → 印の中の書式記号 */
function marks(xml: string) {
  const r: Record<string, string> = {};
  for (const m of xml.matchAll(/style:name="([^"]+)"[^>]*><number:text>([^<]*)<\/number:text><\/number:[a-z-]+-style>/g)) {
    const code = odfLibUnmark('"' + m[2] + '"');
    if (code !== null) r[m[1]] = code;
  }
  return r;
}
const show = (code: string, v: number) => odfLibFormat(v, '"' + odfLibMark(code) + '"')?.text;

describe('渡す前の ODS の表示形式の印 (0.3491)', () => {
  it('漢数字・元号の略記・日本語の午前/午後と、それを条件で使う表示形式だけを印にする', async () => {
    const z = await odfLibNumFmtZip(ods().buffer as ArrayBuffer);
    expect(z).not.toBeNull();
    const { out, order } = entries(z!);
    expect(order[0]).toBe('mimetype');
    expect(order.slice(1).sort()).toEqual(['META-INF/manifest.xml', 'Pictures/a.png', 'content.xml', 'styles.xml']);
    expect([...out['Pictures/a.png']]).toEqual([1, 2, 3]);
    const st = dec(out['styles.xml']), ct = dec(out['content.xml']);
    expect(Object.keys(marks(st)).sort()).toEqual(['N1', 'N3', 'N4']);
    expect(Object.keys(marks(ct)).sort()).toEqual(['N10', 'N12', 'N14']);
    expect(st).toContain('<number:number-style style:name="N9" number:language="ja" number:country="JP"><number:number number:decimal-places="2"');
    expect(ct).toContain('<number:era number:style="long" number:calendar="gengou"/>');   // N11 (長い元号) はライブラリのまま
    expect(ct).toContain('style:name="N13"');
    expect(ct).toContain('<number:hours/><number:text>:</number:text><number:minutes number:style="long"/><number:text> </number:text><number:am-pm/>');
    // 本文はそのまま (本文の文字の中の「<number:am-pm/>」も)
    expect(ct.slice(ct.indexOf('<office:body>'))).toBe(CONTENT.slice(CONTENT.indexOf('<office:body>')));
    // 印の書式記号で、LibreOffice と同じに出る
    const m = { ...marks(st), ...marks(ct) };
    expect(show(m.N1, 1234)).toBe('一二三四');
    expect(show(m.N4, 1234)).toBe('一千二百三十四');
    expect(show(m.N3, 1234)).toBe('１２３４');
    expect(show(m.N10, 46000)).toBe('R7.12.9');
    expect(show(m.N12, 0.75)).toBe('午後 6:00');
    expect(show(m.N12, 0.25)).toBe('午前 6:00');
    expect(show(m.N14, 1234)).toBe('1234');   // 100 以上は条件の先 (算用数字)
    expect(show(m.N14, 5)).toBe('五');
  });
  it('直しが要らなければ null (元のまま渡す)', async () => {
    const plain = STYLES.replace(/<number:number-style style:name="N[134]"[\s\S]*?<\/number:number-style>/g, '');
    const content = CONTENT.replace(/<number:(date|time|number)-style style:name="N1[0-4]P?0?"[\s\S]*?<\/number:\1-style>/g, '').replace('<number:am-pm/>', 'am-pm');
    expect(await odfLibNumFmtZip(ods(plain, content).buffer as ArrayBuffer)).toBeNull();
    expect(await odfLibNumFmtZip(new Uint8Array([1, 2, 3]).buffer as ArrayBuffer)).toBeNull();
  });
  it('rewriteDataStyles: 接頭辞の違い・空の要素・名前の文字参照', () => {
    const f = new Map([['a&b', 'X'], ['E', 'Y']]);
    const r = rewriteDataStyles('<n:date-style style:name="a&amp;b"><n:era/></n:date-style><n:number-style style:name="E"/><n:number-style style:name="Z"><n:number/></n:number-style>', f);
    expect(r).toBe('<n:date-style style:name="a&amp;b"><n:text>' + odfLibMark('X') + '</n:text></n:date-style><n:number-style style:name="E"><n:text>' + odfLibMark('Y') +
      '</n:text></n:number-style><n:number-style style:name="Z"><n:number/></n:number-style>');
  });
});

describe('描き手の口 (0.3491)', () => {
  it('xlsx の [DBNum1]〜[DBNum3]・午前/午後 も内蔵の計算で出す (描き手は算用数字・「午前/午後」の文字のまま出していた)', () => {
    expect(odfLibFormat(1234, '[DBNum1][$-411]General')?.text).toBe('千二百三十四');
    expect(odfLibFormat(1234, '[DBNum2][$-411]General')?.text).toBe('壱阡弐百参拾四');
    expect(odfLibFormat(0.75, '午前/午後 h:mm')?.text).toBe('午後 6:00');
    expect(odfLibFormat(5, '[Red][DBNum1]0')).toEqual({ text: '五', color: '#FF0000' });
  });
  it('ほかの書式は描き手のまま (undefined)。割る数のある区画も描き手に任せる', () => {
    expect(odfLibFormat(1234, '0.00')).toBeUndefined();
    expect(odfLibFormat(1234, '[$-411]ggge"年"')).toBeUndefined();
    expect(odfLibFormat(1234, 'AM/PM h:mm')).toBeUndefined();
    expect(odfLibFormat(123456789, '[DBNum1]0.0"百万"', false, [1000000])).toBeUndefined();
    expect(odfLibFormat(1234, '[DBNum1]0', false, [1])?.text).toBe('一二三四');
    expect(odfLibFormat(1, '"QDNF:@@"')).toBeUndefined();
  });
  it('1904 年起点の日付', () => {
    expect(odfLibFormat(0, '[DBNum1]yyyy"年"m"月"d"日"', true)?.text).toBe('一九〇四年一月一日');
  });
  it('口を足す書き換えは台帳にあり、埋め込みで 1 か所', () => {
    const p = BUILD_PATCHES.find(x => x.id === 'ooxml-numfmt-hook')!;
    expect(p.expected).toBe(1);
    const src = 'function g(){return null}function $(e,t,n,r,i,o){let s=e,l=g(s,t);if(l===null)return 1}';
    const out = src.replace(p.find, p.replacer!(new Set()) as any);
    expect(out).toBe('function g(){return null}function $(e,t,n,r,i,o){let __qdNf=typeof self<"u"&&self.QdNumFmt?.(e,t,n,r);if(__qdNf)return __qdNf;let s=e,l=g(s,t);if(l===null)return 1}');
    const fn = new Function('self', out + ';return $;');
    expect(fn({ QdNumFmt: () => ({ text: '口' }) })(1, '0')).toEqual({ text: '口' });
    expect(fn({})(1, '0')).toBe(1);
  });
});
