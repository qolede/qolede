// 【凍結 0.9992】0.9991 の src/office-core/dml.ts の形の計算 (adjOf・rr・ell・poly・star・presetPath・avMap・custDef・customPath と、
// renderShape の中の形の選び方)。rust/kernels/src/office/common/dml_geom.rs に移した。wasm-kernels-9992 の突き合わせに使う。直さない
import { ooxmlAttr, ooxmlChild, ooxmlChildren, ooxmlNum } from '../../../src/office-core/common/prelude';
import { geomParts, presetParts } from './dml-geom-ts';
import type { PresetDef } from './dml-geom-ts';
interface DmlPath { d: string; open?: boolean; evenodd?: boolean; }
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


/** renderShape の形の選び方 (0.9991) */
export function refShapeParts(geomP: Element | null, geomC: Element | null, w: number, hh: number): { d: string; fill: string; stroke: boolean; evenodd?: boolean }[] {
  const parts = geomC ? geomParts(custDef(geomC), w, hh, null) : presetParts((geomP && ooxmlAttr(geomP, 'prst')) || 'rect', w, hh, avMap(geomP));
  const g: DmlPath | null = parts && parts.length ? null : geomC ? customPath(geomC, w, hh) : presetPath((geomP && ooxmlAttr(geomP, 'prst')) || 'rect', w, hh, adjOf(geomP));
  return g ? [{ d: g.d, fill: g.open ? 'none' : 'norm', stroke: true, evenodd: g.evenodd }] : parts!;
}
