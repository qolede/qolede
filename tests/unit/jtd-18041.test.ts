import { describe, expect, test } from 'vitest';
import { squareGradient } from '../../src/office-core/jtd/layout';
import { applyStyles } from '../../src/office-core/jtd/read';
import type { JtdxBlock, JtdxPara } from '../../src/office-core/jtd/jtdx';

describe('一太郎の枠の塗り (0.18091)', () => {
  test('四角の塗りは、左上の角から右の辺と下の辺へ向けて 2 つの三角形で塗る', () => {
    const v = squareGradient([[0, '#dddddd'], [0.01, '#aaaaaa'], [1, '#dddddd']]);
    const svg = decodeURIComponent(v.slice(v.indexOf(',') + 1, v.indexOf('")')));
    expect(svg.match(/<polygon/g)).toHaveLength(2);
    expect(svg.match(/x1="0" y1="0"/g)).toHaveLength(2);
    expect(svg).toContain('<stop offset="0.01" stop-color="#aaaaaa"/>');
  });
});

test('段落スタイルの字の色と背景の色は、字が自分の色を持たないときに使う', () => {
  const blocks = [{ type: 'paragraph', align: 'left', pst: 1, runs: [{ text: 'a', style: {} }, { text: 'b', style: { color: '#ff0000' } }] }] as unknown as JtdxBlock[];
  applyStyles(blocks, new Map([[1, { n: 1, color: '#0000ff' }]]));
  expect((blocks[0] as JtdxPara).runs.map(r => r.style.color)).toEqual(['#0000ff', '#ff0000']);
  const back = [{ type: 'paragraph', align: 'left', pst: 2, runs: [{ text: 'a', style: {} }] }] as unknown as JtdxBlock[];
  applyStyles(back, new Map([[2, { n: 2, bg: '#008000' }]]));
  expect((back[0] as JtdxPara).runs[0]!.style).toMatchObject({ back: '#008000', color: '#ffffff' });
});
