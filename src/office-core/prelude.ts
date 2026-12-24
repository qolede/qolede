// 【変更 0.441】ZIP の展開は共通の ZipReader (common/zip.ts) を使う。0.296〜0.440 は CAD の読み取りの SxfZipReader を import していた
// (0.295 までは window から名前で使っていた)
import { DOC_TABLE_CELLS, OFFICE_MEDIA_TOTAL_BYTES, OFFICE_PART_BYTES, OFFICE_TIFF_PIXELS } from '../common/limits';   // 【変更 0.516】上限は台帳から
import { UserError } from '../common/errors';
import { takeResult, utf16Bytes, withKernels } from '../common/kernels';   // 【追加 0.9914】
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
 * 【追加 0.8512】パスワード (合言葉) で暗号化された .doc・.xls・.ppt。wrong は、渡したパスワードが合わなかったか。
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
export function ooxmlChild(el: XmlNode, name: string): Element | null {   // 子要素のうち名前 name の最初のもの (無ければ null)
  if (!el) return null;
  for (let c = el.firstElementChild; c; c = c.nextElementSibling) if (c.localName === name) return c;
  return null;
}
// 【追加 0.10401】要素の木を部品に渡す字にする (要素は U+0002 局所名 (U+0001 属性の局所名 U+0001 値)… 子… U+0003。el が無ければ名前の空の要素)。
//   【変更 0.10402】子の文字は U+0004 文字。
//   読みは rust/kernels/src/dml_sp.rs の tree_doc。部品の XML を丸ごと Rust で読むようになるまでの橋 (局所名だけを見る所に使う)
export function elTree(el: Element | null | undefined, out: string[] = []): string[] {
  if (!el) { out.push('\u0002\u0003'); return out; }
  const open = (e: Element) => {   // 要素の始まりと属性を並びに書く
    out.push('\u0002' + e.localName);
    const a = e.attributes;
    // 【変更 0.10631】名前空間のある属性は 名前空間 U+0005 局所名 (r:embed などの関係 Id を見分ける)
    if (a && e.hasAttributes?.() !== false) for (let i = 0, n = a.length; i < n; i++) { const x = a[i]; out.push('\u0001' + (x.namespaceURI ? x.namespaceURI + '\u0005' : '') + x.localName + '\u0001' + x.value); }
  };
  // 【変更 0.10402】子の文字と CDATA も U+0004 文字 で渡す (部品の textContent を同じにする)
  // 【変更 0.11031】呼び出しを重ねずに (文書の順に) たどる。0.10962 までは要素ごとに自分を呼び、2 万段の w:ins の段落で RangeError だった
  open(el);
  let n: Node | null = el.firstChild;
  while (n) {
    let next: Node | null = null;
    if (n.nodeType === 1) { open(n as Element); next = n.firstChild; if (!next) out.push('\u0003'); }
    else if (n.nodeType === 3 || n.nodeType === 4) out.push('\u0004' + (n as CharacterData).data);
    if (!next) {
      let x: Node | null = n;
      while (x && !x.nextSibling) { const p: Node | null = x.parentNode; if (!p || p === el) { x = null; break; } out.push('\u0003'); x = p; }
      next = x ? x.nextSibling : null;
    }
    n = next;
  }
  out.push('\u0003');
  return out;
}
export function ooxmlPath(el: XmlNode, ...names: string[]): Element | null {   // 名前を順にたどって子孫の要素を返す (途中で無ければ null)
  for (const n of names) { el = ooxmlChild(el, n); if (!el) return null; }
  return el as Element;
}
export function ooxmlAll(el: XmlNode, name: string): Element[] {   // 名前 name の子孫の要素をすべて返す (名前空間は問わない)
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
export function ooxmlNum<D extends number | null | undefined = null>(v: string | number | null | undefined, d?: D): number | D;   // 文字列を数にする (空や数でないものは d)
export function ooxmlNum(v: string | number | null | undefined, d: number | null = null): number | null {
  if (v === null || v === undefined || v === '') return d;
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
}
// <w:b/> <w:b w:val="0"/> のような有無の指定
// 【変更 0.357】要素が無ければ undefined (指定なし)
export function onOff(el: Element): boolean;
export function onOff(el: Element | null | undefined): boolean | undefined;   // オン・オフの要素 (w:b など) を真偽にする (要素が無ければ undefined、val が 0・false・off・none なら偽)
export function onOff(el: Element | null | undefined): boolean | undefined {
  if (!el) return undefined;
  const v = ooxmlAttr(el, 'val');
  return !(v === '0' || v === 'false' || v === 'off' || v === 'none');
}
export function ooxmlText(el: Element | null | undefined) { return el ? el.textContent : ''; }   // 要素の本文 (無ければ空)

// 【変更 0.3481】_x000D_ のような逃がし表記を戻す unescapeX は common/ooxml-escape へ移した (本文で探す・比べ合わせと共通)

// 【変更 0.1674】htmlEl (要素を作り、class と文字を入れる) は common/html に移した (画面の側にも同じ小道具の写しが 15 あった)
const SVG_NS = 'http://www.w3.org/2000/svg';
export function svgEl<K extends keyof SVGElementTagNameMap>(tag: K, attrs?: Record<string, string | number | null | undefined>): SVGElementTagNameMap[K] {   // SVG の要素を作り、値のある属性だけ付ける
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
export function cleanFont(n: unknown) {   // フォント名から危ない文字を除いて 64 文字までにする (空なら null)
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
    async bytes(n) {   // 部品 n のバイト列 (無ければ null。大きすぎれば誤り)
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
    async text(n) {   // 部品 n の文字 (無ければ null)
      const b = await z.bytes(n);
      return b ? decodeXmlBytes(b) : null;
    },
    async xml(n) {   // 部品 n の XML (無ければ null)
      const t = await z.text(n);
      return t === null ? null : parseXml(t, n);
    }
  };
  return z;
}
function normPart(n: string) {   // 部品の名前を / 区切り・先頭の / なし・小文字にそろえる
  return String(n).replaceAll('\\', '/').replace(/^\/+/, '').toLowerCase();
}
// 【変更 0.9914】部品の関係 (rels) の読み (Target を元の部品の場所から見た書庫の中の名前にする所も) は rust/kernels/src/ooxml.rs の ooxml_rels
//   (xlsx のブックの読み [xlsx.rs] と同じもの)。0.9913 までの TypeScript は tests/unit/ref/ooxml-prelude-ts.ts
/** 関係の XML の文字 (text) を読む。part は関係の元の部品、name は知らせに出す名前 (根から壊れていれば OfficeError) */
export function relsFromText(text: string, part: string, name: string): Map<string, OfficeRel> {
  const list = withKernels((k, put) => {
    const t = put(utf16Bytes(text)), p = put(utf16Bytes(part));
    if (k.ooxml_rels(t.ptr, text.length, p.ptr, part.length) < 0) throw new OfficeError(name + ' を読めませんでした (XML として壊れています)。');
    return JSON.parse(new TextDecoder().decode(takeResult(k))) as [string, string, string, boolean][];
  });
  const m = new Map<string, OfficeRel>();
  for (const [id, type, target, external] of list) m.set(id, { type, target, external });
  return m;
}
/** 部品 part の関係の部品の名前 (xl/workbook.xml → xl/_rels/workbook.xml.rels) */
export function relsPathFor(part: string) {
  const i = part.lastIndexOf('/');
  return part.slice(0, i + 1) + '_rels/' + part.slice(i + 1) + '.rels';
}
// 部品の関係 (rels) を読む。Map: id → { type (末尾の語), target, external }
export async function readRels(z: OfficeZip, part: string) {
  const name = relsPathFor(part);
  const t = await z.text(name);
  return t === null ? new Map<string, OfficeRel>() : relsFromText(t, part, name);
}
export function relOfType(rels: Map<string, OfficeRel>, type: string) {   // 関係の表から種類 type の最初のものを返す (無ければ null)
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
function rgbOf(hex: string) {   // #RRGGBB を [R, G, B] にする
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export function toHex(r: number, g: number, b: number) {   // R・G・B (0〜255) を #RRGGBB (大文字) にする
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');   // 0 〜 255 を 16 進 2 桁に
  return ('#' + c(r) + c(g) + c(b)).toUpperCase();
}
// 【削除 0.10402】rgbToHsl・hslToRgb・clamp01・linearToSrgb・hslMod・lumModOff は DrawingML の色 (dmlColor) だけが使っていた。
//   色の計算は rust/kernels/src/ooxml.rs の dml_color (0.10401 までの TypeScript は tests/unit/ref/dml-color-ts.ts)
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

// テーマ (色・書体・線の太さ)。【変更 0.9914】読みは rust/kernels/src/ooxml.rs の ooxml_theme (xlsx のブックの読みと同じもの)。
//   text は theme1.xml の文字 (null なら既定のテーマ)、name は知らせに出す名前 (根から壊れていれば OfficeError)
export function parseTheme(text: string | null, name = 'XML'): OfficeTheme {
  return withKernels((k, put) => {
    const t = text ? put(utf16Bytes(text)).ptr : 0;
    if (k.ooxml_theme(t, text ? text.length : 0, text === null ? 0 : 1) < 0) throw new OfficeError(name + ' を読めませんでした (XML として壊れています)。');
    return JSON.parse(new TextDecoder().decode(takeResult(k))) as OfficeTheme;
  });
}
// 【削除 0.9915】Excel の色指定 (xlColor・applyTint) は rust/kernels/src/ooxml.rs の xl_color (0.9914 までの TypeScript は tests/unit/ref/ooxml-prelude-ts.ts)
// 【削除 0.10402】DrawingML の色 (dmlColor) は rust/kernels/src/ooxml.rs の dml_color (図形の塗り・線・文字は dml_sp.rs、グラフは dml_chart.rs)。
//   0.10401 までの TypeScript は tests/unit/ref/dml-color-ts.ts

