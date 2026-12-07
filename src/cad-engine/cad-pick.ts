// =================================================================================================
// 【追加 0.1351】図面で測るときの「線の形」の控えと、交点・図形を押した所の計算 (画面に触らない部分)。
//   dxf-viewer (MIT、yamagame/dxf-viewer) の「線どうしの交点に吸い付く」「線を押すと画層を出す」を参考に、自前で書いた。
//   相手は読み込みの時に線分どうしの交点を全部求めるが、図形の多い図面では組み合わせが増えて重いので、ここでは
//   カーソルの近くにある形だけを格子の索引 (BoxGrid) で引いて、その場で求める。線分だけでなく円・円弧どうしも。
//   形 (piece) は線分と円弧の 2 種類。楕円・スプライン・寸法の線などは細かい線分に直す。
//   1 つの形は Float64Array に 8 つの数で持つ (図形の多い図面で小さな物を何百万も作らないため)。
//     [種類, a, b, c, d, e, 実寸の倍率 f, 印]   種類 0 = 線分 (a,b)→(c,d)、1 = 円弧 中心 (a,b)・半径 c・始まりの角 d・回る角 e (ラジアン、正は反時計回り)
//     印 1 = 押して調べるだけ (文字の枠・ハッチングの境界・寸法の線。交点は求めない)、2 = 文字の枠の対角線 (0.1352。枠の中を引くため)
// =================================================================================================
import { CadArc, CadCircle, CadColor, CadDimension, CadEllipse, CadEntity, CadHatch, CadInsert, CadLine, CadMtext, CadPoint, CadPolyline, CadSolid, CadSpline, CadText, CadWipeout, CadXline, EntityProperties, Point2D } from './model';
import type { CadLayer } from './model';
import { fmtArea, fmtLen, plainMtext } from './cad-measure';
import { SplineEvaluator } from './transform';

const TAU = Math.PI * 2;
export const PIECE_STRIDE = 8;
export const PIECE_SEG = 0, PIECE_ARC = 1;
export const PIECE_PICK_ONLY = 1;
export const PIECE_AREA = 2;   // 【追加 0.1352】文字の枠の対角線。格子の索引で枠の中を引くためだけの形 (近さは枠の中かどうかで決め、光らせない)

/** 形の列 (線分と円弧)。ents[i] は i 番目の形の元の図形 */
export class PieceSet {
  d: Float64Array = new Float64Array(PIECE_STRIDE * 1024);
  ents: CadEntity[] = [];
  n = 0;
  truncated = false;
  constructor(readonly max: number) {}
  private push(e: CadEntity, kind: number, a: number, b: number, c: number, dd: number, ee: number, f: number, flag: number) {
    if (this.n >= this.max) { this.truncated = true; return; }
    if (!(isFinite(a) && isFinite(b) && isFinite(c) && isFinite(dd) && isFinite(ee))) return;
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
  /** i 番目の形の外接矩形を out に (minX, minY, maxX, maxY) */
  box(i: number, out: Float64Array, o: number) {
    const d = this.d, p = i * PIECE_STRIDE;
    if (d[p] === PIECE_SEG) {
      out[o] = Math.min(d[p + 1], d[p + 3]); out[o + 1] = Math.min(d[p + 2], d[p + 4]);
      out[o + 2] = Math.max(d[p + 1], d[p + 3]); out[o + 3] = Math.max(d[p + 2], d[p + 4]);
    } else {
      const r = d[p + 3];
      out[o] = d[p + 1] - r; out[o + 1] = d[p + 2] - r; out[o + 2] = d[p + 1] + r; out[o + 3] = d[p + 2] + r;
    }
  }
  /** 点 (x, y) から i 番目の形までの距離 */
  dist(i: number, x: number, y: number): number {
    const d = this.d, p = i * PIECE_STRIDE;
    if (d[p] === PIECE_SEG) return segDist(x, y, d[p + 1], d[p + 2], d[p + 3], d[p + 4]);
    return arcDist(x, y, d[p + 1], d[p + 2], d[p + 3], d[p + 4], d[p + 5]);
  }
  kind(i: number) { return this.d[i * PIECE_STRIDE]; }
  flag(i: number) { return this.d[i * PIECE_STRIDE + 7]; }
  factor(i: number) { return this.d[i * PIECE_STRIDE + 6]; }
}

export function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
  let t = l2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}
/** 角 a が、a0 から sw (正は反時計回り) 回る範囲に入るか */
export function inSweep(a: number, a0: number, sw: number, eps = 1e-9): boolean {
  if (Math.abs(sw) >= TAU - eps) return true;
  const s = sw >= 0 ? a0 : a0 + sw, w = Math.abs(sw);
  let t = (a - s) % TAU;
  if (t < 0) t += TAU;
  return t <= w + eps || t >= TAU - eps;
}
export function arcDist(px: number, py: number, cx: number, cy: number, r: number, a0: number, sw: number): number {
  const a = Math.atan2(py - cy, px - cx);
  if (inSweep(a, a0, sw)) return Math.abs(Math.hypot(px - cx, py - cy) - r);
  const e1x = cx + r * Math.cos(a0), e1y = cy + r * Math.sin(a0), e2x = cx + r * Math.cos(a0 + sw), e2y = cy + r * Math.sin(a0 + sw);
  return Math.min(Math.hypot(px - e1x, py - e1y), Math.hypot(px - e2x, py - e2y));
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
function addBulge(ps: PieceSet, e: CadEntity, p: { x: number; y: number }, q: { x: number; y: number }, bulge: number, f: number) {
  const dx = q.x - p.x, dy = q.y - p.y, c = Math.hypot(dx, dy);
  if (c < 1e-12) return;
  const th = 4 * Math.atan(bulge), r = c / (2 * Math.abs(Math.sin(th / 2)));
  const s = (1 - bulge * bulge) / (4 * bulge);   // 弦の中点から中心へ (弦の左向きの法線 × 弦長 × s)
  const cx = p.x + dx / 2 - dy * s, cy = p.y + dy / 2 + dx * s;
  ps.arc(e, cx, cy, r, Math.atan2(p.y - cy, p.x - cx), th, f);
}
/** 楕円を点の列に (中心・長軸の端 (中心からの向き)・比・媒介変数の始まりと終わり。反時計回り) */
export function ellipsePoints(e: CadEllipse): { x: number; y: number }[] {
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
/** 文字のおおよその枠 (押して調べるため。幅は 1 文字 = 高さ × 0.9 の見積もり) */
export function textBox(e: CadText | CadMtext): { x: number; y: number }[] | null {
  const h = Math.abs(e.h) || 0;
  if (!(h > 0)) return null;
  const lines = (e instanceof CadMtext ? e.plainText() : String(e.txt || '')).split('\n');
  const len = Math.max(1, ...lines.map(l => Math.min(l.length, 200))) * h * 0.9;
  let u0 = 0, v0 = -0.2 * h, v1 = 1.2 * h;
  if (e instanceof CadMtext) {
    const ap = e.ap || 1, hAp = ap % 3 === 0 ? 3 : ap % 3, vAp = Math.floor((ap - 1) / 3);
    const tot = h * (e.lineSpacing() || 1.2) * lines.length;
    u0 = hAp === 2 ? -len / 2 : hAp === 3 ? -len : 0;
    v1 = vAp === 0 ? 0 : vAp === 1 ? tot / 2 : tot;
    v0 = v1 - tot;
  }
  const a = (+e.rot || 0) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), p = e.pos;
  return [[u0, v0], [u0 + len, v0], [u0 + len, v1], [u0, v1]].map(([u, v]) => ({ x: p.x + u * c - v * s, y: p.y + u * s + v * c }));
}

// ---- 交点 ----
/** 線分どうし。重なる (平行な) 線分は交点にしない */
export function segSeg(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number, out: number[]) {
  const rx = bx - ax, ry = by - ay, sx = dx - cx, sy = dy - cy;
  const den = rx * sy - ry * sx;
  const scale = Math.hypot(rx, ry) * Math.hypot(sx, sy);
  if (!(scale > 0) || Math.abs(den) <= scale * 1e-12) return;
  const qx = cx - ax, qy = cy - ay;
  const t = (qx * sy - qy * sx) / den, u = (qx * ry - qy * rx) / den;
  const e = 1e-9;
  if (t < -e || t > 1 + e || u < -e || u > 1 + e) return;
  out.push(ax + t * rx, ay + t * ry);
}
/** 線分と円弧 */
export function segArc(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, r: number, a0: number, sw: number, out: number[]) {
  const dx = bx - ax, dy = by - ay, fx = ax - cx, fy = ay - cy;
  const A = dx * dx + dy * dy;
  if (!(A > 0)) return;
  const B = 2 * (fx * dx + fy * dy), C = fx * fx + fy * fy - r * r;
  let disc = B * B - 4 * A * C;
  if (disc < 0) {
    if (disc > -1e-12 * B * B) disc = 0; else return;   // 接する線は丸めの誤差を許す
  }
  const sq = Math.sqrt(disc), e = 1e-9;
  const ts = disc === 0 ? [-B / (2 * A)] : [(-B - sq) / (2 * A), (-B + sq) / (2 * A)];
  for (const t of ts) {
    if (t < -e || t > 1 + e) continue;
    const x = ax + t * dx, y = ay + t * dy;
    if (inSweep(Math.atan2(y - cy, x - cx), a0, sw, 1e-9)) out.push(x, y);
  }
}
/** 円弧どうし。同じ円 (中心と半径が同じ) は交点にしない */
export function arcArc(c1x: number, c1y: number, r1: number, s1: number, w1: number, c2x: number, c2y: number, r2: number, s2: number, w2: number, out: number[]) {
  const dx = c2x - c1x, dy = c2y - c1y, d = Math.hypot(dx, dy);
  const tol = Math.max(r1, r2) * 1e-12;
  if (d <= tol || d > r1 + r2 + tol || d < Math.abs(r1 - r2) - tol) return;
  const a = (r1 * r1 - r2 * r2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, r1 * r1 - a * a));
  const mx = c1x + a * dx / d, my = c1y + a * dy / d;
  const pts = h <= tol ? [[mx, my]] : [[mx + h * dy / d, my - h * dx / d], [mx - h * dy / d, my + h * dx / d]];
  for (const [x, y] of pts) {
    if (inSweep(Math.atan2(y - c1y, x - c1x), s1, w1) && inSweep(Math.atan2(y - c2y, x - c2x), s2, w2)) out.push(x, y);
  }
}
/** i 番目と j 番目の形の交点を out に (x, y の並び) */
export function pieceIntersections(ps: PieceSet, i: number, j: number, out: number[]) {
  const d = ps.d, p = i * PIECE_STRIDE, q = j * PIECE_STRIDE;
  const ki = d[p], kj = d[q];
  if (ki === PIECE_SEG && kj === PIECE_SEG) segSeg(d[p + 1], d[p + 2], d[p + 3], d[p + 4], d[q + 1], d[q + 2], d[q + 3], d[q + 4], out);
  else if (ki === PIECE_SEG) segArc(d[p + 1], d[p + 2], d[p + 3], d[p + 4], d[q + 1], d[q + 2], d[q + 3], d[q + 4], d[q + 5], out);
  else if (kj === PIECE_SEG) segArc(d[q + 1], d[q + 2], d[q + 3], d[q + 4], d[p + 1], d[p + 2], d[p + 3], d[p + 4], d[p + 5], out);
  else arcArc(d[p + 1], d[p + 2], d[p + 3], d[p + 4], d[p + 5], d[q + 1], d[q + 2], d[q + 3], d[q + 4], d[q + 5], out);
}

// ---- 格子の索引 (外接矩形の列。formats/cad/cad-grid の CadGrid と同じ考え方を、型付き配列のまま) ----
export class BoxGrid {
  private x0 = 0; private y0 = 0; private cw = 1; private ch = 1; private nx = 1; private ny = 1;
  private start: Int32Array;
  private list: Int32Array;
  private big: Int32Array;
  private stamp: Uint32Array;
  private gen = 0;
  /** bb は n 個の外接矩形 (minX, minY, maxX, maxY)。perCell は升 1 つに入れる数のめやす */
  constructor(private bb: Float64Array, readonly n: number, perCell = 8, maxSide = 2048, bigCells = 64) {
    let ex0 = Infinity, ey0 = Infinity, ex1 = -Infinity, ey1 = -Infinity;
    for (let i = 0; i < n; i++) {
      const o = i * 4;
      if (!(bb[o] <= bb[o + 2] && bb[o + 1] <= bb[o + 3])) continue;
      if (bb[o] < ex0) ex0 = bb[o]; if (bb[o + 1] < ey0) ey0 = bb[o + 1];
      if (bb[o + 2] > ex1) ex1 = bb[o + 2]; if (bb[o + 3] > ey1) ey1 = bb[o + 3];
    }
    if (!(ex1 >= ex0) || !(ey1 >= ey0)) { ex0 = ey0 = 0; ex1 = ey1 = 1; }
    const side = Math.max(1, Math.min(maxSide, Math.round(Math.sqrt(n / perCell))));
    const W = Math.max(ex1 - ex0, 1e-9), H = Math.max(ey1 - ey0, 1e-9);
    this.nx = W >= H ? side : Math.max(1, Math.round(side * W / H));
    this.ny = W >= H ? Math.max(1, Math.round(side * H / W)) : side;
    this.x0 = ex0; this.y0 = ey0; this.cw = W / this.nx; this.ch = H / this.ny;
    const nc = this.nx * this.ny, counts = new Int32Array(nc + 1), isBig = new Uint8Array(n), big: number[] = [];
    const sp = new Int32Array(4);
    for (let i = 0; i < n; i++) {
      if (!this.span(i, sp) || (sp[1] - sp[0] + 1) * (sp[3] - sp[2] + 1) > bigCells) { isBig[i] = 1; big.push(i); continue; }
      for (let y = sp[2]; y <= sp[3]; y++) for (let x = sp[0]; x <= sp[1]; x++) counts[y * this.nx + x + 1]++;
    }
    for (let k = 1; k <= nc; k++) counts[k] += counts[k - 1];
    const fill = counts.slice(0, nc), list = new Int32Array(counts[nc]);
    for (let i = 0; i < n; i++) {
      if (isBig[i]) continue;
      this.span(i, sp);
      for (let y = sp[2]; y <= sp[3]; y++) for (let x = sp[0]; x <= sp[1]; x++) list[fill[y * this.nx + x]++] = i;
    }
    this.start = counts; this.list = list; this.big = Int32Array.from(big); this.stamp = new Uint32Array(n);
  }
  private span(i: number, out: Int32Array): boolean {
    const bb = this.bb, o = i * 4;
    if (!(bb[o] <= bb[o + 2] && bb[o + 1] <= bb[o + 3])) return false;
    const cl = (v: number, m: number) => v < 0 ? 0 : v > m ? m : v;
    out[0] = cl(Math.floor((bb[o] - this.x0) / this.cw), this.nx - 1);
    out[1] = cl(Math.floor((bb[o + 2] - this.x0) / this.cw), this.nx - 1);
    out[2] = cl(Math.floor((bb[o + 1] - this.y0) / this.ch), this.ny - 1);
    out[3] = cl(Math.floor((bb[o + 3] - this.y0) / this.ch), this.ny - 1);
    return true;
  }
  /** 矩形にかかる番号を fn に渡す (外接矩形が NaN のものは渡さない)。fn が false を返したら止める */
  query(minX: number, minY: number, maxX: number, maxY: number, fn: (i: number) => boolean | void) {
    this.gen = (this.gen + 1) >>> 0;
    if (this.gen === 0) { this.stamp.fill(0); this.gen = 1; }
    const g = this.gen, bb = this.bb, st = this.stamp;
    const hit = (i: number) => { const o = i * 4; return !(bb[o + 2] < minX || bb[o] > maxX || bb[o + 3] < minY || bb[o + 1] > maxY); };
    const cx0 = Math.max(0, Math.floor((minX - this.x0) / this.cw)), cx1 = Math.min(this.nx - 1, Math.floor((maxX - this.x0) / this.cw));
    const cy0 = Math.max(0, Math.floor((minY - this.y0) / this.ch)), cy1 = Math.min(this.ny - 1, Math.floor((maxY - this.y0) / this.ch));
    for (let y = cy0; y <= cy1; y++) for (let x = cx0; x <= cx1; x++) {
      const k = y * this.nx + x;
      for (let j = this.start[k]; j < this.start[k + 1]; j++) {
        const i = this.list[j];
        if (st[i] === g) continue;
        st[i] = g;
        if (hit(i) && fn(i) === false) return;
      }
    }
    for (const i of this.big) if (hit(i) && fn(i) === false) return;
  }
}
/** 形の列の格子の索引 */
export function pieceGrid(ps: PieceSet): BoxGrid {
  const bb = new Float64Array(ps.n * 4);
  for (let i = 0; i < ps.n; i++) ps.box(i, bb, i * 4);
  return new BoxGrid(bb, ps.n);
}

/** (x, y) から r までにある形の番号 (近い順、多くて max 個) */
export function piecesNear(ps: PieceSet, grid: BoxGrid, x: number, y: number, r: number, max: number): number[] {
  const found: [number, number][] = [];
  grid.query(x - r, y - r, x + r, y + r, i => { const d = ps.dist(i, x, y); if (d <= r) found.push([d, i]); });
  found.sort((a, b) => a[0] - b[0]);
  return found.slice(0, max).map(a => a[1]);
}
/** (x, y) から r までにある交点のうち、いちばん近いもの。押して調べるだけの形 (文字の枠など) は使わない */
export function nearestIntersection(ps: PieceSet, grid: BoxGrid, x: number, y: number, r: number, max = 48): { x: number; y: number; f: number; d: number } | null {
  const near = piecesNear(ps, grid, x, y, r, max * 2).filter(i => ps.flag(i) === 0).slice(0, max);
  let best: { x: number; y: number; f: number; d: number } | null = null;
  const out: number[] = [];
  for (let a = 0; a < near.length; a++) for (let b = a + 1; b < near.length; b++) {
    out.length = 0;
    pieceIntersections(ps, near[a], near[b], out);
    for (let k = 0; k < out.length; k += 2) {
      const d = Math.hypot(out[k] - x, out[k + 1] - y);
      if (d <= r && (!best || d < best.d)) best = { x: out[k], y: out[k + 1], f: ps.factor(near[a]), d };
    }
  }
  return best;
}

// ---- 【追加 0.1352】図形を押して調べる (dxf-viewer の「線を押すと画層を出す」を広げたもの) ----
function inPoly(x: number, y: number, pts: { x: number; y: number }[]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i], b = pts[j];
    if ((a.y > y) !== (b.y > y) && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
/** (x, y) の近く (r まで) でいちばん近い図形と、その図形の形の番号 (光らせるため)。文字は枠の中を押しても当たる。
 * 同じ近さなら、文字・寸法・ハッチングより線などを先にする */
export function pickEntity(ps: PieceSet, grid: BoxGrid, x: number, y: number, r: number): { e: CadEntity; idx: number[] } | null {
  let best: CadEntity | null = null, bd = Infinity;
  grid.query(x - r, y - r, x + r, y + r, i => {
    const e = ps.ents[i], fl = ps.flag(i);
    let d = fl === PIECE_AREA ? Infinity : ps.dist(i, x, y);
    if (fl === PIECE_AREA && (e instanceof CadText || e instanceof CadMtext)) { const b = textBox(e); if (b && inPoly(x, y, b)) d = 0; }
    if (d > r) return;
    const k = d + (fl !== 0 ? r * 0.25 : 0);   // 押して調べるだけの形は少し遠いとみなす
    if (k < bd) { bd = k; best = e; }
  });
  if (!best) return null;
  const idx: number[] = [];
  for (let i = 0; i < ps.n; i++) if (ps.ents[i] === best && ps.flag(i) !== PIECE_AREA) idx.push(i);
  return { e: best, idx };
}

export const ENTITY_KIND: [new (...a: any[]) => CadEntity, string][] = [
  [CadLine, '線'], [CadPolyline, '折れ線'], [CadCircle, '円'], [CadArc, '円弧'], [CadEllipse, '楕円'], [CadSpline, 'スプライン'],
  [CadSolid, '塗りつぶし (SOLID)'], [CadPoint, '点'], [CadText, '文字'], [CadMtext, '複数行の文字'], [CadDimension, '寸法'],
  [CadHatch, 'ハッチング'], [CadWipeout, '背景で隠す図形 (WIPEOUT)'], [CadXline, '限りの無い線'], [CadInsert, 'ブロックの挿入']
];
export function entityKind(e: CadEntity): string {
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
function lineTypeText(name: string, layer: CadLayer | null): string {
  const n = String(name || '').trim(), u = n.toUpperCase();
  if (!n || u === 'BYLAYER') return '画層の線種 (ByLayer)' + (layer ? ' = ' + (layer.lineTypeName || '実線') : '');
  if (u === 'BYBLOCK') return 'ブロックの線種 (ByBlock)';
  if (u === 'CONTINUOUS') return n + ' (実線)';
  return n;
}
function weightText(w: number, layer: CadLayer | null): string {
  if (w === EntityProperties.LW_BY_LAYER || !isFinite(w)) return '画層の線幅 (ByLayer)' + (layer && layer.lineWeightMm >= 0 ? ' = ' + layer.lineWeightMm.toFixed(2) + ' mm' : '');
  if (w === EntityProperties.LW_BY_BLOCK) return 'ブロックの線幅 (ByBlock)';
  if (w === EntityProperties.LW_DEFAULT || w < 0) return '既定の線幅';
  return w.toFixed(2) + ' mm';
}
const deg = (a: number) => (Math.round(a * 1000) / 1000).toLocaleString('ja-JP', { maximumFractionDigits: 3 }) + '°';
/** 折れ線の長さ (ふくらみの円弧も) と、閉じていれば面積 (ふくらみの弓形も足し引きする)。図面の単位 */
export function polylineMeasure(e: CadPolyline): { len: number; area: number | null } {
  const vs = e.vertices(), n = vs.length, closed = e.closed();
  let len = 0, a2 = 0;
  const last = closed ? n : n - 1;
  for (let i = 0; i < last; i++) {
    const v = vs[i], w = vs[(i + 1) % n];
    const p = v.point || (v as unknown as Point2D), q = w.point || (w as unknown as Point2D);
    const c = Math.hypot(q.x - p.x, q.y - p.y), b = v.bulge || 0;
    a2 += p.x * q.y - q.x * p.y;
    if (Math.abs(b) > 1e-10 && c > 0) {
      const th = 4 * Math.atan(b), r = c / (2 * Math.abs(Math.sin(th / 2)));
      len += Math.abs(th) * r;
      a2 += Math.sign(th) * r * r * (Math.abs(th) - Math.sin(Math.abs(th)));   // 弓形 (×2)
    } else len += c;
  }
  return { len, area: closed && (n >= 3 || (n === 2 && vs.some(v => Math.abs(v.bulge || 0) > 1e-10))) ? Math.abs(a2) / 2 : null };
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
    const m = e.majorAxisEndpoint(), a = Math.hypot(m.x, m.y);
    out.push('長半径 ' + L(a) + ' ・ 短半径 ' + L(a * e.minorRatio()));
  } else if (e instanceof CadText || e instanceof CadMtext) {
    const t = e instanceof CadMtext ? plainMtext(String(e.txt || '')) : String(e.txt || '');
    out.push('文字「' + (t.length > 200 ? t.slice(0, 200) + '…' : t) + '」');
    out.push('文字の高さ ' + L(Math.abs(e.h)));
  } else if (e instanceof CadDimension) {
    const t = String(e.txt || '').replace(/\\P/g, ' ');
    const t7 = (e.dimType || 0) & 7;   // 2・5 は角度の寸法 (測った値はラジアン)
    const v = !isFinite(e.meas) ? '' : t7 === 2 || t7 === 5 ? deg(e.meas * 180 / Math.PI) : L(e.meas);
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
