// @vitest-environment happy-dom
// 【変更 0.11044】行の開始列・縦の結合・列の数も tbl_json が出す。比べる相手は 0.11043 の計算を凍結した tests/unit/ref/docx-tbl2-ts.ts
// 【追加 0.11035】Word の表 (w:tbl) の行・セルの並びと列の幅の読みを rust/kernels/src/docx.rs の tbl_json にした。
// 0.11034 の TypeScript (tests/unit/ref/docx-tbl-ts.ts に凍結) と、作った表 (tests/unit/docx-tbl-gen.ts。表の入れ子・sdt と customXml の中の行とセル・変な幅) で比べる
import { beforeAll, describe, expect, test } from 'vitest';
import { compareTbls } from './docx-tbl-gen';
import { fixNs, patchHappyDom } from './xlsx-gen';

const N = Number(process.env.KERNELS_FUZZ || 3000);
beforeAll(() => patchHappyDom());
const parse = (t: string) => fixNs(new DOMParser().parseFromString(t, 'application/xml'));
describe('Word の表の行・セルの読みを rust/kernels に (0.11044)', () => {
  test('作った表で 0.11034 の TypeScript と同じ', () => {
    const ex: string[] = [];
    for (let i = 0; i < N && ex.length < 2; i++) {
      const e = compareTbls(i, parse);
      if (e) ex.push(e);
    }
    expect(ex).toEqual([]);
  }, 300000);
});
