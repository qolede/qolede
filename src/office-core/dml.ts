import { EMU_PER_PX, OfficeError, ooxmlAll, ooxmlAttr, dmlColor, fontStack, imagePlaceholder, mixHex, ooxmlChild, ooxmlChildren, ooxmlNum, ooxmlPath, readRels, ooxmlRelId, svgEl } from './prelude';
import { geomParts, presetParts } from './dml-geom';   // 【追加 0.3484】
import type { PresetDef } from './dml-geom';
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
interface DmlPath { d: string; open?: boolean; evenodd?: boolean; }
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

// 図形の調整値 (avLst の gd の「val 数」) を名前 → 数の表にする
function adjOf(geom: Element | null) {
  const av: Record<string, number> = {};
  for (const gd of ooxmlChildren(ooxmlChild(geom, 'avLst'), 'gd')) {
    const m = /^val\s+(-?\d+)/.exec(ooxmlAttr(gd, 'fmla') || '');
    if (m) av[ooxmlAttr(gd, 'name')!] = Number(m[1]);
  }
  return av;
}
function rr(w: number, h: number, r: number) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  return `M${f(r)},0 H${f(w - r)} A${f(r)},${f(r)} 0 0 1 ${f(w)},${f(r)} V${f(h - r)} A${f(r)},${f(r)} 0 0 1 ${f(w - r)},${f(h)} H${f(r)} A${f(r)},${f(r)} 0 0 1 0,${f(h - r)} V${f(r)} A${f(r)},${f(r)} 0 0 1 ${f(r)},0 Z`;
}
function ell(cx: number, cy: number, rx: number, ry: number) {
  return `M${f(cx - rx)},${f(cy)} A${f(rx)},${f(ry)} 0 1 0 ${f(cx + rx)},${f(cy)} A${f(rx)},${f(ry)} 0 1 0 ${f(cx - rx)},${f(cy)} Z`;
}
function poly(pts: number[][], close = true) {
  return 'M' + pts.map(p => f(p[0]) + ',' + f(p[1])).join(' L') + (close ? ' Z' : '');
}
// n 個の頂点の星形の頂点の並び (幅 w・高さ h の箱に内接。inner は内側の頂点の半径の比)
function star(n: number, w: number, h: number, inner: number) {
  const pts: number[][] = [];
  for (let i = 0; i < n * 2; i++) {
    const a = -Math.PI / 2 + i * Math.PI / n;
    const r = i % 2 ? inner : 1;
    pts.push([w / 2 + Math.cos(a) * w / 2 * r, h / 2 + Math.sin(a) * h / 2 * r]);
  }
  return poly(pts);
}
// 既定図形 → SVG の経路。open = 線だけの形 (塗らない)
function presetPath(p: string, w: number, h: number, av: Record<string, number>): DmlPath {
  const ss = Math.min(w, h);
  // 調整値 n (指定が無ければ d) を 1 を 100000 とした割合に
  const a = (n: string, d: number) => (av[n] !== undefined ? av[n] : d) / 100000;
  switch (p) {
    case 'roundRect': case 'flowChartAlternateProcess': return { d: rr(w, h, ss * a('adj', 16667)) };
    case 'flowChartTerminator': return { d: rr(w, h, ss / 2) };
    case 'ellipse': case 'flowChartConnector': case 'cloud': case 'cloudCallout': return { d: ell(w / 2, h / 2, w / 2, h / 2) };
    case 'triangle': case 'flowChartExtract': return { d: poly([[w * a('adj', 50000), 0], [w, h], [0, h]]) };
    case 'flowChartMerge': return { d: poly([[0, 0], [w, 0], [w / 2, h]]) };
    case 'rtTriangle': return { d: poly([[0, 0], [w, h], [0, h]]) };
    case 'diamond': case 'flowChartDecision': return { d: poly([[w / 2, 0], [w, h / 2], [w / 2, h], [0, h / 2]]) };
    case 'parallelogram': case 'flowChartInputOutput': {
      const o = p === 'parallelogram' ? ss * a('adj', 25000) : w / 5;
      return { d: poly([[o, 0], [w, 0], [w - o, h], [0, h]]) };
    }
    case 'trapezoid': { const o = ss * a('adj', 25000); return { d: poly([[0, h], [o, 0], [w - o, 0], [w, h]]) }; }
    case 'flowChartManualOperation': return { d: poly([[0, 0], [w, 0], [w * 0.8, h], [w * 0.2, h]]) };
    case 'pentagon': return { d: poly([[w / 2, 0], [w, h * 0.38], [w * 0.81, h], [w * 0.19, h], [0, h * 0.38]]) };
    case 'hexagon': case 'flowChartPreparation': {
      const o = p === 'hexagon' ? ss * a('adj', 25000) : w / 5;
      return { d: poly([[o, 0], [w - o, 0], [w, h / 2], [w - o, h], [o, h], [0, h / 2]]) };
    }
    case 'octagon': { const o = ss * a('adj', 29289); return { d: poly([[o, 0], [w - o, 0], [w, o], [w, h - o], [w - o, h], [o, h], [0, h - o], [0, o]]) }; }
    case 'homePlate': { const o = ss * a('adj', 50000); return { d: poly([[0, 0], [w - o, 0], [w, h / 2], [w - o, h], [0, h]]) }; }
    case 'chevron': { const o = ss * a('adj', 50000); return { d: poly([[0, 0], [w - o, 0], [w, h / 2], [w - o, h], [0, h], [o, h / 2]]) }; }
    case 'rightArrow': case 'leftArrow': {
      const t = h * a('adj1', 50000), hl = ss * a('adj2', 50000), y1 = (h - t) / 2;
      let pts = [[0, y1], [w - hl, y1], [w - hl, 0], [w, h / 2], [w - hl, h], [w - hl, h - y1], [0, h - y1]];
      if (p === 'leftArrow') pts = pts.map(q => [w - q[0], q[1]]);
      return { d: poly(pts) };
    }
    case 'upArrow': case 'downArrow': {
      const t = w * a('adj1', 50000), hl = ss * a('adj2', 50000), x1 = (w - t) / 2;
      let pts = [[x1, h], [x1, hl], [0, hl], [w / 2, 0], [w, hl], [w - x1, hl], [w - x1, h]];
      if (p === 'downArrow') pts = pts.map(q => [q[0], h - q[1]]);
      return { d: poly(pts) };
    }
    case 'leftRightArrow': {
      const t = h * a('adj1', 50000), hl = ss * a('adj2', 50000), y1 = (h - t) / 2;
      return { d: poly([[0, h / 2], [hl, 0], [hl, y1], [w - hl, y1], [w - hl, 0], [w, h / 2], [w - hl, h], [w - hl, h - y1], [hl, h - y1], [hl, h]]) };
    }
    case 'upDownArrow': {
      const t = w * a('adj1', 50000), hl = ss * a('adj2', 50000), x1 = (w - t) / 2;
      return { d: poly([[w / 2, 0], [w, hl], [w - x1, hl], [w - x1, h - hl], [w, h - hl], [w / 2, h], [0, h - hl], [x1, h - hl], [x1, hl], [0, hl]]) };
    }
    case 'star4': return { d: star(4, w, h, 0.25) };
    case 'star5': return { d: star(5, w, h, 0.382) };
    case 'star6': return { d: star(6, w, h, 0.5) };
    case 'star8': return { d: star(8, w, h, 0.62) };
    case 'plus': case 'mathPlus': {
      const o = ss * a('adj', 25000);
      return { d: poly([[o, 0], [w - o, 0], [w - o, o], [w, o], [w, h - o], [w - o, h - o], [w - o, h], [o, h], [o, h - o], [0, h - o], [0, o], [o, o]]) };
    }
    case 'can': case 'flowChartMagneticDisk': {
      const ry = Math.min(h / 2, ss * a('adj', 25000) / 2);
      return { d: `M0,${f(ry)} A${f(w / 2)},${f(ry)} 0 0 1 ${f(w)},${f(ry)} V${f(h - ry)} A${f(w / 2)},${f(ry)} 0 0 1 0,${f(h - ry)} Z M0,${f(ry)} A${f(w / 2)},${f(ry)} 0 0 0 ${f(w)},${f(ry)}` };
    }
    case 'cube': {
      const o = ss * a('adj', 25000);
      return { d: poly([[0, o], [o, 0], [w, 0], [w, h - o], [w - o, h], [0, h]]) + ` M0,${f(o)} H${f(w - o)} V${f(h)} M${f(w - o)},${f(o)} L${f(w)},0` };
    }
    case 'flowChartDocument': return { d: `M0,0 H${f(w)} V${f(h * 0.83)} C${f(w * 0.75)},${f(h * 0.7)} ${f(w * 0.4)},${f(h * 1.1)} 0,${f(h * 0.93)} Z` };
    case 'flowChartPredefinedProcess': return { d: `M0,0 H${f(w)} V${f(h)} H0 Z M${f(w / 8)},0 V${f(h)} M${f(w * 7 / 8)},0 V${f(h)}` };
    case 'flowChartManualInput': return { d: poly([[0, h * 0.2], [w, 0], [w, h], [0, h]]) };
    case 'flowChartOffpageConnector': return { d: poly([[0, 0], [w, 0], [w, h * 0.8], [w / 2, h], [0, h * 0.8]]) };
    case 'plaque': { const o = ss * a('adj', 16667); return { d: `M${f(o)},0 H${f(w - o)} A${f(o)},${f(o)} 0 0 0 ${f(w)},${f(o)} V${f(h - o)} A${f(o)},${f(o)} 0 0 0 ${f(w - o)},${f(h)} H${f(o)} A${f(o)},${f(o)} 0 0 0 0,${f(h - o)} V${f(o)} A${f(o)},${f(o)} 0 0 0 ${f(o)},0 Z` }; }
    case 'donut': { const t = ss * a('adj', 25000); return { d: ell(w / 2, h / 2, w / 2, h / 2) + ' ' + ell(w / 2, h / 2, Math.max(0, w / 2 - t), Math.max(0, h / 2 - t)), evenodd: true }; }
    case 'frame': { const t = ss * a('adj1', 12500); return { d: poly([[0, 0], [w, 0], [w, h], [0, h]]) + ' ' + poly([[t, t], [w - t, t], [w - t, h - t], [t, h - t]]), evenodd: true }; }
    case 'arc': case 'pie': case 'chord': case 'blockArc': {
      const s = (av.adj1 !== undefined ? av.adj1 : 16200000) / 60000, e = (av.adj2 !== undefined ? av.adj2 : 0) / 60000;
      let sw = e - s;
      if (sw <= 0) sw += 360;
      const pt = (deg: number) => [w / 2 + Math.cos(deg * Math.PI / 180) * w / 2, h / 2 + Math.sin(deg * Math.PI / 180) * h / 2];
      const [x0, y0] = pt(s), [x1, y1] = pt(s + sw);
      const arcd = `M${f(x0)},${f(y0)} A${f(w / 2)},${f(h / 2)} 0 ${sw > 180 ? 1 : 0} 1 ${f(x1)},${f(y1)}`;
      if (p === 'arc' || p === 'blockArc') return { d: arcd, open: true };
      if (p === 'pie') return { d: arcd + ` L${f(w / 2)},${f(h / 2)} Z` };
      return { d: arcd + ' Z' };
    }
    case 'heart': return { d: `M${f(w / 2)},${f(h / 4)} C${f(w * 0.5)},0 0,0 0,${f(h * 0.3)} C0,${f(h * 0.6)} ${f(w * 0.5)},${f(h * 0.8)} ${f(w / 2)},${f(h)} C${f(w * 0.5)},${f(h * 0.8)} ${f(w)},${f(h * 0.6)} ${f(w)},${f(h * 0.3)} C${f(w)},0 ${f(w * 0.5)},0 ${f(w / 2)},${f(h / 4)} Z` };
    case 'line': case 'straightConnector1': return { d: `M0,0 L${f(w)},${f(h)}`, open: true };
    case 'bentConnector2': return { d: `M0,0 H${f(w)} V${f(h)}`, open: true };
    case 'bentConnector3': case 'bentConnector4': case 'bentConnector5': {
      const x = w * a('adj1', 50000);
      return { d: `M0,0 H${f(x)} V${f(h)} H${f(w)}`, open: true };
    }
    case 'curvedConnector2': case 'curvedConnector3': case 'curvedConnector4': case 'curvedConnector5': {
      const x = w * a('adj1', 50000);
      return { d: `M0,0 C${f(x)},0 ${f(x)},${f(h)} ${f(w)},${f(h)}`, open: true };
    }
    case 'leftBracket': case 'rightBracket': {
      const r = Math.min(h / 2, ss * a('adj', 8333));
      let d = `M${f(w)},0 Q0,0 0,${f(r)} V${f(h - r)} Q0,${f(h)} ${f(w)},${f(h)}`;
      if (p === 'rightBracket') d = `M0,0 Q${f(w)},0 ${f(w)},${f(r)} V${f(h - r)} Q${f(w)},${f(h)} 0,${f(h)}`;
      return { d, open: true };
    }
    case 'leftBrace': case 'rightBrace': {
      const r = Math.min(h / 4, ss * a('adj1', 8333)), m = h * a('adj2', 50000);
      const X = (x: number) => p === 'leftBrace' ? x : w - x;
      return { d: `M${f(X(w))},0 Q${f(X(w / 2))},0 ${f(X(w / 2))},${f(r)} V${f(m - r)} Q${f(X(w / 2))},${f(m)} ${f(X(0))},${f(m)} Q${f(X(w / 2))},${f(m)} ${f(X(w / 2))},${f(m + r)} V${f(h - r)} Q${f(X(w / 2))},${f(h)} ${f(X(w))},${f(h)}`, open: true };
    }
    case 'bracketPair': {
      const r = Math.min(ss / 2, ss * a('adj', 16667));
      return { d: `M${f(r)},${f(h)} Q0,${f(h)} 0,${f(h - r)} V${f(r)} Q0,0 ${f(r)},0 M${f(w - r)},0 Q${f(w)},0 ${f(w)},${f(r)} V${f(h - r)} Q${f(w)},${f(h)} ${f(w - r)},${f(h)}`, open: true };
    }
    case 'bracePair': {
      const r = Math.min(ss / 4, ss * a('adj', 8333)), q = r * 2;
      return { d: `M${f(q)},0 Q${f(r)},0 ${f(r)},${f(r)} V${f(h / 2 - r)} Q${f(r)},${f(h / 2)} 0,${f(h / 2)} Q${f(r)},${f(h / 2)} ${f(r)},${f(h / 2 + r)} V${f(h - r)} Q${f(r)},${f(h)} ${f(q)},${f(h)} ` +
        `M${f(w - q)},0 Q${f(w - r)},0 ${f(w - r)},${f(r)} V${f(h / 2 - r)} Q${f(w - r)},${f(h / 2)} ${f(w)},${f(h / 2)} Q${f(w - r)},${f(h / 2)} ${f(w - r)},${f(h / 2 + r)} V${f(h - r)} Q${f(w - r)},${f(h)} ${f(w - q)},${f(h)}`, open: true };
    }
    case 'wedgeRectCallout': case 'wedgeRoundRectCallout': case 'wedgeEllipseCallout': {
      const tx = w / 2 + w * a('adj1', -20833), ty = h / 2 + h * a('adj2', 62500);
      const body = p === 'wedgeEllipseCallout' ? ell(w / 2, h / 2, w / 2, h / 2) : (p === 'wedgeRoundRectCallout' ? rr(w, h, ss * 0.1667) : poly([[0, 0], [w, 0], [w, h], [0, h]]));
      // しっぽ: 先端に近い辺の中ほどから先端へ
      let b1, b2;
      if (ty > h || ty < 0) {
        const y = ty > h ? h * (p === 'wedgeEllipseCallout' ? 0.85 : 1) : (p === 'wedgeEllipseCallout' ? h * 0.15 : 0);
        const cx = Math.max(w * 0.2, Math.min(w * 0.8, tx));
        b1 = [cx - w * 0.08, y]; b2 = [cx + w * 0.08, y];
      } else {
        const x = tx > w ? w : 0;
        const cy = Math.max(h * 0.2, Math.min(h * 0.8, ty));
        b1 = [x, cy - h * 0.1]; b2 = [x, cy + h * 0.1];
      }
      return { d: body + ' ' + poly([b1, [tx, ty], b2]) };
    }
    default: return { d: poly([[0, 0], [w, 0], [w, h], [0, h]]) };
  }
}
/** 【追加 0.3484】文書に書いた調整値 (avLst の gd。名前 → 式) */
function avMap(geom: Element | null): Map<string, string> | null {
  const m = new Map<string, string>();
  for (const gd of ooxmlChildren(ooxmlChild(geom, 'avLst'), 'gd')) { const n = ooxmlAttr(gd, 'name'), fm = ooxmlAttr(gd, 'fmla'); if (n && fm) m.set(n, fm); }
  return m.size ? m : null;
}
/** 【追加 0.3484】自由曲線 (custGeom) を既定図形と同じ定義の形にする (計算式 gdLst も使う) */
function custDef(geom: Element): PresetDef {
  const gds = (n: string) => ooxmlChildren(ooxmlChild(geom, n), 'gd').map(g => [ooxmlAttr(g, 'name') || '', ooxmlAttr(g, 'fmla') || 'val 0'] as [string, string]);
  const p: PresetDef['p'] = [];
  for (const path of ooxmlChildren(ooxmlChild(geom, 'pathLst'), 'path')) {
    const at: Record<string, string> = {};
    for (const k of ['w', 'h', 'fill', 'stroke']) { const v = ooxmlAttr(path, k); if (v !== null) at[k] = v; }
    const cmds: string[] = [];
    for (const c of ooxmlChildren(path)) {
      const pts = ooxmlChildren(c, 'pt').map(q => (ooxmlAttr(q, 'x') || '0') + ' ' + (ooxmlAttr(q, 'y') || '0')).join(' ');
      const op = ({ moveTo: 'M', lnTo: 'L', quadBezTo: 'Q', cubicBezTo: 'C', close: 'Z' } as Record<string, string>)[c.localName];
      if (op) cmds.push(op === 'Z' ? 'Z' : op + ' ' + pts);
      else if (c.localName === 'arcTo') cmds.push('A ' + ['wR', 'hR', 'stAng', 'swAng'].map(k => ooxmlAttr(c, k) || '0').join(' '));
    }
    p.push([at, cmds.join(';')]);
  }
  return { a: gds('avLst'), g: gds('gdLst'), p };
}
/** 【追加 0.3484】経路の塗りの明暗 (lighten・darken など。円柱の上面・立方体の側面) */
function shadeFill(color: string, mode: string): string {
  const k = ({ darken: [0, 0.4], darkenLess: [0, 0.2], lighten: [1, 0.4], lightenLess: [1, 0.2] } as Record<string, [number, number]>)[mode];
  return k && /^#[0-9A-Fa-f]{6}$/.test(color) ? mixHex(color, k[0] ? '#FFFFFF' : '#000000', k[1]) : color;
}
// 自由曲線 (custGeom)。座標は path の w/h を図の大きさに引き伸ばす。【変更 0.3484】経路が読めないときの予備 (ふだんは dml-geom)
function customPath(geom: Element, w: number, h: number): DmlPath {
  const out: string[] = [];
  let open = false;
  for (const p of ooxmlChildren(ooxmlChild(geom, 'pathLst'), 'path')) {
    const pw = ooxmlNum(ooxmlAttr(p, 'w'), 0) || 1, ph = ooxmlNum(ooxmlAttr(p, 'h'), 0) || 1;
    const sx = w / pw, sy = h / ph;
    const val = (v: string | null, isX: boolean) => {
      const n = Number(v);
      if (Number.isFinite(n)) return n * (isX ? sx : sy);
      const k = ({ l: 0, t: 0, r: w, b: h, w, h, wd2: w / 2, hd2: h / 2, hc: w / 2, vc: h / 2 } as Record<string, number>)[v!];
      return k !== undefined ? k : 0;
    };
    let cx = 0, cy = 0;
    if (ooxmlAttr(p, 'fill') === 'none') open = true;
    for (const c of ooxmlChildren(p)) {
      const pts = ooxmlChildren(c, 'pt').map(q => [val(ooxmlAttr(q, 'x'), true), val(ooxmlAttr(q, 'y'), false)]);
      switch (c.localName) {
        case 'moveTo': if (pts[0]) { out.push('M' + f(pts[0][0]) + ',' + f(pts[0][1])); [cx, cy] = pts[0]; } break;
        case 'lnTo': if (pts[0]) { out.push('L' + f(pts[0][0]) + ',' + f(pts[0][1])); [cx, cy] = pts[0]; } break;
        case 'cubicBezTo': if (pts.length === 3) { out.push('C' + pts.map(q => f(q[0]) + ',' + f(q[1])).join(' ')); [cx, cy] = pts[2]; } break;
        case 'quadBezTo': if (pts.length === 2) { out.push('Q' + pts.map(q => f(q[0]) + ',' + f(q[1])).join(' ')); [cx, cy] = pts[1]; } break;
        case 'arcTo': {
          const wr = val(ooxmlAttr(c, 'wR'), true), hr = val(ooxmlAttr(c, 'hR'), false);
          const st = ooxmlNum(ooxmlAttr(c, 'stAng'), 0) / 60000 * Math.PI / 180, sw = ooxmlNum(ooxmlAttr(c, 'swAng'), 0) / 60000 * Math.PI / 180;
          const ox = cx - wr * Math.cos(st), oy = cy - hr * Math.sin(st);
          const ex = ox + wr * Math.cos(st + sw), ey = oy + hr * Math.sin(st + sw);
          out.push(`A${f(wr)},${f(hr)} 0 ${Math.abs(sw) > Math.PI ? 1 : 0} ${sw > 0 ? 1 : 0} ${f(ex)},${f(ey)}`);
          cx = ex; cy = ey;
          break;
        }
        case 'close': out.push('Z'); break;
      }
    }
  }
  return { d: out.join(' ') || poly([[0, 0], [w, 0], [w, h], [0, h]]), open };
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
  const parts = geomC ? geomParts(custDef(geomC), w, hh, null) : presetParts((geomP && ooxmlAttr(geomP, 'prst')) || 'rect', w, hh, avMap(geomP));
  const g: DmlPath | null = parts && parts.length ? null : geomC ? customPath(geomC, w, hh) : presetPath((geomP && ooxmlAttr(geomP, 'prst')) || 'rect', w, hh, adjOf(geomP));
  const list: { d: string; fill: string; stroke: boolean; evenodd?: boolean }[] = g ? [{ d: g.d, fill: g.open ? 'none' : 'norm', stroke: true, evenodd: g.evenodd }] : parts!;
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
