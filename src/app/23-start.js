// =================================================================================================
// 【追加 0.298】起動時に動かす文 (init の呼び出し・イベントの登録・window への公開)。
// 0.297 までは各ファイルの中に宣言と混ざって書かれていた。順番はそのままで、ここに集めた (tools/hoist-statements.mjs)。
// ここはすべての宣言の後に動く。新しく起動時の処理を足すときは、ここに足す。
// =================================================================================================

// ---- 00-prelude.js から ------------------------------------------------------------------------
        // =================================================================================================
        // 【新設 0.108】最後の受け皿となるエラーハンドラ
        //
        // 個々の処理は try/catch と Promise の reject で拾っているが、どこにも
        // 拾われずに抜けた例外は、これまでコンソールに出るだけで画面には何も
        // 出なかった。利用者から見ると「押したのに何も起きない」状態になる。
        // ここで拾って、少なくとも「何が起きたか」を伝える。
        //
        // ・握り潰しはしない。console にはそのまま流して原因追跡できる状態を保つ。
        // ・同じ文言を連発しないよう、直前と同じメッセージは 5 秒間抑制する。
        (function installGlobalErrorHandlers() {
          let lastMsg = '', lastAt = 0;
          const notify = (kind, msg) => {
            const now = Date.now();
            if (msg === lastMsg && now - lastAt < 5000) return;
            lastMsg = msg; lastAt = now;
            showToast(kind + ': ' + msg, 'error');
          };
          global.addEventListener('error', (ev) => {
            // <img> 等のリソース読み込み失敗もここに来る (target が Window でない)。
            // それは各所で個別に処理しているので、ここでは拾わない。
            if (ev.target && ev.target !== global) return;
            const m = (ev.error && ev.error.message) || ev.message || '不明なエラー';
            notify('予期しないエラー', String(m).slice(0, 200));
          });
          global.addEventListener('unhandledrejection', (ev) => {
            const r = ev.reason;
            const m = (r && r.message) || (typeof r === 'string' ? r : '') || '不明なエラー';
            notify('処理に失敗しました', String(m).slice(0, 200));
          });
        })();

// ---- 02-app-state.js から ------------------------------------------------------------------------
        // -------------------------------------------------------------------------------------------------
        window.addEventListener('beforeunload', function(e) {
          if (globalCadWorkerUrl) {
            URL.revokeObjectURL(globalCadWorkerUrl);
            globalCadWorkerUrl = null;
          }
          if (globalTiffWorkerUrl) {
            URL.revokeObjectURL(globalTiffWorkerUrl);
            globalTiffWorkerUrl = null;
          }
          // ファイル読み込み後に誤ってタブやウィンドウを閉じてしまうのを防ぐ
          // 【変更 0.209】「開く」で確かめたあとの読み込み直しでは聞かない (二重に聞いていた)
          if (AppState.files.length > 0 && !AppState.leaving) {
            e.preventDefault();
            e.returnValue = '';
          }
        });
        // -------------------------------------------------------------------------------------------------
        btnBack.addEventListener('click', () => {
          if (AppState.historyPointer > 0) {
            AppState.historyPointer--;
            AppState.isNavigating = true;
            showPreview(AppState.history[AppState.historyPointer]);
          }
        });
        // -------------------------------------------------------------------------------------------------
        btnForward.addEventListener('click', () => {
          if (AppState.historyPointer < AppState.history.length - 1) {
            AppState.historyPointer++;
            AppState.isNavigating = true;
            showPreview(AppState.history[AppState.historyPointer]);
          }
        });

// ---- 05-pdf-view.js から ------------------------------------------------------------------------
        PdfPane.host.addEventListener('pointerdown', e => {
          if (!e.target.closest('a, button, input, select')) PdfPane.host.focus({ preventScroll: true });
        });
        PdfPane.stage.addEventListener('pointerdown', e => {
          const s = PdfPane.session;
          if (e.pointerType === 'touch') return;   // 【追加 0.194】指は TouchUI が受け持つ (ピンチ・スワイプのため)
          if (!s || !s.pdf || !PdfPane.current(s) || ![0, 1].includes(e.button) || PdfPane.drag) return;
          e.preventDefault();
          PdfPane.host.focus({ preventScroll: true });
          PdfPane.drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
          PdfPane.stage.setPointerCapture(e.pointerId);
          PdfPane.stage.classList.add('is-dragging');
        });
        PdfPane.stage.addEventListener('pointermove', e => {
          const d = PdfPane.drag, s = PdfPane.session;
          if (!d || d.id !== e.pointerId || !s || !PdfPane.current(s)) return;
          s.tx += e.clientX - d.x; s.ty += e.clientY - d.y;
          d.x = e.clientX; d.y = e.clientY;
          PdfPane.applyTransform(s);
        });
        for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
          PdfPane.stage.addEventListener(name, e => {
            if (PdfPane.drag && PdfPane.drag.id === e.pointerId) PdfPane.endDrag();
          });
        }
        window.addEventListener('blur', () => PdfPane.endDrag());
        PdfPane.stage.addEventListener('wheel', e => {
          const s = PdfPane.session;
          if (!s || !s.pdf || !PdfPane.current(s) || !e.deltaY) return;
          e.preventDefault();
          e.stopPropagation();
          const r = PdfPane.stage.getBoundingClientRect();
          const delta = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? r.height : 1);
          const step = Math.min(4, Math.max(1, Math.abs(delta) / 100));
          const factor = Math.pow(WheelZoomDir.isZoomIn(delta) ? 1.16 : 1 / 1.16, step);
          PdfPane.zoom(factor, e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2);
        }, { passive: false });
        pdfResizeObserver.observe(PdfPane.stage);
        // 【追加 0.187】ネットから日本語の書体 (明朝・太字) が届いたら、表示中のページを描き直す。
        // 文書は読み込み役 (qd-pdfium-loader) が開き直してあるので、ページを描くだけでよい。
        window.addEventListener('qd-pdfium-fonts', () => {
          const s = PdfPane.session;
          if (s && s.pdf && PdfPane.current(s)) PdfPane.render(s, s.requestedIndex, { keepError: true });
        });
        window.addEventListener('blur', PdfFocus.schedule);
        document.getElementById('view-doc').addEventListener('focus', PdfFocus.schedule);
        try {
          document.getElementById('pdf-key-priority').checked = localStorage.getItem(PDF_KEY_PRIORITY_KEY) === 'on';
        } catch (e) {}
        document.getElementById('pdf-key-priority').addEventListener('change', e => {
          try { localStorage.setItem(PDF_KEY_PRIORITY_KEY, e.target.checked ? 'on' : 'off'); } catch (err) {}
          PdfFocus.handed = false;
          PdfFocus.steals = 0;
          PdfFocus.schedule();
        });
        document.addEventListener('pointerdown', () => { PdfFocus.handed = false; }, true);
        window.addEventListener('keydown', e => {
          if (!PdfFocus.enabled() || /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName) || e.target.isContentEditable) return;
          if (e.key === 'Enter' || ((e.ctrlKey || e.metaKey) && ['f','p'].includes(e.key.toLowerCase()))) {
            PdfFocus.handed = true;
            document.getElementById('view-doc').focus();
            if (e.key === 'Enter') e.preventDefault();
          }
        }, true);
        PdfDisplay.init();
        document.getElementById('tb-pdf-js').addEventListener('click', () => PdfDisplay.select('pdfjs'));
        document.getElementById('tb-pdf-native').addEventListener('click', () => PdfDisplay.select('native'));

// ---- 06-preview.js から ------------------------------------------------------------------------
        TextView.init();
        OfficeView.init();

// ---- 07-ref-strip.js から ------------------------------------------------------------------------
        // -------------------------------------------------------------------------------------------------
        // 窓の大きさが変わると、帯に入る枚数も変わる。現在地が外へ出ることが
        // あるので送り直す。幅が 0 の状態 (最小化など) から戻ったときの復帰も
        // ここが受け持つ。
        // 【変更 0.245】札を並べるか、まとめるかも幅で変わるので組み直す。
        window.addEventListener('resize', () => {
          if (!RefStrip.expanded) return;
          const c = RefStrip.cardsEl;
          const now = !c || !c.querySelector('.rs-more') ? false : (c.querySelector('.rs-tile') ? true : 'tight');
          if (RefStrip.compactCards() !== now) RefStrip.buildCards();
          RefStrip.mark(AppState.currentIndex);
        });

// ---- 08-folder-scan.js から ------------------------------------------------------------------------
        folderBtn.addEventListener('click', async () => {
          if (folderPicking) return;   // 連打・二重起動をここで止める
          lockFolderBtn();
          if ('showDirectoryPicker' in window) {
            try {
              const dirHandle = await window.showDirectoryPicker();
              folderBtn.style.display = 'none';
              resetAppState();
              ScanProgress.start();   // 【変更 0.220】「ファイルをスキャン中...」の代わりに件数を出す
              const filesArray = await getFilesFromDirectoryHandle(dirHandle, dirHandle.name + '/');
              if (filesArray.length === 0) {
                loadingStatus.innerText = "フォルダ内にファイルが見つかりませんでした。";
                unlockFolderBtn();
                return;
              }
              loadingStatus.innerText = ScanProgress.done() + '\nディレクトリ構造を構築中...';   // 【変更 0.220】
              setTimeout(() => { startBuild(filesArray); }, 50);
            } catch (err) {
              // 取り消しは異常ではないので、そのまま選び直せるようにする
              if (err.name === 'AbortError') { unlockFolderBtn(); return; }
              console.error(err);
              loadingStatus.innerText = `フォルダへのアクセスに失敗しました。`;
              unlockFolderBtn();
            }
          } else {
            // フォールバック：従来のディレクトリ選択（Firefox, Safari 等向け）
            const input = document.createElement('input');
            input.type = 'file';
            input.webkitdirectory = true; // ディレクトリ選択を有効化
            // ダイアログを閉じただけの場合 change は発火しないので、
            // cancel でボタンを戻す。cancel 非対応のブラウザ向けに、
            // ウインドウにフォーカスが戻ったときの保険も置く。
            input.addEventListener('cancel', () => unlockFolderBtn());
            window.addEventListener('focus', function onBack() {
              window.removeEventListener('focus', onBack);
              setTimeout(() => {
                // 【修正 0.185】読み込みが始まっている (ボタンを隠した) ときは戻さない。0.184 は解析の途中で
                // ボタンが戻り、もう一度押すと 2 つの読み込みが混ざった。
                if (folderPicking && !AppState.files.length && folderBtn.style.display !== 'none') unlockFolderBtn();
              }, 800);
            });
            input.addEventListener('change', async (e) => {
              if (!e.target.files || e.target.files.length === 0) { unlockFolderBtn(); return; }
              // UIの状態をリセットしてローディング表示に切り替え
              folderBtn.style.display = 'none';
              loadingStatus.innerText = `ファイルをスキャン中...`;
              resetAppState();
              // 1. FileList を配列に変換
              // 2. buildDirectoryAndMetadata が要求する 'customPath' プロパティを
              //    webkitRelativePath からコピーして付与する
              const filesArray = Array.from(e.target.files).map(file => {
                // webkitRelativePath には "選択したフォルダ名/サブフォルダ/.../ファイル名" が入っている
                file.customPath = file.webkitRelativePath || file.name;
                return file;
              });
              // 【変更 0.220】ブラウザがまとめて渡した件数を出す (フォルダの数はパスから数える)
              const dirs = new Set();
              filesArray.forEach(f => { const p = f.customPath.split('/'); for (let k = 2; k < p.length; k++) dirs.add(p.slice(0, k).join('/')); });
              loadingStatus.innerText = 'ファイル ' + filesArray.length.toLocaleString() + ' 件・フォルダ ' + dirs.size.toLocaleString() + ' 件を読み込みました。\nディレクトリ構造を構築中...';
              // UIの描画更新を待つために setTimeout で非同期化
              setTimeout(() => { startBuild(filesArray); }, 50);
            });
            input.click();
          }
        });
        // -------------------------------------------------------------------------------------------------
        // 【追加 0.264】自動の確かめ用の入口。アドレスに ?test を付けて開いたときだけ window.QoledeTest を作る
        // (ふだんの使い方では何も変わらない)。フォルダを選ぶ画面を通さずに、渡したファイルを読み込んで表示する。
        //   await QoledeTest.openFiles([File, …])   File の customPath に "フォルダ名/…/ファイル名" を付けて渡す
        //   await QoledeTest.preview('ファイル名')  そのファイルをプレビューに出す (読み込みの終わりは呼ぶ側が待つ)
        if (new URLSearchParams(location.search).has('test')) {
          window.QoledeTest = {
            async openFiles(files) {
              folderBtn.style.display = 'none';
              resetAppState();
              await startBuild(files);
              return AppState.files.filter(f => f.type !== 'folder').length;
            },
            async preview(name) {
              const i = AppState.files.findIndex(f => f.type !== 'folder' && f.name === name);
              if (i >= 0) await showPreview(i, { force: true });
              return i;
            }
          };
        }
        // -------------------------------------------------------------------------------------------------
        // 【追加 0.222】起動画面へのフォルダのドラッグ＆ドロップ
        //
        // 落としたフォルダを、ボタンで選んだときと同じ流れ (スキャン中の件数 → startBuild) で読む。
        // Edge・Chrome は getAsFileSystemHandle でフォルダの扱い口を受け取り、getFilesFromDirectoryHandle で
        // 読む。使えないブラウザは webkitGetAsEntry でたどる。どちらも drop の処理の中ですぐに取り出す
        // (処理を抜けると DataTransfer の中身は読めなくなる)。
        (function initFolderDrop() {
          const ss = document.getElementById('start-screen');
          if (!ss) return;
          const active = () => ss.style.display !== 'none' && !folderPicking;
          const hasFiles = (e) => !!(e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files'));
          let depth = 0;
          const clear = () => { depth = 0; ss.classList.remove('qd-drop'); };
          ss.addEventListener('dragenter', (e) => {
            if (!active() || !hasFiles(e)) return;
            e.preventDefault();
            depth++;
            ss.classList.add('qd-drop');
          });
          ss.addEventListener('dragover', (e) => {
            if (!hasFiles(e)) return;
            e.preventDefault();   // 落とせる場所にする (しないとブラウザがファイルを開いてしまう)
            e.dataTransfer.dropEffect = active() ? 'copy' : 'none';
          });
          ss.addEventListener('dragleave', () => { if (--depth <= 0) clear(); });
          ss.addEventListener('drop', (e) => {
            if (!hasFiles(e)) return;
            e.preventDefault();
            clear();
            if (!active()) return;
            const items = Array.from(e.dataTransfer.items || []).filter(it => it.kind === 'file');
            if (items.length !== 1) {
              loadingStatus.innerText = items.length > 1 ? 'フォルダは 1 つだけ落としてください。' : 'フォルダを落としてください。';
              return;
            }
            const it = items[0];
            const entry = it.webkitGetAsEntry ? it.webkitGetAsEntry() : null;
            if (entry && !entry.isDirectory) {
              loadingStatus.innerText = 'ファイルではなく、電子成果品のフォルダを落としてください。';
              return;
            }
            const handleP = it.getAsFileSystemHandle ? it.getAsFileSystemHandle().catch(() => null) : Promise.resolve(null);
            lockFolderBtn();   // 落とした直後に動きを止める (0.221 と同じ)
            folderBtn.style.display = 'none';
            resetAppState();
            ScanProgress.start();
            (async () => {
              let filesArray;
              try {
                const h = await handleP;
                if (h && h.kind === 'directory') filesArray = await getFilesFromDirectoryHandle(h, h.name + '/');
                else if (h && h.kind === 'file') throw Object.assign(new Error('file'), { name: 'NotDir' });
                else if (entry && entry.isDirectory) filesArray = await readDropEntry(entry, entry.name + '/');
                else throw Object.assign(new Error('file'), { name: 'NotDir' });
              } catch (err) {
                if (err && err.name !== 'NotDir') console.error(err);
                loadingStatus.innerText = err && err.name === 'NotDir' ? 'ファイルではなく、電子成果品のフォルダを落としてください。' : 'フォルダへのアクセスに失敗しました。';
                unlockFolderBtn();
                return;
              }
              if (filesArray.length === 0) {
                loadingStatus.innerText = 'フォルダ内にファイルが見つかりませんでした。';
                unlockFolderBtn();
                return;
              }
              loadingStatus.innerText = ScanProgress.done() + '\nディレクトリ構造を構築中...';
              setTimeout(() => { startBuild(filesArray); }, 50);
            })();
          });
          // 起動画面の外 (閲覧中) に落としたときは何もしない。起動画面の上ではブラウザにファイルを開かせない
          // 【変更 0.227】閲覧中もブラウザにファイルを開かせない (ページを離れて、読み込んだ成果品が消えるため。
          // コードレビュー_0226 の N4)。閲覧中は落とせない印 (dropEffect = none) にして、落としても何もしない
          window.addEventListener('dragover', (e) => {
            if (!hasFiles(e)) return;
            e.preventDefault();
            if (ss.style.display === 'none') e.dataTransfer.dropEffect = 'none';
          });
          window.addEventListener('drop', (e) => { if (hasFiles(e)) e.preventDefault(); });
        })();

// ---- 12-navigation-refs.js から ------------------------------------------------------------------------
        NavScope.init();
        // -------------------------------------------------------------------------------------------------
        window.jumpToFileName = function(fileName) {
          // 【修正 0.148】参考図ファイル名はフォルダ付きで書かれていることが
          // あるので、ファイル名だけに正規化してから索引を引く。
          // これまでは PHOTO/REF/位置図.JPG のような値がそのまま鍵にされ、
          // ファイルが同梱されていても「見つかりません」になっていた。
          const lowerName = normRefName(fileName);
          // 【修正後】Mapからの高速取得
          const index = refIndexOf(lowerName, AppState.currentIndex);   // 【変更 0.279】見ている写真と同じ成果品の中の図 (R1)
          if (index !== -1) {
            // 【追加 0.149】飛ぶ前に見ていた写真を控える。飛び先で「写真に戻る」
            // を出すのに使う。同じファイルへの空振りは控えない。
            // 【変更 0.245】控え方と基準の決め方を帯の札と同じにする (RefStrip.openRef)。
            // 右下の参考図ボタンと属性の「開く」がここを通る。
            RefStrip.openRef(index);
          } else {
            // 【修正 v0.89】ここは fileName を出すべき箇所だが、スコープに存在しない
            // xmlFile を参照していたため ReferenceError になり、
            // 「参考図が見つからない」ときに何も通知されず無反応に見えていた。
            showToast(`指定された参考図ファイル (${fileName}) が見つかりませんでした。電子成果品フォルダ内にファイルが存在するか確認してください。`, 'warning');
            //            alert("指定された参考図ファイル (" + fileName + ") が見つかりませんでした。\n電子成果品フォルダ内にファイルが存在するか確認してください。");
          }
        };

// ---- 14-pdf-meta-auth.js から ------------------------------------------------------------------------
        // 【変更 0.160】案内の中のボタンは、この表示だけ PDF.js で開き直す。
        // (0.186 から PDF.js は PDFium に替わった。0.193 でボタンの文字も「PDFiumで表示する」に直した)
        // codex 0.159 まではツールバーと同じ select() を呼んでいたため、白画面を
        // 1 度救っただけで、利用者が選んだ「標準PDF」の保存設定まで PDF.js に
        // 書き換えていた。自動の切り替え (fallback) と同じく保存設定は変えない。
        // 既定を変えたいときはツールバーのボタンを使う。
        document.getElementById('native-pdf-rescue').addEventListener('click', () => {
          const i = AppState.currentIndex;
          if (!PdfDisplay.isPdf(AppState.files[i])) return;
          showPreview(i, { force: true, pdfAttempt: PdfDisplay.attempt, pdfMode: 'pdfjs' });
        });
        AuthList.init();

// ---- 17-image-gallery.js から ------------------------------------------------------------------------
        window.resetImageTransform = () => ImageView.reset();

// ---- 19-toolbar.js から ------------------------------------------------------------------------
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

// ---- 20-touch-ui.js から ------------------------------------------------------------------------
        ViewTheme.init();
        WheelZoomDir.init();
        ToolbarSize.init();   // 【追加 0.172】
        LayerPanel.init();
        Gallery.init();
        PageBar.init();
        RefStrip.init();   // 【追加 0.150】
        ImageView.init();
        initToolbar();

// ---- 21-print.js から ------------------------------------------------------------------------
        SvgPrintContext.seq = 0;
        TouchUI.init();    // 【追加 0.194】
        PrintUI.init();    // 【追加 0.201】
        TreeAuth.init();

// ---- 22-wiring.js から ------------------------------------------------------------------------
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
