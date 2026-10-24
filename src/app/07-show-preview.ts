import { pageEl, safeSanitize } from './00-prelude';
import { cancelCadParse } from './01-cad-renderer';
import { AppState, createTrackedObjectURL, revokePreviewUrl } from './02-app-state';
import { fileOf } from './02-file-rec';
import { updateHistoryButtons, updateNavState } from './18-nav-status';
import { processThumbQueue } from './03-thumbnails';
import { PdfDisplay, PdfFocus, PdfPane, isPreviewStale } from './05-pdf-view';
import { PreviewStrategies } from './06-preview';
import { showUnsupported } from './06-unsupported';   // 【変更 0.445】0.444 までは 06-preview から
import { OfficeView } from './06-office-view';
import { TextView } from './06-text-view';
import { normRefName, refIndexOf } from './12-navigation-refs';
import { TreeView } from './13-tree-view';
import { NativePdf, PdfMetadata } from './14-pdf-meta';   // 【変更 0.450】0.449 までは 14-pdf-meta-auth から
import { PhotoAuth } from './14-photo-auth';   // 【変更 0.450】0.449 までは 14-pdf-meta-auth から
import { FileInfo } from './15-file-info';   // 【変更 0.450】0.449 までは 15-file-info から
import { SvgLayers } from './15-svg-layers';   // 【変更 0.450】0.449 までは 15-file-info から
import { LayerPanel, PageBar } from './16-layers-pages';
import type { FileRec } from './02-file-rec';
import { RefStrip, renderRefButtons } from './07-ref-strip';
// =================================================================================================
// 【変更 0.410】ファイルを開いて主表示に出す入口 (showPreview)。0.409 までは 07-ref-strip にあり、関連の帯と表示の振り分け
//   (06-preview) が互いを読み合っていた。帯は RefStrip.open (23-start が showPreview を渡す) から開く。中身は変えていない。
// =================================================================================================
// -------------------------------------------------------------------------------------------------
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
  NativePdf.stop();
  if (PdfMetadata.cancel) PdfMetadata.cancel();
  PdfPane.dispose();
  OfficeView.dispose();   // 【追加 0.178】
  TextView.dispose();     // 【追加 0.179】
  if (AppState.previewUrl) {
    revokePreviewUrl(AppState.previewUrl);
    AppState.previewUrl = null;
  }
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
  PdfFocus.handed = false;
  clearTimeout(PdfFocus.timer);
  const fileData = AppState.files[index];
  PageBar.hide();
  LayerPanel.hide();
  SvgLayers.dispose();   // 【追加 0.195】
  document.querySelectorAll('.viewer-element').forEach((el: any) => el.style.display = 'none');
  pageEl('view-text').textContent = '';
  const viewImageEl = document.getElementById('view-image') as HTMLImageElement;
  viewImageEl.removeAttribute('src');
  if (typeof window.resetImageTransform === 'function') window.resetImageTransform();
  (document.getElementById('view-doc') as HTMLIFrameElement).src = 'about:blank';
  if (fileData.type !== 'unsupported' && fileData.type !== 'folder' && fileData.type !== 'text' && fileData.type !== 'cad' &&
    fileData.type !== 'office' && fileData.file) {   // 【変更 0.178】office も URL は要らない
    AppState.previewUrl = createTrackedObjectURL(fileData.file);
  }
  const strategy = (PreviewStrategies as Record<string, (f: FileRec, el: HTMLElement, token: number) => unknown>)[fileData.type] || PreviewStrategies.unsupported;
  // 【修正 0.439】組み立てが投げても (読み込んだ後でファイルが消えた・変わったときの NotReadableError など)、
  // この先の属性・帯・ツリーの選択の更新は続ける。0.418 までは例外のまま抜け、前のファイルの属性と帯が残った。
  try {
    await strategy(fileData, viewImageEl, token);
  } catch (e: any) {
    if (isPreviewStale(token)) return;
    console.warn('[Qolédé] 表示の組み立てに失敗しました:', e);
    document.querySelectorAll('.viewer-element').forEach((el: any) => el.style.display = 'none');
    showUnsupported('このファイルを読めませんでした。ファイルが移動・削除・変更されたかもしれません。' +
      (e && e.message ? ' (' + e.message + ')' : ''));
  }
  // 【追加 0.110】表示の組み立てに時間がかかっている間に別のファイルへ
  // 移られていたら、この先 (属性パネル・参照図面ボタン・ステータスバー) は
  // すべて古い情報なので、書かずに終える。
  if (isPreviewStale(token)) return;
  AppState.isThumbPaused = false;
  processThumbQueue();
  // サニタイズ処理を通して安全に挿入
  const rawHtml = fileData.attrHtml || `<div class="attr-row attr-note">※XML上に紐づく属性情報が見つかりません。</div>`;
  const attrEl = pageEl('overlay-attr');
  attrEl.innerHTML = safeSanitize(rawHtml);
  // 【追加 0.152】属性の中の参考図ボタンにも「同梱なし」を出す。
  // このボタンの文字列は XML を解析した時点で作られており、そのときには
  // まだ逆引き索引もファイル名の索引も無い。差し込んだ後の DOM を見て
  // 印を付けるのが、解析側に手を入れずに済む一番素直な方法。
  attrEl.querySelectorAll('.ref-jump-btn[data-filename]').forEach((b: any) => {
    const nm = b.getAttribute('data-filename') || '';
    if (refIndexOf(normRefName(nm), index) >= 0) return;   // 【変更 0.279】
    b.classList.add('is-missing');
    b.title = 'この参考図は電子成果品に含まれていません';
    b.textContent = '🗺️ ' + nm + ' (同梱なし)';
  });
  // 【追加 v0.89】XML由来の属性に続けて、ファイル自身の属性(形式・バージョン・
  // 文字コード等)と EXIF を非同期で追記する。表示中のファイルが切り替わって
  // いたら破棄する(遅延して古い情報が出るのを防ぐ)。
  if (fileData.file) {
    FileInfo.html(fileData).then(extra => {
      if (attrToken !== AppState.attrToken || isPreviewStale(token)) return;
      if (extra) attrEl.insertAdjacentHTML('beforeend', safeSanitize(extra));
      // 【追加 0.219】信憑性確認・改ざん検知の結果を先頭の段 (管理XMLの属性情報) にも 1 行で出す
      const ar = PhotoAuth.isTarget(fileData.name) ? PhotoAuth.cache.get(fileOf(fileData)) : null;
      if (ar) {
        const sum = safeSanitize(PhotoAuth.summaryRow(ar, true));
        const hd = attrEl.querySelector('.attr-header');
        if (hd) hd.insertAdjacentHTML('afterend', sum); else attrEl.insertAdjacentHTML('afterbegin', sum);
      }
    }).catch(() => {});
  }
  // 【変更 0.150】関連の帯を先に更新し、右下のボタンはその結果で決める。
  RefStrip.update(index, fileData);
  renderRefButtons(index, fileData);
  // ツリーの選択状態を同期(祖先を自動展開してスクロール)
  if (TreeView.rootEl) TreeView.select(fileData.id, true);
  // ツールバーの状態(上へ/ルート/前後ボタン)を更新
  updateNavState();
}
