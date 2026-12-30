// Visio 5 の .vsd の試験。中身は架空の最小の物 (圧縮しない流れ)。
import { describe, expect, test } from 'vitest';
import { readVsd } from '../../src/office-core/visio/vsd';

const u16 = (n: number) => [n & 0xFF, (n >> 8) & 0xFF];
const u32 = (n: number) => [...u16(n & 0xFFFF), ...u16(n >>> 16)];
const num = (v: number) => [1, ...new Uint8Array(Float64Array.of(v).buffer)];
/* 記録: 頭 12 バイトと中身 */
const rec = (type: number, id: number, level: number, body: number[]) => [...u16(type), ...u16(id), level, 0, 0, 0, ...u32(body.length), ...body];
/* まとめの記録の中身: 中の記録 (4 の倍数に置く) と末尾の表 */
function list(items: [number, number[]][]) {
  const data: number[] = [], table: number[] = [];
  for (const [type, body] of items) { while (data.length % 4) data.push(0); table.unshift(...u16(type), ...u16(data.length)); data.push(...body); }
  return [...data, ...table, ...u16(items.length), ...u16(data.length)];
}

function file() {
  const out: number[] = new Array(0x40).fill(0);
  out[0x1a] = 5;
  const add = (b: number[]) => { const at = out.length; out.push(...b); return [at, b.length]; };
  const ptr = (type: number, format: number, [at, n]: number[]) => [...u16(type), ...u16(format), 0, 0, 0, 0, ...u32(at), ...u32(n)];
  const pointers = (countAt: number, ps: number[][]) => [...new Array(countAt).fill(0), ...u16(ps.length), ...ps.flat()];
  const page = add([
    ...rec(0x15, 0, 0, u16(0xFFFF)),
    ...rec(0x48, 1, 1, [0, 0, ...u16(0xFFFF), 0, 0, ...u16(0xFFFF), ...u16(0xFFFF), ...u16(0xFFFF), ...u16(0xFFFF), ...u16(0xFFFF)]),
    ...rec(0x9b, 0, 2, [...num(2), ...num(3), ...num(4), ...num(1), ...num(2), ...num(0.5), ...num(0), 0, 0]),
    ...rec(0x6c, 0, 2, list([[0x8a, [...num(0), ...num(0)]], [0x8b, [...num(4), ...num(1)]]])),
  ]);
  const pages = add(pointers(0x0a, [ptr(0x15, 0xd1, page)]));
  const root = add(pointers(0x82, [ptr(0x27, 0x50, pages)]));
  out.splice(0x24, 16, ...ptr(0x14, 0x50, root));
  return new Uint8Array(out);
}

describe('Visio 5 の図面', () => {
  test('ページと図形・置き方・形の行', () => {
    const r = readVsd(file());
    expect(r.version).toBe(5);
    const s = r.doc.pages[0].shapes[0];
    expect(s.cells.get('PinX')).toBe('2');
    expect(s.cells.get('Width')).toBe('4');
    const rows = [...s.sections.get('Geometry:0')!.rows.values()];
    expect(rows.map(x => [x.t, x.cells.get('X'), x.cells.get('Y')])).toEqual([['MoveTo', '0', '0'], ['LineTo', '4', '1']]);
  });
  test('途中で切れた中身でも落ちない', () => {
    const b = file();
    for (let n = 0x40; n < b.length; n += 7) {
      try { readVsd(b.slice(0, n)); } catch (e) { expect(e).toBeInstanceOf(Error); }
    }
  });
});
