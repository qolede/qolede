// @vitest-environment happy-dom
// 【追加 0.12791】下線の色 (id 16)
import { describe, expect, test } from 'vitest';
import type { JtdxPageSetup } from '../../src/office-core/jtd/jtdx';
import { renderJtd } from '../../src/office-core/jtd/layout';

const setup: JtdxPageSetup = { paperMm: [210, 297], marginsMm: [30, 30, 30, 30], charsPerLine: 40, linesPerPage: 40, fontPt: 10.5, columns: 1, colGapMm: 0, vertical: false, headers: [], pageStart: 1 };

describe('下線の色', () => {
  test('下線の色の指定があれば、その色で引く', async () => {
    const blocks = Object.assign([{ type: 'paragraph', align: 'left', runs: [{ text: '字', style: { underline: 1, ulColor: '#ff0000' }, ruby: null, inline: false }] }], { tabMm: null, lineMark: true });
    const model: any = { formatted: { page: setup, blocks, fonts: new Map() }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], warnings: [], stats: {} };
    const host = document.createElement('div');
    document.body.appendChild(host);
    await renderJtd(model, host, null, null, '');
    host.remove();
    expect(host.querySelector<HTMLElement>('.jtd-ul')!.style.textDecorationColor).toBe('#ff0000');
  });
});
