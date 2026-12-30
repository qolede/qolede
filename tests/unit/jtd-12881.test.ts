// @vitest-environment happy-dom
// 【追加 0.12881】一太郎の枚数の直し。入力はこの中で組み立てる
import { describe, expect, test } from 'vitest';
import { JtdX } from '../../src/office-core/jtd/jtdx';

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

// 【追加 0.12881】先頭の印が 03 00 の形の 4006 の字の大きさ (fontAlt)
describe('印の違う形の字の大きさ (0.12881)', () => {
  const base = view(rec(0x100b, 0x80, ...u16(80)), rec(0x100d, 2, ...u16(40)), rec(0x1006, 1, ...u32(370)));
  const region = [...u16(0x4444), ...u16(0), ...name('表'), ...rec(0x4006, 3, 0, 0xe1, ...u32(246), 0x80, 0, 0), ...u16(0xffff)];
  const style = ssmg([[1, [...u16(1), ...name('表'), ...u32(3)]], [2, [...u16(1), ...name('表'), ...u16(5)]], [3, region]]);
  test('字の大きさの候補を読む', () => {
    expect(JtdX.pageStyles(base, style, null).get(5)?.fontAlt).toBe(246);
  });
});
