// @vitest-environment happy-dom
// 【追加 0.11034】Word の図 (w:drawing) の頭 (inline か anchor か・図の中身・グラフと図表の関係 Id) の読みを rust/kernels/src/docx.rs の drawing_json にした。
// 0.11033 の TypeScript (tests/unit/ref/docx-drawing-ts.ts に凍結) と、作った図 (tests/unit/docx-drawing-gen.ts) で、描く側を記録に差し替えて比べる
import { beforeAll, describe, expect, test } from 'vitest';
import { compareDrawings } from './docx-drawing-gen';
import { docxPropsOf } from '../../src/office-core/ooxml/docx';
import { fixNs, patchHappyDom } from './xlsx-gen';

const N = Number(process.env.KERNELS_FUZZ || 3000);
beforeAll(() => patchHappyDom());
const parse = (t: string) => fixNs(new DOMParser().parseFromString(t, 'application/xml'));
describe('Word の図の頭の読みを rust/kernels に (0.11034)', () => {
  test('作った図で 0.11033 の TypeScript と同じ (要素ごと・部品にまとめて読ませたもの)', async () => {
    const ex: string[] = [];
    for (let i = 0; i < N && ex.length < 2; i++) {
      const e = await compareDrawings(i, i % 3 === 1 ? (t => { const d = parse(t); docxPropsOf(d, t); return d; }) : parse);
      if (e) ex.push(e);
    }
    expect(ex).toEqual([]);
  }, 300000);
});
