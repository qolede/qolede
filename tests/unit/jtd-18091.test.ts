// 【追加 0.18091】一太郎の字の色 0 (黒) は段落スタイルの色を打ち消す
import { expect, test } from 'vitest';
import { applyStyles } from '../../src/office-core/jtd/read';
import type { JtdxBlock, JtdxPara } from '../../src/office-core/jtd/jtdx';

test('黒を指定した字には段落スタイルの色を使わない', () => {
  const blocks = [{ type: 'paragraph', align: 'left', pst: 1, runs: [{ text: 'a', style: {} }, { text: 'b', style: { color: '#000000' } }] }] as unknown as JtdxBlock[];
  applyStyles(blocks, new Map([[1, { n: 1, color: '#ff0000' }]]));
  expect((blocks[0] as JtdxPara).runs.map(r => r.style.color)).toEqual(['#ff0000', '#000000']);
});
