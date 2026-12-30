// 【追加 0.11035】0.11034 までの page-flow.ts の renderTable が表の行・セル・列の幅を読んでいた所を凍結したもの。
// 0.11035 の rust/kernels/src/office/ooxml/docx.rs の tbl_json と同じ形 (TblRead: 要素は表の子孫の番号) にして返す (wasm-kernels-11035 が比べる)
import { ooxmlAttr, ooxmlChild, ooxmlChildren, ooxmlNum } from '../../../src/office-core/common/prelude';
import { readTblPr, readTcPr, readTrPr } from '../../../src/office-core/ooxml/docx';

export function refTbl(tbl: Element, idx: (e: Element) => number) {
  const grid = ooxmlChildren(ooxmlChild(tbl, 'tblGrid'), 'gridCol').map(g => ooxmlNum(ooxmlAttr(g, 'w'), 0));
  const rowEls: Element[] = [];
  const flatRows = (el: Element | null) => { for (const c of ooxmlChildren(el)) { if (c.localName === 'tr') rowEls.push(c); else if (c.localName === 'sdt') flatRows(ooxmlChild(c, 'sdtContent')); else if (c.localName === 'customXml') flatRows(c); } };
  flatRows(tbl);
  const r = rowEls.map(tr => {
    const tcs: Element[] = [];
    const flatCells = (el: Element | null) => { for (const c of ooxmlChildren(el)) { if (c.localName === 'tc') tcs.push(c); else if (c.localName === 'sdt') flatCells(ooxmlChild(c, 'sdtContent')); else if (c.localName === 'customXml') flatCells(c); } };
    flatCells(tr);
    return { k: idx(tr), p: readTrPr(ooxmlChild(tr, 'trPr')), c: tcs.map(tc => [idx(tc), readTcPr(ooxmlChild(tc, 'tcPr'))]) };
  });
  return { t: readTblPr(ooxmlChild(tbl, 'tblPr')), g: grid, r };
}
