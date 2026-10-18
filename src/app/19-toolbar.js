        // =================================================================================================
        // ツールパレットの配線
        // =================================================================================================
        function initToolbar() {
          const on = (id, fn) => {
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
          const ts = document.getElementById('sb-toolbar-size');
          if (ts) ts.addEventListener('change', () => ToolbarSize.apply(Number(ts.value)));

          document.getElementById('attr-toggle-btn').addEventListener('click', function() {
            this.classList.toggle('active');
            document.getElementById('overlay-attr').classList.toggle('show');
          });
          document.getElementById('layer-toggle-btn').addEventListener('click', () => LayerPanel.toggle());
          document.getElementById('fullscreen-btn').addEventListener('click', () => {
            if (!document.fullscreenElement) document.body.requestFullscreen().catch(err => console.error(err));
            else document.exitFullscreen();
          });

          // ---- ツリー検索 ----
          const si = document.getElementById('tb-search');
          const sc = document.getElementById('tb-search-clear');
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
          let filterTimer = null;
          const runDebounced = () => {
            if (composing) return;
            sc.style.display = si.value.length > 0 ? 'block' : 'none';
            clearTimeout(filterTimer);
            filterTimer = setTimeout(() => { if (TreeView.rootEl) TreeView.filter(si.value); }, 150);
          };
          si.addEventListener('compositionstart', () => { composing = true; });
          si.addEventListener('compositionend', () => { composing = false; clearTimeout(filterTimer); run(); });
          si.addEventListener('input', runDebounced);
          sc.addEventListener('click', () => { si.value = ''; clearTimeout(filterTimer); run(); si.focus(); });
          // ボタン本来のEnter/Space操作を、閲覧用ショートカットへ渡さない。
          sc.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') e.stopPropagation();
          });

          // ---- ◀▶ (矢印そのものだけがクリック対象) ----
          document.getElementById('nav-prev').addEventListener('click', (e) => { e.stopPropagation(); navPrev(); });
          document.getElementById('nav-next').addEventListener('click', (e) => { e.stopPropagation(); navNext(); });
        }

        // =================================================================================================
        // ツリーのツールチップ(属性のプレビュー)
        // =================================================================================================
        const tooltip = document.getElementById('custom-tooltip');

