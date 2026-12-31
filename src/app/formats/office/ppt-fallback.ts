// =================================================================================================
// 【追加 0.1082】PowerPoint 97-2003 (.ppt・.pps・.pot) の予備の読み取り (PptFallback)
//
// .ppt は、まず表示用ライブラリの旧形式の読み (@silurus/ooxml-legacy-office) で開く。このライブラリは、対応していない構造に
// 出会うと文書全体を断る (unsupported-content)。そのときは、ここで読み、スライドを 1 枚ずつ SVG にして描く。
//
// 【変更 0.10758】読み取りは自前の Rust/WebAssembly (rust/ppt、ppt-wasm.ts) だけにした (作者の決定 2026-12-19「仕様から自前で書く」。
// [MS-PPT]・[MS-ODRAW]・[MS-CFB]・[MS-OFFCRYPTO] から書いた)。0.10757 までの 2 つの予備の部品 (0.1082 から @file-viewer/ppt 1.0.2、
// 0.8511 から @web-ppt/core 0.9.0-beta.6) は外した。物差しの 220 個では、2 つの部品の開ける範囲の和 (182 個) を全部開ける (188 個)。
//
// ・部品は .ppt を開いたときに初めて展開する (src/vendor/ppt、npm run wasm -- --only ppt)。
// ・描いた SVG は <img> の中身 (Blob URL) として出す。<img> の SVG はスクリプトも外への読み込みも動かないので、文書の中身が
//   画面に入り込むことはない。そのため画像は data: URL にして SVG に入れる (<img> の SVG の中からは blob: を読めない)。
//   文書の中のリンクは押せない。
// ・用紙の形 (.ofd-page) で出すので、拡大縮小・合わせる・印刷は内蔵の読み取りの Word と同じ所を通る。
//   見えている所から先に描き、残りも順に描いておく (印刷のとき全部のスライドが入るように)。
// ・暗号化 (RC4 CryptoAPI など) されたものは、パスワードを聞いて解く (OfficePasswordError を投げ、画面の側が聞いて開き直す)。
// =================================================================================================
import { ignored } from '../../../common/ignore';
import { OfficeCore } from '../../../office-core/index';
import type { DocProps } from '../../../office-core/common/cfb';
import { pptDocument } from './ppt-wasm';   // 【追加 0.10757】自前の読み取り (rust/ppt)

/* 【変更 0.10758】自前の読み取りが断った符号を文にする (0.10757 までは @file-viewer/ppt の例外の符号) */
export function pptErrorText(code: string): string {
  if (code === 'not_cfb' || code === 'no_stream') return 'PowerPoint 97-2003 形式のファイルとして読めませんでした (PowerPoint 4.0 以前の形式かもしれません)。';
  if (code === 'no_slides') return 'この PowerPoint のファイルにはスライドが見つかりませんでした (PowerPoint 95 以前の形式かもしれません)。';
  if (code === 'empty_template') return 'この PowerPoint のファイルは、スライドが 1 枚もないひな形です (表示するスライドがありません)。';
  if (code === 'bad_crypt') return 'この PowerPoint のファイルの暗号化の方式には対応していません。';
  return 'この PowerPoint のファイルは、予備の読み取りでも開けませんでした' + (code ? ' (' + code + ')' : '') + '。';
}

/* 【追加 0.10757】スライドを用紙の形 (.ofd-page) に並べ、見えている所から描き、残りも順に描いておく。draw(k) は SVG の文字 (null は描けない) */
function slideView(n: number, W: number, H: number, drawSvg: (k: number) => Promise<string | null>) {
  const urls: string[] = [];
  let io: IntersectionObserver | null = null;
  let alive = true;
  let timer: ReturnType<typeof setTimeout> | null = null;
  return {
    async render(box: HTMLElement, opt?: { stale?: () => boolean }) {   // スライドを描く
      const slides: { sec: HTMLElement; img: HTMLImageElement; done: boolean }[] = [];
      const fail = (k: number, e: unknown) => {   // 描けなかったスライドを知らせの文に替える
        ignored('描けないスライドは知らせの文だけにする', e);
        const s = slides[k];
        s.img.remove();
        const q = document.createElement('p');
        q.className = 'oc-ppt-fail';
        q.textContent = 'スライド ' + (k + 1) + ' を描けませんでした。';
        s.sec.appendChild(q);
      };
      const draw = (k: number) => {   // スライド 1 枚を描く (1 度だけ)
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
      const rest = () => {   // 手の空いたときに、残りのスライドを順に描く
        timer = null;
        if (!alive || (opt?.stale && opt.stale())) return;
        while (next < slides.length && slides[next].done) next++;
        if (next >= slides.length) return;
        draw(next);
        timer = setTimeout(rest, 30);
      };
      timer = setTimeout(rest, 300);
    },
    destroy() {   // 描画をやめて片付ける
      alive = false;
      if (timer) clearTimeout(timer);
      if (io) io.disconnect();
      for (const u of urls) URL.revokeObjectURL(u);
      urls.length = 0;
    },
  };
}
/* 自前の読み取りの名前 (ステータスバーの「予備の読み取り」に出す) */
export const PPT_OWN_NAME = 'Qolédé (rust/ppt)';

export const PptFallback = {
  /* .ppt を読み、内蔵の読み取りの文書と同じ形 (kind 'word'・render・destroy) で返す。password: 利用者が入れたパスワード */
  async open(buf: ArrayBuffer, info: DocProps | null, password?: string) {
    let doc;
    try { doc = await pptDocument(buf, password); }
    catch (e) { ignored('自前の読み取りが止まった', e); throw new OfficeCore.OfficeError(pptErrorText('')); }
    const r = doc.res;
    if (!r.ok) {
      if (r.err === 'password') throw new OfficeCore.OfficePasswordError(false);
      if (r.err === 'wrong_password') throw new OfficeCore.OfficePasswordError(true);
      throw new OfficeCore.OfficeError(pptErrorText(r.err));
    }
    if (!r.slides.length) throw new OfficeCore.OfficeError(pptErrorText('no_slides'));
    const W = Math.max(1, Math.round(r.w / 6)), H = Math.max(1, Math.round(r.h / 6));   // 主の単位 (1/576 インチ) → px
    const view = slideView(r.slides.length, W, H, (k) => doc.svg(k));
    return { kind: 'word', format: 'ppt', info: { ...info }, pages: r.slides.length, lib: PPT_OWN_NAME, spare: PPT_OWN_NAME, render: view.render, destroy: view.destroy };
  },
};
