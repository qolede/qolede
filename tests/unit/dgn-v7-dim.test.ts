// DGN V7 の寸法 (型 33、2D)。見本は試験の中で組む
import { describe, expect, test } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { DgnV7Reader } from '../../src/cad-engine/dgn/v7';
import { CadText, type CadEntity } from '../../src/cad-engine/common/model';

const fixture = new Uint8Array(fs.readFileSync(path.resolve(__dirname, '../fixtures/dgn/v7-2d.dgn')));
/** 頭の記録 (型 9) だけを残して、寸法の記録を 1 つ足す */
function file(dim: Uint8Array) {
  const head = fixture.subarray(0, 4 + 2 * (fixture[2]! | (fixture[3]! << 8)));
  return new Uint8Array([...head, ...dim, 0xff, 0xff]);
}
interface Dim { kind?: number; pts: [number, number, number, number][]; dirs?: number[]; strings?: string[] }
function dim({ kind = 1, pts, dirs = [1, 0, 0, 1], strings = [] }: Dim) {
  const text = strings.flatMap(s => [...new TextEncoder().encode(s), 0]);
  if (text.length % 2) text.push(0xB8);   // 詰め物は塊全体の後ろにだけ
  // 文字列の数だけ、2 つ目の点に旗 (0x0800・0x0100) を付ける
  const b = new Uint8Array(136 + 20 * pts.length + text.length), v = new DataView(b.buffer);
  b[0] = 1; b[1] = 33; v.setUint16(2, (b.length - 4) / 2, true); v.setUint16(30, (b.length - 32) / 2, true);
  b.set([0x80, 0x40, 0, 0, 0, 0, 0, 0], 36);   // VAX D の 1
  b[47] = kind; b[49] = pts.length; v.setInt32(60, 1000, true);
  [200, 300, 100, 0, 0, 400, 100].forEach((x, i) => v.setInt32(72 + 4 * i, x, true));
  dirs.forEach((d, i) => v.setInt32(120 + 4 * i, Math.round(d * 2147483647), true));
  pts.forEach(([x, y, value, flag], k) => { const q = 136 + 20 * k; v.setInt32(q, x, true); v.setInt32(q + 4, y, true); v.setInt32(q + 12, value, true); v.setUint16(q + 18, flag, true); });
  if (strings.length) v.setUint16(136 + 20 + 18, v.getUint16(136 + 20 + 18, true) | (strings.length > 1 ? 0x0900 : 0x0800), true);
  b.set(text, 136 + 20 * pts.length);
  return b;
}
const read = (d: Uint8Array) => { const u = file(d); return (DgnV7Reader.parse(u.buffer as ArrayBuffer) as unknown as { _entities: CadEntity[] })._entities; };
const kinds = (e: CadEntity[]) => e.map(x => x.constructor.name).sort();
const texts = (e: CadEntity[]) => e.filter((x): x is CadText => x instanceof CadText).map(x => x.txt);

describe('DGN V7 の寸法', () => {
  const pts: [number, number, number, number][] = [[0, 0, 2000, 0], [10000, 0, 0, 0]];
  test('補助線 2・寸法線 1・矢じり 2・測った長さ', () => {
    const e = read(dim({ pts }));
    expect(kinds(e)).toEqual(['CadHatch', 'CadHatch', 'CadLine', 'CadLine', 'CadLine', 'CadText']);
    expect(Number(texts(e)[0])).toBeGreaterThan(0);
  });
  test('文字列があればそれを書き、* は測った長さにする', () => {
    const t = texts(read(dim({ pts, strings: ['L=*'] })))[0]!;
    expect(t).toMatch(/^L=\d/);
  });
  test('座標でない点のある寸法と、ほかの種類は描かない', () => {
    expect(read(dim({ pts: [pts[0]!, [3, 0, 0, 1]] }))).toEqual([]);
    expect(read(dim({ kind: 7, pts }))).toEqual([]);
  });
  test('引出線つきの注記は折れ線と矢じり', () => {
    expect(kinds(read(dim({ kind: 53, pts })))).toEqual(['CadHatch', 'CadPolyline']);
  });
});

describe('DGN V7 の寸法の文字', () => {
  test('詰め物と NUL の無い末尾は文字にしない。旗の数と合わない文字列は使わない', () => {
    const d = dim({ pts: [[0, 0, 2000, 0], [10000, 0, 0, 0]], strings: ['A'] });   // 'A' + NUL
    const u = new Uint8Array(d.length + 2); u.set(d); u[d.length] = 0x41; u[d.length + 1] = 0x42;
    const v = new DataView(u.buffer); v.setUint16(2, (u.length - 4) / 2, true); v.setUint16(30, (u.length - 32) / 2, true);
    expect(texts(read(u))).toEqual(['A']);
    const e = dim({ pts: [[0, 0, 2000, 0], [10000, 0, 0, 0]], strings: ['A'] });
    new DataView(e.buffer).setUint16(136 + 20 + 18, 0, true);
    expect(texts(read(e))[0]).toMatch(/^\d/);
  });
  test('奇数の長さの文字列が 2 つ続いても、2 つ目の頭は欠けない', () => {
    expect(texts(read(dim({ pts: [[0, 0, 2000, 0], [10000, 0, 0, 0]], strings: ['6"', '6"'] })))).toEqual(['6"', '6"']);
  });
  test('文字列は旗の付いた点の手前の区間に書く', () => {
    const d = dim({ pts: [[0, 0, 2000, 0], [10000, 0, 0, 0], [16000, 0, 0, 0x0800]] });
    const tail = [0x42, 0x42, 0, 0xB8];
    const u = new Uint8Array(d.length + tail.length); u.set(d); u.set(tail, d.length);
    const v = new DataView(u.buffer); v.setUint16(2, (u.length - 4) / 2, true); v.setUint16(30, (u.length - 32) / 2, true);
    const t = texts(read(u));
    expect(t).toHaveLength(2);
    expect(t[1]).toBe('BB');
  });
  test('戻る区間の文字は、その区間の側に置く', () => {
    const e = read(dim({ pts: [[0, 0, 2000, 0], [10000, 0, 0, 0], [6000, 0, 500, 0]] }));
    const x = e.filter((t): t is CadText => t instanceof CadText).map(t => t.pos.x);
    const base = read(dim({ pts: [[0, 0, 2000, 0], [10000, 0, 0, 0]] })).filter((t): t is CadText => t instanceof CadText)[0]!.pos.x;
    expect(x).toHaveLength(2);
    expect(x[1]!).toBeLessThan(base * 2);   // 2 つ目の区間は 10000 → 6000 (中央の 2 倍より手前)
  });
});
