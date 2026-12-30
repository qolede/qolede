// 【追加 0.11033】Word の段落の w:pPr を乱数で作り、0.11032 の TypeScript (tests/unit/ref/docx-para-ts.ts) と para_items の頭から求めた
// 段落の書式・番号・段落記号の書式・セクションを比べる (wasm-kernels-11033 と Chromium での突き合わせの道具が使う)
import { DocxDoc, applyProps, paraItems } from '../../src/office-core/ooxml/docx';
import '../../src/office-core/common/page-flow';
import { refParaHead } from './ref/docx-para-ts';
import { W_NS } from './docx-props-gen';
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
export function paraGen(seed: number): string {
  let s = (seed * 2654435761 + 11033) >>> 0;
  const r = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  const ri = (n: number) => Math.floor(r() * n);
  const pick = <T>(a: T[]): T => a[ri(a.length)];
  const w = () => r() < 0.9 ? 'w:' : pick(['', 'x:']);
  const opt = (p: number, f: () => string) => r() < p ? f() : '';
  const ppr = () => {
    const k: string[] = [];
    if (r() < 0.6) k.push('<w:pStyle' + opt(0.85, () => ' w:val="' + pick(['Normal', 'H1', '', 'List', 'constructor']) + '"') + '/>');
    if (r() < 0.5) k.push('<w:numPr>' + opt(0.8, () => '<w:ilvl w:val="' + pick(['0', '2', '9', 'x', '-1']) + '"/>') + opt(0.8, () => '<w:numId w:val="' + pick(['0', '1', '5', '', '3']) + '"/>') + '</w:numPr>');
    if (r() < 0.4) k.push('<w:jc w:val="' + pick(['center', 'both', 'left']) + '"/>');
    if (r() < 0.4) k.push('<w:ind w:left="' + pick(['720', '-5', 'x']) + '"' + opt(0.5, () => ' w:firstLineChars="100"') + '/>');
    if (r() < 0.2) k.push('<w:spacing w:before="120" w:after="' + pick(['0', '240']) + '"/>');
    if (r() < 0.5) k.push('<' + w() + 'rPr>' + opt(0.5, () => '<w:b/>') + opt(0.4, () => '<w:sz w:val="' + pick(['24', '7', '']) + '"/>') + opt(0.3, () => '<w:rStyle w:val="R1"/>') + opt(0.2, () => '<w:color w:val="FF0000"/>') + '</w:rPr>');
    if (r() < 0.35) k.push('<w:sectPr>' + opt(0.6, () => '<w:pgSz w:w="' + pick(['11906', '16838', 'x']) + '" w:h="16838"' + opt(0.3, () => ' w:orient="landscape"') + '/>') + opt(0.5, () => '<w:pgMar w:top="1000" w:bottom="-900" w:left="1200" w:right="1200" w:header="800" w:footer="700"/>')
      + opt(0.4, () => '<w:headerReference w:type="' + pick(['default', 'first', '']) + '" r:id="rId' + ri(4) + '"/>') + opt(0.3, () => '<w:footerReference r:id="rId9"/>') + opt(0.3, () => '<w:type w:val="' + pick(['continuous', 'nextPage', 'evenPage']) + '"/>')
      + opt(0.3, () => '<w:cols w:num="2" w:space="400"/>') + opt(0.2, () => '<w:titlePg/>') + opt(0.2, () => '<w:docGrid w:type="lines" w:linePitch="360"/>') + opt(0.2, () => '<w:pgNumType w:start="3"/>') + '</w:sectPr>');
    if (r() < 0.1) k.push('<w:pStyle w:val="H2"/>');
    for (let i = k.length - 1; i > 0; i--) { const j = ri(i + 1); [k[i], k[j]] = [k[j], k[i]]; }
    return '<' + (r() < 0.95 ? 'w:' : 'x:') + 'pPr>' + k.join('') + '</' + 'w:pPr>';
  };
  const para = () => {
    let x = r() < 0.85 ? ppr() : '';
    if (x.startsWith('<x:')) x = x.replace(/<\/w:pPr>$/, '</x:pPr>');
    const run = '<w:r><w:t>a</w:t></w:r>';
    const parts = r() < 0.15 ? [run, x] : [x, run];
    if (r() < 0.1) parts.push(ppr());
    return '<w:p>' + parts.join('') + '</w:p>';
  };
  return '<w:root xmlns:w="' + W_NS + '" xmlns:r="' + R_NS + '" xmlns:x="urn:x">' + Array.from({ length: 1 + ri(4) }, para).join('') + '</w:root>';
}
function selfOf(seed: number) {
  const self: any = Object.create(DocxDoc.prototype);
  self.defParaStyle = 'Normal';
  self.defP = { a: 1, jc: 'left' };
  self.defR = { b0: 1 };
  self.styleP = (sid: string) => seed % 2 ? { sp: sid } : { sp: sid, numId: seed % 3 ? '1' : undefined, ilvl: 1 };
  self.styleR = (sid: string) => ({ sr: sid });
  self.lvlOf = (numId: string, ilvl: number) => numId === '5' ? null : { lvl: { lvlKey: numId + ':' + ilvl, pPr: seed % 4 ? [['jc', 'right'], ['indL', 360]] : null } };
  return self;
}
const canon = (v: unknown) => JSON.stringify(v, (_k, x) => x === undefined ? '\u0000u' : (typeof x === 'number' && !Number.isFinite(x)) ? String(x) : x);
export function compareParas(i: number, parseDoc: (t: string) => Document): string | null {
  const xml = paraGen(i);
  const doc = parseDoc(xml);
  const ctx = i % 3 === 0 ? { tblP: { t: 1, jc: 'center' }, tblR: { tr: 1 } } : {};
  const out: string[] = [];
  for (const p of Array.from(doc.documentElement.children)) {
    if (p.localName !== 'p') continue;
    const a = canon(refParaHead(selfOf(i), p, ctx));
    const self = selfOf(i);
    const head = paraItems(p)[0];
    const r = self.paraProps(head, ctx);
    const b = canon({ ...r, markR: applyProps(r.baseR, head[3]), sect: head[4] ? self.sectOf(head[4]) : null });
    if (a !== b) out.push(a + ' ≠ ' + b);
  }
  return out.length ? 'i=' + i + '\n' + out.slice(0, 2).join('\n') + '\n' + xml : null;
}
