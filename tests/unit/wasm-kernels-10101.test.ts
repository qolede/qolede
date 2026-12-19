// @vitest-environment happy-dom
// 【追加 0.10101】Office のグラフ (DrawingML の c:chartSpace) の読みを rust/kernels/src/dml_chart.rs にした (色は ooxml.rs の dml_color)。
// 結果 (OdfChart と、描けないときの種類の呼び名・題名) が 0.10100 の TypeScript (tests/unit/ref/dml-chart-ts.ts に凍結) と同じになるかを、
// 作った部品 (tests/unit/dml-chart-gen.ts) で比べる。回数は KERNELS_FUZZ。壊れた XML・CDATA・名前空間の接頭辞は happy-dom で読めないので Chromium で比べた
import { describe, expect, test } from 'vitest';
import { chartRelId, dmlChartRead, readDmlChart } from '../../src/office-core/dml-chart';
import * as Ref from './ref/dml-chart-ts';
import { canon, chartGen } from './dml-chart-gen';
import { patchHappyDom } from './xlsx-gen';

const N = Number(process.env.KERNELS_FUZZ || 400);

patchHappyDom();

function refRead(xml: string, theme: Parameters<typeof Ref.readDmlChart>[1]) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const root = doc.documentElement;
  const ok = !!root && root.localName !== 'parsererror' && root.localName !== 'html';
  let chart: unknown;
  try { chart = ok ? Ref.readDmlChart(doc, theme) : null; } catch { chart = 'ERR'; }
  return { chart, label: Ref.dmlChartLabel(ok ? doc : null) };
}
function newRead(xml: string, theme: Parameters<typeof Ref.readDmlChart>[1]) {
  const r = dmlChartRead(xml, theme);
  return { chart: r.bad ? 'ERR' : r.chart, label: { kind: r.kind, title: r.title } };
}

describe('Office のグラフの読みを rust/kernels に (0.10101)', () => {
  test('作ったグラフで 0.10100 の TypeScript と同じ', () => {
    let fails = 0, charts = 0, errs = 0, nulls = 0;
    const ex: string[] = [];
    for (let i = 0; i < N; i++) {
      const { xml, theme } = chartGen(10101 + i);
      const a = canon(refRead(xml, theme)), b = canon(newRead(xml, theme));
      if (a.includes('"chart":"ERR"')) errs++; else if (a.includes('"chart":null')) nulls++; else charts++;
      if (a !== b) { fails++; if (ex.length < 3) { let k = 0; while (a[k] === b[k]) k++; ex.push('i=' + i + ' ' + a.slice(Math.max(0, k - 200), k + 200) + '\n≠\n' + b.slice(Math.max(0, k - 200), k + 200) + '\n' + xml.slice(0, 3000)); } }
    }
    if (process.env.QD_DEBUG) console.log({ charts, nulls, errs });
    expect(ex).toEqual([]);
    expect(fails).toBe(0);
    expect(charts).toBeGreaterThan(N / 4);   // 読めるグラフ・グラフでない部品・例外になる部品のどれも試せている
    expect(nulls).toBeGreaterThan(N / 20);
    expect(errs).toBeGreaterThan(0);
  });
  test('項目の日付の表示形式・テーマの色・部品の無いとき', () => {
    const xml = '<chartSpace><chart><plotArea><lineChart><ser><cat><numRef><numCache><formatCode>yyyy/m/d</formatCode><ptCount val="3"/>'
      + '<pt idx="0"><v>45383</v></pt><pt idx="1"><v>x</v></pt></numCache></numRef></cat><val><numLit><ptCount val="2"/><pt idx="0"><v>1</v></pt></numLit></val></ser></lineChart></plotArea></chart></chartSpace>';
    const c = readDmlChart(xml, { colors: { accent1: '#010203' }, fonts: { majorLatin: null, majorEa: null, minorLatin: null, minorEa: null }, lineW: [] })!;
    expect(c.categories).toEqual(['2024/4/1', 'x', '']);
    expect(c.series[0].color).toBe('#010203');
    expect(readDmlChart(null, null)).toBeNull();
    expect(dmlChartRead('<x', null)).toEqual({ chart: null, bad: false, kind: 'グラフ', title: '' });
    expect(() => readDmlChart(xml.replace('<ptCount val="2"/>', '<ptCount val="1.5"/>'), null)).toThrow('グラフを読めませんでした');
  });
  test('グラフシートの関係 Id (シートの drawing・描画の部品の c:chart)', () => {
    const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    expect(chartRelId('<chartsheet xmlns:r="' + R + '"><sheetPr/><drawing r:id="rId1"/></chartsheet>', 0, 'a')).toBe('rId1');
    expect(chartRelId('<chartsheet><drawing id="rId1"/></chartsheet>', 0, 'a')).toBeNull();
    const dw = '<xdr:wsDr xmlns:xdr="x" xmlns:a="a" xmlns:r="' + R + '" xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"><xdr:graphicFrame><a:graphic><a:graphicData>'
      + '<chart r:id="rX"/><c:chart r:id="rId7"/></a:graphicData></a:graphic></xdr:graphicFrame></xdr:wsDr>';
    expect(chartRelId(dw, 1, 'b')).toBe('rId7');
    expect(() => chartRelId('<a', 0, 'xl/chartsheets/sheet1.xml')).toThrow('xl/chartsheets/sheet1.xml を読めませんでした');
  });
});
