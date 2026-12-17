// 【変更 0.441】ZIP の展開は共通の ZipReader (common/zip.ts) を使う。0.296〜0.440 は CAD の読み取りの SxfZipReader を import していた
// (0.295 までは window から名前で使っていた)
import { DOC_TABLE_CELLS, OFFICE_MEDIA_TOTAL_BYTES, OFFICE_PART_BYTES, OFFICE_TIFF_PIXELS } from '../common/limits';   // 【変更 0.516】上限は台帳から
import { UserError } from '../common/errors';
import { ZipReader } from '../common/zip';
import { decodeXmlBytes } from '../common/text-encoding';   // 【追加 0.1563】
import type { ZipEntry } from '../common/zip';
import { htmlEl } from '../common/html';   // 【変更 0.1674】0.1673 まではここで定義していた
import { xmlParserError } from '../common/xml-error';   // 【追加 0.1931】
import { metafileSvg } from './metafile';   // 【追加 0.3482】EMF・WMF を SVG で描く
import { TiffDecoder } from '../tiff/tiff-decoder';   // 【追加 0.3482】TIFF を BMP で描く
import { rgbaToBmp } from '../tiff/bmp';
import { fileExt } from '../common/file-ext';   // 【追加 0.2261】拡張子の式を 1 つに (47 回目のレビュー RF1)
// 【追加 0.321】型。OOXML の器 (ZIP) を開いたもの (openZip の結果。部品の名前で引く)
export interface OfficeZip {
  has(n: string): boolean; names(): string[]; size(n: string): number;   // 【追加 0.394】size: 展開した大きさ (無ければ 0)
  bytes(n: string): Promise<Uint8Array | null>; text(n: string): Promise<string | null>; xml(n: string): Promise<Document | null>;
}
/** 部品の関係 (rels) の 1 つ。type は末尾の語 (worksheet・image など) */
export interface OfficeRel { type: string; target: string; external: boolean; }
/** 取り出した画像 (url が null なら表示できない形式。kind は png・jpeg … emf・wmf・tiff・unknown) */
export interface OfficeMediaRef { url: string | null; kind: string; }
export interface OfficeMedia { get(part: string): Promise<OfficeMediaRef | null>; }
/** 作った Blob URL の控え (文書を閉じるときに片付ける。closed は閉じた印) */
export type OfficeUrls = string[] & { closed?: boolean };
/** テーマ (色・書体・線の太さ) */
export interface OfficeTheme {
  colors: Record<string, string>;
  fonts: { majorLatin: string | null; majorEa: string | null; minorLatin: string | null; minorEa: string | null };
  lineW: number[];
}
/** XML の要素を探す関数が受けるもの */
type XmlNode = Element | Document | null | undefined;

// =================================================================================================
// 【追加 0.178】OfficeCore: Excel (xlsx / xls)・Word (docx / doc) を読んで、表示用の要素を作る
//   OfficeCore.open(file) → { kind: 'sheet' | 'word', format, info, ... }
//   閲覧のみ。数式は再計算せず、ファイルに保存されている計算結果をそのまま出す。
// =================================================================================================
// 【変更 0.296】即時実行関数 (const OfficeCore = (() => { … })()) をやめ、ファイルごとのモジュールにした。
// OfficeCore は office-open で、今までと同じ中身 (open・sniff・textTable・parseDelimited・OfficeError・NumFmt) を export する。
// -------------------------------------------------------------------------------------------------
// 共通の部品 (単位・XML・ZIP・色・OLE 複合文書)
// -------------------------------------------------------------------------------------------------
export const EMU_PER_PX = 9525;                 // 96dpi で 1px = 9,525 EMU
// ポイントを画素 (96 dpi) に
export const ptToPx = (pt: number) => pt * 96 / 72;
// 中身から作る大きさの上限。ZIP の中の 1 部品をこれより大きく展開しない
// (壊れたファイル・悪意のあるファイルでメモリを使い切らないため)。
const PART_LIMIT = OFFICE_PART_BYTES;

// 利用者にそのまま見せてよい文言を持つ例外
export class OfficeError extends UserError {}   // 【変更 0.563】利用者向けのエラーの 1 つ
/**
 * 【追加 0.7932】パスワード (合言葉) で暗号化された .doc・.xls・.ppt。wrong は、渡したパスワードが合わなかったか。
 * 画面の側 (office-view) はこれを受けて合言葉を聞き、聞いたパスワードを付けて開き直す
 */
export class OfficePasswordError extends OfficeError {
  declare wrong: boolean;
  constructor(wrong = false) {
    super(wrong ? 'パスワードが違います。' : 'パスワードで保護 (暗号化) されているため表示できません。');
    this.wrong = wrong;
  }
}
/** 【追加 0.900】.doc・RTF の表のセルが DOC_TABLE_CELLS を超えたときの文 (0.877 のレビュー R1・R5) */
export const TABLE_CELLS_MSG = '表のセルが多すぎるため表示できません (' + DOC_TABLE_CELLS / 10000 + ' 万個まで)。';

// 【変更 0.1563】XML のバイト列を文字にする decodeXmlBytes は common/text-encoding の 1 つを使う。0.1562 まではここに同じ名前の別の関数があり、
// BOM だけを見て宣言の encoding を見なかった (Word 2003 XML・Flat OPC で encoding="Shift_JIS" などと書いたものが化けた)

// 【変更 0.1931】途中で壊れているか (ブラウザーが入れた parsererror があるか) の見分けは common/xml-error に (36 回目のレビュー RF1)。
// 0.900〜0.1911 はここに同じ見分け方 (名前空間をわざと壊した XML で調べる) の写しを持っていた
export const XML_BROKEN_NOTE = 'XML が途中で壊れているため、読めた所までを表示しています。';
/** 【変更 0.900】notes を渡すと、途中で壊れた XML (読めた所までを使う) のときに知らせの文を足す (0.877 のレビュー R6) */
export function parseXml(text: string, name?: string, notes?: string[]) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  const root = doc.documentElement;
  // 途中で壊れていても、読めたところまでは使う (Office も部分的に開ける)。
  // 根から壊れていて何も取れないときだけ失敗にする。
  if (!root || root.localName === 'parsererror' || root.localName === 'html') {
    throw new OfficeError((name || 'XML') + ' を読めませんでした (XML として壊れています)。');
  }
  if (notes && xmlParserError(doc) && !notes.includes(XML_BROKEN_NOTE)) notes.push(XML_BROKEN_NOTE);
  return doc;
}

// 名前空間の接頭辞はファイルによって違う (w: / ns0: など) ので、要素も属性も
// 局所名 (localName) で探す。
/**
 * 【追加 0.2281】文書のプロパティの日時 (OOXML の docProps/core.xml の dcterms:created・ODF の meta.xml・XML スプレッドシート 2003 の Created など。
 * W3CDTF / ISO 8601) を Date に。日付だけ (2026-12-11) は、その日の PC の時刻の 0 時 (時差の無い時刻つきは PC の時刻なので、それにそろえる)。
 * 無い日 (2 月 30 日・13 月) は読まない (new Date は 3 月 2 日などへ繰り上げる)。読めなければ undefined。
 * 0.2261 までは ODS (readOdfMeta) だけがこの読み方で、Word・Excel・PowerPoint (core.xml) と XML スプレッドシート 2003 は new Date のままだったので、
 * 日付だけの値が日本では 9:00、日本より西では前の日になった (48 回目のレビュー R2)
 */
export function propDate(v: string | null | undefined): Date | undefined {
  const s = String(v ?? '').trim();
  if (!s) return undefined;
  const m = /^(\d{4})-(\d{2})-(\d{2})(T|$)/.exec(s);
  if (m) {
    const y = +m[1], mo = +m[2], d = +m[3];
    if (mo < 1 || mo > 12 || d < 1 || d > new Date(Date.UTC(y, mo, 0)).getUTCDate()) return undefined;   // 無い日
    if (!m[4]) { const t = new Date(2000, 0, 1); t.setFullYear(y, mo - 1, d); return t; }
  }
  const t = new Date(s);
  return Number.isNaN(t.getTime()) ? undefined : t;
}
// 子要素を並べる (name を渡せばその名前のものだけ。名前空間は見ない)
export function ooxmlChildren(el: XmlNode, name?: string) {
  const out: Element[] = [];
  if (!el) return out;
  for (let c = el.firstElementChild; c; c = c.nextElementSibling) {
    if (!name || c.localName === name) out.push(c);
  }
  return out;
}
export function ooxmlChild(el: XmlNode, name: string): Element | null {
  if (!el) return null;
  for (let c = el.firstElementChild; c; c = c.nextElementSibling) if (c.localName === name) return c;
  return null;
}
export function ooxmlPath(el: XmlNode, ...names: string[]): Element | null {
  for (const n of names) { el = ooxmlChild(el, n); if (!el) return null; }
  return el as Element;
}
export function ooxmlAll(el: XmlNode, name: string): Element[] {
  return el ? Array.from(el.getElementsByTagNameNS('*', name)) : [];
}
// 【変更 0.3821】属性の無い要素は attributes を作らずに返し、数と要素を 1 回ずつ読む (56 回目のレビュー、速さ)。返す値は今までと同じ
//   (同じ局所名の属性が 2 つあれば前のもの)。Chrome で 12 万要素の document.xml を引く時間が 1〜3 割減った (初めの回ほど大きい)
export function ooxmlAttr(el: Element | null | undefined, name: string): string | null {
  if (!el || !el.attributes || el.hasAttributes?.() === false) return null;
  const a = el.attributes;
  for (let i = 0, n = a.length; i < n; i++) { const x = a[i]; if (x.localName === name) return x.value; }
  return null;
}
// r:id / r:embed など「関係」名前空間の属性だけを見る (同名の素の属性と区別する)
export function ooxmlRelId(el: Element | null | undefined, name = 'id'): string | null {
  if (!el || !el.attributes || el.hasAttributes?.() === false) return null;   // 【変更 0.3821】ooxmlAttr と同じ
  const a = el.attributes;
  for (let i = 0, n = a.length; i < n; i++) {
    const x = a[i];
    if (x.localName === name && /relationships/.test(x.namespaceURI || '')) return x.value;
  }
  return null;
}
// 【変更 0.357】既定の値 d を数で渡せば数を返す (渡さなければ、読めないときは null)
export function ooxmlNum(v: string | number | null | undefined, d: number): number;
export function ooxmlNum<D extends number | null | undefined = null>(v: string | number | null | undefined, d?: D): number | D;
export function ooxmlNum(v: string | number | null | undefined, d: number | null = null): number | null {
  if (v === null || v === undefined || v === '') return d;
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
}
// <w:b/> <w:b w:val="0"/> のような有無の指定
// 【変更 0.357】要素が無ければ undefined (指定なし)
export function onOff(el: Element): boolean;
export function onOff(el: Element | null | undefined): boolean | undefined;
export function onOff(el: Element | null | undefined): boolean | undefined {
  if (!el) return undefined;
  const v = ooxmlAttr(el, 'val');
  return !(v === '0' || v === 'false' || v === 'off' || v === 'none');
}
export function ooxmlText(el: Element | null | undefined) { return el ? el.textContent : ''; }

// 【変更 0.3481】_x000D_ のような逃がし表記を戻す unescapeX は common/ooxml-escape へ移した (本文で探す・比べ合わせと共通)

// 【変更 0.1674】htmlEl (要素を作り、class と文字を入れる) は common/html に移した (画面の側にも同じ小道具の写しが 15 あった)
const SVG_NS = 'http://www.w3.org/2000/svg';
export function svgEl<K extends keyof SVGElementTagNameMap>(tag: K, attrs?: Record<string, string | number | null | undefined>): SVGElementTagNameMap[K] {
  const e = document.createElementNS(SVG_NS, tag);
  if (attrs) for (const k in attrs) if (attrs[k] !== null && attrs[k] !== undefined) e.setAttribute(k, attrs[k] as string);   // 数は setAttribute が文字にする
  return e;
}

// 書体名は CSS の font-family にそのまま入れるので、引用符や記号を落とす。
// 日本語名で入っている書体には英語名も添える (環境によって片方しか
// 名前を引けないことがあるため)。
const FONT_ALIAS: Record<string, string> = {
  'ＭＳ 明朝': 'MS Mincho', 'ＭＳ Ｐ明朝': 'MS PMincho', 'ＭＳ ゴシック': 'MS Gothic',
  'ＭＳ Ｐゴシック': 'MS PGothic', 'ＭＳ ＵＩ ゴシック': 'MS UI Gothic', '游明朝': 'Yu Mincho',
  '游ゴシック': 'Yu Gothic', '游ゴシック Light': 'Yu Gothic Light', '游明朝 Light': 'Yu Mincho Light',
  '游ゴシック Medium': 'Yu Gothic Medium', 'メイリオ': 'Meiryo', 'BIZ UDゴシック': 'BIZ UDGothic',
  'BIZ UDPゴシック': 'BIZ UDPGothic', 'BIZ UD明朝 Medium': 'BIZ UDMincho Medium',
  'BIZ UDP明朝 Medium': 'BIZ UDPMincho Medium', 'HG丸ｺﾞｼｯｸM-PRO': 'HGMaruGothicMPRO',
  'HG明朝E': 'HGMinchoE', 'HGｺﾞｼｯｸE': 'HGGothicE', 'HGP創英角ｺﾞｼｯｸUB': 'HGPSoeiKakugothicUB',
  'HG創英角ｺﾞｼｯｸUB': 'HGSoeiKakugothicUB', 'HG正楷書体-PRO': 'HGSeikaishotaiPRO'
};
export function cleanFont(n: unknown) {
  if (!n) return null;
  const s = String(n).replace(/["'\\;{}<>()]/g, '').trim().slice(0, 64);
  return s || null;
}
// 書体名を CSS の font-family の並びにする。重ねては入れず、別名の書体も足し、最後に serif か sans-serif (明朝系の名前があれば serif)
export function fontStack(names: unknown[], serifHint?: boolean) {
  const out: string[] = [];
  let serif = !!serifHint;
  for (const n0 of names) {
    const n = cleanFont(n0);
    if (!n || out.includes('"' + n + '"')) continue;
    out.push('"' + n + '"');
    if (FONT_ALIAS[n]) out.push('"' + FONT_ALIAS[n] + '"');
    if (/明朝|Mincho|Century|Times|Serif|Georgia|Garamond|教科書|楷書/i.test(n) && !/Sans/i.test(n)) serif = true;
  }
  out.push(serif ? 'serif' : 'sans-serif');
  return out.join(', ');
}

// ---- ZIP (OOXML の器) ----------------------------------------------------------------------------
// 展開は共通の ZipReader (common/zip.ts) を使う (同じものを 2 つ持たない)。0.440 までは CAD の SxfZipReader だった。
export async function openZip(buffer: ArrayBuffer): Promise<OfficeZip> {
  const entries = ZipReader.listEntries(buffer);
  const map = new Map<string, ZipEntry>();
  for (const e of entries) map.set(normPart(e.name), e);
  const z: OfficeZip = {
    has: (n) => map.has(normPart(n)),
    names: () => Array.from(map.keys()),
    size: (n) => { const e = map.get(normPart(n)); return e ? e.uSize : 0; },
    async bytes(n) {
      const e = map.get(normPart(n));
      if (!e) return null;
      if (e.uSize > PART_LIMIT) throw new OfficeError('ファイルの中の部品が大きすぎるため表示できません (' + n + ')。');
      if (e.encrypted) throw new OfficeError('暗号化されているため表示できません。');
      // 【変更 0.439】大きさの記録が 0 (不明) の部品も、展開した量で PART_LIMIT を守る
      try {
        return await ZipReader.extract(buffer, e, 0, PART_LIMIT);
      } catch (err: any) {
        if (err && err.tooLarge) throw new OfficeError('ファイルの中の部品が大きすぎるため表示できません (' + n + ')。');
        throw err;
      }
    },
    async text(n) {
      const b = await z.bytes(n);
      return b ? decodeXmlBytes(b) : null;
    },
    async xml(n) {
      const t = await z.text(n);
      return t === null ? null : parseXml(t, n);
    }
  };
  return z;
}
function normPart(n: string) {
  return String(n).replaceAll('\\', '/').replace(/^\/+/, '').toLowerCase();
}
function relsPathFor(part: string) {
  const i = part.lastIndexOf('/');
  return part.slice(0, i + 1) + '_rels/' + part.slice(i + 1) + '.rels';
}
// 関係 (rels) の Target を、元の部品の場所から見た書庫の中の名前にする (../ と / 始まりを解く)
function resolvePart(base: string, target: string) {
  let t = target;
  try { t = decodeURIComponent(t); } catch {}
  t = t.replaceAll('\\', '/');
  if (t.startsWith('/')) return t.slice(1);
  const parts = base.split('/');
  parts.pop();
  for (const seg of t.split('/')) {
    if (seg === '..') parts.pop();
    else if (seg !== '.' && seg !== '') parts.push(seg);
  }
  return parts.join('/');
}
// 部品の関係 (rels) を読む。Map: id → { type (末尾の語), target, external }
export async function readRels(z: OfficeZip, part: string) {
  const m = new Map<string, OfficeRel>();
  const doc = await z.xml(relsPathFor(part));
  if (!doc) return m;
  for (const r of ooxmlAll(doc, 'Relationship')) {
    const type = r.getAttribute('Type') || '';
    const target = r.getAttribute('Target') || '';
    const ext = (r.getAttribute('TargetMode') || '') === 'External';
    const id = r.getAttribute('Id');
    if (!id) continue;   // 【修正 0.374】Id の無い関係は引けないので入れない (0.373 までは null のキーで入れていた)
    m.set(id, {
      type: type.slice(type.lastIndexOf('/') + 1),
      target: ext ? target : resolvePart(part, target),
      external: ext
    });
  }
  return m;
}
export function relOfType(rels: Map<string, OfficeRel>, type: string) {
  for (const r of rels.values()) if (r.type === type) return r;
  return null;
}
// 外へのリンクは http / https / mailto だけを生かす (javascript: などは捨てる)
export function safeUrl(u: unknown) {
  if (!u) return null;
  const s = String(u).trim();
  return /^(https?:|mailto:)/i.test(s) ? s : null;
}

// ---- 画像 ----------------------------------------------------------------------------------------
// 中身の先頭から画像の種類を見分ける (拡張子と中身が違うことがあるため)
export function sniffImage(u8: Uint8Array | null | undefined) {
  if (!u8 || u8.length < 8) return null;
  if (u8[0] === 0x89 && u8[1] === 0x50 && u8[2] === 0x4E && u8[3] === 0x47) return 'png';
  if (u8[0] === 0xFF && u8[1] === 0xD8) return 'jpeg';
  if (u8[0] === 0x47 && u8[1] === 0x49 && u8[2] === 0x46) return 'gif';
  if (u8[0] === 0x42 && u8[1] === 0x4D) return 'bmp';
  if (u8[0] === 0x52 && u8[1] === 0x49 && u8[2] === 0x46 && u8[3] === 0x46 && u8.length > 12 &&
    u8[8] === 0x57 && u8[9] === 0x45 && u8[10] === 0x42 && u8[11] === 0x50) return 'webp';
  if ((u8[0] === 0x49 && u8[1] === 0x49 && u8[2] === 0x2A) || (u8[0] === 0x4D && u8[1] === 0x4D && u8[3] === 0x2A)) return 'tiff';
  if (u8[0] === 0x01 && u8[1] === 0x00 && u8[2] === 0x00 && u8[3] === 0x00 && u8.length > 44 &&
    u8[40] === 0x20 && u8[41] === 0x45 && u8[42] === 0x4D && u8[43] === 0x46) return 'emf';
  if ((u8[0] === 0xD7 && u8[1] === 0xCD && u8[2] === 0xC6 && u8[3] === 0x9A) ||
    ((u8[0] === 0x01 || u8[0] === 0x02) && u8[1] === 0x00 && u8[2] === 0x09 && u8[3] === 0x00)) return 'wmf';
  const head = new TextDecoder('utf-8').decode(u8.subarray(0, Math.min(512, u8.length)));
  if (/<svg[\s>]/i.test(head)) return 'svg';
  return null;
}
export const IMG_MIME: Record<string, string> = { png: 'image/png', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp', svg: 'image/svg+xml' };

// 文書 1 つ分の画像の控え。同じ部品は 1 回だけ Blob URL にする。
export function makeMedia(z: OfficeZip, urls: OfficeUrls): OfficeMedia {
  const cache = new Map<string, OfficeMediaRef | null>();
  // 【追加 0.185】文書 1 つで取り出す画像の合計に上限 (512 MB)。部品 1 つごとの上限だけでは、
  // 大きな画像を何十も詰めた文書でメモリーを使い切った。
  let total = 0;
  return {
    // 返り値: { url, kind } / kind は png・jpeg … または emf・wmf・tiff (表示できない)
    async get(part: string) {
      const key = normPart(part);
      const hit = cache.get(key);
      if (hit !== undefined) return hit;
      let r: OfficeMediaRef | null = null;
      try {
        const b = await z.bytes(part);
        if (b && total + b.length <= OFFICE_MEDIA_TOTAL_BYTES) {
          total += b.length; r = mediaFromBytes(b, urls, part);
          if (r.kind === 'tiff' && !r.url) r = await tiffMedia(b, urls) || r;   // 【追加 0.3482】
        }
      } catch { r = null; }
      cache.set(key, r);
      return r;
    }
  };
}
// 画像のバイト列から表示に使う URL を作る (形式は中身の印で見分け、無ければ名前の拡張子で EMF・WMF を見る)
export function mediaFromBytes(b: Uint8Array, urls: OfficeUrls, nameHint?: string | null): OfficeMediaRef {
  let kind = sniffImage(b);
  if (!kind && nameHint) {
    const ext = fileExt(nameHint);
    if (ext === 'emf' || ext === 'wmf') kind = ext;
  }
  if (!kind) return { url: null, kind: 'unknown' };
  // 【追加 0.3482】EMF・WMF は SVG にして描く (office-core/metafile。描けなければ今までどおり枠)。kind は元の形式のまま
  if ((kind === 'emf' || kind === 'wmf') && !urls.closed) {
    const svg = metafileSvg(b, kind);
    if (svg) { const url = URL.createObjectURL(new Blob([svg], { type: IMG_MIME.svg })); urls.push(url); return { url, kind }; }
  }
  if (!IMG_MIME[kind]) return { url: null, kind };
  if (urls.closed) return { url: null, kind };   // 【追加 0.212】文書はもう閉じている
  const url = URL.createObjectURL(new Blob([b as Uint8Array<ArrayBuffer>], { type: IMG_MIME[kind] }));
  urls.push(url);
  return { url, kind };
}
// 【追加 0.3482】TIFF の図 (スキャンした図面を貼った Word など) を展開して BMP で描く (自前のデコーダー tiff/tiff-decoder。
//   大きなものは画素を間引く)。描けなければ null (今までどおり「TIFF 形式のため表示できません」の枠)
export async function tiffMedia(b: Uint8Array, urls: OfficeUrls): Promise<OfficeMediaRef | null> {
  try {
    const pg = await TiffDecoder.decode(b.slice().buffer, 0, { maxOut: OFFICE_TIFF_PIXELS });
    if (urls.closed || !pg || !(pg.width > 0 && pg.height > 0)) return null;
    const url = URL.createObjectURL(new Blob([rgbaToBmp(pg.rgba, pg.width, pg.height, 24)], { type: IMG_MIME.bmp }));
    urls.push(url);
    return { url, kind: 'tiff' };
  } catch { return null; }
}
// 表示できない画像 (EMF・WMF など) の代わりに置く枠
export function imagePlaceholder(kind: string, wPx?: number, hPx?: number) {
  const d = htmlEl('div', 'oc-ph');
  if (wPx) d.style.width = wPx + 'px';
  if (hPx) d.style.height = hPx + 'px';
  const label = ({ emf: 'EMF', wmf: 'WMF', tiff: 'TIFF', unknown: '不明な形式' } as Record<string, string>)[kind] || String(kind || '').toUpperCase();
  d.textContent = '図 (' + label + ' 形式のため表示できません)';
  d.title = 'この図は ' + label + ' 形式で保存されています。Qolédé はこの形式の図を表示できません。';
  return d;
}

/** 【追加 0.3483】表のセルの斜線を背景の線にする (Excel・Word の表で共通)。角から角への線形の色の変わり目は、残りの 2 つの角を通る
 *  (CSS の決まり) ので、up (左下 → 右上) は「to bottom right」の 50%、down (左上 → 右下) は「to top right」の 50% に線を引く。w は線の太さ (px) */
export function diagonalLinesCss(up: { w: number; color: string } | null, down: { w: number; color: string } | null): string {
  const line = (dir: string, b: { w: number; color: string }) => {
    const h = Math.max(0.5, b.w) / 2 + 0.1;
    return 'linear-gradient(' + dir + ', transparent calc(50% - ' + h + 'px), ' + b.color + ' calc(50% - ' + h + 'px), ' + b.color + ' calc(50% + ' + h + 'px), transparent calc(50% + ' + h + 'px))';
  };
  const out: string[] = [];
  if (up) out.push(line('to bottom right', up));
  if (down) out.push(line('to top right', down));
  return out.join(', ');
}

// ---- 色 ------------------------------------------------------------------------------------------
export function hex6(s: string | null | undefined) {
  if (typeof s !== 'string') return null;
  s = s.trim();
  if (/^#?[0-9A-Fa-f]{6}$/.test(s)) return '#' + s.replace('#', '').toUpperCase();
  if (/^[0-9A-Fa-f]{8}$/.test(s)) return '#' + s.slice(2).toUpperCase();   // Excel の ARGB
  return null;
}
function rgbOf(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export function toHex(r: number, g: number, b: number) {
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return ('#' + c(r) + c(g) + c(b)).toUpperCase();
}
// 色 (0〜255) を色相・彩度・明るさ (0〜1) にする
function rgbToHsl(r: number, g: number, b: number) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  let hh = 0, s = 0;
  const l = (mx + mn) / 2;
  if (mx !== mn) {
    const d = mx - mn;
    s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    if (mx === r) hh = (g - b) / d + (g < b ? 6 : 0);
    else if (mx === g) hh = (b - r) / d + 2;
    else hh = (r - g) / d + 4;
    hh /= 6;
  }
  return [hh, s, l];
}
// 色相・彩度・明るさ (0〜1) を色 (0〜255) に戻す
function hslToRgb(hh: number, s: number, l: number) {
  if (s === 0) return [l * 255, l * 255, l * 255];
  const f = (p: number, q: number, t: number) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [f(p, q, hh + 1 / 3) * 255, f(p, q, hh) * 255, f(p, q, hh - 1 / 3) * 255];
}
// Excel の tint (−1〜1)。明るさだけを動かす。
function applyTint(hex: string, tint: number) {
  if (!hex || !tint) return hex;
  const [r, g, b] = rgbOf(hex);
  let [hh, s, l] = rgbToHsl(r, g, b);
  l = tint < 0 ? l * (1 + tint) : l * (1 - tint) + tint;
  return toHex(...(hslToRgb(hh, s, l) as [number, number, number]));
}
const clamp01 = (x: number) => Math.max(0, Math.min(1, Number.isFinite(x) ? x : 0));
/** 【追加 0.3484】線形の値 (0〜1) を sRGB の値 (0〜1) に */
function linearToSrgb(x: number) { x = clamp01(x); return x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055; }
/** 【追加 0.3484】HSL の 1 つ (0 色相・1 彩度・2 明度) を変える。色相は 1 周を 1 とし回す、ほかは 0〜1 に収める */
function hslMod(hex: string, k: 0 | 1 | 2, fn: (x: number) => number) {
  const [r, g, b] = rgbOf(hex);
  const hsl = rgbToHsl(r, g, b);
  const x = fn(hsl[k]);
  hsl[k] = k === 0 ? ((x % 1) + 1) % 1 : clamp01(x);
  return toHex(...(hslToRgb(hsl[0], hsl[1], hsl[2]) as [number, number, number]));
}
// DrawingML の lumMod / lumOff (10 万分率)
export function lumModOff(hex: string, mod: number, off: number) {
  const [r, g, b] = rgbOf(hex);
  let [hh, s, l] = rgbToHsl(r, g, b);
  l = Math.max(0, Math.min(1, l * mod + off));
  return toHex(...(hslToRgb(hh, s, l) as [number, number, number]));
}
export function mixHex(hex: string, other: string, ratio: number) {
  const a = rgbOf(hex), b = rgbOf(other);
  return toHex(a[0] + (b[0] - a[0]) * ratio, a[1] + (b[1] - a[1]) * ratio, a[2] + (b[2] - a[2]) * ratio);
}
// Excel の色番号 (indexed)。64 = 文字の既定色、65 = 背景の既定色。
export const XL_INDEXED = ('000000,FFFFFF,FF0000,00FF00,0000FF,FFFF00,FF00FF,00FFFF,' +
  '000000,FFFFFF,FF0000,00FF00,0000FF,FFFF00,FF00FF,00FFFF,800000,008000,000080,808000,' +
  '800080,008080,C0C0C0,808080,9999FF,993366,FFFFCC,CCFFFF,660066,FF8080,0066CC,CCCCFF,' +
  '000080,FF00FF,FFFF00,00FFFF,800080,800000,008080,0000FF,00CCFF,CCFFFF,CCFFCC,FFFF99,' +
  '99CCFF,FF99CC,CC99FF,FFCC99,3366FF,33CCCC,99CC00,FFCC00,FF9900,FF6600,666699,969696,' +
  '003366,339966,003300,333300,993300,993366,333399,333333').split(',').map(s => '#' + s);

// テーマ (色・書体・線の太さ)
export function parseTheme(doc: Document | null): OfficeTheme {
  const th: OfficeTheme = {
    colors: { dk1: '#000000', lt1: '#FFFFFF', dk2: '#44546A', lt2: '#E7E6E6', accent1: '#4472C4', accent2: '#ED7D31',
      accent3: '#A5A5A5', accent4: '#FFC000', accent5: '#5B9BD5', accent6: '#70AD47', hlink: '#0563C1', folHlink: '#954F72' },
    fonts: { majorLatin: null, majorEa: null, minorLatin: null, minorEa: null },
    lineW: [9525, 19050, 28575]
  };
  if (!doc) return th;
  const cs = ooxmlAll(doc, 'clrScheme')[0];
  for (const c of ooxmlChildren(cs)) {
    const v = ooxmlChild(c, 'srgbClr'), sys = ooxmlChild(c, 'sysClr');
    const hex = v ? hex6(ooxmlAttr(v, 'val')) : (sys ? hex6(ooxmlAttr(sys, 'lastClr')) : null);
    if (hex) th.colors[c.localName] = hex;
  }
  const fs = ooxmlAll(doc, 'fontScheme')[0];
  const pick = (f: Element | null): [string | null, string | null] => {
    if (!f) return [null, null];
    const lat = ooxmlAttr(ooxmlChild(f, 'latin'), 'typeface') || null;
    let ea = ooxmlAttr(ooxmlChild(f, 'ea'), 'typeface') || null;
    if (!ea) for (const x of ooxmlChildren(f, 'font')) if (ooxmlAttr(x, 'script') === 'Jpan') ea = ooxmlAttr(x, 'typeface');
    return [lat, ea];
  };
  [th.fonts.majorLatin, th.fonts.majorEa] = pick(ooxmlChild(fs, 'majorFont'));
  [th.fonts.minorLatin, th.fonts.minorEa] = pick(ooxmlChild(fs, 'minorFont'));
  const ls = ooxmlAll(doc, 'lnStyleLst')[0];
  const ws = ooxmlChildren(ls, 'ln').map(l => ooxmlNum(ooxmlAttr(l, 'w'), 9525));
  if (ws.length) th.lineW = ws;
  return th;
}
// Excel の色指定 (<color rgb|theme|indexed tint>) → #RRGGBB
export function xlColor(el: Element | null, theme: OfficeTheme | null, indexed: (string | null)[] | null): string | null {
  if (!el) return null;
  if (ooxmlAttr(el, 'auto') === '1' || ooxmlAttr(el, 'auto') === 'true') return null;
  let c = null;
  const rgb = ooxmlAttr(el, 'rgb');
  if (rgb) c = hex6(rgb);
  else if (ooxmlAttr(el, 'theme') !== null) {
    const i = ooxmlNum(ooxmlAttr(el, 'theme'), 0);
    const k = ['lt1', 'dk1', 'lt2', 'dk2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink'][i];
    c = k && theme ? theme.colors[k] : null;
  } else if (ooxmlAttr(el, 'indexed') !== null) {
    const i = ooxmlNum(ooxmlAttr(el, 'indexed'), 64);
    if (i === 64 || i === 65) return null;
    c = (indexed && indexed[i]) || XL_INDEXED[i] || null;
  }
  const tint = ooxmlNum(ooxmlAttr(el, 'tint'), 0);
  return c && tint ? applyTint(c, tint) : c;
}
// DrawingML の色 (srgbClr / schemeClr / sysClr / prstClr と、その修飾)
const PRST_CLR: Record<string, string> = { black: '#000000', white: '#FFFFFF', red: '#FF0000', green: '#008000', blue: '#0000FF', yellow: '#FFFF00',
  gray: '#808080', grey: '#808080', orange: '#FFA500', lightGray: '#D3D3D3', darkGray: '#A9A9A9', navy: '#000080', cyan: '#00FFFF', magenta: '#FF00FF' };
// DrawingML の色 (srgbClr・schemeClr・sysClr・prstClr・scrgbClr・hslClr と明るさなどの手直し) を #RRGGBB と不透明度にする
export function dmlColor(el: Element | null, theme: OfficeTheme | null, phClr?: string | null): { color: string; alpha: number } | null {
  // el は solidFill などの親。子の色要素を探す。
  if (!el) return null;
  let c = null, node = null;
  for (const k of ooxmlChildren(el)) {
    const n = k.localName;
    if (n === 'srgbClr') { c = hex6(ooxmlAttr(k, 'val')); node = k; break; }
    // 【変更 0.3484】scrgbClr は線形の RGB (ECMA-376 20.1.2.3.30) なので sRGB の曲線に直す。0.3483 までは線形のまま 255 倍し、中間の色が暗かった (E11)
    if (n === 'scrgbClr') { const g = (k2: string) => linearToSrgb(ooxmlNum(ooxmlAttr(k, k2), 0) / 100000) * 255; c = toHex(g('r'), g('g'), g('b')); node = k; break; }
    // 【追加 0.3484】hslClr (色相は 60000 分の 1 度、彩度・明度は 10 万分率)。0.3483 までは読まずに色が無かった (E11)
    if (n === 'hslClr') {
      const [r, g, b] = hslToRgb(((ooxmlNum(ooxmlAttr(k, 'hue'), 0) / 60000 / 360) % 1 + 1) % 1, clamp01(ooxmlNum(ooxmlAttr(k, 'sat'), 0) / 100000), clamp01(ooxmlNum(ooxmlAttr(k, 'lum'), 0) / 100000));
      c = toHex(r, g, b); node = k; break;
    }
    if (n === 'sysClr') { c = hex6(ooxmlAttr(k, 'lastClr')) || (ooxmlAttr(k, 'val') === 'window' ? '#FFFFFF' : '#000000'); node = k; break; }
    if (n === 'prstClr') { c = PRST_CLR[ooxmlAttr(k, 'val')!] || '#000000'; node = k; break; }
    if (n === 'schemeClr') {
      let v = ooxmlAttr(k, 'val') || '';
      v = ({ tx1: 'dk1', bg1: 'lt1', tx2: 'dk2', bg2: 'lt2' } as Record<string, string>)[v] || v;
      c = v === 'phClr' ? (phClr || null) : ((theme && theme.colors[v]) || null);
      node = k;
      break;
    }
  }
  if (!c || !node) return c ? { color: c, alpha: 1 } : null;
  // 【変更 0.3484】色の変え方は書いた順に当てる (ECMA-376 20.1.2.3)。彩度・色相・補色・反転・灰色・透明度の加減も読む。
  //   0.3483 までは lumMod・lumOff・tint・shade・alpha だけで、lumMod・lumOff は最後にまとめて当てた (I8)
  let alpha = 1;
  for (const m of ooxmlChildren(node)) {
    const raw = ooxmlNum(ooxmlAttr(m, 'val'), 100000), v = raw / 100000;
    switch (m.localName) {
      case 'lumMod': c = hslMod(c, 2, l => l * v); break;
      case 'lumOff': c = hslMod(c, 2, l => l + v); break;
      case 'satMod': c = hslMod(c, 1, x => x * v); break;
      case 'satOff': c = hslMod(c, 1, x => x + v); break;
      case 'hueMod': c = hslMod(c, 0, x => x * v); break;
      case 'hueOff': c = hslMod(c, 0, x => x + raw / 60000 / 360); break;   // 60000 分の 1 度
      case 'comp': c = hslMod(c, 0, x => x + 0.5); break;
      case 'inv': { const [r, g, b] = rgbOf(c); c = toHex(255 - r, 255 - g, 255 - b); break; }
      case 'gray': { const [r, g, b] = rgbOf(c); const y = 0.299 * r + 0.587 * g + 0.114 * b; c = toHex(y, y, y); break; }
      case 'tint': c = mixHex(c, '#FFFFFF', 1 - v); break;
      case 'shade': c = mixHex(c, '#000000', 1 - v); break;
      case 'alpha': alpha = clamp01(v); break;
      case 'alphaMod': alpha = clamp01(alpha * v); break;
      case 'alphaOff': alpha = clamp01(alpha + v); break;
    }
  }
  return { color: c, alpha };
}

