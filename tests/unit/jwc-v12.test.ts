// 【追加】JWC 仕様書 版12: ペンごとの印刷の線の太さと細線 (7.4)、Windows 版が保つ文字の中点 (6.3)
import { describe, expect, test } from 'vitest';
import { JwcReader } from '../../src/cad-engine/jww/jwc';
import { CadText, ParseWarn } from '../../src/cad-engine/common/model';
import { makeJwc } from './jwc-make';

const ents = (doc: any) => (doc._paperLayouts.length ? doc._paperLayouts[0].entitiesArr : doc.entities()) as any[];
const read = async (u8: Uint8Array) => { ParseWarn.reset(); return await JwcReader.parse(u8.slice().buffer) as any; };
const line = (color: number) => [0, 0, 10, 0, 1, color, 0] as [number, number, number, number, number, number, number];
const pens = async (steps: number[] | null, fine = 0, fields = 32) => {
  const u8 = makeJwc({ lines: [1, 2, 3, 4, 5, 6, 9].map(line) });
  const csv = [7, 0, 0, 0, 0, 3, 2, 1, 1, 1, 0, 3, 2, 1, 0, 0, 5, 10, 0, ...(steps ?? [9, 9, 9, 9, 9, 9]), 5, 5, 259, 0, 0, 518, fine].slice(0, fields).join(',');
  u8.fill(32, 200, 399);
  for (let i = 0; i < csv.length; i++) u8[200 + i] = csv.charCodeAt(i);
  return ents(await read(u8)).map(e => +(e._props.lineWeightMm * 180 / 25.4).toFixed(3));
};

describe('印刷の線の太さ', () => {
  test('欄の段階と細線 (180 dpi のドット数)', async () => {
    expect((await pens([3, 2, 1, 0, 0, 3])).slice(0, 6)).toEqual([7, 5, 3, 1, 1, 7]);
    expect((await pens([3, 2, 1, 0, 0, 3], 1)).slice(0, 6)).toEqual([4, 3, 2, 1, 1, 4]);
  });
  test('欄が 30 未満・どれか 1 つでも 0〜3 でない時は、6 本とも既定の段階。ペン 9 は変えない', async () => {
    expect((await pens([3, 3, 3, 3, 3, 3], 0, 29)).slice(0, 6)).toEqual([1, 1, 1, 3, 5, 7]);
    expect((await pens(null)).slice(0, 6)).toEqual([1, 1, 1, 3, 5, 7]);
    expect((await pens([1, 2, 3, 4, 5, 6])).slice(0, 6)).toEqual([1, 1, 1, 3, 5, 7]);   // Windows 版の書き出し
    expect((await pens([3, 3, 3, 3, 3, 4])).slice(0, 6)).toEqual([1, 1, 1, 3, 5, 7]);
    expect((await pens(null))[6]).toBeCloseTo(0.13 * 180 / 25.4, 2);
  });
});

describe('文字の中点', () => {
  // 文字種 1 は幅・高さ 3 mm・間隔 0。「ABCD」は 2 字分 = 6 mm
  const text = async (len: number) => {
    const u8 = makeJwc({ texts: [{ s: [100, 100], e: [100 + len, 100], preset: 1, layer: 0, bytes: [0x41, 0x42, 0x43, 0x44] }] });
    return ents(await read(u8)).find(e => e instanceof CadText) as any;
  };
  test('終点が表の長さと合わない時は中点を保つ', async () => {
    const k = 420 / 518;   // A3 の座標の 1
    const ok = await text(6 / k), long = await text(12 / k);
    expect(long.pos.x - ok.pos.x).toBeCloseTo(3, 3);
    expect(long.pos.y).toBeCloseTo(ok.pos.y, 6);
  });
});
