// @vitest-environment happy-dom
// 【追加 0.10402】DrawingML の図形の文字 (段落・文字の書式・文字の枠) の読みを rust/kernels/src/dml_sp.rs の dml_text にした。
// できる要素 (HTML) が 0.10401 の TypeScript (tests/unit/ref/dml-text-ts.ts に凍結) と同じになるかを、作った文字 (tests/unit/dml-text-gen.ts) で比べる。
// 回数は KERNELS_FUZZ
import { beforeAll, describe, expect, test } from 'vitest';
import { Dml } from '../../src/office-core/dml/render';   // 【変更 0.10671】図を描いて文字の枠を比べる
import { ooxmlChild } from '../../src/office-core/common/prelude';
import { refShapeText } from './ref/dml-text-ts';
import { textGen } from './dml-text-gen';
import { patchHappyDom } from './xlsx-gen';

const N = Number(process.env.KERNELS_FUZZ || 2000);
beforeAll(() => patchHappyDom());
describe('DrawingML の図形の文字を rust/kernels に (0.10402)', () => {
  test('作った文字で 0.10401 の TypeScript と同じ要素', async () => {
    let fails = 0, boxes = 0;
    const ex: string[] = [];
    for (let i = 0; i < N; i++) {
      const g = textGen(i);
      const node = new DOMParser().parseFromString(g.xml, 'application/xml').documentElement;
      const ctx = { theme: g.theme, defaultSz: g.defaultSz, defaultFont: g.defaultFont };
      const style = ooxmlChild(node, 'style');
      const a = refShapeText(node, style, ctx)?.outerHTML ?? null, b = (await Dml.render(node, { x: 0, y: 0, w: 100, h: 50 }, ctx))?.querySelector('.oc-tx')?.outerHTML ?? null;
      if (b) boxes++;
      if (a !== b) { fails++; if (ex.length < 3) ex.push('i=' + i + '\n' + a + '\n≠\n' + b + '\n' + g.xml + '\n' + JSON.stringify(ctx)); }
    }
    expect(ex).toEqual([]);
    expect(fails).toBe(0);
    expect(boxes).toBeGreaterThan(N / 3);
  });
});
