// =================================================================================================
// 【追加 0.3344】書類と図面を並べて見る (SidePin)。作者の依頼「他に改良すべき項目」の 2。
//   検査では、数量計算書・報告書 (PDF) と図面 (SXF・DWG・JWW) を見比べることが多い。0.3343 までは、写真どうし (並べる、0.1065) と
//   別の窓 (写真・PDF、0.1068) しかなく、図面と書類を 1 つの画面で並べる手が無かった。
//   ・操作盤の「左に残す」(Y キー): 今の表示 (図面・PDF・写真・TIFF) を写し取って、表示の左に欄を作って残す。右はいつもの表示のままで、
//     ツリー・← → で別のファイル (書類でも図面でも) を開ける。左の欄はホイールで拡大、ドラッグで移動、ダブルクリックで全体。
//   ・写し取り方: PDF (PDFium) は今のページを長い辺 SIDE_PIN_PX 画素で描き直す (拡大しても字が読める)。図面・TIFF・写真は、いま画面に
//     見えているとおり (図面は拡大・移動したまま、レイヤ・色・線種の絞りもそのまま)。図面の一部を大きく残したいときは、拡大してから残す。
//   ・「今の表示を左へ」で残し直す。× か Y でやめる。成果品を閉じてもやめる。欄の幅は表示の 45%。
//   ・Word・Excel・標準PDF (ブラウザーの PDF の表示) は写し取れないので、知らせるだけ (PDF は PDFium の表示に切り替えてから)。
// 写し取りの部分 (pinSize) は画面に触らないので試験 (tests/unit/side-pin-3344.test.ts) から直に呼ぶ。
// =================================================================================================
import { SIDE_PIN_PX } from '../../common/limits';
import { html, setHtml } from '../../common/text/html';
import { failText } from '../../common/errors';
import { pageEl, showToast } from '../base/prelude';
import { AppState } from '../base/app-state';
import { PdfPane } from '../formats/pdf/pdf-view';
import { currentViewKind } from './layer-page-bars';
import { CadRenderer } from '../formats/cad/cad-renderer';

/* PDF のページを描き直す大きさ (長い辺を max 画素に。小さいページは 2 倍まで) */
export function pinSize(w: number, h: number, max: number): { width: number; height: number; scale: number } {
  if (!(w > 0 && h > 0)) return { width: 1, height: 1, scale: 1 };
  const scale = Math.min(max / Math.max(w, h), 8);
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)), scale };
}

interface View { s: number; x: number; y: number }   // 写し取った絵の見え方 (倍率と位置)

export const SidePin = {
  el: null as HTMLElement | null,
  url: '',
  iw: 0, ih: 0,
  v: { s: 1, x: 0, y: 0 } as View,
  drag: null as { id: number; x: number; y: number } | null,
  isOpen() { return !!SidePin.el && !SidePin.el.hidden; },   // 左に残した欄が出ているか
  toggle() { if (SidePin.isOpen()) SidePin.close(); else void SidePin.pin(); },   // 今の表示を左に残す・やめる
  nameOfCurrent() {   // 今のファイルの題名とファイル名
    const fd = AppState.files[AppState.currentIndex];
    return fd ? (fd.title ? fd.title + ' (' + fd.name + ')' : fd.name) : '';
  },
  /* 今の表示を写し取った canvas。写し取れなければ理由の文 */
  async capture(): Promise<HTMLCanvasElement | string> {
    const kind = currentViewKind();
    if (kind === 'cad') {
      const r = window.currentCadRenderer;
      if (!r || !r.canvas || !(r.canvas.width > 0)) return '図面を表示してから押してください';
      return copyCanvas(r.canvas, CadRenderer.themeBg(r.theme));
    }
    if (kind === 'doc') {
      const s = PdfPane.session;
      const host = document.getElementById('view-pdf');
      if (!s || !host || host.style.display === 'none' || !PdfPane.current(s)) return 'PDF は PDFium の表示で開いてから押してください (標準PDFは写し取れません)';
      if (!s.tiff && s.pdf) {
        const page = await s.pdf.getPage(s.requestedIndex + 1);
        const vp0 = page.getViewport({ scale: 1 });
        const sz = pinSize(vp0.width, vp0.height, SIDE_PIN_PX);
        const c = document.createElement('canvas');
        c.width = sz.width; c.height = sz.height;
        const ctx = c.getContext('2d');
        if (!ctx) return '写し取る画像を作れませんでした';
        await page.render({ canvasContext: ctx, viewport: page.getViewport({ scale: sz.scale }) }).promise;
        return c;
      }
      const v = PdfPane.view;
      return v && v.canvas.width > 0 ? copyCanvas(v.canvas, '#fff') : 'ページを表示してから押してください';
    }
    if (kind === 'image') {
      const img = document.getElementById('view-image') as HTMLImageElement | null;
      if (!img || !(img.naturalWidth > 0)) return '写真を表示してから押してください';
      const sz = pinSize(img.naturalWidth, img.naturalHeight, Math.min(SIDE_PIN_PX, Math.max(img.naturalWidth, img.naturalHeight)));
      const c = document.createElement('canvas');
      c.width = sz.width; c.height = sz.height;
      const ctx = c.getContext('2d');
      if (!ctx) return '写し取る画像を作れませんでした';
      ctx.drawImage(img, 0, 0, c.width, c.height);
      return c;
    }
    return '左に残せるのは、図面・PDF (PDFium の表示)・写真・TIFF です';
  },
  // 今の表示を写し取って左に残す
  async pin() {
    const name = SidePin.nameOfCurrent(), gen = AppState.datasetGeneration;   // 写し取りを待つ間に次のファイル・別のフォルダーへ移ることがある
    let c: HTMLCanvasElement | string;
    try { c = await SidePin.capture(); }
    catch (e) { showToast(failText('今の表示', e, '写し取り'), 'error'); return; }
    if (typeof c === 'string') { showToast(c, 'warning'); return; }
    const blob = await new Promise<Blob | null>(res => { try { c.toBlob(res, 'image/png'); } catch { res(null); } });
    const w = c.width, h = c.height;
    c.width = c.height = 1;
    if (gen !== AppState.datasetGeneration) return;
    if (!blob) { showToast('今の表示を写し取れませんでした', 'warning'); return; }
    const el = SidePin.ensure();
    if (SidePin.url) URL.revokeObjectURL(SidePin.url);
    SidePin.url = URL.createObjectURL(blob);
    SidePin.iw = w; SidePin.ih = h;
    const img = el.querySelector('img') as HTMLImageElement;
    img.src = SidePin.url;
    (el.querySelector('.sp-name') as HTMLElement).textContent = name;
    (el.querySelector('.sp-name') as HTMLElement).title = name;
    el.hidden = false;
    SidePin.sync();
    requestAnimationFrame(() => SidePin.fit());
  },
  close() {   // 左の欄をやめる
    if (!SidePin.el) return;
    SidePin.el.hidden = true;
    (SidePin.el.querySelector('img') as HTMLImageElement).removeAttribute('src');
    if (SidePin.url) { URL.revokeObjectURL(SidePin.url); SidePin.url = ''; }
    SidePin.sync();
  },
  sync() {   // ツールバーのボタンの見た目を合わせる
    const b = document.getElementById('tb-side-pin');
    if (b) { b.setAttribute('aria-pressed', String(SidePin.isOpen())); b.classList.toggle('active', SidePin.isOpen()); }
    document.body.classList.toggle('qd-side-pin', SidePin.isOpen());
  },
  /* 欄を作る (初めて残すとき)。#viewer-column の前 (ツリーと表示の間) に置く */
  ensure(): HTMLElement {
    if (SidePin.el) return SidePin.el;
    const el = document.createElement('aside');
    el.id = 'side-pin';
    el.setAttribute('aria-label', '左に残した表示');
    el.hidden = true;
    setHtml(el, html`<div class="sp-bar"><span class="sp-name"></span><button type="button" class="sp-repin" title="今の表示を左に残し直す">今の表示を左へ</button><button type="button" class="sp-fit" title="全体に合わせる (ダブルクリックでも)">全体</button><button type="button" class="pop-close sp-close" aria-label="並べて見るのをやめる" title="やめる (Y)">×</button></div><div class="sp-body"><img alt="左に残した表示" draggable="false"></div>`);
    const col = document.getElementById('viewer-column') || pageEl('content-pane');
    col.before(el);
    el.querySelector('.sp-repin')!.addEventListener('click', () => { void SidePin.pin(); });
    el.querySelector('.sp-fit')!.addEventListener('click', () => SidePin.fit());
    el.querySelector('.sp-close')!.addEventListener('click', () => SidePin.close());
    const body = el.querySelector('.sp-body') as HTMLElement;
    body.addEventListener('wheel', e => {
      e.preventDefault();
      const r = body.getBoundingClientRect(), k = e.deltaY < 0 ? 1.25 : 1 / 1.25;
      const px = e.clientX - r.left, py = e.clientY - r.top, v = SidePin.v;
      const s = Math.min(64, Math.max(0.02, v.s * k)), q = s / v.s;
      SidePin.v = { s, x: px - (px - v.x) * q, y: py - (py - v.y) * q };
      SidePin.apply();
    }, { passive: false });
    body.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      SidePin.drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
      body.setPointerCapture(e.pointerId);
    });
    body.addEventListener('pointermove', e => {
      const d = SidePin.drag;
      if (!d || d.id !== e.pointerId) return;
      SidePin.v.x += e.clientX - d.x; SidePin.v.y += e.clientY - d.y;
      d.x = e.clientX; d.y = e.clientY;
      SidePin.apply();
    });
    // 指・マウスを離した (その指の引きずりを終える)
    const end = (e: PointerEvent) => { if (SidePin.drag && SidePin.drag.id === e.pointerId) SidePin.drag = null; };
    body.addEventListener('pointerup', end);
    body.addEventListener('pointercancel', end);
    body.addEventListener('dblclick', () => SidePin.fit());
    // 欄の大きさが変わったら (窓・ツリーの幅)、全体に合わせているときだけ合わせ直す
    if (window.ResizeObserver) new ResizeObserver(() => { if (SidePin.fitted) SidePin.fit(); }).observe(body);
    SidePin.el = el;
    return el;
  },
  fitted: true,
  fit() {   // 写し取った絵を欄に合わせる
    const body = SidePin.el?.querySelector('.sp-body') as HTMLElement | null;
    if (!body || !SidePin.iw) return;
    const W = body.clientWidth, H = body.clientHeight;
    const s = Math.min(W / SidePin.iw, H / SidePin.ih) || 1;
    SidePin.v = { s, x: (W - SidePin.iw * s) / 2, y: (H - SidePin.ih * s) / 2 };
    SidePin.apply();
    SidePin.fitted = true;
  },
  apply() {   // 位置と倍率を写し取った絵に当てる
    const img = SidePin.el?.querySelector('img') as HTMLImageElement | null;
    if (!img) return;
    const v = SidePin.v;
    img.style.width = SidePin.iw + 'px';
    img.style.height = SidePin.ih + 'px';
    img.style.transform = 'translate(' + v.x + 'px,' + v.y + 'px) scale(' + v.s + ')';
    SidePin.fitted = false;
  },
  /* 成果品を閉じたとき */
  reset() { SidePin.close(); },
  init() {   // ボタンの操作を用意する
    document.getElementById('tb-side-pin')?.addEventListener('click', () => SidePin.toggle());
  }
};

/* 表示の canvas を写す (透けた所は bg で塗る) */
function copyCanvas(src: HTMLCanvasElement, bg: string): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = src.width; c.height = src.height;
  const ctx = c.getContext('2d');
  if (ctx) { ctx.fillStyle = bg; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(src, 0, 0); }
  return c;
}
