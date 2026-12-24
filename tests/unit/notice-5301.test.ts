// @vitest-environment happy-dom
// 【追加 0.5301】表示についての注意書きは起動画面にまとめ、閲覧中の一太郎の文書の上には出さない (作者の決定 2026-12-16)。
// シートの案内と、読み取れなかった物の知らせは今までどおり出す
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { renderJtd } from '../../src/office-core/jtd-layout';

const page = { paperMm: [210, 297], marginsMm: [30, 30, 30, 30], charsPerLine: 40, linesPerPage: 40, fontPt: 10.5, columns: 1, colGapMm: 0, vertical: false, pageStart: 1, headers: [] };
const render = async (warnings: string[], sheetNote = '', formatted = true) => {
  const blocks = Object.assign([{ type: 'paragraph', runs: [{ text: '本文', style: {} }] }], { tabMm: null });
  const model: any = { formatted: formatted ? { page, blocks, fonts: new Map() } : null, blocks: [{ type: 'p', items: [{ text: '本文' }] }], boxes: [], images: [], vectors: [], anchors: [], snapTexts: [], warnings, stats: {} };
  const host = document.createElement('div');
  document.body.appendChild(host);
  try { await renderJtd(model, host, undefined, [], sheetNote); return host; } finally { host.remove(); }
};

describe('一太郎の文書の上の注意書き', () => {
  test.each([true, false])('知らせが無ければ何も出さない (書式あり %s)', async (fm) => {
    const host = await render([], '', fm);
    expect(host.querySelector('.jtd-note')).toBeNull();
    expect(host.textContent).not.toMatch(/再現していません|近似/);
  });
  test('読み取れなかった物の知らせとシートの案内は出す', async () => {
    const host = await render(['文字枠・図形のうち 2 個は対応していない形か壊れているため表示していません。'], 'この文書にはシートが 2 枚あります。');
    const n = host.querySelector('.jtd-note');
    expect(n?.textContent).toBe('この文書にはシートが 2 枚あります。 文字枠・図形のうち 2 個は対応していない形か壊れているため表示していません。');
  });
});

describe('起動画面の「表示について」', () => {
  const html = readFileSync('src/html/02-start-screen.html', 'utf8');
  test('対応ファイル形式の節にあり、参考表示と簡易表示を書いている', () => {
    const sec = html.slice(html.indexOf('id="qd-formats"'), html.indexOf('id="qd-env"'));
    expect(sec).toContain('表示について');
    expect(sec).toMatch(/一太郎・[^<]*DynaCAD[^<]*参考表示/);
    expect(sec).toMatch(/簡易表示に切り替える/);
  });
});
