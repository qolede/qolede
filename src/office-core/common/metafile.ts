// 【追加 0.3482】EMF・WMF の図を SVG にする (一太郎の部品 office-core/jtd の emfSvg・wmfSvg で描く)。
//   0.3481 までは RTF の図だけを描き、Word・Excel・PowerPoint (OOXML)・.doc・OpenDocument の簡易表示では
//   「図 (EMF 形式のため表示できません)」の枠だった (OOXML を OSS と比べた結果_20261212 の I1。LibreOffice・Apache POI は描く)。
//   WMF の中の EMF の注釈 (WMFC) は common/wmfc の splitWmfc で外す
import { EMF_RECORDS_RTF } from '../../common/limits';
import { Jtd } from '../jtd/entry';
import { splitWmfc } from '../../common/wmfc';

/* WMF の命令 (頭 18 バイトから) を一太郎の図形と同じ "METAFILE" の包装 (48 バイト。+36・+40 が 0.01 mm の幅・高さ) に入れる */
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
/* WMF の窓の大きさ (META_SETWINDOWEXT 0x020C の x・y)。無ければ null */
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
/* EMF・WMF のバイト列を SVG の文字列にする。描けなければ null */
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
  } catch { return null; }   // 壊れた図は今までどおり枠にする
}

/*
 * 【追加 0.3522】大きさ (0.01 mm) の分かっている EMF・WMF を SVG の文字にする (.doc の Word 6.0 / 95 の図・OfficeArt の図、.ppt の予備の図)。
 * 描けなければ null。WMF の置ける形の頭 22 バイトと WMFC の注釈は外し、ewHmm・ehHmm の大きさの包装に入れて描く
 */
export function metafileSvgSized(kind: string, data: Uint8Array, ewHmm: number, ehHmm: number): string | null {
  if (kind === 'emf') return Jtd.emfSvg(data, 0, data.length, EMF_RECORDS_RTF, true)?.svg ?? null;
  if (kind !== 'wmf') return null;
  let body = data;
  if (body.length > 22 && body[0] === 0xD7 && body[1] === 0xCD && body[2] === 0xC6 && body[3] === 0x9A) body = body.subarray(22);
  const split = splitWmfc(body);
  if (split.emf) {
    const v = Jtd.emfSvg(split.emf, 0, split.emf.length, EMF_RECORDS_RTF, true);
    if (v) return v.svg;
  }
  body = split.wmf;
  if (!(ewHmm > 0 && ehHmm > 0 && body.length >= 18)) return null;
  return Jtd.wmfSvg(wmfWrap(body, ewHmm, ehHmm))?.svg ?? null;
}

/* 【追加 0.3528】WMF の大きさの比 (置ける形の頭の範囲か、SETWINDOWEXT の幅・高さ)。分からなければ null */
export function wmfExtent(b: Uint8Array): [number, number] | null {
  if (b.length < 22) return null;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let p = 0;
  if (b[0] === 0xD7 && b[1] === 0xCD && b[2] === 0xC6 && b[3] === 0x9A) {
    const w = Math.abs(dv.getInt16(10, true) - dv.getInt16(6, true)), h = Math.abs(dv.getInt16(12, true) - dv.getInt16(8, true));
    if (w > 0 && h > 0) return [w, h];
    p = 22;
  }
  for (p += 18; p + 6 <= b.length;) {
    const size = dv.getUint32(p, true) * 2, fn = dv.getUint16(p + 4, true);
    if (size < 6) break;
    if (fn === 0x020C && p + 10 <= b.length) {
      const h = Math.abs(dv.getInt16(p + 6, true)), w = Math.abs(dv.getInt16(p + 8, true));
      return w > 0 && h > 0 ? [w, h] : null;
    }
    p += size;
  }
  return null;
}
