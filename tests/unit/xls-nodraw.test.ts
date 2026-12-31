// 図形の記録を読み飛ばされる種類に書き換えた写し (.xls)。入力はこの中で組み立てる
import { describe, expect, it } from 'vitest';
import { readCfb } from '../../src/office-core/common/cfb';
import { withoutXlsDrawings } from '../../src/office-core/excel/nodraw';

const rec = (id: number, p: number[] = []) => [id & 255, id >> 8, p.length & 255, p.length >> 8, ...p];
const bof = (dt: number) => rec(0x0809, [0, 6, dt, 0]);
const eof = rec(0x000a);
const drawing = [...rec(0x00ec, [1]), ...rec(0x003c, [2]), ...rec(0x005d, [3]), ...rec(0x01b6, [4]), ...rec(0x003c, [5])];
const body = [
  ...bof(5), ...rec(0x00eb, [9]), ...rec(0x003c, [9]), ...eof,
  ...bof(0x10), ...drawing, ...rec(0x0203, [7]), ...rec(0x003c, [7]), ...eof,
  ...bof(0x20), ...drawing, ...bof(0x20), ...rec(0x1003, [8]), ...eof, ...eof,
];
/** Workbook の流れ 1 つ (4096 バイト) の入れ物 */
function xls(stream: number[]): ArrayBuffer {
  const SEC = 512, out = new Uint8Array(SEC * 11), v = new DataView(out.buffer);
  out.set([0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1]);
  v.setUint16(26, 3, true); v.setUint16(28, 0xFFFE, true); v.setUint16(30, 9, true); v.setUint16(32, 6, true);
  v.setUint32(44, 1, true); v.setUint32(48, 1, true); v.setUint32(56, 4096, true); v.setUint32(60, 0xFFFFFFFE, true); v.setUint32(68, 0xFFFFFFFE, true);
  out.fill(0xFF, 76, SEC + SEC);
  v.setUint32(76, 0, true);
  v.setUint32(SEC, 0xFFFFFFFD, true); v.setUint32(SEC + 4, 0xFFFFFFFE, true);
  for (let i = 2; i < 10; i++) v.setUint32(SEC + i * 4, i === 9 ? 0xFFFFFFFE : i + 1, true);
  const dir = SEC * 2;
  out.fill(0, dir, dir + SEC);
  const entry = (k: number, name: string, type: number, child: number, start: number, size: number) => {
    const o = dir + k * 128;
    [...name].forEach((c, i) => v.setUint16(o + i * 2, c.charCodeAt(0), true));
    v.setUint16(o + 64, name.length * 2 + 2, true); out[o + 66] = type; out[o + 67] = 1;
    v.setInt32(o + 68, -1, true); v.setInt32(o + 72, -1, true); v.setInt32(o + 76, child, true); v.setUint32(o + 116, start, true); v.setUint32(o + 120, size, true);
  };
  entry(0, 'Root Entry', 5, 1, 0xFFFFFFFE, 0);
  entry(1, 'Workbook', 2, -1, 2, 4096);
  out.set(stream, SEC * 3);
  return out.buffer;
}
const ids = (b: ArrayBuffer) => {
  const s = readCfb(b).stream('Workbook')!, out: number[] = [];
  for (let p = 0; p + 4 <= body.length; p += 4 + (s[p + 2]! | (s[p + 3]! << 8))) out.push(s[p]! | (s[p + 1]! << 8));
  return out;
};
const count = (b: ArrayBuffer) => ids(b).filter((i) => i === 0x0fff).length;

describe('.xls の図形の記録を除いた写し', () => {
  it('グラフシートの中だけ、または全部。元のバイトとほかの記録は変えない', () => {
    const src = xls(body), before = new Uint8Array(src.slice(0));
    const chart = withoutXlsDrawings(src, false)!, all = withoutXlsDrawings(src, true)!;
    expect(count(chart)).toBe(5);
    expect(count(all)).toBe(12);
    expect(ids(all).map((i, k) => (i === 0x0fff ? ids(src)[k] : i))).toEqual(ids(src));
    expect(ids(all)).toContain(0x003c);   // 図形の後ろでない続きの記録は残す
    expect(ids(all)).toContain(0x1003);
    expect(new Uint8Array(src)).toEqual(before);
  });
  it('図形が無ければ null。.xls でなければ null', () => {
    expect(withoutXlsDrawings(xls([...bof(5), ...eof]), true)).toBeNull();
    expect(withoutXlsDrawings(new ArrayBuffer(100), true)).toBeNull();
  });
});
