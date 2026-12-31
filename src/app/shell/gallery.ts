import { ignored } from '../../common/ignore';
import { pageEl } from '../base/prelude';
import { FitInsets, InitialFit } from '../base/view-prefs';   // 【追加 0.921】【変更 0.978】FitInsets
import { AppState, createTrackedObjectURL } from '../base/app-state';
import { ImageHold } from './image-hold';   // 【追加 0.938】
import { processThumbQueue, refreshTiffThumbnail } from './thumbnails';
import { XdwPager } from '../formats/xdw/xdw-view';   // 【追加 0.2662】
import { DjvuPager } from '../formats/djvu/djvu-view';   // 【追加 0.12341】
import { isTiffRouteName } from '../../tiff/jbig-file';   // 【追加 0.12361】
// =================================================================================================
// 画像(写真・TIFF)の拡大縮小・パン
// =================================================================================================
export const ImageView = {
  get el() { return pageEl<HTMLImageElement>('view-image'); },   // 【変更 0.388】使うときに引く
  // 画像の表示の受け口 (読み終えたとき・失敗・大きさの変化で合わせ直す) をつなぐ
  init() {
    // 【追加 0.215】合わせ方 (imgState.fit) が立っていれば、表示領域の大きさが変わったとき・
    // 画像を読み直したとき (TIFF のページ送り・レイヤの切替) に倍率を計算し直す
    // (コードレビュー_0213 の N1、外部のコードレビュー_0213 の R1)
    ImageView.el.addEventListener('load', () => { if (!ImageHold.isHolding()) ImageView.apply(); ImageView.refit(); ImageView.el.classList.remove('qd-fitting'); });
    ImageView.el.addEventListener('error', () => ImageView.el.classList.remove('qd-fitting'));
    // 【追加 0.996】新しい写真を <img> に入れたら、描く前に (同じタスクの終わりのマイクロタスクで) 今の倍率・覆われた高さで合わせる
    //   (作者の依頼「調整前の大きさを表示しないで、最初から調整後の大きさで出す」)。0.978〜0.995 は load (後のタスク) で合わせたので、
    //   その前の 1 コマが合わせる前の大きさ (枠いっぱい = 黒板が操作盤に隠れる大きさ) で描かれ、すぐ縮むのが見えた。
    //   展開済みの写真 (ImageHold.show・ImageEntry.showMain は decode してから入れる) はこの時点で大きさが分かる。分からないとき
    //   (まだ読めていない) は、合わせ終える load まで見えなくしておく (qd-fitting)
    new MutationObserver(() => ImageView.settle()).observe(ImageView.el, { attributes: true, attributeFilter: ['src'] });
    if (window.ResizeObserver && ImageView.el.parentElement) {
      new ResizeObserver(() => ImageView.refit()).observe(ImageView.el.parentElement);
    }
    // 【追加 0.978】操作盤などの覆う部品が変わったら、合わせ直す (写真の下の黒板が隠れないように)。図面も同じ
    FitInsets.watch(() => {
      ImageView.refit();
      const r: any = window.currentCadRenderer;   // 【変更 0.1564】as any を外した
      if (r && typeof r.refitInsets === 'function' && r.canvas && r.canvas.isConnected && r.canvas.offsetParent) r.refitInsets();
    });
  },
  // 【追加 0.996】<img> の src が変わったとき (上の MutationObserver)。前の写真を残している間に reset した倍率を、ここで新しい写真に当てる
  settle() {
    const el = ImageView.el;
    if (!el.getAttribute('src')) { el.classList.remove('qd-fitting'); return; }
    if (ImageHold.isHolding()) return;   // 前の写真を残している間に入れ替えた (TIFF のページなど) ときは、残し終えてからの load に任せる
    ImageView.apply();
    if (el.complete && el.naturalWidth > 0 && el.clientWidth > 0) { el.classList.remove('qd-fitting'); ImageView.refit(); }
    else if ((AppState.imgState as any).fit) el.classList.add('qd-fitting');
  },
  // 【追加 0.978】上下に浮かぶ部品に覆われた高さ (FitInsets)
  insets() {
    const el = ImageView.el;
    return FitInsets.of(el ? el.parentElement || el : null);
  },
  // 【追加 0.978】「全体」「高さ」で合わせたときの縦のずらし (覆われていない範囲の中央に置く)
  fitShift(mode: string) {
    if (mode !== 'both' && mode !== 'height') return 0;
    const ins = ImageView.insets();
    return (ins.top - ins.bottom) / 2;
  },
  apply() {   // 位置・倍率・回転を画像に当てる
    const st: any = AppState.imgState;
    // 【変更 0.213】表示の回転 (st.rot 度、時計回り) を最後に足す。中心のまわりに回る
    ImageView.el.style.transform = `translate(${st.tx}px, ${st.ty}px) scale(${st.scale})` +
      (st.rot ? ` rotate(${st.rot}deg)` : '');
  },
  reset() {
    // 【変更 0.215】fit: 'both' (回していなければ scale 1 が全体に合わせた大きさ)
    // 【変更 0.921】合わせ方は ⚙ の「最初の倍率」(InitialFit)。自動は全体 (0.920 までと同じ)。100% は '1' を立てておき、
    // 読み込めたとき (refit) に倍率を出して合わせ方を外す。倍率は読み込みと大きさの変更のたびに refit が計算し直す
    // keep (前のファイルを引き継ぐ) で写真から写真へ移るときは、前の倍率 (画像の 1 画素あたりの画面の画素) を px に入れて同じく計算する
    // 【変更 0.938】TIFF は PDFium で描く TIFF と同じ種類で引き継ぐ (923-04。0.937 までは描き方が変わると全体に戻った)
    const cur = AppState.files[AppState.currentIndex];
    const p = InitialFit.pick(InitialFit.imageKind(cur && cur.type === 'image' ? cur.name : ''));
    AppState.imgState = ({ scale: 1, tx: 0, ty: 0, isDragging: false, lastX: 0, lastY: 0,
      fit: p.mode === 'auto' ? 'both' : p.mode === 'scale' ? 'px' : p.mode, px: p.scale } as any);
    // 【変更 0.996】前の写真を残している間 (ImageHold) は、残した写真の大きさを変えない。新しい写真を入れたときに settle が当てる。
    //   0.995 までは、ここで残した写真が合わせる前の大きさ (枠いっぱい) に一度戻り、次の写真が出るまでの間そのまま見えた
    if (!ImageHold.isHolding()) ImageView.apply();
  },
  // 【追加 0.215】合わせ方が立っているときだけ、今の表示領域と向きで倍率を計算し直す。
  // 0.213・0.214 は回したときの倍率を書いたままにしたので、回してからツリーの出し入れ・窓の大きさの
  // 変更・タブレットの向きの変更をすると、写真がはみ出したり小さく残ったりした。位置 (tx・ty) は保つ。
  // 隠れていて幅・高さが 0 のときは計算しない (有効な倍率を 1 で上書きしない)。
  refit() {
    const st: any = AppState.imgState, el = ImageView.el;
    if (!st || !st.fit || !el || !el.getAttribute('src')) return;
    if (ImageHold.isHolding()) return;   // 【追加 0.938】前の写真を残している間は計算しない (新しい写真が読めたときの load で計算する。Fable レビュー B2)
    if (!(el.clientWidth > 0 && el.clientHeight > 0 && el.naturalWidth > 0 && el.naturalHeight > 0)) return;
    const sc = ImageView.fitScale(st.fit);
    if (st.fit === '1' || st.fit === 'px') st.fit = null;   // 【追加 0.921】100% で開いたあとは、手で拡大したのと同じ扱い (大きさが変わっても合わせ直さない)
    // 【追加 0.978】全体・高さのときは、覆われていない範囲の中央に置く (横の位置は保つ)
    // 【修正 0.994】縦の位置は、前に合わせたときのずらし (fitTy) との差だけ動かす (0.994 のレビュー R1)。0.978〜0.993 は位置を
    //   ずらしの値そのものにしたので、幅に合わせて縦に送って見ていた写真が、窓の大きさを変えた・属性を開いたときに中央へ戻った
    //   (0.977 までは位置を保った)
    const shift = st.fit ? ImageView.fitShift(st.fit) : (st.fitTy || 0);
    const ty = st.ty + shift - (st.fitTy || 0);
    if (Math.abs(sc - st.scale) < 1e-6 && Math.abs(ty - st.ty) < 0.5) return;
    st.scale = sc;
    st.ty = ty;
    st.fitTy = shift;
    ImageView.apply();
  },
  // object-fit:contain で実際に描かれているサイズ
  renderedSize() {
    const el = ImageView.el;
    const cw = el.clientWidth, ch = el.clientHeight;
    const nw = el.naturalWidth || cw, nh = el.naturalHeight || ch;
    if (!nw || !nh) return { w: cw, h: ch, cw, ch };
    const k = Math.min(cw / nw, ch / nh);
    return { w: nw * k, h: nh * k, cw, ch };
  },
  // 【追加 0.213】回したあとの見た目の幅・高さ (scale = 1 のとき)
  visualSize() {
    const r = ImageView.renderedSize();
    const odd = ((AppState.imgState as any).rot || 0) % 180 !== 0;
    return { w: odd ? r.h : r.w, h: odd ? r.w : r.h, cw: r.cw, ch: r.ch };
  },
  // 【追加 0.213】合わせ方ごとの scale。回していなければ 'both' は 1 (object-fit:contain のまま)
  fitScale(mode: string) {
    const v = ImageView.visualSize();
    if (!(v.w > 0 && v.h > 0)) return 1;
    // 【変更 0.978】高さは、上下に浮かぶ部品に覆われた分を除く (全体も同じ)
    const ins = (mode === 'height' || mode === 'both') ? ImageView.insets() : { top: 0, bottom: 0 };
    const ch = Math.max(1, v.ch - ins.top - ins.bottom);
    if (mode === 'width') return v.cw / v.w;
    if (mode === 'height') return ch / v.h;
    if (mode === '1' || mode === 'px') {   // 【追加 0.921】100% (等倍)・決めた倍率 (imgState.px)
      const nw = ImageView.el ? ImageView.el.naturalWidth : 0, r = ImageView.renderedSize();
      const px = mode === 'px' ? Math.max(0.01, Math.min(80, (AppState.imgState as any).px || 1)) : 1;
      return nw > 0 && r.w > 0 ? px * nw / r.w : 1;
    }
    return Math.min(v.cw / v.w, ch / v.h);
  },
  // 【追加 0.213】90 度ずつ回す (d = 90 で右へ、-90 で左へ)。回したら全体に合わせ直す
  rotateBy(d: number) {
    const st: any = AppState.imgState;
    st.rot = ((((st.rot || 0) + d) % 360) + 360) % 360;
    ImageView.fit('both');
  },
  // 画像・写真の表示倍率を、枠に合わせて決める。
  //   'width'  … 横幅を枠いっぱいに
  //   'height' … 縦幅を枠いっぱいに
  //   それ以外 … 全体を枠に収める ('1'・'px' は 100%・決めた倍率。fitScale)
  // 位置は原点に戻す (端に寄ったまま倍率だけ変わると迷子になるため)。
  // CAD の主表示は別系統 (ViewCmd.fit) なので混同しないこと。
  fit(mode: string) {
    // 【変更 0.213】回したあとの見た目の大きさで合わせる (fitScale)
    AppState.imgState.scale = ImageView.fitScale(mode);
    (AppState.imgState as any).fit = (mode === 'width' || mode === 'height') ? mode : 'both';   // 【追加 0.215】
    AppState.imgState.tx = 0;
    AppState.imgState.ty = ImageView.fitShift((AppState.imgState as any).fit);   // 【変更 0.978】覆われていない範囲の中央
    (AppState.imgState as any).fitTy = AppState.imgState.ty;   // 【追加 0.994】合わせたときのずらし (refit が差だけ動かす)
    ImageView.apply();
  },
  zoomAt(mx: number, my: number, factor: number) {   // (mx, my) を動かさずに factor 倍に拡大する
    const st: any = AppState.imgState;
    const next = st.scale * factor;
    // 【修正 0.943】範囲 (0.05〜80 倍) の外へさらに出る操作だけを断る (939-02)。0.942 までは操作の後の倍率が範囲の外なら断ったので、
    // 横長の画像を「高さに合わせる」で 100 倍を超えたとき、縮小 (0.8 倍) しても 80 倍を超えたままで、何度押しても縮まなかった
    if (!Number.isFinite(next) || (next < 0.05 && factor < 1) || (next > 80 && factor > 1)) return;
    const rect = (ImageView.el.parentElement || ImageView.el).getBoundingClientRect();
    const cx = rect.width / 2 + st.tx;
    const cy = rect.height / 2 + st.ty;
    st.tx -= (mx - cx) * (factor - 1);
    st.ty -= (my - cy) * (factor - 1);
    st.scale = next;
    st.fit = null;   // 【追加 0.215】手で拡大縮小したら、大きさが変わっても合わせ直さない
    requestAnimationFrame(ImageView.apply);
  },
  zoomBy(factor: number) {   // 枠の真ん中で factor 倍に拡大する
    const rect = (ImageView.el.parentElement || ImageView.el).getBoundingClientRect();
    ImageView.zoomAt(rect.width / 2, rect.height / 2, factor);
  }
};

// =================================================================================================
// ギャラリー(サムネイル)の 1 行あたりの枚数
// =================================================================================================
export const Gallery = {
  KEY: 'edeliv-viewer-gallery-cols',
  MIN: 2,
  // 保険としての上限。実際の上限は maxCols() が右ペインの幅から決める。
  HARD_MAX: 24,
  GAP: 12,
  cols: 8,
  // 【追加 0.939】利用者が選んだ列数。cols は「選んだ列数を、今の幅の上限で詰めた値」。保存するのは選んだ列数だけ (レビュー D2)。
  // 0.938 までは詰めた値を毎回保存したので、8 列以上を選んでも、開き直すと (一覧が出る前の仮の幅 900px の上限の) 7 列に戻った。
  // 窓を一時的に狭めたときも、狭い幅の列数が残った
  want: 8,
  /*
   * 【追加 0.103】1タイルに最低限必要な幅[CSSピクセル]。
   * これより小さくすると図面のサムネイルが何の図か判別できなくなり、
   * 下の説明文(2行)も読めなくなる。
   * 高解像度ディスプレイ(devicePixelRatio>=2)では同じCSSピクセルでも
   * 実ピクセル数が倍あり、細線もつぶれにくいので下限を少し下げる。
   */
  minTilePx() {
    const dpr = window.devicePixelRatio || 1;
    // 【追加 0.983】スマホの幅 (一覧の幅 560px 未満) では、4 列まで並べられるよう下限を 72px にする (UIUX改良案 13。0.982 までは 3 列まで)
    const host = document.getElementById('view-folder');
    if (host && host.clientWidth > 80 && host.clientWidth < 560) return 72;
    return dpr >= 2 ? 88 : 100;
  },
  /*
   * 【追加 0.103】列数の最大値を右ペインの幅から計算する。
   * 以前は 20 列固定だったので、狭いウインドウでは 1 タイルが
   * 数十ピクセルまで潰れ、広いディスプレイでは逆に増やせなかった。
   *   n 列にしたときのタイル幅 = (w - gap×(n-1)) / n
   *   これが minTilePx 以上 → n ≦ (w + gap) / (minTilePx + gap)
   * 「幅÷100 の切り捨て」を、実際の隙間(gap)込みで正確にしたもの。
   */
  maxCols() {
    const host = document.getElementById('view-folder');
    // 一覧が非表示のときは clientWidth が 0 になる。そのまま計算すると
    // 上限 2 列と判定して利用者の設定を壊すので、既定幅で扱う。
    const cw = (host && host.clientWidth > 80) ? host.clientWidth : 900;
    const w = cw - 36;
    const g = Gallery.GAP;
    const n = Math.floor((w + g) / (Gallery.minTilePx() + g));
    return Math.max(Gallery.MIN, Math.min(Gallery.HARD_MAX, n));
  },
  init() {   // 保存した列の数を読む
    let v = NaN;
    try { v = parseInt(localStorage.getItem(Gallery.KEY) || '', 10); } catch {}
    if (!Number.isNaN(v) && v >= Gallery.MIN && v <= Gallery.HARD_MAX) Gallery.want = v;
    Gallery.apply();
  },
  /*
   * 【追加 0.103】ウインドウ幅・ペイン幅が変わったときに上限を計算し直し、
   * 今の列数が上限を超えていれば詰める。
   */
  reflow() {
    // 【変更 0.5451】一覧が隠れている間 (ファイルを開いている間) は列数を変えない。0.5441 までは隠れると既定幅 900px の上限 (7 列ほど) に詰め、
    // 一覧に戻ると広げていた。--gallery-cols は文書の根に書くので、変わるたびに開いているファイルの表示まで書式を計算し直し、
    // 1 万行の表の Word では開いた直後に 0.2〜0.4 秒止まった。一覧が出れば ResizeObserver がまた呼ぶ
    const host = document.getElementById('view-folder');
    if (host && host.clientWidth <= 80) return;
    const before = Gallery.cols;
    Gallery.apply();
    if (Gallery.cols !== before) Gallery.scheduleRerender();
  },
  // 選んだ縮小画像の列数を、今の幅で並べられる数に詰めて当てる
  apply() {
    const mx = Gallery.maxCols();
    // 【変更 0.939】選んだ列数を今の幅の上限で詰める。幅が戻れば、選んだ列数に戻る
    Gallery.cols = Math.max(Gallery.MIN, Math.min(mx, Gallery.want));
    document.documentElement.style.setProperty('--gallery-cols', String(Gallery.cols));
    const lbl = document.getElementById('tb-thumbsize');
    if (lbl) {
      lbl.textContent = Gallery.cols + '列';
      lbl.title = '1行あたりの枚数 (この幅では最大 ' + mx + '列)';
    }
    // 【v0.90】ボタンの意味を「1行あたりの枚数」の増減に一致させた。
    //   －  = 枚数を減らす (= 1枚が大きくなる)
    //   ＋  = 枚数を増やす (= 1枚が小さくなる)
    const dec = document.getElementById('tb-cols-dec') as HTMLButtonElement;
    const inc = document.getElementById('tb-cols-inc') as HTMLButtonElement;
    if (dec) dec.disabled = Gallery.cols <= Gallery.MIN;
    if (inc) inc.disabled = Gallery.cols >= mx;
  },
  step(d: number) {   // 列の数を d だけ変えて保存する
    const before = Gallery.cols;
    Gallery.want = Math.max(Gallery.MIN, Math.min(Gallery.maxCols(), Gallery.cols + d));
    try { localStorage.setItem(Gallery.KEY, String(Gallery.want)); } catch (e) { ignored('保存できなくても、この閲覧の間は効く', e); }
    Gallery.apply();
    if (Gallery.cols !== before) Gallery.scheduleRerender();
  },
  /* 【追加 0.4741】同じ処理の続きの間 (同期の 1 回分) は測った幅を覚えておく (列の数が変われば測り直す)。0.4721 までは縮小画像の見張り
   *  (thumbObserver) が見えてきたタイルごとに測り、その間にタイルを書き換えるので、1 回ごとに一覧全体の配置をやり直した
   *  (6,000 個の一覧を速く巻くと 1 回の知らせで 0.7 秒止まった) */
  _tileMemo: null as null | { cols: number; w: number },
  tileCssPx() {   // 縮小画像 1 枚の幅 (続けて呼ばれる間だけ覚える)
    const m = Gallery._tileMemo;
    if (m && m.cols === Gallery.cols) return m.w;
    const w = Gallery.measureTileCssPx();
    Gallery._tileMemo = { cols: Gallery.cols, w };
    queueMicrotask(() => { Gallery._tileMemo = null; });
    return w;
  },
  /*
   * 【追加 0.105】タイル1枚の実際の表示幅[CSSピクセル]。
   * 以前は右ペイン幅から逆算していたが、余白の見込み違いで実寸より
   * 3% ほど小さい値になり、サムネイルが等倍を下回って拡大表示され、
   * わずかにぼけていた。描画済みのタイルがあれば実測を使う。
   */
  measureTileCssPx() {
    const el = document.querySelector('#gallery-container .gallery-thumb');
    if (el) {
      const r = el.getBoundingClientRect();
      if (r.width > 8) return r.width;
    }
    const host = document.getElementById('view-folder');
    const w = ((host && host.clientWidth > 80) ? host.clientWidth : 900) - 36;
    return Math.max(40, (w - Gallery.GAP * (Gallery.cols - 1)) / Gallery.cols);
  },
  /*
   * 【変更 0.105】図面(CAD)と PDF のサムネイルは線画なので、表示画素と
   * 同じ解像度で描くと細線がジャギーになり「解像度が低い」見え方になる。
   * 表示画素の 2 倍で描いてブラウザに縮小させる(スーパーサンプリング)。
   *   画素数 = タイル実寸[CSS px] × devicePixelRatio × 2
   * 線の太さは論理座標で指定しているので、見た目の太さは変わらない
   * (draw() 側で変換行列を同じ倍率にしてある)。
   * 上限は 1 枚あたりの記憶域が過大にならないよう 768 とする
   * (768×768×4 バイト ≒ 2.4MB)。
   */
  OVERSAMPLE: 2,
  MAX_THUMB_PX: 768,
  /*
   * 今の 1 タイルの実ピクセル数(devicePixelRatio 込み)。
   * サムネイルはこの解像度で描く。列数を変えたら作り直す必要がある。
   */
  thumbPx() {
    const dpr = window.devicePixelRatio || 1;
    const px = Gallery.tileCssPx() * dpr * Gallery.OVERSAMPLE;
    return Math.round(Math.max(96, Math.min(Gallery.MAX_THUMB_PX, px)));
  },
  /*
   * 列数を変えたあと、サムネイルをバックグラウンドで作り直す。
   * ・連打に備えて 300ms デバウンスする
   * ・解像度が 1.25 倍以上変わったものだけ作り直す(無駄な再解析を避ける)
   * ・作り直しは既存のサムネイル生成キュー(1件ずつ・10ms間隔)に載せるので
   *   閲覧操作を妨げない
   */
  scheduleRerender() {
    clearTimeout(Gallery._timer);
    Gallery._timer = setTimeout(Gallery.rerenderThumbs, 300);
  },
  _timer: 0,
  // 【変更 0.115】force=true で、大きさが変わっていなくても描き直す。
  // 背景テーマを切り替えたときに使う (大きさは同じでも色が変わるため)。
  rerenderThumbs(force?: boolean) {
    const container = document.getElementById('gallery-container');
    if (!container) return;
    const px = Gallery.thumbPx();
    let queued = 0;
    // 【変更 0.14411】順番待ちは canvas から引く (CAD の多いフォルダーで 1 枚ごとに列を探し直していた)
    const waitingOf = new Map(AppState.thumbQueue.map(t => [t.canvas, t] as const).reverse());
    if (!force) container.querySelectorAll('img').forEach((img: any) => {
      const f = AppState.files[img.__fileIndex];
      if (!f || !isTiffRouteName(f.name)) return;
      const before = img.__requestedPx || img.__renderedPx || 0;
      if (!before || Math.max(px, before) / Math.min(px, before) >= 1.25) refreshTiffThumbnail(img, f, px);
    });
    container.querySelectorAll('canvas').forEach((cv: any) => {
      const idx = cv.__fileIndex;
      if (idx === undefined) return;
      // 【変更 0.786】同じ canvas の予約が待っていれば、二重には積まず、その予約の大きさを今の大きさにする。0.766 までは
      // 前の予約の大きさのまま作り、列の数を続けて変えると、表示に合わない解像度の縮小画像が残った (0.680 のレビューのギャラリー縮小画像)
      const waiting = waitingOf.get(cv);
      if (waiting) { if (!force || waiting.fileData.type === 'cad') waiting.px = px; return; }
      const prev = cv.__renderedPx || cv.__making?.px || 0;   // 【変更 0.4001】作っている途中の大きさも (同じ大きさを二重に作らない)
      if (!force && prev > 0 && Math.max(px, prev) / Math.min(px, prev) < 1.25) return;
      const fileData = AppState.files[idx];
      if (!fileData || !fileData.file) return;
      // 【追加 0.115】テーマ切替による強制描き直しでは CAD だけを対象にする。
      // PDF は紙の色、写真は写真そのものの色で、背景テーマの影響を
      // 受けない。作り直しても結果は同じで、解析コストだけが無駄になる。
      if (force && fileData.type !== 'cad') return;
      AppState.thumbQueue.push({
        url: (fileData.type !== 'cad' && fileData.type !== 'office' && fileData.type !== 'text' && fileData.type !== 'dvi') ? createTrackedObjectURL(fileData.file) : null,
        canvas: cv,
        fileData: fileData,
        px: px,
        gen: AppState.galleryGeneration   // 【追加 0.109】どの一覧の予約か
      });
      queued++;
    });
    if (queued) {
      AppState.isThumbPaused = false;
      processThumbQueue();
    }
  }
};
// 【追加 0.2662】DocuWorks のページ送りの後に、拡大の状態を当て直してページに合わせ直す (formats/xdw は shell を読まない)
XdwPager.refit = () => { ImageView.apply(); ImageView.refit(); };
DjvuPager.refit = XdwPager.refit;   // 【追加 0.12341】DjVu も同じ
