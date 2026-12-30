// 【追加 0.12901】JWC の文字列の番地の起点と半径 0 の円弧、版 230 の JWS。入力はどれもこの中で組み立てる
import { describe, expect, test } from 'vitest';
import { JwcReader } from '../../src/cad-engine/jww/jwc';
import { CadArc, CadCircle, CadText, ParseWarn } from '../../src/cad-engine/common/model';
import { makeJwc } from './jwc-make';

const ents = (doc: any) => (doc._paperLayouts.length ? doc._paperLayouts[0].entitiesArr : doc.entities()) as any[];
const read = async (u8: Uint8Array) => { ParseWarn.reset(); return await JwcReader.parse(u8.slice().buffer) as any; };

describe('JWC (0.12901)', () => {
  test('4 行目の番地が最初の文字とずれていても、最初の文字の番地から数える', async () => {
    const u8 = makeJwc({ texts: [{ s: [10, 10], e: [20, 10], preset: 1, layer: 0, bytes: [65, 66] }, { s: [10, 30], e: [20, 30], preset: 1, layer: 0, bytes: [67, 68] }] });
    const shifted = u8.slice();
    // 4 行目の始めと終わりの番地を同じだけ後ろにずらす (置き場の長さは変えない)
    const line = String.fromCharCode(...shifted.subarray(600, 799)).replace(/^4000:0000,4000:0006/, '4000:0020,4000:0026');
    for (let i = 0; i < line.length; i++) shifted[600 + i] = line.charCodeAt(i);
    for (const u of [u8, shifted]) expect(ents(await read(u)).filter(e => e instanceof CadText).map(e => e.txt)).toEqual(['AB', 'CD']);
  });
  test('半径 0 の円弧だけを飛ばす', async () => {
    const arc = (r: number) => ({ c: [50, 50] as [number, number], r, fl: 10000, s: 0, e: 0, t: 0 });
    const doc = await read(makeJwc({ arcs: [arc(0), arc(10), arc(0)] }));
    expect(ents(doc).filter(e => e instanceof CadCircle || e instanceof CadArc).length).toBe(1);
    expect(ParseWarn.snapshot().count).toBe(0);
  });
});
