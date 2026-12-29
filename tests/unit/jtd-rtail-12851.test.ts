// @vitest-environment happy-dom
// 【追加 0.12851】一太郎の右寄せの行の、末尾の全角の空白
import { describe, expect, test } from 'vitest';
import { renderJtd } from '../../src/office-core/jtd-layout';

const draw = async (align: string, text: string) => {
  const page = { paperMm: [210, 297], marginsMm: [20, 20, 20, 20], charsPerLine: 40, linesPerPage: 40, fontPt: 10.5, columns: 1, colGapMm: 0, vertical: false };
  const blocks = Object.assign([{ type: 'paragraph', align, runs: [{ text, style: {} }] }], { tabMm: null, lineMark: true });
  const model: any = { formatted: { page, blocks, fonts: new Map() }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], warnings: [], stats: {} };
  const host = document.createElement('div');
  document.body.appendChild(host);
  await renderJtd(model, host, null, null, '');
  host.remove();
  return (host.querySelector('.jtd-fp')!.textContent || '').replaceAll('\u200b', '');
};

describe('右寄せの行の末尾の空白', () => {
  test('末尾の全角の空白は残す', async () => {
    expect(await draw('right', 'あいう　　')).toBe('あいう　　');
  });
  test('半角の空白が混じる末尾と、中央寄せ・左寄せは、今までどおり描かない', async () => {
    expect(await draw('right', 'あいう ')).toBe('あいう');
    expect(await draw('right', 'あいう　 ')).toBe('あいう');
    expect(await draw('right', 'あいう 　')).toBe('あいう');
    expect(await draw('center', 'あいう　')).toBe('あいう');
    expect(await draw('left', 'あいう　')).toBe('あいう');
  });
});
