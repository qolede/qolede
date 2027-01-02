// @vitest-environment happy-dom
// 【追加 0.18331】書体の指定が無い一太郎の字の幅は、画面の側の書体でなく、頁の表示の書体で測る
import { expect, test, vi } from 'vitest';
import { renderJtd } from '../../src/office-core/jtd/layout';

test('字の幅を測る書体に画面の側の書体を使わない', async () => {
  const fonts: string[] = [];
  const ctx = { font: '', measureText(this: { font: string }, s: string) { fonts.push(this.font); return { width: 50 * s.length }; } };
  const spy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as never);
  const page = { paperMm: [210, 297], marginsMm: [20, 20, 20, 20], charsPerLine: 40, linesPerPage: 40, fontPt: 12, columns: 1, colGapMm: 0, vertical: false, pageStart: 1, headers: [] };
  const blocks = [{ type: 'paragraph', align: 'left', runs: [{ text: '工事の概要 abc', style: {}, ruby: null, inline: true }] }];
  const model: any = { formatted: { page, blocks, fonts: new Map() }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], snapTexts: [], warnings: [], stats: {} };
  const host = document.createElement('div');
  host.style.fontFamily = '"Segoe UI", sans-serif';
  document.body.appendChild(host);
  await renderJtd(model, host, null, null, '');
  expect(fonts.filter(f => f.includes('Segoe'))).toEqual([]);
  spy.mockRestore();
  host.remove();
});
