// 【追加 0.379】06-dwg.ts から分けた (中身は 0.378 のまま)。
import { FormatError } from '../common/errors';   // 【追加 0.567】
import { CadBlock, CadDimension, CadInsert, ParseWarn, Point2D } from './00-model';
import type { CadEntity } from './00-model';
import { BaseDwgParser } from './06-dwg-base';
import { DwgBitReader, DwgDecompressor } from './06-dwg-bits';
import { DwgHelpers } from './06-dwg-helpers';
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
    this.textCharset = 'windows-1252';
  }
  // -------------------------------------------------------------------------------------------------
  parse() {
    this.readFileHeader();
    const blocks = this.parseBlocks();
    const entities = this.parseModelSpaceEntities();
    // 【変更 0.134】第 3 引数はこれまで常に空の Map だった。
    // LAYOUT から読んだシート名・タブ順をここで渡す。
    return DwgHelpers.finishDocument(entities, blocks,
      this.parseLayoutInfos(this.psBlockKeyByHandle),
      this.psBlockHandles, this.objectMap, this.parseLayers());
  }
  // -------------------------------------------------------------------------------------------------
  // ---- Container Format (Chapter 4) ----
  readFileHeader() {
    // 4.1 R2004 File Header
    this.textCharset = DwgHelpers.getCharset(this.fileBuffer.getInt16(0x13, true));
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
    const pageMapId = hdr.getInt32(0x50, true);
    const pageMapAddr = hdr.getBigInt64(0x54, true);
    const secMapId = hdr.getInt32(0x5C, true);
    const mapData = this.readSystemSection(0x100 + Number(pageMapAddr), 0x41630E3B);
    const mapBuf = new DataView(mapData.buffer, mapData.byteOffset, mapData.byteLength);
    let addr = 0x100,
      pos = 0;
    while (pos < mapData.length) {
      const pageNum = mapBuf.getInt32(pos, true);
      pos += 4;
      const secSize = mapBuf.getInt32(pos, true);
      pos += 4;
      if (pageNum <= 0 && pos + 16 <= mapData.length) pos += 16;
      this.sectionPages.push({
        id: pageNum,
        addr,
        size: secSize
      });
      addr += secSize;
    }
    const secMapPage = this.sectionPages.find(p => p.id === Number(secMapId));
    const secMapData = this.readSystemSection(secMapPage.addr, 0x4163003B);
    this.readDataSectionMap(secMapData);
  }
  // -------------------------------------------------------------------------------------------------
  readSystemSection(offset: number, expectedType: number) {
    const type = this.fileBuffer.getInt32(offset, true);
    if (type !== expectedType) throw new FormatError("Invalid section type");
    const decSize = this.fileBuffer.getInt32(offset + 4, true);
    const compSize = this.fileBuffer.getInt32(offset + 8, true);
    return DwgDecompressor.decompress(this.data.subarray(offset + 20, offset + 20 + compSize), decSize);
  }
  // -------------------------------------------------------------------------------------------------
  readDataSectionMap(mapData: Uint8Array) {
    const buf = new DataView(mapData.buffer, mapData.byteOffset, mapData.byteLength);
    const numDesc = buf.getInt32(0, true);
    let pos = 20;
    // 修正: ヘッダーデータを遅延解析するために保持する変数を追加
    let headerData = null;
    for (let i = 0; i < numDesc; i++) {
      pos += 8; // Size of section (8バイト、未使用)をスキップ
      const pageCount = buf.getInt32(pos, true);
      pos += 4;
      const maxDecSize = buf.getInt32(pos, true);
      pos += 4;
      pos += 4; // 【重大バグ修正】不明な固定値フィールド(4バイト)のみをスキップする。
      // 以前はここで12バイト分スキップしていたため、本来compressedフラグを
      // 読むべき位置でsectionIdの値を誤って読んでおり(そしてセクション名の
      // 読み取り開始位置も4バイトずれて)、名前比較が一致せずファイル全体が
      // 読めなくなっていた。
      const comp = buf.getInt32(pos, true);
      pos += 4; // compressed
      pos += 4; // sectionId(未使用、スキップ)
      pos += 4; // encrypted(未使用、スキップ)
      const nameBytes = new Uint8Array(mapData.buffer, mapData.byteOffset + pos, 64);
      const name = DwgHelpers.extractString(nameBytes);
      pos += 64;
      if (name === "AcDb:AcDbObjects" || name === "AcDb:Handles" || name === "AcDb:Header") {
        const pages = [];
        let total = 0;
        for (let p = 0; p < pageCount; p++) {
          const pId = buf.getInt32(pos, true);
          pos += 4;
          const dSize = buf.getInt32(pos, true);
          pos += 12;
          const page = this.sectionPages.find(x => x.id === pId);
          const cData = this.data.subarray(page.addr + 32, page.addr + 32 + dSize);
          const dData = comp === 2 ? DwgDecompressor.decompress(cData, maxDecSize) : cData;
          pages.push(dData);
          total += dData.length;
        }
        const combined = new Uint8Array(total);
        let cOff = 0;
        for (const p of pages) {
          combined.set(p, cOff);
          cOff += p.length;
        }
        // 分岐処理を修正
        if (name === "AcDb:AcDbObjects") this.objectsData = combined;
        else if (name === "AcDb:Handles") DwgHelpers.parseHandlesSection(combined, this.objectMap);
        else if (name === "AcDb:Header") headerData = combined; // 即座に解析せず保持
      } else {
        pos += pageCount * 16;
      }
    }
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
    this.scanForControlObjects();
  }
  // -------------------------------------------------------------------------------------------------
  // 【機能追加】blockCtrl/layerCtrl/ltypeCtrlをオブジェクトマップ全体から
  // 探す処理を独立したメソッドに抽出(headerDataの有無に関わらず常に呼べるようにする)
  scanForControlObjects() {
    for (const [h, off] of this.objectMap.entries()) {
      if (off < 0 || off >= this.objectsData.length) continue;
      try {
        const r = this.createObjReader(off);
        const type = r.readBS();
        if (type === 48) this.blockCtrl = h;
        else if (type === 50) this.layerCtrl = h;
        else if (type === 56) this.ltypeCtrl = h;
      } catch (e) { ParseWarn.skip("Dwg2004Parser.scanForControlObjects", e); }
    }
  }
  // -------------------------------------------------------------------------------------------------
  createObjReader(offset: number) {
    // 【重大バグ修正】offsetがundefined/NaNの場合の無限ループを防止
    // (2007/2010版のcreateObjCtxと同じ原因)
    if (!Number.isInteger(offset) || offset < 0) {
      throw new FormatError("createObjReader: 無効なoffset(" + offset + ")");
    }
    const view = new DataView(this.objectsData.buffer, this.objectsData.byteOffset, this.objectsData.byteLength);
    let size = 0,
      shift = 0,
      word, pos = offset;
    do {
      word = view.getUint16(pos, true);
      pos += 2;
      size |= (word & 0x7FFF) << shift;
      shift += 15;
    } while (word & 0x8000);
    const r = new DwgBitReader(this.objectsData, pos * 8, (pos + size) * 8);
    r.setTextCharset(this.textCharset);
    return r;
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
      const eed = r.readBS();
      if (eed > 0) return blocks; // minimal skip
      const numReactors = r.readBL();
      const xD = r.readBit();
      const numEntries = r.readBL();
      r.positionSet(start + ds);
      r.readHandle();
      for (let i = 0; i < numReactors; i++) r.readHandle();
      if (!xD) r.readHandle();
      const hdrs = [];
      for (let i = 0; i < numEntries; i++) hdrs.push(DwgHelpers.resolveHandle(r.readHandle(), this.blockCtrl));
      const msH = DwgHelpers.resolveHandle(r.readHandle(), this.blockCtrl);
      const psH = DwgHelpers.resolveHandle(r.readHandle(), this.blockCtrl);
      if (psH) this.psBlockHandles.push(psH);
      // 【追加 0.133】末尾の *PAPER_SPACE も解析対象に入れる。詳細は
      // DwgHelpers.appendPaperSpaceHandle() のコメント。
      DwgHelpers.appendPaperSpaceHandle(hdrs, psH);
      for (const h of hdrs) {
        if (!this.objectMap.has(h)) continue; // 無効/存在しないハンドルはスキップ
        const br = this.createObjReader(this.objectMap.get(h));
        const bst = br.position();
        if (br.readBS() !== 49) continue;
        const bds = br.readRL();
        br.readHandle();
        const beed = br.readBS();
        if (beed > 0) continue;
        const bReac = br.readBL();
        const bxD = br.readBit();
        const rawBName = br.readText();
        if (rawBName.startsWith("*Model_Space")) continue;
        // 【重大バグ修正】readBlockHeaderNameと同じ一意化ロジックを適用しないと、
        // CadInsert.blockName()(一意化済み)とblocks{}辞書のキー(未一意化)が
        // 食い違い、ブロック参照が一切見つからなくなる。詳細はDwgHelpers.
        // uniquifyAnonymousBlockNameのコメントを参照。
        const bName = DwgHelpers.uniquifyAnonymousBlockName(rawBName, h);
        br.readBit();
        br.readBS();
        br.readBit();
        br.readBit();
        br.readBit();
        br.readBit();
        br.readBit();
        br.readBit();
        const oCnt = br.readBL();
        const basePt = br.read3BD();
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
        for (let i = 0; i < oCnt; i++) oHdrs.push(DwgHelpers.resolveHandle(br.readHandle(), h));
        const ents = [];
        for (const eh of oHdrs) {
          const ent = this.parseEntity(eh);
          if (ent) ents.push(ent);
        }
        // 【変更 0.133】同名の *Paper_Space が複数あるので、入れる直前に
        // キーを一意化する (ふつうのブロックは従来どおり後勝ちの上書き)。
        const bKey = DwgHelpers.uniqueBlockKey(blocks, bName);
        blocks[bKey] = new CadBlock(bKey, new Point2D(basePt[0], basePt[1]), ents);
        // 【追加 0.134】用紙空間だけ「ハンドル → blocks{} のキー」を控える。
        // LAYOUT (シート名・タブ順) と結び付けるのに使う。
        if (/^\*paper_space/i.test(bName)) this.psBlockKeyByHandle.set(h, bKey);
      }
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
      const eed = r.readBS();
      if (eed > 0) return ents;
      const numReactors = r.readBL();
      const xD = r.readBit();
      const numEntries = r.readBL();
      r.positionSet(start + ds);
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
      const beed = br.readBS();
      if (beed > 0) return ents;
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
      for (const eh of oHdrs) {
        const ent = this.parseEntity(eh);
        if (ent) ents.push(ent);
      }
    } catch (e) { ParseWarn.skip("Dwg2004Parser.parseModelSpaceEntities", e); }
    return ents;
  }
  // -------------------------------------------------------------------------------------------------
  parseEntity(h: bigint) {
    if (!this.objectMap.has(h)) return null;
    try {
      const r = this.createObjReader(this.objectMap.get(h));
      const objectDataStart = r.position();
      const type = r.readBS();
      const ds = r.readRL();
      const selfH = DwgHelpers.resolveHandle(r.readHandle(), 0n);
      let eed = r.readBS();
      while (eed > 0) {
        r.readHandle();
        r.skip(eed * 8);
        eed = r.readBS();
      }
      if (r.readBit()) {
        const gSize = r.readRL();
        r.skip(gSize * 8);
      }
      const mode = r.readBB(),
        reac = r.readBL(),
        xD = r.readBit(),
        col = r.readENC();
      r.readBD();
      const ltF = r.readBB(),
        plF = r.readBB();
      r.readBS();
      const lw = r.readUnsignedByte();
      // 図形固有データを解析(この時点ではレイヤー"0"・線種"CONTINUOUS"の仮値)
      let entity = this.parseEntityCommon(r, type, selfH, col, lw);
      if (!entity) return null;
      // 【機能追加】ハンドルストリーム(objectDataStart+ds)にジャンプし、
      // 所有者・リアクター・XDictionary・レイヤー・線種・プロットスタイルの
      // 各ハンドルを読み、レイヤー名・線種名を正しく解決する
      r.positionSet(objectDataStart + ds);
      const hasOwner = (mode === 0);
      if (hasOwner) r.readHandle();
      for (let i = 0; i < reac; i++) r.readHandle();
      if (!xD) r.readHandle();
      const layerHandle = DwgHelpers.resolveHandle(r.readHandle(), selfH);
      const layerName = this.resolveLayerName(layerHandle);
      let lineTypeName = "";
      if (ltF === 3) {
        const ltHandle = DwgHelpers.resolveHandle(r.readHandle(), selfH);
        lineTypeName = this.resolveLineTypeName(ltHandle);
      }
      if (plF === 3) r.readHandle();
      entity = DwgHelpers.setEntityProps(entity, selfH, layerName, col, lineTypeName, lw);
      // CadInsertはハンドルストリームの続きにブロックヘッダーハンドルを持つ
      // (属性付きの場合は所有ATTRIBハンドル群+SEQENDハンドルが先に入る)
      if (entity instanceof CadInsert && type === 7) {
        if (this.insertHasAttribs) {
          for (let i = 0; i < (this.insertOwnedObjectCount || 0); i++) r.readHandle();
          r.readHandle(); // SEQENDハンドル
        }
        const blockHeaderHandle = DwgHelpers.resolveHandle(r.readHandle(), selfH);
        const blockName = this.readBlockHeaderName(blockHeaderHandle);
        if (blockName) {
          entity = new CadInsert(blockName, entity.insertionPoint(), entity.xScale(), entity.yScale(), entity.rotation(), entity.properties());
        }
      }
      // CadDimensionも同様にDIMSTYLEハンドル+BLOCK_HEADERハンドルを持つ
      if (entity instanceof CadDimension && type >= 20 && type <= 26) {
        r.readHandle(); // DIMSTYLEハンドル(スキップ)
        const blockHeaderHandle = DwgHelpers.resolveHandle(r.readHandle(), selfH);
        const blockName = this.readBlockHeaderName(blockHeaderHandle);
        if (blockName) {
          entity = new CadDimension(blockName, entity.definitionPoint(), entity.textMidpoint(), entity.featurePoint1(), entity.featurePoint2(), entity.dimensionType(), entity.dimensionText(), entity.actualMeasurement(), entity.dimRotation(), entity.properties(), entity.txtH, entity.txtRot);
        }
      }
      return entity;
    } catch (e) {
      return null;
    }
  }
}
