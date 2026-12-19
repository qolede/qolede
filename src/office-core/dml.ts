import { EMU_PER_PX, OfficeError, ooxmlAll, ooxmlAttr, dmlColor, fontStack, imagePlaceholder, mixHex, ooxmlChild, ooxmlChildren, ooxmlNum, ooxmlPath, readRels, ooxmlRelId, svgEl } from './prelude';
import { shapeParts } from './dml-geom';   // 【追加 0.3484】【変更 0.10102】形の計算は rust/kernels/src/dml_geom.rs
import { htmlEl } from '../common/html';   // 【変更 0.1674】0.1673 までは office-core/prelude
import type { OfficeMedia, OfficeRel, OfficeTheme, OfficeZip } from './prelude';
import { ignored } from '../common/ignore';
import { chartSvg } from './odf-chart';
import { dmlChartRead } from './dml-chart';
// 【追加 0.323】型。図を置く箱 (親の座標系での位置と大きさ、px)
export interface DmlBox { x: number; y: number; w: number; h: number; }
/** 描くときの手がかり (Excel の図と Word の図形で共通。Word は他にも持たせて渡す) */
export interface DmlCtx {
  theme: OfficeTheme; z?: OfficeZip; part?: string; rels?: Map<string, OfficeRel>; media?: OfficeMedia;
  grpFill?: DmlFill | null; dgDepth?: number; defaultSz?: number; defaultFont?: string | null;
  renderTxbx?: (host: HTMLElement, content: Element | null, dgDepth?: number) => Promise<void> | void;   // 【変更 0.948】dgDepth を渡す。【変更 0.1152】描き終わりを待てる
  [k: string]: any;
}
type DmlColor = { color: string; alpha: number };
/** 塗り (単色・グラデーション grad・画像 blip のどれか) */
export interface DmlFill { color?: string; alpha?: number; grad?: { pos: number; c: DmlColor }[]; ang?: number; blip?: Element; }
interface DmlLineEnd { type: string; w: string; len: string; }
/** 【変更 0.3484】custDash: 自前の破線 (線の幅に対する長さ・間の組)、cap: 線の端 (SVG の stroke-linecap) */
interface DmlLine { color: string; alpha: number; width: number; dash: string | null; head: DmlLineEnd | null; tail: DmlLineEnd | null; custDash?: number[] | null; cap?: string | null; }
/** 位置・大きさ・回転 (EMU。ch* はグループの子の座標の空間) */
export interface DmlXfrm {
  x: number; y: number; cx: number; cy: number; chx: number | null; chy: number | null; chcx: number | null; chcy: number | null;
  rot: number; flipH: boolean; flipV: boolean;
}
/** 形の経路 (open は線だけの形、evenodd は穴あき) */
// -------------------------------------------------------------------------------------------------
// DrawingML (Excel の図・Word の図形と画像で共通の描き方)
//
// 図 1 つを「位置と大きさを持つ div」にして返す。形は SVG、図形の中の文字は
// HTML で重ねる。形は Office の既定図形のうち、成果品でよく見るもの
// (四角・角丸・楕円・三角・矢印・線・かっこ・吹き出し・フローチャート) を
// 描き、それ以外は四角で代用する。自由曲線 (custGeom) は経路をそのまま描く。
// 【変更 0.3484】既定図形 187 種と自由曲線は、定義の計算式どおりに office-core/dml-geom で描く (上の手描きは定義に無い名前の予備)。
// -------------------------------------------------------------------------------------------------
let gradSeq = 0;
const f = (n: number) => Math.round(n * 100) / 100;

// 【変更 0.10102】形の計算 (調整値・既定図形 187 種・自由曲線・定義に無い名前の予備) は rust/kernels/src/dml_geom.rs (dml-geom.ts の shapeParts)。
//   0.10101 までの adjOf・rr・ell・poly・star・presetPath・avMap・custDef・customPath は tests/unit/ref/dml-shape-geom-ts.ts
/** 【追加 0.3484】経路の塗りの明暗 (lighten・darken など。円柱の上面・立方体の側面) */
function shadeFill(color: string, mode: string): string {
  const k = ({ darken: [0, 0.4], darkenLess: [0, 0.2], lighten: [1, 0.4], lightenLess: [1, 0.2] } as Record<string, [number, number]>)[mode];
  return k && /^#[0-9A-Fa-f]{6}$/.test(color) ? mixHex(color, k[0] ? '#FFFFFF' : '#000000', k[1]) : color;
}
// 塗りと線 (図形の spPr と、図形の既定 style を合わせて決める)
function fillOf(spPr: Element | null, style: Element | null, ctx: DmlCtx): DmlFill | null {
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
function lineOf(spPr: Element | null, style: Element | null, ctx: DmlCtx): DmlLine | null {   // 【変更 0.1633】使っていなかった第 4 引数 (isConnector) を外した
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
// 【変更 0.3484】破線の長さ・間を ECMA-376 (20.1.10.48 ST_PresetLineDashVal) の図・LibreOffice と同じ比にした。0.3483 までは
//   dash が 3:3 (正しくは 4:3)、dot が 1:1 (正しくは 1:3)、sysDash が 3:3 (正しくは 3:1)、sysDashDot・sysDashDotDot が長い破線の
//   形だった (OOXML を OSS と比べた結果_20261212 の E4)。単位は線の幅
const DASHES: Record<string, number[]> = {
  dot: [1, 3], dash: [4, 3], lgDash: [8, 3], dashDot: [4, 3, 1, 3], lgDashDot: [8, 3, 1, 3], lgDashDotDot: [8, 3, 1, 3, 1, 3],
  sysDot: [1, 1], sysDash: [3, 1], sysDashDot: [3, 1, 1, 1], sysDashDotDot: [3, 1, 1, 1, 1, 1]
};
export function dashArray(d: string | null, w: number, cust?: number[] | null) {
  const k = cust && cust.length ? cust : d ? DASHES[d] : null;
  return k ? k.map(x => f(x * w)).join(' ') : null;
}
// 線の端の形 (矢印・菱形・円など) を SVG の marker にして defs に足す。大きさは sm・med・lg、start なら始点の向きに返す
function marker(svg: SVGElement, id: string, end: DmlLineEnd, color: string, start: boolean) {
  const defs = svg.querySelector('defs') || svg.insertBefore(svgEl('defs'), svg.firstChild);
  const sz: Record<string, number> = { sm: 2, med: 3, lg: 5 };
  const mw = sz[end.w] || 3, ml = sz[end.len] || 3;
  const m = svgEl('marker', { id, viewBox: '0 0 10 10', refX: end.type === 'oval' || end.type === 'diamond' ? 5 : 9, refY: 5,
    markerWidth: ml, markerHeight: mw, orient: start ? 'auto-start-reverse' : 'auto', markerUnits: 'strokeWidth' });
  let shape: SVGElement;
  if (end.type === 'arrow') shape = svgEl('path', { d: 'M0,0 L10,5 L0,10', fill: 'none', stroke: color, 'stroke-width': 1.5 });
  else if (end.type === 'oval') shape = svgEl('circle', { cx: 5, cy: 5, r: 4, fill: color });
  else if (end.type === 'diamond') shape = svgEl('path', { d: 'M5,0 L10,5 L5,10 L0,5 Z', fill: color });
  else if (end.type === 'stealth') shape = svgEl('path', { d: 'M0,0 L10,5 L0,10 L3,5 Z', fill: color });
  else shape = svgEl('path', { d: 'M0,0 L10,5 L0,10 Z', fill: color });
  m.appendChild(shape);
  defs.appendChild(m);
  return 'url(#' + id + ')';
}

// 図形の置き場 (xfrm: 位置・大きさ・回転・反転、グループなら子の座標の空間) を読む
function xfrmOf(spPr: Element | null): DmlXfrm | null {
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
// 図形の箱を、要素の位置と大きさ (px) にする。回転があれば CSS の rotate
function place(el: HTMLElement, box: DmlBox, xf: DmlXfrm | null) {
  el.style.left = f(box.x) + 'px';
  el.style.top = f(box.y) + 'px';
  el.style.width = f(Math.max(0, box.w)) + 'px';
  el.style.height = f(Math.max(0, box.h)) + 'px';
  if (xf?.rot) el.style.transform = 'rotate(' + f(xf.rot) + 'deg)';
}

// AlternateContent: 分かる方を選ぶ。スライサーなど知らない図は代替 (Fallback) にする。
function choose(node: Element | null): Element | null | undefined {
  if (!node || node.localName !== 'AlternateContent') return node;
  const ch = ooxmlChild(node, 'Choice');
  const pick = (e: Element | null) => e ? ooxmlChildren(e).find(k => ['sp', 'pic', 'grpSp', 'cxnSp', 'graphicFrame', 'wsp', 'wgp', 'drawing', 'pict'].includes(k.localName)) : null;
  const c = pick(ch);
  if (c && c.localName === 'graphicFrame') {
    const uri = ooxmlAttr(ooxmlPath(c, 'graphic', 'graphicData'), 'uri') || '';
    if (!/chart|diagram|picture/.test(uri)) return pick(ooxmlChild(node, 'Fallback')) || c;
  }
  return c || pick(ooxmlChild(node, 'Fallback'));
}

// 図 1 つを描く。box は親の座標系での位置 (px)。
async function render(node0: Element | null, box: DmlBox, ctx: DmlCtx): Promise<HTMLElement | null> {
  const node = choose(node0);
  if (!node) return null;
  switch (node.localName) {
    case 'pic': return await renderPic(node, box, ctx);
    case 'grpSp': case 'wgp': case 'wpc': return await renderGroup(node, box, ctx);
    case 'graphicFrame': return await renderFrame(node, box, ctx);
    case 'sp': case 'cxnSp': case 'wsp': return renderShape(node, box, ctx);
  }
  return null;
}

// グループの図形: 箱を置き、子の座標の空間 (chOff・chExt) を箱の中の px に写して子を描く
async function renderGroup(node: Element, box: DmlBox, ctx: DmlCtx) {
  const g = htmlEl('div', 'oc-shape oc-grp');
  const gp = ooxmlChild(node, 'grpSpPr');
  const xf = xfrmOf(gp);
  place(g, box, xf);
  // 子の座標 (chOff / chExt の空間) → この箱の中の px
  const chx = xf && xf.chx !== null ? xf.chx : (xf ? xf.x : 0);
  const chy = xf && xf.chy !== null ? xf.chy : (xf ? xf.y : 0);
  const chcx = xf?.chcx ? xf.chcx : (xf?.cx ? xf.cx : box.w * EMU_PER_PX);
  const chcy = xf?.chcy ? xf.chcy : (xf?.cy ? xf.cy : box.h * EMU_PER_PX);
  const sx = box.w / chcx, sy = box.h / chcy;
  const sub = { ...ctx, grpFill: fillOf(gp, null, ctx) || ctx.grpFill };
  for (const c0 of ooxmlChildren(node)) {
    const c = choose(c0);
    if (!c || !['sp', 'pic', 'grpSp', 'cxnSp', 'graphicFrame', 'wsp', 'wgp'].includes(c.localName)) continue;
    const sp = ooxmlChild(c, 'spPr') || ooxmlChild(c, 'grpSpPr');
    let cx: Pick<DmlXfrm, 'x' | 'y' | 'cx' | 'cy'> | null = xfrmOf(sp);
    if (c.localName === 'graphicFrame') {
      const x = ooxmlChild(c, 'xfrm');
      if (x) cx = { x: ooxmlNum(ooxmlAttr(ooxmlChild(x, 'off'), 'x'), 0), y: ooxmlNum(ooxmlAttr(ooxmlChild(x, 'off'), 'y'), 0), cx: ooxmlNum(ooxmlAttr(ooxmlChild(x, 'ext'), 'cx'), 0), cy: ooxmlNum(ooxmlAttr(ooxmlChild(x, 'ext'), 'cy'), 0) };
    }
    if (!cx) continue;
    const cb = { x: (cx.x - chx) * sx, y: (cx.y - chy) * sy, w: cx.cx * sx, h: cx.cy * sy };
    const el = await render(c, cb, sub);
    if (el) g.appendChild(el);
  }
  return g;
}

// 画像の図形: 箱を置き、塗り (blipFill) の画像を入れる
async function renderPic(node: Element, box: DmlBox, ctx: DmlCtx) {
  const wrap = htmlEl('div', 'oc-shape oc-pic');
  const spPr = ooxmlChild(node, 'spPr');
  const xf = xfrmOf(spPr);
  place(wrap, box, xf);
  const bf = ooxmlChild(node, 'blipFill');
  await fillImage(wrap, bf, ctx, xf);
  const ln = lineOf(spPr, ooxmlChild(node, 'style'), ctx);
  if (ln) wrap.style.outline = f(ln.width) + 'px solid ' + ln.color;
  return wrap;
}
// 画像を箱いっぱいに置く (トリミング srcRect も反映)
async function fillImage(wrap: HTMLElement, bf: Element | null, ctx: DmlCtx, xf: DmlXfrm | null) {   // 【変更 0.1633】使っていなかった box を外した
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

// グラフィックの枠 (graphicFrame): 中身の種類 (画像・表・グラフなど) を見て描く
async function renderFrame(node: Element, box: DmlBox, ctx: DmlCtx) {
  const gd = ooxmlPath(node, 'graphic', 'graphicData');
  const uri = ooxmlAttr(gd, 'uri') || '';
  const el = htmlEl('div', 'oc-shape oc-frame');
  place(el, box, null);
  if (/picture/.test(uri)) {
    const pic = ooxmlChild(gd, 'pic');
    if (pic) return await renderPic(pic, box, ctx);
  }
  if (/chart/.test(uri)) {
    const c = ooxmlChild(gd, 'chart');
    el.appendChild(await chartBox(ooxmlRelId(c), ctx, box));
    return el;
  }
  if (/diagram/.test(uri)) {
    el.appendChild(await diagramBox(ooxmlChild(gd, 'relIds'), ctx));
    return el;
  }
  el.appendChild(htmlEl('div', 'oc-ph', '埋め込まれたオブジェクト (表示できません)'));
  return el;
}
// グラフ: 【変更 0.961】グラフの部品 (c:chartSpace) を読んで描く (dml-chart → odf-chart の chartSvg)。
// 0.960 までは種類と表題を示す枠だけだった。読めないグラフは今までどおり枠にする。box は描く大きさ (px)
async function chartBox(id: string | null, ctx: DmlCtx, box?: { w: number; h: number }) {
  // 【変更 0.10101】部品の読みは rust/kernels/src/dml_chart.rs (dmlChartRead)。部品が無い・根から壊れているときの枠は「グラフ」
  let lb = { kind: 'グラフ', title: '' };
  try {
    const rel = id && ctx.rels ? ctx.rels.get(id) : null;
    const text = rel && !rel.external && ctx.z ? await ctx.z.text(rel.target) : null;
    const r = dmlChartRead(text, ctx.theme || null, !!ctx.date1904);
    lb = r;
    if (r.bad) throw new OfficeError('グラフを読めませんでした。');
    const c = r.chart;
    if (c?.series.length) {
      const w = Math.max(80, Math.round(box && box.w > 0 ? box.w : 480)), hh = Math.max(60, Math.round(box && box.h > 0 ? box.h : 320));
      const img = htmlEl('img', 'oc-chart-img');
      img.alt = c.title || 'グラフ';
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(chartSvg(c, w, hh));
      img.style.cssText = 'display:block;width:100%;height:100%';
      img.draggable = false;
      return img;
    }
  } catch (e) { ignored('読めないグラフは種類と表題の枠にする', e); }
  const d = htmlEl('div', 'oc-ph oc-chart');
  d.textContent = '📊 ' + lb.kind + (lb.title ? '「' + lb.title + '」' : '') + ' (グラフを描けませんでした)';
  return d;
}
// SmartArt: Office が保存しておく「描画済みの図形」(diagramDrawing) があればそれを描く
async function diagramBox(relIds: Element | null, ctx: DmlCtx) {   // 【変更 0.1633】使っていなかった box を外した
  // 【修正 0.185】SmartArt の中に自分自身を指す SmartArt があると、終わりなく描き続けた。深さに上限を置く。
  if ((ctx.dgDepth || 0) >= 4) return htmlEl('div', 'oc-ph', 'SmartArt (表示できません)');
  try {
    const z = ctx.z, dmId = ooxmlRelId(relIds, 'dm');
    const dm = ctx.rels && dmId ? ctx.rels.get(dmId) : null;
    const dmDoc = dm && z ? await z.xml(dm.target) : null;
    const ext = dmDoc ? ooxmlAll(dmDoc, 'dataModelExt')[0] : null;
    const drId = ext ? ooxmlAttr(ext, 'relId') : null;
    const dr = drId && ctx.rels ? ctx.rels.get(drId) : null;
    const doc = dr && z ? await z.xml(dr.target) : null;
    const tree = doc ? ooxmlAll(doc, 'spTree')[0] : null;
    if (tree && dr && z) {
      const rels = await readRels(z, dr.target);
      const sub = { ...ctx, rels, dgDepth: (ctx.dgDepth || 0) + 1 };
      const g = htmlEl('div', 'oc-shape oc-grp');
      g.style.left = '0'; g.style.top = '0'; g.style.width = '100%'; g.style.height = '100%';
      for (const c of ooxmlChildren(tree)) {
        const sp = ooxmlChild(c, 'spPr');
        const xf = xfrmOf(sp);
        if (!xf) continue;
        const cb = { x: xf.x / EMU_PER_PX, y: xf.y / EMU_PER_PX, w: xf.cx / EMU_PER_PX, h: xf.cy / EMU_PER_PX };
        const el = await render(c, cb, sub);
        if (el) g.appendChild(el);
      }
      return g;
    }
  } catch {}
  return htmlEl('div', 'oc-ph', 'SmartArt (表示できません)');
}

// 【変更 0.1152】async にして、塗りの画像 (fillImage) と Word の文字枠の中身 (renderTxbx) を待つ。0.1151 までは待たずに返したので、
//   文字枠の中の画像の後ろの段落が文書を描き終えた後に足され、その段落のタブの幅が決まらず (layoutTabs の後)、失敗は画面の隅の知らせになった
async function renderShape(node: Element, box: DmlBox, ctx: DmlCtx) {
  const spPr = ooxmlChild(node, 'spPr');
  const style = ooxmlChild(node, 'style');
  const xf = xfrmOf(spPr);
  const el = htmlEl('div', 'oc-shape');
  place(el, box, xf);
  const w = Math.max(0, box.w), hh = Math.max(0, box.h);
  const geomP = ooxmlChild(spPr, 'prstGeom'), geomC = ooxmlChild(spPr, 'custGeom');
  const isConn = node.localName === 'cxnSp';
  // 【変更 0.3484】形は定義の式で計算する (office-core/dml-geom。既定図形 187 種と自由曲線の計算式)。定義に無い名前だけ今までの手描き
  const list = shapeParts(geomP, geomC, w, hh);   // 【変更 0.10102】rust/kernels/src/dml_geom.rs
  const shapeFill = (list.every(x => x.fill === 'none') || isConn) ? null : fillOf(spPr, style, ctx);
  const line = lineOf(spPr, style, ctx);
  if (shapeFill || line) {
    const svg = svgEl('svg', { class: 'oc-geo', width: f(w), height: f(hh), viewBox: `0 0 ${f(w)} ${f(hh)}`, 'aria-hidden': 'true' });
    if (xf && (xf.flipH || xf.flipV)) svg.style.transform = 'scale(' + (xf.flipH ? -1 : 1) + ',' + (xf.flipV ? -1 : 1) + ')';
    let gradId: string | null = null, blipDone = false;
    const markers = line ? { head: line.head ? marker(svg, 'ocm' + (++gradSeq), line.head, line.color, true) : null, tail: line.tail ? marker(svg, 'ocm' + (++gradSeq), line.tail, line.color, false) : null } : null;
    const openCount = list.filter(x => x.fill === 'none' && x.stroke).length;
    // 塗りをすべて描いてから線をすべて引く (Apache POI・Office と同じ。chartX などは線の経路が塗りの経路より前にある)
    for (const part of list) {
      const fill = part.fill === 'none' || isConn ? null : shapeFill;
      if (!fill) continue;
      const p = svgEl('path', { d: part.d, stroke: 'none' });
      if (part.evenodd) p.setAttribute('fill-rule', 'evenodd');
      if (fill.grad) {
        if (!gradId) {
          gradId = 'ocg' + (++gradSeq);
          const lg = svgEl('linearGradient', { id: gradId, gradientTransform: 'rotate(' + f(fill.ang ?? 90) + ' .5 .5)' });
          for (const s of fill.grad) lg.appendChild(svgEl('stop', { offset: s.pos, 'stop-color': s.c.color, 'stop-opacity': s.c.alpha }));
          const defs = svgEl('defs');
          defs.appendChild(lg);
          svg.appendChild(defs);
        }
        p.setAttribute('fill', 'url(#' + gradId + ')');
      } else if (fill.blip) {
        if (!blipDone) { blipDone = true; const pic = htmlEl('div', 'oc-pic oc-fillpic'); await fillImage(pic, fill.blip, ctx, null); el.appendChild(pic); }
        continue;
      } else {
        if (!fill.color) continue;
        p.setAttribute('fill', shadeFill(fill.color, part.fill));
        if (fill.alpha !== undefined && fill.alpha < 1) p.setAttribute('fill-opacity', String(f(fill.alpha)));
      }
      svg.appendChild(p);
    }
    if (line) for (const part of list) {
      if (!part.stroke) continue;
      const p = svgEl('path', { d: part.d, fill: 'none' });
      p.setAttribute('stroke', line.color);
      p.setAttribute('stroke-width', String(f(line.width)));
      if (line.alpha < 1) p.setAttribute('stroke-opacity', String(f(line.alpha)));
      const da = dashArray(line.dash, line.width, line.custDash);
      if (da) p.setAttribute('stroke-dasharray', da);
      if (line.cap) p.setAttribute('stroke-linecap', line.cap);
      // 矢印は線だけの経路 (線・コネクタ) に付ける。閉じた形しか無ければ 0.3483 までと同じく、その経路に
      if (markers && (part.fill === 'none' || !openCount)) {
        if (markers.tail) p.setAttribute('marker-end', markers.tail);
        if (markers.head) p.setAttribute('marker-start', markers.head);
      }
      svg.appendChild(p);
    }
    el.appendChild(svg);
  }
  // 図形の中の文字
  const tb = ooxmlChild(node, 'txBody');
  const txbx = ooxmlChild(node, 'txbx');
  const bodyPr = ooxmlChild(node, 'bodyPr') || ooxmlChild(tb, 'bodyPr');
  if ((tb && hasText(tb)) || txbx) {
    const t = htmlEl('div', 'oc-tx');
    // 文字の枠の内側の余白 n (EMU、指定が無ければ d) を画素に
    const ins = (n: string, d: number) => ooxmlNum(ooxmlAttr(bodyPr, n), d) / EMU_PER_PX;
    t.style.padding = f(ins('tIns', 45720)) + 'px ' + f(ins('rIns', 91440)) + 'px ' + f(ins('bIns', 45720)) + 'px ' + f(ins('lIns', 91440)) + 'px';
    const anc = ooxmlAttr(bodyPr, 'anchor') || 't';
    t.style.justifyContent = anc === 'ctr' ? 'center' : (anc === 'b' ? 'flex-end' : 'flex-start');
    const vert = ooxmlAttr(bodyPr, 'vert');
    if (vert === 'vert' || vert === 'eaVert' || vert === 'wordArtVertRtl' || vert === 'mongolianVert') t.style.writingMode = 'vertical-rl';
    else if (vert === 'vert270') { t.style.writingMode = 'vertical-rl'; t.style.transform = 'rotate(180deg)'; }
    if (ooxmlAttr(bodyPr, 'wrap') === 'none') t.style.whiteSpace = 'nowrap';
    // 【修正 0.948】SmartArt の深さ (dgDepth) をテキストボックスの中の Word の図まで引き継ぐ。0.946 までは Word の側で 0 に戻り、
    // SmartArt → テキストボックス → 同じ SmartArt … が終わらなかった (0.185 の上限のすり抜け)
    if (txbx && ctx.renderTxbx) await ctx.renderTxbx(t, ooxmlChild(txbx, 'txbxContent'), ctx.dgDepth || 0);
    else if (tb) dmlText(t, tb, style, ctx);
    el.appendChild(t);
  }
  return el;
}
function hasText(tb: Element) {
  return ooxmlAll(tb, 't').some(t => t.textContent.length > 0);
}
// DrawingML の文字 (a:p / a:r)
function dmlText(host: HTMLElement, tb: Element, style: Element | null, ctx: DmlCtx) {
  const th = ctx.theme;
  const fref = ooxmlChild(style, 'fontRef');
  const defColor = fref ? dmlColor(fref, th) : null;
  const major = fref && ooxmlAttr(fref, 'idx') === 'major';
  const lst = ooxmlChild(tb, 'lstStyle');
  const lvl1 = ooxmlPath(lst, 'lvl1pPr', 'defRPr');
  for (const p of ooxmlChildren(tb, 'p')) {
    const pe = htmlEl('div', 'oc-tp');
    const pPr = ooxmlChild(p, 'pPr');
    const algn = ooxmlAttr(pPr, 'algn');
    if (algn) pe.style.textAlign = ({ l: 'left', ctr: 'center', r: 'right', just: 'justify', dist: 'justify' } as Record<string, string>)[algn] || 'left';
    const marL = ooxmlNum(ooxmlAttr(pPr, 'marL'), 0), ind = ooxmlNum(ooxmlAttr(pPr, 'indent'), 0);
    if (marL) pe.style.paddingLeft = f(marL / EMU_PER_PX) + 'px';
    if (ind) pe.style.textIndent = f(ind / EMU_PER_PX) + 'px';
    const end = ooxmlChild(p, 'endParaRPr');
    let any = false;
    for (const r of ooxmlChildren(p)) {
      if (r.localName === 'br') { pe.appendChild(htmlEl('br')); continue; }
      if (r.localName !== 'r' && r.localName !== 'fld') continue;
      const te = ooxmlChild(r, 't');
      const s = htmlEl('span', null, te ? te.textContent : '');
      runStyle(s, ooxmlChild(r, 'rPr') || lvl1, defColor, major, ctx);
      pe.appendChild(s);
      any = true;
    }
    if (!any) {
      const s = htmlEl('span', null, '​');
      runStyle(s, end || lvl1, defColor, major, ctx);
      pe.appendChild(s);
    }
    host.appendChild(pe);
  }
}
// 文字の書式 (rPr: 大きさ・太字・斜体・下線・取り消し線・色・書体) を span の CSS にする。指定の無い色は defColor、書体はテーマから引く
function runStyle(s: HTMLElement, rPr: Element | null, defColor: DmlColor | null, major: boolean | null, ctx: DmlCtx) {
  const th = ctx.theme;
  const sz = ooxmlNum(ooxmlAttr(rPr, 'sz'), null);
  s.style.fontSize = (sz ? sz / 100 : (ctx.defaultSz || 11)) + 'pt';
  if (ooxmlAttr(rPr, 'b') === '1') s.style.fontWeight = 'bold';
  if (ooxmlAttr(rPr, 'i') === '1') s.style.fontStyle = 'italic';
  const u = ooxmlAttr(rPr, 'u'), st = ooxmlAttr(rPr, 'strike');
  const deco: string[] = [];
  if (u && u !== 'none') deco.push('underline');
  if (st && st !== 'noStrike') deco.push('line-through');
  if (deco.length) s.style.textDecoration = deco.join(' ');
  const bl = ooxmlNum(ooxmlAttr(rPr, 'baseline'), 0);
  if (bl) { s.style.verticalAlign = bl > 0 ? 'super' : 'sub'; s.style.fontSize = 'smaller'; }
  const c = dmlColor(ooxmlChild(rPr, 'solidFill'), th) || defColor;
  s.style.color = c ? c.color : '#000000';
  const tf = (e: Element | null) => {
    const v = ooxmlAttr(e, 'typeface');
    if (!v) return null;
    if (v === '+mn-lt') return th.fonts.minorLatin;
    if (v === '+mj-lt') return th.fonts.majorLatin;
    if (v === '+mn-ea') return th.fonts.minorEa;
    if (v === '+mj-ea') return th.fonts.majorEa;
    return v;
  };
  const lat = tf(ooxmlChild(rPr, 'latin')) || (major ? th.fonts.majorLatin : th.fonts.minorLatin);
  const ea = tf(ooxmlChild(rPr, 'ea')) || (major ? th.fonts.majorEa : th.fonts.minorEa) || ctx.defaultFont;
  s.style.fontFamily = fontStack([lat, ea, ctx.defaultFont]);
}

// 【変更 0.1734】即時関数 (export const Dml = (() => { … return { … }; })()) をやめ、中の関数をモジュールの直下に置いた (中身はそのまま、字下げだけ)
export const Dml = { render, choose, xfrmOf, fillImage, chartBox, diagramBox };
