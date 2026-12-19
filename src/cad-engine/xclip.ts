// =================================================================================================
// 【追加 0.1185】ブロックの切り抜き (XCLIP。SPATIAL_FILTER) を読む。挿入 (INSERT) の拡張辞書 → ACAD_FILTER の辞書 → SPATIAL の項目が
// SPATIAL_FILTER を指す。境界は切り抜いたときの図面の座標で、1 つ目の 4×3 の行列 (挿入の逆) でブロックの座標に直して挿入に持たせる
// (CadInsert.clip)。後で挿入を動かしても、ブロックの座標の境界をその時の挿入の置き方で置けば合う。
//   ・境界の点が 2 つなら長方形 (対角の 2 隅)。3 つ以上は多角形。
//   ・DXF: OBJECTS の SPATIAL_FILTER (70 点の数・10/20 点・71 枠を出すか・72/73 前後の面と 40 の距離・40 × 12 が 2 組)。
//     持ち主 (330) をたどる: 切り抜き → SPATIAL の辞書 → ACAD_FILTER の辞書 → 挿入。【変更 0.10860】読みは rust/kernels の dxf_objects.rs
//   ・DWG: クラス名 SPATIAL_FILTER。並びは acad-ts (MIT) の DwgObjectReader._readSpatialFilter と同じ。持ち主はハンドル部の先頭。
//   ・【追加 0.3436】切り抜きの反転 (AutoCAD 2015 の「反転」。境界の内を消して外を残す)。SPATIAL_FILTER の拡張辞書の XRECORD に
//     102 ACAD_INVERTEDCLIP_ROUNDTRIP の区切りで内側の境界 (2 点なら長方形) が入る。SPATIAL_FILTER の境界は外側の枠と内側を
//     つないだ形のことがあるので、ezdxf (MIT) の ClippingPath.inner_polygon と同じく、2 つのうち外接の四角の小さい方を内側とする。
//     DWG の反転は見送り (XRECORD を読んでいない)。
//   ・見送り: 前後の面での切り抜き (3D)。
//   ・描く側: post-process の transformInsertEntities が展開した図形ごとに境界 (置いた先の座標) を控え (DocumentPostProcessor.clips)、
//     本体が図形を描くときにその多角形で切り抜く。
// =================================================================================================
import { CadInsert, Point2D } from './model';
import type { CadEntity } from './model';

/** 境界の点 (切り抜いたときの図面の座標) と、図面 → ブロックの座標の 4×3 の行列 (行ごと) から、ブロックの座標の多角形を作る */
export function xclipPolygon(pts: Array<[number, number]>, inv: number[]): Point2D[] | null {
  if (pts.length < 2 || inv.length < 12 || !inv.every(Number.isFinite) || !pts.every(p => Number.isFinite(p[0]) && Number.isFinite(p[1]))) return null;
  const ring = pts.length === 2 ? [pts[0], [pts[1][0], pts[0][1]], pts[1], [pts[0][0], pts[1][1]]] as Array<[number, number]> : pts.slice();
  const out = ring.map(([x, y]) => new Point2D(inv[0] * x + inv[1] * y + inv[3], inv[4] * x + inv[5] * y + inv[7]));
  if (out.length > 3 && out[0].x === out[out.length - 1].x && out[0].y === out[out.length - 1].y) out.pop();
  return out.length >= 3 ? out : null;
}

export const XClip = {
  /** 【追加 0.3436】反転した切り抜きの境界 (fromDxf が返す多角形のうち、これに入るもの)。attach が挿入の clipInv にする */
  inverted: new WeakSet<Point2D[]>(),
  /** 【変更 0.10860】DXF の切り抜きの読み (dxf_objects.rs の xclip が持ち主をたどって並べた [挿入, 境界の x, y…, 4×3 の行列, 反転の内側か null]) から、
   *  挿入のハンドル (大文字) → ブロックの座標の境界。0.10859 までは OBJECTS の群コードをここで読んだ (fromDxf) */
  fromRead(list: Array<[string, number[], number[], number[] | null]>): Map<string, Point2D[]> {
    const pairs = (f: number[]) => { const p: Array<[number, number]> = []; for (let i = 0; i + 1 < f.length; i += 2) p.push([f[i], f[i + 1]]); return p; };
    const area = (q: Point2D[]) => {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const p of q) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
      return (x1 - x0) * (y1 - y0);
    };
    const out = new Map<string, Point2D[]>();
    for (const [ins, pts, m, ip] of list) {
      let poly = xclipPolygon(pairs(pts), m);
      if (poly && ip) {
        const inner = xclipPolygon(pairs(ip), m);
        if (inner && area(inner) < area(poly)) poly = inner;
        XClip.inverted.add(poly);
      }
      if (poly) out.set(ins, poly);
    }
    return out;
  },
  /** 図形の列 (と、その中の挿入) に境界を付ける。付けた数を返す */
  attach(lists: Array<CadEntity[] | null | undefined>, clips: Map<string, Point2D[]>): number {
    if (!clips.size) return 0;
    let n = 0;
    for (const list of lists) for (const e of list || []) {
      if (!(e instanceof CadInsert)) continue;
      const c = clips.get(String(e.properties()?.handle || '').toUpperCase());
      if (c) { e.clip = c; if (XClip.inverted.has(c)) e.clipInv = true; n++; }
    }
    return n;
  }
};
