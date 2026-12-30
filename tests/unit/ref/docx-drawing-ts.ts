// 【追加 0.11034】0.11033 までの page-flow.ts の drawing の頭 (どの要素か・図の中身・関係 Id を読んでいた所) を凍結したもの。
// 描く側 (Dml.chartBox・diagramBox・render と placeFloat) は self・Dml を差し替えて記録する (wasm-kernels-11034 が今の drawing と比べる)
import { ooxmlChild, ooxmlChildren, ooxmlPath, ooxmlRelId } from '../../../src/office-core/common/prelude';
import { htmlEl } from '../../../src/common/text/html';
import { readAnchor } from '../../../src/office-core/ooxml/docx';
import { Dml } from '../../../src/office-core/dml/render';
/* eslint-disable @typescript-eslint/no-explicit-any */
export async function refDrawing(self: any, dr: Element, pb: any, ctx: any) {
  const inl = ooxmlChild(dr, 'inline'), anc = ooxmlChild(dr, 'anchor');
  const el = inl || anc;
  if (!el) return;
  const ap = readAnchor(el);
  const w = ap.w, hh = ap.h;
  const gd = ooxmlPath(el, 'graphic', 'graphicData');
  const node = ooxmlChildren(gd)[0];
  if (!node) return;
  const dctx = self.dctx(ctx);
  let shape: HTMLElement | null;
  if (node.localName === 'chart') {
    shape = htmlEl('div', 'oc-shape oc-frame');
    shape.appendChild(await Dml.chartBox(ooxmlRelId(node), dctx, { w, h: hh }));
  } else if (node.localName === 'relIds') {
    shape = htmlEl('div', 'oc-shape oc-frame');
    shape.appendChild(await Dml.diagramBox(ooxmlRelId(node, 'dm'), dctx));
  } else shape = await Dml.render(node, { x: 0, y: 0, w, h: hh }, dctx);
  if (!shape) return;
  shape.style.left = '0';
  shape.style.top = '0';
  shape.style.width = w + 'px';
  shape.style.height = hh + 'px';
  if (inl) {
    const box = htmlEl('span', 'ofd-inl');
    box.style.width = w + 'px';
    box.style.height = hh + 'px';
    box.appendChild(shape);
    pb.add(box);
    return;
  }
  const f = ap.f!;
  const spec = { ...f, dist: { ...f.dist } };
  self.placeFloat(spec, shape, w, hh, pb, ctx);
}
