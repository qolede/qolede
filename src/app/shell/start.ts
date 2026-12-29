import { ignored } from '../../common/ignore';
import type { FileRec } from '../base/file-rec';   // 【追加 0.915】
import { errName, failReason } from '../../common/errors';   // 【追加 0.846】
import { choiceOwnsKey, global, imeBusy, isTypingTarget, pageEl, pressable, safeSanitize, showToast, trapTab } from '../base/prelude';
import { DrawEngine, FitInsets, GalleryTip, ImgSelf, InitialFit, JwwColor, JwwEmbed, NativePdfBar, ToolbarSize, TreeTip, UiText, ViewTheme, WheelZoomDir } from '../base/view-prefs';
import { NativeImg } from '../formats/image/native-img';   // 【追加 0.802】
import { ViewMode } from '../base/view-mode';   // 【追加 0.514】   // 【変更 0.444】0.443 までは 00-prelude から
import { AppState } from '../base/app-state';
import { btnBack, btnForward, ViewCmd, goRoot, goUp } from './history-nav';
import { resetAppState } from './dataset-reset';
import { helpIsOpen, toggleHelp, initToolbar, tooltip } from './toolbar';
import { PDF_KEY_PRIORITY_KEY, PdfDisplay, PdfFocus, PdfPane, pdfResizeObserver } from '../formats/pdf/pdf-view';
import { OfficeView } from '../formats/office/office-view';
import { ImageHold } from './image-hold';   // 【追加 0.938】
import { TextView } from '../formats/text/text-view';
import { VideoView } from '../formats/media/video-view';   // 【追加 0.525】
import { AudioView } from '../formats/media/audio-view';   // 【追加 0.740】
import { EpubSpineSource, EpubView } from '../formats/ebook/epub-view';   // 【追加 0.1140】
import { ZipOpen } from '../delivery/zip-open';   // 【追加 0.537】
import { RefStrip } from '../delivery/ref-strip';
import { PreviewHooks, showPreview } from './show-preview';
import { StatusBar } from './status-bar';
import { LoadCancel, ScanProgress, folderBtn, folderPicking, getFilesFromDirectoryHandle, loadingStatus, lockFolderBtn, readDropEntry, startBuild, unlockFolderBtn } from '../delivery/folder-scan';
import { TreeMode } from '../delivery/class-tree';
import { NavHold, NavScope, navNext, navPrev } from './navigation';
import { refIndexOf, refKey } from '../delivery/ref-index';   // 【変更 0.1008】0.1007 までは navigation
import { TreeView } from './tree-view';
import { AuthList } from '../delivery/auth-list';   // 【変更 0.450】0.449 までは 14-pdf-meta-auth から
import { InspectPanel } from '../delivery/inspect-panel';   // 【追加 0.1063】
import { CadTools } from '../formats/cad/cad-tools';   // 【追加 0.1064】
import { PhotoPair } from '../formats/image/photo-pair';   // 【追加 0.1065】
import { SecondWindow } from './second-window';   // 【追加 0.1068】
import { SidePin } from './side-pin';   // 【追加 0.3344】
import { CadDiffView } from '../formats/cad/cad-diff-view';   // 【追加 0.3345】
import { FullText } from '../delivery/fulltext-search';   // 【追加 0.1069】
import { DeliveryMap } from '../delivery/delivery-map';   // 【追加 0.1066】
import { TreeAuth } from '../delivery/tree-auth';   // 【変更 0.450】0.449 までは 14-pdf-meta-auth から
import { LayerPanel, PageBar, currentViewKind } from './layer-page-bars';
import { Gallery, ImageView } from './gallery';
import { CadBigThumb } from './thumbnails';   // 【追加 0.4721】
import { TouchUi } from './touch-ui';
import { PrintUi, SvgPrintContext } from './print';
import { folderAttrContainer, handleDynamicClicks, overlayAttr } from './dynamic-clicks';
import { XmlInTree } from '../delivery/xml-in-tree';   // 【変更 0.1012】0.1011 までは formats/data/data-tree の中継から
import { PhotoAuth } from '../delivery/photo-auth';   // 【追加 0.768】ファイルの順序の EXIF の時刻
import { FileOrder } from './file-order';   // 【追加 0.768】
import { ZipReader } from '../../common/zip';   // 【追加 0.819】
import { ReadLogView } from './read-log-view';   // 【追加 0.861】
import { TiffRoute } from '../formats/image/tiff-queue';   // 【追加 0.866】
import { FormatSummary } from '../delivery/format-summary';
import { DirPicker } from './dir-picker';   // 【追加 0.1014】
import { DeliveryCompare } from '../delivery/delivery-compare';   // 【追加 0.993】
import { SpecCheck } from '../delivery/spec-check-view';   // 【追加 0.963】   // 【追加 0.867】
import { EARLY_RECENT_MS, RecentOpen } from './recent-open';   // 【追加 0.929】
import { isGoneError } from '../../common/errors';   // 【追加 0.929】
import { RecentStore } from '../../common/recent-store';   // 【追加 0.929】
import { GeoOverlay } from '../formats/geo/geo-overlay';   // 【追加 0.955】
import { tiffRouteLabel } from '../../tiff/jbig-file';   // 【追加 0.12361】
import { ViewTurn } from '../base/view-turn';   // 【追加 0.2221】
import { keepOwnKeys } from '../../common/html';   // 【追加 0.2281】Enter・Space を画面の共通キーに渡さない (48 回目のレビュー RF1)
// 【追加 0.819】ZIP の記録の CRC が 0 で中身と合わないものは、開くのを続けて札で知らせる (納品 ZIP・Office の部品など、画面の側で開くもの)
ZipReader.onCrcZero = (name: string) => showToast(ZipReader.crcZeroText(name), 'warn');
// =================================================================================================
// 【追加 0.298】起動時に動かす文 (init の呼び出し・イベントの登録・window への公開)。
// 0.297 までは各ファイルの中に宣言と混ざって書かれていた。順番はそのままで、ここに集めた (tools/hoist-statements.mjs)。
// ここはすべての宣言の後に動く。新しく起動時の処理を足すときは、ここに足す。
// =================================================================================================

// ---- prelude.js から ------------------------------------------------------------------------
// =================================================================================================
// 【新設 0.108】最後の受け皿となるエラーハンドラ
//
// 個々の処理は try/catch と Promise の reject で拾っているが、どこにも
// 拾われずに抜けた例外は、これまでコンソールに出るだけで画面には何も
// 出なかった。利用者から見ると「押したのに何も起きない」状態になる。
// ここで拾って、少なくとも「何が起きたか」を伝える。
//
// ・握り潰しはしない。console にはそのまま流して原因追跡できる状態を保つ。
// ・同じ文言を連発しないよう、直前と同じメッセージは 5 秒間抑制する。
(function installGlobalErrorHandlers() {
  let lastMsg = '', lastAt = 0;
  const notify = (kind: string, msg: string) => {   // 知らせを出す (同じ文は 5 秒に 1 度)
    const now = Date.now();
    if (msg === lastMsg && now - lastAt < 5000) return;
    lastMsg = msg; lastAt = now;
    showToast(kind + failReason(msg), 'error');   // 【変更 0.846】内部の失敗の言い回しに揃える
  };
  global.addEventListener('error', (ev: ErrorEvent) => {
    // <img> 等のリソース読み込み失敗もここに来る (target が Window でない)。
    // それは各所で個別に処理しているので、ここでは拾わない。
    if (ev.target && ev.target !== global) return;
    const m = (ev.error && ev.error.message) || ev.message || '不明なエラー';
    // 【追加 0.687】ResizeObserver の知らせが 1 フレームに収まらなかったという、ブラウザーの知らせ (例外ではない。
    // 次のフレームで届く)。大きな TIFF を窓で描くとき、表示の切り替えと重なって出ることがあった。画面には出さない
    if (/^ResizeObserver loop/.test(String(m))) { console.debug('[Qolédé] ' + m); return; }
    notify('思いがけない問題が起きました。', String(m).slice(0, 200));
  });
  global.addEventListener('unhandledrejection', (ev: PromiseRejectionEvent) => {
    const r = ev.reason;
    const m = (r && r.message) || (typeof r === 'string' ? r : '') || '不明なエラー';
    notify('処理の途中で問題が起きました。', String(m).slice(0, 200));
  });
})();

// ---- base/app-state.js から ------------------------------------------------------------------------
// -------------------------------------------------------------------------------------------------
window.addEventListener('beforeunload', (e) => {
  // 【削除 0.299】CAD・TIFF の Worker の URL の後始末。0.288・0.289 から Worker は Vite が作り、この URL は作らなくなった。
  // ファイル読み込み後に誤ってタブやウィンドウを閉じてしまうのを防ぐ
  // 【変更 0.209】「開く」で確かめたあとの読み込み直しでは聞かない (二重に聞いていた)
  if (AppState.files.length > 0 && !(AppState as any).leaving) {
    e.preventDefault();
    e.returnValue = '';
  }
});
// -------------------------------------------------------------------------------------------------
btnBack.addEventListener('click', () => {
  if (AppState.historyPointer > 0) {
    AppState.historyPointer--;
    AppState.isNavigating = true;
    showPreview(AppState.history[AppState.historyPointer]);
  }
});
// -------------------------------------------------------------------------------------------------
btnForward.addEventListener('click', () => {
  if (AppState.historyPointer < AppState.history.length - 1) {
    AppState.historyPointer++;
    AppState.isNavigating = true;
    showPreview(AppState.history[AppState.historyPointer]);
  }
});

// ---- formats/pdf/pdf-view.js から ------------------------------------------------------------------------
PdfPane.host.addEventListener('pointerdown', e => {
  if (!(e.target as HTMLElement).closest('a, button, input, select')) PdfPane.host.focus({ preventScroll: true });
});
PdfPane.stage.addEventListener('pointerdown', e => {
  const s = PdfPane.session;
  if (e.pointerType === 'touch') return;   // 【追加 0.194】指は TouchUi が受け持つ (ピンチ・スワイプのため)
  if (!s || !s.pdf || !PdfPane.current(s) || ![0, 1].includes(e.button) || PdfPane.drag) return;
  e.preventDefault();
  PdfPane.host.focus({ preventScroll: true });
  PdfPane.drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
  PdfPane.stage.setPointerCapture(e.pointerId);
  PdfPane.stage.classList.add('is-dragging');
});
PdfPane.stage.addEventListener('pointermove', e => {
  const d = PdfPane.drag, s = PdfPane.session;
  if (!d || d.id !== e.pointerId || !s || !PdfPane.current(s)) return;
  s.tx += e.clientX - d.x; s.ty += e.clientY - d.y;
  d.x = e.clientX; d.y = e.clientY;
  PdfPane.applyTransform(s);
});
for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  PdfPane.stage.addEventListener(name, (e: any) => {
    if (PdfPane.drag && PdfPane.drag.id === e.pointerId) PdfPane.endDrag();
  });
}
window.addEventListener('blur', () => PdfPane.endDrag());
PdfPane.stage.addEventListener('wheel', e => {
  const s = PdfPane.session;
  if (!s || !s.pdf || !PdfPane.current(s) || !e.deltaY) return;
  e.preventDefault();
  e.stopPropagation();
  const r = PdfPane.stage.getBoundingClientRect();
  // 【追加 0.514】文書モードでは、ページの中を上下に動かし、端で次 / 前のページへ (PdfPane.scrollBy)
  if (!e.ctrlKey && ViewMode.of(PdfPane.modeKey(s)) === 'doc') {   // 【変更 0.687】窓で描く TIFF は写真・画像のモード
    const d = ViewMode.pixels(e, r.height);
    PdfPane.scrollBy(d.dx, d.dy);
    return;
  }
  const delta = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? r.height : 1);
  const step = Math.min(4, Math.max(1, Math.abs(delta) / 100));
  const factor = (WheelZoomDir.isZoomIn(delta) ? 1.16 : 1 / 1.16) ** step;
  PdfPane.zoom(factor, e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2);
}, { passive: false });
pdfResizeObserver.observe(PdfPane.stage);
// 【追加 0.187】ネットから日本語の書体 (明朝・太字) が届いたら、表示中のページを描き直す。
// 文書は読み込み役 (qd-pdfium-loader) が開き直してあるので、ページを描くだけでよい。
window.addEventListener('qd-pdfium-fonts', () => {
  const s = PdfPane.session;
  if (s?.pdf && PdfPane.current(s)) PdfPane.render(s, s.requestedIndex, { keepError: true });
});
window.addEventListener('blur', PdfFocus.schedule);
pageEl('view-doc').addEventListener('focus', PdfFocus.schedule);
try {
  (document.getElementById('pdf-key-priority') as HTMLInputElement).checked = localStorage.getItem(PDF_KEY_PRIORITY_KEY) === 'on';
} catch {}
pageEl('pdf-key-priority').addEventListener('change', e => {
  try { localStorage.setItem(PDF_KEY_PRIORITY_KEY, (e.target as HTMLInputElement).checked ? 'on' : 'off'); } catch {}
  PdfFocus.handed = false;
  PdfFocus.steals = 0;
  PdfFocus.schedule();
});
document.addEventListener('pointerdown', () => { PdfFocus.handed = false; }, true);
window.addEventListener('keydown', e => {
  // 【修正 0.903】止めるのは文字を打ち込む欄だけ (チェックボックスなどは含めない。下の全体のキー操作と同じ。0.877 のレビューの K6)
  if (!PdfFocus.enabled() || isTypingTarget(e.target)) return;
  // 【修正 0.769】ボタン・リンクなど Enter で押せる部品の Enter は、その部品に任せる。0.766 までは PDF へフォーカスを移して止め、
  // 共通キー優先の間はツールバーのボタンをキーボードで押せなかった (0.680 のレビューの標準 PDF キー優先時の Enter 操作)
  if (e.key === 'Enter' && pressable(e.target)) return;
  if (e.key === 'Enter' || ((e.ctrlKey || e.metaKey) && ['f','p'].includes(e.key.toLowerCase()))) {
    PdfFocus.handed = true;
    pageEl('view-doc').focus();
    if (e.key === 'Enter') e.preventDefault();
  }
}, true);
PdfDisplay.init();
pageEl('tb-pdf-js').addEventListener('click', () => PdfDisplay.select('pdfjs'));
pageEl('tb-pdf-native').addEventListener('click', () => PdfDisplay.select('native'));

// ---- shell/preview-strategies.js から ------------------------------------------------------------------------
TextView.init();
OfficeView.init();

// ---- delivery/ref-strip.js から ------------------------------------------------------------------------
// -------------------------------------------------------------------------------------------------
// 窓の大きさが変わると、帯に入る枚数も変わる。現在地が外へ出ることが
// あるので送り直す。幅が 0 の状態 (最小化など) から戻ったときの復帰も
// ここが受け持つ。
// 【変更 0.245】札を並べるか、まとめるかも幅で変わるので組み直す。
window.addEventListener('resize', () => {
  if (!RefStrip.expanded) return;
  const c = RefStrip.cardsEl;
  const now = !c || !c.querySelector('.rs-more') ? false : (c.querySelector('.rs-tile') ? true : 'tight');
  if (RefStrip.compactCards() !== now) RefStrip.buildCards();
  RefStrip.mark(AppState.currentIndex);
});

// ---- delivery/folder-scan.js から ------------------------------------------------------------------------
// 【追加 0.537】ZIP のまま納品された成果品を開く
// 【修正 0.902】選ぶ画面を出すときに、前の失敗の文 (「ファイルではなく…」「フォルダ内にファイルが見つかりませんでした」など) を消す。
// 0.901 までは、選ぶ画面が開いているあいだも、取り消した後も、前の文が残った (0.877 のレビューの U12)
pageEl('zip-btn').addEventListener('click', () => { if (!folderPicking) { loadingStatus.innerText = ''; void ZipOpen.pick(); } });
// 【追加 0.929】選んだフォルダの扱い口から読む (「電子成果品フォルダを開く」と「最近開いた成果品」で共通)。鍵 (lockFolderBtn) は呼ぶ側が取る。
// 読めなかったときの例外は呼ぶ側へ投げる
async function openDirHandle(dirHandle: any) {
  folderBtn.hidden = true;
  resetAppState();
  ScanProgress.start();   // 【変更 0.220】「ファイルをスキャン中...」の代わりに件数を出す
  const filesArray = await getFilesFromDirectoryHandle(dirHandle, dirHandle.name + '/');
  if (filesArray.length === 0) {
    loadingStatus.innerText = ScanProgress.emptyText();   // 【修正 0.769】読めないファイルがあれば、空のフォルダと分けて知らせる (0.693 のレビューの 693-L1。0.766 までは用意した文言を使っていなかった)
    unlockFolderBtn();
    return;
  }
  loadingStatus.innerText = ScanProgress.done() + '\nディレクトリ構造を構築中...';   // 【変更 0.220】
  setTimeout(() => { RecentOpen.expect(dirHandle); startBuild(filesArray); }, 50);
}
// 【追加 0.929】「最近開いた成果品」の行を押したとき。ブラウザーに閲覧の許可を求め (1 回確かめる画面が出る)、許されればいつもと同じ流れで開く。
// 見つからなければ、その行に印を付けて知らせる
RecentOpen.opener = async (e) => {
  if (folderPicking) return;
  // 【修正 0.938】押した直後に読み込みの鍵を取る (936-01)。0.937 までは許可の確認と getFile を待つ間は鍵を取らず、その間に別の行や
  // 「フォルダを開く」を押すと、2 つの成果品の初期化と組み立てが並んで走った。許されない・見つからない・失敗のときは外す
  lockFolderBtn();
  loadingStatus.innerText = '';
  const h = e.handle;
  let perm = 'denied';
  try {
    perm = await h.queryPermission({ mode: 'read' });
    if (perm !== 'granted') perm = await h.requestPermission({ mode: 'read' });   // 押した直後なので、確かめる画面を出せる
  } catch (err) { console.warn(err); perm = 'denied'; }
  if (perm !== 'granted') {
    unlockFolderBtn();
    loadingStatus.innerText = '「' + e.name + '」の閲覧が許可されませんでした。もう一度押すと、ブラウザーが確かめる画面を出します。';
    return;
  }
  // 【修正 0.939】知らせは、次の操作を受け付ける前に書く (938-04)。0.938 は鍵を外してから履歴への記録 (ほかのタブの書き込みを待つことがある) を
  // 待ち、その後で知らせを書いたので、待っている間に別のフォルダを開くと、その結果の表示を古い知らせが上書きした。
  // 履歴への記録に失敗しても、次の操作は妨げない
  const gone = async () => {
    loadingStatus.innerText = '「' + e.name + '」が見つかりません。移動・削除されたか、USB メモリなどが外されています。\n「電子成果品フォルダを開く」か「圧縮ファイルを開く」で選び直してください。';
    unlockFolderBtn();
    try { await RecentStore.markGone(e.id); } catch (err) { ignored('記録できなくても、知らせは出ている', err); }
    void RecentOpen.render();
  };
  if (e.kind === 'file') {
    let f: File;
    try { f = await h.getFile(); } catch (err) {
      if (isGoneError(err)) { await gone(); return; }
      console.error(err); unlockFolderBtn(); loadingStatus.innerText = '圧縮ファイルを開けませんでした。'; return;
    }
    await ZipOpen.open(f, h);   // 鍵はそのまま引き継ぐ (open が取り直し、終われば外す)
    return;
  }
  try {
    await h.values().next();   // 見つかるかを先に確かめる (無ければ NotFoundError)
  } catch (err) {
    if (isGoneError(err)) { await gone(); return; }
    unlockFolderBtn();
    console.error(err); loadingStatus.innerText = 'フォルダへのアクセスに失敗しました。'; return;
  }
  try { await openDirHandle(h); } catch (err) {
    if (LoadCancel.handled(err)) return;   // 【追加 0.960】
    console.error(err);
    loadingStatus.innerText = 'フォルダへのアクセスに失敗しました。';
    unlockFolderBtn();
  }
};
RecentOpen.init();
// 【追加 0.1811】選ぶ画面 (showDirectoryPicker) の結果を受けて読む。「電子成果品フォルダを開く」と、本体が動き出す前に押されたとき
// (src/scripts/landing.ts がその場で選ぶ画面を開く。takeEarlyClicks) で共通。鍵 (lockFolderBtn) は呼ぶ側が取る
async function openPickedFolder(pick: Promise<FileSystemDirectoryHandle>) {
  let dirHandle: FileSystemDirectoryHandle;
  try {
    dirHandle = await pick;
  } catch (err) {
    // 取り消しは異常ではないので、そのまま選び直せるようにする
    if (errName(err) === 'AbortError') { unlockFolderBtn(); return; }
    console.error(err);
    loadingStatus.innerText = DirPicker.noteError(err) ? DirPicker.BLOCKED_MSG + DirPicker.DROP_HINT : 'フォルダへのアクセスに失敗しました。';
    unlockFolderBtn();
    return;
  }
  try {
    await openDirHandle(dirHandle);   // 【変更 0.929】履歴から開くときと共通にした
  } catch (err) {
    if (errName(err) === 'AbortError') { unlockFolderBtn(); return; }
    if (LoadCancel.handled(err)) return;   // 【追加 0.960】
    console.error(err);
    loadingStatus.innerText = `フォルダへのアクセスに失敗しました。`;
    unlockFolderBtn();
  }
}
folderBtn.addEventListener('click', async () => {
  if (folderPicking) return;   // 連打・二重起動をここで止める
  loadingStatus.innerText = '';
  lockFolderBtn();
  // 【変更 0.1014】管理者の設定などで選ぶ画面が止められていると分かった後は、input の webkitdirectory で選ぶ (shell/dir-picker)
  if (DirPicker.usable()) {
    await openPickedFolder((window as any).showDirectoryPicker());
  } else {
    // フォールバック：従来のディレクトリ選択（Firefox, Safari 等向け）
    const input = document.createElement('input');
    input.type = 'file';
    input.webkitdirectory = true; // ディレクトリ選択を有効化
    // ダイアログを閉じただけの場合 change は発火しないので、
    // cancel でボタンを戻す。cancel 非対応のブラウザ向けに、
    // ウインドウにフォーカスが戻ったときの保険も置く。
    // 【変更 0.939】鍵を外すのは 1 回だけにし、フォーカスの保険で先に外した後に change が届いたときは、鍵を取り直す (R-04)。
    // ファイルの多いフォルダでは、選ぶ画面が閉じてから change が届くまでに 800ms を超えることがあり、0.938 まではその間に鍵が外れて、
    // ほかの読み込みを始められた。その間にほかの読み込みが始まっていれば、こちらは捨てる
    let settled = false;
    const release = () => { if (!settled) { settled = true; unlockFolderBtn(); } };   // 開くボタンを使えるように戻す (1 度だけ)
    input.addEventListener('cancel', release);
    window.addEventListener('focus', function onBack() {
      window.removeEventListener('focus', onBack);
      setTimeout(() => {
        // 【修正 0.185】読み込みが始まっている (ボタンを隠した) ときは戻さない。0.184 は解析の途中で
        // ボタンが戻り、もう一度押すと 2 つの読み込みが混ざった。
        if (folderPicking && !AppState.files.length && !folderBtn.hidden) release();
      }, 800);
    });
    input.addEventListener('change', async (e) => {
      const picked = (e.target as HTMLInputElement).files;
      if (settled) { if (folderPicking) return; lockFolderBtn(); }
      settled = true;
      if (!picked || picked.length === 0) { unlockFolderBtn(); return; }
      // UIの状態をリセットしてローディング表示に切り替え
      folderBtn.hidden = true;
      loadingStatus.innerText = `ファイルをスキャン中...`;
      resetAppState();
      // 1. FileList を配列に変換
      // 2. buildDirectoryAndMetadata が要求する 'customPath' プロパティを
      //    webkitRelativePath からコピーして付与する
      const filesArray = Array.from(picked).map((file: any) => {
        // webkitRelativePath には "選択したフォルダ名/サブフォルダ/.../ファイル名" が入っている
        file.customPath = file.webkitRelativePath || file.name;
        return file;
      });
      // 【変更 0.220】ブラウザがまとめて渡した件数を出す (フォルダの数はパスから数える)
      const dirs = new Set();
      filesArray.forEach((f: any) => { const p = f.customPath.split('/'); for (let k = 2; k < p.length; k++) dirs.add(p.slice(0, k).join('/')); });
      loadingStatus.innerText = 'ファイル ' + filesArray.length.toLocaleString('ja-JP') + ' 件・フォルダ ' + dirs.size.toLocaleString('ja-JP') + ' 件を読み込みました。\nディレクトリ構造を構築中...';
      // UIの描画更新を待つために setTimeout で非同期化
      setTimeout(() => { RecentOpen.expect(null); startBuild(filesArray); }, 50);   // 【変更 0.929】扱い口が無いので履歴には残さない
    });
    input.click();
  }
});
// -------------------------------------------------------------------------------------------------
// 【追加 0.264】自動の確かめ用の入口。アドレスに ?test を付けて開いたときだけ window.QoledeTest を作る
// (ふだんの使い方では何も変わらない)。フォルダを選ぶ画面を通さずに、渡したファイルを読み込んで表示する。
//   await QoledeTest.openFiles([File, …])   File の customPath に "フォルダ名/…/ファイル名" を付けて渡す
//   await QoledeTest.preview('ファイル名')  そのファイルをプレビューに出す (読み込みの終わりは呼ぶ側が待つ)
if (new URLSearchParams(location.search).has('test')) {
  window.QoledeTest = {
    async openFiles(files: File[]) {   // 渡したファイルを成果品として開く (試験用)
      folderBtn.hidden = true;
      resetAppState();
      RecentOpen.expect(null);   // 【追加 0.929】
      await startBuild(files);
      return AppState.files.filter(f => f.type !== 'folder').length;
    },
    async preview(name: string) {   // 名前のファイルを表示する (試験用)
      const i = AppState.files.findIndex(f => f.type !== 'folder' && f.name === name);
      if (i >= 0) await showPreview(i, { force: true });
      return i;
    }
  };
}
// -------------------------------------------------------------------------------------------------
// 【追加 0.222】起動画面へのフォルダのドラッグ＆ドロップ
//
// 落としたフォルダを、ボタンで選んだときと同じ流れ (スキャン中の件数 → startBuild) で読む。
// Edge・Chrome は getAsFileSystemHandle でフォルダの扱い口を受け取り、getFilesFromDirectoryHandle で
// 読む。使えないブラウザは webkitGetAsEntry でたどる。どちらも drop の処理の中ですぐに取り出す
// (処理を抜けると DataTransfer の中身は読めなくなる)。
// 【追加 0.3361】落とした物を drop の処理の中ですぐ取り出した形。起動画面へのドロップと、本体が動き出す前のドロップ
// (src/scripts/landing.ts が受け止めて window.QdEarlyFolder.drop に置く。takeEarlyClicks) で共通
type Dropped = NonNullable<NonNullable<Window['QdEarlyFolder']>['drop']>;
function dropOf(e: DragEvent): Dropped {   // 落とした物の数・入り口・ファイル・扱い口を受け取る (drop の処理の中で呼ぶ)
  const items = Array.from((e.dataTransfer && e.dataTransfer.items) || []).filter(it => it.kind === 'file');
  const it: any = items.length === 1 ? items[0] : null;
  return {
    count: items.length,
    entry: it && it.webkitGetAsEntry ? it.webkitGetAsEntry() : null,
    // 【追加 0.537】ZIP ファイル 1 つを落としたとき用 (webkitGetAsEntry が無いブラウザでも、名前が .zip のファイルなら開く)
    file: it && it.getAsFile ? it.getAsFile() : null,
    // 【変更 0.929】扱い口も受け取り (drop の処理の中ですぐ求める)、履歴に残せるようにする。受け取れなければ扱い口なしで開く
    handle: it && it.getAsFileSystemHandle ? it.getAsFileSystemHandle().catch((): null => null) : null,
  };
}
// 落とした物を開く。鍵 (lockFolderBtn) はここで取る
function openDropped(d: Dropped) {
  if (d.count !== 1) {
    loadingStatus.innerText = d.count > 1 ? 'フォルダは 1 つだけドラッグ＆ドロップしてください。' : 'フォルダか圧縮ファイル (ZIP・7z・LZH など) をドラッグ＆ドロップしてください。';   // 【変更 0.920】「落として」を「ドラッグ＆ドロップして」に (作者の依頼。以下 2 か所も)
    return;
  }
  const entry = d.entry;
  // 【追加 0.537】ZIP ファイル 1 つを落としたときは、その中身を成果品として開く
  // (webkitGetAsEntry が無いブラウザでも、名前が .zip のファイルなら開く。「.zip」という名前のフォルダは entry で除く)
  const zf = d.file;
  if (zf && ZipOpen.isArchiveName(zf.name) && !(entry && entry.isDirectory)) {   // 【変更 0.4841】ZIP 以外の書庫 (7z・LZH・tar・tar.gz) も
    const zp = d.handle || Promise.resolve(null);
    lockFolderBtn();   // 【修正 0.938】扱い口を待つ間も鍵を取っておく (936-01 と同じ。待つ間にほかの読み込みを始めさせない)
    void zp.then(h => ZipOpen.open(zf, h && h.kind === 'file' ? h : null));
    return;
  }
  if (entry && !entry.isDirectory) {
    loadingStatus.innerText = 'ファイルではなく、電子成果品のフォルダ (か圧縮ファイル) をドラッグ＆ドロップしてください。';
    return;
  }
  const handleP = d.handle || Promise.resolve(null);
  lockFolderBtn();   // 落とした直後に動きを止める (0.221 と同じ)
  folderBtn.hidden = true;
  resetAppState();
  ScanProgress.start();
  (async () => {
    let filesArray;
    let dropHandle: any = null;   // 【追加 0.929】
    try {
      const h = await handleP;
      if (h && h.kind === 'directory') dropHandle = h;
      if (h && h.kind === 'directory') filesArray = await getFilesFromDirectoryHandle(h, h.name + '/');
      else if (h && h.kind === 'file') throw Object.assign(new Error('file'), { name: 'NotDir' });
      else if (entry && entry.isDirectory) filesArray = await readDropEntry(entry, entry.name + '/');
      else throw Object.assign(new Error('file'), { name: 'NotDir' });
    } catch (err) {
      if (LoadCancel.handled(err)) return;   // 【追加 0.960】
      if (errName(err) !== 'NotDir') console.error(err);
      loadingStatus.innerText = errName(err) === 'NotDir' ? 'ファイルではなく、電子成果品のフォルダをドラッグ＆ドロップしてください。' : 'フォルダへのアクセスに失敗しました。';
      unlockFolderBtn();
      return;
    }
    if (filesArray.length === 0) {
      loadingStatus.innerText = ScanProgress.emptyText();   // 【修正 0.769】読めないファイルがあれば、空のフォルダと分けて知らせる (0.693 のレビューの 693-L1。0.766 までは用意した文言を使っていなかった)
      unlockFolderBtn();
      return;
    }
    loadingStatus.innerText = ScanProgress.done() + '\nディレクトリ構造を構築中...';
    setTimeout(() => { RecentOpen.expect(dropHandle); startBuild(filesArray); }, 50);   // 【変更 0.929】
  })();
}
(function initFolderDrop() {
  const ss = document.getElementById('start-screen');
  if (!ss) return;
  const active = () => ss.style.display !== 'none' && !folderPicking;   // 起動画面が出ていて、フォルダを選んでいる途中でないか
  const hasFiles = (e: DragEvent) => !!(e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files'));   // 引いているものがファイルか
  let depth = 0;
  const clear = () => { depth = 0; ss.classList.remove('qd-drop'); };   // 引いている印を消す
  ss.addEventListener('dragenter', (e) => {
    if (!active() || !hasFiles(e)) return;
    e.preventDefault();
    depth++;
    ss.classList.add('qd-drop');
  });
  ss.addEventListener('dragover', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();   // 落とせる場所にする (しないとブラウザがファイルを開いてしまう)
    if (e.dataTransfer) e.dataTransfer.dropEffect = active() ? 'copy' : 'none';
  });
  ss.addEventListener('dragleave', () => { if (--depth <= 0) clear(); });
  ss.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    clear();
    if (!active()) return;
    openDropped(dropOf(e));
  });
  // 起動画面の外 (閲覧中) に落としたときは何もしない。起動画面の上ではブラウザにファイルを開かせない
  // 【変更 0.227】閲覧中もブラウザにファイルを開かせない (ページを離れて、読み込んだ成果品が消えるため。
  // コードレビュー_0226 の N4)。閲覧中は落とせない印 (dropEffect = none) にして、落としても何もしない
  window.addEventListener('dragover', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    if (ss.style.display === 'none' && e.dataTransfer) e.dataTransfer.dropEffect = 'none';
  });
  window.addEventListener('drop', (e) => { if (hasFiles(e)) e.preventDefault(); });
})();

// ---- shell/navigation.js から ------------------------------------------------------------------------
NavScope.init();
NavHold.init();   // 【追加 0.464】
// 【追加 0.768】ファイルの順序の日付順で、写真の同じ撮影年月日の中を並べる撮影時刻。信憑性確認と同じ読み取り専用の経路 (scanJpeg・exifRaw) で読む
FileOrder.exifReader = (u8: Uint8Array) => {
  const j = PhotoAuth.scanJpeg(u8);
  const r = j ? PhotoAuth.exifRaw(j.app1) : null;
  return r?.dto ? new TextDecoder('latin1').decode(r.dto).replace(/\0+$/, '') : null;
};
// -------------------------------------------------------------------------------------------------
window.jumpToFileName = (fileName) => {
  // 【修正 0.148】参考図ファイル名はフォルダ付きで書かれていることが
  // あるので、ファイル名だけに正規化してから索引を引く。
  // これまでは PHOTO/REF/位置図.JPG のような値がそのまま鍵にされ、
  // ファイルが同梱されていても「見つかりません」になっていた。
  const lowerName = refKey(fileName);   // 【変更 0.622】フォルダ付きならフォルダも見る (第 3 回の別レビューの R7)
  // 【修正後】Mapからの高速取得
  const index = refIndexOf(lowerName, AppState.currentIndex);   // 【変更 0.279】見ている写真と同じ成果品の中の図 (R1)
  if (index !== -1) {
    // 【追加 0.149】飛ぶ前に見ていた写真を控える。飛び先で「写真に戻る」
    // を出すのに使う。同じファイルへの空振りは控えない。
    // 【変更 0.245】控え方と基準の決め方を帯の札と同じにする (RefStrip.openRef)。
    // 右下の参考図ボタンと属性の「開く」がここを通る。
    RefStrip.openRef(index);
  } else {
    // 【修正 v0.89】ここは fileName を出すべき箇所だが、スコープに存在しない
    // xmlFile を参照していたため ReferenceError になり、
    // 「参考図が見つからない」ときに何も通知されず無反応に見えていた。
    showToast(`指定された参考図ファイル (${fileName}) が見つかりませんでした。電子成果品フォルダ内にファイルが存在するか確認してください。`, 'warning');
    //            alert("指定された参考図ファイル (" + fileName + ") が見つかりませんでした。\n電子成果品フォルダ内にファイルが存在するか確認してください。");
  }
};

// ---- 14-pdf-meta-auth.js から ------------------------------------------------------------------------
// 【変更 0.160】案内の中のボタンは、この表示だけ PDF.js で開き直す。
// (0.186 から PDF.js は PDFium に替わった。0.193 でボタンの文字も「PDFiumで表示する」に直した)
// codex 0.159 まではツールバーと同じ select() を呼んでいたため、白画面を
// 1 度救っただけで、利用者が選んだ「標準PDF」の保存設定まで PDF.js に
// 書き換えていた。自動の切り替え (fallback) と同じく保存設定は変えない。
// 既定を変えたいときはツールバーのボタンを使う。
pageEl('native-pdf-rescue').addEventListener('click', () => {
  const i = AppState.currentIndex;
  if (!PdfDisplay.isPdf(AppState.files[i])) return;
  showPreview(i, { force: true, pdfAttempt: PdfDisplay.attempt, pdfMode: 'pdfjs' });
});
AuthList.init();
InspectPanel.init();   // 【追加 0.1063】検査の印
CadTools.init();   // 【追加 0.1064】図面で測る・文字を探す
PhotoPair.init();   // 【追加 0.1065】写真を 2 枚並べる・明るさ
SecondWindow.init();   // 【追加 0.1068】別の窓に出す
SidePin.init();   // 【追加 0.3344】書類と図面を並べて見る
CadDiffView.init();   // 【追加 0.3345】図面の新旧を重ねて比べる
DeliveryMap.init();   // 【追加 0.1066】成果品の地図
FullText.init();   // 【追加 0.1069】本文で探す
InspectPanel.next = () => NavHold.key(1, false);
TouchUi.authAvailable = () => AuthList.hasTargets();
StatusBar.pdfRoute = (f) => PdfDisplay.route(f);   // 【追加 0.839】
ReadLogView.init();   // 【追加 0.861】読み取り結果の一覧
DeliveryCompare.init();   // 【追加 0.993】納品の比べ合わせ
// 【追加 0.866】TIFF の表示の経路: 窓で描いている (精細表示・全体像で表示中) か、PDFium で全体の絵か、自前の復号か
StatusBar.tiffRoute = (f) => {
  const pane = PdfDisplay.tiffPaneRoute(f);
  if (pane) return pane;
  const r = f.file ? TiffRoute.get(f.file) : undefined;
  if (r === 'pdfium') return { label: 'TIFF (PDFium で全体)', title: 'ページ全体の絵を PDFium で作って出しています' };
  if (r === 'self') return { label: tiffRouteLabel(f.name) + ' (自前の復号)', title: 'Qolédé の中の復号で、ページ全体の絵を作って出しています' };
  return null;
};
FormatSummary.init(() => ReadLogView.show('format'));
SpecCheck.init(() => ReadLogView.show('spec'));   // 【追加 0.963】簡易整合確認の状態表示から、簡易整合確認だけの一覧を開く   // 【追加 0.867】形式の集計から、形式だけの一覧を開く
// 【追加 0.683】下の状態表示の信憑性の件数。Enter・Space はファイルの送りに渡さない
{
  const sa = pageEl('sb-auth');
  sa.addEventListener('click', () => AuthList.openNg());
  keepOwnKeys(sa);
}   // 【追加 0.548】

// ---- shell/gallery.js から ------------------------------------------------------------------------
window.resetImageTransform = () => ImageView.reset();

// ---- shell/toolbar.js から ------------------------------------------------------------------------
document.addEventListener('fullscreenchange', () => {
  const btn = pageEl('fullscreen-btn');
  if (document.fullscreenElement) {
    btn.title = "全画面表示を元に戻す (F)";
    btn.textContent = "復帰";
    btn.classList.add('active');
  } else {
    btn.title = "全画面表示 (F)";
    btn.textContent = "全画面";
    btn.classList.remove('active');
  }
  if (window.currentCadRenderer) {
    setTimeout(() => window.currentCadRenderer && window.currentCadRenderer._onResize(), 120);
  }
});

// =================================================================================================
// キーボード
// 【修正 v0.89】
//  ・Ctrl/Alt/Meta 併用時にブラウザ標準操作(Ctrl+F 等)を奪っていた問題を修正。
//  ・Shift+← が「前のファイル」と「履歴を戻る」を二重に実行していた問題を修正
//    (履歴は Alt+←/→ に変更し、先に判定して return する)。
// =================================================================================================
// 【追加 0.903】フォーカスが表示領域の外 (body・ボタンなど) にあるときの ↑↓・PageUp/Down・End で、表示中の文書を送る量
// (0.877 のレビューの K7)。行は 40 px、ページは高さの 9 割
const KEY_SCROLL_LINE_PX = 40;
const KEY_SCROLL_PAGE_RATIO = 0.9;
const KEY_SCROLL_FIND_DEPTH = 3;      // 送れる箱を探す深さ
const KEY_SCROLL_FIND_NODES = 64;     // 1 段で見る部品の数
/* いま表示している、縦に送れる表示領域 (文字・Markdown・Word・表・一覧)。無ければ null */
function scrollableView(): HTMLElement | null {
  const canScroll = (c: HTMLElement) => c.scrollHeight > c.clientHeight + 1 && /^(auto|scroll)$/.test(getComputedStyle(c).overflowY);   // 縦に巻ける要素か
  for (const id of ['view-text', 'view-md', 'view-office', 'view-folder']) {
    const el = document.getElementById(id);
    if (!el || !el.getClientRects().length) continue;
    if (canScroll(el)) return el;
    // 表 (CSV・Excel の簡易表示) などは、中の箱が送れる。浅い所 (3 段まで) だけを探す (行・セルまでは見ない)
    let level: HTMLElement[] = [el];
    for (let d = 0; d < KEY_SCROLL_FIND_DEPTH && level.length; d++) {
      const next: HTMLElement[] = [];
      for (const p of level) for (const c of Array.from(p.children) as HTMLElement[]) {
        if (next.length >= KEY_SCROLL_FIND_NODES) break;
        if (canScroll(c)) return c;
        next.push(c);
      }
      level = next;
    }
  }
  return null;
}
/*
 * 【追加 0.903】↑↓・PageUp/Down・End で表示中の文書を送る。送ったら真。フォーカスが送れる領域・パネル・ツリーの中にあるときは、
 * ブラウザーの標準の動き (その領域を送る) に任せる。0.902 まではフォーカスが body にあると 1 行も送れなかった (K7)
 */
function scrollViewByKey(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement;
  if (t?.closest && t.closest('#sidebar, #settings-pop, #print-pop, #attr-host, #overlay-layers, [role="menu"], [role="dialog"], [role="listbox"]')) return false;
  const v = scrollableView();
  if (!v || (t && v.contains(t))) return false;
  const page = Math.max(KEY_SCROLL_LINE_PX, Math.round(v.clientHeight * KEY_SCROLL_PAGE_RATIO));
  switch (e.key) {
    case 'ArrowDown': v.scrollTop += KEY_SCROLL_LINE_PX; break;
    case 'ArrowUp': v.scrollTop -= KEY_SCROLL_LINE_PX; break;
    case 'PageDown': v.scrollTop += page; break;
    case 'PageUp': v.scrollTop -= page; break;
    case 'End': v.scrollTop = v.scrollHeight; break;
    default: return false;
  }
  return true;
}
/*
 * 【追加 0.903】ヘルプを出しているあいだのキー (0.877 のレビューの K2)。Esc・H・? で閉じ、↑↓・PageUp/Down・Space・Home・End は
 * ヘルプの中身を送り、Tab はヘルプの中で回す。ほかのキーは裏のビューワへ渡さない。0.902 までは → ・Space・PageDown が
 * 幕の裏のファイル・ページを送り、A で裏の属性が開いた
 */
function helpKey(e: KeyboardEvent) {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const el = pageEl('overlay-help');
  if (e.key === 'Escape' || e.key === 'h' || e.key === 'H' || e.key === '?') { e.preventDefault(); toggleHelp(); return; }
  if (e.key === 'Tab') { trapTab(e, el); return; }
  if ((e.key === ' ' || e.key === 'Enter') && pressable(e.target)) return;
  const body = el.querySelector<HTMLElement>('.help-body');
  if (!body || body.contains(e.target as Node)) return;   // 中身にフォーカスがあれば、ブラウザーが送る
  const page = Math.max(KEY_SCROLL_LINE_PX, Math.round(body.clientHeight * KEY_SCROLL_PAGE_RATIO));
  switch (e.key) {
    case 'ArrowDown': body.scrollTop += KEY_SCROLL_LINE_PX; break;
    case 'ArrowUp': body.scrollTop -= KEY_SCROLL_LINE_PX; break;
    case 'PageDown': case ' ': body.scrollTop += page; break;
    case 'PageUp': body.scrollTop -= page; break;
    case 'Home': body.scrollTop = 0; break;
    case 'End': body.scrollTop = body.scrollHeight; break;
    default: return;
  }
  e.preventDefault();
}
// 【追加 0.1851】出しているあいだはキーを裏のビューワへ渡さない一覧・窓 (上から順に見る)。Ctrl・Alt・⌘ の無い Esc (と alsoClose) で閉じ、
//   Tab は el の中で回す (el が無いものは回さない)。0.1850 までは keydown の中に同じ形の if を 5 つ並べていた (32 回目のレビュー RF1)
//   ・読み取り結果の一覧 (0.903)、本文で探すの窓 (0.1069)、成果品の地図 (0.1066。矢印キーは地図が使う)、検査の印の一覧 (0.1063)、
//     信憑性確認・改ざん検知の一覧 (0.948。K でも閉じる)
const OVERLAY_KEYS: { open: () => boolean; close: () => void; el: () => HTMLElement | null | undefined; alsoClose?: (e: KeyboardEvent) => boolean }[] = [
  { open: () => ReadLogView.isOpen(), close: () => ReadLogView.hide(), el: () => ReadLogView.el },
  { open: () => FullText.isOpen(), close: () => FullText.close(), el: () => FullText.el },
  { open: () => DeliveryMap.isOpen(), close: () => DeliveryMap.close(), el: () => null },
  { open: () => InspectPanel.listOpen(), close: () => InspectPanel.hideList(), el: () => InspectPanel.list },
  { open: () => AuthList.isOpen(), close: () => AuthList.hide(), el: () => AuthList.el,
    alsoClose: e => (e.key === 'k' || e.key === 'K') && !isTypingTarget(e.target as Element) },
];
window.addEventListener('keydown', (e) => {
  // 【追加 0.1153】日本語入力の変換中のキー (確定の Enter・取り消しの Esc など) は変換に任せる (0.1153 のレビューの R2)。0.1152 までは
  // 検索欄で変換を取り消す Esc で、本文で探すの窓が閉じ、ツリーの検索欄などからはフォーカスが外れて打っていた文字が確定した
  if (imeBusy(e)) return;
  // 【追加 0.903】ヘルプ・読み取り結果の一覧 (形式の一覧) を出しているあいだは、キーを裏のビューワへ渡さない (K2・K3)。
  // 読み取り結果の一覧は、0.902 までは一覧の中にフォーカスがあるときだけ止めたので、中の文字を押す (フォーカスが body へ移る) と
  // Esc で閉じなくなり、→ で裏のファイルが変わった
  if (helpIsOpen()) { helpKey(e); return; }
  // 【変更 0.1851】一覧・窓を出しているあいだの扱いを表 (OVERLAY_KEYS) にまとめた (32 回目のレビュー RF1)。0.1850 までは同じ形の if を 5 つ並べていた
  const ov = OVERLAY_KEYS.find(o => o.open());
  if (ov) {
    if (!e.ctrlKey && !e.metaKey && !e.altKey) {
      if (e.key === 'Escape' || (ov.alsoClose && ov.alsoClose(e))) { e.preventDefault(); ov.close(); }
      else { const el = ov.el(); if (el) trapTab(e, el); }
    }
    return;
  }
  // 【追加 0.132】SELECT を加えた。ページ送りの帯にドロップダウンを
  // 置いたため、そこにフォーカスがある状態の ←→ や Space を横取りすると
  // 「選択肢を変えたつもりが隣のファイルへ移動していた」ことになる。
  // 【修正 0.903】止めるのは文字を打ち込む欄だけにした (K6)。0.902 までは INPUT を全部止めたので、チェックボックス・ラジオボタンを
  // マウスで押した後 (フォーカスが残る) は、← → の送りも H も効かなかった。チェックボックスなどが自分で使うキー (Space、ラジオの矢印) は
  // 部品に任せ、ほかのキーは下の処理へ通す
  if (isTypingTarget(e.target)) {
    if (e.key === 'Escape') (e.target as HTMLElement).blur();
    return;
  }
  if (!e.altKey && !e.ctrlKey && !e.metaKey && choiceOwnsKey(e.target, e.key)) return;
  // 【修正 0.769】フォーカスしたボタン・リンクの Space・Enter は、その部品を押す (ブラウザーの標準)。0.766 までは Space を
  // ファイルの送りに使い、属性などのボタンをキーボードで押せなかった (0.680 のレビューの属性ボタンの Space 操作)
  if ((e.key === ' ' || e.key === 'Enter') && !e.altKey && !e.ctrlKey && !e.metaKey && pressable(e.target)) return;
  // 【追加 0.178】ライブラリの Excel 表示 (セルの選択) にフォーカスがあるあいだは、
  // 矢印キーなどをセルの移動に使わせる (←→ でファイルが変わらないように)。
  // Esc でフォーカスを外すと、いつものキー操作に戻る。
  if (OfficeView.ownsKeys(e.target as Element)) {
    if (e.key === 'Escape') { if (document.activeElement && (document.activeElement as any).blur) (document.activeElement as any).blur(); return; }
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown', ' ', 'Tab', 'Enter', 'Backspace'].includes(e.key)) return;
  }
  // 【追加 0.525】動画にフォーカスがあるあいだの矢印と Space は、再生の操作 (ブラウザーの標準)
  if (VideoView.ownsKeys(e.target as Element) || AudioView.ownsKeys(e.target as Element)) {   // 【変更 0.740】音声も
    if (e.key === 'Escape') { (e.target as HTMLElement).blur(); return; }
    if (!e.altKey && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', ' '].includes(e.key)) return;
  }
  // 【追加 0.164】起動画面 (ランディングページ) を出しているあいだは、
  // スクロールに使うキーと Alt の組み合わせを本体の操作に回さない。
  // ここで Space・Home・矢印などを横取りすると、起動画面を下へ送れず、
  // フォーカスしたボタンを Space で押すこともできない。Alt + ← → は
  // ブラウザの「戻る / 進む」に任せる。本体はまだ何も開いていない
  // ので、失われる操作は無い。H / ? のヘルプと Esc はそのまま働く。
  const startShown = pageEl('start-screen').style.display !== 'none';
  if (startShown && (e.altKey || [' ', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown',
    'Home', 'End', 'PageUp', 'PageDown', 'Backspace'].includes(e.key))) return;
  // 【追加 0.952】起動画面では、ヘルプ (H・?)・Esc・表示の色 (1〜3) のほかの 1 文字のキーを受けない。0.951 までは K で空の信憑性確認の
  // 一覧が出て、T でツリーを隠す設定が黙って保存され、次に開いた成果品にツリーが出なかった
  if (startShown && !e.ctrlKey && !e.metaKey && !['h', 'H', '?', 'Escape', '1', '2', '3'].includes(e.key)) return;
  if (!e.altKey && !e.ctrlKey && !e.metaKey &&   // 【修正 0.439】Alt + ← → はツリーにフォーカスがあっても履歴へ
    (e.target as HTMLElement).closest && (e.target as HTMLElement).closest('#file-tree')) {
    // ツリーにフォーカスがあるときの ↑↓ などは TreeView 側で処理済み。
    // 【変更 0.603】← → はツリーでは扱わず、下のファイル送りへ通す (フォーカスの有無で送り・戻しの順が変わらないように)
    if (['ArrowUp', 'ArrowDown', 'Home', 'End', 'Enter'].includes(e.key)) return;
  }
  // 履歴(Alt + ← / →)を最優先で処理する
  if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
    e.preventDefault();
    pageEl(e.key === 'ArrowLeft' ? 'btn-back' : 'btn-forward').click();
    return;
  }
  // 【追加 0.462】ほかのアプリでおなじみのキーを足す (操作性の改善案_0418 の 5.3・4-E。今までのキーはそのまま)
  //   Alt + ↑ … 1 つ上のフォルダへ (エクスプローラー)   Alt + Enter … 属性 (エクスプローラーのプロパティ)
  //   Ctrl + Home / End … 最初 / 最後のページ・シート (ページ送りの帯が出ているときだけ)
  if (e.altKey && !e.ctrlKey && !e.metaKey && e.key === 'ArrowUp') { e.preventDefault(); goUp(); return; }
  if (e.altKey && !e.ctrlKey && !e.metaKey && e.key === 'Enter') { e.preventDefault(); pageEl('attr-toggle-btn').click(); return; }
  if (e.ctrlKey && !e.altKey && !e.metaKey && (e.key === 'Home' || e.key === 'End')) {
    if (PageBar.jump(e.key === 'Home' ? 'first' : 'last')) e.preventDefault();
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return; // ブラウザ標準操作を邪魔しない
  // 【追加 0.197】信憑性確認・改ざん検知の一覧を出しているあいだは、Esc と K だけを受ける (【変更 0.948】上のヘルプの次へ移した)
  // 【追加 0.1140】EPUB は PageDown・PageUp・↑↓・End で本文を送る (章の端では次・前の章へ)。← → はファイル送りのまま
  if (EpubView.key(e)) { e.preventDefault(); return; }
  switch (e.key) {
    case 'ArrowRight':
    case ' ':
      e.preventDefault(); NavHold.key(1, e.repeat); break;   // 【変更 0.464】押しっぱなしの送り方 (NavHold) に従う
    case 'ArrowLeft':
      e.preventDefault(); NavHold.key(-1, e.repeat); break;
    case 'Backspace':
      e.preventDefault(); goUp(); break;
    case 'Home':
      e.preventDefault(); goRoot(); break;
    // 【変更 0.132】TIFF のページと CAD のシートを同じ入口にまとめた。
    // 【変更 0.903】ページ・シートが無い表示 (長い文字・Word・Markdown・表・一覧) では、表示を 1 画面ぶん送る (K7)
    case 'PageDown':
      if (PageBar.step(1) || scrollViewByKey(e)) e.preventDefault();
      break;
    case 'PageUp':
      if (PageBar.step(-1) || scrollViewByKey(e)) e.preventDefault();
      break;
    // 【追加 0.903】↑↓ は 1 行ぶん、End は末尾へ (K7)。先頭へは Home ではなく PageUp で戻る (Home は「ルートへ」に使っている)
    case 'ArrowDown':
    case 'ArrowUp':
    case 'End':
      if (scrollViewByKey(e)) e.preventDefault();
      break;
    case '+':
    case ';':
    case '=':
      e.preventDefault(); ViewCmd.zoom(1.25); break;
    case '-':
      e.preventDefault(); ViewCmd.zoom(1 / 1.25); break;
    case '0':
      e.preventDefault(); ViewCmd.fit('both'); break;
    case '1':
      ViewTheme.apply('white'); break;
    case '2':
      ViewTheme.apply('black'); break;
    case '3':
      ViewTheme.apply('system'); break;   // 【追加 0.223】
    case 'a':
    case 'A':
      pageEl('attr-toggle-btn').click(); break;
    case 'l':
    case 'L':
      LayerPanel.toggle(); break;
    case 'f':
    case 'F':
      pageEl('fullscreen-btn').click(); break;
    case 'g':   // 【追加 0.955】写真地図・シェープファイルを地図に重ねる (開ける写真・.shp のときだけ)
    case 'G':
      if (GeoOverlay.offered) GeoOverlay.toggle(); break;
    case 't':   // 【追加 0.194】
    case 'T':
      TouchUi.toggleTree(); break;
    case 's':   // 【追加 0.1069】成果品の本文で探す
    case 'S':
      e.preventDefault(); FullText.open(); break;   // 【変更 0.13431】押した s が「探す文字」の欄に入らないように
    case 'o':   // 【追加 0.1068】写真・PDF を別の窓に出す
    case 'O':
      SecondWindow.toggle(); break;
    case 'y':   // 【追加 0.3344】今の表示 (図面・PDF・写真) を左に残して、書類と図面を並べて見る
    case 'Y':
      SidePin.toggle(); break;
    case 'w':   // 【追加 0.1065】写真を 2 枚並べる (写真を出しているとき)
    case 'W':
      PhotoPair.toggle(); break;
    case 'd':   // 【追加 0.1064】図面で測る・文字を探す (図面を出しているときだけ)
    case 'D':
      CadTools.toggle(); break;
    case 'i':   // 【追加 0.1063】検査の印
    case 'I':
      InspectPanel.toggle(); break;
    case 'k':   // 【追加 0.197】
    case 'K':
      AuthList.toggle(); break;
    case 'm':   // 【追加 0.514】操作のモード (図面・写真 ⇔ 文書) を切り替える
    case 'M':
      TouchUi.toggleMode(); break;
    case 'r':   // 【追加 0.213】表示を右へ 90 度 (Shift+R で左へ)。CapsLock の R は右へ
    case 'R':
      ViewCmd.rotate(e.shiftKey ? -90 : 90); break;
    case 'h':
    case 'H':
    case '?':
      toggleHelp(); break;
    case 'Escape':
      if (pageEl('overlay-help').style.display === 'flex') toggleHelp();
      // 【追加 0.903】引き出し式のツリー (幅 900px 以下) が開いていれば閉じる (K4)。0.902 までは Esc で閉じなかった
      else if (TouchUi.drawer && document.body.classList.contains('tree-open')) TouchUi.setDrawerOpen(false);
      else if (LayerPanel.open) LayerPanel.hide();
      else if (GeoOverlay.isOpen) GeoOverlay.close();   // 【追加 0.955】
      // 【追加 0.1951】検査の印の欄 (I) も Esc で閉じる。0.1950 までは閉じず、ほかの欄 (レイヤ・地図の重ね・属性) と違った (37 回目のレビュー R1)
      else if (InspectPanel.isOpen()) InspectPanel.hide();
      else if (pageEl('overlay-attr').classList.contains('show')) {
        pageEl('attr-toggle-btn').click();
      }
      break;
    case '/':
      TouchUi.openSearch();
      e.preventDefault();
      pageEl('tb-search').focus();
      break;
  }
});

// =================================================================================================
// 右ペインのホイール
// 【変更 v0.89】
//  ・図面/写真の上 → 拡大縮小(前後移動はしない)
//  ・左右の◀▶エリア → 何もしない(帯は pointer-events:none)
//  ・ギャラリー/文書/テキスト → 通常の縦スクロール
// =================================================================================================
// 【追加 0.462】マウスの「戻る」「進む」ボタン (ボタン 3・4) で閲覧履歴を戻る / 進む (エクスプローラー・ブラウザと同じ)。
// ブラウザ自身の「戻る」にさせると、読み込んだ成果品を離れようとするので止める。起動画面ではブラウザに任せる
window.addEventListener('mouseup', (e) => {
  if ((e.button !== 3 && e.button !== 4) || pageEl('start-screen').style.display !== 'none') return;
  e.preventDefault();
  pageEl(e.button === 3 ? 'btn-back' : 'btn-forward').click();
});
// 【追加 0.462】Ctrl + ホイール (トラックパッドのピンチも Edge ではこれで届く) は、どの表示でも拡大縮小にする
// (操作性の改善案_0418 の 2-A)。0.461 までは Excel (ライブラリが自分で受ける) と写真・図面・PDF だけで、Word・一太郎・
// RTF・doc・テキスト・Markdown の上ではビューワが受けず、ブラウザが画面全体 (ツールバーごと) を拡大した。
// 一覧ではサムネイルの大きさを変える (エクスプローラーの Ctrl + ホイールでアイコンの大きさが変わるのに倣う)。
let galleryWheel = 0;
pageEl('content-pane').addEventListener('wheel', (e) => {
  if (e.defaultPrevented || !e.deltaY) return;
  const t = e.target as HTMLElement;
  // 【追加 0.514】図面モードの文書・表・文字は、Ctrl なしのホイールでも拡大縮小する
  const drawDoc = !e.ctrlKey && ViewMode.of('office') === 'draw' && !!TouchUi.modeKind() &&
    !!(t.closest('#view-office') || t.closest('#view-text') || t.closest('#view-md'));
  if (!e.ctrlKey && !drawDoc) return;
  if (t.closest('#view-folder')) {
    e.preventDefault();
    galleryWheel += e.deltaY;
    if (Math.abs(galleryWheel) < 50) return;
    Gallery.step(WheelZoomDir.isZoomIn(galleryWheel) ? -1 : 1);   // 拡大の向きなら 1 行の枚数を減らす (大きく)
    galleryWheel = 0;
    return;
  }
  if (t.closest('#view-office') || t.closest('#view-text') || t.closest('#view-md')) {
    e.preventDefault();
    const step = Math.min(4, Math.max(1, Math.abs(e.deltaY) / 100));
    ViewCmd.zoom((WheelZoomDir.isZoomIn(e.deltaY) ? 1.1 : 1 / 1.1) ** step);
  }
}, { passive: false });   // Excel (ライブラリ) は自分で受けて止めるので、その後に回る (defaultPrevented で飛ばす)
pageEl('content-pane').addEventListener('wheel', (e) => {
  // 【修正 0.151】#ref-strip を加えた。0.150 で上端に帯を足したとき、
  // ここへ入れ忘れていたため、帯の上でホイールを回すと、下にある写真が
  // 拡大縮小されていた。横送りそのものは帯側の wheel で行う
  // (RefStrip の初期化を参照)。
  if ((e.target as HTMLElement).closest('#overlay-attr') || (e.target as HTMLElement).closest('#view-folder') ||
    (e.target as HTMLElement).closest('#view-text') || (e.target as HTMLElement).closest('#view-doc') || (e.target as HTMLElement).closest('#view-native') || (e.target as HTMLElement).closest('#view-pdf') ||
    (e.target as HTMLElement).closest('#view-office') ||   // 【追加 0.178】Excel・Word は縦スクロール
    (e.target as HTMLElement).closest('#view-md') ||       // 【追加 0.183】Markdown の整形表示
    (e.target as HTMLElement).closest('#view-points') ||   // 【追加 0.503】点群 (PointView が自分で受ける)
    (e.target as HTMLElement).closest('#ref-strip') ||
    (e.target as HTMLElement).closest('#floating-ref-container') || (e.target as HTMLElement).closest('#page-bar')) {
    return; // 既定のスクロールに任せる
  }
  if ((e.target as HTMLElement).closest('#view-cad-drawing')) return; // CadRenderer 側で処理済み
  const viewImg = pageEl('view-image');
  if (viewImg.offsetWidth > 0 && viewImg.getAttribute('src')) {
    e.preventDefault();
    const rect = (viewImg.parentElement || viewImg).getBoundingClientRect();
    // 【追加 0.514】文書モードでは、写真を上下 (Shift で左右) に動かす
    if (!e.ctrlKey && ViewMode.of('image') === 'doc') {
      const d = ViewMode.pixels(e, rect.height);
      AppState.imgState.tx -= d.dx;
      AppState.imgState.ty -= d.dy;
      requestAnimationFrame(ImageView.apply);
      return;
    }
    if (!e.deltaY) return;   // 【追加 0.952】横だけの動き (トラックパッドの横の払い・チルトホイール・Windows の Shift + ホイール) では拡大縮小しない (いつも縮んだ)
    const step = Math.min(4, Math.max(1, Math.abs(e.deltaY) / 100));
    // 【変更 0.123】向きは WheelZoomDir (ツールバーで反転可能) に従う。CAD 側と揃える。
    const factor = WheelZoomDir.isZoomIn(e.deltaY) ? 1.16 ** step : (1 / 1.16) ** step;
    ImageView.zoomAt(e.clientX - rect.left, e.clientY - rect.top, factor);
  }
}, { passive: false });

// =================================================================================================
// 左ペインの幅リサイズ
// =================================================================================================
pageEl('resizer-h').addEventListener('mousedown', (e) => {
  AppState.resizer.isResizing = true;
  AppState.resizer.startX = e.clientX;
  AppState.resizer.startW = pageEl('sidebar').offsetWidth;
  pageEl('drag-mask').hidden = false;   // 【変更 0.3755】hidden で出し入れ (K5)
  document.body.style.userSelect = 'none';
});
// 【性能改善 0.120】以前は mousemove のたびに style.width を直接書いて
// いて、高頻度に発火する生の mousemove ごとに同期的なレイアウト書き換えを
// 強いていた。CadRenderer._onMouseMove() のパン処理と同じく、目標値の
// 計算はそのまま毎回行いつつ、実際の DOM 書き込みは requestAnimationFrame
// で 1 フレームに 1 回へまとめる。
document.addEventListener('mousemove', (e) => {
  if (!AppState.resizer.isResizing) return;
  let w = AppState.resizer.startW + (e.clientX - AppState.resizer.startX);
  const max = Math.max(240, window.innerWidth - 260);
  (AppState.resizer as any).pendingWidth = Math.min(max, Math.max(160, w));
  if (!(AppState.resizer as any).rafScheduled) {
    (AppState.resizer as any).rafScheduled = true;
    requestAnimationFrame(() => {
      (AppState.resizer as any).rafScheduled = false;
      if (!AppState.resizer.isResizing) return;
      pageEl('sidebar').style.width = (AppState.resizer as any).pendingWidth + 'px';
    });
  }
});
document.addEventListener('mouseup', () => {
  if (!AppState.resizer.isResizing) return;
  AppState.resizer.isResizing = false;
  // 【性能改善 0.120】幅の DOM 書き込みを rAF でまとめているため、
  // ドラッグ終了時点でまだ次フレーム待ちの可能性がある。_onResize() が
  // 古い幅を読んでしまわないよう、確定値をここで同期的に反映しておく。
  if ((AppState.resizer as any).pendingWidth !== undefined) {
    pageEl('sidebar').style.width = (AppState.resizer as any).pendingWidth + 'px';
  }
  pageEl('drag-mask').hidden = true;
  document.body.style.userSelect = '';
  if (window.currentCadRenderer) window.currentCadRenderer._onResize();
  // 【追加 0.103】右ペインが狭くなったら、サムネイルの列数の上限も下がる。
  Gallery.reflow();
  TouchUi.saveTreeWidth();   // 【追加 0.462】
});

// 【追加 0.103】ウインドウの大きさが変わったら列数の上限を計算し直す。
// 連続発火するので 200ms デバウンスする。
(function watchGalleryWidth() {
  let t = 0;
  const kick = () => {   // 少し待ってから一覧を並べ直す (続けて来たら最後の 1 回)
    clearTimeout(t);
    t = setTimeout(() => Gallery.reflow(), 200);
  };
  window.addEventListener('resize', kick);
  const host = document.getElementById('view-folder');
  if (host && window.ResizeObserver) new ResizeObserver(kick).observe(host);
})();
(function initTooltip() {
  const treeEl = pageEl('file-tree');
  // 【性能改善 0.120】同じ行の上でマウスが動くたびに tooltip.innerHTML を
  // 設定し直していた(safeSanitize() の再実行込み)。表示中の内容は
  // 変わらないので、直前と同じノードならサニタイズ・書き換えをせず、
  // 位置合わせ(offsetWidth/Height を読んで画面端で反転させる処理)だけ行う。
  // 【変更 0.915】右の一覧のサムネイル (.gallery-item) にも同じ吹き出しを出す。直前に出したものは
  // 「ツリーか一覧か」と番号の組で覚える (同じファイルでも、ツリーから一覧へ移ったら位置だけ合わせ直す)
  let lastKey: string | null = null;
  const hide = () => { lastKey = null; tooltip.hidden = true; };   // 【変更 0.3755】hidden で出し入れ (K5)
  const show = (e: MouseEvent, key: string, fileData: FileRec) => {   // 吹き出しの中身を入れて出す
    if (lastKey !== key) {
      tooltip.innerHTML = safeSanitize(fileData.tooltip + TreeAuth.tipHtml(fileData));   // 【変更 0.219】
      lastKey = key;
    }
    tooltip.hidden = false;
    let top = e.pageY + 15;
    let left = e.pageX + 15;
    if (left + tooltip.offsetWidth > window.innerWidth) left = e.pageX - tooltip.offsetWidth - 15;
    if (top + tooltip.offsetHeight > window.innerHeight) top = e.pageY - tooltip.offsetHeight - 15;
    tooltip.style.top = Math.max(15, top) + 'px';
    tooltip.style.left = Math.max(15, left) + 'px';
  };
  treeEl.addEventListener('mousemove', (e) => {
    const titleEl = (e.target as HTMLElement).closest('.title');
    if (titleEl) {
      const nodeId = titleEl.getAttribute('data-id') || '';
      const idx = AppState.fileIdMap.get(nodeId) ?? -1;
      const fileData = idx >= 0 ? AppState.files[idx] : null;
      if (fileData?.tooltip && TreeTip.current) {   // 【変更 0.914】⚙ の「属性の吹き出し」のツリーがオフなら出さない
        show(e, 't' + idx, fileData);
        return;
      }
    }
    hide();
  });
  treeEl.addEventListener('mouseleave', hide);
  // 【追加 0.939】ツリーも、押したとき・流したときは消す (レビュー D1)。0.938 まではマウスを動かすまで前の行の吹き出しが残り、
  // ホイールで流すとポインタの下の行と違う行の属性が出たままになった。タッチで行を押したときも残った
  treeEl.addEventListener('click', hide, true);
  treeEl.addEventListener('scroll', hide, true);
  treeEl.addEventListener('wheel', hide, { capture: true, passive: true });
  // Esc でも消す (ツリーとサムネイルの両方)
  document.addEventListener('keydown', e => { if (e.key === 'Escape') hide(); }, true);
  // 【追加 0.915】右の一覧のサムネイル。一覧は開くたびに作り直すので、入れ物 (#view-folder) で受ける。
  // 吹き出しを出すタイルでは、ブラウザーの小さな吹き出し (title の「表題・ファイル名」) が重なるので、title を
  // data-tip-title に移して止める。オフのときは title を戻す (0.914 までと同じく、ブラウザーの吹き出しが出る)
  const folderEl = document.getElementById('view-folder');
  if (folderEl) {
    folderEl.addEventListener('mousemove', (e) => {
      const item = (e.target as HTMLElement).closest('.gallery-item');
      if (item) {
        const idx = parseInt(item.getAttribute('data-preview-index') || '', 10);
        const fileData = idx >= 0 ? AppState.files[idx] : null;
        if (fileData?.tooltip && GalleryTip.current) {
          const t = item.getAttribute('title');
          if (t !== null) { item.setAttribute('data-tip-title', t); item.removeAttribute('title'); }
          show(e, 'g' + idx, fileData);
          return;
        }
        const keep = item.getAttribute('data-tip-title');
        if (keep !== null) { item.setAttribute('title', keep); item.removeAttribute('data-tip-title'); }
      }
      hide();
    });
    folderEl.addEventListener('mouseleave', hide);
    // 押して開いたとき・ホイールで流したときは、ポインタの下のタイルが変わるので消す (次に動かせばまた出る)
    folderEl.addEventListener('click', hide, true);
    folderEl.addEventListener('scroll', hide, true);
    folderEl.addEventListener('wheel', hide, { capture: true, passive: true });
  }
  // 【追加 0.914】⚙ でオフにしたら、出ている吹き出しをすぐ消す
  TreeTip.onOff = hide;
  GalleryTip.onOff = hide;
})();

// =================================================================================================
// 【追加 0.514】図面モードの文書・表・文字は、左ドラッグでつかんで動かす (文字の選択はできなくなるので、文書モードに戻す)。
// Excel (ライブラリ) のセルの上は、セルを選べるよう今までどおり
// =================================================================================================
(function initGrabScroll() {
  let g: { el: HTMLElement; x: number; y: number; l: number; t: number } | null = null;
  const scroller = (from: HTMLElement | null, stop: HTMLElement) => {   // その位置から上へたどって、巻ける要素を探す
    for (let el = from; el && el !== stop.parentElement; el = el.parentElement) {
      const cs = getComputedStyle(el);
      if ((el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1) && /(auto|scroll)/.test(cs.overflow + cs.overflowX + cs.overflowY)) return el;
    }
    return stop;
  };
  pageEl('content-pane').addEventListener('mousedown', (e) => {
    if (e.button !== 0 || ViewMode.of('office') !== 'draw' || !TouchUi.modeKind()) return;
    const t = e.target as HTMLElement;
    const host = t.closest<HTMLElement>('#view-office, #view-text, #view-md');
    if (!host || t.closest('a, button, input, select, textarea, label')) return;
    if (OfficeView.lib && OfficeView.lib.kind === 'xlsx') return;
    const el = scroller(t, host);
    e.preventDefault();
    g = { el, x: e.clientX, y: e.clientY, l: el.scrollLeft, t: el.scrollTop };
    document.body.classList.add('qd-grabbing');
  });
  window.addEventListener('mousemove', (e) => {
    if (!g) return;
    const [dx, dy] = ViewTurn.vec(g.el, e.clientX - g.x, e.clientY - g.y);   // 【変更 0.2221】表示の欄ごと回しているときも、つかんだ向きに動かす
    g.el.scrollLeft = g.l - dx;
    g.el.scrollTop = g.t - dy;
  });
  window.addEventListener('mouseup', () => { if (g) { g = null; document.body.classList.remove('qd-grabbing'); } });
})();

// =================================================================================================
// 画像のドラッグ(パン)
// =================================================================================================
(function initImageDrag() {
  const viewImage = pageEl('view-image');
  viewImage.addEventListener('mousedown', (e) => {
    if (e.button === 0 || e.button === 1) {
      e.preventDefault();
      AppState.imgState.isDragging = true;
      AppState.imgState.lastX = e.clientX;
      AppState.imgState.lastY = e.clientY;
    }
  });
  window.addEventListener('mousemove', (e) => {
    if (!AppState.imgState.isDragging || viewImage.offsetWidth === 0) return;
    AppState.imgState.tx += (e.clientX - AppState.imgState.lastX);
    AppState.imgState.ty += (e.clientY - AppState.imgState.lastY);
    AppState.imgState.lastX = e.clientX;
    AppState.imgState.lastY = e.clientY;
    requestAnimationFrame(ImageView.apply);
  });
  window.addEventListener('mouseup', () => {
    AppState.imgState.isDragging = false;
  });
})();

// ---- shell/touch-ui.js から ------------------------------------------------------------------------
// 【追加 0.444】表示の色が変わったら、一覧に出ている CAD サムネイルも描き直す (0.443 までは ViewTheme.apply の中で直に呼んでいた)
ViewTheme.onThemeChange = () => { CadBigThumb.forgetMade(); Gallery.rerenderThumbs(true); };   // 【変更 0.4721】作ってある大きな図面の縮小画像は前の色
ViewTheme.init();
WheelZoomDir.init();
ToolbarSize.init();   // 【追加 0.172】
UiText.init();   // 【追加 0.549】
JwwColor.onChange = () => { CadBigThumb.forgetMade(); Gallery.rerenderThumbs(true); };   // 【追加 0.758】【変更 0.4721】
JwwColor.init();
DrawEngine.init();   // 【追加 0.10742】図面の描き方
ImgSelf.init();   // 【追加 0.802】
TreeTip.init();   // 【追加 0.914】
JwwEmbed.init();   // 【追加 0.3405】
GalleryTip.init();   // 【追加 0.915】
NativePdfBar.init();   // 【追加 0.918】
InitialFit.init();   // 【追加 0.921】
// 【追加 0.921】前のファイルの見え方 (⚙ の「最初の倍率」が「前のファイルを引き継ぐ」のとき使う)。対象外の種類・標準PDFでは null (覚えたまま)
InitialFit.snapshot = () => {
  const s = PdfPane.session;
  let kind = s ? (s.pdf ? (s.tiff ? 'tiff' : 'pdf') : '') : currentViewKind();
  if (kind === 'image') { const f = AppState.files[AppState.currentIndex]; kind = InitialFit.imageKind(f?.name); }   // 【追加 0.938】写真の欄で描いた TIFF も 'tiff' (923-04)
  if (!['image', 'tiff', 'pdf', 'cad', 'office'].includes(kind)) return null;
  // 【追加 0.938】開き終わっていない表示は覚えない (Fable レビュー B1)。0.937 までは、前の写真を残したまま次の写真の倍率がまだ決まっていない間や、
  // 文書を描いている途中に送ると、その途中の見え方 (全体・手の倍率 1) を覚え、幅に合わせていた見え方が次から全体に戻った
  if (kind === 'image' || (kind === 'tiff' && !s)) {
    const st: any = AppState.imgState;
    if (ImageHold.isHolding() || !st || st.fit === '1' || st.fit === 'px') return null;
  }
  if (kind === 'office' && OfficeView.el && OfficeView.el.querySelector('.oc-loading')) return null;
  if (kind === 'office' && (OfficeView.lib ? OfficeView.lib.kind === 'xlsx' : !(OfficeView.content?.querySelector('.ofd-page')))) return null;
  const z = TouchUi.zoomState();
  return z ? { kind, mode: z.mode, scale: z.scale } : null;
};
NativePdfBar.onChange = () => PdfDisplay.reshowNative();   // 【追加 0.918】
NativeImg.forceSelf = () => ImgSelf.current;   // 【追加 0.802】設定がオンなら判定もせずに自前の道
LayerPanel.init();
Gallery.init();
PageBar.init();
RefStrip.open = showPreview;   // 【追加 0.410】
// 【追加 0.462】送った直後 (中身を描く前) に、操作盤の位置・パンくず・ステータスバーの左を動かす (操作性の改善案_0418 の 1-A)
// 【追加 0.825】音声・動画の見出しが待ちの後に届いたら、状態欄を描き直す (長さが出るように)
AudioView.lateInfo = VideoView.lateInfo = () => StatusBar.update();
// 【追加 0.1140】EPUB の章送りの帯と、章が変わったときの帯・状態の欄の描き直し
EpubView.barAttach = () => PageBar.attach(EpubSpineSource);
EpubView.reopen = () => { void showPreview(AppState.currentIndex, { force: true }); };   // 【追加 0.12391】青空文庫の「文字のまま」と「本」
EpubView.changed = () => { PageBar.update(); StatusBar.update(); };
PreviewHooks.selected = (f) => { TouchUi.updateFilePos(); TouchUi.updateCrumbs(); StatusBar._count(f); InspectPanel.sync(); if (CadTools.r && CadTools.r !== window.currentCadRenderer) CadTools.detach(); };   // 【変更 0.1063】検査の印の欄も今のファイルに
PreviewHooks.shown = () => { PrintUi.sync(); PhotoPair.syncRight(); SecondWindow.show(false); CadDiffView.sync(); };   // 【変更 0.3345】図面でなくなったら重ね比べの帯を隠す   // 【変更 0.1068】別の窓も今の写真・PDF に   // 【変更 0.1065】並べた右の写真も今のファイルに   // 【追加 0.901】開いている印刷のパネルを今の表示に合わせる (0.877 のレビューの R5)
RefStrip.init();   // 【追加 0.150】
ImageView.init();
initToolbar();

// ---- shell/print.js から ------------------------------------------------------------------------
(SvgPrintContext as any).seq = 0;
TouchUi.init();    // 【追加 0.194】
FitInsets.start();   // 【追加 0.978】操作盤などの覆う部品の見張り (操作盤ができた後)
PrintUi.init();    // 【追加 0.201】
TreeAuth.init();
XmlInTree.init();     // 【追加 0.390】

// ---- shell/dynamic-clicks.js から ------------------------------------------------------------------------
if (folderAttrContainer) {
  folderAttrContainer.addEventListener('click', handleDynamicClicks as EventListener);
}
if (overlayAttr) {
  overlayAttr.addEventListener('click', handleDynamicClicks as EventListener);
}
// =================================================================================================
// === 外から呼ぶ必要のあるものだけを EDelivViewer に載せる ===
// 【記述を更新 0.117】以前は「HTML の onclick 属性から呼ぶため」と
// 書いていたが、0.107 で最後の onclick="toggleHelp()" を撤去したので
// その用途はもう無い。現在この公開が要る理由は次の 2 つ:
//   ・キーボード操作やボタン登録から呼ぶ、アプリ内部の入口
//   ・回帰テスト (playwright) から内部状態を触るための窓口
//     (state / tree / gallery などはテスト専用で、UI からは使わない)
// 【変更 0.108】サニタイザを先に EDelivViewer へ載せてあるので、
// 代入ではなく Object.assign で足す (代入すると sanitize が消える)。
global.EDelivViewer = Object.assign(global.EDelivViewer || {}, {   // 【変更 0.1564】as any を外した
  toggleHelp: toggleHelp,
  navPrev: navPrev,
  navNext: navNext,
  jumpToFileName: jumpToFileName,
  // 以下は自動テスト・デバッグから内部状態を触るための公開。
  // (UI からは使わないが、回帰テストを書くときに必要)
  print: PrintUi,   // 【追加 0.201】
  state: AppState,
  tree: TreeView,
  treeMode: TreeMode,
  gallery: Gallery,
  theme: ViewTheme,
  office: OfficeView,   // 【追加 0.178】
  toolbarSize: ToolbarSize,   // 【追加 0.172】
  layers: LayerPanel,
  view: ViewCmd,
  geo: GeoOverlay   // 【追加 0.955】
});
// -------------------------------------------------------------------------------------------------
// 【追加 0.1811】本体が動き出す前に押されたボタンを受け取る (src/scripts/landing.ts)。ここは本体の最後 (shell/start が最後に読まれる)。
// フォルダ: landing.ts がその場で開いた選ぶ画面の結果を、いつもと同じ流れで読む。showDirectoryPicker の無いブラウザーで押されたときと、
// ZIP を開くが押されたときは、押してから 4 秒までならここで押し直す (利用者の操作の権利が残っている間。過ぎていれば、もう一度押すよう知らせる)
function takeEarlyClicks() {
  const early = window.QdEarlyFolder;
  if (!early) return;
  early.ready = true;
  const recent = (at: number) => at > 0 && performance.now() - at < EARLY_RECENT_MS;   // 【変更 0.1821】仮の履歴の行と同じ長さ (recent-open)
  if (early.pick) {
    const pick = early.pick;
    early.pick = null;
    loadingStatus.innerText = '';
    lockFolderBtn();
    void openPickedFolder(pick);
  } else if (early.folderAt) {
    if (recent(early.folderAt)) folderBtn.click(); else loadingStatus.innerText = '準備ができました。もう一度押してください。';
  } else if (early.drop) {
    // 【追加 0.3361】本体が動き出す前に落とした物 (src/scripts/landing.ts)。落とした物は覚えてあるので、時間がたっていても開く
    const d = early.drop;
    early.drop = null;
    loadingStatus.innerText = '';
    if (!folderPicking) openDropped(d);
  } else if (early.zipAt) {
    if (recent(early.zipAt)) pageEl('zip-btn').click(); else loadingStatus.innerText = '準備ができました。もう一度押してください。';
  }
}
takeEarlyClicks();
