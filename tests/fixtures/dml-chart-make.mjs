// 【追加 0.961】Excel・Word のグラフ (DrawingML の c:chartSpace) の試験用の見本を作る (Excel の書き方に合わせて手で組む)
//   chartSpaceXml(opts)  : グラフの部品 (xl/charts/chartN.xml・word/charts/chartN.xml) の中身
//   xlsxWithCharts()     : 表とグラフを置いたシート 1 枚と、グラフシート 1 枚の xlsx (Buffer)
//   docxWithChart()      : グラフを 1 つ置いた docx (Buffer)
// node tests/fixtures/dml-chart-make.mjs <出力フォルダ> で、見て確かめる用の chart.xlsx・chart.docx を書き出す。
import fs from 'node:fs';
import path from 'node:path';
import { buildZip } from './zip-make.mjs';

const B = (s) => Buffer.from(s, 'utf8');
const esc = (s) => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;');
const NS_C = 'xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const col = (i) => String.fromCharCode(65 + i);
const strCache = (vals) => '<c:strCache><c:ptCount val="' + vals.length + '"/>' + vals.map((v, i) => '<c:pt idx="' + i + '"><c:v>' + esc(v) + '</c:v></c:pt>').join('') + '</c:strCache>';
const numCache = (vals, code = 'General') => '<c:numCache><c:formatCode>' + esc(code) + '</c:formatCode><c:ptCount val="' + vals.length + '"/>' +
  vals.map((v, i) => v === null ? '' : '<c:pt idx="' + i + '"><c:v>' + v + '</c:v></c:pt>').join('') + '</c:numCache>';
const solid = (hex) => '<c:spPr><a:solidFill><a:srgbClr val="' + hex.replace('#', '') + '"/></a:solidFill></c:spPr>';
const lineSp = (hex, none) => '<c:spPr><a:ln w="28575">' + (none ? '<a:noFill/>' : '<a:solidFill><a:srgbClr val="' + hex.replace('#', '') + '"/></a:solidFill>') + '</a:ln></c:spPr>';
const title = (t) => t === undefined ? '' : t === '' ? '<c:title><c:overlay val="0"/></c:title>' :
  '<c:title><c:tx><c:rich><a:bodyPr/><a:p><a:r><a:t>' + esc(t) + '</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>';

/** グラフの部品。opts: { kind: bar|line|pie|doughnut|area|scatter|combo, title?, cats, series: [{ name, values, xs?, color?, noLine?, marker? }],
 *  barDir: col|bar, grouping, legend: r|b|t|l|null, xTitle, yTitle, catCode, points: [{ idx, color }] } */
export function chartSpaceXml(o) {
  const kind = o.kind || 'bar';
  const ser = (s, i, k) => {
    const sp = k === 'line' || k === 'scatter' ? (s.color || s.noLine ? lineSp(s.color || '#000000', s.noLine) : '') : (s.color ? solid(s.color) : '');
    const tx = '<c:tx><c:strRef><c:f>Sheet1!$' + col(i + 1) + '$1</c:f>' + strCache([s.name]) + '</c:strRef></c:tx>';
    const marker = s.marker ? '<c:marker><c:symbol val="' + s.marker + '"/></c:marker>' : '';
    const dpts = (o.points || []).map(p => '<c:dPt><c:idx val="' + p.idx + '"/><c:bubble3D val="0"/>' + solid(p.color) + '</c:dPt>').join('');
    const n = s.values.length;
    const range = (c) => 'Sheet1!$' + c + '$2:$' + c + '$' + (n + 1);
    if (k === 'scatter') {
      return '<c:ser><c:idx val="' + i + '"/><c:order val="' + i + '"/>' + tx + sp + marker +
        '<c:xVal><c:numRef><c:f>' + range('A') + '</c:f>' + numCache(s.xs) + '</c:numRef></c:xVal>' +
        '<c:yVal><c:numRef><c:f>' + range(col(i + 1)) + '</c:f>' + numCache(s.values) + '</c:numRef></c:yVal><c:smooth val="0"/></c:ser>';
    }
    const cat = o.catCode ? '<c:cat><c:numRef><c:f>' + range('A') + '</c:f>' + numCache(o.cats, o.catCode) + '</c:numRef></c:cat>'
      : '<c:cat><c:strRef><c:f>' + range('A') + '</c:f>' + strCache(o.cats) + '</c:strRef></c:cat>';
    return '<c:ser><c:idx val="' + i + '"/><c:order val="' + i + '"/>' + tx + sp + marker + dpts + cat +
      '<c:val><c:numRef><c:f>' + range(col(i + 1)) + '</c:f>' + numCache(s.values) + '</c:numRef></c:val></c:ser>';
  };
  const axIds = '<c:axId val="111"/><c:axId val="222"/>';
  const group = (k, list, start) => {
    const body = list.map((s, j) => ser(s, start + j, k)).join('');
    if (k === 'bar') return '<c:barChart><c:barDir val="' + (o.barDir || 'col') + '"/><c:grouping val="' + (o.grouping || 'clustered') + '"/><c:varyColors val="0"/>' + body + '<c:gapWidth val="150"/>' + (o.grouping && o.grouping !== 'clustered' ? '<c:overlap val="100"/>' : '') + axIds + '</c:barChart>';
    if (k === 'line') return '<c:lineChart><c:grouping val="' + (o.grouping || 'standard') + '"/><c:varyColors val="0"/>' + body + '<c:marker val="1"/>' + axIds + '</c:lineChart>';
    if (k === 'area') return '<c:areaChart><c:grouping val="' + (o.grouping || 'standard') + '"/><c:varyColors val="0"/>' + body + axIds + '</c:areaChart>';
    if (k === 'pie') return '<c:pieChart><c:varyColors val="1"/>' + body + '<c:firstSliceAng val="0"/></c:pieChart>';
    if (k === 'doughnut') return '<c:doughnutChart><c:varyColors val="1"/>' + body + '<c:firstSliceAng val="0"/><c:holeSize val="50"/></c:doughnutChart>';
    if (k === 'scatter') return '<c:scatterChart><c:scatterStyle val="lineMarker"/><c:varyColors val="0"/>' + body + axIds + '</c:scatterChart>';
    throw new Error(k);
  };
  let groups;
  if (kind === 'combo') groups = group('bar', o.series.slice(0, 1), 0) + group('line', o.series.slice(1), 1);
  else groups = group(kind, o.series, 0);
  const axTitle = (t) => t ? title(t) : '';
  const axes = kind === 'pie' || kind === 'doughnut' ? '' : kind === 'scatter'
    ? '<c:valAx><c:axId val="111"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/>' + axTitle(o.xTitle) + '<c:crossAx val="222"/></c:valAx>' +
      '<c:valAx><c:axId val="222"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="l"/>' + axTitle(o.yTitle) + '<c:crossAx val="111"/></c:valAx>'
    : '<c:catAx><c:axId val="111"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="' + (o.barDir === 'bar' ? 'l' : 'b') + '"/>' + axTitle(o.xTitle) + '<c:crossAx val="222"/></c:catAx>' +
      '<c:valAx><c:axId val="222"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="' + (o.barDir === 'bar' ? 'b' : 'l') + '"/>' + axTitle(o.yTitle) + '<c:majorGridlines/><c:crossAx val="111"/></c:valAx>';
  const legend = o.legend === null ? '' : '<c:legend><c:legendPos val="' + (o.legend || 'r') + '"/><c:overlay val="0"/></c:legend>';
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<c:chartSpace ' + NS_C + '><c:roundedCorners val="0"/><c:chart>' + title(o.title) +
    '<c:autoTitleDeleted val="' + (o.title === undefined ? '1' : '0') + '"/><c:plotArea><c:layout/>' + groups + axes + '</c:plotArea>' + legend +
    '<c:plotVisOnly val="1"/></c:chart></c:chartSpace>';
}

export const SAMPLE_BAR = { kind: 'bar', title: '工種別の数量', cats: ['掘削', '盛土', '法面', '舗装'], xTitle: '工種', yTitle: '数量 (m³)',
  series: [{ name: '計画', values: [120, 80, 45, 60] }, { name: '実績', values: [110, 85, 40, 30], color: '#C00000' }] };
export const SAMPLE_PIE = { kind: 'pie', title: '', cats: ['土工', '舗装', '構造物'], series: [{ name: '工事費の内訳', values: [50, 30, 20] }], points: [{ idx: 1, color: '#00B050' }], legend: 'b' };

const CT = (over) => '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
  '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
  over.map(([p, t]) => '<Override PartName="' + p + '" ContentType="' + t + '"/>').join('') + '</Types>';
const RELS = (list) => '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
  list.map(([id, type, target]) => '<Relationship Id="' + id + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/' + type + '" Target="' + target + '"/>').join('') + '</Relationships>';
const DRAWING = (anchor) => '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">' +
  anchor + '<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="2" name="グラフ 1"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr>' +
  '<xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart">' +
  '<c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="rId1"/>' +
  '</a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/>' + (anchor.startsWith('<xdr:twoCellAnchor') ? '</xdr:twoCellAnchor>' : '</xdr:absoluteAnchor>') + '</xdr:wsDr>';

const STYLES = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
  '<fonts count="1"><font><sz val="11"/><name val="游ゴシック"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs><cellStyles count="1"><cellStyle name="標準" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
/** 表とグラフを置いたシート「数量」と、グラフシート「円」の xlsx。
 *  noStyles: 書式の部品 (styles.xml) を入れない (表示用ライブラリが断るので、内蔵の読み取り = 簡易表示で開く。煙試験用) */
export function xlsxWithCharts(bar = SAMPLE_BAR, pie = SAMPLE_PIE, noStyles = false) {
  const rows = [['工種', ...bar.series.map(s => s.name)], ...bar.cats.map((c, i) => [c, ...bar.series.map(s => s.values[i])])];
  const cell = (v, r, c) => typeof v === 'number' ? '<c r="' + col(c) + (r + 1) + '"><v>' + v + '</v></c>' : '<c r="' + col(c) + (r + 1) + '" t="inlineStr"><is><t>' + esc(v) + '</t></is></c>';
  const sheet = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetData>' +
    rows.map((r, i) => '<row r="' + (i + 1) + '">' + r.map((v, j) => cell(v, i, j)).join('') + '</row>').join('') + '</sheetData><drawing r:id="rId1"/></worksheet>';
  const chartsheet = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<chartsheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetViews><sheetView workbookViewId="0"/></sheetViews><drawing r:id="rId1"/></chartsheet>';
  const wb = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' +
    '<sheet name="数量" sheetId="1" r:id="rId1"/><sheet name="円" sheetId="2" r:id="rId2"/></sheets></workbook>';
  const two = '<xdr:twoCellAnchor><xdr:from><xdr:col>4</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>1</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>11</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>16</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>';
  const abs = '<xdr:absoluteAnchor><xdr:pos x="0" y="0"/><xdr:ext cx="8670000" cy="6292000"/>';
  return buildZip([
    { name: '[Content_Types].xml', data: B(CT([['/xl/workbook.xml', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml'],
      ...(noStyles ? [] : [['/xl/styles.xml', 'application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml']]),
      ['/xl/worksheets/sheet1.xml', 'application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml'],
      ['/xl/chartsheets/sheet2.xml', 'application/vnd.openxmlformats-officedocument.spreadsheetml.chartsheet+xml'],
      ['/xl/drawings/drawing1.xml', 'application/vnd.openxmlformats-officedocument.drawing+xml'], ['/xl/drawings/drawing2.xml', 'application/vnd.openxmlformats-officedocument.drawing+xml'],
      ['/xl/charts/chart1.xml', 'application/vnd.openxmlformats-officedocument.drawingml.chart+xml'], ['/xl/charts/chart2.xml', 'application/vnd.openxmlformats-officedocument.drawingml.chart+xml']])) },
    { name: '_rels/.rels', data: B(RELS([['rId1', 'officeDocument', 'xl/workbook.xml']])) },
    { name: 'xl/workbook.xml', data: B(wb) },
    { name: 'xl/_rels/workbook.xml.rels', data: B(RELS([['rId1', 'worksheet', 'worksheets/sheet1.xml'], ['rId2', 'chartsheet', 'chartsheets/sheet2.xml'], ...(noStyles ? [] : [['rId3', 'styles', 'styles.xml']])])) },
    ...(noStyles ? [] : [{ name: 'xl/styles.xml', data: B(STYLES) }]),
    { name: 'xl/worksheets/sheet1.xml', data: B(sheet) },
    { name: 'xl/worksheets/_rels/sheet1.xml.rels', data: B(RELS([['rId1', 'drawing', '../drawings/drawing1.xml']])) },
    { name: 'xl/chartsheets/sheet2.xml', data: B(chartsheet) },
    { name: 'xl/chartsheets/_rels/sheet2.xml.rels', data: B(RELS([['rId1', 'drawing', '../drawings/drawing2.xml']])) },
    { name: 'xl/drawings/drawing1.xml', data: B(DRAWING(two)) },
    { name: 'xl/drawings/_rels/drawing1.xml.rels', data: B(RELS([['rId1', 'chart', '../charts/chart1.xml']])) },
    { name: 'xl/drawings/drawing2.xml', data: B(DRAWING(abs)) },
    { name: 'xl/drawings/_rels/drawing2.xml.rels', data: B(RELS([['rId1', 'chart', '../charts/chart2.xml']])) },
    { name: 'xl/charts/chart1.xml', data: B(chartSpaceXml(bar)) },
    { name: 'xl/charts/chart2.xml', data: B(chartSpaceXml(pie)) }
  ]);
}

/** 本文の段落とグラフ 1 つの docx。pad: 本文の後ろに足す段落の数 (本文が 1 MB を超えると内蔵の読み取り = 簡易表示で開く。煙試験用) */
export function docxWithChart(pad = 0, o = { kind: 'line', title: '月別の出来高', cats: ['4月', '5月', '6月', '7月'], legend: 'b', series: [{ name: '計画', values: [10, 25, 45, 70] }, { name: '実績', values: [8, 20, 41, 66] }] }) {
  const doc = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
    'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><w:body>' +
    '<w:p><w:r><w:t>出来高の推移</w:t></w:r></w:p>' +
    '<w:p><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="5486400" cy="3200400"/><wp:docPr id="1" name="グラフ 1"/>' +
    '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rId9"/></a:graphicData></a:graphic>' +
    '</wp:inline></w:drawing></w:r></w:p>' + Array.from({ length: pad }, (_, i) => '<w:p><w:r><w:t>埋め草の段落 ' + i + '。' + 'あいうえお'.repeat(10) + '</w:t></w:r></w:p>').join('') + '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>';
  return buildZip([
    { name: '[Content_Types].xml', data: B(CT([['/word/document.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml'],
      ['/word/charts/chart1.xml', 'application/vnd.openxmlformats-officedocument.drawingml.chart+xml']])) },
    { name: '_rels/.rels', data: B(RELS([['rId1', 'officeDocument', 'word/document.xml']])) },
    { name: 'word/document.xml', data: B(doc) },
    { name: 'word/_rels/document.xml.rels', data: B(RELS([['rId9', 'chart', 'charts/chart1.xml']])) },
    { name: 'word/charts/chart1.xml', data: B(chartSpaceXml(o)) }
  ]);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname) && process.argv[2]) {
  fs.mkdirSync(process.argv[2], { recursive: true });
  fs.writeFileSync(path.join(process.argv[2], 'chart.xlsx'), xlsxWithCharts());
  fs.writeFileSync(path.join(process.argv[2], 'chart.docx'), docxWithChart());
  console.log('chart.xlsx・chart.docx → ' + process.argv[2]);
}
