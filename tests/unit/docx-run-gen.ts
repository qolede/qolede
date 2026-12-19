// 【追加 0.10831】Word のラン (w:r) を乱数で作り、0.10784 の TypeScript (tests/unit/ref/docx-run-ts.ts) と run_items を比べる
// (wasm-kernels-10831 と Chromium での突き合わせの道具が使う)。browser = true なら CDATA も入れる (happy-dom は読めない)
import { runItems } from '../../src/office-core/docx';
import { refRunItems } from './ref/docx-run-ts';
import { canonProps } from './wasm-kernels-10781-help';
import { W_NS } from './docx-props-gen';
export function runGen(seed: number, browser = false): string {
  let s = (seed * 2654435761 + 10831) >>> 0;
  const r = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  const ri = (n: number) => Math.floor(r() * n);
  const pick = <T>(a: T[]): T => a[ri(a.length)];
  const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  const at = (pairs: [string, () => string][], p = 0.6) => pairs.filter(() => r() < p).map(([k, f]) => ' ' + (r() < 0.9 ? 'w:' : '') + k + '="' + esc(f()) + '"').join('');
  const txt = () => pick(['abc', '', ' a  b ', 'あいう', '&amp;&lt;&#x1F600;', '\t\n', '😀x', '&#65;', 'x<!--c-->y', 'p<?pi x?>q']) + (browser && r() < 0.2 ? '<![CDATA[<c>]]>' : '');
  const kid = (): string => {
    switch (ri(22)) {
      case 0: return '<w:t' + (r() < 0.3 ? ' xml:space="preserve"' : '') + '>' + txt() + (r() < 0.1 ? '<w:x>in</w:x>' : '') + '</w:t>';
      case 1: return '<w:t/>';
      case 2: return '<w:fldChar' + at([['fldCharType', () => pick(['begin', 'separate', 'end', '', 'x'])]], 0.9) + '/>';
      case 3: return '<w:instrText>' + txt() + '</w:instrText>';
      case 4: return pick(['<w:tab/>', '<w:ptab/>', '<w:cr/>', '<w:lastRenderedPageBreak/>', '<w:noBreakHyphen/>', '<w:softHyphen/>']);
      case 5: return '<w:br' + at([['type', () => pick(['page', 'column', 'textWrapping', ''])]]) + '/>';
      case 6: return '<w:sym' + at([['font', () => pick(['Symbol', 'Wingdings', 'MS 明朝', '', 'symbol x'])], ['char', () => pick(['F0B7', 'f0a7', '41', '61', 'zz', '', '0x41', ' 2022', 'F0FC', '-41', 'FFFFFFFFFF'])]], 0.8) + '/>';
      case 7: return pick(['<w:drawing/>', '<w:pict/>', '<w:object/>', '<w:ruby/>']);
      case 8: return '<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"/>';
      case 9: return pick(['<w:footnoteReference w:id="1"/>', '<w:endnoteReference w:id="2"/>', '<w:footnoteRef/>', '<w:endnoteRef/>']);
      case 10: return pick(['<w:pgNum/>', '<w:separator/>', '<w:continuationSeparator/>']);
      case 11: return '<w:rPr><w:b/></w:rPr>';
      case 12: return '<w:foo/>';
      case 13: return '<x:t xmlns:x="urn:x">' + txt() + '</x:t>';
      default: return '<w:t>' + txt() + '</w:t>';
    }
  };
  const run = () => '<w:r>' + Array.from({ length: ri(8) }, kid).join('') + '</w:r>';
  return '<w:root xmlns:w="' + W_NS + '">' + Array.from({ length: 1 + ri(5) }, run).join('') + '</w:root>';
}
export function compareRuns(i: number, parseDoc: (t: string) => Document, browser = false): string | null {
  const xml = runGen(i, browser);
  const doc = parseDoc(xml);
  const out: string[] = [];
  for (const r of Array.from(doc.documentElement.children)) {
    if (r.localName !== 'r') continue;
    const a = canonProps(refRunItems(r)), b = canonProps(runItems(r));
    if (a !== b) out.push(a + ' ≠ ' + b);
  }
  return out.length ? 'i=' + i + '\n' + out.slice(0, 3).join('\n') + '\n' + xml : null;
}
