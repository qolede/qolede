// 【追加 0.11973】0.11951 までの TypeScript をそのまま写した控え (rust/kernels の text_calc.rs・ifc_detail.rs・epub_book.rs との突き合わせ用。直さない)
// =================================================================================================
// 【追加 0.1140】EPUB の読み取り (EpubBook)。表示は formats/ebook/epub-view。
//
// EPUB は ZIP の書庫に、本文の XHTML・CSS・画像と、目録 (OPF。中身の一覧 manifest と読む順 spine)・目次 (EPUB 3 の nav.xhtml、
// EPUB 2 の NCX) を入れたもの。ここでは書庫の目次 (common/archive/zip の listEntriesOfBlob) を読み、META-INF/container.xml から
// 目録の置き場を引き、目録と目次を読む。部品の中身は表示のときに 1 つずつ取り出す (全体は展開しない)。
//   ・著作権保護 (DRM) のかかったもの (META-INF/encryption.xml に書体の難読化でない暗号があるもの・rights.xml のあるもの) は開かず、
//     理由を出す。書体の難読化 (IDPF・Adobe) だけのものは開き、その書体は使わない (文字は別の書体で出る)。
//   ・XML の解析は DOMParser の text/xml 系だけ (解析した木は DOM に入れない。値を読むだけ)。
//     【変更 0.9031】目録・目次・表紙を探す章・本文で探す文字は、まず rust/kernels (epub.rs、formats/ebook/epub-xml) で読む。
//     部品が読まない形 (壊れた XML・&nbsp; などの実体参照・DOCTYPE の内部サブセットなど) は前のとおり DOMParser で読む。
//   ・ファイルの中の名前 (パス) は、書庫の中の名前に解決する。外 (http: など・書庫の根より上) を指すものは使わない。
// =================================================================================================
import { ZipReader } from '../../../../src/common/archive/zip';
import { decodeXmlBytes } from '../../../../src/common/text/encoding';   // 【追加 0.1514】
import type { ZipEntry } from '../../../../src/common/archive/zip';
import { FormatError, UserError } from '../../../../src/common/errors';
import { EPUB_PART_BYTES, EPUB_TOC_DEPTH, EPUB_TOC_ENTRIES, EPUB_VIEWPORT_PX } from '../../../../src/common/limits';
import { xmlParserError } from '../../../../src/common/text/xml-error';   // 【追加 0.1931】parsererror の見分けを 1 つに (36 回目のレビュー RF1)
import { kernelEpubText, kernelXmlTree } from '../../../../src/app/formats/ebook/epub-xml';   // 【追加 0.9031】
import type { XmlDoc, XmlEl } from '../../../../src/app/formats/ebook/epub-xml';

// 【追加 0.9031】読みの関数が受け取る要素・文書。DOM の Element・Document か、部品で読んだ XmlEl・XmlDoc (同じ所だけを持つ)
type XElement = Element | XmlEl;
type XDocument = Document | XmlDoc;

interface EpubItem { id: string; path: string; type: string; props: string[]; fallback: string }
interface EpubSpineItem { idref: string; path: string; type: string; linear: boolean; fixed: boolean; props: string[] }
export interface EpubTocEntry { label: string; path: string; frag: string; depth: number }
interface EpubMeta {
  title: string; creators: string[]; language: string; publisher: string; date: string; identifier: string; modified: string; version: string;
}
export interface EpubPackage {
  opfPath: string; meta: EpubMeta; items: Map<string, EpubItem>; byPath: Map<string, EpubItem>; spine: EpubSpineItem[];
  rtl: boolean; fixed: boolean; navPath: string; ncxPath: string; coverPath: string;
}

const NS_OPS = 'http://www.idpf.org/2007/ops';
// 書体の難読化 (暗号でない)。これだけなら開ける
const FONT_OBFUSCATION = ['http://www.idpf.org/2008/embedding', 'http://ns.adobe.com/pdf/enc#RC'];

/** 子孫の要素を名前 (名前空間の接頭辞を除いた名前) で集める。名前空間を書き忘れた EPUB も読めるように */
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
const kids = (root: XElement, local: string): XElement[] => Array.from(root.children as ArrayLike<XElement>).filter(e => (e.localName || e.nodeName.replace(/^.*:/, '')) === local);   // 直下の子のうち local のもの
const text = (e: XElement | null | undefined) => (e?.textContent ? e.textContent : '').replace(/[ \t\r\n\f]+/g, ' ').replace(/^ | $/g, '');   // 全角の空白は残す
/** 名前空間付きの属性 (epub:type など) を、接頭辞にかかわらず引く */
export function attrNs(e: XElement, ns: string, local: string): string {
  const v = e.getAttributeNS(ns, local);
  if (v) return v;
  for (const a of Array.from(e.attributes as ArrayLike<{ name: string; localName: string; namespaceURI: string | null; value: string }>)) if (a.localName === local && (a.namespaceURI === ns || /^[a-z]+:/i.test(a.name))) return a.value;
  return '';
}

// XML の文字は、先頭の BOM と宣言の encoding に従って読む (EPUB は UTF-8 か UTF-16 と決まっているが、宣言の違うものもある)。
// 【変更 0.1514】中身は common/text-encoding の decodeXmlBytes (DWF と共通)。宣言の名前は cp932 なども読み、UTF-16 と書いた 1 バイトの字の宣言は使わない
// 【変更 0.1563】decodeXml の名前で出し直すのをやめ、decodeXmlBytes をそのまま使う
/** XML を解析する。壊れていれば FormatError。【変更 0.9031】まず部品 (epub-xml) で読み、読まない形だけ DOMParser で読む */
function parseXml(src: string, what: string): XDocument {
  const t = kernelXmlTree(src);
  if (t) return t;
  const doc = new DOMParser().parseFromString(src, 'application/xml');
  if (xmlParserError(doc)) throw new FormatError('EPUB の' + what + 'を XML として読めませんでした。');
  return doc;
}

/**
 * 書庫の中のパス (base。ファイルの名前まで) から見た相対の参照 (rel) を、書庫の中のパスと # の後ろに分ける。
 * http: などの外を指すもの・書庫の根より上へ出るもの・空のものは null。%xx は戻す
 */
export function resolvePath(base: string, rel: string): { path: string; frag: string } | null {
  let r = String(rel || '').replace(/[\u0000-\u001F]/g, '').trim();   // ブラウザーと同じく、タブ・改行は取り除いてから読む
  if (!r) return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(r) || /^[/\\]{2}/.test(r)) return null;
  let frag = '';
  const h = r.indexOf('#');
  if (h >= 0) { frag = r.slice(h + 1); r = r.slice(0, h); }
  const q = r.indexOf('?');
  if (q >= 0) r = r.slice(0, q);
  try { frag = decodeURIComponent(frag); } catch { /* 壊れた %xx はそのまま */ }
  const dec = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };   // %xx を文字に戻す (壊れていればそのまま)
  if (!r) return { path: base, frag };   // "#id" だけ: 同じファイルの中
  const parts = r.startsWith('/') ? [] : base.split('/').slice(0, -1);
  for (const seg of r.replaceAll('\\', '/').split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') { if (!parts.length) return null; parts.pop(); continue; }
    parts.push(dec(seg));
  }
  if (!parts.length) return null;
  return { path: parts.join('/'), frag };
}

/** META-INF/container.xml から目録 (OPF) のパスを引く */
export function rootfileOf(doc: XDocument): string {
  const rfs = elementsNamed(doc, 'rootfile');
  const opf = rfs.find(e => (e.getAttribute('media-type') || '') === 'application/oebps-package+xml') || rfs[0];
  const p = opf ? (opf.getAttribute('full-path') || '') : '';
  const r = p ? resolvePath('', p) : null;
  return r ? r.path : '';
}

/** META-INF/encryption.xml を見る。drm: 書体の難読化でない暗号があるか。obfuscated: 難読化された部品 (書体) のパス */
export function encryptionOf(doc: XDocument | null): { drm: boolean; obfuscated: Set<string> } {
  const obfuscated = new Set<string>();
  let drm = false;
  if (!doc) return { drm, obfuscated };
  for (const ed of elementsNamed(doc, 'EncryptedData')) {
    const m = elementsNamed(ed, 'EncryptionMethod')[0];
    const alg = m ? (m.getAttribute('Algorithm') || '') : '';
    const ref = elementsNamed(ed, 'CipherReference')[0];
    const uri = ref ? (ref.getAttribute('URI') || '') : '';
    const r = resolvePath('', uri);
    if (FONT_OBFUSCATION.includes(alg)) { if (r) obfuscated.add(r.path); }
    else drm = true;
  }
  return { drm, obfuscated };
}

/** 目録 (OPF) を読む。opfPath は書庫の中のパス (中の参照の起点) */
export function parseOpf(doc: XDocument, opfPath: string): EpubPackage {
  const pkg = elementsNamed(doc, 'package')[0];
  if (!pkg) throw new FormatError('EPUB の目録 (OPF) に package がありません。');
  const md = elementsNamed(doc, 'metadata')[0] || pkg;
  const dc = (n: string) => elementsNamed(md, n).map(text).filter(Boolean);   // 書誌の項目 (dc:…) の値を集める
  const metaProp = (prop: string) => text(elementsNamed(md, 'meta').find(m => (m.getAttribute('property') || '') === prop && !m.getAttribute('refines')));   // meta の property で書いた値を引く
  const metaName = (name: string) => { const m = elementsNamed(md, 'meta').find(x => (x.getAttribute('name') || '') === name); return m ? (m.getAttribute('content') || '') : ''; };
  // 表題: 主題 (title-type main) があればそれ、無ければ最初の dc:title
  const titles = elementsNamed(md, 'title');
  let title = text(titles[0]);
  for (const t of titles) {
    const id = t.getAttribute('id');
    if (id && elementsNamed(md, 'meta').some(m => m.getAttribute('refines') === '#' + id && m.getAttribute('property') === 'title-type' && text(m) === 'main')) { title = text(t); break; }
  }
  const meta: EpubMeta = {
    title, creators: dc('creator'), language: dc('language')[0] || '', publisher: dc('publisher')[0] || '',
    date: dc('date')[0] || '', identifier: dc('identifier')[0] || '', modified: metaProp('dcterms:modified'), version: pkg.getAttribute('version') || ''
  };
  const items = new Map<string, EpubItem>(), byPath = new Map<string, EpubItem>();
  const man = elementsNamed(doc, 'manifest')[0];
  for (const it of man ? kids(man, 'item') : []) {
    const id = it.getAttribute('id') || '';
    const r = resolvePath(opfPath, it.getAttribute('href') || '');
    if (!id || !r) continue;
    const item: EpubItem = { id, path: r.path, type: (it.getAttribute('media-type') || '').toLowerCase(), props: (it.getAttribute('properties') || '').split(/\s+/).filter(Boolean), fallback: it.getAttribute('fallback') || '' };
    items.set(id, item);
    if (!byPath.has(item.path)) byPath.set(item.path, item);
  }
  const sp = elementsNamed(doc, 'spine')[0];
  const layout = metaProp('rendition:layout');
  const fixed = layout === 'pre-paginated' || metaName('fixed-layout') === 'true';
  const spine: EpubSpineItem[] = [];
  for (const ir of sp ? kids(sp, 'itemref') : []) {
    let item = items.get(ir.getAttribute('idref') || '');
    // 本文でない種類 (画像など) は、代わり (fallback) の XHTML をたどる
    for (let n = 0; item && !isContentType(item.type) && item.fallback && n < 8; n++) item = items.get(item.fallback);
    if (!item) continue;
    const props = (ir.getAttribute('properties') || '').split(/\s+/).filter(Boolean);
    const own = props.includes('rendition:layout-pre-paginated') ? true : props.includes('rendition:layout-reflowable') ? false : fixed;
    spine.push({ idref: item.id, path: item.path, type: item.type, linear: (ir.getAttribute('linear') || 'yes') !== 'no', fixed: own, props });
  }
  const nav = Array.from(items.values()).find(i => i.props.includes('nav'));
  const tocId = sp ? sp.getAttribute('toc') || '' : '';
  const ncx = (tocId && items.get(tocId)) || Array.from(items.values()).find(i => i.type === 'application/x-dtbncx+xml');
  let cover = Array.from(items.values()).find(i => i.props.includes('cover-image'));
  if (!cover) { const cid = metaName('cover'); if (cid) cover = items.get(cid); }
  return {
    opfPath, meta, items, byPath, spine, rtl: (sp?.getAttribute('page-progression-direction')) === 'rtl', fixed,
    navPath: nav ? nav.path : '', ncxPath: ncx ? ncx.path : '', coverPath: cover && /^image\//.test(cover.type) ? cover.path : ''
  };
}
/** spine に並べて本文として出せる種類 */
function isContentType(t: string) { return /^(application\/xhtml\+xml|text\/html|application\/xml|text\/xml|image\/svg\+xml)$/.test(t); }

/** EPUB 3 の目次 (nav.xhtml の nav epub:type="toc") を読む */
export function parseNav(doc: XDocument, navPath: string): EpubTocEntry[] {
  const navs = elementsNamed(doc, 'nav');
  const nav = navs.find(n => /(^|\s)toc(\s|$)/.test(attrNs(n, NS_OPS, 'type'))) || navs[0];
  const out: EpubTocEntry[] = [];
  if (!nav) return out;
  const walk = (ol: XElement, depth: number) => {   // EPUB 3 の目次 (ol の入れ子) をたどる
    if (depth > EPUB_TOC_DEPTH) return;
    for (const li of kids(ol, 'li')) {
      if (out.length >= EPUB_TOC_ENTRIES) return;
      const a = kids(li, 'a')[0] || kids(li, 'span')[0];
      if (a) {
        const r = a.getAttribute('href') ? resolvePath(navPath, a.getAttribute('href') || '') : null;
        const label = text(a) || a.getAttribute('title') || '';
        if (label) out.push({ label, path: r ? r.path : '', frag: r ? r.frag : '', depth });
      }
      for (const sub of kids(li, 'ol')) walk(sub, depth + 1);
    }
  };
  for (const ol of kids(nav, 'ol')) walk(ol, 0);
  return out;
}
/** EPUB 2 の目次 (NCX の navMap) を読む */
export function parseNcx(doc: XDocument, ncxPath: string): EpubTocEntry[] {
  const out: EpubTocEntry[] = [];
  const map = elementsNamed(doc, 'navMap')[0];
  if (!map) return out;
  const walk = (el: XElement, depth: number) => {   // EPUB 2 の目次 (navPoint の入れ子) をたどる
    if (depth > EPUB_TOC_DEPTH) return;
    for (const np of kids(el, 'navPoint')) {
      if (out.length >= EPUB_TOC_ENTRIES) return;
      const lab = kids(np, 'navLabel')[0];
      const c = kids(np, 'content')[0];
      const r = c ? resolvePath(ncxPath, c.getAttribute('src') || '') : null;
      const label = text(lab ? kids(lab, 'text')[0] || lab : null);
      if (label) out.push({ label, path: r ? r.path : '', frag: r ? r.frag : '', depth });
      walk(np, depth + 1);
    }
  };
  walk(map, 0);
  return out;
}

// =================================================================================================
// 書庫を開いた本
// =================================================================================================
export class EpubBook {
  file: Blob;
  entries = new Map<string, ZipEntry>();
  lower = new Map<string, ZipEntry>();   // 大文字・小文字の違う参照のため
  pkg!: EpubPackage;
  toc: EpubTocEntry[] = [];
  obfuscated = new Set<string>();
  notes: string[] = [];   // 開けたが気づいたこと (属性の欄に出す)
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
    const enc = b.has('META-INF/encryption.xml') ? parseXml(decodeXmlBytes(await b.bytes('META-INF/encryption.xml')), '暗号の記録 (encryption.xml) ') : null;
    const ei = encryptionOf(enc);
    if (ei.drm) throw EpubBook.drmError();
    b.obfuscated = ei.obfuscated;
    if (ei.obfuscated.size) b.notes.push('難読化された書体 ' + ei.obfuscated.size + ' 個は使わずに表示します');
    // 目録の置き場: container.xml。無ければ書庫の中の最初の .opf
    let opfPath = '';
    if (b.has('META-INF/container.xml')) opfPath = rootfileOf(parseXml(decodeXmlBytes(await b.bytes('META-INF/container.xml')), '置き場の記録 (container.xml) '));
    if (!opfPath || !b.has(opfPath)) {
      const any = Array.from(b.entries.keys()).find(n => /\.opf$/i.test(n));
      if (!any) throw new FormatError('EPUB の目録 (OPF) が見つかりません。EPUB でないか、壊れています。');
      opfPath = any;
    }
    b.pkg = parseOpf(parseXml(decodeXmlBytes(await b.bytes(opfPath)), '目録 (OPF) '), b.entryName(opfPath));
    if (!b.pkg.spine.length) throw new FormatError('EPUB の読む順 (spine) に本文がありません。');
    // 目次: EPUB 3 の nav、無ければ NCX、どちらも無ければ読む順のファイル名
    try {
      if (b.pkg.navPath && b.has(b.pkg.navPath)) {
        b.toc = parseNav(EpubBook.readContent(decodeXmlBytes(await b.bytes(b.pkg.navPath))), b.entryName(b.pkg.navPath));
      }
      if (!b.toc.length && b.pkg.ncxPath && b.has(b.pkg.ncxPath)) b.toc = parseNcx(parseXml(decodeXmlBytes(await b.bytes(b.pkg.ncxPath)), '目次 (NCX) '), b.entryName(b.pkg.ncxPath));
    } catch (e) {
      if (e instanceof FormatError) b.notes.push('目次を読めませんでした');
      else throw e;
    }
    return b;
  }
  static drmError() {   // 著作権保護 (DRM) で開けないときの誤り
    return new UserError('この EPUB は著作権保護 (DRM) がかかっているため表示できません。購入したストア・図書館のアプリで開いてください。');
  }
  /** 本文の XHTML を解析する。XML として読めなければ HTML として読む (XHTML の決まりに外れた EPUB もある) */
  static parseContent(src: string): Document {
    const x = new DOMParser().parseFromString(src, 'application/xhtml+xml');
    if (!xmlParserError(x) && x.documentElement) return x;
    return new DOMParser().parseFromString(src, 'text/html');
  }
  /** 【追加 0.9031】値を読むだけの本文 (目次の nav・表紙を探す章)。まず部品で読み、読まない形は parseContent (XHTML か HTML) で読む */
  static readContent(src: string): XDocument {
    return kernelXmlTree(src) || EpubBook.parseContent(src);
  }
  entryOf(path: string): ZipEntry | undefined { return this.entries.get(path) || this.lower.get(path.toLowerCase()); }   // 書庫の中のファイル (大文字・小文字の違いは許す)
  /** 書庫の中の本当の名前 (大文字・小文字の違いを直したもの) */
  entryName(path: string): string { const e = this.entryOf(path); return e ? e.name : path; }
  has(path: string) { return !!this.entryOf(path); }   // 書庫の中にあるか
  /** 部品の種類 (目録の media-type。無ければ拡張子から) */
  typeOf(path: string): string {
    const it = this.pkg && (this.pkg.byPath.get(path) || this.pkg.byPath.get(this.entryName(path)));
    if (it?.type) return it.type;
    return typeByExt(path);
  }
  /** 部品を取り出す。max を超えるものは断る */
  async bytes(path: string, max = EPUB_PART_BYTES): Promise<Uint8Array> {
    const e = this.entryOf(path);
    if (!e) throw new FormatError('EPUB の中に「' + path + '」がありません。');
    return ZipReader.extractOfBlob(this.file, e, 0, max);
  }
  /**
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
  /**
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
        for (const x of elementsNamed(body, 'rt').concat(elementsNamed(body, 'rp'), elementsNamed(body, 'script'), elementsNamed(body, 'style'))) if (x.parentNode) x.parentNode.removeChild(x);
        for (const x of elementsNamed(body, 'p').concat(elementsNamed(body, 'br'), elementsNamed(body, 'div'), elementsNamed(body, 'li'))) x.appendChild(doc.createTextNode('\n'));
        raw = body.textContent || '';
      }
      const t = raw.replace(/[ \t\r\f]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
      if (t) { out.push({ index: i, text: t }); n += t.length; }
    }
    return out;
  }
  /** spine の何番目か (無ければ -1) */
  spineIndexOf(path: string): number {
    const n = this.entryName(path);
    return this.pkg.spine.findIndex(s => s.path === path || this.entryName(s.path) === n);
  }
}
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
/**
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
/** CSS の @import を取り出す (中身は呼んだ側が読んで前に足す)。CSSOM の replaceSync は @import を読まないので */
export function splitImports(css: string): { css: string; imports: string[] } {
  const imports: string[] = [];
  const out = String(css).replace(/@import\s+(?:url\(\s*)?(["']?)([^"')\s;]+)\1\s*\)?[^;]*;/gi, (_m, _q, u: string) => { imports.push(u); return ''; });
  return { css: out, imports };
}
/** セレクタの html・body・:root を、影の木の中の入れ物 (.epub-html・.epub-body) に向け直す */
export function scopeSelector(sel: string): string {
  return sel.replace(/(^|[\s>+~,(])(?:html|:root)(?=$|[\s>+~,.:#[)])/gi, '$1.epub-html')
    .replace(/(^|[\s>+~,(])body(?=$|[\s>+~,.:#[)])/gi, '$1.epub-body');
}
/** 固定レイアウトの本文の <meta name="viewport" content="width=..., height=..."> から大きさを読む */
export function viewportOf(doc: XDocument): { w: number; h: number } | null {
  const m = elementsNamed(doc, 'meta').find(e => (e.getAttribute('name') || '').toLowerCase() === 'viewport');
  if (!m) return null;
  const c = m.getAttribute('content') || '';
  const w = /width\s*=\s*([0-9.]+)/i.exec(c), h = /height\s*=\s*([0-9.]+)/i.exec(c);
  if (!w || !h) return null;
  const W = parseFloat(w[1]), H = parseFloat(h[1]);
  return W > 0 && H > 0 && W < EPUB_VIEWPORT_PX && H < EPUB_VIEWPORT_PX ? { w: W, h: H } : null;
}
