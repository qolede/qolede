        // =================================================================================================
        // ナビゲーション状態(ツールバーのボタン活性・◀▶の表示)
        // =================================================================================================
        function parentFolderId(id) {
          if (!id || id === 'root') return null;
          // 【修正 0.103】まず表示中のツリーの親子関係を見る。ツリーに無い
          // (=表示対象外の)ものだけ、従来どおり id 文字列から推測する。
          if (TreeMode.parentIds && TreeMode.parentIds.has(id)) {
            return TreeMode.parentIds.get(id);
          }
          const i = id.lastIndexOf('/');
          return i > 0 ? id.slice(0, i) : 'root';
        }

        function goToId(id) {
          if (!id) return;
          const idx = AppState.fileIdMap.has(id) ? AppState.fileIdMap.get(id) : -1;
          if (idx >= 0) showPreview(idx);
        }

        function goUp() {
          const f = AppState.files[AppState.currentIndex];
          if (!f) return;
          const pid = parentFolderId(f.id);
          if (pid) goToId(pid);
        }

        function goRoot() { goToId('root'); }

        // 【変更 0.137】◀ ▶ の帯を淡くするかどうかも、移動先と同じ基準で決める。
        // ここだけ AppState.files 順のままだと、押しても動かない帯が
        // 押せるように見えたり、その逆が起きる。
        function hasPrevFile() {
          const sc = NavScope.neighbor(-1);   // 【追加 0.202】
          if (sc !== undefined) return sc >= 0;
          const t = treeNeighborIndex(-1);
          if (t !== undefined) return t >= 0;
          return AppState.currentIndex - 1 >= 0;
        }

        function hasNextFile() {
          const sc = NavScope.neighbor(1);   // 【追加 0.202】
          if (sc !== undefined) return sc >= 0;
          const t = treeNeighborIndex(1);
          if (t !== undefined) return t >= 0;
          return AppState.currentIndex + 1 < AppState.files.length;
        }

        // =================================================================================================
        // 【新設 0.104】ステータスバー
        //   左 : 選択中のノードの件数 (フォルダなら 直下/下位合計、ファイルなら 何件中の何件目)
        //   右 : 選択中のファイルの諸元 (種類・画素数・サイズ・撮影日(Exif))
        //   市販ソフトの下端表示に合わせたもの。閲覧の邪魔にならないよう1行に収める。
        // =================================================================================================
        const StatusBar = {
          // ファイルを読み直さないよう、諸元は id ごとに控えておく。
          _cache: new Map(),
          _seq: 0,
          KIND: {
            jpg: 'JPEG', jpeg: 'JPEG', jpe: 'JPEG', jfif: 'JPEG',
            png: 'PNG', gif: 'GIF', bmp: 'BMP', tif: 'TIFF', tiff: 'TIFF',
            svg: 'SVG', svgz: 'SVGZ (圧縮した SVG)',   // 【追加 0.250】
            pdf: 'PDF', sfc: 'SXF(SFC)', p21: 'SXF(P21)', sxf: 'SXF',
            sfz: 'SXF(SFZ)', p2z: 'SXF(P2Z)',
            dxf: 'DXF', dwg: 'DWG', jww: 'JWW', jwc: 'JWC',
            xml: 'XML', txt: 'テキスト', csv: 'CSV', htm: 'HTML', html: 'HTML',
            // 【追加 0.179】
            text: 'テキスト', log: 'テキスト (ログ)', tsv: 'TSV', tab: 'TSV', md: 'Markdown', markdown: 'Markdown',
            json: 'JSON', yaml: 'YAML', yml: 'YAML', prj: '座標系の定義 (PRJ)', tfw: 'ワールドファイル', tifw: 'ワールドファイル',
            tiffw: 'ワールドファイル', jgw: 'ワールドファイル', jpgw: 'ワールドファイル', pgw: 'ワールドファイル', pngw: 'ワールドファイル',
            gfw: 'ワールドファイル', bpw: 'ワールドファイル', wld: 'ワールドファイル',
            // 【追加 0.178】
            xlsx: 'Excel', xlsm: 'Excel (マクロ有効)', xltx: 'Excel テンプレート', xltm: 'Excel テンプレート',
            xls: 'Excel 97-2003', xlt: 'Excel 97-2003 テンプレート', docx: 'Word', docm: 'Word (マクロ有効)',
            dotx: 'Word テンプレート', dotm: 'Word テンプレート', doc: 'Word 97-2003', dot: 'Word 97-2003 テンプレート',
            pptx: 'PowerPoint', pptm: 'PowerPoint (マクロ有効)', potx: 'PowerPoint テンプレート', potm: 'PowerPoint テンプレート',
            ppsx: 'PowerPoint スライド ショー', ppsm: 'PowerPoint スライド ショー', ppt: 'PowerPoint 97-2003', pps: 'PowerPoint 97-2003', pot: 'PowerPoint 97-2003',
            jtd: '一太郎', jtt: '一太郎テンプレート', jttc: '一太郎テンプレート (圧縮)'   // 【追加 0.247】
          },
          update() {
            const f = AppState.files[AppState.currentIndex];
            StatusBar._count(f);
            StatusBar._detail(f);
          },
          _label(id) {
            const n = TreeView.nodeAt ? TreeView.nodeAt(id) : null;
            return n && n.text ? n.text : null;
          },
          _count(f) {
            const el = document.getElementById('sb-count');
            if (!el) return;
            if (!f) { el.textContent = ''; return; }
            const name = StatusBar._label(f.id) || f.name || '';
            if (f.type === 'folder') {
              const kids = TreeMode.childIds.get(f.id);
              const total = TreeMode.leafCounts.get(f.id);
              let s = '<span>' + Icons.html('folder') + ' ' + escapeHtml(name) + '</span>';   // 【変更 0.210】
              if (kids) s += '<span class="sb-sep">│</span>直下 ' + kids.length + ' 件';
              if (total !== undefined) s += '<span class="sb-sep">／</span>下位合計 ' + total + ' 件';
              el.innerHTML = s;
              return;
            }
            const pid = TreeMode.parentIds.get(f.id);
            const sibs = pid ? (TreeMode.childIds.get(pid) || []) : [];
            const i = sibs.indexOf(f.id);
            let s = '<span>' + Icons.html(Icons.kindOf(f.name)) + ' ' + escapeHtml(name) + '</span>';   // 【変更 0.210】
            if (pid) {
              const pname = StatusBar._label(pid);
              if (pname) s += '<span class="sb-sep">│</span>' + escapeHtml(pname);
              if (i >= 0) s += '<span class="sb-sep">│</span>' + sibs.length + ' 件中 ' + (i + 1) + ' 件目';
            }
            el.innerHTML = s;
          },
          _detail(f) {
            const el = document.getElementById('sb-detail');
            if (!el) return;
            if (!f || !f.file) { el.textContent = ''; return; }
            const seq = ++StatusBar._seq;
            const cached = StatusBar._cache.get(f.id);
            if (cached !== undefined) { el.innerHTML = StatusBar._live(f, cached); return; }
            el.textContent = '';
            StatusBar._build(f).then(s => {
              StatusBar._cache.set(f.id, s);
              // 読んでいるあいだに別のファイルへ移っていたら書き換えない。
              if (seq === StatusBar._seq) el.innerHTML = StatusBar._live(f, s);
            }).catch(() => {});
          },
          // ファイル自身から決まらない情報(表示中の図面の要素数など)は都度足す。
          _live(f, base) {
            if (f.type === 'office') return base + OfficeView.statusText(f);   // 【追加 0.178】シート・用紙の枚数
            if (TextView.active && TextView.file === f.file) return base + TextView.statusText(f);   // 【追加 0.179】文字コード・行数
            if (f.type === 'cad') {
              const R = window.currentCadRenderer;
              if (R && R.doc && R.fileData === f) {
                try {
                  // doc.entities() は部分図・ブロックを展開する前の数なので、
                  // SFC では「2」のような実感と合わない値になる。実際に描いている
                  // 図形はレイヤ別キャッシュに入っているので、そちらを数える。
                  const n = R.drawableCount();
                  if (n > 0) {
                    base += '<span class="sb-sep">│</span><span class="sb-k">図形</span> ' + n.toLocaleString();
                  } else {
                    // 【追加 0.131】0 件のときは「図形 0」とだけ出していた。
                    // 画面が真っ白なのに理由が分からない、という状態になるので、
                    // 読み飛ばしと同じ警告色ではっきり書く。解析自体は済んでいて
                    // 要素も取れているのに描けていない場合は、その件数も添える。
                    const raw = R.doc.entities().length;
                    base += '<span class="sb-sep">│</span><span class="sb-k sb-warn">表示できる図形がありません</span>' +
                      (raw > 0 ? '<span class="sb-sep">│</span><span class="sb-k">解析済み</span> ' + raw.toLocaleString() : '');
                  }
                  const lyr = R.layerInfo().length;
                  if (lyr) base += '<span class="sb-sep">│</span><span class="sb-k">レイヤ</span> ' + lyr;
                  // 【追加 0.109】解析中に読み飛ばした要素があれば件数を出す。
                  // 「線が足りない気がする」ときに、黙って捨てられたものが
                  // あったのかどうかを利用者自身が確かめられるようにする。
                  const w = R.doc.parseWarn;
                  if (w && w.count > 0) {
                    base += '<span class="sb-sep">│</span><span class="sb-k sb-warn">読み飛ばし</span> ' +
                      w.count.toLocaleString();
                  }
                } catch (e) {
                  console.debug('StatusBar: CAD情報の取得に失敗', e);
                }
              }
            }
            return base;
          },
          async _build(f) {
            const ext = (f.name.split('.').pop() || '').toLowerCase();
            const parts = [];
            parts.push('<span class="sb-k">種類</span> ' + escapeHtml(StatusBar.KIND[ext] || ext.toUpperCase()));
            const px = await FileInfo.pixelSize(f);
            if (px && px.w && px.h) {
              parts.push('<span class="sb-k">画素数</span> ' + FileInfo.megaPixels(px.w, px.h) +
                ' (' + px.w + '×' + px.h + ')');
            }
            parts.push('<span class="sb-k">サイズ</span> ' + FileInfo.fmt(f.file.size));
            const shot = await StatusBar._shotDate(f, ext);
            if (shot) parts.push('<span class="sb-k">撮影日(Exif)</span> ' + escapeHtml(shot));
            else if (f.file.lastModified) {
              parts.push('<span class="sb-k">更新日</span> ' +
                new Date(f.file.lastModified).toLocaleDateString('ja-JP'));
            }
            return parts.join('<span class="sb-sep">│</span>');
          },
          async _shotDate(f, ext) {
            const isJpeg = ['jpg', 'jpeg', 'jpe', 'jfif'].includes(ext);
            const isTiff = ['tif', 'tiff'].includes(ext);
            if (!isJpeg && !isTiff) return null;
            try {
              const buf = await f.file.slice(0, 256 * 1024).arrayBuffer();
              const tags = isJpeg ? Exif.fromJpeg(buf) : Exif.fromTiff(buf);
              const v = tags && (tags['撮影日時'] || tags['デジタル化日時'] || tags['更新日時']);
              if (!v) return null;
              // EXIF は "2023:09:13 15:14:53" 形式。日付だけを出す。
              const m = /^(\d{4})[:\-](\d{2})[:\-](\d{2})/.exec(String(v));
              return m ? m[1] + '-' + m[2] + '-' + m[3] : String(v);
            } catch (e) {
              return null;
            }
          }
        };

        function updateNavState() {
          const f = AppState.files[AppState.currentIndex];
          const up = document.getElementById('tb-up');
          const root = document.getElementById('tb-root');
          if (up) up.disabled = !f || !parentFolderId(f.id);
          if (root) root.disabled = !f || f.id === 'root';
          document.getElementById('zone-left').classList.toggle('disabled', !hasPrevFile());
          document.getElementById('zone-right').classList.toggle('disabled', !hasNextFile());
          const kind = currentViewKind();
          const zoomable = (kind === 'cad' || kind === 'image' || (kind === 'office' && !!OfficeView.content) || kind === 'text' ||
            !!(PdfPane.session && PdfPane.session.pdf));   // 【変更 0.178】office を加えた
          ['tb-fit-both', 'tb-fit-width', 'tb-fit-height', 'tb-zoom-in', 'tb-zoom-out', 'tb-zoom-100'].forEach(id => {
            const b = document.getElementById(id);
            if (b) b.disabled = !zoomable;
          });
          ['tb-cols-dec', 'tb-cols-inc'].forEach(id => {
            const b = document.getElementById(id);
            if (b) b.disabled = (kind !== 'gallery');
          });
          const lb = document.getElementById('layer-toggle-btn');
          if (lb) lb.disabled = !LayerPanel.available();   // 【変更 0.195】レイヤー化工事写真も
          if (kind === 'gallery') Gallery.apply();
          // 【追加 0.104】選択が変わるたびにステータスバーを更新する。
          try { StatusBar.update(); } catch (e) {}
          // 【追加 0.194】右下の操作盤・パンくず・引き出し式のツリー
          try { TouchUI.refresh(); } catch (e) {}
        }

        // =================================================================================================
        // 表示倍率コマンド(ツールバー・キーボード共通の入口)
        // =================================================================================================
        const ViewCmd = {
          fit(mode) {
            if (PdfPane.session) { PdfPane.fit(mode); return; }
            const kind = currentViewKind();
            if (kind === 'cad' && window.currentCadRenderer) window.currentCadRenderer.fitToScreen(mode);
            else if (kind === 'image') ImageView.fit(mode);
            else if (kind === 'office') OfficeView.fit(mode);   // 【追加 0.178】
            else if (kind === 'text') TextView.fit(mode);       // 【追加 0.179】
          },
          zoom(factor) {
            if (PdfPane.session) { PdfPane.zoom(factor); return; }
            const kind = currentViewKind();
            if (kind === 'cad' && window.currentCadRenderer) window.currentCadRenderer.zoomBy(factor);
            else if (kind === 'image') ImageView.zoomBy(factor);
            else if (kind === 'office') OfficeView.zoomBy(factor);   // 【追加 0.178】
            else if (kind === 'text') TextView.zoomBy(factor);       // 【追加 0.179】文字の大きさ
          },
          // 【追加 0.213】表示を 90 度ずつ回す (d = 90 で右へ、-90 で左へ)。写真・画像・図面・PDF (PDFium) だけ
          rotate(d) {
            if (PdfPane.session) { PdfPane.rotateBy(d); TouchUI.updateReadout && TouchUI.updateReadout(); return; }
            const kind = currentViewKind();
            if (kind === 'cad' && window.currentCadRenderer) window.currentCadRenderer.rotateBy(d);
            else if (kind === 'image' && ImageView.el && ImageView.el.getAttribute('src')) ImageView.rotateBy(d);
            else return;
            if (TouchUI.updateReadout) TouchUI.updateReadout();
          },
          // 今の表示の回転 (度)。回せない表示では null
          rotation() {
            const s = PdfPane.session;
            if (s) return s.pdf ? (s.rot || 0) : null;
            const kind = currentViewKind();
            if (kind === 'cad') return window.currentCadRenderer && window.currentCadRenderer.doc ? window.currentCadRenderer.rot : null;
            if (kind === 'image') return ImageView.el && ImageView.el.getAttribute('src') ? (AppState.imgState.rot || 0) : null;
            return null;
          },
          actual() {
            if (PdfPane.session) { PdfPane.actual(); return; }
            const kind = currentViewKind();
            if (kind === 'cad' && window.currentCadRenderer) window.currentCadRenderer.zoomActualSize();
            else if (kind === 'image') { AppState.imgState.scale = ImageView.fitScale('both'); AppState.imgState.fit = 'both'; AppState.imgState.tx = 0; AppState.imgState.ty = 0; ImageView.apply(); }
            else if (kind === 'office') OfficeView.setZoom(1);   // 【追加 0.178】
            else if (kind === 'text') TextView.actual();         // 【追加 0.179】
          }
        };

