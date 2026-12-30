// DGN V8 の色の表・拡張の色の表・名前の付いた線種と尺度・B スプライン。見本は試験の中で組む
import { deflateSync } from 'node:zlib';
import { describe, expect, test } from 'vitest';
import { DgnReader, dgnDashPattern } from '../../src/cad-engine/dgn/v8';
import { CadPolyline, type CadEntity } from '../../src/cad-engine/common/model';
// @ts-ignore 試験用の見本を作る道具 (.mjs)
import { buildDgnV8, gfx, levelObj, obj } from '../fixtures/dgn-v8-make.mjs';

const w32 = (b: Buffer, o: number, v: number) => b.writeUInt32LE(v >>> 0, o);
const wf = (b: Buffer, o: number, v: number) => b.writeDoubleLE(v, o);
const role = (e: Buffer) => { w32(e, 0, (e.readUInt32LE(0) & 0xffff) | 0x40000000); return e; };

/** 色の表: 番号 n の色は (n, 0, 0)、番号 255 は (1, 2, 3) */
const colorTable = () => obj(5, 868, (b: Buffer) => {
  w32(b, 0x0c, 1);
  for (let n = 0; n < 255; n++) b[0x25 + 3 * n] = n;
  b.set([1, 2, 3], 0x22);
});
const nameEl = (id: number, pat: number, name: string) => obj(95, 0xa0, (b: Buffer) => { w32(b, 0x0c, 7); w32(b, 0x50, pat); b.writeInt32LE(id, 0x5c); b.write(name, 0x60, 'utf16le'); });
const patEl = (pat: number, segs: [number, number][]) => obj(95, 0x19c + 48 * segs.length + 4, (b: Buffer) => {
  w32(b, 0x0c, 8); w32(b, 0x10, pat); w32(b, 0x198, segs.length);
  segs.forEach(([len, on], i) => { wf(b, 0x19c + 48 * i, len); w32(b, 0x19c + 48 * i + 0x2c, on); });
});
const scaleAttr = (scale: number, flag: number) => { const a = Buffer.alloc(16); a[0] = 7; a[1] = 0x10; a.writeUInt16LE(0x79f9, 2); w32(a, 4, flag); wf(a, 8, scale); return a; };
const line = (style: number, color: number, attr?: Buffer) => obj(3, 0x88, (b: Buffer) => {
  w32(b, 0x0c, 64); w32(b, 0x2c, style); w32(b, 0x30, 0); w32(b, 0x34, color); wf(b, 0x78, 100);
}, attr);
/** 制御点 poles の B スプライン (階数 k、重み weights、節点 knots = 型 26 の値) */
function spline(poles: [number, number][], k: number, o: { weights?: number[]; knots?: number[]; inner?: number } = {}) {
  const head = gfx(27, 0x88, (b: Buffer) => { b[0x6c] = (k - 2) | 0x20 | (o.weights ? 0x80 : 0); w32(b, 0x70, poles.length); w32(b, 0x74, o.inner ?? 0); });
  const scalars = (type: number, v: number[]) => role(obj(type, 0x20 + 8 * v.length, (b: Buffer) => v.forEach((x, i) => wf(b, 0x20 + 8 * i, x))));
  const pts = role(gfx(21, 0x70 + 16 * poles.length, (b: Buffer) => { w32(b, 0x68, poles.length); poles.flat().forEach((v, i) => wf(b, 0x70 + 8 * i, v)); }));
  return [head, ...(o.knots ? [scalars(26, o.knots)] : []), ...(o.weights ? [scalars(28, o.weights)] : []), pts];
}
async function read(named: Buffer[], graphics: Buffer[]) {
  const u = buildDgnV8(named, graphics) as Buffer;
  const doc = await DgnReader.parse(u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer);
  const ents = (doc as unknown as { _entities: CadEntity[] })._entities;
  return { doc, ents };
}
// 試験の見本は 10 UOR = 1 マスター単位、原点 (10, 10)
const xy = (e: CadEntity) => (e as CadPolyline).vertices().map(v => [v.point.x, v.point.y]);

describe('DGN V8 の色の表と線種', () => {
  test('ファイルの色の表を引く', async () => {
    const { ents } = await read([levelObj(64, '壁'), colorTable()], [line(0, 7), line(0, 255)]);
    expect(ents.map(e => e.properties().color.toHex())).toEqual(['#070000', '#010203']);
  });
  test('名前の付いた線種と尺度', async () => {
    const named = [levelObj(64, '壁'), nameEl(-1, 1, 'Continuous'), nameEl(-2, 2, 'HIDDEN'), nameEl(-3, 9, '模様なし'), patEl(2, [[63.5, 1], [31.75, 0]])];
    const { doc, ents } = await read(named, [line(-2, 1), line(-2, 1, scaleAttr(0.25, 1)), line(-2, 1, scaleAttr(0.25, 0x2008)), line(-1, 1), line(-3, 1), line(-4, 1), line(8, 1), line(3, 1)]);
    expect(ents.map(e => e.properties().lineTypeName)).toEqual(['HIDDEN', 'HIDDEN', 'HIDDEN', '', '', '', '', 'DGN_3']);
    expect(ents.slice(0, 3).map(e => e.properties().ltScale)).toEqual([0.1, 0.025, 0.1]);
    expect(doc.lineTypes().HIDDEN).toEqual([63.5, -31.75]);
  });
  test('図面全体の線種の尺度は、名前の付いた線種の尺度に掛ける。0 は 1', async () => {
    const named = [levelObj(64, '壁'), nameEl(-2, 2, 'HIDDEN'), patEl(2, [[63.5, 1], [31.75, 0]])];
    for (const [whole, want] of [[0.3, 0.075], [0, 0.25]]) {
      const u = buildDgnV8(named, [line(-2, 1, scaleAttr(2.5, 1))], { ltScale: whole }) as Buffer;
      const doc = await DgnReader.parse(u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer);
      expect((doc as unknown as { _entities: CadEntity[] })._entities[0]!.properties().ltScale).toBeCloseTo(want!, 9);
    }
  });
  test('模様は線で始まる形にそろえる', () => {
    expect(dgnDashPattern([[1, false], [2, true]])).toEqual([2, -1]);
    expect(dgnDashPattern([[1, true], [2, true], [3, false], [4, true]])).toEqual([7, -3]);
    expect(dgnDashPattern([[1, true]])).toBeNull();
  });
  test('255 を超える色は拡張の色の表 (1 始まり)', async () => {
    const xml = Buffer.from('<ExtendedColors><Entry Color="(1,1,1)"/><Entry Color="(9,8,7)"/></ExtendedColors>', 'utf16le');
    const u = buildDgnV8([levelObj(64, '壁')], [line(0, 256 + 5), line(0, 512 + 5), line(0, 768)], { Nmx: Buffer.concat([Buffer.alloc(16), deflateSync(Buffer.concat([Buffer.alloc(16), deflateSync(xml)]))]) }) as Buffer;
    const doc = await DgnReader.parse(u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer);
    const c = (doc as unknown as { _entities: CadEntity[] })._entities.map(e => e.properties().color);
    expect(c[0].toHex()).toBe('#010101');
    expect(c[1].toHex()).toBe('#090807');
    expect(c[2].toHex()).toBe('#ffffff');   // 表の外は今までどおり番号 7
  });
});

describe('DGN V8 の B スプライン', () => {
  const poles: [number, number][] = [[10, 10], [110, 210], [210, 10]];
  test('節点が無ければ両端を重ねた等間隔 (ベジェ)', async () => {
    const { ents } = await read([], spline(poles, 3));
    expect(ents).toHaveLength(1);
    const p = xy(ents[0]);
    expect(p).toHaveLength(17);
    expect(p[0]).toEqual([0, 0]);
    expect(p[8]).toEqual([10, 10]);
    expect(p[16]).toEqual([20, 0]);
  });
  test('型 26 が全部の節点を持つ形と、内側だけの形は同じ曲線', async () => {
    const four: [number, number][] = [...poles, [310, 210]];
    const a = await read([], spline(four, 3, { knots: [0, 0, 0, 0.25, 1, 1, 1], inner: 1 }));
    const b = await read([], spline(four, 3, { knots: [0.25], inner: 1 }));
    expect(xy(a.ents[0])).toEqual(xy(b.ents[0]));
    expect(xy(a.ents[0])).toHaveLength(33);
  });
  test('有理の曲線は円弧になる', async () => {
    const { ents } = await read([], spline([[110, 10], [110, 110], [10, 110]], 3, { weights: [1, Math.SQRT1_2, 1] }));
    for (const [x, y] of xy(ents[0])) expect(Math.hypot(x, y)).toBeCloseTo(10, 9);
  });
  test('決まりに合わない節点や重みは制御点の折れ線のまま', async () => {
    for (const o of [{ knots: [0, 1], inner: 2 }, { weights: [1, 0, 1] }, { knots: [1, 1, 1, 0, 0, 0] }]) {
      const { ents } = await read([], spline(poles, 3, o));
      expect(ents.map(xy)).toEqual([[[0, 0], [10, 20], [20, 0]]]);
    }
  });
});

describe('DGN V8 の円柱と曲面', () => {
  // 軸が X 向きの円錐: 端の面の軸は四元数の共役で回す。q = (c, 0, -c, 0) の共役は Z を +X に移す
  const cyl = (r1: number, r2: number) => gfx(23, 0xd0, (b: Buffer) => {
    const c = Math.SQRT1_2;
    [c, 0, -c, 0].forEach((v, i) => wf(b, 0x70 + 8 * i, v));
    wf(b, 0x90, 10); wf(b, 0x98, 10); wf(b, 0xa8, r1); wf(b, 0xb0, 110); wf(b, 0xb8, 10); wf(b, 0xc8, r2);
  });
  test('型 23: 2 つの端 (真横から見た円は線分) と側面の 2 本', async () => {
    const c = cyl(20, 10);
    w32(c, 0x28, c.readUInt32LE(0x28) | 0x800);
    const { ents } = await read([levelObj(64, '壁')], [c]);
    const lines = ents.map(e => xy(e).map(p => p.map(v => Math.round(v * 1000) / 1000 + 0)));
    expect(lines).toEqual([[[0, 2], [0, -2]], [[10, 1], [10, -1]], [[0, 2], [10, 1]], [[0, -2], [10, -1]]]);
  });
  test('型 24: 4 辺と表示の本数の線を描き、制御点の折れ線は出さない', async () => {
    const head = gfx(24, 0x8c, (b: Buffer) => { w32(b, 0x68, 2); b[0x6c] = 0; w32(b, 0x70, 2); w32(b, 0x78, 3); b[0x7c] = 0; w32(b, 0x80, 2); w32(b, 0x88, 2); });
    const row = (y: number) => role(gfx(21, 0x70 + 32, (b: Buffer) => { w32(b, 0x68, 2); [0, y, 100, y].forEach((v, i) => wf(b, 0x70 + 8 * i, v)); }));
    const { ents } = await read([levelObj(64, '壁')], [head, row(0), row(100)]);
    const ends = ents.map(e => { const v = xy(e); return [v[0], v[v.length - 1]].map(p => p!.map(a => a + 1)); });
    expect(ends).toEqual([
      [[0, 0], [10, 0]], [[0, 10], [10, 10]],   // v = 0・1 の線 (V の本数 2)
      [[0, 0], [0, 10]], [[5, 0], [5, 10]], [[10, 0], [10, 10]],   // u = 0・0.5・1 の線 (U の本数 3)
    ]);
  });
});
