// 【追加 0.379】06-dwg.ts から分けた (中身は 0.378 のまま)。
import { FormatError } from '../common/errors';   // 【追加 0.567】
import { kernelsF64, takeResult, u16String, withKernels } from '../common/kernels';   // 【追加 0.6341】【変更 0.11332】kernelsF64・u16String
import type { KernelsExports } from '../common/kernels';
import { DWG_SECTION_BYTES } from '../common/limits';   // 【追加 0.760】
import { ParseWarn } from './model';
import { BaseDwgParser } from './dwg-base';
import { DwgHelpers } from './dwg-helpers';
// =================================================================================================
// ====== DWG R2007 の読み取り ======
/**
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
 * ・文字列はデータの終わりの側の別の流れ (文字列の流れ) に入れる (下の readObject で読む)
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
  // ==== R2007 の入れ物の形 ====
  // ---- RS の並べ替えを戻す ----
  /**
   * Reed-Solomon の並べ替えを戻す (誤りの訂正はしない。バイトを並べ替えるだけ)。
   * dst[i × size + j] = src[i + j × blocks]
   */
  static decodeRs(src: Uint8Array, blocks: number, size: number) {
    // 【追加 0.760】節の大きさの記録を信じて 2 GB 近くを確保・並べ替えしない
    if (!(blocks >= 0 && size > 0 && blocks * size <= DWG_SECTION_BYTES)) throw new FormatError('DWG の節の大きさの記録が正しくありません');
    // 【変更 0.6341】並べ替えは rust/kernels (WebAssembly) の dwg_rs で行う (0.6340 までの TypeScript をそのまま写した)
    return withKernels((k, put) => { const d = put(src); k.dwg_rs(d.ptr, d.len, blocks, size); return takeResult(k); });
  }
  // -------------------------------------------------------------------------------------------------
  // ---- R2007 の展開 (LibreDWG の decode_r2007.c から移した) ----
  /**
   * R2007 だけの LZ77 の展開 (バイトの並べ替えつき)。
   * LibreDWG の decode_r2007.c の decompress_r2007() をそのまま移した。
   * <p>
   * 読む位置 (si) と書く位置 (di) は数の変数で持ち、C のポインターの進め方をまねる。
   */
  static decompressR2007(src: Uint8Array, dstSize: number) {
    if (!(dstSize >= 0) || dstSize > DWG_SECTION_BYTES || dstSize > src.length * 1024 + 65536) throw new FormatError('DWG の展開後の大きさの記録が正しくありません');   // 【追加 0.760】
    // 【変更 0.6341】展開は rust/kernels (WebAssembly) の dwg_r2007 で行う (0.6340 までの TypeScript をそのまま写した。範囲の外を読んだときの
    //   振る舞い (ビット演算では 0、写す元の位置は NaN で 0 を書く) も同じ)。TS より約 2 倍速い (reports/WASM化の再検討3_6341.md)
    return withKernels((k, put) => { const d = put(src); k.dwg_r2007(d.ptr, d.len, dstSize); return takeResult(k); });
  }
  /** 【追加 0.11332】部品を呼んで OUT_F64 を写して受け取る */
  static kernelF64(f: (k: KernelsExports, put: (b: Uint8Array) => { ptr: number; len: number }) => void): Float64Array {
    return withKernels((k, put) => { f(k, put); const F = kernelsF64(k).slice(); k.f64_free(); return F; });
  }
  // -------------------------------------------------------------------------------------------------
  // ---- R2007 のファイルの頭 ----
  override readFileHeader() {
    // 【追加 0.970】0x18 の SecurityType の 1 は「データを暗号化した」(パスワードの保護。仕様書 5.2 は R2004 の 4.1 と同じ)
    // 【変更 0.11361】印の読みは R2004 形式と同じ rust/kernels の dwg_maps.rs (dwg_r2004_head の 2 つ目)
    if (Dwg2007Parser.kernelF64((k, put) => { const d = put(this.data.subarray(0, 0xEC)); k.dwg_r2004_head(d.ptr, d.len); })[1]) throw DwgHelpers.encryptedError();
    // 0x80 から 0x3D8 バイトを読む
    // RS の並べ替えを戻す (blocks = 3、size = 239 で 717 バイト)
    const rsDec = Dwg2007Parser.decodeRs(this.data.subarray(0x80, 0x80 + 0x3D8), 3, 239);
    // 戻したデータの初めの 32 バイト:
    // seqCrc (8)・seqKey (8)・comprCrc (8)・comprLen (4)・len2 (4)
    const hdr = new DataView(rsDec.buffer, rsDec.byteOffset, rsDec.byteLength);
    const compL = hdr.getInt32(24, true);
    const fhData = compL > 0 ? Dwg2007Parser.decompressR2007(rsDec.subarray(32, 32 + compL), 272) : rsDec.subarray(32, 304);
    // 【変更 0.11332】ファイルの頭の値・ページの表・区画の表の読みは rust/kernels の dwg_maps.rs (dwg_r2007_fh・dwg_r2007_pages・dwg_r2007_secs) に
    //   移した。ここはページを開いて区画を組み立てるだけ。0.11331 までの写しは tests/unit/ref/dwg-2007-maps-ts.ts
    const H = Dwg2007Parser.kernelF64((k, put) => { const d = put(fhData); k.dwg_r2007_fh(d.ptr, d.len); });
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
  readSystemPage(sComp: number | bigint, sUncomp: number | bigint, repeat: number | bigint, fileOff: number) {
    const peSize = ((Number(sComp) + 7) & ~7) * Number(repeat);
    const bc = Math.floor((peSize + 238) / 239);
    const rsSize = (bc * 255 + 7) & ~7;
    if (!(fileOff >= 0x480 && fileOff < this.data.length)) throw new FormatError('DWG のページの表の位置がファイルの範囲の外です');   // 【追加 0.1149】
    const rsData = this.data.subarray(fileOff, fileOff + rsSize);
    const peData = Dwg2007Parser.decodeRs(rsData, bc, 239);
    return Number(sComp) < Number(sUncomp) ? Dwg2007Parser.decompressR2007(peData.subarray(0, Number(sComp)), Number(sUncomp)) : peData.subarray(0, Number(sUncomp));
  }
  // -------------------------------------------------------------------------------------------------
  // 【変更 0.970】ページを区画の中の位置 (start) に置く。0.969 までは並んだ順につなぎ、0 だけのページ (ファイルに書かれない) の後ろがずれた
  // 【変更 0.1215】raw = 符号なしで書いた区画 (区画の表の encoded が 1。AcDb:AppInfo など)。0.1214 までは使わなかった
  readDataSection(pages: { pId: number; cSize: number; uSize: number; start?: number }[], secSize = 0, raw = false) {
    const bufs: { data: Uint8Array; start: number }[] = [];
    let tot = 0;
    // 【修正 0.948】同じページを何度も並べた区画は 1 度だけ読み、つないだ大きさを DWG_SECTION_BYTES で抑える (0802 のレビューの C8 の (b) の残り)。
    // 記録の圧縮後の大きさがファイルに残る分より大きいページも断る (0.946 までは記録どおりに Reed-Solomon の表を確保した)
    const used = new Set<number>();
    for (const p of pages) {
      const phys = this.pagesMap.get(p.pId);
      if (!phys) continue;
      if (used.has(p.pId)) continue;   // 二度目は読まない
      used.add(p.pId);
      if (!(p.uSize >= 0 && p.cSize >= 0) || tot + p.uSize > DWG_SECTION_BYTES) throw new FormatError('DWG の区画が大きすぎます');
      const peSize = (p.cSize + 7) & ~7;
      const bc = Math.floor((peSize + 250) / 251);
      const rsSize = (bc * 255 + 7) & ~7;
      if (!(phys.off >= 0x480) || phys.off + peSize > this.data.length) throw new FormatError('DWG のページがファイルの範囲の外です');   // 【変更 0.1149】負の位置も
      const peData = raw ? this.data.subarray(phys.off, phys.off + peSize) : Dwg2007Parser.decodeRs(this.data.subarray(phys.off, phys.off + rsSize), bc, 251);
      const d = p.cSize < p.uSize ? Dwg2007Parser.decompressR2007(peData.subarray(0, p.cSize), p.uSize) : peData.subarray(0, p.uSize);
      bufs.push({ data: d, start: p.start === undefined ? NaN : p.start });
      tot += d.length;
    }
    return DwgHelpers.assemblePages(bufs, secSize);
  }
  // -------------------------------------------------------------------------------------------------
  // 【削除 0.9851】createRawObjectReader (使う所が無かった)・createObjCtx。オブジェクトを開く読み (大きさ・型・文字列の流れ) は
  // 計算の部品 (rust/kernels の dwg_obj.rs) に移した (BaseDwgParser.getObjectReaderAndType)
  // 【変更 0.1512】parseBlocks・parseModelSpaceEntities は BaseDwgParser に 1 つにした (R2004・R2007・R2010 で共通)
}
