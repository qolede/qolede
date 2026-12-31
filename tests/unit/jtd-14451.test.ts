// @vitest-environment happy-dom
// 【追加 0.14451】一太郎の本文のタブ
import { expect, test } from 'vitest';
import { renderJtd } from '../../src/office-core/jtd/layout';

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
