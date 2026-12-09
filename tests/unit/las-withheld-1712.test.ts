// 【追加 0.1712】LAS の除外の印 (withheld) の点を出さない。印の場所は laspy (BSD-2) の point/dims.py と ASPRS の LAS 1.1〜1.4 の決まり
import { describe, expect, test } from 'vitest';
import { PointRead, lasWithheld } from '../../src/app/formats/points/point-read';

(globalThis as unknown as { window: unknown }).window = globalThis;
const file = (bytes: Uint8Array, name: string) => new File([bytes as BlobPart], name);

/** LAS (見出し 227 バイト、点形式 0 か 6)。withheld の番号の点に印を付ける */
function makeLas(n: number, minor: number, pdrf: 0 | 6, withheld: number[]) {
  const recLen = pdrf === 6 ? 30 : 20, hs = 227;
  const buf = new ArrayBuffer(hs + n * recLen), dv = new DataView(buf);
  'LASF'.split('').forEach((c, i) => dv.setUint8(i, c.charCodeAt(0)));
  dv.setUint8(24, 1); dv.setUint8(25, minor);
  dv.setUint16(94, hs, true); dv.setUint32(96, hs, true);
  dv.setUint8(104, pdrf); dv.setUint16(105, recLen, true); dv.setUint32(107, n, true);
  [0.01, 0.01, 0.01].forEach((v, i) => dv.setFloat64(131 + i * 8, v, true));
  dv.setFloat64(179, n, true); dv.setFloat64(195, n, true); dv.setFloat64(211, 1, true);
  for (let i = 0; i < n; i++) {
    const o = hs + i * recLen;
    dv.setInt32(o, i * 100, true); dv.setInt32(o + 4, i * 100, true); dv.setInt32(o + 8, 50, true);
    const w = withheld.includes(i);
    if (pdrf === 0) dv.setUint8(o + 15, 2 | (w ? 0x80 : 0));
    else { dv.setUint8(o + 15, w ? 0x04 : 0); dv.setUint8(o + 16, 2); }
  }
  return new Uint8Array(buf);
}

describe('除外の印 (withheld)', () => {
  test('印の場所: 点形式 0〜5 は分類のバイトの bit 7、6〜10 は分類の印のバイトの bit 2', () => {
    const dv = new DataView(new ArrayBuffer(30));
    dv.setUint8(15, 0x80); expect(lasWithheld(dv, 0, 1)).toBe(true); expect(lasWithheld(dv, 0, 6)).toBe(false);
    dv.setUint8(15, 0x04); expect(lasWithheld(dv, 0, 1)).toBe(false); expect(lasWithheld(dv, 0, 7)).toBe(true);
  });
  test('LAS 1.2 点形式 0: 印の付いた点を除いて知らせる', async () => {
    const ps = await PointRead.read(file(makeLas(10, 2, 0, [3, 7]), 'a.las'));
    expect(ps!.n).toBe(8);
    expect(ps!.notes.join('')).toContain('除外の印 (withheld) の付いた点 2 点');
  });
  test('LAS 1.4 点形式 6 も', async () => {
    const ps = await PointRead.read(file(makeLas(10, 4, 6, [0]), 'b.las'));
    expect(ps!.n).toBe(9);
  });
  test('LAS 1.0 は分類が 1 バイトまるごとなので、bit 7 を印として見ない', async () => {
    const ps = await PointRead.read(file(makeLas(10, 0, 0, [3]), 'c.las'));
    expect(ps!.n).toBe(10);
    expect(ps!.notes.join('')).not.toContain('withheld');
  });
  test('全部に印があれば理由を出す', async () => {
    await expect(PointRead.read(file(makeLas(3, 2, 0, [0, 1, 2]), 'd.las'))).rejects.toThrow(/すべて除外の印/);
  });
});
