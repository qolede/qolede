// 【追加 0.379】06-dwg.ts から分けた (中身は 0.378 のまま)。
import { ParseWarn } from './model';
import { DwgR2004Container } from './dwg-container';   // 【変更 0.1512】入れ物の読みは R2004 と共通
import { DwgHelpers } from './dwg-helpers';
import { readAcDsSolids } from './dwg-acds';   // 【追加 0.1090】
// =================================================================================================
// ====== DWG R2010 以降の読み取り ======
/**
 * DWG R2010 以降 (AC1024・AC1027・AC1032) の形式を読む。
 * <p>
 * 入れ物の形は R2004 と同じ (暗号化したファイルの頭、節のページ、LZ77 の圧縮)。
 * 図形・オブジェクトの書き方が次のとおり違う:
 * (箇条書き)
 * ・データを 3 つの流れ (データ・文字列・ハンドル) に分ける
 * ・文字列は TU (UTF-16LE)。T (コードページの文字) ではない
 * ・ハンドルの流れの位置は、オブジェクトの大きさからハンドルの流れの大きさ (MC) を引いて求める (RL のデータの大きさは使わない)
 * ・種類は OT (2 ビットの印 + 1・2 バイト) で持つ。BS ではない
 * ・materialFlags・shadowFlags・表示スタイルのハンドルなどが増えた
 * (ここまで)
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
    // 【追加 0.134】用紙空間ブロックの「ハンドル → blocks{} のキー」。
    // parseBlocks() が埋め、parseLayoutInfos() が引く。
    this.psBlockKeyByHandle = new Map();
    this.objectsData = null!;
    this.isR2013 = false;
  }
  // -------------------------------------------------------------------------------------------------
  // 【変更 0.1561】parse() は BaseDwgParser に 1 つにした (R13〜R2000・R2004・R2007・R2010 で同じだった)
  // -------------------------------------------------------------------------------------------------
  // ---- 入れ物の形 (仕様書の 4 章。R2004 と同じ) ----
  // 【変更 0.1512】ファイルの頭・ページの表・区画の表の読みは R2004 と共通 (DwgR2004Container)
  override readFileHeader() {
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
  // 【削除 0.9851】createObjCtx。オブジェクトを開く読み (ハンドルの流れ・文字列の流れ・型・自己ハンドル・拡張データ) は
  // 計算の部品 (rust/kernels の dwg_obj.rs) に移した (BaseDwgParser.getObjectReaderAndType)
  // 【変更 0.1512】parseBlocks・parseModelSpaceEntities は BaseDwgParser に 1 つにした (R2004・R2007・R2010 で共通)
}
