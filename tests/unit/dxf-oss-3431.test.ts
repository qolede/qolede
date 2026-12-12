// 【追加 0.3431】DXF の OSS との突き合わせ (dxf-oss-1212) の E3・E4・E5・E9: MTEXT の書式の読み取り
import { describe, expect, test } from 'vitest';
import { CadMtext, CadText, EntityProperties, Point2D, decodeCadTextCodes, parseMtext } from '../../src/cad-engine/index';

const P = () => EntityProperties.of('0', null as any, '', -1);
const mt = (s: string, h = 1) => new CadMtext(new Point2D(0, 0), h, s, 0, 0, 1, '', P()).plainText();

describe('E3 { } の中の積み上げ', () => {
  test('高さを変えた中の公差が消えない', () => {
    expect(mt('{\\H0.7x;\\S1^2;}mm')).toBe('1/2mm');
    expect(mt('25{\\H0.7x;\\S+0.1^-0.2;}')).toBe('25+0.1/-0.2');
  });
  test('区切りの無い積み上げ・ { } の外の積み上げ', () => {
    expect(mt('\\SAB;')).toBe('AB');
    expect(mt('A\\S+0.1^-0.2;B')).toBe('A+0.1/-0.2B');
    expect(mt('\\S1#2;')).toBe('1/2');
  });
  test('1 行の文字 (CadText) に紛れた書式も同じ', () => {
    const t = new CadText(new Point2D(0, 0), 1, '{\\fArial|b1;\\S1/2;}"', 0, 1, '', 0, 0, null, P());
    expect(t.plainText()).toBe('1/2"');
  });
});
describe('E4 \\N (段の区切り) で字が消えない', () => {
  test('次の ; までの字が残り、改行になる', () => {
    expect(mt('AAA\\NBBB\\H2;CCC')).toBe('AAA\nBBBCCC');
    const ps = parseMtext('AAA\\NBBB');
    expect(ps.length).toBe(2);
    expect(ps[1].column).toBe(true);
  });
});
describe('E5 \\X は寸法線の上と下の区切り', () => {
  test('2 行になる', () => { expect(mt('100\\X200')).toBe('100\n200'); });
});
describe('E9 %% は左から読む', () => {
  test('%%% の後ろの d は字', () => {
    expect(decodeCadTextCodes('50%%%d')).toBe('50%d');
    expect(decodeCadTextCodes('30%%d %%c50 %%p1 %%065')).toBe('30° ⌀50 ±1 A');
  });
});
describe('書式の読み取り (描く側が使うもの)', () => {
  test('字ごとの色・高さ・幅・下線', () => {
    const ps = parseMtext('A{\\C1;\\H2x;\\W0.8;\\LB\\l}C', s => s, undefined, 1);
    const it = ps[0].items;
    expect(it.map(x => x.k === 'text' ? x.s : '')).toEqual(['A', 'B', 'C']);
    const b = it[1] as any;
    expect([b.st.aci, b.st.h, b.st.wf, b.st.ul]).toEqual([1, 2, 0.8, true]);
    const c = it[2] as any;
    expect([c.st.aci, c.st.h, c.st.ul]).toEqual([null, 1, false]);
  });
  test('\\H の値 (倍率でない) は文字の高さに対する倍率に', () => {
    const it = parseMtext('\\H5;X', s => s, undefined, 2.5)[0].items[0] as any;
    expect(it.st.h).toBe(2);
  });
  test('\\c は B・G・R の順', () => {
    const it = parseMtext('\\c255;X')[0].items[0] as any;
    expect(it.st.rgb).toBe(0xff0000);
  });
  test('段落の揃え・字下げ・タブ', () => {
    const ps = parseMtext('\\pxi-3,l3,qc,t4,c8,r12;A\tB\\PC');
    expect(ps[0].props).toMatchObject({ indent: -3, left: 3, align: 3, tabs: [{ at: 4, kind: 'l' }, { at: 8, kind: 'c' }, { at: 12, kind: 'r' }] });
    expect(ps[0].items.map(x => x.k)).toEqual(['text', 'tab', 'text']);
    expect(ps[1].props.align).toBe(3);   // 次の段落にも引き継ぐ
  });
  test('書体の太字・斜体と \\\\ \\{ \\} の字', () => {
    const it = parseMtext('{\\fArial|b1|i1;a\\\\b\\{c\\}}')[0].items[0] as any;
    expect([it.s, it.st.font, it.st.bold, it.st.italic]).toEqual(['a\\b{c}', 'Arial', true, true]);
  });
  test('知らない書式はそのまま', () => { expect(mt('C:\\data')).toBe('C:\\data'); });
  test('\\U+・\\M+ は字に', () => { expect(mt('\\U+3042\\M+182A0')).toBe('ああ'); });
});
