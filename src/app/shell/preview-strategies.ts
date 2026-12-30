import { errorKind, failReason, failText, goneErrorOf } from '../../common/errors';   // 【追加 0.846】
import { devLog } from '../../common/ignore';   // 【追加 0.1121】
import { html, setHtml } from '../../common/text/html';   // 【追加 0.547】
import { pageEl, showToast } from '../base/prelude';
import { foreignFormatMessage } from '../../common/foreign-formats';   // 【追加 0.2951】
import { InitialFit, NativePdfBar, ViewTheme } from '../base/view-prefs';   // 【変更 0.444】0.443 までは 00-prelude から
import { DczPaper } from '../formats/cad/dcz-paper-view';
import { CadRenderer } from '../formats/cad/cad-renderer';
import { cancelCadParse, parseCadInWorker } from '../formats/cad/cad-worker-pool';   // 【変更 0.1563】0.1562 までは cad-renderer の出し直しから
import { isStep3dSchema, readStepHeadOf } from '../formats/step/step-read';   // 【追加 0.756】
import { AppState, createTrackedObjectURL, revokePreviewUrl } from '../base/app-state';
import { fileOf } from '../base/file-rec';
import { PdfFacts } from '../formats/pdf/pdf-facts';   // 【追加 0.921】
import type { FileRec } from '../base/file-rec';
import { CadBigThumb, releaseGalleryCanvases, thumbObserver } from './thumbnails';   // 【変更 0.4721】CadBigThumb
import { buildGalleryHtmlForFolder, buildRecordTableHtml, recordSortClick } from '../delivery/record-table';
import { PdfDisplay, PdfPane, isPreviewStale } from '../formats/pdf/pdf-view';
import { showPreview } from './show-preview';
import { NativePdf } from '../formats/pdf/pdf-meta';   // 【変更 0.450】0.449 までは 14-pdf-meta-auth から
import { SvgLayers } from '../formats/image/svg-layers';   // 【変更 0.450】0.449 までは 15-file-info から
import { MetaImg } from '../formats/image/metafile-view';   // 【追加 0.12401】
import { Svgz } from '../formats/image/svgz';   // 【変更 0.450】0.449 までは 15-file-info から
import { Jpx } from '../formats/image/jpx';   // 【追加 0.606】
import { JxlJxr } from '../formats/image/jxl-jxr';   // 【追加 0.736】
import { FormatError } from '../../common/errors';   // 【追加 0.736】
import { ImageEntry, browserTiffInfo } from '../formats/image/image-entry';   // 【追加 0.802】
import { HAS_SELF } from '../formats/image/native-img';   // 【追加 0.802】
import { CadSheetSource, LayerPanel, PageBar } from './layer-page-bars';
import { TiffPager } from '../formats/image/tiff-pager';
import { StatusBar } from './status-bar';
import { PrintUi } from './print';
import { OfficeView } from '../formats/office/office-view';
import { OfficeCore } from '../../office-core/index';   // 【追加 0.1136】フラット XML の見分け
import { EMPTY_FILE_TEXT, TextView } from '../formats/text/text-view';   // 【変更 0.8421】EMPTY_FILE_TEXT
import { docuworksHelp, showUnsupported } from './unsupported';   // 【変更 0.445】0.444 まではこのファイルの中にあった。【変更 0.2662】docuworksHelp
import { XdwPage, XdwPager, XdwPageSource } from '../formats/xdw/xdw-view';   // 【追加 0.2662】
import { DjvuPage, DjvuPager, DjvuPageSource } from '../formats/djvu/djvu-view';   // 【追加 0.12341】
import { ArchiveView } from './archive-view';   // 【変更 0.1011】0.1010 までは shell/unsupported
import { JWK_NO_SCALE } from '../formats/cad/jww-info';   // 【追加 0.12861】
import { CadEmpty } from '../formats/cad/cad-empty';   // 【変更 0.1011】0.1010 までは shell/unsupported
import { CadTools } from '../formats/cad/cad-tools';   // 【追加 0.1064】
import { CadDiffView } from '../formats/cad/cad-diff-view';   // 【追加 0.3345】
import { BigCad } from '../formats/cad/cad-big';   // 【追加 0.1761】
import { BigFile } from './big-file';   // 【追加 0.2871】
import { CadLoading } from '../formats/cad/cad-loading';   // 【追加 0.1772】
import { ImageHold } from './image-hold';
import { PointView } from '../formats/points/point-view';   // 【追加 0.503】
import { VideoView } from '../formats/media/video-view';   // 【追加 0.525】
import { TS_VIDEO_EXT, remuxTs } from '../formats/media/ts-remux';   // 【追加 0.1117】
import { isMjpeg, parseAvi, transcodeMjpegAvi } from '../formats/media/avi';   // 【追加 0.1121】
import { adpcmWavHead, adpcmWavToPcm, wavCodecName } from '../formats/media/wav-adpcm';   // 【追加 0.3111】
import type { WavHead } from '../formats/media/wav-adpcm';
import { isMpeg1File, transcodeMpeg1 } from '../formats/media/mpeg1';   // 【追加 0.1713】
import { isMpeg2File, transcodeMpeg2 } from '../formats/media/mpeg2';   // 【追加 0.3461】
import { JpegFallback, jpegKindLabel, needsCheck } from '../formats/image/jpeg-fallback';   // 【追加 0.1122】
import type { JpegKind } from '../formats/image/jpeg-fallback';
import type { AviInfo } from '../formats/media/avi';
import type { RemuxResult } from '../formats/media/ts-remux';
import { Busy } from '../base/busy';
import { AudioView } from '../formats/media/audio-view';   // 【追加 0.740】
import { EpubView } from '../formats/ebook/epub-view';   // 【追加 0.1140】
import { dviPdfOf } from '../formats/tex/dvi-view';   // 【追加 0.12371】
import { SxfSaf } from '../formats/cad/sxf-saf';   // 【追加 0.575】
import { SxfRedlineView } from '../formats/cad/sxf-redline-view';
import { SxfRasterView } from '../formats/cad/sxf-raster';   // 【追加 0.576】
import { JwwInfo } from '../formats/cad/jww-info';   // 【追加 0.1032】
import { Jww25dView } from '../formats/cad/jww-25d-view';   // 【追加 0.4303】Jw_cad の 2.5D の立体
import { DwgInfo } from '../formats/cad/dwg-info-view';   // 【追加 0.1215】
import { ShpView } from '../formats/geo/shapefile-view';   // 【追加 0.947】
import { SimaView } from '../formats/geo/sima-view';   // 【追加 0.956】
import { DmView } from '../formats/geo/dm-view';   // 【追加 0.957】
import { Pdf3d } from '../formats/pdf/pdf-3d';   // 【追加 0.575】
import { wrapTiffPage } from '../../tiff/tiff-pdf';
import { isJbigName, isTiffRouteName } from '../../tiff/jbig-file';   // 【追加 0.12361】
import { tiffColorPaneLimit } from '../formats/image/tiff-queue';   // 【追加 0.870】
import { pageInfo } from '../../tiff/tiff-decoder';   // 【追加 0.687】
import { TIFF_PANE_BLOCK_PIXELS, TIFF_PANE_COLOR_MIN_PIXELS, TIFF_PANE_COLOR_PIXELS, TIFF_PANE_PIXELS,
  TIFF_PANE_STRIPS, TIFF_PDF_PANE_BYTES, TIFF_PIXELS, TIFF_REDUCE_PIXELS } from '../../common/limits';   // 【追加 0.687・0.688】
import { ReadLog } from '../base/read-log';   // 【追加 0.861】
import { fileExt } from '../../common/file-ext';   // 【追加 0.2261】拡張子の式を 1 つに (47 回目のレビュー RF1)
// 【変更 0.409】Office の読み込み役 (formats/office/ooxml-lib)・Office の表示 (formats/office/office-view)・文字の表示 (formats/text/text-view) を別のファイルに出した。
//   ここに残したのは、ファイルの種類から表示の組み立て方を選ぶ PreviewStrategies と、そこから使う小さな部品
//   (一覧の表の操作 wireRecordTable、動画・音声を作り直して再生する playConverted、TIFF を窓で描く TiffPane)。
/* 主表示の組み立て方 (showPreview から呼ぶ) */
type PreviewStrategy = (fileData: FileRec, viewImageEl: HTMLImageElement, token: number) => Promise<void>;
// 【変更 0.1045】一覧の表の操作 (印刷・行を押して開く・見出しを押して並べ替え)。並べ替えたら表だけを作り直してつなぎ直す
function wireRecordTable(id: string) {
  const box = document.querySelector<HTMLElement>('#folder-attr-container .rt-box');
  if (!box) return;
  // 【追加 0.246】一覧の「印刷…」は、ツールバーの印刷と同じパネルを開く
  const rtp = box.querySelector('.rt-print');
  if (rtp) rtp.addEventListener('click', (e) => { e.stopPropagation(); PrintUi.open(); });
  // 【v0.98】表の行をクリックしたらそのファイルを開く
  box.querySelectorAll<HTMLElement>('.record-table tbody tr[data-preview-index]').forEach(tr => {
    tr.addEventListener('click', () => {
      const i = parseInt(tr.dataset.previewIndex || '', 10);
      if (!Number.isNaN(i)) showPreview(i);
    });
  });
  box.querySelectorAll<HTMLElement>('.record-table th[data-sort]').forEach(th => {
    th.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); th.click(); } });
    // 【追加 0.12271】見出しは Tab で 1 か所だけ止まり、← → (Home・End) で隣の列へ移る。0.12261 までは列の数だけ Tab が止まり
    //   (写真の管理項目は 24 列)、表の先へ進むのに Tab を 24 回押した
    th.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      const all = [...box.querySelectorAll<HTMLElement>('.record-table th[data-sort]')], at = all.indexOf(th);
      const to = e.key === 'ArrowRight' ? at + 1 : e.key === 'ArrowLeft' ? at - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : -1;
      const next = (e.key === 'ArrowRight' || e.key === 'ArrowLeft' || e.key === 'Home' || e.key === 'End') ? all[to] : undefined;
      if (!next) return;
      e.preventDefault(); e.stopPropagation();
      for (const o of all) o.tabIndex = o === next ? 0 : -1;
      next.focus();
    });
    th.addEventListener('click', () => {
      recordSortClick(th.dataset.sort || '');
      const wrap = box.querySelector('.record-table-wrap'), x = wrap ? wrap.scrollLeft : 0;
      setHtml(box, buildRecordTableHtml(id));
      const w2 = box.querySelector('.record-table-wrap'); if (w2) w2.scrollLeft = x;
      wireRecordTable(id);
      const back = box.querySelector<HTMLElement>('.record-table th[data-sort="' + CSS.escape(th.dataset.sort || '') + '"]');
      if (back) { box.querySelectorAll<HTMLElement>('.record-table th[data-sort]').forEach(o => { o.tabIndex = o === back ? 0 : -1; }); back.focus(); }   // 【変更 0.12271】Tab の止まる所も押した列に
    });
  });
}
// 【追加 0.1566】ブラウザがそのまま再生できない動画を MP4 に作り直して (詰め替えて) から再生する所。AVI (Motion JPEG。0.1121) と
// MPEG-TS (AVCHD。0.1117) で、待ちの表示・中止・失敗の知らせ・記録・作った MP4 の URL の入れ替えまで同じ 30 行をそれぞれ持っていた
// (0.1565 まで)。違うのは文と作り直す関数だけ。作り直したら true (続けて AppState.previewUrl を再生する)。中止・失敗・古くなったら false
async function playConverted(fileData: FileRec, token: number,
  t: { intro: string; busy: string; canceled: string; failed: string; done: string; what?: string; source?: string },
  convert: (o: { progress: (f: number) => void; stale: () => boolean }) => Promise<RemuxResult>): Promise<boolean> {
  showUnsupported(t.intro);
  const host = pageEl('view-unsupported');
  let canceled = false;
  const busy = Busy.show(host, t.busy, { cancel: () => { canceled = true; } });
  let r: RemuxResult;
  try {
    r = await convert({ progress: f => busy.set(f), stale: () => canceled || isPreviewStale(token) });
  } catch (e) {
    busy.done();
    if (isPreviewStale(token)) return false;
    if (canceled || (e && (e as Error).name === 'AbortError')) { showUnsupported(t.canceled, true); return false; }
    const gone = await goneErrorOf(fileOf(fileData));
    if (isPreviewStale(token)) return false;
    showUnsupported(failText(t.what || 'この動画', gone || e, '再生'), !!gone);   // 【変更 0.3111】音声 (ADPCM の WAV) も
    ReadLog.put(String((fileData.file && fileData.file.customPath) || fileData.name), fileData.name, fileData.id, t.source || 'video', [t.failed + (failReason(gone || e) || '理由は分かりません')], true);
    return false;
  }
  busy.done();
  if (isPreviewStale(token)) return false;
  host.style.display = 'none';
  const old = AppState.previewUrl;
  AppState.previewUrl = createTrackedObjectURL(r.blob);
  if (old) revokePreviewUrl(old);
  for (const n of r.notes) showToast(n, 'warn');
  ReadLog.put(String((fileData.file && fileData.file.customPath) || fileData.name), fileData.name, fileData.id, t.source || 'video', [t.done, ...r.notes], false);
  return true;
}

export const PreviewStrategies: Record<string, PreviewStrategy> = {
  image: async (fileData, viewImageEl, token) => {
    // 【追加 0.3961】ふだんの上限 (100 MB) を超える TIFF は「開く」を押させずに読むので、図面と同じ待ちの表示 (大きさ・動く帯・経過の秒・「中止」) を
    // 図の所に重ねる。読み終わる (表示・失敗・別のファイルへ移る) と外す。「中止」はこの表示を古いものにして (別のファイルへ移ったのと同じ)、「読み直す」を出す
    const size0 = fileData.file ? fileOf(fileData).size : 0;
    if (isTiffRouteName(fileData.name) && BigFile.isBig('tiff', size0) && !BigFile.needsAsk('tiff', fileData, size0)) {
      const loading = CadLoading.start(() => {
        if (isPreviewStale(token)) return;
        ++AppState.previewToken;
        ImageHold.endHold();
        viewImageEl.removeAttribute('src');
        viewImageEl.style.display = 'none';
        showUnsupported('画像の読み込みを中止しました。', true);   // 図面の中止 (0.1791) と同じ文と「読み直す」
      }, size0, '画像');
      try { await PreviewStrategies.imageMain(fileData, viewImageEl, token); } finally { loading.done(); }
      return;
    }
    await PreviewStrategies.imageMain(fileData, viewImageEl, token);
  },
  /* 画像の主表示 (0.3960 までの image)。【変更 0.3961】大きな TIFF の待ちの表示で包むため名前を分けた */
  imageMain: async (fileData, viewImageEl, token) => {
    const ext = fileExt(fileData.name);
    // 【移動 0.760】failHeld を先頭へ (0.697 は JPEG 2000・SVGZ だけで使っていた)。JPEG XL・XR の失敗でも、残していた前の写真と「読み込み中」の札を片付けてから理由を出す
    const failHeld = (msg: string) => {
      ImageHold.endHold();
      viewImageEl.removeAttribute('src');
      viewImageEl.style.display = 'none';
      showUnsupported(msg);
    };
    // 【追加 0.2662】DocuWorks の文書・バインダーは 1 ページずつ絵にして出す (formats/xdw)。0.2661 までは対応していない案内だけ
    if (XdwPage.isName(fileData.name)) {
      await XdwPager.load(fileData, 0, {
        img: viewImageEl, endHold: () => ImageHold.endHold(), isHolding: () => ImageHold.isHolding(),
        attachBar: () => PageBar.attach(XdwPageSource), updateBar: () => PageBar.update(), barIsMine: () => PageBar.src === XdwPageSource,
        fail: msg => showUnsupported(msg + ' ' + docuworksHelp()),
      }, token);
      return;
    }
    // 【追加 0.12341】DjVu も 1 ページずつ絵にして出す (formats/djvu)
    if (DjvuPage.isName(fileData.name)) {
      await DjvuPager.load(fileData, 0, {
        img: viewImageEl, endHold: () => ImageHold.endHold(), isHolding: () => ImageHold.isHolding(),
        attachBar: () => PageBar.attach(DjvuPageSource), updateBar: () => PageBar.update(), barIsMine: () => PageBar.src === DjvuPageSource,
        fail: msg => showUnsupported(msg), clearFail: () => { pageEl('view-unsupported').style.display = 'none'; },
      }, token);
      return;
    }
    const file0 = fileOf(fileData);
    // 【追加 0.2871】100 MB (TIFF_FILE_BYTES) を超える TIFF は、案内と「開く」を出して、押されてから読む (shell/big-file。図面の 0.1761 と同じ作り)。
    // 0.2870 までは「ファイルサイズが大きすぎます」と断っていた。判定 (ImageEntry.plan) もファイル全体を読むので、その前に止める
    if (isTiffRouteName(fileData.name) && BigFile.needsAsk('tiff', fileData, file0.size)) { failHeld(''); BigFile.ask('tiff', fileData, file0.size); return; }
    // 【追加 0.802】JPEG XL・JPEG XR・JPEG 2000・TIFF・HEIC・AVIF は、ブラウザが表示できる形式ならブラウザに任せる (formats/image/image-entry)。
    // 判定 (見本を読ませる) は形式ごとに初めてのときだけ。ブラウザで展開できなかったファイルは、覚えて下の自前の道で出す。
    // 設定「画像は常に自前で表示する」がオンなら、判定もせずに自前の道 (下の今までの組み立て)
    const plan = await ImageEntry.plan(file0, fileData.name);
    if (isPreviewStale(token)) return;
    if (plan.fmt && plan.route === 'browser') {
      if (HAS_SELF[plan.fmt]) {
        const ok = await ImageEntry.showMain(file0, AppState.previewUrl || '', viewImageEl, () => isPreviewStale(token), () => ImageHold.endHold());
        if (isPreviewStale(token)) return;
        if (ok) {
          // TIFF は属性の欄・印刷の見出しが TiffPager を見るので、1 ページとして入れる (多ページはブラウザに任せない)
          const ti = plan.fmt === 'tiff' ? browserTiffInfo.get(file0) : null;
          if (ti) { TiffPager.fileData = fileData; TiffPager.index = 0; TiffPager.count = 1; TiffPager.size = { w: ti.width, h: ti.height }; TiffPager.info = ti.info; }
          return;
        }
      } else {
        // HEIC・AVIF は自前の道が無い。ブラウザが出せなければ、壊れた画像の印でなく理由を出す
        const why = await ImageEntry.cannotShow(AppState.previewUrl || '', plan.fmt);
        if (isPreviewStale(token)) return;
        if (why) { failHeld(why); return; }
        ImageEntry.noteShown(file0, 'browser');
      }
    }
    if (plan.fmt && HAS_SELF[plan.fmt]) ImageEntry.noteShown(file0, 'self');
    // 【追加 0.736】JPEG XL・JPEG XR は中身の先頭で見分け、同梱の部品で復号して出す (formats/image/jxl-jxr)。
    // TIFF より先に見る (JPEG XR の先頭 49 49 BC 01 は TIFF に似ていて、拡張子が .tif のこともある)。
    // 拡張子が .jxl・.jxr などで中身が違うものは、理由を出して止める
    const jx = await JxlJxr.kindOf(fileOf(fileData));
    if (isPreviewStale(token)) return;
    if (jx || JxlJxr.isName(fileData.name)) {
      const what = JxlJxr.label(jx, fileData.name);
      let img: Blob;
      try {
        if (!jx) throw new FormatError('中身が ' + what + ' ではありません (先頭の印が合いません)。');
        img = await JxlJxr.toBlob(fileOf(fileData), { stale: () => isPreviewStale(token) });
      } catch (e: any) {
        if (!isPreviewStale(token) && !(e && e.name === 'AbortError')) failHeld(failText('この ' + what + ' ファイル', e));   // 【変更 0.848】文の言い回しは種類で揃える (N5)
        return;
      }
      if (isPreviewStale(token)) return;
      const old = AppState.previewUrl;
      AppState.previewUrl = createTrackedObjectURL(img);
      if (old) revokePreviewUrl(old);
      await ImageHold.show(AppState.previewUrl || '', () => isPreviewStale(token));
      return;
    }
    if (isTiffRouteName(fileData.name)) {   // 【変更 0.12361】JBIG・JBIG2 も (復号の前に TIFF に包む。tiff-queue)
      // 【新規 v0.89】マルチページTIFF対応。
      // 設計方針: TIFFは「図面のラスタ版」として使われることが多いため、
      // PDFのような連続スクロール表示にはせず、1ページ=1枚の図面として扱う。
      // ホイールは拡大縮小のまま、ページ送りは下部のページャで行う。
      // 【追加 0.687】白黒の CCITT (G4 など) は、PDF に包んで PdfPane で見えている範囲だけ描く (TiffPane)。
      // 【追加 0.688】3000 万画素を超えるカラー・灰色・パレットも窓で描く。
      // それ以外と、PDFium で開けないものは今までどおり <img> (TiffPager)
      if (await TiffPane.show(fileData, 0, viewImageEl, token)) return;
      if (isPreviewStale(token)) return;
      await TiffPager.load(fileData, 0, viewImageEl, token);
    } else {
      // 【追加 0.606】JPEG 2000 は PDFium で描いた PNG を出す。読めなければ理由を出す
      // 【追加 0.697】変換に失敗したら、残していた前の写真と「読み込み中」の札を片付けてから理由を出す。0.680 までは残したままで、
      // 読み込み中に見え続け、写真の印刷も残している間として止まった (0.653 のレビューの X37。SVGZ も同じ形なので合わせた)。
      // 古い要求の失敗は isPreviewStale で先に除くので、新しい要求の表示は片付けない
      if (Jpx.isName(fileData.name)) {
        let png;
        try { png = await Jpx.toPng(fileOf(fileData), { stale: () => isPreviewStale(token) }); }
        catch (e) {
          if (!isPreviewStale(token)) failHeld(failText('この JPEG 2000 ファイル', e));
          return;
        }
        if (isPreviewStale(token)) return;
        const old = AppState.previewUrl;
        AppState.previewUrl = createTrackedObjectURL(png);
        if (old) revokePreviewUrl(old);
      }
      // 【変更 0.279】拡張子が .svg でも中身が gzip なら、.svgz と同じく Svgz で展開して出す (展開後 200 MB まで)。
      // 0.278 までは SvgLayers.load が上限なしで展開していた (コードレビュー_0277 の R3)
      if (Svgz.isName(fileData.name) || (SvgLayers.isSvgFile(fileData) && await Svgz.sniffGzip(fileOf(fileData)))) {
        // 【追加 0.250】SVGZ は展開した SVG を出す。開けなければ理由を出す
        let svg;
        try { svg = await Svgz.toSvg(fileOf(fileData)); }
        catch (e) {
          if (!isPreviewStale(token)) failHeld(failText('この SVGZ ファイル', e));
          return;
        }
        if (isPreviewStale(token)) return;
        const old = AppState.previewUrl;
        AppState.previewUrl = createTrackedObjectURL(svg);
        if (old) revokePreviewUrl(old);
      }
      // 【追加 0.12401】EMF・WMF は SVG に直して出す
      if (MetaImg.isName(fileData.name)) {
        let svg;
        try { svg = await MetaImg.toSvg(fileOf(fileData)); }
        catch (e) {
          if (!isPreviewStale(token)) failHeld(failText('この ' + ext.toUpperCase() + ' ファイル', e));
          return;
        }
        if (isPreviewStale(token)) return;
        const old = AppState.previewUrl;
        AppState.previewUrl = createTrackedObjectURL(svg);
        if (old) revokePreviewUrl(old);
      }
      // 【追加 0.1122】算術符号・可逆・12 ビットの JPEG は、ブラウザが白いまま出すことがあるので、試して読めなければ予備の復号で描く
      if (/^(jpe?g|jpe|jfif)$/.test(ext)) {
        const k = await JpegFallback.kindOf(fileOf(fileData));
        if (isPreviewStale(token)) return;
        if (needsCheck(k) && !await JpegFallback.browserCan(fileOf(fileData), k)) {
          if (isPreviewStale(token)) return;
          // 【削除 0.1503】12 ビットなどを「予備の部品は 8 ビットだけ読めます」と断っていた所。予備の復号 (TypeScript) が読むようになった
          let png: Blob;
          try { png = await JpegFallback.toPng(fileOf(fileData), k as JpegKind, { stale: () => isPreviewStale(token) }); }
          catch (e) {
            if (!isPreviewStale(token) && !(e && (e as Error).name === 'AbortError')) failHeld(failText('この JPEG ファイル', e));
            return;
          }
          if (isPreviewStale(token)) return;
          const old = AppState.previewUrl;
          AppState.previewUrl = createTrackedObjectURL(png);
          if (old) revokePreviewUrl(old);
          ReadLog.put(String((fileData.file && fileData.file.customPath) || fileData.name), fileData.name, fileData.id, 'image',
            ['ブラウザで描けない JPEG (' + jpegKindLabel(k as JpegKind) + ') を予備の復号 (libjpeg-turbo を TypeScript に移したもの) で描いた'], false);
        }
      }
      // 【追加 0.280】先頭の 2 バイトを読む間に別のファイルへ移っていたら、何もしない (コードレビュー_0279 の C1)。
      // 0.279 は、移った先のファイルの URL (文字・図面などでは null) を <img> に入れて、壊れた画像の枠を残していた
      if (isPreviewStale(token)) return;
      // 【変更 0.461】展開し終えてから入れる (前の写真はそれまで残す)
      if (!await ImageHold.show(AppState.previewUrl || '', () => isPreviewStale(token))) return;
      // 【追加 0.8421】ブラウザーが画像として読めなかった (0 バイト・途中で切れた・中身が違う) ときは、壊れた画像の印だけでなく理由を出す。
      //   0.8411 までは左上に小さな壊れた画像の印とファイル名が出るだけで、何が起きたのか分からなかった (HEIC・AVIF・JPEG 2000 などは理由を出していた)
      if (ImageHold.decodeFailed && !await ImageHold.loaded(viewImageEl)) {
        if (isPreviewStale(token)) return;
        failHeld(file0.size === 0 ? EMPTY_FILE_TEXT : failText('この画像', new FormatError('ブラウザーが画像として読めませんでした')));
        return;
      }
      if (isPreviewStale(token)) return;
      // 【追加 0.195】レイヤー化工事写真 (SVG) なら、レイヤを切り替えられるようにする
      if (SvgLayers.isSvgFile(fileData)) await SvgLayers.load(fileData, viewImageEl, token);
    }
  },
  doc: async (fileData, _viewImageEl, token) => {
    if (PdfDisplay.isPdf(fileData)) {
      void Pdf3d.notice(fileOf(fileData), () => isPreviewStale(token));   // 【追加 0.575】
      if (PdfDisplay.activeMode === 'pdfjs') {
        await PdfPane.load(fileData, token);
        return;
      }
      if (!PdfDisplay.nativeAvailable()) {
        if (!PdfDisplay.fallback('pdfjs', token, 'この端末では標準PDF表示が無効です。')) {
          PdfDisplay.failed(token);   // 【追加 0.839】
          showUnsupported('このPDFは表示できませんでした。標準PDF表示が無効で、PDFiumでの表示にも失敗しました。');
        }
        return;
      }
      // 【追加 0.542】拡張子が .pdf でも中身が PDF でないものは、iframe に入れない
      const isPdfBody = await PdfDisplay.looksPdf(fileOf(fileData));
      if (isPreviewStale(token)) return;
      if (!isPdfBody) {
        // 【修正 0.901】ファイルそのものを読めなくなっているときは、「PDF ではありません」ではなく、読めないことを出す (0.877 のレビューの R4)
        const gone = await goneErrorOf(fileOf(fileData));
        if (isPreviewStale(token)) return;
        if (gone) { PdfDisplay.failed(token, 'ファイルを読めませんでした。'); showUnsupported(failText('この PDF ファイル', gone), true); return; }
        PdfDisplay.failed(token, '中身が PDF ではありません。'); showUnsupported('このファイルは PDF として読めません (中身が PDF ではありません)。'); return;
      }
    }
    // 【注記 0.515】この iframe には sandbox が無く、blob: の中身はこのページと同じ権限で動く。
    // PDF だから安全なので、FileTypeConfig.doc に PDF 以外の形式を足さない (足すなら、ここの作りを見直す)
    const viewDocEl = document.getElementById('view-doc') as HTMLIFrameElement;
    // 【変更 0.918】PDF は ⚙ の「標準PDFのツールバー」で隠すとき、末尾に #toolbar=0 を付ける (書き込みのボタンを出さない)
    // 【変更 0.921】先に枠を出してから大きさを測り、⚙ の「最初の倍率」が全体なら、1 ページ目の大きさと比べて開き方を決める
    viewDocEl.style.display = 'block';
    pageEl('view-native').style.display = 'flex';
    // 【修正 0.924】⚙ の設定ではなく、実際に使う合わせ方 (前のファイルを引き継いで全体になったときも) で決める (PdfFacts.nativeFit、921-03)
    let fit: string | undefined;
    if (PdfDisplay.isPdf(fileData)) {
      fit = await PdfFacts.nativeFit(fileOf(fileData), viewDocEl.clientWidth, viewDocEl.clientHeight);
      if (isPreviewStale(token)) return;
    }
    viewDocEl.src = PdfDisplay.isPdf(fileData) ? NativePdfBar.url(AppState.previewUrl || '', fit) : (AppState.previewUrl || '');
    if (PdfDisplay.isPdf(fileData)) { NativePdf.watch(token); PdfDisplay.copyNotice(); }   // 【変更 0.918】copyNotice
  },
  // 【追加 0.12371】DVI は PDF に組み直して PDFium で描く (formats/tex/dvi-view)。作った PDF は「標準PDFビューワで開く」(別のタブ) と印刷にも使う
  dvi: async (fileData, _viewImageEl, token) => {
    showUnsupported('DVI を PDF の形に組み直して表示します。');
    const host = pageEl('view-unsupported'), busy = Busy.show(host, 'DVI を読んでいます', {});
    let r: Awaited<ReturnType<typeof dviPdfOf>>;
    try { r = await dviPdfOf(fileOf(fileData), String(fileData.id), () => isPreviewStale(token)); } finally { busy.done(); }
    if (!r || isPreviewStale(token)) return;
    host.style.display = 'none';
    AppState.previewUrl = createTrackedObjectURL(r.blob);
    if (r.notes.length) showToast(r.notes.join('。'), 'warn');
    ReadLog.put(String((fileData.file && fileData.file.customPath) || fileData.name), fileData.name, fileData.id, 'dvi', r.notes, false);
    await PdfPane.load(fileData, token);
  },
  folder: async (fileData) => {
    // 【v0.98】XML の構造ダンプ(dashboardHtml)をやめ、管理項目一覧表を出す。
    const folderHtml = html`${buildGalleryHtmlForFolder(fileData.id)}<div class="rt-box">${buildRecordTableHtml(fileData.id)}</div>`;
    // 【修正 0.107】innerHTML を差し替える前に、今出ているサムネイルの
    // 画素バッファを明示的に捨てる。DOM から外すだけでは回収が GC 任せに
    // なり、スーパーサンプリングで 1 枚あたり最大 2.4MB あるため、
    // フォルダを渡り歩くと解放されない画素バッファが積み上がる
    // (実測: 12 枚で 3.8MB が離脱したまま残っていた)。
    releaseGalleryCanvases();
    setHtml(pageEl('folder-attr-container'), folderHtml);
    pageEl('view-folder').style.display = 'flex';
    document.querySelectorAll('#gallery-container [data-file-index]').forEach(el => {
      thumbObserver.observe(el);
    });
    wireRecordTable(fileData.id);
  },
  // 【変更 0.179】文字コードの切り替え・折り返し・CSV の表などは TextView が受け持つ
  text: async (fileData, _viewImageEl, token) => {
    // 【追加 0.1136】.xml でも、Word・PowerPoint・Excel のフラット XML (<pkg:package>) なら文書として開く。【変更 0.1137】XML スプレッドシート 2003 も
    if (/\.xml$/i.test(fileData.name) && fileData.file) {
      let kind: string | null = null;
      try { kind = OfficeCore.officeXmlKindOf(new Uint8Array(await fileOf(fileData).slice(0, 8192).arrayBuffer())); } catch { kind = null; }
      if (isPreviewStale(token)) return;
      if (kind) { await OfficeView.load(fileData, token); return; }
    }
    // 【追加 0.12391】青空文庫の書式のテキストは本の形で (縦書き・ルビ・目次)。「文字のまま」を選んでいれば、いつもの文字の表示に「本」のボタンを出す
    const book = await EpubView.wantsText(fileData);
    if (isPreviewStale(token)) return;
    if (book === 'book') { await EpubView.load(fileData, () => !isPreviewStale(token)); return; }
    await TextView.load(fileData, token, { book: !!book });
  },
  cad: async (fileData, _viewImageEl, token) => {
    // 【追加 0.756】.p21 は SXF の図面のほか、3D の STEP (AP203・AP214・AP242 など) のこともある。FILE_SCHEMA で見分け、3D なら StepView で
    if (/\.p21$/i.test(fileData.name) && fileData.file) {
      const head = await readStepHeadOf(fileOf(fileData));
      if (isPreviewStale(token)) return;
      if (head?.tooLong) showToast('見出し (HEADER) が長すぎて FILE_SCHEMA を確かめられませんでした。SXF の図面として読みます', 'warning');
      if (head && isStep3dSchema(head.schema)) { await TextView.load(fileData, token, { step: 'step' }); return; }
    }
    // 【追加 0.1761】50 MB を超える図面は、案内と「開く」を出して、押されてから読む (formats/cad/cad-big)
    // 【変更 0.3961】確かめるのは読める上限を超えるものとメモリーの少ない PC だけ。ほかは「開く」を押さずに、進み具合を出しながら読む
    const cadSize = fileOf(fileData).size;
    if (BigCad.needsAsk(fileData, cadSize)) { BigCad.ask(fileData, cadSize); return; }
    const canvas = document.getElementById('view-cad-drawing') as HTMLCanvasElement;
    canvas.style.display = 'block';
    // 【変更 0.110】自分が作った Renderer をローカルに持つ。
    // 以降は window.currentCadRenderer を読み直さない。読み直すと、
    // 解析を待っている間に別の図面へ切り替わっていた場合に、
    // 「新しい図面の Renderer に古い図面を描く」ことになる。
    const renderer: any = new CadRenderer(canvas, false);
    { const c = InitialFit.cad(); renderer.initialFit = c.mode; renderer.initialRel = c.rel; }   // 【追加 0.921】⚙ の「最初の倍率」(100%・自動は全体。引き継ぐときは全体に対する割合も)
    window.currentCadRenderer = renderer;
    try {
      // 【追加 0.1772】読んでいる間は図面の所に待ちの表示 (段階と割合・中止)
      const loading = CadLoading.start(() => cancelCadParse('preview'), BigFile.isBig('cad', cadSize) ? cadSize : 0);   // 【変更 0.3961】大きな図面は大きさを添え「中止」を初めから
      let doc: any;
      CadBigThumb.yieldToPreview();   // 【追加 0.4721】一覧で大きな図面の縮小画像を作っていれば止める (大きな図面を 2 つ同時に読まない)
      try { doc = await parseCadInWorker(fileOf(fileData), 30000, 'preview', /\.shp$/i.test(fileData.name) ? ShpView.findSibling(fileData, 'shx')?.file || null : null, BigCad.maxBytes(fileData), loading.progress); }
      finally { loading.done(); }   // 【変更 0.972】.shp には索引 (.shx) も渡す。【変更 0.1761】大きな図面は「開く」の後 1 GB まで
      // 【追加 0.110 / 整理 0.111】解析中に別の図面へ移られていたら捨てる。
      //
      // 0.110 は「window.currentCadRenderer が自分でなければ destroy」と
      // 条件を付けていた。既に showPreview 側が destroy 済みの場合に
      // 二重呼び出しを避けたかったのだが、実際にはこの条件は
      // ほぼ常に真になる (showPreview は自分を destroy して null か
      // 次の Renderer に差し替えてから token を進めるため) ので、
      // 避けたかった二重呼び出しをむしろ必ず起こしていた。
      // destroy() を冪等にしたので、条件を外して常に呼ぶ。
      // 「stale なら自分の Renderer は必ず捨てる」と読めるようにする。
      if (isPreviewStale(token)) {
        // 万一グローバルがまだ自分を指していたら、破棄した Renderer への
        // 参照を残さない (ツールバーやレイヤパネルが触りにいくため)。
        if (window.currentCadRenderer === renderer) window.currentCadRenderer = null;
        renderer.destroy();
        return;
      }
      // 【追加 0.575】同じ名前の SAF を読み、属性の欄の行を作る。ATRF のラスタの枠はここで青くなる
      renderer.sxfRows = await SxfSaf.prepare(fileData, doc);
      // SXF の朱書きファイルは、元の図面を下に重ねて表示する。図面確認は朱書きだけを見る
      let checkDoc = doc;
      const redline = await SxfRedlineView.open(fileData, doc);
      if (redline) { doc = redline.doc; renderer.sxfRows += redline.rows; }
      if (!redline || doc === checkDoc) checkDoc = null;
      // 【追加 0.14101】元の図面を読んでいる間に別のファイルへ移ったら、次のファイルの表示 (ボタンなど) に触らずに捨てる
      if (redline && isPreviewStale(token)) {
        if (window.currentCadRenderer === renderer) window.currentCadRenderer = null;
        renderer.destroy();
        return;
      }
      renderer.sxfRows += JwwInfo.rows(doc);   // 【追加 0.1032】JWW の文字コードなど
      Jww25dView.offer(doc);   // 【追加 0.4303】2.5D の線があれば「立体」を出す
      if (/\.(dwg|dxf)$/i.test(fileData.name)) renderer.sxfRows += DwgInfo.rows(doc);   // 【追加 0.1215】DWG の図面のプロパティ・保存したアプリ・単位 【変更 0.4611】DXF も (作者の依頼)
      // 【追加 0.947】Shapefile は同じ名前の .dbf・.prj・.cpg を読み、属性の欄の行を作る。図形を押すと地物の属性を出す
      ShpView.dispose3d();   // 【追加 0.972】前の Shapefile の「3D」ボタン・3D の表示を片付ける
      if (doc._shp) renderer.sxfRows = await ShpView.prepare(fileData, doc, renderer, () => !isPreviewStale(token));   // 【変更 0.1153】移った後は「3D」を出さない (R1)
      // 【追加 0.956】SIMA は現場名・点や画地の数・画地の面積を属性の欄に出す。点・画地を押すとその中身を出す
      if (doc._sima) renderer.sxfRows = SimaView.prepare(fileData, doc, renderer);
      // 【追加 0.957】DM は図郭・座標系・分類コードごとの数を属性の欄に出す。要素を押すとその属性を出す
      if (doc._dm) {
        await DmView.zoneFromDmi(fileData, doc._dm);   // 【追加 0.1425】系が無ければ同じフォルダの .dmi から
        renderer.sxfRows = DmView.prepare(fileData, doc, renderer);
      }
      if (isPreviewStale(token)) {
        if (window.currentCadRenderer === renderer) window.currentCadRenderer = null;
        renderer.destroy();
        return;
      }
      // 【変更 0.12182】参照図面のボタン・ページの帯などがそろってから 1 回だけ描く (0.12181 までは render ですぐ描き、覆う高さが変わって次のコマで全部を描き直していた)
      // DynaCAD の用紙の欄は、図面を全体に合わせる前に出して上の帯の並びを決める (後から出すと、帯が一時 2 段になった高さで合わせてしまい、図面が下に寄る)
      DczPaper.attach(renderer, fileData, doc);
      window.dispatchEvent(new Event('qd-fit-toolbar'));   // 上の帯の並びを今すぐ合わせ直す (touch-ui が受ける)
      renderer.drawAfter(() => {
        renderer.render(doc);
        CadBigThumb.fromDoc(fileOf(fileData), doc);   // 【追加 0.4721】50 MB を超える図面は、読んだ図面で一覧の縮小画像を描き替える
        if (doc._sxfCheck) renderer.sxfRows = (renderer.sxfRows || '') + (checkDoc ? SxfSaf.checkRows(checkDoc, null) : SxfSaf.checkRows(doc, renderer._sxfSeq));   // 【追加 0.974】図面確認
        // 【修正 0.904】背景の色が作ったときと違うときだけ直す (0.877 のレビューの P3)。0.902 までは必ず setTheme を呼んだので、render が描いた
        // すぐ後の次のコマで、同じ絵をもう 1 回全部描いた (30 万図形で 1.0 秒 + 0.8 秒)。色は Renderer を作るときに今の設定を入れてある
        if (renderer.theme !== ViewTheme.current) renderer.setTheme(ViewTheme.current);
        // 【追加 0.104】ステータスバーの「要素」数はここで初めて確定する。
        renderer.fileData = fileData;
        // 【追加 0.861】読み飛ばした要素・描けない 3D・描ける図形が無いことを、読み取り結果の一覧に残す
        {
          const pw = doc && doc.parseWarn, path = String((fileData.file && fileData.file.customPath) || fileData.name);
          const t: string[] = [];
          if (pw && pw.truncated) t.push('ファイルが途中で切れている (読めた所までを表示)');   // 【追加 0.3433】
          if (pw && pw.count > 0) t.push('解析中に ' + pw.count.toLocaleString('ja-JP') + ' 件を読み飛ばした');
          if (pw && pw.solids > 0) t.push('描けない 3D のソリッド・サーフェス・メッシュが ' + pw.solids.toLocaleString('ja-JP') + ' 個');
          // 【追加 0.1086】独自の図形 (Civil 3D の AECC_* など) を、図面に入っていた代理図形 (作ったソフトが描いた結果の線と文字) で描いたこと
          if (pw && pw.proxies > 0) t.push('独自の図形 ' + pw.proxies.toLocaleString('ja-JP') + ' 個を、図面に入っていた代理図形で描いた');
          // 【追加 0.4144】形 (SHAPE) は形のファイル (.shx) が図面の外なので描けない。位置に四角の印だけを出したことを知らせる
          if (pw && pw.shapes > 0) t.push('形 (SHAPE) ' + pw.shapes.toLocaleString('ja-JP') + ' 個は形のファイル (.shx) が無いので描けず、位置に四角の印を出した');
          // 【追加 0.1087】外部参照 (別のファイルの図面を重ねる) は中身がこの図面に無いので描けない。どのファイルかを知らせる
          if (pw && pw.xrefs && pw.xrefs.length) t.push('外部参照 (別のファイルの図面) ' + pw.xrefs.length + ' 個は描いていない: ' + pw.xrefs.join('、'));
          // 【追加 0.4163】描き方を知らず代理図形も無かった図形の種類と数 (DXF)
          if (pw && pw.kinds && Object.keys(pw.kinds).length) t.push('描かなかった図形: ' + Object.entries(pw.kinds as Record<string, number>).map(([k, n]) => k + ' ' + n.toLocaleString('ja-JP') + ' 個').join('、'));
          if (renderer.drawableCount() === 0) t.push('表示できる図形が無い');
          if (doc && doc.header().variable('$JWKNOSCALE')) { t.push(JWK_NO_SCALE); showToast(JWK_NO_SCALE, 'info'); }   // 【追加 0.12861】
          ReadLog.put(path, fileData.name, fileData.id, 'cad', t, true);
        }
        void SxfRasterView.load(renderer, fileData, doc, () => isPreviewStale(token));   // 【追加 0.576】読めたものから描き足す
        try { StatusBar.update(); } catch (e) {
          console.debug('StatusBar 更新に失敗', e);
        }
        LayerPanel.refresh();   // 【変更 0.4421】閉じていれば行を作らない (0.4420 までは render)
        // 【追加 0.132】シートが 2 枚以上あるならページ送りの帯を出す。
        // TIFF のページ送りと同じ帯・同じ操作 (|◀ ◀ ドロップダウン ▶ ▶| と
        // PageUp/PageDown) をそのまま使う。
        if (renderer.sheetCount() > 1) PageBar.attach(CadSheetSource);
        // 【追加 0.131】解析には成功したのに描くものが 1 つも無い場合、
        // 0.130 まではキャンバスが背景色のまま何も出ず、利用者からは
        // 「開いたのに真っ白」としか見えなかった (ステータスバーに
        // 「図形 0」と小さく出るだけ)。エラーとして扱うのは行き過ぎなので
        // (中身が空の図面や、3D 主体で 2D 要素を持たない図面は実在する)、
        // 理由の見当だけ伝える。
        // 【変更 0.902】4 秒で消えるトーストをやめ、同じ文を図面の上に残す (0.877 のレビューの U9。読み込みの失敗の案内 = 0.901 の R2 と同じ見た目)。
        // 要素が 1 つも無い (壊れたファイル・空の図面) ときは「3D 主体…」ではなく「図形が 1 つもありません」と出す
        CadEmpty.sync(renderer);
        CadTools.attach(renderer);   // 【追加 0.1064】測る・文字を探す
        CadDiffView.attach(renderer);   // 【追加 0.3345】重ねて比べているときは、この図面と元を比べる
      });
    } catch (e) {
      // 切り替え済みなら、古い図面の失敗で新しい表示を邪魔しない
      if (isPreviewStale(token)) return;
      console.error(e);
      // 【修正 0.901】失敗の理由を画面に残す (0.877 のレビューの R2)。0.900 までは 4 秒で消えるトーストだけで、後には白い (背景色の)
      // 図面の画面と拡大・縮小のボタンが残り、空の図面に見えた。ほかの種類 (写真・PDF・Office・点群) と同じく、キャンバスを隠して
      // 案内の文を出し、読み取り結果の一覧にも載せる。一時的な失敗 (解析の時間切れ・ファイルを読めなかった) のために「読み直す」も出す
      if (window.currentCadRenderer === renderer) window.currentCadRenderer = null;
      renderer.destroy();
      canvas.style.display = 'none';
      // 【追加 0.1791】待ちの表示の「中止」を押した (別の図面へ移ったときは上の isPreviewStale で返っている)。ほかの中止 (動画の作り直し・
      //   グリッド) と同じく「中止しました」と「読み直す」を出し、読み取り結果の一覧には載せない。0.1772〜0.1790 は失敗として扱い、
      //   「ビューワの不具合かもしれません (図面の解析を取り消しました)」と出て、一覧に「読み込めなかった」と残った (30 回目のレビュー R1)
      if (e && (e as Error).name === 'AbortError') {
        showUnsupported('図面の読み込みを中止しました。', true);
        try { StatusBar.update(); } catch (e2) { console.debug('StatusBar 更新に失敗', e2); }
        return;
      }
      showUnsupported(failText('この図面', e), errorKind(e) !== 'format');   // 壊れている・形式が違うと分かったものには「読み直す」を出さない
      ReadLog.put(String((fileData.file && fileData.file.customPath) || fileData.name), fileData.name, fileData.id, 'cad', ['読み込めなかった: ' + (failReason(e) || '理由は分かりません')], true);
      try { StatusBar.update(); } catch (e2) { console.debug('StatusBar 更新に失敗', e2); }
    }
  },
  // 【追加 0.503】3D 点群 (LAS・LAZ・PLY・PCD・XYZ・PTS)
  points: async (fileData, _viewImageEl, token) => {
    await PointView.load(fileData, () => !isPreviewStale(token));
  },
  // 【追加 0.525】動画
  video: async (fileData, _viewImageEl, token) => {
    // 【追加 0.1117】AVCHD の .mts・.m2ts (MPEG-TS) は、映像を符号化し直さずに MP4 に詰め替えてから再生する (formats/media/ts-remux)
    const ext = fileExt(fileData.name);
    // 【追加 0.1121】古いデジカメの AVI (Motion JPEG) は、1 コマずつ読んで MP4 に作り直してから再生する (formats/media/avi)。
    // ほかの AVI (DivX・Xvid など) は、今までどおり video 要素に任せる (断られたら中の方式の名前を出す)
    if (ext === 'avi') {
      let info: AviInfo | null = null;
      try { info = await parseAvi(fileOf(fileData)); } catch (e) { devLog('AVI の見出し', e); }
      if (isPreviewStale(token)) return;
      const vs = info && info.streams.find(s => s.type === 'vids');
      if (info && vs && isMjpeg(vs)) {
        const ok = await playConverted(fileData, token, {   // 【変更 0.1566】作り直して再生する流れは MPEG-TS と共通 (playConverted)
          intro: '古いデジカメの動画 (AVI・Motion JPEG) は、1 コマずつ読んで、再生できる形 (MP4) に作り直してから再生します。',
          busy: '動画を再生できる形 (MP4) に作り直しています', canceled: '動画を作り直すのを中止しました。',
          failed: '再生できる形に作り直せなかった: ', done: 'AVI (Motion JPEG) を MP4 に作り直して再生',
        }, o => transcodeMjpegAvi(fileOf(fileData), { info: info!, ...o }));
        if (!ok) return;
      }
    }
    // 【追加 0.1713】MPEG-1 の .mpg・.mpeg (古いデジカメ・ビデオ CD) は、1 コマずつ復号して MP4 に作り直してから再生する (formats/media/mpeg1)。
    // 【変更 0.3461】MPEG-2 (DVD など) も作り直す (formats/media/mpeg2)。どちらでもなければ video 要素に任せる
    if (ext === 'mpg' || ext === 'mpeg' || ext === 'vob' || ext === 'm2v') {
      let mp1 = false, mp2 = false;
      try { mp1 = await isMpeg1File(fileOf(fileData)); if (!mp1) mp2 = await isMpeg2File(fileOf(fileData)); } catch (e) { devLog('MPEG の見出し', e); }
      if (isPreviewStale(token)) return;
      if (mp1) {
        const ok = await playConverted(fileData, token, {
          intro: '古い動画 (MPEG-1) は、1 コマずつ読んで、再生できる形 (MP4) に作り直してから再生します。',
          busy: '動画を再生できる形 (MP4) に作り直しています', canceled: '動画を作り直すのを中止しました。',
          failed: '再生できる形に作り直せなかった: ', done: 'MPEG-1 を MP4 に作り直して再生',
        }, o => transcodeMpeg1(fileOf(fileData), o));
        if (!ok) return;
      } else if (mp2) {
        // 【追加 0.3461】MPEG-2 (DVD ビデオカメラ・DVD レコーダーなど) も同じく作り直す (formats/media/mpeg2。復号は libmpeg2)
        const ok = await playConverted(fileData, token, {
          intro: 'MPEG-2 の動画 (DVD など) は、1 コマずつ読んで、再生できる形 (MP4) に作り直してから再生します。',
          busy: '動画を再生できる形 (MP4) に作り直しています', canceled: '動画を作り直すのを中止しました。',
          failed: '再生できる形に作り直せなかった: ', done: 'MPEG-2 を MP4 に作り直して再生',
        }, o => transcodeMpeg2(fileOf(fileData), o));
        if (!ok) return;
      }
    }
    // 【変更 0.3931】.mts・.m2ts でも、中の映像が MPEG-2 (HDV のビデオカメラ・テレビの録画) なら、ブラウザーが再生できないので作り直す (【変更 0.10771】詰め替えは FFmpeg の部品。0.10770 までは mediabunny)
    let tsMpeg2 = false;
    if (TS_VIDEO_EXT.test(ext)) {
      try { tsMpeg2 = await isMpeg2File(fileOf(fileData)); } catch (e) { devLog('MPEG-TS の見出し', e); }
      if (isPreviewStale(token)) return;
    }
    if (tsMpeg2) {
      const ok = await playConverted(fileData, token, {
        intro: '映像が MPEG-2 の MPEG-TS (HDV のビデオカメラ・テレビの録画など) は、1 コマずつ読んで、再生できる形 (MP4) に作り直してから再生します。',
        busy: '動画を再生できる形 (MP4) に作り直しています', canceled: '動画を作り直すのを中止しました。',
        failed: '再生できる形に作り直せなかった: ', done: 'MPEG-TS (MPEG-2) を MP4 に作り直して再生',
      }, o => transcodeMpeg2(fileOf(fileData), o));
      if (!ok) return;
    } else if (TS_VIDEO_EXT.test(ext)) {
      // 待ちの表示は、書庫の展開と同じく案内の枠 (view-unsupported) に出す
      const ok = await playConverted(fileData, token, {   // 【変更 0.1566】AVI と共通 (playConverted)
        intro: 'AVCHD などの動画 (MPEG-TS) は、映像はそのままで、入れ物だけを MP4 に直してから再生します。',
        busy: '動画を再生できる形 (MP4) に直しています', canceled: '動画を直すのを中止しました。',
        failed: '再生できる形に直せなかった: ', done: 'MPEG-TS を MP4 に詰め替えて再生',
      }, o => remuxTs(fileOf(fileData), o));
      if (!ok) return;
    }
    await VideoView.load(fileOf(fileData), AppState.previewUrl as string, () => !isPreviewStale(token));
  },
  // 【追加 0.740】音声
  audio: async (fileData, _viewImageEl, token) => {
    // 【追加 0.3111】IMA ADPCM・Microsoft ADPCM の WAV (IC レコーダー・古いデジカメの録音) は、ブラウザーが鳴らさないので、
    // 16 ビットの PCM に直してから再生する (formats/media/wav-adpcm)。0.3110 までは「再生できません。WAVE は再生できます」と食い違う知らせを出していた
    if (/^wave?$/.test(fileExt(fileData.name))) {
      let head: WavHead | null = null;
      try { head = await adpcmWavHead(fileOf(fileData)); } catch (e) { devLog('WAV の見出し', e); }
      if (isPreviewStale(token)) return;
      if (head) {
        const h = head;
        const ok = await playConverted(fileData, token, {
          intro: '圧縮した録音 (' + wavCodecName(h.tag) + ' の WAV) は、ブラウザーが再生できないので、再生できる形 (PCM) に直してから再生します。',
          busy: '音声を再生できる形に直しています', canceled: '音声を直すのを中止しました。',
          failed: '再生できる形に直せなかった: ', done: wavCodecName(h.tag) + ' の WAV を PCM に直して再生', what: 'この音声', source: 'audio',
        }, o => adpcmWavToPcm(fileOf(fileData), { head: h, ...o }));
        if (!ok) return;
      }
    }
    await AudioView.load(fileOf(fileData), AppState.previewUrl as string, () => !isPreviewStale(token));
  },
  // 【追加 0.1140】EPUB
  ebook: async (fileData, _viewImageEl, token) => {
    await EpubView.load(fileData, () => !isPreviewStale(token));
  },
  // 【追加 0.178】Excel・Word
  office: async (fileData, _viewImageEl, token) => {
    await OfficeView.load(fileData, token);
  },
  // 【追加 0.1040】管理ファイルにあって成果品に無いファイル。中身は出せないので、無いことと確かめる所を書く (属性は管理ファイルの記録を出す)
  missing: async (fileData) => {
    showUnsupported('「' + fileData.name + '」は管理ファイルに書かれていますが、電子成果品の中にありません。' +
      '差し替えの漏れや、別のメディア (メディア番号) に入っていないかを確かめてください。属性 (A) で管理ファイルの記録を見られます。');
  },
  unsupported: async (fileData, _viewImageEl, token) => {
    // 【追加 0.954】フォルダの中の ZIP は目次と「ツリーに広げる」を出す (delivery/zip-in-folder)
    if (ArchiveView.show && await ArchiveView.show(fileData, token)) return;
    // 【追加 0.2951】名前から分かる、表示できない形式 (Outlook のメール・OneNote・Publisher・XPS など) は、形式の名前と開けるソフトを出す
    //   (中身を文字として推し量ると、バイナリの断片が文字に見えることがあるので、その前に)
    const foreign = foreignFormatMessage(fileData.name);
    if (foreign) { showUnsupported(foreign); return; }
    // 【追加 0.179】拡張子からは種類が分からなくても、中身が文字なら文字として出す
    if (fileData.file && await TextView.tryGuess(fileData, token)) return;
    if (isPreviewStale(token)) return;
    showUnsupported();
  }
};
// =================================================================================================
// 【追加 0.687】TIFF を PDF に包んで、PDF と同じく見えている範囲だけ描く (PDFiumでTIFFを窓だけ描く_案2の検討_0609.md の段階 1)
//   ・対象は白黒の CCITT (G2・G3・G4) で、包んだ PDF が TIFF_PDF_PANE_BYTES (64 MB) までのもの。
//     原寸の絵を作らないので、A1 の G4 で出るまでが約 1.5 秒から 0.5 秒前後に、メモリーも数十 MB になる。
//   ・描くのは PdfPane (formats/pdf/pdf-view)。拡大・縮小・回転・ドラッグ・ホイール・指の操作は PDF と同じ作りを使う。
//     操作のモード (写真・文書) は写真・画像のもの (PdfPane.modeKey)。
//   ・ページ数・画素数・属性の欄は、今までどおり TiffPager の値を見るので、ここで入れる。
//   ・ページを送るときは、そのページを包み直して開き直す (見え方は引き継ぐ)。包めないページなら <img> の作りで出す。
//   ・PDFium で開けない・描けないときは、今までの作り (TiffPager.load) で出し直す。
// =================================================================================================
const TiffPane = {
  // 【追加 0.825】頼んだ順番。ページを速く送ると show が並んで走り、ファイル全体の読み直しの終わる順が前後して、最後に頼んだページでない
  // ページが出ることがあった。読み終えたとき、もっと新しい頼みが来ていれば捨てる
  seq: 0,
  // 窓で描くか (包んだ結果から決める)。PDFium はストリップ 1 本ごとに 1 ms ほどかかるので、ストリップが多い (行数の少ない)
  // ものは、自前で開ける大きさなら今までの作りの方が速い (A1・300 dpi の 6 行ストリップで 1.7 秒 対 0.75 秒)。
  // 自前で開けない大きさ (TIFF_PIXELS を超える) は、ストリップが多くても窓で描く
  wanted(w: { ccitt: boolean; pdf: Uint8Array; blocks: number; width: number; height: number; blockW: number; blockH: number }) {
    if (!window.pdfjsLib || w.pdf.length > TIFF_PDF_PANE_BYTES) return false;
    const px = w.width * w.height;
    if (w.ccitt) return px > TIFF_PIXELS || w.blocks <= TIFF_PANE_STRIPS;
    // 【追加 0.688】カラー・灰色・パレット: 原寸の絵 (案 1 の PDFium・自前) が重くなる大きさだけ窓で描く。
    // ストリップ・タイル 1 つが大きいと、拡大して少し動かすたびに、その全部を復号し直すので窓にしない
    return px > TIFF_PANE_COLOR_MIN_PIXELS && px <= TiffPane.colorLimit() && w.blockW * w.blockH <= TIFF_PANE_BLOCK_PIXELS;
  },
  // 【追加 0.688】カラーを窓で描くときの画素数の上限。PDFium はカラーを 1 画素 4 バイトほどで全部復号して持つので、
  // PC のメモリー (navigator.deviceMemory。分からなければ 8 GB とみなす) の 1/TIFF_PANE_COLOR_BYTES_PER_PX を上限にする
  // (8 GB で 2.7 億画素、4 GB で 1.3 億画素)。TIFF_PANE_COLOR_PIXELS より上げない (wasm のメモリーは 4 GB まで)
  colorLimit() { return tiffColorPaneLimit(); },   // 【変更 0.870】formats/image/tiff-queue へ移した (縮小画像も同じ上限を使う)
  /* 窓で描き始めたら true。対象でない・読めないときは false (呼んだ側が今までの作りで出す) */
  async show(fileData: FileRec, pageIndex: number, viewImageEl: HTMLImageElement, token: number,
    keep: { scale: number; fitMode: string | null; tx: number; ty: number; rot: number } | null = null): Promise<boolean> {
    if (!window.pdfjsLib || isJbigName(fileData.name)) return false;   // 【変更 0.12361】JBIG・JBIG2 は PDF に包まず、自前で読む
    const file = fileOf(fileData);
    if (file.size > BigFile.limitOf('tiff', file)) return false;   // 【変更 0.2871】「開く」を押したものは TIFF_FILE_MAX_BYTES まで
    const my = ++TiffPane.seq;   // 【追加 0.825】
    let buffer: ArrayBuffer;
    try { buffer = await file.arrayBuffer(); } catch { return false; }
    if (isPreviewStale(token)) return true;   // 別のファイルへ移った (何もしない)
    if (my !== TiffPane.seq) return true;   // 【追加 0.825】もっと新しいページの頼みが来ている (そちらが描く)
    // 白黒の CCITT は、自前の上限 (1 億 2000 万画素) を超えても包む (原寸の絵を作らないので。A0・600 dpi まで)
    // 【変更 0.688】カラーも。上限はどの PC でも同じ TIFF_PANE_COLOR_PIXELS で包み、PC のメモリーの上限は下で見る
    const w = wrapTiffPage(buffer, pageIndex, { ccittPixels: TIFF_PANE_PIXELS, colorPixels: TIFF_PANE_COLOR_PIXELS, orient: true, want: x => TiffPane.wanted(x) });   // 【変更 0.766】向きも
    if (!w) return false;
    // 【追加 0.688】自前では開けない大きさ (1.2 億画素超) のカラーで、この PC のメモリーで決めた上限を超えるときは、
    // 自前の「1.2 億画素まで」ではなく、メモリーが理由だと伝える
    const px = w.width * w.height, limit = TiffPane.colorLimit();
    // 【変更 0.871】PC のメモリーで決めた上限を超えるカラーは、窓で描かず、自前で間引いて縮めて出す (TiffPager.load → Worker)。
    // 0.870 までは下の案内で断っていた。間引きでも扱えない大きさ (TIFF_REDUCE_PIXELS = 10 億画素を超える) だけ、下の案内で断る
    if (!w.ccitt && px > TIFF_PIXELS && px > limit && px <= TIFF_REDUCE_PIXELS) return false;
    if (!w.ccitt && px > TIFF_PIXELS && px > limit) {
      let gb = 0;
      try { gb = Number((navigator as any).deviceMemory) || 0; } catch { gb = 0; }
      // 【修正 0.760】残していた前の写真と「読み込み中」の札も片付ける (0.759 までは残ったままだった)
      ImageHold.endHold(); viewImageEl.removeAttribute('src'); viewImageEl.style.display = 'none';
      showUnsupported('TIFF画像を表示できませんでした。画像が大きすぎます (' + w.width + '×' + w.height + '、約 ' + (px / 1e8).toFixed(2) +
        ' 億画素)。この PC のメモリー' + (gb > 0 ? ' (約 ' + gb + ' GB)' : '') + 'で開けるカラーの画像は、約 ' + (limit / 1e8).toFixed(2) +
        ' 億画素までです。メモリーの多い PC で開くか、元のTIFFファイルを、大きな画像に対応した別のビューワで開いてください。');
      return true;
    }
    if (!TiffPane.wanted(w)) return false;
    TiffPager.fileData = fileData;
    TiffPager.index = w.pageIndex;
    TiffPager.count = w.pageCount;
    TiffPager.size = { w: w.width, h: w.height };
    TiffPager.info = pageInfo(w.tags, w.comp, w.photometric, w.bps, w.spp);
    ImageHold.endHold();
    viewImageEl.style.display = 'none';
    viewImageEl.removeAttribute('src');
    const fallback = (i: number) => {   // 内蔵の読み取りで TIFF を開く
      if (isPreviewStale(token)) return;
      void TiffPager.load(fileData, i, viewImageEl, token);
    };
    await PdfPane.load(fileData, token, {
      data: w.pdf, pageIndex: w.pageIndex, pageCount: w.pageCount, keep,
      stripRows: w.blockH >= w.height ? 0 : w.blockH,   // 【変更 0.688】タイルも行の境にそろえる
      go: (i: number) => {
        const s = PdfPane.session;
        const k = s ? { scale: s.scale, fitMode: s.fitMode, tx: s.tx, ty: s.ty, rot: s.rot || 0 } : null;
        void TiffPane.show(fileData, i, viewImageEl, token, k).then(ok => { if (!ok) { PdfPane.dispose(); fallback(i); } });
      },
      onFail: () => fallback(w.pageIndex),
    });
    return true;
  }
};
