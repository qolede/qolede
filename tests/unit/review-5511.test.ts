// @vitest-environment happy-dom
// 速さのレビュー 13 巡目 10 回目 (0.5511): Excel の縮小画像では、上から thumbPx までにかかる行 (と、その行にかかる結合の終わりまで) だけを作る
import { describe, expect, test } from 'vitest';
import { SheetView } from '../../src/office-core/common/sheet-view';

const fake = (heights: number[], merges: { r1: number; r2: number }[], thumbPx: number) => {
  const rowTop = [0]; const vr: number[] = [];
  let y = 20;
  heights.forEach((h, i) => { rowTop[i + 1] = y; if (h > 0) vr.push(i + 1); y += h; });
  return { vr, rowTop, thumbPx, sh: { merges } };
};
const thumbEnd = (o: object, end: number) => (SheetView.prototype as unknown as { _thumbEnd(this: object, e: number): number })._thumbEnd.call(o, end);
describe('SheetView._thumbEnd', () => {
  test('高さ 20 の行 400 行で、960 px までにかかる行だけ (最初の塊は越えない)', () => {
    const o = fake(Array(400).fill(20), [], 960);
    expect(thumbEnd(o, 400)).toBe(47);   // 上端 20 + 20 × 47 = 960 未満の行が 47 行
    expect(thumbEnd(o, 30)).toBe(30);
  });
  test('作った行にかかる結合は終わりの行まで作る。隠れた行 (高さ 0) は数えない', () => {
    const h = Array(400).fill(20); h[9] = 0;
    const o = fake(h, [{ r1: 30, r2: 60 }, { r1: 5, r2: 200 }, { r1: 300, r2: 310 }], 960);
    const e = thumbEnd(o, 390);
    expect(o.vr[e - 1]).toBe(200);
    expect(thumbEnd(o, 100)).toBe(100);
  });
  test('最初の行が thumbPx より下でも 1 行は作る', () => {
    expect(thumbEnd(fake([5000, 20], [], 10), 2)).toBe(1);
  });
});
