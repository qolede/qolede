// @vitest-environment happy-dom
import { describe, expect, test } from 'vitest';
import { renderJtd, squareGradient } from '../../src/office-core/jtd/layout';
import { applyStyles } from '../../src/office-core/jtd/read';
import type { JtdxBlock, JtdxPara } from '../../src/office-core/jtd/jtdx';

describe('一太郎の枠の塗り (0.18041)', () => {
  test('中心から広がる四角は、4 つの三角形を中心から辺へ向けて塗る', () => {
    const v = squareGradient([[0, '#dddddd'], [0.01, '#aaaaaa'], [1, '#dddddd']]);
    const svg = decodeURIComponent(v.slice(v.indexOf(',') + 1, v.indexOf('")')));
    expect(svg.match(/<polygon/g)).toHaveLength(4);
    expect(svg.match(/x1="50" y1="50"/g)).toHaveLength(4);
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

test('1 行の字数を指定する文書の本文のタブは、字の大きさ × 4 で止まる', async () => {
  const page = { paperMm: [210, 297], marginsMm: [30, 30, 30, 30], charsPerLine: 40, linesPerPage: 40, fontPt: 10.5, columns: 1, colGapMm: 0, vertical: false, pageStart: 1, headers: [] };
  const p = { type: 'paragraph', align: 'left', runs: [{ text: '\tあ', style: {}, ruby: null, inline: true }] };
  const model: any = { formatted: { page, blocks: [p], fonts: new Map() }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], snapTexts: [], warnings: [], stats: {} };
  const host = document.createElement('div');
  document.body.appendChild(host);
  await renderJtd(model, host, null, null, '');
  expect(parseFloat((host.querySelector('.jtd-tab') as HTMLElement).style.inlineSize)).toBeCloseTo(10.5 * 25.4 / 72 * 4, 1);
  host.remove();
});
