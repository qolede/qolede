// 【追加 0.580】DWG の R13 (AC1012)・R14 (AC1014)・R2000 (AC1015) の読み取り。
// 器は単純で、ファイルの先頭の位置表から節の位置を引く (圧縮も暗号も無い)。オブジェクトの位置はファイルの先頭からの位置。
// 図形の読み方は BaseDwgParser が版を見て切り替える。決まりは ODA の DWG 仕様書と、ezdwg (MIT) の CHANGELOG に書かれた失敗の型で確かめた。
import { FormatError } from '../common/errors';
import { CAD_EXPAND_DOC_ENTITIES } from '../common/limits';   // 【追加 0.948】
import { CadBlock, ParseWarn, Point2D } from './model';
import type { CadEntity } from './model';
import { BaseDwgParser } from './dwg-base';
import { DwgHelpers } from './dwg-helpers';
import { DwgKernel } from './dwg-kernel';   // 【追加 0.10921】

// R13〜R2000 の DWG (AC1012〜AC1015) を読む。区切り (セクション) の位置の表から図面の変数・クラス・オブジェクトの位置の表を読み、図形は BaseDwgParser の共通の読み方で読む
export class Dwg2000Parser extends BaseDwgParser {
  declare data: Uint8Array<ArrayBuffer>;
  declare objectMap: Map<any, any>;
  declare layerCtrl: bigint;
  declare psBlockKeyByHandle: Map<any, any>;
  declare objectsData: Uint8Array<ArrayBuffer>;
  // -------------------------------------------------------------------------------------------------
  constructor(buffer: ArrayBuffer) {
    super();
    this.data = new Uint8Array(buffer);
    this.objectMap = new Map();
    this.blockCtrl = 0n;
    this.layerCtrl = 0n;
    this.psBlockKeyByHandle = new Map();
    this.objectsData = this.data;
    this.ver = parseInt(String.fromCharCode(this.data[4], this.data[5]), 10);
    this.isR2013 = false;
  }
  // -------------------------------------------------------------------------------------------------
  // 【変更 0.1561】parse() は BaseDwgParser に 1 つにした (R13〜R2000・R2004・R2007・R2010 で同じだった)
  // -------------------------------------------------------------------------------------------------
  override readFileHeader() {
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
  // 【削除 0.9851】createObjReader。オブジェクトを開く読みは計算の部品 (rust/kernels の dwg_obj.rs) に移した (BaseDwgParser.getObjectReaderAndType)
  // -------------------------------------------------------------------------------------------------
  // BLOCK_HEADER を読む。中身は最初・最後の図形のハンドルと、図形ごとの「次」でたどる
  readBlockHeader(h: bigint) {
    const info = this.getObjectReaderAndType(this.objectMap.get(h));
    if (info.type !== 49) return null;
    // 【変更 0.10921】読み (見出し・名前・旗・基点・ハンドルの区画の最初と最後の図形) は rust/kernels の dwg_tbl.rs (dwg_tbl の 2011)
    const r = info.reader, { R, st, b } = this._kernOf(r).tbl(2011, info, this.ver);
    if (!Number.isNaN(R[2])) info.ds = R[2];
    if (st) throw DwgKernel.error(st);
    const name = DwgKernel.text(R, 5, b, r);
    const basePt = [R[13], R[14], R[15]];
    let first = 0n, last = 0n;
    if (R[8]) {
      first = DwgHelpers.resolveHandle(DwgKernel.ref(R, 18)!, h);
      last = DwgHelpers.resolveHandle(DwgKernel.ref(R, 23)!, h);
    }
    return { name, basePt, first, last };
  }
  // -------------------------------------------------------------------------------------------------
  // 【変更 0.1671】BLOCK_CONTROL を開いてハンドル部の頭を読む所は、R2004 以降と同じ BaseDwgParser._openBlockControl を使う (0.1670 までは同じ 7 行の写し)
  readControlEntries() {
    const c = this._openBlockControl();   // 【変更 0.10904】読みは rust/kernels の dwg_tbl.rs (dwg_tbl の 2008)
    const hdrs: bigint[] = [];
    for (let i = 0; i < c.nEnt; i++) hdrs.push(c.next());
    const msH = c.next();
    const psH = c.next();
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
  override parseBlocks() {
    const blocks: Record<string, CadBlock> = {};
    if (!this.blockCtrl) return blocks;
    try {
      const { hdrs, psH } = this.readControlEntries();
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
  override parseModelSpaceEntities() {
    if (!this.blockCtrl) return [];
    try {
      const { msH } = this.readControlEntries();
      const b = this.readBlockHeader(msH);
      if (b) return this.entitiesOf(b.first, b.last);
    } catch (e) { ParseWarn.skip("Dwg2000Parser.parseModelSpaceEntities", e); }
    return [];
  }
}
