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
// =================================================================================================
import { bundled, bundledDataUrl, importBundled } from '../../../common/bundled-code';
import { ignored } from '../../../common/ignore';
import { OfficeCore } from '../../../office-core/index';
import { metafileSvgSized as metafileSvg, wmfExtent } from '../../../office-core/metafile';   // 【追加 0.3528】WMF・EMF の図
import type { DocProps } from '../../../office-core/cfb';
import pptGz from '../../../vendor/pptjs/pptjs.mjs.gz.b64.txt?pack';
import { unpackGzipBase64 } from '../../../common/base64';   // 【追加 0.1241】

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

const unpack = unpackGzipBase64;   // 【変更 0.1562】common/base64 の 1 つを使う (0.1561 まではここに同じ 1 行を持っていた)
let modPromise: Promise<PptJs> | null = null;
async function startPptJs(): Promise<PptJs> {
  const g = await unpack(await pptGz());
  return await importBundled(bundledDataUrl(bundled(new TextDecoder().decode(g)))) as PptJs;
}
function pptJs() { if (!modPromise) { modPromise = startPptJs(); modPromise.catch(() => { modPromise = null; }); } return modPromise; }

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

export const PptFallback = {
  /** .ppt を読み、内蔵の読み取りの文書と同じ形 (kind 'word'・render・destroy) で返す */
  async open(buf: ArrayBuffer, info: DocProps | null) {
    const m = await pptJs();
    let d: PptDoc;
    try { d = m.parsePpt(new Uint8Array(buf.slice(0))); }
    catch (e) { throw new OfficeCore.OfficeError(pptErrorText(e)); }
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
      lib: m.VERSION || '',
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
};
