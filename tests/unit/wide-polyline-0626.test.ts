// 【追加 0.616】幅のある折れ線 (LWPOLYLINE の 40・41・43、POLYLINE の 40・41) を塗りの帯にする試験。
import { describe, expect, test } from 'vitest';
import { CadPolyline, CadSolid, DxfReader, EntityProperties, Point2D } from '../../src/cad-engine/index';
import { expandWidePolyline, hasWidth } from '../../src/cad-engine/common/wide-polyline';
import type { WideVertex } from '../../src/cad-engine/common/wide-polyline';

const props = () => EntityProperties.of('1', '0', '#000', '', -1);
const wv = (x: number, y: number, sw = 0, ew = 0, bulge = 0): WideVertex => ({ x, y, bulge, sw, ew });
const dxf = (body: string) => new TextEncoder().encode(`0\nSECTION\n2\nENTITIES\n${body}0\nENDSEC\n0\nEOF\n`).buffer;
const kinds = (doc: any) => doc.entities().map((e: any) => e.constructor.name);

describe('展開', () => {
  test('幅が無ければ展開しない', () => {
    expect(hasWidth([wv(0, 0), wv(1, 0)])).toBe(false);
    expect(expandWidePolyline([wv(0, 0), wv(1, 0)], false, props())).toBeNull();
  });
  test('一定幅の 1 本の直線は幅どおりの長方形', () => {
    const out = expandWidePolyline([wv(0, 0, 2, 2), wv(10, 0, 2, 2)], false, props())!;
    expect(out).toHaveLength(1);
    const s = out[0] as CadSolid;
    expect(s).toBeInstanceOf(CadSolid);
    const b = s.bounds();
    expect([b.minX, b.minY, b.maxX, b.maxY]).toEqual([0, -1, 10, 1]);
  });
  test('先細り (幅 4 から 0) は終点で幅 0 の三角形', () => {
    const s = expandWidePolyline([wv(0, 0, 4, 0), wv(10, 0, 0, 0)], false, props())![0] as CadSolid;
    expect(s.p3.y).toBeCloseTo(s.p4.y, 9);
    expect(s.bounds().maxY).toBeCloseTo(2, 9);
  });
  test('直角の曲がりは外側の角を接ぐ (すき間なし)', () => {
    const out = expandWidePolyline([wv(0, 0, 2, 2), wv(10, 0, 2, 2), wv(10, 10, 2, 2)], false, props())! as CadSolid[];
    expect(out).toHaveLength(2);
    // 1 本目の終わりの左右の端 (p3, p4) が 2 本目の始まりの左右の端 (p1, p2) と同じ
    const [a, b] = out;
    const same = (p: Point2D, q: Point2D) => Math.hypot(p.x - q.x, p.y - q.y) < 1e-9;
    expect(same(a.p3, b.p1) && same(a.p4, b.p2)).toBe(true);
    expect(a.p3.x).toBeCloseTo(9, 9);
    expect(a.p4.x).toBeCloseTo(11, 9);
  });
  test('幅 0 の区間は塗りではなく 2 点の折れ線', () => {
    const out = expandWidePolyline([wv(0, 0, 2, 2), wv(10, 0, 0, 0), wv(20, 0, 0, 0)], false, props())!;
    expect(out[0]).toBeInstanceOf(CadSolid);
    expect(out[1]).toBeInstanceOf(CadPolyline);
  });
  test('円弧 (bulge) は刻んで帯になり、幅が全体に回る', () => {
    const out = expandWidePolyline([wv(0, 0, 2, 2, 1), wv(10, 0, 2, 2)], false, props())!;
    expect(out.length).toBeGreaterThan(8);
    expect(out.every(e => e instanceof CadSolid)).toBe(true);
  });
  test('壊れた座標 (NaN) は捨てる', () => {
    expect(expandWidePolyline([wv(0, 0, 1, 1), wv(NaN, 0, 1, 1)], false, props())).toBeNull();
  });
});

describe('DXF', () => {
  test('LWPOLYLINE の全体の幅 43 が塗りになる', async () => {
    const d = await DxfReader.parse(dxf('0\nLWPOLYLINE\n8\n0\n90\n2\n70\n0\n43\n3\n10\n0\n20\n0\n10\n10\n20\n0\n'), 'x');
    expect(kinds(d)).toEqual(['CadSolid']);
  });
  test('頂点の幅 40・41 が全体の幅より優先される', async () => {
    const d: any = await DxfReader.parse(dxf('0\nLWPOLYLINE\n8\n0\n90\n2\n70\n0\n43\n3\n10\n0\n20\n0\n40\n4\n41\n4\n10\n10\n20\n0\n'), 'x');
    expect(d.entities()[0].bounds().maxY).toBeCloseTo(2, 9);
  });
  test('幅の無い LWPOLYLINE は今までどおり折れ線', async () => {
    const d = await DxfReader.parse(dxf('0\nLWPOLYLINE\n8\n0\n90\n2\n70\n0\n10\n0\n20\n0\n10\n10\n20\n0\n'), 'x');
    expect(kinds(d)).toEqual(['CadPolyline']);
  });
  test('押し出し (0,0,-1) の幅つき折れ線は鏡写し', async () => {
    const d: any = await DxfReader.parse(dxf('0\nLWPOLYLINE\n8\n0\n90\n2\n70\n0\n43\n2\n10\n0\n20\n0\n10\n10\n20\n0\n210\n0\n220\n0\n230\n-1\n'), 'x');
    const b = d.entities()[0].bounds();
    expect(b.minX).toBeCloseTo(-10, 9);
    expect(b.maxX).toBeCloseTo(0, 9);
  });
  test('POLYLINE の見出しの幅 40・41 が頂点に効く', async () => {
    const v = (x: number) => `0\nVERTEX\n8\n0\n10\n${x}\n20\n0\n`;
    const d = await DxfReader.parse(dxf(`0\nPOLYLINE\n8\n0\n66\n1\n70\n0\n40\n2\n41\n2\n${v(0)}${v(10)}0\nSEQEND\n8\n0\n`), 'x');
    expect(kinds(d)).toEqual(['CadSolid']);
  });
});
