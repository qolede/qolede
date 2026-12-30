// JWW の円のソリッド (CDataSolid の線種 101 以上) の読み取り (0.605)。jwdatafmt.txt「円のソリッド」のとおりに作った列と、
// 見本の mensekihyo.jww (全円 7 個と弓形 1 個) で確かめる。
import fs from 'node:fs';
import path from 'node:path';
import { JwwBinaryReader, JwwReader as JwwRef } from './ref/jww-9851-ts'
import { describe, expect, test } from 'vitest';
import { CadCircle, CadHatch, CadSolid } from '../../src/cad-engine/common/model';
import { JwwReader } from '../../src/cad-engine/jww/reader';

const w = (v: number) => [v & 255, (v >> 8) & 255];
const d = (v: number) => Array.from(new Uint8Array(new Float64Array([v]).buffer));
const dw = (v: number) => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255];
const base = (style: number, pen = 1) => [...dw(0), style, pen, 0, ...w(2), ...w(0), ...w(0), ...w(0)];   // 15 バイト (Ver3.51 以降)
// 中心 X・Y、半径、扁平率、傾き角、開始角、円弧角、種類 の順 (ファイルの並びのまま)
const solid = (style: number, v: number[], pen = 1) => [...base(style, pen), ...v.flatMap(d), ...(pen === 10 ? dw(0x123456) : [])];
function read(bytes: number[]) {
  const r = new JwwBinaryReader(new Uint8Array(bytes).buffer);
  const e: any = (JwwRef as any).parseCDataSolid(r, 700);
  expect(r.remaining()).toBe(0);
  return e;
}
const near = (a: number, b: number, tol = 1e-6) => expect(Math.abs(a - b)).toBeLessThan(tol);

describe('JWW 円のソリッド', () => {
  test('全円 (101・100) は塗りつぶしの円', () => {
    const e = read(solid(101, [10, 20, 5, 1, 0, 0, 2 * Math.PI, 100], 10));
    expect(e).toBeInstanceOf(CadHatch);
    expect(e.opaque).toBe(true);
    expect(e.boundaries().length).toBe(1);
    const b = e.bounds();
    near(b.minX, 5); near(b.maxX, 15); near(b.minY, 15); near(b.maxY, 25);
  });
  test('弓形 (101・5) は円弧と弦。傾き角 + 開始角から、負の円弧角は時計回り', () => {
    const e = read(solid(101, [0, 0, 10, 1, Math.PI, 0, -Math.PI, 5]));
    const b = e.bounds();
    near(b.minX, -10); near(b.maxX, 10); near(b.minY, 0); near(b.maxY, 10);   // 上の半円
  });
  test('扇形 (101・0) は中心を含む', () => {
    const e = read(solid(101, [0, 0, 10, 1, 0, 0, Math.PI / 2, 0]));
    expect(e.boundaries()[0][0]).toMatchObject({ x: 0, y: 0 });
    const b = e.bounds();
    near(b.maxX, 10); near(b.maxY, 10); near(b.minX, 0); near(b.minY, 0);
  });
  test('外側円弧 (101・-1) は両端の接線の交わる角まで', () => {
    const e = read(solid(101, [0, 0, 10, 1, 0, 0, Math.PI / 2, -1]));
    const loop = e.boundaries()[0];
    const corner = loop[loop.length - 1];
    near(corner.x, 10); near(corner.y, 10);
  });
  test('楕円 (扁平率 0.5、傾き 90°)', () => {
    const e = read(solid(101, [0, 0, 10, 0.5, Math.PI / 2, 0, 2 * Math.PI, 100]));
    const b = e.bounds();
    near(b.maxX, 5); near(b.maxY, 10);
  });
  test('円環 (105) の全円は外と内の 2 周、円弧は 1 周', () => {
    expect(read(solid(105, [0, 0, 10, 1, 0, 0, 2 * Math.PI, 6])).boundaries().length).toBe(2);
    expect(read(solid(106, [0, 0, 10, 1, 0, 0, Math.PI, 6])).boundaries().length).toBe(1);
  });
  test('円周 (111) は外形の線だけ', () => {
    expect(read(solid(111, [0, 0, 10, 1, 0, 0, 2 * Math.PI, 100]))).toBeInstanceOf(CadCircle);
  });
  test('線種 100 以下は今までどおり四角形', () => {
    expect(read(solid(1, [0, 0, 1, 0, 1, 1, 0, 1]))).toBeInstanceOf(CadSolid);
  });

  const sample = path.resolve(__dirname, '../../../電子成果品CADsample/mensekihyo.jww');
  test.skipIf(!fs.existsSync(sample))('見本 mensekihyo.jww: 全円 7 個と、四角形の上辺に載る弓形 1 個', async () => {
    const u8 = fs.readFileSync(sample);
    const doc: any = await JwwReader.parse(u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength), 'mensekihyo.jww');
    const all = doc.entities().concat(...doc.paperLayouts().map((l: any) => l.entitiesArr));   // 用紙へ割り振られた図形も
    const hs = all.filter((e: any) => e instanceof CadHatch && e.opaque);
    expect(hs.length).toBe(8);
    const arch = hs.map((h: any) => h.bounds()).find((b: any) => b.maxX - b.minX > 10);
    near(arch.minX, -41.45631, 1e-4); near(arch.maxX, 27.18447, 1e-4); near(arch.minY, 46.29854, 1e-4);   // 値は小数 5 桁に丸めて書いた
    expect(arch.maxY).toBeGreaterThan(46.29854 + 34);
  });
});
