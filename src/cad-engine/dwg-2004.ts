// 【追加 0.379】06-dwg.ts から分けた (中身は 0.378 のまま)。
import { FormatError } from '../common/errors';   // 【追加 0.567】
import { CAD_EXPAND_DOC_ENTITIES } from '../common/limits';   // 【追加 0.760】
import { CadBlock, ParseWarn, Point2D } from './model';
import type { CadEntity } from './model';
import { BaseDwgParser } from './dwg-base';
import { DwgBitReader, DwgDecompressor } from './dwg-bits';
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
export class Dwg2004Parser extends BaseDwgParser { // mathacad/reader/dwg/Dwg2004Parser.java
  // 【追加 0.294】TypeScript のための値の宣言 (JS から推し量った型)
  declare fileBuffer: DataView<any>;
  declare data: Uint8Array<any>;
  declare sectionPages: any[];
  declare objectMap: Map<any, any>;
  declare blockCtrl: bigint;
  declare layerCtrl: bigint;
  declare ltypeCtrl: bigint;
  declare psBlockHandles: any[];
  declare psBlockKeyByHandle: Map<any, any>;
  declare objectsData: Uint8Array<ArrayBuffer>;   // 読み始めるまでは null (読み始めてからしか使わない)
  declare textCharset: string;
  declare _pageIndex: Map<number, any> | undefined;
  // -------------------------------------------------------------------------------------------------
  constructor(buffer: ArrayBuffer) {
    super();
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
  readFileHeader() {
    // 4.1 R2004 File Header
    // 【追加 0.970】0x18 の Security flags の 1 は「データを暗号化した」(パスワードの保護)。暗号のままでは読めないので先に知らせる
    if (this.data.length >= 0x1C && (this.fileBuffer.getUint32(0x18, true) & 1)) throw DwgHelpers.encryptedError();
    this.textCharset = DwgHelpers.getCharset(this.fileBuffer.getInt16(0x13, true));
    this.textDecoder = new TextDecoder(this.textCharset);
    // Decrypt the 0x6C bytes at offset 0x80
    const magic = DwgHelpers.generateMagicSequence(0x6C);
    const decrypted = new Uint8Array(0x6C);
    for (let i = 0; i < 0x6C; i++) decrypted[i] = this.data[0x80 + i] ^ magic[i];
    const hdr = new DataView(decrypted.buffer, decrypted.byteOffset, decrypted.byteLength);
    // 【重大バグ修正】以前は0x44/0x48/0x50から読んでいたが、これは12バイトずれている。
    // 正しいレイアウト(ODA仕様 4.1節): 0x28=lastSectionPageId(4) 0x2C=lastSectionPageEndAddress(8)
    // 0x34=repeatedHeaderDataAddr(8) 0x3C=gapAmount(4) 0x40=sectionPageAmount(4)
    // 0x44=0x20固定値(4) 0x48=0x80固定値(4) 0x4C=0x40固定値(4)
    // 0x50=sectionPageMapId(4) 0x54=sectionPageMapAddress(8) 0x5C=sectionMapId(4)
    const pageMapAddr = hdr.getBigInt64(0x54, true);
    const secMapId = hdr.getInt32(0x5C, true);
    const mapData = this.readSystemSection(0x100 + Number(pageMapAddr), 0x41630E3B);
    this.sectionPages = DwgHelpers.readPageMap(mapData, this.data.length);   // 【変更 0.1149】R2004・R2010 で共通に
    const secMapPage = this.sectionPages.find(p => p.id === Number(secMapId));
    // 【追加 0.944】壊れたファイルで区画の表のページが見つからないときは、形式の誤りとして知らせる (Q42-03。0.943 までは TypeError)
    if (!secMapPage) throw new FormatError("DWG の区画の表のページが見つかりません");   // 【変更 0.1301】0.1282 までは英語
    const secMapData = this.readSystemSection(secMapPage.addr, 0x4163003B);
    this.readDataSectionMap(secMapData);
  }
  // -------------------------------------------------------------------------------------------------
  // 【性能改善 0.580】ページの表を毎回頭から探さない
  pageById(id: number) {
    if (!this._pageIndex) { this._pageIndex = new Map(); for (const p of this.sectionPages) this._pageIndex.set(p.id, p); }
    return this._pageIndex.get(id);
  }
  // -------------------------------------------------------------------------------------------------
  readSystemSection(offset: number, expectedType: number) {
    const type = this.fileBuffer.getInt32(offset, true);
    if (type !== expectedType) throw new FormatError("DWG の区画の種類が正しくありません");   // 【変更 0.1301】0.1282 までは英語
    const decSize = this.fileBuffer.getInt32(offset + 4, true);
    const compSize = this.fileBuffer.getInt32(offset + 8, true);
    return DwgDecompressor.decompress(this.data.subarray(offset + 20, offset + 20 + compSize), decSize);
  }
  // -------------------------------------------------------------------------------------------------
  readDataSectionMap(mapData: Uint8Array) {
    // 【変更 0.970】区画の組み立ては DwgHelpers.readR2004DataSections (R2010 以降と共通)。ページを「始まりの位置」に置き、
    // 0 だけのページ (ファイルに書かれない) を 0 で埋め、区画の大きさで切る (仕様書 4.5)。暗号化された区画は開けないと知らせる
    const secs = DwgHelpers.readR2004DataSections(this.data, mapData, id => this.pageById(id), ["AcDb:AcDbObjects", "AcDb:Handles", "AcDb:Header", "AcDb:Classes"]);
    // 【追加 0.1215】図面のプロパティと保存したアプリ。読めなくても図面は開く
    try {
      const inf = DwgHelpers.readR2004DataSections(this.data, mapData, id => this.pageById(id), ["AcDb:SummaryInfo", "AcDb:AppInfo"]);
      this.infoSections = { summary: inf.get("AcDb:SummaryInfo"), app: inf.get("AcDb:AppInfo") };
    } catch (e) { ParseWarn.skip("DwgParser.infoSections", e); }
    const objs = secs.get("AcDb:AcDbObjects");
    if (objs) this.objectsData = objs;
    const handles = secs.get("AcDb:Handles");
    if (handles) DwgHelpers.parseHandlesSection(handles, this.objectMap);
    const headerData = secs.get("AcDb:Header") || null;
    const classData = secs.get("AcDb:Classes") || null;
    this.readClasses(classData);
    // 【重大バグ修正】以前はblockCtrl等を探すオブジェクトスキャンが
    // if(headerData)の中に誤って入れ子になっており、AcDb:Headerセクションが
    // 何らかの理由で読み取れない場合、このスキャン自体が実行されず
    // blockCtrl=0のままになっていた(実データ: building.dwgでモデル空間の
    // 全エンティティが見つからずentities=0になる原因だった)。
    // ヘッダー本体の解析(未使用のセンチネル検索のみ)とオブジェクトスキャンは
    // 本来無関係なので、スキャンは常に実行するよう分離する。
    if (headerData) {
      this.parseHeaderSection(headerData);
    } else {
      this.scanForControlObjects();
    }
  }
  // -------------------------------------------------------------------------------------------------
  parseHeaderSection(data: Uint8Array) {
    const sentinel = new Uint8Array([0xCF, 0x7B, 0x1F, 0x23, 0xFD, 0xDE, 0x38, 0xA9, 0x5F, 0x7C, 0x68, 0xB8, 0x4E, 0x6D, 0x33, 0x5F]);
    let sPos = DwgHelpers.findSentinel(data, sentinel);
    if (sPos < 0) sPos = 0;
    else sPos += 16;
    this.headerVars = DwgHelpers.readHeaderVars(data, this.ver, this.maintRelease || 0, this.textDecoder || null);   // 【追加 0.970】
    this.scanForControlObjects();
  }
  // -------------------------------------------------------------------------------------------------
  // 【機能追加】blockCtrl/layerCtrl/ltypeCtrlをオブジェクトマップ全体から
  // 探す処理を独立したメソッドに抽出(headerDataの有無に関わらず常に呼べるようにする)
  scanForControlObjects() {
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
  // -------------------------------------------------------------------------------------------------
  parseBlocks() {
    const blocks: Record<string, CadBlock> = {};
    if (!this.blockCtrl) return blocks;
    try {
      const r = this.createObjReader(this.objectMap.get(this.blockCtrl));
      const start = r.position();
      r.readBS();
      const ds = r.readRL();
      r.readHandle();
      Dwg2004Parser.skipEed(r);   // 【修正 0.600】
      const numReactors = r.readBL();
      const xD = r.readBit();
      const numEntries = r.readBL();
      if (start + ds + 8 <= r.endBit) r.positionSet(start + ds);   // 【変更 0.1223】ds の誤った制御オブジェクトは読み終えた所から (handleSectionReader)
      r.readHandle();
      for (let i = 0; i < numReactors; i++) r.readHandle();
      if (!xD) r.readHandle();
      const hdrs = [];
      for (let i = 0; i < numEntries; i++) hdrs.push(DwgHelpers.resolveHandle(r.readHandle(), this.blockCtrl));
      r.readHandle();   // *MODEL_SPACE (読み進めるだけ。図形は下のブロックの並びから読む)
      const psH = DwgHelpers.resolveHandle(r.readHandle(), this.blockCtrl);
      if (psH) this.psBlockHandles.push(psH);
      // 【追加 0.133】末尾の *PAPER_SPACE も解析対象に入れる。詳細は
      // DwgHelpers.appendPaperSpaceHandle() のコメント。
      DwgHelpers.appendPaperSpaceHandle(hdrs, psH);
      // 【修正 0.858】ブロック見出し 1 つずつを try で囲む。0.857 までは全体で 1 つだったので、1 つ壊れると後ろのブロックが全部無くなった (R2000 はもとから 1 つずつ)。0.802 のレビューの C13。
      // 【修正 0.948】同じブロック見出しを何度も並べた細工を除き、図形の数の上限はブロックごとではなく全部のブロックの合計で見る
      // (0802 のレビューの C4 の残り。0.946 までは *Paper_Space を 4,095 回並べると、同じ図形の写しが 4,096 組できた)
      const seenHdr = new Set<bigint>();
      let blockEnts = 0;
      for (const h of hdrs) try {
        if (seenHdr.has(h)) continue;
        seenHdr.add(h);
        if (!this.objectMap.has(h)) continue; // 無効/存在しないハンドルはスキップ
        const br = this.createObjReader(this.objectMap.get(h));
        const bst = br.position();
        if (br.readBS() !== 49) continue;
        const bds = br.readRL();
        br.readHandle();
        Dwg2004Parser.skipEed(br);   // 【修正 0.600】拡張データのあるブロック定義を捨てていた
        const bReac = br.readBL();
        const bxD = br.readBit();
        const rawBName = br.readText();
        if (rawBName.startsWith("*Model_Space")) continue;
        // 【重大バグ修正】readBlockHeaderNameと同じ一意化ロジックを適用しないと、
        // CadInsert.blockName()(一意化済み)とblocks{}辞書のキー(未一意化)が
        // 食い違い、ブロック参照が一切見つからなくなる。詳細はDwgHelpers.
        // uniquifyAnonymousBlockNameのコメントを参照。
        const bName = DwgHelpers.uniquifyAnonymousBlockName(rawBName, h);
        br.readBit();   // 64 の旗
        br.readBS();    // 外部参照の番号 + 1 (R2004 まで)
        // 【修正 0.1087】所有の数 (BL) は、外部参照でも上書きの外部参照でもないブロックだけが持つ (ezdwg 0.22 の CHANGELOG の失敗の型)。
        // 0.1086 までは外部参照のブロックでも読み、そこから後ろ (基点など) がずれていた
        const bFlags = [br.readBit(), br.readBit(), br.readBit(), br.readBit(), br.readBit(), br.readBit()];   // 依存・無名・属性・外部参照・上書き・読み込み済み
        const oCnt = bFlags[3] || bFlags[4] ? 0 : br.readBL();
        const basePt = br.read3BD();
        const xrefPath = br.readText();
        if (bFlags[3] || bFlags[4]) ParseWarn.xref(rawBName, xrefPath);   // 【追加 0.1087】外部参照は中身が無い。読み込みの記録に出す
        let c = 0,
          b;
        do {
          b = br.readUnsignedByte();
          c++;
        } while (c < 100 && b !== 0);
        br.positionSet(bst + bds);
        br.readHandle();
        for (let i = 0; i < bReac; i++) br.readHandle();
        if (!bxD) br.readHandle();
        br.readHandle();
        br.readHandle();
        const oHdrs = [];
        for (let i = 0; i < oCnt; i++) oHdrs.push(DwgHelpers.resolveHandle(br.readHandle(), h));
        const ents: CadEntity[] = [];
        // 【追加 0.760】同じハンドルを何度も並べた細工 (所有ハンドル列) で、同じ図形を読み直して図形が際限なく増えた。ブロックは同じ図形を 2 度持たない
        const seenEh = new Set<bigint>();
        for (const eh of oHdrs) {
          if (seenEh.has(eh) || blockEnts + ents.length > CAD_EXPAND_DOC_ENTITIES) continue;
          seenEh.add(eh);
          BaseDwgParser.collectEntity(ents, this.parseEntity(eh));
        }
        // 【変更 0.133】同名の *Paper_Space が複数あるので、入れる直前に
        // キーを一意化する (ふつうのブロックは従来どおり後勝ちの上書き)。
        const bKey = DwgHelpers.uniqueBlockKey(blocks, bName);
        blocks[bKey] = new CadBlock(bKey, new Point2D(basePt[0], basePt[1]), ents);
        blockEnts += ents.length;
        // 【追加 0.134】用紙空間だけ「ハンドル → blocks{} のキー」を控える。
        // LAYOUT (シート名・タブ順) と結び付けるのに使う。
        if (/^\*paper_space/i.test(bName)) this.psBlockKeyByHandle.set(h, bKey);
      } catch (e) { ParseWarn.skip("Dwg2004Parser.parseBlocks (ブロック 1 つ)", e); }
    } catch (e) { ParseWarn.skip("Dwg2004Parser.parseBlocks", e); }
    return blocks;
  }
  // -------------------------------------------------------------------------------------------------
  parseModelSpaceEntities() {
    const ents: CadEntity[] = [];
    if (!this.blockCtrl) return ents;
    try {
      const r = this.createObjReader(this.objectMap.get(this.blockCtrl));
      const start = r.position();
      r.readBS();
      const ds = r.readRL();
      r.readHandle();
      Dwg2004Parser.skipEed(r);   // 【修正 0.600】
      const numReactors = r.readBL();
      const xD = r.readBit();
      const numEntries = r.readBL();
      if (start + ds + 8 <= r.endBit) r.positionSet(start + ds);   // 【変更 0.1223】ds の誤った制御オブジェクトは読み終えた所から (handleSectionReader)
      r.readHandle();
      for (let i = 0; i < numReactors; i++) r.readHandle();
      if (!xD) r.readHandle();
      for (let i = 0; i < numEntries; i++) r.readHandle();
      const msH = DwgHelpers.resolveHandle(r.readHandle(), this.blockCtrl);
      const br = this.createObjReader(this.objectMap.get(msH));
      const bst = br.position();
      br.readBS();
      const bds = br.readRL();
      br.readHandle();
      Dwg2004Parser.skipEed(br);   // 【修正 0.600】
      const bReac = br.readBL();
      const bxD = br.readBit();
      br.readText();
      br.readBit();
      br.readBS();
      br.readBit();
      br.readBit();
      br.readBit();
      br.readBit();
      br.readBit();
      br.readBit();
      const oCnt = br.readBL();
      br.read3BD();
      br.readText();
      let c = 0,
        b;
      do {
        b = br.readUnsignedByte();
        c++;
      } while (c < 100 && b !== 0);
      br.positionSet(bst + bds);
      br.readHandle();
      for (let i = 0; i < bReac; i++) br.readHandle();
      if (!bxD) br.readHandle();
      br.readHandle();
      br.readHandle();
      const oHdrs = [];
      for (let i = 0; i < oCnt; i++) oHdrs.push(DwgHelpers.resolveHandle(br.readHandle(), msH));
      const seenEh = new Set<bigint>();   // 【追加 0.760】同じハンドルの読み直しを除く
      for (const eh of oHdrs) {
        if (seenEh.has(eh) || ents.length > CAD_EXPAND_DOC_ENTITIES) continue;
        seenEh.add(eh);
        BaseDwgParser.collectEntity(ents, this.parseEntity(eh));
      }
    } catch (e) { ParseWarn.skip("Dwg2004Parser.parseModelSpaceEntities", e); }
    return ents;
  }
}
