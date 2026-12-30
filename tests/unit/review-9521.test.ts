// 【追加 0.9521】速さ 17 巡目の 4 回目の試験。
//   1. CadColor.fromHex は読んだ文字を覚えるが、色は毎回新しく作り、読めない文字・3 桁・前後の空白は今までどおり
//   2. JWW の用紙の割り付けで図形の範囲を 1 度だけ求めても、0.9511 の割り付けと同じ用紙・同じ図形・同じ順
import { describe, expect, test } from 'vitest';
import { JwwReader } from '../../src/cad-engine/jww/reader';
import { CadCircle, CadColor, CadLine, CadPoint, EntityProperties, Point2D } from '../../src/cad-engine/common/model';
import { JwwReader as Old } from './ref/jww-pages-9511';

describe('CadColor.fromHex の覚え (0.9521)', () => {
  test('同じ文字でも別の色を作り、値は同じ', () => {
    const a = CadColor.fromHex('#12ab9F'), b = CadColor.fromHex('#12ab9F');
    expect(a).not.toBe(b);
    expect([a.r, a.g, a.b, a.aciIndex]).toEqual([0x12, 0xab, 0x9f, CadColor.RGB]);
    b.r = 0;
    expect(CadColor.fromHex('#12ab9F').r).toBe(0x12);
  });
  test('3 桁・前後の空白・読めない文字・空・色番号', () => {
    const v = (c: CadColor) => [c.r, c.g, c.b, c.aciIndex];
    expect(v(CadColor.fromHex('#f0a'))).toEqual([255, 0, 170, CadColor.RGB]);
    expect(v(CadColor.fromHex(' #010203 ', 5))).toEqual([1, 2, 3, 5]);
    expect(v(CadColor.fromHex('#01020'))).toEqual([0, 0, 0, CadColor.RGB]);
    expect(v(CadColor.fromHex('red', 3))).toEqual([0, 0, 0, 3]);
    expect(v(CadColor.fromHex('', 3))).toEqual([0, 0, 0, 3]);
    expect(v(CadColor.fromHex(null as unknown as string))).toEqual([0, 0, 0, CadColor.RGB]);
    for (let i = 0; i < 5000; i++) CadColor.fromHex('#' + i.toString(16).padStart(6, '0'));   // 覚えが溢れても読める
    expect(v(CadColor.fromHex('#f0a'))).toEqual([255, 0, 170, CadColor.RGB]);
  });
});

describe('JWW の用紙の割り付け (0.9521)', () => {
  const props = () => EntityProperties.of('0', '#000000', '', 0.25);
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const ln = (x1: number, y1: number, x2: number, y2: number) => new CadLine(new Point2D(x1, y1), new Point2D(x2, y2), props());
  const frame = (cx: number, cy: number) => [ln(cx - 200, cy - 140, cx + 200, cy - 140), ln(cx + 200, cy - 140, cx + 200, cy + 140),
    ln(cx + 200, cy + 140, cx - 200, cy + 140), ln(cx - 200, cy + 140, cx - 200, cy - 140)];
  const drawing = () => {
    const es = [];
    const nx = 1 + Math.floor(rnd() * 4), ny = 1 + Math.floor(rnd() * 3), framed = rnd() < 0.6, gap = 400 + rnd() * 120;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const cx = i * (framed ? 430 : gap), cy = -j * (framed ? 310 : 300);
      if (framed) es.push(...frame(cx, cy));
      for (let k = 0; k < 30; k++) {
        const x = cx + (rnd() - 0.5) * 460, y = cy + (rnd() - 0.5) * 330;
        const r = rnd();
        es.push(r < 0.4 ? ln(x, y, x + rnd() * 50, y + rnd() * 50) : r < 0.7 ? new CadPoint(new Point2D(x, y), props()) : new CadCircle(new Point2D(x, y), rnd() * 30, props()));
      }
    }
    if (rnd() < 0.3) es.push(new CadPoint(new Point2D(5000 * rnd(), -3000 * rnd()), props()));
    if (rnd() < 0.1) es.push(new CadPoint(new Point2D(NaN, 0), props()));
    return es;
  };
  const shape = (lays: { entitiesArr: unknown[]; frameBds?: { minX: number; minY: number; maxX: number; maxY: number } | null }[], es: unknown[]) =>
    lays.map(l => [l.frameBds && [l.frameBds.minX, l.frameBds.minY, l.frameBds.maxX, l.frameBds.maxY], l.entitiesArr.map(e => es.indexOf(e))]);
  test('無作為な 300 枚の図面で 0.9511 と同じ', () => {
    let multi = 0;
    for (let t = 0; t < 300; t++) {
      const es = drawing();
      const a = Old.createPageLayouts(es, 420, 297), b = JwwReader.createPageLayouts(es, 420, 297);
      expect(shape(b, es)).toEqual(shape(a, es));
      if (b.length > 1) multi++;
    }
    expect(multi).toBeGreaterThan(100);
  });
});
