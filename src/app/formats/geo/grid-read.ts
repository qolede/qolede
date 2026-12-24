// =================================================================================================
// 【追加 0.958】グリッドデータ (数値標高モデルなど、等間隔の格子に高さの値が並ぶもの) の読み取り (GridRead)
//
// 読む形式 (どれも公開の仕様から。見本は試験の中で作る):
//   ・JPGIS (GML) の格子: gml:GridCoverage (基盤地図情報の数値標高モデルの形。範囲 gml:Envelope と升の数 gml:GridEnvelope、
//     値の並び gml:tupleList、並べ方 gml:sequenceRule・始まり gml:startPoint) と gml:RectifiedGridCoverage (gml:origin と
//     gml:offsetVector)。測量成果のグリッドデータ (JPGIS に準拠した XML) もこの形で書かれる。
//     値は「種別,値」の組 (地表面,12.34) でも値だけでもよい。-9999 以下・「データなし」は値なし。
//   ・ESRI の ASCII グリッド (.asc。ncols・nrows・xllcorner・yllcorner・cellsize・NODATA_value の見出しと値)。
//   ・X・Y・Z の文字 (.txt・.csv・.xyz など。1 行に 1 点)。点が等間隔の格子に乗っているときだけ格子にする。
// 座標系: JPGIS は srsName から (経緯度 .bl・平面直角 .pr.N・EPSG 番号)。JPGIS の座標の順は 緯度・経度、X (北)・Y (東)。
// 格子の値は、北の行から南へ、各行は西から東へ (row 0 が北の端) にそろえて持つ。升の位置は Affine (formats/geo/geo-overlay と同じ形。
// u・v は升の縁で数える。x は東、y は北)。値の無い升は NaN。
// 読んだ中身は DOM に触れない (単体試験は Node の上で動かす)。
// 【変更 0.9701】数の読み (ESRI ASCII の値・JPGIS の値の並び・X Y Z の行と、頭が X Y Z の格子かの見分け) と X Y Z の格子づくり・値の範囲は
// rust/kernels の grid.rs (作者の依頼 2026-12-18)。作者の方針「直すときに TS と Rust の両方を触らなくて済むように」で、TS の読み方は残さない
// (数の読みを直すのは grid.rs だけ)。
// 【変更 0.9702】JPGIS の XML の形 (要素・属性を探す所)・ESRI ASCII の見出し・格子の向きのそろえ・形の見分け (sniff) も grid.rs (grid_parse)。
// UTF-8 のファイルは文字にせずバイトのまま渡す (parseUtf8)。ここに残るのは知らせ・属性の文と座標系の名前 (gridCrsOfSrs。geo-map の planeOfSrs と共通)。
// 0.9701 の TypeScript は tests/unit/ref/grid-read-9701-ts.ts に凍結し、wasm-kernels-9702.test.ts が同じ結果かを比べる。
// 0.9692 までの TypeScript は tests/unit/ref/grid-read-ts.ts に凍結し、wasm-kernels-9701.test.ts が同じ結果かを比べる。
// =================================================================================================
import { FormatError } from '../../../common/errors';
import { GRID_CELLS, GRID_TEXT_POINTS } from '../../../common/limits';
import type { Affine } from './geo-overlay';
import { planeOfSrs } from './geo-map';
import { openKernels, withKernels } from '../../../common/kernels';   // 【追加 0.9701】
import type { KernelsExports } from '../../../common/kernels';

export type GridCrs =   // 格子の座標系
  | { kind: 'geo'; label: string }                                 // 経緯度 (度)
  | { kind: 'plane'; zone: number | null; label: string }          // 平面直角 (系が分からなければ null)
  | { kind: 'tokyo'; label: string }                               // 旧日本測地系 (地図に重ねない)
  | { kind: 'unknown'; label: string };                            // 書かれていない (値の大きさで見る)
export interface GridData {   // 読んだ格子
  nx: number; ny: number;           // 列 (東へ)・行 (北から南へ)
  z: Float32Array;                  // nx × ny。row 0 が北。値なしは NaN
  aff: Affine;                      // 升の縁 (u 列, v 行) → (x 東, y 北)
  crs: GridCrs;
  zmin: number; zmax: number;       // 値の範囲 (値が 1 つも無ければ NaN)
  valid: number;                    // 値のある升の数
  format: string;                   // 'JPGIS (GML) の格子' など
  notes: string[];                  // 帯に出す知らせ
  meta: [string, string][];         // 属性の欄に出すもの
}
export type GridKind = 'jpgis' | 'asc' | 'xyz';   // 格子の書き方の区分


// ---- 【追加 0.9701】部品 (rust/kernels の grid.rs) に文字を渡す ----
const CHUNK_CHARS = 4 << 20;   // 1 回に渡す文字の数 (区切りの字の所まで延ばす)
/** s を UTF-8 にして部品の受け皿に置き、バイト数を返す (対になっていないサロゲートは U+FFFD になる。TextDecoder で読んだ文字には無い) */
function placeText(k: KernelsExports, s: string): number {
  const cap = s.length * 3;
  const ptr = k.grid_in(cap) >>> 0;
  return new TextEncoder().encodeInto(s, new Uint8Array(k.memory.buffer, ptr, cap)).written;
}
/** 【追加 0.9702】ファイル全体の文字を UTF-8 にして部品の受け皿に置き、バイト数を返す (CHUNK_CHARS ずつ。足りなければ受け皿を広げる)。
 *  対になっていないサロゲートは U+FFFD になる (正規表現では、どちらも空白でも < でもない 1 字) */
function placeAll(k: KernelsExports, text: string): number {
  const enc = new TextEncoder();
  let cap = text.length + (1 << 16), n = 0;
  k.grid_in(cap);
  for (let p = 0; p < text.length;) {
    let e = Math.min(text.length, p + CHUNK_CHARS);
    const c = text.charCodeAt(e - 1);
    if (e < text.length && c >= 0xD800 && c <= 0xDBFF) e--;   // サロゲートの対の間では切らない
    if (n + (e - p) * 3 > cap) cap = Math.max(n + (e - p) * 3, Math.floor(cap * 1.5));
    const ptr = k.grid_in(cap) >>> 0;   // 広げても前の中身は残る。受け皿を先にもらう (メモリーが増えると前の buffer は使えなくなる)
    n += enc.encodeInto(text.slice(p, e), new Uint8Array(k.memory.buffer, ptr + n, cap - n)).written;
    p = e;
  }
  return n;
}
/** 部品の格子の値を写して返し、値の範囲と数も返す。【修正 0.5561】32 ビットに収まらず無限大になった値 (1e39 など) は値なしにする
 *  (0.5551 までは値と数え、高さの範囲が無限大になって段彩が一色・3D の面が描けなかった) */
function takeGrid(k: KernelsExports, n: number): { z: Float32Array; zmin: number; zmax: number; valid: number } {
  k.grid_stats();
  const z = takeZ(k, n);
  return { z, zmin: k.grid_out(0), zmax: k.grid_out(1), valid: k.grid_out(2) };
}
/** 部品の格子の値を写して返す (値の範囲と数は grid_parse が出す) */
function takeZ(k: KernelsExports, n: number): Float32Array {
  return new Float32Array(k.memory.buffer, k.grid_z_ptr() >>> 0, n).slice();
}
const dec = new TextDecoder();
const strOf = (k: KernelsExports, i: number) => dec.decode(new Uint8Array(k.memory.buffer, k.grid_str_ptr(i) >>> 0, k.grid_str_len(i)));   // 部品の i 番目の文字
function checkSize(nx: number, ny: number) {   // 格子の列・行の数が 1 以上の整数で、升の数が上限以内か確かめる (だめなら失敗にする)
  // 【修正 0.9701】列・行の数は整数だけ (0.9692 までは「2.5」も通り、値の置き場の大きさが整数にならず例外 (RangeError) になるか、升に入らない値が出た)
  if (!(nx >= 1 && ny >= 1) || !Number.isSafeInteger(nx) || !Number.isSafeInteger(ny)) throw new FormatError('格子の大きさ (列・行の数) を読めません');
  if (nx * ny > GRID_CELLS) throw new FormatError('格子が大きすぎます (' + nx.toLocaleString('ja-JP') + ' 列 × ' + ny.toLocaleString('ja-JP') + ' 行。' + GRID_CELLS.toLocaleString('ja-JP') + ' 升まで)');
}
/** srsName から座標系 */
export function gridCrsOfSrs(srs: string): GridCrs {
  const s = (srs || '').normalize('NFKC');
  if (!s.trim()) return { kind: 'unknown', label: '座標系の記述なし' };
  if (/tokyo|旧日本測地系|EPSG\D{0,12}(4301|30161|30162|30163|30164|30165|30166|30167|30168|30169|30170|30171|30172|30173|30174|30175|30176|30177|30178|30179)\b/i.test(s)) return { kind: 'tokyo', label: s };
  const pl = planeOfSrs(s);
  if (pl) {
    if (pl.tokyo) return { kind: 'tokyo', label: s };
    return { kind: 'plane', zone: pl.zone, label: pl.zone ? '平面直角座標系 第 ' + pl.zone + ' 系 (' + s + ')' : s };
  }
  if (/\.bl\b|EPSG\D{0,12}(4612|6668|4326|6667|4019|6697)\b|経緯度|緯度|JGD20(00|11|24)\s*$/i.test(s)) return { kind: 'geo', label: '経緯度 (' + s + ')' };
  return { kind: 'unknown', label: s };
}

// 【追加 0.9702】JPGIS の読み (grid.rs の grid_parse) の誤りの番号 → 知らせ (4 は格子の大きさで checkSize、5 は並べ方)
const JPGIS_ERR: Record<number, string> = {
  1: '格子 (gml:Grid・gml:RectifiedGrid) がありません',
  2: '格子の範囲 (gml:GridEnvelope) がありません',
  3: '格子の範囲 (gml:low・gml:high) を読めません',
  6: 'gml:RectifiedGrid を読めません',
  7: '格子の原点 (gml:origin) がありません',
  8: '格子の原点・升の向き (gml:origin・gml:offsetVector) を読めません',
  9: '格子の範囲の座標 (gml:Envelope) がありません',
  10: '格子の範囲の座標 (gml:lowerCorner・gml:upperCorner) を読めません',
  11: '格子の範囲の座標 (lowerCorner・upperCorner) の大小が合いません',
  12: '値の並び (gml:tupleList) がありません',
  13: '値の並び (gml:tupleList) に値がありません',
};

export const GridRead = {
  /** 中身の頭を見て、グリッドデータの形か。xml・gml は JPGIS の格子、asc は ESRI の見出し、文字は X・Y・Z が格子に並んでいるか。
   *  【変更 0.9702】見分けは部品の grid_xyz_sniff (mode 2 = JPGIS の格子の印、3 = ESRI の見出し) */
  sniff(ext: string, head: string): GridKind | null {
    const e = ext.toLowerCase();
    if (e === 'xml' || e === 'gml') return xyzSniff(head, 2) ? 'jpgis' : null;
    if (e === 'asc' || e === 'grd') return GridRead.looksAsc(head) ? 'asc' : null;
    if (['txt', 'csv', 'tsv', 'tab', 'xyz', 'dat'].includes(e)) return GridRead.looksGridXyz(head) ? 'xyz' : null;
    return null;
  },
  /** 頭の 2048 字に ncols・nrows・xllcorner (xllcenter) の行があるか。【変更 0.9702】部品の grid_xyz_sniff */
  looksAsc(head: string): boolean { return xyzSniff(head, 3); },
  /** X・Y・Z の並びが等間隔の格子に乗っているか (頭の 300 行で、隣の点との差が片方の軸だけ・いつも同じ幅か)。【変更 0.9701】部品の grid_xyz_sniff */
  looksGridXyz(head: string): boolean { return xyzSniff(head, 0); },

  /** 【追加 0.964】頭の点が X・Y の両方の向きに並んでいるか (格子の 2 行目まで見えているか)。片方の向きだけなら、時刻・番号と値の
   *  表 (0,1,3.00 / 10,1,3.01 …) と見分けられないので、段彩から始めない (0.963 のレビュー G-11)。【変更 0.9701】部品の grid_xyz_sniff */
  xyzTwoAxes(head: string): boolean { return xyzSniff(head, 1); },
  /** 文字全体から読む (kind は sniff の結果)。頭の BOM は除く */
  parse(text: string, kind: GridKind): GridData {
    if (kind === 'xyz') {
      const c = new XyzGrid();
      c.push(text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text);
      const g = c.finish();
      if (!g) throw new FormatError(c.why || '点が等間隔の格子に並んでいません');
      return g;
    }
    const k = openKernels();
    return readIn(k, placeAll(k, text), kind, 1);
  },
  /** 【追加 0.9702】UTF-8 のバイト列のまま読む (文字にしない。JPGIS・ESRI ASCII だけ)。TextDecoder ('utf-8') で文字にして parse したのと
   *  同じ結果 (頭の BOM は 2 つまで除く: TextDecoder と parse の分)。正しい UTF-8 でなければ null (呼ぶ側が文字にして parse する) */
  parseUtf8(u8: Uint8Array, kind: GridKind): GridData | null {
    if (kind === 'xyz') return null;
    const k = openKernels();
    const ptr = k.grid_in(u8.length) >>> 0;   // 受け皿を先にもらう
    new Uint8Array(k.memory.buffer, ptr, u8.length).set(u8);
    if (!k.grid_utf8(u8.length)) return null;
    return readIn(k, u8.length, kind, 2);
  },
  /** JPGIS (GML) の格子 (基盤地図情報の数値標高モデルなど)。頭の BOM は除かない */
  parseJpgis(text: string): GridData { const k = openKernels(); return readIn(k, placeAll(k, text), 'jpgis', 0); },
  /** ESRI の ASCII グリッド (.asc。見出し ncols・nrows・xllcorner・cellsize・NODATA_value の後に値が並ぶ)。頭の BOM は除かない */
  parseAsc(text: string): GridData { const k = openKernels(); return readIn(k, placeAll(k, text), 'asc', 0); },
};

// -------------------------------------------------------------------------------------------------
// 【変更 0.9702】JPGIS・ESRI ASCII グリッドの読みは部品 (grid.rs の grid_parse) で、ここは知らせ・属性の文と座標系 (gridCrsOfSrs) だけ。
// JPGIS: 格子 (gml:Grid・gml:RectifiedGrid) の位置から、範囲 (gml:GridEnvelope の low・high)・並べ方 (sequenceRule の order。既定 +x+y。
// 基盤地図情報は +x-y: 北の行から)・始まりの升 (startPoint)・原点と升の向き (gml:origin・gml:offsetVector) か範囲の座標 (gml:Envelope)・
// 値の並び (gml:tupleList) を読み、row 0 を北・col 0 を西にそろえる。座標の順は 緯度・経度、X (北)・Y (東) (どちらも 1 つ目が北)。
// ESRI ASCII: 「名前 値」の見出しの行 (nan・inf も値) の後に値。NODATA_value は省けて -9999 (32 ビットに丸めて比べる)。
// 0.9701 までの TS は tests/unit/ref/grid-read-ts.ts (0.9692。0.9701 も読み方は同じ) に凍結し、wasm-kernels-9702.test.ts が比べる
// -------------------------------------------------------------------------------------------------
function readIn(k: KernelsExports, n: number, kind: GridKind, boms: number): GridData {
  const code = k.grid_parse(n, kind === 'jpgis' ? 0 : 1, boms, GRID_CELLS);
  const o = (i: number) => k.grid_out(i);   // 部品の結果の i 番目の値
  return kind === 'jpgis' ? jpgisOf(k, code, o) : ascOf(k, code, o);
}
// 部品 (grid_parse) の結果の番号 code を JPGIS の格子の GridData にする。code が 0 でなければ、番号に対応する知らせで例外にする
function jpgisOf(k: KernelsExports, code: number, o: (i: number) => number): GridData {
  if (code === 4) checkSize(o(0), o(1));
  if (code === 5) throw new FormatError('値の並べ方 (sequenceRule の order="' + strOf(k, 1) + '") に対応していません');
  if (code) throw new FormatError(JPGIS_ERR[code] || '格子の大きさ (列・行の数) を読めません');
  const nx = o(0), ny = o(1), rectified = o(2) === 1, covers = o(3), startK = o(4), start = [o(5), o(6)];
  const order = strOf(k, 1), srs = strOf(k, 0);
  const notes: string[] = [];
  let crs = gridCrsOfSrs(srs);
  if (crs.kind === 'unknown') {
    const p0 = [o(8), o(9)];
    const inJp = p0[0] >= 20 && p0[0] <= 46 && p0[1] >= 122 && p0[1] <= 154;
    crs = inJp ? { kind: 'geo', label: '経緯度 (値の大きさから推定)' } : { kind: 'plane', zone: null, label: srs ? '座標系 (' + srs + ') の系が分かりません' : '座標系の記述なし' };
    if (!inJp) notes.push('座標は X (北)・Y (東) の順と見なしました (JPGIS の順)');
  }
  if (o(7) === 1) notes.push('値は列ごと (南北の向き) に並んでいます');
  const aff: Affine = { a: o(10), b: o(11), c: o(12), d: o(13), e: o(14), f: o(15) };
  const cnt = o(16), extra = o(17), nCell = nx * ny;
  const filled = startK + cnt;
  if (startK > 0) notes.push('値は ' + (startK + 1).toLocaleString('ja-JP') + ' 升目から始まります (gml:startPoint。前の升は値なし)');
  if (filled < nCell) notes.push('値の数が升の数より ' + (nCell - filled).toLocaleString('ja-JP') + ' 少ないため、残りは値なしにしました');
  if (extra) notes.push('値の数が升の数より ' + extra.toLocaleString('ja-JP') + ' 多いため、余りは使いませんでした');
  if (covers > 1) notes.push('格子が ' + covers + ' 個あります。1 つ目だけを描いています');
  const meta: [string, string][] = [];
  if (o(21) === 1) meta.push(['種類', strOf(k, 2)]);
  if (o(22) === 1) meta.push(['メッシュ番号', strOf(k, 3)]);
  const kinds: [string, number][] = [];
  for (let i = 0, nl = o(23); i < nl; i++) kinds.push([dec.decode(new Uint8Array(k.memory.buffer, k.grid_label_ptr(i) >>> 0, k.grid_label_len(i))), k.grid_label_count(i)]);
  if (kinds.length) meta.push(['値の種別', kinds.sort((a, b) => b[1] - a[1]).map(([a, b]) => a + ' ' + b.toLocaleString('ja-JP')).join('、')]);
  meta.push(['並べ方', order + (startK ? ' (始まり ' + start.join(' ') + ')' : '')]);
  if (srs) meta.push(['srsName', srs]);
  const zmin = o(18), zmax = o(19), valid = o(20);
  return { nx, ny, z: takeZ(k, nCell), aff, crs, zmin, zmax, valid, format: rectified ? 'JPGIS (GML) の格子 (RectifiedGridCoverage)' : 'JPGIS (GML) の格子 (GridCoverage)', notes, meta };
}
function ascOf(k: KernelsExports, code: number, o: (i: number) => number): GridData {   // ESRI ASCII グリッドの読みの答え (code は失敗の番号、o は数の並び) から格子を作る
  if (code === 1) throw new FormatError('ESRI ASCII グリッドの見出し (ncols・nrows・cellsize) を読めません');
  if (code === 2) checkSize(o(0), o(1));
  if (code === 3) throw new FormatError('ESRI ASCII グリッドの左下の座標 (xllcorner・yllcorner) を読めません');
  if (code) throw new FormatError('格子の大きさ (列・行の数) を読めません');
  const nx = o(0), ny = o(1), dx = o(2), dy = o(3), x0 = o(4), y0 = o(5), cnt = o(6);
  const notes: string[] = [];
  if (cnt < nx * ny) notes.push('値の数が升の数より ' + (nx * ny - cnt).toLocaleString('ja-JP') + ' 少ないため、残りは値なしにしました');
  const crs: GridCrs = (x0 >= 122 && x0 <= 154 && y0 >= 20 && y0 <= 46) ? { kind: 'geo', label: '経緯度 (値の大きさから推定)' } : { kind: 'unknown', label: '座標系の記述なし (.prj があればそれを使います)' };
  const meta: [string, string][] = [];
  for (let i = 0, nh = o(10); i < nh; i++) meta.push([strOf(k, i), String(k.grid_head_val(i))]);
  const zmin = o(7), zmax = o(8), valid = o(9);
  return { nx, ny, z: takeZ(k, nx * ny), aff: { a: dx, b: 0, c: x0, d: 0, e: -dy, f: y0 + dy * ny }, crs, zmin, zmax, valid, format: 'ESRI ASCII グリッド', notes, meta };
}

// -------------------------------------------------------------------------------------------------
// X・Y・Z の文字 → 格子。1 行に 1 点 (区切りは空白・カンマ・タブ・セミコロン)。先頭が通し番号の列なら飛ばす
// -------------------------------------------------------------------------------------------------
/** 【追加 0.9701】ファイルの頭 (文字) を部品で見る。mode 0 = looksGridXyz、1 = xyzTwoAxes */
function xyzSniff(head: string, mode: number): boolean {
  return withKernels(k => k.grid_xyz_sniff(placeText(k, head), mode) === 1);
}

// 点の並び (X Y Z の文字) を少しずつ読んで溜め、後で格子にする
// 【変更 0.9701】行を読み (区切りは空白・カンマ・タブ・セミコロン。先頭が通し番号の列なら飛ばす。# の行・読めない行は飛ばす)、点を溜め、
// 格子にするのは部品 (rust/kernels の grid.rs。1 つの XyzGrid に 1 つの部品)。ここは塊を渡し、知らせの文を作るだけ
export class XyzGrid {
  private k: KernelsExports = openKernels();
  why = '';
  private enc = new TextEncoder();
  swap = false;   // X・Y を入れ替える (測量の X 北・Y 東の順のとき)
  constructor() { this.k.grid_xyz_begin(GRID_TEXT_POINTS); }
  get n(): number { return this.k.grid_xyz_count(0); }   // 読んだ点の数
  get lines(): number { return this.k.grid_xyz_count(1); }   // 読んだ行の数
  get skipped(): number { return this.k.grid_xyz_count(2); }   // 読み飛ばした行の数
  /** 文字の塊を足す (途中で切れた行は次の塊とつなぐ) */
  push(chunk: string, last = true) {
    for (let p = 0; p < chunk.length;) {
      let e = Math.min(chunk.length, p + CHUNK_CHARS);
      const c = chunk.charCodeAt(e - 1);
      if (e < chunk.length && c >= 0xD800 && c <= 0xDBFF) e--;   // サロゲートの対の間では切らない
      const cap = (e - p) * 3, ptr = this.k.grid_in(cap) >>> 0;
      const n = this.enc.encodeInto(chunk.slice(p, e), new Uint8Array(this.k.memory.buffer, ptr, cap)).written;
      this.k.grid_xyz_feed(n, 0);
      this.k.grid_xyz_scan(0);
      p = e;
    }
    if (last) this.k.grid_xyz_scan(1);
  }
  /** 【追加 0.9701】バイト (UTF-8) の塊を足す。最初の塊の頭の BOM は除く (TextDecoder と同じ) */
  pushBytes(chunk: Uint8Array, last = true) {
    for (let p = 0; p < chunk.length; p += 8 << 20) {
      const part = chunk.subarray(p, p + (8 << 20));
      const ptr = this.k.grid_in(part.length) >>> 0;   // 受け皿を先にもらう (メモリーが増えると前の buffer は使えなくなる)
      new Uint8Array(this.k.memory.buffer, ptr, part.length).set(part);
      this.k.grid_xyz_feed(part.length, 1);
      this.k.grid_xyz_scan(0);
    }
    if (last) this.k.grid_xyz_scan(1);
  }
  /** 等間隔の格子にする。格子に乗っていなければ null (理由は why) */
  finish(): GridData | null {
    const k = this.k;
    k.grid_xyz_scan(1);
    const n = this.n;
    if (n < 4) { this.why = '点が少なすぎます (' + n + ' 点)'; return null; }
    // 値を小さい順に並べ、隣との差のいちばん多いもの (0 を除く) を升の幅とする (部品の grid_xyz_steps)
    k.grid_xyz_steps(this.swap ? 1 : 0);
    const o = (i: number) => k.grid_out(i);   // 部品の結果の i 番目の値
    const sx = { lo: o(0), hi: o(1), d: o(2) }, sy = { lo: o(3), hi: o(4), d: o(5) };
    if (!(sx.d > 0 && sy.d > 0)) { this.why = '点が一直線に並んでいるため、格子になりません'; return null; }
    const nx = Math.round((sx.hi - sx.lo) / sx.d) + 1, ny = Math.round((sy.hi - sy.lo) / sy.d) + 1;
    if (nx * ny > GRID_CELLS) { this.why = '格子が大きすぎます (' + nx.toLocaleString('ja-JP') + ' 列 × ' + ny.toLocaleString('ja-JP') + ' 行。等間隔に並んでいない点かもしれません)'; return null; }
    if (n < nx * ny * 0.2) { this.why = '格子の升のうち点のあるものが少なすぎます (' + Math.round(n / (nx * ny) * 100) + ' %)。等間隔に並んでいない点かもしれません'; return null; }
    // 点を升に入れる (部品の grid_xyz_fill)。値なしの印 (-9999 と、32 ビットの浮動小数の最小 -3.4×10^38 ほど) は値なし (【追加 0.5561】)
    k.grid_xyz_fill(nx, ny, this.swap ? 1 : 0, sx.lo, sx.d, sy.hi, sy.d);
    const off = o(0), dup = o(1), nod = o(2);
    if (off > n * 0.02) { this.why = '格子の点に乗らない点が ' + Math.round(off / n * 100) + ' % あります。等間隔に並んでいない点かもしれません'; return null; }
    const notes: string[] = [];
    if (off) notes.push('格子の点に乗らない点 ' + off.toLocaleString('ja-JP') + ' 点は使いませんでした');
    if (dup) notes.push('同じ升の点が ' + dup.toLocaleString('ja-JP') + ' 点あり、後の値を使いました');
    if (nod) notes.push('値なしの印 (-9999 など) の点 ' + nod.toLocaleString('ja-JP') + ' 点は値なしにしました');
    if (this.skipped) notes.push('読めない行 ' + this.skipped.toLocaleString('ja-JP') + ' 行は飛ばしました');
    if (this.n >= GRID_TEXT_POINTS) notes.push('点が多いため、先頭の ' + GRID_TEXT_POINTS.toLocaleString('ja-JP') + ' 点だけを読みました');
    const x0 = sx.lo - sx.d / 2, y1 = sy.hi + sy.d / 2;
    const inJp = sx.lo >= 122 && sx.hi <= 154 && sy.lo >= 20 && sy.hi <= 46;
    const crs: GridCrs = inJp ? { kind: 'geo', label: '経緯度 (値の大きさから推定)' } : { kind: 'unknown', label: '座標系の記述なし' };
    const meta: [string, string][] = [['点の数', n.toLocaleString('ja-JP')], ['列 (' + (this.swap ? '2' : '1') + ' 列目を東)', k.grid_xyz_idcol() === 1 ? '先頭の通し番号の列を飛ばしました' : '']];
    const st = takeGrid(k, nx * ny);
    k.grid_z_free();
    return { nx, ny, z: st.z, aff: { a: sx.d, b: 0, c: x0, d: 0, e: -sy.d, f: y1 }, crs, zmin: st.zmin, zmax: st.zmax, valid: st.valid, format: 'X・Y・Z の文字 (格子に並んだ点)', notes, meta: meta.filter(m => m[1]) };
  }
}
