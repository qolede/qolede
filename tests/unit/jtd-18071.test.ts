// @vitest-environment happy-dom
import { expect, test } from 'vitest';
import { renderJtd } from '../../src/office-core/jtd/layout';

test('囲み線の字の続きは 1 つの四角にし、区切り線は段落いっぱいの線にする (0.18091)', async () => {
  const page = { paperMm: [210, 297], marginsMm: [30, 30, 30, 30], charsPerLine: 40, linesPerPage: 40, fontPt: 10.5, columns: 1, colGapMm: 0, vertical: false, pageStart: 1, headers: [] };
  const run = (text: string, style: object) => ({ text, style, ruby: null, inline: true });
  const blocks = [
    { type: 'paragraph', align: 'left', runs: [run('あ', { boxed: 1 }), run('い', { boxed: 1, bold: true }), run('う', {}), run('え', { boxed: 2 })] },
    { type: 'paragraph', align: 'left', runs: [{ text: '', style: {}, ruby: null, inline: true, leader: 203 }] },
  ];
  const model: any = { formatted: { page, blocks, fonts: new Map() }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], snapTexts: [], warnings: [], stats: {} };
  const host = document.createElement('div');
  document.body.appendChild(host);
  await renderJtd(model, host, null, null, '');
  const boxes = [...host.querySelectorAll('.jtd-charbox')];
  expect(boxes.map(b => [b.className, b.textContent])).toEqual([['jtd-charbox jtd-charbox-1', 'あい'], ['jtd-charbox jtd-charbox-2', 'え']]);
  expect(host.querySelector('.jtd-ldr-203')).not.toBeNull();
  host.remove();
});
