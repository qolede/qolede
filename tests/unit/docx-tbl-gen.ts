// 【追加 0.11035】Word の表 (w:tbl) を乱数で作り、0.11034 の TypeScript (tests/unit/ref/docx-tbl-ts.ts) と tbl_json の読みを比べる
// (wasm-kernels-11035 と Chromium での突き合わせの道具が使う)。表の入れ子・sdt や customXml の中の行とセル・変な幅や設定も作る
import { descendants, readTbl } from '../../src/office-core/ooxml/docx';
import { refTbl2 } from './ref/docx-tbl2-ts';
import { canonProps } from './wasm-kernels-10781-help';
import { W_NS } from './docx-props-gen';
export function tblGen(seed: number): string {
  let s = (seed * 2654435761 + 11035) >>> 0;
  const r = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  const ri = (n: number) => Math.floor(r() * n);
  const pick = <T>(a: T[]): T => a[ri(a.length)];
  const opt = (p: number, f: () => string) => r() < p ? f() : '';
  const tcPr = () => '<w:tcPr>' + opt(0.5, () => '<w:gridSpan w:val="' + pick(['1', '2', '3', '0', 'x']) + '"/>') + opt(0.4, () => '<w:vMerge' + opt(0.6, () => ' w:val="restart"') + '/>') + opt(0.3, () => '<w:shd w:fill="FF0000" w:val="clear"/>') + opt(0.3, () => '<w:vAlign w:val="center"/>') + '</w:tcPr>';
  const trPr = () => '<w:trPr>' + opt(0.4, () => '<w:gridBefore w:val="' + pick(['1', '2', 'x']) + '"/>') + opt(0.3, () => '<w:gridAfter w:val="1"/>') + opt(0.3, () => '<w:trHeight w:val="' + pick(['300', '0', 'y']) + '" w:hRule="exact"/>') + opt(0.15, () => '<w:del/>') + '</w:trPr>';
  const tblPr = () => '<w:tblPr>' + opt(0.5, () => '<w:tblStyle w:val="' + pick(['T1', '', 'constructor']) + '"/>') + opt(0.4, () => '<w:jc w:val="center"/>') + opt(0.3, () => '<w:tblW w:w="5000" w:type="pct"/>') + opt(0.3, () => '<w:tblInd w:w="200"/>') + opt(0.3, () => '<w:tblBorders><w:top w:val="single" w:sz="4"/><w:insideV w:val="nil"/></w:tblBorders>') + opt(0.3, () => '<w:tblLook w:val="04A0"/>') + '</w:tblPr>';
  let budget = 40;
  const cell = (d: number): string => '<w:tc>' + opt(0.8, tcPr) + (d < 2 && r() < 0.15 && budget-- > 0 ? tbl(d + 1) : '') + '<w:p/>' + '</w:tc>';
  const wrap = (inner: string, kind: number) => kind === 0 ? '<w:sdt><w:sdtPr/><w:sdtContent>' + inner + '</w:sdtContent></w:sdt>' : kind === 1 ? '<w:customXml>' + inner + '</w:customXml>' : kind === 2 ? '<w:sdt>' + inner + '</w:sdt>' : inner;
  const row = (d: number): string => '<w:tr>' + opt(0.8, trPr) + Array.from({ length: ri(5) }, () => r() < 0.2 ? wrap(cell(d) + opt(0.4, () => cell(d)), ri(3)) : r() < 0.05 ? '<w:x/>' : cell(d)).join('') + '</w:tr>';
  const tbl = (d: number): string => '<w:tbl>' + opt(0.85, tblPr) + opt(0.9, () => '<w:tblGrid>' + Array.from({ length: ri(6) }, () => '<w:gridCol' + opt(0.9, () => ' w:w="' + pick(['1000', '2500', 'x', '-5', '']) + '"') + '/>').join('') + '</w:tblGrid>')
    + Array.from({ length: ri(5) }, () => r() < 0.2 ? wrap(row(d) + opt(0.4, () => row(d)), ri(3)) : row(d)).join('') + '</w:tbl>';
  return '<w:root xmlns:w="' + W_NS + '">' + Array.from({ length: 1 + ri(3) }, () => tbl(0)).join('') + '</w:root>';
}
export function compareTbls(i: number, parseDoc: (t: string) => Document): string | null {
  const xml = tblGen(i);
  const doc = parseDoc(xml);
  const out: string[] = [];
  for (const t of Array.from(doc.getElementsByTagName('*'))) {
    if (t.localName !== 'tbl') continue;
    const els = descendants(t);
    const a = canonProps(refTbl2(t, e => els.indexOf(e))), b = canonProps(readTbl(t));
    if (a !== b) out.push(a + ' ≠ ' + b);
  }
  return out.length ? 'i=' + i + '\n' + out.slice(0, 2).join('\n') + '\n' + xml : null;
}
