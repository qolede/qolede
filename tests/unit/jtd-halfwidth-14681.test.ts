// @vitest-environment happy-dom
// 【追加 0.14681】【変更 0.18281】古い一太郎の半角の字は、字そのものを大きさ 0 で続けて置き、見える字は ::before の箱で描く (語が画面内の検索で見つかるように)
import { expect, test } from 'vitest';
import { renderJtd } from '../../src/office-core/jtd/layout';

test('古い一太郎の横書きの半角の字は .jtd-hw に 1 字ずつ入れ (見える字は data-c)、文字はそのまま続く', async () => {
  const page = { paperMm: [210, 297], marginsMm: [20, 20, 20, 20], charsPerLine: 40, linesPerPage: 40, fontPt: 12, columns: 1, colGapMm: 0, vertical: false, pageStart: 1, headers: [] };
  const blocks = [{ type: 'paragraph', align: 'left', runs: [{ text: 'Web2024', style: {}, ruby: null, inline: true }] }];
  const model: any = { formatted: { page, blocks, fonts: new Map(), oldFigs: true }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], snapTexts: [], warnings: [], stats: {} };
  const host = document.createElement('div');
  document.body.appendChild(host);
  await renderJtd(model, host, null, null, '');
  expect([...host.querySelectorAll('.jtd-hw')].map(e => e.textContent).join('')).toBe('Web2024');
  expect([...host.querySelectorAll<HTMLElement>('.jtd-hw')].map(e => e.dataset.c).join('')).toBe('Web2024');
  expect(host.querySelector('.jtd-sx')).toBeNull();
  expect(host.textContent).toContain('Web2024');
  host.remove();
});
