// 【追加 0.10881】0.10832 までの page-flow.ts の vml・vmlShape と docx.ts の vmlLen・vmlStyle・vmlColor を凍結したもの (VML の図形の読みと要素作り)。
// 0.10881 からは読みが rust/kernels/src/office/ooxml/docx.rs の vml_json。wasm-kernels-10881 が、同じ文書から作った要素 (outerHTML) と浮動の置き方を比べる。
// this は DocxDoc の代わり (media・placeFloat・renderTxbx を持つ物)
/* eslint-disable */
import { htmlEl } from '../../../src/common/text/html';
import { imagePlaceholder, ooxmlAll, ooxmlAttr, ooxmlChild, ooxmlChildren, ooxmlRelId, ptToPx, svgEl } from '../../../src/office-core/common/prelude';
type WParaBuilder = any; type WRenderCtx = any; type WFloatSpec = any;
// VML の長さ (pt・in・cm・mm・px・em・pc。単位が無ければ px) を px にする。読めなければ null
export function vmlLen(v: string | null | undefined) {
  const m = /^\s*(-?[\d.]+)\s*(pt|in|cm|mm|px|em|pc)?/i.exec(v || '');
  if (!m) return null;
  const n = Number(m[1]);
  switch ((m[2] || 'px').toLowerCase()) {
    case 'pt': return ptToPx(n);
    case 'in': return n * 96;
    case 'cm': return n * 96 / 2.54;
    case 'mm': return n * 96 / 25.4;
    case 'pc': return ptToPx(n * 12);
    case 'em': return n * 16;
  }
  return n;
}
// VML の style 属性 (「名前:値;」の並び) を、名前 (小文字) → 値の表にする
export function vmlStyle(s: string | null | undefined) {
  const o: Record<string, string> = {};
  for (const part of String(s || '').split(';')) {
    const i = part.indexOf(':');
    if (i > 0) o[part.slice(0, i).trim().toLowerCase()] = part.slice(i + 1).trim();
  }
  return o;
}
const VML_COLORS: Record<string, string> = { black: '#000000', white: '#FFFFFF', red: '#FF0000', green: '#008000', blue: '#0000FF', yellow: '#FFFF00',
  gray: '#808080', silver: '#C0C0C0', navy: '#000080', maroon: '#800000', lime: '#00FF00', aqua: '#00FFFF', teal: '#008080',
  fuchsia: '#FF00FF', purple: '#800080', olive: '#808000', window: '#FFFFFF', windowText: '#000000' };
// VML の色 (#rgb・#rrggbb・色の名前) を #RRGGBB にする。読めなければ null
export function vmlColor(v: string | null | undefined) {
  if (!v) return null;
  const s = String(v).split(/[\s\[]/)[0].trim();
  if (/^#[0-9a-f]{3}$/i.test(s)) return ('#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3]).toUpperCase();
  if (/^#[0-9a-f]{6}$/i.test(s)) return s.toUpperCase();
  return VML_COLORS[s] || VML_COLORS[s.toLowerCase()] || null;
}

export const RefVml = {
  async vml(this: any, c: Element, pb: WParaBuilder, ctx: WRenderCtx) {
    for (const s of ooxmlChildren(c)) {
      if (!['shape', 'rect', 'roundrect', 'oval', 'line', 'image', 'group', 'polyline', 'arc'].includes(s.localName)) continue;
      const st = vmlStyle(ooxmlAttr(s, 'style'));
      const el = await (RefVml as any).vmlShape.call(this, s, ctx, st);
      if (!el) continue;
      const w = parseFloat(el.style.width) || 0, hh = parseFloat(el.style.height) || 0;
      if (st.position === 'absolute' && !(st['mso-position-horizontal-relative'] === 'char' && !st['mso-position-vertical-relative'])) {
        const wrap = ooxmlAll(s, 'wrap')[0];
        const wt = wrap ? ooxmlAttr(wrap, 'type') : null;
        const rel = (v: string | undefined, d: string) => (({ page: 'page', margin: 'margin', text: d, char: 'character', line: 'line',
          'left-margin-area': 'leftMargin', 'right-margin-area': 'rightMargin', 'top-margin-area': 'topMargin', 'bottom-margin-area': 'bottomMargin' } as Record<string, string>)[v!] || d);
        const spec: WFloatSpec = {
          rH: rel(st['mso-position-horizontal-relative'], 'column'), offH: vmlLen(st['margin-left'] || st.left || '0'),
          alH: st['mso-position-horizontal'] && st['mso-position-horizontal'] !== 'absolute' ? st['mso-position-horizontal'] : null,
          rV: rel(st['mso-position-vertical-relative'], 'paragraph'), offV: vmlLen(st['margin-top'] || st.top || '0'),
          alV: st['mso-position-vertical'] && st['mso-position-vertical'] !== 'absolute' ? st['mso-position-vertical'] : null,
          wrap: wt === 'topAndBottom' ? 'topBottom' : (wt === 'square' || wt === 'tight' || wt === 'through' ? 'square' : 'none'),
          behind: Number(st['z-index']) < 0, dist: { l: 0, r: 0, t: 0, b: 0 }
        };
        if (spec.alH) spec.offH = null;
        if (spec.alV) spec.offV = null;
        el.style.left = '0';
        el.style.top = '0';
        this.placeFloat(spec, el, w, hh, pb, ctx);
      } else {
        const box = htmlEl('span', 'ofd-inl');
        box.style.width = w + 'px';
        box.style.height = hh + 'px';
        el.style.left = '0';
        el.style.top = '0';
        box.appendChild(el);
        pb.add(box);
      }
    }
  },
  // VML の図形 (線・四角・円・角丸・折れ線・画像・テキストボックス) を 1 つ描く。scale はグループの中の縮み
  async vmlShape(this: any, s: Element, ctx: WRenderCtx, st: Record<string, string>, scale?: { x: number; y: number }): Promise<HTMLElement> {
    const ln = s.localName;
    let w = vmlLen(st.width) || 0, hh = vmlLen(st.height) || 0;
    if (scale) { w *= scale.x; hh *= scale.y; }
    const el = htmlEl('div', 'oc-shape ofd-vml');
    if (ln === 'line') {
      const fr = (ooxmlAttr(s, 'from') || '0,0').split(','), to = (ooxmlAttr(s, 'to') || '0,0').split(',');
      const x1 = vmlLen(fr[0]) || 0, y1 = vmlLen(fr[1]) || 0, x2 = vmlLen(to[0]) || 0, y2 = vmlLen(to[1]) || 0;
      w = Math.max(1, Math.abs(x2 - x1)); hh = Math.max(1, Math.abs(y2 - y1));
      st['margin-left'] = (Math.min(x1, x2) * 0.75) + 'pt';
      st['margin-top'] = (Math.min(y1, y2) * 0.75) + 'pt';
      const svg = svgEl('svg', { class: 'oc-geo', width: w, height: hh, viewBox: `0 0 ${w} ${hh}` });
      svg.appendChild(svgEl('line', { x1: x1 - Math.min(x1, x2), y1: y1 - Math.min(y1, y2), x2: x2 - Math.min(x1, x2), y2: y2 - Math.min(y1, y2),
        stroke: vmlColor(ooxmlAttr(s, 'strokecolor')) || '#000000', 'stroke-width': vmlLen(ooxmlAttr(s, 'strokeweight') || '0.75pt') || 1 }));
      el.appendChild(svg);
    }
    el.style.width = w + 'px';
    el.style.height = hh + 'px';
    if (st.rotation) el.style.transform = 'rotate(' + parseFloat(st.rotation) + 'deg)';
    if (ln === 'group') {
      const cs = (ooxmlAttr(s, 'coordsize') || '1000,1000').split(',').map(Number);
      const co = (ooxmlAttr(s, 'coordorigin') || '0,0').split(',').map(Number);
      const sx = w / (cs[0] || 1), sy = hh / (cs[1] || 1);
      for (const c of ooxmlChildren(s)) {
        if (!['shape', 'rect', 'roundrect', 'oval', 'line', 'image', 'group', 'polyline'].includes(c.localName)) continue;
        const cst = vmlStyle(ooxmlAttr(c, 'style'));
        const cw = (Number(parseFloat(cst.width)) || 0) * sx, ch = (Number(parseFloat(cst.height)) || 0) * sy;
        const sub = { ...cst, width: cw + 'px', height: ch + 'px' };
        const ce = await (RefVml as any).vmlShape.call(this, c, ctx, sub);
        if (!ce) continue;
        ce.style.left = ((Number(parseFloat(cst.left)) || 0) - (co[0] || 0)) * sx + 'px';
        ce.style.top = ((Number(parseFloat(cst.top)) || 0) - (co[1] || 0)) * sy + 'px';
        el.appendChild(ce);
      }
      return el;
    }
    const imd = ooxmlChild(s, 'imagedata');
    if (imd) {
      const id = ooxmlRelId(imd) || ooxmlAttr(imd, 'relid');
      const rel = id ? ctx.rels.get(id) : null;
      const m = rel && !rel.external ? await this.media.get(rel.target) : null;
      if (m?.url) {
        const img = htmlEl('img');
        img.alt = '';
        img.src = m.url;
        img.draggable = false;
        img.style.width = '100%';
        img.style.height = '100%';
        el.appendChild(img);
      } else {
        const ph = imagePlaceholder(m ? m.kind : 'unknown');
        ph.style.width = '100%';
        ph.style.height = '100%';
        el.appendChild(ph);
      }
      return el;
    }
    if (ln !== 'line') {
      const filled = !/^(f|false)$/i.test(ooxmlAttr(s, 'filled') || '');
      const stroked = !/^(f|false)$/i.test(ooxmlAttr(s, 'stroked') || '');
      const fillEl = ooxmlChild(s, 'fill');
      const fc = filled ? (vmlColor(ooxmlAttr(fillEl, 'color')) || vmlColor(ooxmlAttr(s, 'fillcolor')) || '#FFFFFF') : null;
      const sc = stroked ? (vmlColor(ooxmlAttr(ooxmlChild(s, 'stroke'), 'color')) || vmlColor(ooxmlAttr(s, 'strokecolor')) || '#000000') : null;
      const sw = vmlLen(ooxmlAttr(s, 'strokeweight') || '0.75pt') || 1;
      const isText = /t202/.test(ooxmlAttr(s, 'type') || '') || !!ooxmlChild(s, 'textbox');
      const custom = ln === 'shape' && ooxmlAttr(s, 'path') && !isText;
      if ((fc || sc) && !custom && w > 0 && hh > 0) {
        const svg = svgEl('svg', { class: 'oc-geo', width: w, height: hh, viewBox: `0 0 ${w} ${hh}` });
        let g;
        if (ln === 'oval') g = svgEl('ellipse', { cx: w / 2, cy: hh / 2, rx: Math.max(0, w / 2 - sw / 2), ry: Math.max(0, hh / 2 - sw / 2) });
        else {
          const arc = ln === 'roundrect' ? (parseFloat(ooxmlAttr(s, 'arcsize') || '0.2') / (/f$/.test(ooxmlAttr(s, 'arcsize') || '') ? 65536 : 1)) : 0;
          g = svgEl('rect', { x: sw / 2, y: sw / 2, width: Math.max(0, w - sw), height: Math.max(0, hh - sw), rx: Math.min(w, hh) * arc });
        }
        g.setAttribute('fill', fc || 'none');
        const op = ooxmlAttr(fillEl, 'opacity');
        if (op) g.setAttribute('fill-opacity', String(parseFloat(op) / (/f$/.test(op) ? 65536 : 1)));
        g.setAttribute('stroke', sc || 'none');
        g.setAttribute('stroke-width', String(sw));
        svg.appendChild(g);
        el.appendChild(svg);
      }
      const tbx = ooxmlChild(s, 'textbox');
      const content = tbx ? ooxmlAll(tbx, 'txbxContent')[0] : null;
      if (content) {
        const t = htmlEl('div', 'oc-tx');
        const ins = (ooxmlAttr(tbx, 'inset') || '7.2pt,3.6pt,7.2pt,3.6pt').split(',');
        const iv = (i: number, d: string) => vmlLen(ins[i] || d) ?? vmlLen(d);
        t.style.padding = iv(1, '3.6pt') + 'px ' + iv(2, '7.2pt') + 'px ' + iv(3, '3.6pt') + 'px ' + iv(0, '7.2pt') + 'px';
        if (/layout-flow:\s*vertical/.test(ooxmlAttr(tbx, 'style') || '')) t.style.writingMode = 'vertical-rl';
        await this.renderTxbx(t, content, ctx);   // 【変更 0.1152】中身を描き終えるまで待つ (dml の renderShape と同じ)
        el.appendChild(t);
      }
    }
    return el;
  },

};
