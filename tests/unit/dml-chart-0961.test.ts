// @vitest-environment happy-dom
// 【追加 0.961】Excel・Word のグラフ (DrawingML の c:chartSpace) を読んで描く (内蔵の読み取り = 簡易表示・グラフシート)
// 見本は tests/fixtures/dml-chart-make.mjs が Excel の書き方に合わせて手で組む
import { describe, expect, test } from 'vitest';
import { readDmlChart } from '../../src/office-core/dml-chart';
import { chartSvg } from '../../src/office-core/odf-chart';
// @ts-ignore 試験用の見本を作る道具 (.mjs)
import { SAMPLE_BAR, SAMPLE_PIE, chartSpaceXml } from '../fixtures/dml-chart-make.mjs';

const parse = (x: string) => x;   // 【変更 0.10101】部品の文字をそのまま渡す
const read = (o: unknown) => readDmlChart(parse(chartSpaceXml(o)), null);

describe('グラフの部品を読む', () => {
  test('棒: 題名・項目・系列の名前と値・色・軸の題名・凡例', () => {
    const c = read(SAMPLE_BAR)!;
    expect(c).toMatchObject({ kind: 'bar', title: '工種別の数量', xTitle: '工種', yTitle: '数量 (m³)', legend: 'end', horizontal: false, stacked: false, percent: false });
    expect(c.categories).toEqual(['掘削', '盛土', '法面', '舗装']);
    expect(c.series.map(s => [s.name, s.values])).toEqual([['計画', [120, 80, 45, 60]], ['実績', [110, 85, 40, 30]]]);
    expect(c.series[0].color).toBe('#4472C4');   // 書いていなければテーマの accent1
    expect(c.series[1].color).toBe('#C00000');
  });
  test('横・100% 積み上げ・凡例の位置・凡例なし', () => {
    expect(read({ ...SAMPLE_BAR, barDir: 'bar', grouping: 'percentStacked', legend: 'b' })).toMatchObject({ horizontal: true, stacked: true, percent: true, legend: 'bottom' });
    expect(read({ ...SAMPLE_BAR, grouping: 'stacked', legend: null })).toMatchObject({ stacked: true, percent: false, legend: null });
  });
  test('円: 自動の題名は系列の名前、点の色は accent を順に (dPt の色を優先)', () => {
    const c = read(SAMPLE_PIE)!;
    expect(c).toMatchObject({ kind: 'circle', title: '工事費の内訳', legend: 'bottom', xTitle: '', yTitle: '' });
    expect(c.series[0].pointColors).toEqual(['#4472C4', '#00B050', '#A5A5A5']);
    expect(read({ ...SAMPLE_PIE, kind: 'doughnut' })!.kind).toBe('ring');
    expect(read({ ...SAMPLE_PIE, title: undefined })!.title).toBe('');   // c:title が無ければ題名なし
  });
  test('折れ線: 点の印・線なし・空の値', () => {
    const c = read({ kind: 'line', cats: ['a', 'b', 'c'], series: [{ name: 'A', values: [1, null, 3], marker: 'none' }, { name: 'B', values: [2, 2, 2], noLine: true }] })!;
    expect(c.kind).toBe('line');
    expect(c.series[0].values).toEqual([1, null, 3]);
    expect(c.series[0].marks).toBe(false);
    expect(c.series[1].line).toBe(false);
  });
  test('散布図: x の値と、下の軸の題名', () => {
    const c = read({ kind: 'scatter', xTitle: '日数', yTitle: '沈下量', series: [{ name: '沈下', xs: [3, 7, 14], values: [1.2, 2.5, 3.1] }] })!;
    expect(c).toMatchObject({ kind: 'scatter', xTitle: '日数', yTitle: '沈下量' });
    expect(c.series[0].xs).toEqual([3, 7, 14]);
  });
  test('組み合わせ (棒と折れ線) は系列ごとの種類', () => {
    const c = read({ kind: 'combo', cats: ['4月', '5月'], series: [{ name: '出来高', values: [10, 20] }, { name: '累計', values: [10, 30] }] })!;
    expect(c.kind).toBe('bar');
    expect(c.series.map(s => s.kind)).toEqual([null, 'line']);
    expect(c.series[1].color).toBe('#ED7D31');
  });
  test('日付の項目は表示形式で文字にする', () => {
    const c = read({ kind: 'line', cats: [45383, 45413], catCode: 'm"月"d"日"', series: [{ name: 'A', values: [1, 2] }] })!;
    expect(c.categories).toEqual(['4月1日', '5月1日']);
  });
  test('グラフでない・系列の無い部品', () => {
    expect(readDmlChart(parse('<a/>'), null)).toBeNull();
    expect(readDmlChart(null, null)).toBeNull();
  });
  test('既定の色: 7 個目からは暗くした accent', () => {
    // 【変更 0.10101】chartAccent は rust/kernels に移したので、系列が 7 つのグラフの色で見る
    const c = read({ kind: 'bar', cats: ['a'], series: [1, 2, 3, 4, 5, 6, 7].map(i => ({ name: 'S' + i, values: [i] })) })!;
    expect(c.series[0].color).toBe('#4472C4');
    expect(c.series[6].color).not.toBe('#4472C4');
  });
  test('SVG に描ける', () => {
    const svg = chartSvg(read(SAMPLE_BAR)!, 480, 320);
    expect(svg).toContain('工種別の数量');
    expect(svg).toContain('#C00000');
  });
});

// xlsx・docx を開いて描く所は、試験用の DOM (happy-dom) では OOXML の名前空間が読めないので、煙試験 tests/regress/dml-chart-smoke.mjs で確かめる
