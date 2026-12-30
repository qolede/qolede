// =================================================================================================
// 【追加 0.1076】点群の切り出しと書き出し (作者の依頼「CloudCompare のような機能を」の 6 本目)
//   ・polygonMask: 画面に描いた多角形 (画面の座標) の内側に写る点を選ぶ (今の見る向きで。どの向きからでも切れる)
//   ・lasBytes: 点を LAS 1.2 (点形式 0 か、色があれば 2) に書く。座標は 1 mm 刻み、原点は点群の原点
//   ・pointsCsv: 点を CSV (x, y, z、あれば強度・分類・色・比べた差) に書く
// 点の位置は PointSet と同じ「原点からの差」。画面の部品は読まない。
// 【変更 0.9811】数の所は計算の部品 (rust/kernels の points/view.rs)。使う点は印の並び (0 で外す。null は全部) で渡す。
//   0.9810 までの TypeScript は tests/unit/ref/point-ops-ts.ts (試験 wasm-kernels-9811 が結果を比べる)
// =================================================================================================
import type { PointSet } from './point-read';
import { withPts } from './point-wasm';   // 【追加 0.9811】

const CSV_PART_ROWS = 1e5;   // CSV を 10 万行ずつ文字にする

/* 点 (x, y) が多角形 (x0, y0, x1, y1, …) の内か (偶奇の規則) */
export function insidePolygon(x: number, y: number, poly: ArrayLike<number>): boolean {
  return withPts((q) => q.k.pts_view_inside(x, y, q.f64(poly), poly.length) !== 0);
}

/*
 * 画面の多角形 poly (画面の左上からの画素。x0, y0, x1, y1, …) の内に写る点を 1、外を 0 にする。
 * vp は描いたときの行列 (列優先)、W・H は画面の大きさ、swap は X↔Y。カメラの後ろの点は外
 */
export function polygonMask(pos: Float32Array, n: number, vp: ArrayLike<number>, swap: boolean, W: number, H: number, poly: ArrayLike<number>): Uint8Array {
  return cropKeep(pos, n, vp, swap, W, H, poly, null, true);
}
/* 多角形の内 (inside) か外に写る点だけを残す印。keep (前に残した点) があれば重ねる (keep は変えない) */
export function cropKeep(pos: Float32Array, n: number, vp: ArrayLike<number>, swap: boolean, W: number, H: number, poly: ArrayLike<number>, keep: Uint8Array | null, inside: boolean): Uint8Array {
  return withPts((q) => {
    q.k.pts_view_crop(n, q.hold(pos), q.f64(vp), swap ? 1 : 0, W, H, q.f64(poly), poly.length, q.put(keep), inside ? 1 : 0);
    return q.u8();
  }, pos);
}

/* EPSG の番号 ('EPSG:6677' か WKT の一番外の識別子)。無ければ 0 */
export function epsgOf(cs: string | undefined, wktRoot: (w: string) => string): number {
  if (!cs) return 0;
  const m = /^EPSG:(\d{4,5})$/i.exec(cs.trim());
  if (m) return Number(m[1]);
  const r = wktRoot(cs);
  return r ? Number(r) : 0;
}

/*
 * 点を LAS 1.2 に書く。use の印が 0 でない点だけ (null は全部)。色があれば点形式 2 (RGB)、無ければ 0。
 * 座標は 1 mm 刻み (尺度 0.001)、ずらしは点群の原点。epsg があれば GeoKeyDirectory の VLR に投影座標系の番号を入れる
 */
export function lasBytes(ps: PointSet, use: Uint8Array | null, epsg = 0): Uint8Array<ArrayBuffer> {
  const now = new Date(), doy = Math.floor((Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - Date.UTC(now.getUTCFullYear(), 0, 1)) / 86400000) + 1;
  return withPts((q) => {
    q.k.pts_view_las(ps.n, q.hold(ps.pos), ps.org[0], ps.org[1], ps.org[2], q.hold(ps.col), q.hold(ps.inten), q.hold(ps.cls), q.put(use), epsg, doy, now.getUTCFullYear());
    return q.u8();
  }, ps.pos);
}

/*
 * 点を CSV に (見出しの行つき、改行は CRLF)。diff があれば「差」の列 (比べられない点 (1e37 を超える差) は空)。
 * 数百万行になるので、10 万行ずつの UTF-8 のバイトの並び (Blob にそのまま渡す) で返す
 */
export function pointsCsv(ps: PointSet, use: Uint8Array | null, unit: string, diff?: Float32Array | null): BlobPart[] {
  const head = ['x (' + unit + ')', 'y (' + unit + ')', 'z (' + unit + ')'];
  if (ps.inten) head.push('強度 (0〜1)');
  if (ps.cls) head.push('分類');
  if (ps.col) head.push('R', 'G', 'B');
  if (diff) head.push('差 (' + unit + ')');
  const parts: BlobPart[] = [head.join(',') + '\r\n'];
  withPts((q) => {
    const pos = q.hold(ps.pos), inten = q.hold(ps.inten), cls = q.hold(ps.cls), col = q.hold(ps.col), d = q.put(diff), m = q.put(use);
    for (let from = 0; from < ps.n;) {
      if (q.k.pts_view_csv(ps.n, pos, ps.org[0], ps.org[1], ps.org[2], inten, cls, col, d, m, from, CSV_PART_ROWS)) parts.push(q.u8());
      from = q.k.pts_view_stat(0);
    }
  }, ps.pos);
  return parts;
}
