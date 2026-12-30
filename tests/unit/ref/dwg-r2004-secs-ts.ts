// 【凍結 0.11461】0.11411 の src/cad-engine/dwg-helpers.ts の readR2004DataSections・assemblePages の写し (関数にした。import の位置と
//   DwgHelpers の呼び名だけ直した)。本体からは使わず、直さない。読みは rust/kernels の dwg_r2004.rs (dwg_r2004_secs)
import { DwgDecompressor } from '../../../src/cad-engine/dwg/bits';
import { DwgHelpers } from '../../../src/cad-engine/dwg/helpers';
import { ParseWarn } from '../../../src/cad-engine/common/model';
import { FormatError } from '../../../src/common/errors';
import { DWG_SECTION_BYTES } from '../../../src/common/limits';
import { kernelsF64, takeResult, u16String, withKernels } from '../../../src/common/wasm/kernels';

export function readR2004DataSectionsTs(data: Uint8Array, mapData: Uint8Array, pageById: (id: number) => { addr: number } | undefined, names: string[]) {
  const { F, S } = withKernels((k, put) => {
    const d = put(mapData);
    k.dwg_sec_map(d.ptr, d.len);
    const f = kernelsF64(k).slice();
    k.f64_free();
    return { F: f, S: u16String(new Uint16Array(takeResult(k).buffer)) };
  });
  if (F[0] === 2) throw new RangeError('Offset is outside the bounds of the DataView');
  const out = new Map<string, Uint8Array<ArrayBuffer>>();
  let q = 2, at = 0;
  for (let i = 0; i < F[1]; i++) {
    const secSize = F[q], pageCount = F[q + 1], maxDecSize = F[q + 2], comp = F[q + 3], encrypted = F[q + 4];
    const name = S.slice(at, at + F[q + 5]);
    at += F[q + 5];
    q += 6;
    const first = q;
    q += pageCount * 3;
    if (!names.includes(name)) continue;
    if (encrypted === 1) throw DwgHelpers.encryptedError();
    const pages: { data: Uint8Array; start: number }[] = [];
    // 【修正 0.948】同じページを何度も並べた区画は 1 度だけ読む (0802 のレビューの C8 の (b) の残り)
    const usedPages = new Set<number>();
    let total = 0;
    for (let r = first; r < q; r += 3) {
      const pId = F[r], dSize = F[r + 1], start = F[r + 2];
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
    out.set(name, assemblePagesTs(pages, secSize));
  }
  if (F[0] === 1) throw new FormatError("DWG の区画の表が正しくありません");
  return out;
}
// -------------------------------------------------------------------------------------------------
// 【追加 0.970】ページを「始まりの位置」に置いて 1 つの区画にする (R2004 形式の 4.5、R2007 の 5 の区画の表)。間の書かれていない所は 0。
// 区画の大きさ (size) が分かれば、それより後ろ (最後のページの詰め物) は切る。位置の記録がおかしい (前のページと重なる・大きすぎる) ときは、
// 0.969 までと同じく並んだ順につなぐ
// 【変更 0.11281】置き方の見分けは rust/kernels の dwg_maps.rs (dwg_assemble_len) に移した。ここはバイトを写すだけ
export function assemblePagesTs(pages: { data: Uint8Array; start: number }[], size: number): Uint8Array<ArrayBuffer> {
  const P = new Float64Array(pages.length * 2);
  pages.forEach((p, i) => { P[2 * i] = p.start; P[2 * i + 1] = p.data.length; });
  const len = withKernels((k, put) => { const d = put(new Uint8Array(P.buffer)); return k.dwg_assemble_len(d.ptr, pages.length, size, DWG_SECTION_BYTES); });
  if (len < 0) {
    let tot = 0;
    for (const p of pages) tot += p.data.length;
    const cat = new Uint8Array(tot);
    let c = 0;
    for (const p of pages) { cat.set(p.data, c); c += p.data.length; }
    return cat;
  }
  const outBuf = new Uint8Array(len);
  for (const p of pages) if (p.start < len) outBuf.set(p.data.subarray(0, len - p.start), p.start);
  return outBuf;
}
