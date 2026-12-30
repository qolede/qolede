// 【凍結 0.10402】0.10401 までの src/office-core/dml.ts の図形の文字 (renderShape の文字の枠・hasText・dmlText・runStyle)。
// 試験で rust/kernels/src/office/common/dml_sp.rs の dml_text と比べる (直さない)。Word の文字枠 (txbx) は描かない
import { EMU_PER_PX, ooxmlAll, ooxmlAttr, fontStack, ooxmlChild, ooxmlChildren, ooxmlNum, ooxmlPath } from '../../../src/office-core/common/prelude';
import { dmlColor } from './dml-color-ts';
import { htmlEl } from '../../../src/common/text/html';
import type { OfficeTheme } from '../../../src/office-core/common/prelude';
type DmlColor = { color: string; alpha: number };
interface DmlCtx { theme: OfficeTheme; defaultSz?: number; defaultFont?: string | null; }
const f = (n: number) => Math.round(n * 100) / 100;
/** renderShape の文字の枠 (Word の文字枠の中身は描かず、空の枠) */
export function refShapeText(node: Element, style: Element | null, ctx: DmlCtx & { renderTxbx?: unknown }): HTMLElement | null {
  const tb = ooxmlChild(node, 'txBody');
  const txbx = ooxmlChild(node, 'txbx');
  const bodyPr = ooxmlChild(node, 'bodyPr') || ooxmlChild(tb, 'bodyPr');
  if ((tb && hasText(tb)) || txbx) {
    const t = htmlEl('div', 'oc-tx');
    const ins = (n: string, d: number) => ooxmlNum(ooxmlAttr(bodyPr, n), d) / EMU_PER_PX;
    t.style.padding = f(ins('tIns', 45720)) + 'px ' + f(ins('rIns', 91440)) + 'px ' + f(ins('bIns', 45720)) + 'px ' + f(ins('lIns', 91440)) + 'px';
    const anc = ooxmlAttr(bodyPr, 'anchor') || 't';
    t.style.justifyContent = anc === 'ctr' ? 'center' : (anc === 'b' ? 'flex-end' : 'flex-start');
    const vert = ooxmlAttr(bodyPr, 'vert');
    if (vert === 'vert' || vert === 'eaVert' || vert === 'wordArtVertRtl' || vert === 'mongolianVert') t.style.writingMode = 'vertical-rl';
    else if (vert === 'vert270') { t.style.writingMode = 'vertical-rl'; t.style.transform = 'rotate(180deg)'; }
    if (ooxmlAttr(bodyPr, 'wrap') === 'none') t.style.whiteSpace = 'nowrap';
    if (txbx && ctx.renderTxbx) { /* Word の文字枠 */ }
    else if (tb) dmlText(t, tb, style, ctx);
    return t;
  }
  return null;
}
function hasText(tb: Element) {
  return ooxmlAll(tb, 't').some(t => t.textContent.length > 0);
}
// DrawingML の文字 (a:p / a:r)
function dmlText(host: HTMLElement, tb: Element, style: Element | null, ctx: DmlCtx) {
  const th = ctx.theme;
  const fref = ooxmlChild(style, 'fontRef');
  const defColor = fref ? dmlColor(fref, th) : null;
  const major = fref && ooxmlAttr(fref, 'idx') === 'major';
  const lst = ooxmlChild(tb, 'lstStyle');
  const lvl1 = ooxmlPath(lst, 'lvl1pPr', 'defRPr');
  for (const p of ooxmlChildren(tb, 'p')) {
    const pe = htmlEl('div', 'oc-tp');
    const pPr = ooxmlChild(p, 'pPr');
    const algn = ooxmlAttr(pPr, 'algn');
    if (algn) pe.style.textAlign = ({ l: 'left', ctr: 'center', r: 'right', just: 'justify', dist: 'justify' } as Record<string, string>)[algn] || 'left';
    const marL = ooxmlNum(ooxmlAttr(pPr, 'marL'), 0), ind = ooxmlNum(ooxmlAttr(pPr, 'indent'), 0);
    if (marL) pe.style.paddingLeft = f(marL / EMU_PER_PX) + 'px';
    if (ind) pe.style.textIndent = f(ind / EMU_PER_PX) + 'px';
    const end = ooxmlChild(p, 'endParaRPr');
    let any = false;
    for (const r of ooxmlChildren(p)) {
      if (r.localName === 'br') { pe.appendChild(htmlEl('br')); continue; }
      if (r.localName !== 'r' && r.localName !== 'fld') continue;
      const te = ooxmlChild(r, 't');
      const s = htmlEl('span', null, te ? te.textContent : '');
      runStyle(s, ooxmlChild(r, 'rPr') || lvl1, defColor, major, ctx);
      pe.appendChild(s);
      any = true;
    }
    if (!any) {
      const s = htmlEl('span', null, '​');
      runStyle(s, end || lvl1, defColor, major, ctx);
      pe.appendChild(s);
    }
    host.appendChild(pe);
  }
}
// 文字の書式 (rPr: 大きさ・太字・斜体・下線・取り消し線・色・書体) を span の CSS にする。指定の無い色は defColor、書体はテーマから引く
function runStyle(s: HTMLElement, rPr: Element | null, defColor: DmlColor | null, major: boolean | null, ctx: DmlCtx) {
  const th = ctx.theme;
  const sz = ooxmlNum(ooxmlAttr(rPr, 'sz'), null);
  s.style.fontSize = (sz ? sz / 100 : (ctx.defaultSz || 11)) + 'pt';
  if (ooxmlAttr(rPr, 'b') === '1') s.style.fontWeight = 'bold';
  if (ooxmlAttr(rPr, 'i') === '1') s.style.fontStyle = 'italic';
  const u = ooxmlAttr(rPr, 'u'), st = ooxmlAttr(rPr, 'strike');
  const deco: string[] = [];
  if (u && u !== 'none') deco.push('underline');
  if (st && st !== 'noStrike') deco.push('line-through');
  if (deco.length) s.style.textDecoration = deco.join(' ');
  const bl = ooxmlNum(ooxmlAttr(rPr, 'baseline'), 0);
  if (bl) { s.style.verticalAlign = bl > 0 ? 'super' : 'sub'; s.style.fontSize = 'smaller'; }
  const c = dmlColor(ooxmlChild(rPr, 'solidFill'), th) || defColor;
  s.style.color = c ? c.color : '#000000';
  const tf = (e: Element | null) => {
    const v = ooxmlAttr(e, 'typeface');
    if (!v) return null;
    if (v === '+mn-lt') return th.fonts.minorLatin;
    if (v === '+mj-lt') return th.fonts.majorLatin;
    if (v === '+mn-ea') return th.fonts.minorEa;
    if (v === '+mj-ea') return th.fonts.majorEa;
    return v;
  };
  const lat = tf(ooxmlChild(rPr, 'latin')) || (major ? th.fonts.majorLatin : th.fonts.minorLatin);
  const ea = tf(ooxmlChild(rPr, 'ea')) || (major ? th.fonts.majorEa : th.fonts.minorEa) || ctx.defaultFont;
  s.style.fontFamily = fontStack([lat, ea, ctx.defaultFont]);
}

