// 【凍結 0.11411】0.11401 の src/cad-engine/dwg-2007.ts の readFileHeader の前半 (0x80 からの RS と展開)・readSystemPage・readDataSection と、
//   Dwg2007Parser.decodeRs・decompressR2007、dwg-helpers.ts の assemblePages の写し (関数にした。import の位置だけ直した)。
//   本体からは使わず、直さない。読みは rust/kernels の dwg_r2007.rs。並べ替えと展開の芯 (dwg_rs・dwg_r2007・dwg_assemble_len) は今の部品を呼ぶ
import { FormatError } from '../../../src/common/errors';
import { takeResult, withKernels } from '../../../src/common/wasm/kernels';
import { DWG_SECTION_BYTES } from '../../../src/common/limits';

export function decodeRsTs(src: Uint8Array, blocks: number, size: number) {
  if (!(blocks >= 0 && size > 0 && blocks * size <= DWG_SECTION_BYTES)) throw new FormatError('DWG の節の大きさの記録が正しくありません');
  return withKernels((k, put) => { const d = put(src); k.dwg_rs(d.ptr, d.len, blocks, size); return takeResult(k); });
}
export function decompressR2007Ts(src: Uint8Array, dstSize: number) {
  if (!(dstSize >= 0) || dstSize > DWG_SECTION_BYTES || dstSize > src.length * 1024 + 65536) throw new FormatError('DWG の展開後の大きさの記録が正しくありません');
  return withKernels((k, put) => { const d = put(src); k.dwg_r2007(d.ptr, d.len, dstSize); return takeResult(k); });
}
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
/** readFileHeader の前半: ファイルの頭を戻した 272 バイト (fhData) */
export function fileHeadTs(data: Uint8Array) {
  const rsDec = decodeRsTs(data.subarray(0x80, 0x80 + 0x3D8), 3, 239);
  const hdr = new DataView(rsDec.buffer, rsDec.byteOffset, rsDec.byteLength);
  const compL = hdr.getInt32(24, true);
  return compL > 0 ? decompressR2007Ts(rsDec.subarray(32, 32 + compL), 272) : rsDec.subarray(32, 304);
}
export function readSystemPageTs(data: Uint8Array, sComp: number | bigint, sUncomp: number | bigint, repeat: number | bigint, fileOff: number) {
  const peSize = ((Number(sComp) + 7) & ~7) * Number(repeat);
  const bc = Math.floor((peSize + 238) / 239);
  const rsSize = (bc * 255 + 7) & ~7;
  if (!(fileOff >= 0x480 && fileOff < data.length)) throw new FormatError('DWG のページの表の位置がファイルの範囲の外です');
  const rsData = data.subarray(fileOff, fileOff + rsSize);
  const peData = decodeRsTs(rsData, bc, 239);
  return Number(sComp) < Number(sUncomp) ? decompressR2007Ts(peData.subarray(0, Number(sComp)), Number(sUncomp)) : peData.subarray(0, Number(sUncomp));
}
export function readDataSectionTs(data: Uint8Array, pagesMap: Map<number, { off: number }>, pages: { pId: number; cSize: number; uSize: number; start?: number }[], secSize = 0, raw = false) {
  const bufs: { data: Uint8Array; start: number }[] = [];
  let tot = 0;
  const used = new Set<number>();
  for (const p of pages) {
    const phys = pagesMap.get(p.pId);
    if (!phys) continue;
    if (used.has(p.pId)) continue;
    used.add(p.pId);
    if (!(p.uSize >= 0 && p.cSize >= 0) || tot + p.uSize > DWG_SECTION_BYTES) throw new FormatError('DWG の区画が大きすぎます');
    const peSize = (p.cSize + 7) & ~7;
    const bc = Math.floor((peSize + 250) / 251);
    const rsSize = (bc * 255 + 7) & ~7;
    if (!(phys.off >= 0x480) || phys.off + peSize > data.length) throw new FormatError('DWG のページがファイルの範囲の外です');
    const peData = raw ? data.subarray(phys.off, phys.off + peSize) : decodeRsTs(data.subarray(phys.off, phys.off + rsSize), bc, 251);
    const d = p.cSize < p.uSize ? decompressR2007Ts(peData.subarray(0, p.cSize), p.uSize) : peData.subarray(0, p.uSize);
    bufs.push({ data: d, start: p.start === undefined ? NaN : p.start });
    tot += d.length;
  }
  return assemblePagesTs(bufs, secSize);
}
