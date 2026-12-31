// =================================================================================================
// 【追加 0.3502】Visio の図面を開く入口。
// ・.vsdx など (ZIP): vsdx.ts で読み、ページを 1 枚ずつ描く。読めなければ、中の縮小画像 (docProps/thumbnail.emf など) を出す。
// ・.vsd など (OLE の複合文書): 版 1〜6・11 は vsd.ts で図形を読んで描く (0.3503〜。版 5 以前は後から)。読めないとき・ほかの版は、文書の概要
//   (SummaryInformation) の縮小画像 (Visio が保存のときに作る見本の絵) を出す (0.3502 はこれだけだった)。
// =================================================================================================
import { VISIO_ITEMS, VISIO_THUMB_SIDE_PX } from '../../common/limits';
import { ignored } from '../../common/ignore';
import { OfficeError, sniffImage } from '../common/prelude';
import type { OfficeUrls, OfficeZip } from '../common/prelude';
import type { DocProps } from '../common/cfb';
import { layoutPage } from './model';
import type { DrawPage, VDoc } from './model';
import { readVsdx } from './vsdx';
import { readVsd } from './vsd';
import { readVsx } from './vsx';
import { renderVisio } from './render';
import { stencilMasters, stencilPages } from './stencil';

export interface VisioInfo { pages: number; masters: number; thumbOnly: boolean; }   // Visio の図面のあらまし
/* 見本の絵 (EMF・WMF・PNG など) を 1 枚のページとして描く物 */
function thumbPage(bytes: Uint8Array, kind: string, name: string): DrawPage {
  // 大きさは画像に任せる (EMF・WMF は描くときに読む)。仮に A4 横の幅で置く
  const w = 1000, h = 700;
  return { name, w, h, items: [{ kind: 'image', bytes, imgKind: kind, m: [1, 0, 0, 1, 0, 0], w, h }], cut: false };
}
// Visio の図面を表示の形 (kind 'word') に包む。render でページを描く
function visioDoc(format: string, info: DocProps, vinfo: VisioInfo, names: string[], pages: (() => DrawPage)[], notes: string[], urls: OfficeUrls, destroy: () => void) {
  return {
    kind: 'word', format, info, pages: 0, visio: vinfo, destroy,
    async render(host: HTMLElement, o?: { stale?: () => boolean }) {   // ページを描く
      const out = await renderVisio(pages, names, host, urls, notes, o?.stale);
      this.pages = out.length;
      return out;
    }
  };
}
/* 図形集 (ページに図形が無く、マスターがある) なら、見本の一覧にする。当てはまらなければ null */
function stencilDoc(format: string, info: DocProps, doc: VDoc, notes: string[], urls: OfficeUrls, destroy: () => void, stencil = false) {
  // 図形集の拡張子 (stencil) は、下書きのページに図形があっても一覧にする
  if ((!stencil && doc.pages.some(p => !p.background && p.shapes.length)) || !stencilMasters(doc).length) return null;
  const s = stencilPages(doc, { maxItems: VISIO_ITEMS });
  return visioDoc(format, info, { pages: s.pages.length, masters: doc.masters.size, thumbOnly: false }, s.names, s.pages, notes, urls, destroy);
}
/* Visio 2003〜2010 の XML の図形集 (.vsx) */
export async function openVsx(text: string, urls: OfficeUrls, destroy: () => void) {
  const { doc, notes } = await readVsx(text);
  const d = stencilDoc('vsx', {}, doc, notes, urls, destroy);
  if (!d) throw new OfficeError('この図形集には、出せる図形の見本がありません。');
  return d;
}
/* 縮小画像の大きさを見て、ページの大きさを合わせる (EMF の枠・PNG の大きさ) */
function fitThumb(p: DrawPage, bytes: Uint8Array, kind: string): DrawPage {
  try {
    let w = 0, h = 0;
    if (kind === 'emf' && bytes.length >= 40) {
      const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      // 枠 (rclFrame、0.01 mm) を px に
      w = (dv.getInt32(32, true) - dv.getInt32(24, true)) / 2540 * 96;
      h = (dv.getInt32(36, true) - dv.getInt32(28, true)) / 2540 * 96;
    } else if (kind === 'png' && bytes.length >= 24) {
      const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      w = dv.getUint32(16); h = dv.getUint32(20);
    }
    if (w > 8 && h > 8 && w < VISIO_THUMB_SIDE_PX && h < VISIO_THUMB_SIDE_PX) {
      const k = Math.min(4, 1000 / Math.max(w, h));   // 小さな見本の絵は大きくして見せる
      const it = p.items[0];
      if (it.kind === 'image') { it.w = w * k; it.h = h * k; }
      return { ...p, w: w * k, h: h * k };
    }
  } catch (e) { ignored('縮小画像の大きさが分からなければ仮の大きさ', e); }
  return p;
}
const THUMB_NOTE = 'Visio が保存のときに作った縮小画像 (見本の絵) を表示しています。図面そのものではないため、細かい所は見えないことがあります。';

/* ZIP の Visio の図面 */
export async function openVsdx(z: OfficeZip, format: string, props: DocProps, urls: OfficeUrls, destroy: () => void, stencilFile = false) {
  let doc: VDoc | null = null;
  let notes: string[] = [];
  let err: unknown = null;
  try {
    const r = await readVsdx(z);
    doc = r.doc;
    notes = r.notes;
  } catch (e) { err = e; }
  const app = { ...props, application: props.application || 'Microsoft Visio' };
  if (doc) {
    const stencil = stencilDoc(format, app, doc, notes, urls, destroy, stencilFile);
    if (stencil) return stencil;
    const shown = doc.pages.filter(p => !p.background);
    const list = shown.length ? shown : doc.pages;
    if (list.length) {
      const d = doc;
      return visioDoc(format, app, { pages: list.length, masters: doc.masters.size, thumbOnly: false }, list.map(p => p.name),
        list.map(p => () => layoutPage(d, p, { maxItems: VISIO_ITEMS })), notes, urls, destroy);
    }
  }
  // 読めなかった: 縮小画像
  for (const n of ['docProps/thumbnail.emf', 'docProps/thumbnail.wmf', 'docProps/thumbnail.png', 'docProps/thumbnail.jpeg']) {
    const b = z.has(n) ? await z.bytes(n) : null;
    if (!b) continue;
    const kind = sniffImage(b) || n.slice(n.lastIndexOf('.') + 1);
    const why = err ? '図面を読めなかったため (' + String((err as Error)?.message || err) + ')、' : '図面にページが無いため、';
    return visioDoc(format, app, { pages: 1, masters: 0, thumbOnly: true }, ['縮小画像'], [() => fitThumb(thumbPage(b, kind, '縮小画像'), b, kind)], [why + THUMB_NOTE], urls, destroy);
  }
  throw new OfficeError('Visio の図面として読めませんでした' + (err ? ' (' + String((err as Error)?.message || err) + ')' : '') + '。');
}

/* 文書の概要 (SummaryInformation) の縮小画像 (PIDSI_THUMBNAIL = 17、VT_CF) を取り出す */
export function summaryThumbnail(bytes: Uint8Array | null): { bytes: Uint8Array; kind: string } | null {
  if (!bytes || bytes.length < 48) return null;
  try {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const off = dv.getUint32(44, true);
    const cnt = dv.getUint32(off + 4, true);
    for (let i = 0; i < cnt && i < 64; i++) {
      if (dv.getUint32(off + 8 + i * 8, true) !== 17) continue;
      const p = off + dv.getUint32(off + 12 + i * 8, true);
      if (dv.getUint32(p, true) !== 71) return null;   // VT_CF
      const size = dv.getUint32(p + 4, true);
      const tag = dv.getInt32(p + 8, true);
      if (size < 8 || p + 8 + size > bytes.length) return null;
      const end = p + 8 + size;
      if (tag === -1 || tag === -2) {   // Windows の形式の番号
        const cf = dv.getUint32(p + 12, true);
        if (cf === 14) return { bytes: bytes.slice(p + 16, end), kind: 'emf' };   // CF_ENHMETAFILE
        if (cf === 3) return { bytes: bytes.slice(p + 24, end), kind: 'wmf' };    // CF_METAFILEPICT (8 バイトの頭の後に WMF)
        if (cf === 8) {   // CF_DIB → BMP の頭を付ける
          const dib = bytes.subarray(p + 16, end);
          const bmp = new Uint8Array(14 + dib.length);
          const bv = new DataView(bmp.buffer);
          bmp[0] = 0x42; bmp[1] = 0x4D;
          bv.setUint32(2, bmp.length, true);
          const hdr = dib.length >= 4 ? new DataView(dib.buffer, dib.byteOffset).getUint32(0, true) : 40;
          const bits = dib.length >= 16 ? new DataView(dib.buffer, dib.byteOffset).getUint16(14, true) : 24;
          const clr = dib.length >= 36 ? new DataView(dib.buffer, dib.byteOffset).getUint32(32, true) : 0;
          bv.setUint32(10, 14 + hdr + (clr || (bits <= 8 ? 1 << bits : 0)) * 4, true);
          bmp.set(dib, 14);
          return { bytes: bmp, kind: 'bmp' };
        }
        return null;
      }
      const raw = bytes.slice(p + 12, end);
      const k = sniffImage(raw);
      return k ? { bytes: raw, kind: k } : null;
    }
  } catch (e) { ignored('縮小画像が読めなければ無し', e); }
  return null;
}

/* 【追加 0.3503】OLE の複合文書の Visio の図面 (.vsd・.vss・.vst)。版 1〜6・11 は図形を描き、読めなければ縮小画像 (版 1〜4 は同じ読み方を試すだけ) */
export function openVsd(main: Uint8Array | null, summary: Uint8Array | null, format: string, props: DocProps, urls: OfficeUrls, destroy: () => void, stencilFile = false) {
  let why = '';
  if (main && main.length > 0x1a) {
    const ver = main[0x1a];
    if ((ver >= 1 && ver <= 6) || ver === 11) {
      try {
        const r = readVsd(main);
        const doc = r.doc;
        const app = { ...props, application: props.application || 'Microsoft Visio' };
        const stencil = stencilDoc(format, app, doc, r.notes, urls, destroy, stencilFile);
        if (stencil) return stencil;
        const shown = doc.pages.filter(p => !p.background);
        const list = shown.length ? shown : doc.pages;
        if (list.length && (list.some(p => p.shapes.length) || (ver >= 6 && !summaryThumbnail(summary)))) {
          return visioDoc(format, app, { pages: list.length, masters: doc.masters.size, thumbOnly: false }, list.map(p => p.name),
            list.map(p => () => layoutPage(doc, p, { maxItems: VISIO_ITEMS })), r.notes, urls, destroy);
        }
        why = '図面に図形が無いため、';
      } catch (e) {
        why = '図面を読めなかったため (' + String((e as Error)?.message || e) + ')、';
      }
    } else why = 'Visio の版 ' + ver + ' の形式の図形は読めないため、';
  }
  return openVsdThumb(summary, format, props, urls, destroy, why);
}

/* OLE の複合文書の Visio の図面 (.vsd など) の縮小画像 */
export function openVsdThumb(summary: Uint8Array | null, format: string, props: DocProps, urls: OfficeUrls, destroy: () => void, why: string) {
  const t = summaryThumbnail(summary);
  const app = { ...props, application: props.application || 'Microsoft Visio' };
  if (!t) throw new OfficeError('Visio 2010 以前の図面 (.vsd) です。' + why + 'この図面には縮小画像も無いため、表示できません。Visio・Visio Viewer で開いてください。');
  return visioDoc(format, app, { pages: 1, masters: 0, thumbOnly: true }, ['縮小画像'], [() => fitThumb(thumbPage(t.bytes, t.kind, '縮小画像'), t.bytes, t.kind)], [why + THUMB_NOTE], urls, destroy);
}
