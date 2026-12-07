// 【追加 0.379】06-dwg.ts から分けた (中身は 0.378 のまま)。
import { FormatError } from '../common/errors';   // 【追加 0.567】
import { DwgR2004Container } from './dwg-container';   // 【変更 0.1512】入れ物の読みは R2010 と共通
import { DwgBitReader } from './dwg-bits';
import { DwgHelpers } from './dwg-helpers';
// =================================================================================================
// ====== DWG R2004 Parser ======
/**
 * Parser for DWG R2004 (AC1018) file format.
 * <p>
 * Implements the container format from Chapter 4 of the ODA DWG specification,
 * with R2004-specific object data encoding (Chapter 20).
 * <p>
 * The R2004 format uses the same container format as R2010+ (encrypted file header,
 * section pages, LZ77 compression), but differs in object-level encoding:
 * <ul>
 *   <li>Object type encoded as BS (bitshort), not OT</li>
 *   <li>Object data includes RL (size in bits before handles)</li>
 *   <li>Strings are T (codepage-encoded), not TU (Unicode)</li>
 *   <li>No separate string/handle streams within objects</li>
 * </ul>
 */
export class Dwg2004Parser extends DwgR2004Container { // mathacad/reader/dwg/Dwg2004Parser.java
  // 【追加 0.294】TypeScript のための値の宣言 (JS から推し量った型)
  declare objectMap: Map<any, any>;
  declare blockCtrl: bigint;
  declare layerCtrl: bigint;
  declare ltypeCtrl: bigint;
  declare objectsData: Uint8Array<ArrayBuffer>;   // 読み始めるまでは null (読み始めてからしか使わない)
  declare textCharset: string;
  // -------------------------------------------------------------------------------------------------
  constructor(buffer: ArrayBuffer) {
    super();
    this.parserName = 'Dwg2004Parser';   // 【追加 0.1512】読み飛ばしの記録に出す名前
    this.fileBuffer = new DataView(buffer);
    this.data = new Uint8Array(buffer);
    this.sectionPages = [];
    this.objectMap = new Map();
    this.blockCtrl = 0n;   // 【変更 0.131】ハンドルは BigInt
    this.layerCtrl = 0n;
    this.ltypeCtrl = 0n;
    this.psBlockHandles = [];
    // 【追加 0.134】用紙空間ブロックの「ハンドル → blocks{} のキー」。
    // parseBlocks() が埋め、parseLayoutInfos() が引く。
    this.psBlockKeyByHandle = new Map();
    this.objectsData = null!;
    this.ver = 18;
    this.textCharset = 'windows-1252';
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
  // ---- Container Format (Chapter 4) ----
  // 【変更 0.1512】ファイルの頭・ページの表・区画の表の読みは R2010 と共通 (DwgR2004Container)
  readFileHeader() {
    // 4.1 R2004 File Header。文字コードは 0x13 の RS
    this.textCharset = DwgHelpers.getCharset(this.fileBuffer.getInt16(0x13, true));
    this.textDecoder = new TextDecoder(this.textCharset);
    this.readDataSectionMap(this.readContainerMaps());
  }
  // -------------------------------------------------------------------------------------------------
  readDataSectionMap(mapData: Uint8Array) {
    const secs = this.readDataSections(mapData, ["AcDb:AcDbObjects", "AcDb:Handles", "AcDb:Header", "AcDb:Classes"]);
    this.readInfoSections(mapData);   // 【追加 0.1215】図面のプロパティと保存したアプリ
    const objs = secs.get("AcDb:AcDbObjects");
    if (objs) this.objectsData = objs;
    const handles = secs.get("AcDb:Handles");
    if (handles) DwgHelpers.parseHandlesSection(handles, this.objectMap);
    const headerData = secs.get("AcDb:Header") || null;
    const classData = secs.get("AcDb:Classes") || null;
    this.readClasses(classData);
    if (headerData) this.headerVars = DwgHelpers.readHeaderVars(headerData, this.ver, this.maintRelease || 0, this.textDecoder || null);   // 【追加 0.970】
    // 【重大バグ修正】以前は blockCtrl 等を探すオブジェクトスキャンが if (headerData) の中に誤って入れ子になっており、AcDb:Header が
    // 読み取れないとき blockCtrl = 0 のままになっていた (実データ: building.dwg でモデル空間の図形が 0 になった)。スキャンは常に行う。
    // 【変更 0.1512】0.1511 まではここでヘッダーの区画の印 (sentinel) を探していたが、見つけた位置を使っていなかった (R2010 も同じ) ので外した
    this.scanObjectTypes();
  }
  // -------------------------------------------------------------------------------------------------
  createObjReader(offset: number) {
    // 【重大バグ修正】offsetがundefined/NaNの場合の無限ループを防止
    // (2007/2010版のcreateObjCtxと同じ原因)
    if (!Number.isInteger(offset) || offset < 0) {
      throw new FormatError("createObjReader: 無効なoffset(" + offset + ")");
    }
    // 【修正 0.1145】大きさ (MS) は 3 語まで (DwgHelpers.objectSize)。0.1144 までは 0x8000 の立った語が続く限り読み進み、全部のハンドルで
    // 区画の終わりまで数え直した (LibreDWG 0.15 の GHSA-w5cw・qr3r と同じ「2 乗に重くなる」型)
    const [size, pos] = DwgHelpers.objectSize(this.objectsData, offset);
    const r = new DwgBitReader(this.objectsData, pos * 8, (pos + size) * 8);
    if (this.textDecoder) r.setDecoder(this.textDecoder);
    return r;
  }
  // -------------------------------------------------------------------------------------------------
  /** 【追加 0.600】拡張データ (EED) を読み飛ばす。0.599 までは、あると定義を捨てるか読むのをやめていた (AutoCAD の注釈のブロックなど) */
  static skipEed(r: { readBS(): number; readHandle(): unknown; skip(n: number): void }) {
    for (let n = r.readBS(); n > 0; n = r.readBS()) {
      r.readHandle();
      r.skip(n * 8);
    }
  }
  // 【変更 0.1512】parseBlocks・parseModelSpaceEntities は BaseDwgParser に 1 つにした (R2004・R2007・R2010 で共通)
}
