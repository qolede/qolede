// =================================================================================================
// 【追加 0.12341】DjVu の文書 (.djvu・.djv) の表示。作りは DocuWorks (formats/xdw/xdw-view) と同じ。
//   ・1 ページを 1 枚の絵 (PNG) にして、写真・TIFF と同じ画像の表示 (拡大・移動・回転・印刷) に出す。ページ送りは下の帯 (PageBar)。
//   ・絵は元の画素の大きさで出し、画素の数が上限 (DJVU_PAGE_PIXELS) を超えるページは縮める。
//   ・画面の部品は呼び手 (shell/preview-strategies) が DjvuUi で渡す (ここから shell を読むと読み合いになるため)。
// =================================================================================================
import { failText } from '../../../common/errors';
import { AppState, createTrackedObjectURL, revokePreviewUrl } from '../../base/app-state';
import { fileOf } from '../../base/file-rec';
import type { FileRec } from '../../base/file-rec';
import { djvuInfo, djvuPage, isDjvuName } from './djvu-read';
import type { DjvuPageInfo } from './djvu-read';
import { DjvuOff } from './djvu-offload';   // 【追加 0.12461】

export const DjvuPage = {
  isName: isDjvuName,
  /* ページの一覧 (【追加 0.12461】本体の外で読む。できなければ本体で) */
  info: async (file: Blob): Promise<DjvuPageInfo[]> => await DjvuOff.info(file) ?? djvuInfo(file),
  /* page 番 (0 から) のページを PNG にする。stale が真を返したら途中で止める (null) */
  async toBlob(file: Blob, o: { page?: number; maxSide?: number; stale?: () => boolean } = {}): Promise<{ blob: Blob; pages: DjvuPageInfo[]; w: number; h: number } | null> {
    const off = await DjvuOff.png(file, o.page || 0, o.maxSide || 0, o.stale);   // 【追加 0.12461】本体の外で描く (できなければ、下で前と同じく本体で描く)
    if (off === 'stale' || o.stale?.()) return null;
    if (off) return off;
    const { pages, image } = await djvuPage(file, o.page || 0, o.maxSide);
    if (o.stale?.()) return null;
    const cv = document.createElement('canvas');
    cv.width = image.w; cv.height = image.h;
    const ctx = cv.getContext('2d');
    if (!ctx) throw new Error('canvas が使えません');
    ctx.putImageData(new ImageData(new Uint8ClampedArray(image.rgba.buffer), image.w, image.h), 0, 0);
    const blob = await new Promise<Blob | null>(r => cv.toBlob(r, 'image/png'));
    cv.width = cv.height = 0;
    if (!blob) throw new Error('ページの絵を作れませんでした');
    return { blob, pages, w: image.w, h: image.h };
  },
};

/* 画面の部品 (呼び手が渡す) */
export interface DjvuUi {
  img: HTMLImageElement;
  endHold(): void; isHolding(): boolean;   // 前の写真を残す表示 (ImageHold)
  attachBar(): void; updateBar(): void; barIsMine(): boolean;   // ページ送りの帯 (PageBar)
  fail(msg: string): void;   // 案内を出す (showUnsupported)
  clearFail(): void;   // 案内を消す (壊れたページの次のページへ送ったとき)
}
const isStale = (token: number) => token !== AppState.previewToken;   // 別のファイルに移ったか

export const DjvuPager = {
  fileData: null as FileRec | null, index: 0, count: 0, pages: null as DjvuPageInfo[] | null, size: null as { w: number; h: number } | null,
  busy: false, request: 0, want: -1, loading: -1,
  ui: null as DjvuUi | null,
  /* 拡大の状態を当て直し、ページに合わせ直す (shell/gallery が入れる) */
  refit: null as (() => void) | null,
  // DjVu の 1 ページを画像にして出す (読み途中に次を頼まれたら前の結果は捨てる)
  async load(fileData: FileRec, pageIndex: number, ui: DjvuUi, token = AppState.previewToken): Promise<boolean> {
    DjvuPager.ui = ui;
    const request = ++DjvuPager.request;
    const stale = () => isStale(token) || request !== DjvuPager.request;   // この描画が古くなったか
    if (DjvuPager.fileData !== fileData) { DjvuPager.pages = null; DjvuPager.count = 0; DjvuPager.size = null; DjvuPager.want = -1; }
    DjvuPager.busy = true;
    DjvuPager.loading = pageIndex;
    DjvuPager.fileData = fileData;
    try {
      const file = fileOf(fileData);
      if (!DjvuPager.pages) {
        const pages = await DjvuPage.info(file);
        if (stale()) return false;
        DjvuPager.pages = pages; DjvuPager.count = pages.length;
      }
      const r = await DjvuPage.toBlob(file, { page: pageIndex, stale });
      if (!r || stale()) return false;
      const url = createTrackedObjectURL(r.blob);
      const oldUrl = AppState.previewUrl;
      AppState.previewUrl = url;
      DjvuPager.index = pageIndex;
      DjvuPager.size = { w: r.w, h: r.h };
      ui.img.src = url;
      ui.img.style.display = 'block';
      ui.endHold();
      ui.clearFail();
      if (oldUrl && oldUrl !== url) revokePreviewUrl(oldUrl);
      ui.attachBar();
      return true;
    } catch (e: any) {
      if (stale() || (e && e.name === 'AbortError')) return false;
      console.warn('DjVu:', e);
      ui.endHold();
      ui.img.style.display = 'none';
      ui.img.removeAttribute('src');
      if (AppState.previewUrl) revokePreviewUrl(AppState.previewUrl);
      AppState.previewUrl = null;
      DjvuPager.index = pageIndex;   // 壊れたページでも、帯からほかのページへ送れるように
      if (DjvuPager.count > 1) ui.attachBar();
      ui.fail(failText('この DjVu 文書', e));
      return false;
    } finally {
      if (request === DjvuPager.request) {
        DjvuPager.busy = false;
        DjvuPager.loading = -1;
        const w = DjvuPager.want;
        DjvuPager.want = -1;
        if (ui.barIsMine()) ui.updateBar();
        if (w >= 0 && w !== DjvuPager.index && !isStale(token)) setTimeout(() => { if (!isStale(token) && DjvuPager.fileData === fileData) void DjvuPager.go(w); }, 0);
      }
    }
  },
  async go(i: number) {   // i 番目のページへ移る
    const { fileData, ui } = DjvuPager;
    if (!fileData || !ui || i < 0 || i >= DjvuPager.count) return;
    if (DjvuPager.busy) { DjvuPager.want = i; ui.updateBar(); return; }
    if (i === DjvuPager.index) return;
    const token = AppState.previewToken;
    const keep = { ...AppState.imgState };
    const was = AppState.imgState, sig = JSON.stringify(keep);
    const loaded = await DjvuPager.load(fileData, i, ui, token);
    if (loaded && !isStale(token)) {
      if (AppState.imgState === was && JSON.stringify(AppState.imgState) === sig) AppState.imgState = keep;
      DjvuPager.refit?.();   // 縦横の向きが違うページでも合わせ直す
    }
  },
};

export const DjvuPageSource = {
  count: () => DjvuPager.count,
  index: () => DjvuPager.want >= 0 ? DjvuPager.want : DjvuPager.loading >= 0 ? DjvuPager.loading : DjvuPager.index,
  label: (i: number) => { const t = DjvuPager.pages?.[i]?.title; return t && t !== String(i + 1) ? (i + 1) + ' (' + t + ')' : String(i + 1); },
  go: (i: number) => DjvuPager.go(i),
};
