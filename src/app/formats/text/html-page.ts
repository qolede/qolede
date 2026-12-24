// =================================================================================================
// 【追加 0.3391】HTML (.html・.htm・.xhtml) をページの形で安全に見る (HtmlPage)。TextView の「ページ」から使う。
//
// 0.2910 までは .html・.htm をツリーと一覧から隠していた (HIDDEN_EXTENSIONS)。古い成果品の報告書・閲覧用の目次のページなどが
// 見られなかった。見送り一覧 (reports/見送り・未実装の提案のまとめ_2401.md) の 1。
//
// ・安全の作りは EPUB の本文 (formats/ebook/epub-view の build) と同じものを使う: DOMParser で解析し (スクリプトは動かない)、inert な
//   文書に移してから safeSanitizeEpub (DOMPurify) で消毒し、影の木 (shadow DOM) に入れる。script・iframe・frame・object・form などは
//   通らない。画像・CSS は成果品の中の同じ道筋のファイルだけを blob: にして使い、外 (http: など) は読みに行かない (CSP もそのまま効く)。
//   iframe・srcdoc は使わない。
// ・本文の文字コードは TextView の判定 (BOM → XML の宣言 → HTML の meta charset → 推し量り) と、利用者の選んだ文字コードに従う。
// ・リンク: ページの中 (#…) は送る。成果品の中の別のファイルはアプリでそのファイルを開く (開き方は TextView が渡す)。http・https・mailto は EPUB と同じく、押したときだけ
//   新しいタブで開く。
// ・フレーム (frameset) のページは、フレームの中のページへのリンクの一覧にする (フレームは使わない)。
// ・古い書き方の見た目の属性 (bgcolor・font・table の border・cellpadding・<a name>) は、消毒の前に style・id に直す (消毒は通さないため)。
// =================================================================================================
import { AppState } from '../../base/app-state';
import { escapeHtml, showToast } from '../../base/prelude';
import { EpubView } from '../ebook/epub-view';
import type { EpubBook } from '../ebook/epub-read';
import { FormatError } from '../../../common/errors';
import { EPUB_PART_BYTES } from '../../../common/limits';
import { detectTextEncoding, encodingLabel } from '../../../common/text-encoding';
import { ignored } from '../../../common/ignore';

/** HTML として「ページ」で見る拡張子 */
export const HTML_EXTS = ['html', 'htm', 'xhtml', 'xht'];

const TYPES: Record<string, string> = {
  html: 'text/html', htm: 'text/html', xhtml: 'application/xhtml+xml', xht: 'application/xhtml+xml', css: 'text/css',
  jpg: 'image/jpeg', jpeg: 'image/jpeg', jpe: 'image/jpeg', png: 'image/png', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp',
  svg: 'image/svg+xml', avif: 'image/avif', ico: 'image/x-icon',
  otf: 'font/otf', ttf: 'font/ttf', woff: 'font/woff', woff2: 'font/woff2'
};
const typeOfPath = (p: string) => TYPES[((/\.([a-z0-9]+)$/i.exec(p) || [])[1] || '').toLowerCase()] || 'application/octet-stream';   // 拡張子から種類 (MIME) を決める

/** 成果品の中のファイルを道筋で引く (大文字・小文字の違いは許す。Windows で作った成果品の参照のため) */
export function findDeliveryFile(path: string): { id: string; file: File } | null {
  const pick = (i: number | undefined) => {   // 番号のファイルを、番号と中身の組にする (無ければ null)
    const f = i !== undefined && i >= 0 ? AppState.files[i] : null;
    return f && f.file ? { id: String(f.id), file: f.file as File } : null;
  };
  const hit = pick(AppState.fileIdMap.get(path));
  if (hit) return hit;
  const w = path.toLowerCase();
  return pick(AppState.files.findIndex(f => String(f.id).toLowerCase() === w));
}

/** フレームのページ (frameset) を、フレームの中のページへのリンクの一覧にする。フレームが無ければそのまま */
export function unframe(text: string): string {
  if (!/<frameset\b/i.test(text)) return text;
  const items: string[] = [];
  const re = /<frame\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi;
  let m: RegExpExecArray | null;
  const attr = (s: string, n: string) => {   // タグの属性の値を取り出す (文字の参照も戻す)
    const r = new RegExp('\\b' + n + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i').exec(s);
    const v = r ? (r[1] ?? r[2] ?? r[3] ?? '') : '';
    return v.replace(/&(amp|quot|apos|#39|lt|gt);/g, (_m, k: string) => ({ amp: '&', quot: '"', apos: "'", '#39': "'", lt: '<', gt: '>' } as Record<string, string>)[k]);
  };
  while ((m = re.exec(text)) && items.length < 200) {
    const src = attr(m[1], 'src');
    if (!src) continue;
    const name = attr(m[1], 'title') || attr(m[1], 'name') || src;
    items.push('<li><a href="' + escapeHtml(src) + '">' + escapeHtml(name) + '</a> (' + escapeHtml(src) + ')</li>');
  }
  const list = '<div class="html-frames"><p>このページはフレームで分かれています。中のページを選んでください。</p><ul>' + items.join('') + '</ul></div>';
  let t = text.replace(/<\/?(?:frameset|frame|noframes)\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi, '');
  if (/<body\b[^>]*>/i.test(t)) t = t.replace(/<body\b[^>]*>/i, s => s + list);
  else if (/<\/head\s*>/i.test(t)) t = t.replace(/<\/head\s*>/i, s => s + '<body>' + list + '</body>');
  else t = '<body>' + list + '</body>' + t;
  return t;
}

// 古い書き方の font の size (1〜7) の大きさ
const FONT_SIZES = ['', 'x-small', 'small', 'medium', 'large', 'x-large', 'xx-large', 'xxx-large'];
const COLOR = /^(#[0-9a-f]{3,8}|[a-z]{3,20})$/i;
/** 消毒の前に、古い書き方の見た目の属性を style・id に直す (消毒は bgcolor・font・border などを通さない) */
export function legacyToStyle(from: Element) {
  const d = from.ownerDocument;
  // 要素の style の前に宣言 s を足す (元の宣言が後ろなので元の指定が勝つ)
  const addStyle = (e: Element, s: string) => { const o = e.getAttribute('style') || ''; e.setAttribute('style', s + (o ? ';' + o : '')); };
  const all = [from].concat(Array.from(from.getElementsByTagName('*')));
  for (const e of all) {
    const tag = e.localName.toLowerCase();
    const bg = (e.getAttribute('bgcolor') || '').trim();
    if (bg && COLOR.test(bg)) addStyle(e, 'background-color:' + bg);
    if (tag === 'body') {
      const t = (e.getAttribute('text') || '').trim();
      if (t && COLOR.test(t)) addStyle(e, 'color:' + t);
    }
    if (tag === 'a' && e.getAttribute('name') && !e.getAttribute('id')) e.setAttribute('id', e.getAttribute('name') as string);
    if (tag === 'table') {
      const b = parseInt(e.getAttribute('border') || '', 10);
      const pad = parseInt(e.getAttribute('cellpadding') || '', 10);
      const sp = parseInt(e.getAttribute('cellspacing') || '', 10);
      if (b > 0) addStyle(e, 'border:' + Math.min(b, 20) + 'px outset #999');
      if (sp >= 0) addStyle(e, 'border-spacing:' + Math.min(sp, 50) + 'px');
      for (const c of Array.from(e.querySelectorAll('td, th'))) {
        if (c.closest('table') !== e) continue;   // 入れ子の表のセルは、その表の属性で
        if (b > 0) addStyle(c, 'border:1px inset #999');
        if (pad >= 0) addStyle(c, 'padding:' + Math.min(pad, 50) + 'px');
      }
      if (e.getAttribute('align') && /^(center)$/i.test(e.getAttribute('align') as string)) addStyle(e, 'margin-inline:auto');
    }
    if (tag === 'font') {
      const st: string[] = [];
      const c = (e.getAttribute('color') || '').trim();
      if (c && COLOR.test(c)) st.push('color:' + c);
      const sz = (e.getAttribute('size') || '').trim();
      const n = /^[+-]\d$/.test(sz) ? 3 + parseInt(sz, 10) : parseInt(sz, 10);
      if (n >= 1) st.push('font-size:' + FONT_SIZES[Math.min(7, n)]);
      const face = (e.getAttribute('face') || '').replace(/["';{}<>\\]/g, '').trim();
      if (face) st.push('font-family:' + face.split(',').map(s => '"' + s.trim() + '"').join(','));
      const span = d.createElementNS('http://www.w3.org/1999/xhtml', 'span');
      if (st.length) span.setAttribute('style', st.join(';'));
      while (e.firstChild) span.appendChild(e.firstChild);
      if (e.parentNode) e.parentNode.replaceChild(span, e);
    }
  }
}

/** 1 つの HTML のページを、EPUB の本文の組み立て (EpubView.build) が読める形にしたもの。中の部品は成果品の中から取る */
export class HtmlBook {
  main: string;
  text: string;
  toc: [] = [];
  obfuscated = new Set<string>();
  notes: string[] = [];
  pkg: { spine: { path: string; type: string; fixed: boolean }[] };
  constructor(main: string, text: string) {
    this.main = main;
    // 本文は文字にしてあるので UTF-8 で渡す。XML の宣言の encoding は外す (build が宣言で読み直さないように)
    this.text = unframe(text.replace(/^\uFEFF/, '').replace(/^\s*<\?xml\b[^?]*\?>/i, ''));
    this.pkg = { spine: [{ path: main, type: 'text/html', fixed: false }] };
  }
  isMain(p: string) { return p === this.main || p.toLowerCase() === this.main.toLowerCase(); }   // 開いたページそのものか
  entryName(p: string): string { if (this.isMain(p)) return this.main; const f = findDeliveryFile(p); return f ? f.id : p; }   // 成果品の中での名前
  has(p: string) { return this.isMain(p) || !!findDeliveryFile(p); }   // 成果品の中にあるか
  typeOf(p: string) { return typeOfPath(p); }   // 種類 (MIME)
  spineIndexOf(p: string) { return this.isMain(p) ? 0 : -1; }   // ページの番号 (ページは 1 つだけ)
  /** HTML として読む (XHTML でも、名前空間の無いものでも同じに読めるように) */
  parse(src: string): Document { return new DOMParser().parseFromString(src, 'text/html'); }
  prepareBody(from: Element) { legacyToStyle(from); }   // 古い見た目の属性をスタイルに直す
  async bytes(p: string, max = EPUB_PART_BYTES): Promise<Uint8Array> {   // p の中身 (max バイトまで。無ければ誤り)
    if (this.isMain(p)) return new TextEncoder().encode(this.text);
    const f = findDeliveryFile(p);
    if (!f) throw new FormatError('成果品の中に「' + p + '」がありません。');
    if (f.file.size > max) throw new FormatError('「' + p + '」は大きすぎるため使いません。');
    const u8 = new Uint8Array(await f.file.arrayBuffer());
    if (!/\.css$/i.test(p)) return u8;
    // CSS は文字コードを見て UTF-8 にする (build は UTF-8 として読む)。@charset → 推し量り
    let enc = detectTextEncoding(u8).enc;
    const cs = /^\s*@charset\s+["']([^"']+)["']/i.exec(new TextDecoder('latin1').decode(u8.subarray(0, 128)));
    if (cs) enc = encodingLabel(cs[1]);
    let s: string;
    try { s = new TextDecoder(enc).decode(u8); } catch (e) { ignored('知らない文字コードは UTF-8 で', e); s = new TextDecoder('utf-8').decode(u8); }
    return new TextEncoder().encode(s.replace(/^\s*@charset\s+["'][^"']*["']\s*;/i, ''));
  }
}

// 影の木の中の土台の CSS (ブラウザーの既定に近く。本文の CSS が上書きする)
const BASE_CSS = `
.epub-scroll { position: absolute !important; inset: 0 !important; overflow: auto !important; display: block !important;
  background: #fff; color: #000; overscroll-behavior: contain; outline: none; }
.epub-html { display: block; }
.epub-body { display: block; margin: 8px; overflow-wrap: anywhere; }
.epub-body a[data-epub-href], .epub-body a[data-epub-out] { cursor: pointer; color: #0000ee; text-decoration: underline; }
.epub-missing { display: inline-block; padding: 0.2em 0.5em; border: 1px dashed #999; color: #666; font-size: 0.85em; }
.html-frames { margin: 1em; padding: 0.6em 1em; border: 1px solid #ccc; background: #f6f6f6; }
`;

export const HtmlPage = {
  gen: 0,
  urls: [] as string[],
  book: null as HtmlBook | null,
  go: null as ((id: string) => void) | null,   // 成果品の中の別のファイルを開く (TextView が渡す。shell を読むと読み合いになるため)
  shadow: null as ShadowRoot | null,
  /** 本文 text (文字にしたもの) を、box の中にページの形で出す。出せたら true */
  async show(box: HTMLElement, id: string, text: string, isLive: () => boolean, go: (id: string) => void): Promise<boolean> {
    HtmlPage.go = go;
    const gen = ++HtmlPage.gen;
    HtmlPage.release();
    const book = new HtmlBook(id, text);
    const built = await EpubView.build(book as unknown as EpubBook, 0);
    if (gen !== HtmlPage.gen || !isLive()) { built.urls.forEach(u => URL.revokeObjectURL(u)); return false; }
    HtmlPage.book = book;
    HtmlPage.urls = built.urls;
    const host = document.createElement('div');
    host.className = 'html-page-host';
    const sh = host.attachShadow({ mode: 'open' });
    const base = new CSSStyleSheet();
    base.replaceSync(BASE_CSS);
    sh.adoptedStyleSheets = [base].concat(built.sheets);
    const scroller = document.createElement('div');
    scroller.className = 'epub-scroll';
    scroller.tabIndex = 0;
    scroller.setAttribute('aria-label', 'HTML のページ');
    scroller.appendChild(document.adoptNode(built.node));
    sh.appendChild(scroller);
    sh.addEventListener('click', e => HtmlPage.onClick(e as MouseEvent));
    sh.addEventListener('keydown', e => {
      const ke = e as KeyboardEvent;
      if (ke.key === 'Enter' && ke.target instanceof Element && ke.target.localName === 'a') { e.stopPropagation(); HtmlPage.onClick(ke as unknown as MouseEvent); }
    });
    HtmlPage.shadow = sh;
    box.textContent = '';
    box.appendChild(host);
    return true;
  },
  onClick(e: MouseEvent) {   // ページの中のリンクを開く
    const a = (e.composedPath() as Element[]).find(x => x && x.nodeType === 1 && (x as Element).localName === 'a') as HTMLElement | undefined;
    if (!a) return;
    const inner = a.getAttribute('data-epub-href'), out = a.getAttribute('data-epub-out');
    if (!inner && !out) return;
    e.preventDefault();
    if (out) { window.open(out, '_blank', 'noopener,noreferrer'); return; }
    const h = (inner as string).indexOf('#');
    const path = (inner as string).slice(0, h), frag = (inner as string).slice(h + 1);
    const b = HtmlPage.book;
    if (b && b.isMain(path)) { HtmlPage.scrollToFrag(frag); return; }
    const f = findDeliveryFile(path);
    if (f && HtmlPage.go) HtmlPage.go(f.id);
    else showToast('成果品の中に見つかりません: ' + path, 'info');
  },
  scrollToFrag(frag: string) {   // ページの中の場所 frag へ動かす
    const sh = HtmlPage.shadow;
    if (!sh) return;
    const sc = sh.querySelector('.epub-scroll');
    if (!frag) { if (sc) sc.scrollTop = 0; return; }
    const t = sh.getElementById(frag) || sh.querySelector('[name="' + CSS.escape(frag) + '"]');
    if (t) (t as HTMLElement).scrollIntoView({ block: 'start' });
  },
  release() {   // 画像の URL とページを放す
    for (const u of HtmlPage.urls) URL.revokeObjectURL(u);
    HtmlPage.urls = [];
    HtmlPage.book = null;
    HtmlPage.shadow = null;
  },
  dispose() { HtmlPage.gen++; HtmlPage.release(); }   // ページの表示を片付ける
};
