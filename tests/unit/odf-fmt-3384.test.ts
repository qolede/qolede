// @vitest-environment happy-dom
// 【追加 0.3384】OpenDocument を読むオープンソースとの突き合わせ E1・E4〜E8 の直し。
// 表示形式の XML は LibreOffice 24.2 が書いたもの、期待の値は LibreOffice 24.2 が出したもの (CSV に書き出して確かめた)
import { describe, expect, it } from 'vitest';
import { NumFmt } from '../../src/office-core/common/numfmt';
import { readFlatOds } from '../../src/office-core/odf/ods';
import { odfFormatCode } from './ods-fmt-live';   // 【変更 0.9911】書式記号は rust/kernels で作る
import { readFlatOdt } from '../../src/office-core/odf/odt';

const NS = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" ' +
  'xmlns:number="urn:oasis:names:tc:opendocument:xmlns:datastyle:1.0" xmlns:loext="urn:org:documentfoundation:names:experimental:office:xmlns:loext:1.0"';
const show = (xml: string, vals: number[]) => {
  const doc = new DOMParser().parseFromString('<r ' + NS + '>' + xml + '</r>', 'application/xml');
  const map = new Map<string, Element>([['S', doc.documentElement.firstElementChild as Element]]);
  const code = odfFormatCode('S', map);
  if (code === null) throw new Error('書式記号にならない');
  return vals.map(v => NumFmt.format(v, code).text);
};
const num = (inner: string, attrs = '') => '<number:number-style style:name="S" number:language="ja" number:country="JP"' + attrs + '>' + inner + '</number:number-style>';
const nat = (fmt: string, style: string) => num('<number:number number:decimal-places="0" number:min-decimal-places="0" number:min-integer-digits="1"/>',
  ' number:transliteration-format="' + fmt + '" number:transliteration-language="ja" number:transliteration-country="JP" number:transliteration-style="' + style + '"');
const V = [0, 1, 10, 11, 100, 110, 1000, 1001, 1234, 10000, 10010, 12345, 100000];

describe('表示形式 (0.3384)', () => {
  it('E1 分数の整数部は min-integer-digits があれば出す ("0" でも)', () => {
    const fr = (a: string) => num('<number:fraction' + a + ' number:min-numerator-digits="1" loext:max-numerator-digits="1" number:min-denominator-digits="1" number:max-denominator-value="9"/>');
    expect(show(fr(' number:min-integer-digits="0"'), [0.5, 3.14159, -2.25])).toEqual([' 1/2', '3 1/7', '-2 1/4']);
    expect(show(fr(' number:min-integer-digits="1"'), [0.5, 3.14159])).toEqual(['0 1/2', '3 1/7']);
    expect(show(fr(''), [0.5, 3.14159, -2.25])).toEqual(['1/2', '22/7', '-9/4']);
    expect(show(num('<number:fraction number:min-integer-digits="0" number:min-numerator-digits="2" loext:max-numerator-digits="2" number:denominator-value="16"/>'), [3.14159]))
      .toEqual(['3  2/16']);
  });
  it('E4 漢数字の long は LibreOffice の位取り、medium は万で区切る、大字の 0 は零', () => {
    expect(show(nat('一', 'long'), V).join(' ')).toBe('〇 一 十 十一 百 百十 一千 一千一 一千二百三十四 一万 一万十 一万二千三百四十五 十万');
    expect(show(nat('壱', 'long'), V).join(' ')).toBe('零 壱 拾 拾壱 百 百拾 壱阡 壱阡壱 壱阡弐百参拾四 壱萬 壱萬拾 壱萬弐阡参百四拾伍 拾萬');
    expect(show(nat('１', 'long'), V).join(' ')).toBe('０ １ 十 十１ 百 百十 １千 １千１ １千２百３十４ １万 １万十 １万２千３百４十５ 十万');
    expect(show(nat('一', 'medium'), V).join(' ')).toBe('〇 一 一〇 一一 一〇〇 一一〇 一〇〇〇 一〇〇一 一二三四 一万 一万一〇 一万二三四五 一〇万');
    expect(show(nat('壱', 'medium'), V).join(' ')).toBe('零 壱 壱零 壱壱 壱零零 壱壱零 壱零零零 壱零零壱 壱弐参四 壱萬 壱萬壱零 壱萬弐参四伍 壱零萬');
    expect(show(nat('壱', 'short'), [0, 10, 1234])).toEqual(['零', '壱零', '壱弐参四']);
    expect(show(nat('一', 'short'), [0, 10, 1234])).toEqual(['〇', '一〇', '一二三四']);
    // Excel の [DBNum] は今までどおり (千二百三十四・壱阡弐百参拾四、大字の 0 は〇)
    expect(NumFmt.format(1234, '[DBNum1]G/標準').text).toBe('千二百三十四');
    expect(NumFmt.format(10, '[DBNum2]0').text).toBe('壱〇');
  });
  it('E5 日本語の am-pm は 午前・午後、Excel の 午前/午後 の書式記号も', () => {
    const t = (lang: string, ampmFirst: boolean) => '<number:time-style style:name="S" number:language="' + lang + '">' +
      (ampmFirst ? '<number:am-pm/><number:text> </number:text>' : '') + '<number:hours/><number:text>:</number:text><number:minutes number:style="long"/>' +
      (ampmFirst ? '' : '<number:text> </number:text><number:am-pm/>') + '</number:time-style>';
    expect(show(t('ja', true), [0.25, 0.75, 0])).toEqual(['午前 6:00', '午後 6:00', '午前 12:00']);
    expect(show(t('ja', false), [0.25, 0.75])).toEqual(['6:00 午前', '6:00 午後']);
    expect(show(t('en', true), [0.25, 0.75])).toEqual(['AM 6:00', 'PM 6:00']);
    expect(NumFmt.format(0.6, '午前/午後h"時"mm"分"').text).toBe('午後2時24分');
  });
  it('E6 ? の桁 (decimal-replacement・max-blank-integer-digits) は空白で埋める', () => {
    const n = (a: string) => num('<number:number ' + a + '/>');
    expect(show(n('number:decimal-places="3" number:min-decimal-places="0" number:decimal-replacement=" " number:min-integer-digits="1" loext:max-blank-integer-digits="1"'), [1.5, 12.25, 0.125]))
      .toEqual(['1.5  ', '12.25 ', ' .125']);
    expect(show(n('number:decimal-places="2" number:min-decimal-places="1" number:decimal-replacement=" " number:min-integer-digits="1"'), [1.5, 12.25, 0.125]))
      .toEqual(['1.5 ', '12.25', '0.13']);
    expect(show(n('number:decimal-places="3" number:min-decimal-places="0" number:min-integer-digits="1"'), [1.5])).toEqual(['1.5']);   // 置き換えなしは今までどおり
  });
});

const ONS = ' xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0"' +
  ' xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0"' +
  ' xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0"' +
  ' xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink"';
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const SVM = btoa('VCLMTF\u0001\u00001\u0000\u0000\u0000');   // LibreOffice の StarView Metafile (表示できない形式)
describe('書体・画像 (0.3384)', () => {
  it('E7 表計算のセルの日本語の書体 (font-name-asian) を nameEa に', async () => {
    const xml = '<?xml version="1.0"?><office:document' + ONS + ' office:mimetype="application/vnd.oasis.opendocument.spreadsheet">' +
      '<office:font-face-decls><style:font-face style:name="Liberation Sans" svg:font-family="&apos;Liberation Sans&apos;"/><style:font-face style:name="游ゴシック" svg:font-family="游ゴシック"/></office:font-face-decls>' +
      '<office:automatic-styles><style:style style:name="ce1" style:family="table-cell"><style:text-properties style:font-name="Liberation Sans" style:font-name-asian="游ゴシック"/></style:style></office:automatic-styles>' +
      '<office:body><office:spreadsheet><table:table table:name="表1"><table:table-row><table:table-cell table:style-name="ce1" office:value-type="string"><text:p>日本語</text:p></table:table-cell></table:table-row></table:table></office:spreadsheet></office:body></office:document>';
    const { wb } = await readFlatOds(xml, [] as unknown as Parameters<typeof readFlatOds>[1]);
    const load = wb.sheets[0].load;
    if (!load) throw new Error('シートが読めない');
    const sh = await load() as unknown as { rows: Map<number, { cells: Map<number, { s: number }> }> };
    expect(wb.xfs[sh.rows.get(1)!.cells.get(1)!.s].font).toMatchObject({ name: 'Liberation Sans', nameEa: '游ゴシック' });
  });
  it('E8 枠に画像が 2 つあるとき、出せない 1 つ目 (SVM) より出せる 2 つ目 (PNG) を使う', async () => {
    const img = (b64: string) => '<draw:image><office:binary-data>' + b64 + '</office:binary-data></draw:image>';
    const xml = '<?xml version="1.0"?><office:document' + ONS + ' office:mimetype="application/vnd.oasis.opendocument.text"><office:body><office:text>' +
      '<text:p><draw:frame svg:width="1cm" svg:height="1cm">' + img(SVM) + img(PNG) + '</draw:frame></text:p>' +
      '<text:p><draw:frame svg:width="1cm" svg:height="1cm">' + img(SVM) + '</draw:frame></text:p></office:text></office:body></office:document>';
    const urls = [] as unknown as Parameters<typeof readFlatOdt>[1];
    const m = await readFlatOdt(xml, urls);
    const imgs = m.blocks.flatMap(b => ((b as { para?: { items: { img?: { kind: string; url: string | null } }[] } }).para?.items || []).map(i => i.img).filter(Boolean));
    expect(imgs.map(i => i!.kind)).toEqual(['png', 'unknown']);
    expect(imgs[0]!.url).toBeTruthy();
  });
});
