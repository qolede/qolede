// =================================================================================================
// 【追加 0.684】OpenDocument の文書 (.odt・.ott・.fodt) を読む
//
// LibreOffice などが書く ODF の文書を、doc・RTF と同じ文書の模型 (word-model の DocModel) にして、描くのは
// doc の renderDoc に任せる (用紙・改ページ・表・罫線・図・脚注の描き方は doc・RTF と同じになる)。
// 同梱のライブラリは増やさない (ZIP は common/archive/zip.ts、展開は DecompressionStream)。.fodt (1 つの XML) も同じ読み。
// 読むもの: 段落と見出し (text:p・text:h)、文字の書式 (書体 [半角・全角]・大きさ・太字・斜体・下線・取り消し線・色・
//   蛍光ペン・上付き・下付き)、段落の書式 (揃え・字下げ・前後の間隔・行間・改ページ)、スタイルの継承
//   (既定 → 親 → 子、文字は段落 → 文字のスタイル)、箇条書きと番号 (記号・番号の形式・字下げ)、表 (列の幅・セルの
//   罫線・塗り・縦の揃え・結合 [横・縦]・行の高さ)、画像 (draw:frame の draw:image)、脚注・文末脚注、
//   用紙と余白・段数・行送り (マスターページとページのレイアウト)、文書のプロパティ (meta.xml)。
// 出さないもの: ヘッダー・フッター、注釈 (コメント)、変更履歴、目次の自動の更新 (書かれている文字は出す)、
//   図形 (draw:custom-shape など。テキストボックスの文字は末尾にまとめる)、グラフ・OLE。
// 参考にしたもの (コードは写していない): Spuds0588/OpenDocument-Engine-Suite の odt-engine (MIT)、
//   odf-kit (GitHubNewbie0/odf-kit、Apache-2.0) の読みの部分。
// 長さの単位: 模型は twip (1/20 pt)。ODF の長さは odfLenPx で px (96 dpi) にしてから 15 倍する。
// =================================================================================================
import { ODT_BLOCKS, ODT_DEPTH, ODT_ROW_REPEAT, ODT_SPAN, ODT_TABLE_CELLS, ODT_NEST_TEXT, ODT_TABLE_COLS } from '../../common/limits';
import { ignored } from '../../common/ignore';
import { base64ToBytes } from '../../common/wasm/base64';   // 【追加 0.1821】
import { takeResult, withKernels, utf16Bytes } from '../../common/wasm/kernels';   // 【追加 0.9912】
import { OfficeError, XML_BROKEN_NOTE, makeMedia, mediaFromBytes, parseXml } from '../common/prelude';
import { metaProps, odfKindOfMime, odfUnsupported } from './ods';
import { embeddedImage } from './math';   // 【変更 0.855】グラフと数式
import type { OfficeMedia, OfficeMediaRef, OfficeUrls, OfficeZip } from '../common/prelude';
import type { DocProps } from '../common/cfb';
import type { DocChp, DocImg, DocItem, DocModel, DocPap, DocPara, DocSect, DocTapCell } from '../word/model';

// ---- 本文 (【変更 0.9912】rust/kernels/src/odt.rs の odt_read に移した) -------------------------------------------
// スタイルの継承・文字と段落の書式・箇条書きと章番号・表・用紙・脚注・テキストボックスの文字は部品が読み、doc・RTF と同じ文書の模型の形の
// JSON を返す。ここは、その JSON を模型 (DocModel) にし、画像・グラフ・数式の枠 (draw:frame) を取り出すだけ (ZIP の中の画像・グラフを描くのは JS)。
// 0.9911 までの TypeScript は tests/unit/ref/odt-ts.ts。書式の読み (applyText・papOf・listLevel・odfNumber など) は、【変更 0.9913】
// プレゼンテーション (odp) も部品 (rust/kernels/src/office/odf/odp.rs) に移ったので消した。
interface OdtSrc {
  content: string; styles: string | null; meta: string | null;   // XML の文字 (fodt は content だけ)
  flat: boolean; media: OfficeMedia | null; urls: OfficeUrls;
  z?: OfficeZip | null;   // 埋め込みのグラフ (Object N/content.xml) を読む器
  notes?: string[];       // 途中で壊れた XML の知らせ (fodt)
}
/* 部品の返す枠の手がかり: 大きさ (px)、draw:object の元の文字の範囲と名前空間の宣言、OLE か、画像ごとの [参照, base64 の文字] */
interface RawFrame { w: number; h: number; ole: boolean; obj: [number, number | null, string] | null; imgs: [string | null, string | null][] }
type RawItem = { text: string; R: number } | { br: true } | { note: number; R: number } | { img: number };   // 部品の返す段落の中身 1 つ (R は書式の番号)
interface RawDoc {   // 部品の返す文書
  broken: boolean; err?: { count?: number; len?: number };
  chps: DocChp[]; paras: { P: DocPap & { line?: number | string }; items: RawItem[] }[];
  blocks: ({ p: number; cpEnd: number } | { row: number[][]; left: number; rowH: number; cells: DocTapCell[] })[];
  sects: (Omit<DocSect, 'cpEnd'> & { cpEnd: number | null })[]; notes: string[]; txbx: string[]; frames: RawFrame[];
  stats: Record<string, number>; meta: Record<string, string>;
}
/* OpenDocument の文書 (odt・fodt) を読み、Word と同じ形の文書 (DocModel) と文書の情報にする */
export async function readOdt(src: OdtSrc): Promise<OdtDoc> {
  const raw = withKernels((k, put) => {
    const part = (t: string | null) => t ? { ptr: put(utf16Bytes(t)).ptr, len: t.length } : { ptr: 0, len: 0 };   // 文字を UTF-16 で部品のメモリーに置く (無ければ 0)
    const c = part(src.content), s = part(src.styles), m = part(src.meta);
    const lim = put(new Uint8Array(new Float64Array([ODT_BLOCKS, ODT_SPAN, ODT_DEPTH, ODT_TABLE_COLS, ODT_ROW_REPEAT, ODT_TABLE_CELLS, ODT_NEST_TEXT]).buffer));
    const rc = k.odt_read(c.ptr, c.len, s.ptr, s.len, m.ptr, m.len, src.flat ? 1 : 0, lim.ptr);
    if (rc === -1) throw new OfficeError(src.flat ? 'fodt を読めませんでした (XML として壊れています)。' : 'content.xml を読めませんでした (XML として壊れています)。');
    if (rc === -4) throw new OfficeError('OpenDocument のフラット XML として読めませんでした。');
    if (rc === -6) throw new OfficeError(odfUnsupported(new TextDecoder().decode(takeResult(k))));
    if (rc === -2) throw new OfficeError('OpenDocument の文書として読めませんでした (本文がありません)。');
    return JSON.parse(new TextDecoder().decode(takeResult(k))) as RawDoc;
  });
  if (raw.broken && src.flat && src.notes && !src.notes.includes(XML_BROKEN_NOTE)) src.notes.push(XML_BROKEN_NOTE);
  // 0.9911 までと同じく、空白の数 (text:s の text:c) が負・番号の段が小数のときは RangeError (同じ操作をしてブラウザーのものを投げる)
  if (raw.err) {
    if (raw.err.count !== undefined) ' '.repeat(raw.err.count);
    if (raw.err.len !== undefined) [].length = raw.err.len;
    throw new RangeError('Invalid count value');
  }
  // 枠を順に取り出す (0.9911 までと同じ順に、1 つずつ)
  let images = 0;
  const imgs: (DocImg | null)[] = [];
  for (const f of raw.frames) imgs.push(await frameImg(f));
  // 文書の枠 f を画像にする。埋め込みのグラフ・数式は SVG に、画像が複数あれば出せる最初のものにし、無ければ空の枠にする
  async function frameImg(f: RawFrame): Promise<DocImg | null> {
    // 埋め込みのグラフ・数式は SVG の絵にする (代わりの画像 [ObjectReplacements の SVM] は表示できないので、こちらを先に)
    if (f.obj) {
      const el = fragment(f.obj);
      const m = el ? await embeddedImage(el, src.z || null, f.w, f.h, src.urls) : null;
      if (m) { images++; return { url: m.url, kind: m.kind, w: f.w || 480, h: f.h || 320 }; }
    }
    if (!f.imgs.length) return { url: null, kind: 'unknown', w: f.w || 160, h: f.h || 80 };
    // 1 つの枠に画像が 2 つ以上あるとき (1 つ目が SVG・2 つ目がその PNG など) は、出せる最初のもの
    let m: OfficeMediaRef | null = null;
    for (const [href, bin] of f.imgs) {
      m = await oneImage(href, bin);
      if (m && m.url) break;
    }
    images++;
    return { url: m ? m.url : null, kind: m ? m.kind : 'unknown', w: f.w, h: f.h };
  }
  async function oneImage(href: string | null, bin: string | null): Promise<OfficeMediaRef | null> {   // 画像 1 つを取り出す (文書の中の参照 href か、XML に埋めた中身 bin)
    // パッケージの中の参照は、先頭の ./ を繰り返し外し、IRI の %xx を戻した名前でも探す (ODF 1.3 Part 2 の 3.7)
    if (href && src.media && !/^[a-z][a-z0-9+.-]*:/i.test(href)) {
      const rel = href.replace(/^(?:\.\/)+/, '');
      let m = await src.media.get(rel);
      if (!m) { let dec = rel; try { dec = decodeURIComponent(rel); } catch { dec = rel; } if (dec !== rel) m = await src.media.get(dec); }
      return m;
    }
    if (!bin) return null;
    try { return mediaFromBytes(base64ToBytes(bin), src.urls, null); } catch (e) { ignored('壊れた base64 の画像は代わりの枠にする', e); return null; }
  }
  // draw:object の要素は、元の文字のその範囲を、効いている名前空間の宣言を付けた包みの中で読む (グラフ・数式の読みを移すまでの橋)
  function fragment([a, b, decls]: [number, number | null, string]): Element | null {
    try {
      const doc = parseXml('<qd-frame' + decls + '>' + src.content.slice(a, b ?? src.content.length) + '</qd-frame>', 'odt の枠');
      return Array.from(doc.documentElement?.children ?? []).find(e => e.localName !== 'parsererror') ?? null;
    } catch (e) { ignored('odt の枠の小片を読めない', e); return null; }
  }
  const chps = raw.chps;
  const paras: DocPara[] = raw.paras.map(p => {
    if (typeof p.P.line === 'string') p.P.line = Number(p.P.line);   // NaN (割合の行間が数でないもの)
    const items: DocItem[] = [];
    for (const it of p.items) {
      if ('img' in it) items.push({ img: imgs[it.img] as DocImg });
      else if ('note' in it) items.push({ note: it.note, R: chps[it.R] });
      else if ('br' in it) items.push({ br: true });
      else items.push({ text: it.text, R: chps[it.R] });
    }
    return { P: p.P as DocPap, items };
  });
  const blocks: DocModel['blocks'] = raw.blocks.map(b => 'p' in b ? { para: paras[b.p], cpEnd: b.cpEnd }
    : { row: true, cells: b.row.map(c => c.map(i => paras[i])), tap: { left: b.left, cells: b.cells, rowH: b.rowH } });
  const sects: DocSect[] = raw.sects.map(x => ({ ...x, cpEnd: x.cpEnd ?? Infinity }));
  const stats: Record<string, number> = raw.stats;
  return { blocks, sects, notes: raw.notes, txbx: raw.txbx, data: null, mainLen: stats.chars, stats: {
    chars: stats.chars, paragraphs: stats.paragraphs, rows: stats.rows, tables: stats.tables, images, notes: stats.notes, sections: stats.sections, subDocs: stats.subDocs
  }, info: metaProps(raw.meta) };
}

// ---- 入口 ---------------------------------------------------------------------------------------
export type OdtDoc = DocModel & { stats: Record<string, number>; info: DocProps };   // ODT の文書 (数えと情報つき)
// odt の書庫を開いて content.xml・styles.xml・meta.xml を読み、文書と文書の情報を返す
export async function readOdtZip(z: OfficeZip, urls: OfficeUrls): Promise<OdtDoc> {
  const content = await z.text('content.xml');
  if (content === null) throw new OfficeError('OpenDocument の文書として読めませんでした (content.xml がありません)。');
  const optional = (n: string) => z.text(n).catch((e: unknown) => { ignored('odt の ' + n + ' は無くても本文を出せる', e); return null; });   // 無くてもよい部品を読む
  const styles = await optional('styles.xml');
  const meta = await optional('meta.xml');
  return readOdt({ content, styles, meta, flat: false, media: makeMedia(z, urls), urls, z });
}
/* 1 つの XML の OpenDocument (.fods・.fodt) の種類 (office:mimetype)。先頭の 8 KB から見る */
export function flatOdfKind(head: string): string | null {
  // 【修正 0.769】接頭辞・一重引用符・= の前後の空白によらず読む。0.766 までは office:mimetype="…" の形だけを見て、
  // 正しい fodt を表計算として読み、文書全体を開けなかった (0.720 のレビューの FODT 種類判定)
  const m = /<[A-Za-z_][\w.-]*:document[\s\S]*?\s[A-Za-z_][\w.-]*:mimetype\s*=\s*(["'])([^"']+)\1/.exec(head);
  return m ? odfKindOfMime(m[2]) : null;
}
export async function readFlatOdt(text: string, urls: OfficeUrls, notes?: string[]): Promise<OdtDoc> {   // 【変更 0.900】notes: 途中で壊れた XML の知らせを受ける (R6)
  return readOdt({ content: text, styles: null, meta: null, flat: true, media: null, urls, notes });
}
