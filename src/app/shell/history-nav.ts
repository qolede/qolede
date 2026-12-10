import { devLog } from '../../common/ignore';   // 【追加 0.562】
import { pageEl } from '../base/prelude';
import { AppState } from '../base/app-state';
import { PdfPane } from '../formats/pdf/pdf-view';
import { OfficeView } from '../formats/office/office-view';
import { CadEmpty } from '../formats/cad/cad-empty';   // 【追加 0.902】【変更 0.1011】0.1010 までは shell/unsupported
import { TextView } from '../formats/text/text-view';
import { PointView } from '../formats/points/point-view';   // 【追加 0.503】
import { GridView } from '../formats/geo/grid-view';   // 【追加 0.958】.xyz の段彩
import { EpubView } from '../formats/ebook/epub-view';   // 【追加 0.1140】
import { showPreview } from './show-preview';
import { TreeMode } from '../delivery/class-tree';
import { NavScope, treeNeighborIndex } from './navigation';
import { LayerPanel, currentViewKind } from './layer-page-bars';
import { Gallery, ImageView } from './gallery';
import { TouchUi } from './touch-ui';
import { StatusBar } from './status-bar';
import { GeoOverlay } from '../formats/geo/geo-overlay';   // 【追加 0.964】地図を開いているときは地図を拡大縮小する
// =================================================================================================
// ナビゲーション状態(ツールバーのボタン活性・◀▶の表示)
// =================================================================================================
export function parentFolderId(id: string): string | null {
  if (!id || id === 'root') return null;
  // 【修正 0.103】まず表示中のツリーの親子関係を見る。ツリーに無い
  // (=表示対象外の)ものだけ、従来どおり id 文字列から推測する。
  if (TreeMode.parentIds?.has(id)) {
    return TreeMode.parentIds.get(id) ?? null;
  }
  const i = id.lastIndexOf('/');
  return i > 0 ? id.slice(0, i) : 'root';
}

export function goToId(id: string) {
  if (!id) return;
  const idx = AppState.fileIdMap.get(id) ?? -1;
  if (idx >= 0) showPreview(idx);
}

export function goUp() {
  const f = AppState.files[AppState.currentIndex];
  if (!f) return;
  const pid = parentFolderId(f.id);
  if (pid) goToId(pid);
}

export function goRoot() { goToId('root'); }

// 【変更 0.137】◀ ▶ の帯を淡くするかどうかも、移動先と同じ基準で決める。
// ここだけ AppState.files 順のままだと、押しても動かない帯が
// 押せるように見えたり、その逆が起きる。
export function hasPrevFile() {
  const sc = NavScope.neighbor(-1);   // 【追加 0.202】
  if (sc !== undefined) return sc >= 0;
  const t = treeNeighborIndex(-1);
  if (t !== undefined) return t >= 0;
  return AppState.currentIndex - 1 >= 0;
}

export function hasNextFile() {
  const sc = NavScope.neighbor(1);   // 【追加 0.202】
  if (sc !== undefined) return sc >= 0;
  const t = treeNeighborIndex(1);
  if (t !== undefined) return t >= 0;
  return AppState.currentIndex + 1 < AppState.files.length;
}

CadEmpty.onChange = () => updateNavState();   // 【追加 0.902】シートを替えて案内が出た・消えたときに、操作盤を合わせ直す
export function updateNavState() {
  const f = AppState.files[AppState.currentIndex];
  const up = document.getElementById('tb-up') as HTMLButtonElement;
  const root = document.getElementById('tb-root') as HTMLButtonElement;
  if (up) up.disabled = !f || !parentFolderId(f.id);
  if (root) root.disabled = !f || f.id === 'root';
  pageEl('zone-left').classList.toggle('disabled', !hasPrevFile());
  pageEl('zone-right').classList.toggle('disabled', !hasNextFile());
  const kind = currentViewKind();
  // 【修正 0.902】図面は、読めて図形があるときだけ。文字は、表示できているときだけ。0.901 までは、図面の読み込みに失敗した後・
  // 図形が 1 つも無い図面でも、案内の文の下に拡大・縮小のボタンが残った (0.877 のレビューの U9)
  const R = window.currentCadRenderer;
  const cadOk = kind === 'cad' && !!R && !!R.doc && !CadEmpty.isEmpty(R);
  const textOk = kind === 'text' && TextView.active;
  // 【修正 0.1891】点群 (LAS・E57・PLY など) とグリッドも、出せているときは押せるようにする。0.1890 までは入っておらず、ツールバーと
  // 右下の操作盤の拡大・縮小・全体が押せなかった (キーの + − 0 は効いた。行き先の ViewCmd は 0.503 から点群・グリッドに向けてある)
  const pointsOk = kind === 'points' && (!!PointView.ps || !!GridView.host);
  const zoomable = (cadOk || kind === 'image' || (kind === 'office' && !!OfficeView.content) || textOk || (kind === 'ebook' && !!EpubView.book) ||   // 【変更 0.1140】EPUB (文字の大きさ)
    pointsOk || !!PdfPane.session?.pdf);   // 【変更 0.178】office を加えた
  ['tb-fit-both', 'tb-fit-width', 'tb-fit-height', 'tb-zoom-in', 'tb-zoom-out', 'tb-zoom-100'].forEach(id => {
    const b: any = document.getElementById(id);
    if (b) b.disabled = !zoomable;
  });
  ['tb-cols-dec', 'tb-cols-inc'].forEach(id => {
    const b: any = document.getElementById(id);
    if (b) b.disabled = (kind !== 'gallery');
  });
  const lb = document.getElementById('layer-toggle-btn') as HTMLButtonElement;
  if (lb) {
    lb.disabled = !LayerPanel.available();   // 【変更 0.195】レイヤー化工事写真も
    // 【追加 0.1061】PDF のしおりを出せるときは、同じボタンを「しおり」にする (L キーも同じ)
    const ol = LayerPanel.outline();
    const label = ol ? 'しおり' : 'レイヤ';
    if (lb.textContent !== label) { lb.textContent = label; lb.title = ol ? 'PDF のしおり (目次) を表示 / 隠す (L)' : 'レイヤを表示 / 隠す (L)'; }
    if (LayerPanel.open && !LayerPanel.available()) LayerPanel.hide();
  }
  if (kind === 'gallery') Gallery.reflow();   // 【変更 0.939】列数が変わったら一覧も描き直す (レビュー D2。0.938 までは apply)
  // 【追加 0.104】選択が変わるたびにステータスバーを更新する。
  try { StatusBar.update(); } catch (e) { devLog('StatusBar.update', e); }
  // 【追加 0.194】右下の操作盤・パンくず・引き出し式のツリー
  try { TouchUi.refresh(); } catch (e) { devLog('TouchUi.refresh', e); }
}

// =================================================================================================
// 表示倍率コマンド(ツールバー・キーボード共通の入口)
// =================================================================================================
// 【変更 0.964】地図 (写真地図・地図に重ねる) を開いている間は、拡大・縮小・全体を地図に向け、回転と原寸は何もしない。0.963 は隠れた図面・
// 写真を拡大・回転し、地図を閉じると違う見え方に戻った (0.963 のレビュー U-8)
const geoMap = () => GeoOverlay.isOpen ? GeoOverlay.map : null;
export const ViewCmd = {
  fit(mode: string) {
    if (geoMap()) { GeoOverlay.fit(true); return; }
    if (PdfPane.session) { PdfPane.fit(mode); return; }
    const kind = currentViewKind();
    if (kind === 'cad' && window.currentCadRenderer) window.currentCadRenderer.fitToScreen(mode);
    else if (kind === 'image') ImageView.fit(mode);
    else if (kind === 'office') OfficeView.fit(mode);   // 【追加 0.178】
    else if (kind === 'text') TextView.fit(mode);       // 【追加 0.179】
    else if (kind === 'points') (GridView.host ? GridView : PointView).fit();        // 【追加 0.503】
    else if (kind === 'ebook') EpubView.fit();   // 【追加 0.1140】文字の大きさを元に
  },
  zoom(factor: number) {
    const gm = geoMap();
    if (gm) { if (factor > 1) gm.zoomIn(); else if (factor < 1) gm.zoomOut(); return; }
    if (PdfPane.session) { PdfPane.zoom(factor); return; }
    const kind = currentViewKind();
    if (kind === 'cad' && window.currentCadRenderer) window.currentCadRenderer.zoomBy(factor);
    else if (kind === 'image') ImageView.zoomBy(factor);
    else if (kind === 'office') OfficeView.zoomBy(factor);   // 【追加 0.178】
    else if (kind === 'text') TextView.zoomBy(factor);       // 【追加 0.179】文字の大きさ
    else if (kind === 'points') (GridView.host ? GridView : PointView).zoomBy(factor);    // 【追加 0.503】
    else if (kind === 'ebook') EpubView.zoomBy(factor);   // 【追加 0.1140】文字の大きさ
  },
  // 【追加 0.213】表示を 90 度ずつ回す (d = 90 で右へ、-90 で左へ)。写真・画像・図面・PDF (PDFium) だけ
  rotate(d: number) {
    if (geoMap()) return;
    if (PdfPane.session) { PdfPane.rotateBy(d); TouchUi.updateReadout && TouchUi.updateReadout(); return; }
    const kind = currentViewKind();
    if (kind === 'cad' && window.currentCadRenderer) window.currentCadRenderer.rotateBy(d);
    else if (kind === 'image' && ImageView.el && ImageView.el.getAttribute('src')) ImageView.rotateBy(d);
    else return;
    if (TouchUi.updateReadout) TouchUi.updateReadout();
  },
  // 今の表示の回転 (度)。回せない表示では null
  rotation() {
    if (geoMap()) return null;
    const s = PdfPane.session;
    if (s) return s.pdf ? (s.rot || 0) : null;
    const kind = currentViewKind();
    if (kind === 'cad') return window.currentCadRenderer?.doc && !CadEmpty.isEmpty(window.currentCadRenderer) ? window.currentCadRenderer.rot : null;   // 【変更 0.902】図形の無い図面では回転も出さない
    if (kind === 'image') return ImageView.el?.getAttribute('src') ? ((AppState.imgState as any).rot || 0) : null;
    return null;
  },
  actual() {
    if (geoMap()) return;
    if (PdfPane.session) { PdfPane.actual(); return; }
    const kind = currentViewKind();
    if (kind === 'cad' && window.currentCadRenderer) window.currentCadRenderer.zoomActualSize();
    else if (kind === 'image') {
      // 【修正 0.514】写真の「100% (等倍)」は、画像の 1 画素を画面の 1 画素 (CSS) で出す。0.513 までは全体に合わせていた
      // (ボタンの名前と動きが違っていた。UI改善提案_Qolede0455 の 9.1・UI操作設計提案_0454 の 10.1)
      const r = ImageView.renderedSize(), nw = ImageView.el ? ImageView.el.naturalWidth : 0;
      AppState.imgState.scale = nw > 0 && r.w > 0 ? nw / r.w : ImageView.fitScale('both');
      (AppState.imgState as any).fit = null; AppState.imgState.tx = 0; AppState.imgState.ty = 0; ImageView.apply();
    }
    else if (kind === 'office') OfficeView.setZoom(1);   // 【追加 0.178】
    else if (kind === 'text') TextView.actual();         // 【追加 0.179】
    else if (kind === 'points') (GridView.host ? GridView : PointView).fit();         // 【追加 0.503】
    else if (kind === 'ebook') EpubView.actual();   // 【追加 0.1140】
  }
};
// 【変更 0.408】履歴の ← → のボタン。0.407 までは 02-app-state にあった
// -------------------------------------------------------------------------------------------------
export const btnBack = document.getElementById('btn-back') as HTMLButtonElement;
export const btnForward = document.getElementById('btn-forward') as HTMLButtonElement;
// -------------------------------------------------------------------------------------------------
export function updateHistoryButtons() {
  btnBack.disabled = AppState.historyPointer <= 0;
  btnForward.disabled = AppState.historyPointer >= AppState.history.length - 1;
}
