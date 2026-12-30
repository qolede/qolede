// 【追加 0.11031】Word の段落 (w:p) を乱数で作り、0.10962 の TypeScript (tests/unit/ref/docx-inline-ts.ts) と para_items で描いた順を比べる
// (wasm-kernels-11031 と Chromium での突き合わせの道具が使う)
import { DocxDoc } from '../../src/office-core/ooxml/docx';
import '../../src/office-core/common/page-flow';
import { refRenderInline } from './ref/docx-inline-ts';
import { refRunBase } from './ref/docx-run2-ts';
import { W_NS } from './docx-props-gen';
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const M_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/math';
export function inlineGen(seed: number): string {
  let s = (seed * 2654435761 + 11031) >>> 0;
  const r = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  const ri = (n: number) => Math.floor(r() * n);
  const pick = <T>(a: T[]): T => a[ri(a.length)];
  const esc = (v: string) => v.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
  const run = () => '<w:r>' + (r() < 0.4 ? '<w:rPr>' + (r() < 0.5 ? '<w:rStyle w:val="' + pick(['S1', '', 'S2']) + '"/>' : '') + (r() < 0.5 ? '<w:b/>' : '') + '</w:rPr>' : '') + '<w:t>' + pick(['a', 'あ', '', '1']) + '</w:t></w:r>';
  let budget = 60;
  const kids = (d: number): string => Array.from({ length: ri(d > 3 ? 3 : 6) }, () => kid(d)).join('');
  const kid = (d: number): string => {
    if (--budget < 0) return run();
    switch (ri(20)) {
      case 0: case 1: case 2: return run();
      case 3: return '<w:hyperlink' + (r() < 0.6 ? ' r:id="' + pick(['rId1', 'rId2', 'rId3', 'rId9', '']) + '"' : '') + (r() < 0.2 ? ' w:id="rId1"' : '')
        + (r() < 0.4 ? ' w:anchor="' + esc(pick(['bm1', '', '_Toc1', 'a"b'])) + '"' : '') + '>' + kids(d + 1) + '</w:hyperlink>';
      case 4: return '<w:fldSimple' + (r() < 0.9 ? ' w:instr="' + esc(pick([' PAGE ', 'page \\* MERGEFORMAT', 'NUMPAGES', 'SECTIONPAGES', '', '\u3000PAGE', '\u00a0NumPages', 'PAGE1', 'X PAGE', ' ', '\tSectionPages', 'ÄPAGE'])) + '"' : '') + '>'
        + (r() < 0.3 ? '<w:x/>' : '') + kids(d + 1) + '</w:fldSimple>';
      case 5: return '<w:bookmarkStart' + (r() < 0.8 ? ' w:name="' + pick(['a', '', '_GoBack', 'しおり', '_goBack']) + '"' : '') + ' w:id="1"/>' + (r() < 0.5 ? '<w:bookmarkEnd w:id="1"/>' : '');
      case 6: { const t = pick(['w:ins', 'w:moveTo', 'w:smartTag', 'w:customXml', 'w:dir', 'w:bdo', 'w:del', 'x:ins']); return '<' + t + '>' + kids(d + 1) + '</' + t + '>'; }
      case 7: return r() < 0.7 ? '<w:sdt><w:sdtPr/><w:sdtContent>' + kids(d + 1) + '</w:sdtContent></w:sdt>' : '<w:sdt>' + kids(d + 1) + '</w:sdt>';
      case 8: return '<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">' + (r() < 0.6 ? '<mc:Choice Requires="w14">' + kids(d + 1) + '</mc:Choice>' : '') + (r() < 0.6 ? '<mc:Fallback>' + kids(d + 1) + '</mc:Fallback>' : '') + '</mc:AlternateContent>';
      case 9: return pick(['<m:oMath><m:r><m:t>x</m:t></m:r></m:oMath>', '<m:oMathPara><m:oMath><m:f><m:num><m:r><m:t>1</m:t></m:r></m:num><m:den><m:r><m:t>2</m:t></m:r></m:den></m:f></m:oMath></m:oMathPara>', '<m:oMath/>']);
      case 10: return pick(['<w:proofErr/>', '<w:commentRangeStart w:id="0"/>', '<w:pPr><w:jc w:val="center"/></w:pPr>', '<x:r><w:t>n</w:t></x:r>', 'text']);
      case 11: if (r() < 0.15) { const n = 60 + ri(10); return '<w:hyperlink w:anchor="d">'.repeat(n) + run() + '</w:hyperlink>'.repeat(n); } return run();
      case 12: if (r() < 0.15) { const n = 60 + ri(10); return '<w:fldSimple w:instr="X">'.repeat(n) + run() + '</w:fldSimple>'.repeat(n); } return run();
      default: return run();
    }
  };
  return '<w:root xmlns:w="' + W_NS + '" xmlns:r="' + R_NS + '" xmlns:m="' + M_NS + '" xmlns:x="urn:x">' + Array.from({ length: 1 + ri(3) }, () => '<w:p>' + kids(0) + '</w:p>').join('') + '</w:root>';
}
const RELS = new Map<string, { external?: boolean; target: string }>([['rId1', { external: true, target: 'https://example.com/a' }], ['rId2', { external: true, target: 'javascript:alert(1)' }], ['rId3', { target: 'media/x.png' }]]);
/** 描く側を記録に置き換えて段落を描く (new = 今の renderInline、そうでなければ凍結した TypeScript) */
export async function inlineEvents(p: Element, now: boolean, pageNum: number | undefined): Promise<string> {
  const all = Array.from(p.ownerDocument.getElementsByTagName('*'));
  const ev: unknown[] = [];
  const self: any = Object.create(DocxDoc.prototype);
  self.renderRun = (r: Element) => { ev.push(['r', all.indexOf(r)]); };
  self.text = (_pb: unknown, s: string, R: unknown) => { ev.push(['text', s, R]); };
  self.fieldValue = (k: string) => 'v' + k;
  self.styleR = (rs: string) => ({ rs });
  const pb = { push(a: Element) { ev.push(['push', a.outerHTML]); }, pop() { ev.push(['pop']); }, add(n: Element, c: boolean) { ev.push(['add', n.outerHTML, c]); } };
  const ctx = { rels: RELS, pageNum };
  const R0 = { sz: 10 };
  if (now) await self.renderInline(p, pb, ctx, R0);
  else { self.runBase = (R: unknown, rPr: Element | null) => refRunBase(self, R, rPr); await refRenderInline(self, p, pb, ctx, R0); }   // 【変更 0.11032】runBase は文字スタイルの名前を受けるようになった
  return JSON.stringify(ev);
}
export async function compareInline(i: number, parseDoc: (t: string) => Document): Promise<string | null> {
  const xml = inlineGen(i);
  const doc = parseDoc(xml);
  const out: string[] = [];
  for (const p of Array.from(doc.getElementsByTagName('*'))) {
    if (p.localName !== 'p') continue;
    const pn = i % 2 ? 3 : undefined;
    const a = await inlineEvents(p, false, pn), b = await inlineEvents(p, true, pn);
    if (a !== b) out.push(a + ' ≠ ' + b);
  }
  return out.length ? 'i=' + i + '\n' + out.slice(0, 2).join('\n') + '\n' + xml : null;
}
