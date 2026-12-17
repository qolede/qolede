// 【追加 0.855】OpenDocument の数式の試験用の見本を作る (LibreOffice Math の書き方に合わせて手で組む)
//   mathXml(body, starmath) : 数式の部品 (content.xml) の中身。LibreOffice は math を根に、semantics の中に式と StarMath の元の式を書く
//   odfFile(body)           : 単独の数式 (.odf) の ZIP
//   odtWithMath(list)       : 本文に数式を置いた odt の ZIP
// node tests/fixtures/odf-math-make.mjs <出力フォルダ> で、見て確かめる用の formula.odf・math.odt を書き出す。
import fs from 'node:fs';
import path from 'node:path';
import { buildZip } from './zip-make.mjs';

const B = (s) => Buffer.from(s, 'utf8');
export function mathXml(body, starmath = '') {
  return '<?xml version="1.0" encoding="UTF-8"?><math xmlns="http://www.w3.org/1998/Math/MathML" display="block"><semantics>' + body +
    '<annotation encoding="StarMath 5.0">' + starmath.replaceAll('&', '&amp;').replaceAll('<', '&lt;') + '</annotation></semantics></math>';
}
export const FORMULAS = [
  { name: '解の公式', star: 'x = {-b +- sqrt{b^2 - 4ac}} over {2a}',
    body: '<mrow><mi>x</mi><mo>=</mo><mfrac><mrow><mo>−</mo><mi>b</mi><mo>±</mo><msqrt><mrow><msup><mi>b</mi><mn>2</mn></msup><mo>−</mo><mn>4</mn><mi>a</mi><mi>c</mi></mrow></msqrt></mrow><mrow><mn>2</mn><mi>a</mi></mrow></mfrac></mrow>' },
  { name: '曲げ応力', star: '%sigma = M over Z', body: '<mrow><mi>σ</mi><mo>=</mo><mfrac><mi>M</mi><mi>Z</mi></mfrac></mrow>' },
  { name: '総和', star: 'sum from{i=1} to{n} x_i', body: '<mrow><munderover><mo>∑</mo><mrow><mi>i</mi><mo>=</mo><mn>1</mn></mrow><mi>n</mi></munderover><msub><mi>x</mi><mi>i</mi></msub></mrow>' },
  { name: 'かっこ (mfenced)', star: '(a, b)', body: '<mfenced open="(" close=")"><mi>a</mi><mi>b</mi></mfenced>' }
];
export function odfFile(body, star = '') {
  return buildZip([{ name: 'mimetype', data: B('application/vnd.oasis.opendocument.formula'), method: 0 }, { name: 'content.xml', data: B(mathXml(body, star)) }]);
}
export function odtWithMath(list) {
  const NS = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink"';
  const ps = list.map((f, i) => '<text:p>' + f.name + ': <draw:frame text:anchor-type="as-char" svg:width="6cm" svg:height="1.6cm"><draw:object xlink:href="./Object ' + (i + 1) + '"/></draw:frame></text:p>').join('');
  const content = '<?xml version="1.0" encoding="UTF-8"?><office:document-content ' + NS + '><office:body><office:text><text:p>数式の入った文書</text:p>' + ps + '</office:text></office:body></office:document-content>';
  return buildZip([{ name: 'mimetype', data: B('application/vnd.oasis.opendocument.text'), method: 0 }, { name: 'content.xml', data: B(content) },
    ...list.map((f, i) => ({ name: 'Object ' + (i + 1) + '/content.xml', data: B(mathXml(f.body, f.star)) }))]);
}
if (process.argv[1] && /odf-math-make\.mjs$/.test(process.argv[1]) && process.argv[2]) {
  const out = process.argv[2];
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'formula.odf'), odfFile(FORMULAS[0].body, FORMULAS[0].star));
  fs.writeFileSync(path.join(out, 'math.odt'), odtWithMath(FORMULAS));
  console.log('書き出した:', out);
}
