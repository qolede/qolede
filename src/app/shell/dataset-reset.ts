import { VideoView } from '../formats/media/video-view';   // 【追加 0.525】
import { AudioView } from '../formats/media/audio-view';   // 【追加 0.740】
import { djvuForget } from '../formats/djvu/djvu-read';   // 【追加 0.12341】
import { xdwForget } from '../formats/xdw/xdw-read';
import { DjvuOff } from '../formats/djvu/djvu-offload';   // 【追加 0.12461】
import { EpubView } from '../formats/ebook/epub-view';   // 【追加 0.1140】
import { pageEl } from '../base/prelude';
import { cancelCadParse } from '../formats/cad/cad-worker-pool';   // 【変更 0.1563】0.1562 までは cad-renderer の出し直しから
import { AppState, revokePreviewUrl } from '../base/app-state';
import { CadThumbAhead, ThumbProgress, bumpGalleryGeneration, forgetOfficeThumbs, releaseGalleryCanvases, thumbObserver } from './thumbnails';
import { AuthList } from '../delivery/auth-list';   // 【追加 0.3541】
import { TreeAuth } from '../delivery/tree-auth';   // 【追加 0.3541】
import { PdfDisplay, PdfPane } from '../formats/pdf/pdf-view';
import { OfficeView } from '../formats/office/office-view';
import { TextView } from '../formats/text/text-view';
import { RefStrip } from '../delivery/ref-strip';
import { NativePdf, PdfMetadata } from '../formats/pdf/pdf-meta';   // 【変更 0.450】0.449 までは 14-pdf-meta-auth から
import { SvgLayers } from '../formats/image/svg-layers';   // 【変更 0.450】0.449 までは 15-file-info から
import { PageBar } from './layer-page-bars';
import { TreeView } from './tree-view';   // 【追加 0.838】
import { ReadLog } from '../base/read-log';   // 【追加 0.861】
import { FormatSummary } from '../delivery/format-summary';   // 【追加 0.867】
import { PhotoAlbum } from '../delivery/photo-album-print';   // 【追加 0.965】
import { SpecCheck } from '../delivery/spec-check-view';   // 【追加 0.963】
import { InspectPanel } from '../delivery/inspect-panel';   // 【追加 0.1063】
import { PhotoPair } from '../formats/image/photo-pair';   // 【追加 0.1065】
import { SecondWindow } from './second-window';   // 【追加 0.1068】
import { SidePin } from './side-pin';   // 【追加 0.3344】
import { CadDiffView } from '../formats/cad/cad-diff-view';   // 【追加 0.3345】
import { DeliveryMap } from '../delivery/delivery-map';   // 【追加 0.1066】
import { FullText } from '../delivery/fulltext-search';   // 【追加 0.1069】
import { DeliveryCompare } from '../delivery/delivery-compare';   // 【追加 0.993】
import { forgetArchiveList } from '../../common/archive/archive';
import { PhotoAhead } from './photo-ahead';   // 【追加 0.2101】
import { SvgParse } from '../formats/image/svgz';   // 【追加 0.3421】
// =================================================================================================
// 【追加 0.408】別のフォルダを読み込む前の後片付け (resetAppState)。0.407 までは 02-app-state にあった。
//   表示を止め、状態を空にする。状態の部品 (base/app-state) が表示の部品を読まなくて済むよう、上の段に出した。
// =================================================================================================
export function resetAppState() {
  void djvuForget();   // 【追加 0.12341】開いていた DjVu の文書を手放す
  void xdwForget();    // DocuWorks の文書も
  DjvuOff.stop();   // 【追加 0.12461】外の Worker の分も
  NativePdf.stop();
  if (PdfMetadata.cancel) PdfMetadata.cancel();
  PdfPane.dispose();
  TreeView.kindFilter = '';   // 【追加 0.838】形式の絞り込みは成果品ごと
  // 【追加 0.964】名前の検索も成果品ごと。0.954 から読み込み直さずに別の成果品を開ける (電子成果品として開き直す) ので、前の検索語が
  // 残って新しいツリーが空になった (0.963 のレビュー A-2)
  TreeView.filterText = '';
  const si = document.getElementById('tb-search') as HTMLInputElement | null;
  if (si) si.value = '';
  const sc = document.getElementById('tb-search-clear');
  if (sc) sc.hidden = true;   // 【変更 0.3755】hidden で出し入れ (K5)
  ReadLog.clear();   // 【追加 0.861】読み取り結果は成果品ごと
  FormatSummary.reset();   // 【追加 0.867】
  SpecCheck.reset();   // 【追加 0.963】
  InspectPanel.reset();   // 【追加 0.1063】検査の印は成果品ごと
  PhotoPair.reset();   // 【追加 0.1065】並べた写真・明るさ
  SidePin.reset();   // 【追加 0.3344】左に残した表示
  CadDiffView.reset();   // 【追加 0.3345】重ね比べの元
  SecondWindow.reset();   // 【追加 0.1068】別の窓を閉じる
  DeliveryMap.reset();   // 【追加 0.1066】
  FullText.reset();   // 【追加 0.1069】
  DeliveryCompare.reset();   // 【追加 0.993】
  forgetArchiveList();   // 【追加 0.964】書庫の目次の使い回しは成果品ごと
  PhotoAlbum.reset();   // 【追加 0.965】写真台帳の準備・表紙の上書きを捨てる
  OfficeView.dispose();   // 【追加 0.178】
  TextView.dispose();     // 【追加 0.179】
  SvgLayers.dispose();    // 【追加 0.195】
  VideoView.dispose();    // 【追加 0.525】止めないと音が残る
  AudioView.dispose();    // 【追加 0.740】
  EpubView.dispose();     // 【追加 0.1140】
  cancelCadParse('preview');   // 【追加 0.212】
  cancelCadParse('redline-base');   // 【追加 0.14101】
  ++AppState.previewToken;
  ++AppState.attrToken;
  ++AppState.datasetGeneration;
  PageBar.hide();
  pageEl('view-image').removeAttribute('src');
  (document.getElementById('view-doc') as HTMLIFrameElement).src = 'about:blank';
  pageEl('view-text').textContent = '';
  releaseGalleryCanvases();
  // 【追加 0.3541】前の成果品の信憑性確認の一覧・ツリーの印と、Office の縮小画像の控えを捨てる。0.3540 までは、次に一覧を開く・調べ始めるまで
  // 前の成果品の File を持ち続けた (0.954 から読み直さずに別の成果品を開ける。0.418 のレビューの U9・U14)
  AuthList.rows = [];
  AuthList.running++;
  TreeAuth.idsOf = new Map();
  TreeAuth.gen++;
  forgetOfficeThumbs();
  AppState.files = [];
  AppState.currentIndex = -1;
  PdfDisplay.activeMode = null;
  PdfDisplay.attempt = null;
  PdfDisplay.update();
  AppState.history = [];
  AppState.historyPointer = -1;
  AppState.isNavigating = false;
  if (AppState.previewUrl) {
    revokePreviewUrl(AppState.previewUrl);
    AppState.previewUrl = null;
  }
  PhotoAhead.drop();   // 【追加 0.2101】先に展開した隣の写真を手放す
  SvgParse.clear();   // 【追加 0.3421】分け合うために控えた SVG の文書を手放す
  PhotoAhead.release();
  // 追跡している全URLを一括で確実に破棄する
  if (AppState.activeUrls) {
    AppState.activeUrls.forEach(url => URL.revokeObjectURL(url));
    AppState.activeUrls = [];
  }
  // 【削除 0.299】CAD・TIFF の Worker の URL の後始末。0.288・0.289 から Worker は Vite が作り、この URL は作らなくなった。
  if (window.currentCadRenderer) {
    window.currentCadRenderer.destroy();
    window.currentCadRenderer = null;
  }
  if (AppState.thumbQueue && AppState.thumbQueue.length > 0) {
    AppState.thumbQueue.forEach(task => {
      if (task.url) URL.revokeObjectURL(task.url);
      // 【追加 0.2101】先に始めた図面の読み取り (0.2081 の CadThumbAhead) も取り消す。0.2091 までは予約の列を捨てるだけで、読み取りは
      //   終わるまで Worker で走り続け、その間は次の成果品の図面の一覧が先の分を読み始められなかった (42 回目のレビュー F1)
      CadThumbAhead.cancel(task);
    });
  }
  AppState.thumbQueue = [];
  AppState.fileIdMap.clear();
  AppState.fileNameMap.clear();
  AppState.fileNameAll.clear();   // 【追加 0.279】
  AppState.deliveryRoots = [];
  AppState.deliveryCache = new Map();
  AppState.refByMap.clear();   // 【追加 0.148】
  AppState.refMissing = [];    // 【追加 0.152】
  AppState.refReturn = null;   // 【追加 0.149】
  // 【追加 0.150】関連の帯も捨てる。畳んだ/開いたの設定だけは残す。
  if (RefStrip.el) RefStrip.reset();   // 【変更 0.245】基準・札もまとめて捨てる
  // 実行中ループの所有フラグは、そのループの finally で解除する。
  AppState.isThumbPaused = true;
  ThumbProgress.update(true);   // 【追加 0.1772】縮小画像の進み具合を消す
  document.querySelectorAll('.viewer-element').forEach((el: any) => el.style.display = 'none');
  const galleryContainer = document.getElementById('gallery-container');
  if (galleryContainer) {
    galleryContainer.remove();
  }
  const fileTreeEl = document.getElementById('file-tree');
  if (fileTreeEl) fileTreeEl.innerHTML = ''; // ツリー要素をクリア
  if (typeof thumbObserver !== 'undefined') {
    thumbObserver.disconnect();
  }
  // 【追加 0.109】別の成果品を読み込むので、着手済みの予約も全部無効にする
  bumpGalleryGeneration();
}
