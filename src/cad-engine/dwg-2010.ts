// 【追加 0.379】06-dwg.ts から分けた (中身は 0.378 のまま)。
import { FormatError } from '../common/errors';   // 【追加 0.567】
import { CAD_EXPAND_DOC_ENTITIES } from '../common/limits';   // 【追加 0.858】
import { CadBlock, ParseWarn, Point2D } from './model';
import type { CadEntity } from './model';
import { BaseDwgParser } from './dwg-base';
import { DwgBitReader, DwgDecompressor } from './dwg-bits';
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
export class Dwg2010Parser extends BaseDwgParser { // mathacad/reader/dwg/Dwg2010Parser.java
  // 【追加 0.294】TypeScript のための値の宣言 (JS から推し量った型)
  declare fileBuffer: DataView<any>;
  declare data: Uint8Array<any>;
  declare sectionPages: any[];
  declare objectMap: Map<any, any>;
  declare blockCtrl: bigint;
  declare layerCtrl: bigint;
  declare psBlockHandles: any[];
  declare psBlockKeyByHandle: Map<any, any>;
  declare objectsData: Uint8Array<ArrayBuffer>;   // 読み始めるまでは null (読み始めてからしか使わない)
  declare isR2013: boolean;
  declare _pageIndex: Map<number, any> | undefined;
  // -------------------------------------------------------------------------------------------------
  constructor(buffer: ArrayBuffer) {
    super();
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
  // Package-private for debug test access
  readFileHeader() {
    const vStr = String.fromCharCode(...this.data.subarray(0, 6));
    this.isR2013 = (vStr === "AC1027" || vStr === "AC1032");
    this.ver = parseInt(vStr.slice(4), 10);
    this.maintRelease = this.data[0x0B];
    // 【追加 0.970】0x18 の Security flags の 1 は「データを暗号化した」(パスワードの保護。仕様書 4.1)
    if (this.data.length >= 0x1C && (this.fileBuffer.getUint32(0x18, true) & 1)) throw DwgHelpers.encryptedError();
    const magic = DwgHelpers.generateMagicSequence(0x6C);
    const decrypted = new Uint8Array(0x6C);
    for (let i = 0; i < 0x6C; i++) decrypted[i] = this.data[0x80 + i] ^ magic[i];
    const hdr = new DataView(decrypted.buffer, decrypted.byteOffset, decrypted.byteLength);
    // 【重大バグ修正】Dwg2004Parserと同じ12バイトのオフセットずれ。
    // ODA仕様「R2010はファイルヘッダーがR2004と同じ」と明記されている。
    const pageMapAddr = hdr.getBigInt64(0x54, true);
    const secMapId = hdr.getInt32(0x5C, true);
    const mapData = this.readSystemSection(0x100 + Number(pageMapAddr), 0x41630E3B);
    this.sectionPages = DwgHelpers.readPageMap(mapData, this.data.length);   // 【変更 0.1149】R2004・R2010 で共通に
    const secMapPage = this.sectionPages.find(p => p.id === Number(secMapId));
    // 【追加 0.944】壊れたファイルで区画の表のページが見つからないときは、形式の誤りとして知らせる (Q42-03。0.943 までは TypeError)
    if (!secMapPage) throw new FormatError("DWG の区画の表のページが見つかりません");   // 【変更 0.1301】0.1282 までは英語
    const secMapData = this.readSystemSection(secMapPage.addr, 0x4163003B);
    // 【変更 0.970】区画の組み立ては R2004 と共通 (DwgHelpers.readR2004DataSections)。ページの始まりの位置・0 だけのページ・区画の大きさ・暗号化 (仕様書 4.5)
    const secs = DwgHelpers.readR2004DataSections(this.data, secMapData, id => this.pageById(id), ["AcDb:AcDbObjects", "AcDb:Handles", "AcDb:Header", "AcDb:Classes", "AcDb:AcDsPrototype_1b"]);
    // 【追加 0.1090】R2013 以降は立体の形 (ACIS) がデータの保管庫にある
    const acds = secs.get("AcDb:AcDsPrototype_1b");
    if (acds && this.ver >= 27) { try { this.acdsSolids = readAcDsSolids(acds); } catch (e) { ParseWarn.skip('Dwg2010Parser.acds', e); } }
    // 【追加 0.1215】図面のプロパティと保存したアプリ。読めなくても図面は開く
    try {
      const inf = DwgHelpers.readR2004DataSections(this.data, secMapData, id => this.pageById(id), ["AcDb:SummaryInfo", "AcDb:AppInfo"]);
      this.infoSections = { summary: inf.get("AcDb:SummaryInfo"), app: inf.get("AcDb:AppInfo") };
    } catch (e) { ParseWarn.skip("DwgParser.infoSections", e); }
    const objs = secs.get("AcDb:AcDbObjects");
    if (objs) this.objectsData = objs;
    const handles = secs.get("AcDb:Handles");
    if (handles) DwgHelpers.parseHandlesSection(handles, this.objectMap);
    const headerData = secs.get("AcDb:Header") || null;
    const classData = secs.get("AcDb:Classes") || null;
    if (headerData) {
      const sentinel = new Uint8Array([0xCF, 0x7B, 0x1F, 0x23, 0xFD, 0xDE, 0x38, 0xA9, 0x5F, 0x7C, 0x68, 0xB8, 0x4E, 0x6D, 0x33, 0x5F]);
      let ssPos = DwgHelpers.findSentinel(headerData, sentinel);
      if (ssPos < 0) ssPos = 0;
      else ssPos += 16;
      this.headerVars = DwgHelpers.readHeaderVars(headerData, this.ver, this.maintRelease || 0, null);   // 【追加 0.970】
    }
    this.readClasses(classData);
    // 【v0.91】LAYER_CONTROL(型 50)を探していなかったため、
    // R2007/R2010 では parseLayers() が起動すらできなかった。
    this.scanObjectTypes();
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
    // 【修正 0.1012】節の種類を確かめる (RX と同じ。仕様書 4.3・4.4)。0.1011 までは確かめずに、違う節も展開した (0.1012 のレビュー R4)
    if (type !== expectedType) throw new FormatError("DWG の区画の種類が正しくありません");   // 【変更 0.1301】0.1282 までは英語
    const decSize = this.fileBuffer.getInt32(offset + 4, true);
    const compSize = this.fileBuffer.getInt32(offset + 8, true);
    return DwgDecompressor.decompress(this.data.subarray(offset + 20, offset + 20 + compSize), decSize);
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
  // -------------------------------------------------------------------------------------------------
  parseBlocks() {
    const blocks: Record<string, CadBlock> = {};
    if (!this.blockCtrl) return blocks;
    try {
      const ctx = this.createObjCtx(this.objectMap.get(this.blockCtrl));
      const nReac = ctx.reader.readBL();
      const xD = ctx.reader.readBit();
      if (this.isR2013) ctx.reader.readBit();
      const nEnt = ctx.reader.readBL();
      ctx.handleReader.readHandle();
      for (let i = 0; i < nReac; i++) ctx.handleReader.readHandle();
      if (!xD) ctx.handleReader.readHandle();
      const hdrs = [];
      for (let i = 0; i < nEnt; i++) hdrs.push(DwgHelpers.resolveHandle(ctx.handleReader.readHandle(), this.blockCtrl));
      // 【追加 0.133】末尾は *MODEL_SPACE, *PAPER_SPACE の順。
      ctx.handleReader.readHandle();   // *MODEL_SPACE (読み進めるだけ)
      const psH = DwgHelpers.resolveHandle(ctx.handleReader.readHandle(), this.blockCtrl);
      if (psH) this.psBlockHandles.push(psH);
      DwgHelpers.appendPaperSpaceHandle(hdrs, psH);
      // 【修正 0.948】同じブロック見出しを何度も並べた細工を除き、図形の数の上限はブロックごとではなく全部のブロックの合計で見る
      // (0802 のレビューの C4 の残り。0.946 までは *Paper_Space を 4,095 回並べると、同じ図形の写しが 4,096 組できた)
      const seenHdr = new Set<bigint>();
      let blockEnts = 0;
      for (const h of hdrs) try {   // 【修正 0.858】ブロック 1 つずつを try で囲む (1 つ壊れても後ろのブロックを読む。C13)
        if (seenHdr.has(h)) continue;
        seenHdr.add(h);
        if (!this.objectMap.has(h)) continue; // 無効/存在しないハンドルはスキップ
        const bCtx = this.createObjCtx(this.objectMap.get(h));
        if (bCtx.type !== 49) continue;
        const bnReac = bCtx.reader.readBL();
        const bxD = bCtx.reader.readBit();
        if (this.isR2013) bCtx.reader.readBit();
        const rawBName = bCtx.stringReader ? bCtx.stringReader.readTU() : "";
        if (rawBName.startsWith("*Model_Space")) continue;
        // 【重大バグ修正】readBlockHeaderNameと同じ一意化ロジックを適用しないと、
        // CadInsert.blockName()(一意化済み)とblocks{}辞書のキー(未一意化)が
        // 食い違い、ブロック参照が一切見つからなくなる。詳細はDwgHelpers.
        // uniquifyAnonymousBlockNameのコメントを参照。
        const bName = DwgHelpers.uniquifyAnonymousBlockName(rawBName, h);
        // 【修正 0.1087】所有の数 (BL) は、外部参照でも上書きの外部参照でもないブロックだけが持つ (ezdwg 0.22 の CHANGELOG の失敗の型)。
        // 0.1086 までは外部参照のブロックでも読み、そこから後ろ (基点など) がずれていた。R2007 からは外部参照の番号 (BS) が無い
        const bFlags: boolean[] = [];   // 64 の旗・依存・無名・属性・外部参照・上書き・読み込み済み
        for (let i = 0; i < 7; i++) bFlags.push(!!bCtx.reader.readBit());
        const oCnt = bFlags[4] || bFlags[5] ? 0 : bCtx.reader.readBL();
        const basePt = bCtx.reader.read3BD();
        if (bFlags[4] || bFlags[5]) {   // 【追加 0.1087】外部参照は中身が無い。読み込みの記録に出す (ファイル名は文字列の流れで名前の次)
          let xrefPath = '';
          try { xrefPath = bCtx.stringReader ? bCtx.stringReader.readTU() : ''; } catch { xrefPath = ''; }
          ParseWarn.xref(rawBName, xrefPath);
        }
        bCtx.handleReader.readHandle();
        for (let i = 0; i < bnReac; i++) bCtx.handleReader.readHandle();
        if (!bxD) bCtx.handleReader.readHandle();
        bCtx.handleReader.readHandle();
        bCtx.handleReader.readHandle();
        const oHdrs = [];
        for (let i = 0; i < oCnt; i++) oHdrs.push(DwgHelpers.resolveHandle(bCtx.handleReader.readHandle(), h));
        const ents: CadEntity[] = [];
        // 【追加 0.858】R2004 (0.760) と同じ備え: 同じハンドルを 2 度読まず、図形の数が上限を超えたら止める。0.802 のレビューの C4。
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
      } catch (e) { ParseWarn.skip("Dwg2010Parser.parseBlocks (ブロック 1 つ)", e); }
    } catch (e) { ParseWarn.skip("Dwg2010Parser.parseBlocks", e); }
    return blocks;
  }
  // -------------------------------------------------------------------------------------------------
  parseModelSpaceEntities() {
    const ents: CadEntity[] = [];
    if (!this.blockCtrl) return ents;
    try {
      const ctx = this.createObjCtx(this.objectMap.get(this.blockCtrl));
      const nReac = ctx.reader.readBL();
      const xD = ctx.reader.readBit();
      if (this.isR2013) ctx.reader.readBit();
      const nEnt = ctx.reader.readBL();
      ctx.handleReader.readHandle();
      for (let i = 0; i < nReac; i++) ctx.handleReader.readHandle();
      if (!xD) ctx.handleReader.readHandle();
      for (let i = 0; i < nEnt; i++) ctx.handleReader.readHandle();
      const msH = DwgHelpers.resolveHandle(ctx.handleReader.readHandle(), this.blockCtrl);
      const bCtx = this.createObjCtx(this.objectMap.get(msH));
      const bnReac = bCtx.reader.readBL();
      const bxD = bCtx.reader.readBit();
      if (this.isR2013) bCtx.reader.readBit();
      bCtx.reader.readBit();
      bCtx.reader.readBit();
      bCtx.reader.readBit();
      bCtx.reader.readBit();
      bCtx.reader.readBit();
      bCtx.reader.readBit();
      bCtx.reader.readBit();
      const oCnt = bCtx.reader.readBL();
      bCtx.reader.read3BD();
      bCtx.handleReader.readHandle();
      for (let i = 0; i < bnReac; i++) bCtx.handleReader.readHandle();
      if (!bxD) bCtx.handleReader.readHandle();
      bCtx.handleReader.readHandle();
      bCtx.handleReader.readHandle();
      const oHdrs = [];
      for (let i = 0; i < oCnt; i++) oHdrs.push(DwgHelpers.resolveHandle(bCtx.handleReader.readHandle(), msH));
      // 【追加 0.858】R2004 (0.760) と同じ備え: 同じハンドルを 2 度読まず、図形の数が上限を超えたら止める。0.802 のレビューの C4。
      const seenEh = new Set<bigint>();
      for (const eh of oHdrs) {
        if (seenEh.has(eh) || ents.length > CAD_EXPAND_DOC_ENTITIES) continue;
        seenEh.add(eh);
        BaseDwgParser.collectEntity(ents, this.parseEntity(eh));
      }
    } catch (e) { ParseWarn.skip("Dwg2010Parser.parseModelSpaceEntities", e); }
    return ents;
  }
}
