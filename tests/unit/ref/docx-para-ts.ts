// 【追加 0.11033】0.11032 までの page-flow.ts の paraProps と、renderPara・render が段落の w:pPr (段落記号の w:rPr・w:sectPr) を読んでいた所を凍結したもの。
// 0.11033 からは rust/kernels/src/office/ooxml/docx.rs の para_items の頭が読む (wasm-kernels-11033 が比べる)
import { ooxmlAttr, ooxmlChild, ooxmlPath } from '../../../src/office-core/common/prelude';
import { applyProps, readPPr, readRPr } from '../../../src/office-core/ooxml/docx';
/* eslint-disable @typescript-eslint/no-explicit-any */
export function refParaProps(self: any, pPr: Element | null, ctx: any) {
  const sid = ooxmlAttr(ooxmlChild(pPr, 'pStyle'), 'val') || self.defParaStyle;
  const isDef = sid === self.defParaStyle;
  let P = isDef ? { ...self.defP, ...self.styleP(sid), ...ctx.tblP } : { ...self.defP, ...ctx.tblP, ...self.styleP(sid) };
  const dir = readPPr(pPr, {});
  const numId = dir.numId !== undefined ? dir.numId : P.numId;
  const ilvl = dir.ilvl !== undefined ? dir.ilvl : (P.ilvl || 0);
  let numInfo = null;
  if (numId && numId !== '0') {
    const L = self.lvlOf(numId, ilvl);
    if (L) {
      if (L.lvl.pPr) P = applyProps(P, L.lvl.pPr);
      numInfo = { numId, ilvl, lvl: L.lvl };
    }
  }
  P = readPPr(pPr, P);
  const baseR = isDef ? { ...self.defR, ...self.styleR(sid), ...ctx.tblR } : { ...self.defR, ...ctx.tblR, ...self.styleR(sid) };
  return { sid, P, baseR, numInfo };
}
/** renderPara の頭 (段落の書式と段落記号の書式) と、render がセクションの区切りを見た所 */
export function refParaHead(self: any, p: Element, ctx: any) {
  const pPr = ooxmlChild(p, 'pPr');
  const r = refParaProps(self, pPr, ctx);
  const markR = readRPr(ooxmlChild(pPr, 'rPr'), r.baseR);
  const sp = ooxmlPath(p, 'pPr', 'sectPr');
  return { ...r, markR, sect: sp ? self.parseSect(sp) : null };
}
