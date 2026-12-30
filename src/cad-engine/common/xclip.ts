// =================================================================================================
// 【追加 0.1185】ブロックの切り抜き (XCLIP。SPATIAL_FILTER) を読む。挿入 (INSERT) の拡張辞書 → ACAD_FILTER の辞書 → SPATIAL の項目が
// SPATIAL_FILTER を指す。境界は切り抜いたときの図面の座標で、1 つ目の 4×3 の行列 (挿入の逆) でブロックの座標に直して挿入に持たせる
// (CadInsert.clip)。後で挿入を動かしても、ブロックの座標の境界をその時の挿入の置き方で置けば合う。
//   ・境界の点が 2 つなら長方形 (対角の 2 隅)。3 つ以上は多角形。
//   ・DXF: OBJECTS の SPATIAL_FILTER (70 点の数・10/20 点・71 枠を出すか・72/73 前後の面と 40 の距離・40 × 12 が 2 組)。
//     持ち主 (330) をたどる: 切り抜き → SPATIAL の辞書 → ACAD_FILTER の辞書 → 挿入。【変更 0.10860】読みは rust/kernels の dxf/objects.rs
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

// 【削除 0.11004】境界の点と行列からブロックの座標の多角形を作る xclipPolygon と、反転の内側選びは rust/kernels の common/geom.rs
// (xclip_polygon・xclip_pick) に移した。DXF は cad/dxf/objects.rs、DWG は cad/dwg/tbl.rs (dwg_tbl の 2006) が多角形まで作って返す。凍結した写しは
// tests/unit/ref/xclip-poly-ts.ts

/* 【追加 0.11004】部品が返した点の並び [x0, y0, x1, y1, …] を点の列に */
export function xclipPoints(f: ArrayLike<number>, at = 0, n = (f.length - at) >> 1): Point2D[] {
  const out: Point2D[] = [];
  for (let i = 0; i < n; i++) out.push(new Point2D(f[at + 2 * i], f[at + 2 * i + 1]));
  return out;
}

export const XClip = {
  /* 【追加 0.3436】反転した切り抜きの境界 (fromRead が返す多角形のうち、これに入るもの)。attach が挿入の clipInv にする */
  inverted: new WeakSet<Point2D[]>(),
  /* 【変更 0.10860】DXF の切り抜きの読み (dxf/objects.rs の xclip が持ち主をたどって並べたもの) から、挿入のハンドル (大文字) → ブロックの座標の境界。
   *  【変更 0.11004】部品が境界の多角形まで作って [挿入, 境界の x, y…, 反転なら 1] を返す。0.11003 までは点と行列からここで作った */
  fromRead(list: Array<[string, number[], number]>): Map<string, Point2D[]> {
    const out = new Map<string, Point2D[]>();
    for (const [ins, f, inv] of list) {
      const poly = xclipPoints(f);
      if (inv) XClip.inverted.add(poly);
      out.set(ins, poly);
    }
    return out;
  },
  /* 図形の列 (と、その中の挿入) に境界を付ける。付けた数を返す */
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
