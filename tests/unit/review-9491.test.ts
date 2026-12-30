// 【追加 0.9491】DWF の形を図形にする所 (shapesToEntities) の速さの直し: 続く形が同じ書式なら属性を引き直さない・線は座標の並びを作らずに写す。
// 値は前と同じであること (書式が変われば属性も変わる、線の写しは回転・平行移動を含む行列でも同じ)
import { describe, expect, test } from 'vitest';
import { Builder, shapesToEntities } from '../../src/cad-engine/dwf/reader';
import type { W2dShape } from '../../src/cad-engine/dwf/w2d';

const s1 = { color: [255, 0, 0, 255], layer: 'A', weight: 2, pattern: '', fontH: 0, fontRot: 0, fontWidth: 1 };
const s2 = { ...s1, layer: 'B' };
const s3 = { ...s1, color: [0, 0, 255, 255] };

describe('DWF の形から図形 (0.9491)', () => {
  test('書式が続く間は同じ属性、変われば別の属性', () => {
    const shapes = [
      { k: 'line', p: [0, 0, 1, 0], s: s1 }, { k: 'line', p: [0, 0, 2, 0], s: s1 },
      { k: 'line', p: [0, 0, 3, 0], s: s2 }, { k: 'poly', p: [0, 0, 1, 1, 2, 0], s: s3 },
      { k: 'line', p: [0, 0, 4, 0], s: { ...s1 } },   // 中身が同じ別の書式は表から同じ属性を引く
    ] as unknown as W2dShape[];
    const b = new Builder();
    shapesToEntities(shapes, [1, 0, 0, 1, 0, 0], b);
    const p = b.entities.map((e: any) => e.properties());
    expect(p[0]).toBe(p[1]);
    expect(p[2]).not.toBe(p[0]);
    expect(p[2].layerName).toBe('B');
    expect(p[3]).not.toBe(p[0]);
    expect(p[4]).toBe(p[0]);
    expect([...b.layerNames].sort()).toEqual(['A', 'B']);
  });
  test('線の写しは行列 (回転・倍率・平行移動) をそのまま掛ける', () => {
    const m = [0.5, 0.8660254, -0.8660254, 0.5, 10, -3];
    const b = new Builder();
    shapesToEntities([{ k: 'line', p: [2, 3, -5, 7], s: s1 }] as unknown as W2dShape[], m, b);
    const l: any = b.entities[0];
    const tr = (x: number, y: number) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
    expect([l.start().x, l.start().y]).toEqual(tr(2, 3));
    expect([l.end().x, l.end().y]).toEqual(tr(-5, 7));
  });
});
