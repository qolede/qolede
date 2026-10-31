import { devLog, ignored } from '../common/ignore';   // 【追加 0.562】
import { pageEl, showToast } from './00-prelude';
import { ViewMode } from './00-view-mode';   // 【追加 0.514】
import { AppState } from './02-app-state';
import { showPreview } from './07-show-preview';
import { PageBar } from './16-layers-pages';
import { updateNavState } from './18-nav-status';
import type { FileRec } from './02-file-rec';
import type { PageSource } from './16-layers-pages';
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
/** 表示中の PDF 1 つ分 (pdf・worker・loadingTask・renderTask は pdf.js と同じ形の窓口のもの。src/pdfium/loader.ts) */
export interface PdfSession {
  token: number; fileData: FileRec; request: number; index: number; requestedIndex: number; scale: number;
  fitMode: string | null; tx: number; ty: number; rot: number; closed: boolean;
  pdf: any; worker: any; loadingTask: any; renderTask: any; tail: Promise<unknown>;
  openOperation: PdfOperation | null; renderOperation: PdfOperation | null; shown: boolean; pageError: string | null;
  clearPageErrorOnSuccess: boolean;
  buf?: PdfBuf | null; base?: { width: number; height: number } | null;
  failed?: { phase: string; index: number; key?: string } | null; autoFails?: number; pageSource?: PageSource;
}
/** 表示領域いっぱいの canvas (dev は devicePixelContentBox で測った画面の画素) */
interface PdfView {
  canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; cssW: number; cssH: number;
  dev: { w: number; h: number; cssW: number; cssH: number } | null; ro: ResizeObserver | null; ready: Promise<unknown> | null;
}
export function isPreviewStale(token: number) {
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
  operation(ms: number, message: string): PdfOperation {
    let reason: Error | null = null, rejectStop: (e: any) => void, timer: ReturnType<typeof setTimeout> | null = null;
    let remaining = ms, deadline = 0, paused = false, finished = false;
    const stopped = new Promise((_, reject) => { rejectStop = reject; });
    stopped.catch(() => {});
    const cancel = (error = new Error('表示が切り替わりました。')) => {
      if (reason) return;
      reason = error;
      clearTimeout(timer);
      rejectStop(error);
    };
    const arm = () => {
      if (reason || finished || paused) return;
      deadline = Date.now() + remaining;
      timer = setTimeout(() => cancel(new Error(message)), remaining);
    };
    arm();
    return {
      cancel,
      check() { if (reason) throw reason; },
      wait<T>(value: T | PromiseLike<T>) { return Promise.race([Promise.resolve(value), stopped]) as Promise<T>; },
      pause() {
        if (reason || finished || paused) return;
        remaining = Math.max(0, deadline - Date.now());
        paused = true;
        clearTimeout(timer);
      },
      resume() {
        if (reason || finished || !paused) return;
        paused = false;
        arm();
      },
      finish() { finished = true; clearTimeout(timer); }
    };
  },
  release(task: any, worker: any) {
    // 通常は文書の破棄後にWorkerを閉じる。破棄が停止しても期限で終了する。
    return new Promise<void>((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        try { if (worker) window.disposePdfWorker(worker); } catch (e) { ignored('片付けの失敗は次の表示に影響しない', e); }
        resolve();
      };
      const timer = setTimeout(finish, PdfAsync.CLEANUP_MS);
      try { Promise.resolve(task && task.destroy()).then(finish, finish); }
      catch (e) { finish(); }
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
  get stage() { return pageEl('pdf-stage'); },
  get note() { return pageEl('pdf-note'); },
  current(s: PdfSession) { return PdfPane.session === s && !s.closed && !isPreviewStale(s.token); },
  release(s: PdfSession) {
    if (s.openOperation) s.openOperation.cancel();
    if (s.renderOperation) s.renderOperation.cancel();
    if (s.renderTask) { try { s.renderTask.cancel(); } catch (e) { ignored('止める描画が既に終わっていることがある', e); } }
    const task = s.loadingTask, worker = s.worker;
    s.loadingTask = s.worker = s.pdf = null;
    return PdfAsync.release(task, worker);
  },
  dispose() {
    const s = PdfPane.session;
    PdfPane.session = null;
    PdfPane.endDrag();
    clearTimeout(PdfPane.zoomTimer);
    clearTimeout(PdfPane.resizeTimer);
    PdfPane.host.style.display = 'none';
    pageEl('pdf-native').removeAttribute('href');
    if (s && s.buf && s.buf.canvas) { s.buf.canvas.width = s.buf.canvas.height = 0; s.buf = null; }   // 0.235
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
  dropView() {
    const v = PdfPane.view;
    PdfPane.view = null;
    if (v) { try { if (v.ro) v.ro.disconnect(); } catch (e) { ignored('片付けの失敗は次の表示に影響しない', e); } v.canvas.width = v.canvas.height = 0; }
    PdfPane.stage.replaceChildren();
  },
  // 表示用の canvas を用意し、画面の画素数が分かるまで待つ (最初の ResizeObserver の知らせ)
  ensureView() {
    let v = PdfPane.view;
    if (v && v.canvas.isConnected) return v.ready;
    if (v) PdfPane.dropView();
    const c = document.createElement('canvas');
    c.setAttribute('role', 'img');
    c.setAttribute('aria-label', 'PDF');
    PdfPane.stage.replaceChildren(c);
    const c2d = c.getContext('2d');
    if (!c2d) throw new Error('PDF を描く canvas が使えません。');
    v = PdfPane.view = { canvas: c, ctx: c2d, cssW: 0, cssH: 0, dev: null, ro: null, ready: null };
    let first: ((v?: unknown) => void) | null = null;
    v.ready = new Promise(res => { first = res; setTimeout(res, 250); });
    const onSize = (entries: ResizeObserverEntry[]) => {
      const e = entries[entries.length - 1];
      const d = e.devicePixelContentBoxSize && e.devicePixelContentBoxSize[0];
      const r = c.getBoundingClientRect();
      v.dev = d ? { w: d.inlineSize, h: d.blockSize, cssW: r.width, cssH: r.height } : null;
      const before = { w: v.cssW, h: v.cssH, dw: c.width, dh: c.height };
      PdfPane.syncView();
      if (first) first();
      const s = PdfPane.session;
      if (!s || !s.pdf || !PdfPane.current(s) || PdfPane.view !== v) return;
      if (before.dw === c.width && before.dh === c.height && before.w === v.cssW && before.h === v.cssH) return;
      // 合わせ表示で表示領域の大きさが変わったときは、下の pdfResizeObserver が合わせ直す
      const cssChanged = Math.abs(before.w - v.cssW) > 0.01 || Math.abs(before.h - v.cssH) > 0.01;
      PdfPane.paint(s, { schedule: !(s.fitMode && cssChanged) });
    };
    PdfPane.watchDpr();
    try { v.ro = new ResizeObserver(onSize); v.ro.observe(c, { box: 'device-pixel-content-box' }); }
    catch (e) { v.ro = new ResizeObserver(onSize); v.ro.observe(c); }   // devicePixelContentBox の無いブラウザ
    PdfPane.syncView();
    return v.ready;
  },
  // 画面の拡大率 (devicePixelRatio) の変化を見張る。ResizeObserver が知らせないブラウザのための予備
  dprWatched: false,
  watchDpr() {
    if (PdfPane.dprWatched || !window.matchMedia) return;
    PdfPane.dprWatched = true;
    const arm = () => {
      let mq;
      try { mq = window.matchMedia('(resolution: ' + (window.devicePixelRatio || 1) + 'dppx)'); } catch (e) { return; }
      const on = () => {
        mq.removeEventListener('change', on);
        arm();
        const s = PdfPane.session;
        if (!PdfPane.view || !s || !s.pdf || !PdfPane.current(s)) return;
        PdfPane.syncView();
        PdfPane.paint(s);
      };
      mq.addEventListener('change', on);
    };
    arm();
  },
  // canvas の画素数を、画面の画素数に合わせる
  syncView() {
    const v = PdfPane.view;
    if (!v) return;
    const c = v.canvas, r = c.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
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
    if (b && b.canvas && b.w > 0 && b.h > 0) {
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
    const h = Math.max(100, PdfPane.stage.clientHeight - 32);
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
  fail(s: PdfSession, error: any) {
    if (!PdfPane.current(s)) return;
    PdfPane.release(s);
    const why = error && error.message ? error.message : '原因を確認できませんでした。';
    // 手動のパスワード取消では、利用者の意図に反して別方式を開かない。
    if (error && error.name !== 'PasswordCancelledError' &&
        PdfDisplay.fallback('native', s.token, 'PDFiumで表示できませんでした: ' + why)) return;
    PageBar.hide();
    PdfPane.host.classList.add('pdf-notice');
    PdfPane.note.textContent = 'PDFを表示できませんでした。' + why +
      (PdfDisplay.nativeAvailable()
        ? ' ツールバーで表示方式を選び直すか、標準PDFビューワで開いてください。'
        : ' この環境では標準PDFビューワも無効です。');
    updateNavState();
  },
  async load(fileData: FileRec, token: number) {
    PdfPane.dispose();
    ViewMode.setPdfPage(null);   // 【追加 0.514】前の PDF の判定を持ち越さない (1 ページ目を描いたら決め直す)
    const s: PdfSession = { token, fileData, request: 0, index: 0, requestedIndex: 0, scale: 1,
      fitMode: PdfPane.defaultFit(), tx: 0, ty: 0, rot: 0, closed: false, pdf: null, worker: null,   // 【変更 0.194】縦長の画面は幅に合わせる
      loadingTask: null, renderTask: null, tail: Promise.resolve(),
      openOperation: null, renderOperation: null, shown: false, pageError: null,
      clearPageErrorOnSuccess: false };
    PdfPane.session = s;
    PdfPane.host.style.display = 'flex';
    PdfPane.host.classList.add('pdf-notice');
    PdfPane.note.textContent = 'PDFを読み込み中…';
    const nativeLink = document.getElementById('pdf-native') as HTMLAnchorElement;
    nativeLink.hidden = !PdfDisplay.nativeAvailable();
    if (!nativeLink.hidden) nativeLink.href = AppState.previewUrl || '';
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
      s.loadingTask = window.pdfjsLib.getDocument({
        url, worker: s.worker, isEvalSupported: false,
        cMapPacked: true, CMapReaderFactory: window.PdfCMapReaderFactory
      });
      // 【変更 0.212】取り消すときも updatePassword(null) で読み込み役に知らせる (コードレビュー_0209 の M4)。
      // 0.211 までは知らせずに先へ進み、読み込み役の中の待ちが PDF の中身を抱えたまま残っていた。
      s.loadingTask.onPassword = (updatePassword: (pw: string | null) => void, reason: number) => {
        if (!PdfPane.current(s)) { updatePassword(null); return; }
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
      await PdfPane.render(s, 0);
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
    const stale = () => !PdfPane.current(s) || request !== s.request;
    if (s.renderOperation) s.renderOperation.cancel();
    if (s.renderTask) { try { s.renderTask.cancel(); } catch (e) { ignored('止める描画が既に終わっていることがある', e); } }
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
        page = await operation.wait(s.pdf.getPage(index + 1));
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
        const { fitScale, drawScale, g, region } = PdfPane.plan(s, base);   // 0.240
        // 【変更 0.235】ページ全体の絵 (1,600 万画素まで) をやめ、見えている範囲だけを画面の画素ちょうどで描く。
        // 描いている間にドラッグされても、絵はページの左上からの位置で持つので、そのまま使える。
        // 【変更 0.239】今の位置 (s.tx・s.ty) で計算する。0.235 は合わせ表示のとき 0 に置き換えていたので、
        // 合わせ表示のままドラッグすると動かす前の真ん中を描き続けた (コードレビュー_0235 の R1)。
        // 真ん中に戻すのは fit() が合わせ直すときだけ
        if (region && g) failed = ({ phase: 'region', index, key: PdfPane.requestKey(index, g, s.rot || 0, region) } as any);
        if (region && g) {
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
        if (s.buf && s.buf.canvas && s.buf.canvas !== canvas) s.buf.canvas.width = s.buf.canvas.height = 0;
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
          ViewMode.setPdfPage({ w: base.width, h: base.height });
          try { updateNavState(); } catch (e) { devLog('updateNavState', e); }
          // 文書モードで開いたときは、ページの上端から読めるようにする (縦に収まらないとき)
          if (ViewMode.of('pdf') === 'doc') {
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
        PdfPane.note.textContent = s.pageError || (index + 1) + ' / ' + s.pdf.numPages + ' ページ · ' + Math.round(s.scale * 100) + '%';
        if (!s.pageSource) s.pageSource = { count: () => s.pdf ? s.pdf.numPages : 0,
          index: () => s.requestedIndex, label: (i: number) => String(i + 1),   // 【変更 0.463】描いている途中の次・前は、頼んだページから数える   // 【変更 0.462】TIFF と同じ書き方 (札「ページ」と「/ 総数」は帯が出す)
          go: (i: number) => { if (PdfPane.current(s) && s.pdf && i >= 0 && i < s.pdf.numPages) { PdfPane.render(s, i); PageBar.update(); } } };   // 【変更 0.463】頼んだ番号を帯にすぐ出す
        if (PageBar.src !== s.pageSource) PageBar.attach(s.pageSource);
        else if (changedPage) PageBar.update();
      } catch (err) {
        if (renderTask) { try { renderTask.cancel(); } catch (e) { ignored('止める描画が既に終わっていることがある', e); } }
        if (stale() || err.name === 'RenderingCancelledException') {
          // 新しい描画に置き換わっただけ。何もしない。
        } else if (!s.shown || err.name === 'PdfEngineHung') {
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
          // 【変更 0.239】失敗した頼み方だけを覚え、paint() からの同じ頼み直しをしない。0.235 は真偽値で
          // 描き足しを一切止めていたので、ページ送りの失敗の後、表示中のページの描き足しまで止まった (R2)
          s.failed = failed;
          if (opts.keepError) s.autoFails = (s.autoFails || 0) + 1;   // 【追加 0.240】安全網
          PdfPane.applyTransform(s);
          s.pageError = (index + 1) + ' ページを表示できませんでした。' +
            (err && err.message ? err.message : '') + ' 表示中は ' + (s.index + 1) + ' ページです。';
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
  fit(mode: string | null) {
    const s = PdfPane.session;
    if (s && s.pdf) { clearTimeout(PdfPane.zoomTimer); s.tx = s.ty = 0; s.fitMode = mode; PdfPane.render(s, s.requestedIndex); }
  },
  // 【追加 0.194】開いたときの合わせ方。縦長の表示領域 (縦置きのタブレットなど) では
  // ページ全体に合わせると文字が小さくなるので、幅に合わせて縦に送って読む。
  defaultFit() {
    const st = PdfPane.stage;
    const w = st ? st.clientWidth : 0, h = st ? st.clientHeight : 0;
    // 【追加 0.514】文書モードで開くときは幅に合わせ、ホイールでページを読み進められるようにする
    if (ViewMode.of('pdf') === 'doc') return 'width';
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
  scrollBy(dx: number, dy: number) {
    const s = PdfPane.session;
    if (!s || !s.pdf || !s.base || !PdfPane.current(s)) return;
    const W = PdfPane.stage.clientWidth, H = PdfPane.stage.clientHeight, M = 16;
    const odd = (s.rot || 0) % 180 !== 0;
    const pw = (odd ? s.base.height : s.base.width) * s.scale, ph = (odd ? s.base.width : s.base.height) * s.scale;
    const lim = (size: number, view: number) => size + 2 * M <= view ? [0, 0] : [view / 2 - M - size / 2, size / 2 + M - view / 2];
    const [x0, x1] = lim(pw, W), [y0, y1] = lim(ph, H);
    const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
    const ty = s.ty - dy, tx = s.tx - dx;
    s.tx = clamp(tx, x0, x1);
    const ny = clamp(ty, y0, y1);
    const now = Date.now();
    if (now - PdfPane.overAt > 600 || Math.sign(PdfPane.over) !== Math.sign(dy)) PdfPane.over = 0;
    PdfPane.overAt = now;
    if (dy && ny === s.ty && ny !== ty) {   // もう端にいて、さらに同じ向き
      PdfPane.over += dy;
      const n = s.pdf.numPages, i = s.requestedIndex + (dy > 0 ? 1 : -1);
      if (Math.abs(PdfPane.over) >= 100 && i >= 0 && i < n) {
        PdfPane.over = 0;
        s.ty = dy > 0 ? y1 : y0;   // 次のページは上端、前のページは下端から
        if (s.pageSource) s.pageSource.go(i); else PdfPane.render(s, i);
        return;
      }
    }
    s.ty = ny;
    PdfPane.applyTransform(s);
  },
  endDrag() {
    const drag = PdfPane.drag;
    PdfPane.drag = null;
    PdfPane.stage.classList.remove('is-dragging');
    if (drag && PdfPane.stage.hasPointerCapture(drag.id)) PdfPane.stage.releasePointerCapture(drag.id);
  },
  zoom(factor: number, x = 0, y = 0) {
    const s = PdfPane.session;
    if (!s || !s.pdf || !PdfPane.current(s)) return;
    const next = Math.max(0.05, Math.min(8, s.scale * factor));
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
  actual() {
    const s = PdfPane.session;
    if (s && s.pdf) { clearTimeout(PdfPane.zoomTimer); s.tx = s.ty = 0; s.fitMode = null; s.scale = 1; PdfPane.render(s, s.requestedIndex); }
  }
};
export const pdfResizeObserver = new ResizeObserver(() => {
  clearTimeout(PdfPane.resizeTimer);
  const s = PdfPane.session;
  if (s && s.pdf && s.fitMode) PdfPane.resizeTimer = setTimeout(() => {
    if (PdfPane.current(s)) PdfPane.render(s, s.requestedIndex, { keepError: true });   // 【変更 0.166】
  }, 150);
});


export const PdfFocus = {
  handed: false, timer: null as ReturnType<typeof setTimeout> | null, steals: 0, since: 0,
  enabled() { return (document.getElementById('pdf-key-priority') as HTMLInputElement).checked && pageEl('view-native').style.display === 'flex'; },
  reclaim() {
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
  schedule() { clearTimeout(PdfFocus.timer); PdfFocus.timer = setTimeout(PdfFocus.reclaim, 0); }
};
export const PDF_KEY_PRIORITY_KEY = 'edeliv-pdf-key-priority';
export const PdfDisplay = {
  KEY: 'edeliv-pdf-display',
  mode: 'pdfjs', activeMode: null as string | null, attempt: null as { file: Blob; tried: Set<string> } | null,
  isPdf(f: FileRec | null | undefined) { return !!(f && f.file && /\.pdf$/i.test(f.name)); },
  // 【追加 0.542】#view-doc は sandbox の無い iframe なので、種類を application/pdf に固定した Blob を渡す。ファイルの種類が空のとき、ブラウザが中身から HTML と見なさないように
  pdfBlob(file: Blob) { return file.slice(0, file.size, 'application/pdf'); },
  // 【追加 0.542】中身が PDF か。PDF の読み手は前に余分なバイトがあっても開くので、先頭 1024 バイトの中の %PDF- を見る。読めないときは true (固定した種類で開いて、ブラウザに任せる)
  async looksPdf(file: Blob) {
    try {
      const b = new Uint8Array(await file.slice(0, 1024).arrayBuffer());
      for (let i = 0; i + 5 <= b.length; i++) if (b[i] === 0x25 && b[i + 1] === 0x50 && b[i + 2] === 0x44 && b[i + 3] === 0x46 && b[i + 4] === 0x2D) return true;
      return false;
    } catch (e) { return true; }
  },
  nativeAvailable() { return navigator.pdfViewerEnabled !== false; },
  init() {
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
  update() {
    const visible = PdfDisplay.isPdf(AppState.files[AppState.currentIndex]);
    const mode = PdfDisplay.activeMode || PdfDisplay.mode;
    pageEl('tb-pdf-mode').hidden = !visible;
    pageEl('tb-pdf-js').setAttribute('aria-pressed', String(mode === 'pdfjs'));
    pageEl('tb-pdf-native').setAttribute('aria-pressed', String(mode === 'native'));
  },
  select(mode: string) {
    if (!['pdfjs', 'native'].includes(mode)) return;
    PdfDisplay.mode = mode;
    try { localStorage.setItem(PdfDisplay.KEY, mode); } catch (e) { ignored('保存できない環境でも今のセッションは使える', e); }
    if (PdfDisplay.isPdf(AppState.files[AppState.currentIndex])) showPreview(AppState.currentIndex, { force: true });
    else PdfDisplay.update();
  },
  fallback(mode: string, token: number, reason: string) {
    const attempt = PdfDisplay.attempt;
    const fileData = AppState.files[AppState.currentIndex];
    if (isPreviewStale(token) || !attempt || !fileData || attempt.file !== fileData.file ||
        attempt.tried.has(mode) || (mode === 'native' && !PdfDisplay.nativeAvailable())) return false;
    attempt.tried.add(mode);
    showToast(reason + (mode === 'native' ? ' 標準PDFで表示を試みます。' : ' PDFiumで表示を試みます。'), 'warn');
    // 保存した選択は変えず、同じ表示の救済では各方式を1回だけ試す。
    showPreview(AppState.currentIndex, { force: true, pdfAttempt: attempt, pdfMode: mode });
    return true;
  }
};
