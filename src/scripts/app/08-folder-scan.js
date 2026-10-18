        // -------------------------------------------------------------------------------------------------
        const loadingStatus = document.getElementById('loading-status');
        const folderBtn = document.getElementById('folder-btn');
        // -------------------------------------------------------------------------------------------------
        // 【追加 0.220】最初のスキャンの進み具合。ネットワークのフォルダでは 1 件ずつの問い合わせが遅く、
        // 「ファイルをスキャン中...」のまま止まって見えたため、件数・経過秒・今のフォルダを出す。
        const ScanProgress = {
          files: 0, folders: 0, t0: 0, last: 0, path: '',
          start() { ScanProgress.files = 0; ScanProgress.folders = 0; ScanProgress.t0 = performance.now(); ScanProgress.last = 0; ScanProgress.path = ''; ScanProgress.show(true); },
          counts() { return 'ファイル ' + ScanProgress.files.toLocaleString() + ' 件・フォルダ ' + ScanProgress.folders.toLocaleString() + ' 件'; },
          show(force) {
            const now = performance.now();
            if (!force && now - ScanProgress.last < 150) return;   // 書き換えは 0.15 秒に 1 回まで
            ScanProgress.last = now;
            const sec = Math.floor((now - ScanProgress.t0) / 1000);
            loadingStatus.innerText = 'スキャン中: ' + ScanProgress.counts() + ' (' + sec + ' 秒)' +
              (ScanProgress.path ? '\n' + ScanProgress.path : '');
          },
          done() { return ScanProgress.counts() + 'を読み込みました。'; }
        };
        async function getFilesFromDirectoryHandle(dirHandle, path = '') {
          let files = [];
          ScanProgress.path = path;   // 【追加 0.220】
          ScanProgress.show(false);
          for await (const entry of dirHandle.values()) {
            if (entry.kind === 'file') {
              // 【修正 0.185】読めないファイル (使用中・途中で消えたなど) が 1 つあると、
              // フォルダ全体の読み込みが失敗していた。そのファイルだけ飛ばす。
              let file;
              try { file = await entry.getFile(); } catch (e) { console.warn('読めないファイルを飛ばしました:', path + entry.name, e); continue; }
              file.customPath = path + entry.name;
              files.push(file);
              ScanProgress.files++;   // 【追加 0.220】
              ScanProgress.show(false);
            } else if (entry.kind === 'directory') {
              ScanProgress.folders++;   // 【追加 0.220】
              const nestedFiles = await getFilesFromDirectoryHandle(entry, path + entry.name + '/');
              for (const f of nestedFiles) files.push(f);   // 【修正 0.185】件数がとても多いと引数に広げられない
            }
          }
          return files;
        }
        // -------------------------------------------------------------------------------------------------
        // 【0.101】二重起動を防ぐ。
        // クリックした瞬間にボタンを無効化し、以降のクリックは何も起こさない。
        // 取り消し・失敗・空フォルダのときだけ元に戻して、やり直せるようにする
        // (無効化したままだと、キャンセルした利用者が詰んでしまう)。
        let folderPicking = false;

        // 【追加 0.221】起動画面の飾りの動き (泡・ボタンの縁・矢印) を止める / 戻す
        function setStartStill(on) {
          const ss = document.getElementById('start-screen');
          if (ss) ss.classList.toggle('qd-still', !!on);
        }

        function lockFolderBtn() {
          setStartStill(true);   // 【追加 0.221】押した直後に止める
          folderPicking = true;
          folderBtn.disabled = true;
          folderBtn.classList.add('is-busy');
        }

        function unlockFolderBtn() {
          setStartStill(false);   // 【追加 0.221】取り消し・失敗・0 件で起動画面に戻ったら動きも戻す
          folderPicking = false;
          folderBtn.disabled = false;
          folderBtn.classList.remove('is-busy');
          // display は CSS 側の inline-flex に戻す ('block' を直接入れると
          // アイコンと文字の並びが崩れる)
          folderBtn.style.display = '';
        }

        // 【新設 0.109】解析の入口をここ 1 か所にまとめた。
        //
        // 0.108 まではフォルダ選択の 2 経路 (showDirectoryPicker と
        // webkitdirectory) がそれぞれ setTimeout の中で
        // buildDirectoryAndMetadata を呼び、catch もそれぞれ別に書いていた。
        // そのどちらの catch も unlockFolderBtn() を呼んでいなかったため、
        // 解析中に例外が出るとボタンが「隠れたまま・disabled のまま・
        // folderPicking = true のまま」になり、利用者は再読込以外に
        // やり直す手段が無くなっていた (実測で再現)。
        // 「表示できるファイルが 0 件」で早期 return する経路も同じだった。
        //
        // 成功・失敗・0 件の 3 つの行き先をこの関数だけが決める形にして、
        // 失敗と 0 件は必ず選び直せる状態へ戻す。
        async function startBuild(filesArray) {
          try {
            const ok = await buildDirectoryAndMetadata(filesArray);
            // 表示できるファイルが無かった場合は false が返る。
            // 画面は組み上がっていないので、選び直せる状態に戻す。
            if (ok === false) unlockFolderBtn();
          } catch (err) {
            console.error(err);
            loadingStatus.innerText = `解析エラーが発生しました。コンソールを確認してください。`;
            unlockFolderBtn();
          }
        }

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
        // webkitGetAsEntry でたどる (getAsFileSystemHandle が使えないブラウザ向け)
        async function readDropEntry(dirEntry, path) {
          const files = [];
          ScanProgress.path = path;
          ScanProgress.show(false);
          const reader = dirEntry.createReader();
          for (;;) {
            const batch = await new Promise((res, rej) => reader.readEntries(res, rej));   // 100 件ずつ返る
            if (!batch.length) break;
            for (const en of batch) {
              if (en.isFile) {
                let file;
                try { file = await new Promise((res, rej) => en.file(res, rej)); } catch (e) { console.warn('読めないファイルを飛ばしました:', path + en.name, e); continue; }
                file.customPath = path + en.name;
                files.push(file);
                ScanProgress.files++;
                ScanProgress.show(false);
              } else if (en.isDirectory) {
                ScanProgress.folders++;
                const sub = await readDropEntry(en, path + en.name + '/');
                for (const f of sub) files.push(f);
              }
            }
          }
          return files;
        }
        // -------------------------------------------------------------------------------------------------
        // 【追加 0.279】XML の記録が指すファイルを、同じ名前の候補から選ぶ (コードレビュー_0277 の R1)。
        // 0.278 までは名前だけで集め、XML のあるフォルダの名前 (photo など) をパスに含む最初のものにしていたので、
        // 成果品を 2 つ並べて開くと、A の写真に B の記録が付き、B の写真には何も付かなかった。
        //   1. XML のあるフォルダの下にあるもの (同じ成果品・同じフォルダの中)
        //   2. 記録の中にフォルダの名前 (オリジナルファイルフォルダ名 ORG001 など) があれば、それをパスに含むもの
        //   3. 今までと同じ (XML のフォルダ名をパスに含む最初のもの → 最初のもの)
        //   【変更 0.280】成果品 (INDEX_*.XML のあるフォルダ) を 2 つ以上開いたときは、XML と同じ成果品の中の候補だけから
        //   選び、無ければ付けない (null)。0.279 は、候補が 1 つのときや XML の下に無いときに別の成果品のファイルへ
        //   付けていた (コードレビュー_0279 の Codex R2)
        function pickXmlTarget(cands, xmlDirLower, folderLower, recordNode, xmlDelivery) {
          if (xmlDelivery !== undefined && AppState.deliveryRoots.length >= 2) {
            cands = cands.filter(c => deliveryOfPath(c.customPath) === xmlDelivery);
            if (!cands.length) return null;
          }
          if (cands.length === 1) return cands[0];
          const lp = c => c.customPath.toLowerCase();
          let pool = cands.filter(c => lp(c).startsWith(xmlDirLower));
          if (!pool.length) pool = cands;
          if (pool.length > 1 && recordNode) {
            const hints = [];
            const hint = (l) => {
              const v = l.textContent.trim();
              if (v && !v.includes('.') && !/[\/\\]/.test(v) && /フォルダ|FOLDER|DIR/i.test(l.nodeName)) hints.push('/' + v.toLowerCase() + '/');
            };
            for (const l of recordLeaves(recordNode)) hint(l);
            // 【追加 0.280】記録の中に無ければ、記録の祖先の直下の葉からも拾う (コードレビュー_0279 の C3)。
            // OTHRS.XML はフォルダの名前 (その他サブフォルダ名) を記録 (その他資料情報) の外、1 つ上の
            // サブフォルダ情報の直下に書くので、0.279 では手掛かりが無く、同じ名前のファイルの最初のものに付いていた
            if (!hints.length) {
              for (let p = recordNode.parentNode; p && p.nodeType === 1; p = p.parentNode) {
                for (const c of p.children) if (c.children.length === 0) hint(c);
                if (hints.length) break;
              }
            }
            if (hints.length) {
              const h = pool.filter(c => hints.some(x => lp(c).includes(x)));
              if (h.length) pool = h;
            }
          }
          return pool.find(c => lp(c).includes('/' + folderLower + '/')) || pool[0];
        }
        const XML_META_MAX = 16 * 1024 * 1024;   // 【追加 0.280】管理ファイルとして読む XML の大きさの上限
        async function buildDirectoryAndMetadata(filesArray) {
          const fileNameMap = new Map();
          filesArray.forEach(f => {
            let nameLower = f.name.toLowerCase();
            if (!fileNameMap.has(nameLower)) {
              fileNameMap.set(nameLower, []);
            }
            fileNameMap.get(nameLower).push(f);
          });
          let xmlFiles = filesArray.filter(f => f.name.toLowerCase().endsWith('.xml'));
          xmlFiles.sort((a, b) => {
            let aIsRootIndex = a.customPath.split('/').filter(p => p !== "").length === 2 || a.name.toUpperCase().startsWith('INDEX_');
            let bIsRootIndex = b.customPath.split('/').filter(p => p !== "").length === 2 || b.name.toUpperCase().startsWith('INDEX_');
            return aIsRootIndex === bIsRootIndex ? 0 : aIsRootIndex ? -1 : 1;
          });
          // 【追加 0.279】INDEX_*.XML のあるフォルダを成果品の根とする (ツリーの id の形 + '/')。2 つ以上あれば、
          // 参考図などの名前の引き当てを成果品ごとに分ける (コードレビュー_0277 の R1)
          AppState.deliveryRoots = Array.from(new Set(xmlFiles.filter(f => /^INDEX_/i.test(f.name))
            .map(f => ['root'].concat(f.customPath.split('/').filter(p => p !== '').slice(1, -1)).join('/') + '/')));
          AppState.deliveryCache = new Map();
          loadingStatus.innerText = `XMLメタデータを抽出中...`;
          let folderOrderMap = {};
          let folderOrderCounter = 1;
          for (let i = 0; i < xmlFiles.length; i++) {
            if (i % 5 === 0) {
              loadingStatus.innerText = `XMLデータを解析中... (${i + 1} / ${xmlFiles.length})`;
              await new Promise(resolve => setTimeout(resolve, 0));
            }
            const xmlFile = xmlFiles[i];
            // 【追加 0.280】大きな XML (3 次元設計データの LandXML など) は管理ファイルとして読まない (コードレビュー_0279 の C5)。
            // 0.279 までは大きさに関係なく全部を DOM にし、葉を 2 回ずつ見ていた (42.8 MB で 4 秒ほど)。管理ファイルは
            // 大きくても数 MB。ファイルとしてはツリーに出し、開けば文字で見られる
            if (xmlFile.size > XML_META_MAX) {
              console.info('大きな XML のため、管理ファイルとしては読みませんでした:', xmlFile.customPath, xmlFile.size);
              continue;
            }
            try {
              const text = await detectEncodingAndReadText(xmlFile);
              // 【修正 0.185】消すのは既定の名前空間 (xmlns="…") だけにする。xmlns:xsi="…" まで消すと、
              // xsi:noNamespaceSchemaLocation のような接頭辞付きの属性が宙に浮いて構文エラーになり、
              // その XML の項目がすべて読めなくなっていた。
              let cleanText = text.replace(/encoding\s*=\s*['"][^'"]+['"]/gi, '').replace(/\bxmlns="[^"]*"/gi, '');
              const doc = new DOMParser().parseFromString(cleanText, "text/xml");
              // DOMParser固有の構文エラー検知
              const parserError = doc.querySelector('parsererror');
              if (parserError) {
                throw new Error('XML構文エラー: ' + parserError.textContent);
              }
              xmlFile.parsedDoc = doc;
              const allElements = Array.from(doc.querySelectorAll('*'));
              for (let el of allElements) {
                if (el.children.length > 0) continue;
                let tagName = el.nodeName;
                let upperTagName = tagName.toUpperCase();
                let textVal = el.textContent.trim().replace(/ /g, ' ');
                if (!textVal || textVal.includes('.')) continue;
                if (upperTagName.includes('フォルダ名') || upperTagName.includes('ディレクトリ名') || upperTagName === 'DIR_NAME') {
                  let dirPathLower = textVal.toLowerCase().replace(/\\/g, '/');
                  let jpName = "";
                  let parent = el.parentNode;
                  // 【v0.96 バグ修正】以前は「日本語名を含む最初の兄弟」を無条件に採用していた。
                  // OTHRS.XML のように 1 レコードに 1 組しか無い場合は正しく動くが、
                  // INDEX_C.XML のようにフォルダ名と日本語名の組が同じ親の下へ平らに
                  // 並ぶ構成では、全フォルダが最初の 1 件(例:「発注図」)の名前になってしまい、
                  // 「発注図 <PHOTO>」「発注図 <OTHRS>」のような表示になっていた。
                  // タグ名の接頭辞(写真フォルダ名 → 写真)が一致する兄弟を優先して拾う。
                  const stripFolderSuffix = t => t
                    .replace(/ファイルフォルダ名$/, '').replace(/フォルダ名$/, '')
                    .replace(/ディレクトリ名$/, '').replace(/フォルダ$/, '');
                  const tagPrefix = stripFolderSuffix(tagName);
                  if (parent) {
                    const jpSibs = [];
                    for (let sibling of parent.children) {
                      let sibUpper = sibling.nodeName.toUpperCase();
                      if (sibling !== el && (sibUpper.includes('日本語名') || sibUpper.includes('JPN'))) {
                        jpSibs.push(sibling);
                      }
                    }
                    let picked = null;
                    if (tagPrefix) {
                      picked = jpSibs.find(sb => sb.nodeName.startsWith(tagPrefix));
                    }
                    // 接頭辞一致が無く、日本語名が 1 つしか無いなら従来どおりそれを使う
                    if (!picked && jpSibs.length === 1) picked = jpSibs[0];
                    if (picked) jpName = picked.textContent.trim().replace(/ /g, ' ');
                  }
                  if (!jpName) {
                    jpName = tagName.replace(/ファイルフォルダ名$/, '').replace(/フォルダ名$/, '').replace(/ディレクトリ名$/, '');
                    if (jpName.toUpperCase() === 'DIR_NAME') jpName = "";
                  }
                  if (!folderOrderMap[dirPathLower]) {
                    folderOrderMap[dirPathLower] = {
                      order: folderOrderCounter++,
                      jpName: jpName
                    };
                  }
                }
              }
            } catch (e) {
              console.warn("XML Parse Exception on ", xmlFile.name, e);
              showToast(`XMLファイルの解析に失敗しました: ${xmlFile.name}`, 'warning');
            }
          }
          let metadataMap = {};
          let folderMetadataMap = {};
          for (let i = 0; i < xmlFiles.length; i++) {
            if (i % 5 === 0) {
              loadingStatus.innerText = `ファイル情報を構築中... (${i + 1} / ${xmlFiles.length})`;
              await new Promise(resolve => setTimeout(resolve, 0));
            }
            const xmlFile = xmlFiles[i];
            if (!xmlFile.parsedDoc) continue;
            const pathParts = xmlFile.customPath.split('/').filter(p => p !== "");
            const folderName = pathParts.length > 1 ? pathParts[pathParts.length - 2].toLowerCase() : "root";
            const doc = xmlFile.parsedDoc;
            const upperName = xmlFile.name.toUpperCase();
            const xmlDirLower = xmlFile.customPath.toLowerCase().replace(/[^/]*$/, '');   // 【追加 0.279】XML のあるフォルダ (末尾 /)
            const xmlDelivery = deliveryOfPath(xmlFile.customPath);   // 【追加 0.280】XML のある成果品の根
            if (!upperName.startsWith('INDEX_')) {
              let fIdParts = ["root"];
              for (let j = 1; j < pathParts.length - 1; j++) fIdParts.push(pathParts[j]);
              let targetFolderId = fIdParts.join('/');
              let relativePath = targetFolderId.replace(/^root\//, '').toLowerCase().replace(/\/$/, '');
              let folderDispName = folderOrderMap[relativePath] && folderOrderMap[relativePath].jpName ? folderOrderMap[relativePath].jpName : folderName.toUpperCase();
              if (!folderMetadataMap[targetFolderId] || upperName === folderName.toUpperCase() + '.XML') {
                let safeAttrHtml = extractFolderAttributesHtml(doc, folderDispName);
                folderMetadataMap[targetFolderId] = {
                  html: safeAttrHtml,
                  tooltip: safeAttrHtml
                };
              }
            }
            const leaves = Array.from(doc.querySelectorAll('*')).filter(el => el.children.length === 0);
            for (let leaf of leaves) {
              let textVal = leaf.textContent.trim().replace(/ /g, ' ');
              if (textVal.includes('.')) {
                let fileNameLower = textVal.split(/[/\\]/).pop().toLowerCase();
                let folderLower = folderName.toLowerCase();
                let actualFile = null;
                let candidates = fileNameMap.get(fileNameLower);
                let recordNode = null;
                if (candidates && candidates.length > 0) {
                  // 【変更 0.279】XML のある場所の下を先に探す (pickXmlTarget。コードレビュー_0277 の R1)
                  recordNode = findRecordNode(leaf, folderName);
                  actualFile = pickXmlTarget(candidates, xmlDirLower, folderLower, recordNode, xmlDelivery);
                }
                if (actualFile) {
                  let actualFilePath = actualFile.customPath.toLowerCase();
                  // 【変更 0.280】0.279 の「ファイルに近いフォルダの XML の記録は上書きしない」をやめた (コードレビュー_0279 の C2)。
                  // 管理ファイルかどうかを見なかったので、ORG フォルダの中の普通の XML が OTHRS.XML などの記録を必ず
                  // 押しのけていた。別の成果品の XML の記録が付かないことは pickXmlTarget で守る。同じ成果品の中では
                  // 0.278 までと同じく、後の記録で上書きする
                  let attrHtml = extractAttributesHtml(recordNode, textVal);
                  const smart = extractSmartLabel(recordNode, textVal);
                  let treeExtraText = smart ? smart.full : "";
                  // 【v1.00】表題だけの形。サムネイルのキャプションと分類ツリーで使う。
                  let titleText = smart ? smart.title : "";
                  let refFiles = [];
                  const allLeavesInRecord = recordLeaves(recordNode);
                  for (let l of allLeavesInRecord) {
                    let uName = l.nodeName.toUpperCase();
                    let pName = l.parentNode ? l.parentNode.nodeName.toUpperCase() : "";
                    let v = l.textContent.trim().replace(/ /g, ' ');
                    if (v && v.includes('.') && v.toLowerCase() !== textVal.toLowerCase()) {
                      if (uName.includes('REF') || uName.includes('参考') || pName.includes('REF') || pName.includes('参考')) {
                        refFiles.push(v);
                      }
                    }
                  }
                  metadataMap[actualFilePath] = {
                    html: attrHtml,
                    treeExtra: treeExtraText,
                    hasRef: refFiles.length > 0,
                    refFiles: refFiles,
                    // 【v0.95】分類表示モード用。写真なら 写真-大分類/写真区分/工種/種別/細別
                    group: extractGroupPath(recordNode, folderName),
                    // 【v0.98】管理項目一覧表用
                    fields: extractRecordFields(recordNode),
                    // 【v1.00】表題だけ(種類の接頭辞なし)
                    title: titleText
                  };
                }
              }
            }
          }
          let rootName = filesArray.length > 0 ? filesArray[0].customPath.split('/')[0] : "電子成果品";
          let rootTooltipHtml = '';
          let rootAttrHtml = '';
          const indexXmlFile = xmlFiles.find(f => {
            const parts = f.customPath.split('/').filter(p => p !== "");
            return parts.length === 2 && f.name.toLowerCase().endsWith('.xml');
          }) || xmlFiles.find(f => f.name.toUpperCase().startsWith('INDEX_'));
          // 【追加 0.241】信憑性確認・改ざん検知結果の印刷の表紙に出す工事名称・発注者・受注者
          // (要領の版で要素名が違うので、いくつかの名前を順に探す。見つからなければ空)
          AppState.projectInfo = { name: '', nameLabel: '工事名称', orderer: '', contractor: '',
            folder: filesArray.length > 0 ? filesArray[0].customPath.split('/')[0] : '' };
          if (indexXmlFile && indexXmlFile.parsedDoc) {
            const doc = indexXmlFile.parsedDoc;
            {
              const pick = (tags) => {
                for (const t of tags) {
                  const els = doc.getElementsByTagName(t);
                  for (const e of els) { const v = e.textContent.replace(/\s+/g, ' ').trim(); if (v) return v; }
                }
                return '';
              };
              const pi = AppState.projectInfo;
              pi.name = pick(['工事名称', 'KOUJI_NAME']);
              if (!pi.name) { pi.name = pick(['業務名称', 'GYOUMU_NAME']); if (pi.name) pi.nameLabel = '業務名称'; }
              const ord = [];
              ['発注者-大分類', '発注者-中分類', '発注者-小分類'].forEach(t => { const v = pick([t]); if (v && !ord.includes(v)) ord.push(v); });
              pi.orderer = ord.length ? ord.join(' ') : pick(['発注者機関事務所名', '発注者名', '発注者機関名']);
              pi.contractor = pick(['受注者名', '請負者名', '受注者-名称']);
            }
            const nameTags = ['KOUJI_NAME', '工事名称', 'GYOUMU_NAME', '業務名称'];
            for (let tag of nameTags) {
              const els = doc.getElementsByTagName(tag);
              if (els.length > 0) {
                let val = els[0].textContent.trim().replace(/ /g, ' ');
                if (val) {
                  rootName = val;
                  break;
                }
              }
            }
            rootAttrHtml = extractFolderAttributesHtml(doc, rootName);
            // 【修正 0.185】中の名前はエスケープ済みなので、エスケープした名前で探す。置き換え後の文字は関数で返す
            // ("$&" などが特別な意味にならないように)
            rootAttrHtml = rootAttrHtml.replace('フォルダ情報: ' + escapeHtml(rootName), () => '全体情報: ' + escapeHtml(rootName));
            rootTooltipHtml = rootAttrHtml;
          } else {
            rootAttrHtml = `<div class="attr-row attr-header">全体情報: ${escapeHtml(rootName)}</div><div class="attr-row attr-note">管理XMLが見つかりません。</div>`;
            rootTooltipHtml = rootAttrHtml;
          }
          loadingStatus.innerText = `ツリーを展開中...`;
          let treeData = [];
          let createdFolders = new Set();
          let fileCounter = 0;
          const visibleFiles = filesArray.filter(f => {
            const ext = f.name.split('.').pop().toLowerCase();
            return !HIDDEN_EXTENSIONS.includes(ext);
          });
          if (visibleFiles.length === 0) {
            loadingStatus.innerText = "表示できるファイルがありませんでした。";
            // 【変更 0.109】false を返して、呼び出し元 (startBuild) に
            // 「画面は組み上がっていない」ことを伝える。
            // 以前はここで素の return をしており、フォルダ選択ボタンが
            // 無効のまま戻らなかった。
            return false;
          }
          treeData.push({
            id: "root",
            parent: "#",
            text: `<span>${rootName}</span>`,
            icon: "jstree-folder",
            state: {
              opened: true
            },
            customOrder: 0
          });
          createdFolders.add("root");
          AppState.files.push({
            id: "root",
            name: rootName,
            type: 'folder',
            file: null,
            attrHtml: rootAttrHtml,
            tooltip: rootTooltipHtml,
            hasRef: false,
            refFiles: [],
            smartLabel: rootName
          });
          visibleFiles.forEach(f => {
            let parts = f.customPath.split('/');
            let currentParent = "root";
            for (let i = 1; i < parts.length; i++) {
              let part = parts[i];
              let isFile = (i === parts.length - 1);
              let nodeId = currentParent + "/" + part;
              if (isFile) {
                let ext = part.split('.').pop().toLowerCase();
                let category = getFileCategory(ext);
                let mapKey = f.customPath.toLowerCase();
                let meta = metadataMap[mapKey];
                let displayText = '';
                let tooltipHtml = '';
                let attrHtml = meta ? meta.html : "";
                let hasAttributes = meta && meta.treeExtra && meta.treeExtra.trim() !== '';
                let hasRef = meta ? meta.hasRef : false;
                let refFiles = meta && meta.refFiles ? meta.refFiles : [];
                let smartLabel = hasAttributes ? meta.treeExtra : part;
                if (hasAttributes) {
                  displayText = `<span>${escapeHtml(meta.treeExtra)}</span>`;
                  tooltipHtml = attrHtml;
                } else {
                  displayText = `<span style="color:#999;">${part}</span>`;
                  tooltipHtml = `<div class="attr-row attr-header">ファイル情報: ${part}</div><div class="attr-row attr-note">※XML上に紐づく属性情報が見つかりません。</div>`;
                }
                if (hasRef) {
                  displayText += ` <span style="font-size: 1.1em; margin-left: 4px;" title="参考図あり">🗺️</span>`;
                }
                treeData.push({
                  id: nodeId,
                  parent: currentParent,
                  text: displayText,
                  // 【追加 0.200】ツリーに出す名前を文字のまま持つ (コードレビュー_0184・0193・0199)。
                  // 0.199 までは text (HTML) からタグを正規表現で剥がしていたため、表題の「<」から
                  // 後ろが消えていた (例: 管径φ<300 の施工写真 → 管径φ)。
                  label: smartLabel + (hasRef ? ' 🗺️' : ''),
                  icon: "jstree-file",
                  customOrder: 1000000 + fileCounter++
                });
                AppState.files.push({
                  id: nodeId,
                  name: part,
                  type: category,
                  file: f,
                  attrHtml: attrHtml,
                  tooltip: tooltipHtml,
                  hasRef: hasRef,
                  refFiles: refFiles,
                  smartLabel: smartLabel,
                  group: meta ? meta.group : null,  // 【v0.95】分類表示モード用
                  fields: meta ? meta.fields : null, // 【v0.98】管理項目一覧表用
                  title: (meta && meta.title) ? meta.title : '' // 【v1.00】表題
                });
              } else {
                if (!createdFolders.has(nodeId)) {
                  let openedState = false;
                  let dNameLower = part.toLowerCase();
                  let relativePath = nodeId.replace(/^root\//, '').toLowerCase();
                  let fMeta = folderOrderMap[relativePath];
                  if (!fMeta) fMeta = folderOrderMap[dNameLower];
                  let cOrder = fMeta ? fMeta.order : folderOrderCounter++;
                  let jpName = fMeta && fMeta.jpName ? fMeta.jpName : "";
                  let displayText = `<span>${part}</span>`;
                  if (jpName && jpName !== part) {
                    displayText = `<span>${jpName}</span>`;
                  }
                  let folderDispName = jpName ? jpName : part;
                  treeData.push({
                    id: nodeId,
                    parent: currentParent,
                    text: displayText,
                    // 【追加 0.279】名前を文字のまま持つ (タグを剥がすと日本語名の < から後ろが消えた。コードレビュー_0277 の R6)
                    label: folderDispName,
                    icon: "jstree-folder",
                    state: {
                      opened: openedState
                    },
                    customOrder: cOrder
                  });
                  createdFolders.add(nodeId);
                  let folderMetadata = folderMetadataMap[nodeId];
                  let folderAttrHtml = folderMetadata ? folderMetadata.html : `<div class="attr-row attr-header">フォルダ: ${escapeHtml(folderDispName)}</div><div class="attr-row attr-note">※固有のXML属性情報はありません。</div>`;
                  AppState.files.push({
                    id: nodeId,
                    name: folderDispName,
                    type: 'folder',
                    file: null,
                    attrHtml: folderAttrHtml,
                    tooltip: folderAttrHtml,
                    hasRef: false,
                    refFiles: [],
                    smartLabel: folderDispName
                  });
                }
              }
              currentParent = nodeId;
            }
          });
          // -------------------------------------------------------------------------------------------------
          let childrenMap = {};
          treeData.forEach(node => {
            if (!childrenMap[node.parent]) childrenMap[node.parent] = [];
            childrenMap[node.parent].push(node);
          });
          for (let parentId in childrenMap) {
            childrenMap[parentId].sort((a, b) => a.customOrder - b.customOrder);
          }
          // 【性能改善 0.104】id → ノード の索引。
          // buildNativeTreeData() はノード1件ごとに treeData.find() で
          // 全件を線形探索していたため、成果品の点数の2乗で効いていた
          // (10,000 点で読み込み時間の約 26% がここ)。Map で一度に引く。
          const treeById = new Map();
          treeData.forEach(node => treeById.set(node.id, node));
          // -------------------------------------------------------------------------------------------------
          // ネイティブHTMLツリー用のデータ変換
          function buildNativeTreeData(nodeId) {
            const jsTreeNode = treeById.get(nodeId);
            if (!jsTreeNode) return null;
            const isFolder = jsTreeNode.icon === "jstree-folder";
            let hasSubFolder = false;
            let children = [];
            if (childrenMap[nodeId]) {
              hasSubFolder = childrenMap[nodeId].some(child => child.icon === "jstree-folder");
              children = childrenMap[nodeId].map(child => buildNativeTreeData(child.id)).filter(Boolean);
            }
            let rawText = jsTreeNode.label !== undefined ? jsTreeNode.label : jsTreeNode.text.replace(/<[^>]*>?/gm, '');
            // 【追加 0.104】要領のフォルダ一覧に無いフォルダに印を付ける。
            // 「要領・基準に適合した電子成果品を閲覧する」のが目的なので、
            // 規定外の名前は目で分かるようにしておく。
            let offSpec = false;
            if (isFolder && nodeId !== 'root') {
              offSpec = !isSpecFolder(String(nodeId).split('/').pop(), folderOrderMap, nodeId);
            }
            // 【v0.96】フォルダには 要領のフォルダ名 <CODE> と 配下のファイル件数 を添える。
            // 例: 発注図 <DRAWINGS>  (54)  ── 市販ソフトの左ツリーと同じ読み方ができる。
            if (isFolder && nodeId !== 'root') {
              const code = String(nodeId).split('/').pop();
              let n = 0;
              const countLeaves = nd => {
                if (!nd.children || nd.children.length === 0) {
                  if (nd.icon !== '📁') n++;
                  return;
                }
                nd.children.forEach(countLeaves);
              };
              children.forEach(countLeaves);
              if (code && code.toUpperCase() !== rawText.toUpperCase()) rawText += ' <' + code + '>';
              if (n > 0) rawText += '  (' + n + ')';
            }
            return {
              id: jsTreeNode.id,
              text: rawText,
              icon: isFolder ? '📁' : '📄',
              offSpec: offSpec,
              state: {
                collapsed: !(nodeId === "root" || hasSubFolder)
              },
              children: children.length > 0 ? children : undefined
            };
          }
          const nativeTreeData = [];
          if (childrenMap["#"]) {
            childrenMap["#"].forEach(rootNode => {
              const nodeData = buildNativeTreeData(rootNode.id);
              if (nodeData) nativeTreeData.push(nodeData);
            });
          }
          let sortedTreeIds = [];

          // ツリーを親→子の順(行きがけ順)でたどり、id を並べ直す。
          // これがフォルダ表示の並び順そのものになる。
          // 【注意 0.137】ここで決まるのは AppState.files の並びだけで、
          // 「次のファイル/前のファイル」(◀▶ とスペースキー) の移動順は
          // treeNeighborIndex() が TreeView.nodes から決める。分類表示では
          // 画面の並びがこことは違うため、こちらを基準にすると行が飛ぶ。
          function traverseJsTreeIds(nodeId) {
            sortedTreeIds.push(nodeId);
            if (childrenMap[nodeId]) {
              childrenMap[nodeId].forEach(child => traverseJsTreeIds(child.id));
            }
          }
          if (childrenMap["#"]) {
            childrenMap["#"].forEach(rootNode => traverseJsTreeIds(rootNode.id));
          }
          // 【性能修正 v0.89】indexOf を比較関数の中で呼ぶと O(n^2 log n) になり、
          // 数千ファイル規模の電子成果品でツリー構築が数十秒単位で固まっていた。
          // 事前に順序表(Map)を作って O(n log n) にする。
          const orderMap = new Map();
          sortedTreeIds.forEach((id, i) => orderMap.set(id, i));
          AppState.files.sort((a, b) => (orderMap.get(a.id) ?? 0) - (orderMap.get(b.id) ?? 0));
          // インデックスマップの構築
          AppState.fileIdMap.clear();
          AppState.fileNameMap.clear();
          AppState.fileNameAll.clear();   // 【追加 0.279】
          AppState.deliveryCache = new Map();
          AppState.files.forEach((f, index) => {
            AppState.fileIdMap.set(f.id, index);
            if (f.name) {
              AppState.fileNameMap.set(f.name.toLowerCase(), index);
              // 【追加 0.279】同じ名前をすべて持つ (refIndexOf で成果品ごとに選ぶ)
              const k = f.name.toLowerCase();
              if (!AppState.fileNameAll.has(k)) AppState.fileNameAll.set(k, []);
              AppState.fileNameAll.get(k).push(index);
            }
          });
          // 【追加 0.148】参考図の逆引き索引。添字が確定したここで 1 回だけ作る。
          buildRefIndex();
          // 【追加 0.152】ツリーの参考図の行に「この図を参照している写真の枚数」を
          // 出す。0.151 まで、ツリーの印は「参考図を持つ写真」側の 🗺️ だけで、
          // 参考図そのものには何も付かなかった。ツリーから参考図を開く手掛かりが
          // 無いので、関連の帯 (0.150) に出会う機会が写真からの一方向に限られて
          // いた。枚数は逆引き索引が出来た後でないと分からないので、ここで後から
          // 文字列に差し込む。分類ツリーはこの後この配列から作るので、両方に載る。
          (function markRefNodes(nodes) {
            nodes.forEach(nd => {
              if (nd.children && nd.children.length) {
                markRefNodes(nd.children);
                return;
              }
              const i = AppState.fileIdMap.get(nd.id);
              if (i === undefined) return;
              const f = AppState.files[i];
              // 写真側の 🗺️ はツリーを組むときに既に付いている。ここで足すのは
              // 参考図側の 📷 n だけ。
              if (!f || f.hasRef) return;
              nd.text += treeRefMark(f);
            });
          })(nativeTreeData);
          // 全てのXML解析が完了し、必要な文字列情報(HTML等)の抽出が終わったため、DOMツリーの永続キャッシュを破棄する
          xmlFiles.forEach(file => {
            delete file.parsedDoc;
          });
          // 【v0.95】分類表示モード用のツリーを作る。
          // ファイルノードの id はフォルダ表示とまったく同じものを使い回すので、
          // 選択・プレビュー・参考図ジャンプ・検索はモードを問わずそのまま動く。
          const classTreeData = buildClassTreeData(nativeTreeData);
          TreeMode.trees = { folder: nativeTreeData, group: classTreeData };
          TreeMode.hasGroups = classTreeData !== nativeTreeData;

          loadingStatus.innerText = "画面を構築しています...";
          setTimeout(() => {
            TreeMode.init();            // 【v0.95】保存されたモードでツリーを描画
            TreeAuth.start();           // 【追加 0.219】ツリーの検証の印
            if (AppState.files.length > 0) showPreview(0);
            // 【追加 0.152】参考図の欠落を 1 度だけ知らせる。件数が多いと名前で
            // 埋まるので、先頭 3 件だけ挙げて残りは件数にする。
            if (AppState.refMissing.length > 0) {
              const m = AppState.refMissing;
              const head = m.slice(0, 3).join('、');
              showToast('管理XMLに書かれた参考図 ' + m.length + ' 件が、電子成果品に' +
                '含まれていません (' + head + (m.length > 3 ? ' ほか ' + (m.length - 3) + ' 件' : '') + ')',
                'warning');
            }
          }, 50);
        }
