// 【追加 0.10784】Word の表・行・セル・セクションの設定の要素 (w:tblPr・w:trPr・w:tcPr・w:sectPr) を乱数で作り、0.10783 の TypeScript
// (tests/unit/ref/docx-table-ts.ts) と比べる (wasm-kernels-10784 と Chromium での突き合わせの道具が使う)
import { DocxDoc, readTblPr, readTcPr, readTrPr, tblLookOf, tblPrInto, tcPrInto } from '../../src/office-core/ooxml/docx';
import type { TblState, TcState } from '../../src/office-core/ooxml/docx';
import '../../src/office-core/common/page-flow';
import * as Ref from './ref/docx-table-ts';
import { canonProps } from './wasm-kernels-10781-help';
import { W_NS } from './docx-props-gen';
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
export function tableGen(seed: number): string {
  let s = (seed * 2654435761 + 10784) >>> 0;
  const r = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  const ri = (n: number) => Math.floor(r() * n);
  const pick = <T>(a: T[]): T => a[ri(a.length)];
  const num = () => pick(['0', '-0', '12', '-240', '1.5', 'x', '', ' 7 ', '1e3', 'Infinity', '0x10', '360', '-0.5', '9', '100', '3', '7']);
  const color = () => pick(['FF0000', 'auto', '', '#123456', 'zz']);
  const esc = (v: string) => v.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
  const at = (pairs: [string, () => string][], p = 0.6) => pairs.filter(() => r() < p).map(([k, f]) => ' ' + (r() < 0.9 ? 'w:' : '') + k + '="' + esc(f()) + '"').join('');
  const el = (n: string, a: string, kids = '') => '<w:' + n + a + (kids ? '>' + kids + '</w:' + n + '>' : '/>');
  const border = (n: string) => el(n, at([['val', () => pick(['single', 'double', 'nil', 'none', '', 'dotted'])], ['sz', num], ['color', color], ['space', num]], 0.7));
  const sides = () => pick(['top', 'left', 'bottom', 'right', 'start', 'end', 'insideH', 'insideV', 'tl2br', 'tr2bl', 'top']);
  const borders = (n: string) => el(n, '', Array.from({ length: ri(5) }, () => border(sides())).join(''));
  const mars = (n: string) => el(n, '', Array.from({ length: ri(4) }, () => el(sides(), at([['w', num], ['type', () => 'dxa']]))).join(''));
  const v = (n: string, f: () => string) => el(n, at([['val', f]], 0.8));
  const hex = () => pick(['04A0', '0x20', 'zz', ' 1F', '-20', '0', '', '0400', '07E0', 'FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF', '1234567890ABCDEF', '\t0X60', '+fff', '20g', '0x']);
  const kidsOf = (fs: (() => string)[], n: number) => Array.from({ length: n }, () => pick(fs)()).join('');
  const tblPr = () => el('tblPr', '', kidsOf([
    () => v('tblStyle', () => pick(['A', '', 'Tbl', 'B'])), () => borders('tblBorders'), () => mars('tblCellMar'), () => v('jc', () => pick(['center', 'right', 'end', 'left', ''])),
    () => el('tblInd', at([['w', num], ['type', () => 'dxa']])), () => el('tblW', at([['w', () => pick(['50%', '50 %', ' 25.5% ', '%', 'x%', '1e2%', '5000', '', '-0%', '12\n%\n', '0%'])], ['type', () => pick(['pct', 'dxa', 'auto'])]])),
    () => v('tblStyleRowBandSize', num), () => v('tblStyleColBandSize', num), () => el('tblLayout', at([['type', () => pick(['fixed', 'autofit', ''])]])),
    () => el('tblLook', at([['val', hex], ['firstRow', () => pick(['1', '0', 'true', ''])], ['lastRow', () => pick(['1', '0'])], ['firstColumn', () => pick(['1', '0'])], ['lastColumn', () => pick(['1', '0'])], ['noHBand', () => pick(['1', '0'])], ['noVBand', () => pick(['1', '0'])]], 0.4)),
  ], ri(7)));
  const tcPr = () => el('tcPr', '', kidsOf([
    () => borders('tcBorders'), () => el('shd', at([['val', () => pick(['solid', 'clear', 'pct25', ''])], ['fill', color], ['color', color]], 0.7)),
    () => v('vAlign', () => pick(['center', 'bottom', 'top', ''])), () => v('textDirection', () => pick(['tbRl', 'btLr', 'lrTb', 'tbV', ''])), () => mars('tcMar'),
    () => v('gridSpan', num), () => v('vMerge', () => pick(['restart', 'continue', ''])),
  ], ri(6)));
  const trPr = () => el('trPr', '', kidsOf([() => el('del', ''), () => v('gridBefore', num), () => v('gridAfter', num), () => el('trHeight', at([['val', num], ['hRule', () => pick(['exact', 'atLeast', ''])]]))], ri(4)));
  const ref = (n: string) => '<w:' + n + at([['type', () => pick(['default', 'first', 'even', '', '__proto__', 'constructor'])]]) + (r() < 0.8 ? ' r:id="' + pick(['rId1', 'rId2', '']) + '"' : '') + (r() < 0.3 ? ' id="x"' : '') + '/>';
  const sectPr = () => el('sectPr', '', kidsOf([
    () => el('pgSz', at([['w', num], ['h', num]])), () => el('pgMar', at([['top', num], ['bottom', num], ['left', num], ['start', num], ['right', num], ['end', num], ['header', num], ['footer', num]], 0.5)),
    () => el('cols', at([['num', num], ['space', num]])), () => v('type', () => pick(['continuous', 'nextColumn', 'evenPage', ''])), () => v('titlePg', () => pick(['0', '1', 'off', 'none', ''])),
    () => v('textDirection', () => pick(['tbRl', 'lrTb', 'tbV', 'xtbRlx', ''])), () => el('docGrid', at([['type', () => pick(['lines', 'default', ''])], ['linePitch', num]])),
    () => ref('headerReference'), () => ref('footerReference'), () => el('pgNumType', at([['start', num], ['fmt', () => 'decimal']])),
  ], ri(9)));
  const body = Array.from({ length: 1 + ri(6) }, () => pick([tblPr, tcPr, trPr, sectPr])()).join('');
  return '<w:root xmlns:w="' + W_NS + '" xmlns:r="' + R_NS + '">' + body + '</w:root>';
}
const tblState = (k: number): TblState => k ? { borders: { top: { none: true } }, mar: { top: 1, bottom: 0, left: 5, right: 108 }, jc: 'left', ind: 3, w: { w: 1, type: 'dxa' }, layout: 'fixed', rowBand: 2, colBand: 3 }
  : { borders: {}, mar: { top: 0, bottom: 0, left: 108, right: 108 }, jc: null, ind: 0, w: null, layout: null, rowBand: 1, colBand: 1 };
const tcState = (k: number): TcState => ({ tb: k ? { left: { none: true } } : {}, shd: k ? '#FFFFFF' : null, va: k ? 'top' : null, dirV: null, mar: { top: 0, bottom: 0, left: 108, right: 108 } });
/** 1 つの文書の中の設定の要素を全部比べる (違いの説明、無ければ null) */
export function compareTable(i: number, parseDoc: (t: string) => Document): string | null {
  const xml = tableGen(i);
  const doc = parseDoc(xml);
  const out: string[] = [];
  const eq = (what: string, a: unknown, b: unknown) => { const x = canonProps(a), y = canonProps(b); if (x !== y) out.push(what + ': ' + x + ' ≠ ' + y); };
  if (i === 0) eq('look null', Ref.refLook(null), tblLookOf(null));
  for (const e of Array.from(doc.documentElement.children)) {
    const k = i % 2;
    switch (e.localName) {
      case 'tblPr': {
        const P = readTblPr(e);
        const a = tblState(k), b = tblState(k);
        Ref.refTblPrInto(a, e); tblPrInto(b, P);
        eq('tblPr', a, b); eq('look', Ref.refLook(e), tblLookOf(P)); eq('sid', Ref.refStyleId(e), P!.sid);
        const ca: Record<string, any> = { top: null }, cb: Record<string, any> = { top: null };
        Ref.refCondBorders(ca, e); for (const [s, bd] of P!.bdr) cb[s] = { ...bd };
        eq('cond', ca, cb);
        break;
      }
      case 'tcPr': {
        const P = readTcPr(e);
        const a = tcState(k), b = tcState(k);
        Ref.refTcPrInto(a, e); tcPrInto(b, P);
        eq('tcPr', a, b); eq('span', Ref.refTcSpan(e), { span: P!.span, vm: P!.vm });
        break;
      }
      case 'trPr': eq('trPr', Ref.refTrPr(e), readTrPr(e)); break;
      case 'sectPr': eq('sect', Ref.refParseSect(e), (DocxDoc.prototype as any).parseSect(e)); break;
    }
  }
  return out.length ? 'i=' + i + '\n' + out.slice(0, 4).join('\n') + '\n' + xml : null;
}
