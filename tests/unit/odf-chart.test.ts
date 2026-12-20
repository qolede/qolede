// @vitest-environment happy-dom
// 【追加 0.854】OpenDocument のグラフ (odc と、ods・odt・odp に埋め込んだグラフ) の読み取りと SVG の試験。
// 見本は tests/fixtures/odf-chart-make.mjs が LibreOffice の書き方に合わせて手で組む (LibreOffice の無い PC でも走る)
import { describe, expect, test } from 'vitest';
import { OfficeCore } from '../../src/office-core/index';
import { chartRange, chartSvg, readOdfChart } from '../../src/office-core/odf-chart';
import { niceScale } from './ref/odf-chart-12404-ts';   // 【変更 0.12404】目盛りは Rust (chart_svg.rs) の中だけになった。凍結した TypeScript で考え方を確かめる
// @ts-ignore 試験用の見本を作る道具 (.mjs)
import { SAMPLES, chartXml, odcFile, odpWithCharts, odsWithCharts, odtWithCharts } from '../fixtures/odf-chart-make.mjs';

const ab = (b: Buffer) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
const parse = (x: string) => new DOMParser().parseFromString(x, 'application/xml');

describe('小道具', () => {
  test('範囲の番地と目盛り', () => {
    expect(chartRange('local-table.$B$2:.$B$5')).toEqual({ r1: 1, c1: 1, r2: 4, c2: 1 });
    expect(chartRange("'表 1'.A1")).toEqual({ r1: 0, c1: 0, r2: 0, c2: 0 });
    expect(chartRange('')).toBeNull();
    expect(niceScale(0, 120).ticks).toEqual([0, 50, 100, 150]);
    expect(niceScale(12.1, 30.1)).toMatchObject({ lo: 10, hi: 35, step: 5 });
    expect(niceScale(5, 5).lo).toBe(0);
  });
});

describe('グラフを読む', () => {
  test('棒: 項目・系列の名前と値・軸の題名・凡例', () => {
    const c = readOdfChart(parse(chartXml('bar', SAMPLES[0])), null);
    expect(c).toMatchObject({ kind: 'bar', title: '工種別の数量', xTitle: '工種', yTitle: '数量 (m³)', legend: 'end', horizontal: false, stacked: false });
    expect(c!.categories).toEqual(['掘削', '盛土', '法面', '舗装']);
    expect(c!.series.map(s => [s.name, s.values])).toEqual([['計画', [120, 80, 45, 60]], ['実績', [110, 85, 40, 30]]]);
    expect(Math.round(c!.w)).toBe(605);   // 16cm
  });
  test('横・積み上げ・100%・空の値・散布図の x・色', () => {
    const h = readOdfChart(parse(chartXml('bar', { ...SAMPLES[0], horizontal: true, percent: true, series: [{ name: 'A', values: [1, 2], color: '#123456' }] })), null);
    expect(h).toMatchObject({ horizontal: true, stacked: true, percent: true });
    expect(h!.series[0].color).toBe('#123456');
    const l = readOdfChart(parse(chartXml('line', SAMPLES[1])), null);
    expect(l!.series[1].values).toEqual([8, 20, 41, 66, null]);
    expect(l!.legend).toBe('bottom');
    const s = readOdfChart(parse(chartXml('scatter', SAMPLES[3])), null);
    expect(s!.series[0].xs).toEqual([3, 7, 14, 21, 28]);
    expect(s!.lines).toBe(false);
  });
  test('SVG: 形ごとの要素の数と文字', () => {
    const svg = (k: string, i: number) => chartSvg(readOdfChart(parse(chartXml(k, SAMPLES[i])), null)!, 480, 320);
    const bar = svg('bar', 0);
    expect((bar.match(/<rect x="[\d.]+" y="[\d.]+" width="[\d.]+" height="[\d.]+" fill="#(004586|FF420E)"/g) || []).length).toBe(10);   // 棒 8 + 凡例の印 2
    expect(bar).toContain('工種別の数量');
    expect(svg('line', 1)).toMatch(/<polyline/);
    expect((svg('circle', 2).match(/<path /g) || []).length).toBe(4);
    expect((svg('scatter', 3).match(/width="6" height="6"/g) || []).length).toBe(5);
    expect(bar).not.toMatch(/<script|onload/i);
    // 文字は逃がす (細工した題名で SVG が壊れない)
    expect(chartSvg(readOdfChart(parse(chartXml('bar', { ...SAMPLES[0], title: '<a>&"' })), null)!, 300, 200)).toContain('&lt;a&gt;&amp;&quot;');
  });
});

describe('ファイルで開く', () => {
  test('odc は用紙 1 枚の文書', async () => {
    const buf = ab(odcFile('circle', SAMPLES[2]));
    expect((await OfficeCore.sniff(buf) as any).odf).toBe('odc');
    const doc: any = await OfficeCore.open(new File([buf], 'a.odc'), buf);
    try {
      expect([doc.kind, doc.format]).toEqual(['word', 'odc']);
      const host = document.createElement('div');
      await doc.render(host);
      expect(doc.pages).toBe(1);
      expect(host.querySelectorAll('img').length).toBe(1);
    } finally { doc.destroy(); }
  });
  test('ods のシートに埋め込んだ 4 つのグラフは、SVG の図になる', async () => {
    const buf = ab(odsWithCharts(SAMPLES));
    const doc: any = await OfficeCore.open(new File([buf], 'a.ods'), buf);
    try {
      const sh = await doc.sheets[0].load();
      expect(sh.drawings.length).toBe(4);
      for (const d of sh.drawings) expect(d.pic.kind).toBe('svg');
    } finally { doc.destroy(); }
  });
  test('odp のスライドの中のグラフも図になる', async () => {
    const buf = ab(odpWithCharts([SAMPLES[2]]));
    const doc: any = await OfficeCore.open(new File([buf], 'a.odp'), buf);
    try {
      expect(doc.stats.images).toBe(1);
      const host = document.createElement('div');
      await doc.render(host);
      expect(host.querySelectorAll('section.ofd-page img').length).toBe(1);
    } finally { doc.destroy(); }
  });
  test('odt の本文の中のグラフも図になる', async () => {
    const buf = ab(odtWithCharts(SAMPLES.slice(0, 2)));
    const doc: any = await OfficeCore.open(new File([buf], 'a.odt'), buf);
    try {
      expect(doc.stats.images).toBe(2);
      const host = document.createElement('div');
      await doc.render(host);
      expect(host.querySelectorAll('img.ofd-docimg').length).toBe(2);
    } finally { doc.destroy(); }
  });
});

// LibreOffice で作った見本 (tests/fixtures/lo-samples.py が 電子成果品ビューワー/ODF見本/lo に作る)。無ければ飛ばす
import fs from 'node:fs';
import path from 'node:path';
const LO = path.resolve(__dirname, '../../../ODF見本/lo');
describe.skipIf(!fs.existsSync(path.join(LO, 'chart.ods')))('LibreOffice の見本 (ODF見本/lo)', () => {
  test('元のシートの番地で書かれた 4 つのグラフを、控えの表の desc の対応で読む', async () => {
    const u8 = fs.readFileSync(path.join(LO, 'chart.ods'));
    const ab = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer;
    const doc: any = await OfficeCore.open(new File([ab], 'chart.ods'), ab);
    try {
      const sh = await doc.sheets[0].load();
      expect(sh.drawings.length).toBe(4);
      for (const d of sh.drawings) expect(d.pic.kind).toBe('svg');
    } finally { doc.destroy(); }
  });
});
