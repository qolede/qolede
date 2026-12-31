// 【追加 0.18181】段落スタイルの字の色
import { expect, test } from 'vitest';
import { applyStyles } from '../../src/office-core/jtd/read';
import type { JtdxBlock, JtdxPara } from '../../src/office-core/jtd/jtdx';

test('段落スタイルの字の色は、字が自分の色を持たないときに使う', () => {
  const blocks = [{ type: 'paragraph', align: 'left', pst: 1, runs: [{ text: 'a', style: {} }, { text: 'b', style: { color: '#000000' } }] }] as unknown as JtdxBlock[];
  applyStyles(blocks, new Map([[1, { n: 1, color: '#0000ff' }]]));
  expect((blocks[0] as JtdxPara).runs.map(r => r.style.color)).toEqual(['#0000ff', '#000000']);
});
