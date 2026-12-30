// @vitest-environment happy-dom
// 【追加 0.11032】Word のランの書式 (w:rPr・rStyle)・図 (AlternateContent の選び)・脚注の参照・ルビの読みを rust/kernels/src/docx.rs の run_items にした。
// 0.11031 の renderRun (tests/unit/ref/docx-run2-ts.ts に凍結) と、作ったラン (tests/unit/docx-run-gen.ts) で描いたもの
// (文字と書式・タブ・図の要素・脚注の印と一覧・ルビ・フィールドの山) を比べる。回数は KERNELS_FUZZ
import { beforeAll, describe, expect, test } from 'vitest';
import { compareRuns } from './docx-run-gen';
import { docxPropsOf } from '../../src/office-core/ooxml/docx';
import { fixNs, patchHappyDom } from './xlsx-gen';

const N = Number(process.env.KERNELS_FUZZ || 2000);
beforeAll(() => patchHappyDom());
const parse = (t: string) => fixNs(new DOMParser().parseFromString(t, 'application/xml'));
describe('Word のランの書式・図・脚注・ルビの読みを rust/kernels に (0.11032)', () => {
  test('作ったランで 0.11031 の renderRun と同じものを描く (要素ごと・部品にまとめて読ませたもの)', async () => {
    const ex: string[] = [];
    for (let i = 0; i < N && ex.length < 2; i++) {
      const e = await compareRuns(i, i % 3 === 0 ? (t => { const d = parse(t); docxPropsOf(d, t); return d; }) : parse);
      if (e) ex.push(e);
    }
    expect(ex).toEqual([]);
  }, 300000);
});
