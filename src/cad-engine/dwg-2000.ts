// 【追加 0.580】DWG の R13 (AC1012)・R14 (AC1014)・R2000 (AC1015) の読み取り。
// 器は単純で、ファイルの先頭の位置表から節の位置を引く (圧縮も暗号も無い)。オブジェクトの位置はファイルの先頭からの位置。
// 図形の読み方は BaseDwgParser が版を見て切り替える。決まりは ODA の DWG 仕様書と、ezdwg (MIT) の CHANGELOG に書かれた失敗の型で確かめた。
import { FormatError } from '../common/errors';
import { CAD_EXPAND_DOC_ENTITIES } from '../common/limits';   // 【追加 0.948】
import { CadBlock, ParseWarn, Point2D } from './model';
import type { CadEntity } from './model';
import { BaseDwgParser } from './dwg-base';
import { DwgBitReader } from './dwg-bits';
import { DwgHelpers } from './dwg-helpers';

export class Dwg2000Parser extends BaseDwgParser {
  declare data: Uint8Array<ArrayBuffer>;
  declare objectMap: Map<any, any>;
  declare layerCtrl: bigint;
  declare psBlockHandles: bigint[];
  declare psBlockKeyByHandle: Map<any, any>;
  declare objectsData: Uint8Array<ArrayBuffer>;
  // -------------------------------------------------------------------------------------------------
  constructor(buffer: ArrayBuffer) {
    super();
    this.data = new Uint8Array(buffer);
    this.objectMap = new Map();
    this.blockCtrl = 0n;
    this.layerCtrl = 0n;
    this.psBlockHandles = [];
    this.psBlockKeyByHandle = new Map();
    this.objectsData = this.data;
    this.ver = parseInt(String.fromCharCode(this.data[4], this.data[5]), 10);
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
    return this.attachGeoData(DwgHelpers.finishDocument(entities, blocks,
      this.parseLayoutInfos(this.psBlockKeyByHandle),
      this.psBlockHandles, this.objectMap, this.parseLayers(), DwgHelpers.applyLtScale(this.parseLineTypes(), this.headerVars?.ltScale), this.headerVars), drawOrder);   // 【変更 0.1212】ヘッダーの変数も渡す   // 【変更 0.970】全体の線種の尺度
  }
  // -------------------------------------------------------------------------------------------------
  readFileHeader() {
    const view = new DataView(this.data.buffer, this.data.byteOffset, this.data.byteLength);
    if (this.data.length < 0x40) throw new FormatError("DWG のファイルの先頭が短すぎます");
    this.textDecoder = new TextDecoder(DwgHelpers.getCharset(view.getInt16(0x13, true)));
    const n = view.getInt32(0x15, true);
    const sec = new Map<number, [number, number]>();
    for (let i = 0; i < n && i < 16; i++) {
      const p = 0x19 + i * 9;
      if (p + 9 > this.data.length) break;
      sec.set(this.data[p], [view.getUint32(p + 1, true), view.getUint32(p + 5, true)]);
    }
    const slice = (no: number) => {
      const s = sec.get(no);
      if (!s) return null;
      const end = Math.min(s[0] + s[1], this.data.length);
      return s[0] < end ? this.data.subarray(s[0], end) : null;
    };
    const handles = slice(2);
    if (!handles) throw new FormatError("DWG のオブジェクトの表が見つかりません");
    DwgHelpers.parseHandlesSection(handles, this.objectMap);
    this.headerVars = DwgHelpers.readHeaderVars(slice(0), this.ver, 0, this.textDecoder);   // 【追加 0.970】
    this.readClasses(slice(1));
    this.scanObjectTypes();
  }
  // -------------------------------------------------------------------------------------------------
  createObjReader(offset: number) {
    if (!Number.isInteger(offset) || offset < 0) throw new FormatError("createObjReader: 無効なoffset(" + offset + ")");
    const d = this.data;
    const [size, pos] = DwgHelpers.objectSize(d, offset);   // 【変更 0.1145】R2004 以降と同じ読み方 (3 語まで)
    const r = new DwgBitReader(d, pos * 8, (pos + size) * 8);
    if (this.textDecoder) r.setDecoder(this.textDecoder);
    r.preR2000 = this.ver <= 14;
    return r;
  }
  // -------------------------------------------------------------------------------------------------
  // BLOCK_HEADER を読む。中身は最初・最後の図形のハンドルと、図形ごとの「次」でたどる
  readBlockHeader(h: bigint) {
    const info = this.getObjectReaderAndType(this.objectMap.get(h));
    if (info.type !== 49) return null;
    const { numReactors, xDicMissing } = this._objHead(info);
    const r = info.reader;
    const name = r.readText();
    r.readBit();   // 64 フラグ
    r.readBS();    // 外部参照の番号
    r.readBit();   // 外部参照に依存
    r.readBit();   // 無名
    r.readBit();   // 属性あり
    const isXref = r.readBit(), overlaid = r.readBit();
    if (this.ver >= 15) r.readBit();
    const basePt = r.read3BD();
    const hr = this.handleSectionReader(info);
    hr.readHandle();   // 親
    for (let i = 0; i < numReactors; i++) hr.readHandle();
    if (!xDicMissing) hr.readHandle();
    hr.readHandle();   // NULL
    hr.readHandle();   // BLOCK
    let first = 0n, last = 0n;
    if (!isXref && !overlaid) {
      first = DwgHelpers.resolveHandle(hr.readHandle(), h);
      last = DwgHelpers.resolveHandle(hr.readHandle(), h);
    }
    return { name, basePt, first, last };
  }
  // -------------------------------------------------------------------------------------------------
  readControlEntries() {
    const info = this.getObjectReaderAndType(this.objectMap.get(this.blockCtrl));
    const { numReactors, xDicMissing } = this._objHead(info);
    const nEnt = info.reader.readBL();
    const hr = this.handleSectionReader(info);
    hr.readHandle();
    for (let i = 0; i < numReactors; i++) hr.readHandle();
    if (!xDicMissing) hr.readHandle();
    const hdrs: bigint[] = [];
    for (let i = 0; i < nEnt; i++) hdrs.push(DwgHelpers.resolveHandle(hr.readHandle(), this.blockCtrl));
    const msH = DwgHelpers.resolveHandle(hr.readHandle(), this.blockCtrl);
    const psH = DwgHelpers.resolveHandle(hr.readHandle(), this.blockCtrl);
    return { hdrs, msH, psH };
  }
  // -------------------------------------------------------------------------------------------------
  // 【修正 0.948】図形の数を room まで (R2004 以降と同じ CAD_EXPAND_DOC_ENTITIES。0.946 までは R2000 だけ上限が無く、
  // MINSERT を並べた細工で何億もの図形を作った。0802 のレビューの C4 の残り)
  entitiesOf(first: bigint, last: bigint, room = CAD_EXPAND_DOC_ENTITIES) {
    const ents: CadEntity[] = [];
    if (first && last) this.walkChain(first, last, h => { if (ents.length <= room) BaseDwgParser.collectEntity(ents, this.parseEntity(h)); });
    return ents;
  }
  // -------------------------------------------------------------------------------------------------
  parseBlocks() {
    const blocks: Record<string, CadBlock> = {};
    if (!this.blockCtrl) return blocks;
    try {
      const { hdrs, psH } = this.readControlEntries();
      if (psH) this.psBlockHandles.push(psH);
      DwgHelpers.appendPaperSpaceHandle(hdrs, psH);
      // 【修正 0.948】同じブロック見出しは 1 度だけ読み、図形の数は全部のブロックの合計で抑える (R2004 以降と同じ)
      const seenHdr = new Set<bigint>();
      let blockEnts = 0;
      for (const h of hdrs) {
        if (!this.objectMap.has(h) || seenHdr.has(h)) continue;
        seenHdr.add(h);
        let b = null;
        try { b = this.readBlockHeader(h); } catch (e) { ParseWarn.skip("Dwg2000Parser.readBlockHeader", e); }
        if (!b || /^\*model_space/i.test(b.name)) continue;
        const bName = DwgHelpers.uniquifyAnonymousBlockName(b.name, h);
        const bKey = DwgHelpers.uniqueBlockKey(blocks, bName);
        const ents = this.entitiesOf(b.first, b.last, Math.max(0, CAD_EXPAND_DOC_ENTITIES - blockEnts));
        blockEnts += ents.length;
        blocks[bKey] = new CadBlock(bKey, new Point2D(b.basePt[0], b.basePt[1]), ents);
        if (/^\*paper_space/i.test(bName)) this.psBlockKeyByHandle.set(h, bKey);
      }
    } catch (e) { ParseWarn.skip("Dwg2000Parser.parseBlocks", e); }
    return blocks;
  }
  // -------------------------------------------------------------------------------------------------
  parseModelSpaceEntities() {
    if (!this.blockCtrl) return [];
    try {
      const { msH } = this.readControlEntries();
      const b = this.readBlockHeader(msH);
      if (b) return this.entitiesOf(b.first, b.last);
    } catch (e) { ParseWarn.skip("Dwg2000Parser.parseModelSpaceEntities", e); }
    return [];
  }
}
