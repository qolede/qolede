// @vitest-environment happy-dom
// 【追加 0.3525】.doc の EQ の欄 (Word の「ルビ」「囲い文字」) から文字を作る (src/office-core/doc.ts の eqItems と renderDoc)。
// 0.3524 までは欄の命令を読み飛ばしたので、ルビを振った語・囲い文字が消えていた。
// 命令の形は Word・LibreOffice が書くもの (LibreOffice 24.2 で書いた .doc のルビは「 EQ \* jc0 \* "Font:…" \* hps10 \o\ad(\s\up 9(かんじ),漢字)」)
import { describe, expect, it } from 'vitest';
import { eqItems, renderDoc } from '../../src/office-core/word/reader';
import type { DocChp, DocModel } from '../../src/office-core/word/model';
import type { OfficeUrls } from '../../src/office-core/common/prelude';

const R = { b: false, i: false, u: 0, strike: false, sz: 21, color: null, hl: null, va: 0, vanish: false, fA: null, fE: null, spec: false, pic: null, istdC: 0 } as DocChp;
const view = (instr: string) => eqItems(instr, R)?.map(i => [i.text, i.ruby, i.encl].filter(x => x !== undefined));

describe('EQ の命令', () => {
  it('ルビ (Word・LibreOffice の形)', () => {
    expect(view(' EQ \\* jc2 \\* "Font:ＭＳ 明朝" \\* hps10 \\o\\ad(\\s\\up 9(かんじ),漢字)')).toEqual([['漢字', 'かんじ']]);
    expect(view('EQ \\o\\ac(\\s\\up 5(よ),読)')).toEqual([['読', 'よ']]);
    expect(view('eq \\o(\\s\\up 10(ふりがな),振仮名)')).toEqual([['振仮名', 'ふりがな']]);
  });
  it('囲い文字', () => {
    expect(view('EQ \\o\\ac(○,１)')).toEqual([['１', '○']]);
    expect(view('EQ \\o\\ac(□,\\s\\up 1(秘))')).toEqual([['秘', '□']]);
    expect(view('EQ \\x(枠)')).toEqual([['枠', '□']]);
  });
  it('そのほかの式は文字にする', () => {
    expect(view('EQ \\f(1,2)')).toEqual([['1/2']]);
    expect(view('EQ \\r(2)')).toEqual([['√2']]);
    expect(view('EQ \\b \\lc\\[ \\rc\\] (x)')).toEqual([['[x]']]);
    expect(view('EQ a\\,b')).toEqual([['a,b']]);
  });
  it('EQ でなければ null (ほかの欄はこれまでどおり結果を出す)', () => {
    expect(eqItems(' PAGE ', R)).toBeNull();
    expect(eqItems('HYPERLINK "x"', R)).toBeNull();
  });
});

describe('描く', () => {
  it('ルビは <ruby>、囲い文字は枠の付いた文字', async () => {
    const P = { istd: 0 } as DocModel['blocks'][number]['para'] extends infer X ? X extends { P: infer Q } ? Q : never : never;
    const sect = { cpEnd: 10, pgW: 11906, pgH: 16838, mL: 1440, mR: 1440, mT: 1440, mB: 1440, cols: 1 };
    const model = { blocks: [{ para: { P, items: [{ text: '漢字', ruby: 'かんじ', R }, { text: '１', encl: '○', R }] } }], sects: [sect], notes: [], txbx: [], data: null, mainLen: 10 } as unknown as DocModel;
    const host = document.createElement('div');
    await renderDoc(model, host, [] as OfficeUrls);
    const rb = host.querySelector('ruby');
    expect(rb?.textContent).toBe('漢字かんじ');
    expect(rb?.querySelector('rt')?.textContent).toBe('かんじ');
    const e = host.querySelector<HTMLElement>('.ofd-encl');
    expect(e?.textContent).toBe('１');
    expect(e?.style.borderRadius).toBe('50%');
  });
});
