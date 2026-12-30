// 【試験のため 0.11944】0.11943 の src/cad-engine/cad-pick.ts を凍結したもの (読み込みの道だけ直した)。計算は rust/kernels の cad_flat.rs に移した
// =================================================================================================
// 【追加 0.1351】図面で測るときの「線の形」の控えと、交点・図形を押した所の計算 (画面に触らない部分)。
//   dxf-viewer (MIT、yamagame/dxf-viewer) の「線どうしの交点に吸い付く」「線を押すと画層を出す」を参考に、自前で書いた。
//   相手は読み込みの時に線分どうしの交点を全部求めるが、図形の多い図面では組み合わせが増えて重いので、ここでは
//   カーソルの近くにある形だけを格子の索引 (BoxGrid) で引いて、その場で求める。線分だけでなく円・円弧どうしも。
//   形 (piece) は線分と円弧の 2 種類。楕円・スプライン・寸法の線などは細かい線分に直す。
//   1 つの形は Float64Array に 8 つの数で持つ (図形の多い図面で小さな物を何百万も作らないため)。
//     [種類, a, b, c, d, e, 実寸の倍率 f, 印]   種類 0 = 線分 (a,b)→(c,d)、1 = 円弧 中心 (a,b)・半径 c・始まりの角 d・回る角 e (ラジアン、正は反時計回り)
//     印 1 = 押して調べるだけ (文字の枠・ハッチングの境界・寸法の線。交点は求めない)、2 = 文字の枠の対角線 (0.1352。枠の中を引くため)
// 【変更 0.10714】形の計算 (点との離れ・交点・近い形・押して調べる候補・多角形の中・折れ線の長さと面積) は rust/kernels/src/cad_pick.rs。
//   形の並びと格子の索引は 1 つの部品 (PieceGrid) に置いたままにし、ここはカーソルの位置を渡して番号・交点を受け取るだけ。
//   図形から形の並びを作る所 (addEntityPieces) と、押した図形の説明の文は今までどおりここ。0.10713 までの TypeScript は tests/unit/ref/cad-pick-ts.ts。
// =================================================================================================
import { CadArc, CadCircle, CadColor, CadDimension, CadEllipse, CadEntity, CadHatch, CadInsert, CadLine, CadMtext, CadPoint, CadPolyline, CadSolid, CadSpline, CadText, CadWipeout, CadXline, EntityProperties, Point2D } from '../../../../src/cad-engine/common/model';
import type { CadLayer } from '../../../../src/cad-engine/common/model';
import { fmtArea, fmtLen, plainMtext, textFrame } from '../../../../src/cad-engine/common/measure';
import { SplineEvaluator } from './transform';
import { openKernels, withKernels, kernelsF64, type KernelsExports } from '../../../../src/common/wasm/kernels';
import { clipText } from '../../../../src/common/text/clip';   // 【追加 0.1971】

const TAU = Math.PI * 2;
export const PIECE_STRIDE = 8;
export const PIECE_SEG = 0, PIECE_ARC = 1;
const PIECE_PICK_ONLY = 1;
const PIECE_AREA = 2;   // 【追加 0.1352】文字の枠の対角線。格子の索引で枠の中を引くためだけの形 (近さは枠の中かどうかで決め、光らせない)

/** 形の列 (線分と円弧)。ents[i] は i 番目の形の元の図形 */
export class PieceSet {
  d: Float64Array = new Float64Array(PIECE_STRIDE * 1024);
  ents: CadEntity[] = [];
  n = 0;
  truncated = false;
  readonly max: number;   // 【変更 0.3751】constructor の引数のプロパティをやめた (erasableSyntaxOnly、K6)
  constructor(max: number) { this.max = max;}
  // 形 1 つ (kind と数 a〜ee、近さの倍率 f、印 flag) を並びに足す。上限を超えたら truncated を立てて捨て、数でない値を含む形は捨てる
  private push(e: CadEntity, kind: number, a: number, b: number, c: number, dd: number, ee: number, f: number, flag: number) {
    if (this.n >= this.max) { this.truncated = true; return; }
    if (!(Number.isFinite(a) && Number.isFinite(b) && Number.isFinite(c) && Number.isFinite(dd) && Number.isFinite(ee))) return;
    if ((this.n + 1) * PIECE_STRIDE > this.d.length) { const nd = new Float64Array(this.d.length * 2); nd.set(this.d); this.d = nd; }
    const o = this.n * PIECE_STRIDE, d = this.d;
    d[o] = kind; d[o + 1] = a; d[o + 2] = b; d[o + 3] = c; d[o + 4] = dd; d[o + 5] = ee; d[o + 6] = f; d[o + 7] = flag;
    this.ents.push(e);
    this.n++;
  }
  seg(e: CadEntity, ax: number, ay: number, bx: number, by: number, f: number, flag = 0) { this.push(e, PIECE_SEG, ax, ay, bx, by, 0, f, flag); }
  arc(e: CadEntity, cx: number, cy: number, r: number, a0: number, sw: number, f: number, flag = 0) {
    if (!(r > 0)) return;
    this.push(e, PIECE_ARC, cx, cy, r, a0, Math.max(-TAU, Math.min(TAU, sw)), f, flag);
  }
  /** 点の列を線分にする */
  path(e: CadEntity, pts: { x: number; y: number }[], closed: boolean, f: number, flag = 0) {
    for (let i = 1; i < pts.length; i++) this.seg(e, pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y, f, flag);
    if (closed && pts.length > 2) this.seg(e, pts[pts.length - 1].x, pts[pts.length - 1].y, pts[0].x, pts[0].y, f, flag);
  }
  kind(i: number) { return this.d[i * PIECE_STRIDE]; }
  flag(i: number) { return this.d[i * PIECE_STRIDE + 7]; }
  factor(i: number) { return this.d[i * PIECE_STRIDE + 6]; }
}

/** 点 (px, py) と線分 a–b の離れ。【変更 0.1733】export (0.1732 までは sxf-attr-pick・地図の DM と Shapefile の表示に同じ式が写してあった)。
 *  【変更 0.10714】計算は Rust の seg_dist */
export function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  return withKernels(k => k.seg_dist(px, py, ax, ay, bx, by));
}
/** 角 a が、a0 から sw (正は反時計回り) 回る範囲に入るか (【変更 0.10714】Rust の in_sweep) */
export function inSweep(a: number, a0: number, sw: number, eps = 1e-9): boolean {
  return withKernels(k => k.in_sweep(a, a0, sw, eps)) === 1;
}

/** 図形を形の列に足す。blockEnts は寸法のブロックの中身 (寸法の線を押せるように)。f は実寸の倍率 */
export function addEntityPieces(ps: PieceSet, e: CadEntity, f: number, blockEnts?: (name: string) => CadEntity[] | null) {
  if (e instanceof CadLine) {
    const a = e.start(), b = e.end();
    ps.seg(e, a.x, a.y, b.x, b.y, f);
  } else if (e instanceof CadPolyline) {
    const vs = e.vertices(), n = vs.length;
    const last = e.closed() ? n : n - 1;
    for (let i = 0; i < last; i++) {
      const v = vs[i], w = vs[(i + 1) % n];
      const p = v.point || (v as unknown as Point2D), q = w.point || (w as unknown as Point2D);
      const bulge = v.bulge || 0;
      if (Math.abs(bulge) > 1e-10) addBulge(ps, e, p, q, bulge, f);
      else ps.seg(e, p.x, p.y, q.x, q.y, f);
    }
  } else if (e instanceof CadCircle) {
    const c = e.center();
    ps.arc(e, c.x, c.y, e.radius(), 0, TAU, f);
  } else if (e instanceof CadArc) {
    const c = e.center(), a0 = e.startAngle() * Math.PI / 180, a1 = e.endAngle() * Math.PI / 180;
    let sw = e.isCw ? a0 - a1 : a1 - a0;
    sw = ((sw % TAU) + TAU) % TAU;
    if (sw < 1e-12) sw = TAU;
    ps.arc(e, c.x, c.y, e.radius(), a0, e.isCw ? -sw : sw, f);
  } else if (e instanceof CadEllipse) {
    ps.path(e, ellipsePoints(e), false, f);
  } else if (e instanceof CadSpline) {
    let pts: Point2D[] = [];
    try { pts = SplineEvaluator.evaluate(e); } catch { pts = []; }
    ps.path(e, pts, e.isClosed(), f);
  } else if (e instanceof CadSolid) {
    ps.path(e, [e.p1, e.p2, e.p4, e.p3], true, f);   // DXF の SOLID の角の並びは 1・2・4・3
  } else if (e instanceof CadWipeout) {
    if (e.frame) ps.path(e, e.boundary, true, f);
  } else if (e instanceof CadHatch) {
    for (const loop of e.boundaries()) ps.path(e, loop, true, f, PIECE_PICK_ONLY);
  } else if (e instanceof CadText || e instanceof CadMtext) {
    const box = textBox(e);
    if (box) {
      ps.path(e, box, true, f, PIECE_PICK_ONLY);
      ps.seg(e, box[0].x, box[0].y, box[2].x, box[2].y, f, PIECE_AREA);
      ps.seg(e, box[1].x, box[1].y, box[3].x, box[3].y, f, PIECE_AREA);
    }
  } else if (e instanceof CadDimension) {
    const be = blockEnts ? blockEnts(e.blockName()) : null;
    if (be) {
      const tmp = new PieceSet(4096);
      for (const x of be) if (!(x instanceof CadInsert) && !(x instanceof CadDimension)) addEntityPieces(tmp, x, f);
      for (let i = 0; i < tmp.n; i++) {
        const o = i * PIECE_STRIDE, d = tmp.d;
        if (d[o] === PIECE_SEG) ps.seg(e, d[o + 1], d[o + 2], d[o + 3], d[o + 4], f, PIECE_PICK_ONLY);
        else ps.arc(e, d[o + 1], d[o + 2], d[o + 3], d[o + 4], d[o + 5], f, PIECE_PICK_ONLY);
      }
    } else {
      const pts = [e.fp1, e.defPt, e.fp2].filter((p): p is Point2D => !!p);
      ps.path(e, pts, false, f, PIECE_PICK_ONLY);
    }
  }
}
// 折れ線の 2 頂点 p → q のふくらみ (bulge = tan(中心角 / 4)) の円弧を、中心・半径・始めの角・開きの角にして足す
function addBulge(ps: PieceSet, e: CadEntity, p: { x: number; y: number }, q: { x: number; y: number }, bulge: number, f: number) {
  const dx = q.x - p.x, dy = q.y - p.y, c = Math.hypot(dx, dy);
  if (c < 1e-12) return;
  const th = 4 * Math.atan(bulge), r = c / (2 * Math.abs(Math.sin(th / 2)));
  const s = (1 - bulge * bulge) / (4 * bulge);   // 弦の中点から中心へ (弦の左向きの法線 × 弦長 × s)
  const cx = p.x + dx / 2 - dy * s, cy = p.y + dy / 2 + dx * s;
  ps.arc(e, cx, cy, r, Math.atan2(p.y - cy, p.x - cx), th, f);
}
/** 楕円を点の列に (中心・長軸の端 (中心からの向き)・比・媒介変数の始まりと終わり。反時計回り) */
function ellipsePoints(e: CadEllipse): { x: number; y: number }[] {
  const c = e.center(), m = e.majorAxisEndpoint(), k = e.minorRatio();
  let s = e.startParam(), t = e.endParam();
  if (!(t > s)) t += TAU;
  if (t - s > TAU) t = s + TAU;
  const n = Math.max(8, Math.ceil((t - s) / TAU * 128)), out: { x: number; y: number }[] = [];
  for (let i = 0; i <= n; i++) {
    const a = s + (t - s) * i / n, cs = Math.cos(a), sn = Math.sin(a);
    out.push({ x: c.x + m.x * cs - m.y * k * sn, y: c.y + m.y * cs + m.x * k * sn });
  }
  return out;
}
/** 文字の枠 (押して調べるため)。【変更 0.1371】cad-measure の textFrame (揃え・縦書き・字の幅を見る) */
function textBox(e: CadText | CadMtext): { x: number; y: number }[] | null {
  return textFrame(e);
}

// ---- 交点 ----
// 【変更 0.10714】形 2 つを部品に渡して交点を求める (Rust の pieces_isect2)。試験と道具のため。図面で測るときは pieces_cross が索引の中で求める
function isect2(a: number[], b: number[], out: number[]) {
  withKernels((k, put) => {
    const pa = put(new Uint8Array(Float64Array.from(a).buffer)), pb = put(new Uint8Array(Float64Array.from(b).buffer));
    const c = k.pieces_isect2(pa.ptr, pb.ptr);
    const f = kernelsF64(k);
    for (let i = 0; i < c * 2; i++) out.push(f[i]!);
    k.f64_free();
  });
}
/** 線分どうし。重なる (平行な) 線分は交点にしない */
export function segSeg(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number, out: number[]) {
  isect2([PIECE_SEG, ax, ay, bx, by, 0, 0, 0], [PIECE_SEG, cx, cy, dx, dy, 0, 0, 0], out);
}
/** 線分と円弧 */
export function segArc(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, r: number, a0: number, sw: number, out: number[]) {
  isect2([PIECE_SEG, ax, ay, bx, by, 0, 0, 0], [PIECE_ARC, cx, cy, r, a0, sw, 0, 0], out);
}
/** 円弧どうし。同じ円 (中心と半径が同じ) は交点にしない */
export function arcArc(c1x: number, c1y: number, r1: number, s1: number, w1: number, c2x: number, c2y: number, r2: number, s2: number, w2: number, out: number[]) {
  isect2([PIECE_ARC, c1x, c1y, r1, s1, w1, 0, 0], [PIECE_ARC, c2x, c2y, r2, s2, w2, 0, 0], out);
}

/** 【追加 0.10714】形の並びと格子の索引を置いた部品 (図面ごとに 1 つ) */
export class PieceGrid {
  readonly k: KernelsExports;
  constructor(ps: PieceSet) {
    const k = this.k = openKernels();
    const bytes = ps.n * PIECE_STRIDE * 8, p = k.alloc8(Math.max(bytes, 1)) >>> 0;
    if (bytes) new Float64Array(k.memory.buffer, p, ps.n * PIECE_STRIDE).set(ps.d.subarray(0, ps.n * PIECE_STRIDE));
    k.pieces_grid(p, ps.n);
    k.free8(p, Math.max(bytes, 1));
  }
}
/** 形の列の格子の索引 */
export function pieceGrid(ps: PieceSet): PieceGrid { return new PieceGrid(ps); }

/** (x, y) から r までにある形の番号 (近い順、多くて max 個) */
export function piecesNear(_ps: PieceSet, grid: PieceGrid, x: number, y: number, r: number, max: number): number[] {
  const k = grid.k, c = k.pieces_near(x, y, r, max);
  const out = Array.from(new Int32Array(k.memory.buffer, k.i32_ptr() >>> 0, Math.max(c, 0)));
  k.i32_free();
  return out;
}
/** (x, y) から r までにある交点のうち、いちばん近いもの。押して調べるだけの形 (文字の枠など) は使わない */
export function nearestIntersection(_ps: PieceSet, grid: PieceGrid, x: number, y: number, r: number, max = 48): { x: number; y: number; f: number; d: number } | null {
  const k = grid.k;
  if (k.pieces_cross(x, y, r, max) !== 1) return null;
  const f = kernelsF64(k), out = { x: f[0]!, y: f[1]!, f: f[2]!, d: f[3]! };
  k.f64_free();
  return out;
}

// ---- 【追加 0.1352】図形を押して調べる (dxf-viewer の「線を押すと画層を出す」を広げたもの) ----
// 点が多角形の中か (Rust の poly_in)
function inPoly(k: KernelsExports, x: number, y: number, pts: { x: number; y: number }[]): boolean {
  const n = pts.length, bytes = n * 16, p = k.alloc8(Math.max(bytes, 1)) >>> 0;
  const v = new Float64Array(k.memory.buffer, p, n * 2);
  pts.forEach((q, i) => { v[i * 2] = q.x; v[i * 2 + 1] = q.y; });
  try { return k.poly_in(x, y, p, n) === 1; } finally { k.free8(p, Math.max(bytes, 1)); }
}
/** (x, y) の近く (r まで) でいちばん近い図形と、その図形の形の番号 (光らせるため)。文字は枠の中を押しても当たる。
 * 同じ近さなら、文字・寸法・ハッチングより線などを先にする */
export function pickEntity(ps: PieceSet, grid: PieceGrid, x: number, y: number, r: number): { e: CadEntity; idx: number[] } | null {
  let best: CadEntity | null = null, bd = Infinity;
  const kk = grid.k, c = kk.pieces_pick(x, y, r), cand = kernelsF64(kk).slice(0, Math.max(c, 0) * 3);
  kk.f64_free();
  for (let j = 0; j < cand.length; j += 3) {   // 索引で引いた形 (番号・離れ・印。【変更 0.10714】離れは Rust の pieces_pick)
    const i = cand[j]!, fl = cand[j + 2]!, e = ps.ents[i]!;
    let d = cand[j + 1]!;
    if (fl === PIECE_AREA && (e instanceof CadText || e instanceof CadMtext)) { const b = textBox(e); if (b && inPoly(kk, x, y, b)) d = 0; }
    if (d > r) continue;
    const k = d + (fl !== 0 ? r * 0.25 : 0);   // 押して調べるだけの形は少し遠いとみなす
    if (k < bd) { bd = k; best = e; }
  }
  if (!best) return null;
  const idx: number[] = [];
  for (let i = 0; i < ps.n; i++) if (ps.ents[i] === best && ps.flag(i) !== PIECE_AREA) idx.push(i);
  return { e: best, idx };
}

const ENTITY_KIND: [new (...a: any[]) => CadEntity, string][] = [
  [CadLine, '線'], [CadPolyline, '折れ線'], [CadCircle, '円'], [CadArc, '円弧'], [CadEllipse, '楕円'], [CadSpline, 'スプライン'],
  [CadSolid, '塗りつぶし (SOLID)'], [CadPoint, '点'], [CadText, '文字'], [CadMtext, '複数行の文字'], [CadDimension, '寸法'],
  [CadHatch, 'ハッチング'], [CadWipeout, '背景で隠す図形 (WIPEOUT)'], [CadXline, '限りの無い線'], [CadInsert, 'ブロックの挿入']
];
function entityKind(e: CadEntity): string {
  for (const [C, n] of ENTITY_KIND) if (e instanceof C) return n;
  return '図形';
}
/** 色の書き方 (ACI の番号と #rrggbb) */
export function colorText(c: CadColor | null | undefined, layer: CadLayer | null): string {
  if (!c) return '—';
  if (c.isByLayer()) return '画層の色 (ByLayer)' + (layer ? ' = ' + colorText(layer.color, null) : '');
  if (c.isByBlock()) return 'ブロックの色 (ByBlock)';
  return (c.aciIndex >= 1 && c.aciIndex <= 255 ? '色番号 ' + c.aciIndex + ' ' : '') + c.toHex();
}
// 線種の書き方 (ByLayer は画層の線種も、CONTINUOUS は「実線」と添える)
function lineTypeText(name: string, layer: CadLayer | null): string {
  const n = String(name || '').trim(), u = n.toUpperCase();
  if (!n || u === 'BYLAYER') return '画層の線種 (ByLayer)' + (layer ? ' = ' + (layer.lineTypeName || '実線') : '');
  if (u === 'BYBLOCK') return 'ブロックの線種 (ByBlock)';
  if (u === 'CONTINUOUS') return n + ' (実線)';
  return n;
}
function weightText(w: number, layer: CadLayer | null): string {
  if (w === EntityProperties.LW_BY_LAYER || !Number.isFinite(w)) return '画層の線幅 (ByLayer)' + (layer && layer.lineWeightMm >= 0 ? ' = ' + layer.lineWeightMm.toFixed(2) + ' mm' : '');
  if (w === EntityProperties.LW_BY_BLOCK) return 'ブロックの線幅 (ByBlock)';
  if (w === EntityProperties.LW_DEFAULT || w < 0) return '既定の線幅';
  return w.toFixed(2) + ' mm';
}
const deg = (a: number) => (Math.round(a * 1000) / 1000).toLocaleString('ja-JP', { maximumFractionDigits: 3 }) + '°';
/** 折れ線の長さ (ふくらみの円弧も) と、閉じていれば面積 (ふくらみの弓形も足し引きする)。図面の単位 (【変更 0.10714】Rust の poly_measure) */
export function polylineMeasure(e: CadPolyline): { len: number; area: number | null } {
  const vs = e.vertices(), n = vs.length, v = new Float64Array(n * 3);
  vs.forEach((w, i) => { const p = w.point || (w as unknown as Point2D); v[i * 3] = p.x; v[i * 3 + 1] = p.y; v[i * 3 + 2] = w.bulge || 0; });
  return withKernels((k, put) => {
    const p = put(new Uint8Array(v.buffer));
    k.poly_measure(p.ptr, n, e.closed() ? 1 : 0);
    const f = kernelsF64(k), out = { len: f[0]!, area: f[2] ? f[1]! : null };
    k.f64_free();
    return out;
  });
}
/** 押した図形の説明 (1 行ずつ)。f は実寸の倍率 (実寸 mm / 図面の 1 単位) */
export function describeEntity(e: CadEntity, o: { layer: CadLayer | null; block: string; f: number }): string[] {
  const pr = e.properties ? e.properties() : null;
  const out: string[] = [];
  let kind = entityKind(e);
  if (e instanceof CadPolyline && e.closed()) kind += ' (閉じた)';
  out.push('種類 ' + kind);
  if (pr) {
    out.push('画層 ' + (pr.layerName || '0'));
    out.push('色 ' + colorText(pr.color, o.layer));
    out.push('線種 ' + lineTypeText(pr.lineTypeName, o.layer));
    out.push('線幅 ' + weightText(pr.lineWeightMm, o.layer));
  }
  if (o.block) out.push('ブロック ' + o.block);
  const L = (v: number) => fmtLen(v * o.f);
  if (e instanceof CadLine) {
    const a = e.start(), b = e.end();
    out.push('長さ ' + L(Math.hypot(b.x - a.x, b.y - a.y)) + ' ・ 向き ' + deg(Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI));
  } else if (e instanceof CadPolyline) {
    const m = polylineMeasure(e);
    out.push('頂点 ' + e.vertices().length + ' ・ 長さ ' + L(m.len) + (m.area !== null ? ' ・ 面積 ' + fmtArea(m.area * o.f * o.f) : ''));
  } else if (e instanceof CadCircle) {
    const r = e.radius();
    out.push('半径 ' + L(r) + ' ・ 直径 ' + L(r * 2) + ' ・ 周 ' + L(TAU * r));
  } else if (e instanceof CadArc) {
    let sw = e.isCw ? e.startAngle() - e.endAngle() : e.endAngle() - e.startAngle();
    sw = ((sw % 360) + 360) % 360 || 360;
    out.push('半径 ' + L(e.radius()) + ' ・ 中心角 ' + deg(sw) + ' ・ 弧の長さ ' + L(e.radius() * sw * Math.PI / 180));
  } else if (e instanceof CadEllipse) {
    // 【変更 0.3402】扁平率が 1 を超える楕円 (JWW の楕円で起きる。形は合っている) は、2 つの半径の長い方を長半径にする。
    //   0.3401 までは「短半径」の方が長く出ていた
    const m = e.majorAxisEndpoint(), a = Math.hypot(m.x, m.y), b = a * Math.abs(e.minorRatio());
    out.push('長半径 ' + L(Math.max(a, b)) + ' ・ 短半径 ' + L(Math.min(a, b)));
  } else if (e instanceof CadText || e instanceof CadMtext) {
    const t = e instanceof CadMtext ? plainMtext(String(e.txt || '')) : String(e.txt || '');
    out.push('文字「' + clipText(t, 200) + '」');
    out.push('文字の高さ ' + L(Math.abs(e.h)));
  } else if (e instanceof CadDimension) {
    const t = String(e.txt || '').replaceAll('\\P', ' ');
    const t7 = (e.dimType || 0) & 7;   // 2・5 は角度の寸法 (測った値はラジアン)
    const v = !Number.isFinite(e.meas) ? '' : t7 === 2 || t7 === 5 ? deg(e.meas * 180 / Math.PI) : L(e.meas);
    out.push('寸法' + (t && t !== '<>' ? ' 文字「' + t + '」' : '') + (v ? ' ・ 測った値 ' + v : ''));
  } else if (e instanceof CadHatch) {
    out.push(e.hatchType() === CadHatch.HatchType.SOLID ? '塗り' : '模様 ' + (e.patternName() || '—'));
  } else if (e instanceof CadPoint) {
    const p = e.position();
    out.push('座標 X ' + p.x.toFixed(3) + ' ・ Y ' + p.y.toFixed(3));
  }
  const h = pr && pr.handle;
  if (h && h !== '0') out.push('ハンドル ' + h);
  return out;
}
