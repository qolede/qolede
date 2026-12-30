// @vitest-environment happy-dom
// 【追加 0.13241】種類 9 で 1 行の字数のある行は、字がすべて小さければ行の送りも縮む。入力はこの中で組み立てる
import { describe, expect, test } from 'vitest';
import { renderJtd } from '../../src/office-core/jtd/layout';

const page = { paperMm: [210, 297], marginsMm: [30, 30, 30, 30], charsPerLine: 40, linesPerPage: 40, fontPt: 10.5, columns: 1, colGapMm: 0, vertical: false, pageStart: 1, headers: [] };
const height = async (grid: number, texts: [string, number?][]) => {
  const runs = texts.map(([text, sizePt]) => ({ text, ...(sizePt ? { style: { sizePt } } : {}) }));
  const cell = { left: 0, right: 12, paragraphs: [{ type: 'paragraph', runs }] };
  const row = { cells: [cell], x0: 0, rules: [], ruled: false, lines: null, feed: { kind: 9, value: 1000 }, ...(grid ? { grid } : {}) };
  const blocks = [{ type: 'table', width: 12, rows: [row] }];
  const model: any = { formatted: { page, blocks, fonts: new Map() }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], snapTexts: [], warnings: [], stats: {} };
  const host = document.createElement('div');
  document.body.appendChild(host);
  await renderJtd(model, host, null, null, '');
  return parseFloat((host.querySelector('tr') as HTMLElement).style.height);
};
const mm = (pt: number) => pt * 25.4 / 72;

describe('表の行の送り (字がすべて小さい行)', () => {
  test('1 行の字数のある行は、小さい字に合わせて縮む', async () => {
    const std = await height(80, [['あ']]);
    expect(std - await height(80, [['あ', 8]])).toBeCloseTo(mm(2.5), 1);
    expect(std - await height(80, [['あ', 8], ['　 ']])).toBeCloseTo(mm(2.5), 1);   // 大きさの指定の無い空白は数えない
    expect(await height(80, [['あ', 8], ['い']])).toBeCloseTo(std, 2);   // 指定の無い字は標準の大きさ
  });
  test('1 行の字数が無い行と、見える字の無い行は今のまま', async () => {
    const std = await height(0, [['あ']]);
    expect(await height(0, [['あ', 8]])).toBeCloseTo(std, 2);
    expect(await height(80, [['　', 8]])).toBeCloseTo(await height(80, [['　']]), 2);
  });
});
