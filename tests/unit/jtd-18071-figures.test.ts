// 【追加 0.18071】ExpandData の図形 (用紙に直接置く線と字)。入力はこの中で組み立てる
import { expect, test } from 'vitest';
import { jtdExpandFigs } from '../../src/office-core/jtd/wasm';

const be16 = (v: number) => [v >> 8 & 255, v & 255];
const be32 = (v: number) => [v >>> 24 & 255, v >>> 16 & 255, v >>> 8 & 255, v & 255];
const rec = (ty: number, len: number, n: number, body: number[]) => [0, 0, ty & 255, ty >> 8, ...be16(len), ...be16(n), ...body];

test('組の中の折れ線と字を、用紙ごとに本文の左上からの mm で返す', () => {
  const x = -16384, box = [...be32(x), ...be32(x), ...be32(x + 400), ...be32(x + 200)];
  // 折れ線 6006: +8 太さ、+10 色、+14 点の数、+18 から点
  const line = rec(0x6006, 34, 0, [...be16(8), ...be32(0), ...be32(2), ...be32(x), ...be32(x), ...be32(x + 400), ...be32(x + 200)]);
  // 字 6016: 長さは +4 の u32。+8 外形、+52 大きさ、字は 000D で挟む
  const text = new Array(80).fill(0);
  const put = (at: number, v: number[]) => text.splice(at, v.length, ...v);
  put(2, [0x16, 0x60]); put(4, be32(80)); put(8, box); put(52, be16(120));
  put(66, [...be16(13), ...be16(0x3042), ...be16(13), ...be16(13)]);
  const head = 56, ln = head + line.length + text.length;
  const group = [...rec(0x600b, ln, 2, [...be32(0), ...be32(0), ...be32(0), ...box, ...new Array(16).fill(0)].slice(0, 44)), ...be16(head), ...be16(head + line.length), ...line, ...text];
  const index = [0x03, 0x0b, 0, 0, ...be16(1), 0, 0, ...be32(0), ...be16(1), ...be32(0), ...new Array(18).fill(0)];
  const r = jtdExpandFigs(new Uint8Array(group), new Uint8Array(index));
  expect(r).toHaveLength(1);
  const [page, left, top, w, h, svg] = r[0]!;
  expect([page, left, top, w, h]).toEqual([0, -0.5, -0.5, 11, 6]);
  expect(svg).toContain('<path d="M-16384 -16384L-15984 -16184"');
  expect(svg).toContain('&#x3042;</text>');
});
