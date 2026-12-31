// 【追加 0.379】06-dwg.ts から分けた (中身は 0.378 のまま)。
import { FormatError } from '../../common/errors';   // 【追加 0.567】
import { kernelsF64, openKernels, takeResult, u16String, withKernels } from '../../common/wasm/kernels';   // 【追加 0.6341】【変更 0.11332】kernelsF64・u16String
import type { KernelsExports } from '../../common/wasm/kernels';
import { DWG_SECTION_BYTES } from '../../common/limits';   // 【追加 0.760】
import { ParseWarn } from '../common/model';
import { BaseDwgParser } from './base';
import { DwgHelpers } from './helpers';
// =================================================================================================
// ====== DWG R2007 の読み取り ======
/*! DWG R2007 (AC1021) の入れ物の読み方は LibreDWG (GPL-3.0 以降、Copyright (C) Free Software Foundation, Inc.) の decode_r2007.c をもとに実装した */
/*
 * DWG R2007 (AC1021) の形式を読む。
 * <p>
 * R2007 だけの入れ物の形を、LibreDWG の decode_r2007.c をもとに実装した:
 * (箇条書き)
 * ・0x80 のファイルの頭は Reed-Solomon の並べ替えで戻す (XOR の値ではない)
 * ・R2007 だけの LZ77 の展開 (バイトの並べ替えつき)
 * ・ページは 0x480 から始まる
 * ・システムのページは RS(255,239)、データのページは RS(255,251)
 * ・節の名前は UTF-16LE
 * (ここまで)
 * <p>
 * 図形・オブジェクトの書き方 (仕様書の 20 章):
 * (箇条書き)
 * ・種類は BS (bitshort) で持つ (OT ではない)
 * ・データの中に RL (ハンドルの前までのビット数) がある
 * ・文字列は TU (UTF-16LE)。T (コードページの文字) ではない
 * ・文字列はデータの終わりの側の別の流れ (文字列の流れ) に入れる (読むのは rust/kernels の cad/dwg/obj.rs)
 * ・図形の共通部分に materialFlags (BB) と shadowFlags (RC) がある
 * (ここまで)
 */
export class Dwg2007Parser extends BaseDwgParser { // mathacad/reader/dwg/Dwg2007Parser.java
  // 【追加 0.294】TypeScript のための値の宣言 (JS から推し量った型)
  declare fileBuffer: DataView<any>;
  declare data: Uint8Array<any>;
  declare pagesMap: Map<any, any>;
  declare sectionInfos: any[];
  declare objectMap: Map<any, any>;
  declare blockCtrl: bigint;
  declare layerCtrl: bigint;
  declare objectsData: Uint8Array<ArrayBuffer>;   // 読み始めるまでは null (読み始めてからしか使わない)
  // -------------------------------------------------------------------------------------------------
  constructor(buffer: ArrayBuffer) {
    super();
    this.parserName = 'Dwg2007Parser';   // 【追加 0.1512】読み飛ばしの記録に出す名前
    this.fileBuffer = new DataView(buffer);
    this.data = new Uint8Array(buffer);
    this.pagesMap = new Map();
    this.r7 = null;
    this.sectionInfos = [];
    this.objectMap = new Map();
    this.blockCtrl = 0n;   // 【変更 0.131】ハンドルは BigInt
    this.layerCtrl = 0n; // 【v0.91】

    // 【追加 0.134】用紙空間ブロックの「ハンドル → blocks{} のキー」。
    // parseBlocks() が埋め、parseLayoutInfos() が引く。
    this.psBlockKeyByHandle = new Map();
    this.objectsData = null!;
    this.ver = 21;
  }
  // -------------------------------------------------------------------------------------------------
  // 【変更 0.1561】parse() は BaseDwgParser に 1 つにした (R13〜R2000・R2004・R2007・R2010 で同じだった)
  // -------------------------------------------------------------------------------------------------
  // 【削除 0.11411】decodeRs (RS の並べ替え) と decompressR2007 (R2007 の LZ77 の展開) の確かめと呼び出しは rust/kernels の dwg/r2007.rs に
  //   移した (並べ替えと展開の芯は 0.6341 から cad/dwg/pages.rs)。0.11401 までの写しは tests/unit/ref/dwg-2007-pages-ts.ts
  /* 【追加 0.11411】ファイルを 1 回だけ置いた部品 (ファイルの頭・システムのページ・データの区画の読みに使い、読み終えたら放す) */
  declare r7: { k: KernelsExports; ptr: number; len: number } | null;
  r7k() {   // R2007 のファイルを載せた部品 (初めて使うときに起こす)
    if (!this.r7) {
      const k = openKernels(), len = this.data.length, ptr = k.alloc8(len) >>> 0;
      new Uint8Array(k.memory.buffer, ptr, len).set(this.data);
      this.r7 = { k, ptr, len };
    }
    return this.r7;
  }
  /* 【追加 0.11411】dwg/r2007.rs の状態 (1〜5) を誤りにする */
  static r7Error(st: number) {
    return new FormatError(['', 'DWG の節の大きさの記録が正しくありません', 'DWG の展開後の大きさの記録が正しくありません', 'DWG のページの表の位置がファイルの範囲の外です',
      'DWG の区画が大きすぎます', 'DWG のページがファイルの範囲の外です'][st] || 'DWG の R2007 の入れ物が読めません (' + st + ')');
  }
  /* 【追加 0.11332】部品を呼んで OUT_F64 を写して受け取る */
  static kernelF64(f: (k: KernelsExports, put: (b: Uint8Array) => { ptr: number; len: number }) => void): Float64Array {
    return withKernels((k, put) => { f(k, put); const F = kernelsF64(k).slice(); k.f64_free(); return F; });
  }
  // -------------------------------------------------------------------------------------------------
  // ---- R2007 のファイルの頭 ----
  override readFileHeader() {
    // 【追加 0.970】0x18 の SecurityType の 1 は「データを暗号化した」(パスワードの保護。仕様書 5.2 は R2004 の 4.1 と同じ)
    // 【変更 0.11361】印の読みは R2004 形式と同じ rust/kernels の dwg/maps.rs (dwg_r2004_head の 2 つ目)
    if (Dwg2007Parser.kernelF64((k, put) => { const d = put(this.data.subarray(0, 0xEC)); k.dwg_r2004_head(d.ptr, d.len); })[1]) throw DwgHelpers.encryptedError();
    // 【変更 0.11411】0x80 から 0x3D8 バイトの RS(3, 239) の並べ替え・圧縮後の長さ (24 バイト目の RL) が正なら 272 バイトへの展開と、
    //   ファイルの頭の値の読みは rust/kernels の cad/dwg/r2007.rs (dwg_r2007_head)。0.11332〜0.11401 は並べ替え・展開を JS から呼び、
    //   値の読みは cad/dwg/maps.rs の dwg_r2007_fh だった
    const R = this.r7k();
    const hs = R.k.dwg_r2007_head(R.ptr, R.len, DWG_SECTION_BYTES);
    if (hs) throw Dwg2007Parser.r7Error(hs);
    const H = kernelsF64(R.k).slice();
    R.k.f64_free();
    if (H[0]) throw new RangeError('Offset is outside the bounds of the DataView');
    const [, pMapOff, pMapC, pMapU, pMapCorr, secMapId, secMapC, secMapU, secMapCorr] = H;
    const pMapData = this.readSystemPage(pMapC, pMapU, pMapCorr, 0x480 + pMapOff);
    const P = Dwg2007Parser.kernelF64((k, put) => { const d = put(pMapData); k.dwg_r2007_pages(d.ptr, d.len, this.data.length); });
    // 【修正 0.1149】大きさが 0 以下のページ・ファイルの終わりより後ろのページで表を打ち切る (LibreDWG 0.15 の GHSA-pcp5 と同じ型。dwg_r2007_pages)
    for (let i = 1; i + 2 < P.length; i += 3) this.pagesMap.set(P[i], { s: P[i + 2], off: P[i + 1] });
    if (P[0]) throw new RangeError('Offset is outside the bounds of the DataView');
    const secMapPage = this.pagesMap.get(secMapId);
    if (!secMapPage) throw new FormatError("DWG の区画の表のページが見つかりません");   // 【追加 0.944】Q42-03
    const secMapData = this.readSystemPage(secMapC, secMapU, secMapCorr, secMapPage.off);
    // 名前は表の外でも置き場 (buffer) の中なら読む (0.11331 までの new Uint8Array(buffer, …) と同じ)
    const rest = new Uint8Array(secMapData.buffer, secMapData.byteOffset);
    let names = '';
    const F = Dwg2007Parser.kernelF64((k, put) => { const d = put(rest); k.dwg_r2007_secs(d.ptr, secMapData.byteLength, d.len); names = u16String(new Uint16Array(takeResult(k).buffer)); });
    let headerData = null; // 【重大バグ修正】ループ外のif(headerData)で参照するため、ここで宣言する
    let classData = null;
    let q = 2, at = 0;
    for (let i = 0; i < F[1]; i++) {
      // 【追加 0.970】区画の大きさと暗号化 (1 = パスワードで暗号化)。仕様書 5 の区画の表。【追加 0.1215】符号の形 4 = Reed-Solomon、1 = そのまま
      // 【重大バグ修正】名前の長さが 0 の空 (未使用) の項目はリストの終端ではなく飛ばす対象 (実データでこの後ろに AcDb:Header 等が続くことがある)
      const secSize = F[q], encrypted = F[q + 1] === 1, encoded = F[q + 2], sName = names.slice(at, at + F[q + 3]), cnt = F[q + 4];
      at += F[q + 3];
      q += 5;
      const pages = [];
      for (let k = 0; k < cnt; k++, q += 4) pages.push({ start: F[q], pId: F[q + 1], uSize: F[q + 2], cSize: F[q + 3] });   // 【追加 0.970】start は区画の中の位置
      const want = sName === "AcDb:AcDbObjects" || sName === "AcDb:Handles" || sName === "AcDb:Header" || sName === "AcDb:Classes";
      if (want && encrypted) throw DwgHelpers.encryptedError();   // 【追加 0.970】
      if (sName === "AcDb:AcDbObjects") this.objectsData = this.readDataSection(pages, secSize);
      else if (sName === "AcDb:Handles") DwgHelpers.parseHandlesSection(this.readDataSection(pages, secSize), this.objectMap);
      else if (sName === "AcDb:Header") headerData = this.readDataSection(pages, secSize);
      else if (sName === "AcDb:Classes") classData = this.readDataSection(pages, secSize);
      else if ((sName === "AcDb:SummaryInfo" || sName === "AcDb:AppInfo") && !encrypted) {
        // 【追加 0.1215】図面のプロパティと保存したアプリ。読めなくても図面は開く
        try { (this.infoSections ||= {})[sName === "AcDb:AppInfo" ? "app" : "summary"] = this.readDataSection(pages, secSize, encoded === 1); } catch (e) { ParseWarn.skip("Dwg2007Parser.infoSections", e); }
      }
    }
    if (F[0] === 2) throw new RangeError('Invalid typed array length: ' + F[F.length - 1]);
    if (F[0]) throw new RangeError('Offset is outside the bounds of the DataView');
    this.r7 = null;   // 【追加 0.11411】ファイルを置いた部品を放す (区画はすべて読んだ)
    // 【重大バグ修正】以前はblockCtrlを探すオブジェクトスキャンがif(headerData)の
    // 中に誤って入れ子になっており、AcDb:Headerセクションが読み取れない場合に
    // スキャン自体が実行されなかった(実データ: building.dwgでentities=0になる
    // 原因だった)。ヘッダー本体の解析(未使用のセンチネル検索)とは無関係な
    // ので、スキャンは常に実行する。
    if (headerData) {
      const hd = headerData;
      const sentinel = new Uint8Array([0xCF, 0x7B, 0x1F, 0x23, 0xFD, 0xDE, 0x38, 0xA9, 0x5F, 0x7C, 0x68, 0xB8, 0x4E, 0x6D, 0x33, 0x5F]);
      let sPos = DwgHelpers.findSentinel(hd, sentinel);
      if (sPos < 0) sPos = 0;
      else sPos += 16;
    }
    this.maintRelease = this.data[0x0B];
    this.headerVars = DwgHelpers.readHeaderVars(headerData, this.ver, this.maintRelease || 0, null);   // 【追加 0.970】
    this.readClasses(classData);
    // 【v0.91】LAYER_CONTROL(型 50)を探していなかったため、
    // R2007/R2010 では parseLayers() が起動すらできなかった。
    this.scanObjectTypes();
  }
  // -------------------------------------------------------------------------------------------------
  // 【変更 0.11411】ページの大きさ・RS(255,239) の並べ替え・展開は rust/kernels の dwg/r2007.rs (dwg_r2007_sys)
  readSystemPage(sComp: number | bigint, sUncomp: number | bigint, repeat: number | bigint, fileOff: number) {
    const R = this.r7k();
    const st = R.k.dwg_r2007_sys(R.ptr, R.len, Number(sComp), Number(sUncomp), Number(repeat), fileOff, DWG_SECTION_BYTES);
    if (st) throw Dwg2007Parser.r7Error(st);
    const n = kernelsF64(R.k)[0];
    R.k.f64_free();
    return takeResult(R.k).subarray(0, n);   // 展開しないときは RS で戻した塊の頭 (塊の残りは区画の表の名前の読みが見る)
  }
  // -------------------------------------------------------------------------------------------------
  // 【変更 0.970】ページを区画の中の位置 (start) に置く。0.969 までは並んだ順につなぎ、0 だけのページ (ファイルに書かれない) の後ろがずれた
  // 【変更 0.1215】raw = 符号なしで書いた区画 (区画の表の encoded が 1。AcDb:AppInfo など)。0.1214 までは使わなかった
  // 【変更 0.11411】ページを開く読み (表に無い・2 度目のページを飛ばす・大きさと位置の確かめ・RS(255,251)・展開・区画の中の位置に置く) は
  //   rust/kernels の cad/dwg/r2007.rs (dwg_r2007_data)。ここはページの一覧とページの表を数の並びで渡すだけ
  readDataSection(pages: { pId: number; cSize: number; uSize: number; start?: number }[], secSize = 0, raw = false) {
    const R = this.r7k(), k = R.k;
    const P = new Float64Array(pages.length * 4), M = new Float64Array(this.pagesMap.size * 2);
    pages.forEach((p, i) => { P.set([p.pId, p.cSize, p.uSize, p.start === undefined ? NaN : p.start], i * 4); });
    let i = 0;
    for (const [id, v] of this.pagesMap) { M[i++] = id; M[i++] = v.off; }
    const pp = k.alloc8(Math.max(8, P.byteLength)) >>> 0, mp = k.alloc8(Math.max(8, M.byteLength)) >>> 0;
    new Float64Array(k.memory.buffer, pp, P.length).set(P);
    new Float64Array(k.memory.buffer, mp, M.length).set(M);
    try {
      const st = k.dwg_r2007_data(R.ptr, R.len, pp, pages.length, mp, this.pagesMap.size, secSize, raw ? 1 : 0, DWG_SECTION_BYTES);
      if (st) throw Dwg2007Parser.r7Error(st);
      return takeResult(k) as Uint8Array<ArrayBuffer>;
    } finally { k.free8(pp, Math.max(8, P.byteLength)); k.free8(mp, Math.max(8, M.byteLength)); }
  }
  // -------------------------------------------------------------------------------------------------
  // 【削除 0.9851】createRawObjectReader (使う所が無かった)・createObjCtx。オブジェクトを開く読み (大きさ・型・文字列の流れ) は
  // 計算の部品 (rust/kernels の cad/dwg/obj.rs) に移した (BaseDwgParser.getObjectReaderAndType)
  // 【変更 0.1512】parseBlocks・parseModelSpaceEntities は BaseDwgParser に 1 つにした (R2004・R2007・R2010 で共通)
}
