// @vitest-environment happy-dom
// 【追加 0.18291】古い一太郎の半角の広い字 (比例幅の書体の m など) は、固定幅の書体の方が狭ければそちらで描く
import { expect, test, vi } from 'vitest';
import { renderJtd } from '../../src/office-core/jtd/layout';

test('幅の広い半角の字は固定幅の書体にして、強く縮めない', async () => {
  const ctx = { font: '', measureText(this: { font: string }, s: string) { return { width: (/Mincho"|Gothic"/.test(this.font) ? 50 : s === 'm' ? 83 : 50) * s.length }; } };
  const spy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as never);
  const page = { paperMm: [210, 297], marginsMm: [20, 20, 20, 20], charsPerLine: 40, linesPerPage: 40, fontPt: 12, columns: 1, colGapMm: 0, vertical: false, pageStart: 1, headers: [] };
  const blocks = [{ type: 'paragraph', align: 'left', runs: [{ text: 'km', style: {}, ruby: null, inline: true }] }];
  const model: any = { formatted: { page, blocks, fonts: new Map(), oldFigs: true }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], snapTexts: [], warnings: [], stats: {} };
  const host = document.createElement('div');
  document.body.appendChild(host);
  await renderJtd(model, host, null, null, '');
  const [k, m] = [...host.querySelectorAll<HTMLElement>('.jtd-hw')];
  expect(k!.style.fontFamily).toBe('');
  expect(m!.style.fontFamily).toContain('MS Mincho');
  expect(m!.style.getPropertyValue('--jtd-sx')).toBe('');
  spy.mockRestore();
  host.remove();
});
