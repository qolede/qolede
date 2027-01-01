// 固定の段組みは段の数まで。あふれた行は最後の段に続ける
import { describe, expect, test } from 'vitest';
import { layoutMtext } from '../../src/cad-engine/common/mtext-layout';
import { parseMtext } from '../../src/cad-engine/common/mtext';

const lay = (type: number) => layoutMtext(parseMtext('a\\Pb\\Pc\\Pd\\Pe\\Pf'), {
  h: 1, width: 0, spacing: 1.2, hAlign: 1, defHeight: 2.5,
  columns: { type, count: 2, width: 10, gutter: 1, heights: [], auto: true },
  measure: s => s.length,
});

describe('MTEXT の固定の段組み', () => {
  test('固定は 2 段で止まり、最後の段が下へ伸びる', () => {
    expect(lay(1).items.map(i => i.x)).toEqual([0, 0, 11, 11, 11, 11]);
  });
  test('動的は要るだけ段を足す', () => {
    expect(lay(2).items.map(i => i.x)).toEqual([0, 0, 11, 11, 22, 22]);
  });
});
