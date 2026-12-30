// @vitest-environment happy-dom
// 【追加 0.10881】Word の VML の図形 (w:pict・w:object) の読みを rust/kernels/src/docx.rs の vml_json にした。0.10832 の TypeScript
// (tests/unit/ref/docx-vml-ts.ts に凍結) と、作った VML の図形 (tests/unit/docx-vml-gen.ts) で、作った要素と浮動の置き方を比べる。回数は KERNELS_FUZZ
import { beforeAll, describe, expect, test } from 'vitest';
import { compareVml } from './docx-vml-gen';
import { docxPropsOf, readVml } from '../../src/office-core/ooxml/docx';
import { fixNs, patchHappyDom } from './xlsx-gen';

const N = Number(process.env.KERNELS_FUZZ || 1500);
beforeAll(() => patchHappyDom());
const parse = (t: string) => fixNs(new DOMParser().parseFromString(t, 'application/xml'));
describe('Word の VML の図形の読みを rust/kernels に (0.10881)', () => {
  test('作った VML の図形で 0.10832 の TypeScript と同じ要素 (要素ごと・部品にまとめて読ませたもの)', async () => {
    const ex: string[] = [];
    for (let i = 0; i < N && ex.length < 2; i++) {
      const e = await compareVml(i, i % 3 === 0 ? (t => { const d = parse(t); docxPropsOf(d, t); return d; }) : parse);
      if (e) ex.push(e);
    }
    expect(ex).toEqual([]);
  }, 300000);
  test('色・基準の名前が Object の性質 (constructor など) でも既定の値にする (0.10832 までは関数を色として使った)', () => {
    const t = '<w:pict xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:v="urn:schemas-microsoft-com:vml"><v:rect style="width:10pt;height:10pt;position:absolute;mso-position-horizontal-relative:constructor" fillcolor="constructor" strokecolor="toString"/></w:pict>';
    const [top] = readVml(parse(t).documentElement);
    expect([top.n[0].fc, top.n[0].sc, top.f!.rH]).toEqual(['#FFFFFF', '#000000', 'column']);
  });
});
