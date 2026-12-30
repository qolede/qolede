// 【凍結 0.11281】0.11271 の src/cad-engine/dwg-helpers.ts の readPageMap・readR2004DataSections・assemblePages・extractString の写し
//   (import の位置と DwgHelpers の呼び名だけ直した)。本体からは使わず、直さない。表の読みと置き方の見分けは rust/kernels の dwg_maps.rs
import { DwgDecompressor } from '../../../src/cad-engine/dwg/bits';
import { DwgHelpers } from '../../../src/cad-engine/dwg/helpers';
import { ParseWarn } from '../../../src/cad-engine/common/model';
import { FormatError } from '../../../src/common/errors';
import { DWG_SECTION_BYTES } from '../../../src/common/limits';

export class DwgMapsTs {
  static extractString(bytes: Uint8Array) {
    let len = 0;
    while (len < bytes.length && bytes[len] !== 0) len++;
    return new TextDecoder('windows-1252').decode(bytes.subarray(0, len));
  }
  static readPageMap(mapData: Uint8Array, fileLength: number): { id: number; addr: number; size: number }[] {
    const mapBuf = new DataView(mapData.buffer, mapData.byteOffset, mapData.byteLength);
    const pages: { id: number; addr: number; size: number }[] = [];
    let addr = 0x100, pos = 0;
    while (pos + 8 <= mapData.length) {
      const pageNum = mapBuf.getInt32(pos, true), secSize = mapBuf.getInt32(pos + 4, true);
      pos += 8;
      if (pageNum <= 0 && pos + 16 <= mapData.length) pos += 16;
      if (!(secSize > 0) || addr >= fileLength) break;
      pages.push({ id: pageNum, addr, size: secSize });
      addr += secSize;
    }
    return pages;
  }
  static readR2004DataSections(data: Uint8Array, mapData: Uint8Array, pageById: (id: number) => { addr: number } | undefined, names: string[]) {
    const buf = new DataView(mapData.buffer, mapData.byteOffset, mapData.byteLength);
    const out = new Map<string, Uint8Array<ArrayBuffer>>();
    const numDesc = buf.getInt32(0, true);
    let pos = 20;
    for (let i = 0; i < numDesc && pos + 96 <= mapData.length; i++) {
      const secSize = Number(buf.getBigUint64(pos, true));
      const pageCount = buf.getInt32(pos + 8, true);
      const maxDecSize = buf.getInt32(pos + 12, true);
      const comp = buf.getInt32(pos + 20, true);
      const encrypted = buf.getInt32(pos + 28, true);
      const name = DwgMapsTs.extractString(mapData.subarray(pos + 32, pos + 96));
      pos += 96;
      if (!(pageCount >= 0) || pos + pageCount * 16 > mapData.length) throw new FormatError("DWG の区画の表が正しくありません");
      if (!names.includes(name)) { pos += pageCount * 16; continue; }
      if (encrypted === 1) throw DwgHelpers.encryptedError();
      const pages: { data: Uint8Array; start: number }[] = [];
      // 【修正 0.948】同じページを何度も並べた区画は 1 度だけ読む (0802 のレビューの C8 の (b) の残り)
      const usedPages = new Set<number>();
      let total = 0;
      for (let p = 0; p < pageCount; p++) {
        const pId = buf.getInt32(pos, true), dSize = buf.getInt32(pos + 4, true), start = Number(buf.getBigUint64(pos + 8, true));
        pos += 16;
        const page = pageById(pId);
        if (!page) throw new FormatError("DWG のデータのページが見つかりません");   // 【変更 0.1301】0.1282 までは英語
        if (usedPages.has(pId)) continue;   // 二度目は読まない
        usedPages.add(pId);
        const cData = data.subarray(page.addr + 32, page.addr + 32 + Math.max(0, dSize));
        let dData: Uint8Array;
        try { dData = comp === 2 ? DwgDecompressor.decompress(cData, maxDecSize) : cData; } catch (e) {
          // 【追加 0.9591】図形の入った区画 (AcDbObjects) の 1 ページが壊れていて展開できないときは、そのページを 0 にして続ける
          //   (そのページの図形だけが抜ける。オブジェクトの読みは 1 つずつ確かめて読めないものを飛ばす)。0.9581 までは 1 ページの壊れで全体が開けなかった
          if (!(e instanceof FormatError) || name !== 'AcDb:AcDbObjects' || !(maxDecSize > 0 && maxDecSize <= 0x100000)) throw e;
          ParseWarn.skip('DWG の図形の区画のページ (' + start + ' バイト目から)', e);
          dData = new Uint8Array(maxDecSize);
        }
        total += dData.length;
        if (total > DWG_SECTION_BYTES) throw new FormatError("DWG の区画が大きすぎます");   // 【変更 0.1301】0.1282 までは英語
        pages.push({ data: dData, start });
      }
      out.set(name, DwgMapsTs.assemblePages(pages, secSize));
    }
    return out;
  }
  static assemblePages(pages: { data: Uint8Array; start: number }[], size: number): Uint8Array<ArrayBuffer> {
    let ok = pages.length > 0, end = 0, prev = 0;
    for (const p of pages) {
      if (!(Number.isSafeInteger(p.start) && p.start >= prev)) { ok = false; break; }
      prev = p.start + p.data.length;
      end = Math.max(end, prev);
    }
    if (ok && end > DWG_SECTION_BYTES) ok = false;
    // 【追加 0.977】書かれていない (0 だけの) 所が、書かれた中身に比べて多すぎるときは位置の記録を信じない。
    // 16 バイトのページ 1 つに 250 MB 先の位置を書いた小さなファイルで、区画ごとに 256 MB の 0 を確保していた
    let tot0 = 0;
    for (const p of pages) tot0 += p.data.length;
    if (ok && end - tot0 > Math.max(tot0 * 15, 1 << 20)) ok = false;
    if (!ok) {
      let tot = 0;
      for (const p of pages) tot += p.data.length;
      const cat = new Uint8Array(tot);
      let c = 0;
      for (const p of pages) { cat.set(p.data, c); c += p.data.length; }
      return cat;
    }
    const len = Number.isSafeInteger(size) && size > 0 ? Math.min(size, end) : end;
    const outBuf = new Uint8Array(len);
    for (const p of pages) if (p.start < len) outBuf.set(p.data.subarray(0, len - p.start), p.start);
    return outBuf;
  }
}
