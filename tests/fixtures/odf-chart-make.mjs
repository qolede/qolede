// 【追加 0.854】OpenDocument のグラフの試験用の見本を作る (LibreOffice の書き方に合わせて手で組む。LibreOffice が無い PC でも作れる)
//   chartXml(kind, opts) : グラフの部品 (Object N/content.xml) の中身
//   odsWithCharts(list)  : グラフを埋め込んだ ods の ZIP (Buffer)
//   odcFile(kind, opts)  : 単独のグラフの odc の ZIP (Buffer)
// node tests/fixtures/odf-chart-make.mjs <出力フォルダ> で、見て確かめる用の chart.ods・bar.odc・chart.odt を書き出す。
import fs from 'node:fs';
import path from 'node:path';
import { buildZip } from './zip-make.mjs';

const NS = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" ' +
  'xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" ' +
  'xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" ' +
  'xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" ' +
  'xmlns:chart="urn:oasis:names:tc:opendocument:xmlns:chart:1.0" xmlns:office2="urn:oasis:names:tc:opendocument:xmlns:office:1.0"';
const B = (s) => Buffer.from(s, 'utf8');
const esc = (s) => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;');
const col = (i) => String.fromCharCode(65 + i);

/** kind: bar・line・circle・scatter・area。opts: { title, cats, series: [{ name, values, xs?, color? }], horizontal, stacked, percent, legend, xTitle, yTitle, w, h } */
export function chartXml(kind, o) {
  const cats = o.cats || [];
  const n = Math.max(cats.length, ...o.series.map(s => s.values.length));
  const styles = ['<style:style style:name="pa" style:family="chart"><style:chart-properties' + (o.horizontal ? ' chart:vertical="true"' : '') +
    (o.stacked ? ' chart:stacked="true"' : '') + (o.percent ? ' chart:percentage="true"' : '') + (kind === 'scatter' && !o.lines ? ' chart:lines="false"' : '') + '/></style:style>'];
  o.series.forEach((s, i) => { if (s.color) styles.push('<style:style style:name="s' + i + '" style:family="chart"><style:graphic-properties draw:fill-color="' + s.color + '" svg:stroke-color="' + s.color + '"/></style:style>'); });
  // 控えの表: 1 列目が項目 (散布図は x の値)、1 行目が系列の名前
  const head = '<table:table-header-rows><table:table-row><table:table-cell/>' + o.series.map(s => '<table:table-cell office:value-type="string"><text:p>' + esc(s.name) + '</text:p></table:table-cell>').join('') + '</table:table-row></table:table-header-rows>';
  const rows = [];
  for (let r = 0; r < n; r++) {
    const first = kind === 'scatter' ? '<table:table-cell office:value-type="float" office:value="' + (o.series[0].xs || [])[r] + '"><text:p>' + (o.series[0].xs || [])[r] + '</text:p></table:table-cell>'
      : '<table:table-cell office:value-type="string"><text:p>' + esc(cats[r] ?? '') + '</text:p></table:table-cell>';
    rows.push('<table:table-row>' + first + o.series.map(s => s.values[r] === null || s.values[r] === undefined ? '<table:table-cell/>' : '<table:table-cell office:value-type="float" office:value="' + s.values[r] + '"><text:p>' + s.values[r] + '</text:p></table:table-cell>').join('') + '</table:table-row>');
  }
  const last = n + 1;
  const series = o.series.map((s, i) => '<chart:series' + (s.color ? ' chart:style-name="s' + i + '"' : '') +
    ' chart:values-cell-range-address="local-table.$' + col(i + 1) + '$2:.$' + col(i + 1) + '$' + last + '" chart:label-cell-address="local-table.$' + col(i + 1) + '$1" chart:class="chart:' + kind + '">' +
    (kind === 'scatter' ? '<chart:domain table:cell-range-address="local-table.$A$2:.$A$' + last + '"/>' : '') + '</chart:series>').join('');
  return '<?xml version="1.0" encoding="UTF-8"?><office:document-content ' + NS + ' office:version="1.3"><office:automatic-styles>' + styles.join('') + '</office:automatic-styles>' +
    '<office:body><office:chart><chart:chart svg:width="' + (o.w || '16cm') + '" svg:height="' + (o.h || '9cm') + '" chart:class="chart:' + kind + '">' +
    (o.title ? '<chart:title><text:p>' + esc(o.title) + '</text:p></chart:title>' : '') +
    (o.legend === null ? '' : '<chart:legend chart:legend-position="' + (o.legend || 'end') + '"/>') +
    '<chart:plot-area chart:style-name="pa">' +
    '<chart:axis chart:dimension="x" chart:name="primary-x">' + (o.xTitle ? '<chart:title><text:p>' + esc(o.xTitle) + '</text:p></chart:title>' : '') +
    (kind === 'scatter' ? '' : '<chart:categories table:cell-range-address="local-table.$A$2:.$A$' + last + '"/>') + '</chart:axis>' +
    '<chart:axis chart:dimension="y" chart:name="primary-y">' + (o.yTitle ? '<chart:title><text:p>' + esc(o.yTitle) + '</text:p></chart:title>' : '') + '<chart:grid chart:class="major"/></chart:axis>' +
    series + '</chart:plot-area>' +
    '<table:table table:name="local-table"><table:table-header-columns><table:table-column/></table:table-header-columns><table:table-columns><table:table-column table:number-columns-repeated="' + o.series.length + '"/></table:table-columns>' +
    head + '<table:table-rows>' + rows.join('') + '</table:table-rows></table:table></chart:chart></office:chart></office:body></office:document-content>';
}
const objEntries = (list) => list.flatMap((c, i) => [{ name: 'Object ' + (i + 1) + '/content.xml', data: B(chartXml(c.kind, c)) }]);
/** 1 枚のシートに、グラフを縦に並べて埋め込んだ ods */
export function odsWithCharts(list) {
  const frames = list.map((c, i) => '<draw:frame svg:width="' + (c.w || '16cm') + '" svg:height="' + (c.h || '9cm') + '" svg:x="0.5cm" svg:y="' + (1 + i * 10) + 'cm"><draw:object xlink:href="./Object ' + (i + 1) + '"/><draw:image xlink:href="./ObjectReplacements/Object ' + (i + 1) + '"/></draw:frame>').join('');
  const content = '<?xml version="1.0" encoding="UTF-8"?><office:document-content ' + NS + '><office:body><office:spreadsheet><table:table table:name="グラフ">' +
    '<table:shapes>' + frames + '</table:shapes><table:table-row><table:table-cell office:value-type="string"><text:p>グラフの見本</text:p></table:table-cell></table:table-row></table:table></office:spreadsheet></office:body></office:document-content>';
  return buildZip([{ name: 'mimetype', data: B('application/vnd.oasis.opendocument.spreadsheet'), method: 0 }, { name: 'content.xml', data: B(content) }, ...objEntries(list)]);
}
/** 本文の中にグラフを置いた odt */
export function odtWithCharts(list) {
  const frames = list.map((c, i) => '<text:p><draw:frame text:anchor-type="as-char" svg:width="' + (c.w || '16cm') + '" svg:height="' + (c.h || '9cm') + '"><draw:object xlink:href="./Object ' + (i + 1) + '"/></draw:frame></text:p>').join('');
  const content = '<?xml version="1.0" encoding="UTF-8"?><office:document-content ' + NS + '><office:body><office:text><text:p>グラフの入った文書</text:p>' + frames + '</office:text></office:body></office:document-content>';
  return buildZip([{ name: 'mimetype', data: B('application/vnd.oasis.opendocument.text'), method: 0 }, { name: 'content.xml', data: B(content) }, ...objEntries(list)]);
}
/** スライドにグラフを置いた odp */
export function odpWithCharts(list) {
  const frames = list.map((c, i) => '<draw:frame svg:x="1cm" svg:y="1cm" svg:width="' + (c.w || '16cm') + '" svg:height="' + (c.h || '9cm') + '"><draw:object xlink:href="./Object ' + (i + 1) + '"/></draw:frame>').join('');
  const content = '<?xml version="1.0" encoding="UTF-8"?><office:document-content ' + NS + '><office:body><office:presentation><draw:page draw:name="グラフ">' + frames + '</draw:page></office:presentation></office:body></office:document-content>';
  return buildZip([{ name: 'mimetype', data: B('application/vnd.oasis.opendocument.presentation'), method: 0 }, { name: 'content.xml', data: B(content) }, ...objEntries(list)]);
}
/** 単独のグラフ (odc) */
export function odcFile(kind, o) {
  return buildZip([{ name: 'mimetype', data: B('application/vnd.oasis.opendocument.chart'), method: 0 }, { name: 'content.xml', data: B(chartXml(kind, o)) }]);
}
export const SAMPLES = [
  { kind: 'bar', title: '工種別の数量', cats: ['掘削', '盛土', '法面', '舗装'], series: [{ name: '計画', values: [120, 80, 45, 60] }, { name: '実績', values: [110, 85, 40, 30] }], xTitle: '工種', yTitle: '数量 (m³)' },
  { kind: 'line', title: '月別の出来高', cats: ['4月', '5月', '6月', '7月', '8月'], series: [{ name: '予定', values: [10, 25, 45, 70, 100] }, { name: '実績', values: [8, 20, 41, 66, null] }], legend: 'bottom' },
  { kind: 'circle', title: '費用の内訳', cats: ['材料費', '労務費', '機械費', '経費'], series: [{ name: '金額', values: [450, 300, 150, 100] }] },
  { kind: 'scatter', title: '強度と養生日数', series: [{ name: '供試体', values: [12.1, 18.5, 24.0, 27.2, 30.1], xs: [3, 7, 14, 21, 28] }], xTitle: '日数', yTitle: '強度 (N/mm²)' }
];
if (process.argv[1] && /odf-chart-make\.mjs$/.test(process.argv[1]) && process.argv[2]) {
  const out = process.argv[2];
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'chart.ods'), odsWithCharts(SAMPLES));
  fs.writeFileSync(path.join(out, 'chart.odt'), odtWithCharts(SAMPLES.slice(0, 2)));
  fs.writeFileSync(path.join(out, 'bar.odc'), odcFile('bar', { ...SAMPLES[0], horizontal: true, stacked: true }));
  fs.writeFileSync(path.join(out, 'pie.odc'), odcFile('circle', SAMPLES[2]));
  fs.writeFileSync(path.join(out, 'scatter.odc'), odcFile('scatter', SAMPLES[3]));
  fs.writeFileSync(path.join(out, 'area.odc'), odcFile('area', { ...SAMPLES[1], series: SAMPLES[1].series.map(x => ({ ...x, values: x.values.map(v => v ?? 0) })), stacked: true }));
  console.log('書き出した:', out);
}
