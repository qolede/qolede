// 【追加 0.1106】表示用ライブラリに渡す部品 (数式・Excel 2016 からのグラフ) の煙試験の見本を作る。
//   docxWithMath()   : 数式 (OMML) を 2 つ置いた docx (Buffer)
//   xlsxWithFunnel() : じょうごグラフ (chartEx) を置いた xlsx (Buffer)
// node tests/fixtures/ooxml-extras-make.mjs <出力フォルダ> で、見て確かめる用の math.docx・funnel.xlsx を書き出す。
import fs from 'node:fs';
import path from 'node:path';
import { buildZip } from './zip-make.mjs';

const B = (s) => Buffer.from(s, 'utf8');
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const CT = (over) => XML + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
  '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
  over.map(([p, t]) => '<Override PartName="' + p + '" ContentType="' + t + '"/>').join('') + '</Types>';
const RELS = (list) => XML + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
  list.map(([id, type, target]) => '<Relationship Id="' + id + '" Type="' + (type.startsWith('http') ? type : 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/' + type) + '" Target="' + target + '"/>').join('') + '</Relationships>';
const r = (t) => '<m:r><m:t>' + t + '</m:t></m:r>';

/** 本文の段落と、別行立ての数式 2 つ (分数と上付き・根号と総和) の docx */
export function docxWithMath() {
  const eq1 = '<m:oMathPara><m:oMath>' + r('V=') + '<m:f><m:num>' + r('π') + '<m:sSup><m:e>' + r('d') + '</m:e><m:sup>' + r('2') + '</m:sup></m:sSup></m:num><m:den>' + r('4') + '</m:den></m:f>' + r('L') + '</m:oMath></m:oMathPara>';
  const eq2 = '<m:oMathPara><m:oMath>' + r('σ=') + '<m:rad><m:radPr><m:degHide m:val="1"/></m:radPr><m:deg/><m:e><m:f><m:num><m:nary><m:naryPr><m:chr m:val="∑"/></m:naryPr><m:sub>' + r('i=1') + '</m:sub><m:sup>' + r('n') + '</m:sup><m:e><m:sSup><m:e><m:d><m:e><m:sSub><m:e>' + r('x') + '</m:e><m:sub>' + r('i') + '</m:sub></m:sSub>' + r('−') + '<m:acc><m:accPr><m:chr m:val="̅"/></m:accPr><m:e>' + r('x') + '</m:e></m:acc></m:e></m:d></m:e><m:sup>' + r('2') + '</m:sup></m:sSup></m:e></m:nary></m:num><m:den>' + r('n') + '</m:den></m:f></m:e></m:rad></m:oMath></m:oMathPara>';
  const doc = XML + '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"><w:body>' +
    '<w:p><w:r><w:t>杭の体積と、測定値のばらつき</w:t></w:r></w:p><w:p>' + eq1 + '</w:p><w:p><w:r><w:t>標準偏差は次の式による。</w:t></w:r></w:p><w:p>' + eq2 + '</w:p>' +
    '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>';
  return buildZip([
    { name: '[Content_Types].xml', data: B(CT([['/word/document.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml']])) },
    { name: '_rels/.rels', data: B(RELS([['rId1', 'officeDocument', 'word/document.xml']])) },
    { name: 'word/document.xml', data: B(doc) },
  ]);
}

export const FUNNEL = { cats: ['申請', '受付', '審査', '承認'], values: [120, 90, 55, 30] };
/** シート「件数」に表と、じょうごグラフ (cx:chart、Excel 2016 から) を置いた xlsx。Excel が書くのと同じく mc:AlternateContent で包む */
export function xlsxWithFunnel(o = FUNNEL) {
  const n = o.cats.length;
  const cell = (v, ref) => typeof v === 'number' ? '<c r="' + ref + '"><v>' + v + '</v></c>' : '<c r="' + ref + '" t="inlineStr"><is><t>' + v + '</t></is></c>';
  const rows = [['段階', '件数'], ...o.cats.map((c, i) => [c, o.values[i]])];
  const sheet = XML + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetData>' +
    rows.map((row, i) => '<row r="' + (i + 1) + '">' + cell(row[0], 'A' + (i + 1)) + cell(row[1], 'B' + (i + 1)) + '</row>').join('') + '</sheetData><drawing r:id="rId1"/></worksheet>';
  const wb = XML + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="件数" sheetId="1" r:id="rId1"/></sheets></workbook>';
  const styles = XML + '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="1"><font><sz val="11"/><name val="游ゴシック"/></font></fonts>' +
    '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs></styleSheet>';
  const drawing = XML + '<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">' +
    '<xdr:twoCellAnchor><xdr:from><xdr:col>3</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>1</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>10</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>18</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>' +
    '<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice xmlns:cx1="http://schemas.microsoft.com/office/drawing/2015/9/8/chartex" Requires="cx1">' +
    '<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="2" name="グラフ 1"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm>' +
    '<a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/drawing/2014/chartex"><cx:chart xmlns:cx="http://schemas.microsoft.com/office/drawing/2014/chartex" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="rId1"/></a:graphicData></a:graphic></xdr:graphicFrame>' +
    '</mc:Choice><mc:Fallback><xdr:sp macro="" textlink=""><xdr:nvSpPr><xdr:cNvPr id="3" name="代わり"/><xdr:cNvSpPr><a:spLocks noTextEdit="1"/></xdr:cNvSpPr></xdr:nvSpPr><xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="4000000" cy="3000000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr>' +
    '<xdr:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="ja-JP"/><a:t>このグラフは、お使いのバージョンの Excel では利用できません。</a:t></a:r></a:p></xdr:txBody></xdr:sp></mc:Fallback></mc:AlternateContent>' +
    '<xdr:clientData/></xdr:twoCellAnchor></xdr:wsDr>';
  const pts = (vals) => vals.map((v, i) => '<cx:pt idx="' + i + '">' + v + '</cx:pt>').join('');
  const chart = XML + '<cx:chartSpace xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:cx="http://schemas.microsoft.com/office/drawing/2014/chartex">' +
    '<cx:chartData><cx:data id="0"><cx:strDim type="cat"><cx:f>件数!$A$2:$A$' + (n + 1) + '</cx:f><cx:lvl ptCount="' + n + '">' + pts(o.cats) + '</cx:lvl></cx:strDim>' +
    '<cx:numDim type="val"><cx:f>件数!$B$2:$B$' + (n + 1) + '</cx:f><cx:lvl ptCount="' + n + '" formatCode="General">' + pts(o.values) + '</cx:lvl></cx:numDim></cx:data></cx:chartData>' +
    '<cx:chart><cx:title pos="t" align="ctr" overlay="0"><cx:tx><cx:txData><cx:v>手続きの件数</cx:v></cx:txData></cx:tx></cx:title><cx:plotArea><cx:plotAreaRegion>' +
    '<cx:series layoutId="funnel" uniqueId="{00000000-0001-0000-0000-000000000000}"><cx:tx><cx:txData><cx:f>件数!$B$1</cx:f><cx:v>件数</cx:v></cx:txData></cx:tx>' +
    '<cx:spPr><a:solidFill><a:srgbClr val="4472C4"/></a:solidFill></cx:spPr><cx:dataLabels pos="ctr"><cx:visibility seriesName="0" categoryName="0" value="1"/></cx:dataLabels><cx:dataId val="0"/></cx:series>' +
    '</cx:plotAreaRegion><cx:axis id="0"><cx:catScaling gapWidth="0.06"/><cx:tickLabels/></cx:axis></cx:plotArea></cx:chart></cx:chartSpace>';
  return buildZip([
    { name: '[Content_Types].xml', data: B(CT([['/xl/workbook.xml', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml'],
      ['/xl/styles.xml', 'application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml'],
      ['/xl/worksheets/sheet1.xml', 'application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml'],
      ['/xl/drawings/drawing1.xml', 'application/vnd.openxmlformats-officedocument.drawing+xml'],
      ['/xl/charts/chartEx1.xml', 'application/vnd.ms-office.chartex+xml']])) },
    { name: '_rels/.rels', data: B(RELS([['rId1', 'officeDocument', 'xl/workbook.xml']])) },
    { name: 'xl/workbook.xml', data: B(wb) },
    { name: 'xl/_rels/workbook.xml.rels', data: B(RELS([['rId1', 'worksheet', 'worksheets/sheet1.xml'], ['rId2', 'styles', 'styles.xml']])) },
    { name: 'xl/styles.xml', data: B(styles) },
    { name: 'xl/worksheets/sheet1.xml', data: B(sheet) },
    { name: 'xl/worksheets/_rels/sheet1.xml.rels', data: B(RELS([['rId1', 'drawing', '../drawings/drawing1.xml']])) },
    { name: 'xl/drawings/drawing1.xml', data: B(drawing) },
    { name: 'xl/drawings/_rels/drawing1.xml.rels', data: B(RELS([['rId1', 'http://schemas.microsoft.com/office/2014/relationships/chartEx', '../charts/chartEx1.xml']])) },
    { name: 'xl/charts/chartEx1.xml', data: B(chart) },
  ]);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname) && process.argv[2]) {
  fs.mkdirSync(process.argv[2], { recursive: true });
  fs.writeFileSync(path.join(process.argv[2], 'math.docx'), docxWithMath());
  fs.writeFileSync(path.join(process.argv[2], 'funnel.xlsx'), xlsxWithFunnel());
  console.log('書き出しました: ' + process.argv[2]);
}
