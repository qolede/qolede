// 【追加 0.13011】表示用ライブラリに渡す前の .ppt の手直し (rust/ppt の repair)。中身は作りもの
import { expect, test } from 'vitest';
import { buildCfb } from '../fixtures/msg-make.mjs';
import { pptRepair } from '../../src/app/formats/office/ppt-wasm';

const u16 = (v: number) => [v & 255, v >> 8 & 255];
const u32 = (v: number) => [...u16(v & 0xFFFF), ...u16(v >>> 16)];
const rec = (verInst: number, type: number, body: number[]) => [...u16(verInst), ...u16(type), ...u32(body.length), ...body];
const make = (user: number, form = 0xFFF0) => {
  // form が 0 のときは 1 点 8 バイトの頂点 (広げる必要の無いもの)
  const verts = form ? [...u16(3), ...u16(3), ...u16(form), ...u16(0), ...u16(0), ...u16(100), ...u16(0), ...u16(50), ...u16(80)]
    : [...u16(1), ...u16(1), ...u16(8), ...u32(0), ...u32(0)];
  const segs = [...u16(4), ...u16(4), ...u16(2), ...u16(0x4000), ...u16(0xAD00), ...u16(0x0001), ...u16(0x8000)];
  const fopt = rec(3 | 2 << 4, 0xF00B, [...u16(0xC145), ...u32(form ? 12 : verts.length), ...u16(0xC146), ...u32(segs.length), ...verts, ...segs]);
  const doc = [...rec(0x0F, 0x03E8, rec(0x0F, 0x040C, rec(0x0F, 0xF004, fopt))), ...rec(0, 0x0001, new Array(5000).fill(7))];
  const cu = [...rec(0, 0x0FF6, [...u32(0x14), ...u32(user), ...u32(0)])];
  return buildCfb({ 'PowerPoint Document': Buffer.from(doc), 'Current User': Buffer.from(cu) }) as Buffer;
};
const find = (b: Uint8Array, p: number[]) => Buffer.from(b).indexOf(Buffer.from(p));
const run = async (f: Buffer) => new Uint8Array(await pptRepair(new Uint8Array(f).slice().buffer));

test('扱いだけの命令を頂点 0 個の直線にする。大きさの変わらないときは、その場で書き換える', async () => {
  const f = make(0xE391C05F, 0), g = await run(f);
  expect(g.length).toBe(f.length);
  expect(find(g, [...u16(0x4000), ...u16(0), ...u16(0x0001), ...u16(0x8000)])).toBeGreaterThan(0);
});

test('暗号化された文書と .ppt でないものは触らない', async () => {
  const f = make(0xF3D1C4DF);
  expect(Buffer.from(await run(f)).equals(f)).toBe(true);
  expect(Array.from(await run(Buffer.from('hello')))).toEqual(Array.from(Buffer.from('hello')));
});
