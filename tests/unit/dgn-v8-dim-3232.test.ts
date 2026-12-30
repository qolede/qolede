// 【追加 0.3232】DGN V8 の寸法 (型 33): 長さの寸法と引出線つきの注記を描く。見本は tests/fixtures/dgn-v8-make.mjs の部品で組む
//   (原点 uor 10,10、10 uor = 1 マスター)。実物 (作者の手元の V8 の 7 個) との照合は docs/changes/2682.md
import { describe, expect, test } from 'vitest';
import { DgnReader } from '../../src/cad-engine/dgn/v8';
import { ParseWarn } from '../../src/cad-engine/common/model';
// @ts-ignore 試験用の見本を作る道具 (.mjs)
import { buildDgnV8, gfx, levelObj, obj } from '../fixtures/dgn-v8-make.mjs';

const w32 = (b: Buffer, o: number, v: number) => b.writeUInt32LE(v >>> 0, o);
const wf = (b: Buffer, o: number, v: number) => b.writeDoubleLE(v, o);

type Dim = { kind?: number; pts: [number, number, number, number][]; rot: [number, number, number, number]; tail?: Buffer; upper?: string };
// 寸法の要素。pts は [x, y, 値, 値 2] (uor)
function dim(o: Dim) {
  const n = o.pts.length, tail = o.tail ?? Buffer.alloc(0);
  let size = 0x130 + n * 0x30 + tail.length;
  if (size % 2) size++;
  const fill = (b: Buffer) => {
    w32(b, 0x0c, 64); w32(b, 0x30, 0xffffffff); w32(b, 0x34, 0xffffffff);
    b[0x85] = o.kind ?? 1; b[0x87] = n;
    wf(b, 0x98, 10); wf(b, 0xc0, 2); wf(b, 0xc8, 3); wf(b, 0xd8, 5); wf(b, 0xe8, 10); wf(b, 0xf0, 4);
    o.rot.forEach((v, i) => wf(b, 0x110 + i * 8, v));
    o.pts.forEach(([x, y, v, v2], k) => { const q = 0x130 + k * 0x30; wf(b, q, x); wf(b, q + 8, y); wf(b, q + 0x18, v); wf(b, q + 0x20, v2); });
    tail.copy(b, 0x130 + n * 0x30);
  };
  let attr: Buffer | undefined;
  if (o.upper != null) {   // 文字の切れ端 (属性 0x56de、種類 5、+70 から NUL まで)
    const s = Buffer.from(o.upper + ' \0', 'latin1');
    let len = 70 + s.length; if (len % 2) len++;
    attr = Buffer.alloc(len); attr[0] = len / 2 - 1; attr[1] = 0x10; attr.writeUInt16LE(0x56de, 2); w32(attr, 4, 5); s.copy(attr, 70);
  }
  return obj(33, size, fill, attr);
}
const parse = async (graphics: Buffer[]) => {
  const u = buildDgnV8([levelObj(64, '寸法')], graphics) as Buffer;
  ParseWarn.reset();
  return DgnReader.parse(u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer);
};
const kinds = (doc: any) => doc.entities().map((e: any) => e.constructor.name);
const texts = (doc: any) => doc.entities().filter((e: any) => e.constructor.name === 'CadText');
const near = (a: number, b: number) => expect(a).toBeCloseTo(b, 6);

describe('DGN V8 の寸法 (0.3232)', () => {
  test('四元数の向きの長さの寸法: 補助線・寸法線・矢印 2 つ・測った長さ', async () => {
    // (0,0)〜(10,0) を、2 上の寸法線で測る。文字の中心は寸法線上の x = 5
    const doc = await parse([dim({ pts: [[10, 10, 20, 0], [110, 10, 50, 0]], rot: [1, 0, 0, 0] })]);
    const k = kinds(doc);
    expect(k.filter((c: string) => c === 'CadLine').length).toBe(3);   // 補助線 2 + 寸法線 1
    expect(k.filter((c: string) => c === 'CadHatch').length).toBe(2);  // 矢印
    const [t] = texts(doc);
    expect(t.txt).toBe('10');
    near(t.pos.x, 5); near(t.pos.y, 2 + 0.5 + 0.5);   // 寸法線の上 (すき間 0.5 + 高さの半分 0.5)
    near(t.h, 1); near(t.rot, 0);
    expect(ParseWarn.samples.some(s => /寸法の要素/.test(s))).toBe(false);
  });
  test('2 行 2 列の回転で逆向きのものは、点の並びの向きにそろえる', async () => {
    const doc = await parse([dim({ pts: [[10, 10, 20, 0], [110, 10, 50, 0]], rot: [-1, 0, 0, 1] })]);
    const [t] = texts(doc);
    near(t.pos.x, 5); near(t.pos.y, 3);
  });
  test('縦の寸法 (90 度) の文字は下から上へ読む', async () => {
    // 四元数 (z 軸まわり 90 度)。寸法線は x = 2、文字は読める向きの上 (-x の側) に置く
    const c = Math.SQRT1_2;
    const doc = await parse([dim({ pts: [[10, 10, 20, 0], [10, 110, 50, 0]], rot: [c, 0, 0, c] })]);
    const [t] = texts(doc);
    near(t.rot, 90);
    near(t.pos.y, 5); near(t.pos.x, 2 - 1);
  });
  test('上の文字は属性の切れ端、下の文字は本体の末尾', async () => {
    const tail = Buffer.concat([Buffer.from([0xff, 0xfe, 1, 0]), Buffer.from('MIN.\0', 'latin1')]);
    const doc = await parse([dim({ pts: [[10, 10, 20, 0], [110, 10, 50, 0]], rot: [1, 0, 0, 0], upper: '3\'-6"', tail })]);
    const ts = texts(doc);
    expect(ts.map((t: any) => t.txt)).toEqual(['3\'-6"', 'MIN.']);
    near(ts[0].pos.y, 3); near(ts[1].pos.y, 1);   // 寸法線 (y = 2) の上と下
  });
  test('引出線つきの注記は点を結んで 1 つ目の点に矢印', async () => {
    const doc = await parse([dim({ kind: 0x35, pts: [[10, 10, 0, 0], [60, 60, 0, 0], [110, 60, 0, 0]], rot: [1, 0, 0, 0] })]);
    const k = kinds(doc);
    expect(k).toContain('CadHatch');
    expect(k.some((c: string) => c === 'CadPolyline' || c === 'CadLine')).toBe(true);
  });
  test('知らない種類・向きの壊れたものは描かずに数える', async () => {
    await parse([gfx(3, 0x88, (b: Buffer) => { wf(b, 0x68, 0); wf(b, 0x70, 0); wf(b, 0x78, 100); wf(b, 0x80, 0); }), dim({ kind: 7, pts: [[10, 10, 20, 0], [110, 10, 50, 0]], rot: [1, 0, 0, 0] }), dim({ pts: [[10, 10, 20, 0], [110, 10, 50, 0]], rot: [3, 0, 0, 0] })]);
    expect(ParseWarn.samples.some(s => /寸法の要素 2 件/.test(s))).toBe(true);
  });
});
