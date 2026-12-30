import { describe, expect, it } from 'vitest';
import { proxyGraphicsEntities } from '../../src/cad-engine/common/proxy-graphics';
import { CadColor, CadLine, CadPolyline, EntityProperties } from '../../src/cad-engine/common/model';

const rl = (v: number) => { const b = Buffer.alloc(4); b.writeInt32LE(v); return b; };
const rd = (...v: number[]) => Buffer.concat(v.map(x => { const b = Buffer.alloc(8); b.writeDoubleLE(x); return b; }));
const item = (type: number, ...body: Buffer[]) => { const d = Buffer.concat(body); return Buffer.concat([rl(8 + d.length), rl(type), d]); };
const gfx = (...items: Buffer[]) => { const d = Buffer.concat(items); return new Uint8Array(Buffer.concat([rl(8 + d.length), rl(items.length), d])); };
const base = () => new EntityProperties('1', '0', CadColor.byLayer(), 'CONTINUOUS', 0.25);
const line = (x0: number, y0: number, x1: number, y1: number) => item(6, rl(2), rd(x0, y0, 0, x1, y1, 0));
/* 切り抜き: 図の座標を (-dx, -dy) すると切り抜きの座標になる */
const clip = (dx: number, dy: number, draw: number) => {
  const id = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const m = [1, 0, 0, -dx, 0, 1, 0, -dy, 0, 0, 1, 0, 0, 0, 0, 1];
  return item(27, rd(0, 0, 1, 0, 0, 0), rl(2), rd(0, 0, 10, 10), rd(...m), rd(...id), rl(0), rl(0), rd(0, 0), rl(draw));
};

describe('代理図形の画層・線種の尺度・切り抜き (型 16・24・27・28)', () => {
  it('画層の番号と線種の尺度', () => {
    const out = proxyGraphicsEntities(gfx(item(16, rl(1)), item(24, rd(2.5)), line(0, 0, 1, 0)), base(), { layers: ['0', 'A'] })!;
    const p = out[0].properties() as EntityProperties;
    expect([p.layerName, p.ltScale]).toEqual(['A', 2.5]);
  });
  it('切り抜きの内側だけ残し、終わりの後は切らない', () => {
    const out = proxyGraphicsEntities(gfx(clip(100, 0, 0), line(90, 5, 120, 5), item(28), line(0, 0, 1, 0)), base())!;
    expect(out.length).toBe(2);
    const a = out[0] as CadLine;
    expect([a.start().x, a.end().x, a.start().y]).toEqual([100, 110, 5]);
  });
  it('境界を描く指定', () => {
    const out = proxyGraphicsEntities(gfx(clip(0, 0, 1), line(20, 20, 30, 30)), base())!;
    expect(out.length).toBe(1);
    expect((out[0] as CadPolyline).vertices().length).toBe(4);
  });
});
