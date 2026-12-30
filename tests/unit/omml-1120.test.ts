// @vitest-environment happy-dom
// 【追加 0.1120】Word の数式 (OMML) を MathML にする
import { describe, expect, test } from 'vitest';
import { ommlParaMaths, ommlToMath } from '../../src/office-core/dml/omml';
import { mathString } from '../../src/office-core/odf/math';

const M = 'xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const parse = (x: string) => new DOMParser().parseFromString('<m:oMath ' + M + '>' + x + '</m:oMath>', 'application/xml').documentElement;
const r = (t: string, sty?: string) => '<m:r>' + (sty ? `<m:rPr><m:sty m:val="${sty}"/></m:rPr>` : '') + '<w:rPr><w:rFonts w:ascii="Cambria Math"/></w:rPr><m:t>' + t + '</m:t></m:r>';
const ml = (x: string) => mathString(ommlToMath(parse(x), false)).replace(' xmlns="http://www.w3.org/1998/Math/MathML"', '');

describe('OMML → MathML', () => {
  test('文字の並びを数・文字・演算子に分ける (書式の要素は描かない)', () => {
    expect(ml(r('x+12.5=y'))).toBe('<math><mrow><mi>x</mi><mo>+</mo><mn>12.5</mn><mo>=</mo><mi>y</mi></mrow></math>');
    expect(ml(r('sin', 'p'))).toBe('<math><mi mathvariant="normal">sin</mi></math>');
  });
  test('分数・上付き・下付き・根号', () => {
    expect(ml('<m:f><m:num>' + r('a') + '</m:num><m:den>' + r('b') + '</m:den></m:f>')).toBe('<math><mfrac><mi>a</mi><mi>b</mi></mfrac></math>');
    expect(ml('<m:f><m:fPr><m:type m:val="lin"/></m:fPr><m:num>' + r('a') + '</m:num><m:den>' + r('b') + '</m:den></m:f>')).toBe('<math><mrow><mi>a</mi><mo>/</mo><mi>b</mi></mrow></math>');
    expect(ml('<m:sSup><m:e>' + r('x') + '</m:e><m:sup>' + r('2') + '</m:sup></m:sSup>')).toBe('<math><msup><mi>x</mi><mn>2</mn></msup></math>');
    expect(ml('<m:sSubSup><m:e>' + r('x') + '</m:e><m:sub>' + r('i') + '</m:sub><m:sup>' + r('2') + '</m:sup></m:sSubSup>')).toBe('<math><msubsup><mi>x</mi><mi>i</mi><mn>2</mn></msubsup></math>');
    expect(ml('<m:rad><m:radPr><m:degHide m:val="1"/></m:radPr><m:deg/><m:e>' + r('2') + '</m:e></m:rad>')).toBe('<math><msqrt><mn>2</mn></msqrt></math>');
    expect(ml('<m:rad><m:deg>' + r('3') + '</m:deg><m:e>' + r('x') + '</m:e></m:rad>')).toBe('<math><mroot><mi>x</mi><mn>3</mn></mroot></math>');
  });
  test('総和 (上下に添える)・積分 (右肩に添える)・かっこ・関数・行列', () => {
    const sum = ml('<m:nary><m:naryPr><m:chr m:val="∑"/><m:limLoc m:val="undOvr"/></m:naryPr><m:sub>' + r('i=1') + '</m:sub><m:sup>' + r('n') + '</m:sup><m:e>' + r('i') + '</m:e></m:nary>');
    expect(sum).toContain('<munderover><mo largeop="true" movablelimits="true">∑</mo>');
    const int = ml('<m:nary><m:naryPr><m:limLoc m:val="subSup"/></m:naryPr><m:sub>' + r('0') + '</m:sub><m:sup>' + r('1') + '</m:sup><m:e>' + r('x') + '</m:e></m:nary>');
    expect(int).toContain('<msubsup><mo largeop="true" movablelimits="false">∫</mo><mn>0</mn><mn>1</mn></msubsup>');
    expect(ml('<m:d><m:dPr><m:begChr m:val="["/><m:endChr m:val="]"/></m:dPr><m:e>' + r('a') + '</m:e><m:e>' + r('b') + '</m:e></m:d>'))
      .toBe('<math><mrow><mo fence="true" stretchy="true">[</mo><mi>a</mi><mo separator="true">|</mo><mi>b</mi><mo fence="true" stretchy="true">]</mo></mrow></math>');
    expect(ml('<m:func><m:fName>' + r('cos', 'p') + '</m:fName><m:e>' + r('θ') + '</m:e></m:func>')).toBe('<math><mrow><mi mathvariant="normal">cos</mi><mo>⁡</mo><mi>θ</mi></mrow></math>');
    expect(ml('<m:m><m:mr><m:e>' + r('1') + '</m:e><m:e>' + r('0') + '</m:e></m:mr><m:mr><m:e>' + r('0') + '</m:e><m:e>' + r('1') + '</m:e></m:mr></m:m>'))
      .toBe('<math><mtable><mtr><mtd><mn>1</mn></mtd><mtd><mn>0</mn></mtd></mtr><mtr><mtd><mn>0</mn></mtd><mtd><mn>1</mn></mtd></mtr></mtable></math>');
  });
  test('アクセント・上線・極限・知らない要素の文字は残す', () => {
    expect(ml('<m:acc><m:accPr><m:chr m:val="→"/></m:accPr><m:e>' + r('v') + '</m:e></m:acc>')).toBe('<math><mover accent="true"><mi>v</mi><mo stretchy="true">→</mo></mover></math>');
    // Word の結合文字のアクセントは、間隔の要る字に替える
    expect(ml('<m:acc><m:accPr><m:chr m:val="\u20D7"/></m:accPr><m:e>' + r('v') + '</m:e></m:acc>')).toContain('<mo stretchy="true">\u2192</mo>');
    expect(ml('<m:acc><m:e>' + r('x') + '</m:e></m:acc>')).toContain('<mo stretchy="true">\u02C6</mo>');
    expect(ml('<m:limLow><m:e>' + r('lim', 'p') + '</m:e><m:lim>' + r('n→∞') + '</m:lim></m:limLow>')).toContain('<munder><mi mathvariant="normal">lim</mi>');
    expect(ml('<m:unknownThing>' + r('z') + '</m:unknownThing>')).toBe('<math><mi>z</mi></math>');
  });
  test('別行の数式 (oMathPara) は display="block"、文字のスクリプトは入らない', () => {
    const p = new DOMParser().parseFromString('<m:oMathPara ' + M + '><m:oMathParaPr/><m:oMath>' + r('&lt;script&gt;') + '</m:oMath></m:oMathPara>', 'application/xml').documentElement;
    const s = mathString(ommlParaMaths(p)[0]);
    expect(s).toContain('display="block"');
    expect(s).toContain('&lt;');
    expect(s).not.toContain('<script');
  });
  test('深い入れ子でも止まる', () => {
    let x = r('a');
    for (let i = 0; i < 500; i++) x = '<m:sSup><m:e>' + x + '</m:e><m:sup>' + r('2') + '</m:sup></m:sSup>';
    expect(() => ommlToMath(parse(x), false)).not.toThrow();
  });
});

