// 【凍結 0.10672】0.10671 までの src/office-core/xlsx.ts の readSheetDrawing (シートの図の部品の読み)。部品の文字 (text) を受ける形にした。
// 試験で rust/kernels/src/office/common/dml_sp.rs の xlsx_drawing と比べる。直さない
import { ooxmlAttr, ooxmlChild, ooxmlChildren, ooxmlNum, ooxmlText, parseXml } from '../../../src/office-core/common/prelude';

export interface RefAnchorPos { c: number; cOff: number; r: number; rOff: number; }
export interface RefDrawing {
  kind: string; from: RefAnchorPos | null; to: RefAnchorPos | null;
  ext: { cx: number; cy: number } | null; pos: { x: number; y: number } | null; node: Element;
}
/** 根から壊れていれば parseXml が OfficeError を投げる (name は部品の名前) */
export function refSheetDrawing(text: string, name: string): RefDrawing[] {
  const doc = parseXml(text, name);
  const out: RefDrawing[] = [];
  const anchorPos = (e: Element | null): RefAnchorPos | null => e ? {
    c: ooxmlNum(ooxmlText(ooxmlChild(e, 'col')), 0), cOff: ooxmlNum(ooxmlText(ooxmlChild(e, 'colOff')), 0),
    r: ooxmlNum(ooxmlText(ooxmlChild(e, 'row')), 0), rOff: ooxmlNum(ooxmlText(ooxmlChild(e, 'rowOff')), 0)
  } : null;
  for (const a of ooxmlChildren(doc.documentElement)) {
    const ln = a.localName;
    if (ln !== 'twoCellAnchor' && ln !== 'oneCellAnchor' && ln !== 'absoluteAnchor') continue;
    const ext = ooxmlChild(a, 'ext'), pos = ooxmlChild(a, 'pos');
    const node = ooxmlChildren(a).find(k => ['sp', 'pic', 'grpSp', 'cxnSp', 'graphicFrame', 'AlternateContent'].includes(k.localName));
    if (!node) continue;
    out.push({
      kind: ln, from: anchorPos(ooxmlChild(a, 'from')), to: anchorPos(ooxmlChild(a, 'to')),
      ext: ext ? { cx: ooxmlNum(ooxmlAttr(ext, 'cx'), 0), cy: ooxmlNum(ooxmlAttr(ext, 'cy'), 0) } : null,
      pos: pos ? { x: ooxmlNum(ooxmlAttr(pos, 'x'), 0), y: ooxmlNum(ooxmlAttr(pos, 'y'), 0) } : null,
      node
    });
  }
  return out;
}
