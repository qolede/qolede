// 【追加 0.10831】0.10784 までの page-flow.ts の renderRun が子 (w:r の中身) を読んでいた所を凍結したもの。描く所は省き、
// 0.10831 の rust/kernels/src/office/ooxml/docx.rs の run_items と同じ形の並びにする (wasm-kernels-10831 が比べる)
import { ooxmlAttr, ooxmlChildren } from '../../../src/office-core/common/prelude';
import { mapSymbol } from './docx-numfmt-ts';

export function refRunItems(r: Element): unknown[] {
  const out: unknown[] = [];
  ooxmlChildren(r).forEach((c, k) => {
    const n = c.localName;
    if (n === 'rPr') return;
    if (n === 'fldChar') { out.push(['f', ooxmlAttr(c, 'fldCharType')]); return; }
    if (n === 'instrText') { out.push(['i', c.textContent]); return; }
    switch (n) {
      case 't': out.push(['t', c.textContent]); break;
      case 'tab': case 'ptab': out.push(['tab']); break;
      case 'br': out.push(['br', ooxmlAttr(c, 'type') === 'page' || (ooxmlAttr(c, 'type') === 'column' && 'column')]); break;   // 【変更 0.13901】段区切り
      case 'cr': out.push(['cr']); break;
      case 'lastRenderedPageBreak': out.push(['lrpb']); break;
      case 'noBreakHyphen': out.push(['x', '‑']); break;
      case 'softHyphen': out.push(['x', '­']); break;
      case 'sym': out.push(['x', mapSymbol(ooxmlAttr(c, 'font'), parseInt(ooxmlAttr(c, 'char') || '0', 16))]); break;
      case 'drawing': case 'pict': case 'object': case 'AlternateContent': case 'footnoteReference': case 'endnoteReference': case 'ruby': out.push(['e', k]); break;
      case 'footnoteRef': case 'endnoteRef': out.push(['nr']); break;
      case 'pgNum': out.push(['pg']); break;
      case 'separator': case 'continuationSeparator': out.push(['sep']); break;
    }
  });
  return out;
}
