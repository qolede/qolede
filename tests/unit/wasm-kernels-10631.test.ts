// @vitest-environment happy-dom
// 【追加 0.10631】DrawingML の画像の塗り (blipFill の関係 Id・SVG・切り取り・灰色・透明度) の読みを rust/kernels/src/dml_sp.rs の dml_blip にした。
// できる要素 (HTML) が 0.10622 の TypeScript (tests/unit/ref/dml-blip-ts.ts に凍結) と同じになるかを、作った blipFill (tests/unit/dml-blip-gen.ts) で比べる。
// happy-dom は属性の名前空間を持たないので fixNs で付け直す。回数は KERNELS_FUZZ
import { beforeAll, describe, expect, test } from 'vitest';
import { Dml } from '../../src/office-core/dml/render';
import { fillImage as refFillImage } from './ref/dml-blip-ts';
import { blipGen } from './dml-blip-gen';
import { DML_A } from './dml-sp-gen';
import { fixNs, patchHappyDom } from './xlsx-gen';
import type { OfficeMedia, OfficeRel, OfficeTheme } from '../../src/office-core/common/prelude';

const N = Number(process.env.KERNELS_FUZZ || 2000);
const rels = new Map<string, OfficeRel>([['rId1', { type: 'image', target: 'a.png', external: false } as OfficeRel], ['rId2', { type: 'image', target: 'b.svg', external: false } as OfficeRel], ['rId3', { type: 'image', target: 'http://x', external: true } as OfficeRel]]);
const media = { get: async (t: string) => (t === 'a.png' ? { url: 'blob:a', kind: 'png' } : t === 'b.svg' ? { url: 'blob:b', kind: 'svg' } : null) } as unknown as OfficeMedia;
beforeAll(() => patchHappyDom());
describe('DrawingML の画像の塗りを rust/kernels に (0.10631)', () => {
  test('作った blipFill で 0.10622 の TypeScript と同じ要素', async () => {
    let fails = 0, imgs = 0, ids = 0;
    const ex: string[] = [];
    for (let i = 0; i < N; i++) {
      const xml = blipGen(i);
      const doc = new DOMParser().parseFromString(xml, 'application/xml');
      fixNs(doc);
      const bf = doc.documentElement;
      const xf = i % 3 ? null : { flipH: i % 2 === 0, flipV: i % 4 === 0 } as Parameters<typeof refFillImage>[3];
      const a = document.createElement('div'), b = document.createElement('div');
      await refFillImage(a, bf, { rels, media }, xf);
      // 【変更 0.10671】画像の図 (a:pic) にして描く (位置の xfrm に反転を書く)
      const pd = new DOMParser().parseFromString('<a:pic xmlns:a="' + DML_A + '"><a:spPr>' + (xf ? '<a:xfrm' + (xf.flipH ? ' flipH="1"' : '') + (xf.flipV ? ' flipV="1"' : '') + '/>' : '') + '</a:spPr></a:pic>', 'application/xml');
      const pic = pd.documentElement;
      pic.appendChild(pd.importNode(bf, true));
      const w = await Dml.render(pic, { x: 0, y: 0, w: 10, h: 10 }, { rels, media, theme: null as unknown as OfficeTheme });
      b.innerHTML = w ? w.innerHTML : '';
      if (b.innerHTML.includes('<img')) imgs++;
      if (b.innerHTML.includes('blob:b')) ids++;
      if (a.innerHTML !== b.innerHTML) { fails++; if (ex.length < 3) ex.push('i=' + i + '\n' + a.innerHTML + '\n≠\n' + b.innerHTML + '\n' + xml); }
    }
    expect(ex).toEqual([]);
    expect(fails).toBe(0);
    expect(imgs).toBeGreaterThan(N / 8);
    expect(ids).toBeGreaterThan(N / 50);
  });
});
