// @vitest-environment happy-dom
// 【追加 0.10671】DrawingML の図 1 つの読み (AlternateContent の選び方・グループの子の箱・図の種類・形の記述) を rust/kernels/src/dml_sp.rs の
// dml_node にした。描いた要素 (HTML) が 0.10631 の TypeScript (tests/unit/ref/dml-render-ts.ts に凍結) と同じになるかを、作った図
// (tests/unit/dml-draw-gen.ts) で比べる。SVG の id (ocg・ocm の番号) は出た順に付け直して比べる。回数は KERNELS_FUZZ
import { beforeAll, describe, expect, test } from 'vitest';
import { Dml } from '../../src/office-core/dml';
import { RefDml } from './ref/dml-render-ts';
import { presetNames } from '../../src/office-core/dml-geom';
import { drawGen } from './dml-draw-gen';
import { spGen } from './dml-sp-gen';
import { fixNs, patchHappyDom } from './xlsx-gen';
import type { OfficeMedia, OfficeRel } from '../../src/office-core/prelude';

const N = Number(process.env.KERNELS_FUZZ || 600);
const rels = new Map<string, OfficeRel>([['rId1', { type: 'image', target: 'a.png', external: false } as OfficeRel], ['rId2', { type: 'image', target: 'b.svg', external: false } as OfficeRel]]);
const media = { get: async (t: string) => (t === 'a.png' ? { url: 'blob:a', kind: 'png' } : t === 'b.svg' ? { url: 'blob:b', kind: 'svg' } : null) } as unknown as OfficeMedia;
export function canonIds(h: string) {
  const m = new Map<string, string>();
  return h.replace(/oc[gm]\d+/g, x => { if (!m.has(x)) m.set(x, 'id' + m.size); return m.get(x)!; });
}
beforeAll(() => patchHappyDom());
describe('DrawingML の図 1 つの読みを rust/kernels に (0.10671)', () => {
  test('作った図で 0.10631 の TypeScript と同じ要素', async () => {
    const names = presetNames();
    let fails = 0, drawn = 0;
    const ex: string[] = [];
    for (let i = 0; i < N; i++) {
      const xml = drawGen(i, names);
      const doc = new DOMParser().parseFromString(xml, 'application/xml');
      fixNs(doc);
      const node = doc.documentElement.firstElementChild;
      const theme = spGen(i).theme;
      const txbx = i % 2 ? (host: HTMLElement, content: Element | null, dg?: number) => { host.append('[' + (content?.localName ?? '-') + dg + ']'); } : undefined;
      const ctx = () => ({ theme, rels, media, defaultSz: i % 3 ? 11 : undefined, defaultFont: 'X', renderTxbx: txbx, dgDepth: i % 5 });
      const box = { x: i % 7, y: 3.25, w: [100, 0, 33.3, -4, 640][i % 5], h: [80, 0, 7.77, 480][i % 4] };
      const a = canonIds((await RefDml.render(node, box, ctx()))?.outerHTML ?? 'null');
      const b = canonIds((await Dml.render(node, box, ctx()))?.outerHTML ?? 'null');
      if (b !== 'null') drawn++;
      if (a !== b) { fails++; if (ex.length < 2) { let k = 0; while (a[k] === b[k]) k++; ex.push('i=' + i + '\n' + a.slice(Math.max(0, k - 200), k + 200) + '\n≠\n' + b.slice(Math.max(0, k - 200), k + 200) + '\n' + xml); } }
    }
    expect(ex).toEqual([]);
    expect(fails).toBe(0);
    expect(drawn).toBeGreaterThan(N / 2);
  });
});
