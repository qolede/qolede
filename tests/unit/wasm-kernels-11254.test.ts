// 【追加 0.11254】グラフの SVG の文字列 (chartSvg) を rust/kernels/src/chart_svg.rs にした。
// 0.11253 の TypeScript (tests/unit/ref/odf-chart-11254-ts.ts に凍結) と、乱数のグラフ (棒・折れ線・面・円・散布図、横・積み上げ・割合、凡例・題名・第 2 軸・
// データラベル・空のセル・値の軸の固定・点の間引き) で、出てきた文字列が 1 文字も違わないかを比べる
import { describe, expect, test } from 'vitest';
import { chartSvg } from '../../src/office-core/odf/chart';
import type { OdfChart, ChartSeries } from '../../src/office-core/odf/chart';
import { chartSvg as refSvg } from './ref/odf-chart-11254-ts';

let seed = Number(process.env.KERNELS_SEED || 20261223);
const r = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
const ri = (n: number) => Math.floor(r() * n);
const pick = <T,>(a: T[]): T => a[ri(a.length)];
const N = Number(process.env.KERNELS_FUZZ || 600);
const NAMES = ['売上', 'Sales & <Cost>', '"quote"', '東京', '大阪 (Osaka)', 'A', '', '日本語のとても長い系列の名前', '𠮷野家', 'x'];

function num(): number {
  const k = ri(10);
  if (k === 0) return 0;
  if (k === 1) return ri(2000) - 1000;
  if (k === 2) return (r() - 0.5) * 1e7;
  if (k === 3) return r() * 1e-3;
  if (k === 4) return Math.round(r() * 100000) / 100;
  if (k === 5) return 0.1 + 0.2;
  if (k === 6) return (1000 + ri(5000)) + ri(1000) / 1000;   // 小数 3 桁 (ICU の丸めの境目)
  if (k === 7) return (ri(9) * 1000 + 1000 + ri(100) / 100) + 0.005;
  return Math.round((r() - 0.3) * 200 * 100) / 100;
}
function series(n: number, kinds: (string | null)[]): ChartSeries {
  const len = r() < 0.1 ? Math.max(0, n + ri(5) - 2) : n;
  const s: ChartSeries = {
    name: pick(NAMES), values: Array.from({ length: len }, () => r() < 0.1 ? null : num()), xs: null,
    color: r() < 0.4 ? pick(['#ff0000', '#00ff00', '#123456']) : null, kind: pick(kinds),
  };
  if (r() < 0.3) s.xs = Array.from({ length: Math.max(0, n + ri(3) - 1) }, () => r() < 0.1 ? null : num());
  if (r() < 0.2) s.marks = r() < 0.5;
  if (r() < 0.2) s.line = r() < 0.5;
  if (r() < 0.2) s.stack = r() < 0.5;
  if (r() < 0.2) s.axis2 = true;
  if (r() < 0.3) s.labels = { val: r() < 0.6, pct: r() < 0.4, cat: r() < 0.3, ser: r() < 0.3 };
  return s;
}
function chart(): OdfChart {
  const kind = pick(['bar', 'line', 'area', 'circle', 'ring', 'scatter', 'bubble', 'bar', 'line']);
  const n = ri(12) + (r() < 0.05 ? 0 : 1);
  const c: OdfChart = {
    kind, horizontal: r() < 0.25, stacked: r() < 0.3, percent: r() < 0.15, lines: r() < 0.6, symbols: r() < 0.4,
    title: r() < 0.5 ? pick(NAMES) : '', subtitle: r() < 0.2 ? pick(NAMES) : '', xTitle: r() < 0.3 ? pick(NAMES) : '', yTitle: r() < 0.3 ? pick(NAMES) : '',
    legend: pick([null, 'start', 'end', 'top', 'bottom', 'bottom']),
    categories: Array.from({ length: n + (r() < 0.1 ? 2 : 0) }, (_, i) => r() < 0.1 ? '' : pick(NAMES) + (r() < 0.5 ? String(i) : '')),
    series: Array.from({ length: ri(5) + (r() < 0.05 ? 0 : 1) }, () => series(n, kind === 'bar' || kind === 'line' ? [null, null, 'bar', 'line', 'area'] : [null])),
    w: r() < 0.5 ? 0 : 200 + ri(600), h: r() < 0.5 ? 0 : 150 + ri(400),
  };
  if (r() < 0.1) c.seriesAll = c.series.length + 1 + ri(100);
  if (r() < 0.25) c.yMin = pick([-50, 0, 10, NaN, Infinity]);
  if (r() < 0.25) c.yMax = pick([100, 500, 5, 0, NaN]);
  if (r() < 0.3) c.blanks = pick(['gap', 'zero', 'span']);
  if (r() < 0.2) c.y2Title = pick(NAMES);
  if (r() < 0.2) c.yRev = true;
  if (r() < 0.2) c.xRev = true;
  if (r() < 0.2) c.catRev = true;
  if (r() < 0.2) c.y2Rev = true;
  if (r() < 0.2) c.xFar = true;
  if (r() < 0.2) c.yFar = true;
  if (r() < 0.15) c.xAtMax = true;
  if (r() < 0.15) c.xAtMin = true;
  if (r() < 0.2) c.xEnd = true;
  if (r() < 0.2) c.yEnd = true;
  if ((kind === 'circle' || kind === 'ring') && c.series[0]) c.series[0].pointColors = Array.from({ length: ri(n + 1) }, () => r() < 0.5 ? '#abcdef' : null);
  return c;
}
describe('グラフの SVG を rust/kernels に (0.11254)', () => {
  test('乱数のグラフで 0.11253 の TypeScript と同じ文字列', () => {
    for (let t = 0; t < N; t++) {
      const c = chart(), w = pick([0, 320, 480, 640, 40, 1000.5]), h = pick([0, 240, 320, 30, 700]);
      const a = refSvg(c, w, h), b = chartSvg(c, w, h);
      if (a !== b) { let i = 0; while (a[i] === b[i]) i++; throw new Error('違い t=' + t + ' kind=' + c.kind + ' @' + i + '\nref: ' + a.slice(Math.max(0, i - 80), i + 80) + '\nnew: ' + b.slice(Math.max(0, i - 80), i + 80) + '\n' + JSON.stringify(c).slice(0, 600)); }
    }
  });
  test('点が多いグラフは間引いて同じ', () => {
    for (const kind of ['bar', 'line', 'scatter', 'circle']) {
      const n = 30000;
      const c: OdfChart = { kind, horizontal: false, stacked: false, percent: false, lines: true, symbols: false, title: 't', subtitle: '', xTitle: '', yTitle: '', legend: 'bottom',
        categories: Array.from({ length: n }, (_, i) => 'c' + i), series: [series(n, [null]), series(n, [null])], w: 0, h: 0 };
      const a = refSvg(c, 600, 400), b = chartSvg(c, 600, 400);
      if (a !== b) { let i = 0; while (a[i] === b[i]) i++; throw new Error('違い ' + kind + ' @' + i + '\nref: ' + a.slice(Math.max(0, i - 120), i + 80) + '\nnew: ' + b.slice(Math.max(0, i - 120), i + 80)); }
    }
  });
});
