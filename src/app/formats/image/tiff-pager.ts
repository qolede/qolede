// 【移動 0.1007】TIFF の多ページのページ送り (TiffPager) と、ページ送りの帯 (PageBar) に渡す供給側 (TiffPageSource)。
// 0.1006 までは shell/layer-page-bars.ts にあった (中身は同じ)。PageBar は shell/layer-page-bars から読む (向こうも hide で TiffPager を読む)。
import { errName, failText } from '../../../common/errors';
import { showToast } from '../../base/prelude';
import { AppState, revokePreviewUrl } from '../../base/app-state';
import { fileOf } from '../../base/file-rec';
import type { FileRec } from '../../base/file-rec';
import { isPreviewStale } from '../pdf/pdf-view';
import { showUnsupported } from '../../shell/unsupported';
import { decodeTiffPage } from './tiff-queue';
import { tiffRouteLabel } from '../../../tiff/jbig-file';   // 【追加 0.12361】
import { ImageView } from '../../shell/gallery';
import { ImageHold } from '../../shell/image-hold';
import { PageBar } from '../../shell/layer-page-bars';

// =================================================================================================
// TIFF(マルチページ)ビューワ
//   図面としての操作性を保つため、PDFのような縦連結スクロールにはせず
//   「1ページ = 1枚の図面」としてページ送りで切り替える。
//   ページを切り替えても拡大率とスクロール位置は維持する(同じ図面の別ページを
//   見比べる用途が多いため)。
// =================================================================================================
export const TiffPager = {
  fileData: null as FileRec | null, index: 0, count: 1, info: null as any, size: null as { w: number; h: number } | null,   // info: TIFF の諸元 (tiff-decoder の pageInfo)
  busy: false, request: 0,
  // 【追加 0.461】展開している間に頼まれたページ (無ければ -1)。0.460 までは展開中の PageDown を捨てていたので、
  // 連打しても 1 ページずつしか進まなかった (操作性の改善案_0418 の 1-F)。展開が終わったら、最後に頼まれたページへ進む
  want: -1,
  // 【追加 0.463】いま展開しているページ (無ければ -1)。次・前はここから数える (UI改善提案_Qolede0455 の 4.2)。
  // 0.462 までは、1 回目の「次」の展開中に押した 2 回目の「次」も表示済みのページから数えたので、次・次が 2 ページ目で止まり、
  // 次・前は範囲外 (-1) になって捨てられた
  loading: -1,
  // TIFF の 1 ページを読んで出す (読み途中に次を頼まれたら、前の結果は捨てる)
  async load(fileData: FileRec, pageIndex: number, viewImageEl: HTMLImageElement, token = AppState.previewToken) {
    const request = ++TiffPager.request;
    const stale = () => isPreviewStale(token) || request !== TiffPager.request;   // 表示がもう別のものに替わったか
    TiffPager.busy = true;
    TiffPager.loading = pageIndex;   // 【追加 0.463】
    TiffPager.fileData = fileData;
    try {
      const r: any = await decodeTiffPage(fileOf(fileData), pageIndex, { stale });
      if (stale()) { revokePreviewUrl(r.url); return false; }
      const oldUrl = AppState.previewUrl;
      AppState.previewUrl = r.url;
      AppState.activeUrls.push(r.url);
      TiffPager.count = r.pageCount;
      TiffPager.index = r.pageIndex;
      TiffPager.info = r.info || null;
      // 【変更 0.871】間引いて縮めて出したときは、画素数の表示は原寸のまま。縮めたことを知らせる
      const ri = r.info || {};
      TiffPager.size = ri.reducedBy > 1 ? { w: ri.fullWidth, h: ri.fullHeight } : { w: r.width, h: r.height };
      if (ri.reducedBy > 1) showToast('画像が大きいため、1/' + ri.reducedBy + ' に縮めて表示しています (原寸 ' + ri.fullWidth + '×' + ri.fullHeight + '、表示 ' + r.width + '×' + r.height + ')。', 'info');
      viewImageEl.src = r.url;
      viewImageEl.style.display = 'block';
      ImageHold.endHold();   // 【追加 0.461】前の写真を残していたら、ここで差し替わる
      if (oldUrl) revokePreviewUrl(oldUrl);
      PageBar.attach(TiffPageSource);
      return true;
    } catch (e) {
      if (stale() || errName(e) === 'AbortError') return false;
      console.error('TIFF decode error:', e);
      const what = 'この ' + tiffRouteLabel(fileData.name) + ' 画像';   // 【変更 0.12361】JBIG・JBIG2 はその名前で
      showToast(failText(what, e), 'error');
      // ページ送り失敗時は直前の正常なページを保持する。
      // 【変更 0.461】前のファイルの写真を残しているとき (ImageHold.isHolding) も、残したままにせず案内を出す
      if (viewImageEl.style.display !== 'block' || ImageHold.isHolding()) {
        ImageHold.endHold();
        viewImageEl.style.display = 'none';
        viewImageEl.removeAttribute('src');
        if (AppState.previewUrl) revokePreviewUrl(AppState.previewUrl);
        AppState.previewUrl = null;
        showUnsupported(failText(what, e));
      }
      return false;
    } finally {
      if (request === TiffPager.request) {
        TiffPager.busy = false;
        TiffPager.loading = -1;   // 【追加 0.463】
        const w = TiffPager.want;
        TiffPager.want = -1;
        // 【追加 0.780】予約が外れた・読めなかったときも、帯の番号と前後のボタンを表示中のページに合わせる。0.759 までは予約したページの
        // 読み込みが失敗すると、帯が予約先の番号のまま残った (0.653 のレビューの X23)
        if (PageBar.src === TiffPageSource) PageBar.update();
        // 【変更 0.780】予約は、待ちの後でも同じ表示 (世代と同じ TIFF) のときだけ開く。0.759 までは登録のときだけ確かめたので、
        // その間に別の TIFF へ移ると、古い予約のページを新しい TIFF で開いた (0.680 のレビューの TIFF の予約タイマー)
        const fd = TiffPager.fileData;
        if (w >= 0 && w !== TiffPager.index && !isPreviewStale(token)) setTimeout(() => { if (!isPreviewStale(token) && TiffPager.fileData === fd) TiffPager.go(w); }, 0);
      }
    }
  },
  // 指定のページへ移る。読み途中なら頼まれたページを覚えて後で移る
  async go(i: number) {
    if (!TiffPager.fileData || i < 0 || i >= TiffPager.count) return;
    if (TiffPager.busy) { TiffPager.want = i; PageBar.update(); return; }   // 【変更 0.461】捨てずに覚える
    if (i === TiffPager.index) return;
    const token = AppState.previewToken;
    const keep = { ...AppState.imgState };
    const was = AppState.imgState, sig = JSON.stringify(keep);
    const loaded = await TiffPager.load(TiffPager.fileData, i, document.getElementById('view-image') as HTMLImageElement, token);
    if (loaded && !isPreviewStale(token)) {
      // 【変更 0.780】読み込みを待つ間に拡大・移動・回転されていれば、その新しい状態を残す (古い控えで上書きしない)。
      // 0.759 までは無条件に控えを書き戻し、待つ間の操作が消えた (0.680 のレビューの TIFF のページ切り替え中の画像の操作)
      if (AppState.imgState === was && JSON.stringify(AppState.imgState) === sig) AppState.imgState = keep;
      ImageView.apply();
      ImageView.refit();   // 【追加 0.215】縦横の比が違うページでも合わせ直す
    }
  }
};

// =================================================================================================
// 【追加 0.132】PageBar へ渡す供給側の実装 (TiffPageSource)
//
// TiffPager は count/index を「フィールド」として持っていて他からも参照される
// (属性パネルの「ページ数」など)。PageBar が求めるのは同名の「メソッド」なので、
// 直接生やすと衝突する。薄い変換役を挟んで既存のフィールドはそのまま残す。
// =================================================================================================
export const TiffPageSource = {
  count: () => TiffPager.count,
  // 【変更 0.463】頼まれたページ → 展開中のページ → 表示中のページ の順に、送りの起点にする
  index: () => TiffPager.want >= 0 ? TiffPager.want : TiffPager.loading >= 0 ? TiffPager.loading : TiffPager.index,   // 【変更 0.461】頼まれているページから数える
  // 0.131 までの表示と同じ文字にしてある (畳んだ状態の見え方を変えない)
  label: (i: number) => String(i + 1),   // 【変更 0.462】「1 / 3」をやめた (帯の後ろの「/ 3」と総数が重なっていた)
  go: (i: number) => TiffPager.go(i)
};
