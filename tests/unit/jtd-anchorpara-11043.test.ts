// @vitest-environment happy-dom
// 【追加 0.11043】表の直前の、目印だけの段落 (字が無く、目印の物が見つからない) は組まない。物が見つかる目印の段落は今までどおり組む
import { describe, expect, test } from 'vitest';
import { renderJtd } from '../../src/office-core/jtd-layout';

const page = { paperMm: [210, 297], marginsMm: [30, 30, 30, 30], charsPerLine: 40, linesPerPage: 40, fontPt: 10.5, columns: 1, colGapMm: 0, vertical: false, pageNumber: null };
const para = (text: string) => ({ type: 'paragraph', runs: [{ text }] });
const anchorPara = () => ({ type: 'paragraph', runs: [{ text: '', inline: true, anchor: 0 }] });
const table = { type: 'table', width: 160, rows: [{ cells: [{ left: 0, right: 160, paragraphs: [para('表')] }] }] };
async function render(blocks: unknown[], images: unknown[] = []) {
  const model: any = { formatted: { page, blocks: Object.assign(blocks, { tabMm: null }), fonts: new Map() }, blocks: [], boxes: [], images, vectors: [], anchors: [{ kind: 'imageAnchor', frameRef: 0, byteStart: 190 }], snapTexts: [], warnings: [], stats: {} };
  const host = document.createElement('div');
  document.body.appendChild(host);
  await renderJtd(model, host, null, null, '');
  return host;
}

describe('表の直前の目印だけの段落', () => {
  test('物が見つからない目印だけの段落は、表の前でも組まない', async () => {
    const host = await render([para('見出し'), anchorPara(), table]);
    expect(host.querySelectorAll('.jtd-fp').length).toBe(2);   // 見出しと表の中の 1 段落。目印だけの段落は無い
    expect(host.querySelector('.jtd-anchor')).toBeNull();
    host.remove();
  });
  test('表の前でない目印だけの段落 (表と表のあいだなど) も組まない (0.11044)', async () => {
    const host = await render([para('見出し'), anchorPara(), para('本文')]);
    expect(host.querySelectorAll('.jtd-fp').length).toBe(2);
    host.remove();
  });
  test('目印の物 (画像) が見つかるときは、表の前でも組む', async () => {
    const host = await render([para('見出し'), anchorPara(), table], [{ placement: { anchorByte: 190, x: 0, y: 0, width: 10, height: 10, frameRef: 0, index: 0 }, mime: 'image/png', data: new Uint8Array(1) }]);
    expect(host.querySelectorAll('.jtd-fp').length).toBe(3);
    host.remove();
  });
});
