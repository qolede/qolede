// =================================================================================================
// 【追加 0.1077】点群から格子 (グリッドデータ) を作る (作者の依頼「CloudCompare のような機能を」の 7 本目)
//   ・cloudToGrid: 点を平面の升に分け、升ごとの高さ (平均・最低・最高) の格子にする。北の行から南へ、西から東へ
//     (formats/geo/grid-read の GridData と同じ形。段彩・3D の GridView でそのまま見られる)
//   ・点の無い升は、周りの 8 升のうち値のあるものの平均で埋める (1 升の穴だけ。広い穴は値なしのまま)
//   ・gridAsc: 格子を ESRI ASCII グリッド (.asc) の文字にする
// 点の位置は PointSet と同じ「原点からの差」。画面の部品は読まない。
// =================================================================================================
import { POINT_RASTER_CELLS } from '../../../common/limits';
import type { GridCrs, GridData } from '../geo/grid-read';
import type { PointSet } from './point-read';

export type GridStat = 'mean' | 'min' | 'max';
export const GRID_STAT_LABEL: Record<GridStat, string> = { mean: '平均', min: '最低 (地表に近い)', max: '最高 (上面)' };

/** 平面直角座標系の EPSG (JGD2011 6669〜6687、JGD2000 2443〜2461) から系の番号。違えば null */
export function zoneOfEpsg(epsg: number): number | null {
  if (epsg >= 6669 && epsg <= 6687) return epsg - 6668;
  if (epsg >= 2443 && epsg <= 2461) return epsg - 2442;
  return null;
}

/**
 * 点群を格子にする。use(i) の点だけ。swap なら点の x を北・y を東として扱う (測量の X=北・Y=東)。
 * 升が多すぎるときは升を 2 倍ずつ大きくする (使った大きさは aff.a)
 */
export function cloudToGrid(ps: PointSet, cell: number, stat: GridStat, use: ((i: number) => boolean) | null, swap: boolean, crs: GridCrs, maxCells = POINT_RASTER_CELLS): GridData | null {
  const pos = ps.pos, n = ps.n, org = ps.org;
  const ex = swap ? 1 : 0, ny_ = swap ? 0 : 1;   // 東・北の成分
  let e0 = Infinity, n0 = Infinity, e1 = -Infinity, n1 = -Infinity, cnt = 0;
  for (let i = 0; i < n; i++) {
    if (use && !use(i)) continue;
    const e = pos[i * 3 + ex] + org[ex], no = pos[i * 3 + ny_] + org[ny_];
    if (e < e0) e0 = e; if (e > e1) e1 = e; if (no < n0) n0 = no; if (no > n1) n1 = no;
    cnt++;
  }
  if (!cnt) return null;
  let i0 = 0, j1 = 0, nx = 0, nyy = 0;
  for (;;) {
    i0 = Math.floor(e0 / cell); const i1 = Math.floor(e1 / cell);
    const j0 = Math.floor(n0 / cell); j1 = Math.floor(n1 / cell);
    nx = i1 - i0 + 1; nyy = j1 - j0 + 1;
    if (nx * nyy <= maxCells) break;
    cell *= 2;
  }
  const NC = nx * nyy, acc = new Float64Array(NC), num = new Uint32Array(NC);
  if (stat === 'min') acc.fill(Infinity); else if (stat === 'max') acc.fill(-Infinity);
  for (let i = 0; i < n; i++) {
    if (use && !use(i)) continue;
    const e = pos[i * 3 + ex] + org[ex], no = pos[i * 3 + ny_] + org[ny_], z = pos[i * 3 + 2] + org[2];
    const c = (j1 - Math.floor(no / cell)) * nx + (Math.floor(e / cell) - i0);   // 行 0 が北
    num[c]++;
    if (stat === 'mean') acc[c] += z; else if (stat === 'min') { if (z < acc[c]) acc[c] = z; } else if (z > acc[c]) acc[c] = z;
  }
  const z = new Float32Array(NC).fill(NaN);
  for (let c = 0; c < NC; c++) if (num[c]) z[c] = stat === 'mean' ? acc[c] / num[c] : acc[c];
  // 1 升の穴を周りで埋める
  let filled = 0;
  const z2 = z.slice();
  for (let r = 0; r < nyy; r++) for (let q = 0; q < nx; q++) {
    const c = r * nx + q;
    if (num[c]) continue;
    let s = 0, k = 0;
    for (let b = r - 1; b <= r + 1; b++) for (let a = q - 1; a <= q + 1; a++) {
      if (a < 0 || b < 0 || a >= nx || b >= nyy || (a === q && b === r)) continue;
      const v = z[b * nx + a];
      if (v === v) { s += v; k++; }
    }
    if (k >= 5) { z2[c] = s / k; filled++; }   // 周りの大半に値があるときだけ (縁の外へは広げない)
  }
  let lo = Infinity, hi = -Infinity, valid = 0;
  for (let c = 0; c < NC; c++) { const v = z2[c]; if (v === v) { valid++; if (v < lo) lo = v; if (v > hi) hi = v; } }
  const notes = ['点群 ' + cnt.toLocaleString() + ' 点から、' + cell + ' m の升ごとの' + GRID_STAT_LABEL[stat] + 'の高さで作った格子です' + (filled ? ' (点の無い升 ' + filled.toLocaleString() + ' 個は周りの升で埋めました)' : '')];
  return {
    nx, ny: nyy, z: z2, aff: { a: cell, b: 0, c: i0 * cell, d: 0, e: -cell, f: (j1 + 1) * cell }, crs,
    zmin: valid ? lo : NaN, zmax: valid ? hi : NaN, valid, format: '点群から作った格子 (' + GRID_STAT_LABEL[stat] + ')', notes,
    meta: [['升の大きさ', cell + ' m'], ['列 × 行', nx + ' × ' + nyy], ['もとの点', cnt.toLocaleString() + ' 点'], ['升の高さ', GRID_STAT_LABEL[stat]], ['埋めた升', filled.toLocaleString()]]
  };
}

/** 格子を ESRI ASCII グリッドに (値なしは −9999)。行ごとの文字の並びで返す (Blob にそのまま渡す) */
export function gridAsc(g: GridData): string[] {
  const cell = g.aff.a, xll = g.aff.c, yll = g.aff.f - g.ny * cell;
  const f = (v: number) => String(Math.round(v * 1000) / 1000);
  const out = ['ncols ' + g.nx + '\r\nnrows ' + g.ny + '\r\nxllcorner ' + f(xll) + '\r\nyllcorner ' + f(yll) + '\r\ncellsize ' + f(cell) + '\r\nNODATA_value -9999\r\n'];
  for (let r = 0; r < g.ny; r++) {
    const row: string[] = [];
    for (let q = 0; q < g.nx; q++) { const v = g.z[r * g.nx + q]; row.push(v === v ? f(v) : '-9999'); }
    out.push(row.join(' ') + '\r\n');
  }
  return out;
}
