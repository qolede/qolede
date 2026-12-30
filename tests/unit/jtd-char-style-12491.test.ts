// 【追加 0.12491】文字スタイル: 字の書式の id 1 (有効の印つき) が /TextLayoutStyle のスタイルの番号で、その字の大きさ・書体を使う。
import { describe, expect, test } from 'vitest';
import { JtdX } from '../../src/office-core/jtd/jtdx';
import { applyStyles } from '../../src/office-core/jtd/read';

const be16 = (v: number) => [v >> 8 & 255, v & 255];
const be32 = (v: number) => [v >>> 24 & 255, v >>> 16 & 255, v >>> 8 & 255, v & 255];
const utf16 = (s: string) => [...s].flatMap(c => be16(c.charCodeAt(0)));
const section = (name: string, recs: number[][]) => {
  const body = [...be16(name.length + 1), ...utf16(name), 0, 0, ...recs.flatMap(r => [0x50, r[0], ...be16(r.length - 1), ...r.slice(1)])];
  const b = [0x55, 0x55, ...be16(body.length + 4), ...body];
  return [...b, ...new Array(256 - b.length).fill(0)];
};
const stream = (styles: [number, string, number[][]][]) => new Uint8Array([
  ...new Array(20 + 256).fill(0),
  ...styles.flatMap(s => section(s[1], s[2])),
  ...be16(styles.length), ...styles.flatMap(s => [...be16(s[1].length + 1), ...utf16(s[1]), 0, 0, ...be16(s[0])]),
]);
const chars = (s: string) => [...s].map(c => c.charCodeAt(0));
function ssmg(data: number[]) {
  const bs = 256, blocks: number[][] = [];
  for (let o = 0; o < data.length; o += bs) { const b = data.slice(o, o + bs); while (b.length < bs) b.push(0); blocks.push(b); }
  return new Uint8Array([...chars('SsmgV.01'), ...be32(1), ...be32(bs), ...be32(blocks.length), ...blocks.flat(), ...be32(0), ...be32(0), ...be32(data.length), ...be32(blocks.length), ...be32(blocks.length), ...blocks.flatMap((_, i) => be32(i))]);
}
/* 段落スタイル pst の 1 行「あいう」。「い」に書式 attr を付け、「う」から元に戻す */
const text = (pst: number, attr: number[]) => {
  const p = [0, 0, 1, pst, 0xffff, 0], len = p.length + 7;
  const u = [0x1c, 0x10, len, ...p, len, 0, 0x10, 0x1f, ...chars('あいう'), 0x0a];
  const table = [0, ...be32(len + 1), 0xfe, ...attr, 0xff, 0, 0xfe, 1, 2, 0xff, 0xff, 2, 2, 0, 0, 0x14, 4, 0, 0, 0, 0, 0xff, 0, 0, ...be32(1)];
  return ssmg([...chars('TextV.01'), ...be32(u.length), ...u.flatMap(be16), ...table]);
};
const styles = JtdX.styles(stream([
  [1, 'a', [[4, 0, 0, 0x41, ...be32(494), 0x80, 0, 0x30]]],
  [7, 'b', [[4, 0, 0, 0x41, ...be32(317), 0x80, 0, 0x30]]],
]));
const sizes = (pst: number, attr: number[]) => {
  const blocks = JtdX.parseBlocks(text(pst, attr)) ?? [];
  applyStyles(blocks, styles);
  const b = blocks[0];
  return b.type === 'paragraph' ? b.runs.map(r => [r.text, r.style.sizePt]) : [];
};

describe('文字スタイル', () => {
  test('有効の印つきの id 1 の字は、文字スタイルの大きさ。ほかの字は段落スタイルの大きさ', () => {
    expect(sizes(1, [1, 2, 0, 7, 0x14, 4, 0x80, 0, 0, 0])).toEqual([['あ', 14], ['い', 9], ['う', 14]]);
  });
  test('段落スタイルの無い段落でも、文字スタイルの大きさを使う', () => {
    expect(sizes(3, [1, 2, 0, 7, 0x14, 4, 0x80, 0, 0, 0])).toEqual([['あ', undefined], ['い', 9], ['う', undefined]]);
  });
  test('字が自分の大きさを持てば、そちらを使う', () => {
    expect(sizes(1, [1, 2, 0, 7, 2, 2, ...be16(423), 0x14, 4, 0x80, 0, 0, 0])).toEqual([['あ', 14], ['い', 12], ['う', 14]]);
  });
  test('有効の印の無い id 1 は文字スタイルではない', () => {
    expect(sizes(1, [1, 2, 0, 7, 0x14, 4, 0, 0, 0, 0])).toEqual([['あいう', 14]]);
  });
});
