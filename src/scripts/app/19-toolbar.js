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

        document.addEventListener('fullscreenchange', () => {
          const btn = document.getElementById('fullscreen-btn');
          if (document.fullscreenElement) {
            btn.title = "元のサイズに戻す (F)";
            btn.textContent = "復帰";
            btn.classList.add('active');
          } else {
            btn.title = "全画面表示 (F)";
            btn.textContent = "全画面";
            btn.classList.remove('active');
          }
          if (window.currentCadRenderer) {
            setTimeout(() => window.currentCadRenderer && window.currentCadRenderer._onResize(), 120);
          }
        });

        // =================================================================================================
        // キーボード
        // 【修正 v0.89】
        //  ・Ctrl/Alt/Meta 併用時にブラウザ標準操作(Ctrl+F 等)を奪っていた問題を修正。
        //  ・Shift+← が「前のファイル」と「履歴を戻る」を二重に実行していた問題を修正
        //    (履歴は Alt+←/→ に変更し、先に判定して return する)。
        // =================================================================================================
        window.addEventListener('keydown', (e) => {
          const tag = e.target.tagName;
          // 【追加 0.132】SELECT を加えた。ページ送りの帯にドロップダウンを
          // 置いたため、そこにフォーカスがある状態の ←→ や Space を横取りすると
          // 「選択肢を変えたつもりが隣のファイルへ移動していた」ことになる。
          if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target.isContentEditable) {
            if (e.key === 'Escape') e.target.blur();
            return;
          }
          // 【追加 0.178】ライブラリの Excel 表示 (セルの選択) にフォーカスがあるあいだは、
          // 矢印キーなどをセルの移動に使わせる (←→ でファイルが変わらないように)。
          // Esc でフォーカスを外すと、いつものキー操作に戻る。
          if (OfficeView.ownsKeys(e.target)) {
            if (e.key === 'Escape') { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); return; }
            if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown', ' ', 'Tab', 'Enter', 'Backspace'].includes(e.key)) return;
          }
          // 【追加 0.164】起動画面 (ランディングページ) を出しているあいだは、
          // スクロールに使うキーと Alt の組み合わせを本体の操作に回さない。
          // ここで Space・Home・矢印などを横取りすると、起動画面を下へ送れず、
          // フォーカスしたボタンを Space で押すこともできない。Alt + ← → は
          // ブラウザの「戻る / 進む」に任せる。本体はまだ何も開いていない
          // ので、失われる操作は無い。H / ? のヘルプと Esc はそのまま働く。
          const startShown = document.getElementById('start-screen').style.display !== 'none';
          if (startShown && (e.altKey || [' ', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown',
            'Home', 'End', 'PageUp', 'PageDown', 'Backspace'].includes(e.key))) return;
          if (e.target.closest && e.target.closest('#file-tree')) {
            // ツリーにフォーカスがあるときの ↑↓←→ は TreeView 側で処理済み
            if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'Enter'].includes(e.key)) return;
          }
          // 履歴(Alt + ← / →)を最優先で処理する
          if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
            e.preventDefault();
            document.getElementById(e.key === 'ArrowLeft' ? 'btn-back' : 'btn-forward').click();
            return;
          }
          if (e.ctrlKey || e.metaKey || e.altKey) return; // ブラウザ標準操作を邪魔しない
          // 【追加 0.197】信憑性確認・改ざん検知の一覧を出しているあいだは、Esc と K だけを受ける
          if (AuthList.isOpen()) {
            if (e.key === 'Escape' || e.key === 'k' || e.key === 'K') { e.preventDefault(); AuthList.hide(); }
            return;
          }
          switch (e.key) {
            case 'ArrowRight':
            case ' ':
              e.preventDefault(); navNext(); break;
            case 'ArrowLeft':
              e.preventDefault(); navPrev(); break;
            case 'Backspace':
              e.preventDefault(); goUp(); break;
            case 'Home':
              e.preventDefault(); goRoot(); break;
            // 【変更 0.132】TIFF のページと CAD のシートを同じ入口にまとめた。
            case 'PageDown':
              if (PageBar.step(1)) e.preventDefault();
              break;
            case 'PageUp':
              if (PageBar.step(-1)) e.preventDefault();
              break;
            case '+':
            case ';':
            case '=':
              e.preventDefault(); ViewCmd.zoom(1.25); break;
            case '-':
              e.preventDefault(); ViewCmd.zoom(1 / 1.25); break;
            case '0':
              e.preventDefault(); ViewCmd.fit('both'); break;
            case '1':
              ViewTheme.apply('white'); break;
            case '2':
              ViewTheme.apply('black'); break;
            case '3':
              ViewTheme.apply('system'); break;   // 【追加 0.223】
            case 'a':
            case 'A':
              document.getElementById('attr-toggle-btn').click(); break;
            case 'l':
            case 'L':
              LayerPanel.toggle(); break;
            case 'f':
            case 'F':
              document.getElementById('fullscreen-btn').click(); break;
            case 't':   // 【追加 0.194】
            case 'T':
              TouchUI.toggleTree(); break;
            case 'k':   // 【追加 0.197】
            case 'K':
              AuthList.toggle(); break;
            case 'r':   // 【追加 0.213】表示を右へ 90 度 (Shift+R で左へ)。CapsLock の R は右へ
            case 'R':
              ViewCmd.rotate(e.shiftKey ? -90 : 90); break;
            case 'h':
            case 'H':
            case '?':
              toggleHelp(); break;
            case 'Escape':
              if (document.getElementById('overlay-help').style.display === 'flex') toggleHelp();
              else if (LayerPanel.open) LayerPanel.hide();
              else if (document.getElementById('overlay-attr').classList.contains('show')) {
                document.getElementById('attr-toggle-btn').click();
              }
              break;
            case '/':
              TouchUI.openSearch();
              e.preventDefault();
              document.getElementById('tb-search').focus();
              break;
          }
        });

        // =================================================================================================
        // 右ペインのホイール
        // 【変更 v0.89】
        //  ・図面/写真の上 → 拡大縮小(前後移動はしない)
        //  ・左右の◀▶エリア → 何もしない(帯は pointer-events:none)
        //  ・ギャラリー/文書/テキスト → 通常の縦スクロール
        // =================================================================================================
        document.getElementById('content-pane').addEventListener('wheel', function(e) {
          // 【修正 0.151】#ref-strip を加えた。0.150 で上端に帯を足したとき、
          // ここへ入れ忘れていたため、帯の上でホイールを回すと、下にある写真が
          // 拡大縮小されていた。横送りそのものは帯側の wheel で行う
          // (RefStrip の初期化を参照)。
          if (e.target.closest('#overlay-attr') || e.target.closest('#view-folder') ||
            e.target.closest('#view-text') || e.target.closest('#view-doc') || e.target.closest('#view-native') || e.target.closest('#view-pdf') ||
            e.target.closest('#view-office') ||   // 【追加 0.178】Excel・Word は縦スクロール
            e.target.closest('#view-md') ||       // 【追加 0.183】Markdown の整形表示
            e.target.closest('#ref-strip') ||
            e.target.closest('#floating-ref-container') || e.target.closest('#page-bar')) {
            return; // 既定のスクロールに任せる
          }
          if (e.target.closest('#view-cad-drawing')) return; // CadRenderer 側で処理済み
          const viewImg = document.getElementById('view-image');
          if (viewImg.offsetWidth > 0 && viewImg.getAttribute('src')) {
            e.preventDefault();
            const rect = viewImg.parentElement.getBoundingClientRect();
            const step = Math.min(4, Math.max(1, Math.abs(e.deltaY) / 100));
            // 【変更 0.123】向きは WheelZoomDir (ツールバーで反転可能) に従う。CAD 側と揃える。
            const factor = WheelZoomDir.isZoomIn(e.deltaY) ? Math.pow(1.16, step) : Math.pow(1 / 1.16, step);
            ImageView.zoomAt(e.clientX - rect.left, e.clientY - rect.top, factor);
          }
        }, { passive: false });

        // =================================================================================================
        // 左ペインの幅リサイズ
        // =================================================================================================
        document.getElementById('resizer-h').addEventListener('mousedown', (e) => {
          AppState.resizer.isResizing = true;
          AppState.resizer.startX = e.clientX;
          AppState.resizer.startW = document.getElementById('sidebar').offsetWidth;
          document.getElementById('drag-mask').style.display = 'block';
          document.body.style.userSelect = 'none';
        });
        // 【性能改善 0.120】以前は mousemove のたびに style.width を直接書いて
        // いて、高頻度に発火する生の mousemove ごとに同期的なレイアウト書き換えを
        // 強いていた。CadRenderer._onMouseMove() のパン処理と同じく、目標値の
        // 計算はそのまま毎回行いつつ、実際の DOM 書き込みは requestAnimationFrame
        // で 1 フレームに 1 回へまとめる。
        document.addEventListener('mousemove', (e) => {
          if (!AppState.resizer.isResizing) return;
          let w = AppState.resizer.startW + (e.clientX - AppState.resizer.startX);
          const max = Math.max(240, window.innerWidth - 260);
          AppState.resizer.pendingWidth = Math.min(max, Math.max(160, w));
          if (!AppState.resizer.rafScheduled) {
            AppState.resizer.rafScheduled = true;
            requestAnimationFrame(() => {
              AppState.resizer.rafScheduled = false;
              if (!AppState.resizer.isResizing) return;
              document.getElementById('sidebar').style.width = AppState.resizer.pendingWidth + 'px';
            });
          }
        });
        document.addEventListener('mouseup', () => {
          if (!AppState.resizer.isResizing) return;
          AppState.resizer.isResizing = false;
          // 【性能改善 0.120】幅の DOM 書き込みを rAF でまとめているため、
          // ドラッグ終了時点でまだ次フレーム待ちの可能性がある。_onResize() が
          // 古い幅を読んでしまわないよう、確定値をここで同期的に反映しておく。
          if (AppState.resizer.pendingWidth !== undefined) {
            document.getElementById('sidebar').style.width = AppState.resizer.pendingWidth + 'px';
          }
          document.getElementById('drag-mask').style.display = 'none';
          document.body.style.userSelect = '';
          if (window.currentCadRenderer) window.currentCadRenderer._onResize();
          // 【追加 0.103】右ペインが狭くなったら、サムネイルの列数の上限も下がる。
          Gallery.reflow();
        });

        // 【追加 0.103】ウインドウの大きさが変わったら列数の上限を計算し直す。
        // 連続発火するので 200ms デバウンスする。
        (function watchGalleryWidth() {
          let t = 0;
          const kick = () => {
            clearTimeout(t);
            t = setTimeout(() => Gallery.reflow(), 200);
          };
          window.addEventListener('resize', kick);
          const host = document.getElementById('view-folder');
          if (host && window.ResizeObserver) new ResizeObserver(kick).observe(host);
        })();

        // =================================================================================================
        // ツリーのツールチップ(属性のプレビュー)
        // =================================================================================================
        const tooltip = document.getElementById('custom-tooltip');
        (function initTooltip() {
          const treeEl = document.getElementById('file-tree');
          // 【性能改善 0.120】同じ行の上でマウスが動くたびに tooltip.innerHTML を
          // 設定し直していた(safeSanitize() の再実行込み)。表示中の内容は
          // 変わらないので、直前と同じノードならサニタイズ・書き換えをせず、
          // 位置合わせ(offsetWidth/Height を読んで画面端で反転させる処理)だけ行う。
          let lastTooltipNodeId = null;
          treeEl.addEventListener('mousemove', function(e) {
            const titleEl = e.target.closest('.title');
            if (titleEl) {
              const nodeId = titleEl.getAttribute('data-id');
              const idx = AppState.fileIdMap.has(nodeId) ? AppState.fileIdMap.get(nodeId) : -1;
              const fileData = idx >= 0 ? AppState.files[idx] : null;
              if (fileData && fileData.tooltip) {
                if (lastTooltipNodeId !== nodeId) {
                  tooltip.innerHTML = safeSanitize(fileData.tooltip + TreeAuth.tipHtml(fileData));   // 【変更 0.219】
                  lastTooltipNodeId = nodeId;
                }
                tooltip.style.display = 'block';
                let top = e.pageY + 15;
                let left = e.pageX + 15;
                if (left + tooltip.offsetWidth > window.innerWidth) left = e.pageX - tooltip.offsetWidth - 15;
                if (top + tooltip.offsetHeight > window.innerHeight) top = e.pageY - tooltip.offsetHeight - 15;
                tooltip.style.top = Math.max(15, top) + 'px';
                tooltip.style.left = Math.max(15, left) + 'px';
                return;
              }
            }
            lastTooltipNodeId = null;
            tooltip.style.display = 'none';
          });
          treeEl.addEventListener('mouseleave', function() {
            lastTooltipNodeId = null;
            tooltip.style.display = 'none';
          });
        })();

        // =================================================================================================
        // 画像のドラッグ(パン)
        // =================================================================================================
        (function initImageDrag() {
          const viewImage = document.getElementById('view-image');
          viewImage.addEventListener('mousedown', (e) => {
            if (e.button === 0 || e.button === 1) {
              e.preventDefault();
              AppState.imgState.isDragging = true;
              AppState.imgState.lastX = e.clientX;
              AppState.imgState.lastY = e.clientY;
            }
          });
          window.addEventListener('mousemove', (e) => {
            if (!AppState.imgState.isDragging || viewImage.offsetWidth === 0) return;
            AppState.imgState.tx += (e.clientX - AppState.imgState.lastX);
            AppState.imgState.ty += (e.clientY - AppState.imgState.lastY);
            AppState.imgState.lastX = e.clientX;
            AppState.imgState.lastY = e.clientY;
            requestAnimationFrame(ImageView.apply);
          });
          window.addEventListener('mouseup', () => {
            AppState.imgState.isDragging = false;
          });
        })();

