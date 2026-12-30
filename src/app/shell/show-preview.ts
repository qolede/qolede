import { errorKind, failText } from '../../common/errors';   // 【追加 0.846】
import { devLog, ignored } from '../../common/ignore';   // 【追加 0.562】
import { pageEl, safeSanitize } from '../base/prelude';
import { InitialFit } from '../base/view-prefs';   // 【追加 0.921】
import { cancelCadParse } from '../formats/cad/cad-worker-pool';   // 【変更 0.1563】0.1562 までは cad-renderer の出し直しから
import { AppState, createTrackedObjectURL, revokePreviewUrl } from '../base/app-state';
import { fileOf } from '../base/file-rec';
import { updateHistoryButtons, updateNavState } from './history-nav';
import { processThumbQueue } from './thumbnails';
import { PdfDisplay, PdfFocus, PdfPane, isPreviewStale } from '../formats/pdf/pdf-view';
import { PreviewStrategies } from './preview-strategies';
import { Reopen, showUnsupported } from './unsupported';   // 【変更 0.445】0.444 までは 06-preview から
import { OfficeView } from '../formats/office/office-view';
import { TextView } from '../formats/text/text-view';
import { PointView } from '../formats/points/point-view';   // 【追加 0.503】
import { GridView } from '../formats/geo/grid-view';   // 【追加 0.958】
import { VideoView } from '../formats/media/video-view';   // 【追加 0.525】
import { AudioView } from '../formats/media/audio-view';   // 【追加 0.740】
import { EpubView } from '../formats/ebook/epub-view';   // 【追加 0.1140】
import { refIndexOf, refKey } from '../delivery/ref-index';
import { TreeView } from './tree-view';
import { NativePdf, PdfMetadata } from '../formats/pdf/pdf-meta';   // 【変更 0.450】0.449 までは 14-pdf-meta-auth から
import { PhotoAuth } from '../delivery/photo-auth';   // 【変更 0.450】0.449 までは 14-pdf-meta-auth から
import { FileInfo } from './file-info';   // 【変更 0.450】0.449 までは 15-file-info から
import { FileHash } from '../delivery/file-hash';   // 【追加 0.841】
import { SvgLayers } from '../formats/image/svg-layers';   // 【変更 0.450】0.449 までは 15-file-info から
import { MetaImg } from '../formats/image/metafile-view';   // 【追加 0.12401】
import { Svgz } from '../formats/image/svgz';
import { PhotoAhead } from './photo-ahead';   // 【追加 0.2101】
import { LayerPanel, PageBar } from './layer-page-bars';
import type { FileRec } from '../base/file-rec';
import { RefStrip, renderRefButtons } from '../delivery/ref-strip';
import { ImageHold } from './image-hold';
import { GeoOverlay } from '../formats/geo/geo-overlay';   // 【追加 0.955】
import { ShpView } from '../formats/geo/shapefile-view';   // 【追加 0.972】
import { DczPaper } from '../formats/cad/dcz-paper-view';
import { Jww25dView } from '../formats/cad/jww-25d-view';   // 【追加 0.4303】Jw_cad の 2.5D の立体
import { ViewTurn } from '../base/view-turn';   // 【追加 0.2221】
// =================================================================================================
// 【変更 0.410】ファイルを開いて主表示に出す入口 (showPreview)。0.409 までは 07-ref-strip にあり、関連の帯と表示の振り分け
//   (shell/preview-strategies) が互いを読み合っていた。帯は RefStrip.open (shell/start が showPreview を渡す) から開く。中身は変えていない。
// =================================================================================================
// -------------------------------------------------------------------------------------------------
// 【追加 0.461】送りの間引き (操作性の改善案_0418 の 1-C)。前の showPreview から SETTLE_MS より短い間に次が来たら
// (← → の押しっぱなし・◀ ▶ の連打・ツリーの ↑↓ の押しっぱなし)、選択と位置の表示だけを動かし、中身を開くのは
// SETTLE_MS のあいだ次が来なかったときだけにする。0.460 までは途中のファイルも 1 つずつ開き、大きな写真が続くと
// 1 回に 100 ms ほどかかって押しっぱなしでも 1 秒に 10 枚ほどしか進まなかった。
const SETTLE_MS = 120;
// 【変更 0.462】選んだ直後に動かす表示 (操作盤の位置・パンくず・ステータスバーの左)。shell/start が入れる
// (ここから TouchUi・StatusBar を読むと読み合いになるため。RefStrip.open と同じやり方)
// 【追加 0.901】shown は、表示を組み終えた後に呼ぶ (開いている印刷のパネルを今の表示に合わせる。0.877 のレビューの R5)
export const PreviewHooks = { selected: null as ((f: FileRec) => void) | null, shown: null as (() => void) | null };
let lastShowAt = -Infinity;
// 【追加 0.463】押しっぱなしの間も、写真は LONG_HOLD_MS ごとに 1 枚開いて見せる (UI改善提案_Qolede0455 の 4.5・0454 の 3.3)。
// 0.462 までは 120 ms より短い間隔で押し続けると、離すまで 1 枚も出なかった
const LONG_HOLD_MS = 400;
let lastLoadAt = -Infinity;
// -------------------------------------------------------------------------------------------------
// 【追加 0.901】失敗・中止の案内の「読み直す」(R3)。表示中のファイルを force で開き直す (履歴には積まない)
Reopen.run = () => { if (AppState.currentIndex >= 0 && AppState.currentIndex < AppState.files.length) void showPreview(AppState.currentIndex, { force: true }); };
export async function showPreview(index: number, options: any = {}) {   // options: { force } など (PdfDisplay.begin へも渡す)
  if (index < 0 || index >= AppState.files.length) return;
  if (AppState.currentIndex === index && !options.force) {
    // 【修正 v0.89】同じファイルを再選択したとき isNavigating が true のまま
    // 残り、次の通常選択が履歴に積まれなくなっていた。
    AppState.isNavigating = false;
    updateHistoryButtons();
    return;
  }
  if (!AppState.isNavigating && !options.force) {
    AppState.history.splice(AppState.historyPointer + 1);
    AppState.history.push(index);
    AppState.historyPointer++;
  }
  AppState.isNavigating = false;
  updateHistoryButtons();
  InitialFit.capture();   // 【追加 0.921】片付ける前に、今の見え方を覚える (前のファイルを引き継ぐとき使う)
  NativePdf.stop();
  if (PdfMetadata.cancel) PdfMetadata.cancel();
  PdfPane.dispose();
  OfficeView.dispose();   // 【追加 0.178】
  TextView.dispose();     // 【追加 0.179】
  PointView.dispose();    // 【追加 0.503】
  GridView.dispose();     // 【追加 0.958】
  VideoView.dispose();    // 【追加 0.525】URL を解放する前に手放す
  AudioView.dispose();    // 【追加 0.740】
  EpubView.dispose();     // 【追加 0.1140】
  ShpView.dispose3d();   // 【追加 0.972】Shapefile の 3D の表示を閉じる
  DczPaper.detach();
  Jww25dView.dispose();   // 【追加 0.4303】Jw_cad の 2.5D の立体を閉じる
  GeoOverlay.dispose();   // 【追加 0.955】写真地図・シェープファイルの地図を閉じる (前のファイルの表示は下で全部隠す)
  ViewTurn.reset();   // 【追加 0.2221】表示の欄ごと回していたら、0 度に戻す (写真・図面と同じく、ファイルを替えたら戻す)
  if (AppState.previewUrl) {
    revokePreviewUrl(AppState.previewUrl);
    AppState.previewUrl = null;
  }
  PhotoAhead.release();   // 【追加 0.2101】前の写真の展開済みの絵は持たない
  if (window.currentCadRenderer) {
    window.currentCadRenderer.destroy();
    window.currentCadRenderer = null;
  }
  AppState.currentIndex = index;
  PdfDisplay.begin(AppState.files[index], options);
  PdfDisplay.update();
  // 【追加 0.110】この表示の世代番号。await をまたぐ処理は、
  // 自分の番がまだ続いているかをこの番号で確かめる。
  const token = ++AppState.previewToken;
  const attrToken = ++AppState.attrToken;
  cancelCadParse('preview');   // 【追加 0.212】前の図面の解析を止める (コードレビュー_0209 の M1)
  cancelCadParse('redline-base');   // 【追加 0.14101】朱書きの元の図面の解析も止める
  PdfFocus.handed = false;
  clearTimeout(PdfFocus.timer);
  const fileData = AppState.files[index];
  // 【追加 0.461】選択と位置の表示 (ツリー・操作盤の ◀ ▶ と位置・パンくず・ステータスバーの左) を、中身を描く前に動かす
  // (操作性の改善案_0418 の 1-A)。0.460 までは中身を描き終えてから動かしたので、PDF・図面・Office では数秒遅れた。
  // 終わりの updateNavState() で、もう一度すべてを合わせ直す。
  if (TreeView.rootEl) TreeView.select(fileData.id, true);
  if (PreviewHooks.selected) { try { PreviewHooks.selected(fileData); } catch (e) { devLog('PreviewHooks.selected', e); } }
  const now = performance.now();
  const burst = !options.force && !options.noSettle && now - lastShowAt < SETTLE_MS &&   // 【変更 0.464】noSettle (NavHold の 'show')
    !(fileData.type === 'image' && now - lastLoadAt >= LONG_HOLD_MS);
  lastShowAt = now;
  // 【追加 0.461】写真から写真へ送るときは、次の写真を描けるまで前の写真を残す (1-B)。0.460 までは先に消したので、
  // 大きな写真 (10〜20 MB) では 0.2〜0.35 秒のあいだ画面が空になった。TIFF は Worker で展開してから差し替える。
  const viewImageEl = document.getElementById('view-image') as HTMLImageElement;
  const keepImage = fileData.type === 'image' && viewImageEl.style.display === 'block' && !!viewImageEl.getAttribute('src') &&
    !SvgLayers.isSvgFile(fileData) && !Svgz.isName(fileData.name) && !MetaImg.isName(fileData.name);   // 【変更 0.12401】EMF・WMF も
  // 【追加 0.903】写真・図面に名前を付ける (読み上げソフトで「名前の無い画像」にならないように。0.877 のレビューの K13)
  viewImageEl.alt = fileData.name || '';
  const cadCanvas = document.getElementById('view-cad-drawing');
  if (cadCanvas) cadCanvas.setAttribute('aria-label', '図面' + (fileData.name ? ': ' + fileData.name : ''));
  PageBar.hide();
  LayerPanel.hide();
  SvgLayers.dispose();   // 【追加 0.195】
  document.querySelectorAll('.viewer-element').forEach((el: any) => { if (!(keepImage && el === viewImageEl)) el.style.display = 'none'; });
  pageEl('view-text').textContent = '';
  if (keepImage) ImageHold.holdPrevious(token, fileData.name);
  else { ImageHold.endHold(); viewImageEl.removeAttribute('src'); }
  if (typeof window.resetImageTransform === 'function') window.resetImageTransform();
  (document.getElementById('view-doc') as HTMLIFrameElement).src = 'about:blank';
  if (fileData.type !== 'unsupported' && fileData.type !== 'folder' && fileData.type !== 'text' && fileData.type !== 'cad' &&
    fileData.type !== 'points' && fileData.type !== 'office' && fileData.type !== 'archive' && fileData.type !== 'ebook' && fileData.type !== 'dvi' && fileData.file) {   // 【変更 0.12371】DVI は組み直した PDF の URL を後で入れる   // 【変更 0.1140】EPUB も   // 【変更 0.954】書庫も URL は要らない   // 【変更 0.178】office も URL は要らない
    // 【変更 0.2101】隣の写真として先に展開してあれば、その URL を使う (shell/photo-ahead)
    AppState.previewUrl = PhotoAhead.take(fileData) || createTrackedObjectURL(PdfDisplay.isPdf(fileData) ? PdfDisplay.pdfBlob(fileData.file) : Svgz.typed(fileData.file, fileData.name));   // 【変更 0.542】PDF は種類を固定する 【変更 0.901】SVG も (S2)
  }
  // 【変更 0.463】属性 (管理 XML の分) を、中身を描く前に新しいファイルのものにする (UI改善提案_0454 の原則 1・3.4)。
  // 0.462 までは描き終えてから入れたので、前の写真を残している間・PDF や図面を読んでいる間は、前のファイルの属性が見えていた。
  // ファイル自身から読む属性 (EXIF など) は、今までどおり描き終えてから足す
  {
    const attrEl = pageEl('overlay-attr');
    // サニタイズ処理を通して安全に挿入
    const rawHtml = fileData.attrHtml || `<div class="attr-row attr-note">※XML上に紐づく属性情報が見つかりません。</div>`;
    attrEl.innerHTML = safeSanitize(rawHtml);
    // 【追加 0.152】属性の中の参考図ボタンにも「同梱なし」を出す。
    // このボタンの文字列は XML を解析した時点で作られており、そのときには
    // まだ逆引き索引もファイル名の索引も無い。差し込んだ後の DOM を見て
    // 印を付けるのが、解析側に手を入れずに済む一番素直な方法。
    attrEl.querySelectorAll('.ref-jump-btn[data-filename]').forEach((b: any) => {
      const nm = b.getAttribute('data-filename') || '';
      if (refIndexOf(refKey(nm), index) >= 0) return;   // 【変更 0.279】【変更 0.622】フォルダ付きならフォルダも見る (R7)
      b.classList.add('is-missing');
      b.title = 'この参考図は電子成果品に含まれていません';
      b.textContent = '🗺️ ' + nm + ' (同梱なし)';
    });
  }
  // 【追加 0.461】続けて送られている間は、少し待ってまだ自分の番なら開く (1-C)
  if (burst) {
    await new Promise(r => setTimeout(r, SETTLE_MS));
    if (isPreviewStale(token)) return;
  }
  lastLoadAt = performance.now();
  const strategy = (PreviewStrategies as Record<string, (f: FileRec, el: HTMLElement, token: number) => unknown>)[fileData.type] || PreviewStrategies.unsupported;
  // 【修正 0.439】組み立てが投げても (読み込んだ後でファイルが消えた・変わったときの NotReadableError など)、
  // この先の属性・帯・ツリーの選択の更新は続ける。0.418 までは例外のまま抜け、前のファイルの属性と帯が残った。
  try {
    await strategy(fileData, viewImageEl, token);
  } catch (e: any) {
    if (isPreviewStale(token)) return;
    console.warn('[Qolédé] 表示の組み立てに失敗しました:', e);
    document.querySelectorAll('.viewer-element').forEach((el: any) => el.style.display = 'none');
    ImageHold.endHold();   // 【追加 0.461】
    // 【変更 0.846】ファイルそのものを読めないとき (移動・削除) だけ、利用者に確かめてもらう文にする。ほかはビューワの側の失敗として出す
    // 【変更 0.901】その見分けは failReason (0.886) に任せ、ここは failText だけにした。「読み直す」も出す (0.877 のレビューの R3・R4)
    showUnsupported(failText('このファイル', e), errorKind(e) !== 'format');
  }
  // 【追加 0.110】表示の組み立てに時間がかかっている間に別のファイルへ
  // 移られていたら、この先 (属性パネル・参照図面ボタン・ステータスバー) は
  // すべて古い情報なので、書かずに終える。
  if (isPreviewStale(token)) return;
  // 【追加 0.2101】写真を出したら、少し待って隣の写真を先に展開しておく。写真でないものを出したら手放す (shell/photo-ahead)
  if (fileData.type === 'image' && AppState.previewUrl) PhotoAhead.schedule(token); else PhotoAhead.drop();
  AppState.isThumbPaused = false;
  processThumbQueue();
  // 【追加 0.955】写真地図 (ワールドファイル・GeoTIFF)・.shp なら、操作盤に「地図」を出す (GeoTIFF のタグは読んでから)
  if (fileData.file) GeoOverlay.offer(fileData, () => isPreviewStale(token));
  const attrEl = pageEl('overlay-attr');   // 【変更 0.463】中身は描く前に入れた (上の 0.463 の注)
  // 【追加 v0.89】XML由来の属性に続けて、ファイル自身の属性(形式・バージョン・
  // 文字コード等)と EXIF を非同期で追記する。表示中のファイルが切り替わって
  // いたら破棄する(遅延して古い情報が出るのを防ぐ)。
  if (fileData.file) {
    void (async () => {   // 【変更 0.1247】.then を await に (J7)
    try {
      const extra = await FileInfo.html(fileData);
      if (attrToken !== AppState.attrToken || isPreviewStale(token)) return;
      if (extra) attrEl.insertAdjacentHTML('beforeend', safeSanitize(extra));
      FileHash.attach(attrEl, fileData, () => attrToken === AppState.attrToken && !isPreviewStale(token));   // 【追加 0.841】SHA-256
      // 【追加 0.219】信憑性確認・改ざん検知の結果を先頭の段 (管理XMLの属性情報) にも 1 行で出す
      const ar = PhotoAuth.isTarget(fileData.name) ? PhotoAuth.cache.get(fileOf(fileData)) : null;
      if (ar) {
        const sum = safeSanitize(PhotoAuth.summaryRow(ar, true));
        const hd = attrEl.querySelector('.attr-header');
        if (hd) hd.insertAdjacentHTML('afterend', sum); else attrEl.insertAdjacentHTML('afterbegin', sum);
      }
    } catch (e) { ignored('ファイル自身の属性は足せなければ足さない (0.1246 までの .catch(() => {}) と同じ)', e); }
    })();
  }
  // 【変更 0.150】関連の帯を先に更新し、右下のボタンはその結果で決める。
  RefStrip.update(index);
  renderRefButtons(index, fileData);
  // ツリーの選択状態を同期(祖先を自動展開してスクロール)
  if (TreeView.rootEl) TreeView.select(fileData.id, true);
  // ツールバーの状態(上へ/ルート/前後ボタン)を更新
  updateNavState();
  if (PreviewHooks.shown) { try { PreviewHooks.shown(); } catch (e) { devLog('PreviewHooks.shown', e); } }   // 【追加 0.901】印刷のパネルが開いていれば、今の表示に合わせて作り直す (R5)
}
