// =================================================================================================
// 【追加 DWG を Rust へ 段 1 (0.9851)】DWG のオブジェクトの読みを計算の部品 (rust/kernels の dwg/bits.rs・dwg/obj.rs) で行う所。
// 計画 (作者の決定 2026-12-19): 読みは Rust だけ、TypeScript は読んだ値から物を作るだけ。直しは Rust の 1 か所で済むようにする。
// パーサー 1 つにつき部品を 1 つ起こし (openKernels)、オブジェクトの区画を 1 度だけ置く。読んだ結果は f64 の並び (dwg_rec_ptr) で受け取る。
// 部品の状態の値は、0.9811 までの TypeScript と同じ文の FormatError にする。
// =================================================================================================
import { FormatError } from '../../common/errors';
import { kernelsF64, openKernels, takeResult, u16String } from '../../common/wasm/kernels';   // 【変更 0.11331】u16String
import type { KernelsExports } from '../../common/wasm/kernels';
import type { DwgHandleRef } from './base';
import { trimEndChars } from '../../common/text/clip';

/* 【追加 0.9924】本体を読む読み手 (DwgPos のうち使う所) */
type BodyReader = { data: Uint8Array; position(): number; positionSet(p: number): void; endBit: number };
/* 【追加 0.11001】オブジェクトの読み手の区画と位置 (0.10962 までは DwgBitReader。読みは部品がするので、ここは位置を持って渡すだけ) */
export class DwgPos {
  readonly data: Uint8Array;
  readonly endBit: number;
  private pos: number;
  textDecoder: TextDecoder | null = null;   // R2004 までの文字の解読器 (DwgWasm.text が使う)
  constructor(data: Uint8Array, startBit = 0, endBit = data.length * 8) {
    this.data = data;
    this.pos = startBit;
    this.endBit = Math.min(endBit, data.length * 8);   // 0.10962 までの DwgBitReader と同じく、データの長さを超えない
  }
  position() { return this.pos; }   // 今の位置 (ビット)
  positionSet(p: number) { this.pos = p; }   // 今の位置を替える
  /* 1 ビット進む (R2007 の文字列の流れの印)。区画の外なら 0.10962 までの readBit と同じ文の FormatError */
  skipBit() {
    if (this.pos >= this.endBit || this.pos < 0) throw new FormatError('DWG の記録が区画の終わりを越えています');
    this.pos++;
  }
}
const UTF16 = new TextDecoder('utf-16le');

const MESSAGES = [
  '',
  'DWG の記録が区画の終わりを越えています',
  'MC: 継続バイトが多すぎます',
  'DWG のオブジェクトの大きさの記録が正しくありません',
  'DWG のオブジェクトの位置がオブジェクトの区画の外です',
  'DWG のオブジェクトのハンドルの流れの大きさの記録が正しくありません',
];

/* 【追加 0.10722】HATCH の数の確かめの名前 (dwg/ent.rs の hatch_count の番号) */
const HATCH_WHAT = ['境界', '頂点', '辺', '結び目', '制御点', 'フィットポイント', 'グラデーションの色', '模様の線', '破線'];
export class DwgWasm {   // DWG のビット読みの部品と、置いた中身・受け渡しの置き場
  readonly k: KernelsExports;
  readonly data: Uint8Array;
  private rec: Float64Array;
  private args: Float64Array;
  private readonly recP: number;
  private readonly argP: number;
  private mtextOf: unknown = undefined;   // 拡張データを控える型を作った元 (classMap。まだ渡していなければ undefined)。変われば作り直す

  constructor(data: Uint8Array) {
    const n = data.length;   // 区画が無い (undefined) ときは、0.9811 までの DwgHelpers.objectSize と同じ TypeError になる
    this.data = data;
    const k = this.k = openKernels();
    const p = k.alloc8(n) >>> 0;   // 先に場所を取る (取るときにメモリーが伸びると、先に読んだ buffer は使えなくなる)
    new Uint8Array(k.memory.buffer, p, n).set(data);
    k.dwg_obj_set(p, n);
    this.argP = k.alloc8(16 * 8) >>> 0;
    this.recP = k.dwg_rec_ptr() >>> 0;
    this.rec = new Float64Array(k.memory.buffer, this.recP, 64);
    this.args = new Float64Array(k.memory.buffer, this.argP, 16);
  }
  /* 結果の並び (部品のメモリーが伸びたら見直す) */
  R(): Float64Array {
    if (this.rec.buffer !== this.k.memory.buffer) {
      this.rec = new Float64Array(this.k.memory.buffer, this.recP, 64);
      this.args = new Float64Array(this.k.memory.buffer, this.argP, 16);
    }
    return this.rec;
  }
  static error(st: number, R?: Float64Array): Error {   // 部品の状態の番号を誤りに直す
    if (st === 11) return new RangeError('複数行の属性の注釈の尺度の版が正しくありません');   // 【追加 0.10821】0.10802 までの dwg-annot.ts と同じ文
    if (st === 12) return new RangeError('複数行の属性の段の数が正しくありません: ' + (R ? R[42] : NaN));   // 【追加 0.10821】
    if (st === 6) return new RangeError('LWPOLYLINE の件数が大きすぎます');   // 【追加 0.9921】0.9873 までの TypeScript と同じ RangeError
    if (st === 7) return new RangeError('SPLINE の件数が大きすぎます');   // 【追加 0.10642】
    return new FormatError(MESSAGES[st] || ('DWG の読み取りの部品の状態が正しくありません (' + st + ')'));
  }
  /* rec[at..at+5] のハンドル (code が負なら null) */
  static ref(R: Float64Array, at: number): DwgHandleRef | null {
    const code = R[at];
    if (code < 0) return null;
    const v = R[at + 1];
    return { code, offset: v >= 0 ? BigInt(v) : (BigInt(R[at + 2]) << 80n) | (BigInt(R[at + 3]) << 40n) | BigInt(R[at + 4]) };
  }
  /* 拡張データを控える型 (クラス番号を寄せると MTEXT = 44 になる生の番号) を部品に渡す */
  setMtextTypes(classMap: Map<number, number> | null | undefined) {
    if (this.mtextOf === (classMap ?? null)) return;
    this.mtextOf = classMap ?? null;
    const t = [44, 45];   // 45 = LEADER (拡張データの DSTYLE の上書き)
    if (classMap) for (const [raw, c] of classMap) if (raw >= 500 && c === 44) t.push(raw);
    const p = this.k.alloc8(t.length * 4) >>> 0;
    new Int32Array(this.k.memory.buffer, p, t.length).set(t);
    this.k.dwg_obj_mtext_types(p, t.length);
    this.k.free8(p, t.length * 4);
  }
  /* オブジェクトを開く (dwg_obj_open)。止まれば FormatError */
  open(offset: number, mode: number): Float64Array {
    const st = this.k.dwg_obj_open(offset, mode);
    if (st) throw DwgWasm.error(st);
    return this.R();
  }
  /* 図形の共通の見出し (dwg_ent_head)。止まれば FormatError */
  head(pos: number, end: number, ver: number, flags: number, gfxMax: number): Float64Array {
    const st = this.k.dwg_ent_head(pos, end, ver, flags, gfxMax);
    if (st) throw DwgWasm.error(st);
    return this.R();
  }
  /* 図形の共通のハンドル (dwg_ent_handles)。止まっても結果 (読めた所まで) を返し、状態は戻り値で */
  handles(pos: number, end: number, ver: number, a: number[]): number {
    this.R();
    this.args.set(a);
    return this.k.dwg_ent_handles(pos, end, ver, this.argP);
  }
  /* 【追加 0.10961】XRECORD の群コードと値の並び (dwg_xrec)。読み手の位置からで、位置は動かさない。max 個まで (読み捨てる群コードも数える)。
   * has = 中身があった、F = 項目ごとに 群コード・種類 (1 文字・2 数)・値 (文字は b の位置)・長さ、n = 項目の数、st = 止まった状態 */
  xrec(r: BodyReader, uni: boolean, max: number): { has: boolean; F: Float64Array; n: number; st: number; b: Uint8Array } {
    if (r.data !== this.data) throw new Error('DwgWasm.xrec: 読み手のデータが部品に置いた区画と違います');
    const st = this.k.dwg_xrec(r.position(), r.endBit, uni ? 1 : 0, max);
    const R = this.R(), n = R[9];
    return { has: R[8] === 1, F: kernelsF64(this.k).slice(0, 4 * n), n, st, b: this.takeBytes() };
  }
  /* 【追加 0.10953】クラスの表の項目 (dwg_classes)。本体は部品に置いたデータの start〜end、文字の流れ sr があればそこから TU で。
   * F = 項目ごとに 番号・名前の種類・位置・長さ (text で開く)、n = 読めた項目の数、st = 止まった状態 (止まる前の項目は F にある)、b = 名前のバイト */
  classes(start: number, end: number, sr: BodyReader | null, ver: number): { F: Float64Array; n: number; st: number; b: Uint8Array } {
    if (sr && sr.data !== this.data) throw new Error('DwgWasm.classes: 読み手のデータが部品に置いた区画と違います');
    const st = this.k.dwg_classes(start, end, sr ? sr.position() : NaN, sr ? sr.endBit : 0, ver);
    const n = this.R()[8];
    return { F: kernelsF64(this.k).slice(0, 4 * n), n, st, b: this.takeBytes() };
  }
  /* 【追加 0.11331】クラスの表の全部 (dwg_classes_all)。部品に置いたデータが AcDb:Classes の区画。F = (0 名前の表・1 クラスの表, 番号, 字数) を
   * 入れる順に、S = 名前 (大文字) を続けたもの、st = 0 知らせ無し・-1 見出しが区画の外・正 = 項目の読みが止まった状態 */
  classesAll(ver: number, maint: number, label: string): { F: Float64Array; S: string; st: number } {
    const lb = Math.max(8, label.length * 2), lp = this.k.alloc8(lb) >>> 0;
    try {
      const L = new Uint16Array(this.k.memory.buffer, lp, label.length);
      for (let i = 0; i < label.length; i++) L[i] = label.charCodeAt(i);
      const st = this.k.dwg_classes_all(ver, maint, lp, label.length);
      const F = kernelsF64(this.k).slice();
      const b = this.takeBytes();
      return { F, S: u16String(new Uint16Array(b.buffer, b.byteOffset, b.byteLength >> 1)), st };
    } finally { this.k.free8(lp, lb); }
  }
  /* 【追加 0.10952】図形の中の形 (ACIS、dwg_acis)。読み手の位置は読み終えた所へ動かす。kind は 0 空・1 SAT の文字 (隠しを戻したバイト)・2 SAB・
   * 3 知らない版。止まれば投げる (合計の上限を越えたら RangeError) */
  acis(r: BodyReader, start: number, ds: number, max: number): { kind: number; b: Uint8Array } {
    if (r.data !== this.data) throw new Error('DwgWasm.acis: 読み手のデータが部品に置いた区画と違います');
    const st = this.k.dwg_acis(r.position(), r.endBit, start, ds, max);
    const R = this.R(), kind = R[8];
    r.positionSet(R[1]);
    const b = this.takeBytes();
    if (st === 13) throw new RangeError('ACIS が大きすぎる');   // 0.10951 までの _inlineAcis と同じ文
    if (st) throw DwgWasm.error(st);
    return { kind, b };
  }
  /* 【追加 0.10951】図形のハンドルの区画の続きから n 個のハンドルを読む (dwg_hseq)。読み手の位置は読み終えた所 (止まったときは止まった所) へ動かす。
   * F = 読めたハンドル (5 つの数ずつ、ref で開く)、got = 読めた数、st = 止まった状態、over = room の確かめで外れた (何も読まない) */
  hseq(r: BodyReader, n: number, room = false): { F: Float64Array; got: number; st: number; over: boolean } {
    if (r.data !== this.data) throw new Error('DwgWasm.hseq: 読み手のデータが部品に置いた区画と違います');
    this.k.dwg_hseq(r.position(), r.endBit, n, room ? 1 : 0);
    const R = this.R(), got = R[9];
    r.positionSet(R[1]);
    return { F: kernelsF64(this.k).slice(0, 5 * got), got, st: R[10], over: R[11] === 1 };
  }
  /* 【追加 0.10891】表のオブジェクトの共通の見出し (dwg_obj_tbl_head)。読み手の位置は読み終えた所へ動かす (止まったときも)。
   * 止まっても結果 (読めた所まで、ds は REC[2]) を返し、状態は st で (投げるのは呼ぶ側) */
  tblHead(r: BodyReader, ver: number, flags: number): { R: Float64Array; st: number } {
    if (r.data !== this.data) throw new Error('DwgWasm.tblHead: 読み手のデータが部品に置いた区画と違います');
    const st = this.k.dwg_obj_tbl_head(r.position(), r.endBit, ver, flags);
    const R = this.R();
    r.positionSet(R[1]);
    return { R, st };
  }
  /* 【追加 0.10892】表のオブジェクトを 1 回で読む (dwg/tbl.rs の dwg_tbl): 共通の見出し・種類ごとのデータ・ハンドルの区画のハンドル。
   * 本体の読み手の位置は読み終えた所へ動かす。止まっても結果 (読めた所まで) を返し、状態は st で。名前などのバイトは b (RESULT) */
  tbl(kind: number, info: { reader: BodyReader; stringReader: BodyReader | null; handleReader: BodyReader | null; dsAlreadyConsumed: boolean; selfHandleAndEedConsumed: boolean; start: number; ds: number }, ver: number): { R: Float64Array; st: number; b: Uint8Array } {
    const r = info.reader, sr = info.stringReader, hr = info.handleReader;
    if (r.data !== this.data || (sr && sr.data !== this.data) || (hr && hr.data !== this.data)) throw new Error('DwgWasm.tbl: 読み手のデータが部品に置いた区画と違います');
    const flags = (info.dsAlreadyConsumed ? 1 : 0) | (info.selfHandleAndEedConsumed ? 2 : 0);
    const st = this.k.dwg_tbl(kind, r.position(), r.endBit, ver, flags, sr ? sr.position() : NaN, sr ? sr.endBit : 0,
      hr ? hr.position() : NaN, hr ? hr.endBit : 0, info.start ?? NaN, info.ds ?? NaN);
    const R = this.R();
    r.positionSet(R[1]);
    return { R, st, b: this.takeBytes() };
  }
  /* 【追加 0.9871】図形ごとの本体 (dwg_ent_body)。読み手の位置は読み終えた所へ動かす (止まったときも)。止まれば FormatError */
  body(kind: number, r: BodyReader, ver: number): Float64Array {
    if (r.data !== this.data) throw new Error('DwgWasm.body: 読み手のデータが部品に置いた区画と違います');
    const st = this.k.dwg_ent_body(kind, r.position(), r.endBit, ver);
    const R = this.R();
    r.positionSet(R[1]);
    if (st) throw DwgWasm.error(st);
    return R;
  }
  /* 【追加 0.9924】文字の流れも使う図形の本体 (dwg_ent_body_s)。r と sr (無ければ null) の位置を読み終えた所へ動かす。文字のバイトは RESULT */
  bodyS(kind: number, r: BodyReader, sr: BodyReader | null, ver: number): Float64Array {
    if (r.data !== this.data || (sr && sr.data !== this.data)) throw new Error('DwgWasm.bodyS: 読み手のデータが部品に置いた区画と違います');
    const st = this.k.dwg_ent_body_s(kind, r.position(), r.endBit, ver, sr ? sr.position() : NaN, sr ? sr.endBit : 0);
    const R = this.R();
    r.positionSet(R[1]);
    if (sr) sr.positionSet(R[63]);
    if (st === 8) throw new RangeError('MULTILEADER の数が正しくありません: ' + R[40]);
    if (st === 9) throw new RangeError('HATCH: ' + HATCH_WHAT[R[41]] + ' の数が正しくない (' + R[40] + ')');   // 【追加 0.10722】0.10721 までの dwg-hatch.ts と同じ文
    if (st === 10) throw new RangeError('HATCH: 辺の種類が正しくない (' + R[40] + ')');   // 【追加 0.10721】0.10662 までの dwg-annot.ts と同じ文
    // 【追加 0.11002】スプラインの辺の次数が制御点の数以上 (制御点の外を見る)。0.11001 までの dwg-hatch.ts の splineEdgePoints が出した TypeError と同じ文
    if (st === 14) throw new TypeError("Cannot read properties of undefined (reading 'x')");
    if (st) throw DwgWasm.error(st);
    return R;
  }
  /* 【追加 0.9924】R[at] の種類の文字を b (RESULT) から作る。1 は r の文字コード (無ければ windows-1252 を r に置く。readText と同じ)、2 は UTF-16LE (readTU と同じ) */
  static text(R: Float64Array, at: number, b: Uint8Array, r: { textDecoder: TextDecoder | null }): string {
    const k = R[at], len = R[at + 2];
    if (k === 0 || len <= 0) return '';
    const bytes = b.subarray(R[at + 1], R[at + 1] + len);
    if (k === 2) return UTF16.decode(bytes).replaceAll('\0', '');
    if (!r.textDecoder) r.textDecoder = new TextDecoder('windows-1252');
    return trimEndChars(r.textDecoder.decode(bytes), '\0');
  }
  /* 部品の RESULT (代理図形・拡張データのバイト) を写して受け取る */
  takeBytes(): Uint8Array { return takeResult(this.k); }
  /* 【変更 0.10962】RESULT の拡張データの項目 (部品の eed_decode の形) を n 個、at から読む。0.10961 までは塊を返し DwgHelpers.decodeEed が読んだ */
  static eedItems(b: Uint8Array, at: number, n: number): { code: number; value: string }[] {
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const out: { code: number; value: string }[] = [];
    for (let i = 0; i < n; i++) {
      const code = dv.getInt32(at, true), kind = b[at + 4];
      at += 5;
      if (kind === 2) { out.push({ code, value: String(dv.getFloat64(at, true)) }); at += 8; continue; }
      const len = dv.getUint32(at, true);
      at += 4;
      let str = '';
      if (kind === 1) { for (let k = 0; k < len; k++) str += String.fromCharCode(dv.getUint16(at + k * 2, true)); at += len * 2; }
      else { for (let k = 0; k < len; k++) str += String.fromCharCode(b[at + k]); at += len; }
      out.push({ code, value: str });
    }
    return out;
  }
}
