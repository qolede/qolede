// 【追加 0.11161】0.11131 までの page-flow.ts の flatten と renderBlocks (入れ物の中の段落と表を並べる所) を凍結したもの。
// rust/kernels/src/office/ooxml/docx.rs の blocks_json (docx.ts の blocksOf) と同じ並びになるかを wasm-kernels-11161 が比べる
import { ooxmlChild, ooxmlChildren } from '../../../src/office-core/common/prelude';

export function refFlatten(el: Element | null, out: Element[]): Element[] {
  const st: { ks: Element[]; i: number }[] = [{ ks: ooxmlChildren(el), i: 0 }];
  while (st.length) {
    const f = st[st.length - 1];
    if (f.i >= f.ks.length) { st.pop(); continue; }
    const c = f.ks[f.i++];
    switch (c.localName) {
      case 'p': case 'tbl': out.push(c); break;
      case 'sdt': st.push({ ks: ooxmlChildren(ooxmlChild(c, 'sdtContent')), i: 0 }); break;
      case 'customXml': case 'ins': case 'moveTo': st.push({ ks: ooxmlChildren(c), i: 0 }); break;
      case 'AlternateContent': st.push({ ks: ooxmlChildren(ooxmlChild(c, 'Choice') || ooxmlChild(c, 'Fallback')), i: 0 }); break;
    }
  }
  return out;
}
export function refBlocks(nodes: Element[]): Element[] {
  const blocks: Element[] = [];
  for (const n of nodes) {
    if (n.localName === 'p' || n.localName === 'tbl') blocks.push(n);
    else if (['sdt', 'customXml', 'AlternateContent', 'ins', 'moveTo'].includes(n.localName)) {
      const tmp: Element[] = [];
      refFlatten(n.localName === 'sdt' ? ooxmlChild(n, 'sdtContent') : (n.localName === 'AlternateContent' ? (ooxmlChild(n, 'Choice') || ooxmlChild(n, 'Fallback')) : n), tmp);
      for (const b of tmp) blocks.push(b);
    }
  }
  return blocks;
}
