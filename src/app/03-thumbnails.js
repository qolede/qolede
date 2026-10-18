        // -------------------------------------------------------------------------------------------------
        // 【追加 0.107】一覧を作り直す前に、今のサムネイルの画素バッファを解放する。
        // canvas は width/height を 0 にした時点で backing store が捨てられる。
        //
        // 【追加 0.109】あわせて一覧の「世代番号」を進める。
        // 0.108 は「キャンバスが DOM から外れたか (isConnected)」だけで古い予約を
        // 捨てていた。今は一覧を innerHTML ごと差し替えるので結果は同じだが、
        // これは「一覧の DOM は毎回作り直される」という実装詳細に寄りかかった
        // 判定である。将来キャンバスを使い回すようにすると「DOM には居るが
        // 別のフォルダのもの」を見分けられず、同じ不具合が戻る。
        // 世代番号なら「この予約が今表示している一覧のものか」を直接表せる。
        function bumpGalleryGeneration() {
          AppState.galleryGeneration = (AppState.galleryGeneration || 0) + 1;
        }
        // 予約が現在の世代のものか。画面から外れたキャンバスも引き続き弾く。
        function isThumbTaskStale(task) {
          if (task.gen !== undefined && task.gen !== AppState.galleryGeneration) return true;
          if (task.canvas && task.canvas.isConnected === false) return true;
          return false;
        }
        function releaseGalleryCanvases() {
          bumpGalleryGeneration();
          thumbObserver.disconnect();
          const c = document.getElementById('gallery-container');
          if (!c) return;
          c.querySelectorAll('canvas').forEach(cv => {
            try {
              cv.width = 0;
              cv.height = 0;
              cv.__renderedPx = 0;
            } catch (e) {}
          });
        }
        // 積んであるサムネイル生成の予約を、1 件ずつ順番に片付ける。
        //
        // 並列にしないのは、CAD の解析がワーカーを 1 つ使う重い処理で、
        // 同時に走らせるとかえって全体が遅くなるうえ、同じキャンバスへの
        // 二重描画も起きうるため。isThumbProcessing で二重起動を防ぎ、
        // isThumbPaused は「今は主表示を優先したい」ときに立てる。
        // 10ms の待ちを挟むのは、この処理でブラウザを詰まらせないため。
        async function processThumbQueue() {
          if (AppState.isThumbProcessing || AppState.isThumbPaused) return;
          if (AppState.thumbQueue.length === 0) return;
          AppState.isThumbProcessing = true;
          const generation = AppState.datasetGeneration;
          try {
          while (generation === AppState.datasetGeneration && AppState.thumbQueue.length > 0 && !AppState.isThumbPaused) {
            const task = AppState.thumbQueue.shift();
            // 【修正 0.107】別のフォルダへ移ると一覧の DOM は作り直されるが、
            // 積んであったサムネイル生成の予約はそのまま実行され続けていた。
            // 画面に無いキャンバスのために CAD を解析して描くのは丸ごと無駄で、
            // 実測では移動時点で残っていた 12 枚すべてが移動後も描かれていた
            // (図面の解析は 1 枚あたり数百ミリ秒かかることがある)。
            // すでに文書から外れたキャンバスの予約は捨てる。
            // 【変更 0.109】判定を isThumbTaskStale() にまとめ、世代番号でも見る。
            if (isThumbTaskStale(task)) {
              if (task.url) revokePreviewUrl(task.url);
              continue;
            }
            try {
              const px = task.px || Gallery.thumbPx();
              // 【追加 0.109】解析が終わって描き込む直前にもう一度確かめる。
              // CAD の解析は 1 枚あたり数百ミリ秒かかることがあり、その間に
              // 利用者がフォルダを移ると、0.108 では「着手済みの 1 枚」だけが
              // 移動後も描かれていた (0.107 の実測で 12 枚中 1 枚)。
              const stale = () => isThumbTaskStale(task);
              if (task.fileData.type === 'cad') {
                await renderCadThumbnail(task.fileData.file, task.canvas, px, stale);
              } else if (task.fileData.type === 'office') {   // 【追加 0.181】
                await renderOfficeThumbnail(task.fileData, task.canvas, px, stale);
              } else if (task.fileData.type === 'text') {     // 【追加 0.183】
                await TextThumb.render(task.fileData, task.canvas, px, stale);
              } else if (task.fileData.file && task.fileData.file.name.toLowerCase().endsWith('.pdf')) {
                await renderPdfThumbnail(task.url, task.canvas, px, stale);
              }
            } catch (err) {
              console.error('サムネイル生成エラー:', err);
            } finally {
              // 【修正】どんなエラーが起きても確実にBlob URLを解放する
              if (task.url) revokePreviewUrl(task.url);
            }
            await new Promise(resolve => setTimeout(resolve, 10));
          }
          } finally {
            AppState.isThumbProcessing = false;
            if (AppState.thumbQueue.length && !AppState.isThumbPaused) processThumbQueue();
          }
        }
        // -------------------------------------------------------------------------------------------------
        function refreshTiffThumbnail(el, fileData, px, onError) {
          const generation = AppState.galleryGeneration;
          const request = el.__tiffRequest = (el.__tiffRequest || 0) + 1;
          const stale = () => !el.isConnected || generation !== AppState.galleryGeneration || request !== el.__tiffRequest;
          el.__requestedPx = px;
          decodeTiffToBlobUrl(fileData.file, stale, px).then(url => {
            if (stale()) { revokePreviewUrl(url); return; }
            if (el.__tiffUrl) revokePreviewUrl(el.__tiffUrl);
            el.__tiffUrl = url;
            const release = () => { revokePreviewUrl(url); if (el.__tiffUrl === url) el.__tiffUrl = null; };
            el.onload = () => { release(); if (!stale()) el.__renderedPx = px; };
            el.onerror = () => { release(); if (!stale() && onError) onError(); };
            el.src = url;
          }).catch(e => { if (!stale() && e.name !== 'AbortError' && onError) onError(e); });
        }
        // 縮小画像を省略した場合は、画像が壊れているとは判定しない。
        function showTiffThumbnailError(el, error, className = 'gallery-icon') {
          const icon = document.createElement('div');
          icon.className = className;
          if (error && error.code === 'TIFF_THUMB_SKIPPED') {
            icon.textContent = '🖼️';
            icon.title = '大きい画像のため縮小画像を省略しました。クリックして表示を試せます。';
          } else {
            icon.textContent = '❌';
            icon.style.opacity = '0.7';
            icon.title = error && error.message ? error.message : '画像を読み込めませんでした。';
          }
          icon.setAttribute('role', 'img');
          icon.setAttribute('aria-label', icon.title);
          if (el.parentNode) el.parentNode.replaceChild(icon, el);
        }
        const thumbObserver = new IntersectionObserver((entries, observer) => {
          entries.forEach(entry => {
            if (entry.isIntersecting) {
              const el = entry.target;
              const index = el.dataset.fileIndex;
              if (index === undefined) return;
              const fileData = AppState.files[index];
              if (!fileData || !fileData.file) return;
              const url = (fileData.type === 'office' || fileData.type === 'text') ? null : createTrackedObjectURL(fileData.file);   // 【変更 0.181・0.183】
              if (el.tagName.toLowerCase() === 'img') {
                const ext = fileData.name.split('.').pop().toLowerCase();
                const showBrokenIcon = error => showTiffThumbnailError(el, error);
                if (ext === 'tif' || ext === 'tiff') {
                  revokePreviewUrl(url);
                  el.__fileIndex = Number(index);
                  refreshTiffThumbnail(el, fileData, Gallery.thumbPx(), showBrokenIcon);
                } else if (ext === 'svgz') {   // 【追加 0.250】展開した SVG を出す
                  revokePreviewUrl(url);
                  const gen = AppState.galleryGeneration;   // 【追加 0.251】一覧を作り直した後の結果は捨てる (R5)
                  const gone = () => !el.isConnected || gen !== AppState.galleryGeneration;   // 【追加 0.257】要らなくなった (N2)
                  Svgz.thumb(fileData.file, gone).then(svg => {   // 【変更 0.251】1 件ずつ・覚えない (R2・R5)
                    if (gone()) return;
                    const u = createTrackedObjectURL(svg);
                    el.onload = () => revokePreviewUrl(u);
                    el.onerror = () => { revokePreviewUrl(u); showBrokenIcon(); };
                    el.src = u;
                  }).catch(e => { if (el.isConnected && !(e && e.name === 'AbortError')) showBrokenIcon(e); });
                } else {
                  el.onload = () => revokePreviewUrl(url);
                  el.onerror = () => {
                    revokePreviewUrl(url);
                    showBrokenIcon();
                  };
                  el.src = url;
                }
              } else if (el.tagName.toLowerCase() === 'canvas') {
                // 列数変更で作り直せるよう、どのファイルの縮小画像かを覚えておく
                el.__fileIndex = Number(index);
                AppState.thumbQueue.push({
                  url: url,
                  canvas: el,
                  fileData: fileData,
                  px: Gallery.thumbPx(),
                  gen: AppState.galleryGeneration   // 【追加 0.109】どの一覧の予約か
                });
                processThumbQueue();
              }
              el.removeAttribute('data-file-index');
              observer.unobserve(el);
            }
          });
        }, {
          root: document.getElementById('view-folder'),
          rootMargin: '200px'
        });
        // -------------------------------------------------------------------------------------------------
        async function renderCadThumbnail(file, canvas, px, stale) {
          try {
            const size = px || 150;
            const doc = await parseCadInWorker(file, 8000);
            // 【追加 0.109】解析中にフォルダを移られていたら、ここで捨てる。
            // 描いても誰も見ないうえ、作り直された一覧を汚す可能性がある。
            if (typeof stale === 'function' && stale()) return;
            // 【変更 0.105】size は Gallery.thumbPx() = タイル実寸 × dpr × 2 なので、
            // 描画側にも同じ倍率を伝えて論理サイズをタイル実寸に合わせる。
            const renderer = new CadRenderer(canvas, true, Gallery.OVERSAMPLE);
            canvas.width = size;
            canvas.height = size;
            renderer.render(doc);
            renderer.doc = null;
            canvas.__renderedPx = size;
          } catch (err) {
            console.error("CADサムネイル生成エラー:", file.name, err);
            const icon = document.createElement('div');
            icon.className = 'gallery-icon';
            icon.innerText = '📐';
            if (canvas.parentNode) canvas.parentNode.replaceChild(icon, canvas);
          }
        }
        // -------------------------------------------------------------------------------------------------
        // =================================================================================================
        // 【追加 0.183】Markdown を整形して表示する (md・markdown)
        //
        // 【変更 0.189】自前の読み取りをやめ、同梱の markdown-it (0.278 から 14.3.3。id="qd-markdown-it") で HTML にする。
        //   CommonMark に沿い、表・取り消し線・チェック付き箇条書き・脚注・参照リンク・文字参照にも対応。
        //   日本語の強調 (**「重要」**です) は markdown-it-cj-friendly で正しく太字にする。
        //   自前の版は "[a](" の繰り返しなどで長さの 2 乗の時間がかかり、画面が固まることがあった。
        // 文書の中の HTML はそのまま文字として出す (<br> だけは改行にする)。スクリプトは動かない。
        // リンクは http・https・mailto だけを新しいタブで開く。画像は読み込まず、代わりの文字を出す。
        // =================================================================================================
        const MdRender = {
          esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); },
          HR: /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/,
          OK_URL: /^(https?:|mailto:)/i,
          md: null,
          // markdown-it を一度だけ用意する (id="qd-markdown-it" の script が window.QdMarkdownIt を置く)
          engine() {
            if (MdRender.md) return MdRender.md;
            const lib = window.QdMarkdownIt;
            if (!lib || !lib.MarkdownIt) throw new Error('markdown-it が読み込まれていません');
            const md = new lib.MarkdownIt({ html: false, linkify: true, breaks: false, typographer: false });
            md.linkify.set({ fuzzyLink: false, fuzzyEmail: false });   // http://・https://・mailto: の付いたものだけ
            // URL のすぐ後に和文の句読点・括弧が続くとき (https://example.jp/a。参照)、そこで URL を切る。
            // linkify-it 5 は「。」「、」「（」なども URL の一部とみなすため。
            const CUT = /[\u3000-\u303F\uFF01-\uFF0F\uFF1A-\uFF20\uFF3B-\uFF40\uFF5B-\uFF65]/;
            const cut = (m) => {
              const k = m ? m.raw.search(CUT) : -1;
              if (k > 0) { m.raw = m.raw.slice(0, k); m.text = m.raw; m.url = m.url.slice(0, m.url.length - (m.lastIndex - m.index - k)); m.lastIndex = m.index + k; }
              return m;
            };
            const atStart = md.linkify.matchAtStart.bind(md.linkify);
            md.linkify.matchAtStart = (text) => cut(atStart(text));
            const matchAll = md.linkify.match.bind(md.linkify);
            md.linkify.match = (text) => { const r = matchAll(text); return r && r.map(cut); };
            md.use(lib.cjFriendly).use(lib.taskLists).use(lib.footnote);
            // リンク・画像の行き先: http・https・mailto だけ通す (画像は下で代わりの文字にする。data: も描かない)
            md.validateLink = (url) => MdRender.OK_URL.test(String(url).trim()) || /^data:image\//i.test(String(url).trim());
            const esc = md.utils.escapeHtml;
            const r = md.renderer.rules;
            r.image = (tokens, i, opts, env, self) => {
              const tok = tokens[i];
              const src = tok.attrGet('src') || '';
              const alt = self.renderInlineAsText(tok.children || [], opts, env);
              return '<span class="md-img" title="画像は表示しません: ' + esc(src.slice(0, 300)) + '">🖼 ' + esc(alt || src.slice(0, 300)) + '</span>';
            };
            r.link_open = (tokens, i, opts, env, self) => {
              const tok = tokens[i];
              const href = tok.attrGet('href') || '';
              if (/^data:/i.test(href)) { tok.attrs = [['class', 'md-link']]; return '<span class="md-link">'; }
              tok.attrSet('target', '_blank');
              tok.attrSet('rel', 'noopener noreferrer');
              tok.attrSet('title', md.normalizeLinkText(href));
              return self.renderToken(tokens, i, opts);
            };
            r.link_close = (tokens, i, opts, env, self) => {
              for (let k = i - 1; k >= 0; k--) {
                if (tokens[k].type === 'link_open' && tokens[k].level === tokens[i].level) return tokens[k].attrGet('class') === 'md-link' ? '</span>' : '</a>';
              }
              return '</a>';
            };
            const fence = (tokens, i) => '<pre class="md-code"><code>' + esc(tokens[i].content.replace(/\n$/, '')) + '</code></pre>\n';
            r.fence = fence;
            r.code_block = fence;
            r.table_open = () => '<div class="md-table"><table>\n';
            r.table_close = () => '</table></div>\n';
            // 文書の中の <br> だけは改行にする (表の中の改行によく使われる。他の HTML は文字のまま)
            md.inline.ruler.before('autolink', 'qd_br', (state, silent) => {
              if (state.src.charCodeAt(state.pos) !== 0x3C) return false;
              const m = /^<br\s*\/?>/i.exec(state.src.slice(state.pos, state.pos + 8));
              if (!m) return false;
              if (!silent) state.push('hardbreak', 'br', 0);
              state.pos += m[0].length;
              return true;
            });
            // 【変更 0.200】HTML のコメント (<!-- … -->) は出さない。0.199 までは解析の前に文書全体から
            // 正規表現で消していたため、コードの塊やインラインコードの中のコメント (HTML・XML の説明の
            // コード例) まで消えていた (コードレビュー_0193・0199)。markdown-it の規則にすると、コードは
            // 先に切り出されるので中には届かない。
            //   ブロック: 行頭 (字下げ 3 文字まで) の <!-- から --> までの塊。--> の後ろに文が続くなら段落として扱う。
            //   閉じの無い <!-- は文字のまま出す。
            //   インライン: 文中の <!-- … -->。
            // 【変更 0.209】閉じの --> を探した結果を覚えておく。閉じの無い <!-- が何万も並ぶと、
            // そのたびに文書の終わりまで探し直して、200 KB の文書で 40 秒ほど固まっていた。
            //   ある位置から探して無ければ、それより後ろから探しても無い。
            //   ある位置から探して c で見つかれば、その位置と c のあいだから探しても c。
            const closeAt = (state, from) => {
              const k = state.__qdClose || (state.__qdClose = { none: Infinity, from: -1, at: -1 });
              if (from >= k.none) return -1;
              if (from >= k.from && from <= k.at) return k.at;
              const c = state.src.indexOf('-->', from);
              if (c < 0) k.none = Math.min(k.none, from); else { k.from = from; k.at = c; }
              return c;
            };
            md.block.ruler.before('paragraph', 'qd_comment', (state, start, end, silent) => {
              const pos = state.bMarks[start] + state.tShift[start];
              if (state.sCount[start] - state.blkIndent >= 4) return false;
              if (state.src.slice(pos, pos + 4) !== '<!--') return false;
              const close = closeAt(state, pos + 4);
              if (close < 0) return false;   // 閉じが無ければ文字のまま出す (0.199 までと同じ)
              let line = start;
              while (line < end - 1 && state.eMarks[line] < close + 3) line++;
              if (state.eMarks[line] < close + 3) return false;   // この塊 (引用・箇条書きの中など) の外で閉じている
              if (state.src.slice(close + 3, state.eMarks[line]).trim()) return false;
              if (silent) return true;
              state.line = line + 1;
              return true;
            }, { alt: ['paragraph', 'reference', 'blockquote', 'list'] });
            md.inline.ruler.before('autolink', 'qd_comment', (state) => {
              if (state.src.charCodeAt(state.pos) !== 0x3C || state.src.slice(state.pos, state.pos + 4) !== '<!--') return false;
              const e = closeAt(state, state.pos + 4);
              if (e < 0) return false;
              state.pos = e + 3;
              return true;
            });
            MdRender.md = md;
            return md;
          },
          render(text) {
            let src = String(text).replace(/^﻿/, '').replace(/\r\n?/g, '\n');   // コメントは engine() の規則で消す (0.200)
            let head = '';
            // 先頭の --- で囲んだ設定 (YAML) は、コードの塊として出す
            const lines = src.split('\n', 82);
            if (/^---\s*$/.test(lines[0] || '')) {
              const k = lines.findIndex((l, i) => i > 0 && i < 80 && /^(---|\.\.\.)\s*$/.test(l));
              if (k > 0) {
                head = '<pre class="md-code md-front"><code>' + MdRender.esc(lines.slice(1, k).join('\n')) + '</code></pre>';
                let p = 0;
                for (let n = 0; n <= k; n++) p = src.indexOf('\n', p) + 1;
                src = p > 0 ? src.slice(p) : '';
              }
            }
            // 脚注の id が画面の他の部品と重ならないよう、文書ごとの印を付ける
            return head + MdRender.engine().render(src, { docId: 'qdmd' + (++MdRender.seq) });
          },
          seq: 0
        };
        // =================================================================================================
        // 【追加 0.183】文字ファイルの縮小画像 (ギャラリー)
        //
        // ファイルの先頭 (24 KB) だけを読み、文字コードを判定して、紙に印刷したような見た目で描く。
        //   文字 (txt・log・json など): 等幅の書体で先頭の行を折り返して描く。
        //   Markdown: 見出しを太く大きく、強調やリンクの記号を外して描く。
        //   CSV・TSV: 先頭の行と列を罫線つきの表で描く (1 行目は見出しとして色をつける)。
        // =================================================================================================
        const TextThumb = {
          HEAD: 24 * 1024,
          MONO: '"BIZ UDGothic", "BIZ UDゴシック", "MS Gothic", "ＭＳ ゴシック", "Osaka-Mono", Consolas, monospace',
          SANS: '"BIZ UDPGothic", "BIZ UDPゴシック", Meiryo, "メイリオ", "Yu Gothic", "游ゴシック", "Hiragino Sans", sans-serif',
          async read(file) {
            const u8 = new Uint8Array(await file.slice(0, TextThumb.HEAD).arrayBuffer());
            let text;
            try { text = new TextDecoder(TextView.detect(u8)).decode(u8); } catch (e) { text = new TextDecoder('shift_jis').decode(u8); }
            if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
            return { text, cut: file.size > u8.length };
          },
          async render(fileData, canvas, px, stale) {
            const size = px || 150;
            const file = fileData.file;
            const toIcon = () => {
              const icon = document.createElement('div');
              icon.className = 'gallery-icon';
              icon.textContent = '📝';
              if (canvas.parentNode) canvas.parentNode.replaceChild(icon, canvas);
            };
            try {
              const { text, cut } = await TextThumb.read(file);
              if (stale()) return;
              if (!text.trim()) { toIcon(); return; }
              const ext = (fileData.name.split('.').pop() || '').toLowerCase();
              const csv = ['csv', 'tsv', 'tab'].includes(ext);
              // 用紙: 文字は縦長 (320 × 427)、表は横長 (320 × 240) の単位で描き、キャンバスに合わせて縮める
              // (A4 に 10.5 ポイントで印刷したより少し大きめ。一覧の小さなタイルでも行の形が見えるように)
              const UW = 320, UH = csv ? 240 : 427;
              const k = size / Math.max(UW, UH);
              canvas.width = Math.max(1, Math.round(UW * k));
              canvas.height = Math.max(1, Math.round(UH * k));
              const ctx = canvas.getContext('2d');
              ctx.setTransform(1, 0, 0, 1, 0, 0);
              ctx.fillStyle = '#fff';
              ctx.fillRect(0, 0, canvas.width, canvas.height);
              ctx.setTransform(k, 0, 0, k, 0, 0);
              if (csv) TextThumb.drawTable(ctx, text, cut, ext === 'csv' ? ',' : '\t', UW, UH);
              else if (ext === 'md' || ext === 'markdown') TextThumb.drawLines(ctx, TextThumb.mdLines(text), UW, UH);
              else TextThumb.drawLines(ctx, text.split(/\r\n|\n|\r/).slice(0, 120).map(t => ({ t, font: TextThumb.MONO })), UW, UH);
              canvas.__renderedPx = size;
            } catch (err) {
              console.warn('文字の縮小画像:', file && file.name, err);
              if (!stale()) toIcon();
            }
          },
          // 【追加 0.200】HTML のコメントを除く。コードの囲み (``` ~~~) の中はそのまま残す。
          // コメントだけの行は詰める。
          // 【変更 0.203】コードの見分け方を本文の表示 (markdown-it) に近づけた (コードレビュー_0200 の 4)。
          //   ・囲みは、開いた記号の種類と数を覚え、同じ種類で同じ数以上の行だけを閉じとみなす
          //     (0.202 までは ``` か ~~~ の行が来るたびに開閉したので、```` の中の ``` で閉じていた)。
          //   ・字下げ 4 文字以上の行 (コード) はそのまま残す。
          //   ・バッククォートで囲んだインラインコードの中のコメントは消さない。
          fenceStep(st, l) {
            const m = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(l);
            if (!st.fence) {
              if (!m || (m[1][0] === '`' && m[2].indexOf('`') >= 0)) return false;
              st.fence = { ch: m[1][0], n: m[1].length };
              return true;
            }
            if (m && m[1][0] === st.fence.ch && m[1].length >= st.fence.n && !m[2].trim()) { st.fence = null; return true; }
            return false;
          },
          dropComments(lines) {
            const out = [];
            const st = { fence: null };
            let inC = false;
            for (const l of lines) {
              if (!inC && (TextThumb.fenceStep(st, l) || st.fence || /^( {4}|\t)/.test(l) || l.indexOf('<!--') < 0)) { out.push(l); continue; }
              let r = '', i = 0;
              while (i < l.length) {
                if (inC) { const e = l.indexOf('-->', i); if (e < 0) { i = l.length; break; } inC = false; i = e + 3; continue; }
                if (l[i] === '`') {   // インラインコードはそのまま写す
                  let n = 1;
                  while (l[i + n] === '`') n++;
                  const tick = '`'.repeat(n);
                  let j = l.indexOf(tick, i + n);
                  while (j >= 0 && l[j + n] === '`') { let k = j; while (l[k] === '`') k++; j = l.indexOf(tick, k); }
                  if (j < 0) { r += tick; i += n; continue; }
                  r += l.slice(i, j + n); i = j + n; continue;
                }
                if (l.startsWith('<!--', i)) { inC = true; i += 4; continue; }
                r += l[i]; i++;
              }
              if (r.trim()) out.push(r);
            }
            return out;
          },
          // Markdown の行を、描くための { t: 文字, size, bold, color, font, indent } に直す
          mdLines(text) {
            const out = [];
            const fst = { fence: null };   // 0.203: dropComments と同じ囲みの見分け方
            const plain = (s) => s.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
              .replace(/(\*\*|__|~~|`)/g, '').replace(/(^|[^*])\*(?=\S)([^*]*\S)\*/g, '$1$2').replace(/<br\s*\/?>/gi, ' ');
            let lines = TextThumb.dropComments(text.split(/\r\n|\n|\r/));
            // 先頭の --- で囲んだ設定 (YAML) は描かない
            if (/^---\s*$/.test(lines[0] || '')) {
              const k = lines.findIndex((l, i) => i > 0 && i < 80 && /^(---|\.\.\.)\s*$/.test(l));
              if (k > 0) lines = lines.slice(k + 1);
            }
            for (let i = 0; i < lines.length && out.length < 120; i++) {
              const l = lines[i];
              if (TextThumb.fenceStep(fst, l)) continue;
              if (fst.fence) { out.push({ t: l, font: TextThumb.MONO, color: '#555', size: 9 }); continue; }
              let m;
              if ((m = l.match(/^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/))) {
                const n = m[1].length;
                out.push({ t: plain(m[2]), bold: true, size: Math.max(11, 20 - n * 2.5), gap: n <= 2 ? 6 : 3, rule: n <= 2 });
                continue;
              }
              if (/^ {0,3}(=+|-+)\s*$/.test(l) && out.length && lines[i - 1] && lines[i - 1].trim()) {
                const p = out[out.length - 1];
                Object.assign(p, { bold: true, size: /=/.test(l) ? 17.5 : 15, gap: 6, rule: true });
                continue;
              }
              if (MdRender.HR.test(l)) { out.push({ t: '', rule: true }); continue; }
              if (/^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)+\|?\s*$/.test(l)) continue;
              if ((m = l.match(/^(\s*)>\s?(.*)$/))) { out.push({ t: plain(m[2]), color: '#666', indent: 10 }); continue; }
              if ((m = l.match(/^(\s*)([-+*]|\d+[.)])\s+(\[[ xX]\]\s+)?(.*)$/))) {
                const box = m[3] ? (/x/i.test(m[3]) ? '☑ ' : '☐ ') : '';
                out.push({ t: (/\d/.test(m[2]) ? m[2] + ' ' : '・') + box + plain(m[4]), indent: 6 + Math.min(4, Math.floor(m[1].length / 2)) * 10 });
                continue;
              }
              if (/^\s*\|/.test(l)) { out.push({ t: plain(l).replace(/^\s*\|\s*|\s*\|\s*$/g, '').split(/\s*\|\s*/).join('　'), font: TextThumb.SANS }); continue; }
              out.push({ t: plain(l.trim()) });
            }
            return out;
          },
          drawLines(ctx, lines, UW, UH) {
            const M = 18, maxW = UW - M * 2;
            let y = M;
            ctx.textBaseline = 'top';
            const widths = new Map();
            for (const ln of lines) {
              if (y >= UH - M) break;
              const size = ln.size || 10;
              const font = (ln.bold ? 'bold ' : '') + size + 'px ' + (ln.font || TextThumb.SANS);
              ctx.font = font;
              ctx.fillStyle = ln.color || '#222';
              const lh = Math.round(size * 1.45);
              const x0 = M + (ln.indent || 0);
              if (ln.gap && y > M) y += ln.gap;
              const t = String(ln.t || '').replace(/\t/g, '    ');
              if (!t) {
                if (ln.rule) { ctx.fillStyle = '#c8ccd2'; ctx.fillRect(M, y + 4, maxW, 1); y += 10; } else y += lh * 0.6;
                continue;
              }
              // 右端で折り返す (1 文字ずつの幅は書体ごとに覚えておく)
              let row = '', w = 0;
              const room = maxW - (ln.indent || 0);
              const cw = (c) => { const key = font + c; let v = widths.get(key); if (v === undefined) { v = ctx.measureText(c).width; widths.set(key, v); } return v; };
              for (const c of t) {
                const d = cw(c);
                if (w + d > room && row) {
                  ctx.fillText(row, x0, y);
                  y += lh;
                  if (y >= UH - M) break;
                  row = ''; w = 0;
                }
                row += c; w += d;
              }
              if (y >= UH - M) break;
              ctx.fillText(row, x0, y);
              y += lh;
              if (ln.rule) { ctx.fillStyle = '#c8ccd2'; ctx.fillRect(M, y, maxW, 1); y += 4; }
            }
          },
          drawTable(ctx, text, cut, delim, UW, UH) {
            const M = 10, RH = 15, FS = 9;
            let { rows } = OfficeCore.parseDelimited(text, delim, 4000);
            if (cut && rows.length > 1) rows = rows.slice(0, -1);     // 途中で切った最後の行は描かない
            const nRows = Math.min(rows.length, Math.floor((UH - M * 2) / RH));
            rows = rows.slice(0, nRows);
            const nCols = rows.reduce((a, r) => Math.max(a, r.length), 0);
            ctx.textBaseline = 'middle';
            ctx.font = FS + 'px ' + TextThumb.SANS;
            const widths = [];
            let total = 0;
            for (let c = 0; c < nCols && total < UW - M * 2; c++) {
              let w = 24;
              for (const r of rows) if (r[c]) w = Math.max(w, Math.min(110, ctx.measureText(String(r[c]).slice(0, 40)).width + 8));
              widths.push(w);
              total += w;
            }
            const right = Math.min(UW - M, M + total);
            const bottom = M + rows.length * RH;
            ctx.fillStyle = '#eaf0f7';
            ctx.fillRect(M, M, right - M, RH);
            for (let r = 0; r < rows.length; r++) {
              let x = M;
              const y = M + r * RH;
              ctx.font = (r === 0 ? 'bold ' : '') + FS + 'px ' + TextThumb.SANS;
              for (let c = 0; c < widths.length && x < right; c++) {
                const v = String(rows[r][c] == null ? '' : rows[r][c]);
                const w = Math.min(widths[c], right - x);
                if (v) {
                  ctx.save();
                  ctx.beginPath();
                  ctx.rect(x, y, w, RH);
                  ctx.clip();
                  ctx.fillStyle = '#222';
                  const num = /^[-+]?[\d,]*\.?\d+(?:[eE][-+]?\d+)?%?$/.test(v.trim()) && r > 0;
                  ctx.textAlign = num ? 'right' : 'left';
                  ctx.fillText(v, num ? x + w - 4 : x + 4, y + RH / 2 + 0.5);
                  ctx.restore();
                }
                x += widths[c];
              }
            }
            ctx.textAlign = 'left';
            ctx.strokeStyle = '#c8ccd2';
            ctx.lineWidth = 0.6;
            ctx.beginPath();
            for (let r = 0; r <= rows.length; r++) { ctx.moveTo(M, M + r * RH); ctx.lineTo(right, M + r * RH); }
            let x = M;
            ctx.moveTo(x, M); ctx.lineTo(x, bottom);
            for (const w of widths) { x = Math.min(right, x + w); ctx.moveTo(x, M); ctx.lineTo(x, bottom); }
            ctx.stroke();
          }
        };
        // =================================================================================================
        // 【追加 0.181】Excel・Word・PowerPoint の縮小画像 (ギャラリー)
        //
        // 表示用ライブラリ @silurus/ooxml の「画面に出さずに描く部品」で 1 ページ目を画像にする。
        //   Word: DocxDocument.renderPageToBitmap(0)
        //   PowerPoint: PptxPresentation.renderSlideToBitmap(0)
        //   Excel: XlsxWorkbook.renderViewportToBitmap (最初の表示シートの左上)
        // 呼ばれるのはサムネイルの列 (processThumbQueue) からで、1 件ずつ順番に作る。
        // 作った画像は File ごとに覚えておき、列数の変更で作り直さずに済むようにする。
        // =================================================================================================
        const OfficeThumb = {
          MAX_BYTES: 80 * 1024 * 1024,
          TIMEOUT_MS: 30000,
          XLSX_W: 640,               // Excel はこの大きさ (CSS px) で左上を描いてから縮める
          XLSX_H: 480,
          // 【変更 0.212】控えは新しい順に CACHE_MAX 件まで (コードレビュー_0209 の M6)。0.211 までは WeakMap で、
          // 鍵の File をデータセットが持ち続けるので、Office 文書の数だけ canvas が残っていた。
          cache: new Map(),          // File → { px, canvas } (古いものから捨てる)
          CACHE_MAX: 200,
          libMissing: false,         // ライブラリのフォルダが無かった (以後は試さない)
          lingering: 0,              // 【追加 0.244】時間切れにしたが、裏でまだ終わっていない処理の数 (R2)
          icon(file) {
            const e = (file && file.name ? file.name.split('.').pop() : '').toLowerCase();
            return /^x/.test(e) ? '📗' : (/^p/.test(e) ? '📙' : '📘');
          },
          // 文書を開いて 1 ページ目を ImageBitmap にする。返す前に文書は必ず閉じる。
          async bitmap(kind, buf, px, stale) {
            // 【追加 0.244】前の文書が時間切れのまま裏で動いているあいだは作らない (コードレビュー_0241 の R2、案 A)。
            // 同時に残る文書を、時間切れの 1 件と今の 1 件までに抑える。呼び出し元はアイコンにして理由を説明に出す
            if (OfficeThumb.lingering > 0) throw new Error('前の文書の縮小画像を作り終えていないため、アイコンで表示しています。');
            const m = await OoxmlLib.module(kind);
            if (stale()) return null;
            const opts = { useGoogleFonts: false, cjkFallback: 'jp' };
            let doc = null, timer = 0, timedOut = false;
            const work = (async () => {
              if (kind === 'docx') {
                doc = await m.DocxDocument.load(buf, opts);
                if (stale() || timedOut) return null;
                const sz = doc.pageSize(0);
                const portrait = !(sz && sz.widthPt > sz.heightPt);
                const w = portrait && sz && sz.heightPt > 0 ? Math.round(px * sz.widthPt / sz.heightPt) : px;
                return await doc.renderPageToBitmap(0, { width: Math.max(16, w), dpr: 1 });
              }
              if (kind === 'pptx') {
                doc = await m.PptxPresentation.load(buf, opts);
                if (stale() || timedOut) return null;
                const sw = doc.slideWidth || 16, sh = doc.slideHeight || 9;
                const w = sh > sw ? Math.round(px * sw / sh) : px;
                return await doc.renderSlideToBitmap(0, { width: Math.max(16, w), dpr: 1 });
              }
              doc = await m.XlsxWorkbook.load(buf, opts);
              if (stale() || timedOut) return null;
              let si = 0;
              for (let i = 0; i < doc.sheetCount; i++) { if (!doc.isHidden(i)) { si = i; break; } }
              return await doc.renderViewportToBitmap(si, { row: 0, col: 0, rows: 30, cols: 12 },
                { width: OfficeThumb.XLSX_W, height: OfficeThumb.XLSX_H, dpr: 1 });
            })();
            try {
              return await Promise.race([work, new Promise((_, reject) => {
                timer = setTimeout(() => { timedOut = true; reject(new Error('縮小画像の作成が 30 秒以内に終わりませんでした。')); }, OfficeThumb.TIMEOUT_MS);
              })]);
            } finally {
              clearTimeout(timer);
              // 打ち切ったときも、描き終わるのを待ってから閉じる (描画中に壊さない)
              const close = () => { if (doc) { try { doc.destroy(); } catch (e) {} doc = null; } };
              if (timedOut) {
                OfficeThumb.lingering++;   // 【追加 0.244】終わるまで数えておく (R2)
                work.then(b => { if (b && b.close) b.close(); close(); }, close)
                  .finally(() => { OfficeThumb.lingering = Math.max(0, OfficeThumb.lingering - 1); });
              } else close();
            }
          },
          // 【追加 0.182】内蔵の読み取り (OfficeCore) で画面の外に描き、画像 (キャンバス) にする。
          // Word は 1 ページ目、Excel は最初の (選ばれていた) シートの左上。
          async builtin(file, buf, px, stale) {
            const host = document.createElement('div');
            host.className = 'oc-thumb-host';
            host.setAttribute('aria-hidden', 'true');
            // 画面の外に置く (描画とレイアウトは普段どおり行われる)
            host.style.cssText = 'position:fixed;left:-30000px;top:0;width:' + OfficeThumb.XLSX_W + 'px;height:' +
              OfficeThumb.XLSX_H + 'px;overflow:hidden;background:#fff;color:#000;pointer-events:none;';
            document.body.appendChild(host);
            let doc = null, view = null;
            try {
              doc = await OfficeCore.open(file, buf);
              if (stale()) return null;
              let target, w, h;
              if (doc.kind === 'sheet') {
                host.classList.add('oc-sheet');
                let si = doc.active || 0;
                if (!doc.sheets[si] || doc.sheets[si].state !== 'visible') si = Math.max(0, doc.sheets.findIndex(x => x.state === 'visible'));
                view = await doc.sheet(si, host);
                if (!view || stale()) return null;
                host.appendChild(view.root);
                await view.start();
                target = host; w = OfficeThumb.XLSX_W; h = OfficeThumb.XLSX_H;
              } else {
                host.classList.add('oc-word');
                host.style.height = 'auto';
                host.style.width = '2400px';   // 用紙が縮まないよう、十分な幅を与える
                host.style.overflow = 'visible';
                const box = document.createElement('div');
                box.className = 'ofd-doc';
                host.appendChild(box);
                // 2 ページ目を描き始めたら止める (1 ページ目だけ要る)
                const enough = () => stale() || box.querySelectorAll('.ofd-page').length > 1;
                try { await doc.render(box, { stale: enough }); } catch (e) { if (!box.querySelector('.ofd-page')) throw e; }
                if (stale()) return null;
                target = box.querySelector('.ofd-page');
                if (!target) throw new Error('ページを描けませんでした。');
                w = target.offsetWidth; h = target.offsetHeight;
                // 内蔵の描き方は改ページしきれず 1 枚が縦に長くなることがあるので、用紙の比 (A4 縦) で切る
                h = Math.min(h, Math.round(w * 297 / 210));
              }
              if (!w || !h) throw new Error('大きさが 0 です。');
              return await OfficeThumb.snapshot(target, w, h, px);
            } finally {
              if (view) { try { view.destroy(); } catch (e) {} }
              if (doc) { try { doc.destroy(); } catch (e) {} }
              host.remove();
            }
          },
          // 要素を見た目どおりに複製して (見た目の指定を要素ごとに書き写す)、SVG の foreignObject
          // 経由でキャンバスに描く。w × h はもとの大きさ (CSS px)、px は作る画像の長辺。
          SNAP_PROPS: ['display', 'position', 'left', 'top', 'right', 'bottom', 'width', 'height', 'box-sizing',
            'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
            'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
            'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width',
            'border-top-style', 'border-right-style', 'border-bottom-style', 'border-left-style',
            'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color',
            'border-collapse', 'border-spacing', 'table-layout', 'background-color', 'color',
            'font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'letter-spacing',
            'text-align', 'text-indent', 'vertical-align', 'white-space', 'word-break', 'overflow-wrap',
            'text-decoration-line', 'text-decoration-style', 'overflow', 'transform', 'transform-origin',
            'writing-mode', 'opacity', 'z-index', 'float', 'clear', 'flex-direction', 'flex-wrap',
            'justify-content', 'align-items', 'gap', 'list-style-type', 'object-fit'],
          async snapshot(el, w, h, px) {
            const clone = el.cloneNode(true);
            const src = [el, ...el.querySelectorAll('*')];
            const dst = [clone, ...clone.querySelectorAll('*')];
            const imgs = [];
            for (let i = 0; i < src.length && i < dst.length; i++) {
              const o = src[i], c = dst[i];
              if (o.tagName === 'STYLE' || o.tagName === 'SCRIPT') { c.remove(); continue; }
              const cs = getComputedStyle(o);
              let t = '';
              for (const p of OfficeThumb.SNAP_PROPS) t += p + ':' + cs.getPropertyValue(p) + ';';
              c.removeAttribute('class');
              c.setAttribute('style', t);
              if (o.tagName === 'IMG') imgs.push([o, c]);
            }
            // 画像は data: URL にする (SVG の中からは blob: を読めないため)
            for (const [o, c] of imgs) {
              try {
                if (!o.complete) await new Promise(r => { o.onload = o.onerror = r; setTimeout(r, 3000); });
                const cv = document.createElement('canvas');
                cv.width = Math.max(1, Math.min(o.naturalWidth || 1, 800));
                cv.height = Math.max(1, Math.round(cv.width * (o.naturalHeight || 1) / (o.naturalWidth || 1)));
                cv.getContext('2d').drawImage(o, 0, 0, cv.width, cv.height);
                c.setAttribute('src', cv.toDataURL('image/png'));
              } catch (e) { c.removeAttribute('src'); }
            }
            clone.style.position = 'absolute';
            clone.style.left = '0px';
            clone.style.top = '0px';
            clone.style.margin = '0px';
            const xml = new XMLSerializer().serializeToString(clone);
            const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '">' +
              '<foreignObject x="0" y="0" width="100%" height="100%">' +
              '<div xmlns="http://www.w3.org/1999/xhtml" style="position:relative;width:' + w + 'px;height:' + h +
              'px;overflow:hidden;background:#fff;">' + xml + '</div></foreignObject></svg>';
            const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
            try {
              const img = await new Promise((resolve, reject) => {
                const im = new Image();
                im.onload = () => resolve(im);
                im.onerror = () => reject(new Error('縮小画像を作れませんでした (SVG)。'));
                im.src = url;
              });
              const k = Math.min(1, px / Math.max(w, h));
              const out = document.createElement('canvas');
              out.width = Math.max(1, Math.round(w * k));
              out.height = Math.max(1, Math.round(h * k));
              const ctx = out.getContext('2d');
              ctx.fillStyle = '#fff';
              ctx.fillRect(0, 0, out.width, out.height);
              ctx.imageSmoothingQuality = 'high';
              ctx.drawImage(img, 0, 0, out.width, out.height);
              return out;
            } finally {
              URL.revokeObjectURL(url);
            }
          },
          // 覚えておいた画像 (または作った画像) を、タイルのキャンバスへ px の正方形に収めて描く
          paint(canvas, src, px) {
            const sw = src.width, sh = src.height;
            if (!sw || !sh) return false;
            const k = Math.min(px / sw, px / sh, 1);
            canvas.width = Math.max(1, Math.round(sw * k));
            canvas.height = Math.max(1, Math.round(sh * k));
            const ctx = canvas.getContext('2d');
            ctx.fillStyle = '#fff';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(src, 0, 0, canvas.width, canvas.height);
            canvas.__renderedPx = px;
            return true;
          }
        };
        async function renderOfficeThumbnail(fileData, canvas, px, stale) {
          const size = px || 150;
          const file = fileData.file;
          const toIcon = (title) => {
            const icon = document.createElement('div');
            icon.className = 'gallery-icon';
            icon.textContent = OfficeThumb.icon(file);
            if (title) icon.title = title;
            if (canvas.parentNode) canvas.parentNode.replaceChild(icon, canvas);
          };
          const hit = OfficeThumb.cache.get(file);
          if (hit) { OfficeThumb.cache.delete(file); OfficeThumb.cache.set(file, hit); }   // 使った分を新しい側へ
          if (hit && hit.px >= size * 0.8) {
            OfficeThumb.paint(canvas, hit.canvas, size);
            return;
          }
          if (typeof OfficeCore === 'undefined' || file.size > OfficeThumb.MAX_BYTES) { toIcon(); return; }
          let bmp = null;
          try {
            const buf = await file.arrayBuffer();
            if (stale()) return;
            const sn = await OfficeCore.sniff(buf);
            const isNew = sn && ['docx', 'xlsx', 'pptx'].includes(sn.kind);
            // 【追加 0.182】古い形式 (xls・doc) と、ライブラリが無いときの xlsx・docx は内蔵の読み取りで
            if (!isNew || OfficeThumb.libMissing) {
              if (sn && sn.kind === 'pptx') { toIcon(); return; }
              bmp = await OfficeThumb.builtin(file, buf, size, stale);
            } else {
              try {
                bmp = await OfficeThumb.bitmap(sn.kind, buf.slice(0), size, stale);
              } catch (e) {
                if (!/見つかりません/.test(String(e && e.message)) || sn.kind === 'pptx') throw e;
                OfficeThumb.libMissing = true;
                bmp = await OfficeThumb.builtin(file, buf, size, stale);
              }
            }
            if (!bmp || stale()) return;
            // 覚えておく分 (タイルより大きくは持たない)
            const keep = document.createElement('canvas');
            OfficeThumb.paint(keep, bmp, size);
            OfficeThumb.cache.delete(file);
            OfficeThumb.cache.set(file, { px: size, canvas: keep });
            while (OfficeThumb.cache.size > OfficeThumb.CACHE_MAX) {
              const oldest = OfficeThumb.cache.keys().next().value;
              const o = OfficeThumb.cache.get(oldest);
              OfficeThumb.cache.delete(oldest);
              if (o && o.canvas) { o.canvas.width = 0; o.canvas.height = 0; }
            }
            OfficeThumb.paint(canvas, keep, size);
          } catch (err) {
            if (/見つかりません/.test(String(err && err.message))) OfficeThumb.libMissing = true;
            else console.warn('Office の縮小画像:', file.name, err);
            if (!stale()) toIcon(OfficeThumb.libMissing ? '' : '縮小画像を作れませんでした: ' + (err && err.message || ''));
          } finally {
            if (bmp && bmp.close) bmp.close();
          }
        }
        async function renderPdfThumbnail(url, canvas, px, stale) {
          const size = px || 150;
          let pdf = null;
          // 【追加 0.140】読み込みの予約そのものを持っておく。
          // 0.139 までは pdf (解決後の文書) しか片付けていなかったので、
          // getDocument が失敗したときと、解決前にタイルが用済みになって
          // 抜けたときに、予約が持っているワーカーが残ったままだった。
          let loadingTask = null;
          let pdfWorker = null;
          // 【v0.90】pdf.js は必要になった時だけ遅延ロードする(オフラインなら諦める)。
          if (typeof window.ensurePdfJs === 'function') { try { await window.ensurePdfJs(); } catch (e) {} }
          if (typeof pdfjsLib === 'undefined' || !pdfjsLib.getDocument) {
            const icon = document.createElement('div');
            icon.className = 'gallery-icon';
            icon.innerText = '📄';
            if (canvas.parentNode) canvas.parentNode.replaceChild(icon, canvas);
            return;
          }
          try {
            // 【修正 0.105】同梱の CMap を pdf.js に渡す。これが無いと、フォントを
            // 埋め込まず /Encoding に UniJIS-UCS2-H 等の定義済み CMap を指定した
            // 日本語 PDF (電子納品では珍しくない) で文字が 1 文字も描かれず、
            // 罫線だけのサムネイルになっていた。
            // CMapReaderFactory を渡すと useWorkerFetch が自動的に false になり、
            // ワーカーからの取得ではなくこのファクトリが使われる。
            //
            // 【追加 0.108】isEvalSupported: false
            // 同梱している pdf.js は 3.11.174 で、CVE-2024-4367 (フォント処理の経路から
            // 任意スクリプトが動きうる) の修正が入った 4.2.67 より前の版である。
            // この環境からは npm も CDN も 403 で新しい版を取得できないため版上げはできないが、
            // 本家が示している回避策がこのオプションで、内部の Function() 生成を止める。
            // 実測では電子納品の PDF (日本語 CID フォントを含む) の描画結果は変わらなかった。
            //
            // 【追加 0.140】ワーカーは自分で作って渡す (createPdfWorker)。
            // pdf.js に任せると file:// では importScripts の包み経由になる。
            // 渡せなかったときは従来どおり pdf.js に任せる。
            const opts = {
              url: url,
              cMapPacked: true,
              CMapReaderFactory: window.PdfCMapReaderFactory,
              isEvalSupported: false
            };
            pdfWorker = (typeof window.createPdfWorker === 'function')
              ? window.createPdfWorker() : null;
            if (pdfWorker) opts.worker = pdfWorker;
            loadingTask = pdfjsLib.getDocument(opts);
            pdf = await loadingTask.promise;
            // 【追加 0.109】読み込み中にフォルダを移られていたら描かずに終える
            // (finally の pdf.destroy() は通るので資源は解放される)。
            if (typeof stale === 'function' && stale()) return;
            const page = await pdf.getPage(1);
            const unscaledViewport = page.getViewport({
              scale: 1.0
            });
            const scale = Math.min(size / unscaledViewport.width, size / unscaledViewport.height);
            const viewport = page.getViewport({
              scale: scale
            });
            const context = canvas.getContext('2d');
            canvas.height = viewport.height;
            canvas.width = viewport.width;
            await page.render({
              canvasContext: context,
              viewport: viewport
            }).promise;
            canvas.__renderedPx = size;
          } catch (err) {
            const icon = document.createElement('div');
            icon.className = 'gallery-icon';
            icon.innerText = '📄';
            if (canvas.parentNode) canvas.parentNode.replaceChild(icon, canvas);
          } finally {
            // 【変更 0.140】予約とワーカーを必ず片付ける。
            // loadingTask.destroy() は中で _transport.destroy() (= pdf.destroy()
            // と同じ後始末) を呼ぶので、pdf 側を別に壊す必要はない。
            // 自前で渡したワーカーは loadingTask._worker に入らないため
            // pdf.js は終了させてくれない。こちらで必ず終了させる。
            if (loadingTask) {
              try {
                await loadingTask.destroy();
              } catch (e) {}
            } else if (pdf) {
              try {
                await pdf.destroy();
              } catch (e) {}
            }
            if (pdfWorker && typeof window.disposePdfWorker === 'function') {
              window.disposePdfWorker(pdfWorker);
            }
          }
        }
