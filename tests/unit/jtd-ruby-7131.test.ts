// @vitest-environment happy-dom
// 【追加 0.7131】ルビの読みが親文字より長いとき、一太郎は親文字を両端に寄せて広げる (ruby-align: space-between)。読みは今までどおり
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderJtd } from '../../src/office-core/jtd-layout';

describe('jtd ルビの親文字の揃え (0.7131)', () => {
  test('CSS: 一太郎の用紙のルビは親文字を両端に、読みは均等に', () => {
    const css = readFileSync(resolve(__dirname, '../../src/styles/30-viewers.css'), 'utf8');
    expect(css).toMatch(/\.jtd-page ruby \{ ruby-align: space-between; \}/);
    expect(css).toMatch(/\.jtd-page rt \{ ruby-align: space-around; \}/);
  });
  test('ルビの付いた字は ruby と rt で描く (親文字と読みはそのまま)', async () => {
    const page = { paperMm: [210, 297], marginsMm: [30, 30, 30, 30], charsPerLine: 40, linesPerPage: 40, fontPt: 10.5, columns: 1, colGapMm: 0, vertical: false, pageStart: 1, headers: [] };
    const blocks = Object.assign([{ type: 'paragraph', runs: [{ text: 'やゆ', style: {}, ruby: null, inline: false }, { text: '漢字', style: {}, ruby: 'よみがなをなが', inline: true }, { text: 'よ', style: {}, ruby: null, inline: false }] }], { tabMm: null });
    const model: any = { formatted: { page, blocks, fonts: new Map(), textBoxes: [], fixedFrames: [] }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], snapTexts: [], warnings: [], stats: {} };
    const host = document.createElement('div');
    document.body.appendChild(host);
    await renderJtd(model, host, null, null, '');
    const r = host.querySelector('.jtd-page ruby')!;
    expect(r.firstChild!.textContent).toBe('漢字');
    expect(r.querySelector('rt')!.textContent).toBe('よみがなをなが');
  });
});
