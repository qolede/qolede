// 【追加 0.10784】0.10783 までの page-flow.ts の表・行・セル・セクションの設定の読み (renderTable の readTblPr・tblLook・trPr・tcPr と parseSect) を凍結したもの。
// 0.10784 からは rust/kernels/src/office/ooxml/docx.rs (tblpr_json・tcpr_json・trpr_json・sect_json)。wasm-kernels-10784 が比べる
import { ooxmlAttr, ooxmlChild, ooxmlChildren, ooxmlNum, onOff, ooxmlRelId } from '../../../src/office-core/common/prelude';
import type { TblState, TcState, WBorder } from '../../../src/office-core/ooxml/docx';
import { readBorder, shdFill } from './docx-props-ts';

const side = (n: string) => (({ start: 'left', end: 'right' } as Record<string, string>)[n] || n);
export function refTblPrInto(tp: TblState, el: Element | null) {
  if (!el) return;
  for (const k of ooxmlChildren(ooxmlChild(el, 'tblBorders'))) tp.borders[side(k.localName)] = readBorder(k);
  for (const k of ooxmlChildren(ooxmlChild(el, 'tblCellMar'))) tp.mar[side(k.localName)] = ooxmlNum(ooxmlAttr(k, 'w'), 0);
  const j = ooxmlChild(el, 'jc'); if (j) tp.jc = ooxmlAttr(j, 'val');
  const ind = ooxmlChild(el, 'tblInd'); if (ind) tp.ind = ooxmlNum(ooxmlAttr(ind, 'w'), 0);
  const tw = ooxmlChild(el, 'tblW');
  if (tw) { const raw = ooxmlAttr(tw, 'w') || ''; tp.w = /%\s*$/.test(raw) ? { w: 0, type: 'pct', pct: parseFloat(raw) || 0 } : { w: ooxmlNum(raw, 0), type: ooxmlAttr(tw, 'type') }; }
  const rb = ooxmlChild(el, 'tblStyleRowBandSize'); if (rb) tp.rowBand = Math.max(1, ooxmlNum(ooxmlAttr(rb, 'val'), 1));
  const cbs = ooxmlChild(el, 'tblStyleColBandSize'); if (cbs) tp.colBand = Math.max(1, ooxmlNum(ooxmlAttr(cbs, 'val'), 1));
  const lay = ooxmlChild(el, 'tblLayout'); if (lay) tp.layout = ooxmlAttr(lay, 'type');
}
export function refStyleId(tblPr: Element | null) { return ooxmlAttr(ooxmlChild(tblPr, 'tblStyle'), 'val') || null; }
export function refLook(tblPr: Element | null) {
  const lk = ooxmlChild(tblPr, 'tblLook');
  const lv = lk ? parseInt(ooxmlAttr(lk, 'val') || '0', 16) || 0 : 0x04A0;
  const flag = (name: string, bit: number) => lk && ooxmlAttr(lk, name) !== null ? ['1', 'true', 'on'].includes(ooxmlAttr(lk, name)!) : !!(lv & bit);   // 【変更 0.13901】ST_OnOff
  return { firstRow: flag('firstRow', 0x20), lastRow: flag('lastRow', 0x40), firstCol: flag('firstColumn', 0x80),
    lastCol: flag('lastColumn', 0x100), noH: flag('noHBand', 0x200), noV: flag('noVBand', 0x400) };
}
/** 条件付き書式の tblPr から表の罫線だけ */
export function refCondBorders(cb: Record<string, WBorder | null>, tpr: Element) {
  for (const b of ooxmlChildren(ooxmlChild(tpr, 'tblBorders'))) cb[side(b.localName)] = readBorder(b);
}
export function refTrPr(trPr: Element | null) {
  const th = ooxmlChild(trPr, 'trHeight');
  return { del: !!ooxmlChild(trPr, 'del'), before: ooxmlNum(ooxmlAttr(ooxmlChild(trPr, 'gridBefore'), 'val'), 0), after: ooxmlNum(ooxmlAttr(ooxmlChild(trPr, 'gridAfter'), 'val'), 0),
    h: th ? [ooxmlNum(ooxmlAttr(th, 'val'), 0), ooxmlAttr(th, 'hRule') === 'exact'] : null };
}
export function refTcSpan(tcPr: Element | null) {
  const span = Math.max(1, ooxmlNum(ooxmlAttr(ooxmlChild(tcPr, 'gridSpan'), 'val'), 1));
  const vm = ooxmlChild(tcPr, 'vMerge');
  return { span, vm: vm ? (ooxmlAttr(vm, 'val') === 'restart' ? 'restart' : 'cont') : null };
}
export function refTcPrInto(st: TcState, e: Element) {
  for (const b of ooxmlChildren(ooxmlChild(e, 'tcBorders'))) st.tb[side(b.localName)] = readBorder(b);
  const s = ooxmlChild(e, 'shd');
  if (s) st.shd = shdFill(s);
  const v = ooxmlChild(e, 'vAlign'); if (v) st.va = ooxmlAttr(v, 'val');
  const d = ooxmlChild(e, 'textDirection'); if (d) st.dirV = ooxmlAttr(d, 'val');
  for (const m of ooxmlChildren(ooxmlChild(e, 'tcMar'))) st.mar[side(m.localName)] = ooxmlNum(ooxmlAttr(m, 'w'), 0);
}
export function refParseSect(sp: Element | null) {
  const s: any = { pgW: 11906, pgH: 16838, mT: 1985, mB: 1701, mL: 1701, mR: 1701, hdr: 851, ftr: 992, cols: 1, colSp: 425,
    type: 'nextPage', titlePg: false, vertical: false, grid: null, headers: {}, footers: {}, pgStart: null };
  if (!sp) return s;
  const pz = ooxmlChild(sp, 'pgSz');
  if (pz) { s.pgW = ooxmlNum(ooxmlAttr(pz, 'w'), s.pgW); s.pgH = ooxmlNum(ooxmlAttr(pz, 'h'), s.pgH); }
  const pm = ooxmlChild(sp, 'pgMar');
  if (pm) {
    s.mT = Math.abs(ooxmlNum(ooxmlAttr(pm, 'top'), s.mT)); s.mB = Math.abs(ooxmlNum(ooxmlAttr(pm, 'bottom'), s.mB));
    s.mL = ooxmlNum(ooxmlAttr(pm, 'left') ?? ooxmlAttr(pm, 'start'), s.mL); s.mR = ooxmlNum(ooxmlAttr(pm, 'right') ?? ooxmlAttr(pm, 'end'), s.mR);
    s.hdr = ooxmlNum(ooxmlAttr(pm, 'header'), s.hdr); s.ftr = ooxmlNum(ooxmlAttr(pm, 'footer'), s.ftr);
  }
  const cl = ooxmlChild(sp, 'cols');
  if (cl) { s.cols = Math.max(1, Math.min(6, ooxmlNum(ooxmlAttr(cl, 'num'), 1))); s.colSp = ooxmlNum(ooxmlAttr(cl, 'space'), 425); }
  const ty = ooxmlChild(sp, 'type');
  if (ty) s.type = ooxmlAttr(ty, 'val') || 'nextPage';
  s.titlePg = !!onOff(ooxmlChild(sp, 'titlePg'));
  const td = ooxmlChild(sp, 'textDirection');
  if (td && /tbRl|tbV/.test(ooxmlAttr(td, 'val') || '')) s.vertical = true;
  const dg = ooxmlChild(sp, 'docGrid');
  if (dg) s.grid = { type: ooxmlAttr(dg, 'type') || 'default', pitch: ooxmlNum(ooxmlAttr(dg, 'linePitch'), 360) / 20 };
  for (const r of ooxmlChildren(sp, 'headerReference')) s.headers[ooxmlAttr(r, 'type') || 'default'] = ooxmlRelId(r);
  for (const r of ooxmlChildren(sp, 'footerReference')) s.footers[ooxmlAttr(r, 'type') || 'default'] = ooxmlRelId(r);
  const pn = ooxmlChild(sp, 'pgNumType');
  if (pn && ooxmlAttr(pn, 'start') !== null) s.pgStart = ooxmlNum(ooxmlAttr(pn, 'start'), 1);
  if (pn && ooxmlAttr(pn, 'fmt')) (s as any).pgFmt = ooxmlAttr(pn, 'fmt');   // 【追加 0.13901】ページ番号の形式
  for (const [tag, k] of [['footnotePr', 'fn'], ['endnotePr', 'en']]) {   // 【追加 0.13901】脚注の番号の指定
    const pr = ooxmlChild(sp, tag);
    const f = pr && ooxmlAttr(ooxmlChild(pr, 'numFmt'), 'val'), v = pr && ooxmlNum(ooxmlAttr(ooxmlChild(pr, 'numStart'), 'val'), NaN);
    if (f) (s as any)[k + 'Fmt'] = f;
    if (v !== null && Number.isFinite(v)) (s as any)[k + 'Start'] = v;
  }
  return s;
}
