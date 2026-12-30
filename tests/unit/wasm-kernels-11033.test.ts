// @vitest-environment happy-dom
// 【追加 0.11033】Word の段落の頭 (段落スタイル・w:pPr・段落記号の w:rPr・w:pPr の w:sectPr) の読みを rust/kernels/src/docx.rs の para_items の頭にした。
// 0.11032 の TypeScript (tests/unit/ref/docx-para-ts.ts に凍結) と、作った段落 (tests/unit/docx-para-gen.ts) で、段落の書式・番号・段落記号の書式・セクションを比べる
import { beforeAll, describe, expect, test } from 'vitest';
import { compareParas } from './docx-para-gen';
import { docxPropsOf } from '../../src/office-core/ooxml/docx';
import { fixNs, patchHappyDom } from './xlsx-gen';

const N = Number(process.env.KERNELS_FUZZ || 3000);
beforeAll(() => patchHappyDom());
const parse = (t: string) => fixNs(new DOMParser().parseFromString(t, 'application/xml'));
describe('Word の段落の頭の読みを rust/kernels に (0.11033)', () => {
  test('作った段落で 0.11032 の TypeScript と同じ (要素ごと・部品にまとめて読ませたもの)', () => {
    const ex: string[] = [];
    for (let i = 0; i < N && ex.length < 2; i++) {
      const e = compareParas(i, i % 3 === 1 ? (t => { const d = parse(t); docxPropsOf(d, t); return d; }) : parse);
      if (e) ex.push(e);
    }
    expect(ex).toEqual([]);
  }, 300000);
});
