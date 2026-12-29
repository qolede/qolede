// 【追加 0.13701】値が枠の外の点の値の札は出さない (簡易表示のグラフ)
import { describe, expect, test } from 'vitest';
import { chartSvg, type OdfChart } from '../../src/office-core/odf-chart';

describe('枠の外の点の値の札', () => {
  test('折れ線: 枠の外の値は札も出さず、枠の中の値の札は出す', () => {
    const c = {
      kind: 'line', horizontal: false, stacked: false, percent: false, lines: true, symbols: true,
      categories: ['a', 'b', 'c'], title: '', yMin: 50, yMax: 100, subtitle: '', xTitle: '', yTitle: '',
      series: [{ name: 's', values: [61, 7, 83], xs: null, color: '#000000', kind: null, labels: { val: true } }],
    } as unknown as OdfChart;
    const svg = chartSvg(c, 400, 300);
    expect(svg).toContain('>61</text>');
    expect(svg).toContain('>83</text>');
    expect(svg).not.toContain('>7</text>');
  });
});
