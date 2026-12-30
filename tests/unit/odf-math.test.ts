// @vitest-environment happy-dom
// 【追加 0.855】OpenDocument の数式 (odf と、odt などに埋め込んだ数式) の試験。安全のための作り直し (許した要素・属性だけ) も見る
import { describe, expect, test } from 'vitest';
import { OfficeCore } from '../../src/office-core/index';
import { cleanMath, findMath, mathString, mathSvg } from '../../src/office-core/odf/math';
// @ts-ignore 試験用の見本を作る道具 (.mjs)
import { FORMULAS, mathXml, odfFile, odtWithMath } from '../fixtures/odf-math-make.mjs';

const ab = (b: Buffer) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
const parse = (x: string) => new DOMParser().parseFromString(x, 'application/xml');
const clean = (x: string) => { const m = findMath(parse(x)); return m ? cleanMath(m) : null; };

describe('数式を作り直す', () => {
  test('式そのものだけを残し、StarMath の元の式 (annotation) は描かない', () => {
    const s = mathString(clean(mathXml(FORMULAS[1].body, FORMULAS[1].star))!);
    expect(s).toBe('<math display="block" xmlns="http://www.w3.org/1998/Math/MathML"><mrow><mi>σ</mi><mo>=</mo><mfrac><mi>M</mi><mi>Z</mi></mfrac></mrow></math>');
  });
  test('mfenced はかっこの mo と mrow に直す', () => {
    const s = mathString(clean(mathXml(FORMULAS[3].body))!);
    expect(s).toContain('<mrow><mo fence="true">(</mo><mi>a</mi><mo separator="true">,</mo><mi>b</mi><mo fence="true">)</mo></mrow>');
    expect(s).not.toContain('mfenced');
  });
  test('スクリプト・リンク・スタイル・知らない要素は写さない', () => {
    // 【変更】知らない要素の例は、maction (仕様どおり選ばれた子を出すようにした) から、仕様に無い名前に替えた
    const evil = '<math xmlns="http://www.w3.org/1998/Math/MathML"><mi href="javascript:alert(1)" onclick="x()" style="background:url(x)" mathcolor="red">a</mi>' +
      '<script>alert(1)</script><mtext><img xmlns="http://www.w3.org/1999/xhtml" src="x" onerror="alert(1)"/>t</mtext><munknown><mi>b</mi></munknown><mi mathcolor="url(javascript:1)">c</mi></math>';
    const s = mathString(clean(evil)!);
    expect(s).toBe('<math xmlns="http://www.w3.org/1998/Math/MathML"><mi mathcolor="red">a</mi><mtext>t</mtext><mi>c</mi></math>');
    // 文字の中の < & は逃がす
    expect(mathString(clean('<math xmlns="http://www.w3.org/1998/Math/MathML"><mtext>a&lt;b&amp;</mtext></math>')!)).toContain('<mtext>a&lt;b&amp;</mtext>');
  });
  test('SVG (foreignObject の MathML) の形', () => {
    const svg = mathSvg(clean(mathXml(FORMULAS[0].body))!, 227, 60);
    expect(svg).toMatch(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" width="227" height="60"/);
    expect(svg).toContain('<foreignObject');
    expect(svg).toContain('<msqrt>');
  });
});

describe('ファイルで開く', () => {
  test('odf は用紙 1 枚に MathML を置く', async () => {
    const buf = ab(odfFile(FORMULAS[0].body, FORMULAS[0].star));
    expect((await OfficeCore.sniff(buf) as any).odf).toBe('odf');
    const doc: any = await OfficeCore.open(new File([buf], 'a.odf'), buf);
    try {
      expect([doc.kind, doc.format]).toEqual(['word', 'odf']);
      const host = document.createElement('div');
      await doc.render(host);
      const m = host.querySelector('section.ofd-page > math');
      expect(m && m.namespaceURI).toBe('http://www.w3.org/1998/Math/MathML');
      expect(host.querySelectorAll('mfrac').length).toBe(1);
      expect(host.textContent).not.toContain('sqrt');   // StarMath の元の式は出さない
    } finally { doc.destroy(); }
  });
  test('odt の本文に埋め込んだ 4 つの数式は、SVG の図になる', async () => {
    const buf = ab(odtWithMath(FORMULAS));
    const doc: any = await OfficeCore.open(new File([buf], 'a.odt'), buf);
    try {
      expect(doc.stats.images).toBe(4);
      const host = document.createElement('div');
      await doc.render(host);
      expect(host.querySelectorAll('img.ofd-docimg').length).toBe(4);
    } finally { doc.destroy(); }
  });
});
