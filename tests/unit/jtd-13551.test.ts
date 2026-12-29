// @vitest-environment happy-dom
// 【追加 0.13551】行取りの文書の表は、行の大きさが標準の字より小さい行の送りが詰まる。入力はこの中で組み立てる
import { expect, test } from 'vitest';
import { renderJtd } from '../../src/office-core/jtd-layout';

const page = { paperMm: [210, 297], marginsMm: [30, 30, 30, 30], charsPerLine: 40, linesPerPage: 40, fontPt: 10.5, columns: 1, colGapMm: 0, vertical: false, pageStart: 1, headers: [] };
const heights = async (lineGrid: boolean, rows: { runs: { text: string; style?: { sizePt: number } }[]; brPt?: number }[]) => {
  const table = { type: 'table', width: 12, rows: rows.map(p => ({ cells: [{ left: 0, right: 12, paragraphs: [{ type: 'paragraph', ...p }] }], x0: 0, rules: [], ruled: false, lines: null, feed: null })) };
  const model: any = { formatted: { page: { ...page, lineGrid }, blocks: [table], fonts: new Map() }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], snapTexts: [], warnings: [], stats: {} };
  const host = document.createElement('div');
  document.body.appendChild(host);
  await renderJtd(model, host, null, null, '');
  return [...host.querySelectorAll('tr')].map(tr => parseFloat((tr as HTMLElement).style.height));
};
const mm = (pt: number) => pt * 25.4 / 72;
const small = { runs: [{ text: 'あ', style: { sizePt: 7.5 } }] };

test('小さい字の行と、行の印が小さい空の行は、差の分だけ詰まる。大きさの分からない行は上の行と同じ', async () => {
  const [std, a, b, c] = await heights(true, [{ runs: [{ text: 'あ' }] }, small, { runs: [], brPt: 7.5 }, { runs: [] }]);
  expect(std! - a!).toBeCloseTo(mm(3), 1);
  expect([b, c]).toEqual([a, a]);
});
test('行取りでない文書は変えない', async () => {
  const [std, a] = await heights(false, [{ runs: [{ text: 'あ' }] }, { runs: [], brPt: 10.5 }]);
  expect(a).toBeCloseTo(std!, 2);
});
