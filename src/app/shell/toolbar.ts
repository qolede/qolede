import { initModal, modalHide, modalShow, pageEl } from '../base/prelude';
import { AppState } from '../base/app-state';   // 【追加 0.979】ヘルプで、開いているファイルの種類の説明を開いておく
import { ToolbarSize, ViewTheme, WheelZoomDir } from '../base/view-prefs';   // 【変更 0.444】0.443 までは 00-prelude から
import { TreeMode } from '../delivery/class-tree';
import { navNext, navPrev } from './navigation';
import { TreeView } from './tree-view';
import { LayerPanel } from './layer-page-bars';
import { Gallery } from './gallery';
import { ViewCmd, goRoot, goUp } from './history-nav';
import { GeoOverlay } from '../formats/geo/geo-overlay';   // 【追加 0.955】
import { ShpView } from '../formats/geo/shapefile-view';   // 【追加 0.972】
import { Jww25dView } from '../formats/cad/jww-25d-view';   // 【追加 0.4303】Jw_cad の 2.5D の立体
import { keepOwnKeys } from '../../common/text/html';   // 【追加 0.2281】Enter・Space を画面の共通キーに渡さない (48 回目のレビュー RF1)
// =================================================================================================
// ツールパレットの配線
// =================================================================================================
export function initToolbar() {
  const on = (id: string, fn: (e: MouseEvent) => void) => {   // 要素があれば、押したときの処理を付ける
    const el = document.getElementById(id);
    if (el) el.addEventListener('click', fn);
  };
  on('tb-root', goRoot);
  on('tb-up', goUp);
  on('tb-mode-folder', () => TreeMode.apply('folder'));   // 【v0.95】
  on('tb-mode-group', () => TreeMode.apply('group'));     // 【v0.95】
  on('tb-help', toggleHelp);
  { const oh = document.getElementById('overlay-help'); if (oh) initModal(oh, helpIsOpen, toggleHelp); }   // 【追加 0.1245】<dialog>
  // 【追加 0.107】ヘルプの閉じるボタン (旧 onclick="toggleHelp()")
  const hc = document.getElementById('help-close');
  if (hc) {
    hc.addEventListener('click', toggleHelp);
    hc.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();   // 【修正 0.185】Space が全体のキー操作 (次のファイルへ) にも届いていた
        toggleHelp();
      }
    });
  }
  on('tb-bg-white', () => ViewTheme.apply('white'));
  on('tb-bg-black', () => ViewTheme.apply('black'));
  on('tb-bg-system', () => ViewTheme.apply('system'));   // 【追加 0.223】
  on('tb-cols-dec', () => Gallery.step(-1)); // 1行あたりの枚数を減らす
  on('tb-cols-inc', () => Gallery.step(+1)); // 1行あたりの枚数を増やす
  on('tb-fit-both', () => ViewCmd.fit('both'));
  on('tb-fit-width', () => ViewCmd.fit('width'));
  on('tb-fit-height', () => ViewCmd.fit('height'));
  on('tb-zoom-in', () => ViewCmd.zoom(1.25));
  on('tb-zoom-out', () => ViewCmd.zoom(1 / 1.25));
  on('tb-zoom-100', () => ViewCmd.actual());
  on('tb-wheel-zoom-dir', () => WheelZoomDir.toggle());
  // 【追加 0.172】ツールバーの大きさ
  const ts = document.getElementById('sb-toolbar-size') as HTMLSelectElement;
  if (ts) ts.addEventListener('change', () => ToolbarSize.apply(Number(ts.value)));

  pageEl('attr-toggle-btn').addEventListener('click', function() {   // 属性の欄を出す・隠す
    this.classList.toggle('active');
    pageEl('overlay-attr').classList.toggle('show');
  });
  pageEl('layer-toggle-btn').addEventListener('click', () => LayerPanel.toggle());
  document.getElementById('tb-geo-map')?.addEventListener('click', () => GeoOverlay.toggle());   // 【追加 0.955】(試験の簡単なページには無い)
  document.getElementById('tb-shp-3d')?.addEventListener('click', () => ShpView.toggle3d());   // 【追加 0.972】Z 付きの Shapefile の 3D
  document.getElementById('tb-jww25d')?.addEventListener('click', () => Jww25dView.toggle());   // 【追加 0.4303】Jw_cad の 2.5D の立体
  pageEl('fullscreen-btn').addEventListener('click', () => {
    if (!document.fullscreenElement) document.body.requestFullscreen().catch(err => console.error(err));
    else document.exitFullscreen();
  });

  // ---- ツリー検索 ----
  const si = document.getElementById('tb-search') as HTMLInputElement;
  const sc = pageEl('tb-search-clear');
  let composing = false;
  const run = () => {   // 今の文字でツリーを絞り込む
    if (composing) return;
    sc.hidden = !si.value.length;   // 【変更 0.3755】hidden で出し入れ (K5)
    if (TreeView.rootEl) TreeView.filter(si.value);
  };
  // 【性能改善 0.120】TreeView.filter() はツリー全ノードを舐める処理で、
  // 他の入力(ウィンドウリサイズ・サムネイル再生成など)は既にデバウンス
  // されているのに、これだけキー入力のたび同期的に走っていた。件数の
  // 多い成果品では速く入力するたびに引っかかりが出るため、入力中は
  // 少し待ってからまとめて絞り込む。IME確定・クリア操作は従来どおり
  // 即時に反映する。
  let filterTimer: ReturnType<typeof setTimeout> | null = null;
  const runDebounced = () => {   // 少し待ってから絞り込む (続けて打つ間は待つ)
    if (composing) return;
    sc.hidden = !si.value.length;
    clearTimeout(filterTimer);
    // 【変更 0.786】実行の直前にも変換中でないかを見る (0.701 のレビューの検索欄 IME 変換中の予約処理)
    filterTimer = setTimeout(() => { if (!composing && TreeView.rootEl) TreeView.filter(si.value); }, 150);
  };
  // 【変更 0.786】変換が始まったら、変換前の入力で予約した検索を取り消す。0.766 までは予約が残り、150 ms 後に変換中の
  // 未確定の文字で絞り込んだ (0.701 のレビューの検索欄 IME 変換中の予約処理)。確定したら compositionend で探す
  si.addEventListener('compositionstart', () => { composing = true; clearTimeout(filterTimer); });
  si.addEventListener('compositionend', () => { composing = false; clearTimeout(filterTimer); run(); });
  si.addEventListener('input', runDebounced);
  // 【追加 0.1045】Enter で、合ったファイルが 1 つならそれを開き、2 つ以上なら「検索結果を表示」と同じにする (使う人の目で通しで使った確認_1011 の #11)
  si.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || composing || e.isComposing) return;
    e.preventDefault(); e.stopPropagation();
    clearTimeout(filterTimer);
    if (!TreeView.rootEl || (!si.value.trim() && !TreeView.kindFilter)) return;
    TreeView.filter(si.value);
    const ids = TreeView.nodes.filter(n => n.match && !n.isFolder && !n.isGroup && !n.hasKids).map(n => n.id);
    if (ids.length === 1) TreeView._open(ids[0]);
    else if (ids.length > 1) document.getElementById('search-show-results')?.click();
  });
  sc.addEventListener('click', () => { si.value = ''; clearTimeout(filterTimer); run(); si.focus(); });
  // ボタン本来のEnter/Space操作を、閲覧用ショートカットへ渡さない。
  keepOwnKeys(sc);

  // ---- 【追加 0.838】形式で絞る・名前の合ったフォルダの中も出す (改良案 U3)。押した状態は TouchUi.updateSearchState が合わせる ----
  const wrap = si.closest('.tb-group');
  if (wrap) {
    const kinds = document.createElement('div');
    kinds.id = 'search-kinds';
    kinds.setAttribute('role', 'group');
    kinds.setAttribute('aria-label', '形式で絞る');
    const keys = [''].concat(Object.keys(TreeView.KINDS));
    for (const k of keys) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tb-btn search-kind';
      btn.dataset.kind = k;
      btn.setAttribute('aria-pressed', String(k === ''));
      btn.textContent = k ? TreeView.KINDS[k].label : 'すべて';
      btn.title = k ? TreeView.KINDS[k].label + 'だけをツリーに出す (名前の検索と一緒に使える)' : '形式で絞らない';
      btn.addEventListener('click', () => {
        TreeView.kindFilter = k;
        clearTimeout(filterTimer);
        if (TreeView.rootEl) TreeView.filter(si.value);
      });
      kinds.appendChild(btn);
    }
    const deep = document.createElement('label');
    deep.className = 'search-deep';
    deep.title = 'オンにすると、名前が合ったフォルダ・分類 (工種・区分など) の下のファイルもすべて結果に入れます。形式と組み合わせると「○○工区の写真だけ」を出せます';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.id = 'search-deep';
    deep.append(box, ' 名前が合ったフォルダ・分類は中も出す');
    box.addEventListener('change', () => {
      TreeView.deepMatch = box.checked;
      if (TreeView.rootEl && TreeView.filterText) TreeView.filter(si.value);
    });
    // 【追加 0.1060】管理項目の値でも探す (既定は入)。工種・撮影箇所・発議事項・発議者・日付・図面名などの値で当たったファイルは、
    // 行の後ろに「項目名: 値」を小さく出す
    const byField = document.createElement('label');
    byField.className = 'search-deep search-field';
    byField.title = 'オンにすると、管理ファイル (PHOTO.XML・MEET.XML など) に書かれた項目の値 (工種・撮影箇所・発議事項・日付など) でもファイルを探します';
    const fbox = document.createElement('input');
    fbox.type = 'checkbox';
    fbox.id = 'search-field';
    fbox.checked = TreeView.fieldMatch;
    byField.append(fbox, ' 管理項目の値でも探す');
    fbox.addEventListener('change', () => {
      TreeView.fieldMatch = fbox.checked;
      if (TreeView.rootEl && TreeView.filterText) TreeView.filter(si.value);
    });
    for (const el of [kinds, deep, byField] as HTMLElement[]) {
      keepOwnKeys(el);
      wrap.appendChild(el);
    }
  }

  // ---- ◀▶ (矢印そのものだけがクリック対象) ----
  pageEl('nav-prev').addEventListener('click', (e) => { e.stopPropagation(); navPrev(); });
  pageEl('nav-next').addEventListener('click', (e) => { e.stopPropagation(); navNext(); });
}

// =================================================================================================
// ツリーのツールチップ(属性のプレビュー)
// =================================================================================================
export const tooltip = pageEl('custom-tooltip');
// 【変更 0.408】ヘルプの表示の切り替え。0.407 までは 02-app-state にあった
// 【変更 0.903】開くときにフォーカスを「×」へ移し、閉じるときに元の所へ戻す (信憑性確認の一覧と同じ。0.877 のレビューの K2)。
// 0.902 まではフォーカスが幕の裏に残り、Tab を押すと見えない所 (裏のパンくずなど) に止まった
let helpBackFocus: HTMLElement | null = null;
export function helpIsOpen() {   // 使い方の窓が開いているか
  const el = document.getElementById('overlay-help');
  return !!el && el.style.display === 'flex';
}
// 【追加 0.979】ファイル名から、ヘルプの「ファイルの種類ごとの説明」のどれを開くか (04-app-screen の data-help-kind)
function helpKindsOf(name: string): string[] {
  const ext = (/\.([^./\\]+)$/.exec(String(name || '').toLowerCase()) || [])[1] || '';
  if (ext === 'pdf') return ['pdf'];
  if (/^(dvi|tex|ltx|latex|mml|mathml)$/.test(ext)) return ['tex'];   // 【追加 0.12371】
  if (/^(txt|csv|tsv|log|md|markdown)$/.test(ext)) return ['text'];
  if (ext === 'xml') return ['xml', 'landxml'];
  if (/^(json|yaml|yml)$/.test(ext)) return ['xml'];
  if (/^(geojson|topojson|kml|kmz|gml)$/.test(ext)) return ['map'];   // 【変更 0.1116】topojson
  if (/^(xlsx|xlsm|xls|docx|docm|doc|pptx|pptm|ppt|jhd|jhdc|jhtc|jbh|jah|jsh|jsd|jst|jac|wk1|wks|wj2|wk3|wj3|wk4|wt4|wj4|123)$/.test(ext)) return ['office'];
  if (ext === 'rtf') return ['rtf'];
  if (/^f?od[a-z]$|^ot[a-z]$/.test(ext)) return ['odf'];
  if (/^(jtd|jtt|jtdc|jttc|jfw|jvw|jxw|jsw|jaw|jtw|jbw|juw)$/.test(ext)) return ['jtd'];
  return [];
}
// 使い方の窓を開く・閉じる (閉じたらフォーカスを戻す)
export function toggleHelp() {
  const el = pageEl('overlay-help');
  const open = el.style.display !== 'flex';
  if (open) helpBackFocus = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
  el.style.display = open ? 'flex' : 'none';
  if (open) modalShow(el); else modalHide(el);   // 【追加 0.1245】<dialog> を最前面に (裏は操作できない)
  if (open) {
    // 【追加 0.979】開いているファイルの種類の説明だけを開いた状態にする (ほかは畳む)
    const kinds = helpKindsOf(AppState.files[AppState.currentIndex]?.name || '');
    // 【変更 0.3752】種類ごとの説明は <details name="help-kind"> で 1 つ開くとほかが閉じるので、開くのは先頭の種類だけ (XML は「JSON / YAML / XML」。
    // 0.3751 までは LandXML の説明も一緒に開いた)。困ったときの 5 つ (name="help-trouble") は畳む
    el.querySelectorAll<HTMLDetailsElement>('details.help-kind').forEach(d => { d.open = !!kinds[0] && d.dataset.helpKind === kinds[0]; });
    const c = document.getElementById('help-close');
    if (c) c.focus();
    return;
  }
  const b = helpBackFocus;
  helpBackFocus = null;
  if (b?.isConnected && typeof b.focus === 'function') b.focus();
}
