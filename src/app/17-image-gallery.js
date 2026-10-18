        // =================================================================================================
        // 画像(写真・TIFF)の拡大縮小・パン
        // =================================================================================================
        const ImageView = {
          el: null,
          init() {
            ImageView.el = document.getElementById('view-image');
            // 【追加 0.215】合わせ方 (imgState.fit) が立っていれば、表示領域の大きさが変わったとき・
            // 画像を読み直したとき (TIFF のページ送り・レイヤの切替) に倍率を計算し直す
            // (コードレビュー_0213 の N1、外部のコードレビュー_0213 の R1)
            ImageView.el.addEventListener('load', () => ImageView.refit());
            if (window.ResizeObserver && ImageView.el.parentElement) {
              new ResizeObserver(() => ImageView.refit()).observe(ImageView.el.parentElement);
            }
          },
          apply() {
            const st = AppState.imgState;
            // 【変更 0.213】表示の回転 (st.rot 度、時計回り) を最後に足す。中心のまわりに回る
            ImageView.el.style.transform = `translate(${st.tx}px, ${st.ty}px) scale(${st.scale})` +
              (st.rot ? ` rotate(${st.rot}deg)` : '');
          },
          reset() {
            // 【変更 0.215】fit: 'both' (回していなければ scale 1 が全体に合わせた大きさ)
            AppState.imgState = { scale: 1, tx: 0, ty: 0, isDragging: false, lastX: 0, lastY: 0, fit: 'both' };
            ImageView.apply();
          },
          // 【追加 0.215】合わせ方が立っているときだけ、今の表示領域と向きで倍率を計算し直す。
          // 0.213・0.214 は回したときの倍率を書いたままにしたので、回してからツリーの出し入れ・窓の大きさの
          // 変更・タブレットの向きの変更をすると、写真がはみ出したり小さく残ったりした。位置 (tx・ty) は保つ。
          // 隠れていて幅・高さが 0 のときは計算しない (有効な倍率を 1 で上書きしない)。
          refit() {
            const st = AppState.imgState, el = ImageView.el;
            if (!st || !st.fit || !el || !el.getAttribute('src')) return;
            if (!(el.clientWidth > 0 && el.clientHeight > 0 && el.naturalWidth > 0 && el.naturalHeight > 0)) return;
            const sc = ImageView.fitScale(st.fit);
            if (Math.abs(sc - st.scale) < 1e-6) return;
            st.scale = sc;
            ImageView.apply();
          },
          // object-fit:contain で実際に描かれているサイズ
          renderedSize() {
            const el = ImageView.el;
            const cw = el.clientWidth, ch = el.clientHeight;
            const nw = el.naturalWidth || cw, nh = el.naturalHeight || ch;
            if (!nw || !nh) return { w: cw, h: ch, cw, ch };
            const k = Math.min(cw / nw, ch / nh);
            return { w: nw * k, h: nh * k, cw, ch };
          },
          // 【追加 0.213】回したあとの見た目の幅・高さ (scale = 1 のとき)
          visualSize() {
            const r = ImageView.renderedSize();
            const odd = (AppState.imgState.rot || 0) % 180 !== 0;
            return { w: odd ? r.h : r.w, h: odd ? r.w : r.h, cw: r.cw, ch: r.ch };
          },
          // 【追加 0.213】合わせ方ごとの scale。回していなければ 'both' は 1 (object-fit:contain のまま)
          fitScale(mode) {
            const v = ImageView.visualSize();
            if (!(v.w > 0 && v.h > 0)) return 1;
            if (mode === 'width') return v.cw / v.w;
            if (mode === 'height') return v.ch / v.h;
            return Math.min(v.cw / v.w, v.ch / v.h);
          },
          // 【追加 0.213】90 度ずつ回す (d = 90 で右へ、-90 で左へ)。回したら全体に合わせ直す
          rotateBy(d) {
            const st = AppState.imgState;
            st.rot = ((((st.rot || 0) + d) % 360) + 360) % 360;
            ImageView.fit('both');
          },
          // 画像・写真の表示倍率を、枠に合わせて決める。
          //   'width'  … 横幅を枠いっぱいに
          //   'height' … 縦幅を枠いっぱいに
          //   それ以外 … 等倍
          // 位置は原点に戻す (端に寄ったまま倍率だけ変わると迷子になるため)。
          // CAD の主表示は別系統 (ViewCmd.fit) なので混同しないこと。
          fit(mode) {
            // 【変更 0.213】回したあとの見た目の大きさで合わせる (fitScale)
            AppState.imgState.scale = ImageView.fitScale(mode);
            AppState.imgState.fit = (mode === 'width' || mode === 'height') ? mode : 'both';   // 【追加 0.215】
            AppState.imgState.tx = 0;
            AppState.imgState.ty = 0;
            ImageView.apply();
          },
          zoomAt(mx, my, factor) {
            const st = AppState.imgState;
            const next = st.scale * factor;
            if (next < 0.05 || next > 80) return;
            const rect = ImageView.el.parentElement.getBoundingClientRect();
            const cx = rect.width / 2 + st.tx;
            const cy = rect.height / 2 + st.ty;
            st.tx -= (mx - cx) * (factor - 1);
            st.ty -= (my - cy) * (factor - 1);
            st.scale = next;
            st.fit = null;   // 【追加 0.215】手で拡大縮小したら、大きさが変わっても合わせ直さない
            requestAnimationFrame(ImageView.apply);
          },
          zoomBy(factor) {
            const rect = ImageView.el.parentElement.getBoundingClientRect();
            ImageView.zoomAt(rect.width / 2, rect.height / 2, factor);
          }
        };
        window.resetImageTransform = () => ImageView.reset();

        // =================================================================================================
        // ギャラリー(サムネイル)の 1 行あたりの枚数
        // =================================================================================================
        const Gallery = {
          KEY: 'edeliv-viewer-gallery-cols',
          MIN: 2,
          // 保険としての上限。実際の上限は maxCols() が右ペインの幅から決める。
          HARD_MAX: 24,
          GAP: 12,
          cols: 8,
          /**
           * 【追加 0.103】1タイルに最低限必要な幅[CSSピクセル]。
           * これより小さくすると図面のサムネイルが何の図か判別できなくなり、
           * 下の説明文(2行)も読めなくなる。
           * 高解像度ディスプレイ(devicePixelRatio>=2)では同じCSSピクセルでも
           * 実ピクセル数が倍あり、細線もつぶれにくいので下限を少し下げる。
           */
          minTilePx() {
            const dpr = window.devicePixelRatio || 1;
            return dpr >= 2 ? 88 : 100;
          },
          /**
           * 【追加 0.103】列数の最大値を右ペインの幅から計算する。
           * 以前は 20 列固定だったので、狭いウインドウでは 1 タイルが
           * 数十ピクセルまで潰れ、広いディスプレイでは逆に増やせなかった。
           *   n 列にしたときのタイル幅 = (w - gap×(n-1)) / n
           *   これが minTilePx 以上 → n ≦ (w + gap) / (minTilePx + gap)
           * 「幅÷100 の切り捨て」を、実際の隙間(gap)込みで正確にしたもの。
           */
          maxCols() {
            const host = document.getElementById('view-folder');
            // 一覧が非表示のときは clientWidth が 0 になる。そのまま計算すると
            // 上限 2 列と判定して利用者の設定を壊すので、既定幅で扱う。
            const cw = (host && host.clientWidth > 80) ? host.clientWidth : 900;
            const w = cw - 36;
            const g = Gallery.GAP;
            const n = Math.floor((w + g) / (Gallery.minTilePx() + g));
            return Math.max(Gallery.MIN, Math.min(Gallery.HARD_MAX, n));
          },
          init() {
            let v = NaN;
            try { v = parseInt(localStorage.getItem(Gallery.KEY), 10); } catch (e) {}
            if (!isNaN(v) && v >= Gallery.MIN && v <= Gallery.HARD_MAX) Gallery.cols = v;
            Gallery.apply();
          },
          /**
           * 【追加 0.103】ウインドウ幅・ペイン幅が変わったときに上限を計算し直し、
           * 今の列数が上限を超えていれば詰める。
           */
          reflow() {
            const before = Gallery.cols;
            const mx = Gallery.maxCols();
            if (Gallery.cols > mx) Gallery.cols = mx;
            Gallery.apply();
            if (Gallery.cols !== before) Gallery.scheduleRerender();
          },
          apply() {
            const mx = Gallery.maxCols();
            if (Gallery.cols > mx) Gallery.cols = mx;
            if (Gallery.cols < Gallery.MIN) Gallery.cols = Gallery.MIN;
            document.documentElement.style.setProperty('--gallery-cols', String(Gallery.cols));
            const lbl = document.getElementById('tb-thumbsize');
            if (lbl) {
              lbl.textContent = Gallery.cols + '列';
              lbl.title = '1行あたりの枚数 (この幅では最大 ' + mx + '列)';
            }
            // 【v0.90】ボタンの意味を「1行あたりの枚数」の増減に一致させた。
            //   －  = 枚数を減らす (= 1枚が大きくなる)
            //   ＋  = 枚数を増やす (= 1枚が小さくなる)
            const dec = document.getElementById('tb-cols-dec');
            const inc = document.getElementById('tb-cols-inc');
            if (dec) dec.disabled = Gallery.cols <= Gallery.MIN;
            if (inc) inc.disabled = Gallery.cols >= mx;
            try { localStorage.setItem(Gallery.KEY, String(Gallery.cols)); } catch (e) {}
          },
          step(d) {
            const before = Gallery.cols;
            Gallery.cols = Math.max(Gallery.MIN, Math.min(Gallery.maxCols(), Gallery.cols + d));
            Gallery.apply();
            if (Gallery.cols !== before) Gallery.scheduleRerender();
          },
          /**
           * 今の 1 タイルの実ピクセル数(devicePixelRatio 込み)。
           * サムネイルはこの解像度で描く。列数を変えたら作り直す必要がある。
           */
          /**
           * 【追加 0.105】タイル1枚の実際の表示幅[CSSピクセル]。
           * 以前は右ペイン幅から逆算していたが、余白の見込み違いで実寸より
           * 3% ほど小さい値になり、サムネイルが等倍を下回って拡大表示され、
           * わずかにぼけていた。描画済みのタイルがあれば実測を使う。
           */
          tileCssPx() {
            const el = document.querySelector('#gallery-container .gallery-thumb');
            if (el) {
              const r = el.getBoundingClientRect();
              if (r.width > 8) return r.width;
            }
            const host = document.getElementById('view-folder');
            const w = ((host && host.clientWidth > 80) ? host.clientWidth : 900) - 36;
            return Math.max(40, (w - Gallery.GAP * (Gallery.cols - 1)) / Gallery.cols);
          },
          /**
           * 【変更 0.105】図面(CAD)と PDF のサムネイルは線画なので、表示画素と
           * 同じ解像度で描くと細線がジャギーになり「解像度が低い」見え方になる。
           * 表示画素の 2 倍で描いてブラウザに縮小させる(スーパーサンプリング)。
           *   画素数 = タイル実寸[CSS px] × devicePixelRatio × 2
           * 線の太さは論理座標で指定しているので、見た目の太さは変わらない
           * (draw() 側で変換行列を同じ倍率にしてある)。
           * 上限は 1 枚あたりの記憶域が過大にならないよう 768 とする
           * (768×768×4 バイト ≒ 2.4MB)。
           */
          OVERSAMPLE: 2,
          MAX_THUMB_PX: 768,
          thumbPx() {
            const dpr = window.devicePixelRatio || 1;
            const px = Gallery.tileCssPx() * dpr * Gallery.OVERSAMPLE;
            return Math.round(Math.max(96, Math.min(Gallery.MAX_THUMB_PX, px)));
          },
          /**
           * 列数を変えたあと、サムネイルをバックグラウンドで作り直す。
           * ・連打に備えて 300ms デバウンスする
           * ・解像度が 1.25 倍以上変わったものだけ作り直す(無駄な再解析を避ける)
           * ・作り直しは既存のサムネイル生成キュー(1件ずつ・10ms間隔)に載せるので
           *   閲覧操作を妨げない
           */
          scheduleRerender() {
            clearTimeout(Gallery._timer);
            Gallery._timer = setTimeout(Gallery.rerenderThumbs, 300);
          },
          _timer: 0,
          // 【変更 0.115】force=true で、大きさが変わっていなくても描き直す。
          // 背景テーマを切り替えたときに使う (大きさは同じでも色が変わるため)。
          rerenderThumbs(force) {
            const container = document.getElementById('gallery-container');
            if (!container) return;
            const px = Gallery.thumbPx();
            let queued = 0;
            if (!force) container.querySelectorAll('img').forEach(img => {
              const f = AppState.files[img.__fileIndex];
              if (!f || !/\.tiff?$/i.test(f.name)) return;
              const before = img.__requestedPx || img.__renderedPx || 0;
              if (!before || Math.max(px, before) / Math.min(px, before) >= 1.25) refreshTiffThumbnail(img, f, px);
            });
            container.querySelectorAll('canvas').forEach(cv => {
              const idx = cv.__fileIndex;
              if (idx === undefined) return;
              const prev = cv.__renderedPx || 0;
              if (!force && prev > 0 && Math.max(px, prev) / Math.min(px, prev) < 1.25) return;
              const fileData = AppState.files[idx];
              if (!fileData || !fileData.file) return;
              // 【追加 0.115】テーマ切替による強制描き直しでは CAD だけを対象にする。
              // PDF は紙の色、写真は写真そのものの色で、背景テーマの影響を
              // 受けない。作り直しても結果は同じで、解析コストだけが無駄になる。
              if (force && fileData.type !== 'cad') return;
              // 同じ canvas に対する再生成が二重にキューされないようにする
              if (AppState.thumbQueue.some(t => t.canvas === cv)) return;
              AppState.thumbQueue.push({
                url: (fileData.type !== 'cad' && fileData.type !== 'office' && fileData.type !== 'text') ? createTrackedObjectURL(fileData.file) : null,
                canvas: cv,
                fileData: fileData,
                px: px,
                gen: AppState.galleryGeneration   // 【追加 0.109】どの一覧の予約か
              });
              queued++;
            });
            if (queued) {
              AppState.isThumbPaused = false;
              processThumbQueue();
            }
          }
        };

