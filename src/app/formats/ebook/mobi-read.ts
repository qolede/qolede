// =================================================================================================
// 【追加 0.12391】Mobipocket・Kindle の電子書籍 (.mobi・.prc・.azw・.azw3) を本の形で見る。
//
// 本文の組み立て (圧縮・索引・行き先・CSS と書体) は rust/kernels の mobi.rs。ここは Palm のデータベースの目次を読んで記録を渡し、
// できた部品を本 (MemBook) に並べる。画像の中身は部品に渡さず、表示するときにファイルから切り出す。
// 著作権保護 (DRM) のかかったものは開かず、理由を出す。保護を外すことはしない。
// =================================================================================================
import { FormatError, UserError } from '../../../common/errors';
import { takeResult, withKernels } from '../../../common/wasm/kernels';
import { MOBI_FILE_BYTES } from '../../../common/limits';
import { mbText } from '../../../common/size-text';
import { legacyToStyle } from '../text/legacy-style';
import { EpubBook } from './epub-read';
import { MemBook } from './mem-book';

interface Out {   // mobi.rs の返す形。parts は [名前, 種類, 記録の番号 (-1 は部品のバイト列), 位置, 長さ]、toc は [見出し, 名前, id, 深さ]
  kind: 'KF8' | 'MOBI' | 'PalmDOC'; title: string; creators: string[]; publisher: string; date: string; language: string; writing: string;
  rtl: boolean; fixed: boolean; cover: string; parts: [string, string, number, number, number][]; spine: [string, boolean][]; toc: [string, string, string, number][];
}
const WHOLE = 8192, HEAD = 64;   // これより大きい画像・音・動画の記録は、頭だけを部品に渡す
const NAMES = { KF8: 'Kindle (KF8・AZW3)', MOBI: 'Mobipocket (MOBI)', PalmDOC: 'PalmDOC' };
const latin = (u8: Uint8Array, a: number, n: number) => String.fromCharCode(...u8.subarray(a, a + n));   // 印を読む
/* 頭だけ渡せばよい記録か (画像・音・動画・元の原稿) */
const isBulk = (h: string) => /^(\xFF\xD8\xFF|\x89PNG|GIF8|BM|RIFF|AUDI|VIDE|SRCS)/.test(h);

/* MOBI 6 の土台の見た目 (段落は字下げだけで、間を空けない) */
const MOBI6_CSS = 'p { margin: 0; text-indent: 1.5em; } blockquote { margin: 0 0 0 2em; } img { max-width: 100%; }';
const len = (v: string | null) => { const m = /^\s*(-?[\d.]+)\s*(em|pt|px|%)?\s*$/i.exec(v || ''); return m ? m[1] + (m[2] || 'px').toLowerCase() : ''; };   // 属性の長さを CSS の長さに

class MobiBook extends MemBook {   // MOBI 6・PalmDOC の本 (HTML 3.2 くらいの古い書き方)
  parse(src: string): Document {   // 章に切った HTML を読み、土台の見た目を付ける
    const d = new DOMParser().parseFromString(src, 'text/html');
    const l = d.createElement('link');
    l.setAttribute('rel', 'stylesheet');
    l.setAttribute('href', 'book.css');
    d.head.prepend(l);
    return d;
  }
  /* 古い見た目の属性をスタイルに。段落の width は字下げ、height は上の空き */
  prepareBody(from: Element) {
    for (const e of Array.from(from.querySelectorAll('p, div, blockquote, h1, h2, h3, h4, h5, h6, li'))) {
      const w = len(e.getAttribute('width')), h = len(e.getAttribute('height'));
      const s = (w ? 'text-indent:' + w + ';' : '') + (h ? 'margin-top:' + h + ';' : '');
      if (s) e.setAttribute('style', s + (e.getAttribute('style') || ''));
      e.removeAttribute('width');
      e.removeAttribute('height');
    }
    legacyToStyle(from);
  }
}
// 著作権保護のかかった本の知らせ
const drm = () => new UserError('この本は著作権保護 (DRM) がかかっているため表示できません。購入したストアのアプリで開いてください。');

// Kindle・Mobipocket の本を開き、電子書籍の表示で見せる形にする
export async function openMobi(file: Blob): Promise<EpubBook> {
  if (file.size > MOBI_FILE_BYTES) throw new UserError('大きすぎるため表示しません (' + mbText(MOBI_FILE_BYTES) + ' まで)。');
  const u8 = new Uint8Array(await file.arrayBuffer());
  const top = latin(u8, 0, 8);
  if (/^\xEADRMION\xEE/.test(top)) throw drm();
  if (top.startsWith('CONT')) throw new UserError('Kindle の KFX 形式の本です。この形式には対応していません。');
  if (top.startsWith('TPZ')) throw new UserError('Kindle の Topaz 形式の本です。この形式には対応していません。');
  if (top.startsWith('PK')) return EpubBook.open(file);   // 名前だけ違う EPUB
  if (!/^(BOOKMOBI|TEXtREAd)$/.test(latin(u8, 60, 8))) throw new FormatError('Kindle・Mobipocket の本として読めません。形式が違うか、壊れています。');
  if (u8.length < 78) throw new FormatError('Kindle・Mobipocket の本の目次が途中で切れています。');
  // 記録の並びを [数・位置・中身] に詰める
  const dv = new DataView(u8.buffer);
  const n = dv.getUint16(76);
  if (78 + n * 8 > u8.length) throw new FormatError('Kindle・Mobipocket の本の目次が途中で切れています。');
  const at = Array.from({ length: n }, (_, i) => Math.min(dv.getUint32(78 + i * 8), u8.length)).concat(u8.length);
  // 【追加 0.12463】記録の位置は前から後ろへ並ぶ決まり。壊れた目次で位置が前へ戻ると、記録どうしが重なり、合わせた大きさがファイルの
  // 記録の数倍 (最大 65,535 倍) になってメモリーを使い切る。前の記録の位置より前へは戻さない (正しい本では何も変わらない)
  for (let i = 1; i < n; i++) if (at[i] < at[i - 1]) at[i] = at[i - 1];
  const cuts = at.slice(0, n).map((a, i) => {
    const e = Math.max(a, at[i + 1]);
    return u8.subarray(a, i > 0 && e - a > WHOLE && isBulk(latin(u8, a, 4)) ? a + HEAD : e);
  });
  const all = new Uint8Array(8 + n * 4 + cuts.reduce((s, c) => s + c.length, 0));
  const w = new DataView(all.buffer);
  w.setUint32(0, n, true);
  let p = 0;
  cuts.forEach((c, i) => { w.setUint32(4 + i * 4, p, true); all.set(c, 8 + n * 4 + p); p += c.length; });
  w.setUint32(4 + n * 4, p, true);
  const r = withKernels((k, put) => { const q = put(all); const st = k.mobi_book(q.ptr, q.len); return { st, u8: takeResult(k) }; });
  if (r.st !== 0) {
    const why = new TextDecoder().decode(r.u8);
    if (why === 'drm') throw drm();
    if (why === 'replica') throw new UserError('Kindle の Print Replica (PDF を入れた形式) の本です。この形式には対応していません。');
    if (why === 'large') throw new UserError('本文が大きすぎるため表示しません。');
    throw new FormatError(why === 'compression' ? '知らない圧縮の本です。' : 'Kindle・Mobipocket の本として読めません。壊れています。');
  }
  const jl = new DataView(r.u8.buffer, r.u8.byteOffset).getUint32(0, true);
  const o = JSON.parse(new TextDecoder().decode(r.u8.subarray(4, 4 + jl))) as Out;
  const blob = r.u8.subarray(4 + jl);
  const b = o.kind === 'KF8' ? new MemBook(file, NAMES.KF8) : new MobiBook(file, NAMES[o.kind]);
  for (const [path, type, rec, a, l] of o.parts) {
    if (rec < 0) b.put(path, type, blob.subarray(a, a + l));
    else b.put(path, type, async () => new Uint8Array(await file.slice(at[rec], at[rec + 1]).arrayBuffer()));
  }
  if (o.kind !== 'KF8') b.put('book.css', 'text/css', MOBI6_CSS);
  for (const [path, fixed] of o.spine) b.page(path, fixed);
  if (!b.pkg.spine.length) throw new FormatError('本文が見つかりません。');
  for (const [label, path, frag, depth] of o.toc) b.tocAdd({ label, path, frag, depth });
  Object.assign(b.pkg.meta, { title: o.title, creators: o.creators, publisher: o.publisher, language: o.language, date: o.date });
  Object.assign(b.pkg, { rtl: o.rtl || /-rl$/.test(o.writing), fixed: o.fixed, coverPath: o.cover });
  return b;
}
