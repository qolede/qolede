// =================================================================================================
// 【追加 0.1077】点群から格子 (グリッドデータ) を作る (作者の依頼「CloudCompare のような機能を」の 7 本目)
//   ・cloudToGrid: 点を平面の升に分け、升ごとの高さ (平均・最低・最高) の格子にする。北の行から南へ、西から東へ
//     (formats/geo/grid-read の GridData と同じ形。段彩・3D の GridView でそのまま見られる)
//   ・点の無い升は、周りの 8 升のうち値のあるものの平均で埋める (1 升の穴だけ。広い穴は値なしのまま)
//   ・gridAsc: 格子を ESRI ASCII グリッド (.asc) の文字にする
// 点の位置は PointSet と同じ「原点からの差」。画面の部品は読まない。
// 【変更 0.9811】升に分ける・升の高さ・穴埋め・ASCII グリッドの文字は計算の部品 (rust/kernels の points/view.rs の pts_view_grid・pts_view_asc)。
//   0.9810 までの TypeScript は tests/unit/ref/point-ops-ts.ts (試験 wasm-kernels-9811 が結果を比べる)
// =================================================================================================
import { POINT_RASTER_CELLS } from '../../../common/limits';
import type { GridCrs, GridData } from '../geo/grid-read';
import type { PointSet } from './point-read';
import { withPts } from './point-wasm';   // 【追加 0.9811】

export type GridStat = 'mean' | 'min' | 'max';   // 升の高さの取り方 (平均・最小・最大)
export const GRID_STAT_LABEL: Record<GridStat, string> = { mean: '平均', min: '最低 (地表に近い)', max: '最高 (上面)' };

// 【変更 0.1513】EPSG から系の番号を出す zoneOfEpsg は geo/plane-coords のものを使う。0.1512 まではここにも別の zoneOfEpsg があり、
// JGD2011・JGD2000 だけを見て、JGD2024 の複合の座標系 (0.1107 で plane-coords に足した) と旧日本測地系の番号を知らなかった

/*
 * 点群を格子にする。use の印が 0 でない点だけ (null は全部)。swap なら点の x を北・y を東として扱う (測量の X=北・Y=東)。
 * 升が多すぎるときは升を 2 倍ずつ大きくする (使った大きさは aff.a)
 */
export function cloudToGrid(ps: PointSet, cell: number, stat: GridStat, use: Uint8Array | null, swap: boolean, crs: GridCrs, maxCells = POINT_RASTER_CELLS): GridData | null {
  const r = withPts((q) => {
    const cnt = q.k.pts_view_grid(ps.n, q.hold(ps.pos), ps.org[0], ps.org[1], ps.org[2], swap ? 1 : 0, cell, stat === 'min' ? 1 : stat === 'max' ? 2 : 0, q.put(use), maxCells);
    if (!cnt) return null;
    const v = (k: number) => q.k.pts_view_stat(k);   // 格子の集計の k 番目の値
    return { cnt, nx: v(1), ny: v(2), i0: v(3), j1: v(4), cell: v(5), filled: v(6), valid: v(7), lo: v(8), hi: v(9), z: q.f32(1) };
  }, ps.pos);
  if (!r) return null;
  const { cnt, nx, ny, i0, j1, filled, valid, lo, hi, z } = r;
  cell = r.cell;
  const notes = ['点群 ' + cnt.toLocaleString('ja-JP') + ' 点から、' + cell + ' m の升ごとの' + GRID_STAT_LABEL[stat] + 'の高さで作った格子です' + (filled ? ' (点の無い升 ' + filled.toLocaleString('ja-JP') + ' 個は周りの升で埋めました)' : '')];
  return {
    nx, ny, z, aff: { a: cell, b: 0, c: i0 * cell, d: 0, e: -cell, f: (j1 + 1) * cell }, crs,
    zmin: valid ? lo : NaN, zmax: valid ? hi : NaN, valid, format: '点群から作った格子 (' + GRID_STAT_LABEL[stat] + ')', notes,
    meta: [['升の大きさ', cell + ' m'], ['列 × 行', nx + ' × ' + ny], ['もとの点', cnt.toLocaleString('ja-JP') + ' 点'], ['升の高さ', GRID_STAT_LABEL[stat]], ['埋めた升', filled.toLocaleString('ja-JP')]]
  };
}

/* 格子を ESRI ASCII グリッドに (値なしは −9999)。UTF-8 のバイトで返す (Blob にそのまま渡す) */
export function gridAsc(g: GridData): BlobPart[] {
  return [withPts((q) => { q.k.pts_view_asc(q.put(g.z), g.nx, g.ny, g.aff.a, g.aff.c, g.aff.f); return q.u8(); })];
}
