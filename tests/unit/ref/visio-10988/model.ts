// =================================================================================================
// 【追加 0.3502】Visio の図面の模型と、図形を線・面・文字に直す所 (.vsdx・.vsd で共通)。
//
// ・形式ごとの読み取り (vsdx.ts・vsd.ts) は、図形を「セルの値の表 + 区画 (Geometry・Character・Paragraph など) の行」の形
//   (VShape) にして渡す。値は Visio の内部の単位 (長さはインチ、角度はラジアン) の数か文字。
// ・図形の値は、自分のセル → マスターの図形 (Master・MasterShape) → スタイル (LineStyle・FillStyle・TextStyle) の順に引く
//   ([MS-VSDX] 2.2.5.4 の継承)。区画の行も、行の番号 (IX) ごとに同じ順で引く。Del='1' の行・区画は消す。
// ・形 (Geometry) の行 (MoveTo・LineTo・ArcTo・EllipticalArcTo・Ellipse・NURBSTo・PolylineTo・Rel… など) は、図形の中の座標で
//   点の列に直してから、図形の置き方 (PinX・PinY・LocPinX・LocPinY・Angle・FlipX・FlipY) とグループの置き方を掛けて
//   ページの座標にする。円弧・曲線は細かい折れ線にする (反転・回転・グループを点ごとに同じ式で写せるため)。
//   置き方の式と NURBS の節点の並べ方は libvisio (MPL-2.0) の VSDContentCollector と同じにした。
// ・ページの縮尺 (PageScale / DrawingScale) は長さにだけ掛ける (線の太さ・文字の大きさは紙の上の大きさ)。
// =================================================================================================

/** 区画の行 1 つ (T: 行の種類。Geometry なら MoveTo など) */
export interface VRow { t: string; del: boolean; cells: Map<string, string>; }
/** 区画 1 つ。行は IX (無ければ N) で引く */
export interface VSection { n: string; ix: string; del: boolean; cells: Map<string, string>; rows: Map<string, VRow>; }
/** 文字の 1 続き (cp: Character の行、pp: Paragraph の行) */
export interface VTextRun { text: string; cp: string; pp: string; }
export interface VShape {
  id: number; type: string; master: number | null; masterShape: number | null;
  lineStyle: number | null; fillStyle: number | null; textStyle: number | null;
  cells: Map<string, string>;
  sections: Map<string, VSection>;   // キーは n + ':' + ix
  text: VTextRun[] | null;
  children: VShape[];
  /** 貼った画像 (Foreign)。bytes は中身、kind は png・jpeg・emf・wmf・bmp など */
  foreign: { bytes: Uint8Array; kind: string } | null;
  /** 【追加 0.3503】.vsd: 自分の形の一覧を持てば、マスターの形は使わない (行ごとに継承しない) */
  geomOwn?: boolean;
  /** 【追加 0.3503】.vsd: 差し込み (フィールド) の値。文字の U+FFFC に順に入れる */
  fields?: string[];
}
export interface VMaster { id: number; name: string; shapes: VShape[]; byId: Map<number, VShape>; }
export interface VStyle { id: number; lineStyle: number | null; fillStyle: number | null; textStyle: number | null; cells: Map<string, string>; sections: Map<string, VSection>; }
export interface VPage {
  id: number; name: string; background: boolean; backPage: number | null;
  cells: Map<string, string>; sections: Map<string, VSection>; shapes: VShape[];
}
import { themeColor, themeStyle } from './theme';
import type { VTheme } from './theme';

export interface VDoc {
  pages: VPage[]; masters: Map<number, VMaster>; styles: Map<number, VStyle>;
  /** 色の番号 (0〜) の表。無ければ既定の 24 色 */
  colors: string[];
  /** 書体の番号 → 名前 (.vsd・古い .vdx) */
  fonts: Map<number, string>;
  /** テーマ (.vsdx の visio/theme。値が Themed のときに引く) */
  theme: VTheme | null;
}

// ---- 描く物 (ページの座標、px、Y は下向き) ------------------------------------------------------
export interface DrawPath {
  kind: 'path'; d: string; fill: string | null; fillOpacity: number;
  stroke: string | null; strokeOpacity: number; width: number; dash: string | null;
  arrows: { x: number; y: number; ang: number; size: number }[];
}
export interface DrawText {
  kind: 'text'; x: number; y: number; w: number; h: number; angle: number;
  paras: { align: number; runs: { text: string; size: number; color: string; bold: boolean; italic: boolean; underline: boolean; font: string | null }[] }[];
  valign: number; margin: [number, number, number, number];   // 左・右・上・下
}
export interface DrawImage { kind: 'image'; bytes: Uint8Array; imgKind: string; m: Matrix2D; w: number; h: number; }
export type DrawItem = DrawPath | DrawText | DrawImage;
export interface DrawPage { name: string; w: number; h: number; items: DrawItem[]; cut: boolean; }

/** 既定の色の表 (Visio の色の番号 0〜23。libvisio と同じ) */
export const DEFAULT_COLORS = [
  '#000000', '#FFFFFF', '#FF0000', '#00FF00', '#0000FF', '#FFFF00', '#FF00FF', '#00FFFF',
  '#800000', '#008000', '#000080', '#808000', '#800080', '#008080', '#C0C0C0', '#E6E6E6',
  '#CDCDCD', '#B3B3B3', '#9A9A9A', '#808080', '#666666', '#4D4D4D', '#333333', '#1A1A1A',
];
const PX = 96;   // 1 インチの px

// ---- 行列 (x' = a x + c y + e、y' = b x + d y + f) ----------------------------------------------
export type Matrix2D = [number, number, number, number, number, number];
const ID: Matrix2D = [1, 0, 0, 1, 0, 0];
/** m1 の後に m2 (先に m1 を掛け、その結果に m2) */
function mul(m1: Matrix2D, m2: Matrix2D): Matrix2D {
  return [
    m2[0] * m1[0] + m2[2] * m1[1], m2[1] * m1[0] + m2[3] * m1[1],
    m2[0] * m1[2] + m2[2] * m1[3], m2[1] * m1[2] + m2[3] * m1[3],
    m2[0] * m1[4] + m2[2] * m1[5] + m2[4], m2[1] * m1[4] + m2[3] * m1[5] + m2[5],
  ];
}
const apply = (m: Matrix2D, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

// ---- 値の引き方 ---------------------------------------------------------------------------------
const num = (v: string | null | undefined, d: number) => {
  if (v === null || v === undefined || v === '') return d;
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
};
/** 線・塗り・文字のどのスタイルから引くか (セルの名前で分ける) */
function styleKind(cell: string): 'line' | 'fill' | 'text' | null {
  if (/^(Line|BeginArrow|EndArrow|Rounding|LineCap|CompoundType|QuickStyleLine)/.test(cell)) return 'line';
  if (/^(Fill|Shdw|QuickStyleFill|QuickStyleShadow|QuickStyleVariation|QuickStyleType)/.test(cell)) return 'fill';
  if (/^QuickStyleFont/.test(cell)) return 'text';
  if (/^(Txt|VerticalAlign|LeftMargin|RightMargin|TopMargin|BottomMargin|TextBkgnd|TextDirection|DefaultTabStop)/.test(cell)) return 'text';
  return null;
}
// 区画の値をスタイルから引くときのスタイルの種類。文字・段落・タブは文字のスタイル、それ以外は引かない (null)
const sectionStyleKind = (n: string): 'line' | 'fill' | 'text' | null => (n === 'Character' || n === 'Paragraph' || n === 'Tabs') ? 'text' : null;

/** 図形 1 つの値を、マスター・スタイルを辿って引く */
export class Resolver {
  private doc: VDoc;   // 【変更 0.3751】constructor の引数のプロパティをやめた (erasableSyntaxOnly、K6)
  constructor(doc: VDoc) { this.doc = doc;}
  /** 図形の元になるマスターの図形 (無ければ null)。masterOf: 祖先のうちいちばん近い Master の番号 */
  baseOf(s: VShape, masterOf: number | null): VShape | null {
    const mid = s.master ?? masterOf;
    if (mid === null) return null;
    const m = this.doc.masters.get(mid);
    if (!m) return null;
    if (s.masterShape !== null) return m.byId.get(s.masterShape) || null;
    if (s.master !== null) return m.shapes.length === 1 ? m.shapes[0] : null;
    return null;
  }
  /** スタイルの連なりからセルを引く */
  private fromStyle(id: number | null, kind: 'line' | 'fill' | 'text', name: string, sec?: { n: string; ix: string; row?: string }): string | null {
    const seen = new Set<number>();
    while (id !== null && !seen.has(id) && seen.size < 64) {
      seen.add(id);
      const st = this.doc.styles.get(id);
      if (!st) return null;
      const v = sec ? rowCell(st.sections, sec.n, sec.ix, sec.row, name) : st.cells.get(name);
      if (v !== undefined && v !== null) return v;
      id = kind === 'line' ? st.lineStyle : kind === 'fill' ? st.fillStyle : st.textStyle;
    }
    return null;
  }
  /** 図形のセル。chain: 自分から元のマスターの図形までの並び (chainOf で作る) */
  cell(chain: VShape[], name: string): string | null {
    for (const s of chain) { const v = s.cells.get(name); if (v !== undefined) return v; }
    const k = styleKind(name);
    if (!k) return null;
    return this.fromStyle(this.styleIdOf(chain, k), k, name);
  }
  styleIdOf(chain: VShape[], k: 'line' | 'fill' | 'text'): number | null {
    for (const s of chain) { const v = k === 'line' ? s.lineStyle : k === 'fill' ? s.fillStyle : s.textStyle; if (v !== null) return v; }
    return null;
  }
  /** 区画の行のセル (Character・Paragraph の行など) */
  rowCell(chain: VShape[], n: string, ix: string, row: string | undefined, name: string): string | null {
    for (const s of chain) {
      const sec = s.sections.get(n + ':' + ix);
      if (sec?.del) return null;
      const v = rowCell(s.sections, n, ix, row, name);
      if (v !== undefined && v !== null) return v;
    }
    const k = sectionStyleKind(n);
    return k ? this.fromStyle(this.styleIdOf(chain, k), k, name, { n, ix, row }) : null;
  }
  /** 自分から元のマスターの図形までの並び (マスターの図形がさらにマスターを持つことは無いが、壊れた輪は 8 段で止める) */
  chainOf(s: VShape, masterOf: number | null): VShape[] {
    const out = [s];
    let cur: VShape | null = s, mo = masterOf;
    while (cur && out.length < 8) {
      const b = this.baseOf(cur, mo);
      if (!b || out.includes(b)) break;
      out.push(b);
      mo = null;
      cur = b;
    }
    return out;
  }
  /** 形の区画 (Geometry) を、番号の順に、行を継承して並べる */
  geometry(chain: VShape[]): { cells: (n: string) => string | null; rows: { t: string; c: (n: string) => string | null }[] }[] {
    const own = chain.findIndex(s => s.geomOwn);
    if (own >= 0) chain = chain.slice(0, own + 1);
    const keys = new Set<string>();
    for (const s of chain) for (const sec of s.sections.values()) if (sec.n === 'Geometry') keys.add(sec.ix);
    const out = [];
    for (const ix of [...keys].sort((a, b) => num(a, 0) - num(b, 0))) {
      const secs = chain.map(s => s.sections.get('Geometry:' + ix) || null);
      if (secs.some(sx => sx?.del)) { const first = secs.findIndex(sx => sx); if (secs[first]?.del) continue; }
      const rowKeys = new Set<string>();
      for (const sx of secs) if (sx) for (const k of sx.rows.keys()) rowKeys.add(k);
      const rows = [];
      for (const rk of [...rowKeys].sort((a, b) => num(a, 0) - num(b, 0))) {
        const rs = secs.map(sx => sx?.rows.get(rk) || null);
        const firstRow = rs.find(r => r);
        if (!firstRow || firstRow.del) continue;
        const t = rs.find(r => r && r.t)?.t || '';
        rows.push({ t, c: (n: string) => { for (const r of rs) { const v = r?.cells.get(n); if (v !== undefined) return v; } return null; } });
      }
      out.push({ cells: (n: string) => { for (const sx of secs) { const v = sx?.cells.get(n); if (v !== undefined) return v; } return null; }, rows });
    }
    return out;
  }
  /** 区画の行の番号の一覧 (Character・Paragraph) */
  rowKeys(chain: VShape[], n: string): string[] {
    const keys = new Set<string>();
    for (const s of chain) for (const sec of s.sections.values()) if (sec.n === n) { if (sec.rows.size) for (const k of sec.rows.keys()) keys.add(k); else keys.add(sec.ix); }
    return [...keys];
  }
}
/** 区画の行のセルを引く (Character のように「区画 1 つに行がいくつも」の形と、「区画が行ごと」の形の両方) */
function rowCell(secs: Map<string, VSection>, n: string, ix: string, row: string | undefined, name: string): string | null {
  const one = secs.get(n + ':');
  if (one) {
    const r = one.rows.get(row ?? ix);
    if (r && !r.del) { const v = r.cells.get(name); if (v !== undefined) return v; }
  }
  const sec = secs.get(n + ':' + ix);
  if (sec && !sec.del) { const v = sec.cells.get(name); if (v !== undefined) return v; }
  return null;
}

// ---- 色・線 -------------------------------------------------------------------------------------
export function colorOf(v: string | null, colors: string[], d: string | null): string | null {
  if (v === null) return d;
  const s = v.trim();
  if (/^#[0-9a-f]{6}$/i.test(s)) return s.toUpperCase();
  if (/^#[0-9a-f]{3}$/i.test(s)) return ('#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3]).toUpperCase();
  const m = /^RGB\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/i.exec(s);
  if (m) return '#' + [m[1], m[2], m[3]].map(x => Math.min(255, +x).toString(16).padStart(2, '0')).join('').toUpperCase();
  if (/^\d+$/.test(s)) { const i = +s; return colors[i] || DEFAULT_COLORS[i] || d; }
  return d;
}
/** 線の模様 (LinePattern) の破線。2〜は Visio の模様の大まかな形 */
// 【変更】解析の仕様に合わせた線の模様の表 (前の版の TypeScript から変えた所)
function dashOf(p: number, w: number): string | null {
  if (p <= 1 || p === 254) return null;
  const u = Math.max(1, w);
  const pats: Record<number, number[]> = {
    2: [6, 3], 3: [1, 3], 4: [6, 3, 1, 3], 5: [6, 3, 1, 3, 1, 3], 6: [6, 3, 6, 3, 1, 3], 7: [14, 2, 6, 2], 8: [14, 2, 6, 2, 6, 2],
    9: [3, 2], 10: [1, 2], 11: [3, 2, 1, 2], 12: [3, 2, 1, 2, 1, 2], 13: [3, 2, 3, 2, 1, 2], 14: [7, 2, 3, 2], 15: [7, 2, 3, 2, 3, 2],
    16: [11, 5], 17: [1, 5], 18: [11, 5, 1, 5], 19: [11, 5, 1, 5, 1, 5], 20: [11, 5, 11, 5, 1, 5], 21: [27, 5, 11, 5], 22: [27, 5, 11, 5, 11, 5], 23: [2, 2],
  };
  const a = pats[p] || [4, 3];
  return a.map(x => (x * u).toFixed(2)).join(' ');
}

// ---- 形の行を点の列に -----------------------------------------------------------------------------
type Pt = [number, number];
const SEG = 32;   // 円弧 1 つを何本の線分にするか (いちばん多いとき)
/** 3 点を通る円の中心 (一直線なら null) */
function circle3(p1: Pt, p2: Pt, p3: Pt): Pt | null {
  const ax = p1[0], ay = p1[1], bx = p2[0], by = p2[1], cx = p3[0], cy = p3[1];
  const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
  if (Math.abs(d) < 1e-12) return null;
  const a2 = ax * ax + ay * ay, b2 = bx * bx + by * by, c2 = cx * cx + cy * cy;
  return [(a2 * (by - cy) + b2 * (cy - ay) + c2 * (ay - by)) / d, (a2 * (cx - bx) + b2 * (ax - cx) + c2 * (bx - ax)) / d];
}
/** p1 から p2 を通って p3 へ行く円弧を点にする (p1 は含めない) */
function arc3(p1: Pt, p2: Pt, p3: Pt): Pt[] {
  const c = circle3(p1, p2, p3);
  if (!c) return [p3];
  const r = Math.hypot(p1[0] - c[0], p1[1] - c[1]);
  const a1 = Math.atan2(p1[1] - c[1], p1[0] - c[0]);
  const a2 = Math.atan2(p2[1] - c[1], p2[0] - c[0]), a3 = Math.atan2(p3[1] - c[1], p3[0] - c[0]);
  // 反時計回りの角度 (a1 から) で、p2 が p1→p3 の間にあるかで向きを決める
  const ccw = (a: number) => { let x = a - a1; while (x < 0) x += 2 * Math.PI; while (x >= 2 * Math.PI) x -= 2 * Math.PI; return x; };
  let sweep = ccw(a3);
  if (ccw(a2) > sweep) sweep -= 2 * Math.PI;   // 時計回り
  if (Math.abs(sweep) < 1e-9) sweep = 2 * Math.PI;
  const n = Math.max(2, Math.min(SEG * 2, Math.ceil(Math.abs(sweep) / (Math.PI / 16))));
  const out: Pt[] = [];
  for (let i = 1; i <= n; i++) { const a = a1 + sweep * i / n; out.push([c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)]); }
  out[out.length - 1] = p3;
  return out;
}
/** 弓 (bow) で決まる円弧 (ArcTo)。bow は弦の中点から円弧までの距離 (正なら進む向きの左) */
function arcBow(p1: Pt, p3: Pt, bow: number): Pt[] {
  if (Math.abs(bow) < 1e-9) return [p3];
  const mx = (p1[0] + p3[0]) / 2, my = (p1[1] + p3[1]) / 2;
  const dx = p3[0] - p1[0], dy = p3[1] - p1[1], len = Math.hypot(dx, dy);
  if (len < 1e-12) return [p3];
  // 進む向きの右手側を正 (libvisio: bow < 0 で sweep。Visio の ArcTo は bow > 0 で反時計回り = 弦の右に膨らむ)
  const nx = dy / len, ny = -dx / len;
  return arc3(p1, [mx + nx * bow, my + ny * bow], p3);
}
/** 楕円の弧 (EllipticalArcTo)。ctl は弧の上の点、ang は長軸の向き、ecc は長軸 / 短軸 */
function ellArc(p1: Pt, ctl: Pt, p3: Pt, ang: number, ecc: number): Pt[] {
  if (!Number.isFinite(ecc) || Math.abs(ecc) < 1e-9) ecc = 1;
  const cs = Math.cos(ang), sn = Math.sin(ang);
  // 楕円を長軸の向きに回して短軸を ecc 倍に伸ばすと円になる (fwd)。円の上で 3 点の弧を作ってから元に戻す (back)
  const fwd = (p: Pt): Pt => [p[0] * cs + p[1] * sn, ecc * (p[1] * cs - p[0] * sn)];
  const back = (p: Pt): Pt => { const x = p[0], y = p[1] / ecc; return [x * cs - y * sn, x * sn + y * cs]; };
  return arc3(fwd(p1), fwd(ctl), fwd(p3)).map(back);
}
/** 楕円 (Ellipse): 中心 c、長軸の端 a、短軸の端 b。閉じた点の列 */
function ellipse(c: Pt, a: Pt, b: Pt): Pt[] {
  const ux = a[0] - c[0], uy = a[1] - c[1], vx = b[0] - c[0], vy = b[1] - c[1];
  const out: Pt[] = [];
  const n = SEG * 2;
  for (let i = 0; i <= n; i++) { const t = 2 * Math.PI * i / n; out.push([c[0] + ux * Math.cos(t) + vx * Math.sin(t), c[1] + uy * Math.cos(t) + vy * Math.sin(t)]); }
  return out;
}
/** NURBS を点にする (de Boor。重みつき) */
function nurbs(ctrl: Pt[], knots: number[], weights: number[], degree: number): Pt[] {
  // libvisio と同じく、結び目の並び全体 (先頭から末尾) を見本の範囲にする。Visio の結び目は先頭が
  // 次数 + 1 個そろっていないことがあり、[k[p], k[n]] だけを見ると範囲が 0 になって線が消えるため。
  // その外れでは基底の和が 1 にならないので、重みの和で割って形を保つ。
  const n = ctrl.length;
  if (n < 2) return ctrl.slice(1);
  const p = Math.max(1, Math.min(degree, n - 1, 10));
  const k = knots.slice();
  for (let i = 1; i < k.length; i++) if (k[i] < k[i - 1]) k[i] = k[i - 1];
  while (k.length < n + p + 1) k.push(k[k.length - 1] ?? 0);
  const w = ctrl.map((_, i) => (Number.isFinite(weights[i]) && weights[i] > 0 ? weights[i] : 1));
  const t0 = k[0], t1 = k[k.length - 1];
  if (!(t1 > t0)) return [ctrl[n - 1]];
  const steps = Math.min(400, Math.max(16, n * 8));
  const out: Pt[] = [];
  const N = new Array<number>(k.length);
  for (let s = 1; s < steps; s++) {
    const t = t0 + (t1 - t0) * s / steps;
    // 0 次の基底
    for (let i = 0; i < k.length - 1; i++) N[i] = k[i] <= t && t < k[i + 1] ? 1 : 0;
    for (let r = 1; r <= p; r++) {
      for (let i = 0; i + r + 1 < k.length; i++) {
        const d1 = k[i + r] - k[i], d2 = k[i + r + 1] - k[i + 1];
        N[i] = (d1 > 0 ? (t - k[i]) / d1 * N[i] : 0) + (d2 > 0 ? (k[i + r + 1] - t) / d2 * N[i + 1] : 0);
      }
    }
    let x = 0, y = 0, den = 0;
    for (let i = 0; i < n; i++) { const b = N[i] * w[i]; x += b * ctrl[i][0]; y += b * ctrl[i][1]; den += b; }
    if (den > 1e-9) out.push([x / den, y / den]);
  }
  out.push(ctrl[n - 1]);
  return out;
}
/** 式の中の数を順に (NURBS(…)・POLYLINE(…)) */
function formulaNums(f: string | null, head: string): number[] | null {
  if (!f) return null;
  const m = new RegExp('^\\s*' + head + '\\s*\\(([^)]*)\\)\\s*$', 'i').exec(f);
  if (!m) return null;
  const a = m[1].split(/[,;\s]+/).filter(Boolean).map(Number);
  return a.every(isFinite) ? a : null;
}

// ---- 図形を描く物に ------------------------------------------------------------------------------
export interface LayoutOpts { maxItems: number; }
interface Ctx { doc: VDoc; res: Resolver; scale: number; H: number; varColor: number; varStyle: number; items: DrawItem[]; cut: boolean; opts: LayoutOpts; hiddenLayers: Set<string>; }

/** ページ 1 枚を描く物にする (背景のページがあれば先に) */
export function layoutPage(doc: VDoc, page: VPage, opts: LayoutOpts): DrawPage {
  const pageScale = num(page.cells.get('PageScale') ?? null, 1), drawScale = num(page.cells.get('DrawingScale') ?? null, 1) || 1;
  const scale = Math.abs(pageScale / drawScale) || 1;
  const W = num(page.cells.get('PageWidth') ?? null, 8.5) * scale, H = num(page.cells.get('PageHeight') ?? null, 11) * scale;
  const items: DrawItem[] = [];
  const vci = num(page.cells.get('VariationColorIndex') ?? null, 0), vsi = num(page.cells.get('VariationStyleIndex') ?? null, 0);
  const ctx: Ctx = { doc, res: new Resolver(doc), scale, H, varColor: vci >= 0 && vci < 64 ? vci : 0, varStyle: vsi >= 0 && vsi < 64 ? vsi : 0, items, cut: false, opts, hiddenLayers: new Set() };
  const bgs: VPage[] = [];
  const seen = new Set<number>([page.id]);
  for (let b = page.backPage; b !== null && !seen.has(b) && bgs.length < 8;) {
    seen.add(b);
    const bp = doc.pages.find(p => p.id === b);
    if (!bp) break;
    bgs.unshift(bp);
    b = bp.backPage;
  }
  for (const p of [...bgs, page]) {
    ctx.hiddenLayers = hiddenLayers(p);
    for (const s of p.shapes) shapeItems(ctx, s, ID, null, 0);
  }
  return { name: page.name, w: W * PX, h: H * PX, items, cut: ctx.cut };
}
function hiddenLayers(p: VPage): Set<string> {
  const out = new Set<string>();
  const sec = p.sections.get('Layer:');
  if (sec) for (const [k, r] of sec.rows) if (r.cells.get('Visible') === '0') out.add(k);
  return out;
}
/** 図形の中の座標 → 親の座標 の行列 */
function xformOf(get: (n: string) => string | null): Matrix2D {
  const w = num(get('Width'), 0), h = num(get('Height'), 0);
  const px = num(get('PinX'), 0), py = num(get('PinY'), 0);
  const lx = num(get('LocPinX'), w / 2), ly = num(get('LocPinY'), h / 2);
  const ang = num(get('Angle'), 0);
  const fx = num(get('FlipX'), 0) ? -1 : 1, fy = num(get('FlipY'), 0) ? -1 : 1;
  const cs = Math.cos(ang), sn = Math.sin(ang);
  // (x - lx, y - ly) を反転 → 回転 → (px, py) へ
  let m: Matrix2D = [1, 0, 0, 1, -lx, -ly];
  m = mul(m, [fx, 0, 0, fy, 0, 0]);
  m = mul(m, [cs, sn, -sn, cs, 0, 0]);
  m = mul(m, [1, 0, 0, 1, px, py]);
  return m;
}
// 図形 1 つを描く部品 (線・塗り・文字・画像) にする。グループの中は親の位置を掛けてたどる (深さ 32 まで)
function shapeItems(ctx: Ctx, s: VShape, parent: Matrix2D, masterOf: number | null, depth: number) {
  if (depth > 32) return;
  if (ctx.items.length >= ctx.opts.maxItems) { ctx.cut = true; return; }
  if (s.type === 'Guide') return;
  const res = ctx.res;
  const chain = res.chainOf(s, masterOf);
  const get = (n: string) => res.cell(chain, n);
  // 隠したレイヤーだけに属する図形は描かない
  const lm = get('LayerMember');
  if (lm && ctx.hiddenLayers.size) {
    const ls = lm.split(/[;,]/).map(x => x.trim()).filter(Boolean);
    if (ls.length && ls.every(l => ctx.hiddenLayers.has(l))) return;
  }
  const m = mul(xformOf(get), parent);
  const mo = s.master ?? masterOf;
  // 画像
  const fg = s.foreign || chain.find(c => c.foreign)?.foreign || null;
  if (fg) {
    const w = num(get('ImgWidth'), num(get('Width'), 0)), h = num(get('ImgHeight'), num(get('Height'), 0));
    const ox = num(get('ImgOffsetX'), 0), oy = num(get('ImgOffsetY'), 0);
    // 画像の左下 (ox, oy) を原点、上向きを -Y の px にする行列
    const toPage = mul(mul([1, 0, 0, -1, ox, oy + h], m), [ctx.scale * PX, 0, 0, -ctx.scale * PX, 0, ctx.H * PX]);
    const unit: Matrix2D = [1 / PX / ctx.scale, 0, 0, 1 / PX / ctx.scale, 0, 0];
    ctx.items.push({ kind: 'image', bytes: fg.bytes, imgKind: fg.kind, m: mul(unit, toPage), w: w * ctx.scale * PX, h: h * ctx.scale * PX });
  }
  geomItems(ctx, chain, get, m);
  // グループの中の図形 (自分に無ければマスターの図形の中身)
  const kids = s.children.length ? s.children : (chain.find(c => c !== s && c.children.length)?.children || []);
  for (const c of kids) shapeItems(ctx, c, m, kids === s.children ? mo : null, depth + 1);
  textItems(ctx, chain, get, m);
}
/** ページの px (Y 下向き) へ */
const toPx = (ctx: Ctx, m: Matrix2D, p: Pt): Pt => { const q = apply(m, p[0], p[1]); return [q[0] * ctx.scale * PX, (ctx.H - q[1] * ctx.scale) * PX]; };
// 図形の形 (Geometry の区切り: 線・弧・楕円・NURBS・スプライン) を path にし、線と塗りを付ける
function geomItems(ctx: Ctx, chain: VShape[], get: (n: string) => string | null, m: Matrix2D) {
  const geoms = ctx.res.geometry(chain);
  if (!geoms.length) return;
  const W = num(get('Width'), 0), Hh = num(get('Height'), 0);
  const T = ctx.doc.theme;
  // 値が Themed のときはテーマから (theme.ts)
  const themed = (kind: 'fill' | 'line') => {
    if (!T) return { color: null, w: null };
    const q = kind === 'fill' ? 'QuickStyleFill' : 'QuickStyleLine';
    const base = themeColor(T, num(get(q + 'Color'), 100), ctx.varColor);
    return themeStyle(T, kind, num(get(q + 'Matrix'), 100), base, ctx.varStyle);
  };
  const lwRaw = get('LineWeight');
  const lwTheme = lwRaw === 'Themed' ? themed('line').w : null;
  const lineW = Math.max(0, lwTheme !== null ? lwTheme / 914400 : num(lwRaw, 0.01)) * PX;
  const pattern = num(get('LinePattern'), 1);
  const lcRaw = get('LineColor');
  const lineColor = lcRaw === 'Themed' ? (themed('line').color || '#000000') : colorOf(lcRaw, ctx.doc.colors, '#000000');
  const fillPattern = num(get('FillPattern'), 1);
  const fcRaw = get('FillForegnd');
  const fillColor = fcRaw === 'Themed' ? (themed('fill').color || '#FFFFFF') : colorOf(fcRaw, ctx.doc.colors, '#FFFFFF');
  const fillTrans = num(get('FillForegndTrans'), 0), lineTrans = num(get('LineColorTrans'), 0);
  let firstOpen: Pt[] | null = null;
  const fillD: string[] = [], lineD: string[] = [];
  // 点を SVG の道筋の "x y" に
  const fmt = (p: Pt) => p[0].toFixed(2) + ' ' + p[1].toFixed(2);
  for (const g of geoms) {
    if (num(g.cells('NoShow'), 0)) continue;
    const noFill = !!num(g.cells('NoFill'), 0), noLine = !!num(g.cells('NoLine'), 0);
    const subs: { pts: Pt[]; closed: boolean }[] = [];
    let cur: Pt[] | null = null, x = 0, y = 0;
    // start は新しい部分の道筋を始める。to は今の道筋に点を足す (始まっていなければ今の位置から始める)
    const start = (p: Pt) => { cur = [p]; subs.push({ pts: cur, closed: false }); x = p[0]; y = p[1]; };
    const to = (pts: Pt[]) => { if (!cur) start([x, y]); for (const p of pts) cur!.push(p); const l = pts[pts.length - 1]; if (l) { x = l[0]; y = l[1]; } };
    for (const r of g.rows) {
      const X = num(r.c('X'), 0), Y = num(r.c('Y'), 0);
      const A = num(r.c('A'), 0), B = num(r.c('B'), 0), C = num(r.c('C'), 0), D = num(r.c('D'), 0);
      switch (r.t) {
        case 'MoveTo': start([X, Y]); break;
        case 'RelMoveTo': start([X * W, Y * Hh]); break;
        case 'LineTo': to([[X, Y]]); break;
        case 'RelLineTo': to([[X * W, Y * Hh]]); break;
        case 'ArcTo': to(arcBow([x, y], [X, Y], A)); break;
        case 'EllipticalArcTo': to(ellArc([x, y], [A, B], [X, Y], C, D)); break;
        case 'RelEllipticalArcTo': to(ellArc([x, y], [A * W, B * Hh], [X * W, Y * Hh], C, D)); break;
        case 'Ellipse': { const e = ellipse([X, Y], [A, B], [C, D]); cur = null; start(e[0]); to(e.slice(1)); subs[subs.length - 1].closed = true; cur = null; break; }
        case 'RelCubBezTo': case 'RelQuadBezTo': {
          const p0: Pt = [x, y];
          const pts: Pt[] = r.t === 'RelCubBezTo' ? [p0, [A * W, B * Hh], [C * W, D * Hh], [X * W, Y * Hh]] : [p0, [A * W, B * Hh], [X * W, Y * Hh]];
          const out: Pt[] = [];
          for (let i = 1; i <= 16; i++) {
            const t = i / 16, u = 1 - t;
            out.push(pts.length === 4
              ? [u * u * u * pts[0][0] + 3 * u * u * t * pts[1][0] + 3 * u * t * t * pts[2][0] + t * t * t * pts[3][0], u * u * u * pts[0][1] + 3 * u * u * t * pts[1][1] + 3 * u * t * t * pts[2][1] + t * t * t * pts[3][1]]
              : [u * u * pts[0][0] + 2 * u * t * pts[1][0] + t * t * pts[2][0], u * u * pts[0][1] + 2 * u * t * pts[1][1] + t * t * pts[2][1]]);
          }
          to(out);
          break;
        }
        case 'PolylineTo': {
          const a = formulaNums(r.c('A'), 'POLYLINE');
          const pts: Pt[] = [];
          if (a && a.length >= 2) {
            const xt = a[0], yt = a[1];
            for (let i = 2; i + 1 < a.length; i += 2) pts.push([xt === 0 ? a[i] * W : a[i], yt === 0 ? a[i + 1] * Hh : a[i + 1]]);
          }
          pts.push([X, Y]);
          to(pts);
          break;
        }
        case 'NURBSTo': {
          const e = formulaNums(r.c('E'), 'NURBS');
          if (!e || e.length < 4) { to([[X, Y]]); break; }
          const [lastKnot, degree, xt, yt] = e;
          const ctrl: Pt[] = [[x, y]], knots = [C], weights = [D];
          for (let i = 4; i + 3 < e.length; i += 4) {
            ctrl.push([xt === 0 ? e[i] * W : e[i], yt === 0 ? e[i + 1] * Hh : e[i + 1]]);
            knots.push(e[i + 2]);
            weights.push(e[i + 3]);
          }
          ctrl.push([X, Y]);
          knots.push(A, lastKnot);
          weights.push(B);
          to(nurbs(ctrl, knots, weights, degree));
          break;
        }
        case 'SplineStart': case 'SplineKnot': to([[X, Y]]); break;
        case 'InfiniteLine': start([X, Y]); to([[A, B]]); break;
        default: break;
      }
    }
    for (const sp of subs) {
      if (sp.pts.length < 2) continue;
      const a = sp.pts[0], b = sp.pts[sp.pts.length - 1];
      const closed = sp.closed || (Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9);
      const px = sp.pts.map(p => toPx(ctx, m, p));
      const d = 'M' + px.map(fmt).join('L') + (closed ? 'Z' : '');
      if (closed && !noFill) fillD.push(d);
      if (!noLine) { lineD.push(d); if (!closed && !firstOpen) firstOpen = px; }
    }
  }
  const fill = fillPattern > 0 && fillColor && fillD.length ? fillColor : null;
  const stroke = pattern > 0 && lineColor && lineD.length ? lineColor : null;
  if (fill && fillD.length) ctx.items.push({ kind: 'path', d: fillD.join(''), fill, fillOpacity: 1 - fillTrans, stroke: null, strokeOpacity: 1, width: 0, dash: null, arrows: [] });
  if (stroke) {
    const arrows: DrawPath['arrows'] = [];
    const fo = firstOpen as Pt[] | null;
    if (fo && fo.length >= 2) {
      const ba = num(get('BeginArrow'), 0), ea = num(get('EndArrow'), 0);
      const size = (n: string) => (2 + num(get(n), 2) * 1.5) * Math.max(1, lineW);
      const angOf = (p: Pt, q: Pt) => Math.atan2(q[1] - p[1], q[0] - p[0]);
      if (ba > 0) arrows.push({ x: fo[0][0], y: fo[0][1], ang: angOf(fo[1], fo[0]), size: size('BeginArrowSize') });
      if (ea > 0) arrows.push({ x: fo[fo.length - 1][0], y: fo[fo.length - 1][1], ang: angOf(fo[fo.length - 2], fo[fo.length - 1]), size: size('EndArrowSize') });
    }
    ctx.items.push({ kind: 'path', d: lineD.join(''), fill: null, fillOpacity: 1, stroke, strokeOpacity: 1 - lineTrans, width: Math.max(0.5, lineW), dash: dashOf(pattern, lineW), arrows });
  }
}
// 図形の文字 (書式付きの並び・フィールドの値) を枠と揃えを付けて描く部品にする
function textItems(ctx: Ctx, chain: VShape[], get: (n: string) => string | null, m: Matrix2D) {
  let runs = chain.find(c => c.text && c.text.length)?.text;
  if (!runs || num(get('HideText'), 0)) return;
  const fields = chain.find(c => c.fields?.length)?.fields;
  if (fields) { let fi = 0; runs = runs.map(r => ({ ...r, text: r.text.replaceAll('￼', () => fields[fi++] ?? '') })); }
  if (!runs.some(r => r.text.trim())) return;
  const res = ctx.res;
  const W = num(get('Width'), 0), H = num(get('Height'), 0);
  const tw = num(get('TxtWidth'), W), th = num(get('TxtHeight'), H);
  const tpx = num(get('TxtPinX'), W / 2), tpy = num(get('TxtPinY'), H / 2);
  const tlx = num(get('TxtLocPinX'), tw / 2), tly = num(get('TxtLocPinY'), th / 2);
  const tang = num(get('TxtAngle'), 0);
  // 文字の枠の左上・右上・左下をページの px に
  const tm = mul(xformOf(n => ({ Width: String(tw), Height: String(th), PinX: String(tpx), PinY: String(tpy), LocPinX: String(tlx), LocPinY: String(tly), Angle: String(tang) } as Record<string, string>)[n] ?? null), m);
  const tl = toPx(ctx, tm, [0, th]), tr = toPx(ctx, tm, [tw, th]), bl = toPx(ctx, tm, [0, 0]);
  const w = Math.hypot(tr[0] - tl[0], tr[1] - tl[1]), h = Math.hypot(bl[0] - tl[0], bl[1] - tl[1]);
  // 文字の上下を逆さにしない (反転した図形の文字も読める向きにする。Visio と同じ)
  let angle = Math.atan2(tr[1] - tl[1], tr[0] - tl[0]);
  let ox = tl[0], oy = tl[1];
  const flippedV = ((tr[0] - tl[0]) * (bl[1] - tl[1]) - (tr[1] - tl[1]) * (bl[0] - tl[0])) < 0;
  if (flippedV) { ox = bl[0]; oy = bl[1]; }
  if (Math.abs(angle) > Math.PI / 2 + 1e-6) {   // 逆さ: 枠の反対の角から描く
    const br: Pt = [tr[0] + bl[0] - tl[0], tr[1] + bl[1] - tl[1]];
    if (flippedV) { ox = tr[0]; oy = tr[1]; } else { ox = br[0]; oy = br[1]; }
    angle += angle > 0 ? -Math.PI : Math.PI;
  }
  const charOf = (cp: string) => {
    const c = (n: string) => res.rowCell(chain, 'Character', cp, cp, n);
    const st = num(c('Style'), 0);
    const font = c('Font');
    const fontName = font === null ? null : /^\d+$/.test(font) ? (ctx.doc.fonts.get(+font) || null) : font;
    return {
      size: Math.max(1, num(c('Size'), 1 / 6) * PX), color: (c('Color') === 'Themed' ? ctx.doc.theme?.colors[0] : colorOf(c('Color'), ctx.doc.colors, '#000000')) || '#000000',   /* 【変更】テーマに従う文字の色はテーマの文字の色 */
      bold: !!(st & 1), italic: !!(st & 2), underline: !!(st & 4), font: fontName && fontName !== 'Themed' ? fontName : null,
    };
  };
  const paraAlign = (pp: string) => num(res.rowCell(chain, 'Paragraph', pp, pp, 'HorzAlign'), 1);
  const paras: DrawText['paras'] = [];
  let curP: DrawText['paras'][number] | null = null;
  for (const r of runs) {
    const parts = r.text.replace(/\r\n?/g, '\n').replace(/[\u2028\u2029]/g, '\n').split('\n');
    parts.forEach((t, i) => {
      if (i > 0 || !curP) { curP = { align: paraAlign(r.pp), runs: [] }; paras.push(curP); }
      if (t) curP.runs.push({ text: t.replace(/[\u0000-\u0008\u000B-\u001F￼]/g, ''), ...charOf(r.cp) });
    });
  }
  while (paras.length && !paras[paras.length - 1].runs.length) paras.pop();
  if (!paras.length) return;
  const mg = (n: string, d: number) => num(get(n), d) * PX;
  ctx.items.push({
    kind: 'text', x: ox, y: oy, w, h, angle, paras, valign: num(get('VerticalAlign'), 1),
    margin: [mg('LeftMargin', 4 / 72), mg('RightMargin', 4 / 72), mg('TopMargin', 4 / 72), mg('BottomMargin', 4 / 72)],
  });
}
