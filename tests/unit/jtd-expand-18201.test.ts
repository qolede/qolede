import { expect, test } from 'vitest';
import { jtdExpandFigures } from '../../src/office-core/jtd/wasm';

const be = (v: number, n: number) => Array.from({ length: n }, (_, i) => (v >>> 8 * (n - 1 - i)) & 255);
// 折れ線の記録 (6006)。点は (x, y) の並び
const line = (pts: number[]) => {
  const len = 18 + 4 * pts.length;
  return [0xFF, 0, 0x06, 0x60, ...be(len, 2), ...be(0, 2), ...be(8, 2), 0, 0, 0, 0, ...be(pts.length / 2, 4), ...pts.flatMap(v => be(v, 4))];
};
// 用紙の索引: 0 番目は空、1 番目が 1 枚目の用紙
const index = (offsets: number[]) => [0x03, 0x0B, 0, 0, ...be(2, 2), 0, 0, ...be(0, 4), ...be(0, 2), ...be(0, 4), ...be(offsets.length, 2),
  ...offsets.flatMap(o => [...be(o, 4), 0x60, 0x06, ...new Array(16).fill(0)])];

test('ExpandData の線を用紙ごとに描き、main_data と同じ線は除く', () => {
  const a = line([-16384, -16384, -16000, -16384]), b = line([-16384, -16000, -16000, -16000]);
  const vec = new Uint8Array([...a, ...b]), ix = new Uint8Array(index([0, a.length]));
  const all = jtdExpandFigures(vec, ix, null);
  expect(all).toHaveLength(1);
  expect(all[0][0]).toBe(0);
  expect(all[0][1].match(/<path /g)).toHaveLength(2);
  const rest = jtdExpandFigures(vec, ix, new Uint8Array(a));
  expect(rest[0][1].match(/<path /g)).toHaveLength(1);
  expect(rest[0][1]).toContain('M-16384 -16000');
});

test('索引の印が違えば何も描かない', () => {
  expect(jtdExpandFigures(new Uint8Array(line([0, 0, 1, 1])), new Uint8Array(20), null)).toEqual([]);
});
