// @vitest-environment happy-dom
// 【追加 0.11203】Word のスタイル (styles.xml: 既定・継承のたどり・表の条件付き書式) と番号の定義 (numbering.xml) の読みを rust/kernels/src/docx.rs の
// docx_defs にした。0.11202 の TypeScript (tests/unit/ref/docx-defs-ts.ts に凍結) と、作った定義 (tests/unit/docx-defs-gen.ts) で、重ねた書式・表のスタイル・
// 番号の段・番号を進めた文字の並びを比べる。回数は KERNELS_FUZZ
import { beforeAll, describe, expect, test } from 'vitest';
import { compareDefs } from './docx-defs-gen';
import { fixNs, patchHappyDom } from './xlsx-gen';

const N = Number(process.env.KERNELS_FUZZ || 1500);
beforeAll(() => patchHappyDom());
const parse = (t: string) => fixNs(new DOMParser().parseFromString(t, 'application/xml'));
describe('Word のスタイルと番号の定義の読みを rust/kernels に (0.11203)', () => {
  test('作った定義で 0.11202 の TypeScript と同じ', () => {
    const ex: string[] = [];
    for (let i = 0; i < N && ex.length < 2; i++) { const e = compareDefs(i, parse); if (e) ex.push(e); }
    expect(ex).toEqual([]);
  });
});
