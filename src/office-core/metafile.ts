// 【追加 0.3462】EMF・WMF の図を SVG にする (0.3461 までは rtf.ts の中にあった。WMFC の注釈を分けるのは common/wmfc の splitWmfc。.doc の Word 6.0 / 95 の図でも使う)
import { EMF_RECORDS_RTF } from '../common/limits';
import { Jtd } from './jtd';
import { splitWmfc } from '../common/wmfc';   // 0.3351 で common に移った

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

