        // 動的生成要素のイベントデリゲーション処理
        // =========================================================================
        function handleDynamicClicks(e) {
          // 1. ギャラリーアイテムのクリック処理
          const galleryItem = e.target.closest('.gallery-item');
          if (galleryItem) {
            e.stopPropagation();
            const indexStr = galleryItem.getAttribute('data-preview-index');
            const index = parseInt(indexStr, 10);
            if (!isNaN(index)) {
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
        // 親コンテナに対して1度だけイベントリスナーを登録する
        const folderAttrContainer = document.getElementById('folder-attr-container');
        const overlayAttr = document.getElementById('overlay-attr');
        // =================================================================================================
        // 【変更 0.107】HTML 側に残っていた唯一の onclick="toggleHelp()" を
        // id 指定の登録に置き換えたので、そのためのグローバル公開も撤去した。
        // グローバル空間に出るのは EDelivViewer だけになる。
        // =================================================================================================
        // 【変更 0.298】ここで即時実行関数を閉じていた (})(window);)。
    