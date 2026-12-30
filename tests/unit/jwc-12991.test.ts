// 【追加 0.12991】JWC の文字は本来の大きさのまま、始点と終点の中央に置く
import { describe, expect, test } from 'vitest';
import { JwcReader } from '../../src/cad-engine/jww/jwc';
import { CadText } from '../../src/cad-engine/common/model';
import { makeJwc } from './jwc-make';

const read = async (s: [number, number], e: [number, number], bytes: number[], flags = 0) => {
  const u8 = makeJwc({ texts: [{ s, e, preset: 1, layer: 0, bytes, flags }] });
  const doc: any = await JwcReader.parse(u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer);
  return (doc._paperLayouts?.[0]?.entitiesArr || doc._entities).find((x: any) => x instanceof CadText) as CadText;
};

describe('JWC の文字の置き方', () => {
  test('終点の遠近で字の大きさと長さは変わらず、中央がそろう', async () => {
    const bytes = [0x41, 0x42, 0x43, 0x44];
    const near = await read([100, 100], [101, 100], bytes), far = await read([0, 100], [201, 100], bytes);
    expect(near.fitW! * near.wf).toBeCloseTo(far.fitW! * far.wf);
    expect(near.pos.x).toBeCloseTo(far.pos.x);
    expect(near.pos.y).toBeCloseTo(far.pos.y);
    const len = near.fitW! * near.wf;
    expect(len).toBeCloseTo(2 * near.h);   // 半角 4 字 = 全角 2 字 (間隔 0)
  });
  test('縦書きは高さの送りで中央に置く', async () => {
    const a = await read([100, 200], [100, 190], [0x82, 0xa0, 0x82, 0xa2], 0x20), b = await read([100, 250], [100, 140], [0x82, 0xa0, 0x82, 0xa2], 0x20);
    expect(a.isVert).toBe(true);
    expect(a.pos.y).toBeCloseTo(b.pos.y);
  });
});
