// 【追加 0.10831】Word のラン (w:r) を乱数で作り、0.10784 の TypeScript (tests/unit/ref/docx-run-ts.ts) と run_items を比べる
// (wasm-kernels-10831 と Chromium での突き合わせの道具が使う)。browser = true なら CDATA も入れる (happy-dom は読めない)
// 【変更 0.11032】run_items が書式・図・脚注・ルビも読むようになったので、0.11031 の renderRun (tests/unit/ref/docx-run2-ts.ts) と
//   今の renderRun で描いたもの (描く側を記録に差し替えた順) を比べる。ランの書式・図・AlternateContent・脚注の参照・ルビも作る
import { DocxDoc } from '../../src/office-core/ooxml/docx';
import '../../src/office-core/common/page-flow';
import { refNoteRef, refRenderRun, refRuby, refRunBase } from './ref/docx-run2-ts';
import { W_NS } from './docx-props-gen';
export function runGen(seed: number, browser = false): string {
  let s = (seed * 2654435761 + 10831) >>> 0;
  const r = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  const ri = (n: number) => Math.floor(r() * n);
  const pick = <T>(a: T[]): T => a[ri(a.length)];
  const esc = (v: string) => v.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
  const at = (pairs: [string, () => string][], p = 0.6) => pairs.filter(() => r() < p).map(([k, f]) => ' ' + (r() < 0.9 ? 'w:' : '') + k + '="' + esc(f()) + '"').join('');
  const txt = () => pick(['abc', '', ' a  b ', 'あいう', '&amp;&lt;&#x1F600;', '\t\n', '😀x', '&#65;', 'x<!--c-->y', 'p<?pi x?>q']) + (browser && r() < 0.2 ? '<![CDATA[<c>]]>' : '');
  const kid = (): string => {
    switch (ri(24)) {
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
      case 14: return '<w:rPr>' + (r() < 0.6 ? '<w:rStyle' + at([['val', () => pick(['S1', '', 'S2'])]], 0.8) + '/>' : '') + (r() < 0.5 ? '<w:vanish/>' : '') + (r() < 0.5 ? '<w:i/>' : '') + '</w:rPr>';
      case 15: { const dr = () => pick(['<w:drawing/>', '<w:drawing><wp:inline xmlns:wp="urn:wp"/></w:drawing>', '<w:pict/>', '<w:object/>', '<w:x/>', '']);
        return '<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">' + (r() < 0.7 ? '<mc:Choice Requires="wps">' + dr() + dr() + '</mc:Choice>' : '') + (r() < 0.3 ? '<mc:Choice/>' : '') + (r() < 0.7 ? '<mc:Fallback>' + dr() + dr() + dr() + '</mc:Fallback>' : '') + '</mc:AlternateContent>'; }
      case 16: return '<w:' + pick(['footnoteReference', 'endnoteReference']) + at([['id', () => pick(['1', '2', '', '-1', 'x'])]], 0.8) + '/>';
      case 17: { const br = () => '<w:r>' + (r() < 0.6 ? '<w:rPr>' + (r() < 0.5 ? '<w:rStyle w:val="' + pick(['R1', '']) + '"/>' : '') + (r() < 0.5 ? '<w:sz w:val="12"/>' : '') + '</w:rPr>' : '') + '<w:t>' + txt() + '</w:t>' + (r() < 0.3 ? '<w:t>2</w:t>' : '') + '</w:r>';
        return '<w:ruby>' + (r() < 0.5 ? '<w:rubyPr/>' : '') + (r() < 0.8 ? '<w:rt>' + br() + (r() < 0.3 ? br() : '') + '</w:rt>' : '') + (r() < 0.8 ? '<w:rubyBase>' + (r() < 0.2 ? '<w:x>' + br() + '</w:x>' : br()) + (r() < 0.3 ? br() : '') + '</w:rubyBase>' : '') + '</w:ruby>'; }
      case 18: return pick(['<w:drawing/>', '<w:pict><v:rect xmlns:v="urn:v"/></w:pict>', '<w:object/>']);
      case 19: return '<w:t>' + txt() + '</w:t>';
      default: return '<w:t>' + txt() + '</w:t>';
    }
  };
  const run = () => '<w:r>' + (r() < 0.5 ? kid14() : '') + Array.from({ length: ri(8) }, kid).join('') + '</w:r>';
  const kid14 = () => '<w:rPr>' + (r() < 0.6 ? '<w:rStyle w:val="' + pick(['S1', '', 'S2']) + '"/>' : '') + (r() < 0.15 ? '<w:vanish/>' : '') + (r() < 0.5 ? '<w:b/>' : '') + '</w:rPr>';
  return '<w:root xmlns:w="' + W_NS + '">' + Array.from({ length: 1 + ri(5) }, run).join('') + '</w:root>';
}
/** 描く側を記録に置き換えてランを順に描く (now = 今の renderRun、そうでなければ 0.11031 の renderRun) */
export async function runEvents(doc: Document, now: boolean, seed: number): Promise<string> {
  const all = Array.from(doc.getElementsByTagName('*'));
  const ev: unknown[] = [];
  const self: any = Object.create(DocxDoc.prototype);
  self.text = (_pb: unknown, s: string, R: unknown) => { ev.push(['t', s, R]); };
  self.tab = (_pb: unknown, R: unknown) => { ev.push(['tab', R]); };
  self.drawing = (e: Element) => { ev.push(['d', all.indexOf(e)]); };
  self.vml = (e: Element) => { ev.push(['v', all.indexOf(e)]); };
  self.styleR = (rs: string) => ({ rs });
  self.runCss = (R: unknown) => 'x:' + JSON.stringify(R).length;
  self.szOf = () => 10.5;
  self.noteCount = { fn: 0, en: 0 };
  self.endList = [];
  if (!now) { self.ruby = (...a: any[]) => (refRuby as any)(self, ...a); self.noteRef = (...a: any[]) => (refNoteRef as any)(self, ...a); self.runBase = (...a: any[]) => (refRunBase as any)(self, ...a); }
  const pb = { P: {}, push(a: Element) { ev.push(['push', a.outerHTML]); }, pop() { ev.push(['pop']); }, add(n: Element, c?: boolean) { ev.push(['add', n.outerHTML, c]); },
    splitPage: seed % 5 ? async () => { ev.push(['split']); } : undefined };
  const ctx: any = { fld: [], lrpb: seed % 2 === 0, pageNum: seed % 3 ? 7 : undefined, noteNum: seed % 4 ? 2 : undefined, flow: { cur: { notes: [] } }, rels: new Map() };
  const R0: any = seed % 7 === 0 ? { sz: 10, vanish: true } : { sz: 10 };
  for (const r of Array.from(doc.documentElement.children)) {
    if (r.localName !== 'r') continue;
    if (now) await self.renderRun(r, pb, ctx, R0);
    else await refRenderRun(self, r, pb, ctx, R0);
  }
  return JSON.stringify([ev, self.endList, ctx.flow.cur.notes, ctx.fld]);
}
export async function compareRuns(i: number, parseDoc: (t: string) => Document, browser = false): Promise<string | null> {
  const xml = runGen(i, browser);
  const a = await runEvents(parseDoc(xml), false, i), b = await runEvents(parseDoc(xml), true, i);
  return a === b ? null : 'i=' + i + '\n' + a + '\n≠\n' + b + '\n' + xml;
}
