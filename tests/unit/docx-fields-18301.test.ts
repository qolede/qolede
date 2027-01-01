// @vitest-environment happy-dom
// 0.14481 Word の結果の字を持たない欄 (MACROBUTTON・GOTOBUTTON・選択欄・チェック欄・SYMBOL) に字を足す (ECMA-376 17.16)
import { describe, expect, it } from 'vitest';
import { fillEmptyFields } from '../../src/office-core/ooxml/docx-fields';

// happy-dom は接頭辞の付いた属性の localName が「w:val」になるので、既定の名前空間 (接頭辞なし) で書く
const doc = (body: string) => new DOMParser().parseFromString('<document xmlns="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><body><p>' + body + '</p></body></document>', 'application/xml');
const fc = (t: string, ff = '') => `<r><fldChar fldCharType="${t}">${ff}</fldChar></r>`;
const field = (instr: string, ff = '') => fc('begin', ff) + `<r><instrText>${instr}</instrText></r>` + fc('end');
const text = (d: Document) => [...d.getElementsByTagName('*')].filter(e => e.localName === 't').map(e => e.textContent).join('|');

describe('結果の字を持たない欄', () => {
  it('ボタンの表示の字 (命令が分かれていても)', () => {
    const d = doc(fc('begin') + '<r><instrText> MACROBUTTON NoMacro ここを</instrText></r><r><instrText>押す </instrText></r>' + fc('end') + field(' GOTOBUTTON _top 先頭へ '));
    expect(fillEmptyFields(d, false)).toBe(2);
    expect(text(d)).toBe('ここを押す|先頭へ');
  });
  it('選択欄は選んだ項目、チェック欄は指定した時だけ', () => {
    const dd = '<ffData><ddList><result val="1"/><listEntry val="甲"/><listEntry val="乙"/></ddList></ffData>';
    const cb = '<ffData><checkBox><default val="1"/></checkBox></ffData>';
    const a = doc(field(' FORMDROPDOWN ', dd) + field(' FORMCHECKBOX ', cb));
    expect(fillEmptyFields(a, false)).toBe(1);
    expect(text(a)).toBe('乙');
    const b = doc(field(' FORMCHECKBOX ', cb));
    expect(fillEmptyFields(b, true)).toBe(1);
    expect(text(b)).toBe('☒');
  });
  it('結果がある欄は変えない。ほかの欄の命令の中の欄は取り除く (0.18501)', () => {
    const d = doc(fc('begin') + '<r><instrText> MACROBUTTON x 表示</instrText></r>' + fc('separate') + '<r><t>結果</t></r>' + fc('end')
      + fc('begin') + '<r><instrText> IF </instrText></r>' + field(' MACROBUTTON x 中 ') + fc('separate') + '<r><t>外</t></r>' + fc('end'));
    expect(fillEmptyFields(d, true)).toBe(3);   // 中の欄の begin・instrText・end
    expect(text(d)).toBe('結果|外');
  });
});
