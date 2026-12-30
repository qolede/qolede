// @vitest-environment happy-dom
// 【追加 0.3383】OpenDocument の文書の番号の形式 (LibreOffice の「①, ②, ③, ...」などの書き方) と章番号 (text:outline-style)。
// 期待の値は LibreOffice 24.2 で同じ番号を出したもの (テキストに書き出して確かめた)
import { describe, expect, it } from 'vitest';
import { readFlatOdt } from '../../src/office-core/odf/odt';
import { odfNumber } from './odf-number-live';   // 【変更 0.9913】番号の字は部品で作る

const V = [1, 2, 10, 11, 20, 21, 36, 47, 48, 100, 110, 1000, 1234, 10000];
const at = (fmt: string, vals = V) => vals.map(n => odfNumber(n, fmt)).join(' ');
describe('番号の形式 (0.3383)', () => {
  it('LibreOffice の「X, Y, Z, ...」の書き方', () => {
    expect(at('①, ②, ③, ...')).toBe('① ② ⑩ ⑪ ⑳ ㉑ ㊱ ㊼ ㊽ 100 110 1000 1234 10000');
    expect(at('一, 二, 三, ...')).toBe('一 二 十 十一 二十 二十一 三十六 四十七 四十八 一百 一百一十 一千 一千二百三十四 一万');
    expect(at('壱, 弐, 参, ...')).toBe('壱 弐 壱零 壱壱 弐零 弐壱 参六 四七 四八 壱零零 壱壱零 壱零零零 壱弐参四 壱萬');
    expect(at('壹, 贰, 叁, ...')).toBe('壹 贰 壹拾 壹拾壹 贰拾 贰拾壹 叁拾陆 肆拾柒 肆拾捌 壹佰 壹佰壹拾 壹仟 壹仟贰佰叁拾肆 壹万');
    expect(at('ア, イ, ウ, ...')).toBe('ア イ コ サ ト ナ ヤ ア イ ク ツ メ ヨ ツ');
    expect(at('ｱ, ｲ, ｳ, ...')).toBe('ｱ ｲ ｺ ｻ ﾄ ﾅ ﾔ ｱ ｲ ｸ ﾂ ﾒ ﾖ ﾂ');
    expect(at('イ, ロ, ハ, ...')).toBe('イ ロ ヌ ル ネ ナ ア ス ン ニ カ メ エ タ');
    expect(at('ｲ, ﾛ, ﾊ, ...')).toBe('ｲ ﾛ ﾇ ﾙ ﾈ ﾅ ｱ ｽ ﾝ ﾆ ｶ ﾒ ｴ ﾀ');
    expect(at('甲, 乙, 丙, ...')).toBe('甲 乙 癸 11 20 21 36 47 48 100 110 1000 1234 10000');
    expect(at('子, 丑, 寅, ...')).toBe('子 丑 酉 戌 20 21 36 47 48 100 110 1000 1234 10000');
    const W = [5, 9, 12, 13, 15, 27, 43, 10001, 20000, 12345];
    expect(at('壱, 弐, 参, ...', W)).toBe('伍 九 壱弐 壱参 壱伍 弐七 四参 壱萬壱 弐萬 壱萬弐参四伍');
    expect(at('ｲ, ﾛ, ﾊ, ...', W)).toBe('ﾎ ﾘ ｦ ﾜ ﾖ ｵ ヱ ﾚ ﾌ ﾘ');
    expect(at('子, 丑, 寅, ...', W)).toBe('辰 申 亥 13 15 27 43 10001 20000 12345');
    expect(at('壹, 貳, 參, ...', W)).toBe('伍 玖 壹拾貳 壹拾參 壹拾伍 貳拾柒 肆拾參 壹萬零壹 貳萬 壹萬貳仟參佰肆拾伍');
    expect(at('ㄱ, ㄴ, ㄷ, ...', W)).toBe('ㅁ ㅈ ㅌ ㅍ ㄱ ㅍ ㄱ ㅁ ㅇ ㅋ');
    // LibreOffice が知らない書き方は算用数字
    expect(at('Ａ, Ｂ, Ｃ, ...', [5, 12])).toBe('5 12');
  });
  it('1 字の書き方は今までどおり', () => {
    expect(odfNumber(3, '①')).toBe('③');
    expect(odfNumber(12, '１')).toBe('１２');
    expect(odfNumber(12, '一')).toBe('一二');
    expect(odfNumber(2, 'ア')).toBe('イ');
    expect(odfNumber(0, 'ア, イ, ウ, ...')).toBe('0');
    expect(odfNumber(1e300, '一, 二, 三, ...')).toBe(String(1e300));
  });
});

const NS = ' xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0"' +
  ' xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"';
const lvl = (n: number, a: string) => '<text:outline-level-style text:level="' + n + '" ' + a + '/>';
const fodt = (outline: string, body: string) => '<?xml version="1.0"?><office:document' + NS + ' office:mimetype="application/vnd.oasis.opendocument.text">' +
  '<office:styles>' + outline + '<style:style style:name="H" style:family="paragraph" style:default-outline-level="1"/></office:styles>' +
  '<office:body><office:text>' + body + '</office:text></office:body></office:document>';
const lines = async (xml: string) => {
  const m = await readFlatOdt(xml, [] as unknown as Parameters<typeof readFlatOdt>[1]);
  return m.blocks.map(b => (b as { para?: { items: { text?: string }[] } }).para?.items.map(i => i.text ?? '').join('') ?? '');
};
describe('見出しの章番号 (0.3383)', () => {
  it('outline-style の前後の文字・上の段の番号・番号なしの段・やり直し', async () => {
    const outline = '<text:outline-style style:name="Outline">' + lvl(1, 'style:num-prefix="第" style:num-suffix="章 " style:num-format="1"') +
      lvl(2, 'style:num-suffix=" " style:num-format="1" text:display-levels="2"') + lvl(3, 'style:num-format=""') +
      lvl(4, 'style:num-format="ア, イ, ウ, ..." style:num-suffix=")"') + '</text:outline-style>';
    const h = (n: number, t: string, a = '') => '<text:h text:style-name="H" text:outline-level="' + n + '"' + a + '>' + t + '</text:h>';
    const body = '<text:p>前</text:p>' + h(1, '総則') + h(2, '目的') + h(3, '細目') + h(4, 'その1') + h(4, 'その2') + h(2, '範囲') +
      h(1, '設計') + h(2, '概要') + h(1, '付録', ' text:is-list-header="true"') + h(1, '再開', ' text:restart-numbering="true" text:start-value="5"');
    const E = '\u2002';   // 番号の後ろの間 (箇条書きと同じ)
    expect(await lines(fodt(outline, body))).toEqual(['前', '第1章 ' + E + '総則', '1.1 ' + E + '目的', '細目', 'ア)' + E + 'その1', 'イ)' + E + 'その2',
      '1.2 ' + E + '範囲', '第2章 ' + E + '設計', '2.1 ' + E + '概要', '付録', '第5章 ' + E + '再開']);
  });
  it('章番号のスタイルが無い・すべて番号なしの文書は今までどおり', async () => {
    const h = '<text:h text:style-name="H" text:outline-level="1">見出し</text:h>';
    expect(await lines(fodt('', h))).toEqual(['見出し']);
    expect(await lines(fodt('<text:outline-style style:name="Outline">' + lvl(1, 'style:num-format=""') + '</text:outline-style>', h))).toEqual(['見出し']);
  });
});
