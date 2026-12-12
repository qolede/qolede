// 【追加 0.2482】EMF・WMF の図を SVG にする (一太郎の部品 office-core/jtd の emfSvg・wmfSvg で描く)。
//   0.2481 までは RTF の図だけを描き、Word・Excel・PowerPoint (OOXML)・.doc・OpenDocument の簡易表示では
//   「図 (EMF 形式のため表示できません)」の枠だった (OOXML を OSS と比べた結果_20261212 の I1。LibreOffice・Apache POI は描く)。
//   splitWmfc は office-core/rtf から移した (中身はそのまま)
import { EMF_RECORDS_RTF } from '../common/limits';
import { Jtd } from './jtd';

/** WMF の命令 (頭 18 バイトから) を一太郎の図形と同じ "METAFILE" の包装 (48 バイト。+36・+40 が 0.01 mm の幅・高さ) に入れる */
export function wmfWrap(body: Uint8Array, ew: number, eh: number): Uint8Array {
  const wrap = new Uint8Array(48 + body.length);
  wrap.set([0x4D, 0x45, 0x54, 0x41, 0x46, 0x49, 0x4C, 0x45]);
  const dv = new DataView(wrap.buffer);
  dv.setUint32(32, 8, true);   // 写像モード (MM_ANISOTROPIC)
  dv.setUint32(36, ew, true);
  dv.setUint32(40, eh, true);
  wrap.set(body, 48);
  return wrap;
}
/** WMF の窓の大きさ (META_SETWINDOWEXT 0x020C の x・y)。無ければ null */
function wmfWindowExt(b: Uint8Array): { w: number; h: number } | null {
  if (b.length < 18) return null;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  for (let p = dv.getUint16(2, true) * 2 || 18, n = 0; p + 10 <= b.length && n < 4096; n++) {
    const size = dv.getUint32(p, true) * 2, fn = dv.getUint16(p + 4, true);
    if (size < 6) break;
    if (fn === 0x020C) { const h = Math.abs(dv.getInt16(p + 6, true)), w = Math.abs(dv.getInt16(p + 8, true)); return w && h ? { w, h } : null; }
    p += size;
  }
  return null;
}
/** EMF・WMF のバイト列を SVG の文字列にする。描けなければ null */
export function metafileSvg(b: Uint8Array, kind: string): string | null {
  try {
    if (kind === 'emf') return Jtd.emfSvg(b, 0, b.length, EMF_RECORDS_RTF, true)?.svg ?? null;
    if (kind !== 'wmf') return null;
    let body = b, ew = 0, eh = 0;
    if (b.length > 22 && b[0] === 0xD7 && b[1] === 0xCD && b[2] === 0xC6 && b[3] === 0x9A) {
      // 置ける形 (placeable。MS-WMF 2.3.2.3) の頭 22 バイト: 枠 (論理単位) と 1 インチの論理単位の数
      const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
      const inch = dv.getUint16(14, true) || 1440;
      ew = Math.round(Math.abs(dv.getInt16(10, true) - dv.getInt16(6, true)) / inch * 2540);
      eh = Math.round(Math.abs(dv.getInt16(12, true) - dv.getInt16(8, true)) / inch * 2540);
      body = b.subarray(22);
    }
    const split = splitWmfc(body);
    if (split.emf) { const v = Jtd.emfSvg(split.emf, 0, split.emf.length, EMF_RECORDS_RTF, true); if (v) return v.svg; }
    body = split.wmf;
    if (!(ew > 0 && eh > 0)) {   // 置ける形でないもの: 窓の大きさを twip とみなす (大きさは文書の側が決める。縦横の比だけを使う)
      const ext = wmfWindowExt(body);
      if (!ext) return null;
      ew = Math.round(ext.w * 2540 / 1440); eh = Math.round(ext.h * 2540 / 1440);
    }
    return body.length >= 18 && ew > 0 && eh > 0 ? Jtd.wmfSvg(wmfWrap(body, ew, eh))?.svg ?? null : null;
  } catch (e) { return null; }   // 壊れた図は今までどおり枠にする
}

// WMF (頭 18 バイト + 命令) から、EMF を包んだ注釈 (META_ESCAPE の MFCOMMENT、識別子 "WMFC"。MS-WMF 2.3.3.1) を取り出す。
// 返り値: emf は注釈をつないだ EMF (無ければ null)、wmf は注釈を外した WMF (頭の大きさの欄も直す)
export function splitWmfc(b: Uint8Array): { emf: Uint8Array | null; wmf: Uint8Array } {
  if (b.length < 18) return { emf: null, wmf: b };
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const chunks: Uint8Array[] = [], keep: Uint8Array[] = [b.subarray(0, 18)];
  let total = 0, emfSize = 0, p = 18, dropped = false;
  while (p + 6 <= b.length) {
    const size = dv.getUint32(p, true) * 2, fn = dv.getUint16(p + 4, true);
    if (size < 6 || p + size > b.length) { keep.push(b.subarray(p)); break; }
    const isWmfc = fn === 0x626 && size >= 44 && dv.getUint16(p + 6, true) === 0x0F &&
      b[p + 10] === 0x57 && b[p + 11] === 0x4D && b[p + 12] === 0x46 && b[p + 13] === 0x43 && dv.getUint32(p + 14, true) === 1;
    if (isWmfc) {
      const cur = dv.getUint32(p + 32, true);
      emfSize = dv.getUint32(p + 40, true);
      if (44 + cur <= size) { chunks.push(b.subarray(p + 44, p + 44 + cur)); total += cur; }
      dropped = true;
    } else keep.push(b.subarray(p, p + size));
    p += size;
  }
  let emf: Uint8Array | null = null;
  if (chunks.length && total === emfSize && total > 0) {
    emf = new Uint8Array(total);
    let o = 0;
    for (const c of chunks) { emf.set(c, o); o += c.length; }
  }
  if (!dropped) return { emf, wmf: b };
  const len = keep.reduce((n, x) => n + x.length, 0);
  const wmf = new Uint8Array(len);
  let o = 0;
  for (const x of keep) { wmf.set(x, o); o += x.length; }
  new DataView(wmf.buffer).setUint32(6, len / 2, true);   // 全体の大きさ (語の数)
  return { emf, wmf };
}
