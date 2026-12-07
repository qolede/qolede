// 【追加 0.379】06-dwg.ts から分けた (中身は 0.378 のまま)。
import { FormatError } from '../common/errors';   // 【追加 0.567】
import { ParseWarn } from './model';
import { DwgR2004Container } from './dwg-container';   // 【変更 0.1512】入れ物の読みは R2004 と共通
import { DwgBitReader } from './dwg-bits';
import { DwgHelpers } from './dwg-helpers';
import { readAcDsSolids } from './dwg-acds';   // 【追加 0.1090】
// =================================================================================================
// ====== DWG R2010 Parser ======
/**
 * Parser for DWG R2010+ (AC1024/AC1027/AC1032) file format.
 * <p>
 * The R2010+ format shares the same container format as R2004 (encrypted file header,
 * section pages, LZ77 compression), but differs in object-level encoding:
 * <ul>
 *   <li>Object data split into 3 streams: data, string, handle</li>
 *   <li>Strings are TU (UTF-16LE), not T (codepage-encoded)</li>
 *   <li>Handle stream position computed from object end (not from RL data size)</li>
 *   <li>Object type uses OT encoding (2-bit prefix + 1/2 bytes), not BS</li>
 *   <li>Additional fields: materialFlags, shadowFlags, visualStyle handles</li>
 * </ul>
 */
export class Dwg2010Parser extends DwgR2004Container { // mathacad/reader/dwg/Dwg2010Parser.java
  // 【追加 0.294】TypeScript のための値の宣言 (JS から推し量った型)
  declare objectMap: Map<any, any>;
  declare blockCtrl: bigint;
  declare layerCtrl: bigint;
  declare objectsData: Uint8Array<ArrayBuffer>;   // 読み始めるまでは null (読み始めてからしか使わない)
  declare isR2013: boolean;
  // -------------------------------------------------------------------------------------------------
  constructor(buffer: ArrayBuffer) {
    super();
    this.parserName = 'Dwg2010Parser';   // 【追加 0.1512】読み飛ばしの記録に出す名前
    this.fileBuffer = new DataView(buffer);
    this.data = new Uint8Array(buffer);
    this.sectionPages = [];
    this.objectMap = new Map();
    this.blockCtrl = 0n;   // 【変更 0.131】ハンドルは BigInt
    this.layerCtrl = 0n; // 【v0.91】
    this.psBlockHandles = [];
    // 【追加 0.134】用紙空間ブロックの「ハンドル → blocks{} のキー」。
    // parseBlocks() が埋め、parseLayoutInfos() が引く。
    this.psBlockKeyByHandle = new Map();
    this.objectsData = null!;
    this.isR2013 = false;
  }
  // -------------------------------------------------------------------------------------------------
  parse() {
    this.readFileHeader();
    const blocks = this.parseBlocks();
    const entities = this.parseModelSpaceEntities();
    const drawOrder = this.applySortents(entities, blocks);   // 【追加 0.1184】描く順
    this.applyXclips(entities, blocks);   // 【追加 0.1185】ブロックの切り抜き
    this.applyWipeoutFrame(entities, blocks);   // 【追加 0.1341】WIPEOUT の枠 (WIPEOUTVARIABLES)
    // 【変更 0.134】第 3 引数はこれまで常に空の Map だった。
    // LAYOUT から読んだシート名・タブ順をここで渡す。
    return this.withFileInfo(this.attachGeoData(DwgHelpers.finishDocument(entities, blocks,
      this.parseLayoutInfos(this.psBlockKeyByHandle),
      this.psBlockHandles, this.objectMap, this.parseLayers(), DwgHelpers.applyLtScale(this.parseLineTypes(), this.headerVars?.ltScale), this.headerVars), drawOrder));   // 【変更 0.1215】図面のプロパティを付ける   // 【変更 0.1212】ヘッダーの変数も渡す   // 【変更 0.970】全体の線種の尺度
  }
  // -------------------------------------------------------------------------------------------------
  // ---- Container Format (Chapter 4, same as R2004) ----
  // 【変更 0.1512】ファイルの頭・ページの表・区画の表の読みは R2004 と共通 (DwgR2004Container)
  readFileHeader() {
    const vStr = String.fromCharCode(...this.data.subarray(0, 6));
    this.isR2013 = (vStr === "AC1027" || vStr === "AC1032");
    this.ver = parseInt(vStr.slice(4), 10);
    this.maintRelease = this.data[0x0B];
    const secMapData = this.readContainerMaps();
    const secs = this.readDataSections(secMapData, ["AcDb:AcDbObjects", "AcDb:Handles", "AcDb:Header", "AcDb:Classes", "AcDb:AcDsPrototype_1b"]);
    // 【追加 0.1090】R2013 以降は立体の形 (ACIS) がデータの保管庫にある
    const acds = secs.get("AcDb:AcDsPrototype_1b");
    if (acds && this.ver >= 27) { try { this.acdsSolids = readAcDsSolids(acds); } catch (e) { ParseWarn.skip('Dwg2010Parser.acds', e); } }
    this.readInfoSections(secMapData);   // 【追加 0.1215】図面のプロパティと保存したアプリ
    const objs = secs.get("AcDb:AcDbObjects");
    if (objs) this.objectsData = objs;
    const handles = secs.get("AcDb:Handles");
    if (handles) DwgHelpers.parseHandlesSection(handles, this.objectMap);
    const headerData = secs.get("AcDb:Header") || null;
    const classData = secs.get("AcDb:Classes") || null;
    // 【変更 0.1512】0.1511 まではここでヘッダーの区画の印 (sentinel) を探していたが、見つけた位置を使っていなかったので外した
    if (headerData) this.headerVars = DwgHelpers.readHeaderVars(headerData, this.ver, this.maintRelease || 0, null);   // 【追加 0.970】
    this.readClasses(classData);
    // 【v0.91】LAYER_CONTROL(型 50)を探していなかったため、
    // R2007/R2010 では parseLayers() が起動すらできなかった。
    this.scanObjectTypes();
  }
  // -------------------------------------------------------------------------------------------------
  createObjCtx(byteOffset: number) {
    // 【重大バグ修正】2007版と同じ理由で、無効なbyteOffset(undefined/NaN)は
    // 無限ループを引き起こすため、事前に検出して例外を投げる
    if (!Number.isInteger(byteOffset) || byteOffset < 0) {
      throw new FormatError("createObjCtx: 無効なbyteOffset(" + byteOffset + ")");
    }
    // 【修正 0.1145】大きさ (MS) は 3 語まで (DwgHelpers.objectSize)。0.1144 までは 0x8000 の立った語が続く限り読み進み、全部のハンドルで
    // 区画の終わりまで数え直した (LibreDWG 0.15 の GHSA-w5cw・qr3r と同じ「2 乗に重くなる」型)
    let [size, pos] = DwgHelpers.objectSize(this.objectsData, byteOffset);
    let handleStreamBits = 0,
      hShift = 0,
      b;
    do {
      // 【修正 0.1145】ハンドルの流れのビット数 (MC) は 5 バイト (35 ビット) まで。0.1144 までは 0x80 が続く限り読み進んだ (大きさの MS と同じ)
      if (hShift >= 35) throw new FormatError('DWG のオブジェクトのハンドルの流れの大きさの記録が正しくありません');
      b = this.objectsData[pos++];
      handleStreamBits |= (b & 0x7F) << hShift;
      hShift += 7;
    } while (b & 0x80);
    const dataStartBit = pos * 8,
      bitsize = size * 8 - handleStreamBits;
    const handleStartBit = dataStartBit + bitsize;
    // 【重大バグ修正】以前は境界チェックを一切行わずhsBitのビットを読んで
    // いたため、bitsizeが実際のオブジェクトサイズと矛盾する場合に範囲外の
    // ビット位置を参照し、文字列ストリームの範囲が不正になっていた(実データ:
    // architectural_example-imperial.dwgでブロック名が"*U"のように途中で
    // 切れる原因になっていた)。mathacad Dwg2010Parser.java の完全な
    // 境界チェックを移植する。
    let strStart = handleStartBit,
      strEnd = handleStartBit;
    const hsBit = handleStartBit - 1;
    const hasStringStream = hsBit >= dataStartBit &&
      ((this.objectsData[hsBit >> 3] >> (7 - (hsBit & 7))) & 1) === 1;
    if (hasStringStream) {
      const rsBitPos = hsBit - 16;
      if (rsBitPos >= dataStartBit) {
        const sizeR = new DwgBitReader(this.objectsData, rsBitPos, hsBit);
        let strDataSize = sizeR.readUnsignedRS();
        let infoBits = 17;
        if (strDataSize & 0x8000) {
          const hiRsBitPos = rsBitPos - 16;
          if (hiRsBitPos >= dataStartBit) {
            const hiR = new DwgBitReader(this.objectsData, hiRsBitPos, rsBitPos);
            strDataSize = (strDataSize & 0x7FFF) | (hiR.readUnsignedRS() << 15);
            infoBits += 16;
          }
        }
        strEnd = handleStartBit - infoBits;
        strStart = strEnd - strDataSize;
        if (strStart < dataStartBit) strStart = strEnd; // 不正な場合は空範囲にする
      }
    }
    const dR = new DwgBitReader(this.objectsData, dataStartBit, strStart);
    const type = dR.readOT();
    const selfH = DwgHelpers.resolveHandle(dR.readHandle(), 0n);
    let eed = dR.readBS();
    while (eed > 0) {
      dR.readHandle();
      dR.skip(eed * 8);
      eed = dR.readBS();
    }
    const sR = strStart < strEnd ? new DwgBitReader(this.objectsData, strStart, strEnd) : null;
    const hR = new DwgBitReader(this.objectsData, handleStartBit, (pos + size) * 8);
    return {
      reader: dR,
      stringReader: sR,
      handleReader: hR,
      type,
      selfH
    };
  }
  // 【変更 0.1512】parseBlocks・parseModelSpaceEntities は BaseDwgParser に 1 つにした (R2004・R2007・R2010 で共通)
}
