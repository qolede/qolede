// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { RE_EMPTY_FIELDS, fillEmptyFields } from '../../src/office-core/ooxml/docx-fields';

const fc = (t: string) => '<r><fldChar fldCharType="' + t + '"/></r>';
const it_ = (s: string, sz = '') => '<r>' + (sz ? '<rPr><sz val="' + sz + '"/></rPr>' : '') + '<instrText>' + s + '</instrText></r>';
const run = (body: string) => {
  const xml = '<document xmlns="urn:w"><body><p>' + body + '</p></body></document>';
  expect(RE_EMPTY_FIELDS.test(xml)).toBe(true);
  const d = new DOMParser().parseFromString(xml, 'application/xml');
  const n = fillEmptyFields(d, false);
  const els = (name: string) => Array.from(d.getElementsByTagName('*')).filter(e => e.localName === name);
  return { n, d, els, text: els('t').map(e => e.textContent).join('|') };
};
const spacing = (els: Element[]) => els.map(e => Array.from(e.attributes).find(a => a.localName === 'val')?.value);

describe('0.18501 EQ の欄と、命令の中の欄', () => {
  it('丸で囲んだ字は、丸を先に置いて字の間隔で重ねる', () => {
    const r = run(fc('begin') + it_(' eq \\o\\ac(') + it_('○', '32') + it_(',秘)', '20') + fc('end'));
    expect(r.text).toBe('○|秘');
    expect(spacing(r.els('spacing'))).toEqual(['-260', '60']);
  });
  it('区切りが ; でも、後の字は後の字の書式を使う', () => {
    const r = run(fc('begin') + it_(' eq \\o\\ac(') + it_('○', '32') + it_(';秘)', '20') + fc('end'));
    expect(spacing(r.els('spacing'))).toEqual(['-260', '60']);
  });
  it('ふりがなの形は w:ruby、分数は a/b', () => {
    const r = run(fc('begin') + it_(' EQ \\* jc2 \\* "Font:X" \\* hps10 \\o\\ad(\\s\\up 9(かんじ),漢字)') + fc('end'));
    expect(r.els('ruby').length).toBe(1);
    expect(r.text).toBe('かんじ|漢字');
    expect(run(fc('begin') + it_(' EQ \\f(1,2) ') + fc('end')).text).toBe('1/2');
  });
  it('IF の命令の中の PAGE は取り除き、IF の結果は残す', () => {
    const r = run(fc('begin') + it_(' IF ') + fc('begin') + it_(' PAGE ') + fc('separate') + '<r><t>1</t></r>' + fc('end') + it_(' = 1 "a" "b" ') + fc('separate') + '<r><t>a</t></r>' + fc('end'));
    expect(r.text).toBe('a');
    expect(r.els('fldChar').length).toBe(3);
    expect(r.els('instrText').length).toBe(2);
  });
  it('閉じない欄の中の欄は取り除かない', () => {
    const r = run(fc('begin') + it_(' IF ') + fc('begin') + it_(' PAGE ') + fc('separate') + '<r><t>1</t></r>' + fc('end'));
    expect(r.text).toBe('1');
  });
});
