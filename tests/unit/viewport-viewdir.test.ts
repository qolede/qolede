import { describe, expect, it } from 'vitest';
import { CadViewport } from '../../src/cad-engine/common/model';

describe('ビューポートの見る向き (VIEWPORT の 16・26・36)', () => {
  it('真上・下・真横は傾きなし', () => {
    for (const d of [[0, 0, 1], [0, 0, -1], [0, -1, 0], [1e-3, 0, 1]]) expect(CadViewport.tiltOf(d[0], d[1], d[2], 0)).toBeUndefined();
  });
  it('0,-1,1 は回さずに縦を cos 45° にする', () => {
    const t = CadViewport.tiltOf(0, -1, 1, 0)!;
    expect(t.rot).toBeCloseTo(0);
    expect(t.k).toBeCloseTo(Math.SQRT1_2);
    expect(t.dy).toBeCloseTo(0);
  });
  it('南西からの等角は 45° 回し、目標点の高さぶん下へずらす', () => {
    const t = CadViewport.tiltOf(-1, -1, 1, 10)!;
    expect(t.rot).toBeCloseTo(45);
    expect(t.k).toBeCloseTo(1 / Math.sqrt(3));
    expect(t.dy).toBeCloseTo(-10 * Math.sqrt(2 / 3));
  });
});
