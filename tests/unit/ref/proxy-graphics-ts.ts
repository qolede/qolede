// 【追加 0.9481】0.9480 までの TypeScript の代理図形の読み取りを凍結したもの (wasm-kernels-9481.test.ts が新しい版と比べる)。import の置き場以外そのまま。
// 【追加 0.1086】代理図形 (proxy entity graphics) を図形のモデルに直す。DWG と DXF で共通。
// Civil 3D・Architecture などの独自の図形 (AECC_*・AEC_* など) は、その製品が無いソフトでも描けるように、描いた結果の線・円弧・文字を
// 「代理図形」として図形の共通の欄に持つ (DWG は共通の見出しの「graphic present」の後ろ、DXF は 92 の大きさと 310 の 16 進の行)。
// 0.1065 までは読み飛ばしていて、Civil 3D の図面で線形・測点・ラベルが丸ごと出なかった。
// 決まりは ODA の DWG 仕様書 5.4.1 の 29 章「PROXY ENTITY GRAPHICS」。仕様書に無い所 (全体の頭の 2 つの RL、各項目の大きさは
// 8 バイトの頭を含むこと、型 38 の Unicode の文字 2、真の色の詰め方) は LibreDWG 0.15 の dwg_proxy_graphics (GPL-3.0) と
// acad-ts の ProxyGeometryReader (MIT) と、AutoCAD の書いた見本 (MULTILEADER の代理図形) で確かめた。コードは写していない。
import { CAD_PROXY_GFX_DEPTH, CAD_PROXY_GFX_PRIMS, DWG_POLY_POINTS } from '../../../src/common/limits';
import { CadArc, CadCircle, CadColor, CadHatch, CadLine, CadPolyline, CadText, CadXline, EntityProperties, ParseWarn, Point2D } from '../../../src/cad-engine/common/model';
import { clipProxyEntity } from '../../../src/cad-engine/common/proxy-clip';
import type { CadEntity } from '../../../src/cad-engine/common/model';
import { DwgBitReader } from './dwg-ts/dwg-bits';   // 【変更 0.11001】本体の DwgBitReader は外したので凍結した写しを使う

/** 項目の型 (仕様書 29 章の番号) */
export const ProxyGfxType = {
  EXTENTS: 1, CIRCLE: 2, CIRCLE3PT: 3, ARC: 4, ARC3PT: 5, POLYLINE: 6, POLYGON: 7, MESH: 8, SHELL: 9, TEXT: 10, TEXT2: 11,
  XLINE: 12, RAY: 13, COLOR: 14, LAYER: 16, LINETYPE: 18, MARKER: 19, FILL: 20, TRUECOLOR: 22, LNWEIGHT: 23, LTSCALE: 24,
  THICKNESS: 25, PLOTSTYLE: 26, PUSH_CLIP: 27, POP_CLIP: 28, PUSH_XFORM: 29, PUSH_XFORM2: 30, POP_XFORM: 31, POLYLINE_NORMAL: 32,
  LWPOLYLINE: 33, MATERIAL: 34, MAPPER: 35, UTEXT: 36, UNKNOWN37: 37, UTEXT2: 38,
} as const;

export interface ProxyGfxOptions {
  /** 型 10・11 (コードページの文字) を読む解読器。無ければ windows-1252 */
  decoder?: TextDecoder | null;
  /** 型 33 (LWPOLYLINE のビットの並び) を読むときの DWG の版の下 2 桁 (15 = R2000、24 = R2010 …)。DXF は $ACADVER から */
  ver?: number;
  layers?: string[];
}

/** 3 行 4 列の変換 (行の順。p' = M · [x y z 1]) */
type Mat = number[];
const IDENT: Mat = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
// 3 × 4 の変換の行列 (回転・倍率と移動) を掛け合わせる (a の後に b ではなく、a・b の順の行列の積)
const mul = (a: Mat, b: Mat): Mat => {
  const o: Mat = new Array(12);
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 4; j++) {
      o[i * 4 + j] = a[i * 4] * b[j] + a[i * 4 + 1] * b[4 + j] + a[i * 4 + 2] * b[8 + j] + (j === 3 ? a[i * 4 + 3] : 0);
    }
  }
  return o;
};
const xp = (m: Mat, p: number[]) => [m[0] * p[0] + m[1] * p[1] + m[2] * p[2] + m[3], m[4] * p[0] + m[5] * p[1] + m[6] * p[2] + m[7], m[8] * p[0] + m[9] * p[1] + m[10] * p[2] + m[11]];
const xv = (m: Mat, v: number[]) => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[4] * v[0] + m[5] * v[1] + m[6] * v[2], m[8] * v[0] + m[9] * v[1] + m[10] * v[2]];
const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: number[]) => Math.hypot(a[0], a[1], a[2]);
const unit = (a: number[]) => { const l = len(a); return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : null; };
const fin = (...v: number[]) => v.every(Number.isFinite);
/** 法線に垂直な X 軸 (DXF の任意軸のやり方。法線だけの円の始まりの向き) */
function arbX(n: number[]) {
  const ax = Math.abs(n[0]) < 1 / 64 && Math.abs(n[1]) < 1 / 64 ? cross([0, 1, 0], n) : cross([0, 0, 1], n);
  return unit(ax) || [1, 0, 0];
}

/** 読み手 (リトルエンディアン。足りなければ null を返す) */
class Rd {
  p: number;
  readonly u: Uint8Array;
  readonly dv: DataView;
  readonly end: number;   // 【変更 0.3751】constructor の引数のプロパティをやめた (erasableSyntaxOnly、K6)
  constructor(u: Uint8Array, dv: DataView, start: number, end: number) { this.u = u; this.dv = dv; this.end = end; this.p = start; }
  has(n: number) { return n >= 0 && this.p + n <= this.end; }
  rl() { if (!this.has(4)) throw new RangeError('代理図形が途中で切れている'); const v = this.dv.getInt32(this.p, true); this.p += 4; return v; }
  rd() { if (!this.has(8)) throw new RangeError('代理図形が途中で切れている'); const v = this.dv.getFloat64(this.p, true); this.p += 8; return v; }
  p3() { return [this.rd(), this.rd(), this.rd()]; }
  /** PS: 0 で終わり 4 バイトに詰めた文字 (コードページ) */
  ps(dec: TextDecoder) {
    let n = 0;
    while (this.p + n < this.end && this.u[this.p + n] !== 0) n++;
    const s = dec.decode(this.u.subarray(this.p, this.p + n));
    this.p = Math.min(this.end, this.p + ((n + 1 + 3) & ~3));
    return s;
  }
  /** PUS: 2 バイトずつ、0 0 で終わり 4 バイトに詰めた文字 (UTF-16LE) */
  pus() {
    let n = 0;
    while (this.p + 2 * n + 1 < this.end && (this.u[this.p + 2 * n] || this.u[this.p + 2 * n + 1])) n++;
    const s = new TextDecoder('utf-16le').decode(this.u.subarray(this.p, this.p + 2 * n));
    this.p = Math.min(this.end, this.p + ((2 * n + 2 + 3) & ~3));
    return s;
  }
}

/** 代理図形の頭 (全体の大きさ・項目の数) が正しいか。DXF の 92 の後ろの 310 が別の用途 (図形のデータ) のこともあるので先に見る */
export function looksLikeProxyGraphics(u: Uint8Array | null | undefined): boolean {
  if (!u || u.length < 8) return false;
  const dv = new DataView(u.buffer, u.byteOffset, u.byteLength);
  const total = dv.getInt32(0, true), count = dv.getInt32(4, true);
  return total >= 8 && total <= u.length && count >= 0 && count <= (total - 8) / 8;
}

/**
 * 代理図形を図形にする。base は代理図形を持つ図形の属性 (画層・色・線種・線の太さ)。
 * 描ける項目が 1 つも無ければ null。壊れた項目から後ろは読まない (前までに作った図形は返す)
 */
export function proxyGraphicsEntities(u: Uint8Array, base: EntityProperties, opt: ProxyGfxOptions = {}): CadEntity[] | null {
  if (!looksLikeProxyGraphics(u)) return null;
  const dv = new DataView(u.buffer, u.byteOffset, u.byteLength);
  const total = dv.getInt32(0, true), count = dv.getInt32(4, true);
  const dec = opt.decoder || new TextDecoder('windows-1252');
  const out: CadEntity[] = [];
  const stack: Mat[] = [];
  let m: Mat = IDENT;
  let color: CadColor | null = null, lwMm: number | null = null, ltName: string | null = null, fill = false;
  let layer: string | null = null, ltScale: number | null = null;   // 【追加 0.14321】型 16・24
  const clips: Point2D[][] = [];   // 【追加 0.14321】型 27・28
  const props = () => {
    const p = new EntityProperties(base.handle, layer ?? base.layerName, color || base.color, ltName === null ? base.lineTypeName : ltName, lwMm === null ? base.lineWeightMm : lwMm);
    if (ltScale !== null) p.ltScale = ltScale;
    else if (base.ltScale) p.ltScale = base.ltScale;
    if (base.alpha !== undefined) p.alpha = base.alpha;   // 【追加 0.1182】
    return p;
  };
  const P = (q: number[]) => { const t = xp(m, q); return new Point2D(t[0], t[1]); };
  const add = (e: CadEntity) => { if (out.length < CAD_PROXY_GFX_PRIMS) out.push(e); };
  const push = (e: CadEntity) => {
    const on = clips.filter(c => c.length >= 3);
    if (on.length) for (const x of clipProxyEntity(e, on)) add(x);
    else add(e);
  };
  const poly = (pts: number[][], closed: boolean) => {
    const v = pts.filter(q => fin(q[0], q[1], q[2])).map(q => new CadPolyline.Vertex(P(q), 0));
    if (v.length >= 2) push(new CadPolyline(v, closed, props()));
  };
  const solid = (pts: number[][]) => {
    const loop = pts.filter(q => fin(q[0], q[1], q[2])).map(q => P(q));
    if (loop.length >= 3) push(new CadHatch([loop], CadHatch.HatchType.SOLID, 'SOLID', 0, 1, props()));
  };
  // 円・円弧。c は中心、r は半径、n は法線、s は始まりの向き、sw はふれ角 (ラジアン、法線のまわりに反時計回り)。kind は 0 = 弧だけ・1 = 扇形・2 = 弦で閉じる
  const arc = (c: number[], r: number, n: number[], s: number[] | null, sw: number, kind: number, full: boolean) => {
    const nu = unit(n) || [0, 0, 1];
    let su = s ? unit([s[0] - dot(s, nu) * nu[0], s[1] - dot(s, nu) * nu[1], s[2] - dot(s, nu) * nu[2]]) : null;
    if (!su) su = arbX(nu);
    const vu = cross(nu, su);
    const U = xv(m, [su[0] * r, su[1] * r, su[2] * r]), V = xv(m, [vu[0] * r, vu[1] * r, vu[2] * r]), C = xp(m, c);
    const uxy = Math.hypot(U[0], U[1]), vxy = Math.hypot(V[0], V[1]);
    const tol = 1e-9 * Math.max(1, uxy, vxy);
    // 図面の面の上の円 (平らで、軸が直交し、長さが同じ) なら円・円弧のまま。そうでなければ折れ線で近似する
    const flat = Math.abs(U[2]) <= tol * 1e3 && Math.abs(V[2]) <= tol * 1e3 && Math.abs(U[0] * V[0] + U[1] * V[1]) <= 1e-7 * uxy * vxy && Math.abs(uxy - vxy) <= 1e-7 * Math.max(uxy, vxy);
    const ccw = U[0] * V[1] - U[1] * V[0] >= 0;
    const ptAt = (t: number) => [C[0] + Math.cos(t) * U[0] + Math.sin(t) * V[0], C[1] + Math.cos(t) * U[1] + Math.sin(t) * V[1]];
    if (full) {
      if (fill) {
        const n0 = 72, loop: Point2D[] = [];
        for (let i = 0; i < n0; i++) { const q = ptAt(i / n0 * Math.PI * 2); loop.push(new Point2D(q[0], q[1])); }
        push(new CadHatch([loop], CadHatch.HatchType.SOLID, 'SOLID', 0, 1, props()));
      }
      if (flat) push(new CadCircle(new Point2D(C[0], C[1]), uxy, props()));
      else { const n0 = 72, pts: number[][] = []; for (let i = 0; i <= n0; i++) { const q = ptAt(i / n0 * Math.PI * 2); pts.push([q[0], q[1]]); } pushXY(pts, false); }
      return;
    }
    const seg = Math.max(2, Math.min(256, Math.ceil(Math.abs(sw) / (Math.PI * 2) * 72)));
    const ring: number[][] = [];
    for (let i = 0; i <= seg; i++) ring.push(ptAt(sw * i / seg));
    if (fill && kind !== 0) {
      const loop = (kind === 1 ? [[C[0], C[1]], ...ring] : ring).map(q => new Point2D(q[0], q[1]));
      if (loop.length >= 3) push(new CadHatch([loop], CadHatch.HatchType.SOLID, 'SOLID', 0, 1, props()));
    }
    if (flat) {
      const a0 = Math.atan2(U[1], U[0]) * 180 / Math.PI;
      // 図面の上から見た向き: 変換で裏返っていれば (ccw でない) ふれ角の向きが逆になる
      const sweepDeg = sw * 180 / Math.PI * (ccw ? 1 : -1);
      const sa = sweepDeg >= 0 ? a0 : a0 + sweepDeg, ea = sweepDeg >= 0 ? a0 + sweepDeg : a0;
      push(new CadArc(new Point2D(C[0], C[1]), uxy, sa, ea, props()));
    } else pushXY(ring, false);
    if (kind === 1) pushXY([ring[ring.length - 1], [C[0], C[1]], ring[0]], false);
    else if (kind === 2) pushXY([ring[ring.length - 1], ring[0]], false);
  };
  // 変換の済んだ図面の座標の折れ線
  const pushXY = (pts: number[][], closed: boolean) => {
    const v = pts.filter(q => fin(q[0], q[1])).map(q => new CadPolyline.Vertex(new Point2D(q[0], q[1]), 0));
    if (v.length >= 2) push(new CadPolyline(v, closed, props()));
  };
  // 3 点を通る円・円弧 (図面の面に写してから求める)
  const arc3 = (a: number[], b: number[], c: number[], kind: number, full: boolean) => {
    const A = xp(m, a), B = xp(m, b), Cc = xp(m, c);
    const d = 2 * (A[0] * (B[1] - Cc[1]) + B[0] * (Cc[1] - A[1]) + Cc[0] * (A[1] - B[1]));
    // 【変更 0.8351】ほぼ一直線の 3 点 (A から見た B・C の向きの差が 1e-9 ラジアン以下) は折れ線にする。0.8341 までは d の大きさ (絶対値 1e-12) だけで見分けたので、
    //   座標が 100 ほどのほぼ一直線の 3 点から半径 4e16 の円弧を作った。円弧の範囲は開きが 1e-9° 未満なので円全体 (±4e16) になり、用紙のビューポートで
    //   窓の外のブロックを省けず (3D Gas station.dwg のバルブ、ビューポートごとに 5 万 5 千図形)、canvas にも桁外れの半径を渡していた
    const abx = B[0] - A[0], aby = B[1] - A[1], acx = Cc[0] - A[0], acy = Cc[1] - A[1];
    if (!(Math.abs(d) > 1e-12) || !(Math.abs(abx * acy - aby * acx) > 1e-9 * Math.hypot(abx, aby) * Math.hypot(acx, acy))) { pushXY([A, B, Cc], false); return; }
    const s1 = A[0] * A[0] + A[1] * A[1], s2 = B[0] * B[0] + B[1] * B[1], s3 = Cc[0] * Cc[0] + Cc[1] * Cc[1];
    const ux = (s1 * (B[1] - Cc[1]) + s2 * (Cc[1] - A[1]) + s3 * (A[1] - B[1])) / d;
    const uy = (s1 * (Cc[0] - B[0]) + s2 * (A[0] - Cc[0]) + s3 * (B[0] - A[0])) / d;
    const r = Math.hypot(A[0] - ux, A[1] - uy);
    const saved = m;
    m = IDENT;
    try {
      if (full) { arc([ux, uy, 0], r, [0, 0, 1], null, Math.PI * 2, 0, true); return; }
      const ccw = d > 0;   // A → B → C が反時計回り
      const t0 = Math.atan2(A[1] - uy, A[0] - ux), t2 = Math.atan2(Cc[1] - uy, Cc[0] - ux);
      let sw = ccw ? t2 - t0 : t0 - t2;
      while (sw <= 0) sw += Math.PI * 2;
      arc([ux, uy, 0], r, [0, 0, ccw ? 1 : -1], [A[0] - ux, A[1] - uy, 0], sw, kind, false);
    } finally { m = saved; }
  };
  const text = (pos: number[], n: number[], dir: number[], s: string, h: number, wf: number, obl: number, flags: number, literal: boolean) => {
    if (!s || !(h > 0) || !fin(h, ...pos)) return;
    const du = unit(dir) || [1, 0, 0], nu = unit(n) || [0, 0, 1];
    const up = cross(nu, du);
    const D = xv(m, du), Up = xv(m, [up[0] * h, up[1] * h, up[2] * h]);
    const hh = Math.hypot(Up[0], Up[1]);
    if (!(hh > 0)) return;
    const rot = Math.atan2(D[1], D[0]) * 180 / Math.PI;
    const t = new CadText(P(pos), hh, s, rot, wf > 0 && Number.isFinite(wf) ? wf : 1, '', 0, 0, null, !!(flags & 4), props());
    // 1 = 左右に裏返す (backwards)、2 = 上下に裏返す (upside down)。DXF の TEXT の 71 (2・4) と同じ形で持つ
    const mir = ((flags & 1) ? 2 : 0) | ((flags & 2) ? 4 : 0);
    if (mir) t.mirror = mir;
    const ob = obl * 180 / Math.PI;
    if (Number.isFinite(ob) && Math.abs(ob) > 1e-6 && Math.abs(ob) < 85) t.oblique = ob;
    if (literal) t.literal = true;
    push(t);
  };
  // 型 33: LWPOLYLINE の本体のビットの並び (仕様書 20.4.85 の flag から幅の並びまで)
  const lwpoly = (b: Uint8Array) => {
    const v = opt.ver || 15;
    const r = new DwgBitReader(b, 0, b.length * 8);
    r.preR2000 = v <= 14;
    const f = r.readBS();
    if (f & 4) r.readBD();
    if (f & 8) r.readBD();
    if (f & 2) r.readBD();
    const ex = (f & 1) ? r.read3BD() : null;
    const nP = r.readBL(), nB = (f & 0x10) ? r.readBL() : 0, nV = v >= 24 && (f & 0x400) ? r.readBL() : 0;
    if (!(nP >= 0 && nP <= DWG_POLY_POINTS && nB >= 0 && nB <= DWG_POLY_POINTS && nV >= 0 && nV <= DWG_POLY_POINTS)) throw new RangeError('LWPOLYLINE の件数が大きすぎる');
    if ((f & 0x20)) r.readBL();
    const pts: number[][] = [];
    for (let i = 0; i < nP; i++) pts.push(i === 0 || v <= 14 ? [r.readRD(), r.readRD()] : r.read2DD(pts[i - 1][0], pts[i - 1][1]));
    const bulges: number[] = [];
    for (let i = 0; i < nB; i++) bulges.push(r.readBD());
    const neg = !!ex && ex[2] < 0;   // 押し出しが下向きなら X を裏返す (DwgHelpers.flipOcs と同じ扱い)
    const verts = pts.map((q, i) => new CadPolyline.Vertex(P([neg ? -q[0] : q[0], q[1], 0]), (neg ? -1 : 1) * (bulges[i] || 0) * (detSign() < 0 ? -1 : 1)));
    if (verts.length >= 2) push(new CadPolyline(verts, !!(f & 0x200), props()));
  };
  // 行列の 2 次元の部分の行列式 (負なら裏返し。膨らみの向きを逆にする)
  const detSign = () => m[0] * m[5] - m[1] * m[4];
  // 面の組 (SHELL) の辺。同じ辺は 1 回だけ引く。見えない辺 (辺の性質の「visibility」が 0 でない) は引かない
  const shell = (rd: Rd) => {
    const nv = rd.rl();
    if (!(nv >= 0 && nv <= (rd.end - rd.p) / 24)) throw new RangeError('SHELL の頂点の数がおかしい');
    const vs: number[][] = [];
    for (let i = 0; i < nv; i++) vs.push(rd.p3());
    const nf = rd.rl();
    if (!(nf >= 0 && nf <= (rd.end - rd.p) / 4)) throw new RangeError('SHELL の面の数がおかしい');
    const faces: number[][] = [];
    for (let i = 0; i < nf;) {
      const k = Math.abs(rd.rl()); i++;
      const f: number[] = [];
      for (let j = 0; j < k && i < nf; j++, i++) f.push(rd.rl());
      faces.push(f);
    }
    const edges: [number, number][] = [];
    for (const f of faces) for (let j = 0; j < f.length; j++) edges.push([f[j], f[(j + 1) % f.length]]);
    let vis: number[] | null = null;
    try {
      const ef = rd.rl();
      if (ef & 0xFFFF) {
        const skip = (bit: number) => { if (ef & bit) for (let i = 0; i < edges.length; i++) rd.rl(); };
        skip(1); skip(2); skip(4); skip(0x20);
        if (ef & 0x40) { vis = []; for (let i = 0; i < edges.length; i++) vis.push(rd.rl()); }
      }
    } catch { vis = null; }
    const seen = new Set<string>();
    edges.forEach(([a, b], i) => {
      if (vis && vis[i] !== 0) return;
      if (!(a >= 0 && a < nv && b >= 0 && b < nv) || a === b) return;
      const key = a < b ? a + ',' + b : b + ',' + a;
      if (seen.has(key)) return;
      seen.add(key);
      const pa = P(vs[a]), pb = P(vs[b]);
      if (fin(pa.x, pa.y, pb.x, pb.y)) push(new CadLine(pa, pb, props()));
    });
  };
  // 格子の面 (MESH)。行と列の線を引く
  const mesh = (rd: Rd) => {
    const rows = rd.rl(), cols = rd.rl();
    if (!(rows >= 1 && cols >= 1 && rows * cols <= (rd.end - rd.p) / 24)) throw new RangeError('MESH の大きさがおかしい');
    const g: number[][] = [];
    for (let i = 0; i < rows * cols; i++) g.push(rd.p3());
    for (let i = 0; i < rows; i++) poly(g.slice(i * cols, i * cols + cols), false);
    for (let j = 0; j < cols; j++) { const c: number[][] = []; for (let i = 0; i < rows; i++) c.push(g[i * cols + j]); poly(c, false); }
  };
  let o = 8;
  for (let k = 0; k < count && o + 8 <= total; k++) {
    const size = dv.getInt32(o, true), type = dv.getInt32(o + 4, true);
    if (!(size >= 8 && o + size <= total)) { ParseWarn.skip('代理図形', new Error('項目の大きさがおかしい (' + size + ')')); break; }
    const rd = new Rd(u, dv, o + 8, o + size);
    o += size;
    if (out.length >= CAD_PROXY_GFX_PRIMS) { ParseWarn.skip('代理図形', new Error('図形が ' + CAD_PROXY_GFX_PRIMS.toLocaleString('ja-JP') + ' 個を超えたので、残りは描きませんでした')); break; }
    try {
      switch (type) {
        case ProxyGfxType.CIRCLE: { const c = rd.p3(), r = rd.rd(), n = rd.p3(); if (r > 0 && fin(r, ...c, ...n)) arc(c, r, n, null, Math.PI * 2, 0, true); break; }
        case ProxyGfxType.CIRCLE3PT: arc3(rd.p3(), rd.p3(), rd.p3(), 0, true); break;
        case ProxyGfxType.ARC: {
          const c = rd.p3(), r = rd.rd(), n = rd.p3(), s = rd.p3(), sw = rd.rd(), kind = rd.has(4) ? rd.rl() : 0;
          if (r > 0 && fin(r, sw, ...c, ...n, ...s) && sw !== 0) arc(c, r, n, s, sw, kind, Math.abs(sw) >= Math.PI * 2 - 1e-12);
          break;
        }
        case ProxyGfxType.ARC3PT: { const a = rd.p3(), b = rd.p3(), c = rd.p3(), kind = rd.has(4) ? rd.rl() : 0; arc3(a, b, c, kind, false); break; }
        case ProxyGfxType.POLYLINE: case ProxyGfxType.POLYGON: case ProxyGfxType.POLYLINE_NORMAL: {
          const n = rd.rl();
          if (!(n >= 0 && n <= (rd.end - rd.p) / 24)) throw new RangeError('点の数がおかしい');
          const pts: number[][] = [];
          for (let i = 0; i < n; i++) pts.push(rd.p3());
          if (type === ProxyGfxType.POLYGON && fill) solid(pts);
          else poly(pts, type === ProxyGfxType.POLYGON);
          break;
        }
        case ProxyGfxType.MESH: mesh(rd); break;
        case ProxyGfxType.SHELL: shell(rd); break;
        case ProxyGfxType.TEXT: case ProxyGfxType.UTEXT: {
          const pos = rd.p3(), n = rd.p3(), dir = rd.p3(), h = rd.rd(), wf = rd.rd(), ob = rd.rd();
          text(pos, n, dir, type === ProxyGfxType.TEXT ? rd.ps(dec) : rd.pus(), h, wf, ob, 0, false);
          break;
        }
        case ProxyGfxType.TEXT2: case ProxyGfxType.UTEXT2: {
          const pos = rd.p3(), n = rd.p3(), dir = rd.p3();
          const s = type === ProxyGfxType.TEXT2 ? rd.ps(dec) : rd.pus();
          const declared = rd.rl(), raw = rd.rl(), h = rd.rd(), wf = rd.rd(), ob = rd.rd();
          rd.rd();   // 字間 (tracking)
          let flags = 0;
          for (let i = 0; i < 5; i++) if (rd.rl()) flags |= 1 << i;
          // 長さが書かれていれば (-1 でなければ) その文字数で切る。raw が 0 の文字は %% などを置き換えない
          const t = declared >= 0 && declared < s.length ? s.slice(0, declared) : s;
          text(pos, n, dir, t, h, wf, ob, flags, raw === 0);
          break;
        }
        case ProxyGfxType.XLINE: case ProxyGfxType.RAY: {
          const a = rd.p3(), b = rd.p3();
          const A = xp(m, a), B = xp(m, b), d = [B[0] - A[0], B[1] - A[1]];
          if (fin(...A, ...B) && Math.hypot(d[0], d[1]) > 0) push(new CadXline(new Point2D(A[0], A[1]), new Point2D(d[0], d[1]), type === ProxyGfxType.RAY, props()));
          break;
        }
        case ProxyGfxType.COLOR: {
          const v = rd.rl();
          color = v === 0 ? null : CadColor.byIndex(v >= 1 && v <= 256 ? v : 7);   // 0 = ByBlock は代理図形を持つ図形の色
          break;
        }
        case ProxyGfxType.TRUECOLOR: {
          // AcCmEntityColor の詰め方: 上の 8 ビットが種類 (0xC0 ByLayer・0xC1 ByBlock・0xC2 RGB・0xC3 色番号・0xC5 前景・0xC8 なし)、下の 24 ビットが R G B
          const v = rd.rl() >>> 0, kind = v >>> 24;
          if (kind === 0xC0) color = CadColor.byLayer();
          else if (kind === 0xC1) color = null;
          else if (kind === 0xC2) color = new CadColor(CadColor.RGB, (v >> 16) & 255, (v >> 8) & 255, v & 255);
          else if (kind === 0xC3) { const a = v & 0xFFFF; color = a === 0 ? null : CadColor.byIndex(a >= 1 && a <= 256 ? a : 7); }
          else if (kind === 0xC5) color = CadColor.byIndex(7);
          break;
        }
        case ProxyGfxType.LINETYPE: {
          const v = rd.rl() >>> 0;
          ltName = v === 0x7FFF || v === 0xFFFFFFFF ? '' : null;   // ByLayer。ほかの番号 (線種の表の何番目か) は図形の線種のまま
          break;
        }
        case ProxyGfxType.LNWEIGHT: {
          const v = rd.rl();
          lwMm = v === -1 ? EntityProperties.LW_BY_LAYER : v === -2 ? null : v === -3 ? EntityProperties.LW_DEFAULT : v >= 0 && v <= 211 ? v / 100 : null;
          break;
        }
        case ProxyGfxType.FILL: fill = rd.rl() !== 0; break;
        case ProxyGfxType.PUSH_XFORM: case ProxyGfxType.PUSH_XFORM2: {
          const a: number[] = [];
          for (let i = 0; i < 16; i++) a.push(rd.rd());
          if (stack.length >= CAD_PROXY_GFX_DEPTH) throw new RangeError('変換の入れ子が深すぎる');
          stack.push(m);
          // 4 行 4 列の行の順。下の行 (射影) は使わない
          m = a.every(Number.isFinite) ? mul(m, a.slice(0, 12)) : m;
          break;
        }
        case ProxyGfxType.POP_XFORM: m = stack.pop() || IDENT; break;
        case ProxyGfxType.LWPOLYLINE: {
          const n = rd.rl();
          if (!(n > 0 && rd.has(n))) throw new RangeError('LWPOLYLINE の大きさがおかしい');
          lwpoly(u.slice(rd.p, rd.p + n));
          break;
        }
        // 1 範囲・19 選択の印・25 厚み・26 印刷スタイル・34 材質・35 写像・37 などは描き方に使わない
        // 【追加 0.14321】画層の番号・線種の尺度・切り抜き
        case ProxyGfxType.LAYER: { const v = rd.rl(); if (v >= 0) layer = opt.layers?.[v] ?? null; break; }
        case ProxyGfxType.LTSCALE: { const v = rd.rd(); if (v > 0 && Number.isFinite(v)) ltScale = v; break; }
        case ProxyGfxType.PUSH_CLIP: {
          rd.p3(); rd.p3();
          const n = rd.rl();
          if (!(n >= 0 && n <= (rd.end - rd.p) / 16)) throw new RangeError('点の数がおかしい');
          let pts: number[][] = [];
          for (let i = 0; i < n; i++) pts.push([rd.rd(), rd.rd()]);
          const a: number[] = [];
          for (let i = 0; i < 16; i++) a.push(rd.rd());
          for (let i = 0; i < 16; i++) rd.rd();
          rd.rl(); rd.rl(); rd.rd(); rd.rd();
          const draw = rd.has(4) ? rd.rl() : 0;
          if (pts.length === 2) { const [q0, q1] = pts; pts = [q0, [q1[0], q0[1]], q1, [q0[0], q1[1]]]; }
          const det = a[0] * a[5] - a[1] * a[4];
          if (pts.length < 3 || !(Math.abs(det) > 1e-12) || !a.slice(0, 12).every(Number.isFinite) || !pts.every(q => fin(q[0], q[1]))) pts = [];
          const world = pts.map(q => {
            const x = q[0] - a[3], y = q[1] - a[7];
            return P([(a[5] * x - a[1] * y) / det, (a[0] * y - a[4] * x) / det, 0]);
          });
          if (draw !== 0 && world.length >= 3) push(new CadPolyline(world.map(q => new CadPolyline.Vertex(q, 0)), true, props()));
          clips.push(world);
          break;
        }
        case ProxyGfxType.POP_CLIP: clips.pop(); break;
        default: break;
      }
    } catch (e) {
      ParseWarn.skip('代理図形 (型 ' + type + ')', e);
    }
  }
  return out.length ? out : null;
}

/** DXF の群 (92 の大きさの後ろの 310 の 16 進の行) から代理図形のバイト列を取り出す。無ければ null */
export function proxyBytesFromDxf(codes: { code: number; value: string; bin?: Uint8Array }[]): Uint8Array | null {
  let i = codes.findIndex(c => c.code === 92);
  if (i < 0) return null;
  const n = parseInt(codes[i].value, 10);
  if (!(n >= 8 && n <= 0x7FFFFFFF)) return null;
  // 【追加 0.8311】バイナリ DXF の 310 はバイトのまま持つ (DxfBinCode)。16 進の文字を経ずにつなぐ (結果は下の文字の道と同じ)
  if (codes[i + 1]?.bin) {
    const bins: Uint8Array[] = [];
    let got = 0;
    for (let k = i + 1; k < codes.length && got < n; k++) {
      const b = codes[k].bin;
      if (codes[k].code !== 310 || !b) break;
      bins.push(b); got += b.length;
    }
    if (got < 8) return null;
    const u = new Uint8Array(Math.min(n, got));
    for (let o = 0, k = 0; o < u.length; k++) { const b = bins[k].subarray(0, u.length - o); u.set(b, o); o += b.length; }
    return looksLikeProxyGraphics(u) ? u : null;
  }
  const parts: string[] = [];
  let have = 0;
  for (i++; i < codes.length && have < n * 2; i++) {
    const c = codes[i];
    if (c.code !== 310) { if (parts.length) break; continue; }
    const h = c.value.trim();
    parts.push(h);
    have += h.length;
  }
  if (have < 16) return null;
  const hex = parts.join('').slice(0, n * 2);
  if (!/^[0-9A-Fa-f]*$/.test(hex)) return null;
  const u = new Uint8Array(hex.length >> 1);
  for (let k = 0; k < u.length; k++) u[k] = parseInt(hex.slice(k * 2, k * 2 + 2), 16);
  return looksLikeProxyGraphics(u) ? u : null;
}
