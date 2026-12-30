// 【追加 0.10783】Word のスタイル (styles.xml) と番号の定義 (numbering.xml) を乱数で作る (wasm-kernels-10783 と Chromium での突き合わせの道具が使う)
import { applyProps, DocxDoc, tblPrInto, tcPrInto } from '../../src/office-core/ooxml/docx';
import { refTblPrInto, refTcPrInto } from './ref/docx-table-ts';
import { RefDefs } from './ref/docx-defs-ts';
import { readPPr, readRPr } from './ref/docx-props-ts';
import { canonProps } from './wasm-kernels-10781-help';
import { W_NS } from './docx-props-gen';
export function defsGen(seed: number): { styles: string | null; numbering: string | null; ids: string[]; numIds: string[] } {
  let s = (seed * 2654435761 + 10783) >>> 0;
  const r = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  const ri = (n: number) => Math.floor(r() * n);
  const pick = <T>(a: T[]): T => a[ri(a.length)];
  const IDS = ['A', 'B', 'C', 'D', 'E', 'Normal', 'Tbl', 'L1', ''];
  const NUMS = ['1', '2', '3', '4', ''];
  const opt = (k: string, v: () => string, p = 0.7) => r() < p ? ' w:' + k + '="' + v() + '"' : '';
  const num = () => pick(['0', '1', '2', '-3', '240', 'x', '', '1.5', '360']);
  const pPr = () => r() < 0.3 ? '' : '<w:pPr>' + Array.from({ length: ri(4) }, () => pick([
    '<w:jc' + opt('val', () => pick(['left', 'center'])) + '/>',
    '<w:ind' + opt('left', num) + opt('hanging', num) + '/>',
    '<w:spacing' + opt('before', num) + opt('line', num) + '/>',
    '<w:numPr>' + (r() < 0.8 ? '<w:ilvl' + opt('val', () => pick(['0', '1', '9', 'x'])) + '/>' : '') + (r() < 0.8 ? '<w:numId' + opt('val', () => pick(NUMS)) + '/>' : '') + '</w:numPr>',
    '<w:tabs><w:tab' + opt('val', () => pick(['left', 'clear'])) + opt('pos', () => pick(['720', '1440'])) + '/></w:tabs>',
    '<w:pBdr><w:top' + opt('val', () => pick(['single', 'nil'])) + '/></w:pBdr>'])).join('') + '</w:pPr>';
  const rPr = () => r() < 0.3 ? '' : '<w:rPr>' + Array.from({ length: ri(4) }, () => pick([
    '<w:b' + opt('val', () => pick(['0', '1']), 0.4) + '/>', '<w:sz' + opt('val', num, 0.8) + '/>', '<w:color' + opt('val', () => pick(['FF0000', 'auto'])) + '/>',
    '<w:rFonts' + opt('ascii', () => pick(['Symbol', 'Wingdings', 'Arial'])) + '/>', '<w:u' + opt('val', () => pick(['single', 'none'])) + '/>'])).join('') + '</w:rPr>';
  const tblX = (n: string) => r() < 0.5 ? '<w:' + n + '><w:' + (n === 'tblPr' ? 'tblBorders' : 'tcBorders') + '><w:top w:val="single"/></w:' + (n === 'tblPr' ? 'tblBorders' : 'tcBorders') + '></w:' + n + '>' : '';
  let styles: string | null = null;
  if (r() < 0.9) {
    let b = '';
    if (r() < 0.7) b += '<w:docDefaults>' + (r() < 0.8 ? '<w:rPrDefault>' + rPr() + '</w:rPrDefault>' : '') + (r() < 0.8 ? '<w:pPrDefault>' + pPr() + '</w:pPrDefault>' : '') + '</w:docDefaults>';
    if (r() < 0.1) b += '<w:latentStyles><w:docDefaults><w:rPrDefault><w:rPr><w:sz w:val="99"/></w:rPr></w:rPrDefault></w:docDefaults></w:latentStyles>';
    for (let i = 0, n = ri(10); i < n; i++) {
      const id = pick(IDS);
      const type = pick(['paragraph', 'paragraph', 'character', 'table', 'numbering', '']);
      b += '<w:style' + (type ? ' w:type="' + type + '"' : '') + (id || r() < 0.5 ? ' w:styleId="' + id + '"' : '') + opt('default', () => pick(['1', 'true', '0']), 0.3) + '>'
        + (r() < 0.7 ? '<w:name' + opt('val', () => pick(['heading 1', 'Normal', ''])) + '/>' : '')
        + (r() < 0.7 ? '<w:basedOn' + opt('val', () => pick(IDS), 0.9) + '/>' : '')
        + pPr() + rPr() + tblX('tblPr') + tblX('tcPr')
        + Array.from({ length: type === 'table' ? ri(4) : 0 }, () => '<w:tblStylePr' + opt('type', () => pick(['firstRow', 'band1Horz', 'firstRow', 'lastCol']), 0.9) + '>' + pPr() + rPr() + tblX('tblPr') + tblX('tcPr') + (r() < 0.3 ? '<w:trPr/>' : '') + '</w:tblStylePr>').join('')
        + '</w:style>';
    }
    styles = '<w:styles xmlns:w="' + W_NS + '">' + b + '</w:styles>';
  }
  let numbering: string | null = null;
  if (r() < 0.9) {
    const lvl = (il: string) => '<w:lvl' + (il !== '-' ? ' w:ilvl="' + il + '"' : '') + '>'
      + (r() < 0.8 ? '<w:start' + opt('val', () => pick(['1', '0', '3', 'x', '-2', '10'])) + '/>' : '')
      + (r() < 0.8 ? '<w:numFmt' + opt('val', () => pick(['decimal', 'upperRoman', 'bullet', 'aiueoFullWidth', 'japaneseCounting', 'none', ''])) + '/>' : '')
      + (r() < 0.6 ? '<w:lvlRestart' + opt('val', () => pick(['0', '1', '2', 'x'])) + '/>' : '')
      + (r() < 0.8 ? '<w:lvlText' + opt('val', () => pick(['%1.', '%1.%2.', '(%2)', '\uF0B7', '●', '%3-%1', '%9', ''])) + '/>' : '')
      + (r() < 0.4 ? '<w:suff' + opt('val', () => pick(['space', 'nothing', 'tab'])) + '/>' : '')
      + (r() < 0.2 ? '<w:isLgl' + opt('val', () => pick(['0', '1'])) + '/>' : '')
      + (r() < 0.4 ? '<w:lvlJc' + opt('val', () => pick(['left', 'center'])) + '/>' : '')
      + pPr() + rPr() + '</w:lvl>';
    const ILV = ['0', '1', '2', '0', '1', '8', '9', '-1', 'x', '', '-'];
    let b = '';
    for (let i = 0, n = ri(5); i < n; i++) {
      const aid = pick(['0', '1', '2', '', '-']);
      b += '<w:abstractNum' + (aid !== '-' ? ' w:abstractNumId="' + aid + '"' : '') + '>' + (r() < 0.15 ? '<w:numStyleLink' + opt('val', () => pick(IDS)) + '/>' : '')
        + Array.from({ length: ri(6) }, () => lvl(pick(ILV))).join('') + '</w:abstractNum>';
    }
    for (let i = 0, n = ri(5); i < n; i++) {
      const nid = pick([...NUMS, '-']);
      b += '<w:num' + (nid !== '-' ? ' w:numId="' + nid + '"' : '') + '>' + (r() < 0.9 ? '<w:abstractNumId' + opt('val', () => pick(['0', '1', '2', '7'])) + '/>' : '')
        + Array.from({ length: ri(3) }, () => '<w:lvlOverride' + opt('ilvl', () => pick(ILV.filter(x => x !== '-')), 0.9) + '>' + (r() < 0.6 ? '<w:startOverride' + opt('val', () => pick(['1', '5', 'x'])) + '/>' : '') + (r() < 0.3 ? lvl(pick(ILV)) : '') + '</w:lvlOverride>').join('')
        + '</w:num>';
    }
    numbering = '<w:numbering xmlns:w="' + W_NS + '">' + b + '</w:numbering>';
  }
  return { styles, numbering, ids: [...IDS, 'Z', 'missing'], numIds: [...NUMS, '9', 'x'] };
}

// 【変更 0.10784】表のスタイルの tblPr・tcPr は部品が読んだ物。0.10783 の要素は ref/docx-table-ts で読んで、同じ状態に重ねて比べる
const tblOf = (xs: any[], ref: boolean) => { const tp: any = { borders: {}, mar: { top: 0, bottom: 0, left: 108, right: 108 }, jc: null, ind: 0, w: null, layout: null, rowBand: 1, colBand: 1 }; for (const x of xs) ref ? refTblPrInto(tp, x) : tblPrInto(tp, x); return [xs.length, tp]; };
const tcOf = (xs: any[], ref: boolean) => { const st: any = { tb: {}, shd: null, va: null, dirV: null, mar: {} }; for (const x of xs) ref ? refTcPrInto(st, x) : tcPrInto(st, x); return [xs.length, st]; };
export function compareDefs(i: number, parseDoc: (t: string) => Document): string | null {
  const g = defsGen(i);
  const sdoc = g.styles === null ? null : parseDoc(g.styles);
  const ndoc = g.numbering === null ? null : parseDoc(g.numbering);
  const ref = new RefDefs();
  ref.parseStyles(sdoc);
  ref.parseNumbering(ndoc);
  const d = Object.create(DocxDoc.prototype) as DocxDoc;
  d.parseDefs(sdoc ? g.styles : null, 's', g.numbering, 'n');
  const out: string[] = [];
  const eq = (what: string, a: unknown, b: unknown) => { const x = canonProps(a), y = canonProps(b); if (x !== y) out.push(what + ': ' + x + ' ≠ ' + y); };
  eq('defP', ref.defP, d.defP); eq('defR', ref.defR, d.defR);
  eq('def', [ref.defParaStyle, ref.defTableStyle], [d.defParaStyle, d.defTableStyle]);
  for (const id of [...g.ids, null]) {
    eq('P ' + id, ref.styleP(id), d.styleP(id)); eq('R ' + id, ref.styleR(id), d.styleR(id));
    const a = ref.styleT(id), b = d.styleT(id);
    if (!a || !b) { eq('T ' + id, a, b); continue; }
    eq('T ' + id, { p: a.pPr, r: a.rPr, k: [...a.cond.keys()] }, { p: b.pPr, r: b.rPr, k: [...b.cond.keys()] });
    eq('T 表 ' + id, tblOf(a.tblPr, true), tblOf(b.tblPr, false)); eq('T セル ' + id, tcOf(a.tcPr, true), tcOf(b.tcPr, false));
    for (const [k, v] of a.cond) { const w = b.cond.get(k)!; eq('C ' + id + k, [v.pPr, v.rPr, tblOf(v.tblPr, true), tcOf(v.tcPr, true)], [w.pPr, w.rPr, tblOf(w.tblPr, false), tcOf(w.tcPr, false)]); }
  }
  const lv = (l: any, refL: boolean) => l && { ...l, pPr: refL ? readPPr(l.pPr, {}) : applyProps({}, l.pPr), rPr: refL ? readRPr(l.rPr, {}) : applyProps({}, l.rPr) };
  for (const nid of g.numIds) for (let il = 0; il < 9; il++) {
    const a = ref.lvlOf(nid, il), b = d.lvlOf(nid, il);
    eq('L ' + nid + ':' + il, a && { lvl: lv(a.lvl, true), absId: a.absId, ov: a.ov && { start: a.ov.start, lvl: lv(a.ov.lvl, true) } }, b && { lvl: lv(b.lvl, false), absId: b.absId, ov: b.ov && { start: b.ov.start, lvl: lv(b.ov.lvl, false) } });
  }
  let s = i * 7 + 1;
  for (let k = 0; k < 40; k++) {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    const nid = g.numIds[s % g.numIds.length], il = (s >> 8) % 9;
    const a = ref.nextNumber(nid, il), b = d.nextNumber(nid, il);
    eq('N ' + k, a && a.text, b && b.text);
  }
  return out.length ? 'i=' + i + '\n' + out.slice(0, 4).join('\n') + '\n' + g.styles + '\n' + g.numbering : null;
}
