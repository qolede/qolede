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
        if (folderAttrContainer) {
          folderAttrContainer.addEventListener('click', handleDynamicClicks);
        }
        if (overlayAttr) {
          overlayAttr.addEventListener('click', handleDynamicClicks);
        }
        // =================================================================================================
        // === 外から呼ぶ必要のあるものだけを EDelivViewer に載せる ===
        // 【記述を更新 0.117】以前は「HTML の onclick 属性から呼ぶため」と
        // 書いていたが、0.107 で最後の onclick="toggleHelp()" を撤去したので
        // その用途はもう無い。現在この公開が要る理由は次の 2 つ:
        //   ・キーボード操作やボタン登録から呼ぶ、アプリ内部の入口
        //   ・回帰テスト (playwright) から内部状態を触るための窓口
        //     (state / tree / gallery などはテスト専用で、UI からは使わない)
        // 【変更 0.108】サニタイザを先に EDelivViewer へ載せてあるので、
        // 代入ではなく Object.assign で足す (代入すると sanitize が消える)。
        global.EDelivViewer = Object.assign(global.EDelivViewer || {}, {
          toggleHelp: toggleHelp,
          navPrev: navPrev,
          navNext: navNext,
          jumpToFileName: jumpToFileName,
          // 以下は自動テスト・デバッグから内部状態を触るための公開。
          // (UI からは使わないが、回帰テストを書くときに必要)
          print: PrintUI,   // 【追加 0.201】
          state: AppState,
          tree: TreeView,
          treeMode: TreeMode,
          gallery: Gallery,
          theme: ViewTheme,
          office: OfficeView,   // 【追加 0.178】
          toolbarSize: ToolbarSize,   // 【追加 0.172】
          layers: LayerPanel,
          view: ViewCmd
        });
        // =================================================================================================
        // 【変更 0.107】HTML 側に残っていた唯一の onclick="toggleHelp()" を
        // id 指定の登録に置き換えたので、そのためのグローバル公開も撤去した。
        // グローバル空間に出るのは EDelivViewer だけになる。
        // =================================================================================================
      })(window); //「(function(global) {」閉じ　アプリケーション全体を即時実行関数 (IIFE) で囲い込み、グローバル空間の汚染を防ぐ
    