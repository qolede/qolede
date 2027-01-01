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
// 【変更 0.10988】ページを描く物にする計算 (値の引き方・形の行の点の列・色・線の模様・テーマの色・文字の枠) は計算の部品
//   (rust/kernels の office/visio/layout.rs の vsd_layout) に移した。JS は図面を数の並びと文字に詰めて (packDoc) 渡し、返った並びから
//   描く物 (DrawItem) を作るだけ。0.10987 までの TypeScript は tests/unit/ref/visio-10988/ (model.ts・theme.ts)。
// =================================================================================================

export interface VRow { t: string; del: boolean; cells: Map<string, string>; }   // 節の行 1 つ
/* 区画 1 つ。行は IX (無ければ N) で引く */
export interface VSection { n: string; ix: string; del: boolean; cells: Map<string, string>; rows: Map<string, VRow>; }
/* 文字の 1 続き (cp: Character の行、pp: Paragraph の行) */
export interface VTextRun { text: string; cp: string; pp: string; }
export interface VShape {   // 図形 1 つ
  id: number; type: string; master: number | null; masterShape: number | null;
  lineStyle: number | null; fillStyle: number | null; textStyle: number | null;
  cells: Map<string, string>;
  sections: Map<string, VSection>;   // キーは n + ':' + ix
  text: VTextRun[] | null;
  children: VShape[];
  /* 貼った画像 (Foreign)。bytes は中身、kind は png・jpeg・emf・wmf・bmp など */
  foreign: { bytes: Uint8Array; kind: string } | null;
  /* 【追加 0.3503】.vsd: 自分の形の一覧を持てば、マスターの形は使わない (行ごとに継承しない) */
  geomOwn?: boolean;
  /* 【追加 0.3503】.vsd: 差し込み (フィールド) の値。文字の U+FFFC に順に入れる */
  fields?: string[];
}
export interface VMaster { id: number; name: string; shapes: VShape[]; byId: Map<number, VShape>; hidden?: boolean; icon?: Uint8Array; }   // マスター 1 つ
export interface VStyle { id: number; lineStyle: number | null; fillStyle: number | null; textStyle: number | null; cells: Map<string, string>; sections: Map<string, VSection>; }   // スタイル 1 つ
export interface VPage {   // ページ 1 つ
  id: number; name: string; background: boolean; backPage: number | null;
  cells: Map<string, string>; sections: Map<string, VSection>; shapes: VShape[];
}
import type { VTheme } from './theme';
import { takeF64, takeResult, withKernels } from '../../common/wasm/kernels';

export interface VDoc {   // Visio の図面の全体
  pages: VPage[]; masters: Map<number, VMaster>; styles: Map<number, VStyle>;
  /* 色の番号 (0〜) の表。無ければ既定の 24 色 */
  colors: string[];
  /* 書体の番号 → 名前 (.vsd・古い .vdx) */
  fonts: Map<number, string>;
  /* テーマ (.vsdx の visio/theme。値が Themed のときに引く) */
  theme: VTheme | null;
}

// ---- 描く物 (ページの座標、px、Y は下向き) ------------------------------------------------------
export interface DrawPath {   // 描く道 1 つ
  kind: 'path'; d: string; fill: string | null; fillOpacity: number;
  stroke: string | null; strokeOpacity: number; width: number; dash: string | null;
  arrows: { x: number; y: number; ang: number; size: number; shape: number }[];   // shape は Visio の矢印の番号
  cap: number;        // 線の端 (0 丸・1 端で切る・2 延長)
  compound: number;   // 二重線などの種類 (0 は 1 本)
  /* 【追加 0.12324】1 色でない塗り (グラデーション・模様)。形は visio/layout.rs の paint_of の注釈 */
  paint: string | null;
}
export interface DrawText {   // 描く文字 1 つ
  kind: 'text'; x: number; y: number; w: number; h: number; angle: number;
  paras: DrawPara[];
  valign: number; margin: [number, number, number, number];   // 左・右・上・下
  bg: string | null; bgOpacity: number;   // 文字の背景
  vertical: boolean;                      // 縦書き
  tabStep: number; tabs: [number, number][];   // タブの既定の間隔と、[位置, 揃え (0 左・1 中央・2 右・3 小数点)]
}
export interface DrawRun {   // 同じ書式の文字の続き
  text: string; size: number; color: string; bold: boolean; italic: boolean; underline: boolean; font: string | null;
  deco: number;   // 1 取り消し線・2 二重取り消し線・4 二重下線・8 上線・16 小型大文字
  pos: number;    // 1 上付き・2 下付き
  scale: number; spacing: number; asian: string | null;   // 字幅の倍率・字送りの追加 (px)・東アジアの字の書体
}
export interface DrawPara {   // 段落 1 つ
  align: number; runs: DrawRun[];
  indent: [number, number, number];   // 1 行目・左・右 (px)
  space: [number, number, number];    // 前・後・行 (行は正なら px、負なら大きい字の大きさの倍数)
  bullet: string | null;
}
export interface DrawImage { kind: 'image'; bytes: Uint8Array; imgKind: string; m: Matrix2D; w: number; h: number; }   // 描く画像 1 つ
export interface DrawGroup { kind: 'group'; m: Matrix2D; items: DrawItem[]; fallback?: { item: DrawItem; area: number }; }   // まとめて移して縮める描く物 (図形集の一覧)
export type DrawItem = DrawPath | DrawText | DrawImage | DrawGroup;   // 描くもの 1 つ
export interface DrawPage { name: string; w: number; h: number; items: DrawItem[]; cut: boolean; }   // 描くページ 1 枚

export type Matrix2D = [number, number, number, number, number, number];   // 平面の変換 [a, b, c, d, e, f]
export interface LayoutOpts { maxItems: number; }   // 並べ方の指定

// ---- 図面を数の並びに詰める (office/visio/layout.rs の read_doc と同じ順) ----------------------------------------
interface Packed { nums: Float64Array; strs: Uint16Array; page: number; images: { bytes: Uint8Array; kind: string }[] }   // 部品に渡す形にまとめたページ
/* 詰めた物 (図面ごと・ページごと。描き直しで使い回す) */
const packed = new WeakMap<VDoc, Map<VPage, Packed>>();
/*
 * office/visio/layout.rs が引くセルの名前 (図形・スタイル・ページ・区画・行)。ほかのセル (User・Prop・Connection など) は描く物を変えないので詰めない。
 * office/visio/layout.rs でセルの名前を足したら、ここにも足す (wasm-kernels-10988 の乱数が知らない名前も混ぜて確かめる)
 */
const USED_CELLS = new Set([
  'Width', 'Height', 'PinX', 'PinY', 'LocPinX', 'LocPinY', 'Angle', 'FlipX', 'FlipY', 'LayerMember', 'ImgWidth', 'ImgHeight', 'ImgOffsetX', 'ImgOffsetY',
  'LineWeight', 'LinePattern', 'LineColor', 'LineColorTrans', 'FillPattern', 'FillForegnd', 'FillForegndTrans', 'FillBkgnd', 'FillBkgndTrans',
  'FillGradientEnabled', 'FillGradientDir', 'FillGradientAngle', 'GradientStopColor', 'GradientStopColorTrans', 'GradientStopPosition',
  'BeginArrow', 'EndArrow', 'BeginArrowSize', 'EndArrowSize',
  'QuickStyleLineColor', 'QuickStyleLineMatrix', 'QuickStyleFillColor', 'QuickStyleFillMatrix',
  'HideText', 'TxtWidth', 'TxtHeight', 'TxtPinX', 'TxtPinY', 'TxtLocPinX', 'TxtLocPinY', 'TxtAngle',
  'VerticalAlign', 'LeftMargin', 'RightMargin', 'TopMargin', 'BottomMargin',
  'PageScale', 'DrawingScale', 'PageWidth', 'PageHeight', 'VariationColorIndex', 'VariationStyleIndex',
  'NoFill', 'NoLine', 'NoShow', 'X', 'Y', 'A', 'B', 'C', 'D', 'E', 'Size', 'Color', 'Style', 'Font', 'HorzAlign', 'Visible',
  'Rounding', 'LineCap', 'CompoundType', 'ShdwPattern', 'ShdwForegnd', 'ShdwForegndTrans', 'ShapeShdwType', 'ShapeShdwOffsetX', 'ShapeShdwOffsetY', 'ShdwOffsetX', 'ShdwOffsetY',
  'BeginX', 'ObjType', 'QuickStyleType', 'QuickStyleVariation', 'QuickStyleFontColor', 'QuickStyleFontMatrix',
  'TextBkgnd', 'TextBkgndTrans', 'TextDirection', 'DefaultTabStop', 'IndFirst', 'IndLeft', 'IndRight', 'SpBefore', 'SpAfter', 'SpLine', 'Bullet', 'BulletStr',
  'Case', 'Pos', 'Strikethru', 'DoubleStrikethrough', 'DblUnderline', 'Overline', 'FontScale', 'Letterspace', 'AsianFont',
  '_Order',
]);
const TAB_CELL = /^(?:Position|Alignment)\d*$/;   // タブの区画の行のセル
/* 引く区画 (鍵の頭か区画の名前) */
const usedSec = (k: string, x: VSection) => x.n === 'Geometry' || x.n === 'FillGradient' || x.n === 'Tabs' || k.startsWith('Geometry:') || k.startsWith('Character:') || k.startsWith('Paragraph:') || k.startsWith('Layer:');
/* 文字をつなぐ置き場 (UTF-16) */
class StrBuf { u = new Uint16Array(1 << 15); m = 0; }
/* 数の並びの書き手 (Float64Array に直に書く。配列の push と Map の分割代入より 3 倍ほど速い) */
class NumBuf {
  f = new Float64Array(1 << 12); n = 0; sb: StrBuf;
  constructor(sb: StrBuf) { this.sb = sb; }
  num(x: number) {   // 数を 1 つ書く (足りなければ広げる)
    if (this.n === this.f.length) { const g = new Float64Array(this.f.length * 2); g.set(this.f); this.f = g; }
    this.f[this.n++] = x;
  }
  /* 文字は [位置, 長さ] */
  str(t: string) {
    const sb = this.sb, L = t.length;
    if (sb.m + L > sb.u.length) { const g = new Uint16Array(Math.max(sb.u.length * 2, sb.m + L)); g.set(sb.u.subarray(0, sb.m)); sb.u = g; }
    const u = sb.u, m = sb.m;
    for (let i = 0; i < L; i++) u[m + i] = t.charCodeAt(i);
    sb.m = m + L;
    this.num(m); this.num(L);
  }
  ostr(t: string | null | undefined) { if (typeof t === 'string') this.str(t); else { this.num(-1); this.num(0); } }   // 文字を書く (無ければ -1 と 0)
  opt(v: number | null | undefined) { if (v === null || v === undefined) this.num(0); else { this.num(1); this.num(v); } }   // 無いこともある数を書く (先に有無の 1・0)
  /* セルの数は後から書く (引く名前だけ詰める) */
  private cnt = 0;
  cells(c: Map<string, string>) { const at = this.n; this.num(0); this.cnt = 0; c.forEach(this.cell); this.f[at] = this.cnt; }   // セルの組を、数を先に付けて書く
  private cell = (v: string, k: string) => { if (USED_CELLS.has(k) || TAB_CELL.test(k)) { this.str(k); this.str(v); this.cnt++; } };
  secs(m: Map<string, VSection>) { const at = this.n; this.num(0); let n = 0; for (const [k, x] of m) if (usedSec(k, x)) { this.sec(x, k); n++; } this.f[at] = n; }   // 使う節だけを、数を先に付けて書く
  private sec = (x: VSection, k: string) => {
    this.str(k); this.str(x.n); this.str(x.ix); this.num(x.del ? 1 : 0); this.cells(x.cells);
    this.num(x.rows.size);
    x.rows.forEach(this.row);
  };
  private row = (r: VRow, k: string) => { this.str(k); this.str(r.t); this.num(r.del ? 1 : 0); this.cells(r.cells); };
}
/*
 * 図面を数の並び (文字は [位置, 長さ]) にする。図形は 1 つの表に並べ、同じ物は同じ番号で指す。
 * 図形を詰めるのは、描くページとその背景のページ (vsd_layout と同じ辿り方) と、そこから辿れるマスターだけ (ほかのページは図形の数 0)。
 */
export function packDoc(doc: VDoc, page: VPage): Packed {   // export は試験 (wasm-kernels-10988) の時間測り用
  // 並びは 3 つに分けて書く: 頭 (色〜スタイル)・マスターとページ・図形の表 (図形の番号は出てきた順に振る)。文字は 1 つの置き場
  const sb = new StrBuf();
  const head = new NumBuf(sb), tail = new NumBuf(sb), body = new NumBuf(sb);
  const shapeIx = new Map<VShape, number>(), order: VShape[] = [];
  const idx = (sh: VShape) => { let i = shapeIx.get(sh); if (i === undefined) { i = order.length; order.push(sh); shapeIx.set(sh, i); } return i; };   // 図形の番号 (初めてなら並びに足す)
  const idxs = (w: NumBuf, a: VShape[]) => { w.num(a.length); for (const x of a) w.num(idx(x)); };   // 図形の番号の並びを書く
  const images: Packed['images'] = [];
  let w = head;
  // 色の表は [番号, 色] の組 (forEach は空きを飛ばす)。数は先頭に
  w.num(0);
  doc.colors.forEach((c, i) => { w.num(i); w.str(c); w.f[0]++; });
  w.num(doc.fonts.size);
  for (const [k, v] of doc.fonts) { w.num(k); w.str(v); }
  const T = doc.theme;
  if (T) {
    w.num(1);
    w.num(T.colors.length); for (const c of T.colors) w.ostr(c);
    w.num(T.variations.length); for (const v of T.variations) { w.num(v.length); for (const c of v) w.str(c); }
    const fill = (x: VTheme['fills'][number]) => { w.ostr(x.color); w.num(x.ph ? 1 : 0); w.num(x.tint); w.num(x.shade); w.num(x.alpha ?? 1); };
    const fills = (a: VTheme['fills'] = []) => { w.num(a.length); for (const x of a) fill(x); };
    const lines = (a: VTheme['lines'] = []) => { w.num(a.length); for (const x of a) { fill(x); w.num(x.w); w.num(x.cap ?? -1); } };
    const nums = (a: number[] = []) => { w.num(a.length); for (const x of a) w.num(x); };
    const exs = (a: number[][] = []) => { w.num(a.length); for (const x of a) nums(x); };
    fills(T.fills); lines(T.lines);
    w.num(T.varStyles.length); for (const v of T.varStyles) { w.num(v.length); for (const e of v) { w.num(e.fill); w.num(e.line); w.num(e.font ?? 0); } }
    lines(T.connLines); exs(T.lineEx); exs(T.connLineEx); fills(T.fontStyles); fills(T.connFontStyles); nums(T.fillPatterns);
    const grads = T.fillGrads ?? [];
    w.num(grads.length);
    for (const g of grads) {
      w.num(g ? g.stops.length : 0);
      if (!g) continue;
      w.num(g.ang); w.num(g.path ? 1 : 0);
      for (const [pos, color, ...rest] of g.stops) { w.num(pos); w.ostr(color); for (const x of rest) w.num(x); }
    }
  } else w.num(0);
  w.num(doc.styles.size);
  for (const [id, st] of doc.styles) { w.num(id); w.opt(st.lineStyle); w.opt(st.fillStyle); w.opt(st.textStyle); w.cells(st.cells); w.secs(st.sections); }
  // マスター (引くのは Map の鍵。VMaster.id ではない) とページ
  w = tail;
  // 図面に無いページ (前の TS でも描けた) は後ろに足す。背景を探すのは図面のページだけなので、足したページが背景に選ばれることはない
  // (足したページは描くページ自身で、その番号は辿る前に「見た」に入る)
  const allPages = doc.pages.includes(page) ? doc.pages : [...doc.pages, page];
  const need = new Set<VPage>([page]);
  {
    const seen = new Set<number>([page.id]);
    for (let b = page.backPage, n = 0; b !== null && !seen.has(b) && n < 8; n++) {
      seen.add(b);
      const bp = doc.pages.find(p => p.id === b);
      if (!bp) break;
      need.add(bp);
      b = bp.backPage;
    }
  }
  // マスターの図形は、描くページの図形が引くものだけ (vsd_layout の chain_of・shape_items と同じ辿り方で、引く図形と ID を集める。
  // ステンシルの使わない図形は詰めない。引く値は変わらない)
  const usedM = new Map<number, Map<number, VShape>>();   // マスター → 引かれた ID と図形
  const firstOf = new Set<number>();                       // 図形 1 つのマスターとして引かれた
  const baseOf = (sh: VShape, mo: number | null): VShape | null => {   // 図形が引き継ぐマスターの図形 (無ければ null)
    const mid = sh.master ?? mo;
    if (mid === null) return null;
    const m = doc.masters.get(mid);
    if (!m) return null;
    let ids = usedM.get(mid);
    if (!ids) { ids = new Map(); usedM.set(mid, ids); }
    if (sh.masterShape !== null) { const b = m.byId.get(sh.masterShape); if (b) ids.set(sh.masterShape, b); return b || null; }
    if (sh.master !== null) { firstOf.add(mid); return m.shapes.length === 1 ? m.shapes[0] : null; }
    return null;
  };
  // 同じ図形を同じ文脈 (祖先のマスター) で、前より浅くないところでもう一度見るときは飛ばす
  const seenV = new Map<VShape, Map<number | null, number>>();
  const visit = (sh: VShape, mo: number | null, depth: number) => {   // 図形と、引き継ぎ元・子をたどって集める
    if (depth > 32) return;
    let ms = seenV.get(sh);
    if (!ms) { ms = new Map(); seenV.set(sh, ms); }
    if ((ms.get(mo) ?? 99) <= depth) return;
    ms.set(mo, depth);
    idx(sh);
    const chain = [sh];
    for (let cur: VShape | null = sh, m = mo; cur && chain.length < 8;) {
      const b = baseOf(cur, m);
      if (!b || chain.includes(b)) break;
      chain.push(b); idx(b);
      m = null; cur = b;
    }
    const own = sh.children.length > 0;
    const kids = own ? sh.children : (chain.find(c => c !== sh && c.children.length)?.children || []);
    const cm = own ? (sh.master ?? mo) : null;
    for (const c of kids) visit(c, cm, depth + 1);
  };
  for (const p of need) for (const sh of p.shapes) visit(sh, null, 0);
  w.num(usedM.size);
  for (const [id, ids] of usedM) {
    const m = doc.masters.get(id)!;
    w.num(id); w.num(m.shapes.length); w.num(firstOf.has(id) && m.shapes.length === 1 ? idx(m.shapes[0]) : -1);
    w.num(ids.size); for (const [k, v] of ids) { w.num(k); w.num(idx(v)); }
  }
  w.num(allPages.length);
  allPages.forEach(p => { w.num(p.id); w.opt(p.backPage); w.cells(p.cells); w.secs(p.sections); idxs(w, need.has(p) ? p.shapes : []); });
  // 図形の中身 (書く間に子が増えるので order の終わりまで)
  w = body;
  for (let i = 0; i < order.length; i++) {
    const sh = order[i];
    w.str(sh.type); w.opt(sh.master); w.opt(sh.masterShape); w.opt(sh.lineStyle); w.opt(sh.fillStyle); w.opt(sh.textStyle);
    w.cells(sh.cells); w.secs(sh.sections);
    if (sh.text) { w.num(sh.text.length); for (const r of sh.text) { w.str(r.text); w.str(r.cp); w.str(r.pp); } } else w.num(-1);
    idxs(w, sh.children);
    if (sh.foreign) { w.num(images.length); images.push(sh.foreign); } else w.num(-1);
    w.num(sh.geomOwn ? 1 : 0);
    if (sh.fields) { w.num(sh.fields.length); for (const x of sh.fields) w.str(x); } else w.num(-1);
  }
  const nums = new Float64Array(head.n + 1 + body.n + tail.n);
  nums.set(head.f.subarray(0, head.n));
  nums[head.n] = order.length;
  nums.set(body.f.subarray(0, body.n), head.n + 1);
  nums.set(tail.f.subarray(0, tail.n), head.n + 1 + body.n);
  return { nums, strs: sb.u.subarray(0, sb.m), page: allPages.indexOf(page), images };
}
/* UTF-16 の並びを文字列に (対にならない代用の字もそのまま) */
function u16str(u: Uint16Array): string {
  let out = '';
  for (let i = 0; i < u.length; i += 8192) out += String.fromCharCode.apply(null, u.subarray(i, i + 8192) as unknown as number[]);
  return out;
}

/* ページ 1 枚を描く物にする (背景のページがあれば先に) */
export function layoutPage(doc: VDoc, page: VPage, opts: LayoutOpts): DrawPage {
  let byPage = packed.get(doc);
  if (!byPage) { byPage = new Map(); packed.set(doc, byPage); }
  let pk = byPage.get(page);
  if (!pk) { pk = packDoc(doc, page); byPage.set(page, pk); }
  const P = pk;
  const { f, str } = withKernels((k, put) => {
    const a = put(new Uint8Array(P.nums.buffer, P.nums.byteOffset, P.nums.byteLength));
    const b = put(new Uint8Array(P.strs.buffer, P.strs.byteOffset, P.strs.byteLength));
    k.vsd_layout(a.ptr, P.nums.length, b.ptr, P.strs.length, P.page, opts.maxItems);
    const f = takeF64(k), r = takeResult(k);
    return { f, str: u16str(new Uint16Array(r.buffer, r.byteOffset, r.byteLength >> 1)) };
  });
  const items: DrawItem[] = [];
  let i = 4;
  const S = () => { const off = f[i++], len = f[i++]; return off < 0 ? null : str.slice(off, off + len); };   // 並びの次の文字 (無ければ null)
  for (let n = f[3]; n > 0; n--) {
    const kind = f[i++];
    if (kind === 1) {
      const d = S()!, fill = S(), fillOpacity = f[i++], stroke = S(), strokeOpacity = f[i++], width = f[i++], dash = S();
      const arrows: DrawPath['arrows'] = [];
      for (let k = f[i++]; k > 0; k--) { arrows.push({ x: f[i], y: f[i + 1], ang: f[i + 2], size: f[i + 3], shape: f[i + 4] }); i += 5; }
      const paint = S(), cap = f[i++], compound = f[i++];
      items.push({ kind: 'path', d, fill, fillOpacity, stroke, strokeOpacity, width, dash, arrows, paint, cap, compound });
    } else if (kind === 2) {
      const x = f[i++], y = f[i++], w = f[i++], h = f[i++], angle = f[i++];
      const paras: DrawText['paras'] = [];
      for (let np = f[i++]; np > 0; np--) {
        const align = f[i++];
        const indent: DrawPara['indent'] = [f[i], f[i + 1], f[i + 2]], space: DrawPara['space'] = [f[i + 3], f[i + 4], f[i + 5]];
        i += 6;
        const bullet = S();
        const runs: DrawRun[] = [];
        for (let nr = f[i++]; nr > 0; nr--) {
          const text = S()!, size = f[i++], color = S()!, bold = !!f[i++], italic = !!f[i++], underline = !!f[i++], font = S();
          const deco = f[i++], pos = f[i++], scale = f[i++], spacing = f[i++], asian = S();
          runs.push({ text, size, color, bold, italic, underline, font, deco, pos, scale, spacing, asian });
        }
        paras.push({ align, runs, indent, space, bullet });
      }
      const valign = f[i++];
      const margin: [number, number, number, number] = [f[i], f[i + 1], f[i + 2], f[i + 3]];
      i += 4;
      const bg = S(), bgOpacity = f[i++], vertical = !!f[i++], tabStep = f[i++];
      const tabs: DrawText['tabs'] = [];
      for (let k = f[i++]; k > 0; k--) { tabs.push([f[i], f[i + 1]]); i += 2; }
      items.push({ kind: 'text', x, y, w, h, angle, paras, valign, margin, bg, bgOpacity, vertical, tabStep, tabs });
    } else {
      const img = P.images[f[i++]];
      const m: Matrix2D = [f[i], f[i + 1], f[i + 2], f[i + 3], f[i + 4], f[i + 5]];
      i += 6;
      const w = f[i++], h = f[i++];
      items.push({ kind: 'image', bytes: img.bytes, imgKind: img.kind, m, w, h });
    }
  }
  return { name: page.name, w: f[0], h: f[1], items, cut: f[2] === 1 };
}
