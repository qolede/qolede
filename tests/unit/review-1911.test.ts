// @vitest-environment happy-dom
// 【追加 0.1911】35 回目のコード全体レビュー (R1・R2・RF1)
import { describe, expect, test } from 'vitest';
import { docxParagraphs, xlsxSharedStrings } from '../../src/common/delivery/office-diff';
import { bareXml, xmlPrologEnd } from '../../src/common/text/xml-prolog';
import { xmlLeaves } from '../../src/common/delivery/diff';
import { boxesFromIndex } from '../../src/common/delivery/geo';

const W = (s: string) => '<w:document xmlns:w="x"><w:body>' + s + '</w:body></w:document>';

describe('R1 Word の段落記号の削除の印 (<w:del …/>)', () => {
  test('印のある段落と、その後ろの段落の文字が落ちない', () => {
    const x = W('<w:p><w:pPr><w:rPr><w:del w:id="1" w:author="a/b" w:date="2026-01-01T00:00:00Z"/></w:rPr></w:pPr><w:r><w:t>一つ目</w:t></w:r></w:p>'
      + '<w:p><w:r><w:t>二つ目</w:t></w:r></w:p>'
      + '<w:p><w:del w:id="2" w:author="a"><w:r><w:delText>消した</w:delText></w:r></w:del><w:r><w:t>三つ目</w:t></w:r></w:p>'
      + '<w:p><w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r><w:r><w:t>四つ目</w:t></w:r></w:p>');
    expect(docxParagraphs(x)).toEqual(['一つ目', '二つ目', '三つ目', '四つ目']);
  });
  test('中身のある削除・命令・互換の写しは今までどおり除く (w:delText の後ろの語も残す)', () => {
    const x = W('<w:p><w:del w:id="2"><w:r><w:t>消した</w:t></w:r></w:del><w:r><w:t>残る</w:t></w:r></w:p>'
      + '<w:p><w:r><mc:AlternateContent><mc:Choice><w:t>箱</w:t></mc:Choice><mc:Fallback><w:t>箱</w:t></mc:Fallback></mc:AlternateContent></w:r></w:p>'
      + '<w:p><w:r><w:delText>x</w:delText><w:t>後ろ</w:t></w:r></w:p>');
    expect(docxParagraphs(x)).toEqual(['残る', '箱', '後ろ']);
  });
});

describe('R2 Excel の空の共有文字列 (<si/>)', () => {
  test('空の文字列も 1 つに数え、後ろの番号がずれない (接頭辞・属性つきも)', () => {
    expect(xlsxSharedStrings('<sst><si><t>A</t></si><si/><si><t>C</t></si><x:si><x:t>D</x:t></x:si><x:si/><si ><r><t>E</t></r><r><t>F</t></r></si></sst>'))
      .toEqual(['A', '', 'C', 'D', '', 'EF']);
  });
  test('読みがな (rPh) は今までどおり入れない', () => {
    expect(xlsxSharedStrings('<sst><si><t>漢字</t><rPh sb="0" eb="2"><t>カンジ</t></rPh></si></sst>')).toEqual(['漢字']);
  });
});

describe('RF1 XML の前置き (common/text/xml-prolog)', () => {
  const old = (t: string, ns: boolean) => {
    const c = t.replace(/^﻿/, '').replace(/<\?xml[^?]*\?>/, '').replace(/<!DOCTYPE[^>[]*(\[[\s\S]*?\])?\s*>/i, '');
    return ns ? c.replace(/\bxmlns="[^"]*"/g, '') : c;
  };
  const body = '<INDEX xmlns="urn:x" DTD_version="5.0">\n <基礎情報><工事名称>道路&amp;橋</工事名称></基礎情報>\n</INDEX>';
  const heads = [
    '', '﻿', '<?xml version="1.0" encoding="Shift_JIS"?>\n', '﻿<?xml version="1.0" encoding="UTF-8"?>\r\n<!DOCTYPE INDEX SYSTEM "INDE_C05.DTD">\r\n',
    '<?xml version="1.0"?>\n<?xml-stylesheet type="text/xsl" href="INDE_C05.XSL"?>\n<!DOCTYPE INDEX SYSTEM "INDE_C05.DTD">\n',
    '<?xml version="1.0"?>\n<!-- 注釈 <x> -->\n<!doctype INDEX [\n <!ENTITY a "あ">\n <!ELEMENT INDEX ANY>\n]>\n',
  ];
  test('今までの置き換えと同じ文書になり、行の番号も変わらない', () => {
    for (const h of heads) for (const ns of [true, false]) {
      const t = h + body;
      const a = new DOMParser().parseFromString(old(t, ns), 'text/xml').documentElement.outerHTML;
      const b = new DOMParser().parseFromString(bareXml(t, ns), 'text/xml').documentElement.outerHTML;
      expect(b).toBe(a);
      expect(bareXml(t, ns).split('\n').length).toBe(t.split('\n').length);
    }
  });
  test('前置きの終わり', () => {
    expect(xmlPrologEnd('<a/>')).toBe(0);
    expect(xmlPrologEnd('﻿  <a/>')).toBe(3);
    expect(xmlPrologEnd('<?xml version="1.0"?><!DOCTYPE a [<!ENTITY x "y">]><!-- c --><a/>')).toBe('<?xml version="1.0"?><!DOCTYPE a [<!ENTITY x "y">]><!-- c -->'.length);
    expect(xmlPrologEnd('<?xml version="1.0"')).toBe(0);           // 閉じていない宣言はそのまま (DOMParser が誤りにする)
    expect(xmlPrologEnd('<!-- 閉じない')).toBe(0);
    expect(xmlPrologEnd('<!DOCTYPE a [ <!ENTITY x "y">')).toBe(0);
  });
  test('閉じていない <!DOCTYPE が続く壊れた文字でも止まらない (0.1910 の正規表現は 2 万字で 150 秒)', () => {
    const bad = '<!DOCTYPE'.repeat(20000) + '\t'.repeat(100000) + '[<!DOCTYPE>';
    const t0 = performance.now();
    bareXml(bad, true); xmlLeaves(bad); boxesFromIndex(bad);
    expect(performance.now() - t0).toBeLessThan(2000);
  });
  test('管理ファイルの葉・境界座標は今までどおり読める', () => {
    const t = '﻿<?xml version="1.0" encoding="Shift_JIS"?>\n<!DOCTYPE INDEX SYSTEM "INDE_C05.DTD">\n<INDEX xmlns="urn:x"><基礎情報><工事名称>道路</工事名称><西側境界座標経度>1383000</西側境界座標経度><東側境界座標経度>1383100</東側境界座標経度><南側境界座標緯度>0370000</南側境界座標緯度><北側境界座標緯度>0370100</北側境界座標緯度></基礎情報></INDEX>';
    expect(xmlLeaves(t)!.get('INDEX/基礎情報/工事名称')).toBe('道路');
    expect(boxesFromIndex(t).length).toBe(1);
  });
});
