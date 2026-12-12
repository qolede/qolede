// =================================================================================================
// 【追加 0.1185】ブロックの切り抜き (XCLIP。SPATIAL_FILTER) を読む。挿入 (INSERT) の拡張辞書 → ACAD_FILTER の辞書 → SPATIAL の項目が
// SPATIAL_FILTER を指す。境界は切り抜いたときの図面の座標で、1 つ目の 4×3 の行列 (挿入の逆) でブロックの座標に直して挿入に持たせる
// (CadInsert.clip)。後で挿入を動かしても、ブロックの座標の境界をその時の挿入の置き方で置けば合う。
//   ・境界の点が 2 つなら長方形 (対角の 2 隅)。3 つ以上は多角形。
//   ・DXF: OBJECTS の SPATIAL_FILTER (70 点の数・10/20 点・71 枠を出すか・72/73 前後の面と 40 の距離・40 × 12 が 2 組)。
//     持ち主 (330) をたどる: 切り抜き → SPATIAL の辞書 → ACAD_FILTER の辞書 → 挿入。
//   ・DWG: クラス名 SPATIAL_FILTER。並びは acad-ts (MIT) の DwgObjectReader._readSpatialFilter と同じ。持ち主はハンドル部の先頭。
//   ・【追加 0.2606】切り抜きの反転 (AutoCAD 2015 の「反転」。境界の内を消して外を残す)。SPATIAL_FILTER の拡張辞書の XRECORD に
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
  /** 【追加 0.2606】反転した切り抜きの境界 (fromDxf が返す多角形のうち、これに入るもの)。attach が挿入の clipInv にする */
  inverted: new WeakSet<Point2D[]>(),
  /** DXF の OBJECTS から、挿入のハンドル (大文字) → ブロックの座標の境界 */
  fromDxf(codes: Array<{ code: number; value: string }>): Map<string, Point2D[]> {
    const owner = new Map<string, string>();   // オブジェクト → 持ち主 (102 の中でない最初の 330)
    const filters: Array<{ h: string; pts: Array<[number, number]>; f40: number[] }> = [];
    let type = '', h = '', inGrp = false, own = '';
    let cur: { h: string; pts: Array<[number, number]>; f40: number[] } | null = null, sub = false, px: number | null = null;
    const invPts = new Map<string, Array<[number, number]>>();   // XRECORD のハンドル → 反転の内側の点
    let xrec: Array<[number, number]> | null = null, inSect = false;
    const flush = () => {
      if (h && own) owner.set(h, own);
      if (cur && h) { cur.h = h; filters.push(cur); }
      if (xrec && xrec.length >= 2 && h) invPts.set(h, xrec);
    };
    for (const { code, value } of codes) {
      const v = value.trim();
      if (code === 0) { flush(); type = v.toUpperCase(); h = ''; own = ''; inGrp = false; sub = false; px = null; cur = type === 'SPATIAL_FILTER' ? { h: '', pts: [], f40: [] } : null; xrec = null; inSect = false; continue; }
      if (code === 5 && !h) h = v.toUpperCase();
      else if (code === 102) {
        inGrp = v.startsWith('{');
        if (type === 'XRECORD' && !inGrp && v !== '}') { inSect = v === 'ACAD_INVERTEDCLIP_ROUNDTRIP'; if (inSect) xrec = []; px = null; }
      }
      else if (code === 330 && !inGrp && !own) own = v.toUpperCase();
      if (type === 'XRECORD' && inSect && xrec) {
        if (code === 10) px = parseFloat(v);
        else if (code === 20 && px !== null) { xrec.push([px, parseFloat(v)]); px = null; }
        continue;
      }
      if (!cur) continue;
      if (code === 100) { sub = v === 'AcDbSpatialFilter'; continue; }
      if (!sub) continue;
      if (code === 10) px = parseFloat(v);
      else if (code === 20 && px !== null) { cur.pts.push([px, parseFloat(v)]); px = null; }
      else if (code === 40) cur.f40.push(parseFloat(v));
    }
    flush();
    // 反転の XRECORD → 拡張辞書 → SPATIAL_FILTER
    const invOf = new Map<string, Array<[number, number]>>();
    for (const [xh, pts] of invPts) { const d = owner.get(xh), f = d && owner.get(d); if (f) invOf.set(f, pts); }
    const area = (q: Point2D[]) => {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const p of q) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
      return (x1 - x0) * (y1 - y0);
    };
    const out = new Map<string, Point2D[]>();
    for (const f of filters) {
      const d1 = owner.get(f.h), d2 = d1 && owner.get(d1), ins = d2 && owner.get(d2);
      if (!ins || f.f40.length < 24) continue;
      const m = f.f40.slice(f.f40.length - 24, f.f40.length - 12);
      let poly = xclipPolygon(f.pts, m);
      const ip = invOf.get(f.h);
      if (poly && ip) {
        const inner = xclipPolygon(ip, m);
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
