// @vitest-environment happy-dom
// 【追加 0.12741】柱を出す条件、下の柱の本文からの距離、ページ番号の欄 (%P)
import { describe, expect, test } from 'vitest';
import { JtdX } from '../../src/office-core/jtd/jtdx';
import type { JtdxPara } from '../../src/office-core/jtd/jtdx';

const u16 = (v: number) => [v >> 8 & 255, v & 255];
const u32 = (v: number) => [v >>> 24 & 255, v >>> 16 & 255, v >>> 8 & 255, v & 255];
const chars = (s: string) => [...s].map(c => c.charCodeAt(0));
// 番号つきのサブの並び (SsmgV.01)
function ssmg(subs: [number, number[]][]) {
  const bs = 64, blocks: number[][] = [], dir: number[] = [];
  for (const [id, data] of subs) {
    const at = blocks.length;
    for (let o = 0; o < data.length; o += bs) { const b = data.slice(o, o + bs); while (b.length < bs) b.push(0); blocks.push(b); }
    const n = blocks.length - at;
    dir.push(...u32(id), ...u32(0), ...u32(data.length), ...u32(n), ...u32(n), ...Array.from({ length: n }, (_, i) => u32(at + i)).flat());
  }
  return new Uint8Array([...chars('SsmgV.01'), ...u32(subs.length), ...u32(bs), ...u32(blocks.length), ...blocks.flat(), ...dir]);
}
const text = (s: string) => { const u = [...chars(s), 0x0a]; return [...chars('TextV.01'), ...u32(u.length), ...u.flatMap(u16)]; };
const rec = (tag: number, ...p: number[]) => [...u16(tag), ...u16(p.length), ...p];
const view = (...r: number[][]) => { const b = r.flat(); return new Uint8Array([0, 1, 0, 2, 0x10, 0, ...u32(b.length), ...b]); };
const name = (s: string) => [...u16(s.length + 1), ...chars(s).flatMap(u16), 0, 0];

const font = rec(0x1006, 1, ...u32(370));
const places = (...r: number[][]) => (JtdX.pageSetup(view(font, ...r))?.headers ?? []).map(h => h.place);

describe('柱を出す条件', () => {
  test('主の柱は出し方が 0 でなければ出し、反対のページ用は 3 のとき出す', () => {
    expect(places(rec(0x3206, 3, 0, 1, 2), rec(0x3306, 3, 0, 1, 3))).toEqual([2, 3]);
    expect(places(rec(0x3206, 3, 0, 1, 0), rec(0x3306, 3, 0, 1, 1))).toEqual([]);
  });
  test('同じ場所の記録は、後のものを使う', () => {
    expect(places(rec(0x3606, 3, 0, 1, 1), rec(0x3606, 3, 0, 1, 0))).toEqual([]);
  });
  test('紙の端からの距離が 0 の下の柱は、本文の下端からの距離を持つ', () => {
    expect(JtdX.pageSetup(view(font, rec(0x3606, 3, 0, 0x19, 1, 0, 0, ...u16(500))))?.headers[0]).toMatchObject({ distMm: 0, belowMm: 5 });
  });
});

describe('柱の欄', () => {
  test('%P の欄は、前の結果の字をページ番号の印に替える', () => {
    const open = (a: number, b: number) => [0x1c, 1, 7, 0, a, b, 0x1d];
    const close = [0x1e, 5, 0, 1, 0x1f];
    const u = [...open(0, 1), ...chars('48'), ...close, ...open(1, 0), ...chars('%P'), ...close, 0x0a];
    const data = [...chars('TextV.01'), ...u32(u.length), ...u.flatMap(u16)];
    const style = ssmg([[1, [...u16(1), ...name('横'), ...u32(3)]], [2, [...u16(1), ...name('横'), ...u16(5)]], [3, [...u16(0x4444), ...u16(0), ...name('横'), ...rec(0x3206, 3, 0, 1, 1), ...u16(0xffff)]]]);
    const hd = [...JtdX.pageStyles(view(font), style, ssmg([[28, data]])).values()].flatMap(s => s.headers);
    const texts = hd.flatMap(h => (h.blocks ?? []).filter((b): b is JtdxPara => b.type === 'paragraph').flatMap(p => p.runs.map(r => r.text)));
    expect(texts.join('')).toBe('\uFDD0');
  });
});
