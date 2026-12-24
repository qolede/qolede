// =================================================================================================
// 【追加 0.2662】DocuWorks の文書 (.xdw)・バインダー (.xbd) の表示。
//   ・1 ページを 1 枚の絵 (PNG) にして、写真・TIFF と同じ画像の表示 (拡大・移動・回転・印刷) に出す。
//     ページ送りは下の帯 (PageBar)。多ページの TIFF と同じく「1 ページ = 1 枚」で、ページを替えても拡大率を保つ。
//   ・絵は 250 dpi (XDW_PAGE_DPI) で描き、画素の数が上限 (XDW_PAGE_PIXELS) を超えるページは縮めて描く。
//   ・バインダーは帯の選択肢に文書名を添える。原本・署名・バインダーの文書は属性の欄 (shell/file-info) に出す。
//   ・縮小画像は 1 ページ目を小さく描く (Xdw.toBlob の maxSide)。
//   ・画面の部品 (画像の表示・ページ送りの帯・案内) は呼び手 (shell/preview-strategies) が XdwUi で渡す。ここから shell を読むと
//     読み合い (回り込み) が増えるため (tools/deps-baseline.json)。
// =================================================================================================
import { failText } from '../../../common/errors';
import { XDW_PAGE_DPI, XDW_PAGE_PIXELS } from '../../../common/limits';
import { AppState, createTrackedObjectURL, revokePreviewUrl } from '../../base/app-state';
import { fileOf } from '../../base/file-rec';
import type { FileRec } from '../../base/file-rec';
import { xdwBitmaps, xdwPaint } from './xdw-paint';
import { isXdwName, xdwInfo, xdwPage } from './xdw-read';
import type { XdwInfo } from './xdw-read';

const UNIT_PER_INCH = 2540;   // 1/100 mm で 1 インチ

/** 絵の大きさ (画素) を決める。maxSide があれば長い辺をそれ以下に */
export function xdwPixelSize(w: number, h: number, maxSide?: number): { k: number; pw: number; ph: number } {
  let k = XDW_PAGE_DPI / UNIT_PER_INCH;
  if (maxSide) k = Math.min(k, maxSide / Math.max(w, h, 1));
  if (w * h * k * k > XDW_PAGE_PIXELS) k = Math.sqrt(XDW_PAGE_PIXELS / (w * h));
  return { k, pw: Math.max(1, Math.round(w * k)), ph: Math.max(1, Math.round(h * k)) };
}

export const XdwPage = {
  isName: isXdwName,
  /** page 番 (0 から) のページを PNG にする。stale が真を返したら途中で止める (null) */
  async toBlob(file: Blob, o: { page?: number; maxSide?: number; stale?: () => boolean } = {}): Promise<{ blob: Blob; info: XdwInfo; w: number; h: number } | null> {
    const { info, page } = await xdwPage(file, o.page || 0);
    if (o.stale && o.stale()) return null;
    const imgs = await xdwBitmaps(page);
    try {
      if (o.stale && o.stale()) return null;
      const { k, pw, ph } = xdwPixelSize(page.d.w, page.d.h, o.maxSide);
      const cv = document.createElement('canvas');
      cv.width = pw; cv.height = ph;
      const ctx = cv.getContext('2d');
      if (!ctx) throw new Error('canvas が使えません');
      xdwPaint(ctx, page.d, imgs, k);
      const blob = await new Promise<Blob | null>(r => cv.toBlob(r, 'image/png'));
      cv.width = cv.height = 0;
      if (!blob) throw new Error('ページの絵を作れませんでした');
      return { blob, info, w: pw, h: ph };
    } finally {
      for (const b of imgs) if (b) b.close();
    }
  },
};

/** 画面の部品 (呼び手が渡す) */
export interface XdwUi {
  img: HTMLImageElement;
  endHold(): void; isHolding(): boolean;   // 前の写真を残す表示 (ImageHold)
  attachBar(): void; updateBar(): void; barIsMine(): boolean;   // ページ送りの帯 (PageBar)
  fail(msg: string): void;   // 案内を出す (showUnsupported)
}
const isStale = (token: number) => token !== AppState.previewToken;   // formats/pdf の isPreviewStale と同じ

export const XdwPager = {
  fileData: null as FileRec | null, index: 0, count: 0, info: null as XdwInfo | null, size: null as { w: number; h: number } | null,
  busy: false, request: 0, want: -1, loading: -1,
  ui: null as XdwUi | null,
  /** 拡大の状態を当て直し、ページに合わせ直す (shell/gallery の ImageView が入れる。ここから gallery を読むと読み合いになるため) */
  refit: null as (() => void) | null,
  // DocuWorks の 1 ページを画像にして出す (読み途中に次を頼まれたら前の結果は捨てる)
  async load(fileData: FileRec, pageIndex: number, ui: XdwUi, token = AppState.previewToken): Promise<boolean> {
    XdwPager.ui = ui;
    const viewImageEl = ui.img;
    const isPreviewStale = isStale;
    const request = ++XdwPager.request;
    // この描画が古くなったか (別のファイルに移った、または後から次の描画を頼んだ)
    const stale = () => isPreviewStale(token) || request !== XdwPager.request;
    if (XdwPager.fileData !== fileData) { XdwPager.info = null; XdwPager.count = 0; XdwPager.size = null; }
    XdwPager.busy = true;
    XdwPager.loading = pageIndex;
    XdwPager.fileData = fileData;
    try {
      const file = fileOf(fileData);
      if (!XdwPager.info) {
        const info = await xdwInfo(file);
        if (stale()) return false;
        if (!info.pages.length) throw new Error('ページがありません');
        XdwPager.info = info; XdwPager.count = info.pages.length;
      }
      const r = await XdwPage.toBlob(file, { page: pageIndex, stale });
      if (!r || stale()) return false;
      const url = createTrackedObjectURL(r.blob);
      const oldUrl = AppState.previewUrl;
      AppState.previewUrl = url;
      XdwPager.index = pageIndex;
      XdwPager.size = { w: r.w, h: r.h };
      viewImageEl.src = url;
      viewImageEl.style.display = 'block';
      ui.endHold();
      if (oldUrl && oldUrl !== url) revokePreviewUrl(oldUrl);
      ui.attachBar();
      return true;
    } catch (e: any) {
      if (stale() || (e && e.name === 'AbortError')) return false;
      console.warn('DocuWorks:', e);
      if (viewImageEl.style.display !== 'block' || ui.isHolding() || XdwPager.index !== pageIndex) {
        ui.endHold();
        viewImageEl.style.display = 'none';
        viewImageEl.removeAttribute('src');
        if (AppState.previewUrl) revokePreviewUrl(AppState.previewUrl);
        AppState.previewUrl = null;
        ui.fail(failText('この DocuWorks 文書', e));
      }
      return false;
    } finally {
      if (request === XdwPager.request) {
        XdwPager.busy = false;
        XdwPager.loading = -1;
        const w = XdwPager.want;
        XdwPager.want = -1;
        if (ui.barIsMine()) ui.updateBar();
        const fd = XdwPager.fileData;
        if (w >= 0 && w !== XdwPager.index && !isPreviewStale(token)) setTimeout(() => { if (!isPreviewStale(token) && XdwPager.fileData === fd) void XdwPager.go(w); }, 0);
      }
    }
  },
  async go(i: number) {   // i 番目のページへ移る
    if (!XdwPager.fileData || i < 0 || i >= XdwPager.count) return;
    const ui = XdwPager.ui;
    if (!ui) return;
    if (XdwPager.busy) { XdwPager.want = i; ui.updateBar(); return; }
    if (i === XdwPager.index) return;
    const token = AppState.previewToken;
    const keep = { ...AppState.imgState };
    const was = AppState.imgState, sig = JSON.stringify(keep);
    const loaded = await XdwPager.load(XdwPager.fileData, i, ui, token);
    if (loaded && !isStale(token)) {
      if (AppState.imgState === was && JSON.stringify(AppState.imgState) === sig) AppState.imgState = keep;
      if (XdwPager.refit) XdwPager.refit();   // 縦横の向きが違うページでも合わせ直す
    }
  },
  /** i 番のページが入っているバインダーの文書 (バインダーでなければ null) */
  docOf(i: number) {
    const b = XdwPager.info && XdwPager.info.binder;
    if (!b) return null;
    let hit = null;
    for (const d of b.docs) if (d.first_page <= i) hit = d;
    return hit;
  },
};

export const XdwPageSource = {
  count: () => XdwPager.count,
  index: () => XdwPager.want >= 0 ? XdwPager.want : XdwPager.loading >= 0 ? XdwPager.loading : XdwPager.index,
  label: (i: number) => { const d = XdwPager.docOf(i); return d ? (i + 1) + ' (' + (d.name || '名前なし') + ' ' + (i - d.first_page + 1) + ')' : String(i + 1); },
  go: (i: number) => XdwPager.go(i),
};
