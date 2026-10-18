        // 【変更 0.195】レイヤー化工事写真 (SVG) にも使う。どちらのレイヤかは src() が返す受け口で吸収し、
        // 図面のときの動きは 0.194 と同じ。
        const CadLayerSource = {
          infos() {
            return window.currentCadRenderer.layerInfo().map(i => ({
              key: i.name, name: i.name, visible: i.visible, count: i.count,
              hex: (i.color && i.color.toHex) ? i.color.toHex() : '#ffffff'
            }));
          },
          setVisible(key, on) { window.currentCadRenderer.setLayerVisible(key, on); },
          setAll(on, onlyKey) {
            if (onlyKey !== undefined) window.currentCadRenderer.setAllLayersVisible(false, onlyKey);
            else window.currentCadRenderer.setAllLayersVisible(on);
          },
          invert() {
            const r = window.currentCadRenderer;
            for (const i of r.layerInfo()) r.doc.ensureLayer(i.name).visible = !i.visible;
            r.draw();
          }
        };
        const LayerPanel = {
          el: null,
          open: false,
          init() {
            LayerPanel.el = document.getElementById('overlay-layers');
            LayerPanel.el.addEventListener('click', LayerPanel._onClick);
            LayerPanel.el.addEventListener('change', LayerPanel._onChange);
          },
          src() {
            if (currentViewKind() === 'cad' && !!window.currentCadRenderer && !!window.currentCadRenderer.doc) return CadLayerSource;
            if (SvgLayers.active()) return SvgLayers;
            return null;
          },
          available() {
            return !!LayerPanel.src();
          },
          toggle() {
            if (!LayerPanel.available()) return;
            LayerPanel.open = !LayerPanel.open;
            LayerPanel.render();
            LayerPanel.el.classList.toggle('show', LayerPanel.open);
            document.getElementById('layer-toggle-btn').classList.toggle('active', LayerPanel.open);
          },
          hide() {
            LayerPanel.open = false;
            if (LayerPanel.el) LayerPanel.el.classList.remove('show');
            const b = document.getElementById('layer-toggle-btn');
            if (b) b.classList.remove('active');
          },
          render() {
            if (!LayerPanel.el) return;
            const src = LayerPanel.src();
            if (!src) { LayerPanel.el.innerHTML = ''; return; }
            const infos = src.infos();
            const shown = infos.filter(i => i.visible).length;
            let html = '<div class="lp-head">レイヤ<span class="lp-count">' +
              shown + ' / ' + infos.length + ' 表示</span></div>' +
              '<div class="lp-actions">' +
              '<button data-act="all">全表示</button>' +
              '<button data-act="none">全非表示</button>' +
              '<button data-act="invert">反転</button>' +
              '</div><div class="lp-list">';
            if (!infos.length) {
              html += '<div class="lp-item"><span class="lp-name">レイヤ情報がありません</span></div>';
            }
            for (const i of infos) {
              html += '<label class="lp-item' + (i.visible ? '' : ' off') + '" data-layer="' + escapeHtml(i.key) + '">' +
                '<input type="checkbox"' + (i.visible ? ' checked' : '') + '>' +
                (i.hex ? '<span class="lp-swatch" style="background:' + escapeHtml(i.hex) + '"></span>' : '') +
                '<span class="lp-name" title="' + escapeHtml(i.name) + '">' + escapeHtml(i.name) + '</span>' +
                (i.count != null ? '<span class="lp-num">' + i.count + '</span>' : '') +
                '<span class="lp-solo" data-solo="' + escapeHtml(i.key) + '">単独</span>' +
                '</label>';
            }
            html += '</div>';
            LayerPanel.el.innerHTML = html;
          },
          _onClick(e) {
            const src = LayerPanel.src();
            if (!src) return;
            const solo = e.target.closest('.lp-solo');
            if (solo) {
              e.preventDefault();
              e.stopPropagation();
              src.setAll(false, solo.dataset.solo);
              LayerPanel.render();
              return;
            }
            const act = e.target.closest('[data-act]');
            if (act) {
              const a = act.dataset.act;
              if (a === 'all') src.setAll(true);
              else if (a === 'none') src.setAll(false);
              else src.invert();
              LayerPanel.render();
            }
          },
          _onChange(e) {
            const item = e.target.closest('.lp-item');
            if (!item || e.target.type !== 'checkbox') return;
            const src = LayerPanel.src();
            if (!src) return;
            src.setVisible(item.dataset.layer, e.target.checked);
            LayerPanel.render();
          }
        };

        // ---- 右ペインに「今なにが出ているか」を判定する ------------------------------------------------
        function currentViewKind() {
          const f = AppState.files[AppState.currentIndex];
          if (!f) return 'none';
          if (f.type === 'folder') return 'gallery';
          if (f.type === 'cad') return 'cad';
          if (f.type === 'image') return 'image';
          if (f.type === 'doc') return 'doc';
          if (f.type === 'text') return 'text';
          if (f.type === 'office') return 'office';   // 【追加 0.178】
          if (TextView.active) return 'text';          // 【追加 0.179】拡張子の分からない文字のファイル
          return 'other';
        }

        // =================================================================================================
        // 【変更 0.132】ページ送り(下端中央の帯)
        //
        // 0.131 まではマルチページ TIFF 専用で、TiffPager を直接呼んでいた。
        // 複数シート(用紙レイアウト)を持つ CAD 図面にも同じ操作が要るので、
        // 「順番に並んだものを 1 つずつ選ぶ」という一般の形に切り出し、
        // TIFF のページと CAD のシートで同じ帯を共用する。
        //
        // 供給側 (src) が満たす形:
        //   count()   … 全体の数。1 以下なら帯は出さない
        //   index()   … いま選ばれている番号 (0 起点)
        //   label(i)  … 選択肢に出す文字
        //   go(i)     … i 番へ移動する (非同期でもよい)
        //
        // 真ん中を「1 / 3」という文字からドロップダウンに変えたのは、
        //   ・ページ数が多いとき、端から順に送らずに直接飛べる
        //   ・CAD のシートは名前を持つことがあり、番号だけでは選べない
        // という 2 点のため。番号と総数は選択肢の文字に残してあるので、
        // 従来と同じ情報は畳んだ状態でも見える。
        // =================================================================================================
        const PageBar = {
          el: null,
          sel: null,
          src: null,
          _built: null,
          init() {
            PageBar.el = document.getElementById('page-bar');
            PageBar.sel = document.getElementById('page-select');
            const jump = (pick) => () => {
              const s = PageBar.src;
              if (s) s.go(pick(s));
            };
            document.getElementById('page-first').onclick = jump(() => 0);
            document.getElementById('page-prev').onclick = jump(s => s.index() - 1);
            document.getElementById('page-next').onclick = jump(s => s.index() + 1);
            document.getElementById('page-last').onclick = jump(s => s.count() - 1);
            PageBar.sel.addEventListener('change', () => {
              const s = PageBar.src;
              if (s) s.go(parseInt(PageBar.sel.value, 10));
            });
          },
          attach(src) {
            PageBar.src = src;
            PageBar._built = null;   // 供給側が変わったら選択肢を作り直す
            PageBar.update();
          },
          // 供給側の現在値で帯の表示を合わせ直す。移動のたびに呼ぶ。
          update() {
            const s = PageBar.src,
              el = PageBar.el;
            if (!el) return;
            const n = s ? s.count() : 0;
            if (!s || n <= 1) {
              el.classList.remove('show');
              return;
            }
            el.classList.add('show');
            const labels = [];
            for (let i = 0; i < n; i++) labels.push(String(s.label(i)));
            const key = labels.join('');
            if (PageBar._built !== key) {
              PageBar.sel.innerHTML = labels
                .map((t, i) => '<option value="' + i + '">' + escapeHtml(t) + '</option>').join('');
              PageBar._built = key;
            }
            const idx = Math.max(0, Math.min(n - 1, s.index()));
            PageBar.sel.value = String(idx);
            // 【追加 0.202】ファイルの位置と見分けがつくよう、「ページ」「シート」と総数を添える
            const kindEl = document.getElementById('page-kind'), totalEl = document.getElementById('page-total');
            if (kindEl) {
              const kind = (s === CadSheetSource || s === OfficeSheetSource || s === JtdSheetSource) ? 'シート' : 'ページ';   // 【変更 0.253】一太郎のシート
              kindEl.textContent = kind;
              kindEl.hidden = labels[0].indexOf(kind) >= 0;   // 選択肢が「1 ページ」のように言っているときは重ねない
            }
            if (totalEl) totalEl.textContent = '/ ' + n;
            document.getElementById('page-first').disabled = idx <= 0;
            document.getElementById('page-prev').disabled = idx <= 0;
            document.getElementById('page-next').disabled = idx >= n - 1;
            document.getElementById('page-last').disabled = idx >= n - 1;
          },
          // キーボード (PageUp/PageDown) の入口。帯が出ているときだけ効く。
          step(d) {
            const s = PageBar.src;
            if (!s || s.count() <= 1) return false;
            s.go(s.index() + d);
            return true;
          },
          hide() {
            PageBar.src = null;
            PageBar._built = null;
            if (PageBar.el) PageBar.el.classList.remove('show');
            ++TiffPager.request;
            TiffPager.busy = false;
            TiffPager.fileData = null;
            TiffPager.index = 0;
            TiffPager.count = 1;
            TiffPager.info = null;
            TiffPager.size = null;
          }
        };

        // =================================================================================================
        // TIFF(マルチページ)ビューワ
        //   図面としての操作性を保つため、PDFのような縦連結スクロールにはせず
        //   「1ページ = 1枚の図面」としてページ送りで切り替える。
        //   ページを切り替えても拡大率とスクロール位置は維持する(同じ図面の別ページを
        //   見比べる用途が多いため)。
        // =================================================================================================
        const TiffPager = {
          fileData: null, index: 0, count: 1, info: null, size: null,
          busy: false, request: 0,
          async load(fileData, pageIndex, viewImageEl, token = AppState.previewToken) {
            const request = ++TiffPager.request;
            const stale = () => isPreviewStale(token) || request !== TiffPager.request;
            TiffPager.busy = true;
            TiffPager.fileData = fileData;
            try {
              const r = await decodeTiffPage(fileData.file, pageIndex, { stale });
              if (stale()) { revokePreviewUrl(r.url); return false; }
              const oldUrl = AppState.previewUrl;
              AppState.previewUrl = r.url;
              AppState.activeUrls.push(r.url);
              TiffPager.count = r.pageCount;
              TiffPager.index = r.pageIndex;
              TiffPager.info = r.info || null;
              TiffPager.size = { w: r.width, h: r.height };
              viewImageEl.src = r.url;
              viewImageEl.style.display = 'block';
              if (oldUrl) revokePreviewUrl(oldUrl);
              PageBar.attach(TiffPageSource);
              return true;
            } catch (e) {
              if (stale() || e.name === 'AbortError') return false;
              console.error('TIFF decode error:', e);
              showToast('TIFF画像を表示できませんでした: ' + e.message, 'error');
              // ページ送り失敗時は直前の正常なページを保持する。
              if (viewImageEl.style.display !== 'block') {
                if (AppState.previewUrl) revokePreviewUrl(AppState.previewUrl);
                AppState.previewUrl = null;
                showUnsupported('TIFF画像を表示できませんでした。' + e.message);
              }
              return false;
            } finally {
              if (request === TiffPager.request) TiffPager.busy = false;
            }
          },
          async go(i) {
            if (TiffPager.busy || !TiffPager.fileData || i < 0 || i >= TiffPager.count || i === TiffPager.index) return;
            const token = AppState.previewToken;
            const keep = Object.assign({}, AppState.imgState);
            const loaded = await TiffPager.load(TiffPager.fileData, i, document.getElementById('view-image'), token);
            if (loaded && !isPreviewStale(token)) {
              AppState.imgState = keep;
              ImageView.apply();
              ImageView.refit();   // 【追加 0.215】縦横の比が違うページでも合わせ直す
            }
          }
        };

        // =================================================================================================
        // 【追加 0.132】PageBar へ渡す供給側の実装 2 つ
        //
        // TiffPager は count/index を「フィールド」として持っていて他からも参照される
        // (属性パネルの「ページ数」など)。PageBar が求めるのは同名の「メソッド」なので、
        // 直接生やすと衝突する。薄い変換役を挟んで既存のフィールドはそのまま残す。
        // =================================================================================================
        const TiffPageSource = {
          count: () => TiffPager.count,
          index: () => TiffPager.index,
          // 0.131 までの表示と同じ文字にしてある (畳んだ状態の見え方を変えない)
          label: (i) => (i + 1) + ' / ' + TiffPager.count,
          go: (i) => TiffPager.go(i)
        };

        // CAD のシート(用紙レイアウト)。実体は表示中の CadRenderer が持つ。
        const CadSheetSource = {
          count: () => {
            const R = window.currentCadRenderer;
            return R ? R.sheetCount() : 0;
          },
          index: () => {
            const R = window.currentCadRenderer;
            return R ? R.sheetIndex() : 0;
          },
          label: (i) => {
            const R = window.currentCadRenderer;
            return R ? R.sheetLabel(i) : String(i + 1);
          },
          go: (i) => {
            const R = window.currentCadRenderer;
            if (!R) return;
            R.setSheet(i);
            PageBar.update();
            // シートが変わると図形数・レイヤ数も変わる
            try { StatusBar.update(); } catch (e) {}
            try { LayerPanel.render(); } catch (e) {}
          }
        };

