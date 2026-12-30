// 【追加 0.9541】速さ 17 巡目の 6 回目の試験。W2D の読みで同じ書式で続く線を 1 つの形 (lines) にまとめても、図形にした結果は
//   前の読み (tests/unit/ref/dwf-w2d-ts.ts に控えた TypeScript の、線 1 本ごとの形) と同じ (順・座標・属性の分け合い)
import { describe, expect, test } from 'vitest';
import { Builder, shapesToEntities } from '../../src/cad-engine/dwf/reader';
import { decodeW2d } from '../../src/cad-engine/dwf/w2d';
import type { W2dShape } from '../../src/cad-engine/dwf/w2d';
import { decodeW2d as decodeOld } from './ref/dwf-w2d-ts';

let seed = 5;
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const ri = (n: number) => Math.floor(rnd() * n);
const i16 = (v: number) => { const b = Buffer.alloc(2); b.writeInt16LE(v); return b; };
const i32 = (v: number) => { const b = Buffer.alloc(4); b.writeInt32LE(v); return b; };
const asc = (s: string) => Buffer.from(s, 'latin1');
const d = () => ri(2000) - 1000;
/** でたらめな W2D: 線 (16・32 ビットの相対、数えた線の束、文字の L・(Line …))、色・画層の切り替え、見える・見えない、折れ線・点 */
function stream() {
  const parts: Buffer[] = [asc('(W2D V06.00)')];
  const n = 20 + ri(200);
  for (let i = 0; i < n; i++) {
    const r = rnd();
    if (r < 0.3) parts.push(Buffer.from([0x0c]), i16(d()), i16(d()), i16(d()), i16(d()));
    else if (r < 0.45) parts.push(Buffer.from([0x6c]), i32(d()), i32(d()), i32(d()), i32(d()));
    else if (r < 0.55) { const k = 1 + ri(6); parts.push(Buffer.from([0x8c, k])); for (let j = 0; j < k * 2; j++) parts.push(i16(d()), i16(d())); }
    else if (r < 0.62) parts.push(asc(' L ' + d() + ',' + d() + ' ' + d() + ',' + d() + ' '));
    else if (r < 0.67) parts.push(asc('(Line ' + d() + ' ' + d() + ' ' + d() + ' ' + d() + ')'));
    else if (r < 0.75) parts.push(Buffer.from([0x63, ri(4)]));
    else if (r < 0.8) parts.push(asc(' C ' + ri(3) + ' '));
    else if (r < 0.84) parts.push(asc(rnd() < 0.5 ? 'v' : 'V'));
    else if (r < 0.88) parts.push(asc('(Layer ' + ri(3) + ' L' + ri(3) + ')'));
    else if (r < 0.93) { const k = 2 + ri(4); parts.push(Buffer.from([0x10, k])); for (let j = 0; j < k; j++) parts.push(i16(d()), i16(d())); }
    else if (r < 0.96) parts.push(Buffer.from([0x17]), i32(ri(5)));
    else parts.push(asc(rnd() < 0.5 ? 'F' : 'f'));
  }
  parts.push(asc('(EndOfDWF)'));
  return new Uint8Array(Buffer.concat(parts));
}
const ents = (shapes: W2dShape[]) => {
  const b = new Builder();
  shapesToEntities(shapes, [0.5, 0.25, -0.25, 0.5, 7, -3], b);
  const props: unknown[] = [];
  return b.entities.map((e: any) => {
    const p = e.properties();
    let k = props.indexOf(p);
    if (k < 0) { k = props.length; props.push(p); }
    return [e.constructor.name, k, p.layerName, p.color?.r, p.lineWeightMm, JSON.stringify(e, (key, v) => key === '_props' ? undefined : v)];
  });
};
const count = (shapes: W2dShape[], k: string) => shapes.filter(s => s.k === k).length;

describe('W2D の線をまとめる (0.9541)', () => {
  test('でたらめな 300 の流れで、図形・順・属性の分け合いが 0.9531 と同じ', () => {
    let merged = 0, total = 0;
    for (let t = 0; t < 300; t++) {
      const u = stream();
      const a = decodeOld(u), b = decodeW2d(u);
      expect(b.complete).toBe(a.complete);
      const ea = ents(a.shapes as W2dShape[]), eb = ents(b.shapes);
      expect(eb).toEqual(ea);
      merged += count(b.shapes, 'lines');
      total += ea.length;
      // まとめた後の形は前より少ない (線の束 0x8c も 1 つに)
      expect(b.shapes.length).toBeLessThanOrEqual(a.shapes.length);
    }
    expect(merged).toBeGreaterThan(300);
    expect(total).toBeGreaterThan(10000);
  });
  test('1 本だけの線は今までどおり line、見えない線は足さない', () => {
    const one = decodeW2d(new Uint8Array(Buffer.concat([asc('(W2D V06.00)(Line 0 0 5 5)')])));
    expect(one.shapes.map(s => [s.k, (s as { p: number[] }).p])).toEqual([['line', [0, 0, 5, 5]]]);
    const hid = decodeW2d(new Uint8Array(Buffer.concat([asc('(W2D V06.00)v(Line 0 0 5 5)V(Line 1 1 2 2)(Line 3 3 4 4)')])));
    expect(hid.shapes.map(s => [s.k, (s as { p: number[] }).p])).toEqual([['lines', [1, 1, 2, 2, 3, 3, 4, 4]]]);
  });
});
