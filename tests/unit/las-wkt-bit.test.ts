// LAS 1.4 の座標系: 見出しの WKT の印 (Global Encoding の bit 4) があれば、GeoKey も残っていても WKT を使う
import { describe, expect, test } from 'vitest';
import { PointRead } from '../../src/app/formats/points/point-read';

(globalThis as unknown as { window: unknown }).window = globalThis;

function las(minor: number, ge: number): File {
  const wkt = 'PROJCS["JGD2011 / Japan Plane Rectangular CS IX"]';
  const geo = [1, 1, 0, 1, 3072, 0, 1, 6668];
  const hs = minor >= 4 ? 375 : 227, vl = 54 * 2 + geo.length * 2 + wkt.length, off = hs + vl;
  const u = new Uint8Array(off + 20), dv = new DataView(u.buffer);
  const str = (at: number, s: string) => { for (let i = 0; i < s.length; i++) u[at + i] = s.charCodeAt(i); };
  str(0, 'LASF'); dv.setUint16(6, ge, true); u[24] = 1; u[25] = minor;
  dv.setUint16(94, hs, true); dv.setUint32(96, off, true); dv.setUint32(100, 2, true); u[104] = 0; dv.setUint16(105, 20, true); dv.setUint32(107, 1, true);
  [0.001, 0.001, 0.001].forEach((v, i) => dv.setFloat64(131 + i * 8, v, true));
  if (minor >= 4) dv.setBigUint64(247, 1n, true);
  let at = hs;
  str(at + 2, 'LASF_Projection'); dv.setUint16(at + 18, 34735, true); dv.setUint16(at + 20, geo.length * 2, true);
  geo.forEach((v, i) => dv.setUint16(at + 54 + i * 2, v, true));
  at += 54 + geo.length * 2;
  str(at + 2, 'LASF_Projection'); dv.setUint16(at + 18, 2112, true); dv.setUint16(at + 20, wkt.length, true); str(at + 54, wkt);
  return new File([u], 'a.las');
}
const cs = async (f: File) => (await PointRead.read(f, { cap: 10 }))!.cs;

describe('LAS の座標系と WKT の印', () => {
  test('LAS 1.4 で印があれば WKT', async () => { expect(await cs(las(4, 0x10))).toContain('PROJCS'); });
  test('印が無ければ GeoKey', async () => { expect(await cs(las(4, 0))).toBe('EPSG:6668'); });
  test('LAS 1.2 では bit 4 を見ない', async () => { expect(await cs(las(2, 0x10))).toBe('EPSG:6668'); });
});
