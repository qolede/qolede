// @vitest-environment happy-dom
// 【追加 0.10831】Word のラン (w:r) の中身の読みを rust/kernels/src/docx.rs の run_items にした。0.10784 の TypeScript
// 【変更 0.11032】compareRuns は 0.11031 の renderRun と描いたものを比べる形になった (wasm-kernels-11032 と同じ)
// (tests/unit/ref/docx-run-ts.ts に凍結) と、作ったラン (tests/unit/docx-run-gen.ts) で比べる。回数は KERNELS_FUZZ
import { beforeAll, describe, expect, test } from 'vitest';
import { compareRuns } from './docx-run-gen';
import { docxPropsOf } from '../../src/office-core/ooxml/docx';
import { fixNs, patchHappyDom } from './xlsx-gen';

const N = Number(process.env.KERNELS_FUZZ || 2000);
beforeAll(() => patchHappyDom());
const parse = (t: string) => fixNs(new DOMParser().parseFromString(t, 'application/xml'));
describe('Word のランの中身の読みを rust/kernels に (0.10831)', () => {
  test('作ったランで 0.10784 の TypeScript と同じ (要素ごと・部品にまとめて読ませたもの)', async () => {
    const ex: string[] = [];
    for (let i = 0; i < N && ex.length < 2; i++) {
      const e = await compareRuns(i, i % 3 === 0 ? (t => { const d = parse(t); docxPropsOf(d, t); return d; }) : parse);
      if (e) ex.push(e);
    }
    expect(ex).toEqual([]);
  });
});
