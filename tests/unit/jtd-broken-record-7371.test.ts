// @vitest-environment happy-dom
// 【追加 0.7371】一太郎の、末尾の印だけが壊れたレコード。並びは作者の見本 (15 文書) にあった形と同じものを小さく作って確かめる
import { describe, expect, test } from 'vitest';
import { JtdX } from '../../src/office-core/jtd/jtdx';

const u16 = (v: number) => [v >> 8 & 255, v & 255];
const u32 = (v: number) => [v >>> 24 & 255, v >>> 16 & 255, v >>> 8 & 255, v & 255];
const chars = (s: string) => [...s].map(c => c.charCodeAt(0));
function docText(units: number[]) {
  const data = [...chars('TextV.01'), ...u32(units.length), ...units.flatMap(u16)];
  const bs = 256, blocks: number[][] = [];
  for (let o = 0; o < data.length; o += bs) { const b = data.slice(o, o + bs); while (b.length < bs) b.push(0); blocks.push(b); }
  const dir = [...u32(0), ...u32(0), ...u32(data.length), ...u32(blocks.length), ...u32(blocks.length), ...blocks.map((_, i) => i).flatMap(u32)];
  return new Uint8Array([...chars('SsmgV.01'), ...u32(1), ...u32(bs), ...u32(blocks.length), ...blocks.flat(), ...dir]);
}
// 見本の形: 001C が 1 つ余分にあり、続くセルのレコードの最後が 001F でなく 001C。その 001C が次のセルのレコードの頭を兼ねる
const broken = [0x1c, 0x1c, 0x30, 0x0c, 0, 4, 0xac, 0xff, 2, 0x0c, 0, 0x30, 0x1c];
const cell = [0x30, 0x0c, 0, 0xb0, 0xb2, 0xff, 0, 0x0c, 0, 0x30, 0x1f];

describe('一太郎の、末尾の印だけが壊れたレコード', () => {
  test('中身を字にせず、改ページも入れない', () => {
    const bl = JtdX.parseBlocks(docText([...chars('前の文'), 0x0a, ...broken, ...cell, ...chars('セル'), 0x0e, ...chars('後の文'), 0x0a]))!;
    const texts = bl.flatMap(b => b.type === 'paragraph' ? b.runs.map(r => r.text) : []);
    expect(texts).toEqual(['前の文', '後の文']);
    // 壊れたレコードもセルの始まりとして読み、続く正しいセルの字は表の中に入る (余分な「0」などは無い)
    const table = JSON.stringify(bl.filter(b => b.type === 'table'));
    expect(table).toContain('セル');
    expect(table).not.toMatch(/"0"|°|¬|ÿ/);
    expect(bl.some(b => b.type === 'paragraph' && b.pageBreakBefore)).toBe(false);
  });
  test('末尾の「長さ・種類」が合わないものは今までどおり (レコードとして飛ばさない)', () => {
    const bl = JtdX.parseBlocks(docText([0x1c, 0x30, 9, ...chars('ABCDE'), 0x1c, ...chars('文'), 0x0a]))!;
    const text = bl.flatMap(b => b.type === 'paragraph' ? b.runs.map(r => r.text) : []).join('');
    expect(text).toContain('文');
  });
});
