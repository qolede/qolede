// 【追加 0.10832】0.10831 までの page-flow.ts の drawing が図の大きさと浮動の置き方 (wp:inline・wp:anchor) を読んでいた所を凍結したもの。
// 0.10832 からは rust/kernels/src/office/ooxml/docx.rs の anchor_json (wasm-kernels-10832 が比べる)
import { EMU_PER_PX, ooxmlAttr, ooxmlChild, ooxmlChildren, ooxmlNum, ooxmlText } from '../../../src/office-core/common/prelude';

export function refAnchor(el: Element): unknown {
  const ext = ooxmlChild(el, 'extent');
  const w = ooxmlNum(ooxmlAttr(ext, 'cx'), 0) / EMU_PER_PX, hh = ooxmlNum(ooxmlAttr(ext, 'cy'), 0) / EMU_PER_PX;
  if (el.localName !== 'anchor') return { w, h: hh };
  const anc = el;
  const posH = ooxmlChild(anc, 'positionH'), posV = ooxmlChild(anc, 'positionV');
  const off = (p: Element | null) => ooxmlChild(p, 'posOffset') ? ooxmlNum(ooxmlText(ooxmlChild(p, 'posOffset')), 0) / EMU_PER_PX : null;
  const wrapEl = ooxmlChildren(anc).find(k => /^wrap/.test(k.localName));
  const wrapName = wrapEl ? wrapEl.localName : 'wrapNone';
  const sp = ooxmlAttr(anc, 'simplePos') === '1' ? ooxmlChild(anc, 'simplePos') : null;
  const spec = {
    rH: sp ? 'page' : (ooxmlAttr(posH, 'relativeFrom') || 'column'), offH: sp ? ooxmlNum(ooxmlAttr(sp, 'x'), 0) / EMU_PER_PX : off(posH), alH: ooxmlText(ooxmlChild(posH, 'align')).trim() || null,
    rV: sp ? 'page' : (ooxmlAttr(posV, 'relativeFrom') || 'paragraph'), offV: sp ? ooxmlNum(ooxmlAttr(sp, 'y'), 0) / EMU_PER_PX : off(posV), alV: ooxmlText(ooxmlChild(posV, 'align')).trim() || null,
    wrap: wrapName === 'wrapTopAndBottom' ? 'topBottom' : (wrapName === 'wrapNone' ? 'none' : 'square'),
    behind: ooxmlAttr(anc, 'behindDoc') === '1' || ooxmlAttr(anc, 'behindDoc') === 'true',
    dist: { l: ooxmlNum(ooxmlAttr(anc, 'distL'), 0) / EMU_PER_PX, r: ooxmlNum(ooxmlAttr(anc, 'distR'), 0) / EMU_PER_PX, t: ooxmlNum(ooxmlAttr(anc, 'distT'), 0) / EMU_PER_PX, b: ooxmlNum(ooxmlAttr(anc, 'distB'), 0) / EMU_PER_PX }
  };
  return { w, h: hh, f: spec };
}
