// 【追加 0.13721】簡易表示の散布図で、横軸の最小・最大の指定を使う
import { describe, expect, it } from 'vitest';
import { chartSvg, type OdfChart } from '../../src/office-core/odf-chart.ts';

const base: OdfChart = {
  kind: 'scatter', horizontal: false, stacked: false, percent: false, lines: false, symbols: true,
  title: '', subtitle: '', xTitle: '', yTitle: '', legend: null, categories: ['1', '2', '3'], w: 400, h: 300,
  series: [{ name: 's', values: [1, 2, 3], xs: [2, 5, 8], color: null, kind: null }]
};
const texts = (s: string) => [...s.matchAll(/>([^<>]*)<\/text>/g)].map(m => m[1]);

describe('散布図の横軸の指定', () => {
  it('指定が無ければ値から決める', () => {
    expect(texts(chartSvg(base, 400, 300))).not.toContain('30');
  });
  it('最小・最大の指定どおりの目盛りにする', () => {
    const t = texts(chartSvg({ ...base, xMin: 0, xMax: 30 }, 400, 300));
    expect(t).toContain('30');
    expect(t).toContain('0');
  });
  it('範囲の外の点は描かない', () => {
    const n = (s: string) => (s.match(/width="6" height="6"/g) || []).length;
    expect(n(chartSvg(base, 400, 300))).toBe(3);
    expect(n(chartSvg({ ...base, xMin: 4, xMax: 10 }, 400, 300))).toBe(2);
  });
});
