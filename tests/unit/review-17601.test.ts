// @vitest-environment happy-dom
// 速さと安定のレビュー (8 巡目) の直しの確かめ
import { describe, expect, test } from 'vitest';
import { xlsAxesFromStream } from '../../src/office-core/xls-axes';
import { strokeBox } from '../../src/office-core/visio/render';

const rec = (id: number, b: number[]) => [id & 255, id >> 8, b.length & 255, b.length >> 8, ...b];
/* グラフのシート 1 枚の流れ。値の札の指定の記録を links 件持つ */
function chart(links: number) {
  const head = rec(0x809, [0, 6, 5, 0]), bs = rec(0x85, [0, 0, 0, 0, 0, 0, 1, 0, 65]), eof = rec(0x0A, []);
  bs[4] = head.length + bs.length + eof.length;
  const text = new Array(30).fill(0); text[28] = 1;
  const out = [...head, ...bs, ...eof, ...rec(0x809, [0, 6, 0x20, 0]), ...rec(0x1025, text)];
  const link = rec(0x1027, [4, 0, 0, 0, 255, 255]);
  for (let i = 0; i < links; i++) out.push(...link);
  out.push(...eof);
  return new Uint8Array(out);
}

describe('.xls の値の札の指定', () => {
  test('記録が多くても、件数の 2 乗の時間をかけない', () => {
    const t = performance.now();
    const axes = xlsAxesFromStream(chart(40000));
    expect(performance.now() - t).toBeLessThan(1500);   // 直す前は 3.8 秒
    expect(axes.A![0]!.labelPos!.length).toBe(40000);
    expect(axes.A![0]!.labelPos![0]).toEqual([0, 'outEnd']);
  });
});

describe('Visio の二重線の型の範囲', () => {
  const has = (d: string, pts: [number, number][]) => {
    const b = strokeBox(d, 5)!;
    for (const [x, y] of pts) expect(x >= b.x && x <= b.x + b.width && y >= b.y && y <= b.y + b.height).toBe(true);
    return b;
  };
  test('直線は点を余白つきで囲み、ページ全体にはしない', () => {
    const b = has('M10.00 20.00L110.00 20.00', [[5, 15], [115, 25]]);
    expect(b.width).toBeLessThan(130);
    expect(b.height).toBeLessThan(30);
  });
  test('弧はふくらみも囲む (半径が足りないときも)', () => {
    has('M0.00 0.00A50.00 50.00 0 0 1 100.00 0.00', [[50, -50], [50, 50]]);
    has('M0.00 0.00A1.00 1.00 0 0 1 100.00 0.00', [[50, -50], [50, 50]]);
  });
  test('数でない座標は null (ページ全体を使う)', () => {
    expect(strokeBox('MNaN 0.00L1.00 1.00', 5)).toBeNull();
    expect(strokeBox('', 5)).toBeNull();
  });
});
