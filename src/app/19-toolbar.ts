import { pageEl } from './00-prelude';
import { ToolbarSize, ViewTheme, WheelZoomDir } from './00-view-prefs';   // 【変更 0.444】0.443 までは 00-prelude から
import { TreeMode } from './09-class-tree';
import { navNext, navPrev } from './12-navigation-refs';
import { TreeView } from './13-tree-view';
import { LayerPanel } from './16-layers-pages';
import { Gallery } from './17-image-gallery';
import { ViewCmd, goRoot, goUp } from './18-nav-status';
// =================================================================================================
// ツールパレットの配線
// =================================================================================================
export function initToolbar() {
  const on = (id: string, fn: (e: MouseEvent) => void) => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('click', fn);
  };
  on('tb-root', goRoot);
  on('tb-up', goUp);
  on('tb-mode-folder', () => TreeMode.apply('folder'));   // 【v0.95】
  on('tb-mode-group', () => TreeMode.apply('group'));     // 【v0.95】
  on('tb-help', toggleHelp);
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

  pageEl('attr-toggle-btn').addEventListener('click', function() {
    this.classList.toggle('active');
    pageEl('overlay-attr').classList.toggle('show');
  });
  pageEl('layer-toggle-btn').addEventListener('click', () => LayerPanel.toggle());
  pageEl('fullscreen-btn').addEventListener('click', () => {
    if (!document.fullscreenElement) document.body.requestFullscreen().catch(err => console.error(err));
    else document.exitFullscreen();
  });

  // ---- ツリー検索 ----
  const si = document.getElementById('tb-search') as HTMLInputElement;
  const sc = pageEl('tb-search-clear');
  let composing = false;
  const run = () => {
    if (composing) return;
    sc.style.display = si.value.length > 0 ? 'block' : 'none';
    if (TreeView.rootEl) TreeView.filter(si.value);
  };
  // 【性能改善 0.120】TreeView.filter() はツリー全ノードを舐める処理で、
  // 他の入力(ウィンドウリサイズ・サムネイル再生成など)は既にデバウンス
  // されているのに、これだけキー入力のたび同期的に走っていた。件数の
  // 多い成果品では速く入力するたびに引っかかりが出るため、入力中は
  // 少し待ってからまとめて絞り込む。IME確定・クリア操作は従来どおり
  // 即時に反映する。
  let filterTimer: ReturnType<typeof setTimeout> | null = null;
  const runDebounced = () => {
    if (composing) return;
    sc.style.display = si.value.length > 0 ? 'block' : 'none';
    clearTimeout(filterTimer);
    // 【変更 0.786】実行の直前にも変換中でないかを見る (0.701 のレビューの検索欄 IME 変換中の予約処理)
    filterTimer = setTimeout(() => { if (!composing && TreeView.rootEl) TreeView.filter(si.value); }, 150);
  };
  // 【変更 0.786】変換が始まったら、変換前の入力で予約した検索を取り消す。0.766 までは予約が残り、150 ms 後に変換中の
  // 未確定の文字で絞り込んだ (0.701 のレビューの検索欄 IME 変換中の予約処理)。確定したら compositionend で探す
  si.addEventListener('compositionstart', () => { composing = true; clearTimeout(filterTimer); });
  si.addEventListener('compositionend', () => { composing = false; clearTimeout(filterTimer); run(); });
  si.addEventListener('input', runDebounced);
  sc.addEventListener('click', () => { si.value = ''; clearTimeout(filterTimer); run(); si.focus(); });
  // ボタン本来のEnter/Space操作を、閲覧用ショートカットへ渡さない。
  sc.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') e.stopPropagation();
  });

  // ---- ◀▶ (矢印そのものだけがクリック対象) ----
  pageEl('nav-prev').addEventListener('click', (e) => { e.stopPropagation(); navPrev(); });
  pageEl('nav-next').addEventListener('click', (e) => { e.stopPropagation(); navNext(); });
}

// =================================================================================================
// ツリーのツールチップ(属性のプレビュー)
// =================================================================================================
export const tooltip = pageEl('custom-tooltip');
// 【変更 0.408】ヘルプの表示の切り替え。0.407 までは 02-app-state にあった
export function toggleHelp() {
  const el = pageEl('overlay-help');
  el.style.display = (el.style.display === 'flex') ? 'none' : 'flex';
}
