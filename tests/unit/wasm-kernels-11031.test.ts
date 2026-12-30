// @vitest-environment happy-dom
// 【追加 0.11031】Word の段落の中の並び (ハイパーリンク・フィールド・しおり・数式・入れ物のほどき) の読みを rust/kernels/src/docx.rs の para_items にした。
// 0.10962 の TypeScript (tests/unit/ref/docx-inline-ts.ts に凍結) と、作った段落 (tests/unit/docx-inline-gen.ts) で描いた順を比べる。回数は KERNELS_FUZZ
import { beforeAll, describe, expect, test } from 'vitest';
import { compareInline, inlineGen } from './docx-inline-gen';
import { descendants, docxPropsOf } from '../../src/office-core/ooxml/docx';
import { elTree } from '../../src/office-core/common/prelude';
import { refElTree } from './ref/docx-inline-ts';
import { runGen } from './docx-run-gen';
import { vmlGen } from './docx-vml-gen';
import { fixNs, patchHappyDom } from './xlsx-gen';

const N = Number(process.env.KERNELS_FUZZ || 1500);
beforeAll(() => patchHappyDom());
const parse = (t: string) => fixNs(new DOMParser().parseFromString(t, 'application/xml'));
describe('Word の段落の中の並びの読みを rust/kernels に (0.11031)', () => {
  test('作った段落で 0.10962 の TypeScript と同じ順に描く (要素ごと・部品にまとめて読ませたもの)', async () => {
    const ex: string[] = [];
    for (let i = 0; i < N && ex.length < 2; i++) {
      const e = await compareInline(i, i % 3 === 0 ? (t => { const d = parse(t); docxPropsOf(d, t); return d; }) : parse);
      if (e) ex.push(e);
    }
    expect(ex).toEqual([]);
  }, 300000);
  test('elTree を呼び出しを重ねない書き方にしても 0.10962 と同じ字 (すべての要素で)', () => {
    for (let i = 0; i < 300; i++) {
      for (const t of [inlineGen(i), runGen(i), vmlGen(i)]) {
        const d = parse(t);
        for (const e of [d.documentElement, ...descendants(d.documentElement)]) expect(elTree(e).join('')).toBe(refElTree(e).join(''));
      }
    }
    expect(elTree(null)).toEqual(refElTree(null));
  });
});
