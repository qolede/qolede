import { pageEl } from './00-prelude';
import { cancelCadParse } from './01-cad-renderer';
import { bumpGalleryGeneration, releaseGalleryCanvases, thumbObserver } from './03-thumbnails';
import { PdfDisplay, PdfPane } from './05-pdf-view';
import { OfficeView, TextView } from './06-preview';
import { RefStrip } from './07-ref-strip';
import { NativePdf, PdfMetadata } from './14-pdf-meta-auth';
import { SvgLayers } from './15-file-info';
import { PageBar } from './16-layers-pages';
// -------------------------------------------------------------------------------------------------
// 【追加 0.331】型。読み込んだファイル (customPath は成果品の根からの道筋)
export type ScanFile = File & { customPath?: string; parsedDoc?: Document };   // parsedDoc: 管理 XML を読んだもの (読み込みの間だけ持つ)
/** ツリー・一覧の 1 件 (ファイルかフォルダ。type は image・pdf・cad・office・text・folder など) */
export interface FileRec {
  id: string; name: string; type: string; file: ScanFile | null; attrHtml: string; tooltip: string;
  hasRef: boolean; refFiles: string[]; smartLabel: string;
  group?: { key: string; values: string[] } | null;   // 分類表示モード用 (v0.95)
  fields?: [string, string][] | null;                // 管理項目一覧表用 (v0.98)
  title?: string;                                     // 表題 (v1.00)
  groupMembers?: string[];                            // 分類のまとまりに入るものの id
}
/** 縮小画像を作る予約 1 件 */
export interface ThumbTask { url: string | null; canvas: HTMLCanvasElement; fileData: FileRec; px: number; gen: number; }
// 【追加 0.386】ファイルの中身 (File)。フォルダの記録には無いので、無ければどのファイルかを出す
// (0.385 までは fileData.file! で「必ずある」として使い、無ければ分かりにくい例外になっていた)
export function fileOf(fd: FileRec): ScanFile {
  if (!fd.file) throw new Error('ファイルの中身がありません: ' + fd.name);
  return fd.file;
}
export const HIDDEN_EXTENSIONS = ['xml', 'dtd', 'xsl', 'xslt', 'xsd', 'html', 'htm', 'ini', 'db'];
export const AppState = {
  files: [] as FileRec[],
  fileIdMap: new Map<string, number>(), // 追加: ID -> Index の高速検索用
  fileNameMap: new Map<string, number>(), // 追加: ファイル名(小文字) -> Index の高速検索用
  fileNameAll: new Map<string, number[]>(), // 【追加 0.279】ファイル名(小文字) -> 同じ名前の Index すべて (コードレビュー_0277 の R1)
  deliveryRoots: [] as string[],      // 【追加 0.279】INDEX_*.XML のあるフォルダの id + '/' (成果品の根)
  deliveryCache: new Map<string, string>(),
  // 【追加 0.148】参考図の逆引き索引。
  //   参考図のファイル名(正規化済み) -> その図を参照している写真の Index 配列
  // 写真 → 参考図 の向きは各ファイルの refFiles が持っているが、その逆
  // (「この図を参照している写真はどれか」) を辿る手立てが無かった。
  // 位置図 1 枚を写真 20 枚が参照する構成が普通なので、図の側から写真へ
  // 戻る操作の土台としてここに持つ。作り方は buildRefIndex() を参照。
  refByMap: new Map<string, number[]>(),
  // 【追加 0.152】管理XMLに書かれているのに実体が同梱されていない参考図の
  // ファイル名 (正規化済み)。buildRefIndex() が数える。
  refMissing: [] as string[],
  // 【追加 0.149】参考図へ飛ぶ直前に見ていた写真の控え。
  //   { from: 写真の Index, to: 飛んだ先の参考図の Index }
  // 「写真に戻る」ボタンを、飛んだ先の参考図でだけ出すために持つ。
  // 飛び先を離れた時点で捨てる (showPreview を参照)。
  refReturn: null as { from: number; to: number } | null,
  currentIndex: -1,
  previewUrl: null as string | null,
  activeUrls: [] as string[], // 追加: 生成したBlob URLを漏れなく追跡・破棄するための配列
  history: [] as number[],
  historyPointer: -1,
  isNavigating: false,
  thumbQueue: [] as ThumbTask[],
  isThumbProcessing: false,
  isThumbPaused: true,
  // 【追加 0.109】サムネイル一覧の世代番号。一覧を作り直すたびに進める。
  galleryGeneration: 0,
  // 【追加 0.110】主表示の世代番号。ファイルを開くたびに進める。
  // await をまたぐ表示処理が「まだ自分の番か」を判定するのに使う。
  previewToken: 0,
  datasetGeneration: 0,
  imgState: {
    scale: 1,
    tx: 0,
    ty: 0,
    isDragging: false,
    lastX: 0,
    lastY: 0
  },
  wheelCooldown: false,
  attrToken: 0,
  resizer: {
    isResizing: false,
    startX: 0,
    startW: 0
  }
};
// Blob URLを安全に解放し、追跡配列からも削除する共通関数
export function revokePreviewUrl(url: string | null | undefined) {
  if (!url) return;
  URL.revokeObjectURL(url);
  const idx = AppState.activeUrls.indexOf(url);
  if (idx > -1) {
    AppState.activeUrls.splice(idx, 1);
  }
}
// -------------------------------------------------------------------------------------------------
export function createTrackedObjectURL(fileOrBlob: Blob) {
  const url = URL.createObjectURL(fileOrBlob);
  AppState.activeUrls.push(url);
  return url;
}
// -------------------------------------------------------------------------------------------------
export function resetAppState() {
  NativePdf.stop();
  if (PdfMetadata.cancel) PdfMetadata.cancel();
  PdfPane.dispose();
  OfficeView.dispose();   // 【追加 0.178】
  TextView.dispose();     // 【追加 0.179】
  SvgLayers.dispose();    // 【追加 0.195】
  cancelCadParse('preview');   // 【追加 0.212】
  ++AppState.previewToken;
  ++AppState.attrToken;
  ++AppState.datasetGeneration;
  PageBar.hide();
  pageEl('view-image').removeAttribute('src');
  (document.getElementById('view-doc') as HTMLIFrameElement).src = 'about:blank';
  pageEl('view-text').textContent = '';
  releaseGalleryCanvases();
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
  // 追加: 追跡している全URLを一括で確実に破棄する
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
  // AppState.thumbQueue = []; // ← 重複リセットを削除
  // 実行中ループの所有フラグは、そのループの finally で解除する。
  AppState.isThumbPaused = true;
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
// -------------------------------------------------------------------------------------------------
export function toggleHelp() {
  const el = pageEl('overlay-help');
  el.style.display = (el.style.display === 'flex') ? 'none' : 'flex';
}
// -------------------------------------------------------------------------------------------------
export const btnBack = document.getElementById('btn-back') as HTMLButtonElement;
export const btnForward = document.getElementById('btn-forward') as HTMLButtonElement;
// -------------------------------------------------------------------------------------------------
export function updateHistoryButtons() {
  btnBack.disabled = AppState.historyPointer <= 0;
  btnForward.disabled = AppState.historyPointer >= AppState.history.length - 1;
}
