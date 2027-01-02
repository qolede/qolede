// =================================================================================================
// 【追加 0.1140】EPUB の表示 (EpubView)。読み取りは formats/ebook/epub-read。
//
// ・読む順 (spine) の 1 つ (ふつうは 1 章) ずつ出す。下端のページ送りの帯で章を送り、上の「目次」で飛ぶ。本文の中のリンクも書庫の中で飛ぶ。
//   PageDown・PageUp・↑↓ は本文を送り、章の終わりで PageDown を押すと次の章へ、初めで PageUp を押すと前の章の終わりへ移る。← → はファイル送りのまま。
// ・本文は影の木 (shadow DOM) の中に入れる。本の CSS は影の木の中だけに効き、アプリの画面には効かない。入れ物 (#epub-host) は
//   contain: strict で、本文の position: fixed なども入れ物の外に出ない。
// ・安全: 本文の XHTML は DOMParser で解析し (スクリプトは動かない)、inert な文書に移してから safeSanitizeEpub (DOMPurify) で消毒する。
//   画像・書体は書庫から取り出した blob: の URL にだけ替え、外 (http: など) を指すものは使わない。CSS は CSSOM に読ませ、整えた値で
//   url( を書庫の中の blob: に替え、替えられないもの・var( などは捨てる。CSP (外へは読みに行かない) はそのまま効く。eval は使わない。
// ・縦書き: 本の CSS の writing-mode (-epub- 付きも今の名前に直す) が縦なら、送りの箱も縦書きにして右から読み始める。ホイールの縦の回転は横へ送る。
// ・ルビ・縦中横・圏点はブラウザーの表示に任せる (ruby・text-combine-upright・text-emphasis)。
// ・図と数式 (0.12325): 本文の SVG は img の中の SVG の画像にして出す (スクリプトは動かない)。MathML はブラウザーの表示に任せる。
// ・固定レイアウト (rendition:layout pre-paginated) の本文は、viewport の大きさの紙として画面に合わせて縮める (0.1141)。
// =================================================================================================
import { failText, errorKind } from '../../../common/errors';
import { devLog, ignored } from '../../../common/ignore';
import { EPUB_CHAPTER_BYTES, EPUB_CHAPTER_PARTS, EPUB_CSS_IMPORT_DEPTH, EPUB_FILE_BYTES, EPUB_PART_BYTES, EPUB_VIEWPORT_PX } from '../../../common/limits';
import { pageEl, safeSanitizeEpub } from '../../base/prelude';
import { findAll, findExact } from '../../../common/delivery/fulltext';   // 【追加 0.1141】
import { fileOf } from '../../base/file-rec';
import type { FileRec } from '../../base/file-rec';
import { showUnsupported } from '../../shell/unsupported';
import { ReadLog } from '../../base/read-log';
import { EpubBook, attrNs, elementsNamed, renameEpubProps, resolvePath, scopeSelector, splitImports, viewportOf } from './epub-read';
import { isTextBook, openEbook } from './ebook-open';   // 【追加 0.12391】EPUB のほかの電子書籍も
import { isAozoraFile } from './aozora-read';   // 【追加 0.12391】
import { findDeliveryFile } from '../../base/delivery-file';   // 【追加 0.12391】
import { decodeXmlBytes } from '../../../common/text/encoding';   // 【変更 0.1563】0.1562 までは epub-read が同じものを decodeXml の名前で出し直していた
import { clipText } from '../../../common/text/clip';   // 【追加 0.1971】
import { bytesToBase64 } from '../../../common/wasm/base64';   // 【追加 0.12325】
import { mbText } from '../../../common/size-text';   // 【追加 0.1991】

const NS_OPS = 'http://www.idpf.org/2007/ops';
const NS_XML = 'http://www.w3.org/XML/1998/namespace';
const NS_XLINK = 'http://www.w3.org/1999/xlink';
const NS_SVG = 'http://www.w3.org/2000/svg';
const NS_MATHML = 'http://www.w3.org/1998/Math/MathML';

/* 【追加 0.12325】セレクタの svg を、図を替えた img にも効くようにする (大きさ・余白の指定のため) */
function svgToImgSelector(sel: string): string {
  return sel.replace(/(^|[\s>+~,(])svg(?=$|[\s>+~,.:#[)])/gi, '$1:is(svg,img.epub-svg)');
}
/* 固定レイアウトの SVG のページの大きさ (viewBox、無ければ width・height) */
function svgViewport(doc: Document): { w: number; h: number } | null {
  const svg = elementsNamed(doc, 'svg')[0];
  if (!svg) return null;
  const vb = (svg.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
  const w = vb.length === 4 ? vb[2] : parseFloat(svg.getAttribute('width') || ''), h = vb.length === 4 ? vb[3] : parseFloat(svg.getAttribute('height') || '');
  return w > 0 && h > 0 && w < EPUB_VIEWPORT_PX && h < EPUB_VIEWPORT_PX ? { w, h } : null;
}
/*
 * 【追加 0.12325】数式 (MathML) を、ブラウザーが描ける形に写す: 名前空間の接頭辞 (m:math) を外し、注記 (TeX の元の文字など) を除き、
 * Chrome が描かない mfenced (かっこ) を mrow と mo に直す。リンクは写さない
 */
function plainMath(m: Element, d: Document): Element {
  const make = (name: string, kids: Node[]) => { const e = d.createElementNS(NS_MATHML, name); e.append(...kids); return e; };
  const mo = (t: string) => { const e = make('mo', [d.createTextNode(t)]); return e; };
  const copy = (e: Element, depth: number): Element => {
    const kids: Node[] = [];
    for (const c of Array.from(e.childNodes)) {
      if (c.nodeType === 3 || c.nodeType === 4) kids.push(d.createTextNode(c.nodeValue || ''));
      else if (c.nodeType === 1 && depth < 200 && !/^annotation(-xml)?$/.test((c as Element).localName)) kids.push(copy(c as Element, depth + 1));
    }
    if (e.localName === 'mfenced') {
      const seps = Array.from((e.getAttribute('separators') ?? ',').replace(/\s/g, ''));
      const parts = kids.filter(k => k.nodeType === 1);
      const row = parts.flatMap((k, i) => i && seps.length ? [mo(seps[Math.min(i - 1, seps.length - 1)]), k] : [k]);
      return make('mrow', [mo(e.getAttribute('open') ?? '('), make('mrow', row), mo(e.getAttribute('close') ?? ')')]);
    }
    const o = e.namespaceURI === NS_MATHML ? make(e.localName, kids) : d.createElementNS(e.namespaceURI, e.localName);
    if (e.namespaceURI !== NS_MATHML) o.append(...kids);
    for (const a of Array.from(e.attributes)) if (!a.prefix && !/^(xmlns|href)$/i.test(a.name)) o.setAttribute(a.name, a.value);
    return o;
  };
  return copy(m, 0);
}

/* 属性の欄・状態の欄に出す本の概要 (File ごとに控える) */
interface EpubInfo {
  title: string; creators: string[]; language: string; publisher: string; date: string; version: string;
  format: string; pageUnit: boolean; chapters: number; toc: number; rtl: boolean; fixed: boolean; vertical: boolean; notes: string[];
}

// 影の木の中の土台の CSS。本の CSS より前に置く (本の CSS が上書きできる所と、できない所 (!important) を分ける)
const BASE_CSS = `
.epub-scroll { position: absolute !important; inset: 0 !important; overflow: auto !important; display: block !important;
  background: #fff; color: #000; overscroll-behavior: contain; outline: none; }
.epub-scroll.is-vertical { writing-mode: vertical-rl !important; }
.epub-html { display: block; line-height: 1.75;
  font-family: "Yu Mincho", "YuMincho", "Hiragino Mincho ProN", "Noto Serif JP", "MS PMincho", serif; }
.epub-body { display: block; box-sizing: border-box; padding: 2em 2.5em; margin: 0 auto; max-inline-size: 46em; overflow-wrap: anywhere; }
.is-vertical .epub-body { max-inline-size: none; block-size: auto; inline-size: 100%; margin: 0; padding: 2em 2.5em; }
.epub-body img, .epub-body svg { max-inline-size: 100%; max-block-size: var(--epub-img-max, 90vh); }
.epub-body :where(img.epub-svg) { object-fit: contain; }
.epub-body :where(img.epub-svg-wide) { inline-size: 100%; }
.epub-body a[data-epub-href], .epub-body a[data-epub-out] { cursor: pointer; }
.epub-fixed-stage { position: relative; margin: 0 auto; overflow: hidden; }
.epub-fixed-page { position: absolute; left: 0; top: 0; transform-origin: 0 0; overflow: hidden; background: #fff; }
.epub-fixed-page .epub-body { max-inline-size: none; padding: 0; margin: 0; inline-size: 100%; block-size: 100%; }
.epub-fixed-page img { max-inline-size: none; max-block-size: none; }
.epub-fixed-page .epub-comic-page img { display: block; inline-size: 100%; block-size: 100%; }
.epub-image-page { display: flex; align-items: center; justify-content: center; min-block-size: 100%; }
::highlight(epub-find) { background-color: #ffe066; color: #000; }
.epub-missing { display: inline-block; padding: 0.2em 0.5em; border: 1px dashed #999; color: #666; font-size: 0.85em; }
`;

type Res = { url: string | null; bytes: number };   // 本文から参照する画像など 1 つ (表示用の URL と大きさ)

const tocNames = new WeakMap<object, Map<string, string>>();   // 目次 → 部品の名前ごとの見出し

const EpubView_ = {
  // 下端の帯 (PageBar) と状態の欄 (StatusBar) は shell/start が入れる (ここから shell を読むと読み合いになるため。AudioView.lateInfo と同じ)
  barAttach: null as (() => void) | null,   // 章送りの帯を出す
  reopen: null as (() => void) | null,       // 【追加 0.12391】今のファイルを開き直す (青空文庫の「文字のまま」と「本」の切り替え)
  asText: false,         // 【追加 0.12391】青空文庫のテキストを文字のまま見るか (開いている間だけ覚える)
  yoko: false,           // 【追加 0.12391】青空文庫のテキストを横書きで見るか
  changed: null as (() => void) | null,     // 章が変わった・変わり始めた (帯と状態の欄を描き直す)
  gen: 0,
  book: null as EpubBook | null,
  file: null as Blob | null,
  index: 0,
  target: -1,            // 移っている途中の章 (無ければ -1)
  scale: 1,              // 文字の大きさ (拡大・縮小)
  vertical: false,
  fixedSize: null as { w: number; h: number } | null,
  urls: [] as string[],  // 今の章の blob: (次の章を出したら解放する)
  shadow: null as ShadowRoot | null,
  scroller: null as HTMLElement | null,
  baseSheet: null as CSSStyleSheet | null,
  infoCache: new WeakMap<Blob, EpubInfo>(),
  get el() { return pageEl('view-epub'); },   // EPUB の表示の欄
  get host() { return pageEl('epub-host'); },   // 本文を置く所
  get tocSel() { return pageEl<HTMLSelectElement>('epub-toc'); },   // 目次の選択欄

  /* 影の木と操作を 1 回だけ用意する */
  setup() {
    if (EpubView.shadow) return EpubView.shadow;
    const host = EpubView.host;
    const sh = host.attachShadow({ mode: 'open' });
    EpubView.shadow = sh;
    const base = new CSSStyleSheet();
    base.replaceSync(BASE_CSS);
    EpubView.baseSheet = base;
    sh.adoptedStyleSheets = [base];
    sh.addEventListener('click', (e) => EpubView.onClick(e as MouseEvent));
    sh.addEventListener('keydown', (e) => {   // リンクは Enter でも開く
      const ke = e as KeyboardEvent;
      if (ke.key === 'Enter' && ke.target instanceof Element && ke.target.localName === 'a') { e.stopPropagation(); EpubView.onClick(ke as unknown as MouseEvent); }
    });
    new ResizeObserver(() => EpubView.applyScale()).observe(host);
    EpubView.tocSel.addEventListener('change', () => {
      const v = EpubView.tocSel.value;
      const t = EpubView.book && EpubView.book.toc[parseInt(v, 10)];
      if (t) void EpubView.goPath(t.path, t.frag);
    });
    pageEl('epub-yoko').addEventListener('click', () => { void EpubView.toggleYoko(); });
    pageEl('epub-raw').addEventListener('click', () => EpubView.setAsText(true));
    return sh;
  },

  // EPUB を読み込んで最初の章を出す (前のものは片付ける)
  async load(fileData: FileRec, isLive: () => boolean) {
    const gen = ++EpubView.gen;
    EpubView.clear();
    const file = fileOf(fileData);
    EpubView.file = file;
    EpubView.book = null;
    EpubView.scale = 1;
    const el = EpubView.el;
    if (file.size > EPUB_FILE_BYTES) {
      showUnsupported('この電子書籍は大きすぎるため表示しません (' + mbText(EPUB_FILE_BYTES) + ' まで)。');
      return;
    }
    let book: EpubBook;
    try {
      book = await openEbook(file, fileData.name, { near: nearFile(fileData), vertical: !EpubView.yoko });
    } catch (e) {
      if (gen !== EpubView.gen || !isLive()) return;
      showUnsupported(failText('この電子書籍', e), errorKind(e) !== 'format' && errorKind(e) !== 'user');
      ReadLog.put(String((fileData.file && fileData.file.customPath) || fileData.name), fileData.name, fileData.id, 'epub', ['読み込めなかった: ' + ((e as Error).message || e)], true);
      return;
    }
    if (gen !== EpubView.gen || !isLive()) return;
    EpubView.book = book;
    EpubView.setup();
    el.style.display = 'flex';
    EpubView.fillToc(book);
    EpubView.syncTextButtons();
    const m = book.pkg.meta;
    EpubView.infoCache.set(file, {
      title: m.title, creators: m.creators, language: m.language, publisher: m.publisher, date: m.date, version: m.version,
      format: book.formatName, pageUnit: book.pageUnit, chapters: book.pkg.spine.length, toc: book.toc.length, rtl: book.pkg.rtl, fixed: book.pkg.fixed, vertical: false, notes: book.notes.slice()
    });
    if (book.pkg.spine.length > 1 && EpubView.barAttach) EpubView.barAttach();
    await EpubView.go(0);
    if (gen === EpubView.gen) { const inf = EpubView.infoCache.get(file); if (inf) inf.vertical = EpubView.vertical; }
    EpubView.notify();
  },

  /* 【追加 0.12391】青空文庫の書式のテキストなら、本の形で見せるものか (「文字のまま」を選んでいれば false) */
  async wantsText(fileData: FileRec): Promise<'book' | 'text' | null> {
    if (!isTextBook(fileData.name) || !fileData.file || !await isAozoraFile(fileOf(fileData))) return null;
    return EpubView.asText ? 'text' : 'book';
  },
  /* 今の本が、その文字のファイルのものか (種類は文字のままなので、画面の部品が見分けるのに使う) */
  showsText(file: Blob | null | undefined): boolean { return !!file && EpubView.file === file && !!EpubView.book?.plainText; },
  setAsText(v: boolean) { EpubView.asText = v; EpubView.reopen?.(); },   // 本と文字のままを替えて開き直す
  /* 縦書き・横書きを替える。今の章の、読んでいた割合の所へ戻す */
  async toggleYoko() {
    const b = EpubView.book;
    if (!b?.plainText) return;
    const p = EpubView.scroller ? EpubView.pos() : null;
    EpubView.yoko = !EpubView.yoko;
    b.setVertical(!EpubView.yoko);
    EpubView.syncTextButtons();
    await EpubView.go(EpubView.index);
    requestAnimationFrame(() => requestAnimationFrame(() => { if (p && p.max > 0 && EpubView.book === b && EpubView.scroller) EpubView.scrollBy(p.at / p.max * EpubView.pos().max); }));
  },
  syncTextButtons() {   // 青空文庫のテキストのときだけ、2 つのボタンを出す
    const on = !!EpubView.book?.plainText;
    const w = pageEl('epub-yoko');
    w.hidden = pageEl('epub-raw').hidden = !on;
    w.textContent = EpubView.yoko ? '縦書き' : '横書き';
  },

  /* 目次の選択肢を作る (入れ子は字下げ) */
  fillToc(book: EpubBook) {
    const sel = EpubView.tocSel;
    sel.replaceChildren();
    const head = document.createElement('option');
    head.value = '';
    head.textContent = book.toc.length ? '目次…' : '(目次なし)';
    sel.appendChild(head);
    book.toc.forEach((t, i) => {
      const o = document.createElement('option');
      o.value = String(i);
      o.textContent = '　'.repeat(Math.min(t.depth, 6)) + t.label;
      if (!t.path || book.spineIndexOf(t.path) < 0) o.disabled = true;
      sel.appendChild(o);
    });
    sel.disabled = !book.toc.length;
    const title = pageEl('epub-title');
    title.textContent = book.pkg.meta.title || '';
    title.title = [book.pkg.meta.title, book.pkg.meta.creators.join('、')].filter(Boolean).join(' / ');
  },

  /* 章の見出し (目次の中で、その章を指す最初の項目) */
  labelOf(i: number): string {
    const b = EpubView.book;
    if (!b) return String(i + 1);
    const sp = b.pkg.spine[i];
    if (!sp) return String(i + 1);
    // 【変更 0.14411】目次は本ごとに 1 度だけ引ける形にする (帯はめくるたびに全部の章の名前を作るので、章と目次の多い本が遅かった)
    let byEntry = tocNames.get(b.toc);
    if (!byEntry) {
      tocNames.set(b.toc, byEntry = new Map());
      for (const x of b.toc) if (x.path) { const e = b.entryName(x.path); if (!byEntry.has(e)) byEntry.set(e, x.label); }
    }
    const t = byEntry.get(b.entryName(sp.path));
    const name = t !== undefined ? t : sp.path.replace(/^.*\//, '');
    return (i + 1) + '. ' + (name.length > 40 ? clipText(name, 39) : name);
  },

  async goPath(path: string, frag: string) {   // 本の中の path の章へ移る (frag は章の中の場所)
    const b = EpubView.book;
    if (!b) return;
    const i = b.spineIndexOf(path);
    if (i < 0) return;
    if (i === EpubView.index && EpubView.target < 0) { EpubView.scrollToFrag(frag); return; }
    await EpubView.go(i, frag);
  },

  /* i 番目の章を出す。frag があればそこへ、atEnd なら終わりへ送る */
  async go(i: number, frag = '', atEnd = false) {
    const b = EpubView.book;
    if (!b) return;
    i = Math.max(0, Math.min(b.pkg.spine.length - 1, i));
    const gen = EpubView.gen;
    const req = ++EpubView.req;
    EpubView.target = i;
    EpubView.notify();
    let built: { node: HTMLElement; sheets: CSSStyleSheet[]; urls: string[]; vertical: boolean; fixed: { w: number; h: number } | null };
    try {
      built = await EpubView.build(b, i);
    } catch (e) {
      if (gen !== EpubView.gen || req !== EpubView.req) return;
      EpubView.target = -1;
      const box = document.createElement('div');
      box.className = 'epub-body';
      box.textContent = failText('この章 (' + b.pkg.spine[i].path + ')', e);
      built = { node: box, sheets: [], urls: [], vertical: false, fixed: null };
    }
    if (gen !== EpubView.gen || req !== EpubView.req) { built.urls.forEach(u => URL.revokeObjectURL(u)); return; }
    EpubView.mount(built);
    EpubView.index = i;
    EpubView.target = -1;
    EpubView.syncToc();
    EpubView.notify();
    // 画像が入って大きさが決まってから送る
    requestAnimationFrame(() => {
      if (gen !== EpubView.gen || req !== EpubView.req) return;
      if (frag) EpubView.scrollToFrag(frag);
      else if (atEnd) EpubView.scrollEdge(true);
      else EpubView.scrollEdge(false);
    });
  },
  req: 0,
  notify() { if (EpubView.changed) { try { EpubView.changed(); } catch (e) { devLog('EpubView.changed', e); } } },   // 表示が変わったことを知らせる

  /* 章を組み立てる (まだ画面には入れない) */
  async build(b: EpubBook, i: number) {
    const sp = b.pkg.spine[i];
    const path = b.entryName(sp.path);
    const urls: string[] = [];
    const cache = new Map<string, Promise<Res>>();
    let total = 0, parts = 0;
    // 書庫の中の部品を blob: にする (同じ章の中では 1 回だけ)。書体の難読化されたもの・大きすぎるもの・数の多すぎるものは使わない
    const res = (p: string): Promise<Res> => {
      const key = b.entryName(p);
      let pr = cache.get(key);
      if (pr) return pr;
      pr = (async (): Promise<Res> => {
        if (!b.has(key) || b.obfuscated.has(key) || ++parts > EPUB_CHAPTER_PARTS) return { url: null, bytes: 0 };
        const u8 = await b.bytes(key, EPUB_PART_BYTES);
        total += u8.length;
        if (total > EPUB_CHAPTER_BYTES) return { url: null, bytes: 0 };
        const url = URL.createObjectURL(new Blob([u8 as BlobPart], { type: b.typeOf(key) }));
        urls.push(url);
        return { url, bytes: u8.length };
      })().catch((e) => { ignored('部品を取り出せないときは、その画像・書体を出さない', e); return { url: null, bytes: 0 }; });
      cache.set(key, pr);
      return pr;
    };
    const inert = document.implementation.createHTMLDocument('');
    const root = inert.createElement('div');
    root.className = 'epub-html';
    const body = inert.createElement('div');
    body.className = 'epub-body';
    root.appendChild(body);
    const sheets: CSSStyleSheet[] = [];
    let fixed: { w: number; h: number } | null = null;
    // 画像そのもの・SVG が読む順に並んでいるとき (表紙など)
    if (/^image\//.test(sp.type) && sp.type !== 'image/svg+xml') {
      const r = await res(path);
      body.classList.add('epub-image-page');
      if (r.url) {
        const im = inert.createElement('img');
        im.setAttribute('src', r.url); im.setAttribute('alt', ''); body.appendChild(im);
        // 【追加 0.12391】ページの画像 (漫画の書庫など) は、その画像の大きさの紙として窓に合わせ、拡大・縮小もできるようにする
        if (sp.fixed) {
          const probe = new Image();
          probe.src = r.url;
          try { await probe.decode(); fixed = { w: probe.naturalWidth || 1, h: probe.naturalHeight || 1 }; body.classList.replace('epub-image-page', 'epub-comic-page'); }
          catch (e) { ignored('読めない画像は、出せない印にする', e); EpubView.markMissing(im); }
        }
      }
      return { node: root, sheets, urls, vertical: false, fixed };
    }
    const src = decodeXmlBytes(await b.bytes(path, EPUB_PART_BYTES));
    total += src.length;
    // 【変更 0.3391】HTML のページ (formats/text/html-page の HtmlBook) は、自分の読み方 (parse) と下ごしらえ (prepareBody) を持つ
    const ext = b as EpubBook & { parse?(s: string): Document; prepareBody?(e: Element): void };
    const doc = sp.type === 'image/svg+xml' ? EpubView.svgPage(src) : ext.parse ? ext.parse(src) : EpubBook.parseContent(src);
    if (sp.fixed) fixed = viewportOf(doc) || (sp.type === 'image/svg+xml' ? svgViewport(doc) : null);
    // CSS: <link rel="stylesheet"> と <style> を書かれた順に
    const cssList: { text: string; base: string }[] = [];
    const head = elementsNamed(doc, 'head')[0];
    const cssNodes = head ? Array.from(head.getElementsByTagName('*')).filter(e => /^(link|style)$/i.test(e.localName)) : [];
    for (const n of cssNodes) {
      if (/^style$/i.test(n.localName)) {
        // 【変更 0.12325】style の中の @import も読む (0.12324 までは捨てていた)
        const si = splitImports(n.textContent || '');
        for (const u of si.imports) { const r = resolvePath(path, u); if (r) await EpubView.collectCss(b, r.path, cssList, 1); }
        cssList.push({ text: si.css, base: path });
        continue;
      }
      if (!/(^|\s)stylesheet(\s|$)/i.test(n.getAttribute('rel') || '') || /(^|\s)alternate(\s|$)/i.test(n.getAttribute('rel') || '')) continue;
      const r = resolvePath(path, n.getAttribute('href') || '');
      if (r) await EpubView.collectCss(b, r.path, cssList, 0);
    }
    for (const c of cssList) {
      if (++parts > EPUB_CHAPTER_PARTS) break;
      const sh = await EpubView.makeSheet(c.text, c.base, res);
      if (sh) sheets.push(sh);
    }
    // html・body の class・lang・dir・style を入れ物に写す
    const htmlEl = doc.documentElement;
    const bodyEl = elementsNamed(doc, 'body')[0] || null;
    const copyAttrs = (from: Element | null, to: HTMLElement) => {   // 元の要素の class などを、表示する要素に写す
      if (!from) return;
      const cls = from.getAttribute('class');
      if (cls) to.className += ' ' + cls.replace(/[^\w\s-]/g, ' ');
      const lang = from.getAttribute('lang') || from.getAttributeNS(NS_XML, 'lang') || from.getAttribute('xml:lang');
      if (lang) to.setAttribute('lang', lang);
      const dir = from.getAttribute('dir');
      if (dir && /^(ltr|rtl|auto)$/i.test(dir)) to.setAttribute('dir', dir.toLowerCase());
      const st = from.getAttribute('style');
      if (st) to.setAttribute('data-epub-style', renameEpubProps(st));
    };
    if (bodyEl && ext.prepareBody) ext.prepareBody(bodyEl);
    if (htmlEl) copyAttrs(htmlEl, root);
    copyAttrs(bodyEl, body);
    // 本文を inert な文書に移す (この間に画像は読まれず、スクリプトも動かない)
    const from: Element | null = bodyEl || (sp.type === 'image/svg+xml' ? doc.documentElement : null);
    const svgs: string[] = [];   // 【追加 0.12325】本文の SVG の図 (画像にした blob: の URL)
    if (from) {
      await EpubView.svgFigures(from, path, b, cssList.map(c => c.text).join('\n'), !!fixed, svgs, n => (total += n) <= EPUB_CHAPTER_BYTES);
      urls.push(...svgs);
      EpubView.prepare(from);
      for (const c of Array.from(from.childNodes)) body.appendChild(inert.importNode(c, true));
    }
    safeSanitizeEpub(body);
    // 入れ物の style (html・body の style 属性) は、消毒の後に整えて入れる (url( などは捨てる)
    for (const w of [root, body]) {
      const st = w.getAttribute('data-epub-style');
      w.removeAttribute('data-epub-style');
      if (st) { const ok = EpubView.cleanInlineStyle(st); if (ok) w.setAttribute('style', ok); }
    }
    // 画像の src を書庫の blob: に、リンクを書庫の中の行き先・外の行き先に分ける
    const jobs: Promise<void>[] = [];
    for (const im of Array.from(body.querySelectorAll('img'))) {
      const raw = im.getAttribute('src') || '';
      im.removeAttribute('src');
      im.removeAttribute('srcset');
      const fig = svgs[Number(im.getAttribute('data-epub-svg') ?? NaN)];
      im.removeAttribute('data-epub-svg');
      if (fig) { im.setAttribute('src', fig); continue; }
      const r = resolvePath(path, raw);
      if (!r) { EpubView.markMissing(im); continue; }
      jobs.push(res(r.path).then(x => { if (x.url) im.setAttribute('src', x.url); else EpubView.markMissing(im); }));
    }
    for (const a of Array.from(body.querySelectorAll('a[href]'))) {
      const href = (a.getAttribute('href') || '').trim();
      a.removeAttribute('href');
      if (/^(https?:|mailto:)/i.test(href)) { a.setAttribute('data-epub-out', href); a.setAttribute('title', href); }
      else {
        const r = resolvePath(path, href);
        if (r) a.setAttribute('data-epub-href', r.path + '#' + r.frag);
      }
      a.setAttribute('role', 'link');
      a.setAttribute('tabindex', '0');
    }
    await Promise.all(jobs);
    return { node: root, sheets, urls, vertical: false, fixed };
  },

  /*
   * 【追加 0.12325】本文の中の SVG の図を、SVG の画像 (blob:) を指す img に替える。0.12324 までは消毒で中身ごと消えていた。
   * SVG の要素は本文の木に入れない。img の中の SVG では、ブラウザーがスクリプトも外の読み込みも行わない。
   * そのため図が使う本の画像は data: にして中に入れ、章の CSS も中に写す。画像 1 枚を包んだだけの SVG (表紙など) は prepare が img に直す
   */
  async svgFigures(from: Element, path: string, b: EpubBook, css: string, fixed: boolean, out: string[], room: (n: number) => boolean) {
    const DRAWN = /^(path|rect|circle|ellipse|line|polyline|polygon|text|use|foreignObject)$/;
    for (const svg of elementsNamed(from, 'svg')) {
      if (!from.contains(svg) || svg.parentElement?.closest('svg')) continue;   // SVG の中の SVG は外側と一緒に
      const inner = Array.from(svg.getElementsByTagName('*'));
      const images = inner.filter(e => e.localName === 'image');
      if (images.length === 1 && !inner.some(e => DRAWN.test(e.localName))) continue;
      if (out.length >= EPUB_CHAPTER_PARTS || svg.namespaceURI !== NS_SVG) continue;
      const c = svg.cloneNode(true) as Element;
      for (const e of Array.from(c.querySelectorAll('script'))) e.remove();
      for (const im of elementsNamed(c, 'image')) {
        const href = im.getAttributeNS(NS_XLINK, 'href') || im.getAttribute('href') || '';
        im.removeAttributeNS(NS_XLINK, 'href');
        im.removeAttribute('href');
        const r = resolvePath(path, href);
        if (/^data:image\//i.test(href)) im.setAttribute('href', href);
        else if (r && b.has(b.entryName(r.path)) && !b.obfuscated.has(b.entryName(r.path))) {
          try {
            const key = b.entryName(r.path), u8 = await b.bytes(key, EPUB_PART_BYTES);
            if (room(u8.length)) im.setAttribute('href', 'data:' + b.typeOf(key) + ';base64,' + bytesToBase64(u8));
          } catch (e) { ignored('取り出せない画像は図に入れない', e); }
        }
      }
      if (css) {
        const st = c.ownerDocument.createElementNS(NS_SVG, 'style');
        st.textContent = css;
        c.insertBefore(st, c.firstChild);
      }
      // 大きさ: 数・px・% は img に写し、SVG の側には縦横の比 (viewBox) を書いておく
      const img = from.ownerDocument.createElementNS('http://www.w3.org/1999/xhtml', 'img');
      const size = (k: 'width' | 'height') => /^\s*([\d.]+)\s*(px|%)?\s*$/.exec(svg.getAttribute(k) || '');
      const w = size('width'), h = size('height');
      const vb = (svg.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
      if (vb.length === 4 && vb[2] > 0 && vb[3] > 0) {
        if (!w || w[2] === '%') c.setAttribute('width', String(vb[2]));
        if (!h || h[2] === '%') c.setAttribute('height', String(vb[3]));
      }
      if (w) img.setAttribute('width', w[1] + (w[2] === '%' ? '%' : ''));
      if (h && (h[2] !== '%' || fixed)) img.setAttribute('height', h[1] + (h[2] === '%' ? '%' : ''));
      img.setAttribute('class', 'epub-svg' + (w || svg.getAttribute('width') ? '' : ' epub-svg-wide') + ' ' + (svg.getAttribute('class') || ''));
      for (const k of ['id', 'style']) { const v = svg.getAttribute(k); if (v) img.setAttribute(k, v); }
      const title = Array.from(svg.children).find(e => e.localName === 'title');
      img.setAttribute('alt', svg.getAttribute('aria-label') || title?.textContent?.trim() || '');
      const text = new XMLSerializer().serializeToString(c);
      if (!room(text.length)) break;
      img.setAttribute('data-epub-svg', String(out.length));
      out.push(URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' })));
      svg.parentNode?.replaceChild(img, svg);
    }
  },

  /* 本文の下ごしらえ (消毒の前): SVG の表紙の image を img に、epub:type を data-epub-type に、xml:lang を lang に */
  prepare(from: Element) {
    const d = from.ownerDocument;
    for (const svg of elementsNamed(from, 'svg')) {
      const im = elementsNamed(svg, 'image')[0];
      if (!im) continue;
      const href = im.getAttributeNS(NS_XLINK, 'href') || im.getAttribute('href') || im.getAttribute('xlink:href') || '';
      const img = d.createElementNS('http://www.w3.org/1999/xhtml', 'img');
      img.setAttribute('src', href);
      img.setAttribute('alt', svg.getAttribute('aria-label') || '');
      img.setAttribute('class', 'epub-svg-image');
      if (svg.parentNode) svg.parentNode.replaceChild(img, svg);
    }
    for (const m of elementsNamed(from, 'math')) if (m.namespaceURI === NS_MATHML) m.replaceWith(plainMath(m, d));   // 【追加 0.12325】
    const all = [from].concat(Array.from(from.getElementsByTagName('*')));
    for (const e of all) {
      const t = attrNs(e, NS_OPS, 'type');
      if (t) e.setAttribute('data-epub-type', t);
      const lang = e.getAttributeNS(NS_XML, 'lang');
      if (lang && !e.getAttribute('lang')) e.setAttribute('lang', lang);
      const st = e.getAttribute('style');
      if (st) e.setAttribute('style', renameEpubProps(st));
    }
  },
  /* SVG が読む順に入っているとき: SVG を本文に 1 つだけ持つページにする (図は svgFigures か prepare が img に直す) */
  svgPage(src: string): Document {
    const x = new DOMParser().parseFromString(src, 'image/svg+xml');
    const out = document.implementation.createHTMLDocument('');
    if (x.documentElement.localName !== 'svg') return out;
    for (const n of Array.from(x.childNodes)) {   // <?xml-stylesheet href="..."?> は link に
      const m = n.nodeType === 7 && n.nodeName === 'xml-stylesheet' ? /(?:^|\s)href\s*=\s*["']([^"']+)["']/.exec(n.nodeValue || '') : null;
      if (!m) continue;
      const l = out.createElement('link');
      l.setAttribute('rel', 'stylesheet');
      l.setAttribute('href', m[1]);
      out.head.appendChild(l);
    }
    for (const st of elementsNamed(x, 'style')) {   // SVG の中の style も、@import の先を読めるように章の CSS と同じ所へ
      const h = out.createElement('style');
      h.textContent = st.textContent;
      out.head.appendChild(h);
    }
    out.body.appendChild(out.importNode(x.documentElement, true));
    return out;
  },
  markMissing(im: Element) {   // 出せない画像の代わりに、説明の字を置く
    const alt = im.getAttribute('alt') || '';
    const s = im.ownerDocument.createElement('span');
    s.className = 'epub-missing';
    s.textContent = alt ? '[画像: ' + alt + ']' : '[画像を出せません]';
    if (im.parentNode) im.parentNode.replaceChild(s, im);
  },
  /* style 属性の値を整える (url( などがあれば null) */
  cleanInlineStyle(v: string): string | null {
    const probe = document.createElement('span');
    probe.style.cssText = v;
    const t = probe.style.cssText;
    if (/url\(|image-set\(|image\(|var\(|expression|@import|\\/i.test(t)) return null;
    return t;
  },

  /* CSS を @import の先から順に集める (それぞれの起点のパスを持つ) */
  async collectCss(b: EpubBook, path: string, out: { text: string; base: string }[], depth: number, above = new Set<string>()) {
    if (depth > EPUB_CSS_IMPORT_DEPTH || !b.has(path) || out.some(c => c.base === path && depth > 0)) return;
    const name = b.entryName(path);
    if (above.has(name)) return;   // 【追加】自分 (や先祖) を @import する輪は読まない (何度も書くと呼び出しが深さの乗になった)
    let text: string;
    try { text = decodeXmlBytes(await b.bytes(path, EPUB_PART_BYTES)).replace(/^\s*@charset\s+"[^"]*"\s*;/i, ''); }
    catch (e) { ignored('読めない CSS は使わない', e); return; }
    const sp = splitImports(text);
    above.add(name);
    for (const u of sp.imports) { const r = resolvePath(path, u); if (r) await EpubView.collectCss(b, r.path, out, depth + 1, above); }
    above.delete(name);
    out.push({ text: sp.css, base: name });
  },
  /* CSS の文字から、影の木に入れる CSSStyleSheet を作る。url( は書庫の blob: に替え、替えられない宣言は捨てる */
  async makeSheet(css: string, base: string, res: (p: string) => Promise<Res>): Promise<CSSStyleSheet | null> {
    const sheet = new CSSStyleSheet();
    try { sheet.replaceSync(renameEpubProps(css)); } catch (e) { ignored('読めない CSS は使わない', e); return null; }
    await EpubView.cleanRules(sheet.cssRules, base, res, (i: number) => sheet.deleteRule(i));
    return sheet;
  },
  async cleanRules(rules: CSSRuleList, base: string, res: (p: string) => Promise<Res>, del: (i: number) => void) {   // @import と知らない規則を捨て、残りの規則の効く範囲と値を直す
    for (let i = rules.length - 1; i >= 0; i--) {
      const r = rules[i] as any;
      try {
        if (typeof CSSImportRule !== 'undefined' && r instanceof CSSImportRule) { del(i); continue; }
        if (r instanceof CSSStyleRule) {
          const s = svgToImgSelector(scopeSelector(r.selectorText));
          if (s !== r.selectorText) r.selectorText = s;
        }
        if (r.style) await EpubView.cleanStyle(r.style, base, res);
        if (r.cssRules && typeof r.deleteRule === 'function') await EpubView.cleanRules(r.cssRules, base, res, (j: number) => r.deleteRule(j));
        else if (r.cssRules && typeof r.deleteRule !== 'function') del(i);   // 中身を消せない入れ子 (知らない規則) は丸ごと捨てる
      } catch (e) { ignored('直せない規則は捨てる', e); try { del(i); } catch (e2) { ignored('捨てられない規則は残る (検査は済み)', e2); } }
    }
  },
  // 章の CSS の値のうち、外を読むもの (var・image-set・expression など) を消し、url() は書庫の中の画像に替える
  async cleanStyle(st: CSSStyleDeclaration, base: string, res: (p: string) => Promise<Res>) {
    const names: string[] = [];
    for (let i = 0; i < st.length; i++) names.push(st.item(i));
    for (const n of names) {
      const v = st.getPropertyValue(n);
      if (n.startsWith('--') || /var\(|image-set\(|(^|[^-\w])image\(|expression/i.test(v)) { st.removeProperty(n); continue; }
      if (!/url\(/i.test(v)) continue;
      const nv = await EpubView.rewriteUrls(v, base, res);
      if (nv === null) st.removeProperty(n);
      else st.setProperty(n, nv, st.getPropertyPriority(n));
    }
    // 略記 (background など) が var( を含むと、個別の性質の値は空で、略記の形でだけ残る。略記の名前を拾って捨てる
    const BAD = /var\(|url\(\s*(?!["']?blob:)|image-set\(|expression/i;
    let left = st.cssText;
    for (let k = 0; k < 64 && BAD.test(left); k++) {
      const m = /(?:^|;)\s*([a-z-]+)\s*:[^;]*?(?:var\(|url\(\s*(?!["']?blob:)|image-set\(|expression)/i.exec(left);
      if (!m) break;
      const before = st.cssText;
      st.removeProperty(m[1]);
      left = st.cssText;
      if (left === before) break;
    }
    // ここまでで消せない url( が残るなら、規則の宣言を全部捨てる (blob: に替えたものは残してよい)
    if (/url\(\s*(?!["']?blob:)/i.test(st.cssText) || /var\(|image-set\(|expression/i.test(st.cssText)) st.cssText = '';
  },
  /* 値の中の url(...) を書庫の blob: に替える。替えられないものがあれば null */
  async rewriteUrls(v: string, base: string, res: (p: string) => Promise<Res>): Promise<string | null> {
    const re = /url\(\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|([^)\s]*))\s*\)/gi;
    const found = Array.from(v.matchAll(re), m => ({ m: m[0], u: cssUnescape(m[1] ?? m[2] ?? m[3] ?? '') }));
    if (!found.length) return null;
    let out = v;
    for (const f of found) {
      let url: string | null = null;
      if (/^data:(image|font)\//i.test(f.u)) url = f.u;
      else {
        const r = resolvePath(base, f.u);
        if (r) url = (await res(r.path)).url;
      }
      if (!url) return null;
      out = out.split(f.m).join('url("' + url.replace(/["\\\n\r]/g, '') + '")');
    }
    return out;
  },

  /* 組み立てた章を画面に入れる */
  mount(built: { node: HTMLElement; sheets: CSSStyleSheet[]; urls: string[]; fixed: { w: number; h: number } | null }) {
    const sh = EpubView.setup();
    const old = EpubView.urls;
    EpubView.urls = built.urls;
    const scroller = document.createElement('div');
    scroller.className = 'epub-scroll';
    scroller.tabIndex = 0;
    scroller.setAttribute('aria-label', '本文');
    const node = document.adoptNode(built.node);
    sh.adoptedStyleSheets = [EpubView.baseSheet as CSSStyleSheet].concat(built.sheets);
    EpubView.fixedSize = built.fixed;
    if (built.fixed) {
      const stage = document.createElement('div');
      stage.className = 'epub-fixed-stage';
      const page = document.createElement('div');
      page.className = 'epub-fixed-page';
      page.style.width = built.fixed.w + 'px';
      page.style.height = built.fixed.h + 'px';
      page.appendChild(node);
      stage.appendChild(page);
      scroller.appendChild(stage);
    } else scroller.appendChild(node);
    sh.replaceChildren(scroller);
    EpubView.scroller = scroller;
    scroller.addEventListener('wheel', (e) => EpubView.onWheel(e), { passive: false });
    // 縦書きか: 本の CSS が決めた writing-mode を見る
    const body = node.querySelector('.epub-body') || node;
    const wm = getComputedStyle(body as Element).writingMode || '';
    EpubView.vertical = !built.fixed && /^vertical|^sideways/.test(wm) && !/lr$/.test(wm);
    scroller.classList.toggle('is-vertical', EpubView.vertical);
    EpubView.applyScale();
    for (const u of old) URL.revokeObjectURL(u);
  },
  /* 文字の大きさ・画像の大きさの上限・固定レイアウトの縮みを今の窓に合わせる */
  applyScale() {
    const sc = EpubView.scroller;
    if (!sc) return;
    const h = EpubView.host.clientHeight || 600, w = EpubView.host.clientWidth || 800;
    const fx = EpubView.fixedSize;
    if (fx) {
      const page = sc.querySelector<HTMLElement>('.epub-fixed-page'), stage = sc.querySelector<HTMLElement>('.epub-fixed-stage');
      const k = Math.min((w - 16) / fx.w, (h - 16) / fx.h) * EpubView.scale;
      if (page && stage) {
        page.style.transform = 'scale(' + k + ')';
        stage.style.width = Math.round(fx.w * k) + 'px';
        stage.style.height = Math.round(fx.h * k) + 'px';
        stage.style.marginTop = Math.max(8, Math.round((h - fx.h * k) / 2)) + 'px';
      }
      return;
    }
    sc.style.fontSize = Math.round(EpubView.scale * 100) + '%';
    sc.style.setProperty('--epub-img-max', Math.max(120, (EpubView.vertical ? w : h) - 64) + 'px');
  },
  zoomBy(f: number) { EpubView.scale = Math.max(0.5, Math.min(4, EpubView.scale * f)); EpubView.applyScale(); },   // 文字の大きさを f 倍にする (0.5〜4 倍)
  fit() { EpubView.scale = 1; EpubView.applyScale(); },   // 文字を元の大きさにする
  actual() { EpubView.fit(); },   // 文字を元の大きさにする (100% の操作)

  syncToc() {   // 目次の選択を今の章に合わせる
    const b = EpubView.book;
    if (!b) return;
    const n = b.entryName(b.pkg.spine[EpubView.index].path);
    const k = b.toc.findIndex(t => t.path && b.entryName(t.path) === n);
    EpubView.tocSel.value = k >= 0 ? String(k) : '';
  },
  /*
   * 【追加 0.1141】本文で探す (delivery/fulltext-search) から: 今の章で query の n 番目 (0 始まり) を見つけて送り、色を付ける。
   * 文字の 1 つの塊 (テキストノード) の中だけで探す。見つかれば true
   */
  reveal(query: string, n: number, exact = false): boolean {
    const sh = EpubView.shadow;
    if (!sh || !EpubView.scroller) return false;
    const w = document.createTreeWalker(EpubView.scroller, NodeFilter.SHOW_TEXT, {
      acceptNode: (t) => (t.parentElement?.closest('rt, rp') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT)
    });
    let k = 0, hit: Range | null = null, first: Range | null = null;
    for (let t = w.nextNode() as Text | null; t && !hit; t = w.nextNode() as Text | null) {
      for (const [start, len] of (exact ? findExact : findAll)(t.data, query, 200)) {
        const r = document.createRange();
        r.setStart(t, start); r.setEnd(t, start + len);
        if (!first) first = r;
        if (k++ === n) { hit = r; break; }
      }
    }
    const r = hit || first;
    if (!r) return false;
    const el = r.startContainer.parentElement;
    if (el) el.scrollIntoView({ block: 'center', inline: 'center' });
    // 見つけた所を CSS の Custom Highlight で色付けする (使えないブラウザでは、その所まで送るだけ)
    const H = (window as unknown as { Highlight?: new (...r: Range[]) => unknown }).Highlight;
    const reg = (CSS as unknown as { highlights?: Map<string, unknown> }).highlights;
    if (H && reg) reg.set('epub-find', new H(r));
    return true;
  },
  scrollToFrag(frag: string) {   // 章の中の場所 frag へ動かす
    const sh = EpubView.shadow;
    if (!sh || !frag) return;
    const t = sh.getElementById(frag) || sh.querySelector('[name="' + CSS.escape(frag) + '"]');
    if (t) (t as HTMLElement).scrollIntoView({ block: 'start', inline: 'start' });
  },
  /* 送りの箱の端へ (end: 終わりへ)。縦書きでは右が初め */
  scrollEdge(end: boolean) {
    const sc = EpubView.scroller;
    if (!sc) return;
    if (EpubView.vertical) sc.scrollLeft = end ? -(sc.scrollWidth - sc.clientWidth) : 0;
    else sc.scrollTop = end ? sc.scrollHeight : 0;
  },
  /* 読む向きの、今の位置 (0..max) と最大 */
  pos(): { at: number; max: number; page: number } {
    const sc = EpubView.scroller as HTMLElement;
    if (EpubView.vertical) return { at: Math.abs(sc.scrollLeft), max: sc.scrollWidth - sc.clientWidth, page: sc.clientWidth };
    return { at: sc.scrollTop, max: sc.scrollHeight - sc.clientHeight, page: sc.clientHeight };
  },
  /* 読む向きに d (画素。正が先) だけ送る */
  scrollBy(d: number) {
    const sc = EpubView.scroller;
    if (!sc) return;
    if (EpubView.vertical) sc.scrollLeft -= d;
    else sc.scrollTop += d;
  },
  onWheel(e: WheelEvent) {   // 縦書きのとき、ホイールで横へ動かす
    if (!EpubView.vertical || e.ctrlKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
    e.preventDefault();
    EpubView.scrollBy(e.deltaY * (e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? EpubView.pos().page : 1));
  },
  /* キー (start.ts から)。受けたら true */
  key(e: KeyboardEvent): boolean {
    if (!EpubView.book || !EpubView.scroller || EpubView.el.style.display === 'none') return false;
    if (e.ctrlKey || e.metaKey || e.altKey) return false;
    const t = e.target as HTMLElement;
    if (t?.closest && t.closest('select, input, textarea, #sidebar, #settings-pop, #print-pop, #attr-host, [role="menu"], [role="dialog"], [role="listbox"]')) return false;
    const p = EpubView.pos();
    const page = Math.max(40, Math.round(p.page * 0.9));
    const n = EpubView.book.pkg.spine.length;
    switch (e.key) {
      case 'PageDown':
        if (p.at >= p.max - 2) { if (EpubView.index < n - 1) void EpubView.go(EpubView.index + 1); }
        else EpubView.scrollBy(page);
        return true;
      case 'PageUp':
        if (p.at <= 2) { if (EpubView.index > 0) void EpubView.go(EpubView.index - 1, '', true); }
        else EpubView.scrollBy(-page);
        return true;
      case 'ArrowDown': EpubView.scrollBy(48); return true;
      case 'ArrowUp': EpubView.scrollBy(-48); return true;
      case 'End': EpubView.scrollEdge(true); return true;
      default: return false;
    }
  },
  onClick(e: MouseEvent) {   // 本の中のリンクを開く
    const a = (e.composedPath() as Element[]).find(x => x && x.nodeType === 1 && (x as Element).localName === 'a') as HTMLElement | undefined;
    if (!a) return;
    const inner = a.getAttribute('data-epub-href'), out = a.getAttribute('data-epub-out');
    if (!inner && !out) return;
    e.preventDefault();
    if (out) { window.open(out, '_blank', 'noopener,noreferrer'); return; }
    const h = (inner as string).indexOf('#');
    void EpubView.goPath((inner as string).slice(0, h), (inner as string).slice(h + 1));
  },

  clear() {   // 今の章と画像の URL を片付ける
    const reg = (CSS as unknown as { highlights?: Map<string, unknown> }).highlights;
    if (reg) reg.delete('epub-find');
    for (const u of EpubView.urls) URL.revokeObjectURL(u);
    EpubView.urls = [];
    if (EpubView.shadow) { EpubView.shadow.replaceChildren(); EpubView.shadow.adoptedStyleSheets = EpubView.baseSheet ? [EpubView.baseSheet] : []; }
    EpubView.scroller = null;
    EpubView.index = 0;
    EpubView.target = -1;
    EpubView.vertical = false;
    EpubView.fixedSize = null;
  },
  dispose() {   // EPUB の表示を片付ける
    EpubView.gen++;
    EpubView.req++;
    EpubView.clear();
    EpubView.book = null;
    EpubView.file = null;
    const sel = document.getElementById('epub-toc');
    if (sel) sel.replaceChildren();
  },
  statusText(file: Blob | null): string {   // 下の状態表示の字 (今の章 / 章の数)
    const b = EpubView.book;
    if (!b || file !== EpubView.file) return '';
    const n = b.pkg.spine.length;
    return '<span class="sb-sep">│</span><span class="sb-k">' + EpubSpineSource.kind() + '</span> ' + (EpubView.index + 1) + ' / ' + n +
      (EpubView.vertical ? '<span class="sb-sep">│</span>縦書き' : '') + (b.pkg.fixed && !b.pageUnit ? '<span class="sb-sep">│</span>固定レイアウト' : '') + (b.pageUnit && b.pkg.rtl ? '<span class="sb-sep">│</span>右開き' : '');
  }
};
/* 【追加 0.12391】成果品の中で、そのファイルと同じフォルダーにあるファイルを名前で引く (青空文庫の挿絵) */
function nearFile(fileData: FileRec): (name: string) => Blob | null {
  const id = String(fileData.id), dir = id.slice(0, id.lastIndexOf('/') + 1);
  return name => findDeliveryFile(dir + name)?.file || null;
}
/* CSS の文字列の \ の書き方を戻す (\" \\ \41 など) */
function cssUnescape(s: string): string {
  return s.replace(/\\([0-9a-f]{1,6})\s?|\\(.)/gi, (_m, hex: string, ch: string) => hex ? String.fromCodePoint(Math.min(parseInt(hex, 16), 0x10FFFF) || 0xFFFD) : ch);
}
export const EpubView = EpubView_;
// 章を下端のページ送りの帯で送る (固定レイアウトの本はページ)
export const EpubSpineSource = {
  count: () => EpubView.book ? EpubView.book.pkg.spine.length : 0,
  index: () => EpubView.target >= 0 ? EpubView.target : EpubView.index,
  label: (i: number) => EpubView.labelOf(i),
  go: (i: number) => EpubView.go(i),
  kind: () => EpubView.book?.pkg.fixed || EpubView.book?.pageUnit ? 'ページ' : '章'
};
