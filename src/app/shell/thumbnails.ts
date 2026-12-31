import { ignored } from '../../common/ignore';
import { XdwPage } from '../formats/xdw/xdw-view';   // 【追加 0.2662】
import { dviPdfOf } from '../formats/tex/dvi-view';   // 【追加 0.12371】
import { DJVU_THUMB_FILE_BYTES, DVI_THUMB_FILE_BYTES, XDW_THUMB_FILE_BYTES } from '../../common/limits';   // 【追加 0.2662】【変更 0.12341】DJVU
import { DjvuPage } from '../formats/djvu/djvu-view';   // 【追加 0.12341】
import { blobUrl } from '../../common/dispose';
import { hasEmbeddedThumb, readEmbeddedCadThumb, type ThumbRgba } from '../../cad-engine/common/thumb';   // 【変更 0.4401】DWG・DXF も (0.1761〜0.4400 は DynaCAD の dczThumbnail だけ)
import type { CadDocument } from '../../cad-engine/index';   // 【追加 0.2081】
import { DOCX_LIB_PARA_LOAD, CAD_FILE_BYTES, CAD_FILE_MAX_BYTES, CAD_THUMB_AHEAD_BYTES, CAD_THUMB_PARALLEL, DOCX_THUMB_LIB_MAIN_BYTES, EPUB_FILE_BYTES, LANDXML_THUMB_BYTES, OFFICE_THUMB_FILE_BYTES, OFFICE_THUMB_XML_BYTES, RTF_THUMB_BYTES, THUMB_RELEASE_MARGIN_PX, THUMB_RENDER_MARGIN_PX } from '../../common/limits';   // 【変更 0.516】上限は台帳から
import { errMessage, failReason } from '../../common/errors';   // 【追加 0.848】
import { must } from '../base/prelude';
import { OfficeCore } from '../../office-core/index';   // 【追加 0.299】0.298 までは window から名前で使っていた
import { CadRenderer } from '../formats/cad/cad-renderer';
import { cadParseSlots, cancelCadParse, parseCadInWorker } from '../formats/cad/cad-worker-pool';   // 【変更 0.1563】0.1562 までは cad-renderer の出し直しから
import { AppState, createTrackedObjectURL, revokePreviewUrl } from '../base/app-state';
import { withDocHyphen } from '../../office-core/word/hyphen';
import { DocShare, type DocSlot } from '../base/doc-share';
import { ThumbHold } from '../base/thumb-hold';   // 【追加 0.12161】
import { fileOf } from '../base/file-rec';
import { OoxmlLib } from '../formats/office/ooxml-lib';
import { TextView } from '../formats/text/text-view';
import { MdRender } from '../formats/text/md-render';   // 【変更 0.443】0.442 まではこのファイルの中にあった
import { decodeTiffToBlobUrl } from '../formats/image/tiff-queue';
import { isTiffRouteName } from '../../tiff/jbig-file';   // 【追加 0.12361】
import { Icons } from '../delivery/file-kinds';
import { drawVideoThumbnail } from '../formats/media/video-view';   // 【追加 0.525】
import { openEbook } from '../formats/ebook/ebook-open';   // 【追加 0.1141】
import { MetaImg } from '../formats/image/metafile-view';   // 【追加 0.12401】
import { Svgz } from '../formats/image/svgz';   // 【変更 0.450】0.449 までは 15-file-info から
import { Jpx } from '../formats/image/jpx';   // 【追加 0.606】
import { JxlJxr } from '../formats/image/jxl-jxr';   // 【追加 0.736】
import { ImageEntry } from '../formats/image/image-entry';   // 【追加 0.802】
import { Gallery } from './gallery';
import { takeResult, withKernels } from '../../common/wasm/kernels';   // 【追加 0.11972】
import { LandXmlDraw } from '../formats/landxml/landxml-draw';   // 【追加 0.681】LandXML の縮小画像
import type { FileRec, ThumbTask } from '../base/file-rec';
import { ThumbExtra } from './thumb-extra';   // 【追加 0.2241】縮小画像の無かった形式
import { fileExt } from '../../common/file-ext';   // 【追加 0.2261】拡張子の式を 1 つに (47 回目のレビュー RF1)
import { deviceMemoryGb, LOW_MEMORY_GB } from './big-file';   // 【追加 0.4721】
// 【追加 0.340】型。一覧のタイルの canvas・img (__renderedPx: 描いた大きさ、__fileIndex: どのファイルか、
// __tiff*: TIFF の読み込みの控え)
export type ThumbCanvas = HTMLCanvasElement & { __renderedPx?: number; __fileIndex?: number; __cadRuns?: number; __frozenUrl?: string | null; __freezeSeq?: number; __making?: { px: number } };   // 【追加 0.1774】__frozenUrl・__freezeSeq: ThumbFreeze   // 【追加 0.1761】__cadRuns: 図面の縮小画像を作り始めた回数 (先に出す DynaCAD の縮小画像が、後から上書きしないため)
export type ThumbImg = HTMLImageElement & { __renderedPx?: number; __fileIndex?: number; __requestedPx?: number; __tiffRequest?: number; __tiffUrl?: string | null; __srcUrl?: string | null };   // 【追加 0.904】__srcUrl: 元の写真を入れたときの URL
/* 文字の縮小画像に描く 1 行 */
interface MdLine { t: string; size?: number; bold?: boolean; color?: string; font?: string; indent?: number; gap?: number; rule?: boolean; }
// 【追加 0.1774】描き終えた縮小画像の canvas を、画像 (PNG) にして canvas の背景に置き、canvas 自体は 1 × 1 画素にする。
//   作者の PC (Edge) で、一覧の縮小画像を順に作る途中に画面全体が白くなり、縮小画像が消えるのが繰り返された。edge://gpu の記録は
//   「Unable to initialize SkSurface」「glBeginRasterCHROMIUM: failed to create surface」「GPU process crashed (EXIT_ON_CONTEXT_LOST)」で、
//   GPU に描く面を作れず GPU が止められていた。canvas は 1 つずつ GPU の面 (共有の画像) を持って画面に出るので、一覧の canvas が
//   増えるほど (タイル × 画面の倍率 × 2 の大きさ。600 画素角なら 1 枚 1.4 MB、500 枚で 700 MB) GPU のメモリーを使う。
//   0.1738 の CPU で描く canvas (willReadFrequently) は描く所を CPU にしただけで、画面に出すための面は残っていた。
//   背景の画像は、ページのほかの部分と同じく見えている所の分だけ GPU に置かれる
export const ThumbFreeze = {
  // 縮小画像の canvas を画像 (img) に替えて GPU のメモリーを空ける (画像にできない canvas はそのまま)
  freeze(cv: ThumbCanvas) {
    if (!cv.isConnected || cv.width <= 1 || cv.height <= 1 || typeof cv.toBlob !== 'function') return;
    const seq = cv.__freezeSeq = (cv.__freezeSeq || 0) + 1;
    // 【修正 0.3393】Word・RTF・一太郎などの縮小画像は SVG の foreignObject を通して描くので、Chrome・Edge では canvas が「汚れた」扱いになり、
    // toBlob がその場で例外 (SecurityError: Tainted canvases may not be exported) を投げる。0.2912 までは受けずに、開くたびに
    // 「処理の途中で問題が起きました」の知らせが出た (回帰試験の撮影が揺れる元の 1 つ)。画像にできないものは canvas のまま残す
    try {
      cv.toBlob(blob => {
        if (!blob || cv.__freezeSeq !== seq || !cv.isConnected || cv.width <= 1) return;   // 後から描き直した・放した
        const url = URL.createObjectURL(blob);
        ThumbFreeze.drop(cv, false);
        cv.__frozenUrl = url;
        cv.style.backgroundImage = 'url("' + url + '")';
        cv.classList.add('qd-thumb-frozen');
        cv.width = 1;   // 1 × 1 の透明な canvas (背景の画像が見える)
        cv.height = 1;
      }, 'image/png');
    } catch (e) { ignored('汚れた canvas は画像にできない。canvas のまま残す', e); }
  },
  /* 背景の画像を外す (放す・描き直す・一覧を作り直す)。bump = 待っている freeze も取り消す */
  drop(cv: ThumbCanvas, bump = true) {
    if (bump) cv.__freezeSeq = (cv.__freezeSeq || 0) + 1;
    if (cv.__frozenUrl) { URL.revokeObjectURL(cv.__frozenUrl); cv.__frozenUrl = null; }
    if (cv.style.backgroundImage) cv.style.backgroundImage = '';
    cv.classList.remove('qd-thumb-frozen');
  },
};
// 【追加 0.2181】縮小画像を作れなかったタイルの canvas を、種類のアイコンに置き換える (0.2161 までは 7 か所に同じ組み立てがあった。リファクタリング)
//   text = 絵文字、svg = Icons の名前 (固定の SVG)、title = 理由の吹き出し
function thumbIcon(canvas: HTMLCanvasElement, o: { text?: string; svg?: string; title?: string }) {   // 【変更 0.2241】svg は Icons のどの名前でも (点群・音声・書庫)
  const icon = document.createElement('div');
  icon.className = 'gallery-icon';
  if (o.svg) icon.innerHTML = Icons.html(o.svg);
  else icon.textContent = o.text || '';
  if (o.title) icon.title = o.title;
  if (canvas.parentNode) canvas.parentNode.replaceChild(icon, canvas);
}
// -------------------------------------------------------------------------------------------------
// 一覧の世代番号を進める (前の一覧の予約を古いものにする)
export function bumpGalleryGeneration() {
  AppState.galleryGeneration = (AppState.galleryGeneration || 0) + 1;
}
// 予約が現在の世代のものか。画面から外れたキャンバスも引き続き弾く。
function isThumbTaskStale(task: ThumbTask) {
  if (task.gen !== undefined && task.gen !== AppState.galleryGeneration) return true;
  if (task.canvas && task.canvas.isConnected === false) return true;
  return false;
}
// 【追加 0.2081】図面の縮小画像は、図形の読み取り (Worker) を先の予約の分まで同時に始める (41 回目のレビュー、速さ)。
//   0.2030 までは 1 枚ずつ「読み取り (Worker) → 受け取り・描く (本体)」を順に行い、読み取りの間は本体が空き、描く間は Worker が空いた。
//   3 MB の SFC 60 枚の一覧で、見えている 40 枚がそろうまで 12.4 秒 (1 枚 0.31 秒、うち本体 0.12 秒)。
//   描くのは今までどおり 1 枚ずつ予約の順に本体で行い、読み取りだけを CAD_THUMB_PARALLEL 本 (コアの数 - 1 まで) 同時に走らせる。
//   同時に読む図面の大きさの合計は CAD_THUMB_AHEAD_BYTES まで (大きな図面は今までどおり 1 枚ずつ)。先に読むのは表示範囲の近くの予約だけで、
//   一覧を作り直した・通り過ぎた予約の読み取りは取り消す。右の表示の図面を読んでいる間は、先の分を始めない。
export const CadThumbAhead = {
  running: 0, bytes: 0, seq: 0,
  max() { return Math.max(1, Math.min(CAD_THUMB_PARALLEL, (navigator.hardwareConcurrency || 2) - 1)); },   // 同時に読む図面の数
  /* この予約の図面の読み取りを始める (始めていれば何もしない)。ほかに走っているときは大きさの合計の上限を見る */
  start(task: ThumbTask, force: boolean): boolean {
    if (task.cadDoc) return true;
    const file = task.fileData.file;
    if (task.fileData.type !== 'cad' || !file || file.size > CAD_FILE_BYTES) return false;
    if (!force && (CadThumbAhead.running >= CadThumbAhead.max() || CadThumbAhead.bytes + file.size > CAD_THUMB_AHEAD_BYTES)) return false;
    const size = file.size, slot = 'thumb-ahead-' + (++CadThumbAhead.seq);
    CadThumbAhead.running++;
    CadThumbAhead.bytes += size;
    task.cadSlot = slot;
    task.cadDoc = parseCadInWorker(file, 8000, slot).finally(() => { CadThumbAhead.running--; CadThumbAhead.bytes -= size; });
    task.cadDoc.catch(e => ignored('先に読んだまま使わなかったときは知らせない', e));   // 失敗は描くときに受ける (先に読んだまま使わなかったときも、知らせを出さない)
    return true;
  },
  /* 先に始めた読み取りを取り消す (一覧を作り直した・通り過ぎた予約) */
  cancel(task: ThumbTask) {
    if (task.cadSlot) cancelCadParse(task.cadSlot);
    task.cadDoc = undefined;
    task.cadSlot = undefined;
  },
  /* 予約の列の先頭から、表示範囲の近くの図面の読み取りを空いている分だけ始める */
  fill(queue: ThumbTask[]) {
    if (cadParseSlots.has('preview')) return;   // 右の表示の図面を読んでいる間は、先の分を始めない (表示の読み取りを遅らせない)
    for (const t of queue) {
      if (CadThumbAhead.running >= CadThumbAhead.max()) return;
      if (t.cadDoc || t.fileData.type !== 'cad' || isThumbTaskStale(t) || !isThumbNear(t.canvas)) continue;
      if (!CadThumbAhead.start(t, false) && t.fileData.file && t.fileData.file.size <= CAD_FILE_BYTES) return;   // 大きさの合計で入らない: 順番を守って待つ
    }
  },
};
// 【追加 0.3541】別の成果品を開くとき、Office・一太郎の縮小画像の控え (最大 200 件・1 件は長辺 768 px の canvas) を捨てる。0.3540 までは
// 成果品を替えても前の控えを持ち続けた (0.954 から読み直さずに別の成果品を開けるので、開き直すたびに積み上がりえた。0.418 のレビューの U14)
export function forgetOfficeThumbs() {
  for (const v of OfficeThumb.cache.values()) { try { v.canvas.width = 0; v.canvas.height = 0; } catch { /* 手放すだけ */ } }
  OfficeThumb.cache.clear();
}
// 【追加 0.107】一覧を作り直す前に、今のサムネイルの画素バッファを解放する。
// canvas は width/height を 0 にした時点で backing store が捨てられる。
//
// 【追加 0.109】あわせて一覧の「世代番号」を進める。
// 0.108 は「キャンバスが DOM から外れたか (isConnected)」だけで古い予約を
// 捨てていた。今は一覧を innerHTML ごと差し替えるので結果は同じだが、
// これは「一覧の DOM は毎回作り直される」という実装詳細に寄りかかった
// 判定である。将来キャンバスを使い回すようにすると「DOM には居るが
// 別のフォルダのもの」を見分けられず、同じ不具合が戻る。
// 世代番号なら「この予約が今表示している一覧のものか」を直接表せる。
// 一覧の縮小画像を全部手放す (見張りを外し、作り途中のものも止める)
export function releaseGalleryCanvases() {
  bumpGalleryGeneration();
  CadBigThumb.dropAll();   // 【追加 0.4721】前の一覧の大きな図面の縮小画像は作らない (読みかけも止める)
  thumbObserver.disconnect();
  thumbReleaseObserver.disconnect();   // 【追加 0.904】
  const c = document.getElementById('gallery-container');
  if (!c) return;
  c.querySelectorAll('canvas').forEach((cv: any) => {
    try {
      ThumbFreeze.drop(cv);   // 【追加 0.1774】
      cv.width = 0;
      cv.height = 0;
      cv.__renderedPx = 0;
    } catch {}
  });
}
// 【追加 0.1772】縮小画像を作っている間の進み具合をステータスバーに出す (作者の求め)。一覧は見えている所の分だけ予約するので、
//   数は「作り終えた数 / (作り終えた数 + 待っている数)」。待ちが無くなったら消す。一覧を作り直したら数え直す
export const ThumbProgress = {
  done: 0,
  gen: -1,
  last: 0,
  // 縮小画像の作り途中の数をステータスバーに出す
  update(force = false) {
    const b = document.getElementById('sb-thumbs');
    if (!b) return;
    if (ThumbProgress.gen !== AppState.galleryGeneration) { ThumbProgress.gen = AppState.galleryGeneration; ThumbProgress.done = 0; }
    const wait = AppState.isThumbPaused ? 0 : AppState.thumbQueue.length + (AppState.isThumbProcessing ? 1 : 0) + ThumbSideLane.queue.length + (ThumbSideLane.running ? 1 : 0) + CadBigThumb.waiting();   // 【変更 0.4721】大きな図面の分も   // 止めている間は出さない (【変更 0.2241】別の列の分も)
    if (!wait) { b.hidden = true; ThumbProgress.done = 0; return; }
    const now = performance.now();
    if (!force && now - ThumbProgress.last < 200) return;
    ThumbProgress.last = now;
    const total = ThumbProgress.done + wait;
    b.hidden = false;
    b.title = ThumbHold.on ? '本文で探す間は、縮小画像づくりを休みます。探し終えると続きを作ります' : '一覧の縮小画像を作っています (見えている所の分)。作り終えた数 / 全部の数';
    let t = b.querySelector('span'), bar = b.querySelector('.sb-thumbs-bar i') as HTMLElement | null;
    if (!t || !bar) { b.textContent = ''; t = document.createElement('span'); const o = document.createElement('span'); o.className = 'sb-thumbs-bar'; bar = document.createElement('i'); o.appendChild(bar); b.append(t, o); }
    t.textContent = (ThumbHold.on ? '縮小画像は検索の後に作ります ' : '縮小画像を作っています ') + ThumbProgress.done.toLocaleString('ja-JP') + ' / ' + total.toLocaleString('ja-JP');
    bar.style.width = Math.round(100 * ThumbProgress.done / total) + '%';
  },
};
// 積んであるサムネイル生成の予約を、1 件ずつ順番に片付ける。
//
// 並列にしないのは、CAD の解析がワーカーを 1 つ使う重い処理で、
// 同時に走らせるとかえって全体が遅くなるうえ、同じキャンバスへの
// 二重描画も起きうるため。isThumbProcessing で二重起動を防ぎ、
// isThumbPaused は、別の成果品へ切り替えている間 (resetAppState が立て、主表示が出たら showPreview が下ろす) に立てる。
// 【変更 0.3541】注釈を実際の動きに合わせた (0.3540 までは「今は主表示を優先したいときに立てる」とあったが、ファイルを開くたびには立てない。
// 0.418 のレビューの U12)
// 10ms の待ちを挟むのは、この処理でブラウザを詰まらせないため。
// (0.2081 から図面の読み取りは CadThumbAhead が先の予約の分まで並行して始め、0.2241 から重いものは ThumbSideLane の別の列で作る)
export async function processThumbQueue() {
  if (ThumbHold.on) { ThumbProgress.update(); return; }   // 【追加 0.12161】本文で探す間は休む (終わると呼び直される)
  if (!AppState.isThumbPaused) void ThumbSideLane.pump();   // 【追加 0.2241】休んでいた別の列も
  if (AppState.isThumbProcessing || AppState.isThumbPaused) return;
  if (AppState.thumbQueue.length === 0) return;
  AppState.isThumbProcessing = true;
  const generation = AppState.datasetGeneration;
  try {
  while (generation === AppState.datasetGeneration && AppState.thumbQueue.length > 0 && !AppState.isThumbPaused && !ThumbHold.on) {
    const task = AppState.thumbQueue.shift();
    if (!task) break;
    // 【修正 0.107】別のフォルダへ移ると一覧の DOM は作り直されるが、
    // 積んであったサムネイル生成の予約はそのまま実行され続けていた。
    // 画面に無いキャンバスのために CAD を解析して描くのは丸ごと無駄で、
    // 実測では移動時点で残っていた 12 枚すべてが移動後も描かれていた
    // (図面の解析は 1 枚あたり数百ミリ秒かかることがある)。
    // すでに文書から外れたキャンバスの予約は捨てる。
    // 【変更 0.109】判定を isThumbTaskStale() にまとめ、世代番号でも見る。
    if (isThumbTaskStale(task)) {
      if (task.url) revokePreviewUrl(task.url);
      CadThumbAhead.cancel(task);   // 【追加 0.2081】
      continue;
    }
    // 【追加 0.904】通り過ぎたタイルの予約は作らずに戻す (0.877 のレビューの P2)。0.902 までは、一覧を下まで流すと、通り過ぎた全部のタイルの
    // 縮小画像を先頭から順に作り終わるまで、止まった所のタイルが白いままだった (図面 1,500 枚で 55〜60 秒)。
    // タイルが表示範囲 (± THUMB_RENDER_MARGIN_PX) の外なら、見張りに戻す。次に見えたときに改めて予約される
    if (!isThumbNear(task.canvas)) {
      if (task.url) revokePreviewUrl(task.url);
      CadThumbAhead.cancel(task);   // 【追加 0.2081】
      requeueThumbLater(task.canvas);
      continue;
    }
    // 【追加 0.2241】重いもの (3D の形・点群・音声) は別の列で 1 つずつ作る (この列の図面・文書の縮小画像を待たせない)
    if (ThumbExtra.heavy(task.fileData)) { ThumbSideLane.push(task); continue; }
    // 【追加 0.2081】この図面と、続く予約の図面の読み取りを始める (描くのはこの後 1 枚ずつ)
    if (task.fileData.type === 'cad') { CadThumbAhead.start(task, true); CadThumbAhead.fill(AppState.thumbQueue); }
    await runThumbTask(task);
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  } finally {
    AppState.isThumbProcessing = false;
    ThumbProgress.update(true);   // 【追加 0.1772】待ちが無ければ消す
    if (AppState.thumbQueue.length && !AppState.isThumbPaused && !ThumbHold.on) processThumbQueue();
    else void CadBigThumb.pump();   // 【追加 0.4721】大きな図面の縮小画像は、ほかを作り終えてから
  }
}
// 【追加 0.2241】予約 1 つの縮小画像を作る (0.2240 までは processThumbQueue の繰り返しの中。別の列 ThumbSideLane からも呼ぶ)
async function runThumbTask(task: ThumbTask) {
  ThumbProgress.update(true);
  task.canvas.classList.add('qd-thumb-making');   // 【追加 0.1772】作っている最中のタイル
  // 【追加 0.4001】作っている大きさを canvas に控える。列の数の作り直し (Gallery.rerenderThumbs) は、作り終えた大きさ (__renderedPx) と同じく
  //   これも見て、同じ大きさのものを二重に予約しない。0.3981 までは作っている途中のタイルは __renderedPx が 0 なので、一覧を開いた直後に
  //   ファイルを開いて列の数が変わると、同じ大きさの縮小画像をもう 1 回作った (図面 14 MB で 1 枚 0.8 秒、前の分は途中で捨てる)
  const making = { px: task.px || Gallery.thumbPx() };
  (task.canvas as ThumbCanvas).__making = making;
  try {
    const px = making.px;
    // 【追加 0.109】解析が終わって描き込む直前にもう一度確かめる。
    // CAD の解析は 1 枚あたり数百ミリ秒かかることがあり、その間に
    // 利用者がフォルダを移ると、0.108 では「着手済みの 1 枚」だけが
    // 移動後も描かれていた (0.107 の実測で 12 枚中 1 枚)。
    const stale = () => isThumbTaskStale(task);
    if (task.fileData.type === 'cad') {
      await renderCadThumbnail(fileOf(task.fileData), task.canvas, px, stale, task.cadDoc as Promise<CadDocument> | undefined);
      task.cadDoc = undefined;
    } else if (task.fileData.type === 'office') {   // 【追加 0.181】
      await renderOfficeThumbnail(task.fileData, task.canvas, px, stale);
    } else if (ThumbExtra.kindOf(task.fileData)) {   // 【追加 0.2241】3D の形・点群・音声・書庫・dbf・地図の図形・グリッド
      if (!await ThumbExtra.render(task.fileData, task.canvas, px, stale, TextThumb) && !stale()) {
        const t = task.fileData.type;
        if (t === 'text') await TextThumb.render(task.fileData, task.canvas, px, stale);   // 今までどおり文字の縮小画像 (2 進のものは絵の印)
        else thumbIcon(task.canvas, { svg: t === 'points' ? 'points' : t === 'audio' ? 'audio' : 'archive' });
      }
    } else if (task.fileData.type === 'text') {     // 【追加 0.183】
      await TextThumb.render(task.fileData, task.canvas, px, stale);
    } else if (task.fileData.type === 'dvi') {   // 【追加 0.12371】DVI は PDF にして 1 ページ目 (画像は入れない)
      const f = fileOf(task.fileData), r = f.size > DVI_THUMB_FILE_BYTES ? null : await dviPdfOf(f, null, stale).catch(e => { ignored('読めない DVI は絵の印に', e); return null; });
      const url = r && createTrackedObjectURL(r.blob);
      if (url) { try { await renderPdfThumbnail(url, task.canvas, px, stale); } finally { revokePreviewUrl(url); } } else if (!stale()) thumbIcon(task.canvas, { svg: 'doc' });
    } else if (task.fileData.type === 'ebook') {   // 【追加 0.1141】EPUB の表紙
      await renderEpubThumbnail(task.fileData, task.canvas, px, stale);
    } else if (task.fileData.type === 'video' && task.url) {   // 【追加 0.525】
      if (await drawVideoThumbnail(task.url, task.canvas, px, stale)) {
        (task.canvas as ThumbCanvas).__renderedPx = px;
      } else if (!stale() && task.canvas.parentNode) {
        thumbIcon(task.canvas, { svg: 'video' });
      }
    } else if (task.fileData.file?.name.toLowerCase().endsWith('.pdf') && task.url) {
      await renderPdfThumbnail(task.url, task.canvas, px, stale);
    }
  } catch (err) {
    console.error('サムネイル生成エラー:', err);
  } finally {
    // 【修正】どんなエラーが起きても確実にBlob URLを解放する
    if (task.url) revokePreviewUrl(task.url);
    if (CadBigThumb.running?.canvas !== task.canvas) task.canvas.classList.remove('qd-thumb-making');   // 【変更 0.4721】大きな図面の分を作っている間は残す
    if ((task.canvas as ThumbCanvas).__making === making) (task.canvas as ThumbCanvas).__making = undefined;
    // 【追加 0.1791】描けずに絵の印 (アイコン) に替えた (一覧から外れた) タイルは、前に置いた背景の画像の URL を放す。0.1774〜0.1790 は、
    //   描いてあったタイルを列の数・色の切り替えで描き直して失敗すると、その URL が閲覧の終わりまで残った (30 回目のレビュー R5)
    if (!task.canvas.isConnected) ThumbFreeze.drop(task.canvas);
    else if ((task.canvas as ThumbCanvas).__renderedPx) ThumbFreeze.freeze(task.canvas);   // 【追加 0.1774】描き終えたら画像にして canvas を小さく
    ThumbProgress.done++;
    ThumbProgress.update();
  }
}
// 【追加 0.2241】重い縮小画像 (3D の形・点群の LAS 以外・音声の WAV 以外) の別の列。1 つずつ作る。読み取りは Worker・ブラウザーの展開なので、
//   本体の列 (図面・文書) と並んで進む。通り過ぎたタイル・作り直した一覧の予約は、本体の列と同じく捨てる・見張りに戻す
export const ThumbSideLane = {
  queue: [] as ThumbTask[],
  running: false,
  push(task: ThumbTask) { ThumbSideLane.queue.push(task); void ThumbSideLane.pump(); },
  // 別の列 (重いもの) の縮小画像を 1 つずつ作る
  async pump() {
    if (ThumbSideLane.running) return;
    ThumbSideLane.running = true;
    try {
      while (ThumbSideLane.queue.length && !AppState.isThumbPaused && !ThumbHold.on) {   // 主表示を優先している間は休む (processThumbQueue が呼び直す)
        const task = ThumbSideLane.queue.shift()!;
        if (isThumbTaskStale(task)) continue;
        if (!isThumbNear(task.canvas)) { requeueThumbLater(task.canvas); continue; }
        await runThumbTask(task);
        await new Promise(resolve => setTimeout(resolve, 10));
      }
    } finally {
      ThumbSideLane.running = false;
      ThumbProgress.update(true);
      void CadBigThumb.pump();   // 【追加 0.4721】
    }
  },
};
// -------------------------------------------------------------------------------------------------
// TIFF の縮小画像を復号して img に入れる (同じ img への新しい頼みがあれば、古い方の結果は捨てる)
export function refreshTiffThumbnail(el: ThumbImg, fileData: FileRec, px: number, onError?: (e?: any) => void) {
  const generation = AppState.galleryGeneration;
  const request = el.__tiffRequest = (el.__tiffRequest || 0) + 1;
  const stale = () => !el.isConnected || generation !== AppState.galleryGeneration || request !== el.__tiffRequest;   // この縮小画像がもう要らなくなったか
  el.__requestedPx = px;
  void (async () => {   // 【変更 0.1247】.then を await に (J7)
    try {
      const url = await decodeTiffToBlobUrl(fileOf(fileData), stale, px);
      if (stale()) { revokePreviewUrl(url); return; }
      if (el.__tiffUrl) revokePreviewUrl(el.__tiffUrl);
      el.__tiffUrl = url;
      const release = () => { revokePreviewUrl(url); if (el.__tiffUrl === url) el.__tiffUrl = null; };   // 一時の URL を返す
      el.onload = () => { release(); if (!stale()) el.__renderedPx = px; };
      el.onerror = () => { release(); if (!stale() && onError) onError(); };
      el.src = url;
    } catch (e: any) { if (!stale() && e.name !== 'AbortError' && onError) onError(e); }
  })();
}
// 縮小画像を省略した場合は、画像が壊れているとは判定しない。
export function showTiffThumbnailError(el: Element, error: any, className = 'gallery-icon') {
  const icon = document.createElement('div');
  icon.className = className;
  if (error && error.code === 'TIFF_THUMB_SKIPPED') {
    icon.textContent = '🖼️';
    icon.title = '大きい画像のため縮小画像を省略しました。クリックして表示を試せます。';
  } else {
    icon.textContent = '❌';
    icon.style.opacity = '0.7';
    icon.title = error && error.message ? error.message : '画像を読み込めませんでした。';
  }
  icon.setAttribute('role', 'img');
  icon.setAttribute('aria-label', icon.title);
  if (el.parentNode) el.parentNode.replaceChild(icon, el);
}
export const thumbObserver = new IntersectionObserver((entries, observer) => {
  entries.forEach(entry => {
    if (entry.isIntersecting) {
      const el: any = entry.target;
      const index = el.dataset.fileIndex;
      if (index === undefined) return;
      const fileData = AppState.files[index];
      if (!fileData || !fileData.file) return;
      const url = (fileData.type === 'office' || fileData.type === 'text' || fileData.type === 'ebook' || fileData.type === 'dvi' || ThumbExtra.kindOf(fileData)) ? null :   // 【変更 0.2241】点群・音声・書庫も URL を使わない
        createTrackedObjectURL(Svgz.typed(fileData.file, fileData.name));   // 【変更 0.181・0.183】【変更 0.901】SVG は種類を付ける (S2)
      if (el.tagName.toLowerCase() === 'img') {
        const ext = fileExt(fileData.name);
        const showBrokenIcon = (error?: any) => showTiffThumbnailError(el, error);
        // 【追加 0.802】JPEG XL・JPEG XR・JPEG 2000・TIFF は、ブラウザが表示できる形式なら元のファイルをそのまま入れる (formats/image/image-entry)。
        // ブラウザで出せなかったもの・ブラウザに任せない大きさや多ページの TIFF は、下の自前の道 (selfThumb) で描く
        if (ImageEntry.handles(fileData.name)) {
          revokePreviewUrl(url);
          const gen = AppState.galleryGeneration;
          const gone = () => !el.isConnected || gen !== AppState.galleryGeneration;   // この縮小画像がもう要らなくなったか
          ImageEntry.thumb(el, fileData.file, fileData.name, gone, () => selfThumb(el, fileData, index, showBrokenIcon), createTrackedObjectURL, revokePreviewUrl);
        } else if (XdwPage.isName(fileData.name) || DjvuPage.isName(fileData.name)) {   // 【追加 0.2662】DocuWorks は 1 ページ目を描く (selfThumb)【変更 0.12341】DjVu も
          revokePreviewUrl(url);
          selfThumb(el, fileData, index, showBrokenIcon);
        } else if (ext === 'svgz' || MetaImg.isName(fileData.name)) {   // 【追加 0.250】展開した SVG を出す 【変更 0.12401】EMF・WMF も SVG に直して出す
          revokePreviewUrl(url);
          const gen = AppState.galleryGeneration;   // 【追加 0.251】一覧を作り直した後の結果は捨てる (R5)
          const gone = () => !el.isConnected || gen !== AppState.galleryGeneration;   // 【追加 0.257】要らなくなった (N2)
          const svgFile = fileData.file;
          showThumbBlob(el, () => (ext === 'svgz' ? Svgz : MetaImg).thumb(svgFile, gone), gone, showBrokenIcon);   // 【変更 0.251】1 件ずつ・覚えない (R2・R5) 【変更 0.1693】showThumbBlob
        } else {
          el.onload = () => revokePreviewUrl(url);
          el.onerror = () => {
            revokePreviewUrl(url);
            showBrokenIcon();
          };
          el.src = url;
          // 【追加 0.904】元の写真をそのまま入れた img は、遠く離れたら中身を放す (thumbReleaseObserver。0.877 のレビューの P9)
          el.__fileIndex = Number(index);
          el.__srcUrl = url;
          watchThumbRelease(el);
        }
      } else if (el.tagName.toLowerCase() === 'canvas') {
        // 列数変更で作り直せるよう、どのファイルの縮小画像かを覚えておく
        el.__fileIndex = Number(index);
        // 【追加 0.2181】縮小画像のタイルの canvas は、どの種類 (PDF・Office・文字・動画・EPUB) でも CPU で描く canvas にする (図面の 0.1738 と同じ)。
        //   描き終えると ThumbFreeze.freeze が toBlob で画像にするが、GPU で描く canvas の toBlob は、それまでに積んだ GPU の仕事を
        //   待ってから画素を読み戻すので、本体が止まった (PC の実物の測り、samples\成果品で toBlob 1 回 466 ms)。canvas の作りは
        //   最初の getContext で決まるので、どの描き手より先に呼ぶ (描き手の getContext('2d') は同じ context を返す)
        try { (el as HTMLCanvasElement).getContext('2d', { willReadFrequently: true }); } catch (e) { void e; }
        watchThumbRelease(el);   // 【追加 0.904】遠く離れたら画素を放す (P2)
        watchThumbLoss(el);   // 【追加 0.1772】GPU のやり直しで中身が消えたら作り直す
        if (fileData.type === 'cad' && fileData.file && CadEarlyThumb.is(fileData.file)) void CadEarlyThumb.draw(fileData.file, el, Gallery.thumbPx());   // 【追加 0.1761】先に DynaCAD の縮小画像 (【変更 0.4401】DWG・DXF に入っている縮小画像も)
        AppState.thumbQueue.push({
          url: url,
          canvas: el,
          fileData: fileData,
          px: Gallery.thumbPx(),
          gen: AppState.galleryGeneration   // 【追加 0.109】どの一覧の予約か
        });
        processThumbQueue();
      }
      el.removeAttribute('data-file-index');
      observer.unobserve(el);
    }
  });
}, {
  root: document.getElementById('view-folder'),
  rootMargin: '200px'
});
// -------------------------------------------------------------------------------------------------
// 【追加 0.904】一覧のタイルの縮小画像を、遠く離れたら放し、戻ってきたら作り直す (0.877 のレビューの P9・P2)。
//   写真 (img): 0.902 までは元の写真ファイルをそのまま img に入れ、画面から離れても放さなかった。img が DOM にある間、ブラウザーは
//     読み込んだ中身 (元の JPEG) を持つので、流し読みした枚数 × ファイルの大きさだけメモリーが増えた (1.4 MB の写真 1,500 枚で +2.5 GB)。
//   図面・PDF・文書・文字・動画 (canvas): 作った縮小画像の画素を、離れても持ち続けた (1 枚 0.3〜2.4 MB)。
// 表示範囲から THUMB_RELEASE_MARGIN_PX より離れたタイルは、img の src を外す・canvas の画素を捨てる。そのうえで data-file-index を
// 戻して thumbObserver に見張らせ直すので、近づいたら (200 px 手前で) 今までと同じ道で読み直す。持つのは「見えている分 ± 余白」だけになる。
// 見張るのはタイル (.gallery-item) の枠。中の img・canvas は、画面の外では配置を省かれる (content-visibility) ことがあるため。
// TIFF・JPEG XL・JPEG 2000 など、縮めた絵を作って入れる img は対象にしない (持っているのは小さな絵で、作り直しが高い)
const thumbTileOf = (el: Element) => el.closest('.gallery-item') || el;
function releasableThumbIn(tile: Element): ThumbImg | ThumbCanvas | null {   // タイルの中の縮小画像 (img か canvas)。見張りの相手が縮小画像そのものなら、それを返す
  return tile.querySelector<ThumbImg | ThumbCanvas>('.gallery-thumb img, .gallery-thumb canvas')
    || (tile instanceof HTMLImageElement || tile instanceof HTMLCanvasElement ? tile as ThumbImg | ThumbCanvas : null);
}
const thumbReleaseObserver = new IntersectionObserver((entries, observer) => {
  for (const entry of entries) {
    if (entry.isIntersecting) continue;
    const el = releasableThumbIn(entry.target);
    if (el && releaseThumb(el)) observer.unobserve(entry.target);
  }
}, {
  root: document.getElementById('view-folder'),
  rootMargin: THUMB_RELEASE_MARGIN_PX + 'px'
});
function watchThumbRelease(el: Element) {   // 縮小画像が表示範囲から離れたら放すよう、そのタイルを見張る
  thumbReleaseObserver.observe(thumbTileOf(el));
}
/* タイルの縮小画像を放して、見張り (thumbObserver) に戻す。放したら true。まだ何も入っていない・対象でないものは false */
export function releaseThumb(el: ThumbImg | ThumbCanvas): boolean {
  const index = el.__fileIndex;
  if (index === undefined || el.dataset.fileIndex !== undefined) return false;
  if (el instanceof HTMLImageElement) {
    if (!el.__srcUrl) return false;
    // 読み込みの途中で外すと onload・onerror が来ないので、URL はここで取り消す (2 回取り消しても害は無い)
    revokePreviewUrl(el.__srcUrl);
    el.__srcUrl = null;
    el.onload = null;
    el.onerror = null;
    el.removeAttribute('src');
  } else {
    // 予約が待っている canvas は、予約の側 (processThumbQueue) が表示範囲を見て戻す
    if (AppState.thumbQueue.some(t => t.canvas === el) || !(el.__renderedPx && el.__renderedPx > 0)) return false;
    ThumbFreeze.drop(el);   // 【追加 0.1774】
    el.width = 0;
    el.height = 0;
    el.__renderedPx = 0;
  }
  requeueThumbLater(el);
  return true;
}
// 【追加 0.1772】縮小画像の canvas の中身が消えた (GPU のやり直しなどで、ブラウザーが canvas を作り直した) ときに、見張りに戻して作り直す。
//   0.1761 までは消えたまま白いタイルが残った (作者の知らせ、一覧が一瞬白くなり、それまでの縮小画像が消えた)。消えた数はコンソールに出す
const lossWatched = new WeakSet<Element>();
let thumbLosses = 0;
function watchThumbLoss(el: ThumbCanvas) {   // canvas の中身が消えたときに気付けるようにする (同じ canvas には 1 度だけ付ける)
  if (lossWatched.has(el)) return;
  lossWatched.add(el);
  el.addEventListener('contextlost', () => { thumbLosses++; console.warn('縮小画像の canvas の中身が消えました (' + thumbLosses + ' 回目)。作り直します'); });
  el.addEventListener('contextrestored', () => {
    el.__renderedPx = 0;
    if (el.isConnected && !AppState.thumbQueue.some(t => t.canvas === el)) requeueThumbLater(el);
  });
}
// 次に見えたときに縮小画像を作り直すよう、見張りに戻す (見張りは 1 回目の知らせを出し直すよう、外してから付ける)
function requeueThumbLater(el: ThumbImg | ThumbCanvas) {
  const index = el.__fileIndex;
  if (index === undefined) return;
  el.__fileIndex = undefined;   // 列の数を変えたときの作り直し (Gallery.rerenderThumbs) の対象から外す。見えたときに入れ直す
  el.dataset.fileIndex = String(index);
  thumbObserver.unobserve(el);
  thumbObserver.observe(el);
}
/* タイルが表示範囲 ± THUMB_RENDER_MARGIN_PX の中にあるか (一覧が出ていない・枠の大きさが取れないときは、中にあるとして扱う) */
export function isThumbNear(el: Element): boolean {
  const root = document.getElementById('view-folder');
  if (!root || !el.isConnected) return true;
  // 【追加 0.952】一覧からファイルを開いて一覧を隠したら、一覧のタイルは作らない (隠れた一覧は大きさ 0 で「中にある」とみなし、
  // 予約の全部を作り続けて、開いた図面の描画を詰まらせた。一覧に戻れば作り直す)
  if (root.style.display === 'none' && root.contains(el)) return false;
  const r = root.getBoundingClientRect();
  if (!(r.height > 0)) return true;
  const b = thumbTileOf(el).getBoundingClientRect();
  if (!(b.height > 0)) return true;
  return b.bottom >= r.top - THUMB_RENDER_MARGIN_PX && b.top <= r.bottom + THUMB_RENDER_MARGIN_PX;
}
// 【追加 0.1693】作った画像 (make が返す Blob) を縮小画像の img に入れる。make が null を返したら (ほかの道で描いた・断った) 何もしない。
//   一覧を作り直した後 (gone) は捨て、読めなければ壊れた印 (中止は印を出さない)。0.1692 までは SVGZ・JPEG XL/XR・JPEG 2000 に同じ 10 行の写しがあった
function showThumbBlob(el: ThumbImg, make: () => Promise<Blob | null>, gone: () => boolean, showBrokenIcon: (e?: any) => void) {
  void (async () => {
    try {
      const b = await make();
      if (!b || gone()) return;
      const u = createTrackedObjectURL(b);
      el.onload = () => revokePreviewUrl(u);
      el.onerror = () => { revokePreviewUrl(u); showBrokenIcon(); };
      el.src = u;
    } catch (e: any) { if (el.isConnected && !(e && e.name === 'AbortError')) showBrokenIcon(e); }
  })();
}
// 【移動 0.802】TIFF・JPEG XL・JPEG XR・JPEG 2000 の縮小画像を自前の道で描く (0.801 までは thumbObserver の中にあった。中身は変えていない)。
// 0.2662 から DocuWorks、0.12341 から DjVu の 1 ページ目もここで描く
function selfThumb(el: ThumbImg, fileData: FileRec, index: string, showBrokenIcon: (e?: any) => void) {
  const fdFile = fileData.file;
  if (!fdFile) return;
  {
        if (isTiffRouteName(fileData.name) || JxlJxr.isName(fileData.name)) {
          // 【追加 0.736】中身が JPEG XL・JPEG XR なら同梱の部品で縮めて描く (1 件ずつ・覚えない)。
          // TIFF より先に中身で見分ける (JPEG XR の先頭は TIFF に似ていて、拡張子が .tif のこともある)
          const file = fdFile;
          const gen = AppState.galleryGeneration;
          const gone = () => !el.isConnected || gen !== AppState.galleryGeneration;   // この縮小画像がもう要らなくなったか
          showThumbBlob(el, async () => {   // 【変更 0.1693】showThumbBlob
            const jx = await JxlJxr.kindOf(file);
            if (gone()) return null;
            if (!jx) {
              if (JxlJxr.isName(fileData.name)) { showBrokenIcon(new Error('中身が ' + JxlJxr.label(null, fileData.name) + ' ではありません。')); return null; }
              el.__fileIndex = Number(index);
              refreshTiffThumbnail(el, fileData, Gallery.thumbPx(), showBrokenIcon);
              return null;
            }
            return JxlJxr.toBlob(file, { maxSide: Gallery.thumbPx(), stale: gone });
          }, gone, showBrokenIcon);
        } else if (XdwPage.isName(fileData.name)) {   // 【追加 0.2662】DocuWorks は 1 ページ目を縮めて描く
          const gen = AppState.galleryGeneration;
          const gone = () => !el.isConnected || gen !== AppState.galleryGeneration;   // この縮小画像がもう要らなくなったか
          showThumbBlob(el, async () => {
            if (fdFile.size > XDW_THUMB_FILE_BYTES) { showBrokenIcon(new Error('大きな DocuWorks 文書は縮小画像を作りません')); return null; }
            const r = await XdwPage.toBlob(fdFile, { maxSide: Gallery.thumbPx(), stale: gone });
            return r ? r.blob : null;
          }, gone, showBrokenIcon);
        } else if (DjvuPage.isName(fileData.name)) {   // 【追加 0.12341】DjVu も 1 ページ目を縮めて描く
          const gen = AppState.galleryGeneration;
          const gone = () => !el.isConnected || gen !== AppState.galleryGeneration;   // この縮小画像がもう要らなくなったか
          showThumbBlob(el, async () => {
            if (fdFile.size > DJVU_THUMB_FILE_BYTES) { showBrokenIcon(new Error('大きな DjVu 文書は縮小画像を作りません')); return null; }
            const r = await DjvuPage.toBlob(fdFile, { maxSide: Gallery.thumbPx(), stale: gone });
            return r ? r.blob : null;
          }, gone, showBrokenIcon);
        } else if (Jpx.isName(fileData.name)) {   // 【追加 0.606】JPEG 2000 は PDFium で縮めて描く (1 件ずつ・覚えない)
          const gen = AppState.galleryGeneration;
          const gone = () => !el.isConnected || gen !== AppState.galleryGeneration;   // この縮小画像がもう要らなくなったか
          showThumbBlob(el, () => Jpx.toPng(fdFile, { maxSide: Gallery.thumbPx(), remember: false, stale: gone }), gone, showBrokenIcon);   // 【変更 0.1693】showThumbBlob
        }
  }
}
// -------------------------------------------------------------------------------------------------
// 【追加 0.1761】DynaCAD の図面のファイルの先頭にある縮小画像 (DynaCAD が保存のときに作った幅 192 画素ほどの絵) を一覧のタイルに描く。
//   タイルが見えたらすぐ (予約の順番を待たずに) 先頭の 256 KB だけ読んで描き、図面を読んで作った縮小画像ができたら描き替える
// 【変更 0.4401】DWG・DXF に保存したアプリが入れた縮小画像 (cad-engine/cad-thumb) も同じように先に出す。名前を DczEarlyThumb から変えた。
//   DWG は先頭の数十 KB、DXF は最後の 4 MB までを読む。地が暗い絵 (AutoCAD 2013 以降) は白い地・黒い線に直す。50 MB を超える図面はこの絵のまま
/* PNG の縮小画像 (R2013 以降の DWG) を画素に */
async function decodeThumbPng(png: Uint8Array): Promise<ThumbRgba | null> {
  const bmp = await createImageBitmap(new Blob([png.slice()], { type: 'image/png' }));
  try {
    const cv = document.createElement('canvas');
    cv.width = bmp.width; cv.height = bmp.height;
    const g = cv.getContext('2d', { willReadFrequently: true });
    if (!g) return null;
    g.drawImage(bmp, 0, 0);
    const d = g.getImageData(0, 0, bmp.width, bmp.height);
    cv.width = cv.height = 0;
    return { width: d.width, height: d.height, rgba: d.data };
  } finally { bmp.close(); }
}
export const CadEarlyThumb = {
  HEAD: 1 << 18,
  /* 【追加 0.4421】読みかけ・読んだ縮小画像 (ファイルごと)。タイルが見えたときの draw と、予約の順番が来た renderCadThumbnail の draw が
   *  同じファイルを 2 回読んで画素にしていた (DXF は最後の 4 MB を 2 回)。図面からの縮小画像を描き終えたら forget で捨てる。
   *  持ちすぎないよう 64 件まで (古いものから捨てる) */
  _read: new Map<Blob, Promise<ThumbRgba | null>>(),
  READ_KEEP: 64,
  KEEP_BYTES: 4 << 20,   // 【追加 0.4481】覚える画素の大きさの上限 (1,024 × 1,024)
  read(file: Blob): Promise<ThumbRgba | null> {   // ファイルに入っている縮小画像を読む (結果は覚える)
    const m = CadEarlyThumb._read;
    let p = m.get(file);
    if (!p) {
      const q: Promise<ThumbRgba | null> = readEmbeddedCadThumb(file as Blob & { name: string }, decodeThumbPng, CadEarlyThumb.HEAD);
      p = q;
      m.set(file, q);
      // 読めなかったものは覚えない (次は読み直す)。【追加 0.4481】大きな画素 (KEEP_BYTES 超) も覚えない (70 回目のレビュー R1:
      // 縮小画像は 4,096 × 4,096 (64 MB) まであり、64 件覚えると数 GB になりうる。見本の最大は 852 × 448 の 1.5 MB)
      q.then(t => { if (t && t.rgba.byteLength > CadEarlyThumb.KEEP_BYTES && m.get(file) === q) m.delete(file); }, () => { if (m.get(file) === q) m.delete(file); });
      if (m.size > CadEarlyThumb.READ_KEEP) m.delete(m.keys().next().value!);
    }
    return p;
  },
  forget(file: Blob) { CadEarlyThumb._read.delete(file); },   // 覚えた結果を捨てる
  is(file: { name: string }) { return hasEmbeddedThumb(file.name); },   // 縮小画像の入る形式か
  /* 縮小画像を size × size の白い四角の真ん中に、縦横の比を保って置いた画素 (双線形で拡げる・縮める) */
  // 【変更 0.11972】計算は rust/kernels の view_calc.rs の view_px_fit (0.11971 までの TypeScript は tests/unit/ref/view-11972/view.ts)
  fit(t: { width: number; height: number; rgba: Uint8ClampedArray }, size: number): ImageData {
    const px = withKernels((k, put) => {
      k.view_px_fit(put(new Uint8Array(t.rgba.buffer, t.rgba.byteOffset, t.rgba.length)).ptr, t.width, t.height, size);
      return takeResult(k);
    });
    return new ImageData(new Uint8ClampedArray(px.buffer as ArrayBuffer), size, size);
  },
  /* 描けたら true。描く前に、図面からの縮小画像を作り始めていたら (__cadRuns が変わった) 描かない */
  async draw(file: Blob, canvas: ThumbCanvas, size: number, stale?: () => boolean, runs = canvas.__cadRuns || 0): Promise<boolean> {
    let t;
    try { t = await CadEarlyThumb.read(file); } catch { return false; }   // 【変更 0.4401】DWG・DXF も (【変更 0.4421】読んだものを使い回す)
    if (!t || (canvas.__cadRuns || 0) !== runs || !canvas.isConnected || (stale && stale())) return false;
    // 【変更 0.1772】大きさを合わせるのは JS で行い、タイルの canvas に putImageData で 1 回置くだけにする。0.1761 は小さな canvas を
    //   タイルごとに作って drawImage で拡げていた (GPU で描く canvas を一覧の数だけ作り、GPU のやり直しで画面が白くなる元になりうる。
    //   作者の知らせ「中の縮小画像が出た後、画面全体が白くなって縮小画像が消えた」)
    const img = CadEarlyThumb.fit(t, size);
    const g = canvas.getContext('2d', { willReadFrequently: true })!;   // 0.1738 のとおり CPU で描く canvas (作りは最初の getContext で決まる)
    canvas.width = size; canvas.height = size;
    g.putImageData(img, 0, 0);
    ThumbFreeze.freeze(canvas);   // 【追加 0.1774】先に出す縮小画像も画像にして canvas を小さく (一覧の数だけ大きな canvas を持たない)
    return true;
  },
};
async function renderCadThumbnail(file: File, canvas: ThumbCanvas, px: number, stale: () => boolean, ahead?: Promise<CadDocument>) {   // 【変更 0.2081】ahead = 先に始めた読み取り
  try {
    const size = px || 150;
    // 【追加 0.1761】DynaCAD の図面 (dcz・pzd) は、作り終わるまでの間、ファイルの先頭にある DynaCAD の縮小画像を出しておく (作者の求め)。
    //   50 MB を超える図面は一覧では本体を読まない (開くときは「開く」を押してから) ので、DynaCAD の縮小画像のまま。ほかの形式は絵の印
    // 【変更 0.4721】50 MB を超える図面も、1 GB まで (メモリーの少ない PC を除く) 図面を読んで縮小画像を作る (CadBigThumb)。
    //   中の縮小画像を出しておき、ほかの縮小画像をすべて作り終えてから 1 枚ずつ作って描き替える。開いた図面で作ったものがあればそれを描く
    canvas.__cadRuns = (canvas.__cadRuns || 0) + 1;
    const big = file.size > CAD_FILE_BYTES;
    if (big && CadBigThumb.drawMade(file, canvas, size)) { CadEarlyThumb.forget(file); return; }   // 【追加 0.4721】作ってあるもの
    //   描いたことのあるタイル (列の数・色の切り替えで描き直す) は、DynaCAD の縮小画像に一度戻さない (大きな図面を除く)
    const early = CadEarlyThumb.is(file) && (!canvas.__renderedPx || big) && await CadEarlyThumb.draw(file, canvas, size, stale);
    CadEarlyThumb.forget(file);   // 【追加 0.4421】タイルが見えたときに読んだものはここで使い終わる
    if (big) {
      if (early) canvas.__renderedPx = size;
      if (CadBigThumb.eligible(file)) { CadBigThumb.push(file, canvas, size, stale); return; }   // 【追加 0.4721】後で作る
      if (early) return;
      throw new Error('大きな図面なので縮小画像を作らない');
    }
    let doc;
    try { doc = await (ahead || parseCadInWorker(file, 8000)); }
    catch (e) { if (early) { console.warn('CADサムネイル生成エラー (DynaCAD の縮小画像のまま):', file.name, e); canvas.__renderedPx = size; return; } throw e; }
    // 【追加 0.109】解析中にフォルダを移られていたら、ここで捨てる。
    // 描いても誰も見ないうえ、作り直された一覧を汚す可能性がある。
    if (typeof stale === 'function' && stale()) return;
    const run = canvas.__cadRuns;
    const off = await drawCadDocOff(doc, size, () => canvas.__cadRuns === run && !(typeof stale === 'function' && stale()));
    if (!off) return;
    copyOffToTile(off, canvas, size);
  } catch (err) {
    console.error("CADサムネイル生成エラー:", file.name, err);
    thumbIcon(canvas, { text: '📐' });
  }
}
// 【追加 0.4721】読み取った図面を、見えない canvas (size × size) に縮小画像として描く (0.4612 までは renderCadThumbnail の中。大きな図面の
//   CadBigThumb も使う)。alive が偽になったら (同じタイルをまた描き始めた・一覧が古くなった) やめて null
// 【変更 0.105】size は Gallery.thumbPx() = タイル実寸 × dpr × 2 なので、
// 描画側にも同じ倍率を伝えて論理サイズをタイル実寸に合わせる。
// 【変更 0.1738】縮小画像は CPU で描く canvas (willReadFrequently) に描く。CadRenderer は縮小画像を 1 回で全部描くので、
//   GPU で描く canvas だと、図形の多い図面 (dcz の 10〜40 MB のものなど) では描く命令が一度に GPU に渡り、GPU の処理が
//   長くかかって止められ (GPU のやり直し)、画面全体が一瞬白くなって、それまでに描いた縮小画像が全部消えていた (作者の知らせ、
//   samples\dcz の一覧が 1.位置図 の辺りで白くなる)。canvas の作りは最初の getContext で決まるので、CadRenderer より先に呼ぶ
// 【変更 0.2121】見えない canvas に区切って描き (CadRenderer.finishThumb)、描き終えたら一覧のタイルに写す。0.2120 までは
//   タイルに 1 回で描いたので、図形の多い図面では 1 枚に 1〜2 秒、画面が止まった (43 回目のレビュー)。描いている間はタイルに
//   前の絵 (DynaCAD の縮小画像など) が残り、描きかけは見えない。描く途中で同じタイルをまた描き始めた・一覧が古くなったらやめる
async function drawCadDocOff(doc: CadDocument, size: number, alive: () => boolean): Promise<HTMLCanvasElement | null> {
  const off = document.createElement('canvas');
  off.getContext('2d', { willReadFrequently: true });
  const renderer = new CadRenderer(off, true, Gallery.OVERSAMPLE);
  renderer.thumbSliced = true;
  off.width = size;
  off.height = size;
  let ok = false;
  try {
    renderer.render(doc);
    ok = await renderer.finishThumb(alive);
  } finally { renderer.doc = null; }
  if (!ok) { off.width = off.height = 0; return null; }
  return off;
}
/* 【追加 0.4721】見えない canvas に描いた縮小画像を一覧のタイルに写し、見えない canvas を放す */
function copyOffToTile(off: HTMLCanvasElement, canvas: ThumbCanvas, size: number) {
  canvas.getContext('2d', { willReadFrequently: true });
  canvas.width = size;
  canvas.height = size;
  canvas.getContext('2d')!.drawImage(off, 0, 0);
  off.width = off.height = 0;
  canvas.__renderedPx = size;
}
// 【追加 0.4721】50 MB (CAD_FILE_BYTES) を超える図面の一覧の縮小画像 (作者の知らせ「（８）河川概要図.dcz (66 MB) がファイル内部の縮小画像のまま、
//   ファイルを読んで作るサムネイルに置き換わらない」、作者の選択「開いたら描き替え+一覧でも作る」)。0.1761〜0.4612 は、50 MB を超える図面は
//   一覧では本体を読まず、中に入っている縮小画像 (dcz・DWG・DXF) のまま、無ければ絵の印のままだった。形式によらず同じ (DWG・DXF・SFC・JWW も)。
//   ・一覧: 読める上限 (CAD_FILE_MAX_BYTES = 1 GB) までの図面は、中の縮小画像を出しておき、ほかの縮小画像 (本体の列・別の列) をすべて作り終えてから、
//     1 枚ずつ読んで作り、描き替える。右の表示の図面を読んでいる間は待ち、読み始めたら今の 1 枚を止めて後でやり直す (大きな図面を 2 つ同時に
//     読まない)。メモリーの少ない PC (shell/big-file の LOW_MEMORY_GB 以下) では今までどおり作らない。
//   ・開いたとき: 右の表示で読んだ図面 (fromDoc) から縮小画像を作り、一覧のタイルを描き替える (読み直さない)。
//   ・作った縮小画像は MADE_KEEP 件まで画素で覚え、列の数を変えた・タイルが離れてまた見えたときは読み直さずにそれを描く。色を替えたら捨てる
type BigThumbJob = { file: File; canvas: ThumbCanvas; px: number; stale: () => boolean; runs: number; yielded?: boolean };
export const CadBigThumb = {
  queue: [] as BigThumbJob[],
  running: null as BigThumbJob | null,
  made: new Map<Blob, ThumbRgba>(),
  MADE_KEEP: 8,
  SLOT: 'thumb-big',
  _retry: 0 as ReturnType<typeof setTimeout> | 0,
  /* 一覧で作る大きな図面か (50 MB を超え 1 GB まで、メモリーの少ない PC でない) */
  eligible(file: Blob): boolean {
    if (file.size <= CAD_FILE_BYTES || file.size > CAD_FILE_MAX_BYTES) return false;
    const gb = deviceMemoryGb();
    return !(gb !== null && gb <= LOW_MEMORY_GB);
  },
  /* 作ってある縮小画像を描く。無ければ false */
  drawMade(file: Blob, canvas: ThumbCanvas, size: number): boolean {
    const t = CadBigThumb.made.get(file);
    if (!t || !canvas.isConnected) return false;
    const img = t.width === size && t.height === size ? new ImageData(new Uint8ClampedArray(t.rgba), size, size) : CadEarlyThumb.fit(t, size);
    const g = canvas.getContext('2d', { willReadFrequently: true })!;
    canvas.width = size; canvas.height = size;
    g.putImageData(img, 0, 0);
    canvas.__renderedPx = size;
    return true;
  },
  remember(file: Blob, off: HTMLCanvasElement) {   // 描いた縮小画像の画素を覚える
    const g = off.getContext('2d', { willReadFrequently: true });
    if (!g || !off.width) return;
    const d = g.getImageData(0, 0, off.width, off.height);
    CadBigThumb.made.delete(file);
    CadBigThumb.made.set(file, { width: d.width, height: d.height, rgba: d.data });
    while (CadBigThumb.made.size > CadBigThumb.MADE_KEEP) CadBigThumb.made.delete(CadBigThumb.made.keys().next().value!);
  },
  /* 色・JWW の線の色を替えたとき (作った縮小画像は前の色) */
  forgetMade() { CadBigThumb.made.clear(); },
  push(file: File, canvas: ThumbCanvas, px: number, stale: () => boolean) {   // 大きな図面を列に足す
    const r = CadBigThumb.running, runs = canvas.__cadRuns || 0;
    // 同じタイルの同じ図面を作っている最中 (列の数を変えた・見張りに戻ってまた見えた): 読み直さず、作る大きさだけ今のものに
    if (r && r.canvas === canvas && r.file === file && !stale()) { r.px = px; r.runs = runs; r.stale = stale; return; }
    const q = CadBigThumb.queue, same = q.findIndex(j => j.canvas === canvas);
    if (same >= 0) q.splice(same, 1);
    q.push({ file, canvas, px, stale, runs });
    // 作っているのが前の一覧のタイル (一覧を作り直した・外れた)・描き直しを始めたタイルなら止める
    if (r && (r.stale() || !r.canvas.isConnected || r.canvas === canvas) && cadParseSlots.has(CadBigThumb.SLOT)) cancelCadParse(CadBigThumb.SLOT);
    void CadBigThumb.pump();
  },
  /* 一覧を作り直す: 待ちを捨て、作っている読み取りを止める (前の一覧のタイルは誰も見ない) */
  dropAll() {
    CadBigThumb.queue = [];
    if (CadBigThumb.running && cadParseSlots.has(CadBigThumb.SLOT)) cancelCadParse(CadBigThumb.SLOT);
  },
  /* 待ちの数 (進み具合の表示) */
  waiting(): number { return CadBigThumb.queue.length + (CadBigThumb.running ? 1 : 0); },
  /* ほかの縮小画像の予約が無く、右の表示の図面を読んでいなければ、1 枚ずつ作る。本体の列・別の列が終わったときにも呼ばれる */
  // 【修正 0.4781】回すのは 1 つだけ。0.4761 までは 1 枚を作り終えて次までの 10 ms の間 (running が空) に呼ばれると (タイルの予約・別の列の終わり)、
  //   2 つ目の回しが始まり、同じ読み取りの枠 (SLOT) で 2 枚を読み始めて先の 1 枚が止められ、その図面は中の縮小画像のまま残った
  _pumping: false,
  async pump() {   // 列を進める (同時に 1 つだけ)
    if (CadBigThumb.running || CadBigThumb._pumping) return;
    CadBigThumb._pumping = true;
    try { await CadBigThumb._pumpLoop(); } finally { CadBigThumb._pumping = false; }
  },
  async _pumpLoop() {   // 列の図面を順に描く
    while (CadBigThumb.queue.length) {
      if (AppState.isThumbPaused || ThumbHold.on || AppState.isThumbProcessing || AppState.thumbQueue.length || ThumbSideLane.running || ThumbSideLane.queue.length) return;
      if (cadParseSlots.has('preview')) {   // 右の表示の図面を読んでいる: 少し待って見直す
        if (!CadBigThumb._retry) CadBigThumb._retry = setTimeout(() => { CadBigThumb._retry = 0; void CadBigThumb.pump(); }, 500);
        return;
      }
      const job = CadBigThumb.queue.shift()!;
      if (job.stale() || !job.canvas.isConnected || (job.canvas.__cadRuns || 0) !== job.runs) continue;
      if (CadBigThumb.drawMade(job.file, job.canvas, job.px)) { ThumbFreeze.freeze(job.canvas); continue; }   // 開いて作ってあった
      if (!isThumbNear(job.canvas)) { requeueThumbLater(job.canvas); continue; }
      await CadBigThumb.run(job);
      await new Promise(resolve => setTimeout(resolve, 10));
    }
  },
  // 大きな図面の縮小画像を作る (作り途中で一覧から外れたら止める)
  async run(job: BigThumbJob) {
    CadBigThumb.running = job;
    const cv = job.canvas, alive = () => !job.stale() && cv.isConnected && (cv.__cadRuns || 0) === job.runs;
    cv.classList.add('qd-thumb-making');
    ThumbProgress.update(true);
    try {
      const doc = await parseCadInWorker(job.file, 8000, CadBigThumb.SLOT, null, CAD_FILE_MAX_BYTES);
      if (!alive()) return;
      const off = await drawCadDocOff(doc, job.px, alive);
      if (!off) return;
      CadBigThumb.remember(job.file, off);
      copyOffToTile(off, cv, job.px);
      ThumbFreeze.freeze(cv);
    } catch (e: any) {
      if (job.yielded) { job.yielded = false; CadBigThumb.queue.unshift(job); return; }   // 右の表示に譲った: 後でやり直す
      if (e && e.name === 'AbortError') return;
      console.warn('大きな図面の縮小画像を作れませんでした (中の縮小画像のまま):', job.file.name, e);
      if (alive() && !cv.__renderedPx) thumbIcon(cv, { text: '📐' });
    } finally {
      cv.classList.remove('qd-thumb-making');
      CadBigThumb.running = null;
      ThumbProgress.done++;
      ThumbProgress.update(true);
    }
  },
  /* 右の表示で図面を読み始める: 作っている大きな図面の読み取りを止め、後でやり直す (大きな図面を 2 つ同時に読まない) */
  yieldToPreview() {
    const j = CadBigThumb.running;
    if (!j || !cadParseSlots.has(CadBigThumb.SLOT)) return;
    j.yielded = true;
    cancelCadParse(CadBigThumb.SLOT);
  },
  /* 右の表示で読んだ大きな図面から縮小画像を作り、一覧のタイルを描き替える (読み直さない) */
  fromDoc(file: File, doc: CadDocument) {
    if (!CadBigThumb.eligible(file) || CadBigThumb.made.has(file)) return;
    const px = Gallery.thumbPx();
    void (async () => {
      await new Promise(resolve => setTimeout(resolve, 300));   // 右の表示を先に出す
      let off: HTMLCanvasElement | null = null;
      try { off = await drawCadDocOff(doc, px, () => true); } catch (e) { console.warn('開いた図面から縮小画像を作れませんでした:', file.name, e); }
      if (!off) return;
      CadBigThumb.remember(file, off);
      off.width = off.height = 0;
      // 待っている・作っている同じ図面の分は、作ったもので済ませる
      if (CadBigThumb.running && CadBigThumb.running.file === file) cancelCadParse(CadBigThumb.SLOT);
      const mine = CadBigThumb.queue.filter(j => j.file === file);
      CadBigThumb.queue = CadBigThumb.queue.filter(j => j.file !== file);
      for (const j of mine) if (!j.stale() && CadBigThumb.drawMade(file, j.canvas, j.px)) ThumbFreeze.freeze(j.canvas);
      document.getElementById('gallery-container')?.querySelectorAll('canvas').forEach((c: Element) => {
        const cv = c as ThumbCanvas, f = cv.__fileIndex === undefined ? null : AppState.files[cv.__fileIndex];
        if (!f || !f.file || fileOf(f) !== file || cv.__making) return;
        cv.__cadRuns = (cv.__cadRuns || 0) + 1;   // 先に出す中の縮小画像が後から上書きしない
        if (CadBigThumb.drawMade(file, cv, cv.__renderedPx || px)) ThumbFreeze.freeze(cv);
      });
    })();
  },
};
// -------------------------------------------------------------------------------------------------
// =================================================================================================
// 【追加 0.183】文字ファイルの縮小画像 (ギャラリー)
//
// ファイルの先頭 (24 KB) だけを読み、文字コードを判定して、紙に印刷したような見た目で描く。
//   文字 (txt・log・json など): 等幅の書体で先頭の行を折り返して描く。
//   Markdown: 見出しを太く大きく、強調やリンクの記号を外して描く。
//   CSV・TSV: 先頭の行と列を罫線つきの表で描く (1 行目は見出しとして色をつける)。
// =================================================================================================
export const TextThumb = {
  HEAD: 24 * 1024,
  MONO: '"BIZ UDGothic", "BIZ UDゴシック", "MS Gothic", "ＭＳ ゴシック", "Osaka-Mono", Consolas, monospace',
  SANS: '"BIZ UDPGothic", "BIZ UDPゴシック", Meiryo, "メイリオ", "Yu Gothic", "游ゴシック", "Hiragino Sans", sans-serif',
  async read(file: Blob) {   // テキストの頭を読む (文字コードも見分ける)
    const u8 = new Uint8Array(await file.slice(0, TextThumb.HEAD).arrayBuffer());
    let text;
    try { text = new TextDecoder(TextView.detect(u8)).decode(u8); } catch { text = new TextDecoder('shift_jis').decode(u8); }
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    return { text, cut: file.size > u8.length };
  },
  // 文字のファイルの縮小画像を描く (Markdown・データ・表・ただの文字で描き分ける)
  async render(fileData: FileRec, canvas: ThumbCanvas, px: number, stale: () => boolean) {
    const size = px || 150;
    const file = fileOf(fileData);
    // 縮小画像の代わりにアイコンを出す
    const toIcon = () => thumbIcon(canvas, { text: '📝' });
    if (/\.(kmz|dbf|glb|fbx|3ds|stl)$/i.test(fileData.name)) { toIcon(); return; }   // 【変更 0.1168】3D メッシュの 2 進のもの (STL は文字のこともあるが、並ぶのは数だけ)   // 【追加 0.575】中身は ZIP。【追加 0.952】.dbf は表 (中身は 2 進。文字のまま描くと見出しのバイトが並んだ)
    try {
      const { text, cut } = await TextThumb.read(file);
      if (stale()) return;
      if (!text.trim()) { toIcon(); return; }
      const ext = fileExt(fileData.name);
      // 【追加 0.681】LandXML (J-LandXML) は平面の形 (線形・横断・面・座標点) を描く。
      // 大きいファイル (LANDXML_THUMB_BYTES より大きい) は一覧が遅くならないよう読まず、描けるものが無い・読めないときと同じく文字の縮小画像のまま
      if (ext === 'xml' && file.size <= LANDXML_THUMB_BYTES && LandXmlDraw.isLandXml(text.slice(0, 8192))) {
        if (await TextThumb.landXml(file, canvas, size, stale)) return;
        if (stale()) return;
      }
      const csv = ['csv', 'tsv', 'tab'].includes(ext);
      // 用紙: 文字は縦長 (320 × 427)、表は横長 (320 × 240) の単位で描き、キャンバスに合わせて縮める
      // (A4 に 10.5 ポイントで印刷したより少し大きめ。一覧の小さなタイルでも行の形が見えるように)
      const UW = 320, UH = csv ? 240 : 427;
      const k = size / Math.max(UW, UH);
      canvas.width = Math.max(1, Math.round(UW * k));
      canvas.height = Math.max(1, Math.round(UH * k));
      const ctx = must(canvas.getContext('2d'), '描画の canvas');
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.setTransform(k, 0, 0, k, 0, 0);
      if (csv) TextThumb.drawTable(ctx, text, cut, ext === 'csv' ? ',' : '\t', UW, UH);
      else if (ext === 'md' || ext === 'markdown') TextThumb.drawLines(ctx, TextThumb.mdLines(text), UW, UH);
      else if (TextThumb.DATA.test(ext)) TextThumb.drawLines(ctx, TextThumb.dataLines(text, ext), UW, UH);   // 【追加 0.390】
      else TextThumb.drawLines(ctx, text.split(/\r\n|\n|\r/).slice(0, 120).map(t => ({ t, font: TextThumb.MONO })), UW, UH);
      canvas.__renderedPx = size;
    } catch (err) {
      console.warn('文字の縮小画像:', file?.name, err);
      if (!stale()) toIcon();
    }
  },
  // 【追加 0.681】LandXML の図の縮小画像。描けたら true (失敗は文字の縮小画像に戻すので、ここでは投げない)
  async landXml(file: Blob, canvas: ThumbCanvas, size: number, stale: () => boolean): Promise<boolean> {
    try {
      // 【変更 0.9501】面 (Pnts・Faces) は流し読みで数にし、DOM にするのは残りだけ (LandXmlDraw.thumbFile)。0.9491 までは全体を
      //   TextView.detect の文字コードで読んで DOMParser に渡した (流し読みは宣言・BOM の文字コード、無ければ UTF-8。図の表示と同じ)
      if (!await LandXmlDraw.thumbFile(file as File, canvas, size, () => !stale())) return false;
      canvas.__renderedPx = size;
      return true;
    } catch (err) {
      console.warn('LandXML の縮小画像:', err);
      return false;
    }
  },
  // 【追加 0.390】JSON・YAML・XML: 1 行に詰めたものは字下げして並べ直し、名前・値・記号で色を分ける (行ごとに 1 色)
  DATA: /^(json|geojson|jsonld|topojson|ndjson|jsonl|yaml|yml|xml|xsl|xslt|xsd|kml|gml|saf)$/,
  // JSON・YAML・XML の行を、名前・値・記号で色を分けた行にする (1 行に詰めたものは字下げし直す)
  dataLines(text: string, ext: string): MdLine[] {
    const KEY = '#0b57b0', VAL = '#1b6e20', PUNC = '#8a8f96';
    let lines = text.split(/\r\n|\n|\r/);
    const json = /^(json|geojson|jsonld|topojson)$/.test(ext), xml = /^(xml|xsl|xslt|xsd|kml|gml|saf)$/.test(ext);
    if (lines.length <= 3 && text.length > 120) {
      if (json) lines = TextThumb.reindentJson(text);
      else if (xml) lines = TextThumb.reindentXml(text);
    }
    return lines.slice(0, 120).map(t => {
      const u = t.trim();
      let color: string;
      if (json || ext === 'ndjson' || ext === 'jsonl') color = /^"[^"]*"\s*:/.test(u) ? KEY : (/^[\[\]{}],?$/.test(u) ? PUNC : VAL);
      else if (xml) color = /^<[?!]/.test(u) ? PUNC : (/^<[^>]+>[^<]+</.test(u) ? VAL : KEY);
      else color = /^#/.test(u) ? PUNC : (/^(- )?[^\s:#][^:#]*:(\s|$)/.test(u) ? KEY : VAL);
      return { t, font: TextThumb.MONO, color };
    });
  },
  // 先頭の一部だけでも並べ直せるよう、読み取らずに記号で字下げする
  reindentJson(text: string) {
    const out: string[] = [];
    let row = '', depth = 0, inStr = false, esc = false;
    const push = () => { if (row.trim()) out.push('  '.repeat(Math.max(0, depth)) + row.trim()); row = ''; };   // 溜めた 1 行を出す (深さだけ字下げ)
    for (let i = 0; i < text.length && out.length < 130; i++) {
      const c = text[i];
      if (inStr) { row += c; if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
      if (c === '"') { inStr = true; row += c; continue; }
      if (c === '{' || c === '[') { row += c; push(); depth++; continue; }
      if (c === '}' || c === ']') { push(); depth--; row = c; continue; }
      if (c === ',') { row += c; push(); continue; }
      if (c === ':') { row += ': '; continue; }
      if (!/\s/.test(c)) row += c;
    }
    push();
    return out;
  },
  reindentXml(text: string) {   // XML を字下げして行に分ける
    const out: string[] = [];
    let depth = 0;
    for (const p of text.replace(/>\s*</g, '>\n<').split('\n').slice(0, 130)) {
      const u = p.trim();
      if (!u) continue;
      if (/^<\//.test(u)) depth--;
      out.push('  '.repeat(Math.max(0, depth)) + u);
      if (/^<[^/?!][^>]*>$/.test(u) && !/\/>$/.test(u)) depth++;   // 開くだけの札 (閉じを含む行・空の札は下げない)
    }
    return out;
  },
  // 【追加 0.200】HTML のコメントを除く。コードの囲み (``` ~~~) の中はそのまま残す。
  // コメントだけの行は詰める。
  // 【変更 0.203】コードの見分け方を本文の表示 (markdown-it) に近づけた (コードレビュー_0200 の 4)。
  //   ・囲みは、開いた記号の種類と数を覚え、同じ種類で同じ数以上の行だけを閉じとみなす
  //     (0.202 までは ``` か ~~~ の行が来るたびに開閉したので、```` の中の ``` で閉じていた)。
  //   ・字下げ 4 文字以上の行 (コード) はそのまま残す。
  //   ・バッククォートで囲んだインラインコードの中のコメントは消さない。
  fenceStep(st: { fence: { ch: string; n: number } | null }, l: string) {
    const m = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(l);
    if (!st.fence) {
      if (!m || (m[1][0] === '`' && m[2].includes('`'))) return false;
      st.fence = { ch: m[1][0], n: m[1].length };
      return true;
    }
    if (m && m[1][0] === st.fence.ch && m[1].length >= st.fence.n && !m[2].trim()) { st.fence = null; return true; }
    return false;
  },
  // Markdown の HTML の注釈 (<!-- -->) の行を除く (コードの塊の中は残す)
  dropComments(lines: string[]) {
    const out: string[] = [];
    const st: { fence: { ch: string; n: number } | null } = { fence: null };
    let inC = false;
    for (const l of lines) {
      if (!inC && (TextThumb.fenceStep(st, l) || st.fence || /^( {4}|\t)/.test(l) || !l.includes('<!--'))) { out.push(l); continue; }
      let r = '', i = 0;
      while (i < l.length) {
        if (inC) { const e = l.indexOf('-->', i); if (e < 0) { i = l.length; break; } inC = false; i = e + 3; continue; }
        if (l[i] === '`') {   // インラインコードはそのまま写す
          let n = 1;
          while (l[i + n] === '`') n++;
          const tick = '`'.repeat(n);
          let j = l.indexOf(tick, i + n);
          while (j >= 0 && l[j + n] === '`') { let k = j; while (l[k] === '`') k++; j = l.indexOf(tick, k); }
          if (j < 0) { r += tick; i += n; continue; }
          r += l.slice(i, j + n); i = j + n; continue;
        }
        if (l.startsWith('<!--', i)) { inC = true; i += 4; continue; }
        r += l[i]; i++;
      }
      if (r.trim()) out.push(r);
    }
    return out;
  },
  /* 【追加 0.5241】ATX 見出しの # と空白の後ろの文字から、前後の空白と終わりの # の並びを除く (/\s*(.*?)\s*#*\s*$/ と同じ結果) */
  headingText(rest: string) {
    const s = rest.trim();
    let e = s.length;
    while (e > 0 && s.charCodeAt(e - 1) === 35) e--;   // #
    return e === s.length ? s : s.slice(0, e).trimEnd();
  },
  // Markdown の行を、描くための { t: 文字, size, bold, color, font, indent } に直す
  LINE: 4000,   // Markdown の 1 行で飾りを外す字の数
  mdLines(text: string) {
    const out: MdLine[] = [];
    const fst: { fence: { ch: string; n: number } | null } = { fence: null };   // 0.203: dropComments と同じ囲みの見分け方
    // 【修正 0.14011】飾りを外すのは行の先頭の LINE 字だけ (縮小画像に入るのはそれより少ない)。後ろはそのまま。0.14001 までは
    //   行を丸ごと正規表現に当てていて、閉じない括弧や長い空白の並ぶ行では時間が行の長さの 2 乗になった
    const strip = (s: string) => s.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')   // Markdown の飾りを外した文字
      .replace(/(\*\*|__|~~|`)/g, '').replace(/(^|[^*])\*(?=\S)([^*]*\S)\*/g, '$1$2').replace(/<br\s*\/?>/gi, ' ');
    const plain = (s: string) => strip(s.slice(0, TextThumb.LINE)) + s.slice(TextThumb.LINE);
    let lines = TextThumb.dropComments(text.split(/\r\n|\n|\r/));
    // 先頭の --- で囲んだ設定 (YAML) は描かない
    if (/^---\s*$/.test(lines[0] || '')) {
      const k = lines.findIndex((l, i) => i > 0 && i < 80 && /^(---|\.\.\.)\s*$/.test(l));
      if (k > 0) lines = lines.slice(k + 1);
    }
    for (let i = 0; i < lines.length && out.length < 120; i++) {
      const l = lines[i];
      if (TextThumb.fenceStep(fst, l)) continue;
      if (fst.fence) { out.push({ t: l, font: TextThumb.MONO, color: '#555', size: 9 }); continue; }
      let m;
      // 【変更 0.5241】見出しの終わりの空白・# は正規表現でなく手で除く。0.5221 までの /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/ は、
      //   途中に長い空白の並びがある見出し (「# a」+ 空白 2,000 字 + 「b」) で 1 秒、1 万字では数分かかり、一覧の縮小画像を作る間に画面が止まった
      if ((m = /^ {0,3}(#{1,6})\s(.*)$/.exec(l))) {
        const n = m[1].length;
        out.push({ t: plain(TextThumb.headingText(m[2])), bold: true, size: Math.max(11, 20 - n * 2.5), gap: n <= 2 ? 6 : 3, rule: n <= 2 });
        continue;
      }
      if (/^ {0,3}(=+|-+)\s*$/.test(l) && out.length && lines[i - 1] && lines[i - 1].trim()) {
        const p = out[out.length - 1];
        Object.assign(p, { bold: true, size: /=/.test(l) ? 17.5 : 15, gap: 6, rule: true });
        continue;
      }
      if (MdRender.HR.test(l)) { out.push({ t: '', rule: true }); continue; }
      if (/^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)+\|?\s*$/.test(l)) continue;
      if ((m = l.match(/^(\s*)>\s?(.*)$/))) { out.push({ t: plain(m[2]), color: '#666', indent: 10 }); continue; }
      if ((m = l.match(/^(\s*)([-+*]|\d+[.)])\s+(\[[ xX]\]\s+)?(.*)$/))) {
        const box = m[3] ? (/x/i.test(m[3]) ? '☑ ' : '☐ ') : '';
        out.push({ t: (/\d/.test(m[2]) ? m[2] + ' ' : '・') + box + plain(m[4]), indent: 6 + Math.min(4, Math.floor(m[1].length / 2)) * 10 });
        continue;
      }
      if (/^\s*\|/.test(l)) { out.push({ t: plain(l.slice(0, TextThumb.LINE)).replace(/^\s*\|\s*|\s*\|\s*$/g, '').split(/\s*\|\s*/).join('　'), font: TextThumb.SANS }); continue; }
      out.push({ t: plain(l.trim()) });
    }
    return out;
  },
  // 色を分けた行を縮小画像に描く (長い行は切る)
  drawLines(ctx: CanvasRenderingContext2D, lines: MdLine[], UW: number, UH: number) {
    const M = 18, maxW = UW - M * 2;
    let y = M;
    ctx.textBaseline = 'top';
    const widths = new Map();
    for (const ln of lines) {
      if (y >= UH - M) break;
      const size = ln.size || 10;
      const font = (ln.bold ? 'bold ' : '') + size + 'px ' + (ln.font || TextThumb.SANS);
      ctx.font = font;
      ctx.fillStyle = ln.color || '#222';
      const lh = Math.round(size * 1.45);
      const x0 = M + (ln.indent || 0);
      if (ln.gap && y > M) y += ln.gap;
      const t = String(ln.t || '').replaceAll('\t', '    ');
      if (!t) {
        if (ln.rule) { ctx.fillStyle = '#c8ccd2'; ctx.fillRect(M, y + 4, maxW, 1); y += 10; } else y += lh * 0.6;
        continue;
      }
      // 右端で折り返す (1 文字ずつの幅は書体ごとに覚えておく)
      let row = '', w = 0;
      const room = maxW - (ln.indent || 0);
      const cw = (c: string) => { const key = font + c; let v = widths.get(key); if (v === undefined) { v = ctx.measureText(c).width; widths.set(key, v); } return v; };   // 字の幅 (覚えておく)
      for (const c of t) {
        const d = cw(c);
        if (w + d > room && row) {
          ctx.fillText(row, x0, y);
          y += lh;
          if (y >= UH - M) break;
          row = ''; w = 0;
        }
        row += c; w += d;
      }
      if (y >= UH - M) break;
      ctx.fillText(row, x0, y);
      y += lh;
      if (ln.rule) { ctx.fillStyle = '#c8ccd2'; ctx.fillRect(M, y, maxW, 1); y += 4; }
    }
  },
  // CSV・TSV を表の形で縮小画像に描く
  drawTable(ctx: CanvasRenderingContext2D, text: string, cut: boolean, delim: string, UW: number, UH: number) {
    const M = 10, RH = 15, FS = 9;
    let { rows } = OfficeCore.parseDelimited(text, delim, 4000);
    if (cut && rows.length > 1) rows = rows.slice(0, -1);     // 途中で切った最後の行は描かない
    const nRows = Math.min(rows.length, Math.floor((UH - M * 2) / RH));
    rows = rows.slice(0, nRows);
    const nCols = rows.reduce((a, r) => Math.max(a, r.length), 0);
    ctx.textBaseline = 'middle';
    ctx.font = FS + 'px ' + TextThumb.SANS;
    const widths: number[] = [];
    let total = 0;
    for (let c = 0; c < nCols && total < UW - M * 2; c++) {
      let w = 24;
      for (const r of rows) if (r[c]) w = Math.max(w, Math.min(110, ctx.measureText(String(r[c]).slice(0, 40)).width + 8));
      widths.push(w);
      total += w;
    }
    const right = Math.min(UW - M, M + total);
    const bottom = M + rows.length * RH;
    ctx.fillStyle = '#eaf0f7';
    ctx.fillRect(M, M, right - M, RH);
    for (let r = 0; r < rows.length; r++) {
      let x = M;
      const y = M + r * RH;
      ctx.font = (r === 0 ? 'bold ' : '') + FS + 'px ' + TextThumb.SANS;
      for (let c = 0; c < widths.length && x < right; c++) {
        const v = String(rows[r][c] == null ? '' : rows[r][c]);
        const w = Math.min(widths[c], right - x);
        if (v) {
          ctx.save();
          ctx.beginPath();
          ctx.rect(x, y, w, RH);
          ctx.clip();
          ctx.fillStyle = '#222';
          const num = /^[-+]?[\d,]*\.?\d+(?:[eE][-+]?\d+)?%?$/.test(v.trim()) && r > 0;
          ctx.textAlign = num ? 'right' : 'left';
          ctx.fillText(v, num ? x + w - 4 : x + 4, y + RH / 2 + 0.5);
          ctx.restore();
        }
        x += widths[c];
      }
    }
    ctx.textAlign = 'left';
    ctx.strokeStyle = '#c8ccd2';
    ctx.lineWidth = 0.6;
    ctx.beginPath();
    for (let r = 0; r <= rows.length; r++) { ctx.moveTo(M, M + r * RH); ctx.lineTo(right, M + r * RH); }
    let x = M;
    ctx.moveTo(x, M); ctx.lineTo(x, bottom);
    for (const w of widths) { x = Math.min(right, x + w); ctx.moveTo(x, M); ctx.lineTo(x, bottom); }
    ctx.stroke();
  }
};
// =================================================================================================
// 【追加 0.181】Excel・Word・PowerPoint の縮小画像 (ギャラリー)
//
// 表示用ライブラリ @silurus/ooxml の「画面に出さずに描く部品」で 1 ページ目を画像にする。
//   Word: DocxDocument.renderPageToBitmap(0)
//   PowerPoint: PptxPresentation.renderSlideToBitmap(0)
//   Excel: XlsxWorkbook.renderViewportToBitmap (最初の表示シートの左上)
// 呼ばれるのはサムネイルの列 (processThumbQueue) からで、1 件ずつ順番に作る。
// 作った画像は File ごとに覚えておき、列数の変更で作り直さずに済むようにする。
// =================================================================================================
export const OfficeThumb = {   // 【変更 0.3761】試験から inFrame を呼ぶので出す
  MAX_BYTES: OFFICE_THUMB_FILE_BYTES,
  TIMEOUT_MS: 30000,
  XLSX_W: 640,               // Excel はこの大きさ (CSS px) で左上を描いてから縮める
  TALL_SLACK: 64,            // 【追加 0.3981】横書きの 1 ページ目を A4 の比で切る高さを、これだけ超えて描いたら描くのを止める (CSS px)
  XLSX_H: 480,
  // 【変更 0.212】控えは新しい順に CACHE_MAX 件まで (コードレビュー_0209 の M6)。0.211 までは WeakMap で、
  // 鍵の File をデータセットが持ち続けるので、Office 文書の数だけ canvas が残っていた。
  cache: new Map<Blob, { px: number; canvas: HTMLCanvasElement }>(),          // File → { px, canvas } (古いものから捨てる)
  CACHE_MAX: 200,
  libMissing: false,         // ライブラリのフォルダが無かった (以後は試さない)
  /* 【追加 0.5321】内蔵の読み取りで丸ごと読むと一覧が止まる大きさの OpenDocument か (ZIP は content.xml を展開した大きさ、1 つの XML の形はファイルの大きさ) */
  bigOdf(file: File, sn: { zip?: boolean; odf?: string; odfContent?: number } | null) {
    if (sn?.odf) return (sn.odfContent || 0) > OFFICE_THUMB_XML_BYTES;
    return !sn?.zip && /\.fod[tsgp]$/i.test(file.name) && file.size > OFFICE_THUMB_XML_BYTES;
  },
  /*
   * 【追加 0.5641】本文 (word/document.xml を展開した大きさ) が DOCX_THUMB_LIB_MAIN_BYTES (128 KB) を超える docx は、表示用ライブラリを使わず
   * 内蔵の読み取りで作る (速さのレビュー 2/2 の R1)。ライブラリは 1 ページ目だけを描くときも文書を丸ごと組み版し、その間 画面が止まる
   * (止まっている間は 30 秒の打ち切りの時計も進まない)。本文 1 KB あたり約 5 ms で、見出しと段落・表の docx を測ると 230 KB で 1.3 秒、
   * 860 KB で 4.3 秒、2.2 MB で 11 秒 (開くと簡易表示になる 1 MB 超の文書も、0.5631 までは縮小画像だけライブラリに渡していた)。
   * 内蔵の読み取りの 1 ページ目は 150 px ほどの縮小画像ではほとんど見分けが付かない。開いたときの表示は今までどおり (1 MB までライブラリ)
   */
  libTooBig(sn: { kind?: string | null; mainSize?: number; paraLoad?: number } | null) {
    return !!sn && sn.kind === 'docx' && ((sn.mainSize || 0) > DOCX_THUMB_LIB_MAIN_BYTES || (sn.paraLoad || 0) > DOCX_LIB_PARA_LOAD);   // 【変更 0.12081】長い段落も
  },
  /* 【追加 0.5641】本文が OFFICE_THUMB_XML_BYTES (8 MB) を超える docx は、内蔵の読み取りでも本文を丸ごと DOMParser に渡すので作らない (bigOdf と同じ) */
  bigDocx(sn: { kind?: string | null; mainSize?: number } | null) {
    return !!sn && sn.kind === 'docx' && (sn.mainSize || 0) > OFFICE_THUMB_XML_BYTES;
  },
  lingering: 0,              // 【追加 0.244】時間切れにしたが、裏でまだ終わっていない処理の数 (R2)
  icon(file: File | null) {   // 拡張子から絵文字 (表・スライド・文書) を選ぶ
    const e = (file?.name ? (file.name.split('.').pop() || '') : '').toLowerCase();
    return /^x|^f?od?s$|^ots$|^f?odc$|^otc$/.test(e) ? '📗' : (/^p|^f?od[pg]$|^ot[pg]$/.test(e) ? '📙' : '📘');   // 【変更 0.824】odp・odg も橙   // 【変更 0.614】ods・ots・fods も緑
  },
  // 【追加 0.4781】縮小画像の側で打ち切った知らせ (時間切れ・前の文書が残っている)。ライブラリが断ったのとは分ける
  ownError(msg: string) { const x = new Error(msg); (x as Error & { thumbOwn?: boolean }).thumbOwn = true; return x; },
  isOwnError(e: unknown) { return !!(e && typeof e === 'object' && (e as { thumbOwn?: boolean }).thumbOwn); },
  // 【追加 0.4781】表示用ライブラリで作れなかったとき、内蔵の読み取りで作り直すか。PowerPoint (内蔵の読み取りが無い)・時間切れ・
  //   大きさの上限 (大きな表を丸ごと読むので一覧が止まる) は作り直さない。ライブラリが無いときは作り直す (今までどおり)
  builtinAfter(kind: string, e: unknown) {
    if (kind === 'pptx') return false;
    if (/見つかりません/.test(String(errMessage(e)))) return true;
    return !OfficeThumb.isOwnError(e) && !OoxmlLib.isLimit(e);
  },
  // 文書を開いて 1 ページ目を ImageBitmap にする。返す前に文書は必ず閉じる。
  async bitmap(kind: string, buf: ArrayBuffer, px: number, stale: () => boolean, legacy: string | null = null, share: File | null = null) {
    // 【追加 0.244】前の文書が時間切れのまま裏で動いているあいだは作らない (コードレビュー_0241 の R2、案 A)。
    // 同時に残る文書を、時間切れの 1 件と今の 1 件までに抑える。呼び出し元はアイコンにして理由を説明に出す
    if (OfficeThumb.lingering > 0) throw OfficeThumb.ownError('前の文書の縮小画像を作り終えていないため、アイコンで表示しています。');
    const prepare = async () => {
      const m = await OoxmlLib.module(kind);
      const opts = Object.assign(await OoxmlLib.baseOptions(), legacy ? await OoxmlLib.legacy(legacy) : {});   // 【変更 0.1106】数式・新しいグラフなどの部品と地域の書式を、表示と同じに渡す   // 【追加 0.485】legacy: 古い形式の読み
      return { m, opts };
    };
    // 分け合う .doc は、部品を広げる前に知らせておく (開いてすぐに押されても受け取れるように)
    let slot: DocSlot | null = null;
    const ready = prepare();
    if (share) {
      slot = DocShare.offer(share, ready.then(({ m, opts }) => (stale() && !slot?.claimed ? null : m.DocxDocument.load(buf, opts))));
      slot.load.catch((e) => ignored('失敗は下の await と表示の側で扱う', e));
    }
    const { m, opts } = await ready;
    if (stale() && !slot?.claimed) { if (slot) DocShare.end(slot); return null; }
    let doc: any = null, timer: ReturnType<typeof setTimeout> | number = 0, timedOut = false;   // doc: @silurus/ooxml の文書
    const work = (async () => {   // 文書を読んで描く仕事
      if (kind === 'docx') {
        doc = await (slot ? slot.load : m.DocxDocument.load(buf, opts));
        if (!doc) return null;
        if (stale() || timedOut) return null;
        const sz = doc.pageSize(0);
        const portrait = !(sz && sz.widthPt > sz.heightPt);
        const w = portrait && sz && sz.heightPt > 0 ? Math.round(px * sz.widthPt / sz.heightPt) : px;
        return await doc.renderPageToBitmap(0, { width: Math.max(16, w), dpr: 1 });
      }
      if (kind === 'pptx') {
        doc = await m.PptxPresentation.load(buf, opts);
        if (stale() || timedOut) return null;
        const sw = doc.slideWidth || 16, sh = doc.slideHeight || 9;
        const w = sh > sw ? Math.round(px * sw / sh) : px;
        return await doc.renderSlideToBitmap(0, { width: Math.max(16, w), dpr: 1 });
      }
      doc = await m.XlsxWorkbook.load(buf, opts);
      if (stale() || timedOut) return null;
      let si = 0;
      for (let i = 0; i < doc.sheetCount; i++) { if (!doc.isHidden(i)) { si = i; break; } }
      return await doc.renderViewportToBitmap(si, { row: 0, col: 0, rows: 30, cols: 12 },
        { width: OfficeThumb.XLSX_W, height: OfficeThumb.XLSX_H, dpr: 1 });
    })();
    try {
      return await Promise.race([work, new Promise((_, reject) => {
        timer = setTimeout(() => { timedOut = true; reject(OfficeThumb.ownError('縮小画像の作成が 30 秒以内に終わりませんでした。')); }, OfficeThumb.TIMEOUT_MS);
      })]);
    } finally {
      clearTimeout(timer);
      // 打ち切ったときも、描き終わるのを待ってから閉じる (描画中に壊さない)
      const close = () => { const mine = !slot || DocShare.end(slot); if (doc) { if (mine) { try { doc.destroy(); } catch {} } doc = null; } };   // 表示が受け取った文書は壊さない
      if (timedOut) {
        OfficeThumb.lingering++;   // 【追加 0.244】終わるまで数えておく (R2)
        work.then(b => { if (b && b.close) b.close(); close(); }, close)
          .finally(() => { OfficeThumb.lingering = Math.max(0, OfficeThumb.lingering - 1); });
      } else close();
    }
  },
  // 【追加 0.182】内蔵の読み取り (OfficeCore) で画面の外に描き、画像 (キャンバス) にする。
  // Word は 1 ページ目、Excel は最初の (選ばれていた) シートの左上。
  /*
   * 【追加 0.4341】RTF の縮小画像に読む分。RTF_THUMB_BYTES より大きな RTF は、頭の RTF_THUMB_BYTES (最後の改行か } まで) だけを読む
   * (書体・色・書式の表は頭にあり、1 ページ目に要るのも頭だけ)。0.4321 までは全部を読み、法令の RTF 22 MB で縮小画像 1 枚に読みだけ 0.5 秒
   * かかった (2 ページ目に入ったら描くのはやめていた)。頭に図 (\pict・\object) があるときは、図の途中で切らないよう今までどおり全部読む
   */
  rtfHead(buf: ArrayBuffer): ArrayBuffer {
    if (buf.byteLength <= RTF_THUMB_BYTES) return buf;
    const head = new Uint8Array(buf, 0, RTF_THUMB_BYTES);
    const t = new TextDecoder('latin1').decode(head);
    if (!/^\{\\rtf/.test(t) || /\\(?:pict|object|shppict)/.test(t)) return buf;
    const cut = Math.max(t.lastIndexOf('\n'), t.lastIndexOf('}'));
    return cut > 0 ? buf.slice(0, cut + 1) : buf;
  },
  // 内蔵の Office の読み取りで画面の外に描き、その 1 ページ目 (シートは左上) を縮小画像にする
  async builtin(file: File, buf: ArrayBuffer, px: number, stale: () => boolean) {
    const host = document.createElement('div');
    host.className = 'oc-thumb-host';
    host.setAttribute('aria-hidden', 'true');
    // 画面の外に置く (描画とレイアウトは普段どおり行われる)
    host.style.cssText = 'position:fixed;left:-30000px;top:0;width:' + OfficeThumb.XLSX_W + 'px;height:' +
      OfficeThumb.XLSX_H + 'px;overflow:hidden;background:#fff;color:#000;pointer-events:none;';
    document.body.appendChild(host);
    let doc: any = null, view: any = null;   // doc: OfficeCore.open の結果 (kind でシートか Word かを分ける)
    try {
      doc = await OfficeCore.open(file, OfficeThumb.rtfHead(buf));   // 【変更 0.4341】大きな RTF は頭だけ
      if (stale()) return null;
      let target: HTMLElement | null, w: number, h: number;
      if (doc.kind === 'sheet') {
        host.classList.add('oc-sheet');
        let si = doc.active || 0;
        if (!doc.sheets[si] || doc.sheets[si].state !== 'visible') si = Math.max(0, doc.sheets.findIndex((x: { state: string }) => x.state === 'visible'));
        view = await doc.sheet(si, host);
        if (!view || stale()) return null;
        host.appendChild(view.root);
        if (view.view) view.view.thumbPx = OfficeThumb.XLSX_H * 2;   // 【追加 0.5511】枠の外の行を作らない (SheetView._thumbEnd)
        await view.start();
        target = host; w = OfficeThumb.XLSX_W; h = OfficeThumb.XLSX_H;
      } else {
        host.classList.add('oc-word');
        // 【追加 0.460】一太郎のシートのある文書で、開いたときのシートが空 (字・表・画像・図形・枠が無い) なら、空でない最初のシート
        // (開いたときのシートの次から順に、最後まで行ったら頭から) で縮小画像を作る。0.459 までは 文書O1.jtd の縮小画像が
        // 空のシート「空き」で白紙になっていた。文書の表示で開くシートは変えない
        if (doc.format === 'jtd' && doc.sheets && doc.sheets.length > 1) {
          const empty = () => { const s = doc.stats || {}; return !(s.chars || s.tables || s.images || s.vectors || s.boxes); };   // 中身が何も無い文書か
          if (empty()) {
            const n = doc.sheets.length, from = doc.current;
            for (let k = 1; k < n; k++) { doc.current = (from + k) % n; if (!empty()) break; }
            if (empty()) doc.current = from;
          }
        }
        host.style.height = 'auto';
        host.style.width = '2400px';   // 用紙が縮まないよう、十分な幅を与える
        host.style.overflow = 'visible';
        const box = document.createElement('div');
        box.className = 'ofd-doc';
        host.appendChild(box);
        // 2 ページ目を描き始めたら止める (1 ページ目だけ要る)
        // 【追加 0.3981】横書きの 1 ページ目が用紙の比 (A4 縦) で切る高さを超えたら、そこで止める (59 回目のレビュー、速さ)。DOC・RTF・ODT の
        //   内蔵の描き方は高さでは改ページしないので、改ページの無い長い文書 (法令の RTF 9 MB で高さ 43 万 px) は全文を描いて配置してから
        //   1 ページ分だけ写していた (縮小画像 1 枚に 0.75 秒)。高さは 20 段落ごとに測る (毎回測ると配置をやり直すので)
        let calls = 0;
        const tall = () => {   // 1 ページ目がもう十分な高さになったか (20 回に 1 度だけ測る)
          if (++calls % 20) return false;
          const pg = box.querySelector<HTMLElement>('.ofd-page');
          if (!pg || pg.classList.contains('ofd-vert')) return false;
          return pg.offsetHeight > pg.offsetWidth * 297 / 210 + OfficeThumb.TALL_SLACK;
        };
        const enough = () => stale() || box.querySelectorAll('.ofd-page').length > 1 || tall();   // もう読むのをやめてよいか
        try { await doc.render(box, { stale: enough }); } catch (e) { if (!box.querySelector('.ofd-page')) throw e; }
        if (stale()) return null;
        target = box.querySelector<HTMLElement>('.ofd-page');
        if (!target) throw new Error('ページを描けませんでした。');
        w = target.offsetWidth; h = target.offsetHeight;
        // 内蔵の描き方は改ページしきれず 1 枚が縦に長くなることがあるので、用紙の比 (A4 縦) で切る
        h = Math.min(h, Math.round(w * 297 / 210));
        // 【追加 0.416】一太郎の罫線 (.jtd-rules の線) は、縮めた画像で 1 画素になる太さ以上にする。罫線は 1 px 足らずの細い線
        // (0.93 px など) なので、縮小画像の大きさ (用紙の約 3 分の 1) に縮めると薄い灰色になり、罫線が無いように見えていた
        const k = Math.min(1, px / Math.max(w, h));
        if (k < 1) {
          for (const ln of target.querySelectorAll('.jtd-rules [stroke-width]')) {
            if (parseFloat(ln.getAttribute('stroke-width') || '0') < 1 / k) ln.setAttribute('stroke-width', (1 / k).toFixed(2));
          }
        }
      }
      if (!w || !h) throw new Error('大きさが 0 です。');
      return await OfficeThumb.snapshot(target, w, h, px);
    } finally {
      if (view) { try { view.destroy(); } catch {} }
      if (doc) { try { doc.destroy(); } catch {} }
      host.remove();
    }
  },
  // 要素を見た目どおりに複製して (見た目の指定を要素ごとに書き写す)、SVG の foreignObject
  // 経由でキャンバスに描く。w × h はもとの大きさ (CSS px)、px は作る画像の長辺。
  SNAP_PROPS: ['display', 'position', 'left', 'top', 'right', 'bottom', 'width', 'height', 'box-sizing',
    'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
    'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
    'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width',
    'border-top-style', 'border-right-style', 'border-bottom-style', 'border-left-style',
    'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color',
    'border-collapse', 'border-spacing', 'table-layout', 'background-color', 'color',
    'font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'letter-spacing',
    'text-align', 'text-indent', 'vertical-align', 'white-space', 'word-break', 'overflow-wrap',
    'text-decoration-line', 'text-decoration-style', 'overflow', 'transform', 'transform-origin',
    'writing-mode', 'opacity', 'z-index', 'float', 'clear', 'flex-direction', 'flex-wrap',
    'justify-content', 'align-items', 'gap', 'list-style-type', 'object-fit',
    'fill', 'stroke',   // 【追加 0.400】SVG の線の色 (一太郎の罫線は .jtd-rules の stroke を受け継ぐので、class を外すと線が見えなくなっていた)
    'isolation'],   // 【追加 0.423】用紙 (.ofd-page) の isolation。無いと RTF の「文字の背面」の図形 (z-index: -1) が用紙の白の下に潜って消えていた
  /* 【追加 0.3761】src[i] (src[0] = el) か、その子孫のどれかが el の左上から w × h の枠にかかるか (1 = かかる)。
   *  枠の上・左に出たものは残す (位置を負にした図形など)。大きさの無い要素は、左上が枠の中なら残す。枠は下と右に 32 px 広げて見る */
  inFrame(el: Element, src: Element[], w: number, h: number): Uint8Array {
    const keep = new Uint8Array(src.length);
    const base = el.getBoundingClientRect();
    // 字の上の出っ張り (行の高さより大きな字) が枠の中に描かれる分の余り 32 px
    const maxY = base.top + h + 32, maxX = base.left + w + 32;
    const index = new Map<Element, number>();
    for (let i = 0; i < src.length; i++) index.set(src[i], i);
    keep[0] = 1;
    for (let i = src.length - 1; i > 0; i--) {
      if (!keep[i]) { const r = src[i].getBoundingClientRect(); if (r.top < maxY && r.left < maxX) keep[i] = 1; }
      if (keep[i]) { const p = src[i].parentElement; const k = p ? index.get(p) : undefined; if (k !== undefined) keep[k] = 1; }
    }
    return keep;
  },
  // 要素を写し取り (見た目の指定も写す)、SVG の foreignObject を通して canvas に描く
  async snapshot(el: HTMLElement, w: number, h: number, px: number) {
    const clone = el.cloneNode(true) as HTMLElement;
    const src: Element[] = [el, ...el.querySelectorAll('*')];
    const dst: Element[] = [clone, ...clone.querySelectorAll('*')];
    const imgs: [HTMLImageElement, Element][] = [];
    // 【追加 0.3761】切り取る枠 (幅 w・高さ h) より下か右にしかない要素は写さない (見た目の指定を読まない)。
    // 内蔵の描き方は改ページしきれず 1 枚が縦に長くなることがあり (22 MB の RTF で全文が 1 枚)、0.3541 までは枠の外の数万の要素も
    // 1 つずつ getComputedStyle で 70 の値を読んでいた (縮小画像 1 枚に 1.5 秒)。要素の外枠か、その子孫のどれかが枠にかかれば残す。
    // 消すのは枠の下か右にある要素だけなので、残る要素の位置は動かない (残る要素は位置・大きさを値で持つ)
    const keep = OfficeThumb.inFrame(el, src, w, h);
    const srcIndex = new Map<Element, number>();
    for (let i = 0; i < src.length; i++) if (src[i].tagName === 'TBODY' || src[i].tagName === 'TABLE' || src[i].tagName === 'THEAD' || src[i].tagName === 'TFOOT') srcIndex.set(src[i], i);
    for (let i = 0; i < src.length && i < dst.length; i++) {
      const o = src[i], c = dst[i];
      if (!keep[i]) {
        // 【修正 0.5511】枠の外の表の行は、中身を消して高さだけの行にする (残っている親の表の中のとき)。0.5501 までは行ごと消したので、
        //   表の高さ (写した値) と結合したセル (rowspan) の高さを残った行で分け合い、枠より長い Excel のシート・Word の表の縮小画像で
        //   行が 2〜20 倍の高さに引き伸ばされていた
        const pi = o.tagName === 'TR' && o.parentElement ? srcIndex.get(o.parentElement) : undefined;
        if (pi !== undefined && keep[pi]) {
          c.replaceChildren();
          c.removeAttribute('class');
          c.setAttribute('style', 'height:' + o.getBoundingClientRect().height + 'px');
          continue;
        }
        c.remove(); continue;
      }
      if (o.tagName === 'STYLE' || o.tagName === 'SCRIPT') { c.remove(); continue; }
      const cs = getComputedStyle(o);
      let t = '';
      for (const p of OfficeThumb.SNAP_PROPS) t += p + ':' + cs.getPropertyValue(p) + ';';
      c.removeAttribute('class');
      c.setAttribute('style', t);
      if (o.tagName === 'IMG') imgs.push([o as HTMLImageElement, c]);
    }
    // 画像は data: URL にする (SVG の中からは blob: を読めないため)
    for (const [o, c] of imgs) {
      try {
        if (!o.complete) await new Promise(r => { o.onload = o.onerror = r; setTimeout(r, 3000); });
        const cv = document.createElement('canvas');
        cv.width = Math.max(1, Math.min(o.naturalWidth || 1, 800));
        cv.height = Math.max(1, Math.round(cv.width * (o.naturalHeight || 1) / (o.naturalWidth || 1)));
        must(cv.getContext('2d'), '描画の canvas').drawImage(o, 0, 0, cv.width, cv.height);
        c.setAttribute('src', cv.toDataURL('image/png'));
      } catch { c.removeAttribute('src'); }
    }
    clone.style.position = 'absolute';
    clone.style.left = '0px';
    clone.style.top = '0px';
    clone.style.margin = '0px';
    // 【変更 0.420】XML に入れられない文字 (NUL などの制御文字) は外す。1 つでもあると SVG 全体が読めず、アイコンになっていた
    const xml = new XMLSerializer().serializeToString(clone).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '');
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '">' +
      '<foreignObject x="0" y="0" width="100%" height="100%">' +
      '<div xmlns="http://www.w3.org/1999/xhtml" style="position:relative;width:' + w + 'px;height:' + h +
      'px;overflow:hidden;background:#fff;">' + xml + '</div></foreignObject></svg>';
    using tmp = blobUrl(new Blob([svg], { type: 'image/svg+xml' }));   // 【変更 0.1249】抜けるときに手放す (0.1248 までは finally)
    {
      const img: any = await new Promise((resolve, reject) => {
        const im = new Image();
        im.onload = () => resolve(im);
        im.onerror = () => reject(new Error('縮小画像を作れませんでした (SVG)。'));
        im.src = tmp.url;
      });
      const k = Math.min(1, px / Math.max(w, h));
      const out = document.createElement('canvas');
      out.width = Math.max(1, Math.round(w * k));
      out.height = Math.max(1, Math.round(h * k));
      const ctx = must(out.getContext('2d'), '描画の canvas');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, out.width, out.height);
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, out.width, out.height);
      return out;
    }
  },
  // 覚えておいた画像 (または作った画像) を、タイルのキャンバスへ px の正方形に収めて描く
  paint(canvas: ThumbCanvas, src: HTMLCanvasElement | ImageBitmap, px: number) {
    const sw = src.width, sh = src.height;
    if (!sw || !sh) return false;
    const k = Math.min(px / sw, px / sh, 1);
    canvas.width = Math.max(1, Math.round(sw * k));
    canvas.height = Math.max(1, Math.round(sh * k));
    const ctx = must(canvas.getContext('2d'), '描画の canvas');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, 0, 0, canvas.width, canvas.height);
    canvas.__renderedPx = px;
    return true;
  }
};
// Office 系の縮小画像を作る (覚えた画像があればそれを、無ければ表示用ライブラリか内蔵の読み取りで描く)
async function renderOfficeThumbnail(fileData: FileRec, canvas: ThumbCanvas, px: number, stale: () => boolean) {
  const size = px || 150;
  const file = fileOf(fileData);
  const toIcon = (title?: string) => thumbIcon(canvas, { text: OfficeThumb.icon(file), title });   // 絵の代わりに形式の札を出す
  const hit = OfficeThumb.cache.get(file);
  if (hit) { OfficeThumb.cache.delete(file); OfficeThumb.cache.set(file, hit); }   // 使った分を新しい側へ
  if (hit && hit.px >= size * 0.8) {
    OfficeThumb.paint(canvas, hit.canvas, size);
    return;
  }
  if (file.size > OfficeThumb.MAX_BYTES) { toIcon(); return; }   // 【変更 0.1511】OfficeCore は import しているので居るかどうかは確かめない
  let bmp: any = null;   // ImageBitmap か canvas
  try {
    const buf = await file.arrayBuffer();
    if (stale()) return;
    const sn: any = await OfficeCore.sniff(buf);
    // 【追加 0.5321】本文の XML が大きな OpenDocument (ZIP の content.xml・1 つの XML の .fods など) は、縮小画像を作らずアイコンにする。
    //   内蔵の読み取りは本文を丸ごと DOMParser に渡すので、30 万セル (content.xml 45 MB) の ods でフォルダを開いた直後に一覧が 5 秒止まった
    //   (開いたときにもう一度読む)。大きな xlsx を表示用ライブラリが断ったとき (0.904) と同じ扱い
    if (OfficeThumb.bigOdf(file, sn) || OfficeThumb.bigDocx(sn)) { toIcon('大きなファイルのため、縮小画像を省略しました。クリックして表示を試せます。'); return; }
    const isNew = sn && ['docx', 'xlsx', 'pptx'].includes(sn.kind);
    // 【追加 0.485】古い形式 (doc・xls・ppt) は旧形式の読みで試し、断られたら内蔵の読み取りに戻る (ppt は断られたらアイコン)
    const legacy = sn && !sn.zip && !OfficeThumb.libMissing ? OoxmlLib.legacyKind(file.name, buf) : null;
    if (legacy) {
      try {
        // .doc は、開いた表示と読み込みを分け合えるようにする。区切らないハイフンを置き換えて渡す文書は、表示と中身が違うので分け合わない
        const share = legacy === 'doc' && withDocHyphen(buf) === buf ? file : null;
        bmp = await OfficeThumb.bitmap(({ doc: 'docx', xls: 'xlsx', ppt: 'pptx' } as Record<string, string>)[legacy], buf.slice(0), size, stale, legacy, share);
      } catch (e) {
        if (/見つかりません/.test(String(errMessage(e)))) OfficeThumb.libMissing = true;
        console.warn('Office の縮小画像 (旧形式の読み):', file.name, e);
        bmp = null;
        if (legacy === 'ppt') { toIcon(); return; }
      }
      if (!bmp && stale()) return;   // 【修正 0.506】古くなって作らなかった分を、内蔵の読み取りでもう一度作らない
    }
    // 【追加 0.182】古い形式 (xls・doc) と、ライブラリが無いときの xlsx・docx は内蔵の読み取りで
    if (!bmp && (!isNew || OfficeThumb.libMissing)) {
      if (sn && sn.kind === 'pptx') { toIcon(); return; }
      bmp = await OfficeThumb.builtin(file, buf, size, stale);
    } else if (!bmp && OfficeThumb.libTooBig(sn)) {
      bmp = await OfficeThumb.builtin(file, buf, size, stale);
    } else if (!bmp) {
      try {
        const over = OoxmlLib.limitBefore(sn);   // 【追加 0.5181】上限を超えると分かっている xlsx はライブラリに渡さない (断られたときと同じく省く)
        if (over) throw over;
        bmp = await OfficeThumb.bitmap(sn.kind, buf.slice(0), size, stale);
      } catch (e) {
        const missing = /見つかりません/.test(String(errMessage(e)));
        // 【変更 0.4781】Word・Excel はライブラリが断ったら (英語の RangeError など)、開いたときと同じく内蔵の読み取りで作る。
        //   0.4761 までは「縮小画像を作れませんでした」のアイコンだった (開くと簡易表示で出る文書でも)。時間切れ・大きさの上限は今までどおりアイコン
        if (!OfficeThumb.builtinAfter(sn.kind, e)) throw e;
        if (missing) OfficeThumb.libMissing = true;
        else console.warn('Office の縮小画像 (表示用ライブラリで作れず、内蔵の読み取りで作ります):', file.name, e);
        if (stale()) return;
        bmp = await OfficeThumb.builtin(file, buf, size, stale);
      }
    }
    if (!bmp || stale()) return;
    // 覚えておく分 (タイルより大きくは持たない)
    const keep = document.createElement('canvas');
    OfficeThumb.paint(keep, bmp, size);
    OfficeThumb.cache.delete(file);
    OfficeThumb.cache.set(file, { px: size, canvas: keep });
    while (OfficeThumb.cache.size > OfficeThumb.CACHE_MAX) {
      const oldest = OfficeThumb.cache.keys().next().value;
      if (!oldest) break;
      const o = OfficeThumb.cache.get(oldest);
      OfficeThumb.cache.delete(oldest);
      if (o?.canvas) { o.canvas.width = 0; o.canvas.height = 0; }
    }
    OfficeThumb.paint(canvas, keep, size);
  } catch (err) {
    if (/見つかりません/.test(String(errMessage(err)))) OfficeThumb.libMissing = true;
    else console.warn('Office の縮小画像:', file.name, err);
    // 【変更 0.904】ライブラリの大きさの上限 (セル 25 万個など) は、不具合ではなく「省略」と出す (P5)。内蔵の読み取りでは作らない (大きな表を丸ごと読むので、一覧が止まる)
    if (!stale()) toIcon(OfficeThumb.libMissing ? '' : OoxmlLib.isLimit(err) ? '大きな表のため、縮小画像を省略しました。クリックして表示を試せます。'
      : '縮小画像を作れませんでした。' + failReason(err));   // 【変更 0.848】理由の言い回しは種類で揃える (N5)
  } finally {
    if (bmp && bmp.close) bmp.close();
  }
}
// 【追加 0.1141】EPUB の表紙を縮小画像にする (formats/ebook/epub-read の cover)。表紙が無い・読めないときは本のアイコン
async function renderEpubThumbnail(fileData: FileRec, canvas: ThumbCanvas, px: number, stale: () => boolean) {
  const size = px || 150;
  const toIcon = (title?: string) => thumbIcon(canvas, { svg: 'doc', title });   // 絵の代わりに文書の札を出す
  const file = fileOf(fileData);
  if (file.size > EPUB_FILE_BYTES) { toIcon(); return; }
  let bmp: ImageBitmap | null = null;
  try {
    const book = await openEbook(file, fileData.name);
    if (stale()) return;
    const cover = await book.cover();
    if (stale()) return;
    if (!cover) { toIcon(); return; }
    bmp = await createImageBitmap(cover);
    if (stale()) return;
    OfficeThumb.paint(canvas, bmp, size);
  } catch (e) {
    if (!stale()) toIcon(failReason(e) ? '縮小画像を作れませんでした。' + failReason(e) : '');
  } finally {
    if (bmp) bmp.close();
  }
}
// PDF の 1 ページ目を縮小画像に描く (描くのは PDFium、窓口は pdf.js と同じ形)
async function renderPdfThumbnail(url: string, canvas: ThumbCanvas, px: number, stale: () => boolean) {
  const size = px || 150;
  let pdf: any = null;   // pdf.js と同じ形の窓口のもの
  // 【追加 0.140】読み込みの予約そのものを持っておく。
  // 0.139 までは pdf (解決後の文書) しか片付けていなかったので、
  // getDocument が失敗したときと、解決前にタイルが用済みになって
  // 抜けたときに、予約が持っているワーカーが残ったままだった。
  let loadingTask: any = null;
  let pdfWorker: any = null;
  // 【v0.90】描く部品は必要になった時だけ用意する。【0.186 から】中身は PDFium (src/pdfium/loader.ts) で、
  //   ensurePdfJs はすぐに終わる (pdf.js と同じ形の窓口だけ残している)。
  if (typeof window.ensurePdfJs === 'function') { try { await window.ensurePdfJs(); } catch {} }
  if (typeof pdfjsLib === 'undefined' || !pdfjsLib.getDocument) {
    thumbIcon(canvas, { text: '📄' });
    return;
  }
  try {
    // 【0.105〜0.183】cMapPacked・CMapReaderFactory は同梱の CMap を pdf.js に渡すため、
    //   【0.108〜0.183】isEvalSupported: false は pdf.js 3.11.174 の CVE-2024-4367 を避けるためのものだった。
    //   【0.186 から】描くのは PDFium で、PdfCMapReaderFactory は null、isEvalSupported は使わない
    //   (窓口の getDocument が読むのは url・data・password だけ)。日本語の書体は PDFium の側で同梱の書体を使う。
    // 【追加 0.140】ワーカーは自分で作って渡す (createPdfWorker)。【0.186 から】PDFium は Worker 1 本を共用するので、
    //   createPdfWorker は形だけの値を返し、disposePdfWorker は何もしない。
    const opts: any = {
      url: url,
      cMapPacked: true,
      CMapReaderFactory: window.PdfCMapReaderFactory,
      isEvalSupported: false
    };
    pdfWorker = (typeof window.createPdfWorker === 'function')
      ? window.createPdfWorker() : null;
    if (pdfWorker) opts.worker = pdfWorker;
    loadingTask = pdfjsLib.getDocument(opts);
    pdf = await loadingTask.promise;
    // 【追加 0.109】読み込み中にフォルダを移られていたら描かずに終える
    // (finally の pdf.destroy() は通るので資源は解放される)。
    if (typeof stale === 'function' && stale()) return;
    const page = await pdf.getPage(1);
    const unscaledViewport = page.getViewport({
      scale: 1.0
    });
    const scale = Math.min(size / unscaledViewport.width, size / unscaledViewport.height);
    const viewport = page.getViewport({
      scale: scale
    });
    const context = canvas.getContext('2d');
    canvas.height = viewport.height;
    canvas.width = viewport.width;
    await page.render({
      canvasContext: context,
      viewport: viewport
    }).promise;
    canvas.__renderedPx = size;
  } catch {
    thumbIcon(canvas, { text: '📄' });
  } finally {
    // 【変更 0.140】予約とワーカーを必ず片付ける。
    // loadingTask.destroy() は中で読んだ文書も片付ける (【0.186 から】PDFium の窓口も同じ) ので、pdf 側を別に壊す必要はない。
    // 渡したワーカーの片付け (disposePdfWorker) は、【0.186 から】PDFium では何もしない (Worker は共用)。
    if (loadingTask) {
      try {
        await loadingTask.destroy();
      } catch {}
    } else if (pdf) {
      try {
        await pdf.destroy();
      } catch {}
    }
    if (pdfWorker && typeof window.disposePdfWorker === 'function') {
      window.disposePdfWorker(pdfWorker);
    }
  }
}
// 【追加 0.12161】本文で探し始めたら休み (読みかけの大きな図面は止めて後でやり直す)、終わったら続きを作る
ThumbHold.listen(on => {
  if (on) CadBigThumb.yieldToPreview();
  ThumbProgress.update(true);
  if (!on) void processThumbQueue();   // 別の列・大きな図面の列もここから動く
});
