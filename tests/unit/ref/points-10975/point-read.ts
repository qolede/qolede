// 【試験のため 0.10975】0.10974 の src/app/formats/points/point-read.ts の写し (LAS・LAZ の見出しの読みは 0.10975 で rust/kernels の pts_head.rs に移した)。比べるのは tests/unit/wasm-kernels-10975.test.ts
// =================================================================================================
// 【追加 0.503】3D 点群の読み取り (PointRead): LAS・LAZ・XYZ/PTS/CSV/TXT・PLY・PCD (作者の依頼。調査は reports/点群表示の調査_0486.md)
//
// 数百 MB〜GB 級の点群を、ファイルを少しずつ読みながら画面に出せる数 (既定 500 万点) まで間引く。
//   ・LAS は点が固定長なので、ブロックごとに読んで、等間隔 (N 点に 1 点) で取る。
//   ・LAZ は rust/laszip (laz-rs、Apache-2.0) で塊ごとに展開する (【変更 0.10011】0.10010 までは laz-perf で、ファイル全体を WASM のメモリに置くので約 1.5 GB まで)。
//   ・XYZ・PTS・CSV・TXT は行ごとに流し読みする。行の数は大きさから見積もり、見積もりが外れても 500 万点に収める。
//   ・PLY (ASCII・binary)・PCD (ASCII・binary・binary_compressed) は頂点だけを読む。
// 座標は、最初に取った点を原点にして Float32 で持つ (平面直角座標の 6〜7 桁の値をそのまま Float32 にすると崩れるため)。
// 読んだ中身は DOM に触れない (単体試験は Node の上で動かす)。
// =================================================================================================
import { chunkedRead, readerContext, streamBytes } from '../../../../src/common/reader-context'; import { streamText } from '../stream-text-13002-ts';   // 【追加 0.568】
import type { ReaderContext } from '../../../../src/common/reader-context';
import { FormatError, UserError } from '../../../../src/common/errors';   // 【追加 0.563】
import { COPC_HIERARCHY_PAGES, COPC_NODES, E57_IMAGE_BYTES, E57_XML_BYTES, LAS_BLOCK_BYTES, LAS_COLOR_PROBE_POINTS, LAS_EVLR_CS_BYTES, LAS_EVLR_SCAN, LAS_HEAD_BYTES, LAZ_FILE_BYTES, LAZ_TABLE_BYTES, PCD_COMPRESSED_BYTES, PCD_LZF_RATIO, PCD_UNPACKED_BYTES, POINT_CLOUD_POINTS, POINT_REC_BATCH_BYTES } from '../../../../src/common/limits';   // 【変更 0.522】上限は台帳から
import { Laszip } from '../../../../src/common/laszip';   // 【追加 0.10011】LAZ の展開 (rust/laszip = laz-rs)。0.10010 までは laz-perf
import type { LazChunk } from '../../../../src/common/laszip';
import { openKernels, takeResult, withKernels } from '../../../../src/common/kernels';   // 【追加 0.1595】E57 の整数の取り出し・【追加 0.1597】文字の点群・【追加 0.9781】間引き (openKernels)
import type { KernelsExports } from '../../../../src/common/kernels';
import { xmlParserError } from '../../../../src/common/xml-error';   // 【追加 0.1931】parsererror の見分けを 1 つに (36 回目のレビュー RF1)
import { mbText } from '../../../../src/common/size-text';   // 【追加 0.1991】
import { fileExt } from '../../../../src/common/file-ext';   // 【追加 0.2261】拡張子の式を 1 つに (47 回目のレビュー RF1)
import { WsFields } from '../num-text-13002-ts';   // 【追加 0.5431】

export interface PointSet {
  n: number;                        // 取った点の数
  total: number;                    // ファイルにあった点の数 (分かるとき。分からなければ読んだ数)
  pos: Float32Array;                // 3n。原点 org からの差 (東・北・高さ の順にファイルの x, y, z)
  col: Uint8Array | null;           // 3n の RGB
  inten: Float32Array | null;       // n。0〜1 にそろえた強度
  cls: Uint8Array | null;           // n。LAS の分類 (0〜255)
  org: [number, number, number];
  min: [number, number, number];    // 読んだ全部の点の範囲 (間引く前)
  max: [number, number, number];
  format: string;                   // 'LAS 1.2 (点形式 3)' など
  notes: string[];                  // 帯に出す知らせ
  images?: E57Image[];              // 【追加 0.1426】E57 の中の写真 (images2D)。中身は PointRead.e57Image で読む
  cs?: string;                      // 座標系の手がかり (LAS の GeoTIFF の EPSG 番号 'EPSG:6674' や WKT の文字)。地図に重ねるときの系の推定に使う
}
export interface ReadOpts {
  cap?: number;                                       // 取る点の上限 (既定 500 万)
  alive?: () => boolean;                              // false になったら止める
  progress?: (frac: number, info: string) => void;
}
type Fmt = 'las' | 'laz' | 'ply' | 'pcd' | 'ptx' | 'obj' | 'e57' | 'text';
interface Sink { add(x: number, y: number, z: number, r: number, g: number, b: number, i: number, c: number): void }

const POINT_CAP = POINT_CLOUD_POINTS;
// 【変更 0.769】tsv・tab もテキストの点群 (文字の画面が「点群」を出す拡張子とそろえる。0.680 のレビューの区切りテキスト点群)
// 【追加 0.5431】文字の PLY・PCD・OBJ の行の欄を読む入れ物と、PCD の rgb (float の並びのまま) を整数に読み替える入れ物 (行ごとに作らない。
//   使うのは 1 行の中だけで、間に await は無い)
const wsf = new WsFields();
const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
const EXT_FMT: Record<string, Fmt> = { las: 'las', laz: 'laz', ply: 'ply', pcd: 'pcd', ptx: 'ptx', obj: 'obj', e57: 'e57', xyz: 'text', pts: 'text', csv: 'text', txt: 'text', asc: 'text', pts3: 'text', tsv: 'text', tab: 'text' };
// 有限の数か
const fin = (n: number) => typeof n === 'number' && Number.isFinite(n);

// 【変更 0.568】画面に譲るのは文脈の o.yield() で (読みながら進み具合と操作を保つ)。0.567 まではモジュールで 1 つの lastYield だった
type PointCtx = ReaderContext & { cap: number };

// ---- 間引き: 取る点の上限 cap を超えないよう、等間隔 (stride) で取る。想定より多ければ、残りは一様な乱数で入れ替える ----
// 【変更 0.9781】間引きの中身 (点を足す・範囲・乱数の入れ替え・原点を寄せる・強度をそろえる) は rust/kernels の pts.rs (WebAssembly) で行う。
//   点群を 1 つ読むごとに部品を起こし (openKernels)、取った点の並びは部品の中に置いたまま、finish で JS の配列に写して部品を捨てる。
//   JS が値を作る形式 (文字の点群・E57・PTX・OBJ・文字の PLY・PCD) は add で 1 点 8 つの数を溜めて BATCH 点ずつ渡し、
//   決まった長さの記録 (LAS・LAZ・PLY と PCD の 2 進) は records で記録のバイト列のまま渡す (値を読むのも部品)。
//   0.9780 までの TypeScript は tests/unit/ref/point-read-ts.ts (試験 wasm-kernels-9781 が結果を比べる)。
const BATCH = 8192;
class Sampler implements Sink {
  private k: KernelsExports;
  private buf = new Float64Array(BATCH * 8);
  private nb = 0;
  private bufPtr: number;
  private descPtr: number;
  private stride: number;
  constructor(cap: number, expected: number, withCol: boolean, withInten: boolean, withCls: boolean) {
    this.stride = Math.max(1, Math.ceil(expected / cap));
    const alloc = Math.max(16, Math.min(cap, Math.ceil(expected / this.stride) + 1024));
    this.k = openKernels();
    this.k.pts_new(cap, alloc, withCol ? 1 : 0, withInten ? 1 : 0, withCls ? 1 : 0);
    this.bufPtr = this.k.alloc8(BATCH * 64) >>> 0;
    this.descPtr = this.k.alloc8(REC_DESC * 8) >>> 0;
  }
  get step() { return this.stride; }
  /** 取った点の数 */
  get n() { this.flush(); return this.k.pts_state(0); }
  // 点を 1 つ足す (数でない座標と、原点からの差が Float32 に収まらない点は捨てる)。範囲も広げる。溜めて部品に渡す
  add(x: number, y: number, z: number, r: number, g: number, b: number, i: number, c: number) {
    const q = this.nb * 8, f = this.buf;
    f[q] = x; f[q + 1] = y; f[q + 2] = z; f[q + 3] = r; f[q + 4] = g; f[q + 5] = b; f[q + 6] = i; f[q + 7] = c;
    if (++this.nb === BATCH) this.flush();
  }
  private flush() {
    if (!this.nb) return;
    new Float64Array(this.k.memory.buffer, this.bufPtr, this.nb * 8).set(this.buf.subarray(0, this.nb * 8));
    this.k.pts_add(this.bufPtr, this.nb);
    this.nb = 0;
  }
  /**
   * 決まった長さの記録 bytes を部品で読んで足す (desc は recDesc で作り、記録の数・最初の通しの番号・間引きの間隔 k を入れて渡す)。
   * 範囲の外を読めば、0.9780 までの DataView と同じく RangeError
   */
  records(bytes: Uint8Array, desc: Float64Array, nrec: number, i0: number, k: number) {
    this.flush();
    desc[40] = nrec; desc[41] = i0; desc[42] = k;
    const km = this.k;
    new Float64Array(km.memory.buffer, this.descPtr, REC_DESC).set(desc);
    const p = km.alloc8(bytes.length) >>> 0;
    try {
      new Uint8Array(km.memory.buffer, p, bytes.length).set(bytes);
      if (km.pts_records(p, bytes.length, this.descPtr) < 0) throw new RangeError('Offset is outside the bounds of the DataView');
    } finally { km.free8(p, bytes.length); }
  }
  /** 【追加 0.9781】LAS の除外の印 (withheld) を確かめた点の数と、印の付いた点の数 (records で数えたもの) */
  withheld(): [number, number] { return [this.k.pts_state(7), this.k.pts_state(8)]; }
  /**
   * 【追加 0.9781】PCD の LZF を部品の中で展開し (大きさの確かめは lzfCheck)、展開した記録 (nrec 個) を JS へ写さずにそのまま読んで足す
   */
  lzfRecords(src: Uint8Array, outLen: number, desc: Float64Array, nrec: number, k: number) {
    this.flush();
    lzfCheck(src, outLen);
    const km = this.k;
    const p = km.alloc8(src.length) >>> 0;
    try {
      new Uint8Array(km.memory.buffer, p, src.length).set(src);
      if (km.pts_lzf(p, src.length, outLen) !== 0) throw new FormatError('PCD の圧縮が壊れています');
    } finally { km.free8(p, src.length); }
    try {
      desc[40] = nrec; desc[41] = 0; desc[42] = k;
      new Float64Array(km.memory.buffer, this.descPtr, REC_DESC).set(desc);
      if (km.pts_records(0, 0, this.descPtr) < 0) throw new RangeError('Offset is outside the bounds of the DataView');
    } finally { km.result_clear(); }
  }
  // 【追加 0.760】LAS 系のヘッダーの範囲 (間引く前の全体) を採る。ただし、有限で min <= max で、読んだ点の範囲を含むときだけ。
  // 範囲を 0 のまま書き出す道具の LAS では、0.755 までは原点・範囲が 0 になり、視点が (0, 0, 0)・半径 1e-6 で、数万 m 先の点が
  // 画面に出なかった (理由も出ない)。外れていれば読んだ点の範囲を使う。
  useHeaderRange(dv: DataView) {
    this.flush();
    const km = this.k;
    const min = [km.pts_state(1), km.pts_state(2), km.pts_state(3)], max = [km.pts_state(4), km.pts_state(5), km.pts_state(6)];
    const hmax = [dv.getFloat64(179, true), dv.getFloat64(195, true), dv.getFloat64(211, true)];
    const hmin = [dv.getFloat64(187, true), dv.getFloat64(203, true), dv.getFloat64(219, true)];
    for (let k = 0; k < 3; k++) {
      if (!(fin(hmin[k]) && fin(hmax[k]) && hmin[k] <= hmax[k])) return;
      if (fin(min[k]) && fin(max[k])) {
        const tol = 1e-6 * Math.max(1, Math.abs(hmin[k]), Math.abs(hmax[k])) + 1e-3;
        if (hmin[k] > min[k] + tol || hmax[k] < max[k] - tol) return;
      }
    }
    km.pts_set_range(hmin[0], hmin[1], hmin[2], hmax[0], hmax[1], hmax[2]);
  }
  // 色が 16 ビット (最大が 255 を超える) なら 8 ビットにする。強度は 0〜1 にそろえる。原点は範囲の中心へ寄せる (数の所は部品の pts_finish)
  // 【変更 0.782】色の欄があれば、全点が黒 (0, 0, 0) でも色として持つ。【変更 0.769】全点が同じ強度でも強度の欄は残す (0.5)、
  // 分類が 0 と 1 だけでも残す (0.701 のレビュー)
  finish(total: number, format: string, notes: string[]): PointSet | null {
    this.flush();
    const km = this.k;
    if (!km.pts_finish()) return null;
    const n = km.pts_state(0);
    const mem = km.memory.buffer;
    const at = (kind: number) => km.pts_ptr(kind) >>> 0;
    const pos = new Float32Array(mem, at(0), n * 3).slice();
    const col = at(1) ? new Uint8Array(mem, at(1), n * 3).slice() : null;
    const inten = at(2) ? new Float32Array(mem, at(2), n).slice() : null;
    const cls = at(3) ? new Uint8Array(mem, at(3), n).slice() : null;
    const org: [number, number, number] = [km.pts_state(9), km.pts_state(10), km.pts_state(11)];
    const min: [number, number, number] = [km.pts_state(1), km.pts_state(2), km.pts_state(3)];
    const max: [number, number, number] = [km.pts_state(4), km.pts_state(5), km.pts_state(6)];
    return { n, total: Math.max(total, n), pos, col, inten, cls, org, min, max, format, notes };
  }
}
// 【追加 0.9781】記録の読み方の並び (rust/kernels/src/pts.rs の pts_records の desc。43 個の f64)
const REC_DESC = 43;
// 欄の型の番号 (pts.rs と同じ)
const T: Record<string, number> = { i8: 1, u8: 2, i16: 3, u16: 4, i32: 5, u32: 6, f32: 7, f64: 8 };
type RecField = [type: number, base: number, stride: number] | null;
/**
 * 【追加 0.9781】記録の読み方を作る。fields は x y z 赤 緑 青 強度 分類 の順の [型の番号・先頭の位置・記録ごとの間隔] (無い欄は null)
 */
function recDesc(little: boolean, fields: RecField[], o: { affine?: number[]; color?: number; chan?: number[]; shift?: number; clsMask?: number; whAt?: number; whBit?: number } = {}): Float64Array {
  const d = new Float64Array(REC_DESC);
  d[0] = little ? 1 : 0;
  fields.forEach((f, q) => { if (f) { d[1 + 3 * q] = f[0]; d[2 + 3 * q] = f[1]; d[3 + 3 * q] = f[2]; } });
  if (o.affine) { d[25] = 1; d.set(o.affine, 26); }
  d[32] = o.color ?? 0;
  if (o.chan) d.set(o.chan, 33);
  d[36] = o.shift ?? 0;
  d[37] = o.clsMask ?? 255;
  d[38] = o.whAt ?? -1;
  d[39] = o.whBit ?? 0;
  return d;
}
// ---- LAS / LAZ ----
// 座標系の手がかり: GeoKey (投影座標系の番号 3072) の EPSG 番号、なければ WKT の文字
function lasCs(buf: ArrayBuffer, vlrs: { user: string; id: number; at: number; len: number }[]): string {
  const dv = new DataView(buf);
  let wkt = '';
  for (const v of vlrs) {
    if (v.at + v.len > buf.byteLength) continue;
    if (v.user === 'LASF_Projection' && v.id === 34735 && v.len >= 8) {
      const n = dv.getUint16(v.at + 6, true);
      for (let i = 0; i < n && 8 + i * 8 + 8 <= v.len; i++) {
        const o = v.at + 8 + i * 8;
        if (dv.getUint16(o, true) === 3072 && dv.getUint16(o + 2, true) === 0) { const val = dv.getUint16(o + 6, true); if (val > 0 && val < 32767) return 'EPSG:' + val; }
      }
    }
    // 【修正 0.769】座標系の WKT は 2112 (OGC の座標系) だけ。2111 は座標の変換 (数式) の WKT なので使わない。0.766 までは先に来た方を採り、
    // 変換の記録が前にあると後ろの座標系を使わず、系を自動で選べなかった (0.680 のレビューの LAS 座標系レコード順)
    if (v.user === 'LASF_Projection' && v.id === 2112 && !wkt) wkt = ascii(dv, v.at, Math.min(v.len, 4000));
  }
  return wkt;
}
// 【追加 0.769】LAS 1.4 の EVLR (点の後ろ) にある座標系 (GeoKey・WKT)。60 バイトの見出しだけを File.slice で読み、関係のない記録は
// 中身を読まずに飛ばす。0.766 までは見ず、座標系が EVLR にある LAS 1.4 で系を自動で選べなかった (0.680 のレビューの LAS 座標系 EVLR)
async function lasEvlrCs(file: File, head: ArrayBuffer): Promise<string> {
  if (head.byteLength < 375) return '';
  const dv = new DataView(head);
  if (dv.getUint8(24) !== 1 || dv.getUint8(25) < 4) return '';
  let at = Number(dv.getBigUint64(235, true));
  const n = Math.min(dv.getUint32(243, true), LAS_EVLR_SCAN);
  for (let i = 0; i < n && at > 0 && at + 60 <= file.size; i++) {
    const hd = new DataView(await file.slice(at, at + 60).arrayBuffer());
    const user = ascii(hd, 2, 16), id = hd.getUint16(18, true);
    const lenBig = hd.getBigUint64(20, true);
    if (lenBig > BigInt(file.size - at - 60)) break;
    const len = Number(lenBig);
    if (user === 'LASF_Projection' && (id === 2112 || id === 34735) && len <= LAS_EVLR_CS_BYTES) {
      const cs = lasCs(await file.slice(at + 60, at + 60 + len).arrayBuffer(), [{ user, id, at: 0, len }]);
      if (cs) return cs;
    }
    at += 60 + len;
  }
  return '';
}
interface LasHeader {
  ver: string; hdrSize: number; dataOff: number; nVlr: number; pdrf: number; recLen: number; count: number;
  sc: [number, number, number]; off: [number, number, number]; laszip: boolean; sys: string; vlrs: { user: string; id: number; at: number; len: number }[];
  /** 【追加 0.1712】除外の印 (withheld) を見るか (LAS 1.1 から。1.0 は分類が 1 バイトまるごと) と、読んだ点・除いた点の数 (写した見出しと分け合う) */
  wh: { on: boolean; seen: number; n: number };
}
const POINT_RGB_AT: Record<number, number> = { 2: 20, 3: 28, 5: 28, 7: 30, 8: 30, 10: 30 };
const POINT_LEN: Record<number, number> = { 0: 20, 1: 28, 2: 26, 3: 34, 4: 57, 5: 63, 6: 30, 7: 36, 8: 38, 9: 59, 10: 67 };
const ascii = (dv: DataView, at: number, len: number) => {
  let s = '';
  for (let i = 0; i < len; i++) { const c = dv.getUint8(at + i); if (!c) break; s += String.fromCharCode(c); }
  return s;
};
// LAS の見出し (版・点の形式・数・倍率と原点・VLR) を読む
function lasHeader(buf: ArrayBuffer, fileSize: number): LasHeader {
  const dv = new DataView(buf);
  if (buf.byteLength < 227 || ascii(dv, 0, 4) !== 'LASF') throw new FormatError('LAS ファイルではありません (先頭が LASF ではない)');
  const major = dv.getUint8(24), minor = dv.getUint8(25);
  const hdrSize = dv.getUint16(94, true), dataOff = dv.getUint32(96, true), nVlr = dv.getUint32(100, true);
  let pdrf = dv.getUint8(104) & 0x3f;
  const recLen = dv.getUint16(105, true);
  let count = dv.getUint32(107, true);
  if (major === 1 && minor >= 4 && hdrSize >= 375 && buf.byteLength >= 375) {
    const big = dv.getBigUint64(247, true);
    if (count === 0 || big > BigInt(count)) count = Number(big);
  }
  const sc: [number, number, number] = [dv.getFloat64(131, true), dv.getFloat64(139, true), dv.getFloat64(147, true)];
  const off: [number, number, number] = [dv.getFloat64(155, true), dv.getFloat64(163, true), dv.getFloat64(171, true)];
  const vlrs: LasHeader['vlrs'] = [];
  let at = hdrSize, laszip = false;
  for (let i = 0; i < nVlr && at + 54 <= buf.byteLength; i++) {
    const user = ascii(dv, at + 2, 16), id = dv.getUint16(at + 18, true), len = dv.getUint16(at + 20, true);
    vlrs.push({ user, id, at: at + 54, len });
    if (user === 'laszip encoded' && id === 22204) laszip = true;
    at += 54 + len;
  }
  if (!(POINT_LEN[pdrf] !== undefined) || recLen < POINT_LEN[pdrf]) throw new UserError('対応していない LAS の点形式です (形式 ' + pdrf + '、1 点 ' + recLen + ' バイト)');
  // 【修正 0.769】LAS 1.4 の拡張 VLR (EVLR) は点の後ろにあるので、点として読む範囲は最初の EVLR の手前まで。0.766 までは点数 0 の
  // LAS 1.4 で、ファイルの終わりまでの EVLR のバイトを点として読んだ (0.701 のレビューの LAS ゼロ点 EVLR 誤読)
  let dataEnd = fileSize;
  if (major === 1 && minor >= 4 && hdrSize >= 375 && buf.byteLength >= 375) {
    const ev = Number(dv.getBigUint64(235, true));
    if (dv.getUint32(243, true) > 0 && ev >= dataOff && ev < dataEnd) dataEnd = ev;
  }
  if (!laszip) { const avail = Math.floor(Math.max(0, dataEnd - dataOff) / recLen); if (count === 0 || count > avail) count = avail; }
  return { ver: major + '.' + minor, hdrSize, dataOff, nVlr, pdrf, recLen, count, sc, off, laszip, sys: ascii(dv, 26, 32), vlrs, wh: { on: major > 1 || minor >= 1, seen: 0, n: 0 } };
}
// 【追加 0.1191】LAS 1.5 (ASPRS 2025-08。見出し 393 バイト) の知らせ。見出しの 375 バイト目から GPS 時刻の最大・最小 (double)、391 バイト目に
// 時刻の基準 Time Offset (uint16)。Global Encoding (6 バイト目) の bit 0 が Adjusted Standard GPS Time (GPS 時刻 - 10^9 秒)、bit 6 が
// Offset GPS Time (GPS 時刻 - 10^6 × Time Offset 秒)。1.5 では点形式 0〜5 は無効、座標系は WKT (bit 4) だけ。
// 計測の日時 (GPS 時刻の範囲) を UTC で出す。GPS 時刻は UTC より閏秒の分 (2017 年から 18 秒。0.1281 から時期ごと) 進んでいるので引く
const GPS_EPOCH_MS = Date.UTC(1980, 0, 6);
// 【変更 0.1281】閏秒は計測の時期で違う (2017 年から 18 秒、2015-07 から 17 秒、2012-07 から 16 秒…)。0.1280 までは 18 秒で引いたので、
// 2016 年までの計測の時刻が 1〜5 秒ずれた (16 回目のコード全体レビューの R5)。[その時刻からの GPS − UTC (秒), GPS 時刻で数えた始まり (ミリ秒)]
const GPS_LEAPS: ReadonlyArray<readonly [number, number]> = [
  [18, Date.UTC(2017, 0, 1, 0, 0, 18)], [17, Date.UTC(2015, 6, 1, 0, 0, 17)], [16, Date.UTC(2012, 6, 1, 0, 0, 16)],
  [15, Date.UTC(2009, 0, 1, 0, 0, 15)], [14, Date.UTC(2006, 0, 1, 0, 0, 14)], [13, Date.UTC(1999, 0, 1, 0, 0, 13)],
  // 【追加 0.1301】1999 年より前も (0.1282 までは 1998 年以前をすべて 12 秒とし、1997 年 7 月より前の時刻が 1〜12 秒ずれた)。IERS の閏秒の表
  [12, Date.UTC(1997, 6, 1, 0, 0, 12)], [11, Date.UTC(1996, 0, 1, 0, 0, 11)], [10, Date.UTC(1994, 6, 1, 0, 0, 10)],
  [9, Date.UTC(1993, 6, 1, 0, 0, 9)], [8, Date.UTC(1992, 6, 1, 0, 0, 8)], [7, Date.UTC(1991, 0, 1, 0, 0, 7)],
  [6, Date.UTC(1990, 0, 1, 0, 0, 6)], [5, Date.UTC(1988, 0, 1, 0, 0, 5)], [4, Date.UTC(1985, 6, 1, 0, 0, 4)],
  [3, Date.UTC(1983, 6, 1, 0, 0, 3)], [2, Date.UTC(1982, 6, 1, 0, 0, 2)], [1, Date.UTC(1981, 6, 1, 0, 0, 1)],
];
/** GPS 時刻 (1980-01-06 からのミリ秒を UTC の暦に当てたもの) から UTC へ引く閏秒 */
export function gpsLeapSeconds(gpsMs: number): number {
  for (const [s, from] of GPS_LEAPS) if (gpsMs >= from) return s;
  return 0;   // 1980-01-06 (GPS 時刻の始まり) から 1981 年 6 月までは UTC と同じ
}
// LAS 1.5 の見出しにある注意 (時刻の種類など) を文にする
export function lasNotes(head: ArrayBuffer): string[] {
  const out: string[] = [];
  if (head.byteLength < 227) return out;
  const dv = new DataView(head);
  const major = dv.getUint8(24), minor = dv.getUint8(25), hdrSize = dv.getUint16(94, true), pdrf = dv.getUint8(104) & 0x3f;
  if (major !== 1 || minor < 5) return out;
  const ge = dv.getUint16(6, true);
  if (pdrf < 6) out.push('LAS 1.5 では点形式 ' + pdrf + ' は無効です (1.5 は点形式 6〜10)。読めるので表示しています');
  if (!(ge & 0x10)) out.push('LAS 1.5 では座標系を WKT で書く決まりですが、見出しの WKT の印 (Global Encoding の bit 4) がありません');
  if (hdrSize < 393 || head.byteLength < 393) return out;
  const tMax = dv.getFloat64(375, true), tMin = dv.getFloat64(383, true), off = dv.getUint16(391, true);
  if (!(ge & 1) || !Number.isFinite(tMin) || !Number.isFinite(tMax) || tMax < tMin || (tMin === 0 && tMax === 0)) return out;   // 週の秒 (bit 0 が無い) は日付にできない
  const base = (ge & 0x40) ? off * 1e6 : 1e9;
  const at = (t: number) => { const g = GPS_EPOCH_MS + (t + base) * 1000; return new Date(g - gpsLeapSeconds(g) * 1000); };
  const a = at(tMin), b = at(tMax);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime()) || a.getUTCFullYear() < 1980 || b.getUTCFullYear() > 2200) return out;
  const fmt = (d: Date) => d.toISOString().slice(0, 19).replace('T', ' ');
  out.push('計測の日時 (GPS 時刻の範囲、UTC): ' + fmt(a) + ' 〜 ' + fmt(b) + ((ge & 0x40) ? ' (時刻の基準 Time Offset ' + off + ')' : ''));
  return out;
}
// 色が 16 ビット (最大が 255 を超える) の点群は、読みながら 8 ビットへ縮める。
// 最大値は先に分からないので、まず先頭の 2 万点で、0〜255 の枠か 0〜65535 の枠かを見分ける
function colScaleOf(buf: ArrayBuffer, h: LasHeader): number {
  const rgb = POINT_RGB_AT[h.pdrf];
  if (rgb === undefined) return 1;
  const dv = new DataView(buf);
  const n = Math.min(Math.floor(buf.byteLength / h.recLen), LAS_COLOR_PROBE_POINTS);
  let m = 0;
  for (let i = 0; i < n; i++) {
    const o = i * h.recLen + rgb;
    m = Math.max(m, dv.getUint16(o, true), dv.getUint16(o + 2, true), dv.getUint16(o + 4, true));
  }
  return m > 255 ? 8 : 0;   // 右へ寄せるビット数
}
// 16 ビットの色を 8 ビットにする (0.9780 までの ColShift。今は部品の pts_records が記録を読むときに行う。shift は colScaleOf の値)。
// 【変更 0.689】先頭の見本で 8 ビットとみた後に 255 を超える値が来たら、16 ビットとして 8 ビットへ縮める。
// 0.680 までは 8 ビットの枠へそのまま入れて下の 8 ビットに丸まり、32768 が 0 になった (0.653 のレビューの X15。LAS の決まりでは色は 16 ビット)
// 【追加 0.689】見出しと VLR を、点のデータの先頭まで読む (上限 LAS_HEAD_BYTES)。0.680 までは先頭の約 64 KB だけを読み、
// それより後ろの VLR にある座標系を見落とした (0.653 のレビューの X16)
async function lasHeadOf(file: File): Promise<{ head: ArrayBuffer; h: LasHeader }> {
  let head = await file.slice(0, Math.min(file.size, 64 * 1024 + 375)).arrayBuffer();
  let h = lasHeader(head, file.size);
  if (h.dataOff > head.byteLength && h.dataOff <= Math.min(file.size, LAS_HEAD_BYTES)) {
    head = await file.slice(0, h.dataOff).arrayBuffer();
    h = lasHeader(head, file.size);
  }
  return { head, h };
}
// 【追加 0.1712】除外の印 (withheld) の付いた点は出さない。ASPRS の LAS 1.1〜1.4 の決まりで「処理に含めない (削除と同じ)」点。
// 印の場所は laspy (BSD-2) の point/dims.py と同じ: 点形式 0〜5 は分類のバイト (15) の bit 7、6〜10 は分類の印のバイト (15) の bit 2。
// 0.1711 までは出していて、計測の誤りとして除いた点 (空の鳥・水面の反射など) も描いていた
export function lasWithheld(dv: DataView, o: number, pdrf: number): boolean {
  return pdrf < 6 ? (dv.getUint8(o + 15) & 0x80) !== 0 : (dv.getUint8(o + 15) & 0x04) !== 0;
}
/** 【追加 0.1712】除いた点の知らせ (読んだ点のうちの数。間引いて読んだときは見積もり) */
export function lasWithheldNote(h: LasHeader, total: number): string[] {
  if (!h.wh.n) return [];
  const est = h.wh.seen > 0 && h.wh.seen < total ? Math.round(h.wh.n / h.wh.seen * total) : h.wh.n;
  return ['除外の印 (withheld) の付いた点' + (h.wh.seen < total ? ' 約 ' : ' ') + est.toLocaleString('ja-JP') + ' 点は、LAS の決まり (処理に含めない点) に従って出していません'];
}
/** 【追加 0.1712】読んだ点がすべて除外の印付きだったときは、点が無いのでなく理由を出す */
function allWithheld(h: LasHeader) {
  if (h.wh.n) throw new FormatError('点がすべて除外の印 (withheld。処理に含めない点) 付きでした (読んだ ' + h.wh.seen.toLocaleString('ja-JP') + ' 点)');
}
/**
 * 【変更 0.9781】LAS の点の記録の読み方 (rust/kernels の pts_records に渡す)。0.9780 までの lasPointRaw と同じ:
 * 除外の印を見て (印のある点は足さない)、x y z は整数 × 倍率 + 足す数、分類は点形式 0〜5 は 15 バイト目の下 5 ビット・6〜10 は 16 バイト目、
 * 色は点形式の決まった位置の 16 ビット × 3 (色の無い点形式は 0)、強度は 12 バイト目の 16 ビット
 */
function lasDesc(h: LasHeader, shift: number): Float64Array {
  const L = h.recLen, rgb = POINT_RGB_AT[h.pdrf];
  const c: RecField[] = rgb === undefined ? [null, null, null] : [[T.u16, rgb, L], [T.u16, rgb + 2, L], [T.u16, rgb + 4, L]];
  return recDesc(true, [[T.i32, 0, L], [T.i32, 4, L], [T.i32, 8, L], ...c, [T.u16, 12, L], h.pdrf < 6 ? [T.u8, 15, L] : [T.u8, 16, L]], {
    affine: [h.sc[0], h.off[0], h.sc[1], h.off[1], h.sc[2], h.off[2]], color: 2, shift,
    clsMask: h.pdrf < 6 ? 0x1f : 255, whAt: h.wh.on ? 15 : -1, whBit: h.pdrf < 6 ? 0x80 : 0x04,
  });
}
/** 【追加 0.9781】LAS の記録 u8 (nrec 個) を 4 MB ずつ部品に渡して足し、除外の印の数を h に写す。i0 は最初の通しの番号、k は間引きの間隔 */
function lasRecords(sp: Sampler, u8: Uint8Array, nrec: number, desc: Float64Array, h: LasHeader, i0: number, k: number) {
  const L = h.recLen, per = Math.max(1, Math.floor(POINT_REC_BATCH_BYTES / L));
  for (let a = 0; a < nrec; a += per) {
    const m = Math.min(per, nrec - a);
    sp.records(u8.subarray(a * L, (a + m) * L), desc, m, i0 + a, k);
  }
  [h.wh.seen, h.wh.n] = sp.withheld();
}

// LAS を読む (LAZ で圧縮されていれば readLaz に回す)。点が多ければ間引く
async function readLas(file: File, o: PointCtx): Promise<PointSet | null> {
  const { head, h } = await lasHeadOf(file);   // 【変更 0.689】X16
  // 【追加 0.2261】拡張子は .las でも点が LAZ (laszip) で圧縮されているもの (laszip の VLR がある) は LAZ として読む。
  //   0.2241 までは圧縮されたバイトを点の記録として読み、でたらめな点を描いた
  if (h.laszip) return readLaz(file, o);
  if (!h.count) throw new FormatError('点がありません');
  const first = await file.slice(h.dataOff, h.dataOff + Math.min(file.size - h.dataOff, h.recLen * LAS_COLOR_PROBE_POINTS)).arrayBuffer();
  const shift = colScaleOf(first, h);
  const sp = new Sampler(o.cap, h.count, POINT_RGB_AT[h.pdrf] !== undefined, true, true);
  const desc = lasDesc(h, shift);
  const notes: string[] = lasNotes(head);   // 【変更 0.1191】LAS 1.5
  // 等間隔で取る点だけを読む (N 点に 1 点。どれを読むかも部品が決める)
  const whole = await chunkedRead(file, o, h.dataOff, h.recLen, h.count, (dv, i, m) => lasRecords(sp, new Uint8Array(dv.buffer, dv.byteOffset, dv.byteLength), m, desc, h, i, sp.step));
  if (!whole) return null;
  // 範囲はヘッダーの値 (間引く前の全体) を使う
  {
    const dv = new DataView(head);
    sp.useHeaderRange(dv);
  }
  const ps = sp.finish(h.count, 'LAS ' + h.ver + ' (点形式 ' + h.pdrf + ')', notes.concat(lasWithheldNote(h, h.count)));   // 【変更 0.1712】
  if (!ps) allWithheld(h);
  if (ps) ps.cs = lasCs(head, h.vlrs) || await lasEvlrCs(file, head);   // 【変更 0.769】EVLR も
  return ps;
}

/**
 * 【追加 0.2241】一覧の縮小画像: LAS の点を、全体は読まずにファイルの blocks か所から少しずつ (合わせて cap 点ほど) 拾う
 * (readLas は全体を流し読みするので、数 GB の LAS では一覧が待たされる)。点が無ければ null
 */
export async function sampleLas(file: File, cap: number, blocks: number): Promise<PointSet | null> {
  const { head, h } = await lasHeadOf(file);
  if (!h.count || h.laszip) return null;   // 【変更 0.2261】中身が LAZ (圧縮) のものは拾えない (呼んだ側は絵の印にする)
  const whole = h.count <= cap;
  const per = whole ? h.count : Math.max(1, Math.ceil(cap / blocks));
  const nb = whole ? 1 : blocks;
  const first = await file.slice(h.dataOff, h.dataOff + Math.min(file.size - h.dataOff, h.recLen * LAS_COLOR_PROBE_POINTS)).arrayBuffer();
  const sp = new Sampler(per * nb, per * nb, POINT_RGB_AT[h.pdrf] !== undefined, false, false);
  const desc = lasDesc(h, colScaleOf(first, h));
  for (let b = 0; b < nb; b++) {
    const start = nb === 1 ? 0 : Math.floor(b * (h.count - per) / (nb - 1));
    const n = Math.min(per, h.count - start);
    const at = h.dataOff + start * h.recLen;
    const buf = await file.slice(at, Math.min(file.size, at + n * h.recLen)).arrayBuffer();
    lasRecords(sp, new Uint8Array(buf), Math.floor(buf.byteLength / h.recLen), desc, h, 0, 1);
  }
  sp.useHeaderRange(new DataView(head));
  return sp.finish(h.count, 'LAS ' + h.ver + ' (点形式 ' + h.pdrf + ')', []);
}

// ---- LAZ ----
// 【変更 0.10011】展開は rust/laszip (laz 0.14 = laz-rs、Apache-2.0) の部品 (src/common/laszip.ts)。0.10010 までは laz-perf 0.0.7 (C++ を
//   Emscripten で WASM にしたもの、tests/unit/ref/point-read-ts.ts に凍結した読み方)。変わった所:
//   ・波形 (ウェーブフォーム) の欄を持つ点形式 4・5・9・10 も広げる (laz-perf はメモリーの外を読んで止まるので断っていた)。
//   ・塊の表 (chunk table) があれば、塊を 1 つずつファイルから切り出して広げる (ファイル全体を部品のメモリーに置かない。
//     0.10010 までは約 1.5 GB までだった)。塊の表の無い LAZ だけは、前と同じくファイル全体を置いて頭から広げる (LAZ_FILE_BYTES まで)。
/** 【追加 0.10011】見出しの VLR の並びから laszip の VLR (user "laszip encoded"・id 22204) の中身を取り出す */
function laszipVlr(head: ArrayBuffer, h: LasHeader): Uint8Array {
  const v = h.vlrs.find(x => x.user === 'laszip encoded' && x.id === 22204);
  if (!v || v.at + v.len > head.byteLength) throw new FormatError('LAZ の圧縮の情報 (laszip の VLR) が見つかりません');
  return new Uint8Array(head, v.at, v.len);
}
// 【追加 0.515】点のレコードを一度に置くバイト列の上限。点数もレコード長もファイルの値なので、積を確かめてから確保する。
// 上限 500 万点でも、1 点 200 バイトまでは収まる (レコード長そのものは追加の項目があるので絞らない)
const LAS_BLOCK_MAX_BYTES = LAS_BLOCK_BYTES;
function lasBlockBytes(n: number, recLen: number): number {
  const bytes = n * recLen;
  if (bytes > LAS_BLOCK_MAX_BYTES) throw new UserError('点のレコードが大きすぎます (' + n.toLocaleString('ja-JP') + ' 点 × ' + recLen.toLocaleString('ja-JP') + ' バイト)');
  return bytes;
}
// ---- COPC (八分木の LAZ): 階層 (どの節にどれだけ点があるか) を読み、浅い節から上限まで取り出す ----
// 節ごとに圧縮した塊なので、ファイル全体を WASM のメモリに置かずに済む (1.5 GB を超える COPC も読める)。
interface CopcNode { d: number; x: number; y: number; z: number; off: number; size: number; n: number }
// COPC (節ごとに圧縮した LAZ) を、節の頁をたどって読む。同じ頁・節は 1 度だけ
async function readCopc(file: File, h: LasHeader, head: ArrayBuffer, info: { at: number; len: number }, o: PointCtx): Promise<PointSet | null> {
  const dv = new DataView(head);
  const rootOff = Number(dv.getBigUint64(info.at + 40, true)), rootSize = Number(dv.getBigUint64(info.at + 48, true));
  const nodes: CopcNode[] = [];
  const pages: [number, number][] = [[rootOff, rootSize]];
  // 【追加 0.825】同じ頁・同じ節は 1 回だけ (自分を指す頁や、同じ節を何度も並べた細工で、節が際限なく溜まり点の数も膨らんだ)。
  // 節の数にも上限 (COPC_NODES) を置く
  const seenPage = new Set<string>([rootOff + ':' + rootSize]), seenNode = new Set<number>();
  for (let q = 0; q < pages.length; q++) {
    if (!o.alive()) return null;
    if (pages.length > COPC_HIERARCHY_PAGES) throw new UserError('COPC の階層が大きすぎます');
    const [off, size] = pages[q];
    const b = new DataView(await file.slice(off, off + size).arrayBuffer());
    for (let i = 0; i + 32 <= b.byteLength; i += 32) {
      const n = b.getInt32(i + 28, true), at = Number(b.getBigUint64(i + 16, true)), sz = b.getInt32(i + 24, true);
      if (n < 0) { const k = at + ':' + sz; if (!seenPage.has(k)) { seenPage.add(k); pages.push([at, sz]); } }   // 子の頁
      else if (n > 0 && !seenNode.has(at)) {
        if (nodes.length >= COPC_NODES) throw new UserError('COPC の節が多すぎます');
        seenNode.add(at);
        nodes.push({ d: b.getInt32(i, true), x: b.getInt32(i + 4, true), y: b.getInt32(i + 8, true), z: b.getInt32(i + 12, true), off: at, size: sz, n });
      }
    }
  }
  if (!nodes.length) throw new FormatError('COPC に点の入った節がありません');
  // 浅い節から、上限を超えない範囲で取る (同じ深さの中は並びのまま)
  nodes.sort((a, b) => a.d - b.d);
  const pick: CopcNode[] = [];
  let sum = 0, maxD = 0, total = 0;
  for (const nd of nodes) total += nd.n;
  for (const nd of nodes) { if (sum + nd.n > o.cap) continue; pick.push(nd); sum += nd.n; if (nd.d > maxD) maxD = nd.d; }
  if (!pick.length) throw new UserError('上限 ' + o.cap.toLocaleString('ja-JP') + ' 点では最初の節も入りません');
  const lz = await Laszip.open(laszipVlr(head, h));
  // 【変更 0.10011】記録の長さは laszip の VLR の項目の大きさの和 (laz-perf も同じ値を使っていた。見出しの値と違えば壊れている)
  if (lz.recLen !== h.recLen) throw new FormatError('LAZ の圧縮の情報と点のレコード長が合いません');
  const sp = new Sampler(o.cap, sum, POINT_RGB_AT[h.pdrf] !== undefined, true, true);
  let desc: Float64Array | null = null;
  let done = 0;
  for (let q = 0; q < pick.length; q++) {
    if (!o.alive()) return null;
    const nd = pick[q];
    lasBlockBytes(nd.n, h.recLen);
    const recs = lz.chunk(new Uint8Array(await file.slice(nd.off, nd.off + nd.size).arrayBuffer()), nd.n);
    desc ??= lasDesc(h, colScaleOf(recs.buffer, h));   // 色の枠 (8 ビットか 16 ビットか) は先頭の節で見分ける
    lasRecords(sp, recs, nd.n, desc, h, 0, 1);
    done += nd.n;
    o.progress(done / sum, done.toLocaleString('ja-JP') + ' / ' + sum.toLocaleString('ja-JP') + ' 点 (深さ ' + nd.d + ')');
    await o.yield();
  }
  sp.useHeaderRange(dv);
  const notes = sum < total ? ['COPC の浅い階層 (深さ 0〜' + maxD + ') だけを読みました (全体 ' + total.toLocaleString('ja-JP') + ' 点のうち ' + sum.toLocaleString('ja-JP') + ' 点)'] : [];
  const ps = sp.finish(total, 'COPC (点形式 ' + h.pdrf + ')', notes.concat(lasWithheldNote(h, sum)));   // 【変更 0.1712】
  if (!ps) allWithheld(h);
  if (ps) ps.cs = lasCs(head, h.vlrs) || await lasEvlrCs(file, head);   // 【変更 0.769】EVLR も
  return ps;
}
const LAZ_MAX_BYTES = LAZ_FILE_BYTES;
/** 【追加 0.900】展開の部品の中で止まった (WebAssembly.RuntimeError: panic・メモリーの外) ときは、形式の誤り (壊れたファイル) に替える。
 *  Error でない値もそう扱う。Error はそのまま通す (0.877 のレビュー R3)。【変更 0.10011】部品は laz-rs (Rust) になった */
export function lazFail(e: unknown): unknown {
  const wasmTrap = typeof WebAssembly !== 'undefined' && typeof WebAssembly.RuntimeError === 'function' && e instanceof WebAssembly.RuntimeError;
  return e instanceof Error && !wasmTrap ? e : new FormatError('LAZ の圧縮データが壊れているか、途中で切れています');
}
/** 【追加 0.10011】塊の表の位置 (点の記録の始まりの 8 バイト。書き手が書き戻せなかったときはファイルの最後の 8 バイト。LASzip と laz-rs の決まり)。無ければ -1 */
async function lazTableAt(file: File, dataOff: number): Promise<number> {
  const at = async (a: number) => (a >= 0 && a + 8 <= file.size ? Number(new DataView(await file.slice(a, a + 8).arrayBuffer()).getBigInt64(0, true)) : -1);
  let t = await at(dataOff);
  if (t <= dataOff) t = await at(file.size - 8);
  return t > dataOff && t < file.size ? t : -1;
}
/** 【追加 0.10011】塊の表を読み、塊ごとの [始まり, バイト数, 点の数] にする。表が読めない・つじつまが合わなければ null */
async function lazChunks(file: File, lz: Laszip, h: LasHeader, tableAt: number): Promise<{ at: number; bytes: number; points: number }[] | null> {
  if (lz.compressor === 1 || tableAt < 0) return null;   // 点ごと (塊なし) の古い LAZ・表の無い LAZ
  let t: LazChunk[];
  try { t = lz.table(new Uint8Array(await file.slice(tableAt, Math.min(file.size, tableAt + LAZ_TABLE_BYTES)).arrayBuffer())); }
  catch (e) { if (e instanceof FormatError) return null; throw e; }
  const out: { at: number; bytes: number; points: number }[] = [];
  let at = h.dataOff + 8, left = h.count;
  for (const c of t) {
    if (left <= 0) break;
    if (at + c.bytes > tableAt || !(c.points > 0)) return null;
    out.push({ at, bytes: c.bytes, points: Math.min(c.points, left) });
    at += c.bytes; left -= c.points;
  }
  return out.length ? out : null;
}
// LAZ を読む (COPC なら readCopc)。塊の表があれば塊ごとに、無ければファイル全体を置いて頭から広げる
async function readLaz(file: File, o: PointCtx): Promise<PointSet | null> {
  const { head, h } = await lasHeadOf(file);   // 【変更 0.689】X16
  if (!h.laszip) throw new FormatError('LAZ の圧縮の情報 (laszip の VLR) が見つかりません');
  const copc = h.vlrs.find(v => v.user === 'copc' && v.id === 1 && v.len >= 56);
  try {
    if (copc) return await readCopc(file, h, head, copc, o);
    if (!h.count) throw new FormatError('点がありません');
    const lz = await Laszip.open(laszipVlr(head, h));
    if (lz.recLen !== h.recLen) throw new FormatError('LAZ の圧縮の情報と点のレコード長が合いません');
    const count = h.count, recLen = h.recLen;
    const chunks = await lazChunks(file, lz, h, await lazTableAt(file, h.dataOff));
    // 次の n 点を広げる関数 (塊の表があれば塊ごと、無ければ頭から順に)
    let next: () => Promise<{ recs: Uint8Array; n: number } | null>;
    if (chunks) {
      let ci = 0;
      next = async () => {
        if (ci >= chunks.length) return null;
        const c = chunks[ci++];
        lasBlockBytes(c.points, recLen);
        return { recs: lz.chunk(new Uint8Array(await file.slice(c.at, c.at + c.bytes).arrayBuffer()), c.points), n: c.points };
      };
    } else {
      if (file.size > LAZ_MAX_BYTES) throw new UserError('LAZ が大きすぎます (' + mbText(file.size) + '。塊の表の無い LAZ を展開できるのは約 1,500 MB まで)。LAS に直してください');
      const whole = lz.wholeFile(file.size);
      for (let a = 0; a < file.size; a += 16 * 1024 * 1024) {
        if (!o.alive()) return null;
        whole.write(a, new Uint8Array(await file.slice(a, Math.min(file.size, a + 16 * 1024 * 1024)).arrayBuffer()));
        o.progress(0.1 * Math.min(1, (a + 16 * 1024 * 1024) / file.size), 'LAZ を読んでいます');
      }
      whole.start(h.dataOff);
      const per = Math.max(1, Math.floor(POINT_REC_BATCH_BYTES / recLen));
      let left = count;
      next = async () => {
        if (left <= 0) return null;
        const n = Math.min(per, left);
        left -= n;
        return { recs: lz.next(n), n };
      };
    }
    // 色の枠 (8 ビットか 16 ビットか) は、先頭の 2 万点で見分ける。見分けに広げた記録は、そのまま点にも使う
    const probe = Math.min(count, LAS_COLOR_PROBE_POINTS);
    const held: { recs: Uint8Array; n: number }[] = [];
    let got = 0;
    while (got < probe) {
      const b = await next();
      if (!b) break;
      held.push(b); got += b.n;
    }
    const sample = new Uint8Array(lasBlockBytes(Math.min(probe, got), recLen));
    for (let i = 0, at = 0; i < held.length && at < sample.length; i++) { const r = held[i].recs.subarray(0, sample.length - at); sample.set(r, at); at += r.length; }
    const shift = colScaleOf(sample.buffer, h);
    const sp = new Sampler(o.cap, count, POINT_RGB_AT[h.pdrf] !== undefined, true, true);
    const desc = lasDesc(h, shift);
    const k = sp.step;
    let i0 = 0;
    const feed = (b: { recs: Uint8Array; n: number }) => { lasRecords(sp, b.recs, b.n, desc, h, i0, k); i0 += b.n; };
    for (const b of held) feed(b);
    held.length = 0;
    for (;;) {
      if (!o.alive()) return null;
      const b = await next();
      if (!b) break;
      feed(b);
      o.progress(0.1 + 0.9 * Math.min(1, i0 / count), Math.min(i0, count).toLocaleString('ja-JP') + ' / ' + count.toLocaleString('ja-JP') + ' 点');
      await o.yield();
    }
    const dv = new DataView(head);
    sp.useHeaderRange(dv);
    const ps = sp.finish(count, 'LAZ ' + h.ver + ' (点形式 ' + h.pdrf + ')', lasNotes(head).concat(lasWithheldNote(h, count)));   // 【変更 0.1191】LAS 1.5【変更 0.1712】
    if (!ps) allWithheld(h);
    if (ps) ps.cs = lasCs(head, h.vlrs) || await lasEvlrCs(file, head);   // 【変更 0.769】EVLR も
    return ps;
  } catch (e) { throw lazFail(e); }   // 【修正 0.900】R3
}

// ---- 文字の点群 (XYZ・PTS・CSV・TXT) ----
const HEAD_NAMES: Record<string, string> = {
  x: 'x', y: 'y', z: 'z', easting: 'x', northing: 'y', east: 'x', north: 'y', lon: 'x', lat: 'y', longitude: 'x', latitude: 'y',
  r: 'r', g: 'g', b: 'b', red: 'r', green: 'g', blue: 'b',
  i: 'i', intensity: 'i', i_value: 'i', reflectance: 'i', class: 'c', classification: 'c'
};
/** 【追加 0.769】1 行を区切りの文字で分ける。二重引用符で囲んだ欄の中の区切りは分けず、"" は " にする */
export function splitQuoted(l: string, d: string): string[] {
  const out: string[] = [];
  let cur = '', q = false;
  for (let i = 0; i < l.length; i++) {
    const c = l[i];
    if (q) {
      if (c === '"') { if (l[i + 1] === '"') { cur += '"'; i++; } else q = false; }
      else cur += c;
    } else if (c === '"' && cur.trim() === '') { q = true; cur = ''; }
    else if (c === d) { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out;
}
function detectDelim(line: string): string | RegExp {
  if (line.includes('\t')) return '\t';
  if (line.includes(',')) return ',';
  if (line.includes(';')) return ';';
  return /\s+/;
}
// 空でない数の字か
const isNum = (s: string) => s !== '' && Number.isFinite(Number(s));
// 【変更 0.1597】文字の点群の 1 行の欄の位置 (textFields) と欄の数 (fieldNum) は rust/kernels の text_points に移した
// (0.1596 までの TypeScript は tests/unit/ref/text-fields-ts.ts)
async function readText(file: File, name: string, o: PointCtx): Promise<PointSet | null> {
  const ext = fileExt(name);
  const sizeHead = await file.slice(0, 1 << 16).arrayBuffer();
  const dec0 = new TextDecoder('utf-8').decode(sizeHead);
  // 【修正 0.760】CR だけで改行した文字 (古い測量機・ロガーの出力) は、CR を改行として読む。0.759 までは全体が 1 行とみなされ、
  // .xyz は 1 点だけ描いて何も知らせず、見出しのある CSV は「x y z の数の列が見つかりません」になった
  const crOnly = dec0.includes('\r') && !dec0.includes('\n');
  const lines0 = dec0.split(/\r\n|\n|\r/).slice(0, 200).filter(l => l.trim() !== '');
  if (!lines0.length) throw new FormatError('中身がありません');
  // 1 行の長さの平均から、行の数を見積もる
  const avgLen = Math.max(8, lines0.slice(1, 150).reduce((a, l) => a + l.length + 1, 0) / Math.max(1, lines0.slice(1, 150).length));
  const est = Math.ceil(file.size / avgLen);
  const delim = detectDelim(lines0.find(l => isNum(l.trim().split(/[\s,;\t]+/)[0] ?? '') && l.trim().split(/[\s,;\t]+/).length >= 3) || lines0[lines0.length - 1]);
  // 【修正 0.769】区切りの文字は、二重引用符の中では区切りにしない (RFC 4180)。0.766 までは "Bench, North" のコンマでも列を分け、
  // 別の列を座標に読んだ (0.680 のレビューの区切りテキスト点群)
  const split = (l: string) => typeof delim !== 'string' ? l.trim().split(delim) : (l.includes('"') ? splitQuoted(l, delim) : l.split(delim));
  // 先頭の見出し行 (数でない行)・PTS の点数の行を飛ばす
  let skip = 0, names: string[] | null = null;
  for (const l of lines0) {
    const t = split(l.trim());
    if (t.length === 1 && isNum(t[0]) && ext === 'pts') { skip++; continue; }
    if (t.length >= 3 && !isNum(t[0].trim()) && !isNum((t[1] || '').trim()) ) { names = t.map(s => s.trim().toLowerCase().replace(/[^a-z_0-9]/g, '')); skip++; }
    break;
  }
  // 列の割り当て: 見出しの名前 → なければ列の数で決める
  const sample = lines0.slice(skip).map(l => split(l.trim()));
  const row = sample.find(t => t.length >= 3 && t.filter(isNum).length >= 3) || [];
  const ncol = row.length;
  const col: Record<string, number> = {};
  if (names) names.forEach((nm, k) => { const key = HEAD_NAMES[nm]; if (key && col[key] === undefined) col[key] = k; });
  if (col.x === undefined || col.y === undefined || col.z === undefined) {
    // 数の列だけを数える (点名などの文字の列は飛ばす)
    const nums = row.map((s, k) => isNum(s.trim()) ? k : -1).filter(k => k >= 0);
    if (nums.length < 3) throw new FormatError('x y z の数の列が見つかりません');
    col.x = nums[0]; col.y = nums[1]; col.z = nums[2];
    const rest = nums.slice(3);
    // 見本の行で、欄 k がどれも 0〜255 の整数 (または空) か (色の欄の見分け)
    const ints = (k: number) => sample.every(t => !t[k] || (isNum(t[k].trim()) && Number.isInteger(Number(t[k])) && Number(t[k]) >= 0 && Number(t[k]) <= 255));
    if (ext === 'pts' && rest.length >= 4) { col.i = rest[0]; col.r = rest[1]; col.g = rest[2]; col.b = rest[3]; }
    else if (rest.length === 1) { col.i = rest[0]; }
    else if (rest.length >= 3 && ints(rest[0]) && ints(rest[1]) && ints(rest[2])) { col.r = rest[0]; col.g = rest[1]; col.b = rest[2]; if (rest[3] !== undefined && !names) col.i = rest[3]; }
  }
  const hasCol = col.r !== undefined && col.g !== undefined && col.b !== undefined;
  const sp = new Sampler(o.cap, est, hasCol, col.i !== undefined, col.c !== undefined);
  const k = sp.step;
  let lineNo = 0, bad = 0, skipLeft = skip, c16 = 0;
  // 行 t から欄 key の数を読む (その欄が無ければ 0)
  const num = (t: string[], key: string) => (col[key] === undefined ? 0 : Number(t[col[key]]));
  // 【追加 0.769】色が 0〜1 の小数 (先頭の行に 0 と 1 の間の数がある) なら 255 倍にする。0.766 までは整数に切り捨ててから
  // 最大が 1 以下なら色なしとし、0〜1 の色を黙って捨てた (0.701 のレビューのテキスト点群小さい RGB)
  const unitCol = hasCol && sample.some(t => ['r', 'g', 'b'].some(key => { const v = Number(t[col[key]]); return v > 0 && v < 1; }))
    && sample.every(t => ['r', 'g', 'b'].every(key => { const s = t[col[key]]; return s === undefined || s.trim() === '' || Number(s) <= 1; }));
  const cs = unitCol ? 255 : 1;
  // 【追加 0.953】色が 16 ビット (0〜65535。LAS から書き出した文字の点群など) なら 8 ビットへ縮める。0.952 までは 255 で頭を切り、
  // ほとんどの点が白になった (0.952 のレビュー T-2)。先頭の行に 255 を超える色があれば全部を縮め、無ければ超えた値だけを縮める (LAS と同じ)
  const wideCol = hasCol && sample.some(t => ['r', 'g', 'b'].some(key => Number(t[col[key]]) > 255));
  // 色を 0〜255 にする。16 ビットの色 (255 を超える値がある) は上の 8 ビット
  const c8 = (v: number) => Math.max(0, Math.min(255, wideCol || v > 255 ? v >> 8 : v)) | 0;
  // 【追加 0.986】速い道: 行が数字・符号・小数点・e・空白 (空白・タブ・CR)・区切りの文字だけなら、split と Number をせず、
  // 欄の位置だけを数えて読む。値・欄の分け方・空欄の扱いは今までの読み方と同じ。
  // それ以外の文字 (引用符・全角の空白・Infinity など) を含む行は、今までの読み方に回す
  // 【変更 0.1597】速い道 (行に分ける・欄の位置・数の読み・飛ばす行・間引き) は rust/kernels の text_points (WebAssembly) で行う。
  //   0.1596 までの textFields・numberAtBytes をそのまま写した (試験 wasm-kernels-1597 が tests/unit/ref の TypeScript と比べる)。
  //   行の分けと数の読みだけなら 1.8 倍速く、45 MB の読み全体では 1 割ほど速い (点を足す所は変わらない)。色の換算と点を足すのは今までどおりここ
  const charDelim = typeof delim === 'string' ? delim.charCodeAt(0) : -1;
  const cols = new Uint8Array(Int32Array.of(col.x, col.y, col.z, col.r ?? -1, col.g ?? -1, col.b ?? -1, col.i ?? -1, col.c ?? -1).buffer);
  // 【変更 0.986】行は UTF-8 のバイト列のまま受け取る (改行はどれも ASCII なので、文字にしてから分けたときと同じ行になる)。
  // 速い道で読めない行だけ、その行を文字にして今までの読み方で読む
  // 行の中の BOM は外さない (0.985 までの streamText はファイルの頭の BOM だけを外した。頭の BOM は下で飛ばす)
  const lineTd = new TextDecoder('utf-8', { ignoreBOM: true });
  const slowLine = (bytes: Uint8Array, ls: number, le: number, last: boolean) => {
    // 最後の行は、0.985 までと同じく、途中で切れた UTF-8 の文字を捨てる (streamText は最後に decoder を流し切らなかった)
    const line = last ? new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes.subarray(ls, le), { stream: true }) : lineTd.decode(bytes.subarray(ls, le));
    const t = split(line.trim());
    // 【変更 0.648】空欄は Number('') = 0 になるので、x だけでなく y・z も空欄・欠けを先に確かめる (0.622 の詳細追加レビューの D02)
    const blank = (q: number) => t[q] === undefined || t[q].trim() === '';
    if (blank(col.x) || blank(col.y) || blank(col.z)) { bad++; return; }
    const x = Number(t[col.x]), y = Number(t[col.y]), z = Number(t[col.z]);
    if (!(fin(x) && fin(y) && fin(z))) { bad++; return; }
    const r = Math.round(num(t, 'r') * cs), g = Math.round(num(t, 'g') * cs), b = Math.round(num(t, 'b') * cs);
    if (r > c16) c16 = r;
    if (g > c16) c16 = g;
    if (b > c16) c16 = b;
    sp.add(x, y, z, c8(r), c8(g), c8(b), num(t, 'i'), num(t, 'c'));
  };
  // buf の a から改行ごとに読み (last なら残りも 1 行として)、次に読む位置を返す
  const NL = crOnly ? 13 : 10;
  const lines = (buf: Uint8Array, a: number, last: boolean): number => withKernels((km, put) => {
    const b = put(buf), cp = put(cols);
    // 6 万 5 千行ずつ読む (部品の出力を小さく保つ)
    for (;;) {
      const n = km.text_points(b.ptr, b.len, a, NL, charDelim, cp.ptr, skipLeft, lineNo, k, last ? 1 : 0, 65536) >>> 0;
      // 【修正 0.1791】1 行も返らなかった回 (改行の無い 1 行だけ・見出しの行だけの片) は並びを作らない。部品の結果が空のときの
      //   位置は 8 の倍数でないので、0.1597〜0.1790 は Float64Array が RangeError を出し「ビューワの不具合かもしれません」と出た
      //   (見出しと 1 点だけで最後に改行の無い CSV など。30 回目のレビュー R3)
      const rec = n ? new Float64Array(km.memory.buffer, km.result_ptr() >>> 0, n * 10) : new Float64Array(0);
      skipLeft = km.text_state(1); lineNo = km.text_state(2); a = km.text_state(0);
      for (let q = 0; q < rec.length; q += 10) {
        const kind = rec[q];
        if (kind === 1) { bad++; continue; }
        if (kind === 2) { slowLine(buf, rec[q + 1], rec[q + 2], last); continue; }
        const r = Math.round(rec[q + 4] * cs), g = Math.round(rec[q + 5] * cs), bb = Math.round(rec[q + 6] * cs);
        if (r > c16) c16 = r;
        if (g > c16) c16 = g;
        if (bb > c16) c16 = bb;
        sp.add(rec[q + 1], rec[q + 2], rec[q + 3], c8(r), c8(g), c8(bb), rec[q + 7], rec[q + 8]);
      }
      km.result_clear();
      if (km.text_state(3) !== 1) return a;
    }
  });
  // 【変更 0.986】UTF-8 を文字にせず、バイト列のまま行に分ける (0.985 までは streamText で文字にしてから indexOf で分けていた)
  let carry = new Uint8Array(0), done = 0;
  const ok = await streamBytes(file, async value => {
    done += value.length;
    let buf = value;
    if (carry.length) { buf = new Uint8Array(carry.length + value.length); buf.set(carry); buf.set(value, carry.length); }
    let a = 0;
    if (done === value.length && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) a = 3;   // ファイルの頭の BOM
    carry = buf.slice(lines(buf, a, false));
    o.progress(Math.min(1, done / file.size), lineNo.toLocaleString('ja-JP') + ' 点');
    await o.yield();
  }, { before: () => o.alive() });
  if (!ok) return null;
  if (new TextDecoder('utf-8', { ignoreBOM: true }).decode(carry, { stream: true }).trim()) lines(carry, 0, true);
  void ncol;
  // 色が 0〜1 の小数で入っていれば、色は無いとみなす (0 に近くなって真っ黒に見えるため)
  const ps = sp.finish(lineNo, 'テキスト (' + (names ? '見出しあり' : '見出しなし') + '、列 ' + Object.keys(col).join('') + ')', bad ? [bad.toLocaleString('ja-JP') + ' 行は数として読めず、飛ばしました'] : []);
  if (ps?.col && c16 <= 1) {
    ps.col = null;
    ps.notes.push('色の列の値が 0 と 1 だけなので、色としては使いませんでした');   // 【追加 0.769】黙って捨てない
  }
  return ps;
}

// ---- PLY ----
const PLY_TYPES: Record<string, [number, string]> = {
  char: [1, 'getInt8'], int8: [1, 'getInt8'], uchar: [1, 'getUint8'], uint8: [1, 'getUint8'],
  short: [2, 'getInt16'], int16: [2, 'getInt16'], ushort: [2, 'getUint16'], uint16: [2, 'getUint16'],
  int: [4, 'getInt32'], int32: [4, 'getInt32'], uint: [4, 'getUint32'], uint32: [4, 'getUint32'],
  float: [4, 'getFloat32'], float32: [4, 'getFloat32'], double: [8, 'getFloat64'], float64: [8, 'getFloat64']
};
// 【追加 0.9781】DataView の get… の名前から部品の型の番号へ
const GET_TYPE: Record<string, number> = { getInt8: T.i8, getUint8: T.u8, getInt16: T.i16, getUint16: T.u16, getInt32: T.i32, getUint32: T.u32, getFloat32: T.f32, getFloat64: T.f64 };
// PLY を読む (文字・2 進のどちらも。頂点の x y z と色)
async function readPly(file: File, o: PointCtx): Promise<PointSet | null> {
  const head = new Uint8Array(await file.slice(0, 1 << 16).arrayBuffer());
  const txt = new TextDecoder('latin1').decode(head);
  // 【変更 0.689】見出しの終わりは、行全体が end_header の行だけにする。0.680 までは文字の並びを探し、
  // コメントの中の end_header で見出しを終えて読めなかった (0.653 のレビューの X50)
  const em = /(^|\n)end_header[ \t]*(\r?\n|$)/.exec(txt);
  const e = em ? em.index + em[1].length : -1;
  if (!txt.startsWith('ply') || !em) throw new FormatError('PLY ファイルではありません');
  const bodyAt = em.index + em[0].length;
  const lines = txt.slice(0, e).split(/\r?\n/);
  let fmt = 'ascii';
  const elems: { name: string; n: number; props: { name: string; type: string; list?: [string, string] }[] }[] = [];
  for (const l of lines) {
    const t = l.trim().split(/\s+/);
    if (t[0] === 'format') fmt = t[1];
    else if (t[0] === 'element') elems.push({ name: t[1], n: Number(t[2]), props: [] });
    else if (t[0] === 'property' && elems.length) {
      const el = elems[elems.length - 1];
      if (t[1] === 'list') el.props.push({ name: t[4], type: t[3], list: [t[2], t[3]] }); else el.props.push({ name: t[2], type: t[1] });
    }
  }
  // 【変更 0.1424】頂点の要素が最初でなくても読む (前の要素 (camera など) は飛ばす)。PLY の決まりでは要素の順は自由で、
  // CloudCompare・PCL も先頭以外の vertex を読む。0.1423 までは「最初の要素が頂点ではない」として断った
  const vAt = elems.findIndex(el => el.name === 'vertex');
  if (vAt < 0) throw new FormatError('PLY に頂点の要素がありません');
  const v = elems[vAt];
  const before = elems.slice(0, vAt);
  for (const el of before) if (!Number.isSafeInteger(el.n) || el.n < 0) throw new FormatError('PLY の要素 ' + el.name + ' の数 (' + String(el.n) + ') が正しくありません');
  const skipRows = before.reduce((a, el) => a + el.n, 0);
  // 【追加 0.995】頂点の数が 0 以上の整数でないとき (1e-300・-5・文字など) は読まない。0.994 までは小数の数で読み進め、
  // DataView の範囲の外を読んで「ビューワの不具合かもしれません」と出た (0.995 のレビュー R3)
  if (!Number.isSafeInteger(v.n) || v.n < 0) throw new FormatError('PLY の頂点の数 (' + String(v.n) + ') が正しくありません');
  if (v.props.some(p => p.list)) throw new UserError('頂点にリストの項目がある PLY には対応していません');
  const idx = (names: string[]) => v.props.findIndex(p => names.includes(p.name));
  const ix = idx(['x']), iy = idx(['y']), iz = idx(['z']);
  if (ix < 0 || iy < 0 || iz < 0) throw new FormatError('PLY に x y z がありません');
  const ir = idx(['red', 'r', 'diffuse_red']), ig = idx(['green', 'g', 'diffuse_green']), ib = idx(['blue', 'b', 'diffuse_blue']);
  const ii = idx(['intensity', 'scalar_intensity', 'scalar_Intensity']);
  const hasCol = ir >= 0 && ig >= 0 && ib >= 0;
  const sp = new Sampler(o.cap, v.n, hasCol, ii >= 0, false);
  const k = sp.step;
  // 【変更 0.689】色は成分ごとに、その成分の型で 0〜255 にする。0.680 までは赤の型で緑・青も変換し、型の違う成分の色が変わった
  // (0.680 のレビューの PLY 色の型)。float64 も浮動小数点として扱う (double と同じ型。0.653 のレビューの X17)
  const toByte = (q: number): ((n: number) => number) => {
    const t = q >= 0 ? v.props[q].type : 'uchar';
    if (t === 'float' || t === 'float32' || t === 'double' || t === 'float64') return n => Math.round(n * 255);
    if (t === 'ushort' || t === 'uint16') return n => n >> 8;
    return n => n;
  };
  const cr = toByte(ir), cg = toByte(ig), cb = toByte(ib);
  const sink = sp;
  if (fmt === 'ascii') {
    let row = 0, skipped = 0;
    const plyLine = (line: string) => {
      if (skipped < skipRows) { skipped++; return; }   // 頂点より前の要素の行 (1 つの要素が 1 行)
      if (row % k === 0) {
        const t = wsf.set(line);   // 【変更 0.5431】split と Number をやめた (値は同じ)
        sink.add(t.num(ix), t.num(iy), t.num(iz), hasCol ? cr(t.num(ir)) : 0, hasCol ? cg(t.num(ig)) : 0, hasCol ? cb(t.num(ib)) : 0, ii >= 0 ? t.num(ii) : 0, 0);
      }
      row++;
    };
    const rest = await streamText(file, o, {
      skip: bodyAt,
      onText: text => {
        let a = 0, nl: number;
        while (row < v.n && (nl = text.indexOf('\n', a)) >= 0) { plyLine(text.slice(a, nl)); a = nl + 1; }
        return a;
      },
      info: () => row.toLocaleString('ja-JP') + ' / ' + v.n.toLocaleString('ja-JP') + ' 点',
      stop: () => row >= v.n,
    });
    if (rest === null) return null;
    // 【追加 0.648】末尾に改行の無い最後の行も読む (0.622 の詳細追加レビューの D03)。頂点の数に達した後の行 (面など) は読まない
    if (row < v.n && rest.trim()) plyLine(rest);
    return sp.finish(v.n, 'PLY (ASCII)', row < v.n ? ['見出しの頂点の数 ' + v.n.toLocaleString('ja-JP') + ' に対し、' + row.toLocaleString('ja-JP') + ' 点しかありません'] : []);
  }
  const little = fmt === 'binary_little_endian';
  if (!little && fmt !== 'binary_big_endian') throw new UserError('PLY の形式 ' + fmt + ' には対応していません');
  const offs: number[] = []; let rec = 0;
  for (const p of v.props) { offs.push(rec); const t = PLY_TYPES[p.type]; if (!t) throw new UserError('PLY の型 ' + p.type + ' には対応していません'); rec += t[0]; }
  // 【変更 0.9781】値を読むのは部品 (pts_records)。欄 q の型・位置 (0.9780 までは DataView の get… を名前で引いて読んだ)
  const fld = (q: number): RecField => q < 0 ? null : [GET_TYPE[PLY_TYPES[v.props[q].type][1]], offs[q], rec];
  const chan = (q: number) => { const t = q >= 0 ? v.props[q].type : 'uchar'; return t === 'float' || t === 'float32' || t === 'double' || t === 'float64' ? 1 : t === 'ushort' || t === 'uint16' ? 2 : 0; };
  const desc = recDesc(little, [fld(ix), fld(iy), fld(iz), hasCol ? fld(ir) : null, hasCol ? fld(ig) : null, hasCol ? fld(ib) : null, fld(ii), null],
    { color: 1, chan: [chan(ir), chan(ig), chan(ib)] });
  // 【追加 0.769】ファイルが見出しの頂点の数に足りなければ、読めるレコードまでにして知らせる。0.766 までは間引きで選ばれなかった
  // レコードの欠けは見ず、選ばれた点で範囲の外を読むと例外、選ばれなければ黙って成功にした (0.701 のレビューの PLY 間引き末尾欠損)
  const vAtByte = await plySkipBinary(file, bodyAt, before, little);
  if (vAtByte === null) throw new FormatError('PLY の頂点より前の要素が途中で切れています');
  const have = Math.max(0, Math.floor((file.size - vAtByte) / rec));
  const nRead = Math.min(v.n, have);
  const whole = await chunkedRead(file, o, vAtByte, rec, nRead, (dv, i, m) => sp.records(new Uint8Array(dv.buffer, dv.byteOffset, dv.byteLength), desc, m, i, k));
  if (!whole) return null;
  return sp.finish(v.n, 'PLY (' + (little ? 'binary' : 'binary big endian') + ')',
    nRead < v.n ? ['見出しの頂点の数 ' + v.n.toLocaleString('ja-JP') + ' に対し、ファイルには ' + nRead.toLocaleString('ja-JP') + ' 点分しかありません (途中で切れています)'] : []);
}

/**
 * 【追加 0.6073】PLY の見出し (頭の 64 KB) から面 (face の要素で、vertex_indices か vertex_index のリストを持つもの) の数。面が無ければ 0。
 * 面のある PLY は、点群の画面に「面 (3D)」を出す (formats/points/point-view。読むのは src/mesh/ply)
 */
export function plyFaceCount(head: Uint8Array): number {
  const txt = new TextDecoder('latin1').decode(head);
  const em = /(^|\n)end_header[ \t]*(\r?\n|$)/.exec(txt);
  if (!txt.startsWith('ply') || !em) return 0;
  let n = 0, inFace = false, ok = false;
  for (const l of txt.slice(0, em.index).split(/\r?\n/)) {
    const t = l.trim().split(/\s+/);
    if (t[0] === 'element') { if (inFace && ok) break; inFace = t[1] === 'face'; n = inFace ? Number(t[2]) : 0; ok = false; }
    else if (inFace && t[0] === 'property' && t[1] === 'list' && (t[4] === 'vertex_indices' || t[4] === 'vertex_index')) ok = true;
  }
  return inFace && ok && Number.isSafeInteger(n) && n > 0 ? n : 0;
}
// 【追加 0.1424】2 進の PLY で、頂点より前の要素を飛ばした後の位置を返す。リストの項目があれば 1 件ずつ数を読んで進む。足りなければ null
type PlyElem = { name: string; n: number; props: { name: string; type: string; list?: [string, string] }[] };
// 2 進の PLY で、頂点より前の要素を飛ばした後の位置を返す
async function plySkipBinary(file: File, at: number, elems: PlyElem[], little: boolean): Promise<number | null> {
  for (const el of elems) {
    for (const p of el.props) { if (!PLY_TYPES[p.type] || (p.list && !PLY_TYPES[p.list[0]])) throw new UserError('PLY の型 ' + (p.list ? p.list[0] + '/' : '') + p.type + ' には対応していません'); }
    if (!el.props.some(p => p.list)) { at += el.n * el.props.reduce((a, p) => a + PLY_TYPES[p.type][0], 0); continue; }
    const CH = 1 << 20;
    let buf = new Uint8Array(0), bufAt = at;
    const need = async (end: number): Promise<boolean> => {
      if (end <= bufAt + buf.length) return true;
      if (end > file.size) return false;
      buf = new Uint8Array(await file.slice(at, Math.min(file.size, Math.max(end, at + CH))).arrayBuffer()); bufAt = at;
      return end <= bufAt + buf.length;
    };
    for (let i = 0; i < el.n; i++) {
      for (const p of el.props) {
        if (!p.list) { at += PLY_TYPES[p.type][0]; continue; }
        const [cn, cg] = PLY_TYPES[p.list[0]];
        if (!(await need(at + cn))) return null;
        const cnt = (new DataView(buf.buffer, buf.byteOffset + (at - bufAt), cn) as any)[cg](0, little) as number;
        if (!Number.isSafeInteger(cnt) || cnt < 0) throw new FormatError('PLY の要素 ' + el.name + ' のリストの数が正しくありません');
        at += cn + cnt * PLY_TYPES[p.type][0];
      }
    }
  }
  return at <= file.size ? at : null;
}

// ---- PCD ----
// 【追加 0.515】展開後の大きさはファイルの値なので、確保の前に確かめる。LZF は 3 バイトの指示で最大 264 バイトにしかならない (88 倍)
const PCD_UNPACKED_MAX_BYTES = PCD_UNPACKED_BYTES;
const LZF_MAX_RATIO = PCD_LZF_RATIO;
// PCD の LZF の圧縮を解く (大きさと比を確かめる)
// 【追加 0.9781】展開の前の大きさの確かめ (部品で展開する lzfRecords も使う)
function lzfCheck(src: Uint8Array, outLen: number) {
  if (outLen > PCD_UNPACKED_MAX_BYTES) throw new UserError('圧縮された PCD が大きすぎます (展開後 ' + mbText(outLen) + ')');
  if (outLen > src.length * LZF_MAX_RATIO) throw new FormatError('PCD の圧縮が壊れています');
}
// 【変更 0.9781】読み取りでは部品 (pts_lzf) で展開する (Sampler.lzfRecords)。これは PointRead.lzf (試験) が使う TypeScript の版
function lzfDecompress(src: Uint8Array, outLen: number): Uint8Array {
  lzfCheck(src, outLen);
  const out = new Uint8Array(outLen);
  let i = 0, o = 0;
  while (i < src.length) {
    const ctrl = src[i++];
    if (ctrl < 32) {
      const n = ctrl + 1;
      if (o + n > outLen || i + n > src.length) throw new FormatError('PCD の圧縮が壊れています');
      out.set(src.subarray(i, i + n), o); i += n; o += n;
    } else {
      let len = ctrl >> 5;
      // 【追加 0.648】長さ・参照の位置のバイトが欠けていたら壊れているとする。欠けると ref が NaN になり、ref < 0 を素通りして 0 を書いていた (D05)
      if (i + (len === 7 ? 2 : 1) > src.length) throw new FormatError('PCD の圧縮が壊れています');
      if (len === 7) len += src[i++];
      let ref = o - ((ctrl & 0x1f) << 8) - 1 - src[i++];
      len += 2;
      if (ref < 0 || o + len > outLen) throw new FormatError('PCD の圧縮が壊れています');
      while (len--) out[o++] = out[ref++];
    }
  }
  if (o !== outLen) throw new FormatError('PCD の圧縮が壊れています');
  return out;
}
// PCD を読む (ascii・binary・binary_compressed。x y z と色・強さ)
async function readPcd(file: File, o: PointCtx): Promise<PointSet | null> {
  const head = new Uint8Array(await file.slice(0, 1 << 14).arrayBuffer());
  const txt = new TextDecoder('latin1').decode(head);
  // 【修正 0.769】DATA の行の終わりは、空白・タブと 1 組の改行だけ。0.766 までは \s* が本体の先頭の 0A・0D・20 のバイトまで呑み、
  // バイナリの座標の読み出しの位置がずれた (0.680 のレビューの PCD バイナリ)
  const m = /\n[ \t]*DATA[ \t]+(\w+)[ \t]*\r?\n/.exec('\n' + txt);
  if (!m) throw new FormatError('PCD ファイルではありません');
  const bodyAt = m.index + m[0].length - 1;          // 先頭に足した 1 文字ぶん
  const h: Record<string, string[]> = {};
  for (const l of ('\n' + txt).slice(0, m.index + 1).split(/\r?\n/)) { const t = l.trim().split(/\s+/); if (t[0] && !t[0].startsWith('#')) h[t[0].toUpperCase()] = t.slice(1); }
  const fields = h.FIELDS || [], sizes = (h.SIZE || []).map(Number), types = h.TYPE || [], counts = (h.COUNT || fields.map(() => '1')).map(Number);
  const npts = Number((h.POINTS || [])[0]) || Number((h.WIDTH || ['0'])[0]) * Number((h.HEIGHT || ['1'])[0]);
  const data = m[1].toLowerCase();
  const fi = (n: string) => fields.indexOf(n);
  const ix = fi('x'), iy = fi('y'), iz = fi('z');
  if (ix < 0 || iy < 0 || iz < 0) throw new FormatError('PCD に x y z がありません');
  let irgb = fi('rgb'); if (irgb < 0) irgb = fi('rgba');
  const iint = fi('intensity');
  const sp = new Sampler(o.cap, npts, irgb >= 0, iint >= 0, false);
  const k = sp.step;
  const offs: number[] = []; let rec = 0;
  fields.forEach((_, q) => { offs.push(rec); rec += sizes[q] * counts[q]; });
  const addRgb = (u: number) => [(u >> 16) & 255, (u >> 8) & 255, u & 255];
  const put = (x: number, y: number, z: number, packed: number | null, inten: number) => {
    const c = packed === null ? [0, 0, 0] : addRgb(packed);
    sp.add(x, y, z, c[0], c[1], c[2], inten, 0);
  };
  if (data === 'ascii') {
    // 【変更 0.648】1 行には項目ごとに COUNT 個の値が並ぶので、列の位置は COUNT の累積にする。
    // 0.622 までは項目の番号をそのまま列の位置にしていて、前に COUNT が 2 以上の項目があると別の値を座標にしていた (0.622 の詳細追加レビューの D01)
    if (counts.length !== fields.length || counts.some(c => !(Number.isInteger(c) && c > 0))) throw new FormatError('PCD の COUNT が正しくありません');
    const colAt: number[] = []; let ncols = 0;
    counts.forEach(c => { colAt.push(ncols); ncols += c; });
    let row = 0, short = 0;
    const pcdLine = (line: string) => {
      if (line.trim() === '') return;
      if (row % k === 0) {
        const t = wsf.set(line);   // 【変更 0.5431】split と Number をやめた (値は同じ)
        if (t.count < ncols) short++;   // 値の数が足りない行は、ずれた値を座標にしないよう飛ばす
        else {
          let packed: number | null = null;
          if (irgb >= 0) { const v = t.num(colAt[irgb]); packed = types[irgb] === 'F' ? (f32[0] = v, u32[0]) : v; }   // 【変更 0.5431】行ごとに配列を作らない
          put(t.num(colAt[ix]), t.num(colAt[iy]), t.num(colAt[iz]), packed, iint >= 0 ? t.num(colAt[iint]) : 0);
        }
      }
      row++;
    };
    const rest = await streamText(file, o, {
      skip: bodyAt,
      onText: text => {
        let a = 0, nl: number;
        while ((nl = text.indexOf('\n', a)) >= 0) { pcdLine(text.slice(a, nl)); a = nl + 1; }
        return a;
      },
      info: () => row.toLocaleString('ja-JP') + ' 点',
    });
    if (rest === null) return null;
    if (rest.trim()) pcdLine(rest);   // 【追加 0.648】末尾に改行の無い最後の行も読む (D03)
    return sp.finish(row, 'PCD (ASCII)', short ? [short.toLocaleString('ja-JP') + ' 行は値の数が足りず、飛ばしました'] : []);
  }
  if (data !== 'binary' && data !== 'binary_compressed') throw new UserError('PCD の DATA ' + m[1] + ' には対応していません');
  if (!(rec > 0)) throw new FormatError('PCD の SIZE・COUNT が正しくありません');   // 【追加 0.515】0 だと点の数が無限になり、固まる
  const bodyLen = file.size - bodyAt;
  // 【変更 0.9781】2 進の記録を読むのは部品 (pts_records)。欄の型は 0.9780 までの rd と同じ: F は 4 バイトなら float32・ほかは float64、
  //   U は 1・2 バイトならその大きさ・ほかは uint32、ほかの型は 1・2 バイトなら int8・int16・ほかは int32。色は詰めた uint32 から
  const tOf = (q: number) => { const t = types[q], sz = sizes[q]; return t === 'F' ? (sz === 4 ? T.f32 : T.f64) : t === 'U' ? (sz === 1 ? T.u8 : sz === 2 ? T.u16 : T.u32) : (sz === 1 ? T.i8 : sz === 2 ? T.i16 : T.i32); };
  const pcdDesc = (base: (q: number) => number, stride: (q: number) => number) => {
    const f = (q: number, t?: number): RecField => q < 0 ? null : [t ?? tOf(q), base(q), stride(q)];
    return recDesc(true, [f(ix), f(iy), f(iz), f(irgb, T.u32), null, null, f(iint), null], { color: 3 });
  };
  if (data === 'binary_compressed') {
    if (bodyLen > PCD_COMPRESSED_BYTES) throw new UserError('圧縮された PCD が大きすぎます');
    const all = new Uint8Array(await file.slice(bodyAt, file.size).arrayBuffer());
    const dv0 = new DataView(all.buffer, all.byteOffset, all.byteLength);
    const cs = dv0.getUint32(0, true), us = dv0.getUint32(4, true);
    const n = Math.floor(us / rec);
    // 列ごとに並んでいる (全部の x、全部の y …)
    const colOff: number[] = []; let acc = 0;
    fields.forEach((_, q) => { colOff.push(acc); acc += sizes[q] * counts[q] * n; });
    sp.lzfRecords(all.subarray(8, 8 + cs), us, pcdDesc(q => colOff[q], q => sizes[q] * counts[q]), n, k);
    return sp.finish(n, 'PCD (binary_compressed)', []);
  }
  // 【修正 0.948】点の数は、ファイルに残っている分 (本体の長さ ÷ 1 点の長さ) までにする (PLY は 0.769 で同じにした)。
  // 0.946 までは見出しの数を信じ、途中で切れたファイルで DataView の範囲の外を読んで RangeError になり、1 点も出なかった
  const have = rec > 0 ? Math.floor(bodyLen / rec) : 0;
  const total = npts ? Math.min(npts, have) : have;
  const desc = pcdDesc(q => offs[q], () => rec);
  const whole = await chunkedRead(file, o, bodyAt, rec, total, (dv, i, cnt) => sp.records(new Uint8Array(dv.buffer, dv.byteOffset, dv.byteLength), desc, cnt, i, k));
  if (!whole) return null;
  return sp.finish(total, 'PCD (binary)',
    npts > total ? ['見出しの点の数 ' + npts.toLocaleString('ja-JP') + ' に対し、ファイルには ' + total.toLocaleString('ja-JP') + ' 点分しかありません (途中で切れています)'] : []);
}

// ---- 行ごとに流し読みする共通の部分 (PTX・OBJ) ----
async function streamLines(file: File, o: PointCtx, onLine: (line: string) => void): Promise<boolean> {
  let n = 0;
  const rest = await streamText(file, o, {
    onText: text => {
      let a = 0, nl: number;
      while ((nl = text.indexOf('\n', a)) >= 0) { onLine(text.slice(a, nl)); a = nl + 1; n++; }
      return a;
    },
    info: () => n.toLocaleString('ja-JP') + ' 行',
  });
  if (rest === null) return false;
  if (rest.trim()) onLine(rest);
  return true;
}
// 1 行の長さの平均から、行の数を見積もる
async function estimateLines(file: File): Promise<number> {
  const head = new TextDecoder('utf-8').decode(await file.slice(0, 1 << 16).arrayBuffer());
  const ls = head.split('\n').slice(1, 200);
  const avg = Math.max(8, ls.reduce((a, l) => a + l.length + 1, 0) / Math.max(1, ls.length));
  return Math.ceil(file.size / avg);
}

// ---- OBJ: 頂点 (v x y z [r g b]) だけを点として読む。面は使わない ----
// 【追加 0.653】行の先頭の言葉が v・f か。言葉の後ろは空白でもタブでもよく、行の頭の字下げも許す。
// 0.648 までは「v」と半角空白しか見ず、v の後ろがタブの頂点を知らせずに捨てていた (0.630 の広範囲詳細レビューの W05)
const OBJ_V = /^[ \t]*v[ \t]/, OBJ_F = /^[ \t]*f[ \t]/;
// OBJ の頂点 (v x y z と色) を点として読む
async function readObj(file: File, o: PointCtx): Promise<PointSet | null> {
  const est = await estimateLines(file);
  const sp = new Sampler(o.cap, est, true, false, false);
  const k = sp.step;
  let idx = 0, bad = 0, colMax = 0, faces = 0;
  // 色が 0〜1 の小数 (MeshLab など) か 0〜255 かを、先頭の頂点で見分ける
  let mx = 0;
  for (const l of new TextDecoder('utf-8').decode(await file.slice(0, 1 << 16).arrayBuffer()).split('\n')) {
    if (!OBJ_V.test(l)) continue;   // 【変更 0.653】本文と同じ見分け方
    const t = l.trim().split(/\s+/);
    if (t.length >= 7) mx = Math.max(mx, Number(t[4]), Number(t[5]), Number(t[6]));
  }
  // 【変更 0.782】見本の色が 1 を超えなければ 0〜1 の色 (OBJ の頂点の色のふつうの書き方) とみなす。0.760 までは見本が全部黒 (最大 0) だと
  // 0〜255 とみなし、後ろの (0.5, 0.5, 1) がほとんど黒になった (0.680 のレビューの OBJ の色の見本)
  const csc = mx <= 1 ? 255 : 1;
  const ok = await streamLines(file, o, line => {
    if (OBJ_F.test(line)) { faces++; return; }   // f
    if (!OBJ_V.test(line)) return;               // v だけ (vn・vt は除く)。【変更 0.653】タブも
    if (k > 1 && idx++ % k !== 0) return;
    const t = wsf.set(line);   // 【変更 0.5431】split と Number をやめた (値は同じ)
    const x = t.num(1), y = t.num(2), z = t.num(3);
    if (!(fin(x) && fin(y) && fin(z))) { bad++; return; }
    const hasC = t.count >= 7;
    // OBJ の v の後ろの色 (欄 4〜6)。0〜1 の色なら 255 倍 (csc)
    const cv = (q: number) => (hasC ? Math.min(255, Math.round(t.num(q) * csc)) : 0);
    const r = cv(4), g = cv(5), b = cv(6);
    if (r > colMax) colMax = r;
    if (g > colMax) colMax = g;
    if (b > colMax) colMax = b;
    sp.add(x, y, z, r, g, b, 0, 0);
  });
  if (!ok) return null;
  const notes = ['OBJ は頂点だけを点として表示しています (面 ' + faces.toLocaleString('ja-JP') + ' 個は描きません)'];
  if (bad) notes.push(bad.toLocaleString('ja-JP') + ' 行は数として読めず、飛ばしました');
  const ps = sp.finish(idx || sp.n, 'OBJ (頂点)', notes);
  if (ps?.col && colMax <= 0) ps.col = null;
  return ps;
}

// ---- PTX (Leica Cyclone): 走査ごとの見出し 10 行+点。点は走査の 4x4 の行列で全体の座標へ ----
async function readPtx(file: File, o: PointCtx): Promise<PointSet | null> {
  const est = await estimateLines(file);
  const sp = new Sampler(o.cap, est, true, true, false);
  const k = sp.step;
  let hdr = 0, cols = 0, rows = 0, left = 0, idx = 0, scans = 0, colMax = 0;
  const m = new Float64Array(16);   // 行列 4 行 (行が先)
  const c = new Float64Array(3);
  void c;
  const ok = await streamLines(file, o, line => {
    const t = line.trim();
    if (t === '') return;
    if (left > 0) {
      left--;
      if (k > 1 && idx++ % k !== 0) return;
      const a = wsf.set(t);   // 【変更 0.5431】split と Number をやめた (値は同じ)
      const x0 = a.num(0), y0 = a.num(1), z0 = a.num(2);
      if (!(fin(x0) && fin(y0) && fin(z0)) || (x0 === 0 && y0 === 0 && z0 === 0)) return;   // 0 0 0 は計測できなかった点
      const x = x0 * m[0] + y0 * m[4] + z0 * m[8] + m[12];
      const y = x0 * m[1] + y0 * m[5] + z0 * m[9] + m[13];
      const z = x0 * m[2] + y0 * m[6] + z0 * m[10] + m[14];
      const r = a.count >= 7 ? a.num(4) : 0, g = a.count >= 7 ? a.num(5) : 0, b = a.count >= 7 ? a.num(6) : 0;
      // 【変更 0.653】色の有無は赤・緑・青のどれかで見る。0.648 までは赤だけを見て、赤が全点 0 の緑・青の点群の色を捨てていた (W04)
      if (r > colMax) colMax = r;
      if (g > colMax) colMax = g;
      if (b > colMax) colMax = b;
      sp.add(x, y, z, r, g, b, a.num(3) || 0, 0);
      return;
    }
    // 見出し: 1 列数・2 行数・3〜6 走査の位置と軸・7〜10 行列
    hdr++;
    if (hdr === 1) cols = Number(t);
    else if (hdr === 2) rows = Number(t);
    else if (hdr >= 7 && hdr <= 10) {
      const a = t.split(/\s+/).map(Number);
      for (let q = 0; q < 4; q++) m[(hdr - 7) * 4 + q] = a[q];
      if (hdr === 10) { hdr = 0; left = cols * rows; scans++; }
    }
  });
  if (!ok) return null;
  // 【追加 0.769】走査の点の行や見出しの途中でファイルが終わっていれば知らせる。0.766 までは黙って読めた分を成功として出した
  // (0.723 のレビューの PTX 走査途中終端)
  const cut: string[] = [];
  if (left > 0) cut.push('走査 ' + scans + ' の点が ' + left.toLocaleString('ja-JP') + ' 行足りないまま、ファイルが終わっています (読めた分だけを出します)');
  else if (hdr > 0) cut.push('走査 ' + (scans + 1) + ' の見出しの途中で、ファイルが終わっています (読めた分だけを出します)');
  const ps = sp.finish(idx || sp.n, 'PTX (走査 ' + scans + ')', cut);
  if (ps?.col && colMax <= 0) ps.col = null;
  return ps;
}

// ---- E57 (ASTM E2807): ページごとの CRC (4 バイト) を除いた並びを読み、XML の見出しと、ビットで詰めた CompressedVector の点を取り出す ----
// 対応: cartesianX/Y/Z (Float・ScaledInteger・Integer)、sphericalRange/Azimuth/Elevation、colorRed/Green/Blue、intensity、走査の位置・向き (pose)。
// 複数の走査 (data3D) は全部読んで全体の座標に移す。CRC の検査はしない。
const E57_PAGE = 1024, E57_PAY = 1020;
const e57Logical = (phys: number) => Math.floor(phys / E57_PAGE) * E57_PAY + (phys % E57_PAGE);
// E57 の論理の位置 a から len バイトを読む (1,024 バイトの頁ごとの検査の 4 バイトを除いてつなぐ)
async function e57Read(file: File, a: number, len: number): Promise<Uint8Array> {
  const p0 = Math.floor(a / E57_PAY), p1 = Math.floor((a + len - 1) / E57_PAY);
  const raw = new Uint8Array(await file.slice(p0 * E57_PAGE, (p1 + 1) * E57_PAGE).arrayBuffer());
  const out = new Uint8Array(len);
  let w = 0;
  for (let p = p0; p <= p1 && w < len; p++) {
    const lo = Math.max(a, p * E57_PAY), hi = Math.min(a + len, (p + 1) * E57_PAY);
    const src = (p - p0) * E57_PAGE + (lo - p * E57_PAY);
    if (src >= raw.length) break;
    const part = raw.subarray(src, Math.min(raw.length, src + (hi - lo)));
    out.set(part, w);
    w += part.length;
    if (part.length < hi - lo) break;
  }
  return out.subarray(0, w);
}
/** 【追加 0.1426】E57 の写真 (images2D の 1 枚)。at は CRC を除いた並びでの中身の先頭、len はバイト数 */
export interface E57Image { name: string; type: 'jpeg' | 'png'; rep: string; w: number; h: number; at: number; len: number }
const E57_REP_NAMES: Record<string, string> = { pinholeRepresentation: 'ピンホール', sphericalRepresentation: '全天球', cylindricalRepresentation: '円筒', visualReferenceRepresentation: '参考の写真' };
/** 【追加 0.1426】XML (読んだ文書) の images2D から写真 (JPEG・PNG の Blob) の一覧を作る。並び・名前は libE57Format (BSL-1.0) と ASTM E2807 の決まりのとおり。
 *  Blob の fileOffset は物理の位置で、そこに 16 バイトの見出し (種類・予備・長さ) があり、その後ろが中身。マスク (maskImage) は出さない */
function e57Images(doc: Document): E57Image[] {
  const kid = (e: Element, n: string) => Array.from(e.children).find(c => c.localName === n) || null;
  const im = kid(doc.documentElement, 'images2D');
  if (!im) return [];
  const out: E57Image[] = [];
  Array.from(im.children).forEach((c, i) => {
    const nm = (kid(c, 'name')?.textContent || '').trim() || '写真 ' + (i + 1);
    for (const rep of Object.keys(E57_REP_NAMES)) {
      const r = kid(c, rep);
      if (!r) continue;
      for (const [tag, type] of [['jpegImage', 'jpeg'], ['pngImage', 'png']] as const) {
        const b = kid(r, tag);
        if (!b) continue;
        const off = attrNum(b, 'fileOffset', -1), len = attrNum(b, 'length', -1);
        if (!Number.isSafeInteger(off) || !Number.isSafeInteger(len) || off < 0 || len <= 0) continue;
        const num = (n: string) => { const x = kid(r, n); return x ? Number(x.textContent) || 0 : 0; };
        out.push({ name: nm, type, rep: E57_REP_NAMES[rep], w: num('imageWidth'), h: num('imageHeight'), at: e57Logical(off) + 16, len });
      }
      break;
    }
  });
  return out;
}
interface E57Field { name: string; kind: 'f32' | 'f64' | 'int'; bits: number; min: number; max: number; scale: number; offset: number; scaled: boolean }
interface E57Scan { fileOffset: number; count: number; fields: E57Field[]; t: [number, number, number]; q: [number, number, number, number] | null; cl: Record<string, [number, number]> | null }
const attrNum = (e: Element, k: string, d: number) => { const v = e.getAttribute(k); return v === null || v === '' ? d : Number(v); };
function e57Doc(xml: string): Document {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (xmlParserError(doc)) throw new FormatError('E57 の XML を読めません: ' + xml.slice(0, 60));
  return doc;
}
// E57 の XML から走査 (data3D) ごとの点の数・項目・変換を読む
function e57Scans(doc: Document): E57Scan[] {
  // 子の要素のうち、名前 n の最初のもの
  const kid = (e: Element, n: string) => Array.from(e.children).find(c => c.localName === n) || null;
  const d3 = kid(doc.documentElement, 'data3D');
  if (!d3) throw new FormatError('E57 に 3D の点 (data3D) がありません');
  const out: E57Scan[] = [];
  for (const sc of Array.from(d3.children)) {
    const pts = kid(sc, 'points');
    const proto = pts && kid(pts, 'prototype');
    if (!pts || !proto) continue;
    const fields: E57Field[] = [];
    for (const f of Array.from(proto.children)) {
      const type = f.getAttribute('type');
      const name = f.localName;
      if (type === 'Float') {
        const single = f.getAttribute('precision') === 'single';
        fields.push({ name, kind: single ? 'f32' : 'f64', bits: single ? 32 : 64, min: 0, max: 0, scale: 1, offset: 0, scaled: false });
      } else if (type === 'Integer' || type === 'ScaledInteger') {
        // 【修正 0.769】minimum・maximum が書かれていなければ、決まりの既定 (64 ビットの全範囲) なので読めないと断る。0.766 までは 0 とみなし、
        // 幅 0 ビットの定数 0 として読んで、全部の値を 0 にした (0.740 のレビューの E57 整数境界省略)
        if (f.getAttribute('minimum') === null || f.getAttribute('maximum') === null) {
          throw new UserError('E57 の整数の欄 (' + name + ') に最小・最大が書かれていません (64 ビットの整数)。この形には対応していません');
        }
        const mn = attrNum(f, 'minimum', 0), mx = attrNum(f, 'maximum', 0);
        const bits = mx > mn ? Math.ceil(Math.log2(mx - mn + 1)) : 0;
        if (bits > 45) throw new UserError('E57 の整数の幅 ' + bits + ' ビットには対応していません');
        const sc2 = type === 'ScaledInteger';
        fields.push({ name, kind: 'int', bits, min: mn, max: mx, scale: sc2 ? attrNum(f, 'scale', 1) : 1, offset: sc2 ? attrNum(f, 'offset', 0) : 0, scaled: sc2 });
      }
    }
    const num = (e: Element | null, n: string) => { const c = e && kid(e, n); return c ? Number(c.textContent) || 0 : 0; };
    const pose = kid(sc, 'pose');
    const tr = pose && kid(pose, 'translation'), ro = pose && kid(pose, 'rotation');
    // 【追加 0.769】センサーの色の範囲 (colorLimits)。あれば色をこの範囲で 0〜255 にする (0.720 のレビューの E57 色範囲)
    const lim = kid(sc, 'colorLimits');
    let cl: Record<string, [number, number]> | null = null;
    if (lim) {
      cl = {};
      for (const c of ['Red', 'Green', 'Blue']) {
        const lo = kid(lim, 'color' + c + 'Minimum'), hi = kid(lim, 'color' + c + 'Maximum');
        const a = lo ? Number(lo.textContent) : NaN, b = hi ? Number(hi.textContent) : NaN;
        if (Number.isFinite(a) && Number.isFinite(b) && b > a) cl['color' + c] = [a, b];
      }
    }
    out.push({
      fileOffset: attrNum(pts, 'fileOffset', 0), count: attrNum(pts, 'recordCount', 0), fields,
      t: [num(tr, 'x'), num(tr, 'y'), num(tr, 'z')],
      q: ro ? [num(ro, 'w'), num(ro, 'x'), num(ro, 'y'), num(ro, 'z')] : null, cl
    });
  }
  if (!out.length) throw new FormatError('E57 に点の並び (CompressedVector) がありません');
  return out;
}
// 1 本のバイトストリームから値を取り出す (整数は下の桁から詰めてある。組をまたぐので、途中の桁は覚えておく)
/** 1 項目分のビットで詰めた値を取り出す (【変更 0.1502】試験から使うため export) */
export class E57Stream {
  // 【変更 0.1595】整数の取り出しは rust/kernels (WebAssembly) の e57_unpack。持ち越しのビットは a0 (下の 32 ビット)・a1 と nb。
  //   値の並び vals は Float64Array にした (0.1594 までは number[])。64 MB の 20 ビットで 555 → 170 ms、32 ビットで 2,600 → 150 ms。取り出す値は同じ
  //   (試験 point-e57-1502 が 0.1501 の取り出しと比べる)
  a0 = 0; a1 = 0; nb = 0; keep: number[] = [];
  vals: Float64Array = new Float64Array(0);
  f: E57Field;   // 【変更 0.3751】constructor の引数のプロパティをやめた (erasableSyntaxOnly、K6)
  constructor(f: E57Field) { this.f = f;}
  private append(v: Float64Array) {
    if (!this.vals.length) { this.vals = v; return; }
    const c = new Float64Array(this.vals.length + v.length);
    c.set(this.vals); c.set(v, this.vals.length);
    this.vals = c;
  }
  /** 値の並びを少なくとも n 個にする (足りない分は 0。全部同じ値の項目は中身が無い) */
  padTo(n: number) { if (this.vals.length < n) { const c = new Float64Array(n); c.set(this.vals); this.vals = c; } }
  // 圧縮した値の塊を受けて値を取り出す (小数はそのまま、整数はビットを詰めた並び)
  feed(b: Uint8Array) {
    const f = this.f;
    if (f.kind !== 'int') {
      const size = f.bits / 8;
      let data = b;
      if (this.keep.length) { data = new Uint8Array(this.keep.length + b.length); data.set(this.keep); data.set(b, this.keep.length); this.keep = []; }
      const m = Math.floor(data.length / size), dv = new DataView(data.buffer, data.byteOffset, data.byteLength), v = new Float64Array(m);
      for (let i = 0; i < m; i++) v[i] = size === 4 ? dv.getFloat32(i * 4, true) : dv.getFloat64(i * 8, true);
      for (let i = m * size; i < data.length; i++) this.keep.push(data[i]);
      if (m) this.append(v);
      return;
    }
    const bits = f.bits;
    if (bits === 0 || !b.length) return;
    const got = withKernels((k, put) => {
      const d = put(b);
      const n = k.e57_unpack(d.ptr, d.len, bits, this.a0, this.a1, this.nb) >>> 0;
      this.a0 = k.e57_acc(0) >>> 0; this.a1 = k.e57_acc(1) >>> 0; this.nb = k.e57_nb() >>> 0;
      return new Float64Array(takeResult(k).buffer, 0, n);
    });
    if (got.length) this.append(got);
  }
  value(raw: number) { const f = this.f; return f.kind === 'int' ? (f.scaled ? (raw + f.min) * f.scale + f.offset : raw + f.min) : raw; }
}
// E57 を読む (見出し・XML・走査ごとの点。変換を当てて 1 つの点群にする)
async function readE57(file: File, o: PointCtx): Promise<PointSet | null> {
  const hd = new DataView(await file.slice(0, 48).arrayBuffer());
  if (hd.byteLength < 48 || String.fromCharCode(...new Uint8Array(hd.buffer, 0, 8)) !== 'ASTM-E57') throw new FormatError('E57 ファイルではありません (先頭が ASTM-E57 ではない)');
  const xmlOff = Number(hd.getBigUint64(24, true)), xmlLen = Number(hd.getBigUint64(32, true));
  if (xmlLen > E57_XML_BYTES) throw new UserError('E57 の XML が大きすぎます');
  const xml = new TextDecoder('utf-8').decode(await e57Read(file, e57Logical(xmlOff), xmlLen));
  const doc = e57Doc(xml);
  const scans = e57Scans(doc);
  const images = e57Images(doc);   // 【追加 0.1426】
  let total = 0;
  // 【追加 0.875】点の数 (recordCount) は 0 以上の整数だけ。0.874 までは検めず、1e400 (無限大) などもそのまま回す数にした (0.848 のレビュー B6)
  for (const s of scans) if (!Number.isSafeInteger(s.count) || s.count < 0) throw new FormatError('E57 の点の数 (recordCount) が正しくありません');
  for (const s of scans) total += s.count;
  if (!total) throw new FormatError('点がありません');
  // どれかのスキャンに欄 n があるか
  const has = (n: string) => scans.some(s => s.fields.some(f => f.name === n));
  const withCol = has('colorRed') && has('colorGreen') && has('colorBlue');
  const sp = new Sampler(o.cap, total, withCol, has('intensity'), false);
  const k = sp.step;
  let idx = 0, invalid = 0;
  const notes: string[] = [];
  for (let si = 0; si < scans.length; si++) {
    const sc = scans[si];
    const names = sc.fields.map(f => f.name);
    const cart = names.includes('cartesianX') && names.includes('cartesianY') && names.includes('cartesianZ');
    const sph = names.includes('sphericalRange') && names.includes('sphericalAzimuth') && names.includes('sphericalElevation');
    if (!cart && !sph) { notes.push('走査 ' + (si + 1) + ' は x y z も球座標も無いため、飛ばしました'); continue; }
    const streams = sc.fields.map(f => new E57Stream(f));
    const at = (n: string) => streams.findIndex(s => s.f.name === n);
    const ix = at(cart ? 'cartesianX' : 'sphericalRange'), iy = at(cart ? 'cartesianY' : 'sphericalAzimuth'), iz = at(cart ? 'cartesianZ' : 'sphericalElevation');
    const ir = at('colorRed'), ig = at('colorGreen'), ib = at('colorBlue'), ii = at('intensity');
    // 【追加 0.689】座標の無効の印 (E57 の決まり: 0 が有効。直交座標なら 1 は向きだけ、2 は無効)。0 でない点は描かず数を知らせる。
    // 0.680 までは見ずに、無効な点も実在する点として描き、範囲にも入れていた (0.653 のレビューの X28)
    const iinv = at(cart ? 'cartesianInvalidState' : 'sphericalInvalidState');
    // 色の最大 (Integer の maximum。255 なら 8 ビット、65535 なら 16 ビット)
    const cmax = (j: number) => (j >= 0 && streams[j].f.kind === 'int' && streams[j].f.max > 0 ? streams[j].f.max + streams[j].f.min : 255);
    const hdr = new DataView((await e57Read(file, e57Logical(sc.fileOffset), 32)).buffer);   // 見出し 32 バイト: 種類・全体の長さ・データの先頭・索引の先頭
    if (hdr.getUint8(0) !== 1) throw new FormatError('E57 の点の区画の見出しが壊れています');
    let pos = e57Logical(Number(hdr.getBigUint64(16, true)));
    const q = sc.q, t = sc.t;
    // 【変更 0.1502】色の換算は点ごとに関数を作らず、走査ごとに 1 つ作る (r は組の中の点の番号)
    const cv = (j: number, r: number) => {
      if (j < 0) return 0;
      const v = streams[j].value(streams[j].vals[r]);
      // 【変更 0.769】colorLimits があれば、その下限を引いて上限との差で 0〜255 にする。0.766 までは欄の整数の範囲だけで割り、
      // センサーの白 (範囲の上限) まで暗くした
      const L = sc.cl && sc.cl[streams[j].f.name];
      if (L) return Math.max(0, Math.min(255, Math.round((v - L[0]) * 255 / (L[1] - L[0]))));
      return cmax(j) === 65535 ? v >> 8 : Math.min(255, Math.round(v * 255 / cmax(j)));
    };
    let emitted = 0;
    const emit = (n: number) => {
      for (let r = 0; r < n; r++) {
        const take = k === 1 || idx % k === 0;
        idx++;
        emitted++;
        if (!take) continue;
        if (iinv >= 0 && streams[iinv].value(streams[iinv].vals[r]) !== 0) { invalid++; continue; }
        const a = streams[ix].value(streams[ix].vals[r]), b = streams[iy].value(streams[iy].vals[r]), c = streams[iz].value(streams[iz].vals[r]);
        let x = a, y = b, z = c;
        if (!cart) { const ce = Math.cos(c); x = a * ce * Math.cos(b); y = a * ce * Math.sin(b); z = a * Math.sin(c); }
        if (q) {   // 走査の向き (四元数 w x y z)
          const [w, qx, qy, qz] = q;
          const tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x);
          x += w * tx + (qy * tz - qz * ty); y += w * ty + (qz * tx - qx * tz); z += w * tz + (qx * ty - qy * tx);
        }
        x += t[0]; y += t[1]; z += t[2];
        sp.add(x, y, z, cv(ir, r), cv(ig, r), cv(ib, r), ii >= 0 ? streams[ii].value(streams[ii].vals[r]) : 0, 0);
      }
      for (const s of streams) s.vals = s.vals.slice(n);
    };
    let buf = new Uint8Array(0);
    let ended = false;
    while (emitted < sc.count && !ended) {
      if (!o.alive()) return null;
      // 続きを 4 MB ずつ足す
      const more = await e57Read(file, pos, 4 * 1024 * 1024);   // 【0.952】読めない (移動・削除) ときは、壊れているとせずにそのまま知らせる
      if (!more.length) { ended = true; }
      else { const nb = new Uint8Array(buf.length + more.length); nb.set(buf); nb.set(more, buf.length); buf = nb; pos += more.length; }
      let off = 0;
      while (buf.length - off >= 4 && emitted < sc.count) {
        const pt = buf[off], plen = (buf[off + 2] | (buf[off + 3] << 8)) + 1;
        if (buf.length - off < plen) break;
        if (pt === 1) {   // データの組 (packet): 本数・各本の長さ・各本の中身
          const dv = new DataView(buf.buffer, buf.byteOffset + off, plen);
          const cnt = dv.getUint16(4, true);
          if (cnt !== streams.length) throw new FormatError('E57 の組の本数 ' + cnt + ' が見出しの項目数 ' + streams.length + ' と合いません');
          let p = 6 + 2 * cnt;
          for (let j = 0; j < cnt; j++) { const l = dv.getUint16(6 + 2 * j, true); streams[j].feed(buf.subarray(off + p, off + p + l)); p += l; }
          let ready = Infinity;
          for (const s of streams) if (s.f.kind !== 'int' || s.f.bits > 0) ready = Math.min(ready, s.vals.length);
          // 【変更 0.782】全部の項目が同じ値 (中身が無い) のときは、宣言の点の数を一度に並べず、6 万 5 千点ずつ並べて読む。0.760 までは
          // 宣言の点の数 (recordCount) の配列を一度に作り、表示の点の上限より大きな作業メモリーを使った (0.720 のレビューの E57 の定数の項目)
          if (ready === Infinity) {
            // 【修正 0.875】間引きで捨てる点は並べずに番号だけ進め、取る点だけを並べる (どの点も同じ値なので結果は同じ)。進み具合も知らせる。
            // 0.874 までは宣言の点の数だけ 1 点ずつ回したので、1 KB のファイルでも recordCount が 1 兆なら何時間も終わらず、進み具合も出なかった
            // (0.848 のレビュー B6)
            const lot = 65536;   // 一度に並べる点の数・画面に手を離す間隔
            let since = 0;
            while (emitted < sc.count) {
              const skip = k === 1 ? 0 : Math.min(sc.count - emitted, (k - idx % k) % k);
              idx += skip; emitted += skip;
              if (emitted >= sc.count) break;
              const step = k === 1 ? Math.min(lot, sc.count - emitted) : 1;
              for (const s of streams) s.vals = new Float64Array(step);
              emit(step);
              since += step;
              if (since < lot) continue;
              since = 0;
              if (!o.alive()) return null;
              o.progress(Math.min(1, idx / total), idx.toLocaleString('ja-JP') + ' / ' + total.toLocaleString('ja-JP') + ' 点 (走査 ' + (si + 1) + ' / ' + scans.length + ')');
              await o.yield();
            }
            if (!o.alive()) return null;
            ready = 0;
          }
          for (const s of streams) if (s.f.kind === 'int' && s.f.bits === 0) s.padTo(ready);   // 全部同じ値の項目は中身が無い
          ready = Math.min(ready, sc.count - emitted);
          if (ready > 0) emit(ready);
        }
        off += plen;
      }
      buf = buf.subarray(off);
      o.progress(Math.min(1, idx / total), idx.toLocaleString('ja-JP') + ' / ' + total.toLocaleString('ja-JP') + ' 点 (走査 ' + (si + 1) + ' / ' + scans.length + ')');
      await o.yield();
    }
    if (emitted < sc.count) throw new FormatError('E57 の点の列が途中で終わっています (' + emitted.toLocaleString('ja-JP') + ' / ' + sc.count.toLocaleString('ja-JP') + ' 点)');
  }
  if (invalid) notes.push('無効の印の付いた座標 ' + invalid.toLocaleString('ja-JP') + ' 点は描いていません');   // 【追加 0.689】X28
  if (images.length) notes.push('写真 ' + images.length + ' 枚が入っています (「写真」で見られます)');   // 【追加 0.1426】
  const ps = sp.finish(total, 'E57 (走査 ' + scans.length + ')', notes);
  if (ps && images.length) ps.images = images;
  return ps;
}

export const PointRead = {
  exts: Object.keys(EXT_FMT),
  // 【修正 0.948】拡張子は表そのものの名前だけを見る (x.constructor を点群と見ない)
  fmtOf(name: string): Fmt | null { const e = fileExt(name); return Object.hasOwn(EXT_FMT, e) ? EXT_FMT[e] : null; },
  async read(file: File, opts: ReadOpts = {}): Promise<PointSet | null> {
    const fmt = PointRead.fmtOf(file.name);
    if (!fmt) throw new UserError('対応していない点群の形式です');
    const o: PointCtx = { ...readerContext(opts.alive, opts.progress), cap: opts.cap || POINT_CAP };
    if (fmt === 'las') return readLas(file, o);
    if (fmt === 'laz') return readLaz(file, o);
    if (fmt === 'ply') return readPly(file, o);
    if (fmt === 'pcd') return readPcd(file, o);
    if (fmt === 'ptx') return readPtx(file, o);
    if (fmt === 'obj') return readObj(file, o);
    if (fmt === 'e57') return readE57(file, o);
    return readText(file, file.name, o);
  },
  lzf: lzfDecompress,
  /** 【追加 0.1426】E57 の写真の中身 (JPEG・PNG)。大きすぎれば断る */
  async e57Image(file: Blob, img: E57Image): Promise<Blob> {
    if (img.len > E57_IMAGE_BYTES) throw new UserError('写真が大きすぎます (' + mbText(img.len) + ')');
    const u8 = await e57Read(file as File, img.at, img.len);
    if (u8.length < img.len) throw new FormatError('E57 の写真が途中で切れています');
    return new Blob([u8 as BlobPart], { type: 'image/' + img.type });
  },
  // 文字の先頭が、点の並び (数が 3 つ以上の行が続く) に見えるか。csv・txt に「点群」を出すかの判定
  looksLikePoints(head: string): boolean {
    const lines = head.split(/\r?\n/).filter(l => l.trim() !== '').slice(0, 40);
    let ok = 0, total = 0;
    for (const l of lines.slice(1)) {         // 先頭は見出しや点数のことがあるので数えない
      total++;
      const t = l.trim().split(/[\s,;\t]+/);
      if (t.filter(isNum).length >= 3) ok++;
    }
    return total >= 2 && ok >= total * 0.8;
  }
};
