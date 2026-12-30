// @vitest-environment happy-dom
// 【追加 0.10784】Word の表・行・セル・セクションの設定の要素 (w:tblPr・w:trPr・w:tcPr・w:sectPr) の読みを rust/kernels/src/docx.rs にした。
// 0.10783 の TypeScript (tests/unit/ref/docx-table-ts.ts に凍結) と、作った要素 (tests/unit/docx-table-gen.ts) で比べる。回数は KERNELS_FUZZ
import { beforeAll, describe, expect, test } from 'vitest';
import { compareTable } from './docx-table-gen';
import { docxPropsOf } from '../../src/office-core/ooxml/docx';
import { fixNs, patchHappyDom } from './xlsx-gen';

const N = Number(process.env.KERNELS_FUZZ || 2000);
beforeAll(() => patchHappyDom());
const parse = (t: string) => fixNs(new DOMParser().parseFromString(t, 'application/xml'));
describe('Word の表とセクションの設定の読みを rust/kernels に (0.10784)', () => {
  test('作った要素で 0.10783 の TypeScript と同じ (要素ごと・部品にまとめて読ませたもの)', () => {
    const ex: string[] = [];
    for (let i = 0; i < N && ex.length < 2; i++) {
      const e = compareTable(i, i % 3 === 0 ? (t => { const d = parse(t); docxPropsOf(d, t); return d; }) : parse);
      if (e) ex.push(e);
    }
    expect(ex).toEqual([]);
  });
});
