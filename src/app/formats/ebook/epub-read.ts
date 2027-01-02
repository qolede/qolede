// =================================================================================================
// 【追加 0.1140】EPUB の読み取り (EpubBook)。表示は formats/ebook/epub-view。
//
// EPUB は ZIP の書庫に、本文の XHTML・CSS・画像と、目録 (OPF。中身の一覧 manifest と読む順 spine)・目次 (EPUB 3 の nav.xhtml、
// EPUB 2 の NCX) を入れたもの。ここでは書庫の目次 (common/archive/zip の listEntriesOfBlob) を読み、META-INF/container.xml から
// 目録の置き場を引き、目録と目次を読む。部品の中身は表示のときに 1 つずつ取り出す (全体は展開しない)。
//   ・著作権保護 (DRM) のかかったもの (META-INF/encryption.xml に書体の難読化でない暗号があるもの・rights.xml のあるもの) は開かず、
//     理由を出す。書体の難読化 (IDPF・Adobe) だけのものは開き、その書体は使わない (文字は別の書体で出る)。
//   ・XML の解析は DOMParser の text/xml 系だけ (解析した木は DOM に入れない。値を読むだけ)。
//     【変更 0.9031】目録・目次・表紙を探す章・本文で探す文字は、まず rust/kernels (book/epub_xml.rs、formats/ebook/epub-xml) で読む。
//     部品が読まない形 (壊れた XML・&nbsp; などの実体参照・DOCTYPE の内部サブセットなど) は前のとおり DOMParser で読む。
//   ・ファイルの中の名前 (パス) は、書庫の中の名前に解決する。外 (http: など・書庫の根より上) を指すものは使わない。
// =================================================================================================
import { ZipReader } from '../../../common/archive/zip';
import { decodeXmlBytes } from '../../../common/text/encoding';   // 【追加 0.1514】
import type { ZipEntry } from '../../../common/archive/zip';
import { FormatError, UserError } from '../../../common/errors';
import { EPUB_PART_BYTES, EPUB_TOC_DEPTH, EPUB_TOC_ENTRIES, EPUB_VIEWPORT_PX } from '../../../common/limits';
import { xmlParserError } from '../../../common/text/xml-error';   // 【追加 0.1931】parsererror の見分けを 1 つに (36 回目のレビュー RF1)
import { DiffArgs } from '../../../common/delivery/office-diff';   // 【追加 0.11973】
import { takeJson, utf16Bytes, withKernels } from '../../../common/wasm/kernels';   // 【追加 0.11973】
import { kernelEpubText, kernelXmlTree } from './epub-xml';   // 【追加 0.9031】
import type { XmlDoc, XmlEl } from './epub-xml';

// 【追加 0.9031】読みの関数が受け取る要素・文書。DOM の Element・Document か、部品で読んだ XmlEl・XmlDoc (同じ所だけを持つ)
type XElement = Element | XmlEl;
type XDocument = Document | XmlDoc;   // ブラウザーか自前の部品で読んだ XML

const utf8 = new TextEncoder();
interface EpubItem { id: string; path: string; type: string; props: string[]; fallback: string }   // 目録 (manifest) の 1 件
interface EpubSpineItem { idref: string; path: string; type: string; linear: boolean; fixed: boolean; props: string[] }   // 読む順 (spine) の 1 件
export interface EpubTocEntry { label: string; path: string; frag: string; depth: number }   // 目次の 1 件
interface EpubMeta {   // 書名・著者などの情報
  title: string; creators: string[]; language: string; publisher: string; date: string; identifier: string; modified: string; version: string;
}
export interface EpubPackage {   // OPF を読んだ結果
  opfPath: string; meta: EpubMeta; items: Map<string, EpubItem>; byPath: Map<string, EpubItem>; spine: EpubSpineItem[];
  rtl: boolean; fixed: boolean; navPath: string; ncxPath: string; coverPath: string;
}

/* 子孫の要素を名前 (名前空間の接頭辞を除いた名前) で集める。名前空間を書き忘れた EPUB も読めるように */
export function elementsNamed(root: Document | Element, local: string): Element[];
export function elementsNamed(root: XmlDoc | XmlEl, local: string): XmlEl[];   // root の下の、接頭辞を除いた名前が local の要素すべて
export function elementsNamed(root: XDocument | XElement, local: string): XElement[];
export function elementsNamed(root: XDocument | XElement, local: string): XElement[] {
  const out: XElement[] = [];
  const all: ArrayLike<XElement> = root.getElementsByTagName('*');
  for (let i = 0; i < all.length; i++) {
    const e = all[i];
    if ((e.localName || e.nodeName.replace(/^.*:/, '')) === local) out.push(e);
  }
  return out;
}
/* 名前空間付きの属性 (epub:type など) を、接頭辞にかかわらず引く */
export function attrNs(e: XElement, ns: string, local: string): string {
  const v = e.getAttributeNS(ns, local);
  if (v) return v;
  for (const a of Array.from(e.attributes as ArrayLike<{ name: string; localName: string; namespaceURI: string | null; value: string }>)) if (a.localName === local && (a.namespaceURI === ns || /^[a-z]+:/i.test(a.name))) return a.value;
  return '';
}

// XML の文字は、先頭の BOM と宣言の encoding に従って読む (EPUB は UTF-8 か UTF-16 と決まっているが、宣言の違うものもある)。
// 【変更 0.1514】中身は common/text-encoding の decodeXmlBytes (DWF と共通)。宣言の名前は cp932 なども読み、UTF-16 と書いた 1 バイトの字の宣言は使わない
// 【変更 0.1563】decodeXml の名前で出し直すのをやめ、decodeXmlBytes をそのまま使う
/* 【追加 0.11973】部品の組み立ての種類 (rust/kernels の epub_book.rs) */
const PART = { container: 0, encryption: 1, opf: 2, nav: 3, ncx: 4 } as const;
/* XML を部品で読んで組み立てる。部品が読まない形は parse (DOMParser) で読み、木を部品に渡して組み立てる (壊れていれば parse が FormatError)
 *  【変更 0.11973】0.11951 までは要素の木を JS で組み立てていた (目録・目次・置き場・暗号の記録) */
export function buildPart<T>(kind: keyof typeof PART, src: string, base: string, parse: (src: string) => Document): T {
  const out = withKernels((k, put) => {
    const p = put(utf8.encode(src)), b = put(utf16Bytes(base));
    const st = k.epub_part(p.ptr, p.len, b.ptr, base.length, PART[kind], EPUB_TOC_ENTRIES, EPUB_TOC_DEPTH);
    if (st !== 0) { k.result_clear(); return null; }
    return { v: takeJson<T>(k) };
  });
  return out ? out.v : flatPart<T>(kind, parse(src), base);
}
/* DOM の木を部品に渡して組み立てる */
export function flatPart<T>(kind: keyof typeof PART, doc: Document, base: string): T {
  const g = new DiffArgs().num(PART[kind]).str(base).num(EPUB_TOC_ENTRIES).num(EPUB_TOC_DEPTH);
  const root = doc.documentElement;
  for (let n: Node | null = root; n;) {
    if (n.nodeType === 1) {
      const e = n as Element;
      g.num(1).str(e.localName || e.nodeName.replace(/^.*:/, '')).num(e.attributes.length);
      for (const a of Array.from(e.attributes)) g.str(a.name).str(a.localName).str(a.namespaceURI).str(a.value);
      if (n.firstChild) { n = n.firstChild; continue; }
      g.num(0);
    } else if (n.nodeType === 3 || n.nodeType === 4) g.num(2).str(n.nodeValue || '');   // 文字・CDATA (注釈・処理命令は除く)
    while (n && n !== root && !n.nextSibling) { n = n.parentNode; g.num(0); }
    n = n && n !== root ? n.nextSibling : null;
  }
  return g.num(-1).json<T>((k, ...v) => k.epub_flat(...v));
}
/* DOMParser で XML を解析する。壊れていれば FormatError */
const parseXml = (what: string) => (src: string): Document => {
  const doc = new DOMParser().parseFromString(src, 'application/xml');
  if (xmlParserError(doc)) throw new FormatError('EPUB の' + what + 'を XML として読めませんでした。');
  return doc;
};

/*
 * 書庫の中のパス (base。ファイルの名前まで) から見た相対の参照 (rel) を、書庫の中のパスと # の後ろに分ける。
 * http: などの外を指すもの・書庫の根より上へ出るもの・空のものは null。%xx は戻す
 */
export function resolvePath(base: string, rel: string): { path: string; frag: string } | null {
  const r = String(rel || '');
  return withKernels((k, put) => { const b = put(utf16Bytes(base)), p = put(utf16Bytes(r)); k.epub_path(b.ptr, base.length, p.ptr, r.length); return takeJson(k); });   // 【変更 0.11973】epub_book.rs
}

/* 目録 (OPF) を読む。opfPath は書庫の中のパス (中の参照の起点) */
function parseOpf(src: string, opfPath: string): EpubPackage {
  type Raw = Omit<EpubPackage, 'items' | 'byPath'> & { all: EpubItem[]; items: number[]; byPath: number[] };   // 部品の返す OPF の形 (目録は番号で指す)
  const r = buildPart<Raw | null>('opf', src, opfPath, parseXml('目録 (OPF) '));
  if (!r) throw new FormatError('EPUB の目録 (OPF) に package がありません。');
  const { all, items, byPath, ...rest } = r;
  const of = (l: number[], key: 'id' | 'path') => new Map(l.map(i => [all[i]![key], all[i]!]));   // 番号の並びを、鍵で引く表に
  return { ...rest, items: of(items, 'id'), byPath: of(byPath, 'path') };
}

// =================================================================================================
// 書庫を開いた本
// =================================================================================================
export class EpubBook {   // 開いた EPUB 1 冊 (書庫の中身と、OPF・目次)
  file: Blob;
  entries = new Map<string, ZipEntry>();
  lower = new Map<string, ZipEntry>();   // 大文字・小文字の違う参照のため
  pkg!: EpubPackage;
  toc: EpubTocEntry[] = [];
  obfuscated = new Set<string>();
  notes: string[] = [];   // 開けたが気づいたこと (属性の欄に出す)
  formatName = 'EPUB';    // 【追加 0.12391】形式の名前 (属性の欄)
  pageUnit = false;       // 【追加 0.12391】読む順の 1 つがページか (漫画の書庫)。違えば章
  plainText = false;      // 【追加 0.12391】文字のファイルを本にしたもの (青空文庫) か。「文字のまま」「横書き」のボタンを出す
  setVertical(_v: boolean): void {}   // 【追加 0.12391】縦書き・横書きを替える (plainText のものだけ)
  constructor(file: Blob) { this.file = file; }

  // EPUB を開く。container.xml から OPF を引き、目次・本の並び (spine)・本の情報を読む
  static async open(file: Blob): Promise<EpubBook> {
    const b = new EpubBook(file);
    const list = await ZipReader.listEntriesOfBlob(file);
    for (const e of list) {
      if (e.name.endsWith('/')) continue;
      b.entries.set(e.name, e);
      if (!b.lower.has(e.name.toLowerCase())) b.lower.set(e.name.toLowerCase(), e);
    }
    // 著作権保護: Adobe の ADEPT は rights.xml を置く。暗号は encryption.xml に書く
    if (b.has('META-INF/rights.xml')) throw EpubBook.drmError();
    // 暗号の記録。drm: 書体の難読化でない暗号があるか。obfuscated: 難読化された部品 (書体) のパス
    const enc = b.has('META-INF/encryption.xml') ? decodeXmlBytes(await b.bytes('META-INF/encryption.xml')) : null;
    const ei = enc === null ? { drm: false, obfuscated: [] } : buildPart<{ drm: boolean; obfuscated: string[] }>('encryption', enc, '', parseXml('暗号の記録 (encryption.xml) '));
    if (ei.drm) throw EpubBook.drmError();
    b.obfuscated = new Set(ei.obfuscated);
    if (ei.obfuscated.length) b.notes.push('難読化された書体 ' + ei.obfuscated.length + ' 個は使わずに表示します');
    // 目録の置き場: container.xml。無ければ書庫の中の最初の .opf
    let opfPath = '';
    if (b.has('META-INF/container.xml')) opfPath = buildPart<string>('container', decodeXmlBytes(await b.bytes('META-INF/container.xml')), '', parseXml('置き場の記録 (container.xml) '));
    if (!opfPath || !b.has(opfPath)) {
      const any = Array.from(b.entries.keys()).find(n => /\.opf$/i.test(n));
      if (!any) throw new FormatError('EPUB の目録 (OPF) が見つかりません。EPUB でないか、壊れています。');
      opfPath = any;
    }
    b.pkg = parseOpf(decodeXmlBytes(await b.bytes(opfPath)), b.entryName(opfPath));
    if (!b.pkg.spine.length) throw new FormatError('EPUB の読む順 (spine) に本文がありません。');
    // 目次: EPUB 3 の nav、無ければ NCX、どちらも無ければ読む順のファイル名
    try {
      if (b.pkg.navPath && b.has(b.pkg.navPath)) {
        b.toc = buildPart<EpubTocEntry[]>('nav', decodeXmlBytes(await b.bytes(b.pkg.navPath)), b.entryName(b.pkg.navPath), EpubBook.parseContent);
      }
      if (!b.toc.length && b.pkg.ncxPath && b.has(b.pkg.ncxPath)) b.toc = buildPart<EpubTocEntry[]>('ncx', decodeXmlBytes(await b.bytes(b.pkg.ncxPath)), b.entryName(b.pkg.ncxPath), parseXml('目次 (NCX) '));
    } catch (e) {
      if (e instanceof FormatError) b.notes.push('目次を読めませんでした');
      else throw e;
    }
    return b;
  }
  static drmError() {   // 著作権保護 (DRM) で開けないときの誤り
    return new UserError('この EPUB は著作権保護 (DRM) がかかっているため表示できません。購入したストア・図書館のアプリで開いてください。');
  }
  /* 本文の XHTML を解析する。XML として読めなければ HTML として読む (XHTML の決まりに外れた EPUB もある) */
  static parseContent(src: string): Document {
    const x = new DOMParser().parseFromString(src, 'application/xhtml+xml');
    if (!xmlParserError(x) && x.documentElement) return x;
    return new DOMParser().parseFromString(src, 'text/html');
  }
  /* 【追加 0.9031】値を読むだけの本文 (目次の nav・表紙を探す章)。まず部品で読み、読まない形は parseContent (XHTML か HTML) で読む */
  static readContent(src: string): XDocument {
    return kernelXmlTree(src) || EpubBook.parseContent(src);
  }
  entryOf(path: string): ZipEntry | undefined { return this.entries.get(path) || this.lower.get(path.toLowerCase()); }   // 書庫の中のファイル (大文字・小文字の違いは許す)
  /* 書庫の中の本当の名前 (大文字・小文字の違いを直したもの) */
  entryName(path: string): string { const e = this.entryOf(path); return e ? e.name : path; }
  has(path: string) { return !!this.entryOf(path); }   // 書庫の中にあるか
  /* 部品の種類 (目録の media-type。無ければ拡張子から) */
  typeOf(path: string): string {
    const it = this.pkg && (this.pkg.byPath.get(path) || this.pkg.byPath.get(this.entryName(path)));
    if (it?.type) return it.type;
    return typeByExt(path);
  }
  /* 部品を取り出す。max を超えるものは断る */
  async bytes(path: string, max = EPUB_PART_BYTES): Promise<Uint8Array> {
    const e = this.entryOf(path);
    if (!e) throw new FormatError('EPUB の中に「' + path + '」がありません。');
    return ZipReader.extractOfBlob(this.file, e, 0, max);
  }
  /*
   * 【追加 0.1141】表紙の画像 (一覧の縮小画像に使う)。目録の cover-image (EPUB 3)・meta name="cover" (EPUB 2)、無ければ最初の章の最初の画像。
   * SVG の画像は使わない (縮小画像は ImageBitmap で描くため)。見つからなければ null
   */
  async cover(): Promise<Blob | null> {
    let path = this.pkg.coverPath;
    if (!path && this.pkg.spine.length) {
      const sp = this.pkg.spine[0];
      if (/^image\//.test(sp.type)) path = sp.path;
      else {
        const doc = EpubBook.readContent(decodeXmlBytes(await this.bytes(sp.path)));
        const im = elementsNamed(doc, 'img')[0] || elementsNamed(doc, 'image')[0];
        const href = im ? (im.getAttribute('src') || im.getAttributeNS('http://www.w3.org/1999/xlink', 'href') || im.getAttribute('href') || '') : '';
        const r = href ? resolvePath(this.entryName(sp.path), href) : null;
        if (r) path = r.path;
      }
    }
    if (!path || !this.has(path)) return null;
    const type = this.typeOf(path);
    if (!/^image\/(png|jpeg|gif|webp|avif|bmp)$/.test(type)) return null;
    return new Blob([await this.bytes(path) as BlobPart], { type });
  }
  /*
   * 【追加 0.1141】章ごとの本文の文字 (本文で探すに使う)。ルビの読み (rt・rp) は除き、親字だけを残す (「試験」で探せるように)。
   * 読めない章は飛ばす
   */
  async texts(maxChars: number): Promise<{ index: number; text: string }[]> {
    const out: { index: number; text: string }[] = [];
    let n = 0;
    for (let i = 0; i < this.pkg.spine.length && n < maxChars; i++) {
      const sp = this.pkg.spine[i];
      if (!/(xhtml|html|xml)/.test(sp.type)) continue;
      let src: string;
      try { src = decodeXmlBytes(await this.bytes(sp.path)); } catch (e) { if (e instanceof FormatError) continue; throw e; }
      // 【変更 0.9031】まず部品 (epub-xml) で取り出す。部品が読まない形 (HTML として読む本文など) だけ前の DOM の道
      let raw = kernelEpubText(src);
      if (raw === null) {
        const doc = EpubBook.parseContent(src);
        const body = elementsNamed(doc, 'body')[0];
        if (!body) continue;
        for (const x of elementsNamed(body, 'rt').concat(elementsNamed(body, 'rp'), elementsNamed(body, 'script'), elementsNamed(body, 'style'))) x.remove();
        for (const x of elementsNamed(body, 'p').concat(elementsNamed(body, 'br'), elementsNamed(body, 'div'), elementsNamed(body, 'li'))) x.appendChild(doc.createTextNode('\n'));
        raw = body.textContent || '';
      }
      const t = raw.replace(/[ \t\r\f]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
      if (t) { out.push({ index: i, text: t }); n += t.length; }
    }
    return out;
  }
  /* spine の何番目か (無ければ -1) */
  spineIndexOf(path: string): number {
    const n = this.entryName(path), spine = this.pkg.spine;
    // 【変更】目次の項目ごとに spine をなめると項目数×章数になるので、パス → 番号の表を 1 回作る
    let m = spineMaps.get(spine);
    if (!m) {
      m = { path: new Map(), entry: new Map() };
      for (let i = spine.length - 1; i >= 0; i--) { m.path.set(spine[i].path, i); m.entry.set(this.entryName(spine[i].path), i); }   // 後ろから入れて、同じ名前は先の番号が残る
      spineMaps.set(spine, m);
    }
    const i = Math.min(m.path.get(path) ?? Infinity, m.entry.get(n) ?? Infinity);
    return i === Infinity ? -1 : i;
  }
}
const spineMaps = new WeakMap<object, { path: Map<string, number>; entry: Map<string, number> }>();
function typeByExt(path: string): string {   // 拡張子から MIME の種類を決める (知らない拡張子は application/octet-stream)
  const ext = (/\.([a-z0-9]+)$/i.exec(path) || [])[1] || '';
  const t: Record<string, string> = {
    xhtml: 'application/xhtml+xml', xht: 'application/xhtml+xml', html: 'text/html', htm: 'text/html', css: 'text/css',
    jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', avif: 'image/avif',
    otf: 'font/otf', ttf: 'font/ttf', woff: 'font/woff', woff2: 'font/woff2'
  };
  return t[ext.toLowerCase()] || 'application/octet-stream';
}

// =================================================================================================
// CSS の下ごしらえ (文字のまま。CSS の解析と URL の検査は epub-view で CSSOM を使って行う)
// =================================================================================================
/*
 * EPUB 3.0 の -epub- 付きの性質 (縦書き・縦中横・圏点など) を、今のブラウザーが分かる名前にする。
 * -epub-text-combine: horizontal (縦中横) は text-combine-upright: all
 */
export function renameEpubProps(css: string): string {
  return String(css)
    .replace(/-epub-text-combine(?:-horizontal)?\s*:\s*horizontal\b[^;}]*/gi, 'text-combine-upright: all')
    .replace(/-epub-text-combine(?:-horizontal)?\s*:\s*none\b/gi, 'text-combine-upright: none')
    .replace(/(^|[;{\s])-(?:epub|webkit)-(writing-mode|text-orientation|text-emphasis(?:-style|-color|-position)?|word-break|line-break|hyphens|text-align-last|text-underline-position|text-combine-upright)(\s*:)/gi, '$1$2$3')
    .replace(/(text-orientation\s*:\s*)sideways-right\b/gi, '$1sideways')
    .replace(/(text-orientation\s*:\s*)vertical-right\b/gi, '$1mixed');
}
/* CSS の @import を取り出す (中身は呼んだ側が読んで前に足す)。CSSOM の replaceSync は @import を読まないので */
export function splitImports(css: string): { css: string; imports: string[] } {
  const imports: string[] = [];
  const out = String(css).replace(/@import\s+(?:url\(\s*)?(["']?)([^"')\s;]+)\1\s*\)?[^;]*;/gi, (_m, _q, u: string) => { imports.push(u); return ''; });
  return { css: out, imports };
}
/* セレクタの html・body・:root を、影の木の中の入れ物 (.epub-html・.epub-body) に向け直す */
export function scopeSelector(sel: string): string {
  return sel.replace(/(^|[\s>+~,(])(?:html|:root)(?=$|[\s>+~,.:#[)])/gi, '$1.epub-html')
    .replace(/(^|[\s>+~,(])body(?=$|[\s>+~,.:#[)])/gi, '$1.epub-body');
}
/* 固定レイアウトの本文の <meta name="viewport" content="width=..., height=..."> から大きさを読む */
export function viewportOf(doc: XDocument): { w: number; h: number } | null {
  const m = elementsNamed(doc, 'meta').find(e => (e.getAttribute('name') || '').toLowerCase() === 'viewport');
  if (!m) return null;
  const c = m.getAttribute('content') || '';
  const w = /width\s*=\s*([0-9.]+)/i.exec(c), h = /height\s*=\s*([0-9.]+)/i.exec(c);
  if (!w || !h) return null;
  const W = parseFloat(w[1]), H = parseFloat(h[1]);
  return W > 0 && H > 0 && W < EPUB_VIEWPORT_PX && H < EPUB_VIEWPORT_PX ? { w: W, h: H } : null;
}
