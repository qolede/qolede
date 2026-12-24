// @vitest-environment happy-dom
// 【追加 0.11043】表の直前の、目印だけの段落 (字が無く、目印の物が見つからない) は組まない。物が見つかる目印の段落は今までどおり組む
import { describe, expect, test } from 'vitest';
import { renderJtd } from '../../src/office-core/jtd-layout';
import { anchorJoined } from '../../src/office-core/jtd-read';

const page = { paperMm: [210, 297], marginsMm: [30, 30, 30, 30], charsPerLine: 40, linesPerPage: 40, fontPt: 10.5, columns: 1, colGapMm: 0, vertical: false, pageNumber: null };
const para = (text: string) => ({ type: 'paragraph', runs: [{ text }] });
const anchorPara = () => ({ type: 'paragraph', runs: [{ text: '', inline: true, anchor: 0 }] });
const table = { type: 'table', width: 160, rows: [{ cells: [{ left: 0, right: 160, paragraphs: [para('表')] }] }] };
async function render(blocks: unknown[], images: unknown[] = [], joined?: boolean) {
  const model: any = { formatted: { page, blocks: Object.assign(blocks, { tabMm: null }), fonts: new Map() }, blocks: [], boxes: [], images, vectors: [], anchors: [{ kind: 'imageAnchor', frameRef: 0, byteStart: 190, joined }], snapTexts: [], warnings: [], stats: {} };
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
  test('表のすぐ後ろの目印だけの段落も組まない (0.11044)', async () => {
    const host = await render([table, anchorPara(), para('本文')]);
    expect(host.querySelectorAll('.jtd-fp').length).toBe(2);   // 表の中の 1 段落と本文
    host.remove();
  });
  test('文の段落のあいだの目印だけの段落は、1 行として組む (0.12061)', async () => {
    const host = await render([para('見出し'), anchorPara(), para('本文')]);
    expect(host.querySelectorAll('.jtd-fp').length).toBe(3);
    host.remove();
  });
  test('組まない段落に付いた改ページは残す (0.12061)', async () => {
    const host = await render([para('見出し'), { ...anchorPara(), pageBreakBefore: true }, table]);
    expect(host.querySelectorAll('.jtd-page').length).toBe(2);
    host.remove();
  });
  test('後ろに次の行の記録が続く目印 (joined) は文の段落のあいだでも組まず、後ろが改行の目印は表の前でも組む (0.12061)', async () => {
    const a = await render([para('見出し'), anchorPara(), para('本文')], [], true);
    expect(a.querySelectorAll('.jtd-fp').length).toBe(2);
    a.remove();
    const b = await render([para('見出し'), anchorPara(), table], [], false);
    expect(b.querySelectorAll('.jtd-fp').length).toBe(3);
    b.remove();
  });
  test('目印の後ろの読み分け (0.12061)', () => {
    const mark = [0x1c, 0, 14, 0, 0x30, 0xffff, 0x507, 0x12, 0, 0, 14, 0, 0, 0x1f, 0x1c, 1, 7, 0, 0, 1, 0x1d, 2, 0x1e, 5, 0, 1, 0x1f];
    const bytes = (us: number[]) => new Uint8Array(us.flatMap(u => [u >> 8, u & 255]));
    expect(anchorJoined(bytes([0x41, ...mark, 0x0a]), 2)).toBe(false);
    expect(anchorJoined(bytes([0x41, ...mark, 0x1c, 0x10, 13]), 2)).toBe(true);
    expect(anchorJoined(bytes([0x41, ...mark.slice(14), 0x1c, 0x10]), 2)).toBe(true);
    expect(anchorJoined(bytes([0x41, ...mark, 0x1c, 0x30, 12]), 2)).toBe(true);   // 表の行の中 (セルの記録)
    expect(anchorJoined(bytes([0x41, ...mark, ...mark.slice(0, 14), 0x0a]), 2)).toBe(false);   // 種類 0 の記録の後に改行
    expect(anchorJoined(bytes([0x41, 0x42, 0x43]), 2)).toBeNull();
    expect(anchorJoined(bytes(mark), undefined)).toBeNull();
  });
  test('目印の物 (画像) が見つかるときは、表の前でも組む', async () => {
    const host = await render([para('見出し'), anchorPara(), table], [{ placement: { anchorByte: 190, x: 0, y: 0, width: 10, height: 10, frameRef: 0, index: 0 }, mime: 'image/png', data: new Uint8Array(1) }]);
    expect(host.querySelectorAll('.jtd-fp').length).toBe(3);
    host.remove();
  });
});
