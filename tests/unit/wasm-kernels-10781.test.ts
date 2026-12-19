// @vitest-environment happy-dom
// 【追加 0.10781】Word の書式の要素 (段落の w:pPr・文字の w:rPr・罫線・w:shd) の読みを rust/kernels/src/docx.rs の docx_prop にした。
// 0.10672 の TypeScript (tests/unit/ref/docx-props-ts.ts に凍結) と、乱数で作った要素 (tests/unit/docx-props-gen.ts) を、乱数で作った受け継ぎの書式に
// 重ねた結果 (欄の順・-0・タブ位置の表の順も) が同じかを比べる (半分は部品をまとめて読む docxPropsOf を通す)。回数は KERNELS_FUZZ
import { beforeAll, describe, expect, test } from 'vitest';
import { docxPropsOf, readBorder, readPPr, readRPr, shdFill } from '../../src/office-core/docx';
import * as Ref from './ref/docx-props-ts';
import { propsGen } from './docx-props-gen';
import { fixNs, patchHappyDom } from './xlsx-gen';

const N = Number(process.env.KERNELS_FUZZ || 3000);
beforeAll(() => patchHappyDom());
/** 欄の順・-0・undefined・Map の順まで見える文字にする */
export function canonProps(x: unknown): string {
  return JSON.stringify(x, function (_k, v) {
    if (Object.is(v, -0)) return '-0';
    if (v === undefined) return 'undefined';
    if (v instanceof Map) return { map: [...v.entries()] };
    return v;
  }, 0).replace(/"undefined"/g, 'U');
}
function bases(i: number) {
  const P0s: any[] = [{}, { jc: 'left', tabs: new Map([[720, { pos: 720, val: 'left', leader: null }], [0, { pos: 0, val: 'right', leader: 'dot' }]]), bdr: { top: { none: true } }, indF: 5 }];
  const R0s: any[] = [{}, { sz: 20 }, { sz: 21, b: true, bdr: { val: 'single', sz: 4, color: '#000000', space: 0 }, u: 'single' }];
  return { P0: P0s[i % P0s.length], R0: R0s[i % R0s.length] };
}
describe('Word の書式の要素の読みを rust/kernels に (0.10781)', () => {
  test('作った要素で 0.10672 の TypeScript と同じ', () => {
    const ex: string[] = [];
    let n = 0;
    for (let i = 0; i < N && ex.length < 3; i++) {
      const g = propsGen(i);
      const doc = fixNs(new DOMParser().parseFromString(g.xml, 'application/xml'));
      if (doc.getElementsByTagName('parsererror').length) continue;
      if (i % 2) docxPropsOf(doc, g.xml);   // 半分は部品 1 つをまとめて読む形で
      const { P0, R0 } = bases(i);
      for (const el of Array.from(doc.documentElement.children)) {
        n++;
        let a: string, b: string;
        if (el.localName === 'pPr') { a = canonProps(Ref.readPPr(el, P0)); b = canonProps(readPPr(el, P0)); }
        else if (el.localName === 'rPr') { a = canonProps(Ref.readRPr(el, R0)); b = canonProps(readRPr(el, R0)); }
        else if (el.localName === 'shd') { a = canonProps(Ref.shdFill(el)); b = canonProps(shdFill(el)); }
        else { a = canonProps(Ref.readBorder(el)); b = canonProps(readBorder(el)); }
        if (a !== b) ex.push('i=' + i + '\n' + a + '\n≠\n' + b + '\n' + g.xml);
      }
    }
    expect(ex).toEqual([]);
    expect(n).toBeGreaterThan(N);
  });
  test('同じ要素を 2 度読んでも別の物 (罫線を書き換えても前の結果は変わらない)', () => {
    const doc = new DOMParser().parseFromString('<w:pPr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:pBdr><w:top w:val="single"/></w:pBdr></w:pPr>', 'application/xml');
    fixNs(doc);
    const a = readPPr(doc.documentElement, {}), b = readPPr(doc.documentElement, {});
    a.bdr!.top.sz = 99;
    expect(b.bdr!.top.sz).toBe(4);
    expect(a.bdr).not.toBe(b.bdr);
  });
});
