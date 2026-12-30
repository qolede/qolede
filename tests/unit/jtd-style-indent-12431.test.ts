// 【追加 0.12431】段落スタイル (/TextLayoutStyle) の字下げ (種類 9 の記録) と、段階つきの段落 (行の書式の 0x50) の読み。
import { describe, expect, test } from 'vitest';
import { JtdX } from '../../src/office-core/jtd/jtdx';
import { applyStyles } from '../../src/office-core/jtd/read';

const be16 = (v: number) => [v >> 8 & 255, v & 255];
const be32 = (v: number) => [v >>> 24 & 255, v >>> 16 & 255, v >>> 8 & 255, v & 255];
const utf16 = (s: string) => [...s].flatMap(c => be16(c.charCodeAt(0)));
/* スタイル 1 つの区画 (256 バイト) */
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
/* 本文 (SsmgV.01 の入れ物の中の TextV.01): 行の書式 (TLV の並び) と 1 行の字 */
const chars = (s: string) => [...s].map(c => c.charCodeAt(0));
function ssmg(data: number[]) {
  const bs = 256, blocks: number[][] = [];
  for (let o = 0; o < data.length; o += bs) { const b = data.slice(o, o + bs); while (b.length < bs) b.push(0); blocks.push(b); }
  return new Uint8Array([...chars('SsmgV.01'), ...be32(1), ...be32(bs), ...be32(blocks.length), ...blocks.flat(), ...be32(0), ...be32(0), ...be32(data.length), ...be32(blocks.length), ...be32(blocks.length), ...blocks.flatMap((_, i) => be32(i))]);
}
const text = (tlv: number[], s: string) => {
  const p = [0, ...tlv, 0xffff, 0], len = p.length + 7;
  const u = [0x1c, 0x10, len, ...p, len, 0, 0x10, 0x1f, ...chars(s), 0x0a];
  return ssmg([...chars('TextV.01'), ...be32(u.length), ...u.flatMap(be16)]);
};

describe('段落スタイルの字下げ', () => {
  test('種類 9 の記録: 単位・1 行目・2 行目から', () => {
    const st = JtdX.styles(stream([
      [1, 'a', [[9, 0x40, 1, 0x1f, 0, ...be32(4), ...be32(0), ...be32(4), ...be32(0), 0], [4, 0, 0, 0x41, ...be32(317), 0x80, 0, 0x30]]],
      [2, 'b', [[9, 0, 0x3f, 1, ...be32(501), ...be32(0), ...be32(1000), ...be32(0), 0, 0]]],
      [3, 'c', [[9, 0x3c, 1, 0, 0x69, 1, 0, 0xd3, 0x1e, ...be32(800), ...be32(0), ...be32(800), ...be32(0), 0]]],
      [4, 'd', [[9, 0, 0x1f, 0, ...be32(0), ...be32(0), ...be32(0), ...be32(0), 0]]],
    ]));
    const of = (n: number) => st.get(n)?.indent;
    expect(of(1)).toEqual({ mm: false, left: 4, right: 0, firstLeft: 4, firstRight: 0 });
    expect(of(2)).toEqual({ mm: true, left: 1000, right: 0, firstLeft: 501, firstRight: 0 });
    expect(of(3)).toBeUndefined();   // 【変更 0.12441】単位の無い字下げは使わない (0.12431 は値が大きければ mm と見ていた)
    expect(of(4)).toBeUndefined();
    const al = JtdX.styles(stream([[1, 'a', [[9, 0, 0x20, 2, 0]]], [2, 'b', [[9, 0x40, 1, 0x20, 1, 0]]], [3, 'c', [[9, 0, 0x3f, 1, ...be32(1400), ...be32(0), ...be32(1400), ...be32(0), 2, 0]]]]));
    expect([1, 2, 3].map(n => al.get(n)?.hAlign)).toEqual(['right', 'center', 'right']);   // 印の 20 = 揃え
  });
  test('段落: スタイルの字下げを使う。自分の字下げ (0 でも) があれば使わない。0x50 は段階のスタイルを指す', () => {
    const styles = JtdX.styles(stream([
      [1, 'a', [[9, 0, 0x1f, 0, ...be32(4), ...be32(0), ...be32(4), ...be32(0), 0], [4, 0, 0, 0x41, ...be32(317), 0x80, 0, 0x30]]],
      [65531, '\uffff\u0003', [[9, 0, 0x1f, 0, ...be32(2), ...be32(0), ...be32(6), ...be32(0), 0]]],
    ]));
    const para = (tlv: number[]) => {
      const blocks = JtdX.parseBlocks(text(tlv, 'あ')) ?? [];
      applyStyles(blocks, styles);
      const p = blocks[0];
      return p.type === 'paragraph' ? p.indent : undefined;
    };
    expect(para([0, 1, 1])).toEqual({ mm: false, left: 4, right: 0, firstLeft: 4, firstRight: 0, emPt: expect.closeTo(9, 1) });
    expect(para([0, 1, 1, 0x26, 5, 1, 0, 0, 0, 0])).toEqual({ mm: true, left: 0, right: 0, firstLeft: 0, firstRight: 0 });
    expect(para([0x50, 2, 3, 0xfffb])).toEqual({ mm: false, left: 6, right: 0, firstLeft: 2, firstRight: 0 });
    expect(para([])).toBeFalsy();
  });
  test('段落: スタイルの揃えを使う。自分で中央にした段落はそのまま', () => {
    const styles = JtdX.styles(stream([[1, 'a', [[9, 0, 0x20, 2, 0]]]]));
    const align = (tlv: number[]) => {
      const blocks = JtdX.parseBlocks(text(tlv, 'あ')) ?? [];
      applyStyles(blocks, styles);
      const p = blocks[0];
      return p.type === 'paragraph' ? p.align : undefined;
    };
    expect(align([0, 1, 1])).toBe('right');
    expect(align([0, 1, 1, 0x24, 1, 1])).toBe('center');
    expect(align([])).toBe('left');
  });
  test('【追加 0.12441】スタイルの段落の前後の空き: 単位のある値だけを使い、段落が自分の空きを持てば使わない', () => {
    const styles = JtdX.styles(stream([
      [1, 'a', [[9, 0x3c, 0, ...be16(1024), 1, ...be16(88), 0, 0], [4, 0, 0, 0x41, ...be32(353), 0x80, 0, 0x30]]],
      [2, 'b', [[9, 0x28, ...be16(0), ...be16(400), 0, 0]]],
    ]));
    expect(styles.get(1)?.sp).toEqual([0, 1024, 1, 88]);
    expect(styles.get(2)?.sp).toBeUndefined();   // 単位の印 (04・10) が無い
    const sp = (tlv: number[]) => {
      const blocks = JtdX.parseBlocks(text(tlv, 'あ')) ?? [];
      applyStyles(blocks, styles, 10.5);
      const p = blocks[0];
      return p.type === 'paragraph' ? p.sp : undefined;
    };
    expect(sp([0, 1, 1])).toEqual([353, 88]);   // 1024/1024 字 = スタイルの字 (3.53 mm) 1 つぶん、後ろは 0.88 mm
    expect(sp([0, 1, 1, 0x22, 2, 0x8000, 50])).toEqual([50, 0]);
    expect(sp([0, 1, 2])).toBeFalsy();
  });
});
