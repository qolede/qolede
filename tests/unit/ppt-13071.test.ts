// 【追加 0.13071】.ppt の手直しで記録の大きさが変わるもの (rust/ppt の repair)。中身は作りもの
import { expect, test } from 'vitest';
import { buildCfb } from '../fixtures/msg-make.mjs';
import { pptRepair } from '../../src/app/formats/office/ppt-wasm';
import { readCfb } from '../../src/office-core/common/cfb';

const u16 = (v: number) => [v & 255, v >> 8 & 255];
const u32 = (v: number) => [...u16(v & 0xFFFF), ...u16(v >>> 16)];
const rec = (verInst: number, type: number, body: number[]) => [...u16(verInst), ...u16(type), ...u32(body.length), ...body];
type P = [id: number, val: number, data?: number[]];
const fopt = (ps: P[]) => rec(3 | ps.length << 4, 0xF00B, [...ps.flatMap(([id, v, d]) => [...u16(d ? id | 0x8000 : id), ...u32(v)]), ...ps.flatMap(p => p[2] ?? [])]);
const shape = (kind: number, ps: P[]) => rec(0x0F, 0xF004, [...rec(2 | kind << 4, 0xF00A, [...u32(1025), ...u32(0x0A00)]), ...fopt(ps)]);
const verts = [...u16(3), ...u16(3), ...u16(0xFFF0), ...u16(0), ...u16(0), ...u16(100), ...u16(0), ...u16(50), ...u16(80)];
const segs = [...u16(3), ...u16(3), ...u16(2), ...u16(0x4000), ...u16(0x0002), ...u16(0x8000)];
const blob = [1, 2, 3, 4, 5, 6, 7];

function make(shapes: number[]) {
  const first = rec(0x0F, 0x03E8, rec(0, 0x03E9, new Array(5000).fill(0)));
  const slide = rec(0x0F, 0x03EE, rec(0x0F, 0x040C, rec(0x0F, 0xF002, shapes)));
  const atSlide = first.length, atDir = atSlide + slide.length;
  const dir = rec(0, 0x1772, [...u32(2 << 20 | 1), ...u32(0), ...u32(atSlide)]);
  const atEdit = atDir + dir.length;
  const edit = rec(0, 0x0FF5, [...u32(0), ...u16(0), 0, 3, ...u32(0), ...u32(atDir), ...u32(1), ...u32(2), ...u16(0), ...u16(0)]);
  const cu = rec(0, 0x0FF6, [...u32(0x14), ...u32(0xE391C05F), ...u32(atEdit)]);
  return buildCfb({ 'PowerPoint Document': Buffer.from([...first, ...slide, ...dir, ...edit]), 'Current User': Buffer.from(cu) }) as Buffer;
}
async function run(f: Buffer, rescue: boolean) {
  const c = readCfb((await pptRepair(new Uint8Array(f).slice().buffer, rescue)));
  const d = c.stream('PowerPoint Document')!, u = c.stream('Current User')!;
  const at = (b: Uint8Array, p: number) => new DataView(b.buffer, b.byteOffset).getUint32(p, true);
  // 記録の位置を指す値をたどる
  const edit = at(u, 16), dir = at(d, edit + 8 + 12);
  return { d, types: [edit, dir, at(d, dir + 16)].map(p => at(d, p) >>> 16), has: (p: number[]) => Buffer.from(d).indexOf(Buffer.from(p)) >= 0 };
}
const wide = [...u16(3), ...u16(3), ...u16(8), ...u32(0), ...u32(0), ...u32(100), ...u32(0), ...u32(50), ...u32(80)];

test('1 点 4 バイトの頂点を 8 バイトに広げ、閉じる命令を足して、記録の位置を書き直す', async () => {
  const r = await run(make(shape(0, [[0x145, 12, verts], [0x146, segs.length, segs]])), false);
  expect(r.has(wide)).toBe(true);
  expect(r.has([...u16(4), ...u16(4), ...u16(2), ...u16(0x4000), ...u16(0x0002), ...u16(0x6001), ...u16(0x8000)])).toBe(true);
  expect(r.types).toEqual([0x0FF5, 0x1772, 0x03EE]);
});

test('式の表は、要素が 0 個なら広げ、中身があれば触らない', async () => {
  const table = (n: number) => [...u16(n), ...u16(n), ...u16(8), ...new Array(n * 8).fill(0)];
  const g = (n: number) => shape(0, [[0x145, 12, verts], [0x146, segs.length, segs], [0x156, table(n).length, table(n)]]);
  expect((await run(make(g(0)), false)).has(wide)).toBe(true);
  expect((await run(make(g(1)), false)).has(wide)).toBe(false);
});

test('塗りのある形に閉じる命令を足す。元から 8 バイトの形は、枠線に余計な線が出ないときだけ', async () => {
  const pts = (end: number) => [...u16(3), ...u16(3), ...u16(8), ...u32(0), ...u32(0), ...u32(100), ...u32(0), ...u32(end), ...u32(end)];
  const closed = [...u16(4), ...u16(4), ...u16(2), ...u16(0x4000), ...u16(0x0002), ...u16(0x6001), ...u16(0x8000)];
  const go = async (v: number[], ps: P[] = []) => (await run(make(shape(0, [[0x145, v.length, v], [0x146, segs.length, segs], ...ps])), false)).has(closed);
  expect(await go(pts(0))).toBe(true);
  expect(await go(pts(50))).toBe(false);
  expect(await go(pts(50), [[0x1FF, 0x00080000]])).toBe(true);
  expect(await go(pts(0), [[0x1BF, 0x00100000]])).toBe(false);
  // 4 バイトの形は、始点と終点が同じでも塗りがあれば足す
  expect(await go([...u16(3), ...u16(3), ...u16(0xFFF0), ...u16(0), ...u16(0), ...u16(100), ...u16(0), ...u16(0), ...u16(0)])).toBe(true);
});

test('断られた後の渡し直し: metroBlob を外し、折れ線のコネクタと 4 バイトの自由な形のある用紙はコネクタを自由な形にする', async () => {
  const shapes = [...shape(33, [[0x147, 5400]]), ...shape(0, [[0x145, 12, verts], [0x146, segs.length, segs], [0x3A9, blob.length, blob]])];
  const r = await run(make(shapes), true);
  expect(r.has(blob)).toBe(false);
  expect(r.has([...u16(33 << 4 | 2), ...u16(0xF00A)])).toBe(false);
  expect(r.has([...u16(0x85), ...u32(2)])).toBe(true);
  expect(r.has([...u16(0x147), ...u32(5400)])).toBe(false);
  expect(r.types).toEqual([0x0FF5, 0x1772, 0x03EE]);
});

test('矢印の調整値は、渡し直しのときだけ外す', async () => {
  const f = make(shape(13, [[0x147, 100], [0x148, 200]]));
  expect((await run(f, false)).has([...u16(0x148), ...u32(200)])).toBe(true);
  const r = await run(f, true);
  expect([r.has([...u16(0x147), ...u32(100)]), r.has([...u16(0x148), ...u32(200)])]).toEqual([true, false]);
});
