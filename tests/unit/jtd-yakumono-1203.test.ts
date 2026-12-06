// @vitest-environment happy-dom
// 【追加 0.1203】約物の連続の前の字を半角の幅に (.jtd-yk)
import { describe, expect, test } from 'vitest';
import { renderJtd } from '../../src/office-core/jtd-layout';

describe('jtd 約物の連続 (0.1203)', () => {
  const page = { paperMm: [210, 297], marginsMm: [30, 30, 30, 30], charsPerLine: 40, linesPerPage: 40, fontPt: 10.5, columns: 1, colGapMm: 0, vertical: false, pageStart: 1, headers: [] };
  const render = async (runs: any[]) => {
    const blocks = Object.assign([{ type: 'paragraph', runs }], { tabMm: null });
    const model: any = { formatted: { page, blocks, fonts: new Map(), textBoxes: [], fixedFrames: [] }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], snapTexts: [], warnings: [], stats: {} };
    const host = document.createElement('div');
    document.body.appendChild(host);
    await renderJtd(model, host, null, null, '');
    return host;
  };
  test('閉じの約物の次が約物なら前の字を包む。書式の境をまたいでも見る', async () => {
    const host = await render([{ text: 'す。（車）」です。', style: {} }, { text: '」「太字', style: { bold: true } }]);
    const yk = [...host.querySelectorAll('.jtd-yk')].map(e => e.textContent);
    expect(yk).toEqual(['。', '）', '。', '」']);
    expect(host.querySelector('.ofd-p')!.textContent).toBe('す。（車）」です。」「太字');
    host.remove();
  });
  test('約物が続かなければ包まない', async () => {
    const host = await render([{ text: 'す。車（', style: {} }]);
    expect(host.querySelectorAll('.jtd-yk').length).toBe(0);
    host.remove();
  });
});
