// @vitest-environment happy-dom
// 【追加 0.18301】古い一太郎の半角で、強く縮む字 (比例幅の書体の m など) のある語は、語の全部を固定幅の書体で描く
import { expect, test, vi } from 'vitest';
import { renderJtd } from '../../src/office-core/jtd/layout';

test('強く縮む字のある語は、語の全部を固定幅の書体にする', async () => {
  const ctx = { font: '', measureText(this: { font: string }, s: string) { return { width: (/monospace$/.test(this.font) ? 50 : s === 'm' ? 83 : 50) * s.length }; } };
  const spy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as never);
  const page = { paperMm: [210, 297], marginsMm: [20, 20, 20, 20], charsPerLine: 40, linesPerPage: 40, fontPt: 12, columns: 1, colGapMm: 0, vertical: false, pageStart: 1, headers: [] };
  const blocks = [{ type: 'paragraph', align: 'left', runs: [{ text: 'km Hr', style: {}, ruby: null, inline: true }] }];
  const model: any = { formatted: { page, blocks, fonts: new Map(), oldFigs: true }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], snapTexts: [], warnings: [], stats: {} };
  const host = document.createElement('div');
  document.body.appendChild(host);
  await renderJtd(model, host, null, null, '');
  const [k, m, h] = [...host.querySelectorAll<HTMLElement>('.jtd-hw')];
  expect(k!.style.fontFamily).toContain('MS Mincho');
  expect(h!.style.fontFamily).toBe('');
  expect(m!.style.fontFamily).toContain('MS Mincho');
  expect(m!.style.getPropertyValue('--jtd-sx')).toBe('');
  spy.mockRestore();
  host.remove();
});

test('明朝の書体の文書は、後ろの既定の書体がゴシックでも MS 明朝にする', async () => {
  const ctx = { font: '', measureText(this: { font: string }, s: string) { return { width: (/monospace$/.test(this.font) ? 50 : s === 'm' ? 83 : 50) * s.length }; } };
  const spy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as never);
  const page = { paperMm: [210, 297], marginsMm: [20, 20, 20, 20], charsPerLine: 40, linesPerPage: 40, fontPt: 12, columns: 1, colGapMm: 0, vertical: false, pageStart: 1, headers: [], defaultFont: 2 };
  const blocks = [{ type: 'paragraph', align: 'left', runs: [{ text: 'km', style: { font: 1 }, ruby: null, inline: true }] }];
  const model: any = { formatted: { page, blocks, fonts: new Map([[1, 'ＭＳ 明朝'], [2, 'ＭＳ ゴシック']]), oldFigs: true }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], snapTexts: [], warnings: [], stats: {} };
  const host = document.createElement('div');
  document.body.appendChild(host);
  await renderJtd(model, host, null, null, '');
  expect(host.querySelectorAll<HTMLElement>('.jtd-hw')[1]!.style.fontFamily).toContain('MS Mincho');
  spy.mockRestore();
  host.remove();
});

test('書体の指定の無い文書は、画面の側の書体でなく頁の明朝で測り、MS 明朝にする', async () => {
  const ctx = { font: '', measureText(this: { font: string }, s: string) { return { width: (/monospace$/.test(this.font) ? 50 : s === 'm' ? 83 : 50) * s.length }; } };
  const spy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as never);
  const page = { paperMm: [210, 297], marginsMm: [20, 20, 20, 20], charsPerLine: 40, linesPerPage: 40, fontPt: 12, columns: 1, colGapMm: 0, vertical: false, pageStart: 1, headers: [] };
  const blocks = [{ type: 'paragraph', align: 'left', runs: [{ text: 'km', style: {}, ruby: null, inline: true }] }];
  const model: any = { formatted: { page, blocks, fonts: new Map(), oldFigs: true }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], snapTexts: [], warnings: [], stats: {} };
  const host = document.createElement('div');
  host.style.fontFamily = '"Segoe UI", sans-serif';
  document.body.appendChild(host);
  await renderJtd(model, host, null, null, '');
  expect(host.querySelectorAll<HTMLElement>('.jtd-hw')[1]!.style.fontFamily).toContain('MS Mincho');
  spy.mockRestore();
  host.remove();
});
