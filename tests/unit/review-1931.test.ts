// @vitest-environment happy-dom
// 【追加 0.1931】36 回目のコード全体レビュー: XML の読み取りの誤りの文 (R1)・parsererror の見分けを 1 つに (RF1)・中身の無い <rdf:li/> (R2)・
//   データツリーの「値をコピー」の大きさの上限 (R3)・地図の吹き出しの表 (RF2)
import { afterEach, describe, expect, test } from 'vitest';
import { setXmlErrorNsForTest, xmlBroken, xmlErrorText, xmlParserError } from '../../src/common/text/xml-error';
import { Xml } from '../../src/app/formats/data/data-read';
import { boardFromXmp } from '../../src/common/delivery/chalkboard';
import { dataValueText } from '../../src/app/formats/data/data-show';
import { popTable } from '../../src/app/formats/geo/geo-map';

const XHTML = 'http://www.w3.org/1999/xhtml';
/** Chromium が入れるのと同じ形の parsererror (textContent に改行が無い) */
function chromiumError(reason: string, line = 3, col = 13) {
  const doc = document.implementation.createDocument(null, 'root', null);
  const pe = doc.createElementNS(XHTML, 'parsererror');
  const h1 = doc.createElementNS(XHTML, 'h3'); h1.textContent = 'This page contains the following errors:';
  const d = doc.createElementNS(XHTML, 'div'); d.textContent = 'error on line ' + line + ' at column ' + col + ': ' + reason + '\n';
  const h2 = doc.createElementNS(XHTML, 'h3'); h2.textContent = 'Below is a rendering of the page up to the first error.';
  pe.append(h1, d, h2);
  doc.documentElement.appendChild(pe);
  return doc;
}
afterEach(() => setXmlErrorNsForTest(undefined));

describe('R1・RF1 XML の読み取りの誤り', () => {
  test('理由の後ろに英語の決まり文句を付けない (データツリー・簡易整合確認の文)', () => {
    setXmlErrorNsForTest(XHTML);
    const doc = chromiumError('Entity too big');
    expect(pe(doc).textContent).toContain('Below is a rendering');
    expect(Xml.errorOf(doc)).toBe('3 行 13 桁: 実体の展開が大きすぎます (Entity too big)');   // 【変更 0.9651】日本語を添える
    expect(xmlErrorText(xmlParserError(doc), 120)).toBe('3 行 13 桁: 実体の展開が大きすぎます (Entity too big)');
  });
  test('行・桁が無い文は決まり文句だけを外す。長い文は切る', () => {
    const doc = document.implementation.createDocument(null, 'root', null);
    const p = doc.createElementNS(XHTML, 'parsererror');
    p.textContent = 'This page contains the following errors:something went wrongBelow is a rendering of the page up to the first error.';
    doc.documentElement.appendChild(p);
    expect(xmlErrorText(p)).toBe('something went wrong');
    expect(xmlErrorText(pe(chromiumError('x'.repeat(300))), 50)).toHaveLength(51);
    expect(xmlErrorText(null)).toBe('');
  });
  test('ブラウザーの名前空間でない parsererror (正しい XML の中のデータ) は誤りにしない', () => {
    setXmlErrorNsForTest(XHTML);
    const ok = new DOMParser().parseFromString('<root><parsererror>データ</parsererror></root>', 'application/xml');
    expect(xmlParserError(ok)).toBeNull();
    expect(xmlBroken(ok)).toBe(false);
    expect(xmlBroken(chromiumError('x'))).toBe(true);
    expect(xmlBroken(null)).toBe(true);
  });
});
const pe = (doc: Document) => doc.getElementsByTagName('parsererror')[0];

describe('R2 中身の無い <rdf:li/>', () => {
  const xmp = (remarks: string, items: string) => '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about=""' +
    ' xmlns:ph="http://dcpadv.org/schema/3.0/photoinfo" xmlns:me="http://dcpadv.org/schema/3.0/measurement" xmlns:it="http://dcpadv.org/schema/3.0/measurementitem">' +
    '<ph:ConstructionName>工事</ph:ConstructionName><ph:ClassificationRemarks><rdf:Seq>' + remarks + '</rdf:Seq></ph:ClassificationRemarks>' +
    '<ph:Measurements><rdf:Description><me:Classification>0</me:Classification><me:MeasurementItems><rdf:Seq>' + items +
    '</rdf:Seq></me:MeasurementItems></rdf:Description></ph:Measurements></rdf:Description></rdf:RDF></x:xmpmeta>';
  const item = (n: string, v: string) => '<rdf:li><rdf:Description><it:Name>' + n + '</it:Name><it:MeasuredValue>' + v + '</it:MeasuredValue></rdf:Description></rdf:li>';
  test('空の項目の次の項目を飲み込まない', () => {
    const b = boardFromXmp(xmp('<rdf:li/><rdf:li>予備 B</rdf:li><rdf:li rdf:parseType="Resource" />', '<rdf:li/>' + item('高さ', '1508') + item('幅', '300')))!;
    expect(b.terms['工種区分予備']).toBe('予備 B');
    expect(b.measures.map(m => [m.name, m.measured])).toEqual([['高さ', '1508'], ['幅', '300']]);
  });
});

describe('R3 値をコピーの大きさの上限', () => {
  test('別名で同じ値を何度も指す値は、止まらずに「大きすぎる」(false) を返す。循環は null のまま', () => {
    let v: unknown = ['x'];
    for (let i = 0; i < 12; i++) v = Array(9).fill(v);   // 9^12 個の葉
    const t0 = Date.now();
    expect(dataValueText(v)).toBe(false);
    expect(Date.now() - t0).toBeLessThan(5000);
    const o: any = { a: 1 }; o.self = o;
    expect(dataValueText(o)).toBeNull();
    let deep: unknown = 1;
    for (let i = 0; i < 100; i++) deep = [deep];
    expect(dataValueText(deep)).toContain('1');
    expect(dataValueText({ a: Infinity })).toBe('{\n  "a": .inf\n}');
  });
});

describe('RF2 地図の吹き出しの表', () => {
  test('見出しと値を文字として入れる', () => {
    const { t, add } = popTable([['名前', '<b>x</b>']]);
    add('ファイル', 'a.shp');
    expect(t.className).toBe('gm-pop');
    expect(t.querySelectorAll('tr')).toHaveLength(2);
    expect(t.querySelector('b')).toBeNull();
    expect(t.querySelector('td')!.textContent).toBe('<b>x</b>');
  });
});
