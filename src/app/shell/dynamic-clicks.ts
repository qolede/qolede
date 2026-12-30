import { showPreview } from './show-preview';
// 動的生成要素のイベントデリゲーション処理
// =========================================================================
export function handleDynamicClicks(e: MouseEvent & { target: HTMLElement }) {
  // 1. ギャラリーアイテムのクリック処理
  const galleryItem = e.target.closest('.gallery-item');
  if (galleryItem) {
    e.stopPropagation();
    const indexStr = galleryItem.getAttribute('data-preview-index');
    const index = parseInt(indexStr || '', 10);
    if (!Number.isNaN(index)) {
      showPreview(index);
    }
    return;
  }
  // 2. 参考図ジャンプボタンのクリック処理
  const refBtn = e.target.closest('.ref-jump-btn');
  if (refBtn) {
    e.stopPropagation();
    const fileName = refBtn.getAttribute('data-filename');
    if (fileName) {
      jumpToFileName(fileName); // 属性から取得した文字列をそのまま関数へ渡す（ブラウザがデコード等の余計な解釈をしないため安全）
    }
    return;
  }
}
// -------------------------------------------------------------------------------------------------
// クリックを受ける親の要素。受け口は shell/start が 1 度だけ付ける
export const folderAttrContainer = document.getElementById('folder-attr-container');
export const overlayAttr = document.getElementById('overlay-attr');
