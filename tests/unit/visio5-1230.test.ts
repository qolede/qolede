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

const field = (unit: number, v: number) => [0, 0, 0, unit, ...num(v).slice(1), 0, 0, 0, 0, 2, 2, 0x62, ...u16(1)];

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
    // 差し込みの項目 2 つ (単位の番号 49 と 73)
    ...rec(0x0e, 0, 2, [0, 0, 0, 0, 0, 0, 0, 0, 0x1e, 0, 0, 0, 0x20, 0x1e, 0, 0, 0, 0]),
    ...rec(0x66, 0, 2, list([[0xa1, field(49, 1 / 6)], [0xa1, field(73, 1.5)]])),
    // レイヤ 1 つ (非表示)
    // 文字の書式 (斜体と小型英大字、すべて大文字、上付き、字幅 90%) と塗りの影
    ...rec(0x69, 0, 2, list([[0x94, [...u16(2), ...u16(0), 0, 2 | 8, 1, 1, ...u16(9000), 0, 0, ...new Uint8Array(Float64Array.of(0.25).buffer)]]])),
    ...rec(0x86, 0, 2, [0, 1, 1, 0, 0, 1]),
    ...rec(0x46, 0, 1, []),
    ...rec(0x6f, 0, 2, list([[0xa8, [0, 0, 0, 0, 255, 0, 0, 1]]])),
  ]);
  const index = add([...u16(1), ...u16(1), ...u16(0)]);   // 名前の番号 1 を、ページの番号 0 に
  const pages = add(pointers(0x0a, [ptr(0x15, 0xd1, page), ptr(0xc9, 0x40, index)]));
  const names = add(list([[0x33, [0, 0, 65, 0]], [0x33, [0, 0, 80, 49, 0]]]));
  // ステンシルの、指しの流れに置かれた図形 (ひとかたまりが図形の記録、下の指しが 0x68)
  const sheet = add(list([[0x9b, [...num(1), ...num(1), ...num(6), ...num(1), ...num(0), ...num(0), ...num(0), 0, 0]]]));
  // 図形の記録は 30 バイトまでで、0x1E の位置から指しの個数
  const shapeBody = [0, 0, ...u16(0), 0, 0, ...u16(0xFFFF), ...u16(0xFFFF), ...u16(0xFFFF), ...u16(0xFFFF), ...u16(0xFFFF), ...new Array(14).fill(0)];
  const shape = add([...shapeBody, ...u16(1), ...ptr(0x68, 0x40, sheet)]);
  const stencil = add(pointers(0x36, [ptr(0x48, 0x50, shape)]));
  const stencils = add(pointers(0x1e, [ptr(0x1e, 0x50, stencil)]));
  const root = add(pointers(0x82, [ptr(0x27, 0x50, pages), ptr(0x32, 0x40, names), ptr(0x1d, 0x50, stencils)]));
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
  test('ページ名・レイヤ・単位の番号 49 と 73', () => {
    const r = readVsd(file()), p = r.doc.pages[0];
    expect(p.name).toBe('P1');
    expect(p.sections.get('Layer:')!.rows.get('0')!.cells.get('Visible')).toBe('0');
    expect(p.shapes[0].fields).toEqual(['1p0', '1 1/2 in']);
  });
  test('文字の飾りと影', () => {
    const s = readVsd(file()).doc.pages[0].shapes[0], c = s.sections.get('Character:')!.rows.get('0')!.cells;
    expect(['Style', 'Case', 'Pos', 'FontScale', 'Size'].map(k => c.get(k))).toEqual(['10', '1', '1', '0.9', '0.25']);
    expect(s.cells.get('ShdwPattern')).toBe('1');
    expect(s.cells.get('ShdwForegnd')).toBeDefined();
  });
  test('指しの流れに置かれた図形', () => {
    const m = [...readVsd(file()).doc.masters.values()][0];
    expect(m.shapes[0].cells.get('Width')).toBe('6');
  });
  test('途中で切れた中身でも落ちない', () => {
    const b = file();
    for (let n = 0x40; n < b.length; n += 7) {
      try { readVsd(b.slice(0, n)); } catch (e) { expect(e).toBeInstanceOf(Error); }
    }
  });
});
