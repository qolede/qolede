// 【追加 0.2645】図面の新旧を重ねて比べる (formats/cad/cad-diff)。図形の鍵・数を合わせた比べ方・色
import { describe, expect, test } from 'vitest';
import { CadCircle, CadColor, CadLine, CadText, EntityProperties, Point2D } from '../../src/cad-engine/index';
import { diffColor, diffEntities, entityKey } from '../../src/app/formats/cad/cad-diff';

const P = (layer = '0', color = CadColor.byLayer()) => EntityProperties.of(layer, color, '', -1);
const L = (x1: number, y1: number, x2: number, y2: number, p = P()) => new CadLine(new Point2D(x1, y1), new Point2D(x2, y2), p);
const T = (s: string) => new CadText(new Point2D(0, 0), 2.5, s, 0, 1, 'STANDARD', 0, 0, null, P());

describe('図形の鍵 (0.2645)', () => {
  test('形と文字で決まり、色・レイヤ・細かい誤差は見ない', () => {
    expect(entityKey(L(0, 0, 10, 0))).toBe(entityKey(L(0, 0, 10, 0, P('別', CadColor.byIndex(1)))));
    expect(entityKey(L(0, 0, 10, 0))).toBe(entityKey(L(0, 0, 10.0000004, 0)));
    expect(entityKey(L(0, 0, 10, 0))).not.toBe(entityKey(L(0, 0, 10.01, 0)));
    expect(entityKey(T('A-1'))).not.toBe(entityKey(T('A-2')));
    expect(entityKey(new CadCircle(new Point2D(0, 0), 5, P()))).not.toBe(entityKey(L(0, 0, 5, 0)));
    expect(entityKey(L(-0.0000001, 0, 1, 0))).toBe(entityKey(L(0, 0, 1, 0)));   // -0 と 0
  });
});

describe('比べる', () => {
  test('同じ・増えた・消えた (同じ図形が 2 つあれば数も合わせる)', () => {
    const a1 = L(0, 0, 1, 0), a2 = L(0, 0, 1, 0), a3 = T('旧');
    const b1 = L(0, 0, 1, 0), b2 = T('新'), b3 = L(5, 5, 6, 6);
    const r = diffEntities([{ A: [a1, a2], B: [a3] }], [{ A: [b1], C: [b2, b3] }]);
    expect([r.same, r.added, r.deleted]).toEqual([1, 2, 2]);
    expect(r.state.get(b1)).toBe('same');
    expect(r.state.get(b2)).toBe('add');
    expect(r.state.get(b3)).toBe('add');
    expect(Object.keys(r.removed).sort()).toEqual(['A', 'B']);
    expect(r.removed.A.length).toBe(1);
    expect(r.removed.B).toEqual([a3]);
    expect(r.state.get(a3)).toBe('del');
  });
  test('ビューポートの仕分けも合わせて比べる', () => {
    const r = diffEntities([{ A: [L(0, 0, 1, 0)] }, { V: [T('x')] }], [{ A: [] }, { V: [T('x')] }, { W: [L(0, 0, 1, 0)] }]);
    expect([r.same, r.added, r.deleted]).toEqual([2, 0, 0]);
  });
  test('色は背景に合わせる', () => {
    expect(diffColor('add', 'white')).toBe('#1259c3');
    expect(diffColor('del', 'black')).toBe('#ff5a52');
    expect(diffColor(undefined, 'white')).toBeNull();
  });
});
