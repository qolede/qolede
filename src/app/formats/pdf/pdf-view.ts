import { devLog, ignored } from '../../../common/ignore';   // 【追加 0.562】
import { errMessage, errName, failText, goneErrorOf } from '../../../common/errors';   // 【追加 0.901】
import { must, pageEl, showToast } from '../../base/prelude';
import { FitInsets, InitialFit, NativePdfBar } from '../../base/view-prefs';   // 【追加 0.918】【変更 0.921】InitialFit【変更 0.978】FitInsets
import { ViewMode } from '../../base/view-mode';   // 【追加 0.514】
import { AppState } from '../../base/app-state';
import { showPreview } from '../../shell/show-preview';
import { LayerPanel, PageBar } from '../../shell/layer-page-bars';
import { PdfOutline } from './pdf-outline';   // 【追加 0.1061】
import { PdfFind } from './pdf-find';   // 【追加 0.1069】
import { PdfAttach } from './pdf-attach';   // 【追加 0.3341】
import { updateNavState } from '../../shell/history-nav';
import { fileOf } from '../../base/file-rec';   // 【追加 0.924】
import type { FileRec } from '../../base/file-rec';
import { PdfFacts } from './pdf-facts';   // 【追加 0.924】
import type { PageSource } from '../../shell/layer-page-bars';
import { PRINT_IMAGE_PIXELS, PRINT_IMAGE_SIDE_PX, TIFF_OVERVIEW_BAND_PIXELS, TIFF_OVERVIEW_PIXELS, TIFF_OVERVIEW_WORK_PIXELS } from '../../../common/limits';   // 【追加 0.687】
// 【追加 0.687】TIFF を PDF に包んだもの (src/tiff/tiff-pdf.ts) を、PDF と同じく見えている範囲だけ描くための出どころ。
//   data … 包んだ PDF のバイト列 (1 ページ。TIFF の pageIndex ページ目)
//   stripRows … 1 本のストリップの行数 (RowsPerStrip。タイルや 1 本だけのときは 0)。全体像 (概観) の倍率をストリップの境にそろえるのに使う
//   keep … ページを送ったときに引き継ぐ見え方 (倍率・合わせ方・位置・向き)
//   go … TIFF のページを送る (包み直して開き直す)。onFail … PDFium で開けない・描けないとき (呼ぶ側が今までの <img> の作りに戻す)
//   overview … 全体像 (概観)。ページ全体を縮めて 1 回だけ描いたもの。縮めて見るときは PDFium に頼まずにこれを使う
export interface TiffPaneSource {
  data: Uint8Array; pageIndex: number; pageCount: number; stripRows: number;
  keep?: { scale: number; fitMode: string | null; tx: number; ty: number; rot: number } | null;
  go: (i: number) => void; onFail: (error: any) => void;
  overview?: HTMLCanvasElement | null;
  ovShown?: boolean;   // 【追加 0.866】いま全体像 (概観) で見せているか (状態表示の経路に出す)
}
// -------------------------------------------------------------------------------------------------
// 【新設 0.110】表示world の世代番号 (プレビュー版)
//
// 0.109 まで、CAD の表示は「解析が終わったら window.currentCadRenderer に
// 描く」という書き方だった。await をまたぐと、その間に利用者が別の図面を
// 選んで window.currentCadRenderer が別物に差し替わっている可能性がある。
// 実測で再現した:
//   重い図面 SLOW.SFC を開く → 解析中に軽い FAST.SFC へ切り替える
//   → 選択は FAST.SFC なのに、描かれているのは SLOW.SFC (図形 52,698・
//      レイヤ 51)。レイヤパネルも Renderer.fileData も SLOW のものだった。
// 0.109 でサムネイル側に入れた世代番号と同じ考え方をプレビューにも入れる。
//
// 使い方は 2 つ:
//   ・await をまたいだら isPreviewStale(token) で「まだ自分の番か」を見る
//   ・window.currentCadRenderer ではなく、処理開始時に掴んだローカルの
//     renderer に対して描く (グローバルを読み直さない)
// 【追加 0.336】型。期限付きの処理 (PdfAsync.operation の結果)
export interface PdfOperation {
  cancel(error?: any): void; check(): void; wait<T>(value: T | PromiseLike<T>): Promise<T>;
  pause(): void; resume(): void; finish(): void;
}
/** PDFium が描いた絵 (ページ全体を pw×ph 画素・rot 度で描いたときの (x, y) から w×h の部分) */
interface PdfBuf { canvas: HTMLCanvasElement | null; x: number; y: number; w: number; h: number; pw: number; ph: number; rot: number; }
/** ページを今の表示に置いたときの位置と大きさ (canvas の画素) */
interface PdfGeom { kx: number; ky: number; pw: number; ph: number; x0: number; y0: number; devW: number; devH: number; }
// 【追加 0.859】文書モードで端からページを送ったとき、送った先のページの寸法での位置 (dir > 0 は上端、< 0 は下端から見せる)。
//   画面より小さいページは真ん中 (0)。scrollBy と同じ余白 16 px の決まり。
export function pdfEdgeOffset(base: { width: number; height: number }, rot: number, scale: number, W: number, H: number, tx: number, dir: number) {
  const M = 16, odd = (rot || 0) % 180 !== 0;
  const pw = (odd ? base.height : base.width) * scale, ph = (odd ? base.width : base.height) * scale;
  // ずらしの動ける範囲 [最小, 最大]。ページ (size) が余白込みで画面 (view) に収まれば 0 に固定
  const lim = (size: number, view: number) => size + 2 * M <= view ? [0, 0] : [view / 2 - M - size / 2, size / 2 + M - view / 2];
  const [x0, x1] = lim(pw, W), [y0, y1] = lim(ph, H);
  return { tx: Math.max(x0, Math.min(x1, tx)), ty: dir > 0 ? y1 : y0 };
}
/** 表示中の PDF 1 つ分 (pdf・worker・loadingTask・renderTask は pdf.js と同じ形の窓口のもの。src/pdfium/loader.ts) */
export interface PdfSession {
  token: number; fileData: FileRec; request: number; index: number; requestedIndex: number; scale: number;
  fitMode: string | null; tx: number; ty: number; rot: number; closed: boolean;
  fitTy?: number;      // 【追加 0.994】全体・高さで合わせたときの縦のずらし (FitInsets)。ty がこれのままなら、縦には動かしていない
  autoFit?: boolean;   // 【追加 0.938】自動で決めた合わせ方を、1 ページ目の大きさで決め直す (923-02)
  edge?: { index: number; dir: number } | null;   // 【追加 0.859】ホイールで送った先のページと向き (描く前に、そのページの寸法で上端・下端に合わせる)
  pdf: any; worker: any; loadingTask: any; renderTask: any; tail: Promise<unknown>;
  openOperation: PdfOperation | null; renderOperation: PdfOperation | null; shown: boolean; pageError: string | null;
  clearPageErrorOnSuccess: boolean;
  buf?: PdfBuf | null; base?: { width: number; height: number } | null;
  failed?: { phase: string; index: number; key?: string } | null; autoFails?: number; pageSource?: PageSource;
  tiff?: TiffPaneSource | null;   // 【追加 0.687】TIFF を描いているとき
}
/** 表示領域いっぱいの canvas (dev は devicePixelContentBox で測った画面の画素) */
interface PdfView {
  canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; cssW: number; cssH: number;
  dev: { w: number; h: number; cssW: number; cssH: number } | null; ro: ResizeObserver | null; ready: Promise<unknown> | null;
}
export function isPreviewStale(token: number) {   // token を取った後に、表示が別のものに替わったか
  return token !== AppState.previewToken;
}
// ファイル種別ごとの「主表示の組み立て方」。
//
// showPreview() は共通の後片付け (前の表示を消す・履歴を積む・
// 属性パネルを出す) だけを行い、中身の描き方はこの表に委ねる。
// 種別が増えてもここに 1 項目足すだけで済むようにしてある。
//
// 第 3 引数 token は表示の世代番号。await をまたぐ種別 (image の
// TIFF / text / cad) は、待っている間に利用者が別のファイルへ
// 移っていないかを isPreviewStale(token) で確かめる必要がある。
// 0.154: PDFを同じ文書内で描画し、クリック後も既存のkeydownに届ける。
// 読み込み・描画・属性取得は、処理全体に期限を設ける。
// destroy()だけでは未解決のPromiseが残るため、待機自体も明示的に解除する。
export const PdfAsync = {
  OPEN_MS: 30000, RENDER_MS: 30000, INFO_MS: 12000, CLEANUP_MS: 1500,
  // 時間を切った操作を作る (止める・休む・期限で失敗にする)
  operation(ms: number, message: string): PdfOperation {
    let reason: Error | null = null, timer: ReturnType<typeof setTimeout> | null = null;
    let remaining = ms, deadline = 0, paused = false, finished = false;
    const { promise: stopped, reject: rejectStop } = Promise.withResolvers<never>();   // 【変更 0.3756】Promise.withResolvers (K8)
    stopped.catch(() => {});
    const cancel = (error = new Error('表示が切り替わりました。')) => {   // 処理を取りやめる (初めの理由だけを残す)
      if (reason) return;
      reason = error;
      clearTimeout(timer);
      rejectStop(error);
    };
    const arm = () => {   // 残りの時間で時間切れの見張りを掛ける
      if (reason || finished || paused) return;
      deadline = Date.now() + remaining;
      timer = setTimeout(() => cancel(new Error(message)), remaining);
    };
    arm();
    return {
      cancel,
      check() { if (reason) throw reason; },   // 止められていれば、その理由を投げる
      wait<T>(value: T | PromiseLike<T>) { return Promise.race([Promise.resolve(value), stopped]) as Promise<T>; },   // value を待つ (途中で止められればそこで終わる)
      pause() {   // 期限の時計を止める
        if (reason || finished || paused) return;
        remaining = Math.max(0, deadline - Date.now());
        paused = true;
        clearTimeout(timer);
      },
      resume() {   // 期限の時計を続きから動かす
        if (reason || finished || !paused) return;
        paused = false;
        arm();
      },
      finish() { finished = true; clearTimeout(timer); }   // 操作の終わり (期限の時計を止める)
    };
  },
  // 文書を片付けてから Worker を閉じる。片付けが止まっても期限で閉じる
  release(task: any, worker: any) {
    // 通常は文書の破棄後にWorkerを閉じる。破棄が停止しても期限で終了する。
    return new Promise<void>((resolve) => {
      let done = false;
      const finish = () => {   // 待ちを終える (1 度だけ)
        if (done) return;
        done = true;
        clearTimeout(timer);
        try { if (worker) window.disposePdfWorker(worker); } catch (e) { ignored('片付けの失敗は次の表示に影響しない', e); }
        resolve();
      };
      const timer = setTimeout(finish, PdfAsync.CLEANUP_MS);
      try { Promise.resolve(task && task.destroy()).then(finish, finish); }
      catch { finish(); }
    });
  }
};
export const PdfPane = {
  session: null as PdfSession | null,
  resizeTimer: null as ReturnType<typeof setTimeout> | null,
  zoomTimer: null as ReturnType<typeof setTimeout> | null,
  drag: null as { id: number; x: number; y: number } | null,
  // 【変更 0.386】PDF の表示の部品は、使うときに引く (無ければどの部品が無いかを出す)
  get host() { return pageEl('view-pdf'); },
  get stage() { return pageEl('pdf-stage'); },   // PDF を描く場所
  get note() { return pageEl('pdf-note'); },   // PDF の知らせの場所
  current(s: PdfSession) { return PdfPane.session === s && !s.closed && !isPreviewStale(s.token); },
  // 【追加 0.687】操作のモード (ViewMode) を引くときの種類。TIFF は写真・画像と同じ扱い
  modeKey(s: PdfSession | null): string { return s?.tiff ? 'image' : 'pdf'; },
  // 【追加 0.687】ページの数 (TIFF は包んだ PDF ではなく TIFF のページ数)
  pageCount(s: PdfSession) { return s.tiff ? s.tiff.pageCount : (s.pdf ? s.pdf.numPages : 0); },
  // 【追加 0.1061】しおり (PdfOutline) を読む。開いた後に 1 回。読めない・無いときは何も出さない (レイヤのボタンは使えないまま)
  async loadOutline(s: PdfSession) {
    const pdf = s.pdf;
    if (!pdf || typeof pdf.getOutlineQd !== 'function') return;
    try {
      const r = await pdf.getOutlineQd();
      if (!PdfPane.current(s) || s.pdf !== pdf) return;
      PdfOutline.set({ token: s.token, items: r.items, truncated: r.truncated, count: PdfOutline.countOf(r.items),
        index: () => s.requestedIndex, go: (i: number) => { if (s.pageSource) s.pageSource.go(i); else PdfPane.render(s, i); } });
      updateNavState();   // ボタンを「しおり」にして使えるようにする
    } catch (e) { devLog('PDF のしおり', e); }
  },
  dropOutline() {   // 目次 (しおり) を捨てる
    if (!PdfOutline.current) return;
    const open = LayerPanel.open && LayerPanel.outline();
    PdfOutline.set(null);
    if (open) LayerPanel.hide();
  },
  release(s: PdfSession) {   // 開いた PDF と途中の処理を片付ける
    if (s.openOperation) s.openOperation.cancel();
    if (s.renderOperation) s.renderOperation.cancel();
    if (s.renderTask) { try { s.renderTask.cancel(); } catch (e) { ignored('止める描画が既に終わっていることがある', e); } }
    const task = s.loadingTask, worker = s.worker;
    s.loadingTask = s.worker = s.pdf = null;
    return PdfAsync.release(task, worker);
  },
  // 今の PDF の表示を片付ける (しおり・添付・ドラッグも)
  dispose() {
    const s = PdfPane.session;
    PdfPane.session = null;
    PdfPane.endDrag();
    PdfPane.dropOutline();   // 【追加 0.1061】
    PdfAttach.drop();   // 【追加 0.3341】
    clearTimeout(PdfPane.zoomTimer);
    clearTimeout(PdfPane.resizeTimer);
    PdfPane.host.style.display = 'none';
    pageEl('pdf-native').removeAttribute('href');
    if (s?.buf?.canvas) { s.buf.canvas.width = s.buf.canvas.height = 0; s.buf = null; }   // 0.235
    if (s?.tiff?.overview) { s.tiff.overview.width = s.tiff.overview.height = 0; s.tiff.overview = null; }   // 0.687
    if (!s || s.closed) return;
    s.closed = true;
    ++s.request;
    PdfPane.release(s);
    PdfPane.dropView();
  },
  // =============================================================================
  // 【追加 0.235】見えている範囲だけを、画面の画素ちょうどで描く (PDF表示のぼやけ対策_0233.md の案 A)
  //   PdfPane.view … 表示領域いっぱいの canvas (画素数 = 画面の画素。devicePixelContentBox で測る)
  //   s.buf … PDFium が描いた絵。ページ全体を pw×ph 画素 (回転 rot 度の向き) で描いたときの
  //           (x, y) から w×h の部分。ページの見え方 (s.scale・s.tx・s.ty・s.rot) が変わったら、
  //           paint() がこの絵を置き直す。倍率と向きが同じなら整数の画素ずつずらすだけなので
  //           ぼやけない。足りない所が見えたら描き足しを頼む (schedule)。
  // =============================================================================
  view: null as PdfView | null,
  dropView() {   // 今の表示を捨てる
    const v = PdfPane.view;
    PdfPane.view = null;
    if (v) { try { if (v.ro) v.ro.disconnect(); } catch (e) { ignored('片付けの失敗は次の表示に影響しない', e); } v.canvas.width = v.canvas.height = 0; }
    PdfPane.stage.replaceChildren();
  },
  // 表示用の canvas を用意し、画面の画素数が分かるまで待つ (最初の ResizeObserver の知らせ)
  ensureView() {
    let v = PdfPane.view;
    if (v?.canvas.isConnected) return v.ready;
    if (v) PdfPane.dropView();
    const c = document.createElement('canvas');
    c.setAttribute('role', 'img');
    c.setAttribute('aria-label', 'PDF');
    PdfPane.stage.replaceChildren(c);
    const c2d = c.getContext('2d');
    if (!c2d) throw new Error('PDF を描く canvas が使えません。');
    v = PdfPane.view = { canvas: c, ctx: c2d, cssW: 0, cssH: 0, dev: null, ro: null, ready: null };
    const { promise: ready, resolve: first } = Promise.withResolvers<void>();   // 【変更 0.3756】Promise.withResolvers (K8)
    v.ready = ready; setTimeout(first, 250);
    const onSize = (entries: ResizeObserverEntry[]) => {   // 表示の大きさが変わったら、画面の画素に合わせた大きさを覚える
      const e = entries[entries.length - 1];
      const d = e.devicePixelContentBoxSize?.[0];
      const r = c.getBoundingClientRect();
      v.dev = d ? { w: d.inlineSize, h: d.blockSize, cssW: r.width, cssH: r.height } : null;
      const before = { w: v.cssW, h: v.cssH, dw: c.width, dh: c.height };
      PdfPane.syncView();
      first();
      const s = PdfPane.session;
      if (!s || !s.pdf || !PdfPane.current(s) || PdfPane.view !== v) return;
      if (before.dw === c.width && before.dh === c.height && before.w === v.cssW && before.h === v.cssH) return;
      // 合わせ表示で表示領域の大きさが変わったときは、下の pdfResizeObserver が合わせ直す
      const cssChanged = Math.abs(before.w - v.cssW) > 0.01 || Math.abs(before.h - v.cssH) > 0.01;
      PdfPane.paint(s, { schedule: !(s.fitMode && cssChanged) });
    };
    PdfPane.watchDpr();
    try { v.ro = new ResizeObserver(onSize); v.ro.observe(c, { box: 'device-pixel-content-box' }); }
    catch { v.ro = new ResizeObserver(onSize); v.ro.observe(c); }   // devicePixelContentBox の無いブラウザ
    PdfPane.syncView();
    return v.ready;
  },
  // 画面の拡大率 (devicePixelRatio) の変化を見張る。ResizeObserver が知らせないブラウザのための予備
  dprWatched: false,
  // 画面の拡大率 (devicePixelRatio) が変わったら描き直す
  watchDpr() {
    if (PdfPane.dprWatched || !window.matchMedia) return;
    PdfPane.dprWatched = true;
    const arm = () => {   // 画面の拡大率が変わるのを見張る
      let mq;
      try { mq = window.matchMedia('(resolution: ' + (window.devicePixelRatio || 1) + 'dppx)'); } catch { return; }
      const on = () => {   // 拡大率が変わったら見張りを掛け直し、描き直す
        arm();
        const s = PdfPane.session;
        if (!PdfPane.view || !s || !s.pdf || !PdfPane.current(s)) return;
        PdfPane.syncView();
        PdfPane.paint(s);
      };
      mq.addEventListener('change', on, { once: true });   // 【変更 0.3754】1 度だけ受ける (0.3753 までは受けた所で removeEventListener。K3)
    };
    arm();
  },
  // canvas の画素数を、画面の画素数に合わせる
  syncView() {
    const v = PdfPane.view;
    if (!v) return;
    const c = v.canvas, r = c.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    // 2 つの値がほとんど同じか
    const near = (a: number, b: number) => Math.abs(a - b) < 0.01;
    let dw, dh;
    // devicePixelContentBox は、CSS の大きさ × devicePixelRatio と 2 画素以上違えば使わない
    // (画面の拡大率を真似る試験用のブラウザなどで、CSS の大きさのまま返すことがある)
    if (v.dev && near(v.dev.cssW, r.width) && near(v.dev.cssH, r.height) &&
        Math.abs(v.dev.w - r.width * dpr) < 2 && Math.abs(v.dev.h - r.height * dpr) < 2) { dw = v.dev.w; dh = v.dev.h; }
    else { dw = Math.round(r.width * dpr); dh = Math.round(r.height * dpr); }
    if (c.width !== dw) c.width = dw;
    if (c.height !== dh) c.height = dh;
    v.cssW = r.width; v.cssH = r.height;
  },
  // ページ (寸法 base pt、倍率 scale) を今の表示に置いたときの、canvas の画素での位置と大きさ
  geometry(s: PdfSession, base: { width: number; height: number }, scale: number): PdfGeom | null {
    const v = PdfPane.view;
    if (!v || !(v.cssW > 0) || !(v.cssH > 0) || !v.canvas.width || !v.canvas.height) return null;
    const devW = v.canvas.width, devH = v.canvas.height;
    const kx = devW / v.cssW, ky = devH / v.cssH;
    const odd = (s.rot || 0) % 180 !== 0;
    const dw = (odd ? base.height : base.width) * scale, dh = (odd ? base.width : base.height) * scale;
    const pw = Math.max(1, Math.round(dw * kx)), ph = Math.max(1, Math.round(dh * ky));
    const x0 = Math.round((v.cssW / 2 + s.tx) * kx - pw / 2), y0 = Math.round((v.cssH / 2 + s.ty) * ky - ph / 2);
    return { kx, ky, pw, ph, x0, y0, devW, devH };
  },
  // 見えているページの部分 (ページの左上からの画素)。見えていなければ null
  visible(g: PdfGeom) {
    const x = Math.max(0, -g.x0), y = Math.max(0, -g.y0);
    const x1 = Math.min(g.pw, g.devW - g.x0), y1 = Math.min(g.ph, g.devH - g.y0);
    return x1 > x && y1 > y ? { x, y, x1, y1 } : null;
  },
  // PDFium に頼む部分。見えている範囲の上下左右に 1/4 画面 (512 画素まで) ずつ足し、ページの中に収める
  region(g: PdfGeom) {
    const vis = PdfPane.visible(g);
    if (!vis) return null;
    const m = Math.min(512, Math.round(Math.max(g.devW, g.devH) / 4));
    const x = Math.max(0, vis.x - m), y = Math.max(0, vis.y - m);
    const x1 = Math.min(g.pw, vis.x1 + m), y1 = Math.min(g.ph, vis.y1 + m);
    return { x, y, w: x1 - x, h: y1 - y };
  },
  // 今のページの幅 (CSS px、回したあとの向き)。指の横スワイプの判定に使う
  pageCssWidth(s: PdfSession) {
    if (!s || !s.base) return 0;
    return ((s.rot || 0) % 180 !== 0 ? s.base.height : s.base.width) * s.scale;
  },
  // 今の見え方で描く。描いた絵が足りなければ (倍率・向きが違う、見えていない所がある) 描き足しを頼む
  paint(s: PdfSession, opts: { schedule?: boolean } = {}) {
    const v = PdfPane.view;
    if (!v || !s || PdfPane.session !== s) return;
    const ctx = v.ctx, W = v.canvas.width, H = v.canvas.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    if (!s.base) return;
    const g = PdfPane.geometry(s, s.base, s.scale);
    if (!g) return;
    const rot = s.rot || 0, k = g.kx;
    // ページの影と地 (0.234 までの box-shadow: 0 2px 8px #222 に合わせる)
    ctx.save();
    ctx.shadowColor = '#222'; ctx.shadowBlur = 8 * k; ctx.shadowOffsetY = 2 * k;
    ctx.fillStyle = '#fff';
    ctx.fillRect(g.x0, g.y0, g.pw, g.ph);
    ctx.restore();
    const b = s.buf;
    let exact = false;
    if (b?.canvas && b.w > 0 && b.h > 0) {
      if (b.rot === rot && b.pw === g.pw && b.ph === g.ph) {
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(b.canvas, g.x0 + b.x, g.y0 + b.y);   // 整数の画素ずつずらすだけ
        exact = true;
      } else {
        // 拡大・縮小や回転の途中: 前の絵を伸ばし・回して見せる (止まったら描き直す)
        const d = ((rot - b.rot) % 360 + 360) % 360;
        const r = g.pw / (d % 180 !== 0 ? b.ph : b.pw);
        ctx.save();
        ctx.imageSmoothingEnabled = true;
        ctx.translate(g.x0 + g.pw / 2, g.y0 + g.ph / 2);
        ctx.rotate(d * Math.PI / 180);
        ctx.scale(r, r);
        ctx.drawImage(b.canvas, b.x - b.pw / 2, b.y - b.ph / 2);
        ctx.restore();
      }
    }
    // 【追加 0.1069】本文で探した文字の印 (PdfFind)。描き足しの前でも、今の絵の上に描く
    if (PdfFind.query) PdfFind.draw(ctx, s, g, () => { if (PdfPane.session === s) PdfPane.paint(s, { schedule: false }); });
    if (opts.schedule === false) return;
    let covered = exact;
    if (exact) {
      const vis = PdfPane.visible(g);
      covered = !vis || (!!b && b.x <= vis.x && b.y <= vis.y && b.x + b.w >= vis.x1 && b.y + b.h >= vis.y1);
    } else if (!PdfPane.visible(g)) covered = true;
    // 【変更 0.239】失敗したのと全く同じ頼み方になるときだけ頼まない (R2)。動かせば 1 回だけ試す
    // 【追加 0.240】安全網: 自動の描き直しが続けて 3 回失敗したら、利用者が操作するまで頼まない
    if (!covered && (s.autoFails || 0) >= 3) return;
    // 【変更 0.240】失敗したのが表示中のページなら、読み込みの失敗はもう頼まず、描画の失敗は
    // 全く同じ頼み方のときだけ頼まない。比べる頼み方は render() と同じ plan() で作る (R1・R2)
    if (!covered && s.failed && s.failed.index === s.requestedIndex) {
      if (s.failed.phase === 'page') return;
      const next = PdfPane.plan(s, s.base);
      if (next.region && next.g && PdfPane.requestKey(s.requestedIndex, next.g, rot, next.region) === s.failed.key) return;
    }
    if (!covered) PdfPane.schedule(s);
  },
  // 【追加 0.239】描画の頼み方の見分け (ページ・ページの画素数・向き・描く四角)
  // 【追加 0.240】次に頼む描画 (合わせ倍率・ページの置き方・描く四角)。render() と paint() で共用する
  plan(s: PdfSession, base: { width: number; height: number }) {
    const w = Math.max(100, PdfPane.stage.clientWidth - 32);
    // 【変更 0.978】全体・高さのときは、上下に浮かぶ部品 (操作盤・ページの帯) に覆われた高さを除く (FitInsets)
    const ins = s.fitMode === 'both' || s.fitMode === 'height' ? FitInsets.of(PdfPane.stage) : { top: 0, bottom: 0 };
    const h = Math.max(100, PdfPane.stage.clientHeight - 32 - ins.top - ins.bottom);
    const odd = (s.rot || 0) % 180 !== 0;
    const bw = odd ? base.height : base.width, bh = odd ? base.width : base.height;
    const fitScale = s.fitMode ? (s.fitMode === 'width' ? w / bw :
      s.fitMode === 'height' ? h / bh : Math.min(w / bw, h / bh)) : null;
    const drawScale = fitScale !== null ? fitScale : s.scale;
    const g = PdfPane.geometry(s, base, drawScale);
    return { fitScale, drawScale, g, region: g && PdfPane.region(g) };
  },
  requestKey(index: number, g: PdfGeom, rot: number, r: { x: number; y: number; w: number; h: number }) { return [index, g.pw, g.ph, rot, r.x, r.y, r.w, r.h].join(','); },
  // 描き足し・描き直しを頼む。動かしている間は待ち、止まって 0.12 秒で描く。
  // 描いている最中は頼まない (描き終えた paint() がもう一度確かめる)
  schedule(s: PdfSession) {
    if (s.renderOperation) return;
    clearTimeout(PdfPane.zoomTimer);
    PdfPane.zoomTimer = setTimeout(() => {
      if (PdfPane.current(s) && s.pdf) PdfPane.render(s, s.requestedIndex, { keepError: true });
    }, 120);
  },
  // PDF を描けなかったとき、ブラウザの表示に替えるか (TIFF は呼んだ側の <img> で出し直す)
  fail(s: PdfSession, error: any) {
    if (!PdfPane.current(s)) return;
    // 【追加 0.687】TIFF は標準PDFへ切り替えず、呼んだ側に今までの作り (<img>) で出し直してもらう
    if (s.tiff) {
      const t = s.tiff;
      devLog('PDFium で TIFF を窓で描けない (今までの作りで出す)', error);
      PdfPane.dispose();
      t.onFail(error);
      return;
    }
    PdfPane.release(s);
    const why = error && error.message ? error.message : '原因を確認できませんでした。';
    // 手動のパスワード取消では、利用者の意図に反して別方式を開かない。
    if (error && error.name !== 'PasswordCancelledError' &&
        PdfDisplay.fallback('native', s.token, 'PDFiumで表示できませんでした: ' + why)) return;
    PageBar.hide();
    PdfDisplay.failed(s.token, 'PDFiumで表示できませんでした: ' + why);   // 【追加 0.839】
    PdfPane.host.classList.add('pdf-notice');
    PdfPane.note.textContent = 'PDFを表示できませんでした。' + why +
      (PdfDisplay.nativeAvailable()
        ? ' ツールバーで表示方式を選び直すか、標準PDFビューワで開いてください。'
        : ' この環境では標準PDFビューワも無効です。');
    // 【修正 0.901】ファイルそのものを読めなくなっているとき (移動・削除・変更・USB やネットワークが切れた) は、「壊れているか、PDF ではありません」
    // ではなく、読めないことを出す (0.877 のレビューの R4)。PDFium の失敗の文からは見分けられないので、頭を読んで確かめる
    if (s.fileData.file) void goneErrorOf(s.fileData.file).then(gone => { if (gone && PdfPane.current(s)) PdfPane.note.textContent = failText('この PDF ファイル', gone); });
    updateNavState();
  },
  // 【変更 0.687】tiff を渡すと、TIFF を包んだ PDF (そのバイト列) を描く。PDF 固有の所 (パスワード・標準PDF・
  // 操作のモードの PDF の判定) は通らない
  async load(fileData: FileRec, token: number, tiff: TiffPaneSource | null = null) {
    PdfPane.dispose();
    if (!tiff) ViewMode.setPdfPage(null);   // 【追加 0.514】前の PDF の判定を持ち越さない (1 ページ目を描いたら決め直す)
    const keep = tiff && tiff.keep;
    const s: PdfSession = { token, fileData, request: 0, index: tiff ? tiff.pageIndex : 0, requestedIndex: tiff ? tiff.pageIndex : 0,
      scale: keep ? keep.scale : PdfPane.initialScale(tiff ? 'tiff' : 'pdf'), fitMode: keep ? keep.fitMode : PdfPane.initialFit(tiff ? 'image' : 'pdf'),   // 【変更 0.921】⚙ の「最初の倍率」(InitialFit)。100% のときは null (scale 1)
      tx: keep ? keep.tx : 0, ty: keep ? keep.ty : 0, rot: keep ? keep.rot : 0, closed: false, pdf: null, worker: null,
      loadingTask: null, renderTask: null, tail: Promise.resolve(),
      openOperation: null, renderOperation: null, shown: false, pageError: null,
      clearPageErrorOnSuccess: false, tiff };
    // 【追加 0.938】「最初の倍率」が自動で決めた合わせ方か (923-02)。1 ページ目の大きさが分かったところで、操作のモードと一緒に決め直す
    if (!tiff && !keep && PdfPane.initialIsAuto('pdf')) s.autoFit = true;
    PdfPane.session = s;
    PdfPane.host.style.display = 'flex';
    PdfPane.host.classList.add('pdf-notice');
    PdfPane.note.textContent = tiff ? 'TIFF を読み込み中…' : 'PDFを読み込み中…';
    PdfPane.refreshNativeLink();
    const url = AppState.previewUrl;
    const operation = s.openOperation = PdfAsync.operation(PdfAsync.OPEN_MS,
      'PDFの読み込みが30秒以内に終わりませんでした。');
    try {
      await operation.wait(window.ensurePdfJs());
      operation.check();
      if (!PdfPane.current(s)) return;
      if (!window.pdfjsLib) throw new Error('PDF描画ライブラリを読み込めませんでした。');
      s.worker = window.createPdfWorker();
      if (!s.worker) throw new Error('PDFの処理を開始できませんでした。');
      // isEvalSupported・cMapPacked・CMapReaderFactory は pdf.js (0.183 まで) の名残。PDFium の窓口 (src/pdfium/loader.ts) は読まない
      s.loadingTask = window.pdfjsLib.getDocument(tiff ? { data: tiff.data } : {
        url, worker: s.worker, isEvalSupported: false,
        cMapPacked: true, CMapReaderFactory: window.PdfCMapReaderFactory
      });
      // 【変更 0.212】取り消すときも updatePassword(null) で読み込み役に知らせる (コードレビュー_0209 の M4)。
      // 0.211 までは知らせずに先へ進み、読み込み役の中の待ちが PDF の中身を抱えたまま残っていた。
      s.loadingTask.onPassword = (updatePassword: (pw: string | null) => void, reason: number) => {
        if (!PdfPane.current(s) || s.tiff) { updatePassword(null); return; }   // 【変更 0.687】TIFF にパスワードは無い
        try {
          operation.check();
          // 利用者の入力待ちは読み込み時間に数えない。再入力でも残り時間を維持。
          operation.pause();
          let password;
          try {
            password = window.prompt(reason === 2 ? 'パスワードが違います。PDFのパスワードを入力してください。' : 'PDFのパスワードを入力してください。');
          } finally { operation.resume(); }
          if (password !== null && PdfPane.current(s)) updatePassword(password);
          else {
            operation.cancel(Object.assign(new Error('パスワード入力をキャンセルしました。'), { name: 'PasswordCancelledError' }));
            updatePassword(null);
          }
        } catch (e) { operation.cancel(e); try { updatePassword(null); } catch (e2) { ignored('片付けの失敗は次の表示に影響しない', e2); } }
      };
      const pdf = await operation.wait(s.loadingTask.promise);
      operation.check();
      if (!PdfPane.current(s)) return;
      s.pdf = pdf;
      operation.finish();
      s.openOperation = null;
      if (!s.tiff) PdfPane.loadOutline(s);   // 【追加 0.1061】しおりは裏で読む (描画を待たせない)
      if (!s.tiff) void PdfAttach.show(pdf, PdfPane.host, () => !PdfPane.current(s) || s.pdf !== pdf);   // 【追加 0.3341】添付ファイルも裏で
      if (s.tiff) await PdfPane.makeOverview(s);   // 【追加 0.687】全体像 (概観) (作れなくても窓で描けるので先へ進む)
      if (!PdfPane.current(s)) return;
      await PdfPane.render(s, s.tiff ? s.tiff.pageIndex : 0);
    } catch (err) {
      if (PdfPane.current(s)) PdfPane.fail(s, err);
    } finally {
      operation.finish();
      if (s.openOperation === operation) s.openOperation = null;
    }
  },
  // 【変更 0.166】ページの失敗の案内 (s.pageError) の扱いを codex 版に揃えた。
  // opts.keepError は、利用者の操作ではなく画面の大きさの変化で描き直すとき
  // (ResizeObserver) に立てる。自動の描き直しでは案内を消さず、利用者の操作
  // による描画が済んだときに消す (ここまでは 0.160 から同じ)。
  // 0.164 までは、この区別を「その回の描画が自動かどうか」だけで見ていた。
  // 利用者の操作 (再試行・ページ送り・拡大) の描画が終わる前に自動の描き直しが
  // 割り込むと、利用者の描画は取り消され、自動の描き直しが成功しても案内が
  // 残っていた。利用者の操作で描くときは「成功したら案内を消す」意図を
  // s.clearPageErrorOnSuccess に残し、割り込んだ自動の描き直しが引き継ぐ。
  // 意図は、描画の成功か、新しい失敗で片づける。
  render(s: PdfSession, index: number, opts: { keepError?: boolean } = {}) {
    if (!PdfPane.current(s) || !s.pdf) return Promise.resolve();
    if (!opts.keepError) s.clearPageErrorOnSuccess = true;
    if (!opts.keepError) s.autoFails = 0;   // 【追加 0.240】利用者の操作で描くときは、安全網の数を戻す
    s.requestedIndex = index;
    const request = ++s.request;
    // この描画が古くなったか (ほかのページへ移った、または後から次の描画を頼んだ)
    const stale = () => !PdfPane.current(s) || request !== s.request;
    if (s.renderOperation) s.renderOperation.cancel();
    if (s.renderTask) { try { s.renderTask.cancel(); } catch (e) { ignored('止める描画が既に終わっていることがある', e); } }
    // ページを描く本体 (待ちの後に呼ぶ)。失敗はどの段で起きたかを覚える
    const run = async () => {
      if (stale()) return;
      // 【変更 0.240】失敗は段階付きで覚える (コードレビュー_0239 の R1)
      let page, canvas, renderTask, failed = { phase: 'page', index };
      // 描き終えても残す案内。自動の描き直しで、引き継ぐ意図が無いときだけ。
      const retainedError = opts.keepError && !s.clearPageErrorOnSuccess ? s.pageError : null;
      const operation = s.renderOperation = PdfAsync.operation(PdfAsync.RENDER_MS,
        'PDFページの描画が30秒以内に終わりませんでした。');
      try {
        PdfPane.host.classList.add('pdf-notice');
        PdfPane.note.textContent = retainedError || 'ページを描画中…';
        page = await operation.wait(s.pdf.getPage(s.tiff ? 1 : index + 1));   // 【変更 0.687】TIFF は 1 ページの PDF
        operation.check();
        if (stale()) return;
        const base = page.getViewport({ scale: 1 });
        if (!(base.width > 0 && base.height > 0 && Number.isFinite(base.width) && Number.isFinite(base.height))) {
          throw new Error('PDFページ寸法が不正です。');
        }
        await PdfPane.ensureView();   // 【追加 0.235】画面の画素数が分かってから描く
        if (stale()) return;
        PdfPane.syncView();
        // 【変更 0.240】合わせ倍率・位置・描く四角は PdfPane.plan() で計算する (paint() の比較と同じ計算)
        // 【変更 0.160】合わせ表示の倍率は、描き終えるまで s.scale に書かない。
        // 0.159 までは描く前に書いていたため、寸法の違うページへ送って描画に
        // 失敗すると、画面に残った前のページと s.scale が食い違い、次の
        // ドラッグや拡大で前のページが別の大きさに跳んでいた。
        // 【変更 0.213】回しているとき (90・270 度) は、ページの幅と高さを入れ替えて合わせる
        // 【修正 0.859】ホイールで端から送ったページは、このページの寸法で上端・下端に合わせてから描く範囲を決める。
        //   0.858 までは前のページの寸法で決めた位置のまま描いたので、A4 縦から A3 横へ送ると、ページが画面の外にずれた (0.680 のレビュー 680-015)。
        const edge = s.edge; s.edge = null;
        if (edge && edge.index === index) {
          const at = pdfEdgeOffset(base, s.rot || 0, PdfPane.plan(s, base).drawScale, PdfPane.stage.clientWidth, PdfPane.stage.clientHeight, s.tx, edge.dir);
          s.tx = at.tx; s.ty = at.ty;
        }
        // 【修正 0.938】自動の合わせ方は、1 ページ目の大きさで操作のモードを決めてから選ぶ (923-02)。0.937 までは大きさが分かる前に
        // 決めたので、操作のモードが自動のときは横長の PDF も文書扱いで幅に合わせ、下が切れた
        if (s.autoFit && !s.shown && !s.tiff) {
          ViewMode.setPdfPage({ w: base.width, h: base.height });
          s.autoFit = false;
          if (s.fitMode) s.fitMode = PdfPane.defaultFit('pdf');
        }
        const { fitScale, drawScale, g, region } = PdfPane.plan(s, base);   // 0.240
        // 【変更 0.235】ページ全体の絵 (1,600 万画素まで) をやめ、見えている範囲だけを画面の画素ちょうどで描く。
        // 描いている間にドラッグされても、絵はページの左上からの位置で持つので、そのまま使える。
        // 【変更 0.239】今の位置 (s.tx・s.ty) で計算する。0.235 は合わせ表示のとき 0 に置き換えていたので、
        // 合わせ表示のままドラッグすると動かす前の真ん中を描き続けた (コードレビュー_0235 の R1)。
        // 真ん中に戻すのは fit() が合わせ直すときだけ
        if (region && g) failed = ({ phase: 'region', index, key: PdfPane.requestKey(index, g, s.rot || 0, region) } as any);
        // 【追加 0.687】TIFF を全体像 (概観) より細かくなく見るときは、PDFium に頼まず、全体像 (概観) からページ全体を作る
        const useOv = !!(region && g && PdfPane.overviewCovers(s, g));
        if (s.tiff && s.tiff.ovShown !== useOv) { s.tiff.ovShown = useOv; try { updateNavState(); } catch (e) { ignored('状態表示の更新の失敗は表示に影響しない', e); } }   // 【追加 0.866】
        if (region && g && useOv) {
          canvas = PdfPane.fromOverview(s, g);
          region.x = 0; region.y = 0; region.w = g.pw; region.h = g.ph;
        } else if (region && g) {
          canvas = document.createElement('canvas');
          canvas.width = region.w;
          canvas.height = region.h;
          renderTask = s.renderTask = page.renderRegion({ canvasContext: canvas.getContext('2d'),
            x: region.x, y: region.y, width: region.w, height: region.h,
            pageWidth: g.pw, pageHeight: g.ph, rotate: (s.rot || 0) / 90 });
          await operation.wait(renderTask.promise);
          operation.check();
          if (stale()) return;
        }
        if (s.buf?.canvas && s.buf.canvas !== canvas) s.buf.canvas.width = s.buf.canvas.height = 0;
        s.buf = { canvas: region && canvas ? canvas : null, x: region ? region.x : 0, y: region ? region.y : 0,
          w: region ? region.w : 0, h: region ? region.h : 0, pw: g ? g.pw : 0, ph: g ? g.ph : 0, rot: s.rot || 0 };
        s.base = { width: base.width, height: base.height };
        s.failed = null;
        s.autoFails = 0;
        if (PdfPane.view) PdfPane.view.canvas.setAttribute('aria-label', 'PDF ' + (index + 1) + 'ページ');
        canvas = null;
        // 描き終えたので合わせ表示の倍率を確定する。描いている間に利用者が
        // 拡大縮小した (fitMode が外れた) ときは、その倍率を上書きしない。
        if (fitScale !== null && s.fitMode) s.scale = drawScale;
        const changedPage = s.index !== index;
        s.index = index;
        // 【追加 0.514】自動のときの操作のモード。判定は ViewMode.setPdfPage。【変更 0.528】大きさも理由に出すので、判定が同じでも操作盤を更新する
        if (!s.shown) {
          if (!s.tiff) ViewMode.setPdfPage({ w: base.width, h: base.height });   // 【変更 0.687】TIFF は写真・画像のモード
          try { updateNavState(); } catch (e) { devLog('updateNavState', e); }
          // 【追加 0.978】全体・高さで開いたときは、覆われていない範囲の中央に置く (操作盤を出し直した後の高さで測る)
          if (s.fitMode && !s.tiff?.keep && s.tx === 0 && s.ty === 0) s.ty = s.fitTy = PdfPane.fitShift(s.fitMode);
          // 文書モードで開いたときは、ページの上端から読めるようにする (縦に収まらないとき)
          if (ViewMode.of(PdfPane.modeKey(s)) === 'doc' && !s.tiff?.keep) {   // 【変更 0.687】TIFF のページ送りは位置を引き継ぐ
            const ph = ((s.rot || 0) % 180 !== 0 ? base.width : base.height) * s.scale, H = PdfPane.stage.clientHeight;
            if (ph + 32 > H) s.ty = ph / 2 + 16 - H / 2;
          }
        }
        s.shown = true;   // 【追加 0.160】1 ページでも出せたか (下の catch を参照)
        // 自動の描き直しでは、読まれる前に失敗の案内を消さない。
        s.pageError = retainedError || null;
        s.clearPageErrorOnSuccess = false;
        PdfPane.host.classList.toggle('pdf-notice', !!s.pageError);
        PdfPane.applyTransform(s);
        PdfPane.note.textContent = s.pageError || (index + 1) + ' / ' + PdfPane.pageCount(s) + ' ページ · ' + Math.round(s.scale * 100) + '%';
        if (!s.pageSource) s.pageSource = { count: () => s.pdf ? PdfPane.pageCount(s) : 0,
          index: () => s.requestedIndex, label: (i: number) => String(i + 1),   // 【変更 0.463】描いている途中の次・前は、頼んだページから数える   // 【変更 0.462】TIFF と同じ書き方 (札「ページ」と「/ 総数」は帯が出す)
          go: (i: number) => {
            if (!PdfPane.current(s) || !s.pdf || i < 0 || i >= PdfPane.pageCount(s)) return;
            // 【追加 0.687】TIFF はページを包み直して開き直す (見え方は引き継ぐ)
            if (s.tiff) { if (i !== s.index) { s.requestedIndex = i; PageBar.update(); s.tiff.go(i); } return; }
            PdfPane.render(s, i); PageBar.update();
          } };   // 【変更 0.463】頼んだ番号を帯にすぐ出す
        if (PageBar.src !== s.pageSource) PageBar.attach(s.pageSource);
        else if (changedPage) PageBar.update();
        if (changedPage && LayerPanel.open && LayerPanel.outline()) LayerPanel.renderOutline();   // 【追加 0.1061】今のページの印を動かす
      } catch (err) {
        if (renderTask) { try { renderTask.cancel(); } catch (e) { ignored('止める描画が既に終わっていることがある', e); } }
        if (stale() || errName(err) === 'RenderingCancelledException') {
          // 新しい描画に置き換わっただけ。何もしない。
        } else if (!s.shown || errName(err) === 'PdfEngineHung') {
          // 【変更 0.200】描画エンジンが止まって起こし直した PDF は、もう PDFium では描けないので、
          // 1 ページ目が出る前と同じく標準PDF表示へ切り替える。
          s.clearPageErrorOnSuccess = false;
          PdfPane.fail(s, err);
        } else {
          // 【変更 0.160】すでにページを出せている文書では、1 ページの失敗
          // (壊れたページへの送り、重い図面の拡大で描画が 30 秒を超えた等)
          // で文書ごと手放さない。codex 0.159 はここでも fail() を呼び、
          // 開いている文書を捨てて標準PDFへ切り替えていた (見ていた位置も
          // 失われる)。直前のページを出したまま理由を添え、ページ送りや
          // 拡大はそのまま続けられるようにする。次の描き直しは表示中の
          // ページに対して行う (失敗したページを描き直し続けない)。
          // 【変更 0.166】描いている間に変わった倍率を、残したページにも
          // 当て直す (codex 版から)。
          s.clearPageErrorOnSuccess = false;
          s.requestedIndex = s.index;
          // 【追加 0.697】帯の番号と前後のボタンも表示中のページへ戻す。0.680 までは頼んだページ (2) のまま残った (0.653 のレビューの X40)
          if (PageBar.src === s.pageSource) PageBar.update();
          // 【変更 0.239】失敗した頼み方だけを覚え、paint() からの同じ頼み直しをしない。0.235 は真偽値で
          // 描き足しを一切止めていたので、ページ送りの失敗の後、表示中のページの描き足しまで止まった (R2)
          s.failed = failed;
          if (opts.keepError) s.autoFails = (s.autoFails || 0) + 1;   // 【追加 0.240】安全網
          PdfPane.applyTransform(s);
          s.pageError = (index + 1) + ' ページを表示できませんでした。' +
            (errMessage(err) || '') + ' 表示中は ' + (s.index + 1) + ' ページです。';
          PdfPane.host.classList.add('pdf-notice');
          PdfPane.note.textContent = s.pageError;
          console.error('PDF page:', err);
        }
      } finally {
        operation.finish();
        if (s.renderOperation === operation) s.renderOperation = null;
        if (s.renderTask === renderTask) s.renderTask = null;
        if (canvas) canvas.width = canvas.height = 0;
        // 【追加 0.235】描いている間に動かされて、まだ足りない所が見えていれば描き足しを頼む
        if (!stale() && !s.renderOperation && s.base) PdfPane.paint(s);
        try { if (page) page.cleanup(); } catch (e) { ignored('片付けの失敗は次の表示に影響しない', e); }
      }
    };
    s.tail = s.tail.then(run, run);
    return s.tail;
  },
  fit(mode: string | null) {   // ページを枠に合わせる (mode は幅・高さ・全体)
    const s = PdfPane.session;
    if (s?.pdf) { clearTimeout(PdfPane.zoomTimer); s.tx = 0; s.fitMode = mode; s.ty = s.fitTy = PdfPane.fitShift(mode); PdfPane.render(s, s.requestedIndex); }   // 【変更 0.978】縦は覆われていない範囲の中央
  },
  // 【追加 0.978】全体・高さで合わせたときの縦のずらし (上下に浮かぶ部品に覆われていない範囲の中央に置く)
  fitShift(mode: string | null | undefined): number {
    if (mode !== 'both' && mode !== 'height' || !PdfPane.stage) return 0;
    const ins = FitInsets.of(PdfPane.stage);
    return (ins.top - ins.bottom) / 2;
  },
  // 【追加 0.194】開いたときの合わせ方。縦長の表示領域 (縦置きのタブレットなど) では
  // ページ全体に合わせると文字が小さくなるので、幅に合わせて縦に送って読む。
  // 【追加 0.921】開いたときの合わせ方。⚙ の「最初の倍率」(InitialFit) に従う。自動なら defaultFit (0.920 までと同じ)、100% なら null (scale 1 のまま)
  // 【変更 0.921】前のファイルを引き継ぐ (keep) ときは InitialFit.pick が決める。kind が 'image' のときは TIFF
  initialFit(kind: string): string | null {
    const m = InitialFit.pick(kind === 'image' ? 'tiff' : kind).mode;
    if (m === 'auto') return PdfPane.defaultFit(kind);
    return m === '1' || m === 'scale' ? null : m;
  },
  // 【変更 0.938】「標準PDFビューワで開く ↗」のリンクを、今のファイルと ⚙ の設定で作る (load から分けた。⚙「標準PDFのツールバー」を
  // 変えたときにも呼ぶ。Fable レビュー B4: 0.937 までは開いたときに 1 回だけ作り、設定を変えても開き直すまで古いままだった)
  refreshNativeLink() {
    const s = PdfPane.session;
    const nativeLink = document.getElementById('pdf-native') as HTMLAnchorElement | null;
    if (!s || !nativeLink) return;
    nativeLink.hidden = !!s.tiff || !PdfDisplay.nativeAvailable();
    if (nativeLink.hidden) return;
    const base = AppState.previewUrl || '';
    nativeLink.href = NativePdfBar.url(base);   // 【変更 0.918】ツールバーを隠すときは別のタブでも隠す
    // 【修正 0.924】全体で開くときは、埋め込みの標準PDFと同じく 1 ページ目の大きさで幅か高さかを決める。別のタブは今の窓とほぼ同じ大きさで開くので、
    // 窓の内側の大きさと比べる。0.923 までは大きさを渡さず、横長のページでも高さに合わせた (921-03)。測り終わるまでは大きさ無しの開き方
    void (async () => {   // 【変更 0.1247】.then を await に (J7)
      let fit;
      try { fit = await PdfFacts.nativeFit(fileOf(s.fileData), window.innerWidth, window.innerHeight); }
      catch (e) { ignored('測れなければ大きさ無しの開き方のまま', e); return; }
      if (fit !== undefined && PdfPane.current(s) && !nativeLink.hidden) nativeLink.href = NativePdfBar.url(base, fit);
    })();
  },
  // 【追加 0.938】最初の倍率が自動 (前のファイルを引き継ぐで自動に当たったときも含む) か
  initialIsAuto(kind: string): boolean {
    return InitialFit.pick(kind).mode === 'auto';
  },
  initialScale(kind: string): number {   // 最初に開くときの倍率
    const p = InitialFit.pick(kind);
    return p.mode === 'scale' ? Math.max(0.05, Math.min(40, p.scale)) : 1;
  },
  defaultFit(kindIn?: string): string {   // 【変更 0.687】kindIn: 'pdf' か 'image' (TIFF)。省くと表示中のもの
    const kind = kindIn || PdfPane.modeKey(PdfPane.session);
    const st = PdfPane.stage;
    const w = st ? st.clientWidth : 0, h = st ? st.clientHeight : 0;
    // 【追加 0.514】文書モードで開くときは幅に合わせ、ホイールでページを読み進められるようにする
    if (ViewMode.of(kind) === 'doc') return 'width';
    return (w > 0 && h > 0 && w < h * 0.85) ? 'width' : 'both';
  },
  // 【変更 0.235】CSS の transform で canvas を動かすのをやめ、canvas の中に描き直す (paint)
  applyTransform(s: PdfSession) {
    PdfPane.paint(s);
  },
  // 【追加 0.213】90 度ずつ回す (d = 90 で右へ、-90 で左へ)。ページを送っても向きは保つ。
  // 回したら全体に合わせて描き直す (描く画素の数は回す前と同じ)
  rotateBy(d: number) {
    const s = PdfPane.session;
    if (!s || !s.pdf || !PdfPane.current(s)) return;
    s.rot = ((((s.rot || 0) + d) % 360) + 360) % 360;
    PdfPane.applyTransform(s);
    PdfPane.fit('both');
  },
  // 【追加 0.514】文書モードのホイール: ページの中を上下 (Shift で左右) に動かす。ページの端まで来て、さらに同じ向きに
  // 回したら (1 ノッチほど)、次 / 前のページの上端 / 下端から出す。ファイルの端は越えない (次のファイルへは移らない)
  over: 0, overAt: 0,
  // ページを動かす。端まで来て続けて回したら、次・前のページへ移る
  scrollBy(dx: number, dy: number) {
    const s = PdfPane.session;
    if (!s || !s.pdf || !s.base || !PdfPane.current(s)) return;
    const W = PdfPane.stage.clientWidth, H = PdfPane.stage.clientHeight, M = 16;
    const odd = (s.rot || 0) % 180 !== 0;
    const pw = (odd ? s.base.height : s.base.width) * s.scale, ph = (odd ? s.base.width : s.base.height) * s.scale;
    const lim = (size: number, view: number) => size + 2 * M <= view ? [0, 0] : [view / 2 - M - size / 2, size / 2 + M - view / 2];   // ずらせる範囲 (ページが収まるなら動かさない)
    const [x0, x1] = lim(pw, W), [y0, y1] = lim(ph, H);
    const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));   // v を a 〜 b に収める
    const ty = s.ty - dy, tx = s.tx - dx;
    s.tx = clamp(tx, x0, x1);
    const ny = clamp(ty, y0, y1);
    const now = Date.now();
    if (now - PdfPane.overAt > 600 || Math.sign(PdfPane.over) !== Math.sign(dy)) PdfPane.over = 0;
    PdfPane.overAt = now;
    if (dy && ny === s.ty && ny !== ty) {   // もう端にいて、さらに同じ向き
      PdfPane.over += dy;
      const n = PdfPane.pageCount(s), i = s.requestedIndex + (dy > 0 ? 1 : -1);
      if (Math.abs(PdfPane.over) >= 100 && i >= 0 && i < n) {
        PdfPane.over = 0;
        s.ty = dy > 0 ? y1 : y0;   // 次のページは上端、前のページは下端から
        s.edge = { index: i, dir: dy > 0 ? 1 : -1 };   // 【追加 0.859】寸法の違うページは、描く前にそのページの寸法で合わせ直す (render)
        if (s.pageSource) s.pageSource.go(i); else PdfPane.render(s, i);
        return;
      }
    }
    s.ty = ny;
    PdfPane.applyTransform(s);
  },
  endDrag() {   // つかんで動かす操作の終わり
    const drag = PdfPane.drag;
    PdfPane.drag = null;
    PdfPane.stage.classList.remove('is-dragging');
    if (drag && PdfPane.stage.hasPointerCapture(drag.id)) PdfPane.stage.releasePointerCapture(drag.id);
  },
  // 拡大縮小 (0.05〜8 倍)。x・y を中心にする
  zoom(factor: number, x = 0, y = 0) {
    const s = PdfPane.session;
    if (!s || !s.pdf || !PdfPane.current(s)) return;
    // 【修正 0.948】範囲 (0.05〜8 倍) の外へさらに出る操作だけを止める (写真の 0.943 の 939-02 と同じ決まり)。0.946 までは操作の後の倍率を
    // 範囲に収めたので、幅に合わせて 8 倍を超えていた小さなページ (幅 100 pt で 13.7 倍) を「拡大」すると 8 倍に縮んだ
    let next = s.scale * factor;
    if (!Number.isFinite(next) || !(next > 0)) return;
    if (factor > 1 && next > 8) { if (s.scale >= 8) return; next = 8; }
    if (factor < 1 && next < 0.05) { if (s.scale <= 0.05) return; next = 0.05; }
    const ratio = next / s.scale;
    s.tx = x - (x - s.tx) * ratio;
    s.ty = y - (y - s.ty) * ratio;
    s.scale = next;
    s.fitMode = null;
    PdfPane.applyTransform(s);
    // ホイール連打中は表示変換だけを即時反映し、停止後に鮮明に再描画する。
    clearTimeout(PdfPane.zoomTimer);
    PdfPane.zoomTimer = setTimeout(() => {
      if (PdfPane.current(s)) PdfPane.render(s, s.requestedIndex);
    }, 100);
  },
  actual() {   // 100% の大きさにする
    const s = PdfPane.session;
    if (s?.pdf) { clearTimeout(PdfPane.zoomTimer); s.tx = s.ty = 0; s.fitMode = null; s.scale = 1; PdfPane.render(s, s.requestedIndex); }
  },
  // =============================================================================
  // 【追加 0.687】TIFF の全体像 (概観) (PDFiumでTIFFを窓だけ描く_案2の検討_0609.md の段階 2)
  //   PDFium は描くたびに画像を全部復号し直すので、縮めて全体を見るたびに頼むと、A1 の G4 で 0.4〜1.4 秒かかる。
  //   開いたときにページ全体を 1 回だけ縮めて描き (全体に合わせた大きさの 2 倍、TIFF_OVERVIEW_PIXELS まで)、
  //   それより細かく見ないあいだは、この絵から作る。細かく見るときだけ、見えている範囲を PDFium に頼む。
  //   ストリップが画面で端数の画素になると細い線が消えるので、描く倍率はストリップの境にそろえ (k / RowsPerStrip)、
  //   全体像 (概観) より大きくなった分はキャンバスで縮める。大きな図面 (A0・600 dpi で 5.6 億画素) でも持ちきれるよう、上げた倍率の絵は横長の帯
  //   (TIFF_OVERVIEW_BAND_PIXELS) ごとに描いてはすぐ縮める。上げた絵の画素数の合計が TIFF_OVERVIEW_WORK_PIXELS を
  //   超えるときは上げずに描く (細い線が薄くなることがある)。
  // =============================================================================
  async makeOverview(s: PdfSession) {
    const t = s.tiff;
    if (!t || !s.pdf) return;
    let band: HTMLCanvasElement | null = null;
    try {
      const page = await s.pdf.getPage(1);
      const base = page.getViewport({ scale: 1 });
      const W = base.width, H = base.height;
      const st = PdfPane.stage, dpr = window.devicePixelRatio || 1;
      const sw = Math.max(320, st?.clientWidth || 1280) - 32, sh = Math.max(240, st?.clientHeight || 800) - 32;
      // 回したときも全体に合わせられるよう、縦横を入れ替えた合わせ方の大きい方で決める
      const fit = Math.max(Math.min(sw / W, sh / H), Math.min(sw / H, sh / W)) * dpr;
      const want = Math.min(1, fit * 2, Math.sqrt(TIFF_OVERVIEW_PIXELS / (W * H)));
      // PDFium はストリップ 1 本ずつを画面の画素に合わせて置くので、ストリップが画面で端数の画素になると、細い線が
      // 消えたり濃くなったりする。ストリップがちょうど整数の画素 (k 画素) になる倍率 k / RowsPerStrip で描けば起きない
      // (0.685 の測り: 2 行ストリップを 0.5 倍、4 行・8 行を 0.25 倍で描くと、1 本のストリップで描いたものと同じ)。
      // その倍率が全体像 (概観) より大きいときは、1/n (n は整数) に縮めて全体像 (概観) にする (帯の継ぎ目も画素の境にそろう)
      let rs = want;
      const r = t.stripRows;
      if (r > 0 && r * want < 256) rs = Math.max(1, Math.round(want * r)) / r;
      if (W * H * rs * rs > TIFF_OVERVIEW_WORK_PIXELS) rs = want;   // 上げると重すぎる: そのまま描く (細い線が薄くなることがある)
      const n = Math.max(1, Math.ceil(rs / want - 1e-9));
      const rw = Math.max(1, Math.round(W * rs)), rh = Math.max(1, Math.round(H * rs));
      const ow = Math.max(1, Math.ceil(rw / n)), oh = Math.max(1, Math.ceil(rh / n));
      const ovc = document.createElement('canvas');
      ovc.width = ow; ovc.height = oh;
      const og = ovc.getContext('2d');
      if (!og) return;
      og.imageSmoothingQuality = 'high';
      // 帯ごとに描いて縮める (一度に持つのは 1 本の帯だけ。PDFium は帯に掛からないストリップを復号しない)
      const rows = Math.max(n, Math.floor(TIFF_OVERVIEW_BAND_PIXELS / rw / n) * n);
      band = document.createElement('canvas');
      for (let y = 0; y < rh; y += rows) {
        const bh = Math.min(rows, rh - y);
        if (band.width !== rw || band.height !== bh) { band.width = rw; band.height = bh; }
        const bg = band.getContext('2d');
        if (!bg) return;
        await page.renderRegion({ canvasContext: bg, x: 0, y, width: rw, height: bh, pageWidth: rw, pageHeight: rh }).promise;
        if (!PdfPane.current(s) || s.tiff !== t) return;
        og.drawImage(band, 0, 0, rw, bh, 0, y / n, rw / n, bh / n);
      }
      t.overview = ovc;
    } catch (e) {
      devLog('TIFF の全体像 (概観) を作れない (窓だけで描く)', e);
    } finally {
      if (band) band.width = band.height = 0;
    }
  },
  // 今の見え方 (ページを pw×ph 画素で描く) が、全体像 (概観) の細かさに収まるか
  overviewCovers(s: PdfSession, g: PdfGeom) {
    const ov = s.tiff && s.tiff.overview;
    if (!ov) return false;
    const odd = (s.rot || 0) % 180 !== 0;
    return g.pw <= (odd ? ov.height : ov.width) + 0.5 && g.ph <= (odd ? ov.width : ov.height) + 0.5;
  },
  // 全体像 (概観) から、ページ全体を pw×ph 画素 (回した向き) で作る
  fromOverview(s: PdfSession, g: PdfGeom) {
    const ov = must(s.tiff && s.tiff.overview, '全体像 (概観)');
    const rot = s.rot || 0, odd = rot % 180 !== 0;
    const c = document.createElement('canvas');
    c.width = g.pw; c.height = g.ph;
    const x = c.getContext('2d');
    if (!x) throw new Error('TIFF を描く canvas が使えません。');
    x.fillStyle = '#fff';
    x.fillRect(0, 0, g.pw, g.ph);
    x.imageSmoothingQuality = 'high';
    x.translate(g.pw / 2, g.ph / 2);
    x.rotate(rot * Math.PI / 180);
    const w = odd ? g.ph : g.pw, h = odd ? g.pw : g.ph;
    x.drawImage(ov, -w / 2, -h / 2, w, h);
    return c;
  },
  // 【追加 0.687】印刷する絵 (TIFF を窓で描いているとき)。表示の向きで、2400 万画素・一辺 16,384 画素までに描いて PNG にする
  async printImage(): Promise<{ src: string; w: number; h: number } | null> {
    const s = PdfPane.session;
    if (!s || !s.tiff || !s.pdf || !s.base || !PdfPane.current(s)) return null;
    const W = s.base.width, H = s.base.height;
    const k = Math.min(1, Math.sqrt(PRINT_IMAGE_PIXELS / (W * H)), PRINT_IMAGE_SIDE_PX / W, PRINT_IMAGE_SIDE_PX / H);
    const rot = s.rot || 0, odd = rot % 180 !== 0;
    const pw = Math.max(1, Math.round((odd ? H : W) * k)), ph = Math.max(1, Math.round((odd ? W : H) * k));
    const c = document.createElement('canvas');
    c.width = pw; c.height = ph;
    try {
      const x = c.getContext('2d');
      if (!x) throw new Error('印刷する画像を作れませんでした (canvas が使えません)。');
      const page = await s.pdf.getPage(1);
      await page.renderRegion({ canvasContext: x, x: 0, y: 0, width: pw, height: ph, pageWidth: pw, pageHeight: ph, rotate: rot / 90 }).promise;
      const blob: Blob | null = await new Promise(res => c.toBlob(res, 'image/png'));
      if (!blob) throw new Error('印刷する画像を作れませんでした (画像が大きすぎます)。');
      return { src: URL.createObjectURL(blob), w: pw, h: ph };
    } finally { c.width = c.height = 0; }
  }
};

export const pdfResizeObserver = new ResizeObserver(() => {
  clearTimeout(PdfPane.resizeTimer);
  const s = PdfPane.session;
  if (s?.pdf && s.fitMode) PdfPane.resizeTimer = setTimeout(() => {
    if (PdfPane.current(s)) PdfPane.render(s, s.requestedIndex, { keepError: true });   // 【変更 0.166】
  }, 150);
});
// 【追加 0.978】操作盤などの覆う部品が変わったら、全体・高さで見ているページを合わせ直す (縦の位置も覆われていない範囲の中央へ)
let pdfInsetsKey = '';
FitInsets.watch(() => {
  const s = PdfPane.session;
  if (!s || !s.pdf || !PdfPane.stage || !PdfPane.stage.offsetParent || (s.fitMode !== 'both' && s.fitMode !== 'height')) return;
  const ins = FitInsets.of(PdfPane.stage), key = Math.round(ins.top) + ',' + Math.round(ins.bottom);
  if (key === pdfInsetsKey) return;
  // 【修正 0.994】縦に動かしていない (ty が合わせたときのずらし fitTy のまま) ときだけ、中央へ置き直す (0.994 のレビュー R5)。
  //   0.978〜0.993 は横が 0 なら、縦に動かした位置も戻した
  pdfInsetsKey = key;
  if (s.tx === 0 && Math.abs(s.ty - (s.fitTy ?? 0)) <= 1) s.ty = s.fitTy = PdfPane.fitShift(s.fitMode);
  if (PdfPane.current(s)) PdfPane.render(s, s.requestedIndex, { keepError: true });
});


export const PdfFocus = {
  handed: false, timer: null as ReturnType<typeof setTimeout> | null, steals: 0, since: 0,
  enabled() { return (document.getElementById('pdf-key-priority') as HTMLInputElement).checked && pageEl('view-native').style.display === 'flex'; },   // キーの操作をビューワーで受ける設定で、ブラウザーの PDF 表示が見えているか
  reclaim() {   // キーの入力先をブラウザーの PDF 表示から取り戻す
    if (!PdfFocus.enabled() || PdfFocus.handed || !document.hasFocus()) return;
    const frame = document.getElementById('view-doc');
    if (!frame || document.activeElement !== frame) return;
    const now = Date.now();
    if (now - PdfFocus.since >= 1000) { PdfFocus.since = now; PdfFocus.steals = 0; }
    if (++PdfFocus.steals > 5) return;
    frame.blur();
    const pane = pageEl('content-pane');
    pane.setAttribute('tabindex', '-1'); pane.focus({ preventScroll: true });
  },
  schedule() { clearTimeout(PdfFocus.timer); PdfFocus.timer = setTimeout(PdfFocus.reclaim, 0); }   // 取り戻しを少し後に行う
};
export const PDF_KEY_PRIORITY_KEY = 'edeliv-pdf-key-priority';
export const PdfDisplay = {
  KEY: 'edeliv-pdf-display',
  mode: 'pdfjs', activeMode: null as string | null, attempt: null as { file: Blob; tried: Set<string>; reason?: string; failed?: boolean } | null,   // 【変更 0.839】reason: 自動で切り替えた理由、failed: どの方式でも出せなかった
  isPdf(f: FileRec | null | undefined) { return !!(f?.file && /\.pdf$/i.test(f.name)); },
  // 【追加 0.542】#view-doc は sandbox の無い iframe なので、種類を application/pdf に固定した Blob を渡す。ファイルの種類が空のとき、ブラウザが中身から HTML と見なさないように
  pdfBlob(file: Blob) { return file.slice(0, file.size, 'application/pdf'); },
  // 【追加 0.542】中身が PDF か。PDF の読み手は前に余分なバイトがあっても開くので、先頭 1024 バイトの中の %PDF- を見る。読めないときは true (固定した種類で開いて、ブラウザに任せる)
  async looksPdf(file: Blob) {
    try {
      const b = new Uint8Array(await file.slice(0, 1024).arrayBuffer());
      for (let i = 0; i + 5 <= b.length; i++) if (b[i] === 0x25 && b[i + 1] === 0x50 && b[i + 2] === 0x44 && b[i + 3] === 0x46 && b[i + 4] === 0x2D) return true;
      return false;
    } catch { return true; }
  },
  nativeAvailable() { return navigator.pdfViewerEnabled !== false; },   // ブラウザーに PDF の表示があるか
  init() {   // 保存した表示の方式を読む
    try {
      const current = localStorage.getItem(PdfDisplay.KEY);
      if (current === 'native' || current === 'pdfjs') PdfDisplay.mode = current;
      else {
        const legacy = localStorage.getItem('edeliv-viewer-pdf-mode');
        if (legacy === 'builtin' || legacy === 'pdfjs') {
          PdfDisplay.mode = legacy === 'builtin' ? 'native' : 'pdfjs';
          localStorage.setItem(PdfDisplay.KEY, PdfDisplay.mode);
        }
      }
    } catch (e) { ignored('保存できない環境でも今のセッションは使える', e); } // 保存不可の環境でも現在のセッションは使える。
  },
  begin(fileData: FileRec, options: any = {}) {   // options: showPreview のもの (pdfAttempt・pdfMode)
    if (!PdfDisplay.isPdf(fileData)) {
      PdfDisplay.activeMode = null;
      PdfDisplay.attempt = null;
      return;
    }
    const inherited = options.pdfAttempt;
    const attempt = inherited && inherited.file === fileData.file
      ? inherited : { file: fileData.file, tried: new Set<string>() };
    const mode = options.pdfMode || PdfDisplay.mode;
    PdfDisplay.attempt = attempt;
    PdfDisplay.activeMode = mode;
    attempt.tried.add(mode);
  },
  update() {   // 表示の方式のボタンを今のファイルに合わせる
    const visible = PdfDisplay.isPdf(AppState.files[AppState.currentIndex]);
    const mode = PdfDisplay.activeMode || PdfDisplay.mode;
    pageEl('tb-pdf-mode').hidden = !visible;
    pageEl('tb-pdf-js').setAttribute('aria-pressed', String(mode === 'pdfjs'));
    pageEl('tb-pdf-native').setAttribute('aria-pressed', String(mode === 'native'));
  },
  // 【追加 0.839】下の状態表示に出す、いまの表示の経路 (改良案 U18)。選んだ方式と違う方式で出しているときは自動で切り替えたもの
  route(f: FileRec) {
    if (!PdfDisplay.isPdf(f) || !PdfDisplay.attempt || PdfDisplay.attempt.file !== f.file) return null;
    // どの方式でも出せなかったときは、経路ではなく出せなかったことを出す (0723 L1)
    if (PdfDisplay.attempt.failed) return { label: '表示できませんでした', warn: true, title: (PdfDisplay.attempt.reason ? PdfDisplay.attempt.reason + ' ' : '') + 'PDFium でも標準PDF でも表示できませんでした' };
    const mode = PdfDisplay.activeMode || PdfDisplay.mode;
    const name = mode === 'native' ? '標準PDF' : 'PDFium';
    const auto = mode !== PdfDisplay.mode;
    const why = auto && PdfDisplay.attempt.reason ? PdfDisplay.attempt.reason + ' ' : '';
    return { label: name + (auto ? ' (自動で切り替え)' : ''), warn: auto, copy: mode === 'native' && NativePdfBar.shown(),   // 【追加 0.918】【変更 0.938】Firefox では設定にかかわらずツールバーが出る (B5)
      title: (auto ? why + '選んでいる方式 (' + (PdfDisplay.mode === 'native' ? '標準PDF' : 'PDFium') + ') では出せなかったため、' + name + 'で表示しています。'
        : name + 'で表示しています。') + '右下の操作盤の「見る(PDFium)」「検索・印刷(標準)」で切り替えられます' };
  },
  // 【追加 0.918】標準PDFのツールバーを出して表示したとき、写しであることをトーストで 1 回だけ知らせる (開き直すまで。作者の依頼)。
  // 状態表示にはいつも出す (route の copy)
  copyNoticed: false,
  copyNotice() {   // 写しを表示していることを 1 度だけ知らせる
    if (!NativePdfBar.shown() || PdfDisplay.copyNoticed) return;   // 【変更 0.938】B5
    PdfDisplay.copyNoticed = true;
    showToast('表示しているのは PDF の写しです。ツールバーで手書きなどを書き込んでも、元のファイルは変わりません。', 'info');
  },
  // 【追加 0.839】どの方式でも出せなかったとき (失敗の案内を出す所が呼ぶ)
  failed(token: number, reason?: string) {
    const a = PdfDisplay.attempt;
    if (isPreviewStale(token) || !a) return;
    a.failed = true;
    if (reason) a.reason = reason;
    try { updateNavState(); } catch (e) { ignored('状態表示の更新の失敗は表示に影響しない', e); }
  },
  // 【追加 0.866】TIFF を窓で描いているときの経路 (下の状態表示に出す)。窓で描いていなければ null
  tiffPaneRoute(f: FileRec) {
    const s = PdfPane.session;
    if (!s || !s.tiff || s.fileData !== f) return null;
    return s.tiff.ovShown
      ? { label: 'TIFF (全体像で表示中)', title: '縮めて見ている間は、先に作った全体像 (概観) を出しています。拡大すると、見えている範囲を PDFium で細かく描き直します' }
      : { label: 'TIFF (精細表示)', title: '見えている範囲だけを PDFium で細かく描いています (大きな TIFF をすばやく開くため)' };
  },
  // 【追加 0.918】⚙ の「標準PDFのツールバー」を変えたとき、いま出ている標準PDFを表示し直す (#toolbar=0 の有無を変えるため)。
  // iframe へ中身を入れるのは doc の表示の 1 か所だけにしておく (invariants の試験) ので、同じファイルを表示し直す。
  // 読み直すので、見ていたページの位置は先頭に戻る
  reshowNative() {
    PdfPane.refreshNativeLink();   // 【追加 0.938】PDFium の画面の「標準PDFビューワで開く ↗」も今の設定で作り直す (Fable レビュー B4)
    if (PdfDisplay.activeMode !== 'native' || !PdfDisplay.isPdf(AppState.files[AppState.currentIndex])) return;
    if (pageEl('view-native').style.display !== 'flex') return;
    void showPreview(AppState.currentIndex, { force: true, pdfMode: 'native' });
  },
  select(mode: string) {   // 表示の方式を替えて保存する
    if (!['pdfjs', 'native'].includes(mode)) return;
    PdfDisplay.mode = mode;
    try { localStorage.setItem(PdfDisplay.KEY, mode); } catch (e) { ignored('保存できない環境でも今のセッションは使える', e); }
    if (PdfDisplay.isPdf(AppState.files[AppState.currentIndex])) showPreview(AppState.currentIndex, { force: true });
    else PdfDisplay.update();
  },
  fallback(mode: string, token: number, reason: string) {   // 表示できないとき、もう一方の方式で開き直す
    const attempt = PdfDisplay.attempt;
    const fileData = AppState.files[AppState.currentIndex];
    if (isPreviewStale(token) || !attempt || !fileData || attempt.file !== fileData.file ||
        attempt.tried.has(mode) || (mode === 'native' && !PdfDisplay.nativeAvailable())) return false;
    attempt.tried.add(mode);
    attempt.reason = reason;   // 【追加 0.839】下の状態表示のツールチップに出す
    showToast(reason + (mode === 'native' ? ' 標準PDFで表示を試みます。' : ' PDFiumで表示を試みます。'), 'warn');
    // 保存した選択は変えず、同じ表示の救済では各方式を1回だけ試す。
    showPreview(AppState.currentIndex, { force: true, pdfAttempt: attempt, pdfMode: mode });
    return true;
  }
};
