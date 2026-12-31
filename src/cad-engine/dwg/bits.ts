// 【追加 0.379】06-dwg.ts から分けた (中身は 0.378 のまま)。
import { FormatError } from '../../common/errors';   // 【追加 0.567】
import { DWG_SECTION_BYTES } from '../../common/limits';   // 【追加 0.760】
import { ParseWarn } from '../common/model';
import { takeResult, withKernels } from '../../common/wasm/kernels';   // 【追加 0.6341】
// =================================================================================================
// 【削除 0.11001】DwgBitReader。DWG のビットの読みはすべて計算の部品 (rust/kernels の dwg_bits.rs・dwg_obj.rs・dwg_ent.rs・dwg_tbl.rs) に移した。
// 本体は読み手の位置と区画だけを持つ DwgPos (cad-engine/dwg/wasm.ts) を使う。0.10962 までの写しは tests/unit/ref/dwg-ts/dwg-bits.ts
/*!
 * LZ77-variant decompressor for DWG R2004+ file format.
 * Based on the Open Design Specification for .dwg files, Section 4.7.
 * <p>
 * Implementation follows the same algorithm as dwg-lib's Expander (MIT license).
 */
export class DwgDecompressor { // mathacad/reader/dwg/DwgDecompressor.java
  // -------------------------------------------------------------------------------------------------
  /*
   * Decompresses data using the DWG R2004 LZ77 variant.
   *
   * @param compressed       the compressed data bytes
   * @param decompressedSize the expected decompressed size
   * @return the decompressed data
   */
  static decompress(comp: Uint8Array, decSize: number) {
    // 【追加 0.760】展開後の大きさの記録を確かめる。0.755 までは記録のまま確保し、数十 KB の細工した DWG が 1 ページで 2 GB 近くを確保した。
    // この方式の 1 バイトは長くても約 255 倍にしかならないので、圧縮データの 1024 倍 + 64 KB を超える記録は偽り
    if (!(decSize >= 0) || decSize > DWG_SECTION_BYTES || decSize > comp.length * 1024 + 65536) throw new FormatError('DWG の展開後の大きさの記録が正しくありません');
    // 【変更 0.6341】展開は rust/kernels (WebAssembly) の dwg_lz77 で行う (0.6340 までの TypeScript をそのまま写した。途中で終わったときの
    //   誤り・写す元が先頭より前を指した所の数え方 (1 回ごとに ParseWarn.skip) も同じ)。TS より約 2 倍速い (reports/WASM化の再検討3_6341.md)
    let warns = 0;
    const out = withKernels((k, put) => {
      const d = put(comp);
      const st = k.dwg_lz77(d.ptr, d.len, decSize);
      warns = k.consumed() >>> 0;
      return st === 0 ? takeResult(k) : null;
    });
    for (let i = 0; i < warns; i++) ParseWarn.skip("DwgDecompressor.decompress", new FormatError("DWG の圧縮の写す元が展開済みより前を指しています"));
    if (!out) throw new FormatError("DWG の圧縮データが途中で終わっています");   // 【変更 0.10911】頭の「DwgDecompressor:」(中の名前) を外した
    return out;
  }
}
