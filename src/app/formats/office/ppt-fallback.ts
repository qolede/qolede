// =================================================================================================
// 【追加 0.1082】PowerPoint 97-2003 (.ppt・.pps・.pot) の予備の読み取り (PptFallback)
//
// .ppt は、まず表示用ライブラリの旧形式の読み (@silurus/ooxml-legacy-office) で開く。このライブラリは、対応していない構造に
// 出会うと文書全体を断る (unsupported-content)。0.1081 までは、そのとき「この PowerPoint のファイルは表示できません」だった
// (内蔵の読み取り OfficeCore には .ppt の読み取りが無い)。Apache POI の試験用の .ppt 147 件では、80 件が断られた。
// そのときは、同梱の @file-viewer/ppt 1.0.2 (Apache-2.0、TypeScript だけの実装。src/html/23-pptjs-note.html) で読み、
// スライドを 1 枚ずつ SVG にして描く。上の 80 件のうち 42 件がこれで開ける。
//
// ・部品は .ppt を開いたときに初めて展開する (src/vendor/pptjs、tools/pptjs-pack.mjs)。読み取りは本体のスレッドで行う
//   (POI の見本で最も重いもので 1 秒ほど)。
// ・描いた SVG は <img> の中身 (Blob URL) として出す。部品の出力は文字を逃がしてあるが、<img> の SVG はスクリプトも外への
//   読み込みも動かないので、文書の中身が画面に入り込むことはない。そのため画像は data: URL にして SVG に入れる
//   (<img> の SVG の中からは blob: を読めない)。部品の CSS も SVG の中に入れる。文書の中のリンクは押せない。
// ・用紙の形 (.ofd-page) で出すので、拡大縮小・合わせる・印刷は内蔵の読み取りの Word と同じ所を通る。
//   見えている所から先に描き、残りも順に描いておく (印刷のとき全部のスライドが入るように)。
// ・暗号化されたものは、これまでどおり「パスワードで保護」と断る。
// 【変更 0.10757】予備の読み取りの 1 番目を自前の Rust/WebAssembly (rust/ppt、ppt-wasm.ts) にした (作者の決定 2026-12-19「仕様から自前で書く」)。
// 物差しの 220 個では、2 つの部品の開ける範囲の和 (182 個) を全部開け (188 個)、LibreOffice と見比べて描きも見劣りしない。
// 自前の読み取りが開けないとき (壊れていて断ったもの) だけ、これまでの 2 つの部品 (@file-viewer/ppt → @web-ppt/core) を試す。
// 2 つの部品は次の段で外す。
// =================================================================================================
import { bundled, bundledDataUrl, importBundled } from '../../../common/bundled-code';
import { ignored } from '../../../common/ignore';
import { OfficeCore } from '../../../office-core/index';
import { metafileSvgSized as metafileSvg, metafileSvg as metafileSvgPlain, wmfExtent } from '../../../office-core/metafile';   // 【追加 0.3528】WMF・EMF の図。【変更 0.8511】metafileSvgPlain (置ける形の WMF の頭を読む)
import type { DocProps } from '../../../office-core/cfb';
import pptGz from '../../../vendor/pptjs/pptjs.mjs.br.b64.txt?pack';
import webPptGz from '../../../vendor/webppt/webppt.mjs.br.b64.txt?pack';   // 【追加 0.8511】2 番目の予備 (@web-ppt/core)
import { unpackGzipBase64 } from '../../../common/base64';   // 【追加 0.1241】
import { pptDocument } from './ppt-wasm';   // 【追加 0.10757】自前の読み取り (rust/ppt)

/** 部品の文書 (必要な所だけ) */
export interface PptAsset { id: string; mimeType?: string; bytes: Uint8Array; unsupported?: boolean }
interface PptDoc {
  size: { width: number; height: number };
  slides: unknown[];
  assets: PptAsset[];
  metadata: { title?: string; author?: string; subject?: string; slideCount: number };
}
interface PptJs {
  parsePpt(b: Uint8Array, o?: object): PptDoc;
  renderSlide(d: PptDoc, i: number, o?: object): { html: string; css: string; warnings: unknown[] };
  VERSION?: string;
}

const WEBPPT_NAME = '@web-ppt/core';
const unpack = unpackGzipBase64;   // 【変更 0.1562】common/base64 の 1 つを使う (0.1561 まではここに同じ 1 行を持っていた)
let modPromise: Promise<PptJs> | null = null;
async function startPptJs(): Promise<PptJs> {
  const g = await unpack(await pptGz());
  return await importBundled(bundledDataUrl(bundled(new TextDecoder().decode(g)))) as PptJs;
}
function pptJs() { if (!modPromise) { modPromise = startPptJs(); modPromise.catch(() => { modPromise = null; }); } return modPromise; }

// 【追加 0.8511】2 番目の予備の読み取り @web-ppt/core (MIT、TypeScript だけの実装。src/html/23-webppt-note.html)。
// 1 番目の予備 (@file-viewer/ppt) が「記録の長さが流れを超える」「持続オブジェクトが無い」「UserEdit の鎖が輪になる」などで
// 断った .ppt も、この部品は読み飛ばして開けることが多い。Apache POI と LibreOffice の試験の .ppt 210 件では、表示用ライブラリと
// 1 番目の予備の両方が断ったもの 61 件のうち 31 件がこれで開けた (POI の 10 件は壊れていない普通の文書)。
// 見比べると、両方が開ける文書では 1 番目の予備の方が図 (WMF・画像の塗り) をよく描くので、順番は 1 番目の後にする。
/** @web-ppt/core のスライド (中身は部品の型。ここでは数えて渡すだけ) */
export interface WebPptPres { width: number; height: number; slides: unknown[]; dispose?: () => void }
interface WebPpt {
  parse(b: Uint8Array, o?: { password?: string }): Promise<WebPptPres>;
  slideToSvgFile(p: WebPptPres, s: unknown): Promise<string>;
  setMetafileDecoder(fn: (b: Uint8Array) => string | null): void;
}
let webPromise: Promise<WebPpt> | null = null;
async function startWebPpt(): Promise<WebPpt> {
  const g = await unpack(await webPptGz());
  const m = await importBundled(bundledDataUrl(bundled(new TextDecoder().decode(g)))) as WebPpt;
  // WMF・EMF は Qolédé の描き手で SVG にする (部品は描き手を持たず、差し込まないと枠だけになる)
  m.setMetafileDecoder((b) => {
    try {
      const kind = b.length >= 4 && b[0] === 1 && b[1] === 0 && b[2] === 0 && b[3] === 0 ? 'emf' : 'wmf';
      let svg = metafileSvgPlain(b, kind);
      if (!svg && kind === 'wmf') { const ext = wmfExtent(b); svg = ext ? metafileSvg(kind, b, ext[0], ext[1]) : null; }
      return svg ? 'data:image/svg+xml;base64,' + base64Of(new TextEncoder().encode(svg)) : null;
    } catch (e) { ignored('描けない図は枠だけにする', e); return null; }
  });
  return m;
}
function webPpt() { if (!webPromise) { webPromise = startWebPpt(); webPromise.catch(() => { webPromise = null; }); } return webPromise; }

/** 部品が描けない要素に付ける札 (中国語) を日本語にする。札は描いた SVG の中に枠と文字で出る */
export function webPptLabelJa(label: string): string {
  let m = /^不支持的旧版形状（MSOSPT (\d+)）$/.exec(label);
  if (m) return '描けない図形 (MSOSPT ' + m[1] + ')';
  if (/OLE/.test(label)) return '埋め込みオブジェクト (OLE)';
  if (/媒体对象|音频|视频/.test(label)) return '動画・音声';
  m = /^(.*)（格式不支持）$/.exec(label);
  if (m) return (/[\u4e00-\u9fff]/.test(m[1]) ? '図' : m[1]) + ' (表示できない形式)';
  return /[\u4e00-\u9fff]/.test(label) ? '描けない要素' : label;
}
/** スライドの木をたどり、描けない要素 (kind 'unsupported') の札を日本語にする */
export function webPptLocalize(o: unknown, depth = 0) {
  if (!o || typeof o !== 'object' || depth > 64) return;
  const r = o as { kind?: unknown; label?: unknown };
  if (r.kind === 'unsupported' && typeof r.label === 'string') r.label = webPptLabelJa(r.label);
  for (const v of Object.values(o as Record<string, unknown>)) if (v && typeof v === 'object') webPptLocalize(v, depth + 1);
}
/** 2 番目の予備の例外を、利用者に見せる文にする */
export function webPptErrorText(e: unknown): string {
  const name = String((e as { name?: string } | null)?.name || ''), msg = String((e as { message?: string } | null)?.message || '');
  if (/Password/.test(name) || /加密|密码/.test(msg)) return 'パスワードで保護 (暗号化) されているため表示できません。';
  if (/未找到幻灯片/.test(msg)) return 'この PowerPoint のファイルにはスライドが見つかりませんでした (PowerPoint 95 以前の形式かもしれません)。';
  if (/PowerPoint Document/.test(msg)) return 'PowerPoint 97-2003 形式のファイルとして読めませんでした (PowerPoint 4.0 以前の形式かもしれません)。';
  return 'この PowerPoint のファイルは、予備の読み取りでも開けませんでした。';
}

// 画像のバイト列を data: URL に (SVG の <image> に入れる)
// 【変更 0.3528】部品が「対応しない」とした WMF (と EMF) は、Qolédé の描き手 (RTF・.doc と同じ metafileSvg) で SVG にして出す。
// 0.3527 までは出さなかった (図が抜けた)
export function dataUrl(a: PptAsset): string | undefined {
  if (!a.bytes || !a.bytes.length) return undefined;
  const meta = /^image\/(?:x-)?(wmf|emf)$/i.exec(a.mimeType || '');
  if (meta) {
    const kind = meta[1].toLowerCase();
    let svg: string | null = null;
    try {
      const ext = kind === 'wmf' ? wmfExtent(a.bytes) : [1, 1];
      svg = ext ? metafileSvg(kind, a.bytes, ext[0], ext[1]) : null;
    } catch (e) { ignored('描けない図は出さない', e); }
    return svg ? 'data:image/svg+xml;base64,' + base64Of(new TextEncoder().encode(svg)) : undefined;
  }
  if (a.unsupported) return undefined;
  const mime = /^image\/(png|jpeg|gif|bmp|webp|tiff|svg\+xml)$/i.test(a.mimeType || '') ? a.mimeType : null;
  if (!mime) return undefined;
  return 'data:' + mime + ';base64,' + base64Of(a.bytes);
}
function base64Of(b: Uint8Array) {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, Array.from(b.subarray(i, i + 0x8000)));
  return btoa(s);
}

/** 部品の出した SVG (1 枚) に CSS を入れ、<img> で見られる 1 つの SVG 文書にする */
export function slideSvgDocument(html: string, css: string): string {
  const s = html.trim();
  const end = s.startsWith('<svg') ? s.indexOf('>') : -1;
  if (end < 0) throw new OfficeCore.OfficeError('スライドを描けませんでした (SVG になりませんでした)。');
  const style = css ? '<style>' + css.replaceAll('</', '<\\/').replace(/]]>/g, ']] >') + '</style>' : '';
  return '<?xml version="1.0" encoding="UTF-8"?>\n' + s.slice(0, end + 1) + style + s.slice(end + 1);
}

/** 部品の例外を、利用者に見せる文にする */
export function pptErrorText(e: unknown): string {
  const code = String((e as { code?: string } | null)?.code || '');
  if (/ENCRYPT/i.test(code)) return 'パスワードで保護 (暗号化) されているため表示できません。';
  if (/^NOT_PPT$/.test(code)) return 'PowerPoint 97-2003 形式のファイルとして読めませんでした。';
  return 'この PowerPoint のファイルは、予備の読み取りでも開けませんでした' + (code ? ' (' + code + ')' : '') + '。';
}

/** 【追加 0.10757】スライドを用紙の形 (.ofd-page) に並べ、見えている所から描き、残りも順に描いておく。draw(k) は SVG の文字 (null は描けない) */
function slideView(n: number, W: number, H: number, drawSvg: (k: number) => Promise<string | null>) {
  const urls: string[] = [];
  let io: IntersectionObserver | null = null;
  let alive = true;
  let timer: ReturnType<typeof setTimeout> | null = null;
  return {
    async render(box: HTMLElement, opt?: { stale?: () => boolean }) {
      const slides: { sec: HTMLElement; img: HTMLImageElement; done: boolean }[] = [];
      const fail = (k: number, e: unknown) => {
        ignored('描けないスライドは知らせの文だけにする', e);
        const s = slides[k];
        s.img.remove();
        const q = document.createElement('p');
        q.className = 'oc-ppt-fail';
        q.textContent = 'スライド ' + (k + 1) + ' を描けませんでした。';
        s.sec.appendChild(q);
      };
      const draw = (k: number) => {
        const s = slides[k];
        if (!alive || !s || s.done) return;
        s.done = true;
        drawSvg(k).then(svg => {
          if (!alive) return;
          if (svg === null) { fail(k, null); return; }
          const u = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
          urls.push(u);
          s.img.src = u;
        }, e => { if (alive) fail(k, e); });
      };
      for (let k = 0; k < n; k++) {
        const sec = document.createElement('section');
        sec.className = 'ofd-page oc-ppt-slide';
        sec.style.width = W + 'px';
        sec.style.height = H + 'px';
        sec.dataset.slide = String(k);
        const img = document.createElement('img');
        img.alt = 'スライド ' + (k + 1);
        img.decoding = 'async';
        img.draggable = false;
        sec.appendChild(img);
        box.appendChild(sec);
        slides.push({ sec, img, done: false });
      }
      io = new IntersectionObserver(es => { for (const e of es) if (e.isIntersecting) draw(Number((e.target as HTMLElement).dataset.slide)); }, { rootMargin: '600px 0px' });
      for (const s of slides) io.observe(s.sec);
      draw(0);
      let next = 0;
      const rest = () => {
        timer = null;
        if (!alive || (opt?.stale && opt.stale())) return;
        while (next < slides.length && slides[next].done) next++;
        if (next >= slides.length) return;
        draw(next);
        timer = setTimeout(rest, 30);
      };
      timer = setTimeout(rest, 300);
    },
    destroy() {
      alive = false;
      if (timer) clearTimeout(timer);
      if (io) io.disconnect();
      for (const u of urls) URL.revokeObjectURL(u);
      urls.length = 0;
    },
  };
}
/** 自前の読み取りの名前 (ステータスバーの「予備の読み取り」に出す) */
export const PPT_OWN_NAME = 'Qolédé (rust/ppt)';

export const PptFallback = {
  /** 【追加 0.10757】自前の読み取り (rust/ppt) で開く。開けなければ null (暗号は OfficePasswordError) */
  async openOwn(buf: ArrayBuffer, info: DocProps | null, password?: string) {
    let doc;
    try { doc = await pptDocument(buf, password); }
    catch (e) { ignored('自前の読み取りが止まった (これまでの部品で試す)', e); return null; }
    const r = doc.res;
    if (!r.ok) {
      if (r.err === 'password') throw new OfficeCore.OfficePasswordError(false);
      if (r.err === 'wrong_password') throw new OfficeCore.OfficePasswordError(true);
      ignored('自前の読み取りが断った (これまでの部品で試す)', r.err);
      return null;
    }
    if (!r.slides.length) return null;
    const W = Math.max(1, Math.round(r.w / 6)), H = Math.max(1, Math.round(r.h / 6));
    const view = slideView(r.slides.length, W, H, (k) => doc.svg(k));
    return { kind: 'word', format: 'ppt', info: { ...info }, pages: r.slides.length, lib: PPT_OWN_NAME, spare: PPT_OWN_NAME, render: view.render, destroy: view.destroy };
  },
  /** .ppt を読み、内蔵の読み取りの文書と同じ形 (kind 'word'・render・destroy) で返す */
  async open(buf: ArrayBuffer, info: DocProps | null, password?: string) {   // 【変更 0.8512】password: 利用者が入れたパスワード (2 番目の予備で解く)
    // 【変更 0.10757】まず自前の読み取り。暗号は自前の読み取りが解く (パスワードを聞くのも、ここで OfficePasswordError)
    const own = await PptFallback.openOwn(buf, info, password);
    if (own) return own;
    return await PptFallback.openLegacy(buf, info, password);
  },
  /** 【追加 0.10757】これまでの 2 つの部品で開く (@file-viewer/ppt、断ったら @web-ppt/core)。自前の読み取りが開けないときだけ使う */
  async openLegacy(buf: ArrayBuffer, info: DocProps | null, password?: string) {
    if (password) return await PptFallback.openWeb(buf, info, undefined, password);
    const m = await pptJs();
    let d: PptDoc;
    try { d = m.parsePpt(new Uint8Array(buf.slice(0))); }
    catch (e) {
      // 【変更 0.8511】暗号化のほかは、2 番目の予備 (@web-ppt/core) で開いてみる。0.7510 までは ここで断っていた
      // 【変更 0.8512】暗号化されたものも 2 番目の予備へ回す (パスワードを聞いて開く。OfficePasswordError)
      return await PptFallback.openWeb(buf, info, e);
    }
    if (!d.slides.length) throw new OfficeCore.OfficeError('この PowerPoint のファイルにはスライドがありません。');
    const assetUrls = new Map<string, string | undefined>();
    // 画像の data: の URL (同じ画像は 1 度だけ作る)
    const assetUrl = (a: PptAsset) => { if (!assetUrls.has(a.id)) assetUrls.set(a.id, dataUrl(a)); return assetUrls.get(a.id); };
    const urls: string[] = [];
    let io: IntersectionObserver | null = null;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const W = Math.max(1, Math.round(d.size.width || 960)), H = Math.max(1, Math.round(d.size.height || 720));
    const props: DocProps = { ...info };
    if (!props.title && d.metadata.title) props.title = d.metadata.title;
    if (!props.creator && d.metadata.author) props.creator = d.metadata.author;
    return {
      kind: 'word', format: 'ppt', info: props, pages: d.slides.length,
      lib: m.VERSION || '', spare: '@file-viewer/ppt',   // 【追加 0.8511】spare: ステータスバーの「予備の読み取り」の部品の名前
      async render(box: HTMLElement, opt?: { stale?: () => boolean }) {
        const slides: { sec: HTMLElement; img: HTMLImageElement; done: boolean }[] = [];
        const draw = (k: number) => {
          const s = slides[k];
          if (!alive || !s || s.done) return;
          s.done = true;
          try {
            const r = m.renderSlide(d, k, { assetUrl, mediaControls: false, fieldLocale: 'ja-JP' });
            const u = URL.createObjectURL(new Blob([slideSvgDocument(r.html, r.css)], { type: 'image/svg+xml' }));
            urls.push(u);
            s.img.src = u;
          } catch (e) {
            ignored('描けないスライドは知らせの文だけにする', e);
            s.img.remove();
            const p = document.createElement('p');
            p.className = 'oc-ppt-fail';
            p.textContent = 'スライド ' + (k + 1) + ' を描けませんでした。';
            s.sec.appendChild(p);
          }
        };
        for (let k = 0; k < d.slides.length; k++) {
          const sec = document.createElement('section');
          sec.className = 'ofd-page oc-ppt-slide';
          sec.style.width = W + 'px';
          sec.style.height = H + 'px';
          sec.dataset.slide = String(k);
          const img = document.createElement('img');
          img.alt = 'スライド ' + (k + 1);
          img.decoding = 'async';
          img.draggable = false;
          sec.appendChild(img);
          box.appendChild(sec);
          slides.push({ sec, img, done: false });
        }
        // 見えている所から描く。残りは少しずつ順に描いておく (印刷・スクロールに備える)
        io = new IntersectionObserver(es => { for (const e of es) if (e.isIntersecting) draw(Number((e.target as HTMLElement).dataset.slide)); }, { rootMargin: '600px 0px' });
        for (const s of slides) io.observe(s.sec);
        draw(0);
        let next = 0;
        const rest = () => {
          timer = null;
          if (!alive || (opt?.stale && opt.stale())) return;
          while (next < slides.length && slides[next].done) next++;
          if (next >= slides.length) return;
          draw(next);
          timer = setTimeout(rest, 30);
        };
        timer = setTimeout(rest, 300);
      },
      destroy() {
        alive = false;
        if (timer) clearTimeout(timer);
        if (io) io.disconnect();
        for (const u of urls) URL.revokeObjectURL(u);
        urls.length = 0;
        assetUrls.clear();
      },
    };
  },

  /** 【追加 0.8511】2 番目の予備の読み取り (@web-ppt/core)。first は 1 番目の予備の例外 (読み取りの記録に残す) */
  async openWeb(buf: ArrayBuffer, info: DocProps | null, first?: unknown, password?: string) {
    if (first !== undefined) ignored('1 番目の予備 (@file-viewer/ppt) が断った', first);
    const m = await webPpt();
    let p: WebPptPres;
    try { p = await m.parse(new Uint8Array(buf.slice(0)), password ? { password } : undefined); }
    catch (e) {
      ignored('2 番目の予備も開けない', e);
      // 【追加 0.8512】暗号化 (RC4 CryptoAPI) された .ppt は、部品がパスワードで解く。パスワードが要る・違うときは OfficePasswordError
      // (画面の側が合言葉を聞いて開き直す)
      const name = String((e as { name?: string } | null)?.name || '');
      if (/WrongPassword/.test(name)) throw new OfficeCore.OfficePasswordError(true);
      if (/PasswordRequired/.test(name) || /需要提供打开密码/.test(String((e as Error | null)?.message || ''))) throw new OfficeCore.OfficePasswordError(false);
      throw new OfficeCore.OfficeError(webPptErrorText(e));
    }
    if (!p.slides.length) { p.dispose?.(); throw new OfficeCore.OfficeError('この PowerPoint のファイルにはスライドがありません。'); }
    webPptLocalize(p.slides);
    const urls: string[] = [];
    let io: IntersectionObserver | null = null;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const W = Math.max(1, Math.round(p.width || 960)), H = Math.max(1, Math.round(p.height || 720));
    return {
      kind: 'word', format: 'ppt', info: { ...info }, pages: p.slides.length,
      lib: WEBPPT_NAME, spare: WEBPPT_NAME,
      async render(box: HTMLElement, opt?: { stale?: () => boolean }) {
        const slides: { sec: HTMLElement; img: HTMLImageElement; done: boolean }[] = [];
        const fail = (k: number, e: unknown) => {
          ignored('描けないスライドは知らせの文だけにする', e);
          const s = slides[k];
          s.img.remove();
          const q = document.createElement('p');
          q.className = 'oc-ppt-fail';
          q.textContent = 'スライド ' + (k + 1) + ' を描けませんでした。';
          s.sec.appendChild(q);
        };
        const draw = (k: number) => {
          const s = slides[k];
          if (!alive || !s || s.done) return;
          s.done = true;
          // 部品は画像を data: URL にして SVG に入れる (<img> の SVG の中からは blob: を読めない)
          m.slideToSvgFile(p, p.slides[k]).then(svg => {
            if (!alive) return;
            const u = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
            urls.push(u);
            s.img.src = u;
          }, e => { if (alive) fail(k, e); });
        };
        for (let k = 0; k < p.slides.length; k++) {
          const sec = document.createElement('section');
          sec.className = 'ofd-page oc-ppt-slide';
          sec.style.width = W + 'px';
          sec.style.height = H + 'px';
          sec.dataset.slide = String(k);
          const img = document.createElement('img');
          img.alt = 'スライド ' + (k + 1);
          img.decoding = 'async';
          img.draggable = false;
          sec.appendChild(img);
          box.appendChild(sec);
          slides.push({ sec, img, done: false });
        }
        io = new IntersectionObserver(es => { for (const e of es) if (e.isIntersecting) draw(Number((e.target as HTMLElement).dataset.slide)); }, { rootMargin: '600px 0px' });
        for (const s of slides) io.observe(s.sec);
        draw(0);
        let next = 0;
        const rest = () => {
          timer = null;
          if (!alive || (opt?.stale && opt.stale())) return;
          while (next < slides.length && slides[next].done) next++;
          if (next >= slides.length) return;
          draw(next);
          timer = setTimeout(rest, 60);
        };
        timer = setTimeout(rest, 300);
      },
      destroy() {
        alive = false;
        if (timer) clearTimeout(timer);
        if (io) io.disconnect();
        for (const u of urls) URL.revokeObjectURL(u);
        urls.length = 0;
        try { p.dispose?.(); } catch (e) { ignored('部品の片付けの失敗は無視する', e); }
      },
    };
  },
};
