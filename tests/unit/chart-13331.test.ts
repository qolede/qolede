// 【追加 0.13331】値の軸の最小を指定した棒グラフの棒は、枠の下へはみ出さない
import { expect, test } from 'vitest';
import { chartSvg } from '../../src/office-core/odf-chart';

test('最小が 0 より大きい棒グラフ', () => {
  const svg = chartSvg({ kind: 'bar', horizontal: false, stacked: false, percent: false, lines: false, symbols: false, title: '', subtitle: '', xTitle: '', yTitle: '',
    legend: null, categories: ['a', 'b'], series: [{ name: 's', values: [60, 3], color: null, kind: null }], w: 0, h: 0, yMin: 50, yMax: 100 } as never, 480, 320);
  const frame = /<rect x="[^"]*" y="([^"]*)" width="[^"]*" height="([^"]*)" fill="none"/.exec(svg)!;
  const bottom = Number(frame[1]) + Number(frame[2]);
  const bars = [...svg.matchAll(/<rect x="[^"]*" y="([^"]*)" width="[^"]*" height="([^"]*)" fill="#/g)].map(m => Number(m[1]) + Number(m[2]));
  expect(bars.length).toBe(2);
  for (const b of bars) expect(b).toBeLessThanOrEqual(bottom + 0.01);
});
