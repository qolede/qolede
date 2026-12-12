// 【追加 0.2462】EMF・WMF の図を SVG にする (0.2461 までは rtf.ts の中にあった。.doc の Word 6.0 / 95 の図でも使う)
import { EMF_RECORDS_RTF } from '../common/limits';
import { Jtd } from './jtd';

/**
 * EMF・WMF を SVG の文字にする。描けなければ null。WMF の置ける形 (placeable) の頭 22 バイトは外し、一太郎の図形と同じ
 * "METAFILE" の包装 (48 バイト。+36・+40 が 0.01 mm の幅・高さ) を付けて描く。ewHmm・ehHmm は WMF の大きさ (0.01 mm)
 */
export function metafileSvg(kind: string, data: Uint8Array, ewHmm: number, ehHmm: number): string | null {
  if (kind === 'emf') return Jtd.emfSvg(data, 0, data.length, EMF_RECORDS_RTF, true)?.svg ?? null;
  if (kind !== 'wmf') return null;
  let body = data;
  if (body.length > 22 && body[0] === 0xD7 && body[1] === 0xCD && body[2] === 0xC6 && body[3] === 0x9A) body = body.subarray(22);
  // EMF を包んだ WMF (注釈の WMFC に EMF が分けて入っている。Word が EMF の図の代わりに書く) は、中の EMF で描く。
  // 描けなければ、WMFC の注釈を外した WMF の命令で描く (一太郎の WMF の読み方は WMFC があると読まないので)
  const split = splitWmfc(body);
  if (split.emf) {
    const v = Jtd.emfSvg(split.emf, 0, split.emf.length, EMF_RECORDS_RTF, true);
    if (v) return v.svg;
  }
  body = split.wmf;
  if (!(ewHmm > 0 && ehHmm > 0 && body.length >= 18)) return null;
  const wrap = new Uint8Array(48 + body.length);
  wrap.set([0x4D, 0x45, 0x54, 0x41, 0x46, 0x49, 0x4C, 0x45]);
  const dv = new DataView(wrap.buffer);
  dv.setUint32(32, 8, true);   // 写像モード (MM_ANISOTROPIC)
  dv.setUint32(36, ewHmm, true);
  dv.setUint32(40, ehHmm, true);
  wrap.set(body, 48);
  return Jtd.wmfSvg(wrap)?.svg ?? null;
}

/** 【追加 0.2468】WMF の大きさの比 (置ける形の頭の範囲か、SETWINDOWEXT の幅・高さ)。分からなければ null */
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

// WMF (頭 18 バイト + 命令) から、EMF を包んだ注釈 (META_ESCAPE の MFCOMMENT、識別子 "WMFC"。MS-WMF 2.3.3.1) を取り出す。
// 返り値: emf は注釈をつないだ EMF (無ければ null)、wmf は注釈を外した WMF (頭の大きさの欄も直す)
function splitWmfc(b: Uint8Array): { emf: Uint8Array | null; wmf: Uint8Array } {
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
