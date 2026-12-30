// 【追加 0.8351】速さのレビュー 16 巡目の 5 回目の試験。
//   R1 代理図形の 3 点の円弧 (ARC3PT・CIRCLE3PT) で、ほぼ一直線の 3 点は折れ線にする (桁外れの半径の円弧を作らない)。
//   項目の並びは手で組み立てる (見本の図面はリポジトリに入れない)
import { describe, expect, test } from 'vitest';
import { CadArc, CadColor, CadPolyline, EntityProperties } from '../../src/cad-engine/common/model';
import { ProxyGfxType, proxyGraphicsEntities } from '../../src/cad-engine/common/proxy-graphics';

class W {
  a: number[] = [];
  rl(v: number) { const b = new Uint8Array(4); new DataView(b.buffer).setInt32(0, v, true); this.a.push(...b); return this; }
  rd(v: number) { const b = new Uint8Array(8); new DataView(b.buffer).setFloat64(0, v, true); this.a.push(...b); return this; }
  p3(x: number, y: number, z = 0) { return this.rd(x).rd(y).rd(z); }
}
const gfx = (items: [number, (w: W) => void][]) => {
  const parts = items.map(([t, f]) => { const w = new W(); f(w); const h = new W().rl(w.a.length + 8).rl(t); return [...h.a, ...w.a]; });
  const n = parts.reduce((a, b) => a + b.length, 8);
  return new Uint8Array([...new W().rl(n).rl(parts.length).a, ...parts.flat()]);
};
const base = () => new EntityProperties('2A', 'L', CadColor.byIndex(3), 'CONTINUOUS', 0.25);

describe('R1 ほぼ一直線の 3 点の円弧', () => {
  test('座標が 100 ほどで、向きの差が 1e-9 ラジアン以下の 3 点は折れ線 (前は半径 4e16 ほどの円弧)', () => {
    const y = 248, d = 1e-12;
    const out = proxyGraphicsEntities(gfx([[ProxyGfxType.ARC3PT, w => w.p3(57, y).p3(112, y + d).p3(167, y)]]), base())!;
    expect(out.length).toBe(1);
    expect(out[0]).toBeInstanceOf(CadPolyline);
    const b = out[0].bounds();
    expect(b.minX).toBeCloseTo(57); expect(b.maxX).toBeCloseTo(167);
    expect(Math.abs(b.maxY - y)).toBeLessThan(1e-6);
  });
  test('ふつうに曲がった 3 点は今までどおり円弧 (範囲は弧の通る所だけ)', () => {
    const out = proxyGraphicsEntities(gfx([[ProxyGfxType.ARC3PT, w => w.p3(-10, 0).p3(0, 10).p3(10, 0)]]), base())!;
    expect(out.length).toBe(1);
    const a = out[0] as CadArc;
    expect(a).toBeInstanceOf(CadArc);
    expect(a.radius()).toBeCloseTo(10);
    const b = a.bounds();
    expect([b.minX, b.minY, b.maxX, b.maxY].map(v => +v.toFixed(6))).toEqual([-10, 0, 10, 10]);
  });
  test('ゆるく曲がった 3 点 (半径 1e6、弦 200) も円弧のまま', () => {
    const R = 1e6, s = Math.sqrt(R * R - 100 * 100);
    const out = proxyGraphicsEntities(gfx([[ProxyGfxType.ARC3PT, w => w.p3(-100, s - R).p3(0, 0).p3(100, s - R)]]), base())!;
    expect(out[0]).toBeInstanceOf(CadArc);
    expect((out[0] as CadArc).radius()).toBeCloseTo(R, 0);
  });
  test('一直線の 3 点の円 (CIRCLE3PT) も折れ線', () => {
    const out = proxyGraphicsEntities(gfx([[ProxyGfxType.CIRCLE3PT, w => w.p3(0, 0).p3(50, 1e-13).p3(100, 0)]]), base())!;
    expect(out[0]).toBeInstanceOf(CadPolyline);
  });
});
