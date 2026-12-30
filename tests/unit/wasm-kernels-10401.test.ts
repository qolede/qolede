// @vitest-environment happy-dom
// 【追加 0.10401】DrawingML の図形の性質 (xfrm・塗り・線) の読みを rust/kernels/src/dml_sp.rs にした。
// 0.10400 の TypeScript (tests/unit/ref/dml-sp-ts.ts に凍結) と同じになるかを、作った spPr・style (tests/unit/dml-sp-gen.ts) で比べる。回数は KERNELS_FUZZ
import { describe, expect, test } from 'vitest';
import { spPropsK, spWith } from './dml-node-help';   // 【変更 0.10671】図の読み dml_node で
import { dmlNode } from '../../src/office-core/dml/sp';
import { ooxmlChild, elTree } from '../../src/office-core/common/prelude';
import { fillOf, lineOf, xfrmOf as refXfrm } from './ref/dml-sp-ts';
import type { DmlFill } from './ref/dml-sp-ts';
import { spGen } from './dml-sp-gen';
import { canon } from './dml-chart-gen';

const N = Number(process.env.KERNELS_FUZZ || 3000);
const GRP: DmlFill = { color: '#GRPGRP', alpha: 0.5 };
function compare(xml: string, theme: import('../../src/office-core/common/prelude').OfficeTheme) {
  const w = new DOMParser().parseFromString(xml, 'application/xml').documentElement;
  const spPr = ooxmlChild(w, 'spPr'), style = ooxmlChild(w, 'style');
  const ctx = { theme: theme!, grpFill: GRP };
  const rf = fillOf(spPr, style, ctx);
  const a = canon({ xf: refXfrm(spPr), fill: rf === GRP ? 'grp' : rf?.blip ? 'blip' : rf, line: lineOf(spPr, style, ctx) });
  const r = spPropsK(spPr, style, theme ?? null);
  const b = canon({ ...r, fill: r.fill && typeof r.fill === 'object' && 'blip' in r.fill ? 'blip' : r.fill });
  return [a, b];
}

describe('DrawingML の図形の性質を rust/kernels に (0.10401)', () => {
  test('要素の木の字 (elTree)', () => {
    const d = new DOMParser().parseFromString('<x id="1" b=""><y/>t<z q="&lt;"/></x>', 'application/xml').documentElement;
    // 【変更 0.10402】子の文字も U+0004 で渡す
    expect(elTree(d).join('')).toBe('\u0002x\u0001id\u00011\u0001b\u0001\u0002y\u0003\u0004t\u0002z\u0001q\u0001<\u0003\u0003');
    expect(elTree(null).join('')).toBe('\u0002\u0003');
  });
  test('xfrm が無い・要素が無い', () => {
    // 【変更 0.10671】図の読み dml_node で
    const n = dmlNode(spWith([]), { x: 0, y: 0, w: 1, h: 1 }, null, false) as { xf: unknown; fill: unknown; line: unknown };
    expect([n.xf, n.fill, n.line]).toEqual([null, null, null]);
  });
  test('作った spPr・style で 0.10400 の TypeScript と同じ', () => {
    let fails = 0, lines = 0, fills = 0;
    const ex: string[] = [];
    for (let i = 0; i < N; i++) {
      const g = spGen(i);
      const [a, b] = compare(g.xml, g.theme);
      if (b.includes('"line":{')) lines++;
      if (b.includes('"fill":{')) fills++;
      if (a !== b) { fails++; if (ex.length < 3) ex.push('i=' + i + '\n' + a + '\n≠\n' + b + '\n' + g.xml + '\n' + JSON.stringify(g.theme)); }
    }
    expect(ex).toEqual([]);
    expect(fails).toBe(0);
    expect(lines).toBeGreaterThan(N / 4);
    expect(fills).toBeGreaterThan(N / 5);
  });
});
