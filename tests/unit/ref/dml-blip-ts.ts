// 【凍結 0.10631】0.10622 までの src/office-core/dml.ts の fillImage (画像の塗りの読みと img の要素)。試験で rust/kernels/src/dml_sp.rs の dml_blip と比べる (直さない)
import { imagePlaceholder, ooxmlAll, ooxmlAttr, ooxmlChild, ooxmlNum, ooxmlRelId } from '../../../src/office-core/common/prelude';
import type { OfficeMedia, OfficeRel } from '../../../src/office-core/common/prelude';
import { htmlEl } from '../../../src/common/text/html';
import type { DmlXfrm } from './dml-sp-ts';
interface DmlCtx { rels?: Map<string, OfficeRel>; media?: OfficeMedia; }
const f = (n: number) => Math.round(n * 100) / 100;
export async function fillImage(wrap: HTMLElement, bf: Element | null, ctx: DmlCtx, xf: DmlXfrm | null) {   // 【変更 0.1633】使っていなかった box を外した
  const blip = ooxmlChild(bf, 'blip');
  let id = ooxmlRelId(blip, 'embed');
  // SVG 画像があれば、くっきりする方を使う
  for (const e of ooxmlAll(blip, 'svgBlip')) { const s = ooxmlRelId(e, 'embed'); if (s) id = s; }
  const rel = id && ctx.rels ? ctx.rels.get(id) : null;
  const m = rel && !rel.external && ctx.media ? await ctx.media.get(rel.target) : null;
  if (!m || !m.url) {
    const ph = imagePlaceholder(m ? m.kind : 'unknown');
    ph.style.width = '100%';
    ph.style.height = '100%';
    wrap.appendChild(ph);
    return;
  }
  const img = htmlEl('img');
  img.alt = '';
  img.decoding = 'async';
  img.draggable = false;
  img.src = m.url;
  const sr = ooxmlChild(bf, 'srcRect');
  const l = ooxmlNum(ooxmlAttr(sr, 'l'), 0) / 100000, t = ooxmlNum(ooxmlAttr(sr, 't'), 0) / 100000, r = ooxmlNum(ooxmlAttr(sr, 'r'), 0) / 100000, b = ooxmlNum(ooxmlAttr(sr, 'b'), 0) / 100000;
  if (l || t || r || b) {
    const fw = 1 - l - r, fh = 1 - t - b;
    if (fw > 0 && fh > 0) {
      img.style.position = 'absolute';
      img.style.left = f(-l / fw * 100) + '%';
      img.style.top = f(-t / fh * 100) + '%';
      img.style.width = f(100 / fw) + '%';
      img.style.height = f(100 / fh) + '%';
      img.style.maxWidth = 'none';
    }
  }
  if (xf && (xf.flipH || xf.flipV)) img.style.transform = 'scale(' + (xf.flipH ? -1 : 1) + ',' + (xf.flipV ? -1 : 1) + ')';
  const filters: string[] = [];
  if (ooxmlAll(blip, 'grayscl').length) filters.push('grayscale(1)');
  const amf = ooxmlAll(blip, 'alphaModFix')[0];
  if (amf) img.style.opacity = String(ooxmlNum(ooxmlAttr(amf, 'amt'), 100000) / 100000);
  if (filters.length) img.style.filter = filters.join(' ');
  wrap.appendChild(img);
}
