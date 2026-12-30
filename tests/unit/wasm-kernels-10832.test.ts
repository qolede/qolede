// @vitest-environment happy-dom
// 【追加 0.10832】Word の図の置き方 (wp:inline・wp:anchor) の読みを rust/kernels/src/docx.rs の anchor_json にした。0.10831 の TypeScript
// (tests/unit/ref/docx-anchor-ts.ts に凍結) と、作った図の置き方 (tests/unit/docx-anchor-gen.ts) で比べる。回数は KERNELS_FUZZ
import { beforeAll, describe, expect, test } from 'vitest';
import { compareAnchors } from './docx-anchor-gen';
import { docxPropsOf } from '../../src/office-core/ooxml/docx';
import { fixNs, patchHappyDom } from './xlsx-gen';

const N = Number(process.env.KERNELS_FUZZ || 2000);
beforeAll(() => patchHappyDom());
const parse = (t: string) => fixNs(new DOMParser().parseFromString(t, 'application/xml'));
describe('Word の図の置き方の読みを rust/kernels に (0.10832)', () => {
  test('作った図の置き方で 0.10831 の TypeScript と同じ (要素ごと・部品にまとめて読ませたもの)', () => {
    const ex: string[] = [];
    for (let i = 0; i < N && ex.length < 2; i++) {
      const e = compareAnchors(i, i % 3 === 0 ? (t => { const d = parse(t); docxPropsOf(d, t); return d; }) : parse);
      if (e) ex.push(e);
    }
    expect(ex).toEqual([]);
  });
});
