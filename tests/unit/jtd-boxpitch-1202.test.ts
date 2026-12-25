// @vitest-environment happy-dom
// 【追加 0.1202】6009 (行間) の無い文字枠の行送り
import { describe, expect, test } from 'vitest';
import { renderJtd } from '../../src/office-core/jtd-layout';

describe('jtd 文字枠の行送り (0.1202)', () => {
  // 本文の行送り = (297 − 60) ÷ 40 = 5.925 mm
  const page = { paperMm: [210, 297], marginsMm: [30, 30, 30, 30], charsPerLine: 40, linesPerPage: 40, fontPt: 10.5, columns: 1, colGapMm: 0, vertical: false, pageStart: 1, headers: [] };
  const render = async (textBoxes: any[]) => {
    const anchors = textBoxes.map((b, k) => ({ kind: 'imageAnchor', frameRef: b.frame.id, byteStart: k * 2 }));
    const blocks = Object.assign([{ type: 'paragraph', runs: [{ text: '本文', style: {} }, ...anchors.map((_, k) => ({ text: '', style: {}, anchor: k }))] }], { tabMm: null });
    const model: any = { formatted: { page, blocks, fonts: new Map(), textBoxes, fixedFrames: [] }, blocks: [], boxes: [], images: [], vectors: [], anchors, snapTexts: [], warnings: [], stats: {} };
    const host = document.createElement('div');
    document.body.appendChild(host);
    await renderJtd(model, host, null, null, '');
    return host;
  };
  const para = (t: string) => ({ type: 'paragraph', runs: [{ text: t, style: {} }] });
  const box = (id: number, hh: number, lines: string[], extra: any = {}) => Object.assign({ layout: id, blocks: lines.map(para),
    pad: [100, 100, 100, 100], vertical: false, sizePt: 12, lineGap: null, halfChars: null, textColor: null, border: null,
    frame: { id, kind: 2, item: 0, x: 0, y: id * 6500, w: 6000, h: hh, fixed: false, onText: false, wrap: 0 } }, extra);
  test('行が入る枠は本文の行送り、入らない枠・1 行の枠・6009 のある枠は前のまま', async () => {
    const host = await render([box(1, 3000, ['一', '二']), box(2, 800, ['一', '二']), box(3, 3000, ['一']), box(4, 3000, ['一', '二'], { lineGap: 200 })]);
    const lh = [...host.querySelectorAll<HTMLElement>('.jtd-tbox')].map(b => b.style.getPropertyValue('--jtd-lh'));
    expect(lh).toEqual(['5.92mm', '5.29mm', '5.29mm', '6.23mm']);
    host.remove();
  });
  test('字が行送りより大きければ行送りの整数倍', async () => {
    const host = await render([box(1, 6000, ['一', '二'], { sizePt: 24 })]);   // 8.47 mm × 0.95 > 5.925 → 2 倍
    expect(host.querySelector<HTMLElement>('.jtd-tbox')!.style.getPropertyValue('--jtd-lh')).toBe('11.84mm');   // 【変更 0.14712】行送りは 1/100 mm で切り捨て (5.925 → 5.92 の 2 倍)
    host.remove();
  });
});
