// 【凍結 0.10401】0.10400 までの src/office-core/dml.ts の xfrmOf・fillOf・lineOf (試験で rust/kernels/src/dml_sp.rs と比べる。直さない)
import { EMU_PER_PX, ooxmlAttr, ooxmlChild, ooxmlChildren, ooxmlNum } from '../../../src/office-core/common/prelude';
import { dmlColor } from './dml-color-ts';   // 【変更 0.10402】
import type { OfficeTheme } from '../../../src/office-core/common/prelude';
type DmlColor = { color: string; alpha: number };
export interface DmlFill { color?: string; alpha?: number; grad?: { pos: number; c: DmlColor }[]; ang?: number; blip?: Element; }
interface DmlLineEnd { type: string; w: string; len: string; }
interface DmlLine { color: string; alpha: number; width: number; dash: string | null; head: DmlLineEnd | null; tail: DmlLineEnd | null; custDash?: number[] | null; cap?: string | null; }
export interface DmlXfrm {
  x: number; y: number; cx: number; cy: number; chx: number | null; chy: number | null; chcx: number | null; chcy: number | null;
  rot: number; flipH: boolean; flipV: boolean;
}
interface DmlCtx { theme: OfficeTheme; grpFill?: DmlFill | null; }
export function fillOf(spPr: Element | null, style: Element | null, ctx: DmlCtx): DmlFill | null {
  const th = ctx.theme;
  for (const c of ooxmlChildren(spPr)) {
    switch (c.localName) {
      case 'noFill': return null;
      case 'solidFill': return dmlColor(c, th);
      case 'pattFill': return dmlColor(ooxmlChild(c, 'fgClr'), th) || dmlColor(ooxmlChild(c, 'bgClr'), th);
      case 'gradFill': {
        const gs = ooxmlChildren(ooxmlChild(c, 'gsLst'), 'gs').map(g => ({ pos: ooxmlNum(ooxmlAttr(g, 'pos'), 0) / 100000, c: dmlColor(g, th) })).filter((g): g is { pos: number; c: DmlColor } => !!g.c);
        if (!gs.length) return null;
        const lin = ooxmlChild(c, 'lin');
        return { grad: gs, ang: lin ? ooxmlNum(ooxmlAttr(lin, 'ang'), 0) / 60000 : 90, color: gs[0].c.color, alpha: gs[0].c.alpha };
      }
      case 'grpFill': return ctx.grpFill || null;
      case 'blipFill': return { blip: c };
    }
  }
  const ref = ooxmlChild(style, 'fillRef');
  if (ref && ooxmlNum(ooxmlAttr(ref, 'idx'), 0) > 0) return dmlColor(ref, th);
  return null;
}
export function lineOf(spPr: Element | null, style: Element | null, ctx: DmlCtx): DmlLine | null {   // 【変更 0.1633】使っていなかった第 4 引数 (isConnector) を外した
  const th = ctx.theme;
  const ln = ooxmlChild(spPr, 'ln');
  const ref = ooxmlChild(style, 'lnRef');
  const refIdx = ref ? ooxmlNum(ooxmlAttr(ref, 'idx'), 0) : 0;
  let color: DmlColor | null = null;
  let wEmu = ln ? ooxmlNum(ooxmlAttr(ln, 'w'), null) : null;
  if (ln) {
    if (ooxmlChild(ln, 'noFill')) return null;
    const sf = ooxmlChild(ln, 'solidFill') || ooxmlChild(ln, 'gradFill');
    if (sf) color = sf.localName === 'gradFill' ? dmlColor(ooxmlChildren(ooxmlChild(sf, 'gsLst'), 'gs')[0], th) : dmlColor(sf, th);
  }
  if (!color) {
    if (refIdx > 0) color = dmlColor(ref, th) || { color: '#000000', alpha: 1 };   // 【修正 0.374】lnRef に色が無ければ黒 (0.373 までは例外)
    else if (!ln) return null;
    else color = { color: '#000000', alpha: 1 };
  }
  if (wEmu === null) wEmu = refIdx > 0 ? (th.lineW[refIdx - 1] || 9525) : 9525;
  const dash = ln ? ooxmlAttr(ooxmlChild(ln, 'prstDash'), 'val') : null;
  const end = (n: string): DmlLineEnd | null => {
    const e = ln ? ooxmlChild(ln, n) : null;
    const t = e ? ooxmlAttr(e, 'type') : null;
    return t && t !== 'none' ? { type: t, w: ooxmlAttr(e, 'w') || 'med', len: ooxmlAttr(e, 'len') || 'med' } : null;
  };
  // 【追加 0.3484】自前の破線 (custDash の ds。d・sp は線の幅の 1000 分の 1 %) と線の端 (cap)。0.3483 までは読まず実線・平らな端だった (E4)
  const cd = ln ? ooxmlChild(ln, 'custDash') : null;
  const custDash = cd ? ooxmlChildren(cd, 'ds').flatMap(d => [ooxmlNum(ooxmlAttr(d, 'd'), 0) / 100000, ooxmlNum(ooxmlAttr(d, 'sp'), 0) / 100000]) : null;
  const cap = ({ rnd: 'round', sq: 'square', flat: 'butt' } as Record<string, string>)[(ln && ooxmlAttr(ln, 'cap')) || ''] || null;
  return { color: color.color, alpha: color.alpha, width: Math.max(0.75, wEmu / EMU_PER_PX), dash, head: end('headEnd'), tail: end('tailEnd'),
    ...(custDash && custDash.some(x => x > 0) ? { custDash } : {}), ...(cap ? { cap } : {}) };
}
export function xfrmOf(spPr: Element | null): DmlXfrm | null {
  const x = ooxmlChild(spPr, 'xfrm');
  if (!x) return null;
  const o = ooxmlChild(x, 'off'), e = ooxmlChild(x, 'ext'), co = ooxmlChild(x, 'chOff'), ce = ooxmlChild(x, 'chExt');
  return {
    x: ooxmlNum(ooxmlAttr(o, 'x'), 0), y: ooxmlNum(ooxmlAttr(o, 'y'), 0), cx: ooxmlNum(ooxmlAttr(e, 'cx'), 0), cy: ooxmlNum(ooxmlAttr(e, 'cy'), 0),
    chx: co ? ooxmlNum(ooxmlAttr(co, 'x'), 0) : null, chy: co ? ooxmlNum(ooxmlAttr(co, 'y'), 0) : null,
    chcx: ce ? ooxmlNum(ooxmlAttr(ce, 'cx'), 0) : null, chcy: ce ? ooxmlNum(ooxmlAttr(ce, 'cy'), 0) : null,
    rot: ooxmlNum(ooxmlAttr(x, 'rot'), 0) / 60000, flipH: ooxmlAttr(x, 'flipH') === '1', flipV: ooxmlAttr(x, 'flipV') === '1'
  };
}
