// 【追加 0.379】06-dwg.ts から分けた (中身は 0.378 のまま)。
import { FormatError } from '../common/errors';   // 【追加 0.567】
import { CadBlock, CadDimension, CadInsert, ParseWarn, Point2D } from './00-model';
import type { CadEntity } from './00-model';
import { BaseDwgParser } from './06-dwg-base';
import { DwgBitReader } from './06-dwg-bits';
import { DwgHelpers } from './06-dwg-helpers';
// =================================================================================================
// ====== DWG R2007 Parser ======
/**
 * Parser for DWG R2007 (AC1021) file format.
 * <p>
 * Implements the R2007-specific container format based on LibreDWG's decode_r2007.c:
 * <ul>
 *   <li>Reed-Solomon de-interleaving (not XOR magic) for the file header at 0x80</li>
 *   <li>R2007-specific LZ77 decompression with byte reordering</li>
 *   <li>Pages start at offset 0x480</li>
 *   <li>System pages use RS(255,239), data pages use RS(255,251)</li>
 *   <li>Section names are UTF-16LE</li>
 * </ul>
 * <p>
 * Object-level encoding (Chapter 20):
 * <ul>
 *   <li>Object type encoded as BS (bitshort), not OT</li>
 *   <li>Object data includes RL (size in bits before handles)</li>
 *   <li>Strings are TU (UTF-16LE Unicode), not T (codepage-encoded)</li>
 *   <li>No separate string/handle streams within objects</li>
 *   <li>Entity common data includes materialFlags (BB) and shadowFlags (RC)</li>
 * </ul>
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
  declare psBlockHandles: any[];
  declare psBlockKeyByHandle: Map<any, any>;
  declare objectsData: Uint8Array<ArrayBuffer>;   // 読み始めるまでは null (読み始めてからしか使わない)
  // -------------------------------------------------------------------------------------------------
  constructor(buffer: ArrayBuffer) {
    super();
    this.fileBuffer = new DataView(buffer);
    this.data = new Uint8Array(buffer);
    this.pagesMap = new Map();
    this.sectionInfos = [];
    this.objectMap = new Map();
    this.blockCtrl = 0n;   // 【変更 0.131】ハンドルは BigInt
    this.layerCtrl = 0n; // 【v0.91】

    this.psBlockHandles = [];
    // 【追加 0.134】用紙空間ブロックの「ハンドル → blocks{} のキー」。
    // parseBlocks() が埋め、parseLayoutInfos() が引く。
    this.psBlockKeyByHandle = new Map();
    this.objectsData = null!;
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
  // ==== R2007 Container Format ====
  // ---- RS de-interleaving ----
  /**
   * Reed-Solomon de-interleaving (NOT real error correction -- just byte reordering).
   * dst[i * dataSize + j] = src[i + j * blockCount]
   */
  static decodeRs(src: Uint8Array, blocks: number, size: number) {
    const dst = new Uint8Array(blocks * size);
    for (let i = 0; i < blocks; i++) {
      let b = i;
      for (let j = 0; j < size; j++) {
        if (b < src.length) dst[i * size + j] = src[b];
        b += blocks;
      }
    }
    return dst;
  }
  // -------------------------------------------------------------------------------------------------
  // ---- R2007 Decompression (translated from LibreDWG decode_r2007.c) ----
  /**
   * R2007-specific LZ77 decompression with byte reordering.
   * Faithfully translated from LibreDWG's decompress_r2007() in decode_r2007.c.
   * <p>
   * Uses mutable int arrays for src/dst positions to simulate C pointer arithmetic.
   */
  static decompressR2007(src: Uint8Array, dstSize: number) {
    const dst = new Uint8Array(dstSize);
    let si = 0,
      di = 0;
    if (src.length < 2 || dstSize === 0) return dst;
    let op = src[si++];
    let len = 0;
    if ((op & 0xF0) === 0x20) {
      // 【重大バグ修正】Java版は length を読む前に2バイトスキップしている
      // (si += 2)。この処理が欠落していたため、最初から2バイトずれた
      // 位置を読んでおり、R2007形式のファイルヘッダー解凍が常に破綻していた。
      si += 2;
      len = src[si++] & 7;
      if (len === 0) return dst;
    }
    const readLit = () => {
      let l = op + 8;
      if (l === 0x17) {
        if (si >= src.length) return l;
        let n = src[si++];
        l += n;
        if (n === 0xFF) {
          do {
            if (si + 1 >= src.length) break;
            n = src[si++] | (src[si++] << 8);
            l += n;
          } while (n === 0xFFFF);
        }
      }
      return l;
    };
    const copyMap = [
      [],
      [0],
      [1, 0],
      [2, 1, 0],
      [0, 1, 2, 3],
      [4, 0, 1, 2, 3],
      [5, 1, 2, 3, 4, 0],
      [6, 5, 1, 2, 3, 4, 0],
      [0, 1, 2, 3, 4, 5, 6, 7],
      [8, 0, 1, 2, 3, 4, 5, 6, 7],
      [9, 1, 2, 3, 4, 5, 6, 7, 8, 0],
      [10, 9, 1, 2, 3, 4, 5, 6, 7, 8, 0],
      [8, 9, 10, 11, 0, 1, 2, 3, 4, 5, 6, 7],
      [12, 8, 9, 10, 11, 0, 1, 2, 3, 4, 5, 6, 7],
      [13, 9, 10, 11, 12, 1, 2, 3, 4, 5, 6, 7, 8, 0],
      [14, 13, 9, 10, 11, 12, 1, 2, 3, 4, 5, 6, 7, 8, 0],
      [8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7],
      [9, 10, 11, 12, 13, 14, 15, 16, 8, 0, 1, 2, 3, 4, 5, 6, 7],
      [17, 9, 10, 11, 12, 13, 14, 15, 16, 1, 2, 3, 4, 5, 6, 7, 8, 0],
      [18, 17, 16, 8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7],
      [16, 17, 18, 19, 8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7],
      [20, 16, 17, 18, 19, 8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7],
      [21, 20, 16, 17, 18, 19, 8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7],
      [22, 21, 20, 16, 17, 18, 19, 8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7],
      [16, 17, 18, 19, 20, 21, 22, 23, 8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7],
      [17, 18, 19, 20, 21, 22, 23, 24, 16, 8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7],
      [25, 17, 18, 19, 20, 21, 22, 23, 24, 16, 8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7],
      [26, 25, 17, 18, 19, 20, 21, 22, 23, 24, 16, 8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7],
      [24, 25, 26, 27, 16, 17, 18, 19, 20, 21, 22, 23, 8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7],
      [28, 24, 25, 26, 27, 16, 17, 18, 19, 20, 21, 22, 23, 8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7],
      [29, 28, 24, 25, 26, 27, 16, 17, 18, 19, 20, 21, 22, 23, 8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7],
      [30, 26, 27, 28, 29, 18, 19, 20, 21, 22, 23, 24, 25, 10, 11, 12, 13, 14, 15, 16, 17, 2, 3, 4, 5, 6, 7, 8, 9, 1, 0]
    ];
    while (si < src.length) {
      if (len === 0) len = readLit();
      if (di + len > dstSize || si + len > src.length) len = Math.min(dstSize - di, src.length - si);
      if (len <= 0) break;
      while (len >= 32) {
        dst.set(src.subarray(si + 24, si + 32), di);
        dst.set(src.subarray(si + 16, si + 24), di + 8);
        dst.set(src.subarray(si + 8, si + 16), di + 16);
        dst.set(src.subarray(si, si + 8), di + 24);
        si += 32;
        di += 32;
        len -= 32;
      }
      if (len > 0) {
        const m = copyMap[len];
        for (let k = 0; k < len; k++) dst[di + k] = src[si + m[k]];
        si += len;
        di += len;
        len = 0;
      }
      if (si >= src.length) break;
      op = src[si++];
      let off = 0,
        iLen = 0;
      const rI = () => {
        switch (op >> 4) {
          case 0:
            iLen = (op & 0xF) + 0x13;
            off = src[si++];
            op = src[si++];
            iLen += ((op >> 3) & 0x10);
            off += ((op & 0x78) << 5) + 1;
            break;
          case 1:
            iLen = (op & 0xF) + 3;
            off = src[si++];
            op = src[si++];
            off += ((op & 0xF8) << 5) + 1;
            break;
          case 2:
            off = src[si++] | (src[si++] << 8);
            iLen = op & 7;
            if ((op & 8) === 0) {
              op = src[si++];
              iLen += (op & 0xF8);
            } else {
              off++;
              iLen += (src[si++] << 3);
              op = src[si++];
              iLen += ((op & 0xF8) << 8) + 0x100;
            }
            break;
          default:
            iLen = op >> 4;
            off = op & 0xF;
            op = src[si++];
            off += ((op & 0xF8) << 1) + 1;
            break;
        }
      };
      rI();
      while (true) {
        if (di + iLen > dstSize) iLen = dstSize - di;
        if (iLen <= 0 || off > di) break;
        let ref = di - off;
        for (let k = 0; k < iLen; k++) dst[di + k] = dst[ref + k];
        di += iLen;
        len = op & 7;
        if (len !== 0 || si >= src.length) break;
        op = src[si++];
        if ((op >> 4) === 0) break;
        if ((op >> 4) === 0xF) op &= 0xF;
        rI();
      }
    }
    return dst;
  }
  // -------------------------------------------------------------------------------------------------
  // ---- R2007 File Header ----
  readFileHeader() {
    // Read 0x3D8 bytes at offset 0x80
    // RS de-interleave with blockCount=3, dataSize=239 -> 717 bytes
    const rsDec = Dwg2007Parser.decodeRs(this.data.subarray(0x80, 0x80 + 0x3D8), 3, 239);
    // First 32 bytes of decoded data:
    // seqCrc(8), seqKey(8), comprCrc(8), comprLen(4), len2(4)
    const hdr = new DataView(rsDec.buffer, rsDec.byteOffset, rsDec.byteLength);
    const compL = hdr.getInt32(24, true);
    const fhData = compL > 0 ? Dwg2007Parser.decompressR2007(rsDec.subarray(32, 32 + compL), 272) : rsDec.subarray(32, 304);
    const fh = new DataView(fhData.buffer, fhData.byteOffset, fhData.byteLength);
    const pMapOff = fh.getBigInt64(56, true),
      pMapC = fh.getBigInt64(80, true),
      pMapU = fh.getBigInt64(88, true);
    const pMapCorr = fh.getBigInt64(24, true);
    const secMapId = fh.getBigInt64(192, true),
      secMapC = fh.getBigInt64(176, true),
      secMapU = fh.getBigInt64(200, true),
      secMapCorr = fh.getBigInt64(216, true);
    const pMapData = this.readSystemPage(pMapC, pMapU, pMapCorr, 0x480 + Number(pMapOff));
    const pb = new DataView(pMapData.buffer, pMapData.byteOffset, pMapData.byteLength);
    let cOff = 0x480;
    for (let i = 0; i < pb.byteLength; i += 16) {
      const s = pb.getBigInt64(i, true),
        id = pb.getBigInt64(i + 8, true);
      if (s <= 0 && id <= 0) break;
      if (id > 0) this.pagesMap.set(Number(id), {
        s,
        off: cOff
      });
      cOff += Number(s);
    }
    const secMapData = this.readSystemPage(secMapC, secMapU, secMapCorr, this.pagesMap.get(Number(secMapId)).off);
    const sb = new DataView(secMapData.buffer, secMapData.byteOffset, secMapData.byteLength);
    let p = 0;
    let headerData = null; // 【重大バグ修正】ループ外のif(headerData)で参照するため、ここで宣言する
    while (p + 64 <= sb.byteLength) {
      const nLen = sb.getBigInt64(p + 32, true),
        pCnt = sb.getBigInt64(p + 56, true);
      p += 64;
      if (nLen < 0 || nLen > 1024) break; // 明らかに不正な値のみ本当に打ち切る
      if ((nLen as any) === 0) continue;   // 【注 0.294】nLen は BigInt なので、この比べ方は成り立たない (0.293 までと同じ動きのまま)。 // 【重大バグ修正】name長0・ページ数0の空(未使用)エントリは
      // リストの終端ではなくスキップ対象。実データ(building.dwg)で、この空エントリの
      // 直後にAcDb:Header等の本来のセクションが続くケースを確認した。
      const nameBytes = new Uint8Array(secMapData.buffer, secMapData.byteOffset + p, Number(nLen));
      const sName = new TextDecoder('utf-16le').decode(nameBytes).replace(/\0/g, '');
      p += Number(nLen);
      const pages = [];
      for (let k = 0; k < Number(pCnt); k++) {
        pages.push({
          pId: Number(sb.getBigInt64(p + 16, true)),
          uSize: Number(sb.getBigInt64(p + 24, true)),
          cSize: Number(sb.getBigInt64(p + 32, true))
        });
        p += 56;
      }
      if (sName === "AcDb:AcDbObjects") this.objectsData = this.readDataSection(pages);
      else if (sName === "AcDb:Handles") DwgHelpers.parseHandlesSection(this.readDataSection(pages), this.objectMap);
      else if (sName === "AcDb:Header") headerData = this.readDataSection(pages);
    }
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
    for (const [h, off] of this.objectMap.entries()) {
      try {
        const ctx = this.createObjCtx(off);
        if (ctx.type === 48) this.blockCtrl = h;
        // 【v0.91】LAYER_CONTROL(型 50)を探していなかったため、
        // R2007/R2010 では parseLayers() が起動すらできなかった。
        else if (ctx.type === 50) this.layerCtrl = h;
      } catch (e) { ParseWarn.skip("Dwg2007Parser.readFileHeader", e); }
    }
  }
  // -------------------------------------------------------------------------------------------------
  readSystemPage(sComp: number | bigint, sUncomp: number | bigint, repeat: number | bigint, fileOff: number) {
    const peSize = ((Number(sComp) + 7) & ~7) * Number(repeat);
    const bc = Math.floor((peSize + 238) / 239);
    const rsSize = (bc * 255 + 7) & ~7;
    const rsData = this.data.subarray(fileOff, fileOff + rsSize);
    const peData = Dwg2007Parser.decodeRs(rsData, bc, 239);
    return Number(sComp) < Number(sUncomp) ? Dwg2007Parser.decompressR2007(peData.subarray(0, Number(sComp)), Number(sUncomp)) : peData.subarray(0, Number(sUncomp));
  }
  // -------------------------------------------------------------------------------------------------
  readDataSection(pages: { pId: number; cSize: number; uSize: number }[]) {
    const bufs = [];
    let tot = 0;
    for (const p of pages) {
      const phys = this.pagesMap.get(p.pId);
      if (!phys) continue;
      const peSize = (p.cSize + 7) & ~7;
      const bc = Math.floor((peSize + 250) / 251);
      const rsSize = (bc * 255 + 7) & ~7;
      const rsData = this.data.subarray(phys.off, phys.off + rsSize);
      const peData = Dwg2007Parser.decodeRs(rsData, bc, 251);
      const d = p.cSize < p.uSize ? Dwg2007Parser.decompressR2007(peData.subarray(0, p.cSize), p.uSize) : peData.subarray(0, p.uSize);
      bufs.push(d);
      tot += d.length;
    }
    const out = new Uint8Array(tot);
    let c = 0;
    for (const b of bufs) {
      out.set(b, c);
      c += b.length;
    }
    return out;
  }
  // -------------------------------------------------------------------------------------------------
  // 【機能追加】resolveLayerName等のオブジェクト検査用に、type/dsを一切
  // 読み進めない「素の」リーダーを返す。createObjCtxはtype+dsまで読み進めて
  // しまうため(エンティティ解析フローでは都合が良いが)、オブジェクト種別を
  // 自分で読みたい呼び出し元には不向き。サイズデコード処理のみを共有する。
  createRawObjectReader(offset: number) {
    if (!Number.isInteger(offset) || offset < 0) {
      throw new FormatError("createRawObjectReader: 無効なoffset(" + offset + ")");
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
    return new DwgBitReader(this.objectsData, pos * 8, (pos + size) * 8);
  }
  // -------------------------------------------------------------------------------------------------
  createObjCtx(offset: number) {
    // 【重大バグ修正】offsetがundefined/NaNの場合、DataView.getUint16等が
    // 暗黙的に0へ変換してしまい、pos(=offset+2など)がNaNになっても
    // 同じ理由で常にオフセット0を読み続けるため、サイズ用の
    // do...whileループが終了条件(高位ビット)を満たす限り無限ループに陥る。
    // (実データで確認: 無効ハンドル0を誤って解決しようとして発生)
    if (!Number.isInteger(offset) || offset < 0) {
      throw new FormatError("createObjCtx: 無効なoffset(" + offset + ")");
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
    const dataStartBit = pos * 8,
      dataEndBit = (pos + size) * 8;
    const r = new DwgBitReader(this.objectsData, dataStartBit, dataEndBit);
    const type = r.readBS();
    const ds = r.readRL();
    // 【重大バグ修正】以前は境界チェックを一切行わずhasStringsBitPosの
    // ビットを読んでいたため、ds(dataSizeBits)が実際のオブジェクトサイズと
    // 矛盾する場合に範囲外のビット位置を参照し、文字列ストリームの検出が
    // 誤動作していた(実データ: BLOCK_HEADER等のstringReaderが常にnullに
    // なり、ブロック名が解決できなかった)。mathacad Dwg2007Parser.java の
    // 完全な境界チェック(hasStringsBitPos/rsBitPos/hiRsBitPos/
    // stringStreamStartBitそれぞれ)を移植する。
    let str = null;
    const hasStringsBitPos = dataStartBit + ds - 1;
    if (hasStringsBitPos > dataStartBit && hasStringsBitPos < dataEndBit) {
      const hasStringStream = ((this.objectsData[hasStringsBitPos >> 3] >> (7 - (hasStringsBitPos & 7))) & 1) === 1;
      if (hasStringStream) {
        const rsBitPos = hasStringsBitPos - 16;
        if (rsBitPos >= dataStartBit) {
          const sizeReader = new DwgBitReader(this.objectsData, rsBitPos, hasStringsBitPos);
          let strDataSize = sizeReader.readUnsignedRS();
          let sizeInfoBits = 17; // 16ビットRS + フラグ1ビット
          if (strDataSize & 0x8000) {
            const hiRsBitPos = rsBitPos - 16;
            if (hiRsBitPos >= dataStartBit) {
              const hiReader = new DwgBitReader(this.objectsData, hiRsBitPos, rsBitPos);
              const hiSize = hiReader.readUnsignedRS();
              strDataSize = (strDataSize & 0x7FFF) | (hiSize << 15);
              sizeInfoBits += 16;
            }
          }
          const stringStreamEndBit = dataStartBit + ds - sizeInfoBits;
          const stringStreamStartBit = stringStreamEndBit - strDataSize;
          if (stringStreamStartBit >= dataStartBit && stringStreamStartBit < stringStreamEndBit) {
            str = new DwgBitReader(this.objectsData, stringStreamStartBit, stringStreamEndBit);
          }
        }
      }
    }
    return {
      reader: r,
      stringReader: str,
      type,
      ds,
      start: pos * 8
    };
  }
  // -------------------------------------------------------------------------------------------------
  parseBlocks() {
    const blocks: Record<string, CadBlock> = {};
    if (!this.blockCtrl) return blocks;
    try {
      const ctx = this.createObjCtx(this.objectMap.get(this.blockCtrl));
      ctx.reader.readHandle();
      let eed = ctx.reader.readBS();
      while (eed > 0) {
        ctx.reader.readHandle();
        ctx.reader.skip(eed * 8);
        eed = ctx.reader.readBS();
      }
      const nReac = ctx.reader.readBL();
      const xD = ctx.reader.readBit();
      const nEnt = ctx.reader.readBL();
      ctx.reader.positionSet(ctx.start + ctx.ds);
      ctx.reader.readHandle();
      for (let i = 0; i < nReac; i++) ctx.reader.readHandle();
      if (!xD) ctx.reader.readHandle();
      const hdrs = [];
      for (let i = 0; i < nEnt; i++) hdrs.push(DwgHelpers.resolveHandle(ctx.reader.readHandle(), this.blockCtrl));
      // 【追加 0.133】末尾は *MODEL_SPACE, *PAPER_SPACE の順。
      const msH = DwgHelpers.resolveHandle(ctx.reader.readHandle(), this.blockCtrl);
      const psH = DwgHelpers.resolveHandle(ctx.reader.readHandle(), this.blockCtrl);
      if (psH) this.psBlockHandles.push(psH);
      DwgHelpers.appendPaperSpaceHandle(hdrs, psH);
      for (const h of hdrs) {
        if (!this.objectMap.has(h)) continue; // 無効/存在しないハンドルはスキップ
        const bCtx = this.createObjCtx(this.objectMap.get(h));
        if (bCtx.type !== 49) continue;
        bCtx.reader.readHandle();
        let beed = bCtx.reader.readBS();
        while (beed > 0) {
          bCtx.reader.readHandle();
          bCtx.reader.skip(beed * 8);
          beed = bCtx.reader.readBS();
        }
        const bnReac = bCtx.reader.readBL();
        const bxD = bCtx.reader.readBit();
        const rawBName = bCtx.stringReader ? bCtx.stringReader.readTU() : "";
        if (rawBName.startsWith("*Model_Space")) continue;
        // 【重大バグ修正】readBlockHeaderNameと同じ一意化ロジックを適用しないと、
        // CadInsert.blockName()(一意化済み)とblocks{}辞書のキー(未一意化)が
        // 食い違い、ブロック参照が一切見つからなくなる。詳細はDwgHelpers.
        // uniquifyAnonymousBlockNameのコメントを参照。
        const bName = DwgHelpers.uniquifyAnonymousBlockName(rawBName, h);
        bCtx.reader.readBit();
        bCtx.reader.readBit();
        bCtx.reader.readBit();
        bCtx.reader.readBit();
        bCtx.reader.readBit();
        bCtx.reader.readBit();
        bCtx.reader.readBit();
        const oCnt = bCtx.reader.readBL();
        const basePt = bCtx.reader.read3BD();
        bCtx.reader.positionSet(bCtx.start + bCtx.ds);
        bCtx.reader.readHandle();
        for (let i = 0; i < bnReac; i++) bCtx.reader.readHandle();
        if (!bxD) bCtx.reader.readHandle();
        bCtx.reader.readHandle();
        bCtx.reader.readHandle();
        const oHdrs = [];
        for (let i = 0; i < oCnt; i++) oHdrs.push(DwgHelpers.resolveHandle(bCtx.reader.readHandle(), h));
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
    } catch (e) { ParseWarn.skip("Dwg2007Parser.parseBlocks", e); }
    return blocks;
  }
  // -------------------------------------------------------------------------------------------------
  parseModelSpaceEntities() {
    const ents: CadEntity[] = [];
    if (!this.blockCtrl) return ents;
    try {
      const ctx = this.createObjCtx(this.objectMap.get(this.blockCtrl));
      ctx.reader.readHandle();
      let eed = ctx.reader.readBS();
      while (eed > 0) {
        ctx.reader.readHandle();
        ctx.reader.skip(eed * 8);
        eed = ctx.reader.readBS();
      }
      const nReac = ctx.reader.readBL();
      const xD = ctx.reader.readBit();
      const nEnt = ctx.reader.readBL();
      ctx.reader.positionSet(ctx.start + ctx.ds);
      ctx.reader.readHandle();
      for (let i = 0; i < nReac; i++) ctx.reader.readHandle();
      if (!xD) ctx.reader.readHandle();
      for (let i = 0; i < nEnt; i++) ctx.reader.readHandle();
      const msH = DwgHelpers.resolveHandle(ctx.reader.readHandle(), this.blockCtrl);
      const bCtx = this.createObjCtx(this.objectMap.get(msH));
      bCtx.reader.readHandle();
      let beed = bCtx.reader.readBS();
      while (beed > 0) {
        bCtx.reader.readHandle();
        bCtx.reader.skip(beed * 8);
        beed = bCtx.reader.readBS();
      }
      const bnReac = bCtx.reader.readBL();
      const bxD = bCtx.reader.readBit();
      bCtx.reader.readBit();
      bCtx.reader.readBit();
      bCtx.reader.readBit();
      bCtx.reader.readBit();
      bCtx.reader.readBit();
      bCtx.reader.readBit();
      bCtx.reader.readBit();
      const oCnt = bCtx.reader.readBL();
      bCtx.reader.read3BD();
      bCtx.reader.positionSet(bCtx.start + bCtx.ds);
      bCtx.reader.readHandle();
      for (let i = 0; i < bnReac; i++) bCtx.reader.readHandle();
      if (!bxD) bCtx.reader.readHandle();
      bCtx.reader.readHandle();
      bCtx.reader.readHandle();
      const oHdrs = [];
      for (let i = 0; i < oCnt; i++) oHdrs.push(DwgHelpers.resolveHandle(bCtx.reader.readHandle(), msH));
      for (const eh of oHdrs) {
        const ent = this.parseEntity(eh);
        if (ent) ents.push(ent);
      }
    } catch (e) { ParseWarn.skip("Dwg2007Parser.parseModelSpaceEntities", e); }
    return ents;
  }
  // -------------------------------------------------------------------------------------------------
  parseEntity(h: bigint) {
    if (!this.objectMap.has(h)) return null;
    try {
      const ctx = this.createObjCtx(this.objectMap.get(h));
      const r = ctx.reader;
      // 2007固有のエンティティヘッダ読み込み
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
      const matF = r.readBB();
      const shF = r.readUnsignedByte();
      r.readBS();
      const lw = r.readUnsignedByte();
      // 共通の図形解析ロジックへ委譲(2007では文字列読み取りにctx.stringReaderを渡す)
      let entity = this.parseEntityCommon(r, ctx.type, selfH, col, lw, ctx.stringReader, false);
      if (!entity) return null;
      // 【機能追加】ハンドルストリーム(ctx.start+ctx.ds)にジャンプし、レイヤー名・
      // 線種名を正しく解決する(以前はこの部分が欠落していた)
      r.positionSet(ctx.start + ctx.ds);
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
      if (matF === 3) r.readHandle(); // R2007+: マテリアルハンドル
      if (shF === 3) r.readHandle(); // R2007+: シャドウハンドル
      entity = DwgHelpers.setEntityProps(entity, selfH, layerName, col, lineTypeName, lw);
      // CadInsert/CadDimensionのブロック名解決(Dwg2004Parserと同様のロジック)
      if (entity instanceof CadInsert && ctx.type === 7) {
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
      if (entity instanceof CadDimension && ctx.type >= 20 && ctx.type <= 26) {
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
