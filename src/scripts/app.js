
      // =================================================================================================
      (function(global) { // アプリケーション全体を即時実行関数 (IIFE) で囲い込み、グローバル空間の汚染を防ぐ
        // =================================================================================================
        // 【変更 0.108】サニタイザは EDelivViewer 名前空間へ移した (旧 window.safeSanitize)。
        // 本体からは今までどおり safeSanitize という名前で呼べるよう、ここで束ねておく。
        const safeSanitize = (global.EDelivViewer && global.EDelivViewer.sanitize) ||
          function (h) { return String(h == null ? '' : h).replace(/<[^>]*>/g, ''); };
        // =================================================================================================
        function escapeHtml(str) {
          if (typeof str !== 'string') return '';
          return str.replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
        }
        // =================================================================================================
        // エラーや警告をユーザーに通知するトースト関数
        function showToast(message, type = 'error') {
          // コンテナがなければ作成
          let container = document.getElementById('toast-container');
          if (!container) {
            container = document.createElement('div');
            container.id = 'toast-container';
            container.style.cssText = 'position: fixed; top: 20px; left: 50%; transform: translateX(-50%); z-index: 10000; display: flex; flex-direction: column; gap: 10px; pointer-events: none;';
            document.body.appendChild(container);
          }
          // トースト要素の作成
          const toast = document.createElement('div');
          const bgColor = type === 'error' ? '#d32f2f' : '#f57c00'; // エラーは赤、警告はオレンジ
          toast.style.cssText = `background: ${bgColor}; color: white; padding: 10px 20px; border-radius: 6px; box-shadow: 0 4px 10px rgba(0,0,0,0.3); font-size: 14px; font-weight: bold; opacity: 0; transition: opacity 0.3s;`;
          toast.textContent = message;
          container.appendChild(toast);
          // フェードイン
          requestAnimationFrame(() => {
            toast.style.opacity = '1';
          });
          // 4秒後にフェードアウトして削除
          setTimeout(() => {
            toast.style.opacity = '0';
            setTimeout(() => toast.remove(), 300);
          }, 4000);
        }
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
        // =================================================================================================
        // 【新設 v0.89 / 0.116 で 2 色に】右ペインの背景テーマ(白/黒)。
        // CAD キャンバス・画像・ギャラリー・PDF の下地を一括で切り替える。
        // 選択内容は localStorage に保存し、次回起動時も維持する。
        const ViewTheme = {
          current: 'black',   // 実際に使っている色 (white / black)
          pref: 'black',      // 【追加 0.223】選んだもの (white / black / system)
          KEY: 'edeliv-viewer-theme',
          // 【追加 0.223】OS のダーク・ライト。「システム」を選んでいる間だけ使う。
          _mq: null,
          systemTheme() {
            try {
              if (!ViewTheme._mq && window.matchMedia) ViewTheme._mq = window.matchMedia('(prefers-color-scheme: dark)');
            } catch (e) {}
            // 判定できないブラウザでは今までの既定の黒にする
            if (!ViewTheme._mq || ViewTheme._mq.media === 'not all') return 'black';
            return ViewTheme._mq.matches ? 'black' : 'white';
          },
          init() {
            let t = null;
            try { t = localStorage.getItem(ViewTheme.KEY); } catch (e) {}
            // 【変更 0.116】灰を廃止。過去に灰を保存していた人は黒に寄せる。
            // 【変更 0.224】保存が無いときの既定を黒からシステムに (作者の依頼)
            ViewTheme.apply(['white', 'black', 'system'].includes(t) ? t : 'system', true);
            // 【追加 0.223】開いたまま OS の設定を切り替えたとき、「システム」ならすぐ追従する
            ViewTheme.systemTheme();
            const mq = ViewTheme._mq;
            if (mq) {
              const onChange = () => { if (ViewTheme.pref === 'system') ViewTheme.apply('system', true); };
              if (mq.addEventListener) mq.addEventListener('change', onChange);
              else if (mq.addListener) mq.addListener(onChange);
            }
          },
          apply(choice, silent) {
            ViewTheme.pref = choice;
            const theme = choice === 'system' ? ViewTheme.systemTheme() : choice;
            const changed = theme !== ViewTheme.current || document.body.getAttribute('data-theme') !== theme;
            ViewTheme.current = theme;
            document.body.setAttribute('data-theme', theme);
            if (!silent) {
              try { localStorage.setItem(ViewTheme.KEY, choice); } catch (e) {}
            }
            ['white', 'black', 'system'].forEach(t => {
              const b = document.getElementById('tb-bg-' + t);
              if (b) {
                b.classList.toggle('active', t === choice);
                b.setAttribute('aria-pressed', t === choice ? 'true' : 'false');
              }
            });
            // 【追加 0.223】同じ色のままなら図面・サムネイルは描き直さない
            // (「黒」から、OS がダークの「システム」へ移ったときなど)
            if (!changed) return;
            if (window.currentCadRenderer) window.currentCadRenderer.setTheme(theme);
            // 【追加 0.115】一覧に出ている CAD サムネイルも描き直す。
            // 大きさは変わらないので force を付けないと素通りしてしまう。
            // 写真・PDF はテーマの影響を受けない (紙や写真そのものの色なので、
            // 背景テーマで塗り替えるのはかえって誤り) ため、
            // 描き直し対象は CAD だけでよい。
            // Gallery は const で、この関数より後ろで定義される。起動時の
            // ViewTheme.init() から呼ばれる時点ではまだ初期化前 (TDZ) で、
            // typeof でも ReferenceError になるため、丸ごと try で囲う。
            try {
              Gallery.rerenderThumbs(true);
            } catch (e) {
              // 起動時にはまだ一覧が無い。それ以外の失敗も表示を妨げない。
            }
          }
        };
        // =================================================================================================
        // 【追加 0.123】ホイールでの拡大縮小の向き。
        //
        // 図面・写真の拡大縮小はホイールの deltaY < 0 (奥へ回す) を「拡大」と
        // 決め打ちにしていたが、この向きをどちらに感じるかは人によって違う
        // (マウス/トラックパッドの「スクロール方向を逆にする」設定を入れている
        // 人は、通常のスクロールだけでなくホイールでの拡大縮小も逆に感じる)。
        // ここを固定にせず、ツールバーのボタンで反転できるようにする。
        // 選択内容は ViewTheme と同じく localStorage に保存し、次回起動時も
        // 維持する。
        const WheelZoomDir = {
          current: 'normal', // 'normal' = 奥へ回すと拡大 / 'reversed' = 手前へ回すと拡大
          KEY: 'edeliv-viewer-wheel-zoom-dir',
          init() {
            let v = null;
            try { v = localStorage.getItem(WheelZoomDir.KEY); } catch (e) {}
            WheelZoomDir.apply(v === 'reversed' ? 'reversed' : 'normal', true);
          },
          apply(dir, silent) {
            WheelZoomDir.current = dir;
            if (!silent) {
              try { localStorage.setItem(WheelZoomDir.KEY, dir); } catch (e) {}
            }
            const b = document.getElementById('tb-wheel-zoom-dir');
            if (b) {
              b.classList.toggle('active', dir === 'reversed');
              // 【変更 0.127】.active のハイライトと吹き出しの文言だけでは
              // 状態がひと目で分かりにくいため、アイコン自体も向きに応じて
              // 変える(⇈ = 奥へ回すと拡大 / ⇊ = 手前へ回すと拡大)。
              // 【変更 0.211】設定の中に移したので、向きを文でも書く (UI洗練化提案_0209 の 8)
              b.textContent = dir === 'reversed' ? '⇊ 手前へ回すと拡大' : '⇈ 奥へ回すと拡大';
              b.title = dir === 'reversed'
                ? 'ホイールでの拡大縮小: 手前へ回すと拡大・奥へ回すと縮小 (クリックで元に戻す)'
                : 'ホイールでの拡大縮小: 奥へ回すと拡大・手前へ回すと縮小 (クリックで反転)';
            }
          },
          toggle() {
            WheelZoomDir.apply(WheelZoomDir.current === 'reversed' ? 'normal' : 'reversed');
          },
          // deltaY の符号から「今回のホイール操作が拡大方向かどうか」を返す。
          // 向きを反転していれば判定も反転させる。
          isZoomIn(deltaY) {
            const wheelAway = deltaY < 0; // 奥へ回す(一般的な意味での「上」)
            return WheelZoomDir.current === 'reversed' ? !wheelAway : wheelAway;
          }
        };
        // =================================================================================================
        // 【追加 0.172】上部ツールパレットの大きさ。
        //
        // ツールパレットの寸法は px で決めているので、高解像度の画面では小さく
        // 見える。ブラウザの拡大 (Ctrl + ＋) では画面全体が大きくなり、図面や
        // 写真を見る場所が狭くなるので、ツールパレットだけを 80〜250% で大きく
        // できるようにする。倍率は CSS 変数 --tb-scale として #toolbar に入れ、
        // 寸法の掛け算は CSS 側で行う ([CSS] 1b を参照)。
        // 選択内容は ViewTheme と同じく localStorage に保存し、次回起動時も
        // 維持する。
        const ToolbarSize = {
          current: 100,
          KEY: 'edeliv-viewer-toolbar-size',
          STEPS: [80, 90, 100, 110, 125, 150, 175, 200, 250], // 選べる大きさ (%)。HTML の #sb-toolbar-size と同じ
          init() {
            let v = null;
            try { v = localStorage.getItem(ToolbarSize.KEY); } catch (e) {}
            // 【変更 0.224】まだ選んでいなければ、指で操作する画面でも 100% から始める
            // (0.194〜0.223 は指の画面だけ 125% にしていた。作者の依頼で既定を揃えた)
            ToolbarSize.apply(ToolbarSize.nearest(v), true);
          },
          // 保存してある値を、いちばん近い選択肢に合わせる。file:// で開くと、
          // 同じ名前で保存する別の版 (Codex 版は 75〜250% を 5% 刻み) と保存先を
          // 分け合うので、選択肢に無い値も入りうる。数でないもの・範囲から大きく
          // 外れたものは 100%。
          nearest(v) {
            const n = (v === null || v === '') ? NaN : Number(v);
            if (!isFinite(n) || n < 50 || n > 300) return 100;
            return ToolbarSize.STEPS.reduce((a, b) => Math.abs(b - n) < Math.abs(a - n) ? b : a);
          },
          apply(pct, silent) {
            if (!ToolbarSize.STEPS.includes(pct)) pct = 100;
            const changed = pct !== ToolbarSize.current;
            ToolbarSize.current = pct;
            const tb = document.getElementById('toolbar');
            if (tb) tb.style.setProperty('--tb-scale', String(pct / 100));
            // 【追加 0.194】右下の操作盤・設定・パンくずも同じ大きさにする
            document.documentElement.style.setProperty('--tb-scale', String(pct / 100));
            const sel = document.getElementById('sb-toolbar-size');
            if (sel) sel.value = String(pct);
            if (!silent) {
              try { localStorage.setItem(ToolbarSize.KEY, String(pct)); } catch (e) {}
            }
            // ツールパレットの高さが変わると、その下の作業領域の高さも変わる。
            // 図面・ツリー・関連の帯は窓の大きさの変化 (resize) で測り直すので、
            // 同じ合図を送る (窓の大きさそのものは変わらない)。
            if (changed && !silent) window.dispatchEvent(new Event('resize'));
          }
        };
        // =================================================================================================
        class CadRenderer { // mathacad/renderer/CadRenderer.java ?
          // -------------------------------------------------------------------------------------------------
          // 【追加 0.105】サムネイルを表示画素の何倍で描くか(スーパーサンプリング)。
          // 1 なら従来どおり等倍。2 にすると 2 倍の画素数で描いてブラウザに
          // 縮小させるので、細線のジャギーが取れる。変換行列を同じ倍率にするため
          // 線の太さ・文字の大きさ(いずれも論理座標指定)は見た目が変わらない。
          constructor(canvas, isThumbnail = false, superSample = 1) {
            this.canvas = canvas;
            this.ctx = canvas.getContext('2d');
            this.isThumbnail = isThumbnail;
            this.superSample = (superSample > 0) ? superSample : 1;
            this.doc = null;
            this.margin = 10;
            this.maxSize = 1200;
            this.view = {
              scale: 1,
              tx: 0,
              ty: 0
            };
            this.isDragging = false;
            this.lastX = 0;
            this.lastY = 0;
            // 【追加 v0.89 / 変更 0.116】背景テーマ('white'|'black')と、
            // 「線幅をズームに追随させるか」フラグ。
            this.theme = (typeof ViewTheme !== 'undefined') ? ViewTheme.current : 'black';
            this.scaleLineWeight = false; // false = 画面上の線の太さをズームで変えない(CAD標準の挙動)
            this.fitScale = 1;            // フィット時のスケール(線幅計算の基準)
            // 【追加 0.213】表示の回転 (0・90・180・270 度、時計回り)。画面に出すときだけ回す。
            // view (tx・ty・scale) と _screenToWorld() は「回す前の画面」(仮の画面) の座標で持つ。
            // 仮の画面の幅・高さは、90・270 度のとき実際の画面と入れ替わる (_vsize())。
            this.rot = 0;
            // 【性能改善 0.120】renderEntity() が毎回 ctx.strokeStyle/fillStyle/
            // lineWidth/setLineDash を無条件に設定していた。同じレイヤーの図形は
            // 色・線幅・線種が連続して同じであることが多く、canvas の状態変更は
            // 相応にコストがかかる(setLineDash は内部で配列を確保する)。直前に
            // 適用した値を控えておき、同じ値ならその ctx.* 呼び出し自体を省く。
            // renderEntitiesByLayer() の先頭で毎回 undefined に戻すので、
            // 背景・枠線など他の描画がその間に ctx の状態を変えていても、
            // 図形を描き始める最初の 1 個は必ず明示的に設定し直される(現状と同じ)。
            this._lastLineWidth = undefined;
            this._lastColor = undefined;
            this._lastDashKey = undefined;
            // 【性能改善 0.129】toScreen() を頂点ごとに呼ぶループ
            // (ポリライン・スプライン・ハッチ境界・ハッチ内部線)向けの
            // 使い回し配列。同時に生きている点が最大2個(線分の両端)なので
            // 2本用意しておけば足りる。ループの外で1回だけ確保し、
            // toScreen(x, y, out) の out として渡して使い回す。
            this._scratchPt1 = [0, 0];
            this._scratchPt2 = [0, 0];
            if (!this.isThumbnail) {
              this._onMouseDown = this._onMouseDown.bind(this);
              this._onMouseMove = this._onMouseMove.bind(this);
              this._onMouseUp = this._onMouseUp.bind(this);
              this._onWheel = this._onWheel.bind(this);
              this._onResize = this._onResize.bind(this);
              this._attachEvents();
            }
          }
          // -------------------------------------------------------------------------------------------------
          _attachEvents() {
            this.canvas.addEventListener('mousedown', this._onMouseDown);
            window.addEventListener('mousemove', this._onMouseMove);
            window.addEventListener('mouseup', this._onMouseUp);
            this.canvas.addEventListener('wheel', this._onWheel, {
              passive: false
            });
            window.addEventListener('resize', this._onResize);
          }
          // -------------------------------------------------------------------------------------------------
          destroy() {
            // 【修正 0.111】2 回目以降は何もしない (冪等にする)。
            //
            // 0.110 まで、この関数は末尾で this.canvas = null しておきながら、
            // 冒頭で this.canvas.removeEventListener を呼んでいた。つまり
            // 2 回呼ぶと必ず TypeError になる。
            // 0.110 で入れた「図面切替レースの後始末」がまさにその形で、
            //   showPreview 側が古い Renderer を destroy → その後、解析から
            //   戻ってきた古い処理が自分でもう一度 destroy
            // という順路になり、切替のたびに例外が 1 個投げられていた。
            // strategy の catch に飲まれるので画面にもコンソールにも出ず、
            // destroy() を計測用に包んで初めて分かった:
            //   0.110  レース 1 回につき 二重呼び出し 1・TypeError 1
            //   0.111  0 件
            // 「後片付けは何回呼んでも安全」であるべきなので、呼ぶ側ではなく
            // ここで保証する。
            if (!this.canvas) return;
            if (!this.isThumbnail) {
              this.canvas.removeEventListener('mousedown', this._onMouseDown);
              window.removeEventListener('mousemove', this._onMouseMove);
              window.removeEventListener('mouseup', this._onMouseUp);
              // 修正: 登録時に使った bind 済みの this._onWheel を指定する
              this.canvas.removeEventListener('wheel', this._onWheel, {
                passive: false
              });
              window.removeEventListener('resize', this._onResize);
            }
            this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
            // 追加: Canvasのピクセルバッファを明示的に解放
            this.canvas.width = 1;
            this.canvas.height = 1;
            // 参照を完全にクリアしてガベージコレクションを促す
            this._byLayerCache = null;
            this._viewportClips = null;
            this._viewBounds = null;
            this._sheetRect = null;
            this.doc = null;
            this.ctx = null;
            this.canvas = null;
          } // -----------------------------------------------------------------------------------------------
          // 左ボタン(0)と中ボタン(1)でパン開始。右ボタンは拾わない
          // (ブラウザの右クリックメニューを潰さないため)。
          _onMouseDown(e) {
            if (e.button === 0 || e.button === 1) {
              this.isDragging = true;
              this.lastX = e.clientX;
              this.lastY = e.clientY;
            }
          }
          // -------------------------------------------------------------------------------------------------
          _onMouseMove(e) {
            if (!this.isDragging) return;
            this.panBy(e.clientX - this.lastX, e.clientY - this.lastY);
            this.lastX = e.clientX;
            this.lastY = e.clientY;
          }
          // -------------------------------------------------------------------------------------------------
          _onMouseUp() {
            this.isDragging = false;
          }
          // -------------------------------------------------------------------------------------------------
          _onWheel(e) {
            // 右ペインで図面が表示されているときのホイールは常に拡大縮小
            e.preventDefault();
            e.stopPropagation();
            const rect = this.canvas.getBoundingClientRect();
            const mx = e.clientX - rect.left;
            const my = e.clientY - rect.top;
            // トラックパッドの細かいスクロールでも急激に変化しないよう deltaY に比例させる
            const step = Math.min(4, Math.max(1, Math.abs(e.deltaY) / 100));
            // 【変更 0.123】向きは WheelZoomDir (ツールバーで反転可能) に従う。
            const factor = WheelZoomDir.isZoomIn(e.deltaY) ? Math.pow(1.16, step) : Math.pow(1 / 1.16, step);
            this.zoomAt(mx, my, factor);
          }
          // -------------------------------------------------------------------------------------------------
          _onResize() {
            // 【改善 v0.89】以前はキャンバスのピクセルサイズだけ更新して再描画していたため、
            // ウインドウ幅を変えると図面が左上へずれていった。リサイズ前後で
            // 画面中心のワールド座標が動かないように平行移動量を補正する。
            // 【修正 0.216】前の大きさは、最後に描いたときに覚えた仮の画面の大きさ (_lastVsize) を使う。
            // 0.215 までは、resize が届いた時点で clientWidth がもう新しい幅になっていて、前と後が同じに見え、
            // 中心を保てていなかった (仮の画面の左上に付いたまま)。0.213 から回しているときは、90・180 度で
            // ツリーを出し入れすると図面が右へ跳んだ (コードレビュー_0213 の N2)。仮の画面の中心は、回転に
            // かかわらず実際の画面の中心に写るので、大きさの差の半分だけずらせば 4 つの向きとも中心が保たれる。
            const prev = this._lastVsize;
            this._resizeCanvas();
            const cur = this._vsize();
            if (prev && prev.w > 0 && prev.h > 0) {
              this.view.tx += (cur.w - prev.w) / 2;
              this.view.ty += (cur.h - prev.h) / 2;
            }
            this._lastVsize = cur;
            requestAnimationFrame(() => this.draw());
          }
          // -------------------------------------------------------------------------------------------------
          // 【追加 0.213】表示の回転 ----------------------------------------------------------------------
          // 実際の画面 (CSS 画素) の幅・高さ
          _csize() {
            const k = (window.devicePixelRatio || 1) * this.superSample;
            return this.isThumbnail ? { w: this.canvas.width / k, h: this.canvas.height / k }
              : { w: this.canvas.clientWidth || 1000, h: this.canvas.clientHeight || 700 };
          }
          // 回す前の仮の画面の幅・高さ (90・270 度では縦横が入れ替わる)
          _vsize() {
            const c = this._csize();
            return (this.rot % 180) ? { w: c.h, h: c.w } : c;
          }
          // 実際の画面の点 → 仮の画面の点
          _toVirtual(sx, sy) {
            const { w, h } = this._csize();
            switch (this.rot) {
              case 90: return [sy, w - sx];
              case 180: return [w - sx, h - sy];
              case 270: return [h - sy, sx];
              default: return [sx, sy];
            }
          }
          // 仮の画面を実際の画面へ写す変換 (k は CSS 画素あたりの実画素)。ctx.setTransform にそのまま渡す
          _rotMatrix(k, w, h) {
            switch (this.rot) {
              case 90: return [0, k, -k, 0, k * w, 0];
              case 180: return [-k, 0, 0, -k, k * w, k * h];
              case 270: return [0, -k, k, 0, 0, k * h];
              default: return [k, 0, 0, k, 0, 0];
            }
          }
          // 実際の画面での移動量 (dx, dy) だけ図面を動かす (マウスのドラッグと指の操作)
          panBy(dx, dy) {
            let vx = dx, vy = dy;
            if (this.rot === 90) { vx = dy; vy = -dx; }
            else if (this.rot === 180) { vx = -dx; vy = -dy; }
            else if (this.rot === 270) { vx = -dy; vy = dx; }
            this.view.tx += vx;
            this.view.ty += vy;
            requestAnimationFrame(() => this.canvas && this.draw());
          }
          // 90 度ずつ回す (d = 90 で右へ、-90 で左へ)。回したら全体に合わせ直す
          rotateBy(d) {
            if (!this.doc || this.isThumbnail) return;
            this.rot = (((this.rot + d) % 360) + 360) % 360;
            this.fitToScreen('both');
          }
          // 図面の幅・高さ (図面の単位) のうち、実際の画面で横になるほう
          screenSpan(b) {
            return (this.rot % 180) ? { w: b.height(), h: b.width() } : { w: b.width(), h: b.height() };
          }
          // ----------------------------------------------------------------------------------------------
          _screenToWorld(sx, sy) {
            const rx = (sx - this.view.tx) / this.view.scale;
            const ry = -(sy - this.view.ty) / this.view.scale;
            return [rx, ry];
          }
          // -------------------------------------------------------------------------------------------------
          // 【変更 0.132】第2引数でシート(用紙レイアウト)の番号を指定できるようにした。
          // 省略時は doc.defaultPaperLayoutIndex() が選ぶ「最初に開く 1 枚」。
          // シートを切り替えるときは setSheet() から同じ経路で描き直す。
          render(doc, sheetIndex) {
            this.doc = doc;
            // 番号を指定されなかった = こちらが勝手に選んだ、という区別。
            // 【追加 0.133】勝手に選んだ用紙が「中身が何も映らない」ときだけ
            // モデル空間へ逃がすため (末尾の判定を参照)。利用者が選んだ
            // シートは、たとえ空でもそのまま出す (選んだものと違うものが
            // 出るほうが分かりにくいので)。
            const autoPick = (typeof sheetIndex !== 'number');
            this._sheetIndex = autoPick ? doc.defaultPaperLayoutIndex() : sheetIndex;
            this._byLayerCache = Object.create(null);   // 【修正 0.185】"constructor" などの名前のレイヤーでも壊れないように
            this._viewportClips = [];
            this._viewBounds = null;
            this._sheetRect = null; // 【追加 0.135】用紙の外形 (分かる場合)
            // 【追加 0.104】カリング用に控えた図面全体の外接矩形を捨てる
            this._docBB = undefined;
            this._cullRect = null;
            // 【バグ修正】_lwPolicy() の結果も図面ごとの値なので、他の控えと
            // 同様にここで捨てる。現状は 1 図面につき CadRenderer を作り直すので
            // 実害は出ていないが、ここだけ捨て忘れると、インスタンスを使い回した
            // ときに前の図面の線幅表示方針を引きずる。
            this._lwPol = undefined;
            // 【重大バグ修正】モデル空間を用紙にフィットさせる合成(下記xf.scale)を行うと、
            // エンティティのジオメトリ自体はこのスケールで縮小されるが、線種パターン(DOT等)は
            // 名前参照であり実体を持たないため、描画時にdoc.lineTypes()から元の(未縮小の)
            // ワールド単位のまま読み込まれてしまう。この合成スケールを記録し、線種の
            // 長さ計算にも反映することで、エンティティ本体と線種パターンのスケールを一致させる。
            this._compositionScale = 1.0;
            const pushEntity = (cache, ent) => {
              const ln = ent.properties().layerName;
              if (!cache[ln]) cache[ln] = [];
              cache[ln].push(ent);
            };
            const expandAndPush = (cache, ent) => {
              if (ent instanceof CadInsert) {
                const block = doc.blocks()[ent.blockName()];
                if (block) {
                  const transformed = DocumentPostProcessor.transformInsertEntities(ent, block, doc.blocks(), 0);
                  for (const t of transformed) pushEntity(cache, t);
                  return;
                }
              }
              pushEntity(cache, ent);
            };
            // mathacad/renderer/svg/SvgRenderer.java の render() における
            // レイアウト種別の判定・振り分けに相当。以前はdoc.paperLayout()を一切参照せず
            // 常にモデル空間をフラットに描画していたため、タイトル枠やビューポート付きの
            // 成果品が正しく合成されなかった。複数レイアウト(複数シート)切替UIは無いため
            // 先頭レイアウトのみを対象とする。
            // 【変更 0.132】番号でシートを選ぶ。範囲外(-1 を含む)なら
            // 用紙レイアウトを使わず、従来どおりモデル空間をそのまま描く。
            const layouts = doc.paperLayouts();
            const layout = (this._sheetIndex >= 0 && this._sheetIndex < layouts.length)
              ? layouts[this._sheetIndex] : null;
            const NEUTRAL_BOUNDS = new Bounds2D(0, 0, 1, 1); // margin/用紙原点シフト無効化用の中立値
            if (layout && layout.hasViewports()) {
              // renderPaperSpaceWithViewports() 相当
              for (const e of layout.entities()) expandAndPush(this._byLayerCache, e);
              for (const vp of layout.viewports()) {
                const xf = CoordinateTransform.forViewport(vp, NEUTRAL_BOUNDS, 0);
                const vpCache = Object.create(null);
                const transformed = CadRenderer.composeModelEntities(doc.entities(), xf, doc.blocks());
                for (const t of transformed) pushEntity(vpCache, t);
                this._viewportClips.push({
                  rect: vp.paperBounds(),
                  layerCache: vpCache,
                  compositionScale: xf.scale
                });
              }
              this._sheetRect = CadRenderer.sheetRect(layout);
              this._viewBounds = CadRenderer.sheetViewBounds(layout, this._sheetRect);
            } else if (layout && (layout.hasPaperSize() || doc.entities().length === 0 || layout.entities().length > doc.entities().length * 5)) {
              // renderComposed() 相当
              for (const e of layout.entities()) expandAndPush(this._byLayerCache, e);
              // 【修正 v0.89】SXF(SFC/P21)では図形の座標そのものが用紙(mm)座標であり、
              // 用紙レイアウトは「用紙サイズの宣言」に過ぎない(レイアウト側にエンティティは無く、
              // drawingArea が frameBounds と一致する)。この場合に mathacad と同じく
              // モデル→drawingArea のフィットを掛けると、図面が用紙いっぱいに引き伸ばされ、
              // 実際の記入位置(表題欄との位置関係など)が崩れる。恒等変換で扱う。
              const fb = layout.frameBounds(), da = layout.drawingArea();
              const isDeclarativeSheet = layout.entities().length === 0 && fb && da &&
                Math.abs(fb.minX - da.minX) < 1e-6 && Math.abs(fb.minY - da.minY) < 1e-6 &&
                Math.abs(fb.maxX - da.maxX) < 1e-6 && Math.abs(fb.maxY - da.maxY) < 1e-6;
              if (isDeclarativeSheet) {
                for (const e of doc.entities()) expandAndPush(this._byLayerCache, e);
              } else if (doc.entities().length > 0 && layout.drawingArea()) {
                const modelBounds = doc.effectiveBounds();
                if (modelBounds.width() > 0.001 && modelBounds.height() > 0.001) {
                  const xf = CoordinateTransform.forModelInPaper(modelBounds, layout.drawingArea(), NEUTRAL_BOUNDS, 0);
                  const transformed = CadRenderer.composeModelEntities(doc.entities(), xf, doc.blocks());
                  for (const t of transformed) pushEntity(this._byLayerCache, t);
                  this._compositionScale = xf.scale;
                }
              }
              this._sheetRect = CadRenderer.sheetRect(layout);
              this._viewBounds = CadRenderer.sheetViewBounds(layout, this._sheetRect);
            } else {
              // renderModelSpace() 相当(従来の挙動)
              for (const e of doc.entities()) expandAndPush(this._byLayerCache, e);
            }
            // レイヤーパネルから表示/非表示を切り替えられるよう、
            // 実際に使われているレイヤー名を doc に登録しておく
            const registerLayers = (cache) => {
              for (const ln in cache) doc.ensureLayer(ln);
            };
            // 【追加 0.133】勝手に選んだ用紙に何も映らないなら、モデル空間で描き直す。
            //
            // 0.133 で本物の用紙空間を読めるようになった副作用として、
            // 「用紙は存在するが中身が既定のまま」という図面が出てきた
            // (実データ: architectural_example-imperial.dwg /
            //  mechanical_example-imperial.dwg。用紙側に図形が 0 個、
            //  ビューポートはテンプレート既定のまま原点付近の 12×9 だけを
            //  映しており、図面本体 (0..775 × 0..812) が窓の外にある)。
            // このまま描くと真っ白な用紙が出るだけで、図面が一切見えない。
            // 用紙にも窓の中にも何も入らないと分かった時点で、用紙を使わず
            // モデル空間をそのまま描く経路へ切り替える。
            // 番号は -1 (用紙を使わない) にするので、この再帰は 1 回で止まる。
            if (autoPick && layout && doc.entities().length > 0 && !this._hasVisibleContent()) {
              return this.render(doc, -1);
            }
            registerLayers(this._byLayerCache);
            for (const vpc of this._viewportClips) registerLayers(vpc.layerCache);
            this._resizeCanvas();
            this.fitToScreen();
          }
          // -------------------------------------------------------------------------------------------------
          // 【追加 0.133】いま組み上げたキャッシュに、実際に見える図形があるか。
          // 用紙空間の図形は 1 つでもあれば見える。ビューポートの中身は
          // クリップ矩形の外に落ちるものが多いので、矩形と重なるものを探す。
          // 1 つ見つかった時点で打ち切るので、まともな図面ではほぼ即座に返る。
          //
          // 外接矩形が 1 点に潰れている図形は数えない。実データ
          // (architectural_example-imperial.dwg) では、窓の中に入るのが
          // 「幅も高さも 0 の CadDimension」14 個だけで、画面には何も出ないのに
          // 「重なるものがある」と数えてしまい、この逃がしが働かなかった。
          _hasVisibleContent() {
            for (const ln in this._byLayerCache)
              if (this._byLayerCache[ln].length > 0) return true;
            for (const vpc of this._viewportClips) {
              const r = vpc.rect;
              if (!r) continue;
              for (const ln in vpc.layerCache) {
                for (const e of vpc.layerCache[ln]) {
                  const b = e.bounds();
                  if (!b) continue;
                  if (!(b.maxX > b.minX || b.maxY > b.minY)) continue; // 1 点に潰れている
                  if (b.maxX >= r.minX && b.minX <= r.maxX &&
                    b.maxY >= r.minY && b.minY <= r.maxY) return true;
                }
              }
            }
            return false;
          }
          // -------------------------------------------------------------------------------------------------
          /** レイヤーパネル用: 実際に図形を持つレイヤーの一覧と件数 */
          layerInfo() {
            if (!this.doc) return [];
            const map = new Map();
            const add = (cache) => {
              for (const ln in cache) {
                const l = this.doc.layer(ln);
                let e = map.get(ln);
                if (!e) {
                  e = { name: ln, count: 0, color: l.color, visible: l.visible !== false, plottable: l.plottable !== false };
                  map.set(ln, e);
                }
                e.count += cache[ln].length;
              }
            };
            add(this._byLayerCache || {});
            for (const vpc of (this._viewportClips || [])) add(vpc.layerCache);
            return Array.from(map.values()).sort((a, b) =>
              a.name.localeCompare(b.name, 'ja', { numeric: true }));
          }
          // -------------------------------------------------------------------------------------------------
          // 【追加 0.131】実際に描く対象として仕分けられた図形の数。
          // doc.entities() は部分図・ブロックを展開する前の数で、SXF では「2」の
          // ような実感と合わない値になるため、レイヤ別キャッシュ側を数える。
          // これが 0 なら、解析は成功していても画面には何も出ない。
          drawableCount() {
            let n = 0;
            for (const info of this.layerInfo()) n += info.count;
            return n;
          }
          // -------------------------------------------------------------------------------------------------
          // 【追加 0.132】シート(用紙レイアウト)の切り替え。
          // 1 つのファイルに複数のシートが入っていることがあり、0.131 までは
          // その中の 1 枚しか見ることができなかった。
          sheetCount() {
            return (this.doc && this.doc.paperLayouts()) ? this.doc.paperLayouts().length : 0;
          }
          sheetIndex() {
            return (typeof this._sheetIndex === 'number') ? this._sheetIndex : 0;
          }
          // 選択肢に出す文字。「番号 / 総数」は従来の表示と同じ形にしておき、
          // 名前が分かるとき(DXF は LAYOUT に名前が付いている)だけ後ろに添える。
          sheetLabel(i) {
            const base = (i + 1) + ' / ' + this.sheetCount();
            let nm = '';
            try {
              const L = this.doc.paperLayouts()[i];
              if (L && typeof L.name === 'function') nm = L.name() || '';
            } catch (e) {}
            return nm ? (base + '  ' + nm) : base;
          }
          setSheet(i) {
            if (!this.doc) return;
            if (!(i >= 0 && i < this.sheetCount()) || i === this.sheetIndex()) return;
            // シートごとに用紙の大きさも図形の広がりも違うので、切り替えたら
            // 全体が見える倍率へ合わせ直す (render() の末尾が fitToScreen する)。
            // TIFF のページ送りが拡大率を維持するのとは意図的に違えている。
            // あちらは同じ図面の別ページを見比べる用途だが、シートは別の図面なので。
            this.render(this.doc, i);
          }
          // -------------------------------------------------------------------------------------------------
          setLayerVisible(name, visible) {
            if (!this.doc) return;
            this.doc.ensureLayer(name).visible = !!visible;
            requestAnimationFrame(() => this.draw());
          }
          // -------------------------------------------------------------------------------------------------
          setAllLayersVisible(visible, exceptName) {
            if (!this.doc) return;
            for (const info of this.layerInfo()) {
              this.doc.ensureLayer(info.name).visible = (info.name === exceptName) ? true : !!visible;
            }
            requestAnimationFrame(() => this.draw());
          }
          // -------------------------------------------------------------------------------------------------
          // 【追加 v0.89】縦横フィット / 横フィット / 縦フィット / 任意倍率 を
          // ツールパレットから呼べるようにした。mode: 'both'|'width'|'height'
          fitToScreen(mode = 'both') {
            if (!this.doc) return;
            // 用紙レイアウトを合成描画している場合は用紙全体(frameBounds)を基準にフィットする
            const bounds = this._viewBounds || this.doc.effectiveBounds();
            // サムネイルの論理サイズは 実画素 ÷ (dpr × スーパーサンプル倍率)
            // 【変更 0.213】回しているときは、回す前の仮の画面に合わせる (_vsize)。
            // 「幅」「高さ」は実際の画面の向きで言うので、90・270 度では入れ替える。
            const { w, h } = this._vsize();
            if (this.rot % 180) mode = (mode === 'width') ? 'height' : (mode === 'height') ? 'width' : mode;
            const bw = Math.max(1e-6, bounds.width());
            const bh = Math.max(1e-6, bounds.height());
            const margin = this.isThumbnail ? 0.94 : 0.96;
            const sx = (w * margin) / bw;
            const sy = (h * margin) / bh;
            let sc;
            if (mode === 'width') sc = sx;
            else if (mode === 'height') sc = sy;
            else sc = Math.min(sx, sy);
            if (!isFinite(sc) || sc <= 0) sc = 1;
            this.view.scale = sc;
            // 縦横フィット時のスケールを線幅の基準として覚えておく
            this.fitScale = Math.min(sx, sy);
            const cx = (bounds.minX + bounds.maxX) / 2;
            const cy = (bounds.minY + bounds.maxY) / 2;
            this.view.tx = w / 2 - cx * this.view.scale;
            this.view.ty = h / 2 + cy * this.view.scale;
            this.draw();
          }
          // -------------------------------------------------------------------------------------------------
          // 画面中心を保ったまま倍率を変える(ツールパレットの ＋/− 用)
          zoomBy(factor) {
            if (!this.doc) return;
            const { w, h } = this._csize();
            this.zoomAt(w / 2, h / 2, factor);
          }
          // -------------------------------------------------------------------------------------------------
          // sx, sy は実際の画面の点。【変更 0.213】回しているときは仮の画面の点に直す
          zoomAt(sx, sy, factor) {
            [sx, sy] = this._toVirtual(sx, sy);
            const next = this.view.scale * factor;
            // 極端な倍率で NaN / 描画不能にならないよう制限する
            if (next < this.fitScale * 0.02 || next > this.fitScale * 4000) return;
            const [wx, wy] = this._screenToWorld(sx, sy);
            this.view.scale = next;
            this.view.tx = sx - wx * this.view.scale;
            this.view.ty = sy + wy * this.view.scale;
            requestAnimationFrame(() => this.draw());
          }
          // -------------------------------------------------------------------------------------------------
          // 1:1 (図面 1mm = 画面 1px 相当) に戻す
          zoomActualSize() {
            if (!this.doc) return;
            const { w, h } = this._vsize();
            const [wx, wy] = this._screenToWorld(w / 2, h / 2);
            this.view.scale = 1;
            this.view.tx = w / 2 - wx;
            this.view.ty = h / 2 + wy;
            requestAnimationFrame(() => this.draw());
          }
          // -------------------------------------------------------------------------------------------------
          setTheme(theme) {
            this.theme = theme;
            requestAnimationFrame(() => this.draw());
          }
          // -------------------------------------------------------------------------------------------------
          // 【新設 0.114】文字の最小描画サイズ
          //
          // 文字は本来「文字高 × 表示倍率」で描く。ただし小さくなりすぎると
          // 潰れて読めないので、下限を設けていた (4px)。
          // 主表示ではこの下限に当たることはほとんど無い (実データで 0 件) が、
          // サムネイルは倍率が小さいので、小さな文字だけが下限まで
          // 引き上げられ、図面に対して不釣り合いに大きくなる。
          // 実測 (heimenzu.dxf、A3 相当を 333px のサムネイルに描画):
          //   本来 2.4px の注記が 4px に底上げされ、45 文字のうち 18% が該当。
          //   見た目では注記が図面からはみ出し、重なって読めなくなっていた。
          //   主表示を同じ大きさに縮小した画像と並べると一目で分かる。
          // サムネイルは 166px 程度で表示するもので、そもそも読ませる場所では
          // ない。読みやすさより「主表示と同じ形」を優先し、下限をほぼ外す
          // (0 にすると fillText が不定になるので、極小値だけ残す)。
          //
          // 主表示側の下限は、呼び出し元ごとに元々違う値を使っていた
          // (通常の文字 4px / 文字高を持つ寸法値 1px / 文字高が無い寸法値 8px)。
          // ここを一律にすると主表示の見た目が変わってしまうので
          // (実際、一度 1px を 4px にしてしまい、SFC 2 件で主表示の画素が
          //  変わったのを回帰試験が検出した)、元の値を base として受け取り、
          // 変えるのはサムネイルのときだけにする。
          _minFontPx(base) {
            // 【変更 0.209】印刷では画面の最小の大きさ (画素) を使わない (紙では 0.8〜1.6 mm の下限になっていた)
            return (this.isThumbnail || this._printing) ? 0.05 : base;
          }
          // -------------------------------------------------------------------------------------------------
          _resizeCanvas() {
            if (this.isThumbnail) return;
            const dpr = window.devicePixelRatio || 1;
            const cssW = this.canvas.clientWidth || 1000;
            const cssH = this.canvas.clientHeight || 700;
            const pxW = Math.max(1, Math.round(cssW * dpr));
            const pxH = Math.max(1, Math.round(cssH * dpr));
            if (this.canvas.width !== pxW) this.canvas.width = pxW;
            if (this.canvas.height !== pxH) this.canvas.height = pxH;
          }
          // -------------------------------------------------------------------------------------------------
          draw() {
            if (!this.doc || !this.ctx) return;
            const dpr = window.devicePixelRatio || 1;
            // 【変更 0.105】サムネイルはスーパーサンプル倍率ぶんだけ変換行列を
            // 大きくする。論理座標系(=表示上の大きさ)は変わらないので、線の太さや
            // 文字サイズの見た目はそのままで、描画だけが高精細になる。
            const k = this.isThumbnail ? (dpr * this.superSample) : dpr;
            // 【変更 0.213】回しているときは、仮の画面 (w × h) に描いて実際の画面へ回して写す
            const c = this._csize();
            const { w, h } = this._vsize();
            this._lastVsize = { w, h };   // 【追加 0.216】_onResize の「前の大きさ」
            this.ctx.setTransform(...this._rotMatrix(k, c.w, c.h));
            // 【変更 0.115】サムネイルもテーマ(白/黒)に追随させる。
            // v0.89 以来サムネイルだけ白地固定だったため、黒や灰のテーマでは
            // 一覧のタイル(テーマ追随)の中に白い正方形が並ぶ状態だった。
            const bg = CadRenderer.themeBg(this.theme);
            this.ctx.fillStyle = bg;
            this.ctx.fillRect(0, 0, w, h);
            // 用紙サイズが判っている場合は用紙外形を薄く描いて図面範囲を示す
            // 【変更 0.135】用紙の実寸が分かるならその外形を描く。分からない
            // ときは 0.134 までと同じく表示範囲 (図形の外接矩形) を描く。
            const outline = this._sheetRect || this._viewBounds;
            if (!this.isThumbnail && outline) {
              const b = outline;
              const a = this.toScreen(b.minX, b.minY);
              const c = this.toScreen(b.maxX, b.maxY);
              this.ctx.save();
              this.ctx.setLineDash([]);
              this.ctx.lineWidth = 1;
              this.ctx.strokeStyle = (this.theme === 'white') ? 'rgba(0,0,0,0.22)' : 'rgba(255,255,255,0.22)';
              this.ctx.strokeRect(Math.min(a[0], c[0]), Math.min(a[1], c[1]),
                Math.abs(c[0] - a[0]), Math.abs(c[1] - a[1]));
              this.ctx.restore();
            }
            // 【性能改善 0.104】画面の外にある図形は描かない(ビューポートカリング)。
            // 以前は倍率に関係なく毎フレーム全図形を描いていたため、5万図形の図面では
            // 1 フレーム約 143ms (7fps 相当) となり、拡大してのパンが引っかかっていた。
            // 拡大時は大半が画面外なので、ここが最も効く。
            // 取りこぼし防止に画面の 2 倍(上下左右に画面半分ずつ)を残す。文字は
            // 基準点しか境界に含まれないことがあるが、画面半分を超える文字は
            // 実在しないので、この余白で足りる。
            // 図面全体が可視範囲に収まっているとき(全体表示など)は 1 個も
            // 間引けないので、図形ごとの判定自体をやめる(全体表示での 7% の
            // 上乗せを避ける)。
            const cr = this._computeCullRect(w, h);
            this._cullRect = (cr && this._docFitsIn(cr)) ? null : cr;
            // 毎フレームのループ計算をやめ、キャッシュを使う
            this.renderEntitiesByLayer(this._byLayerCache, this._compositionScale);
            // mathacad/renderer/svg/SvgRenderer.java がビューポートごとにclip-pathで
            // 切り抜いて描画する処理に相当。
            if (this._viewportClips && this._viewportClips.length) {
              for (const vpc of this._viewportClips) {
                const r = vpc.rect;
                const c1 = this.toScreen(r.minX, r.minY);
                const c2 = this.toScreen(r.maxX, r.maxY);
                const x = Math.min(c1[0], c2[0]);
                const y = Math.min(c1[1], c2[1]);
                const cw = Math.abs(c2[0] - c1[0]);
                const ch = Math.abs(c2[1] - c1[1]);
                this.ctx.save();
                this.ctx.beginPath();
                this.ctx.rect(x, y, cw, ch);
                this.ctx.clip();
                this.renderEntitiesByLayer(vpc.layerCache, vpc.compositionScale);
                this.ctx.restore();
              }
            }
          }
          // -------------------------------------------------------------------------------------------------
          // mathacad/renderer/svg/SvgRenderer.java の renderEntitiesByLayer() 相当。
          // Javaは呼び出し毎にフラットなリストをレイヤーでグルーピングするが、キャンバスは
          // パン・ズーム毎に再描画されるため、あらかじめレイヤー別にグルーピング済みの
          // キャッシュ(_byLayerCache / ビューポート毎のlayerCache)を受け取る形に適応させている。
          // compositionScale: このキャッシュのエンティティが用紙合成で縮小された倍率
          // (線種パターンの長さ計算をエンティティ本体のスケールに合わせるために必要)。
          // 【追加 0.104】カリング用の可視範囲(世界座標)。画面の上下左右に
          // 画面半分ぶんの余白を足した矩形を返す。
          _computeCullRect(w, h) {
            try {
              const a = this._screenToWorld(0, 0);
              const b = this._screenToWorld(w, h);
              const minX = Math.min(a[0], b[0]),
                maxX = Math.max(a[0], b[0]);
              const minY = Math.min(a[1], b[1]),
                maxY = Math.max(a[1], b[1]);
              if (!isFinite(minX) || !isFinite(maxX) || !isFinite(minY) || !isFinite(maxY)) return null;
              const px = (maxX - minX) * 0.5,
                py = (maxY - minY) * 0.5;
              return { minX: minX - px, minY: minY - py, maxX: maxX + px, maxY: maxY + py };
            } catch (e) {
              return null;
            }
          }
          // 図面全体が矩形 r に収まっているか。図面の外接矩形は 1 回だけ求める。
          _docFitsIn(r) {
            let b = this._docBB;
            if (b === undefined) {
              try {
                b = this.doc ? this.doc.effectiveBounds() : null;
              } catch (e) {
                b = null;
              }
              if (b && (!isFinite(b.minX) || !isFinite(b.minY) || !isFinite(b.maxX) || !isFinite(b.maxY))) b = null;
              this._docBB = b;
            }
            if (!b) return false;
            return b.minX >= r.minX && b.maxX <= r.maxX && b.minY >= r.minY && b.maxY <= r.maxY;
          }
          // 図形の外接矩形。毎フレーム計算し直すと(頂点数の多いポリライン等で)
          // かえって重くなるので、図形ごとに 1 回だけ求めて持たせる。
          static entityBounds(ent) {
            let b = ent.__bb;
            if (b === undefined) {
              try {
                b = ent.bounds ? ent.bounds() : null;
              } catch (e) {
                b = null;
              }
              if (b && (!isFinite(b.minX) || !isFinite(b.minY) || !isFinite(b.maxX) || !isFinite(b.maxY))) b = null;
              ent.__bb = b;
            }
            return b;
          }
          // -------------------------------------------------------------------------------------------------
          // レイヤ別に仕分け済みの図形を、描画順に流し込む。
          //
          // layerCache は _byLayerCache と同じ形の { レイヤ名: [図形…] }。
          // ここへ入る前に expandAndPush() が部分図・ブロックを展開済みなので、
          // 中身は基本的に実体の図形だけになる。例外は「参照先のブロックが
          // 見つからなかった CadInsert」で、これだけは展開できずそのまま残り、
          // renderEntity() 側が [未定義ブロック: 名前] と描いて存在を知らせる。
          //
          // compositionScale は用紙合成でジオメトリを縮めた倍率。線幅は
          // ジオメトリとは別勘定なので、renderEntity 側でこの値を打ち消す。
          //
          // 非表示レイヤ・非印刷レイヤはここで丸ごと飛ばす。レイヤパネルの
          // チェックを外した状態がそのまま描画に効くのはこの判定のため。
          renderEntitiesByLayer(layerCache, compositionScale = 1.0) {
            const cull = this._cullRect;
            // 【性能改善 0.120】この呼び出しの外(背景・枠線など)で ctx の状態が
            // 変わっていても、図形を描き始める最初の 1 個は必ず明示的に設定し直す
            // ようにする。
            this._lastLineWidth = undefined;
            this._lastColor = undefined;
            this._lastDashKey = undefined;
            for (const ln in layerCache) {
              const layer = this.doc.layer(ln);
              if (!layer.visible || !layer.plottable) continue;
              // レイヤーが変わるたびにダッシュ位相の連続性トラッキングをリセットする
              // (別レイヤーの図形同士がたまたま同じ座標・線種でも、無関係な連続と誤認しないため)
              this._dashLastPoint = null;
              this._dashLastLineType = null;
              this._dashPhaseOffset = 0;
              for (const ent of layerCache[ln]) {
                if (cull) {
                  const b = CadRenderer.entityBounds(ent);
                  if (b && (b.maxX < cull.minX || b.minX > cull.maxX ||
                      b.maxY < cull.minY || b.minY > cull.maxY)) {
                    // 描かなかった図形は破線位相の連鎖も切る。画面外の図形は
                    // 画面内の図形と端点を共有しないので、描いた場合と同じ結果になる。
                    this._dashLastPoint = null;
                    this._dashLastLineType = null;
                    continue;
                  }
                }
                this.renderEntity(ent, layer.color, compositionScale);
              }
            }
          }
          // -------------------------------------------------------------------------------------------------
          // mathacad/renderer/svg/SvgRenderer.java の renderDimensionFromPoints() 相当。
          // ブロックが見つからない寸法線について、寸法タイプ下位4bitで
          // 線形/半径・直径/その他 のどれとして描くかを振り分ける。
          renderDimensionFromPoints(dim) {
            const fp1 = dim.featurePoint1(),
              fp2 = dim.featurePoint2(),
              defPt = dim.definitionPoint();
            const baseType = dim.dimensionType() & 0x0F;
            const textMid = dim.textMidpoint();
            const textOffsetY = Math.abs(textMid.y - defPt.y);
            const textOffsetX = Math.abs(textMid.x - defPt.x);
            const textOffset = Math.max(textOffsetY, textOffsetX);
            const sw = textOffset > 0.001 ? Math.max(0.5, textOffset * 0.03 * this.view.scale) : Math.max(0.5, 0.5 * this.view.scale);
            if (baseType === 0 || baseType === 1) {
              // LINEAR(0) / ALIGNED(1)
              this.renderLinearDimFromPoints(dim, fp1, fp2, defPt, sw);
            } else if (baseType === 4 || baseType === 3) {
              // RADIUS(4) / DIAMETER(3)
              this.renderRadialDimFromPoints(fp1, fp2, sw);
            } else {
              this.renderSimpleDimFromPoints(fp1, fp2);
            }
          }
          // -------------------------------------------------------------------------------------------------
          // mathacad/renderer/svg/SvgRenderer.java の renderLinearDimFromPoints() 相当。
          renderLinearDimFromPoints(dim, fp1, fp2, defPt, sw) {
            const dimY = defPt.y;
            const dimRotation = dim.dimRotation();
            let dl1x, dl1y, dl2x, dl2y;
            if (!isNaN(dimRotation) && Math.abs(dimRotation) > 0.001) {
              const cos = Math.cos(dimRotation),
                sin = Math.sin(dimRotation);
              const dx1 = fp1.x - defPt.x,
                dy1 = fp1.y - defPt.y;
              const proj1 = dx1 * cos + dy1 * sin;
              dl1x = defPt.x + proj1 * cos;
              dl1y = defPt.y + proj1 * sin;
              const dx2 = fp2.x - defPt.x,
                dy2 = fp2.y - defPt.y;
              const proj2 = dx2 * cos + dy2 * sin;
              dl2x = defPt.x + proj2 * cos;
              dl2y = defPt.y + proj2 * sin;
            } else {
              // 水平・垂直寸法: defPt.yを寸法線の高さとして使う
              dl1x = fp1.x;
              dl1y = dimY;
              dl2x = fp2.x;
              dl2y = dimY;
            }
            this.drawDimLine(fp1.x, fp1.y, dl1x, dl1y); // 延長線1
            this.drawDimLine(fp2.x, fp2.y, dl2x, dl2y); // 延長線2
            this.drawDimLine(dl1x, dl1y, dl2x, dl2y); // 寸法線
            this.drawArrowhead(dl1x, dl1y, dl2x, dl2y, sw);
            this.drawArrowhead(dl2x, dl2y, dl1x, dl1y, sw);
          }
          // -------------------------------------------------------------------------------------------------
          renderRadialDimFromPoints(center, onCircle, sw) {
            this.drawDimLine(center.x, center.y, onCircle.x, onCircle.y);
            this.drawArrowhead(onCircle.x, onCircle.y, center.x, center.y, sw);
          }
          // -------------------------------------------------------------------------------------------------
          renderSimpleDimFromPoints(fp1, fp2) {
            this.drawDimLine(fp1.x, fp1.y, fp2.x, fp2.y);
          }
          // -------------------------------------------------------------------------------------------------
          drawDimLine(x1, y1, x2, y2) {
            const a = this.toScreen(x1, y1),
              b = this.toScreen(x2, y2);
            this.ctx.beginPath();
            this.ctx.moveTo(a[0], a[1]);
            this.ctx.lineTo(b[0], b[1]);
            this.ctx.stroke();
          }
          // -------------------------------------------------------------------------------------------------
          // mathacad/renderer/svg/SvgRenderer.java の drawArrowhead() 相当。
          // (tipX,tipY)に、(fromX,fromY)から離れる向きの開いた山形矢印を描く。
          drawArrowhead(tipX, tipY, fromX, fromY, sw) {
            let dx = tipX - fromX,
              dy = tipY - fromY;
            const len = Math.sqrt(dx * dx + dy * dy);
            if (len < 1e-10) return;
            dx /= len;
            dy /= len;
            const arrowLen = sw * 4;
            const halfAngle = 15 * Math.PI / 180;
            const cosA = Math.cos(halfAngle),
              sinA = Math.sin(halfAngle);
            const tip = this.toScreen(tipX, tipY);
            const tx = tip[0],
              ty = tip[1];
            // 世界座標系での向きを画面座標系へ変換(Y反転を考慮)
            const dirPt = this.toScreen(tipX + dx, tipY + dy);
            let sdx = dirPt[0] - tx,
              sdy = dirPt[1] - ty;
            const slen = Math.sqrt(sdx * sdx + sdy * sdy);
            if (slen < 1e-10) return;
            sdx /= slen;
            sdy /= slen;
            const lwx = -(cosA * sdx - sinA * sdy);
            const lwy = -(cosA * sdy + sinA * sdx);
            const rwx = -(cosA * sdx + sinA * sdy);
            const rwy = -(cosA * sdy - sinA * sdx);
            const ctx = this.ctx;
            ctx.beginPath();
            ctx.moveTo(tx + lwx * arrowLen, ty + lwy * arrowLen);
            ctx.lineTo(tx, ty);
            ctx.lineTo(tx + rwx * arrowLen, ty + rwy * arrowLen);
            ctx.stroke();
          }
          // -------------------------------------------------------------------------------------------------
          // 【性能改善 0.129】第3引数 out を渡すと、新しい配列を確保せず
          // out[0]/out[1] に書き込んでそのまま返す。ポリライン・スプライン・
          // ハッチ境界など「頂点ごとに呼ばれるループ」ではパン・ズームのたびに
          // 頂点数ぶんの配列が捨てられていたため、そうしたループ側で
          // 使い回しの配列を渡すようにした。out を渡さない既存の呼び出し側は
          // 今までどおり新しい配列を受け取るので、挙動は変わらない。
          toScreen(x, y, out) {
            const sx = x * this.view.scale + this.view.tx;
            const sy = -y * this.view.scale + this.view.ty;
            if (out) { out[0] = sx; out[1] = sy; return out; }
            return [sx, sy];
          }
          // -------------------------------------------------------------------------------------------------
          // mathacad/renderer/svg/SvgRenderer.java の resolveColor(entityColor, layerColor) 相当。
          // JS版は色を生のhex文字列で保持しCadColor.isByLayer()に相当する情報を持たないため、
          // 「白(=byLayerのデフォルト解決結果)ならレイヤー色を使う」というヒューリスティックで代替する。
          // 白は白背景キャンバス上で不可視になるため黒に強制し、明るい色は輝度0.55を超えたら
          // 0.45/輝度 の係数で暗く補正して視認性を確保する。
          static themeBg(theme) {
            return theme === 'white' ? '#ffffff' : '#111111';
          }
          // -------------------------------------------------------------------------------------------------
          // 【追加 0.135】用紙そのものの外形 (用紙空間の座標)。分からなければ null。
          //
          // 0.134 まで、用紙レイアウトの表示範囲はレイアウト内の図形の外接矩形
          // (frameBounds) で、draw() はその矩形を薄い線で描いていた。つまり
          // 「用紙の外形」として描いていたものは実際には図形の外接矩形だった。
          // 用紙の実寸が分かるようになったので、本物の用紙外形を描く。
          // 図面と用紙の関係 (余白の取り方) が画面で分かるようになる。
          //
          // ただし実データには次の 2 つがあるので、そのまま信じてはいけない。
          //   ・用紙空間の図形が原点から大きくずれている図面
          //     (home_floor_plan.dwg は用紙 841×594 に対し図形が x≈40,000)。
          //     用紙の大きさは信用し、置き場所だけ図形の中心に合わせ直す。
          //   ・用紙の寸法と図形の広がりが桁違いの図面 (3D Gas station.dwg は
          //     A3 の宣言に対し図形が 522,840×210,177)。単位の取り違えか
          //     壊れた値なので、用紙外形は使わない。
          static sheetRect(layout) {
            const fb = layout.frameBounds();
            let mb = null;
            try { mb = layout.mediaBounds(); } catch (e) { mb = null; }
            if (!mb) return null;
            if (!fb) return mb;
            const mw = mb.width(),
              mh = mb.height(),
              fw = fb.width(),
              fh = fb.height();
            if (!(mw > 0 && mh > 0)) return null;
            if (!(fw > 0 && fh > 0)) return mb; // 図形側が点に潰れている
            const RATIO = 8; // これ以上ずれていたら用紙寸法を信用しない
            if (fw > mw * RATIO || fh > mh * RATIO ||
              mw > fw * RATIO || mh > fh * RATIO) return null;
            const eps = 0.01 * Math.max(mw, mh);
            if (fb.minX >= mb.minX - eps && fb.minY >= mb.minY - eps &&
              fb.maxX <= mb.maxX + eps && fb.maxY <= mb.maxY + eps) return mb;
            const cx = (fb.minX + fb.maxX) / 2,
              cy = (fb.minY + fb.maxY) / 2;
            return new Bounds2D(cx - mw / 2, cy - mh / 2, cx + mw / 2, cy + mh / 2);
          }
          // -------------------------------------------------------------------------------------------------
          // 【追加 0.135】用紙レイアウトを開いたときに最初に見せる範囲。
          // 用紙外形が分かればそれを使うが、用紙からはみ出している図形がある図面
          // (実データ: Little Square は A4 の宣言に対し図形が 703×170) では
          // はみ出しぶんも入れる。開いた瞬間に図形が画面外にあるのは避ける。
          static sheetViewBounds(layout, sheet) {
            const fb = layout.frameBounds();
            if (!sheet) return fb;
            return fb ? sheet.expand(fb) : sheet;
          }
          // -------------------------------------------------------------------------------------------------
          // 【v0.90】mathacad/renderer/svg/SvgRenderer.java の
          //   resolveColor(entityColor, layerColor) と同じロジックになった。
          //   CadColor が ACI 番号を保持するようになったため、
          //   「色が白なら ByLayer」というヒューリスティックは不要。
          // entityColor / layerColor はいずれも CadColor。
          static resolveColor(entityColor, layerColor, theme) {
            const ec = CadColor.of(entityColor);
            const color = (ec.isByLayer() && layerColor) ? CadColor.of(layerColor) : ec;
            return CadRenderer.resolveDisplayColor(color.toHex(), theme);
          }
          // -------------------------------------------------------------------------------------------------
          // 背景テーマに応じて視認性を確保する。
          //   白背景 : 純白 → 黒。輝度 0.55 を超える明るい色は暗く補正
          //   黒背景 : 純黒 → 白。輝度 0.30 未満の暗い色は明るく補正
          // どちらも色相は保ったまま輝度だけを動かすので、図面の色分けは残る。
          // 純白/純黒だけを反転させるのは、CAD が「背景の反対色」として
          // 白または黒を既定色に使うため。それ以外の色は作図者の意図なので
          // 見える範囲で元の色に近づける。
          // (0.116 で灰テーマを廃止。以前あった「灰背景」の分岐は削除済み。)
          static resolveDisplayColor(hex, theme) {
            theme = theme || 'black';
            const fallback = (theme === 'white') ? '#000000' : '#ffffff';
            if (!hex || typeof hex !== 'string') return fallback;
            let h = hex.trim();
            if (h.length === 4 && h[0] === '#') {
              h = '#' + h[1] + h[1] + h[2] + h[2] + h[3] + h[3];
            }
            const m = /^#([0-9a-fA-F]{6})$/.exec(h);
            if (!m) return hex;
            let r = parseInt(m[1].slice(0, 2), 16);
            let g = parseInt(m[1].slice(2, 4), 16);
            let b = parseInt(m[1].slice(4, 6), 16);
            const lum = (v) => (0.299 * v[0] + 0.587 * v[1] + 0.114 * v[2]) / 255;
            const toHex = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
            const out = (r, g, b) => `#${toHex(r)}${toHex(g)}${toHex(b)}`;
            if (theme === 'white') {
              if (r === 255 && g === 255 && b === 255) return '#000000';
              const br = lum([r, g, b]);
              if (br > 0.55) {
                const f = 0.45 / br;
                return out(r * f, g * f, b * f);
              }
              return out(r, g, b);
            }
            if (theme === 'black') {
              if (r === 0 && g === 0 && b === 0) return '#ffffff';
              const br = lum([r, g, b]);
              if (br < 0.30) {
                // 暗すぎる色を持ち上げる(色相は保つ)
                const f = 0.42 / Math.max(0.04, br);
                return out(r * f, g * f, b * f);
              }
              return out(r, g, b);
            }
            // 【変更 0.116】灰テーマを廃止したので、ここに来るのは
            // 想定外のテーマ名だけ。色はそのまま返す。
            return out(r, g, b);
          }
          // -------------------------------------------------------------------------------------------------
          // mathacad/renderer/svg/SvgRenderer.java の resolveStrokeWidth() 相当。
          // エンティティ自身の線幅がBY_LAYER/DEFAULTの場合はレイヤーの線幅にフォールバックする
          // (以前はこのフォールバックが無く、該当する全エンティティが一律デフォルト線幅になっていた)。
          resolveStrokeWidth(ent) {
            let lwMm = ent.properties().lineWeightMm;
            if (lwMm === EntityProperties.LW_BY_LAYER || lwMm === EntityProperties.LW_DEFAULT) {
              const layer = this.doc.layer(ent.properties().layerName);
              lwMm = layer.lineWeightMm;
            }
            if (!(lwMm > 0)) lwMm = 0.25; // デフォルトの細線
            return lwMm;
          }
          // -------------------------------------------------------------------------------------------------
          // 【追加 0.106】線幅の扱いを図面ごとに1回だけ決める。
          //
          // 線幅[mm]は「紙の上での太さ」であり、図面の座標単位とは別物である。
          // これまでは lw[mm] × fitScale[px/図面単位] で画面上の太さを出していた。
          // 図面単位が mm の SXF ではたまたま正しいが、他の単位の図面では桁が狂う。
          //   empty2013.dxf は $INSUNITS=1 (インチ) で 34.5×23 インチの図枠。
          //   fitScale ≒ 40px/インチ なので 0.25mm × 40 = 10px となり、
          //   上限 8px に張り付いて図枠が極端に太く塗り潰されていた。
          // そこで
          //   ・$INSUNITS が単位を宣言していれば、mm ↔ 図面単位 を換算する
          //   ・$LWDISPLAY が 0(=線幅を表示しない)の DXF では線幅を適用しない
          // ようにした。AutoCAD 自身の既定動作と同じで、推測ではなくファイルの
          // 記載に従う。SXF・JWW・DWG には $ACADVER が無いので従来どおり。
          static INSUNITS_MM = {
            1: 25.4, 2: 304.8, 3: 1609344, 4: 1, 5: 10, 6: 1000, 7: 1e6,
            8: 2.54e-5, 9: 0.0254, 10: 914.4, 14: 100, 15: 10000, 16: 100000
          };
          // -------------------------------------------------------------------------------------------------
          // 線幅(LineWeight)をどう扱うかを、図面のヘッダ変数から一度だけ決める。
          //
          // 戻り値 { show, mmPerUnit }
          //   show      … 線幅を反映するか。false なら全部 1px で描く。
          //   mmPerUnit … 図面 1 単位が何 mm か。線幅は mm 指定なので、
          //               図面の単位系に合わせないと太さが桁で狂う。
          //
          // なぜ必要か: 線幅は mm で指定されるのに、図形の座標は図面固有の単位
          // (mm / inch / m …) である。0.106 まで単位を見ずに mm 扱いしていたため、
          // inch 系の DXF (empty2013.dxf は $INSUNITS=1) で 0.25mm の線が
          // 40px/inch 換算で 10px になり、極太の線として描かれていた。
          //
          // 結果は this._lwPol に覚えておく (図面 1 枚につき 1 回でよい)。
          _lwPolicy() {
            if (this._lwPol !== undefined) return this._lwPol;
            let show = true,
              mmPerUnit = 1;
            try {
              const h = this.doc ? this.doc.header() : null;
              const get = (k) => {
                if (!h) return undefined;
                if (typeof h.variable === 'function') return h.variable(k);
                if (h.variables) return h.variables[k];
                return h[k];
              };
              // $ACADVER を持つのは DXF だけ。DXF のときだけ $LWDISPLAY に従う。
              if (get('$ACADVER')) {
                show = (String(get('$LWDISPLAY') || '0').trim() === '1');
              }
              const iu = parseInt(String(get('$INSUNITS') || '0').trim(), 10);
              const mm = CadRenderer.INSUNITS_MM[iu];
              if (mm > 0) mmPerUnit = mm;
            } catch (e) {}
            this._lwPol = { show: show, mmPerUnit: mmPerUnit };
            return this._lwPol;
          }
          // -------------------------------------------------------------------------------------------------
          // mathacad/renderer/svg/SvgRenderer.java の resolveDashArray() 相当。
          // エンティティ自身の線種名が空またはByLayerの場合はレイヤーの線種名にフォールバックする
          // (以前はこのフォールバックが無く、ByLayerの線種を持つエンティティ―実務上非常に多い―が
          // 常に実線として描画されていた)。
          resolveDashArray(ent) {
            let ltName = ent.properties().lineTypeName || "";
            if (ltName === "" || ltName.toLowerCase() === "bylayer") {
              const layer = this.doc.layer(ent.properties().layerName);
              ltName = layer.lineTypeName || "";
            }
            const lower = ltName.toLowerCase();
            if (ltName === "" || lower === "continuous" || lower === "byblock") {
              return null;
            }
            const lts = this.doc.lineTypes();
            // 【修正 0.185】自分の項目だけを引く ("constructor" などの線種名で関数が返っていた)
            const pattern = Object.prototype.hasOwnProperty.call(lts, ltName) ? lts[ltName] : null;
            if (!pattern || !(pattern.length > 0) || typeof pattern.map !== 'function') return null;
            return pattern;
          }
          // -------------------------------------------------------------------------------------------------
          // モデル空間のエンティティ群を、回転0・等倍スケールの仮想INSERT/BLOCKとして
          // DocumentPostProcessor.transformInsertEntities() に渡すことで用紙座標へ変換する。
          // (INSERTの入れ子解決など既存の変換ロジックをそのまま再利用できるため)
          // xf は CoordinateTransform のインスタンス。Y反転はキャンバスのtoScreen()側で
          // 別途行うため、ここではoffsetX/offsetY/scaleフィールドを直接使い(x()/y()は使わない)、
          // 反転なしの用紙座標への単純平行移動+スケールとして適用する。
          static composeModelEntities(entities, xf, blocksMap) {
            const dummyBlock = new CadBlock("__compose__", new Point2D(0, 0), entities);
            const tx = xf.offsetX * xf.scale,
              ty = xf.offsetY * xf.scale;
            const dummyInsert = new CadInsert("__compose__", new Point2D(tx, ty), xf.scale, xf.scale, 0, EntityProperties.of("0", "0", "#000000", "CONTINUOUS", 0.25));
            return DocumentPostProcessor.transformInsertEntities(dummyInsert, dummyBlock, blocksMap, 0);
          }
          // -------------------------------------------------------------------------------------------------
          // 【追加 0.103】CADの等幅組版判定。全角(CJK・かな・全角英数・全角記号)は
          // 文字高と同じ幅、それ以外(半角英数記号・半角カナ)は文字高の半分を占める。
          static isFullWidthChar(ch) {
            const c = ch.codePointAt(0);
            if (c < 0x1100) return false;
            return (c >= 0x1100 && c <= 0x115F) ||
              (c >= 0x2E80 && c <= 0x303E) ||
              (c >= 0x3041 && c <= 0x33FF) ||
              (c >= 0x3400 && c <= 0x4DBF) ||
              (c >= 0x4E00 && c <= 0x9FFF) ||
              (c >= 0xA000 && c <= 0xA4CF) ||
              (c >= 0xAC00 && c <= 0xD7A3) ||
              (c >= 0xF900 && c <= 0xFAFF) ||
              (c >= 0xFE10 && c <= 0xFE19) ||
              (c >= 0xFE30 && c <= 0xFE6F) ||
              (c >= 0xFF00 && c <= 0xFF60) ||
              (c >= 0xFFE0 && c <= 0xFFE6) ||
              (c >= 0x20000 && c <= 0x3FFFD);
          }
          // -------------------------------------------------------------------------------------------------
          // 図形 1 個を canvas に描く。ここが描画の最下層。
          //
          // ent        … 展開済みの図形 (CadLine / CadText / CadArc …)
          // layerColor … その図形が属するレイヤの色。図形の色が ByLayer の
          //              ときの実際の色になる。
          // compositionScale … 用紙合成でジオメトリに掛けた倍率。
          //
          // 座標変換は toScreen() が持つので、ここでは「色・線幅・線種」を
          // 決めてから種類ごとの描画に振り分ける、という役割分担にしている。
          renderEntity(ent, layerColor, compositionScale = 1.0) {
            const ctx = this.ctx;
            // サムネイルかどうかに関わらず常に適用する（以前はサムネイルのみだった）
            // 【変更 0.115】色の解決もテーマに従う。背景を黒にしたのに
            // 「白地向けの色」で描くと、白い線が黒地に沈んで見えなくなる。
            const color = CadRenderer.resolveColor(ent.properties().color, layerColor, this.theme);
            // 線幅（LineWeight）の解決とスケール適用。
            // 【重大バグ修正】線幅はエンティティのジオメトリとは別の名前参照値であり、
            // 用紙合成によるジオメトリの縮小(compositionScale)を受けないため、
            // view.scaleだけでなくcompositionScaleも掛けて実際の見た目の太さに合わせる。
            const lw = this.resolveStrokeWidth(ent);
            const effectiveScale = this.view.scale * compositionScale;
            // 【重要な挙動変更 v0.89】0.88 は線幅に view.scale を掛けていたため、
            // 拡大するほど線が太くなり、少し拡大しただけで図面が黒く潰れていた
            // (AutoCAD 等の CAD ビューワは既定でズームしても画面上の線の太さを
            //  変えない)。基準をフィット時のスケール(fitScale)に固定し、
            // 線幅の相対関係(0.13/0.18/0.25/0.35mm…)だけを保つ。
            // scaleLineWeight=true にすると従来どおり実寸追随になる。
            const pol = this._lwPolicy();
            // 【修正 0.106】mm → 図面単位 の換算を入れ、線幅を表示しない図面では
            // 一律の細線にする。上限もキャンバスの大きさに対する割合で決める
            // (従来は固定 8px で、A1 相当の図面でも 8px は 5mm 以上に相当した)。
            const lwScale = (this.scaleLineWeight ? effectiveScale : (this.fitScale * compositionScale)) / pol.mmPerUnit;
            // 【変更 0.209】印刷では上限を設けない (紙の上の mm のまま。1.4 mm の線が 0.84〜1.2 mm に細っていた)
            const cap = this._printing ? Infinity : Math.max(2, Math.min(6, (this.canvas.width || 900) * 0.004));
            const newLineWidth = this.isThumbnail ? 1.0 :
              (pol.show ? Math.min(cap, Math.max(0.6, lw * lwScale)) : 1.0);
            if (this._lastLineWidth !== newLineWidth) {
              ctx.lineWidth = newLineWidth;
              this._lastLineWidth = newLineWidth;
            }
            // 線種（LineType）の解決と適用
            const dashPattern = this.resolveDashArray(ent);
            let finalDashPattern = null;
            if (dashPattern) {
              // 【重大バグ修正】以前は各セグメントを個別にmax(0.5,...)でクランプしており、
              // かつcompositionScaleを考慮していなかった。DOT([0.5,-4]のような8倍比の
              // パターン)を大きな図面全体を用紙合成して縮小表示する際、線種パターンの値は
              // (エンティティ本体のジオメトリと違って)未縮小のまま読まれるため、
              // view.scaleのみを掛けると本来より大幅に大きい点・間隔になり、結果的に
              // 「点がまばらに散る」はずの線種が「密な点描」のように見えていた。
              // compositionScaleも掛けてエンティティ本体と同じ縮尺に揃えた上で、
              // パターン全体の比率を保ったまま最低限見える大きさへ一括拡大する。
              const scaled = dashPattern.map(d => Math.abs(d) * effectiveScale);
              const maxSeg = Math.max(...scaled);
              const MIN_VISIBLE = 1.0;
              finalDashPattern = (maxSeg > 0 && maxSeg < MIN_VISIBLE) ?
                scaled.map(d => d * (MIN_VISIBLE / maxSeg)) :
                scaled.map(d => Math.max(0.3, d));
            }
            {
              const dashKey = finalDashPattern ? finalDashPattern.join(',') : '';
              if (this._lastDashKey !== dashKey) {
                ctx.setLineDash(finalDashPattern || []);
                this._lastDashKey = dashKey;
              }
            }
            // 【機能追加】複数の短い線分・円弧が連続して1本の手描きストロークを
            // 形成している場合、mathacad(SvgRenderer.java)も含め、これまでは
            // セグメントごとに独立してダッシュパターンの位相を0からリセットしていた。
            // これだと本来なめらかに見えるべき手描き曲線が、セグメントの継ぎ目ごとに
            // 途切れた密な破線に見えてしまう(実データで確認済み)。直前に描画した
            // 図形の終点と今回の図形の始点がほぼ一致し、かつ同じ線種であれば、
            // 位相(lineDashOffset)を引き継ぐことで継ぎ目のない連続した見た目にする。
            let dashSegStart = null,
              dashSegEnd = null,
              dashSegLenPx = 0;
            const ltName = ent.properties().lineTypeName;
            if (finalDashPattern && (ent instanceof CadLine || ent instanceof CadArc)) {
              if (ent instanceof CadLine) {
                dashSegStart = ent.start();
                dashSegEnd = ent.end();
                dashSegLenPx = dashSegStart.distanceTo(dashSegEnd) * this.view.scale;
              } else {
                const c = ent.center(),
                  r = ent.radius();
                const saRad = ent.startAngle() * Math.PI / 180,
                  eaRad = ent.endAngle() * Math.PI / 180;
                dashSegStart = new Point2D(c.x + r * Math.cos(saRad), c.y + r * Math.sin(saRad));
                dashSegEnd = new Point2D(c.x + r * Math.cos(eaRad), c.y + r * Math.sin(eaRad));
                let sweep = ent.isCw ? (saRad - eaRad) : (eaRad - saRad);
                while (sweep < 0) sweep += Math.PI * 2;
                while (sweep > Math.PI * 2) sweep -= Math.PI * 2;
                dashSegLenPx = Math.abs(r) * sweep * this.view.scale;
              }
              const EPS_PX = 1.5; // 画面上でこの距離未満なら「同じ点」とみなす
              const connects = this._dashLastPoint && this._dashLastLineType === ltName &&
                Math.hypot(dashSegStart.x - this._dashLastPoint.x, dashSegStart.y - this._dashLastPoint.y) * this.view.scale < EPS_PX;
              const totalLen = finalDashPattern.reduce((a, b) => a + b, 0);
              ctx.lineDashOffset = (connects && totalLen > 0) ? (this._dashPhaseOffset % totalLen) : 0;
            } else {
              ctx.lineDashOffset = 0;
              // ダッシュ対象外の図形が挟まった場合は連続性を打ち切る
              this._dashLastPoint = null;
              this._dashLastLineType = null;
            }
            const colorStr = color || '#000000';
            if (this._lastColor !== colorStr) {
              ctx.strokeStyle = colorStr;
              ctx.fillStyle = colorStr;
              this._lastColor = colorStr;
            }
            if (ent instanceof CadLine) {
              const a = this.toScreen(ent.start().x, ent.start().y);
              const b = this.toScreen(ent.end().x, ent.end().y);
              ctx.beginPath();
              ctx.moveTo(a[0], a[1]);
              ctx.lineTo(b[0], b[1]);
              ctx.stroke();
              if (dashSegEnd) {
                this._dashPhaseOffset = ctx.lineDashOffset + dashSegLenPx;
                this._dashLastPoint = dashSegEnd;
                this._dashLastLineType = ltName;
              }
            } else if (ent instanceof CadCircle) {
              const c = this.toScreen(ent.center().x, ent.center().y);
              const r = Math.abs(ent.radius() * this.view.scale);
              ctx.beginPath();
              ctx.arc(c[0], c[1], r, 0, Math.PI * 2);
              ctx.stroke();
              // 円は始点=終点で閉じており、連続するストロークの一部にはなり得ないため打ち切る
              this._dashLastPoint = null;
              this._dashLastLineType = null;
            } else if (ent instanceof CadArc) {
              // 【修正箇所3】Y軸反転アルゴリズムの堅牢化 (局所的な AffineTransform の活用)
              const c = this.toScreen(ent.center().x, ent.center().y);
              const r = Math.abs(ent.radius() * this.view.scale);
              ctx.save();
              ctx.translate(c[0], c[1]);
              ctx.scale(1, -1); // 数学座標系（Y軸上向き）に戻す
              ctx.beginPath();
              // 座標系がCADと同一になるため、CADの isCw フラグを Canvas の anticlockwise 引数としてそのまま使用可能
              ctx.arc(0, 0, r, ent.startAngle() * Math.PI / 180, ent.endAngle() * Math.PI / 180, ent.isCw);
              ctx.stroke();
              ctx.restore();
              if (dashSegEnd) {
                this._dashPhaseOffset = ctx.lineDashOffset + dashSegLenPx;
                this._dashLastPoint = dashSegEnd;
                this._dashLastLineType = ltName;
              }
              //              const c = this.toScreen(ent.center().x, ent.center().y);
              //              const r = Math.abs(ent.radius() * this.view.scale);
              //              let sa = -ent.startAngle() * Math.PI / 180;
              //              let ea = -ent.endAngle() * Math.PI / 180;
              //              let canvasCcw = !ent.isCw;
              //              if (canvasCcw && sa > ea) ea += Math.PI * 2;
              //              if (!canvasCcw && sa < ea) sa += Math.PI * 2;
              //              ctx.beginPath();
              //              ctx.arc(c[0], c[1], r, sa, ea, canvasCcw);
              //              ctx.stroke();
            } else if (ent instanceof CadPolyline) {
              // 【修正箇所2】ポリラインの Bulge (ふくらみ成分) の描画対応
              const verts = ent.vertices();
              if (!verts.length) return;
              ctx.beginPath();
              const p0 = this.toScreen(verts[0].point.x, verts[0].point.y, this._scratchPt1);
              ctx.moveTo(p0[0], p0[1]);
              for (let i = 0; i < verts.length; i++) {
                const v1 = verts[i];
                const nextIdx = (i + 1 < verts.length) ? i + 1 : (ent.closed() ? 0 : -1);
                if (nextIdx === -1) break;
                const v2 = verts[nextIdx];
                if (v1.hasBulge()) {
                  const b = v1.bulge;
                  const dx = v2.point.x - v1.point.x;
                  const dy = v2.point.y - v1.point.y;
                  const dist = Math.sqrt(dx * dx + dy * dy);
                  if (dist > 1e-10) {
                    const rModel = Math.abs(dist * (1 + b * b) / (4 * b));
                    const h = dist * (1 - b * b) / (4 * b);
                    const chordAngle = Math.atan2(dy, dx);
                    // 円弧の中心を計算
                    const cx = (v1.point.x + v2.point.x) / 2 - h * Math.sin(chordAngle);
                    const cy = (v1.point.y + v2.point.y) / 2 + h * Math.cos(chordAngle);
                    const sa = Math.atan2(v1.point.y - cy, v1.point.x - cx);
                    const ea = Math.atan2(v2.point.y - cy, v2.point.x - cx);
                    const isCw = b < 0; // Bulgeが負の場合は時計回り
                    const sc = this.toScreen(cx, cy, this._scratchPt1);
                    ctx.save();
                    ctx.translate(sc[0], sc[1]);
                    ctx.scale(1, -1);
                    // ctx.arc は現在のパス（直前の点）から円弧の開始点まで自動的に直線を引くため、そのまま繋がる
                    ctx.arc(0, 0, rModel * this.view.scale, sa, ea, isCw);
                    ctx.restore();
                    continue;
                  }
                }
                // バルジがない（直線）、または距離が近すぎる場合
                const p = this.toScreen(v2.point.x, v2.point.y, this._scratchPt1);
                ctx.lineTo(p[0], p[1]);
              }
              if (ent.closed()) ctx.closePath();
              ctx.stroke();
            } else if (ent instanceof CadSolid) {
              // DXF/SXFのSOLID頂点順序は p1,p2,p4,p3 (連番ではない)。mathacad/model/entity/CadSolid.java
              // および SvgRenderer.renderSolid() のコメント・実装を参照。
              const p1 = this.toScreen(ent.p1.x, ent.p1.y);
              const p2 = this.toScreen(ent.p2.x, ent.p2.y);
              const p4 = this.toScreen(ent.p4.x, ent.p4.y);
              const p3 = this.toScreen(ent.p3.x, ent.p3.y);
              ctx.beginPath();
              ctx.moveTo(p1[0], p1[1]);
              ctx.lineTo(p2[0], p2[1]);
              ctx.lineTo(p4[0], p4[1]);
              ctx.lineTo(p3[0], p3[1]);
              ctx.closePath();
              ctx.fill();
            } else if (ent instanceof CadPoint) {
              const p = this.toScreen(ent.pos.x, ent.pos.y);
              ctx.beginPath();
              ctx.arc(p[0], p[1], 0.75, 0, Math.PI * 2); // PDFRendererに合わせて点を小さく
              ctx.fill();
            } else if (ent instanceof CadText) {
              // 【追加 0.209】DXF・DWG の「両端揃え」(72=3) と「フィット」(72=5) は、点 10 から点 11 までに
              // 文字を収める。0.208 までは点 11 (終わりの点) から左揃えで描いていたので、文字が範囲の外へ出ていた。
              //   両端揃え: 幅に合わせて文字の大きさごと変える。フィット: 高さはそのまま、幅だけ合わせる。
              if ((ent.ha === 3 || ent.ha === 5) && ent.alignPt && ent.pos && !ent.isVert) {
                const t1 = (ent.plainText().split('\n')[0]) || '';
                const a = this.toScreen(ent.pos.x, ent.pos.y), b = this.toScreen(ent.alignPt.x, ent.alignPt.y);
                const dist = Math.hypot(b[0] - a[0], b[1] - a[1]);
                if (t1 && dist > 0.01) {
                  const fs = Math.max(this._minFontPx(4), Math.abs(ent.height() * this.view.scale));
                  ctx.font = `${fs}px 'MS Gothic', sans-serif`;
                  const mw = ctx.measureText(t1).width;
                  ctx.save();
                  ctx.textAlign = 'left';
                  ctx.textBaseline = 'alphabetic';
                  ctx.setLineDash([]);
                  ctx.translate(a[0], a[1]);
                  ctx.rotate(Math.atan2(b[1] - a[1], b[0] - a[0]));
                  if (mw > 0.01) { const k = dist / mw; ctx.scale(k, ent.ha === 3 ? k : 1); }
                  ctx.fillText(t1, 0, 0);
                  ctx.restore();
                  return;
                }
              }
              const pos = ent.effectivePosition();
              const [sx, sy] = this.toScreen(pos.x, pos.y);
              const fontSize = Math.max(this._minFontPx(4), Math.abs(ent.height() * this.view.scale));
              ctx.font = `${fontSize}px 'MS Gothic', sans-serif`;
              // SvgRendererに準拠したテキストのアライメント処理
              const ha = ent.ha || 0;
              const va = (ha === 4) ? 2 : (ent.va || 0);
              ctx.save();
              // 【修正 v0.89】textAlign を save() の前で変更していたため restore() で
              // 戻らず、後続の図形(寸法値等)の配置に影響していた。
              ctx.textAlign = (ha === 1 || ha === 4) ? "center" : (ha === 2 ? (ent.isVert ? "center" : "right") : "left");
              ctx.setLineDash([]);
              ctx.translate(sx, sy);
              if (Math.abs(ent.rot) > 0.01) ctx.rotate(-ent.rot * Math.PI / 180);
              if (Math.abs(ent.wf - 1.0) > 0.01) ctx.scale(ent.wf, 1);
              // 【重大バグ修正】以前はplainText()(改行\nを含みうる)を1回のfillText()
              // 呼び出しでそのまま渡していたが、Canvas APIは\nを改行として解釈しない
              // ため、複数行が全て同じ位置に重なって描画されていた(実データ:
              // truetype.dwgのフォント名一覧で、複数のフォント名が完全に重なって
              // 見える原因だった)。CadMtextと同様に\nで分割し、縦方向にスタックする。
              const lines = ent.plainText().split('\n');
              // 【修正 0.103】SXFが文字列長を持つ文字要素は、CADの等幅組版
              // (全角=文字高、半角=文字高/2)に従って1文字ずつ位置を決めて描画する。
              // 以前は文字列全体を1回のfillText()に渡していたため、閲覧環境に
              // MS ゴシックが無く代替フォントに置き換わると字送りが変わり、
              // 表題欄のセルから文字がはみ出していた。文字列全体を横に引き伸ばす
              // 方式も試したが、全角空白を多く含む文字列(「　…　○○○○その2 工事」)で
              // 可視部分だけが2.5倍に伸びてしまうため、等幅組版に改めた。
              // 【追加 0.103】縦書き(文字書出し方向=2)の1文字ずつ縦に積む組版。
              // 以前は isVert を保持していても描画側が横書きのまま扱っており、
              // 地形図の地名注記(「主要地方道住吉」「ゲートボール場」等)が
              // 横一列に並んでいた。
              if (ent.isVert && lines.length <= 1 && (lines[0] || '').length) {
                const s = Array.from(lines[0]);
                const sp = (isFinite(ent.fitSp) ? ent.fitSp : 0) * this.view.scale;
                let cell = fontSize;
                if (isFinite(ent.fitW) && ent.fitW > 0 && s.length > 0) {
                  const c = (Math.abs(ent.fitW * this.view.scale) - sp * (s.length - 1)) / s.length;
                  if (c > fontSize * 0.5 && c < fontSize * 2) cell = c;
                }
                const totalPx = cell * s.length + sp * Math.max(0, s.length - 1);
                // 縦書きの配置基点: 上(va=3)を起点に下方向へ流す。
                let cy = (va === 3) ? 0 : (va === 2 ? -totalPx / 2 : -totalPx);
                const cxOff = (ha === 0) ? fontSize / 2 : (ha === 2 ? -fontSize / 2 : 0);
                ctx.textAlign = "center";
                ctx.textBaseline = "middle";
                for (const ch of s) {
                  if (ch !== ' ' && ch !== '　') ctx.fillText(ch, cxOff, cy + cell / 2);
                  cy += cell + sp;
                }
                ctx.restore();
                return;
              }
              if (isFinite(ent.fitW) && ent.fitW > 0 && !ent.isVert && lines.length <= 1 && (lines[0] || '').length) {
                const s = Array.from(lines[0]);
                // 1文字ぶんの送り = 全角なら文字高、半角なら文字高の半分。
                // 字間(fitSp)は文字と文字のあいだにのみ入る。
                const sp = (isFinite(ent.fitSp) ? ent.fitSp : 0) * this.view.scale;
                const cellPx = s.map(ch => (CadRenderer.isFullWidthChar(ch) ? 1 : 0.5) * fontSize);
                let sum = sp * Math.max(0, s.length - 1);
                for (const w of cellPx) sum += w;
                const totalPx = Math.abs(ent.fitW * this.view.scale);
                // 実測(フォント高から算出した理論値)と文字列長のズレを吸収する。
                // 通常は 1.0 付近で、極端な値は元データ側の異常として無視する。
                let k = (sum > 0.01 && totalPx > 0.01) ? totalPx / sum : 1;
                if (!(k > 0.5 && k < 2)) k = 1;
                const drawnW = sum * k;
                let cursor = (ha === 1 || ha === 4) ? -drawnW / 2 : (ha === 2 ? -drawnW : 0);
                ctx.textAlign = "center";
                ctx.textBaseline = (va === 1) ? "bottom" : (va === 2 ? "middle" : (va === 3 ? "top" : "alphabetic"));
                for (let i = 0; i < s.length; i++) {
                  const cell = cellPx[i] * k;
                  const ch = s[i];
                  if (ch !== ' ' && ch !== '　') ctx.fillText(ch, cursor + cell / 2, 0);
                  cursor += cell + sp * k;
                }
                ctx.restore();
                return;
              }
              if (lines.length <= 1) {
                ctx.textBaseline = (va === 1) ? "bottom" : (va === 2 ? "middle" : (va === 3 ? "top" : "alphabetic"));
                ctx.fillText(lines[0] || "", 0, 0);
              } else {
                ctx.textBaseline = "alphabetic";
                const lineH = fontSize * 1.2;
                const totalH = lineH * (lines.length - 1);
                // va(全体の垂直アライメント)は複数行ブロック全体に対して適用する
                const startY = (va === 1) ? -totalH : (va === 2 ? -totalH / 2 : (va === 3 ? 0 : 0));
                for (let i = 0; i < lines.length; i++) {
                  ctx.fillText(lines[i], 0, startY + i * lineH);
                }
              }
              ctx.restore();
            } else if (ent instanceof CadMtext) {
              const pos = ent.position();
              const [sx, sy] = this.toScreen(pos.x, pos.y);
              const fontSize = Math.max(this._minFontPx(4), Math.abs(ent.height() * this.view.scale));
              ctx.font = `${fontSize}px 'MS Gothic', sans-serif`;
              ctx.save();
              ctx.setLineDash([]);
              ctx.translate(sx, sy);
              ctx.rotate(-ent.rotation() * Math.PI / 180);
              // 制御文字の除去とアタッチメントポイント(1-9)の計算
              // (ent.plainText()を使用。以前はここに不完全な重複実装があり、
              //  {\fArial;...}形式のオーバーライドや \~ ・ \\ の処理が抜けていた)
              const plainText = ent.plainText();
              const lines = plainText.split('\n');
              const ap = ent.ap || 1;
              const hAp = ap % 3 === 0 ? 3 : ap % 3; // 1=left, 2=center, 3=right
              const vAp = Math.floor((ap - 1) / 3); // 0=top, 1=middle, 2=bottom
              ctx.textAlign = hAp === 2 ? "center" : (hAp === 3 ? "right" : "left");
              ctx.textBaseline = "top";
              const totalH = fontSize * 1.2 * lines.length;
              let offsetY = vAp === 0 ? 0 : (vAp === 1 ? -totalH / 2 : -totalH);
              for (let i = 0; i < lines.length; i++) {
                ctx.fillText(lines[i], 0, offsetY + i * fontSize * (ent.lineSpacing() || 1.2));
              }
              ctx.restore();
            } else if (ent instanceof CadEllipse) {
              // 【重大修正】majorAxisEndpointは中心からの相対ベクトルであり(mathacadの
              // rotationAngle()/majorAxisLength()もcenterを減算せず直接使っている)、
              // 以前はここでwCenterを誤って減算していたため、実際の長軸長(数単位程度)ではなく
              // 「原点から中心までの距離」に近い巨大な値が半径として使われ、楕円が図面全体を
              // 覆うほど巨大に描画される原因になっていた。
              const c = this.toScreen(ent.center().x, ent.center().y);
              const wMe = ent.majorAxisEndpoint();
              const rotation = Math.atan2(wMe.y, wMe.x);
              const majorLen = Math.sqrt(wMe.x * wMe.x + wMe.y * wMe.y) * this.view.scale;
              const minorLen = majorLen * ent.minorRatio();
              ctx.save();
              ctx.translate(c[0], c[1]);
              ctx.scale(1, -1);
              ctx.rotate(rotation);
              ctx.beginPath();
              // SFC/DXFのEllipseパラメータ角は標準的に反時計回りのため anticlockwise=false
              ctx.ellipse(0, 0, majorLen, minorLen, 0, ent.startParam(), ent.endParam(), false);
              ctx.stroke();
              ctx.restore();
            } else if (ent instanceof CadSpline) {
              // 制御点を直接結ぶのではなく、B-Spline曲線を評価して描画する
              const pts = SplineEvaluator.evaluate(ent);
              if (pts.length < 2) return;
              ctx.beginPath();
              const p0 = this.toScreen(pts[0].x, pts[0].y, this._scratchPt1);
              ctx.moveTo(p0[0], p0[1]);
              for (let i = 1; i < pts.length; i++) {
                const p = this.toScreen(pts[i].x, pts[i].y, this._scratchPt1);
                ctx.lineTo(p[0], p[1]);
              }
              // mathacad/renderer/svg/SvgRenderer.renderSpline(): isClosed()ならパスを閉じる
              if (ent.isClosed()) ctx.closePath();
              ctx.stroke();
            } else if (ent instanceof CadDimension) {
              // SvgRenderer/PdfRendererと同様に、匿名ブロック(*D)を展開して描画
              const block = this.doc.blocks()[ent.blockName()];
              if (block) {
                // 【重大バグ修正】以前は子要素をrenderEntity()に直接渡すだけで、
                // 子要素自体がCadInsert(端点記号"_ARCHTICK"等への参照)だった
                // 場合の再帰的なブロック展開を一切行っていなかった。renderEntity()
                // は既に解決済みのプリミティブ図形を描画するだけであり、ブロックを
                // 展開する機能を持たないため、未展開のCadInsertがそのまま渡されると
                // 「未定義ブロック」フォールバック表示に直行していた(実データ:
                // Little_Square.dwgで寸法線の端点記号がことごとく赤いフォールバック
                // 文字列として表示される原因だった)。CadInsertの子要素は
                // transformInsertEntitiesで再帰的に展開してから描画する。
                for (const bEnt of block.entities()) {
                  if (bEnt instanceof CadInsert) {
                    const nestedBlock = this.doc.blocks()[bEnt.blockName()];
                    if (nestedBlock) {
                      const expanded = DocumentPostProcessor.transformInsertEntities(bEnt, nestedBlock, this.doc.blocks(), 0);
                      for (const ex of expanded) this.renderEntity(ex, layerColor, compositionScale);
                      continue;
                    }
                  }
                  this.renderEntity(bEnt, layerColor, compositionScale);
                }
              } else if (ent.featurePoint1() && ent.featurePoint2()) {
                // 【重大修正】mathacad/renderer/svg/SvgRenderer.java の
                // renderDimensionFromPoints()/renderLinearDimFromPoints()/drawArrowhead()相当。
                // 以前はdefPt(寸法線中点)→txtPos(文字位置)へ単純に直線を引くだけで、
                // これが斜めの「矢印のような」余計な線として見えていた。延長線・寸法線・
                // 矢印(開いた山形)を正しく再現する。
                this.renderDimensionFromPoints(ent);
                if (ent.dimensionText()) {
                  // 【修正 v0.89】font を指定していなかったため、直前に描いた図形の
                  // フォントサイズをそのまま引き継いで寸法値が極端に大きく/小さく
                  // 表示されることがあった。また textAlign を save/restore の外で
                  // 変更しており、以降の描画に状態が漏れていた。
                  const b = this.toScreen(ent.textMidpoint().x, ent.textMidpoint().y);
                  // 【修正 0.103】SXFが実際に持っている文字高を最優先で使う。
                  // 従来の「寸法線中点と文字位置の距離×0.7」という推定は、文字を
                  // 寸法線から離して配置する図面で桁違いに大きな文字を生んでいた
                  // (C0DF016Z.SFC で 3.25mm の寸法値が 27mm で描かれていた)。
                  // 文字高を持たない形式(DXF/DWG)のみ従来の推定にフォールバックする。
                  let fs;
                  if (isFinite(ent.txtH) && ent.txtH > 0) {
                    fs = Math.max(this._minFontPx(1), ent.txtH * this.view.scale);
                  } else {
                    const dp = ent.definitionPoint();
                    const off = dp ? Math.max(Math.abs(ent.textMidpoint().y - dp.y), Math.abs(ent.textMidpoint().x - dp.x)) : 0;
                    fs = Math.max(this._minFontPx(8), (off > 0.001 ? off * 0.7 : 2.5) * this.view.scale);
                  }
                  ctx.save();
                  ctx.font = `${fs}px 'MS Gothic', sans-serif`;
                  ctx.textAlign = "center";
                  ctx.textBaseline = "middle";
                  ctx.setLineDash([]);
                  // 【修正 0.103】文字回転角(末尾10パラメータの7番目)を反映する。
                  const rotDeg = isFinite(ent.txtRot) ? ((ent.txtRot % 360) + 360) % 360 : 0;
                  const nrm = rotDeg > 180 ? rotDeg - 360 : rotDeg;
                  if (Math.abs(nrm) > 0.5) {
                    ctx.translate(b[0], b[1]);
                    ctx.rotate(-nrm * Math.PI / 180);
                    ctx.fillText(ent.dimensionText(), 0, 0);
                  } else {
                    ctx.fillText(ent.dimensionText(), b[0], b[1]);
                  }
                  ctx.restore();
                }
              }
            } else if (ent instanceof CadHatch) {
              // mathacad/renderer/svg/SvgRenderer.java の renderHatch()/renderHatchLines() 相当。
              // SOLIDは半透明フィル+輪郭線、LINE_PATTERN/PREDEFINEDは輪郭線+内部ハッチ線を描画する。
              const loops = ent.boundaries().filter(loop => loop.length >= 3);
              if (loops.length > 0) {
                const boundaryPath = new Path2D();
                for (const loop of loops) {
                  const p0 = this.toScreen(loop[0].x, loop[0].y, this._scratchPt1);
                  boundaryPath.moveTo(p0[0], p0[1]);
                  for (let i = 1; i < loop.length; i++) {
                    const p = this.toScreen(loop[i].x, loop[i].y, this._scratchPt1);
                    boundaryPath.lineTo(p[0], p[1]);
                  }
                  boundaryPath.closePath();
                }
                if (ent.hType === CadHatch.HatchType.SOLID) {
                  ctx.save();
                  ctx.globalAlpha = 0.3;
                  ctx.fill(boundaryPath, 'evenodd');   // 【変更 0.209】中の島 (穴) は塗らない
                  ctx.restore();
                  ctx.stroke(boundaryPath);
                } else {
                  ctx.stroke(boundaryPath);
                  ctx.save();
                  ctx.clip(boundaryPath, 'evenodd');   // 【変更 0.209】中の島 (穴) にはハッチ線を引かない
                  const b = ent.bounds();
                  const angleRad = (ent.ang || 0) * Math.PI / 180;
                  const cos = Math.cos(angleRad),
                    sin = Math.sin(angleRad);
                  const cx = (b.minX + b.maxX) / 2,
                    cy = (b.minY + b.maxY) / 2;
                  const diag = Math.sqrt((b.maxX - b.minX) ** 2 + (b.maxY - b.minY) ** 2);
                  // 【修正 0.185】線の本数は 4,000 本ほどまで (間隔がとても小さい値だと何百億本を
                  // 引こうとして、一覧のサムネイルを含めて画面が固まった)
                  const spacing = Math.max(ent.scl > 0 ? ent.scl : 5.0, diag / 2000);
                  const count = Math.floor(diag / spacing) + 1;
                  for (let i = -count; i <= count; i++) {
                    const offset = i * spacing;
                    const px = cx + offset * (-sin);
                    const py = cy + offset * cos;
                    const w1 = this.toScreen(px - diag * cos, py - diag * sin, this._scratchPt1);
                    const w2 = this.toScreen(px + diag * cos, py + diag * sin, this._scratchPt2);
                    ctx.beginPath();
                    ctx.moveTo(w1[0], w1[1]);
                    ctx.lineTo(w2[0], w2[1]);
                    ctx.stroke();
                  }
                  ctx.restore();
                }
              }
            } else if (ent instanceof CadInsert) {
              // 注意: 正常なブロックは render() 内で展開・キャッシュ済みのためここには到達しません。
              // ここに到達するのは、ブロック定義が見つからない（データ欠損等）場合のみです。
              // フォールバックとして、挿入点とブロック名を描画して欠損状態を可視化します。
              const p = this.toScreen(ent.position().x, ent.position().y);
              ctx.beginPath();
              ctx.arc(p[0], p[1], 3, 0, Math.PI * 2);
              ctx.fill();
              const fontSize = Math.max(4, 8 * this.view.scale);
              ctx.font = `${fontSize}px 'MS Gothic', sans-serif`;
              ctx.textAlign = "left";
              ctx.textBaseline = "bottom";
              ctx.fillText(`[未定義ブロック: ${ent.blockName()}]`, p[0] + 5, p[1] - 5);
            }
          }
        }
        // =================================================================================================
        let globalCadWorkerUrl = null;
        // 【追加 0.190】ezjww の WASM (gzip + base64 の文字列)。初めて JWC を開くときに読んで覚えておく
        let globalEzjwwPack = null;
        function getEzjwwPack() {
          if (globalEzjwwPack === null) {
            const el = document.getElementById('qd-ezjww-pack');
            globalEzjwwPack = el ? el.textContent.replace(/\s+/g, '') : '';
          }
          return globalEzjwwPack;
        }
        // -------------------------------------------------------------------------------------------------
        function getCadWorkerUrl() {
          if (globalCadWorkerUrl) return globalCadWorkerUrl;
          const engineCode = document.getElementById('cad-engine-core').textContent;
          // 【追加 0.190】JWC の読み取り (ezjww の接続部と JwcReader)。WASM 本体は JWC のときだけ送る
          const ezjwwGlue = document.getElementById('qd-ezjww-glue').textContent;
          const workerScript = `
          ${engineCode}
          ${ezjwwGlue}
          self.onmessage = async function(e) {
            const { buffer, fileName, ext, ezjwwPack } = e.data;
            try {
              // 【追加 0.109】この 1 ファイルぶんの読み飛ばしを数え直す
              ParseWarn.reset();
              let doc;
              if (ext === 'sfc' || ext === 'sxf') {
                doc = await SfcReader.parse(buffer, fileName);
              } else if (ext === 'p21') {
                doc = await P21Reader.parse(buffer, fileName);
              } else if (ext === 'sfz' || ext === 'p2z') {
                // 【追加 0.142】ZIP 圧縮された SXF。書庫を開いて中身を
                // SfcReader / P21Reader に渡す (中身の判別は SxfZipReader 側)。
                doc = await SxfZipReader.parse(buffer, fileName);
              } else if (ext === 'dxf') {
                doc = await DxfReader.parse(buffer, fileName);
              } else if (ext === 'dwg') {
                doc = await DwgReader.parse(buffer, fileName);
              } else if (ext === 'jww') {
                doc = await JwwReader.parse(buffer, fileName);
              } else if (ext === 'jwc') {
                // 【追加 0.190】DOS 版 Jw_cad の JWC
                doc = await JwcReader.parse(buffer, fileName, ezjwwPack);
              } else {
                throw new Error('未対応のCAD形式: ' + ext);
              }
              // 【追加 0.109】読み飛ばした件数を一緒に返す。
              // doc は構造化複製でプロトタイプを失うので、素の数値と文字列で渡す。
              self.postMessage({ success: true, doc, warn: ParseWarn.snapshot() });
            } catch(err) {
              self.postMessage({ success: false, error: err.message });
            }
          };
        `;
          const blob = new Blob([workerScript], {
            type: 'application/javascript'
          });
          globalCadWorkerUrl = URL.createObjectURL(blob);
          return globalCadWorkerUrl;
        }
        // -------------------------------------------------------------------------------------------------
        // 【整理 0.110】new Promise(async …) をやめた。
        // Promise の実行関数を async にすると、その中で投げた例外は Promise の
        // reject にならず、素の unhandledrejection になる。ここは全体を
        // try/catch で包んでいたので実害は無かったが、読む側にその保証が
        // 見えない書き方だった。
        // ファイルの読み出し (await) を Promise の外へ出し、Worker の
        // コールバックを Promise にするという本来の役割だけを中に残す。
        // 副次的に、タイムアウトの計測がディスク読み出しを含まなくなり、
        // 「解析に 30 秒」という意図どおりの意味になる。
        // 【追加 0.212】図面の解析の取り消し (コードレビュー_0209 の M1)
        //   0.211 までは解析を取り消す手段が無く、→ キーやスワイプで図面を送ると、前の図面の解析 Worker が
        //   最後まで (最大 30 秒) 走り、結果をメイン側で組み立て直してから捨てていた。大きな図面 8 件を
        //   続けて送ると 8 本が同時に動いた。表示用の解析は枠 'preview' で 1 本だけにし、次の解析を
        //   始めるときと、表示を切り替えたとき (showPreview・resetAppState) に前の Worker を止める。
        const cadParseSlots = new Map();   // 枠の名前 → 取り消す関数
        function cancelCadParse(slot) {
          const c = cadParseSlots.get(slot);
          if (c) c();
        }
        async function parseCadInWorker(file, timeoutMs = 30000, slot = null) { // 30,000ms=30秒
          const MAX_CAD_FILE_SIZE = 50 * 1024 * 1024; // 制限サイズ: 50MB
          if (file.size > MAX_CAD_FILE_SIZE) {
            throw new Error(`CADファイルが大きすぎます (${Math.round(file.size / 1024 / 1024)}MB)。ブラウザのフリーズ防止のため処理をスキップしました。`);
          }
          const ext = file.name.split('.').pop().toLowerCase();
          const abortError = () => Object.assign(new Error('図面の解析を取り消しました。'), { name: 'AbortError' });
          let aborted = false, abortNow = null;
          const myCancel = () => { aborted = true; if (abortNow) abortNow(); };
          const release = () => { if (slot && cadParseSlots.get(slot) === myCancel) cadParseSlots.delete(slot); };
          if (slot) { cancelCadParse(slot); cadParseSlots.set(slot, myCancel); }
          // メインスレッドで安全にバイナリ化してからWorkerへ送る
          let buffer;
          try { buffer = await file.arrayBuffer(); } catch (e) { release(); throw e; }
          if (aborted) { release(); throw abortError(); }
          const job = new Promise((resolve, reject) => {
            {
              const workerUrl = getCadWorkerUrl();
              const worker = new Worker(workerUrl);
              abortNow = () => {
                clearTimeout(timeoutId);
                worker.terminate();
                reject(abortError());
              };
              const timeoutId = setTimeout(() => {
                worker.terminate();
                reject(new Error('CAD解析がタイムアウトしました。ファイルが複雑すぎるか破損しています。'));
              }, timeoutMs);
              worker.onmessage = function(e) {
                clearTimeout(timeoutId);
                const {
                  success,
                  doc,
                  error,
                  warn
                } = e.data;
                if (success) {
                  try {
                    const rd = rehydrateCadDocument(doc);
                    // 【追加 0.109】読み飛ばしの件数を文書に添えて持ち回る。
                    // ステータスバーがこれを読んで「読み飛ばし N」を出す。
                    if (rd && warn) {
                      rd.parseWarn = warn;
                      if (warn.count > 0) {
                        console.warn('CAD解析で ' + warn.count + ' 件を読み飛ばしました:',
                          file.name, warn.samples);
                      }
                    }
                    resolve(rd);
                  } catch (rehydrateErr) {
                    reject(rehydrateErr);
                  }
                } else {
                  reject(new Error(error));
                }
                worker.terminate();
              };
              worker.onerror = function(err) {
                clearTimeout(timeoutId);
                // 【修正 0.185】ErrorEvent のままだと理由が空や [object Event] と出ていた
                reject(new Error((err && err.message) || '図面の解析部でエラーが起きました。'));
                worker.terminate();
              };
              // 【追加 0.108】onmessageerror = ワーカーからの返信を構造化複製で
              // 復元できなかった場合に発火する。これが無いと onmessage も onerror も
              // 呼ばれないまま 30 秒のタイムアウトを待つことになり、
              // 「タイムアウトしました」という実態と違うメッセージが出ていた。
              worker.onmessageerror = function() {
                clearTimeout(timeoutId);
                reject(new Error('CAD解析の結果を受け取れませんでした (データの復元に失敗)。'));
                worker.terminate();
              };
              worker.postMessage({
                buffer: buffer,
                fileName: file.name,
                ext: ext,
                // 【追加 0.190】JWC のときだけ ezjww の WASM (gzip + base64) を渡す
                ezjwwPack: ext === 'jwc' ? getEzjwwPack() : undefined
              }, [buffer]);
            }
          });
          return job.finally(release);
        }
        // -------------------------------------------------------------------------------------------------
        // 【重大バグ修正】以前はエンティティ復元ロジックがrehydrateCadDocument内にインライン化されており、
        // ブロック(plain._blocks)や用紙レイアウト(plain._paperLayouts)の中身はプレーンオブジェクトの
        // まま(entities()等のメソッドを持たない)CadDocumentに渡されていた。Web Worker経由の
        // postMessage(構造化複製)はクラスのプロトタイプを保持しないため、CadRenderer.render()が
        // ブロック展開(block.entities())や用紙レイアウト判定(layout.hasViewports()等)を行うと
        // 必ず例外が発生し、ブロック挿入や用紙レイアウトを含む全てのSFC/P21/DXF/DWG/JWWファイルで
        // 描画が失敗していた。エンティティ復元処理を関数化し、トップレベル・ブロック内・
        // 用紙レイアウト内のいずれでも同じロジックで正しく実クラスへ復元する。
        function rehydrateEntity(e) {
          if (!e || !e._props) return null;
          const po = e._props;
          // 【v0.90】構造化複製でプロトタイプが失われるため CadColor を作り直す。
          const props = EntityProperties.of(po.layerName, CadColor.of(po.color), po.lineTypeName, po.lineWeightMm);
          props.handle = po.handle;
          props.penAttr = po.penAttr;
          props.penNumber = po.penNumber;
          props.sxfColorCode = po.sxfColorCode;
          if (e.startPt && e.endPt) return new CadLine(new Point2D(e.startPt.x, e.startPt.y), new Point2D(e.endPt.x, e.endPt.y), props);
          if (e.r !== undefined && e.sa !== undefined) return new CadArc(new Point2D(e.centerPt.x, e.centerPt.y), e.r, e.sa, e.ea, props, e.isCw);
          if (e.r !== undefined && e.sa === undefined) return new CadCircle(new Point2D(e.centerPt.x, e.centerPt.y), e.r, props);
          if (e.verticesArr) return new CadPolyline(e.verticesArr.map(v => new CadPolyline.Vertex(new Point2D(v.point.x, v.point.y), v.bulge)), e.closedFlag, props);
          if (e.p1 && e.p2 && e.p3) return new CadSolid(new Point2D(e.p1.x, e.p1.y), new Point2D(e.p2.x, e.p2.y), new Point2D(e.p3.x, e.p3.y), e.p4 ? new Point2D(e.p4.x, e.p4.y) : null, props);
          if (e.txt !== undefined && e.wf !== undefined) {
            const rt = new CadText(new Point2D(e.pos.x, e.pos.y), e.h, e.txt, e.rot, e.wf, e.style, e.ha, e.va, e.alignPt ? new Point2D(e.alignPt.x, e.alignPt.y) : null, e.isVert, props);
            // 【修正 0.103】Workerからの構造化複製で fitW が失われないよう明示的に復元する。
            if (isFinite(e.fitW) && e.fitW > 0) rt.fitW = e.fitW;
            if (isFinite(e.fitSp) && e.fitSp !== 0) rt.fitSp = e.fitSp;
            return rt;
          }
          if (e.txt !== undefined && e.refW !== undefined) return new CadMtext(new Point2D(e.pos.x, e.pos.y), e.h, e.txt, e.rot, e.refW, e.ap, e.style, props);
          if (e.ratioVal !== undefined) return new CadEllipse(new Point2D(e.centerPt.x, e.centerPt.y), new Point2D(e.majorEnd.x, e.majorEnd.y), e.ratioVal, e.sp, e.ep, props);
          if (e.cpts !== undefined) return new CadSpline(e.deg, e.flagsVal, e.knotsArr, e.cpts.map(p => new Point2D(p.x, p.y)), (e.fitPts || []).map(p => new Point2D(p.x, p.y)), props);
          if (e.dimType !== undefined) return new CadDimension(e.blkName, e.defPt ? new Point2D(e.defPt.x, e.defPt.y) : null, e.txtPos ? new Point2D(e.txtPos.x, e.txtPos.y) : null, e.fp1 ? new Point2D(e.fp1.x, e.fp1.y) : null, e.fp2 ? new Point2D(e.fp2.x, e.fp2.y) : null, e.dimType, e.txt, e.meas, e.ang, props, e.txtH, e.txtRot);
          if (e.boundariesArr !== undefined) return new CadHatch(e.boundariesArr.map(loop => loop.map(p => new Point2D(p.x, p.y))), e.hType, e.pattern, e.ang, e.scl, props);
          if (e._blockName !== undefined && e.pos !== undefined) return new CadInsert(e._blockName, new Point2D(e.pos.x, e.pos.y), e.sx, e.sy, e.rot, props);
          if (e.pos !== undefined) return new CadPoint(new Point2D(e.pos.x, e.pos.y), props);
          return new CadEntity(props);
        }
        // -------------------------------------------------------------------------------------------------
        function rehydrateCadDocument(plain) {
          if (!plain) return null;
          const layers = {};
          if (plain._layers) {
            for (const [name, l] of Object.entries(plain._layers)) {
              // 【重大バグ修正 v0.90】以前は lineTypeName と lineWeightMm を復元して
              // おらず、Worker から戻った時点で全レイヤーが既定値("" / -1.0)に
              // なっていた。resolveStrokeWidth()/resolveDashArray() は
              // 「エンティティが ByLayer のときレイヤーの値にフォールバックする」
              // 実装なので、実質レイヤーの線幅・線種が一度も効いていなかった。
              layers[name] = new CadLayer(l.name, CadColor.of(l.color), l.visible, l.plottable,
                l.lineTypeName || "", (l.lineWeightMm === undefined ? -1.0 : l.lineWeightMm));
            }
          }
          const entities = (plain._entities || []).map(rehydrateEntity).filter(e => e != null);
          // ブロックを実CadBlockへ復元(中のエンティティも再帰的に復元する)
          const blocks = {};
          if (plain._blocks) {
            for (const [name, b] of Object.entries(plain._blocks)) {
              const blockEntities = (b.entitiesArr || []).map(rehydrateEntity).filter(e => e != null);
              const basePt = b.basePt ? new Point2D(b.basePt.x, b.basePt.y) : new Point2D(0, 0);
              blocks[name] = new CadBlock(b._name, basePt, blockEntities);
            }
          }
          // 用紙レイアウト・ビューポートを実クラスへ復元
          const paperLayouts = (plain._paperLayouts || []).map(pl => {
            const plEntities = (pl.entitiesArr || []).map(rehydrateEntity).filter(e => e != null);
            const viewports = (pl.viewportsArr || []).map(vp => new CadViewport(
              vp.id,
              new Point2D(vp.paperCenterPt.x, vp.paperCenterPt.y),
              vp.paperW, vp.paperH,
              new Point2D(vp.modelCenterPt.x, vp.modelCenterPt.y),
              vp.modelH
            ));
            const frameBounds = pl.frameBds ? new Bounds2D(pl.frameBds.minX, pl.frameBds.minY, pl.frameBds.maxX, pl.frameBds.maxY) : null;
            const drawingArea = pl.drawingAreaBds ? new Bounds2D(pl.drawingAreaBds.minX, pl.drawingAreaBds.minY, pl.drawingAreaBds.maxX, pl.drawingAreaBds.maxY) : null;
            return new PaperLayout(plEntities, frameBounds, drawingArea, viewports, pl.paperW, pl.paperH, pl.plotRot, pl.layoutName || '',
              { units: pl.paperUnits, margins: pl.paperMargins });
          });
          // 【修正 0.106】ヘッダは構造化複製でプロトタイプを失い、変数を引く
          // variable() が消えていた。DXF の $LWDISPLAY / $INSUNITS を描画側で
          // 見るようになったので、CadHeader として復元する。
          const hdrVars = (plain._header && plain._header.variables) ? plain._header.variables :
            (plain._header && typeof plain._header === 'object' ? plain._header : {});
          return new CadDocument(new CadHeader(hdrVars), layers, blocks, entities, paperLayouts, plain._lineTypes);
        }
        // -------------------------------------------------------------------------------------------------
        const HIDDEN_EXTENSIONS = ['xml', 'dtd', 'xsl', 'xslt', 'xsd', 'html', 'htm', 'ini', 'db'];
        const AppState = {
          files: [],
          fileIdMap: new Map(), // 追加: ID -> Index の高速検索用
          fileNameMap: new Map(), // 追加: ファイル名(小文字) -> Index の高速検索用
          fileNameAll: new Map(), // 【追加 0.279】ファイル名(小文字) -> 同じ名前の Index すべて (コードレビュー_0277 の R1)
          deliveryRoots: [],      // 【追加 0.279】INDEX_*.XML のあるフォルダの id + '/' (成果品の根)
          deliveryCache: new Map(),
          // 【追加 0.148】参考図の逆引き索引。
          //   参考図のファイル名(正規化済み) -> その図を参照している写真の Index 配列
          // 写真 → 参考図 の向きは各ファイルの refFiles が持っているが、その逆
          // (「この図を参照している写真はどれか」) を辿る手立てが無かった。
          // 位置図 1 枚を写真 20 枚が参照する構成が普通なので、図の側から写真へ
          // 戻る操作の土台としてここに持つ。作り方は buildRefIndex() を参照。
          refByMap: new Map(),
          // 【追加 0.152】管理XMLに書かれているのに実体が同梱されていない参考図の
          // ファイル名 (正規化済み)。buildRefIndex() が数える。
          refMissing: [],
          // 【追加 0.149】参考図へ飛ぶ直前に見ていた写真の控え。
          //   { from: 写真の Index, to: 飛んだ先の参考図の Index }
          // 「写真に戻る」ボタンを、飛んだ先の参考図でだけ出すために持つ。
          // 飛び先を離れた時点で捨てる (showPreview を参照)。
          refReturn: null,
          currentIndex: -1,
          previewUrl: null,
          activeUrls: [], // 追加: 生成したBlob URLを漏れなく追跡・破棄するための配列
          history: [],
          historyPointer: -1,
          isNavigating: false,
          thumbQueue: [],
          isThumbProcessing: false,
          isThumbPaused: true,
          // 【追加 0.109】サムネイル一覧の世代番号。一覧を作り直すたびに進める。
          galleryGeneration: 0,
          // 【追加 0.110】主表示の世代番号。ファイルを開くたびに進める。
          // await をまたぐ表示処理が「まだ自分の番か」を判定するのに使う。
          previewToken: 0,
          datasetGeneration: 0,
          imgState: {
            scale: 1,
            tx: 0,
            ty: 0,
            isDragging: false,
            lastX: 0,
            lastY: 0
          },
          wheelCooldown: false,
          attrToken: 0,
          resizer: {
            isResizing: false,
            startX: 0,
            startW: 0
          }
        };
        // Blob URLを安全に解放し、追跡配列からも削除する共通関数
        function revokePreviewUrl(url) {
          if (!url) return;
          URL.revokeObjectURL(url);
          const idx = AppState.activeUrls.indexOf(url);
          if (idx > -1) {
            AppState.activeUrls.splice(idx, 1);
          }
        }
        // -------------------------------------------------------------------------------------------------
        function createTrackedObjectURL(fileOrBlob) {
          const url = URL.createObjectURL(fileOrBlob);
          AppState.activeUrls.push(url);
          return url;
        }
        // -------------------------------------------------------------------------------------------------
        function resetAppState() {
          NativePdf.stop();
          if (PdfMetadata.cancel) PdfMetadata.cancel();
          PdfPane.dispose();
          OfficeView.dispose();   // 【追加 0.178】
          TextView.dispose();     // 【追加 0.179】
          SvgLayers.dispose();    // 【追加 0.195】
          cancelCadParse('preview');   // 【追加 0.212】
          ++AppState.previewToken;
          ++AppState.attrToken;
          ++AppState.datasetGeneration;
          PageBar.hide();
          document.getElementById('view-image').removeAttribute('src');
          document.getElementById('view-doc').src = 'about:blank';
          document.getElementById('view-text').textContent = '';
          releaseGalleryCanvases();
          AppState.files = [];
          AppState.currentIndex = -1;
          PdfDisplay.activeMode = null;
          PdfDisplay.attempt = null;
          PdfDisplay.update();
          AppState.history = [];
          AppState.historyPointer = -1;
          AppState.isNavigating = false;
          if (AppState.previewUrl) {
            revokePreviewUrl(AppState.previewUrl);
            AppState.previewUrl = null;
          }
          // 追加: 追跡している全URLを一括で確実に破棄する
          if (AppState.activeUrls) {
            AppState.activeUrls.forEach(url => URL.revokeObjectURL(url));
            AppState.activeUrls = [];
          }
          if (globalCadWorkerUrl) {
            URL.revokeObjectURL(globalCadWorkerUrl);
            globalCadWorkerUrl = null;
          }
          if (globalTiffWorkerUrl) {
            URL.revokeObjectURL(globalTiffWorkerUrl);
            globalTiffWorkerUrl = null;
          }
          if (window.currentCadRenderer) {
            window.currentCadRenderer.destroy();
            window.currentCadRenderer = null;
          }
          if (AppState.thumbQueue && AppState.thumbQueue.length > 0) {
            AppState.thumbQueue.forEach(task => {
              if (task.url) URL.revokeObjectURL(task.url);
            });
          }
          AppState.thumbQueue = [];
          AppState.fileIdMap.clear();
          AppState.fileNameMap.clear();
          AppState.fileNameAll.clear();   // 【追加 0.279】
          AppState.deliveryRoots = [];
          AppState.deliveryCache = new Map();
          AppState.refByMap.clear();   // 【追加 0.148】
          AppState.refMissing = [];    // 【追加 0.152】
          AppState.refReturn = null;   // 【追加 0.149】
          // 【追加 0.150】関連の帯も捨てる。畳んだ/開いたの設定だけは残す。
          if (RefStrip.el) RefStrip.reset();   // 【変更 0.245】基準・札もまとめて捨てる
          // AppState.thumbQueue = []; // ← 重複リセットを削除
          // 実行中ループの所有フラグは、そのループの finally で解除する。
          AppState.isThumbPaused = true;
          document.querySelectorAll('.viewer-element').forEach(el => el.style.display = 'none');
          const galleryContainer = document.getElementById('gallery-container');
          if (galleryContainer) {
            galleryContainer.remove();
          }
          const fileTreeEl = document.getElementById('file-tree');
          if (fileTreeEl) fileTreeEl.innerHTML = ''; // ツリー要素をクリア
          if (typeof thumbObserver !== 'undefined') {
            thumbObserver.disconnect();
          }
          // 【追加 0.109】別の成果品を読み込むので、着手済みの予約も全部無効にする
          bumpGalleryGeneration();
        }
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
        function toggleHelp() {
          const el = document.getElementById('overlay-help');
          el.style.display = (el.style.display === 'flex') ? 'none' : 'flex';
        }
        // -------------------------------------------------------------------------------------------------
        const btnBack = document.getElementById('btn-back');
        const btnForward = document.getElementById('btn-forward');
        // -------------------------------------------------------------------------------------------------
        function updateHistoryButtons() {
          btnBack.disabled = AppState.historyPointer <= 0;
          btnForward.disabled = AppState.historyPointer >= AppState.history.length - 1;
        }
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
        // -------------------------------------------------------------------------------------------------
        // =================================================================================================
        // 【v0.98】管理項目一覧表
        //
        // 以前はフォルダを選ぶと XML の構造そのもの(タグの入れ子)を出していた。
        // ツールを作るときには要るが、写真や図面を閲覧・検査するときに見るものではない。
        // 市販ソフトの右ペインと同じく、配下のファイル 1 件を 1 行にした表に置き換える。
        //
        //   ・行  = 選択したノードの配下にあるファイル(孫以下も含む)
        //           ギャラリーは「直下の子」だけだが、表は「配下すべて」。
        //           分類を選んで、その分類の管理項目をまとめて突き合わせるための表なので。
        //   ・列  = 配下のレコードに実際に現れたタグの和集合(最初に出てきた順)
        //           空だけの列は出さない。要領が違っても定義を書き足さずに追従できる。
        //   ・行をクリックすると、そのファイルを開く。
        // =================================================================================================
        const RECORD_TABLE_MAX_ROWS = 500;   // 描画コスト対策。超えたら件数を明示して打ち切る

        function collectDescendantFiles(nodeId, out) {
          const kids = TreeMode.childIds.get(nodeId);
          if (!kids) return out;
          for (const id of kids) {
            const i = AppState.fileIdMap.get(id);
            if (i === undefined) continue;
            const f = AppState.files[i];
            if (f.type === 'folder') collectDescendantFiles(id, out);
            else out.push({ f: f, i: i });
          }
          return out;
        }

        // フォルダ配下のファイルを「管理項目一覧表」として組み立てる。
        //
        // 電子納品の管理 XML には、図面名・工種・撮影年月日といった項目が
        // ファイルごとに入っている。それを表にしてフォルダを開いたときに
        // 一覧で見比べられるようにするのがこの関数。
        // 行のクリックでそのファイルを開く (リスナ登録は呼び出し側)。
        // 項目を持つファイルが 1 つも無ければ、その旨だけを出す。
        // 【追加 0.246】表に載せる行と列 (画面の表と印刷で同じものを使う)
        function recordTableData(nodeId) {
          const rows = collectDescendantFiles(nodeId, []);
          const withFields = rows.filter(r => r.f.fields && r.f.fields.length);
          // 列は「最初に現れた順」。ファイル名だけは先頭に固定する。
          const cols = [];
          const colSet = new Set();
          for (const r of withFields) {
            for (const [tag] of r.f.fields) {
              if (!colSet.has(tag)) { colSet.add(tag); cols.push(tag); }
            }
          }
          return { rows, withFields, cols };
        }

        // 【追加 0.246】一覧の表題 (reports/管理項目一覧の改善案_0243.md の 2-B)。
        // ツリーで選んだフォルダ (分類) の名前に「一覧」を付ける。
        //   ・日本語で終わる名前 → 「施工状況写真一覧」
        //   ・英字・数字・記号で終わる名前 → 「PIC の一覧」(くっつけると読みにくい)
        //   ・要領で決まったフォルダで日本語名が取れないもの → 決まった日本語名
        //   ・いちばん上 (電子成果品のフォルダ) → 「電子成果品一覧」
        //   ・もともと「一覧」で終わる名前には重ねない
        const RECORD_SPEC_JA = {
          PHOTO: '写真', PIC: '写真ファイル', DRA: '参考図', DRAWINGS: '発注図', DRAWINGF: '完成図',
          DRAWING: '図面', MEET: '打合せ簿', PLAN: '施工計画書', OTHRS: 'その他', SPEC: '特記仕様書',
          REPORT: '報告書', BORING: '地質データ', SURVEY: '測量'
        };
        // ツリーに出ている名前 (分類は「護岸工  (12)」の件数を外す)
        function recordNodeLabel(id) {
          const i = AppState.fileIdMap.get(id);
          const d = (i === undefined) ? null : AppState.files[i];
          const t = (typeof StatusBar !== 'undefined' && StatusBar._label(id)) || (d && d.name) || '';
          // 要領のフォルダは「写真 <PHOTO>」のように出ているので、日本語名だけにする
          return String(t).replace(/\s+\(\d+\)$/, '').replace(/^(.*\S)\s*<[^<>]+>$/, '$1').trim();
        }
        function recordListTitle(id) {
          if (id === 'root') return '電子成果品一覧';
          let base = recordNodeLabel(id);
          if (/^[\x21-\x7e]+$/.test(base) && RECORD_SPEC_JA[base.toUpperCase()]) base = RECORD_SPEC_JA[base.toUpperCase()];
          if (!base) return '一覧';
          if (/一覧$/.test(base)) return base;
          return /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff々〆ヶ]$/.test(base) ? base + '一覧' : base + ' の一覧';
        }
        // 場所 (パンくずと同じ並び。いちばん上から選んだものまで)
        function recordListPlace(id) {
          const chain = [];
          let n = id, guard = 0;
          while (n && guard++ < 200) { chain.unshift(recordNodeLabel(n)); n = parentFolderId(n); }
          return chain.filter(Boolean).join(' › ');
        }
        // 件数の文 (画面と印刷で同じ)
        function recordCountText(d, shown) {
          return '管理項目 ' + d.withFields.length + ' 件' +
            (shown !== undefined && d.withFields.length > shown ? '（先頭 ' + shown + ' 件を表示）' : '') +
            (d.rows.length !== d.withFields.length ? '　※XMLに項目の無いファイル ' + (d.rows.length - d.withFields.length) + ' 件は除く' : '');
        }

        function buildRecordTableHtml(nodeId) {
          const d = recordTableData(nodeId);
          const { rows, withFields, cols } = d;
          if (rows.length === 0) return '';
          if (withFields.length === 0) {
            // 【変更 0.210】見出しと大きな注記をやめ、1 行の注記だけにした
            return '<div class="mgmt-empty">※ このフォルダのファイルに紐づく管理 XML の項目はありません</div>';
          }
          const shown = withFields.slice(0, RECORD_TABLE_MAX_ROWS);
          // 【変更 0.246】表題をフォルダ名からの「○○一覧」にし、場所・件数を下に、右に「印刷…」
          let html = '<div class="folder-dashboard-header rt-head"><div class="rt-head-row"><span class="rt-title">' + escapeHtml(recordListTitle(nodeId)) + '</span>' +
            '<button type="button" class="tb-btn rt-print" title="この一覧を印刷 (Ctrl+P)">印刷…</button></div>' +
            '<div class="rt-sub">' + escapeHtml(recordListPlace(nodeId)) + '<span class="rt-count">' + escapeHtml(recordCountText(d, shown.length)) + '</span></div></div>';
          html += '<div class="record-table-wrap"><table class="record-table"><thead><tr>';
          html += '<th class="rt-num">#</th><th>ファイル名</th>';
          for (const c of cols) html += '<th>' + escapeHtml(c) + '</th>';
          html += '</tr></thead><tbody>';
          shown.forEach((r, n) => {
            const map = new Map(r.f.fields);
            html += '<tr data-preview-index="' + r.i + '"><td class="rt-num">' + (n + 1) + '</td>' +
              '<td class="rt-name">' + escapeHtml(r.f.name) + '</td>';
            for (const c of cols) {
              const v = map.get(c);
              html += '<td>' + (v ? escapeHtml(v) : '') + '</td>';
            }
            html += '</tr>';
          });
          html += '</tbody></table></div>';
          return html;
        }

        // 【v1.00】管理ファイル(*.xml)に載っているファイルは、キャプションを
        // ファイル名ではなく表題(写真タイトル・図面名・打合せ簿名称など)にする。
        // 「P0000001.JPG」より「法面整形 その3」の方が閲覧時に意味がある。
        // ファイル名は残す価値があるので tooltip 側に回す。
        function galleryCaption(file) {
          return (file && file.title) ? file.title : (file ? file.name : '');
        }

        // 一覧のタイルに出すツールチップの文字列を作る。
        // 管理 XML に図面名などの題目があれば「題目 + 改行 + ファイル名」、
        // 無ければファイル名だけ。題目とファイル名は別物なので両方見せる。
        function galleryCaptionTooltip(file) {
          if (!file) return '';
          if (file.title) return file.title + '\n' + file.name;
          return file.name;
        }

        function buildGalleryHtmlForFolder(folderId) {
          // 【v0.97】右ペインの一覧は「いま表示しているツリーの直下の子」だけを出す。
          //
          // 以前は id の前方一致と階層の深さから子を割り出していた。フォルダ表示では
          // それで合っていたが、分類表示ではグループノードの id が実パスではないため、
          //   ・打合せ簿 <MEET> を選ぶと、8 つの種類ではなく配下の PDF 47 件が全部出る
          //   ・完成図 <DRAWINGF> を選ぶと、4 つの図面種類ではなく dxf 8 件が全部出る
          //   ・ルートを選ぶと、フォルダとグループと書類が混ざって並ぶ
          // という具合に、ツリーの見え方と食い違っていた。
          // TreeMode がツリーから作った子リストを引くことで、両モードとも
          // 「ツリーで開いたときに出てくるもの」と必ず一致する。
          const kidIds = TreeMode.childIds.get(folderId);
          let children;
          if (kidIds) {
            children = kidIds.map(id => {
              const i = AppState.fileIdMap.get(id);
              return (i === undefined) ? null : { fileData: AppState.files[i], originalIndex: i };
            }).filter(Boolean);
          } else {
            const parentParts = folderId.split('/').length;
            children = AppState.files.map((f, i) => ({
                fileData: f,
                originalIndex: i
              }))
              .filter(item => {
                if (!item.fileData.id.startsWith(folderId + '/')) return false;
                const childParts = item.fileData.id.split('/').length;
                return childParts === parentParts + 1;
              });
          }
          if (children.length === 0) return '';
          let html = '<div id="gallery-container">';
          children.forEach(item => {
            const file = item.fileData;
            const i = item.originalIndex;
            let content = '';
            if (file.type === 'folder') {
              content = '<div class="gallery-icon">' + Icons.html('folder') + '</div>';   // 【変更 0.210】
            } else if (file.type === 'image') {
              content = `<img data-file-index="${i}" />`;
            } else if (file.type === 'text') {
              // 【変更 0.183】文字ファイルも縮小画像を作る (TextThumb)。空のときはアイコンに差し替える
              content = `<canvas data-file-index="${i}"></canvas>`;
            } else if (file.type === 'office') {
              // 【追加 0.178】Excel は緑、Word は青、PowerPoint は橙の本
              const oe = file.name.split('.').pop().toLowerCase();
              // 【変更 0.181】新しい形式 (拡張子が 4 文字: xlsx・docm・ppsx など) は縮小画像を作る。
              // 作れなかったときは renderOfficeThumbnail がアイコンに差し替える。
              content = (oe.length === 4 || ['xls', 'xlt', 'doc', 'dot', 'jtd', 'jtt'].includes(oe))   // 【変更 0.182】古い形式も (0.247 一太郎も)
                ? `<canvas data-file-index="${i}"></canvas>`
                : `<div class="gallery-icon">${Icons.html(Icons.kindOf(file.name))}</div>`;   // 【変更 0.210】
            } else if (file.type === 'unsupported') {
              content = `<div class="gallery-icon">${Icons.html(Icons.kindOf(file.name))}</div>`;   // 【変更 0.210】
            } else if (file.type === 'cad' || (file.file && file.file.name.toLowerCase().endsWith('.pdf'))) {
              content = `<canvas data-file-index="${i}"></canvas>`;
            } else {
              content = `<div class="gallery-icon">${Icons.html(Icons.kindOf(file.name))}</div>`;   // 【変更 0.210】
            }
            // 【変更 0.152】参考図には「参照している写真の枚数」を出す。ツリーと
            // 揃える。写真であり参考図でもある (別の写真から参照されている) 場合は
            // 🗺️ を優先する。写真の側の印は 0.151 までと同じ。
            let badge = '';
            if (file.hasRef) {
              badge = '<div class="gallery-badge">🗺️</div>';
            } else {
              const nSrc = refSourcesOf(file).length;
              if (nSrc > 0) {
                badge = '<div class="gallery-badge" title="この図を参照している写真 ' +
                  nSrc + ' 枚">📷' + nSrc + '</div>';
              }
            }
            html += `
            <div class="gallery-item" data-preview-index="${i}" title="${escapeHtml(galleryCaptionTooltip(file))}">
              <div class="gallery-thumb">
                ${content}
                ${badge}
              </div>
              <div class="gallery-name">${escapeHtml(galleryCaption(file))}</div>
            </div>
          `;
          });
          html += '</div>';
          return html;
        }
        // -------------------------------------------------------------------------------------------------
        // 【新設 0.110】表示world の世代番号 (プレビュー版)
        //
        // 0.109 まで、CAD の表示は「解析が終わったら window.currentCadRenderer に
        // 描く」という書き方だった。await をまたぐと、その間に利用者が別の図面を
        // 選んで window.currentCadRenderer が別物に差し替わっている可能性がある。
        // 実測で再現した:
        //   重い図面 SLOW.SFC を開く → 解析中に軽い FAST.SFC へ切り替える
        //   → 選択は FAST.SFC なのに、描かれているのは SLOW.SFC (図形 52,698・
        //      レイヤ 51)。レイヤパネルも Renderer.fileData も SLOW のものだった。
        // 0.109 でサムネイル側に入れた世代番号と同じ考え方をプレビューにも入れる。
        //
        // 使い方は 2 つ:
        //   ・await をまたいだら isPreviewStale(token) で「まだ自分の番か」を見る
        //   ・window.currentCadRenderer ではなく、処理開始時に掴んだローカルの
        //     renderer に対して描く (グローバルを読み直さない)
        function isPreviewStale(token) {
          return token !== AppState.previewToken;
        }
        // ファイル種別ごとの「主表示の組み立て方」。
        //
        // showPreview() は共通の後片付け (前の表示を消す・履歴を積む・
        // 属性パネルを出す) だけを行い、中身の描き方はこの表に委ねる。
        // 種別が増えてもここに 1 項目足すだけで済むようにしてある。
        //
        // 第 3 引数 token は表示の世代番号。await をまたぐ種別 (image の
        // TIFF / text / cad) は、待っている間に利用者が別のファイルへ
        // 移っていないかを isPreviewStale(token) で確かめる必要がある。
        // 0.154: PDFを同じ文書内で描画し、クリック後も既存のkeydownに届ける。
        // 読み込み・描画・属性取得は、処理全体に期限を設ける。
        // destroy()だけでは未解決のPromiseが残るため、待機自体も明示的に解除する。
        const PdfAsync = {
          OPEN_MS: 30000, RENDER_MS: 30000, INFO_MS: 12000, CLEANUP_MS: 1500,
          operation(ms, message) {
            let reason = null, rejectStop, timer = null;
            let remaining = ms, deadline = 0, paused = false, finished = false;
            const stopped = new Promise((_, reject) => { rejectStop = reject; });
            stopped.catch(() => {});
            const cancel = (error = new Error('表示が切り替わりました。')) => {
              if (reason) return;
              reason = error;
              clearTimeout(timer);
              rejectStop(error);
            };
            const arm = () => {
              if (reason || finished || paused) return;
              deadline = Date.now() + remaining;
              timer = setTimeout(() => cancel(new Error(message)), remaining);
            };
            arm();
            return {
              cancel,
              check() { if (reason) throw reason; },
              wait(value) { return Promise.race([Promise.resolve(value), stopped]); },
              pause() {
                if (reason || finished || paused) return;
                remaining = Math.max(0, deadline - Date.now());
                paused = true;
                clearTimeout(timer);
              },
              resume() {
                if (reason || finished || !paused) return;
                paused = false;
                arm();
              },
              finish() { finished = true; clearTimeout(timer); }
            };
          },
          release(task, worker) {
            // 通常は文書の破棄後にWorkerを閉じる。破棄が停止しても期限で終了する。
            return new Promise(resolve => {
              let done = false;
              const finish = () => {
                if (done) return;
                done = true;
                clearTimeout(timer);
                try { if (worker) window.disposePdfWorker(worker); } catch (e) {}
                resolve();
              };
              const timer = setTimeout(finish, PdfAsync.CLEANUP_MS);
              try { Promise.resolve(task && task.destroy()).then(finish, finish); }
              catch (e) { finish(); }
            });
          }
        };
        const PdfPane = {
          session: null,
          resizeTimer: null,
          zoomTimer: null,
          drag: null,
          host: document.getElementById('view-pdf'),
          stage: document.getElementById('pdf-stage'),
          note: document.getElementById('pdf-note'),
          current(s) { return PdfPane.session === s && !s.closed && !isPreviewStale(s.token); },
          release(s) {
            if (s.openOperation) s.openOperation.cancel();
            if (s.renderOperation) s.renderOperation.cancel();
            if (s.renderTask) { try { s.renderTask.cancel(); } catch (e) {} }
            const task = s.loadingTask, worker = s.worker;
            s.loadingTask = s.worker = s.pdf = null;
            return PdfAsync.release(task, worker);
          },
          dispose() {
            const s = PdfPane.session;
            PdfPane.session = null;
            PdfPane.endDrag();
            clearTimeout(PdfPane.zoomTimer);
            clearTimeout(PdfPane.resizeTimer);
            PdfPane.host.style.display = 'none';
            document.getElementById('pdf-native').removeAttribute('href');
            if (s && s.buf && s.buf.canvas) { s.buf.canvas.width = s.buf.canvas.height = 0; s.buf = null; }   // 0.235
            if (!s || s.closed) return;
            s.closed = true;
            ++s.request;
            PdfPane.release(s);
            PdfPane.dropView();
          },
          // =============================================================================
          // 【追加 0.235】見えている範囲だけを、画面の画素ちょうどで描く (PDF表示のぼやけ対策_0233.md の案 A)
          //   PdfPane.view … 表示領域いっぱいの canvas (画素数 = 画面の画素。devicePixelContentBox で測る)
          //   s.buf … PDFium が描いた絵。ページ全体を pw×ph 画素 (回転 rot 度の向き) で描いたときの
          //           (x, y) から w×h の部分。ページの見え方 (s.scale・s.tx・s.ty・s.rot) が変わったら、
          //           paint() がこの絵を置き直す。倍率と向きが同じなら整数の画素ずつずらすだけなので
          //           ぼやけない。足りない所が見えたら描き足しを頼む (schedule)。
          // =============================================================================
          view: null,
          dropView() {
            const v = PdfPane.view;
            PdfPane.view = null;
            if (v) { try { v.ro.disconnect(); } catch (e) {} v.canvas.width = v.canvas.height = 0; }
            PdfPane.stage.replaceChildren();
          },
          // 表示用の canvas を用意し、画面の画素数が分かるまで待つ (最初の ResizeObserver の知らせ)
          ensureView() {
            let v = PdfPane.view;
            if (v && v.canvas.isConnected) return v.ready;
            if (v) PdfPane.dropView();
            const c = document.createElement('canvas');
            c.setAttribute('role', 'img');
            c.setAttribute('aria-label', 'PDF');
            PdfPane.stage.replaceChildren(c);
            v = PdfPane.view = { canvas: c, ctx: c.getContext('2d'), cssW: 0, cssH: 0, dev: null, ro: null, ready: null };
            let first = null;
            v.ready = new Promise(res => { first = res; setTimeout(res, 250); });
            const onSize = (entries) => {
              const e = entries[entries.length - 1];
              const d = e.devicePixelContentBoxSize && e.devicePixelContentBoxSize[0];
              const r = c.getBoundingClientRect();
              v.dev = d ? { w: d.inlineSize, h: d.blockSize, cssW: r.width, cssH: r.height } : null;
              const before = { w: v.cssW, h: v.cssH, dw: c.width, dh: c.height };
              PdfPane.syncView();
              first();
              const s = PdfPane.session;
              if (!s || !s.pdf || !PdfPane.current(s) || PdfPane.view !== v) return;
              if (before.dw === c.width && before.dh === c.height && before.w === v.cssW && before.h === v.cssH) return;
              // 合わせ表示で表示領域の大きさが変わったときは、下の pdfResizeObserver が合わせ直す
              const cssChanged = Math.abs(before.w - v.cssW) > 0.01 || Math.abs(before.h - v.cssH) > 0.01;
              PdfPane.paint(s, { schedule: !(s.fitMode && cssChanged) });
            };
            PdfPane.watchDpr();
            try { v.ro = new ResizeObserver(onSize); v.ro.observe(c, { box: 'device-pixel-content-box' }); }
            catch (e) { v.ro = new ResizeObserver(onSize); v.ro.observe(c); }   // devicePixelContentBox の無いブラウザ
            PdfPane.syncView();
            return v.ready;
          },
          // 画面の拡大率 (devicePixelRatio) の変化を見張る。ResizeObserver が知らせないブラウザのための予備
          dprWatched: false,
          watchDpr() {
            if (PdfPane.dprWatched || !window.matchMedia) return;
            PdfPane.dprWatched = true;
            const arm = () => {
              let mq;
              try { mq = window.matchMedia('(resolution: ' + (window.devicePixelRatio || 1) + 'dppx)'); } catch (e) { return; }
              const on = () => {
                mq.removeEventListener('change', on);
                arm();
                const s = PdfPane.session;
                if (!PdfPane.view || !s || !s.pdf || !PdfPane.current(s)) return;
                PdfPane.syncView();
                PdfPane.paint(s);
              };
              mq.addEventListener('change', on);
            };
            arm();
          },
          // canvas の画素数を、画面の画素数に合わせる
          syncView() {
            const v = PdfPane.view;
            if (!v) return;
            const c = v.canvas, r = c.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
            const near = (a, b) => Math.abs(a - b) < 0.01;
            let dw, dh;
            // devicePixelContentBox は、CSS の大きさ × devicePixelRatio と 2 画素以上違えば使わない
            // (画面の拡大率を真似る試験用のブラウザなどで、CSS の大きさのまま返すことがある)
            if (v.dev && near(v.dev.cssW, r.width) && near(v.dev.cssH, r.height) &&
                Math.abs(v.dev.w - r.width * dpr) < 2 && Math.abs(v.dev.h - r.height * dpr) < 2) { dw = v.dev.w; dh = v.dev.h; }
            else { dw = Math.round(r.width * dpr); dh = Math.round(r.height * dpr); }
            if (c.width !== dw) c.width = dw;
            if (c.height !== dh) c.height = dh;
            v.cssW = r.width; v.cssH = r.height;
          },
          // ページ (寸法 base pt、倍率 scale) を今の表示に置いたときの、canvas の画素での位置と大きさ
          geometry(s, base, scale) {
            const v = PdfPane.view;
            if (!v || !(v.cssW > 0) || !(v.cssH > 0) || !v.canvas.width || !v.canvas.height) return null;
            const devW = v.canvas.width, devH = v.canvas.height;
            const kx = devW / v.cssW, ky = devH / v.cssH;
            const odd = (s.rot || 0) % 180 !== 0;
            const dw = (odd ? base.height : base.width) * scale, dh = (odd ? base.width : base.height) * scale;
            const pw = Math.max(1, Math.round(dw * kx)), ph = Math.max(1, Math.round(dh * ky));
            const x0 = Math.round((v.cssW / 2 + s.tx) * kx - pw / 2), y0 = Math.round((v.cssH / 2 + s.ty) * ky - ph / 2);
            return { kx, ky, pw, ph, x0, y0, devW, devH };
          },
          // 見えているページの部分 (ページの左上からの画素)。見えていなければ null
          visible(g) {
            const x = Math.max(0, -g.x0), y = Math.max(0, -g.y0);
            const x1 = Math.min(g.pw, g.devW - g.x0), y1 = Math.min(g.ph, g.devH - g.y0);
            return x1 > x && y1 > y ? { x, y, x1, y1 } : null;
          },
          // PDFium に頼む部分。見えている範囲の上下左右に 1/4 画面 (512 画素まで) ずつ足し、ページの中に収める
          region(g) {
            const vis = PdfPane.visible(g);
            if (!vis) return null;
            const m = Math.min(512, Math.round(Math.max(g.devW, g.devH) / 4));
            const x = Math.max(0, vis.x - m), y = Math.max(0, vis.y - m);
            const x1 = Math.min(g.pw, vis.x1 + m), y1 = Math.min(g.ph, vis.y1 + m);
            return { x, y, w: x1 - x, h: y1 - y };
          },
          // 今のページの幅 (CSS px、回したあとの向き)。指の横スワイプの判定に使う
          pageCssWidth(s) {
            if (!s || !s.base) return 0;
            return ((s.rot || 0) % 180 !== 0 ? s.base.height : s.base.width) * s.scale;
          },
          // 今の見え方で描く。描いた絵が足りなければ (倍率・向きが違う、見えていない所がある) 描き足しを頼む
          paint(s, opts = {}) {
            const v = PdfPane.view;
            if (!v || !s || PdfPane.session !== s) return;
            const ctx = v.ctx, W = v.canvas.width, H = v.canvas.height;
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.clearRect(0, 0, W, H);
            if (!s.base) return;
            const g = PdfPane.geometry(s, s.base, s.scale);
            if (!g) return;
            const rot = s.rot || 0, k = g.kx;
            // ページの影と地 (0.234 までの box-shadow: 0 2px 8px #222 に合わせる)
            ctx.save();
            ctx.shadowColor = '#222'; ctx.shadowBlur = 8 * k; ctx.shadowOffsetY = 2 * k;
            ctx.fillStyle = '#fff';
            ctx.fillRect(g.x0, g.y0, g.pw, g.ph);
            ctx.restore();
            const b = s.buf;
            let exact = false;
            if (b && b.canvas && b.w > 0 && b.h > 0) {
              if (b.rot === rot && b.pw === g.pw && b.ph === g.ph) {
                ctx.imageSmoothingEnabled = false;
                ctx.drawImage(b.canvas, g.x0 + b.x, g.y0 + b.y);   // 整数の画素ずつずらすだけ
                exact = true;
              } else {
                // 拡大・縮小や回転の途中: 前の絵を伸ばし・回して見せる (止まったら描き直す)
                const d = ((rot - b.rot) % 360 + 360) % 360;
                const r = g.pw / (d % 180 !== 0 ? b.ph : b.pw);
                ctx.save();
                ctx.imageSmoothingEnabled = true;
                ctx.translate(g.x0 + g.pw / 2, g.y0 + g.ph / 2);
                ctx.rotate(d * Math.PI / 180);
                ctx.scale(r, r);
                ctx.drawImage(b.canvas, b.x - b.pw / 2, b.y - b.ph / 2);
                ctx.restore();
              }
            }
            if (opts.schedule === false) return;
            let covered = exact;
            if (exact) {
              const vis = PdfPane.visible(g);
              covered = !vis || (b.x <= vis.x && b.y <= vis.y && b.x + b.w >= vis.x1 && b.y + b.h >= vis.y1);
            } else if (!PdfPane.visible(g)) covered = true;
            // 【変更 0.239】失敗したのと全く同じ頼み方になるときだけ頼まない (R2)。動かせば 1 回だけ試す
            // 【追加 0.240】安全網: 自動の描き直しが続けて 3 回失敗したら、利用者が操作するまで頼まない
            if (!covered && (s.autoFails || 0) >= 3) return;
            // 【変更 0.240】失敗したのが表示中のページなら、読み込みの失敗はもう頼まず、描画の失敗は
            // 全く同じ頼み方のときだけ頼まない。比べる頼み方は render() と同じ plan() で作る (R1・R2)
            if (!covered && s.failed && s.failed.index === s.requestedIndex) {
              if (s.failed.phase === 'page') return;
              const next = PdfPane.plan(s, s.base);
              if (next.region && PdfPane.requestKey(s.requestedIndex, next.g, rot, next.region) === s.failed.key) return;
            }
            if (!covered) PdfPane.schedule(s);
          },
          // 【追加 0.239】描画の頼み方の見分け (ページ・ページの画素数・向き・描く四角)
          // 【追加 0.240】次に頼む描画 (合わせ倍率・ページの置き方・描く四角)。render() と paint() で共用する
          plan(s, base) {
            const w = Math.max(100, PdfPane.stage.clientWidth - 32);
            const h = Math.max(100, PdfPane.stage.clientHeight - 32);
            const odd = (s.rot || 0) % 180 !== 0;
            const bw = odd ? base.height : base.width, bh = odd ? base.width : base.height;
            const fitScale = s.fitMode ? (s.fitMode === 'width' ? w / bw :
              s.fitMode === 'height' ? h / bh : Math.min(w / bw, h / bh)) : null;
            const drawScale = fitScale !== null ? fitScale : s.scale;
            const g = PdfPane.geometry(s, base, drawScale);
            return { fitScale, drawScale, g, region: g && PdfPane.region(g) };
          },
          requestKey(index, g, rot, r) { return [index, g.pw, g.ph, rot, r.x, r.y, r.w, r.h].join(','); },
          // 描き足し・描き直しを頼む。動かしている間は待ち、止まって 0.12 秒で描く。
          // 描いている最中は頼まない (描き終えた paint() がもう一度確かめる)
          schedule(s) {
            if (s.renderOperation) return;
            clearTimeout(PdfPane.zoomTimer);
            PdfPane.zoomTimer = setTimeout(() => {
              if (PdfPane.current(s) && s.pdf) PdfPane.render(s, s.requestedIndex, { keepError: true });
            }, 120);
          },
          fail(s, error) {
            if (!PdfPane.current(s)) return;
            PdfPane.release(s);
            const why = error && error.message ? error.message : '原因を確認できませんでした。';
            // 手動のパスワード取消では、利用者の意図に反して別方式を開かない。
            if (error && error.name !== 'PasswordCancelledError' &&
                PdfDisplay.fallback('native', s.token, 'PDFiumで表示できませんでした: ' + why)) return;
            PageBar.hide();
            PdfPane.host.classList.add('pdf-notice');
            PdfPane.note.textContent = 'PDFを表示できませんでした。' + why +
              (PdfDisplay.nativeAvailable()
                ? ' ツールバーで表示方式を選び直すか、標準PDFビューワで開いてください。'
                : ' この環境では標準PDFビューワも無効です。');
            updateNavState();
          },
          async load(fileData, token) {
            PdfPane.dispose();
            const s = { token, fileData, request: 0, index: 0, requestedIndex: 0, scale: 1,
              fitMode: PdfPane.defaultFit(), tx: 0, ty: 0, rot: 0, closed: false, pdf: null, worker: null,   // 【変更 0.194】縦長の画面は幅に合わせる
              loadingTask: null, renderTask: null, tail: Promise.resolve(),
              openOperation: null, renderOperation: null, shown: false, pageError: null,
              clearPageErrorOnSuccess: false };
            PdfPane.session = s;
            PdfPane.host.style.display = 'flex';
            PdfPane.host.classList.add('pdf-notice');
            PdfPane.note.textContent = 'PDFを読み込み中…';
            const nativeLink = document.getElementById('pdf-native');
            nativeLink.hidden = !PdfDisplay.nativeAvailable();
            if (!nativeLink.hidden) nativeLink.href = AppState.previewUrl;
            const url = AppState.previewUrl;
            const operation = s.openOperation = PdfAsync.operation(PdfAsync.OPEN_MS,
              'PDFの読み込みが30秒以内に終わりませんでした。');
            try {
              await operation.wait(window.ensurePdfJs());
              operation.check();
              if (!PdfPane.current(s)) return;
              if (!window.pdfjsLib) throw new Error('PDF描画ライブラリを読み込めませんでした。');
              s.worker = window.createPdfWorker();
              if (!s.worker) throw new Error('PDFの処理を開始できませんでした。');
              s.loadingTask = window.pdfjsLib.getDocument({
                url, worker: s.worker, isEvalSupported: false,
                cMapPacked: true, CMapReaderFactory: window.PdfCMapReaderFactory
              });
              // 【変更 0.212】取り消すときも updatePassword(null) で読み込み役に知らせる (コードレビュー_0209 の M4)。
              // 0.211 までは知らせずに先へ進み、読み込み役の中の待ちが PDF の中身を抱えたまま残っていた。
              s.loadingTask.onPassword = (updatePassword, reason) => {
                if (!PdfPane.current(s)) { updatePassword(null); return; }
                try {
                  operation.check();
                  // 利用者の入力待ちは読み込み時間に数えない。再入力でも残り時間を維持。
                  operation.pause();
                  let password;
                  try {
                    password = window.prompt(reason === 2 ? 'パスワードが違います。PDFのパスワードを入力してください。' : 'PDFのパスワードを入力してください。');
                  } finally { operation.resume(); }
                  if (password !== null && PdfPane.current(s)) updatePassword(password);
                  else {
                    operation.cancel(Object.assign(new Error('パスワード入力をキャンセルしました。'), { name: 'PasswordCancelledError' }));
                    updatePassword(null);
                  }
                } catch (e) { operation.cancel(e); try { updatePassword(null); } catch (e2) {} }
              };
              const pdf = await operation.wait(s.loadingTask.promise);
              operation.check();
              if (!PdfPane.current(s)) return;
              s.pdf = pdf;
              operation.finish();
              s.openOperation = null;
              await PdfPane.render(s, 0);
            } catch (err) {
              if (PdfPane.current(s)) PdfPane.fail(s, err);
            } finally {
              operation.finish();
              if (s.openOperation === operation) s.openOperation = null;
            }
          },
          // 【変更 0.166】ページの失敗の案内 (s.pageError) の扱いを codex 版に揃えた。
          // opts.keepError は、利用者の操作ではなく画面の大きさの変化で描き直すとき
          // (ResizeObserver) に立てる。自動の描き直しでは案内を消さず、利用者の操作
          // による描画が済んだときに消す (ここまでは 0.160 から同じ)。
          // 0.164 までは、この区別を「その回の描画が自動かどうか」だけで見ていた。
          // 利用者の操作 (再試行・ページ送り・拡大) の描画が終わる前に自動の描き直しが
          // 割り込むと、利用者の描画は取り消され、自動の描き直しが成功しても案内が
          // 残っていた。利用者の操作で描くときは「成功したら案内を消す」意図を
          // s.clearPageErrorOnSuccess に残し、割り込んだ自動の描き直しが引き継ぐ。
          // 意図は、描画の成功か、新しい失敗で片づける。
          render(s, index, opts = {}) {
            if (!PdfPane.current(s) || !s.pdf) return Promise.resolve();
            if (!opts.keepError) s.clearPageErrorOnSuccess = true;
            if (!opts.keepError) s.autoFails = 0;   // 【追加 0.240】利用者の操作で描くときは、安全網の数を戻す
            s.requestedIndex = index;
            const request = ++s.request;
            const stale = () => !PdfPane.current(s) || request !== s.request;
            if (s.renderOperation) s.renderOperation.cancel();
            if (s.renderTask) { try { s.renderTask.cancel(); } catch (e) {} }
            const run = async () => {
              if (stale()) return;
              // 【変更 0.240】失敗は段階付きで覚える (コードレビュー_0239 の R1)
              let page, canvas, renderTask, failed = { phase: 'page', index };
              // 描き終えても残す案内。自動の描き直しで、引き継ぐ意図が無いときだけ。
              const retainedError = opts.keepError && !s.clearPageErrorOnSuccess ? s.pageError : null;
              const operation = s.renderOperation = PdfAsync.operation(PdfAsync.RENDER_MS,
                'PDFページの描画が30秒以内に終わりませんでした。');
              try {
                PdfPane.host.classList.add('pdf-notice');
                PdfPane.note.textContent = retainedError || 'ページを描画中…';
                page = await operation.wait(s.pdf.getPage(index + 1));
                operation.check();
                if (stale()) return;
                const base = page.getViewport({ scale: 1 });
                if (!(base.width > 0 && base.height > 0 && Number.isFinite(base.width) && Number.isFinite(base.height))) {
                  throw new Error('PDFページ寸法が不正です。');
                }
                await PdfPane.ensureView();   // 【追加 0.235】画面の画素数が分かってから描く
                if (stale()) return;
                PdfPane.syncView();
                // 【変更 0.240】合わせ倍率・位置・描く四角は PdfPane.plan() で計算する (paint() の比較と同じ計算)
                // 【変更 0.160】合わせ表示の倍率は、描き終えるまで s.scale に書かない。
                // 0.159 までは描く前に書いていたため、寸法の違うページへ送って描画に
                // 失敗すると、画面に残った前のページと s.scale が食い違い、次の
                // ドラッグや拡大で前のページが別の大きさに跳んでいた。
                // 【変更 0.213】回しているとき (90・270 度) は、ページの幅と高さを入れ替えて合わせる
                const { fitScale, drawScale, g, region } = PdfPane.plan(s, base);   // 0.240
                // 【変更 0.235】ページ全体の絵 (1,600 万画素まで) をやめ、見えている範囲だけを画面の画素ちょうどで描く。
                // 描いている間にドラッグされても、絵はページの左上からの位置で持つので、そのまま使える。
                // 【変更 0.239】今の位置 (s.tx・s.ty) で計算する。0.235 は合わせ表示のとき 0 に置き換えていたので、
                // 合わせ表示のままドラッグすると動かす前の真ん中を描き続けた (コードレビュー_0235 の R1)。
                // 真ん中に戻すのは fit() が合わせ直すときだけ
                if (region) failed = { phase: 'region', index, key: PdfPane.requestKey(index, g, s.rot || 0, region) };
                if (region) {
                  canvas = document.createElement('canvas');
                  canvas.width = region.w;
                  canvas.height = region.h;
                  renderTask = s.renderTask = page.renderRegion({ canvasContext: canvas.getContext('2d'),
                    x: region.x, y: region.y, width: region.w, height: region.h,
                    pageWidth: g.pw, pageHeight: g.ph, rotate: (s.rot || 0) / 90 });
                  await operation.wait(renderTask.promise);
                  operation.check();
                  if (stale()) return;
                }
                if (s.buf && s.buf.canvas && s.buf.canvas !== canvas) s.buf.canvas.width = s.buf.canvas.height = 0;
                s.buf = { canvas: region ? canvas : null, x: region ? region.x : 0, y: region ? region.y : 0,
                  w: region ? region.w : 0, h: region ? region.h : 0, pw: g ? g.pw : 0, ph: g ? g.ph : 0, rot: s.rot || 0 };
                s.base = { width: base.width, height: base.height };
                s.failed = null;
                s.autoFails = 0;
                if (PdfPane.view) PdfPane.view.canvas.setAttribute('aria-label', 'PDF ' + (index + 1) + 'ページ');
                canvas = null;
                // 描き終えたので合わせ表示の倍率を確定する。描いている間に利用者が
                // 拡大縮小した (fitMode が外れた) ときは、その倍率を上書きしない。
                if (fitScale !== null && s.fitMode) s.scale = drawScale;
                const changedPage = s.index !== index;
                s.index = index;
                s.shown = true;   // 【追加 0.160】1 ページでも出せたか (下の catch を参照)
                // 自動の描き直しでは、読まれる前に失敗の案内を消さない。
                s.pageError = retainedError || null;
                s.clearPageErrorOnSuccess = false;
                PdfPane.host.classList.toggle('pdf-notice', !!s.pageError);
                PdfPane.applyTransform(s);
                PdfPane.note.textContent = s.pageError || (index + 1) + ' / ' + s.pdf.numPages + ' ページ · ' + Math.round(s.scale * 100) + '%';
                if (!s.pageSource) s.pageSource = { count: () => s.pdf ? s.pdf.numPages : 0,
                  index: () => s.index, label: i => (i + 1) + ' ページ',
                  go: i => { if (PdfPane.current(s) && s.pdf && i >= 0 && i < s.pdf.numPages) PdfPane.render(s, i); } };
                if (PageBar.src !== s.pageSource) PageBar.attach(s.pageSource);
                else if (changedPage) PageBar.update();
              } catch (err) {
                if (renderTask) { try { renderTask.cancel(); } catch (e) {} }
                if (stale() || err.name === 'RenderingCancelledException') {
                  // 新しい描画に置き換わっただけ。何もしない。
                } else if (!s.shown || err.name === 'PdfEngineHung') {
                  // 【変更 0.200】描画エンジンが止まって起こし直した PDF は、もう PDFium では描けないので、
                  // 1 ページ目が出る前と同じく標準PDF表示へ切り替える。
                  s.clearPageErrorOnSuccess = false;
                  PdfPane.fail(s, err);
                } else {
                  // 【変更 0.160】すでにページを出せている文書では、1 ページの失敗
                  // (壊れたページへの送り、重い図面の拡大で描画が 30 秒を超えた等)
                  // で文書ごと手放さない。codex 0.159 はここでも fail() を呼び、
                  // 開いている文書を捨てて標準PDFへ切り替えていた (見ていた位置も
                  // 失われる)。直前のページを出したまま理由を添え、ページ送りや
                  // 拡大はそのまま続けられるようにする。次の描き直しは表示中の
                  // ページに対して行う (失敗したページを描き直し続けない)。
                  // 【変更 0.166】描いている間に変わった倍率を、残したページにも
                  // 当て直す (codex 版から)。
                  s.clearPageErrorOnSuccess = false;
                  s.requestedIndex = s.index;
                  // 【変更 0.239】失敗した頼み方だけを覚え、paint() からの同じ頼み直しをしない。0.235 は真偽値で
                  // 描き足しを一切止めていたので、ページ送りの失敗の後、表示中のページの描き足しまで止まった (R2)
                  s.failed = failed;
                  if (opts.keepError) s.autoFails = (s.autoFails || 0) + 1;   // 【追加 0.240】安全網
                  PdfPane.applyTransform(s);
                  s.pageError = (index + 1) + ' ページを表示できませんでした。' +
                    (err && err.message ? err.message : '') + ' 表示中は ' + (s.index + 1) + ' ページです。';
                  PdfPane.host.classList.add('pdf-notice');
                  PdfPane.note.textContent = s.pageError;
                  console.error('PDF page:', err);
                }
              } finally {
                operation.finish();
                if (s.renderOperation === operation) s.renderOperation = null;
                if (s.renderTask === renderTask) s.renderTask = null;
                if (canvas) canvas.width = canvas.height = 0;
                // 【追加 0.235】描いている間に動かされて、まだ足りない所が見えていれば描き足しを頼む
                if (!stale() && !s.renderOperation && s.base) PdfPane.paint(s);
                try { if (page) page.cleanup(); } catch (e) {}
              }
            };
            s.tail = s.tail.then(run, run);
            return s.tail;
          },
          fit(mode) {
            const s = PdfPane.session;
            if (s && s.pdf) { clearTimeout(PdfPane.zoomTimer); s.tx = s.ty = 0; s.fitMode = mode; PdfPane.render(s, s.requestedIndex); }
          },
          // 【追加 0.194】開いたときの合わせ方。縦長の表示領域 (縦置きのタブレットなど) では
          // ページ全体に合わせると文字が小さくなるので、幅に合わせて縦に送って読む。
          defaultFit() {
            const st = PdfPane.stage;
            const w = st ? st.clientWidth : 0, h = st ? st.clientHeight : 0;
            return (w > 0 && h > 0 && w < h * 0.85) ? 'width' : 'both';
          },
          // 【変更 0.235】CSS の transform で canvas を動かすのをやめ、canvas の中に描き直す (paint)
          applyTransform(s) {
            PdfPane.paint(s);
          },
          // 【追加 0.213】90 度ずつ回す (d = 90 で右へ、-90 で左へ)。ページを送っても向きは保つ。
          // 回したら全体に合わせて描き直す (描く画素の数は回す前と同じ)
          rotateBy(d) {
            const s = PdfPane.session;
            if (!s || !s.pdf || !PdfPane.current(s)) return;
            s.rot = ((((s.rot || 0) + d) % 360) + 360) % 360;
            PdfPane.applyTransform(s);
            PdfPane.fit('both');
          },
          endDrag() {
            const drag = PdfPane.drag;
            PdfPane.drag = null;
            PdfPane.stage.classList.remove('is-dragging');
            if (drag && PdfPane.stage.hasPointerCapture(drag.id)) PdfPane.stage.releasePointerCapture(drag.id);
          },
          zoom(factor, x = 0, y = 0) {
            const s = PdfPane.session;
            if (!s || !s.pdf || !PdfPane.current(s)) return;
            const next = Math.max(0.05, Math.min(8, s.scale * factor));
            const ratio = next / s.scale;
            s.tx = x - (x - s.tx) * ratio;
            s.ty = y - (y - s.ty) * ratio;
            s.scale = next;
            s.fitMode = null;
            PdfPane.applyTransform(s);
            // ホイール連打中は表示変換だけを即時反映し、停止後に鮮明に再描画する。
            clearTimeout(PdfPane.zoomTimer);
            PdfPane.zoomTimer = setTimeout(() => {
              if (PdfPane.current(s)) PdfPane.render(s, s.requestedIndex);
            }, 100);
          },
          actual() {
            const s = PdfPane.session;
            if (s && s.pdf) { clearTimeout(PdfPane.zoomTimer); s.tx = s.ty = 0; s.fitMode = null; s.scale = 1; PdfPane.render(s, s.requestedIndex); }
          }
        };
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
        const pdfResizeObserver = new ResizeObserver(() => {
          clearTimeout(PdfPane.resizeTimer);
          const s = PdfPane.session;
          if (s && s.pdf && s.fitMode) PdfPane.resizeTimer = setTimeout(() => {
            if (PdfPane.current(s)) PdfPane.render(s, s.requestedIndex, { keepError: true });   // 【変更 0.166】
          }, 150);
        });
        pdfResizeObserver.observe(PdfPane.stage);
        // 【追加 0.187】ネットから日本語の書体 (明朝・太字) が届いたら、表示中のページを描き直す。
        // 文書は読み込み役 (qd-pdfium-loader) が開き直してあるので、ページを描くだけでよい。
        window.addEventListener('qd-pdfium-fonts', () => {
          const s = PdfPane.session;
          if (s && s.pdf && PdfPane.current(s)) PdfPane.render(s, s.requestedIndex, { keepError: true });
        });


        const PdfFocus = {
          handed: false, timer: null, steals: 0, since: 0,
          enabled() { return document.getElementById('pdf-key-priority').checked && document.getElementById('view-native').style.display === 'flex'; },
          reclaim() {
            if (!PdfFocus.enabled() || PdfFocus.handed || !document.hasFocus()) return;
            const frame = document.getElementById('view-doc');
            if (document.activeElement !== frame) return;
            const now = Date.now();
            if (now - PdfFocus.since >= 1000) { PdfFocus.since = now; PdfFocus.steals = 0; }
            if (++PdfFocus.steals > 5) return;
            frame.blur();
            const pane = document.getElementById('content-pane');
            pane.setAttribute('tabindex', '-1'); pane.focus({ preventScroll: true });
          },
          schedule() { clearTimeout(PdfFocus.timer); PdfFocus.timer = setTimeout(PdfFocus.reclaim, 0); }
        };
        window.addEventListener('blur', PdfFocus.schedule);
        document.getElementById('view-doc').addEventListener('focus', PdfFocus.schedule);
        const PDF_KEY_PRIORITY_KEY = 'edeliv-pdf-key-priority';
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
        const PdfDisplay = {
          KEY: 'edeliv-pdf-display',
          mode: 'pdfjs', activeMode: null, attempt: null,
          isPdf(f) { return !!(f && f.file && /\.pdf$/i.test(f.name)); },
          nativeAvailable() { return navigator.pdfViewerEnabled !== false; },
          init() {
            try {
              const current = localStorage.getItem(PdfDisplay.KEY);
              if (current === 'native' || current === 'pdfjs') PdfDisplay.mode = current;
              else {
                const legacy = localStorage.getItem('edeliv-viewer-pdf-mode');
                if (legacy === 'builtin' || legacy === 'pdfjs') {
                  PdfDisplay.mode = legacy === 'builtin' ? 'native' : 'pdfjs';
                  localStorage.setItem(PdfDisplay.KEY, PdfDisplay.mode);
                }
              }
            } catch (e) {} // 保存不可の環境でも現在のセッションは使える。
          },
          begin(fileData, options = {}) {
            if (!PdfDisplay.isPdf(fileData)) {
              PdfDisplay.activeMode = null;
              PdfDisplay.attempt = null;
              return;
            }
            const inherited = options.pdfAttempt;
            PdfDisplay.attempt = inherited && inherited.file === fileData.file
              ? inherited : { file: fileData.file, tried: new Set() };
            PdfDisplay.activeMode = options.pdfMode || PdfDisplay.mode;
            PdfDisplay.attempt.tried.add(PdfDisplay.activeMode);
          },
          update() {
            const visible = PdfDisplay.isPdf(AppState.files[AppState.currentIndex]);
            const mode = PdfDisplay.activeMode || PdfDisplay.mode;
            document.getElementById('tb-pdf-mode').hidden = !visible;
            document.getElementById('tb-pdf-js').setAttribute('aria-pressed', String(mode === 'pdfjs'));
            document.getElementById('tb-pdf-native').setAttribute('aria-pressed', String(mode === 'native'));
          },
          select(mode) {
            if (!['pdfjs', 'native'].includes(mode)) return;
            PdfDisplay.mode = mode;
            try { localStorage.setItem(PdfDisplay.KEY, mode); } catch (e) {}
            if (PdfDisplay.isPdf(AppState.files[AppState.currentIndex])) showPreview(AppState.currentIndex, { force: true });
            else PdfDisplay.update();
          },
          fallback(mode, token, reason) {
            const attempt = PdfDisplay.attempt;
            const fileData = AppState.files[AppState.currentIndex];
            if (isPreviewStale(token) || !attempt || !fileData || attempt.file !== fileData.file ||
                attempt.tried.has(mode) || (mode === 'native' && !PdfDisplay.nativeAvailable())) return false;
            attempt.tried.add(mode);
            showToast(reason + (mode === 'native' ? ' 標準PDFで表示を試みます。' : ' PDFiumで表示を試みます。'), 'warn');
            // 保存した選択は変えず、同じ表示の救済では各方式を1回だけ試す。
            showPreview(AppState.currentIndex, { force: true, pdfAttempt: attempt, pdfMode: mode });
            return true;
          }
        };
        PdfDisplay.init();
        document.getElementById('tb-pdf-js').addEventListener('click', () => PdfDisplay.select('pdfjs'));
        document.getElementById('tb-pdf-native').addEventListener('click', () => PdfDisplay.select('native'));
        function showUnsupported(message = '電子成果品ビューワは、このファイル形式のプレビューに対応していません。') {
          document.getElementById('unsupported-main').textContent = message;
          document.getElementById('view-unsupported').style.display = 'flex';
        }
        // =================================================================================================
        // 【追加 0.178】外部ライブラリ @silurus/ooxml (xlsx・docx・pptx の表示) の読み込み役
        //
        // ライブラリは ES モジュール + wasm で配られていて、そのままでは file:// で開いた
        // ページから import できない (モジュールの読み込みと wasm の取得が file:// を
        // 受け付けない)。そこで、同じフォルダの qolede-ooxml/ に「モジュールの本文を
        // 文字列として持つ普通の JS」(qd-ooxml-*.js) を置き、ここで Blob URL にしてから
        // import する。モジュール同士の参照先は変換のときに「@@QD:名前@@」という印に
        // してあるので、Blob URL を作るときに差し替える (依存先から順に作る)。
        //   ・qd-ooxml-common.js は 3 形式で共通の部品、-docx / -xlsx / -pptx は形式ごと。
        //     開いた形式の分だけ読む (Word を開かなければ Word の部品は読まない)。
        //   ・同梱していない部品 (描画を Worker で行う方式の部品) は、読み込もうとしたら
        //     例外を出す小さな代わりのモジュールにする (既定の使い方では読まれない)。
        // =================================================================================================
        const OoxmlLib = {
          DIR: 'qolede-ooxml-0.88.0.claudecode/',
          scripts: new Map(),
          urls: new Map(),
          files() { return self.QdOoxmlFiles || {}; },
          // 【追加 0.184】HTML に埋め込んだライブラリ (id="qd-ooxml-pack") を展開して QdOoxmlFiles にする。
          // 中身: [見出しの長さ 4 バイト][見出し JSON {名前: {t, o, n}}][部品の本文をつなげたもの] を gzip → base64。
          packed: null,
          unpack() {
            if (!OoxmlLib.packed) {
              OoxmlLib.packed = (async () => {
                const el = document.getElementById('qd-ooxml-pack');
                const b64 = el.textContent.replace(/\s+/g, '');
                const bin = atob(b64);
                const gz = new Uint8Array(bin.length);
                for (let i = 0; i < bin.length; i++) gz[i] = bin.charCodeAt(i);
                if (typeof DecompressionStream === 'undefined') throw new Error('このブラウザでは同梱のライブラリを展開できません (DecompressionStream がありません)。');
                const u8 = new Uint8Array(await new Response(new Blob([gz]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
                const hl = u8[0] | (u8[1] << 8) | (u8[2] << 16) | (u8[3] << 24);
                const head = JSON.parse(new TextDecoder().decode(u8.subarray(4, 4 + hl)));
                const base = 4 + hl;
                const dec = new TextDecoder();
                const toB64 = (b) => {
                  let out = '';
                  for (let i = 0; i < b.length; i += 0x8000) out += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
                  return btoa(out);
                };
                const files = {};
                for (const [name, e] of Object.entries(head)) {
                  const part = u8.subarray(base + e.o, base + e.o + e.n);
                  files[name] = { t: e.t, s: e.t === 'wasm' ? toB64(part) : dec.decode(part) };
                }
                self.QdOoxmlFiles = Object.assign(self.QdOoxmlFiles || {}, files);
                // 【変更 0.185】埋め込みの文字列 (約 5.6 MB) を捨てるのは、展開がうまくいってから。
                // 0.184 は展開の前に捨てていたので、途中で失敗すると 2 度目からは
                // 「フォルダが見つかりません」になり、やり直せなかった。
                el.textContent = '';
              })();
              OoxmlLib.packed.catch(() => { OoxmlLib.packed = null; });
            }
            return OoxmlLib.packed;
          },
          loadScript(part) {
            const packEl = document.getElementById('qd-ooxml-pack');
            if (packEl && (packEl.textContent.length > 0 || OoxmlLib.packed)) return OoxmlLib.unpack();
            if (!OoxmlLib.scripts.has(part)) {
              OoxmlLib.scripts.set(part, new Promise((resolve, reject) => {
                const s = document.createElement('script');
                s.src = OoxmlLib.DIR + 'qd-ooxml-' + part + '.js';
                s.async = true;
                s.onload = () => resolve();
                s.onerror = () => {
                  OoxmlLib.scripts.delete(part);
                  reject(new Error('ライブラリのファイル (' + OoxmlLib.DIR + 'qd-ooxml-' + part + '.js) が見つかりません。'));
                };
                document.head.appendChild(s);
              }));
            }
            return OoxmlLib.scripts.get(part);
          },
          url(name, depth = 0) {
            const hit = OoxmlLib.urls.get(name);
            if (hit) return hit;
            const f = OoxmlLib.files()[name];
            let blob;
            if (!f) {
              blob = new Blob(['throw new Error(' + JSON.stringify('Qolédé に同梱していない部品です: ' + name) + ');'], { type: 'text/javascript' });
            } else if (f.t === 'wasm') {
              // wasm は data: URL で渡す。ライブラリの解析用 Worker は data: URL なら
              // 取得 (fetch) せずにその場で読み込む。file:// のページから作った Worker は
              // Blob URL も file:// も取得できないため、この形にする。
              const u = 'data:application/wasm;base64,' + f.s;
              OoxmlLib.urls.set(name, u);
              f.s = '';
              return u;
            } else {
              if (depth > 64) throw new Error('ライブラリの部品の参照が深すぎます: ' + name);
              let src = f.s.replace(/@@QD:([^@"'`]+)@@/g, (m, n) => OoxmlLib.url(n, depth + 1));
              if (/^hyperlink-/.test(name)) src = OoxmlLib.guardLinks(src);
              blob = new Blob([src], { type: 'text/javascript' });
            }
            const u = URL.createObjectURL(blob);
            OoxmlLib.urls.set(name, u);
            if (f) f.s = '';          // 本文の文字列はもう要らない (メモリを返す)
            return u;
          },
          // 【追加 0.185】文書の中のリンク (Word・Excel・PowerPoint) で開いてよい先を絞る。
          // ライブラリは http・https・mailto・tel のほかに「スキームの無い値」も通して
          // window.open する。この HTML は file:// で開くので、"\\server\share" や
          // "//server/share" のような値は file://server/share になり、Windows では
          // ネットワーク上の共有 (UNC) へ繋ぎに行く (そのとき Windows のログオン情報の
          // 一部が相手に送られうる)。内蔵の読み取り (OfficeCore の safeUrl) と同じく、
          // スキームの無い値は開かないようにする。文書の中の「しおり」への移動は
          // 別の経路なので影響しない。
          // 置き換える箇所が見つからないとき (ライブラリの版が変わったとき) は何もしない。
          guardLinks(src) {
            const from = 'return n === null || t.includes(n) ? e : null;';
            if (src.indexOf(from) < 0) { console.warn('ooxml: リンクの制限を入れられませんでした'); return src; }
            return src.replace(from, 'return n !== null && t.includes(n) ? e : null;');
          },
          // kind: 'docx' | 'xlsx' | 'pptx' → そのモジュールの公開物 (DocxScrollViewer など)
          async module(kind) {
            await Promise.all([OoxmlLib.loadScript('common'), OoxmlLib.loadScript(kind)]);
            return await import(OoxmlLib.url(kind + '.mjs'));
          }
        };
        // =================================================================================================
        // 【追加 0.178】Excel・Word・PowerPoint の表示 (閲覧のみ)
        //
        // 2 つの読み取り方を併用する。
        //   ・新しい形式 (xlsx・docx・pptx): 外部ライブラリ @silurus/ooxml (同じフォルダの
        //     qolede-ooxml-*/ に置く。読み込み役は OoxmlLib)。Excel・Word と同じ割り付けで
        //     Canvas に描く。
        //   ・古い形式 (xls・doc): ライブラリは読めないので、内蔵の読み取り OfficeCore
        //     (別の script 要素 office-core) で表として / 用紙の形で描く。
        //   ・ライブラリのフォルダが無い・ライブラリで開けなかった xlsx・docx は、内蔵の
        //     読み取りで「簡易表示」する (pptx は内蔵の読み取りが無いので案内だけ出す)。
        // ここは右ペインへの出し入れ・シートの切り替え (内蔵の表示のみ。ライブラリの Excel は
        // 自前のシート見出しを持つ)・拡大縮小を受け持つ。
        // =================================================================================================
        const OfficeView = {
          el: null,
          doc: null,          // 内蔵の読み取りの結果
          lib: null,          // ライブラリの表示 { kind, viewer }
          file: null,
          content: null,
          sheet: null,
          sheetIndex: 0,
          zoom: 1,
          seq: 0,
          // 属性パネル・ステータスバー向けに、読み取った概要を File ごとに控える
          infoCache: new WeakMap(),
          init() {
            OfficeView.el = document.getElementById('view-office');
            // 文書の中の「しおり」へのリンク (目次など) は、同じ表示の中で飛ぶ (内蔵の表示)
            OfficeView.el.addEventListener('click', (e) => {
              const a = e.target.closest && e.target.closest('a[data-anchor]');
              if (!a) return;
              e.preventDefault();
              const name = a.dataset.anchor;
              const t = Array.from(OfficeView.el.querySelectorAll('.ofd-bm')).find(s => s.dataset.bm === name);
              if (t) t.scrollIntoView({ block: 'start' });
            });
          },
          dispose() {
            ++OfficeView.seq;
            if (OfficeView.sheet) { try { OfficeView.sheet.destroy(); } catch (e) {} }
            if (OfficeView.doc) { try { OfficeView.doc.destroy(); } catch (e) {} }
            if (OfficeView.lib) { try { OfficeView.lib.viewer.destroy(); } catch (e) {} }
            OfficeView.sheet = null;
            OfficeView.doc = null;
            OfficeView.lib = null;
            OfficeView.file = null;
            OfficeView.content = null;
            OfficeView.zoom = 1;
            if (OfficeView.el) {
              OfficeView.el.textContent = '';
              OfficeView.el.classList.remove('oc-has-bar', 'oc-word', 'oc-sheet', 'oc-libview');
            }
          },
          fail(e) {
            // 【追加 0.244】表示しないと決めた文書・シート・画像の URL・スクロールの登録を、その場で片付ける
            // (コードレビュー_0241 の R1)。呼ぶのはどれも今の表示の失敗だと確かめた後 (stale でない) なので、
            // 新しく開いた別の文書は壊さない。seq が進むので、同じ読み込みの残りの処理も古い扱いになって止まる
            OfficeView.dispose();
            const el = OfficeView.el;
            el.textContent = '';
            el.style.display = 'none';
            if (!(e instanceof OfficeCore.OfficeError)) console.error(e);
            showUnsupported(e instanceof OfficeCore.OfficeError ? e.message : 'この文書を表示できませんでした: ' + (e && e.message));
          },
          async load(fileData, token) {
            OfficeView.dispose();
            const seq = OfficeView.seq;
            const el = OfficeView.el;
            const stale = () => isPreviewStale(token) || seq !== OfficeView.seq;
            el.style.display = 'block';
            el.appendChild(Object.assign(document.createElement('div'), { className: 'oc-loading', textContent: '読み込んでいます…' }));
            if (typeof OfficeCore === 'undefined') { OfficeView.fail(new Error('Office 文書の解析部が読み込まれていません。')); return; }
            let buf, sn;
            try {
              if (fileData.file.size > 300 * 1024 * 1024) throw new OfficeCore.OfficeError('ファイルが大きすぎるため表示できません (300 MB まで)。');
              buf = await fileData.file.arrayBuffer();
              sn = await OfficeCore.sniff(buf);
            } catch (e) {
              if (!stale()) OfficeView.fail(e);
              return;
            }
            if (stale()) return;
            OfficeView.file = fileData.file;
            let note = null;
            if (sn.kind) {
              OfficeView.infoCache.set(fileData.file, { format: sn.kind, kind: sn.kind === 'xlsx' ? 'sheet' : (sn.kind === 'pptx' ? 'slides' : 'word'),
                info: sn.info, sheets: sn.sheets, pages: 0, lib: true });
              try {
                await OfficeView.loadLib(sn.kind, buf, stale);
                return;
              } catch (e) {
                if (stale()) return;
                if (OfficeView.lib) { try { OfficeView.lib.viewer.destroy(); } catch (x) {} OfficeView.lib = null; }
                el.classList.remove('oc-libview');
                console.warn('ooxml library:', e);
                const missing = /見つかりません/.test(String(e && e.message));
                if (sn.kind === 'pptx') {
                  OfficeView.fail(new OfficeCore.OfficeError(missing
                    ? 'PowerPoint の表示用ライブラリを読み込めませんでした。'   // 【変更 0.279】ライブラリは HTML の中にある (R5)
                    : 'この PowerPoint のファイルを表示できませんでした: ' + (e && e.message)));
                  return;
                }
                note = missing ? '表示用ライブラリを読み込めなかったため、簡易表示で表示しています。'   // 【変更 0.279】
                  : '表示用ライブラリで開けなかったため、簡易表示で表示しています (' + (e && e.message ? String(e.message).slice(0, 80) : '') + ')。';
              }
            }
            // 内蔵の読み取り (xls・doc、またはライブラリが使えない xlsx・docx)
            el.textContent = '';
            el.appendChild(Object.assign(document.createElement('div'), { className: 'oc-loading', textContent: '読み込んでいます…' }));
            let doc;
            try {
              doc = await OfficeCore.open(fileData.file, buf);
            } catch (e) {
              if (!stale()) OfficeView.fail(e);
              return;
            }
            if (stale()) { doc.destroy(); return; }
            OfficeView.doc = doc;
            OfficeView.infoCache.set(fileData.file, { format: doc.format, kind: doc.kind, info: doc.info, lite: !!note, stats: doc.stats || null,   // 【変更 0.249】stats (一太郎)
              sheets: doc.kind === 'sheet' ? doc.sheets.map(s => ({ name: s.name, state: s.state, kind: s.kind })) : null, pages: 0 });
            if (note) showToast(note, 'warn');
            try {
              if (doc.kind === 'sheet') {
                el.classList.add('oc-sheet');
                await OfficeView.showSheet(doc.active, stale);
                if (stale()) return;
                if (doc.sheets.length > 1) { el.classList.add('oc-has-bar'); PageBar.attach(OfficeSheetSource); }
              } else {
                el.classList.add('oc-word');
                el.textContent = '';
                const box = document.createElement('div');
                box.className = 'ofd-doc';
                el.appendChild(box);
                OfficeView.content = box;
                await doc.render(box, { stale });
                if (stale()) return;
                const c = OfficeView.infoCache.get(fileData.file);
                if (c) c.pages = doc.pages;
                // 【追加 0.253】一太郎のシートが複数あるときは、Excel のシートと同じ下端の帯で切り替える
                if (doc.format === 'jtd' && doc.sheets) {
                  if (c) { c.jtdSheets = doc.sheets.map(x => x.name); c.jtdActive = doc.active; c.jtdCurrent = doc.current; }
                  el.classList.add('oc-has-bar');
                  PageBar.attach(JtdSheetSource);
                }
                // 用紙が右ペインより広いときは幅に合わせる
                const w = box.scrollWidth, avail = el.clientWidth;
                if (w > avail && avail > 100) OfficeView.setZoom(Math.max(0.25, (avail - 4) / w));
              }
            } catch (e) {
              if (!stale()) OfficeView.fail(e);
            }
          },
          // 外部ライブラリで表示する
          async loadLib(kind, buf, stale) {
            const el = OfficeView.el;
            const m = await OoxmlLib.module(kind);
            if (stale()) return;
            el.textContent = '';
            el.classList.add('oc-libview');
            const host = document.createElement('div');
            host.className = 'oc-lib';
            el.appendChild(host);
            // 読み込みが終わるまで「読み込んでいます…」を重ねておく (大きな文書は数秒かかる)
            const busy = Object.assign(document.createElement('div'), { className: 'oc-loading oc-busy', textContent: '読み込んでいます…' });
            el.appendChild(busy);
            const cache = OfficeView.infoCache.get(OfficeView.file);
            const base = { useGoogleFonts: false, cjkFallback: 'jp', enableHyperlinks: true, onError: (e) => console.warn('ooxml:', e) };
            let v;
            if (kind === 'docx') {
              v = new m.DocxScrollViewer(host, Object.assign({}, base, { enableTextSelection: true, background: 'transparent',
                onVisiblePageChange: (top, total, done) => { if (cache) { cache.pages = total; cache.pagesDone = done; } } }));
            } else if (kind === 'pptx') {
              v = new m.PptxScrollViewer(host, Object.assign({}, base, { enableTextSelection: true, background: 'transparent',
                onVisibleSlideChange: (top, total) => { if (cache) cache.pages = total; } }));
            } else {
              v = new m.XlsxViewer(host, Object.assign({}, base, { hiddenSheetMode: 'dim',
                onSheetChange: (i, total) => { OfficeView.sheetIndex = i; try { StatusBar.update(); } catch (e) {} } }));
            }
            OfficeView.lib = { kind, viewer: v };
            OfficeView.sheetIndex = 0;
            // ライブラリは受け取ったバッファーを Worker へ渡す (手放す) ことがあるので写しを渡す
            await v.load(buf.slice(0));
            if (stale()) return;
            OfficeView.content = host;
            // Word・PowerPoint は、PDF と同じく 1 ページ全体が見える大きさで開く
            // (ライブラリの既定は「幅に合わせる」で、横長の右ペインではページの上だけが見える)
            if (kind !== 'xlsx') await OfficeView.fitLib(v, 'page');
            busy.remove();
            if (cache && kind === 'pptx' && v.slideCount) cache.pages = v.slideCount;
            if (cache && kind === 'docx' && v.pageCount) cache.pages = v.pageCount;
            try { StatusBar.update(); } catch (e) {}
          },
          // 【追加 0.179】テキスト表示の「表」の形 (CSV / TSV) を、シートと同じ描き方で出す
          async showTable(doc, stale) {
            OfficeView.dispose();
            const el = OfficeView.el;
            el.style.display = 'block';
            el.classList.add('oc-sheet');
            OfficeView.doc = doc;
            await OfficeView.showSheet(0, stale);
          },
          async showSheet(i, stale) {
            const doc = OfficeView.doc;
            const el = OfficeView.el;
            if (!doc || doc.kind !== 'sheet') return;
            if (OfficeView.sheet) { OfficeView.sheet.destroy(); OfficeView.sheet = null; }
            const seq = OfficeView.seq;
            // 【追加 0.212】頼んだ順の番号 (コードレビュー_0209 の M2)。0.211 までは、シートを組み立てて
            // いる間にもう一度切り替えると (▶ の 2 回押し・PageDown の連打)、2 回とも描いて先の分を
            // OfficeView.sheet から上書きし、destroy しなかった。スクロールの登録が残り、シートの
            // 中身を抱えたまま画面に無い表へ行を足し続けた。後から頼まれた分があれば自分は捨てる。
            const req = OfficeView.sheetReq = (OfficeView.sheetReq || 0) + 1;
            const s = await doc.sheet(i, el);
            if ((stale && stale()) || seq !== OfficeView.seq || req !== OfficeView.sheetReq || !s) { if (s) s.destroy(); return; }
            if (OfficeView.sheet && OfficeView.sheet !== s) { OfficeView.sheet.destroy(); OfficeView.sheet = null; }
            el.textContent = '';
            el.appendChild(s.root);
            el.scrollTop = 0;
            el.scrollLeft = 0;
            OfficeView.sheet = s;
            OfficeView.sheetIndex = i;
            OfficeView.content = s.root;
            s.root.style.zoom = OfficeView.zoom === 1 ? '' : String(OfficeView.zoom);
            await s.start();
            try { StatusBar.update(); } catch (e) {}
          },
          // 【追加 0.253】一太郎のシートを切り替える (描き直す)。文字数などの数・用紙の数も、そのシートのものにする
          async goJtdSheet(i) {
            const doc = OfficeView.doc, box = OfficeView.content;
            if (!doc || doc.format !== 'jtd' || !doc.sheets || !box || i < 0 || i >= doc.sheets.length || i === doc.current) return;
            const token = AppState.previewToken;
            const seq = OfficeView.seq;
            // 【追加 0.257】頼んだ順の番号 (Codex のコードレビュー_0256 の R1)。0.256 は同じ文書の中の切り替えを見分けず、
            // 長いシートを描いている間に別のシートを選ぶと、先の描き込みが再開して新しいシートの後ろに用紙を足した
            const req = OfficeView.jtdReq = (OfficeView.jtdReq || 0) + 1;
            const stale = () => isPreviewStale(token) || seq !== OfficeView.seq || req !== OfficeView.jtdReq;
            doc.current = i;
            box.textContent = '';
            OfficeView.el.scrollTop = 0;
            try {
              await doc.render(box, { stale });
            } catch (e) {
              console.error(e);
              showToast('シートを表示できませんでした: ' + e.message, 'error');
            }
            if (stale()) return;
            const c = OfficeView.infoCache.get(OfficeView.file);
            if (c) { c.pages = doc.pages; c.stats = doc.stats; c.jtdCurrent = doc.current; }
            PageBar.update();
            try { StatusBar.update(); } catch (e) {}
            if (c) { try { FileInfo.replaceJtdRows(c); } catch (e) {} }   // 【追加 0.257】属性もいまのシートに (Claude C2)
          },
          async goSheet(i) {
            const doc = OfficeView.doc;
            if (!doc || doc.kind !== 'sheet' || i < 0 || i >= doc.sheets.length || i === OfficeView.sheetIndex) return;
            const token = AppState.previewToken;
            const seq = OfficeView.seq;
            try {
              await OfficeView.showSheet(i, () => isPreviewStale(token) || seq !== OfficeView.seq);
            } catch (e) {
              console.error(e);
              showToast('シートを表示できませんでした: ' + e.message, 'error');
            }
            PageBar.update();
          },
          setZoom(z) {
            const lib = OfficeView.lib;
            if (lib) { try { lib.viewer.setScale(z); } catch (e) {} return; }
            const el = OfficeView.el, c = OfficeView.content;
            if (!c) return;
            z = Math.max(0.25, Math.min(4, z));
            // 見ている位置 (中央) を保ったまま倍率を変える
            const cx = (el.scrollLeft + el.clientWidth / 2) / (el.scrollWidth || 1);
            const cy = (el.scrollTop + el.clientHeight / 2) / (el.scrollHeight || 1);
            OfficeView.zoom = z;
            c.style.zoom = z === 1 ? '' : String(z);
            el.scrollLeft = cx * el.scrollWidth - el.clientWidth / 2;
            el.scrollTop = cy * el.scrollHeight - el.clientHeight / 2;
          },
          zoomBy(f) {
            const lib = OfficeView.lib;
            if (lib) {
              try { lib.viewer.setScale(Math.max(0.1, Math.min(8, lib.viewer.getScale() * f))); } catch (e) {}
              return;
            }
            OfficeView.setZoom(OfficeView.zoom * f);
          },
          fit(mode) {
            const lib = OfficeView.lib;
            if (lib) { OfficeView.fitLib(lib.viewer, mode); return; }
            const el = OfficeView.el, c = OfficeView.content;
            if (!c) return;
            const z0 = OfficeView.zoom;
            const w = c.scrollWidth, hh = c.scrollHeight;
            if (!w || !hh) return;
            // Word は 1 枚目の用紙の大きさ、Excel は表全体の大きさに合わせる
            let fw = w, fh = hh;
            const page = c.querySelector && c.querySelector('.ofd-page');
            if (page) { fw = page.offsetWidth + 32; fh = page.offsetHeight + 32; }
            const zw = (el.clientWidth - 4) / fw, zh = (el.clientHeight - 4) / fh;
            let z = mode === 'width' ? zw : (mode === 'height' ? zh : Math.min(zw, zh));
            if (!page && mode !== 'height') z = Math.min(z, Math.max(1, z0));
            OfficeView.setZoom(z);
            if (mode !== 'width') el.scrollTop = 0;
          },
          // ライブラリの表示を合わせる。ページ全体のときは、ページの端が切れないよう少し小さくする
          // (ライブラリの fitPage はページ間の余白を含めずに合わせるため、下端がわずかに隠れる)。
          // 【変更 0.200】縦フィットを全体フィットと分けた (コードレビュー_0193・0199)。ライブラリには高さに
          // 合わせる操作が無いので、描かれている 1 枚目のページの高さを測って倍率を出す。Excel (シート) には
          // 1 ページの高さが無いので、今までどおり全体に合わせる。測れないときも全体に合わせる。
          // ※ ライブラリが描く要素の形 (ページごとの枠の中に canvas) に頼っている。@silurus/ooxml の版を
          //   上げたら、縦フィットで 1 ページの高さが表示領域に収まるかを確かめること。
          async fitLib(v, mode) {
            try {
              if (mode === 'width') { await v.fitWidth(); return; }
              if (mode === 'height' && OfficeView.lib && OfficeView.lib.kind !== 'xlsx') {
                const h = OfficeView.libPageHeight();
                const avail = OfficeView.el.clientHeight - 32;   // 上下の余白と、横のスクロールバーの分
                if (h > 0 && avail > 50) {
                  await v.setScale(Math.max(0.1, Math.min(8, v.getScale() * avail / h)));
                  return;
                }
              }
              await v.fitPage();
              await v.setScale(v.getScale() * 0.96);
            } catch (e) {}
          },
          // ライブラリが描いた 1 枚目のページ (canvas を持つ枠) の、画面上の高さ
          libPageHeight() {
            const c = Array.from(OfficeView.el.querySelectorAll('.oc-lib canvas')).find(x => x.getBoundingClientRect().height > 0);
            return c && c.parentElement ? c.parentElement.getBoundingClientRect().height : 0;
          },
          // ライブラリの Excel 表示は、矢印キーなどでセルを選ぶ。そこにフォーカスが
          // あるあいだは、本体のキー操作 (←→ でファイル移動など) を横取りしない。
          ownsKeys(target) {
            return !!(OfficeView.lib && OfficeView.lib.kind === 'xlsx' && target && target.closest && target.closest('#view-office'));
          },
          // ステータスバーに足す文字 (シート・ページの枚数)
          statusText(f) {
            const c = OfficeView.infoCache.get(f.file);
            if (!c || OfficeView.file !== f.file) return '';
            let s = '';
            if (c.kind === 'sheet' && c.sheets && c.sheets.length) {
              const sh = c.sheets[OfficeView.sheetIndex];
              s = '<span class="sb-sep">│</span><span class="sb-k">シート</span> ' + (OfficeView.sheetIndex + 1) + ' / ' + c.sheets.length +
                (sh ? ' ' + escapeHtml(sh.name) : '');
            } else if (c.kind === 'word' && c.pages) s = '<span class="sb-sep">│</span><span class="sb-k">' + (c.lib ? 'ページ' : '用紙') + '</span> ' + c.pages;
            else if (c.kind === 'slides' && c.pages) s = '<span class="sb-sep">│</span><span class="sb-k">スライド</span> ' + c.pages;
            if (c.lite) s += '<span class="sb-sep">│</span><span class="sb-k sb-warn">簡易表示</span>';
            return s;
          }
        };
        // =================================================================================================
        // 【追加 0.179】テキストファイルの表示 (TextView)
        //
        // ・txt・csv・log などを、文字のまま (等幅の書体で) 表示する。
        // ・文字コードは自動で判定する (BOM → UTF-16 の NUL の並び → JIS の ESC → UTF-8 として
        //   正しいか → EUC-JP と Shift_JIS は、復号してひらがな・漢字が多く出る方)。
        //   判定を誤ったときのために、右下の欄で手動でも選べる。
        // ・折り返しの有無と文字の大きさ (+ − 0・ツールバー) を変えられる。この 2 つは覚えておく。
        // ・CSV / TSV は、表 (Excel と同じ描き方) と文字のどちらでも見られる。
        // ・拡張子からは種類が分からないファイルも、中身が文字なら文字として表示する。
        // ・とても大きなファイルは先頭の 50 MB だけを表示する。
        // =================================================================================================
        const TextView = {
          KEY: 'edeliv-viewer-text-view',
          LIMIT: 50 * 1024 * 1024,
          ENCODINGS: [['utf-8', 'UTF-8'], ['shift_jis', 'Shift_JIS'], ['euc-jp', 'EUC-JP'], ['iso-2022-jp', 'JIS (ISO-2022-JP)'],
            ['utf-16le', 'UTF-16LE'], ['utf-16be', 'UTF-16BE']],
          wrap: true,
          size: 15,
          csvMode: 'table',
          mdMode: 'md',          // 【追加 0.183】Markdown は整形 (md) か文字 (text) か
          isMd: false,
          MD_LIMIT: 5 * 1024 * 1024,
          active: false,
          file: null,
          bytes: null,
          enc: 'auto',
          detected: 'utf-8',
          lines: 0,
          cut: false,
          isCsv: false,
          mode: 'text',
          tableRows: 0,
          tableCut: false,
          guessed: false,
          seq: 0,
          token: 0,
          init() {
            TextView.el = document.getElementById('view-text');
            TextView.bar = document.getElementById('text-tools');
            TextView.note = document.getElementById('text-note');
            TextView.encSel = document.getElementById('text-enc');
            TextView.wrapChk = document.getElementById('text-wrap');
            TextView.modeBox = document.getElementById('text-mode');
            TextView.mdEl = document.getElementById('view-md');
            try {
              const v = JSON.parse(localStorage.getItem(TextView.KEY) || '{}');
              if (typeof v.wrap === 'boolean') TextView.wrap = v.wrap;
              if (typeof v.size === 'number' && v.size >= 8 && v.size <= 48) TextView.size = v.size;
              if (v.csvMode === 'text' || v.csvMode === 'table') TextView.csvMode = v.csvMode;
              if (v.mdMode === 'text' || v.mdMode === 'md') TextView.mdMode = v.mdMode;
            } catch (e) {}
            TextView.wrapChk.checked = TextView.wrap;
            TextView.wrapChk.addEventListener('change', () => { TextView.wrap = TextView.wrapChk.checked; TextView.save(); TextView.applyStyle(); });
            TextView.encSel.addEventListener('change', () => {
              TextView.enc = TextView.encSel.value;
              TextView.render();
            });
            document.getElementById('text-mode-table').addEventListener('click', () => TextView.setMode(TextView.isMd ? 'md' : 'table'));
            document.getElementById('text-mode-text').addEventListener('click', () => TextView.setMode('text'));
            TextView.applyStyle();
          },
          save() {
            try { localStorage.setItem(TextView.KEY, JSON.stringify({ wrap: TextView.wrap, size: TextView.size, csvMode: TextView.csvMode, mdMode: TextView.mdMode })); } catch (e) {}
          },
          applyStyle() {
            const el = TextView.el;
            el.style.fontSize = TextView.size + 'px';
            el.classList.toggle('tv-nowrap', !TextView.wrap);
            if (TextView.mdEl) TextView.mdEl.style.fontSize = TextView.size + 'px';
          },
          dispose() {
            ++TextView.seq;
            TextView.active = false;
            TextView.file = null;
            TextView.bytes = null;
            TextView.guessed = false;
            if (TextView.bar) TextView.bar.hidden = true;
            if (TextView.el) TextView.el.textContent = '';
            if (TextView.mdEl) TextView.mdEl.textContent = '';
          },
          // 文字コードを判定する (先頭 4 MB で見る)
          detect(u8) {
            if (u8.length >= 3 && u8[0] === 0xEF && u8[1] === 0xBB && u8[2] === 0xBF) return 'utf-8';
            if (u8.length >= 2 && u8[0] === 0xFF && u8[1] === 0xFE) return 'utf-16le';
            if (u8.length >= 2 && u8[0] === 0xFE && u8[1] === 0xFF) return 'utf-16be';
            let s = u8.subarray(0, Math.min(u8.length, 4 * 1024 * 1024));
            // 途中で切った分の文字の欠けで誤判定しないよう、最後の改行までで見る
            if (s.length < u8.length) { const k = s.lastIndexOf(0x0A); if (k > 0) s = s.subarray(0, k + 1); }
            // BOM の無い UTF-16。文字のファイルに 0 のバイトは普通は無いので、0 がある程度あって
            // 偶数番目か奇数番目のどちらかに偏っていれば UTF-16 とみる (半角の文字は上のバイトが 0。
            // 日本語が多いと 0 は少ないが、偏りは残る)。念のため UTF-16 として読めるかも確かめる。
            let zEven = 0, zOdd = 0;
            const m = Math.min(s.length, 8192) & ~1;
            for (let i = 0; i < m; i++) if (s[i] === 0) { if (i & 1) zOdd++; else zEven++; }
            if (m >= 16 && zEven + zOdd >= m * 0.02) {
              const be = zEven > zOdd * 4, le = zOdd > zEven * 4;
              const okU = (enc) => { try { new TextDecoder(enc, { fatal: true }).decode(s.subarray(0, m)); return true; } catch (e) { return false; } };
              if (le && okU('utf-16le')) return 'utf-16le';
              if (be && okU('utf-16be')) return 'utf-16be';
            }
            let high = false, esc = false;
            for (let i = 0; i < s.length; i++) {
              if (s[i] >= 0x80) { high = true; break; }
              if (s[i] === 0x1B && s[i + 1] === 0x24 && (s[i + 2] === 0x42 || s[i + 2] === 0x40)) esc = true;
            }
            if (!high) return esc ? 'iso-2022-jp' : 'utf-8';
            const ok = (enc) => { try { return new TextDecoder(enc, { fatal: true }).decode(s); } catch (e) { return null; } };
            if (ok('utf-8') !== null) return 'utf-8';
            const sj = ok('shift_jis'), eu = ok('euc-jp');
            if (sj !== null && eu === null) return 'shift_jis';
            if (eu !== null && sj === null) return 'euc-jp';
            if (sj !== null && eu !== null) {
              const score = (t) => { let n = 0; for (let i = 0; i < t.length; i++) { const c = t.charCodeAt(i); if ((c >= 0x3041 && c <= 0x30FF) || (c >= 0x4E00 && c <= 0x9FFF)) n++; } return n; };
              return score(eu) > score(sj) ? 'euc-jp' : 'shift_jis';
            }
            return 'shift_jis';   // どれでも読み切れないときは、電子納品の既定の Shift_JIS
          },
          // 中身が文字かどうか (拡張子の分からないファイル用。先頭 64 KB で見る)
          looksText(u8) {
            if (!u8.length) return false;
            if ((u8[0] === 0xFF && u8[1] === 0xFE) || (u8[0] === 0xFE && u8[1] === 0xFF)) return true;
            let ctl = 0;
            for (let i = 0; i < u8.length; i++) {
              const b = u8[i];
              if (b === 0) return false;
              if (b < 0x20 && b !== 0x09 && b !== 0x0A && b !== 0x0D && b !== 0x0C && b !== 0x1A && b !== 0x1B) ctl++;
            }
            if (ctl > u8.length * 0.005) return false;
            const enc = TextView.detect(u8);
            let t = u8;
            const k = t.lastIndexOf(0x0A);
            if (k > 0 && t.length >= 65536) t = t.subarray(0, k + 1);
            try { new TextDecoder(enc, { fatal: true }).decode(t); return true; } catch (e) { return false; }
          },
          async tryGuess(fileData, token) {
            const f = fileData.file;
            if (!f || !f.size) return false;
            const head = new Uint8Array(await f.slice(0, 65536).arrayBuffer());
            if (isPreviewStale(token) || !TextView.looksText(head)) return false;
            await TextView.load(fileData, token, { guessed: true });
            return true;
          },
          async load(fileData, token, opts) {
            TextView.dispose();
            const seq = TextView.seq;
            const f = fileData.file;
            TextView.cut = f.size > TextView.LIMIT;
            const u8 = new Uint8Array(await (TextView.cut ? f.slice(0, TextView.LIMIT) : f).arrayBuffer());
            if (isPreviewStale(token) || seq !== TextView.seq) return;
            TextView.active = true;
            TextView.file = f;
            TextView.bytes = u8;
            TextView.token = token;
            TextView.guessed = !!(opts && opts.guessed);
            TextView.detected = TextView.detect(u8);
            TextView.enc = 'auto';
            const ext = (fileData.name.split('.').pop() || '').toLowerCase();
            TextView.isCsv = ['csv', 'tsv', 'tab'].includes(ext);
            TextView.delimiter = ext === 'csv' ? ',' : (ext === 'tsv' || ext === 'tab' ? '\t' : null);
            TextView.isMd = ['md', 'markdown'].includes(ext);   // 【追加 0.183】
            TextView.mode = TextView.isCsv ? TextView.csvMode : (TextView.isMd ? TextView.mdMode : 'text');
            const richBtn = document.getElementById('text-mode-table');
            richBtn.textContent = TextView.isMd ? '整形' : '表';
            richBtn.title = TextView.isMd ? 'Markdown を整形して見る' : 'CSV を表で見る';
            document.getElementById('text-mode-text').title = TextView.isMd ? 'Markdown を文字のまま見る' : 'CSV を文字のまま見る';
            // 文字コードの欄 (自動の行に判定結果を出す)
            const name = (e) => (TextView.ENCODINGS.find(x => x[0] === e) || [e, e])[1];
            TextView.encSel.textContent = '';
            const add = (v, label) => { const o = document.createElement('option'); o.value = v; o.textContent = label; TextView.encSel.appendChild(o); };
            add('auto', '自動 (' + name(TextView.detected) + ')');
            for (const [v, label] of TextView.ENCODINGS) add(v, label);
            TextView.encSel.value = 'auto';
            TextView.modeBox.hidden = !(TextView.isCsv || TextView.isMd);
            TextView.bar.hidden = false;
            await TextView.render();
          },
          encoding() { return TextView.enc === 'auto' ? TextView.detected : TextView.enc; },
          decode() {
            let dec;
            try { dec = new TextDecoder(TextView.encoding()); } catch (e) { dec = new TextDecoder('shift_jis'); }
            return dec.decode(TextView.bytes);
          },
          async render() {
            if (!TextView.active || !TextView.bytes) return;
            const seq = TextView.seq, token = TextView.token;
            const text = TextView.decode();
            let n = 1;
            for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) n++;
            if (text.endsWith('\n')) n--;
            TextView.lines = text.length ? n : 0;
            const notes = [];
            if (TextView.guessed) notes.push('拡張子からは種類が分からないため、中身を文字として表示しています');
            if (TextView.cut) notes.push('大きなファイルのため、先頭の 50 MB だけを表示しています');
            const office = document.getElementById('view-office');
            const mdEl = TextView.mdEl;
            let mode = TextView.mode;
            if (mode === 'md' && text.length > TextView.MD_LIMIT) {
              notes.push('大きな Markdown のため、整形せずに文字のまま表示しています');
              mode = 'text';
            }
            if (mode !== 'md') { mdEl.style.display = 'none'; mdEl.textContent = ''; }
            if (mode === 'md') {     // 【追加 0.183】Markdown の整形表示
              OfficeView.dispose();
              office.style.display = 'none';
              TextView.el.style.display = 'none';
              TextView.el.textContent = '';
              const body = document.createElement('div');
              body.className = 'md-body';
              // 【追加 0.185】万一整形に失敗しても、真っ白にせず文字のまま出す
              let html;
              try { html = MdRender.render(text); } catch (e) {
                console.warn('Markdown の整形:', e);
                notes.push('整形できなかったため、文字のまま表示しています');
                html = '<pre class="md-code"><code>' + MdRender.esc(text) + '</code></pre>';
              }
              body.innerHTML = html;
              // 【追加 0.189】脚注の行き来 (#fn-…・#fnref-…) は、アドレスを変えずに表示の中で移動する
              body.addEventListener('click', (ev) => {
                const a = ev.target.closest && ev.target.closest('a[href^="#"]');
                if (!a) return;
                ev.preventDefault();
                const to = body.querySelector('[id="' + CSS.escape(a.getAttribute('href').slice(1)) + '"]');
                if (to) to.scrollIntoView({ block: 'center' });
              });
              mdEl.textContent = '';
              mdEl.appendChild(body);
              mdEl.style.display = 'block';
              mdEl.scrollTop = 0;
            } else if (mode === 'table') {
              TextView.el.style.display = 'none';
              TextView.el.textContent = '';
              const doc = OfficeCore.textTable(text, { delimiter: TextView.delimiter, name: TextView.file ? TextView.file.name : 'CSV' });
              TextView.tableRows = doc.rowCount;
              TextView.tableCut = doc.cut;
              if (doc.cut) notes.push('行が多いため、表では先頭の ' + doc.rowCount.toLocaleString() + ' 行を表示しています');
              await OfficeView.showTable(doc, () => isPreviewStale(token) || seq !== TextView.seq);
            } else {
              OfficeView.dispose();
              office.style.display = 'none';
              TextView.fill(text);
              TextView.el.style.display = 'block';
              TextView.el.scrollTop = 0;
            }
            if (isPreviewStale(token) || seq !== TextView.seq) return;
            TextView.note.textContent = notes.join('。');
            TextView.note.hidden = !notes.length;
            document.getElementById('text-mode-table').setAttribute('aria-pressed', String(TextView.mode !== 'text'));
            document.getElementById('text-mode-text').setAttribute('aria-pressed', String(TextView.mode === 'text'));
            TextView.wrapChk.disabled = mode !== 'text';
            try { updateNavState(); } catch (e) {}
          },
          // 大きな文字列は 2,000 行ずつの塊に分け、画面の外の塊は描かない (content-visibility)。
          // 1 つの塊のままだと、数 MB のログで全体の折り返し計算に十数秒かかっていた。
          // 塊に分けても、文字の選択・コピー・ページ内検索 (Ctrl+F) はそのまま使える。
          fill(text) {
            const el = TextView.el;
            el.textContent = '';
            if (text.length <= 256 * 1024) { el.textContent = text; return; }
            const frag = document.createDocumentFragment();
            const lh = TextView.size * 1.5;
            for (let start = 0; start < text.length;) {
              let end = start, n = 0;
              while (n < 2000) {
                const k = text.indexOf('\n', end);
                if (k < 0) { end = text.length; n++; break; }
                end = k + 1;
                n++;
              }
              const d = document.createElement('div');
              d.className = 'tv-chunk';
              d.textContent = text.slice(start, end);
              d.style.containIntrinsicSize = 'auto ' + Math.ceil(n * lh) + 'px';
              frag.appendChild(d);
              start = end;
            }
            el.appendChild(frag);
          },
          setMode(m) {
            if (!TextView.active || TextView.mode === m) return;
            TextView.mode = m;
            if (TextView.isCsv) { TextView.csvMode = m; TextView.save(); }
            if (TextView.isMd) { TextView.mdMode = m; TextView.save(); }
            TextView.render();
          },
          zoomBy(f) {
            if (TextView.mode === 'table') { OfficeView.zoomBy(f); return; }
            const s = Math.round(TextView.size * f);
            TextView.size = Math.max(8, Math.min(48, s === TextView.size ? TextView.size + (f > 1 ? 1 : -1) : s));
            TextView.save();
            TextView.applyStyle();
          },
          actual() {
            if (TextView.mode === 'table') { OfficeView.setZoom(1); return; }
            TextView.size = 15;
            TextView.save();
            TextView.applyStyle();
          },
          fit(mode) {
            if (TextView.mode === 'table') OfficeView.fit(mode);
          },
          // ステータスバーに足す文字 (文字コード・行数)
          statusText(f) {
            if (!TextView.active || TextView.file !== f.file) return '';
            const name = (TextView.ENCODINGS.find(x => x[0] === TextView.encoding()) || ['', TextView.encoding()])[1];
            let s = '<span class="sb-sep">│</span><span class="sb-k">文字コード</span> ' + escapeHtml(name) + (TextView.enc === 'auto' ? '' : ' (手動)') +
              '<span class="sb-sep">│</span><span class="sb-k">行</span> ' + TextView.lines.toLocaleString();
            if (TextView.cut) s += '<span class="sb-sep">│</span><span class="sb-k sb-warn">先頭 50 MB のみ</span>';
            return s;
          }
        };
        TextView.init();
        // シートを PageBar (下端のページ送りの帯) で切り替える (内蔵の表示のとき)
        const OfficeSheetSource = {
          count: () => (OfficeView.doc && OfficeView.doc.kind === 'sheet') ? OfficeView.doc.sheets.length : 0,
          index: () => OfficeView.sheetIndex,
          label: (i) => {
            const s = OfficeView.doc.sheets[i];
            return (i + 1) + '. ' + s.name + (s.state !== 'visible' ? ' (非表示)' : '') + (s.kind === 'chart' ? ' (グラフ)' : '');
          },
          go: (i) => OfficeView.goSheet(i)
        };
        // 【追加 0.253】一太郎のシート (下端の帯の供給側)
        const JtdSheetSource = {
          count: () => (OfficeView.doc && OfficeView.doc.format === 'jtd' && OfficeView.doc.sheets) ? OfficeView.doc.sheets.length : 0,
          index: () => OfficeView.doc ? OfficeView.doc.current : 0,
          label: (i) => (i + 1) + '. ' + OfficeView.doc.sheets[i].name + (i === OfficeView.doc.active ? ' (開いたときのシート)' : ''),
          go: (i) => OfficeView.goJtdSheet(i)
        };
        OfficeView.init();
        const PreviewStrategies = {
          image: async (fileData, viewImageEl, token) => {
            const ext = fileData.name.split('.').pop().toLowerCase();
            if (ext === 'tif' || ext === 'tiff') {
              // 【新規 v0.89】マルチページTIFF対応。
              // 設計方針: TIFFは「図面のラスタ版」として使われることが多いため、
              // PDFのような連続スクロール表示にはせず、1ページ=1枚の図面として扱う。
              // ホイールは拡大縮小のまま、ページ送りは下部のページャで行う。
              await TiffPager.load(fileData, 0, viewImageEl, token);
            } else {
              // 【変更 0.279】拡張子が .svg でも中身が gzip なら、.svgz と同じく Svgz で展開して出す (展開後 200 MB まで)。
              // 0.278 までは SvgLayers.load が上限なしで展開していた (コードレビュー_0277 の R3)
              if (Svgz.isName(fileData.name) || (SvgLayers.isSvgFile(fileData) && await Svgz.sniffGzip(fileData.file))) {
                // 【追加 0.250】SVGZ は展開した SVG を出す。開けなければ理由を出す
                let svg;
                try { svg = await Svgz.toSvg(fileData.file); }
                catch (e) {
                  if (!isPreviewStale(token)) showUnsupported('この SVGZ ファイルを表示できません。' + (e && e.message ? e.message : ''));
                  return;
                }
                if (isPreviewStale(token)) return;
                const old = AppState.previewUrl;
                AppState.previewUrl = createTrackedObjectURL(svg);
                if (old) revokePreviewUrl(old);
              }
              // 【追加 0.280】先頭の 2 バイトを読む間に別のファイルへ移っていたら、何もしない (コードレビュー_0279 の C1)。
              // 0.279 は、移った先のファイルの URL (文字・図面などでは null) を <img> に入れて、壊れた画像の枠を残していた
              if (isPreviewStale(token)) return;
              viewImageEl.src = AppState.previewUrl;
              viewImageEl.style.display = 'block';
              // 【追加 0.195】レイヤー化工事写真 (SVG) なら、レイヤを切り替えられるようにする
              if (SvgLayers.isSvgFile(fileData)) await SvgLayers.load(fileData, viewImageEl, token);
            }
          },
          doc: async (fileData, viewImageEl, token) => {
            if (PdfDisplay.isPdf(fileData)) {
              if (PdfDisplay.activeMode === 'pdfjs') {
                await PdfPane.load(fileData, token);
                return;
              }
              if (!PdfDisplay.nativeAvailable()) {
                if (!PdfDisplay.fallback('pdfjs', token, 'この端末では標準PDF表示が無効です。')) {
                  showUnsupported('このPDFは表示できませんでした。標準PDF表示が無効で、PDFiumでの表示にも失敗しました。');
                }
                return;
              }
            }
            const viewDocEl = document.getElementById('view-doc');
            viewDocEl.src = AppState.previewUrl;
            viewDocEl.style.display = 'block';
            document.getElementById('view-native').style.display = 'flex';
            if (PdfDisplay.isPdf(fileData)) NativePdf.watch(token);
          },
          folder: async (fileData) => {
            let folderHtml = buildGalleryHtmlForFolder(fileData.id);
            // 【v0.98】XML の構造ダンプ(dashboardHtml)をやめ、管理項目一覧表を出す。
            folderHtml += buildRecordTableHtml(fileData.id);
            // 【修正 0.107】innerHTML を差し替える前に、今出ているサムネイルの
            // 画素バッファを明示的に捨てる。DOM から外すだけでは回収が GC 任せに
            // なり、スーパーサンプリングで 1 枚あたり最大 2.4MB あるため、
            // フォルダを渡り歩くと解放されない画素バッファが積み上がる
            // (実測: 12 枚で 3.8MB が離脱したまま残っていた)。
            releaseGalleryCanvases();
            document.getElementById('folder-attr-container').innerHTML = folderHtml;
            document.getElementById('view-folder').style.display = 'flex';
            document.querySelectorAll('#gallery-container [data-file-index]').forEach(el => {
              thumbObserver.observe(el);
            });
            // 【追加 0.246】一覧の「印刷…」は、ツールバーの印刷と同じパネルを開く
            const rtp = document.querySelector('#folder-attr-container .rt-print');
            if (rtp) rtp.addEventListener('click', (e) => { e.stopPropagation(); PrintUI.open(); });
            // 【v0.98】表の行をクリックしたらそのファイルを開く
            document.querySelectorAll('.record-table tbody tr[data-preview-index]').forEach(tr => {
              tr.addEventListener('click', () => {
                const i = parseInt(tr.dataset.previewIndex, 10);
                if (!Number.isNaN(i)) showPreview(i);
              });
            });
          },
          // 【変更 0.179】文字コードの切り替え・折り返し・CSV の表などは TextView が受け持つ
          text: async (fileData, viewImageEl, token) => {
            await TextView.load(fileData, token);
          },
          cad: async (fileData, viewImageEl, token) => {
            const canvas = document.getElementById('view-cad-drawing');
            canvas.style.display = 'block';
            // 【変更 0.110】自分が作った Renderer をローカルに持つ。
            // 以降は window.currentCadRenderer を読み直さない。読み直すと、
            // 解析を待っている間に別の図面へ切り替わっていた場合に、
            // 「新しい図面の Renderer に古い図面を描く」ことになる。
            const renderer = new CadRenderer(canvas, false);
            window.currentCadRenderer = renderer;
            try {
              const doc = await parseCadInWorker(fileData.file, 30000, 'preview');
              // 【追加 0.110 / 整理 0.111】解析中に別の図面へ移られていたら捨てる。
              //
              // 0.110 は「window.currentCadRenderer が自分でなければ destroy」と
              // 条件を付けていた。既に showPreview 側が destroy 済みの場合に
              // 二重呼び出しを避けたかったのだが、実際にはこの条件は
              // ほぼ常に真になる (showPreview は自分を destroy して null か
              // 次の Renderer に差し替えてから token を進めるため) ので、
              // 避けたかった二重呼び出しをむしろ必ず起こしていた。
              // destroy() を冪等にしたので、条件を外して常に呼ぶ。
              // 「stale なら自分の Renderer は必ず捨てる」と読めるようにする。
              if (isPreviewStale(token)) {
                // 万一グローバルがまだ自分を指していたら、破棄した Renderer への
                // 参照を残さない (ツールバーやレイヤパネルが触りにいくため)。
                if (window.currentCadRenderer === renderer) window.currentCadRenderer = null;
                renderer.destroy();
                return;
              }
              renderer.render(doc);
              renderer.setTheme(ViewTheme.current);
              // 【追加 0.104】ステータスバーの「要素」数はここで初めて確定する。
              renderer.fileData = fileData;
              try { StatusBar.update(); } catch (e) {
                console.debug('StatusBar 更新に失敗', e);
              }
              LayerPanel.render();
              // 【追加 0.132】シートが 2 枚以上あるならページ送りの帯を出す。
              // TIFF のページ送りと同じ帯・同じ操作 (|◀ ◀ ドロップダウン ▶ ▶| と
              // PageUp/PageDown) をそのまま使う。
              if (renderer.sheetCount() > 1) PageBar.attach(CadSheetSource);
              // 【追加 0.131】解析には成功したのに描くものが 1 つも無い場合、
              // 0.130 まではキャンバスが背景色のまま何も出ず、利用者からは
              // 「開いたのに真っ白」としか見えなかった (ステータスバーに
              // 「図形 0」と小さく出るだけ)。エラーとして扱うのは行き過ぎなので
              // (中身が空の図面や、3D 主体で 2D 要素を持たない図面は実在する)、
              // 警告色のトーストで理由の見当だけ伝える。
              if (renderer.drawableCount() === 0) {
                const w = (doc && doc.parseWarn) ? doc.parseWarn.count : 0;
                showToast('この図面には表示できる図形がありませんでした。' +
                  (w > 0 ? '解析中に ' + w.toLocaleString() + ' 件を読み飛ばしています。' : '') +
                  '3D 主体の図面など、本ビューワが対応していない要素だけで' +
                  '構成されている可能性があります。', 'warning');
              }
            } catch (e) {
              // 切り替え済みなら、古い図面の失敗で新しい表示を邪魔しない
              if (isPreviewStale(token)) return;
              console.error(e);
              showToast('CADファイルの読み込みまたは描画に失敗しました: ' + e.message, 'error');
            }
          },
          // 【追加 0.178】Excel・Word
          office: async (fileData, viewImageEl, token) => {
            await OfficeView.load(fileData, token);
          },
          unsupported: async (fileData, viewImageEl, token) => {
            // 【追加 0.179】拡張子からは種類が分からなくても、中身が文字なら文字として出す
            if (fileData.file && await TextView.tryGuess(fileData, token)) return;
            if (isPreviewStale(token)) return;
            showUnsupported();
          }
        };
        // -------------------------------------------------------------------------------------------------
        // =================================================================================================
        // 【追加 0.150】関連の帯 (RefStrip)
        //
        // 「参考図 1 枚 + それを参照している写真」を 1 つの群として、上端の帯に
        // 並べる。写真を見ているときも参考図を見ているときも中身は同じで、
        // 強調されるタイルが動くだけになる。0.149 までは向きごとに別の部品
        // (参考図ボタン / 戻るボタン / 一覧) を出していたので、居場所によって
        // 出るものが変わっていた。
        //
        // ● 写真が参考図を 2 枚以上持つ場合
        //   その写真は 2 つの群に属する。区切り線を挟んで両方とも並べる。
        //   「いまどちらの群を見ているか」という隠れた状態を作らないため。
        //
        // ● 群が変わらないうちは組み直さない
        //   サムネイルには持ち回しの控えが無いので、群の中を 1 枚ずつ送るたびに
        //   組み直すと、20 枚の群では移動のたびに 20 枚を作り直すことになる。
        //   群の同一性は「参考図の正規化した名前の並び」で見て、同じなら強調を
        //   動かすだけにする。
        //
        // ● サムネイルは画像だけ
        //   CAD と PDF はアイコンにする。図面 1 枚の解析に数百ミリ秒かかること
        //   があり、帯は移動のたびに触るため。参考図は写真管理基準の PHOTO/DRA
        //   に置かれる画像が大半なので、実用上はほとんど絵が出る。
        //
        // 【変更 0.245】帯を「参考図の札 + 選んだ札の写真」に組み替えた
        // (reports/写真と参考図の関連表示_UI改善案_0243の検討.md の第1段・第2段、作者が選んだ)。
        // 0.244 までは群を全部並べていたので、写真が参考図を 2 枚以上持つと同じ写真が
        // 2 度並び、別の写真へ移るたびに群が組み替わっていた。
        //
        //   [札 札 札] [◀ 写真 2 / 12 ▶] [写真 写真 写真 …]                     [▲]
        //
        // ● 札
        //   いま見ているファイルの参考図を XML の順に並べる (自分が参考図なら自分を先頭に)。
        //   同梱されていない参考図も灰色の札で出す (0.244 までは帯を開くとどこにも出なかった)。
        //   参考図から写真へ戻る前 (元の写真がある間) は、元の写真の札を並べるので、
        //   兄弟の参考図へそのまま移れる。札が 4 枚以上か幅が足りないときは、
        //   選んでいる札と「▾ 参考図 N」の 1 つにまとめ、押すと一覧を出す。
        // ● 基準 (base)
        //   写真の並びは、選んでいる札 (基準) の写真だけ。持つ状態はこの 1 つ。
        //   帯の中の操作 (札・写真・関連写真の ◀ ▶) と参考図ボタン・属性の「開く」で
        //   移ったときは基準を保ち、ツリー・一覧・検索・右下の送り・履歴で移ったときは
        //   移った先から決め直す (自分が参考図なら自分、写真なら最初の参考図)。
        // ● 関連写真の送り
        //   札と写真のあいだに固定幅で置く。キーは割り当てない (←→ は右下の送りのまま)。
        // ● 戻る
        //   新しい「戻る」は作らない。参考図を開く前に見ていた写真は refReturn に控え、
        //   帯では ▶ の印、畳んだときは右下の「写真に戻る」で示す (どの入口でも同じ)。
        // =================================================================================================
        const RefStrip = {
          KEY: 'edeliv-viewer-refstrip',
          el: null,
          body: null,
          openN: null,
          collapsed: false,
          visible: false, // 札があって帯を出せる状態か
          obs: null,      // 写真の並びの中だけを見る遅延読み込み
          base: '',       // 【追加 0.245】基準の参考図 (正規化した名前)
          keepFor: -1,    // 【追加 0.245】この添字へ帯の中から移るときは基準を保つ
          cardKey: '',    // いま組んである札の鍵
          photoKey: '',   // いま組んである写真の並びの鍵 (= 基準)
          cards: [],      // { key, index (同梱なしは -1), raw, photos }
          photos: [],     // 基準の写真の添字
          cardsEl: null, navEl: null, photosEl: null, menuEl: null,
          init() {
            RefStrip.el = document.getElementById('ref-strip');
            if (!RefStrip.el) return;
            RefStrip.body = RefStrip.el.querySelector('.rs-body');
            RefStrip.openN = RefStrip.el.querySelector('.rs-open-n');
            let v = null;
            try { v = localStorage.getItem(RefStrip.KEY); } catch (e) {}
            RefStrip.collapsed = (v === '1');
            RefStrip.el.querySelector('.rs-toggle').onclick = (e) => {
              e.stopPropagation();
              RefStrip.setCollapsed(true);
            };
            RefStrip.el.querySelector('.rs-open').onclick = (e) => {
              e.stopPropagation();
              RefStrip.setCollapsed(false);
            };
            // preventDefault を呼ぶので passive:false が要る。
            RefStrip.el.addEventListener('wheel', RefStrip.onWheel, { passive: false });
            // 札の一覧は外を押すか Esc で閉じる
            document.addEventListener('pointerdown', (e) => {
              if (RefStrip.menuEl && !RefStrip.menuEl.hidden &&
                !e.target.closest('.rs-menu') && !e.target.closest('.rs-more')) RefStrip.closeMenu(false);
            }, true);
          },
          get expanded() {
            return RefStrip.visible && !RefStrip.collapsed;
          },
          // 成果品を読み直すときに全部捨てる。畳んだ/開いたの設定だけは残す。
          reset() {
            RefStrip.visible = false;
            RefStrip.base = '';
            RefStrip.keepFor = -1;
            RefStrip.cardKey = '';
            RefStrip.photoKey = '';
            RefStrip.cards = [];
            RefStrip.photos = [];
            RefStrip.closeMenu(false);
            RefStrip.disconnectObs();
            if (RefStrip.body) RefStrip.body.innerHTML = '';
            RefStrip.cardsEl = RefStrip.navEl = RefStrip.photosEl = null;
            RefStrip.apply();
          },
          // 【追加 0.151】帯の上のホイールを横送りにする。
          // ブラウザが縦の回転を自動で横へ回してくれることを当てにしていたが、
          // 実測では overflow-x:auto のこの帯の上で回しても scrollLeft は動か
          // なかった (拡大縮小が止まっただけで、帯は動かないまま)。明示的に送る。
          // 【変更 0.245】送るのは写真の並びだけ。
          onWheel(e) {
            const b = RefStrip.photosEl;
            if (!b || !RefStrip.expanded || e.target.closest('.rs-menu')) return;
            e.preventDefault();   // 帯の上で下の写真が拡大縮小されないように
            if (b.scrollWidth <= b.clientWidth) return;   // 送る先が無い
            // 横の回転(横スクロール付きマウス・トラックパッド)はそのまま使い、
            // 縦の回転は横に読み替える。行単位で来る環境では 1 行を 16px とする。
            let d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
            if (e.deltaMode === 1) d *= 16;
            if (!d) return;
            b.scrollLeft += d;
          },
          // 【追加 0.245】札を作る元のファイル。参考図を見ていて、開く前の写真が
          // 控えてあるときはその写真 (兄弟の参考図へ移れるように)。それ以外は自分。
          cardSourceOf(index) {
            const rr = AppState.refReturn;
            if (rr && rr.to === index && AppState.files[rr.from]) return rr.from;
            return index;
          },
          // 札の並び。自分が参考図なら自分を先頭に、続いて XML に書かれた順の参考図。
          // 同梱されていない参考図も (index:-1 で) 入れる。
          cardsFor(index) {
            const cards = [];
            const seen = new Set();
            const addKey = (key, raw) => {
              if (!key || seen.has(key)) return;
              seen.add(key);
              const i = refIndexOf(key, src);   // 【変更 0.279】同じ成果品の中の図 (R1)
              const photos = i >= 0 ? refSourcesOf(AppState.files[i]) : [];
              // 同梱されているのに写真が 1 枚も無いものは札にしない (並べる写真が無いため)
              if (i >= 0 && photos.length === 0) return;
              cards.push({ key: key, index: i, raw: raw, photos: photos });
            };
            const addSelf = (i) => {
              const f = AppState.files[i];
              if (f && f.name && refSourcesOf(f).length > 0) addKey(normRefName(f.name), f.name);
            };
            const addRefsOf = (i) => {
              const f = AppState.files[i];
              if (f && f.refFiles) f.refFiles.forEach(raw => addKey(normRefName(raw), String(raw).trim()));
            };
            const src = RefStrip.cardSourceOf(index);
            addSelf(src);
            addRefsOf(src);
            // 元の写真の札を並べているときも、いま見ている参考図は必ず入れる
            if (src !== index) addSelf(index);
            return cards;
          },
          // 札から基準を決める。保てるなら保ち、だめなら自分、次に最初の同梱された札。
          chooseBase(index, cards, keep) {
            const ok = (k) => cards.some(c => c.key === k && c.index >= 0);
            if (keep && ok(RefStrip.base)) return RefStrip.base;
            const f = AppState.files[index];
            const self = f && f.name ? normRefName(f.name) : '';
            if (ok(self)) return self;
            const first = cards.find(c => c.index >= 0);
            return first ? first.key : '';
          },
          // showPreview から呼ぶ。帯を開いた状態で出せたかを返す
          // (呼び出し側は、出せなかったときだけ右下のボタンを出す)。
          update(index, fileData) {
            if (!RefStrip.el) return false;
            const keep = RefStrip.keepFor === index;
            RefStrip.keepFor = -1;
            const cards = RefStrip.cardsFor(index);
            const base = RefStrip.chooseBase(index, cards, keep);
            if (!base) {
              RefStrip.reset();
              return false;
            }
            RefStrip.base = base;
            RefStrip.cards = cards;
            RefStrip.closeMenu(false);
            const baseCard = cards.find(c => c.key === base);
            const cardKey = cards.map(c => c.key + (c.index < 0 ? '!' : '')).join('|') + '#' + base;
            if (!RefStrip.body.firstChild) RefStrip.skeleton();
            if (cardKey !== RefStrip.cardKey) {
              RefStrip.buildCards();
              RefStrip.cardKey = cardKey;
            }
            if (base !== RefStrip.photoKey) {
              RefStrip.photos = baseCard.photos;
              RefStrip.buildPhotos();
              RefStrip.photoKey = base;
            }
            RefStrip.visible = true;
            // 畳んだときのつまみ。参考図の数と、基準の参考図の写真の数を分けて出す
            // (0.244 までの「関連 (N)」は群のタイル数の合計で、どちらとも合わなかった)。
            if (RefStrip.openN) {
              RefStrip.openN.textContent = '🗺️ ' + cards.length + '・📷 ' + RefStrip.photos.length;
              RefStrip.openN.parentElement.title = '関連の帯を開く (参考図 ' + cards.length +
                ' 件・' + refLabelOf(AppState.files[baseCard.index]) + ' の写真 ' + RefStrip.photos.length + ' 枚)';
            }
            RefStrip.apply();
            RefStrip.mark(index);
            return RefStrip.expanded;
          },
          apply() {
            const pane = document.getElementById('content-pane');
            RefStrip.el.classList.toggle('show', RefStrip.visible);
            RefStrip.el.classList.toggle('expanded', RefStrip.expanded);
            RefStrip.el.classList.toggle('is-collapsed', RefStrip.visible && RefStrip.collapsed);
            if (pane) pane.classList.toggle('has-strip', RefStrip.expanded);
          },
          setCollapsed(v) {
            RefStrip.collapsed = !!v;
            try { localStorage.setItem(RefStrip.KEY, RefStrip.collapsed ? '1' : '0'); } catch (e) {}
            RefStrip.closeMenu(false);
            RefStrip.apply();
            if (RefStrip.expanded) {
              RefStrip.buildCards();   // 畳んでいる間は幅が測れないので、開いたら札を組み直す
              RefStrip.mark(AppState.currentIndex);
            }
            // 帯を畳んだら右下のボタンが要る。開いたら要らない。
            const f = AppState.files[AppState.currentIndex];
            if (f) renderRefButtons(AppState.currentIndex, f);
          },
          skeleton() {
            RefStrip.body.innerHTML = '';
            RefStrip.cardsEl = document.createElement('div');
            RefStrip.cardsEl.className = 'rs-cards';
            RefStrip.cardsEl.setAttribute('role', 'group');
            RefStrip.cardsEl.setAttribute('aria-label', '参考図');
            RefStrip.navEl = document.createElement('div');
            RefStrip.navEl.className = 'rs-nav';
            RefStrip.navEl.setAttribute('role', 'group');
            RefStrip.navEl.innerHTML =
              '<button class="rs-nav-prev" title="この参考図の前の写真">◀</button>' +
              '<span class="rs-nav-pos"></span>' +
              '<button class="rs-nav-next" title="この参考図の次の写真">▶</button>';
            RefStrip.navEl.querySelector('.rs-nav-prev').onclick = (e) => { e.stopPropagation(); RefStrip.step(-1); };
            RefStrip.navEl.querySelector('.rs-nav-next').onclick = (e) => { e.stopPropagation(); RefStrip.step(1); };
            RefStrip.photosEl = document.createElement('div');
            RefStrip.photosEl.className = 'rs-photos';
            RefStrip.photosEl.setAttribute('role', 'group');
            RefStrip.body.appendChild(RefStrip.cardsEl);
            RefStrip.body.appendChild(RefStrip.navEl);
            RefStrip.body.appendChild(RefStrip.photosEl);
            RefStrip.cardKey = '';
            RefStrip.photoKey = '';
          },
          // 札を 1 枚ずつ並べるか、まとめるか。4 枚以上か、並べると写真の並びが
          // 狭くなりすぎる (帯の幅の 4 割を超える) ときにまとめる。
          // 幅が 520px に満たないときは、選んでいる札も「▾」の中に入れる ('tight')。
          // スマホの縦では、札と送りだけで帯が埋まり写真が見えなくなるため。
          compactCards() {
            const n = RefStrip.cards.length;
            const w = RefStrip.el.clientWidth;
            if (w > 0 && w < 520 && n >= 2) return 'tight';
            if (n >= 4) return true;
            return w > 0 && n >= 2 && n * 92 > w * 0.4;
          },
          buildCards() {
            const c = RefStrip.cardsEl;
            if (!c) return;
            RefStrip.closeMenu(false);
            c.innerHTML = '';
            const cards = RefStrip.cards;
            const compact = RefStrip.compactCards();
            cards.forEach(card => {
              if (compact && (compact === 'tight' || card.key !== RefStrip.base)) return;
              c.appendChild(RefStrip.cardTile(card));
            });
            if (compact) {
              const more = document.createElement('button');
              more.className = 'rs-more';
              more.title = 'この写真の参考図をすべて表示 (' + cards.length + ' 件)';
              more.setAttribute('aria-haspopup', 'true');
              more.setAttribute('aria-expanded', 'false');
              const missing = cards.filter(x => x.index < 0).length;
              // 'tight' では選んでいる札の名前もここに出す (札そのものは一覧から開く)
              const bc = cards.find(x => x.key === RefStrip.base);
              const bname = compact === 'tight' && bc && bc.index >= 0 ? refCapOf(AppState.files[bc.index]) : '';
              more.innerHTML = '<span class="rs-more-arrow">▾</span>' +
                (bname ? '<span class="rs-more-base">✓ ' + escapeHtml(bname) + '</span>' : '<span>参考図</span>') +
                '<span>' + cards.length + ' 件</span>' +
                (missing ? '<span class="rs-more-miss">同梱なし ' + missing + '</span>' : '');
              more.onclick = (e) => { e.stopPropagation(); RefStrip.toggleMenu(); };
              c.appendChild(more);
            }
            RefStrip.loadCardThumbs();
          },
          // 札。押すとその参考図を開いて基準にする。同梱なしは案内だけ出して何も変えない。
          cardTile(card) {
            const missing = card.index < 0;
            const f = missing ? null : AppState.files[card.index];
            const b = document.createElement('button');
            const sel = card.key === RefStrip.base;
            b.className = 'rs-tile is-ref' + (sel ? ' is-base' : '') + (missing ? ' is-missing' : '');
            b.dataset.key = card.key;
            if (!missing) b.dataset.i = String(card.index);
            const label = missing ? card.raw : refLabelOf(f);
            b.title = missing
              ? '参考図: ' + card.raw + '\nこの参考図は電子成果品に含まれていません'
              : '参考図: ' + label + (f.name ? '\n' + f.name : '') + '\nこの参考図の写真 ' + card.photos.length + ' 枚' +
                (sel ? '\n(いま写真を並べている参考図)' : '');
            if (sel) b.setAttribute('aria-pressed', 'true');
            const th = document.createElement('div');
            th.className = 'rs-thumb';
            if (missing) {
              const d = document.createElement('div');
              d.className = 'rs-icon';
              d.textContent = '🗺️';
              th.appendChild(d);
              const note = document.createElement('div');
              note.className = 'rs-miss';
              note.textContent = '同梱なし';
              th.appendChild(note);
            } else {
              th.appendChild(RefStrip.thumbNode(f, card.index));
              const bd = document.createElement('div');
              bd.className = 'rs-badge';
              bd.textContent = sel ? '✓' : '🗺️';
              th.appendChild(bd);
              const n = document.createElement('div');
              n.className = 'rs-count';
              n.textContent = '📷' + card.photos.length;
              th.appendChild(n);
            }
            const cap = document.createElement('div');
            cap.className = 'rs-cap';
            cap.textContent = missing ? card.raw.replace(/^.*[\\/]/, '') : refCapOf(f);
            b.appendChild(th);
            b.appendChild(cap);
            b.onclick = (e) => {
              e.stopPropagation();
              RefStrip.pickCard(card);
            };
            return b;
          },
          pickCard(card) {
            RefStrip.closeMenu(false);
            if (card.index < 0) {
              // 押す前から灰色で分かるようにしてあるが、押されたら理由と XML の綴りを出す。
              // 主画面・基準・元の写真はどれも変えない。
              showToast('参考図「' + card.raw + '」は電子成果品に含まれていません。電子成果品フォルダ内にファイルが存在するか確認してください。', 'warning');
              return;
            }
            RefStrip.openRef(card.index);
          },
          // 【追加 0.245】参考図を開く入口をここにまとめる (札・右下の参考図ボタン・属性の「開く」)。
          // 0.244 までは帯のタイルだけ showPreview を直接呼び、元の写真を控えていなかった。
          openRef(refIndex) {
            const cur = AppState.currentIndex;
            const rf = AppState.files[refIndex];
            if (!rf) return;
            RefStrip.base = normRefName(rf.name);
            RefStrip.keepFor = refIndex;
            if (cur === refIndex) {
              // 同じ参考図を押しただけ。基準だけ切り替える
              const f = AppState.files[cur];
              if (f) { RefStrip.update(cur, f); renderRefButtons(cur, f); }
              return;
            }
            // 元の写真: いまの写真がこの図を挙げていればそれ。参考図から兄弟の参考図へ
            // 移るときは、最初の写真を引き継ぐ。どちらでもなければ、いま見ているもの。
            let from = cur;
            const curF = AppState.files[cur];
            const lists = curF && curF.refFiles && curF.refFiles.some(r => normRefName(r) === RefStrip.base);
            if (!lists && AppState.refReturn && AppState.refReturn.to === cur && AppState.files[AppState.refReturn.from]) {
              from = AppState.refReturn.from;
            }
            AppState.refReturn = (from >= 0 && from !== refIndex) ? { from: from, to: refIndex } : null;
            showPreview(refIndex);
          },
          // 帯の中から写真へ移る。基準は保つ。
          openPhoto(i) {
            RefStrip.keepFor = i;
            showPreview(i);
          },
          // 関連写真の送り。参考図を見ているとき (並びの中にいないとき) は ▶ で先頭へ。
          step(dir) {
            const list = RefStrip.photos;
            if (!list.length) return;
            const at = list.indexOf(AppState.currentIndex);
            let j;
            if (at < 0) j = dir > 0 ? 0 : -1;
            else j = at + dir;
            if (j < 0 || j >= list.length) return;
            RefStrip.openPhoto(list[j]);
          },
          updateNav(index) {
            const nav = RefStrip.navEl;
            if (!nav) return;
            const list = RefStrip.photos;
            const at = list.indexOf(index);
            const pos = nav.querySelector('.rs-nav-pos');
            pos.textContent = '写真 ' + (at < 0 ? '–' : (at + 1)) + ' / ' + list.length;
            const bf = AppState.files[refIndexOf(RefStrip.base, index)];   // 【変更 0.279】
            const name = bf ? refLabelOf(bf) : '';
            pos.title = name + ' の写真 ' + list.length + ' 枚' + (at < 0 ? '' : ' のうち ' + (at + 1) + ' 枚目');
            nav.setAttribute('aria-label', 'この参考図の写真の送り: ' + pos.title);
            nav.querySelector('.rs-nav-prev').disabled = at <= 0;
            nav.querySelector('.rs-nav-next').disabled = at >= list.length - 1;
            if (RefStrip.photosEl) RefStrip.photosEl.setAttribute('aria-label', name + ' の写真');
          },
          toggleMenu() {
            if (RefStrip.menuEl && !RefStrip.menuEl.hidden) RefStrip.closeMenu(true);
            else RefStrip.openMenu();
          },
          openMenu() {
            let m = RefStrip.menuEl;
            if (!m) {
              m = document.createElement('div');
              m.className = 'rs-menu';
              m.setAttribute('role', 'menu');
              m.hidden = true;
              m.addEventListener('keydown', (e) => {
                const items = [...m.querySelectorAll('.rs-menu-item')];
                const k = items.indexOf(document.activeElement);
                if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); RefStrip.closeMenu(true); }
                else if (e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); (items[k + 1] || items[0]).focus(); }
                else if (e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); (items[k - 1] || items[items.length - 1]).focus(); }
                else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') e.stopPropagation();
                else if (e.key === 'Tab') RefStrip.closeMenu(false);
              });
              RefStrip.el.appendChild(m);
              RefStrip.menuEl = m;
            }
            m.innerHTML = '';
            RefStrip.cards.forEach(card => {
              const b = document.createElement('button');
              b.className = 'rs-menu-item' + (card.key === RefStrip.base ? ' is-base' : '') + (card.index < 0 ? ' is-missing' : '');
              b.setAttribute('role', 'menuitem');
              const f = card.index >= 0 ? AppState.files[card.index] : null;
              const title = f ? refLabelOf(f) : card.raw;
              const name = f ? f.name : '';
              b.innerHTML = '<span class="rs-mi-mark">' + (card.key === RefStrip.base ? '✓' : '🗺️') + '</span>' +
                '<span class="rs-mi-title">' + escapeHtml(title) +
                (name && name !== title ? '<small>' + escapeHtml(name) + '</small>' : '') + '</span>' +
                '<span class="rs-mi-n">' + (f ? '📷 ' + card.photos.length + ' 枚' : '同梱なし') + '</span>';
              b.onclick = (e) => { e.stopPropagation(); RefStrip.pickCard(card); };
              m.appendChild(b);
            });
            m.hidden = false;
            const more = RefStrip.el.querySelector('.rs-more');
            if (more) {
              more.setAttribute('aria-expanded', 'true');
              m.style.left = Math.max(4, more.getBoundingClientRect().left - RefStrip.el.getBoundingClientRect().left) + 'px';
            }
            const first = m.querySelector('.is-base') || m.querySelector('.rs-menu-item');
            if (first) first.focus();
          },
          // focusBack: 一覧を閉じたら開いたボタンへ戻す (キーで閉じたとき)
          closeMenu(focusBack) {
            const m = RefStrip.menuEl;
            if (!m || m.hidden) return;
            m.hidden = true;
            const more = RefStrip.el && RefStrip.el.querySelector('.rs-more');
            if (more) {
              more.setAttribute('aria-expanded', 'false');
              if (focusBack) more.focus();
            }
          },
          buildPhotos() {
            RefStrip.disconnectObs();
            const p = RefStrip.photosEl;
            p.innerHTML = '';
            RefStrip.photos.forEach(pi => p.appendChild(RefStrip.tile(pi)));
            p.scrollLeft = 0;
            RefStrip.observe();
          },
          tile(i) {
            const f = AppState.files[i];
            const b = document.createElement('button');
            b.className = 'rs-tile';
            b.dataset.i = String(i);
            b.title = refLabelOf(f) + (f && f.name ? '\n' + f.name : '');
            const th = document.createElement('div');
            th.className = 'rs-thumb';
            th.appendChild(RefStrip.thumbNode(f, i));
            const cap = document.createElement('div');
            cap.className = 'rs-cap';
            cap.textContent = refCapOf(f);
            b.appendChild(th);
            b.appendChild(cap);
            b.onclick = (e) => {
              e.stopPropagation();
              RefStrip.openPhoto(i);
            };
            return b;
          },
          thumbNode(f, i) {
            if (f && f.type === 'image') {
              const img = document.createElement('img');
              img.dataset.i = String(i);
              img.alt = '';
              return img;
            }
            const d = document.createElement('div');
            d.className = 'rs-icon';
            const ext = (f && f.name ? f.name.split('.').pop() : '').toLowerCase();
            d.textContent = (f && f.type === 'cad') || FileTypeConfig.cad.exts.includes(ext)
              ? FileTypeConfig.cad.icon
              : (f && f.type === 'text' ? '📝' : (f && f.type === 'office' ? (/^x/.test(ext) ? '📗' : (/^p/.test(ext) ? '📙' : '📘')) : '📄'));   // 【変更 0.178】
            return d;
          },
          // 縮小画像を 1 枚読み込む。TIFF は自前で展開する。
          loadThumb(el) {
            const f = AppState.files[Number(el.dataset.i)];
            if (!f || !f.file) return;
            const ext = (f.name.split('.').pop() || '').toLowerCase();
            if (ext === 'tif' || ext === 'tiff') {
              const generation = AppState.datasetGeneration;
              const stale = () => !el.isConnected || generation !== AppState.datasetGeneration;
              decodeTiffToBlobUrl(f.file, stale).then(u => {
                if (stale()) { revokePreviewUrl(u); return; }
                el.onload = () => revokePreviewUrl(u);
                el.onerror = () => revokePreviewUrl(u);
                el.src = u;
              }).catch(error => {
                if (!stale() && error.name !== 'AbortError') showTiffThumbnailError(el, error, 'rs-icon');
              });
            } else {
              // 【変更 0.250】SVGZ は展開した SVG を出す
              const p = ext === 'svgz' ? Svgz.toSvg(f.file, false) : Promise.resolve(f.file);   // 【変更 0.251】覚えない (R2)
              p.then(src => {
                if (!el.isConnected) return;
                const u = createTrackedObjectURL(src);
                el.onload = () => revokePreviewUrl(u);
                el.onerror = () => revokePreviewUrl(u);
                el.src = u;
              }).catch(e => { if (el.isConnected) showTiffThumbnailError(el, e, 'rs-icon'); });
            }
          },
          // 札は多くて 3 枚 (まとめたときは 1 枚) なので、すぐ読み込む。
          loadCardThumbs() {
            if (!RefStrip.cardsEl) return;
            RefStrip.cardsEl.querySelectorAll('img[data-i]').forEach(el => RefStrip.loadThumb(el));
          },
          // 写真の並びの中に入ってきたものだけ読み込む。ギャラリーの thumbObserver は
          // root が一覧なのでここでは効かない。並びを root にした別の観測を持つ。
          observe() {
            const p = RefStrip.photosEl;
            if (!p) return;
            if (!('IntersectionObserver' in window)) {
              p.querySelectorAll('img[data-i]').forEach(el => RefStrip.loadThumb(el));
              return;
            }
            RefStrip.obs = new IntersectionObserver((ents, o) => {
              ents.forEach(en => {
                if (!en.isIntersecting) return;
                o.unobserve(en.target);
                RefStrip.loadThumb(en.target);
              });
            }, { root: p, rootMargin: '0px 200px' });
            p.querySelectorAll('img[data-i]').forEach(el => RefStrip.obs.observe(el));
          },
          disconnectObs() {
            if (RefStrip.obs) {
              RefStrip.obs.disconnect();
              RefStrip.obs = null;
            }
          },
          // 強調を動かし、見えていなければ横に送る。
          // scrollIntoView は祖先も動かしうるので、並びの中だけを自分で送る。
          mark(index) {
            if (!RefStrip.body) return;
            RefStrip.updateNav(index);
            const from = (AppState.refReturn && AppState.refReturn.to === index)
              ? AppState.refReturn.from : -1;
            let cur = null;
            RefStrip.body.querySelectorAll('.rs-tile').forEach(t => {
              const i = t.dataset.i === undefined ? -2 : Number(t.dataset.i);
              t.classList.toggle('is-current', i === index);
              t.classList.toggle('is-from', i === from && i !== index);
              if (i === index && !t.classList.contains('is-ref')) cur = t;
            });
            const b = RefStrip.photosEl;
            if (!b || !RefStrip.expanded) return;
            // 幅が取れていないときは送らない。ウインドウが最小化されていたり、
            // まだ配置が済んでいないと clientWidth が 0 になり、そのまま計算
            // すると見当違いの位置まで送ってしまう (実測: 先頭を選んでいるのに
            // scrollLeft が 160 になった)。幅が戻ったときは resize で送り直す。
            if (b.clientWidth <= 0) return;
            // 参考図を見ているときは、元の写真が見えるように送る
            if (!cur && from >= 0) cur = b.querySelector('.rs-tile[data-i="' + from + '"]');
            if (!cur) return;
            const bx = b.getBoundingClientRect().left;
            const left = cur.getBoundingClientRect().left - bx + b.scrollLeft;
            const w = cur.offsetWidth;
            if (left < b.scrollLeft) b.scrollLeft = Math.max(0, left - 8);
            else if (left + w > b.scrollLeft + b.clientWidth) b.scrollLeft = left + w - b.clientWidth + 8;
          }
        };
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
        // -------------------------------------------------------------------------------------------------
        // 右下のボタンに出す名前。ツリーと同じ表示名を使い、無ければファイル名。
        // 0.148 までの参考図ボタンと同じ決め方。
        function refLabelOf(f) {
          if (!f) return '';
          return f.smartLabel || f.name || '';
        }
        // -------------------------------------------------------------------------------------------------
        // 【追加 0.150】帯のタイルに出す名前。こちらは表題だけにする。
        // ツリーの表示名は「[施工状況写真] 護岸工 施工状況 1」のように写真区分の
        // 接頭辞が付く。帯では同じ群のタイルに同じ接頭辞が並ぶうえ、幅が 96px
        // しかないので、接頭辞で埋まって肝心の表題が読めなくなる。
        function refCapOf(f) {
          if (!f) return '';
          return f.title || f.smartLabel || f.name || '';
        }
        // -------------------------------------------------------------------------------------------------
        // 右下のボタン群。
        // 【変更 0.150】関連の帯が開いているあいだは何も出さない。同じ行き先への
        // 入口が画面に 2 つ出るのを避けるため。帯を畳んでいるとき (または群が
        // 無くて帯が出ないとき) だけ、0.149 と同じ 2 種類を出す。
        //   📷 写真に戻る: ○○   参考図ボタンで飛んで来たときだけ
        //   🗺️ 参考図: ○○       この写真の参考図へ
        // 0.149 の「この図の写真 (N件)」の一覧は帯に吸収したので無くした。
        function renderRefButtons(index, fileData) {
          const refContainer = document.getElementById('floating-ref-container');
          if (!refContainer) return;
          refContainer.innerHTML = '';

          // 飛んで来た控えは、飛び先を離れた時点で捨てる。持ち続けると、後から
          // 別の道で同じ図を開いたときに、関係の無い写真へ戻る案内が出てしまう。
          // 帯の ▶ 印もこの控えを見るので、帯だけのときもここで面倒を見る。
          let backIndex = -1;
          if (AppState.refReturn && AppState.refReturn.to === index) {
            backIndex = AppState.refReturn.from;
          } else {
            AppState.refReturn = null;
          }
          if (RefStrip.expanded) return;

          if (backIndex >= 0 && AppState.files[backIndex]) {
            const backBtn = document.createElement('button');
            backBtn.className = 'floating-ref-btn is-back';
            backBtn.title = '参考図を開く前に見ていた写真へ戻ります';
            backBtn.innerHTML = '<span style="font-size:18px;">📷</span> 写真に戻る: ' +
              escapeHtml(refLabelOf(AppState.files[backIndex]));
            backBtn.onclick = (e) => {
              e.stopPropagation();
              RefStrip.openPhoto(backIndex);   // 【変更 0.245】帯の基準は保つ
            };
            refContainer.appendChild(backBtn);
          }

          if (fileData.refFiles && fileData.refFiles.length > 0) {
            // 【修正 0.149】重複の判定を、正規化した名前でするようにした。
            // 0.148 までは生の文字列のまま Set に入れていたので、同じ図が
            // 「位置図.JPG」と「位置図.jpg」、あるいはフォルダ付きと無しの
            // 2 通りで書かれていると、同じ図へ飛ぶ同じ表題のボタンが 2 つ
            // 並んでいた。表示に使う文字列は最初に出てきた書き方のままにする。
            const uniqueRefs = [];
            const seenRefs = new Set();
            fileData.refFiles.forEach(rn => {
              const k = normRefName(rn);
              if (!k || seenRefs.has(k)) return;
              seenRefs.add(k);
              uniqueRefs.push(rn);
            });
            uniqueRefs.forEach(refName => {
              let displayTitle = refName;
              // 【修正 0.148】jumpToFileName と同じ正規化を通す。ここだけ素の
              // toLowerCase() のままだと、フォルダ付きで書かれた参考図はボタンの
              // 表題がファイル名のままなのに押すと開ける、というちぐはぐな状態になる。
              const lowerRefName = normRefName(refName);
              const targetIndex = refIndexOf(lowerRefName, index);   // 【変更 0.279】同じ成果品の中の図 (R1)
              const targetObj = targetIndex !== -1 ? AppState.files[targetIndex] : null;
              if (targetObj && targetObj.smartLabel) {
                displayTitle = targetObj.smartLabel;
              }
              const btn = document.createElement('button');
              // 【変更 0.152】実体が同梱されていない参考図は、押す前に分かるように
              // する。0.151 までは同じ見た目のボタンが出て、押して初めて
              // 「見つかりませんでした」と言われていた。
              const missing = targetIndex === -1;
              btn.className = 'floating-ref-btn' + (missing ? ' is-missing' : '');
              if (missing) btn.title = 'この参考図は電子成果品に含まれていません';
              btn.innerHTML = `<span style="font-size:18px;">🗺️</span> 参考図: ${escapeHtml(displayTitle)}` +
                (missing ? '<span class="ref-missing-note">同梱なし</span>' : '');
              btn.onclick = (e) => {
                e.stopPropagation();
                jumpToFileName(refName);
              };
              refContainer.appendChild(btn);
            });
          }
        }
        // -------------------------------------------------------------------------------------------------
        async function showPreview(index, options = {}) {
          if (index < 0 || index >= AppState.files.length) return;
          if (AppState.currentIndex === index && !options.force) {
            // 【修正 v0.89】同じファイルを再選択したとき isNavigating が true のまま
            // 残り、次の通常選択が履歴に積まれなくなっていた。
            AppState.isNavigating = false;
            updateHistoryButtons();
            return;
          }
          if (!AppState.isNavigating && !options.force) {
            AppState.history.splice(AppState.historyPointer + 1);
            AppState.history.push(index);
            AppState.historyPointer++;
          }
          AppState.isNavigating = false;
          updateHistoryButtons();
          NativePdf.stop();
          if (PdfMetadata.cancel) PdfMetadata.cancel();
          PdfPane.dispose();
          OfficeView.dispose();   // 【追加 0.178】
          TextView.dispose();     // 【追加 0.179】
          if (AppState.previewUrl) {
            revokePreviewUrl(AppState.previewUrl);
            AppState.previewUrl = null;
          }
          if (window.currentCadRenderer) {
            window.currentCadRenderer.destroy();
            window.currentCadRenderer = null;
          }
          AppState.currentIndex = index;
          PdfDisplay.begin(AppState.files[index], options);
          PdfDisplay.update();
          // 【追加 0.110】この表示の世代番号。await をまたぐ処理は、
          // 自分の番がまだ続いているかをこの番号で確かめる。
          const token = ++AppState.previewToken;
          const attrToken = ++AppState.attrToken;
          cancelCadParse('preview');   // 【追加 0.212】前の図面の解析を止める (コードレビュー_0209 の M1)
          PdfFocus.handed = false;
          clearTimeout(PdfFocus.timer);
          const fileData = AppState.files[index];
          PageBar.hide();
          LayerPanel.hide();
          SvgLayers.dispose();   // 【追加 0.195】
          document.querySelectorAll('.viewer-element').forEach(el => el.style.display = 'none');
          document.getElementById('view-text').textContent = '';
          const viewImageEl = document.getElementById('view-image');
          viewImageEl.removeAttribute('src');
          if (typeof window.resetImageTransform === 'function') window.resetImageTransform();
          document.getElementById('view-doc').src = 'about:blank';
          if (fileData.type !== 'unsupported' && fileData.type !== 'folder' && fileData.type !== 'text' && fileData.type !== 'cad' &&
            fileData.type !== 'office' && fileData.file) {   // 【変更 0.178】office も URL は要らない
            AppState.previewUrl = createTrackedObjectURL(fileData.file);
          }
          const strategy = PreviewStrategies[fileData.type] || PreviewStrategies.unsupported;
          await strategy(fileData, viewImageEl, token);
          // 【追加 0.110】表示の組み立てに時間がかかっている間に別のファイルへ
          // 移られていたら、この先 (属性パネル・参照図面ボタン・ステータスバー) は
          // すべて古い情報なので、書かずに終える。
          if (isPreviewStale(token)) return;
          AppState.isThumbPaused = false;
          processThumbQueue();
          // サニタイズ処理を通して安全に挿入
          const rawHtml = fileData.attrHtml || `<div class="attr-row attr-note">※XML上に紐づく属性情報が見つかりません。</div>`;
          const attrEl = document.getElementById('overlay-attr');
          attrEl.innerHTML = safeSanitize(rawHtml);
          // 【追加 0.152】属性の中の参考図ボタンにも「同梱なし」を出す。
          // このボタンの文字列は XML を解析した時点で作られており、そのときには
          // まだ逆引き索引もファイル名の索引も無い。差し込んだ後の DOM を見て
          // 印を付けるのが、解析側に手を入れずに済む一番素直な方法。
          attrEl.querySelectorAll('.ref-jump-btn[data-filename]').forEach(b => {
            const nm = b.getAttribute('data-filename') || '';
            if (refIndexOf(normRefName(nm), index) >= 0) return;   // 【変更 0.279】
            b.classList.add('is-missing');
            b.title = 'この参考図は電子成果品に含まれていません';
            b.textContent = '🗺️ ' + nm + ' (同梱なし)';
          });
          // 【追加 v0.89】XML由来の属性に続けて、ファイル自身の属性(形式・バージョン・
          // 文字コード等)と EXIF を非同期で追記する。表示中のファイルが切り替わって
          // いたら破棄する(遅延して古い情報が出るのを防ぐ)。
          if (fileData.file) {
            FileInfo.html(fileData).then(extra => {
              if (attrToken !== AppState.attrToken || isPreviewStale(token)) return;
              if (extra) attrEl.insertAdjacentHTML('beforeend', safeSanitize(extra));
              // 【追加 0.219】信憑性確認・改ざん検知の結果を先頭の段 (管理XMLの属性情報) にも 1 行で出す
              const ar = PhotoAuth.isTarget(fileData.name) ? PhotoAuth.cache.get(fileData.file) : null;
              if (ar) {
                const sum = safeSanitize(PhotoAuth.summaryRow(ar, true));
                const hd = attrEl.querySelector('.attr-header');
                if (hd) hd.insertAdjacentHTML('afterend', sum); else attrEl.insertAdjacentHTML('afterbegin', sum);
              }
            }).catch(() => {});
          }
          // 【変更 0.150】関連の帯を先に更新し、右下のボタンはその結果で決める。
          RefStrip.update(index, fileData);
          renderRefButtons(index, fileData);
          // ツリーの選択状態を同期(祖先を自動展開してスクロール)
          if (TreeView.rootEl) TreeView.select(fileData.id, true);
          // ツールバーの状態(上へ/ルート/前後ボタン)を更新
          updateNavState();
        }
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
        // =================================================================================================
        // 【v0.95】分類表示モードのツリーを組み立てる
        //
        // フォルダ表示のツリーをたどり、分類定義を持つフォルダ (PHOTO / DRAWING) に
        // 出会ったら、その配下を「実フォルダ構成」から「分類階層」に差し替える。
        // それ以外のフォルダはそのまま。
        // グループノードは AppState.files にも type:'folder' として登録し、
        // groupMembers に直下の子 id を持たせる。これでグループを選ぶと、その
        // グループの写真だけがサムネイル一覧に出る。
        // =================================================================================================
        const GROUP_ID_SEP = '::g::';   // 実パスには絶対に現れない区切り

        // 【追加 0.104】分類ノードのラベル。
        // 要領は「対象工種」などをコードで記録するので、XML には 001 のような値しか
        // 入っていないことがある。それだけ出しても何の階層か分からないため、
        // 値が数字・英数字だけのコードに見えるときは階層名を前に付ける。
        //   'ボックスカルバート' → そのまま
        //   '001'               → '対象工種 001'
        function labelForGroup(levelName, value) {
          const v = String(value == null ? '' : value).trim();
          if (!v || !levelName) return v;
          // 全角/半角の英数字・記号だけで、日本語(かな・漢字)を含まない短い値をコードとみなす
          const hasJa = /[぀-ヿ㐀-鿿]/.test(v);
          const looksCode = !hasJa && v.length <= 8 && /^[0-9A-Za-z０-９Ａ-Ｚ\-_.]+$/.test(v);
          return looksCode ? levelName + ' ' + v : v;
        }

        // 【追加 0.104】要領・基準に載っているフォルダ名の一覧。
        // 工事完成図書 / 業務成果 / 地質・土質調査 / 測量 の各要領で規定されている
        // フォルダ名を集めたもの。ここに無い名前のフォルダには「要領外」を付ける。
        // ※ 管理ファイル(INDEX_C.XML 等)でフォルダ名が宣言されているものは、
        //    この一覧に無くても要領に沿ったものとして扱う(要領の版・分野違いを拾うため)。
        const SPEC_FOLDER_NAMES = new Set([
          // 工事完成図書
          'DRAWINGS', 'DRAWINGF', 'MEET', 'PLAN', 'PHOTO', 'OTHRS', 'SPEC',
          'ICON', 'REGIST', 'MAINT',
          // 業務成果
          'REPORT', 'DRAWING',
          // 写真の下位
          'PIC', 'DRA',
          // 地質・土質調査
          'BORING', 'BORELOG', 'BOREHOL', 'BORELIST', 'BOREPIC', 'LOG',
          'DATA', 'TEST', 'LOGTEST',
          // 測量
          'SURVEY', 'SUCLT', 'SUEHT', 'SUKHT', 'SUCHM', 'SUOTHRS', 'SUIDX'
        ]);

        // 打合せ簿・その他資料のサブフォルダは ORG001 … のような連番になる。
        const SPEC_FOLDER_PATTERNS = [/^ORG\d{3}$/];

        function isSpecFolder(name, folderOrderMap, nodeId) {
          const n = String(name || '').toUpperCase();
          if (!n) return true;
          if (SPEC_FOLDER_NAMES.has(n)) return true;
          if (SPEC_FOLDER_PATTERNS.some(re => re.test(n))) return true;
          // 管理ファイルでフォルダ名が宣言されていれば、要領に沿ったものとみなす
          if (folderOrderMap && nodeId) {
            const rel = String(nodeId).replace(/^root\/?/, '').toLowerCase().replace(/\/$/, '');
            if (folderOrderMap[rel]) return true;
          }
          return false;
        }

        // フォルダ構成のツリーから、「分類」表示用のツリーを作る。
        //
        // フォルダ表示が実際のフォルダ階層そのままなのに対し、分類表示は
        // 管理 XML の項目 (工種・写真区分・打合せ簿種類など) でまとめ直したもの。
        // 市販の電子納品ソフトの左ツリーと同じ読み方ができるようにするため。
        // 分類に使える項目が 1 つも無い成果品では produced が false のままになり、
        // 呼び出し側が分類表示を諦めてフォルダ表示のままにする。
        function buildClassTreeData(nativeTreeData) {
          let produced = false;

          // 部分木から葉(ファイル)ノードを集める
          const collectFiles = (node, out) => {
            if (!node.children || node.children.length === 0) {
              if (node.icon !== '📁') out.push(node);
              return;
            }
            node.children.forEach(c => collectFiles(c, out));
          };

          const buildGroups = (fileNodes, spec, baseId) => {
            // 各ファイルの分類パス (空は詰める)
            const entries = [];
            for (const fn of fileNodes) {
              const idx = AppState.fileIdMap.get(fn.id);
              const meta = (idx === undefined) ? null : AppState.files[idx];
              const g = meta && meta.group ? meta.group : null;
              // 【v1.00】分類表示では、親のグループノードが既に区分・工種を示しているので、
              // 行のラベルから「[施工状況写真]」のような接頭辞を落として表題だけにする。
              // (フォルダ表示側のラベルは触らない。あちらでは種類が分からないため)
              let node = fn;
              if (meta && meta.title && meta.title !== fn.text) {
                // 【修正 0.152】表題だけに差し替えるとき、行末の印まで落としていた。
                // フォルダ表示には出る 🗺️ (参考図あり) が分類表示では消えており、
                // 0.152 で足した 📷 n (この図を参照している写真の枚数) も同じだった。
                // 印だけ付け直す。ここは buildRefIndex の後に走るので枚数が分かる。
                node = Object.assign({}, fn, { text: meta.title + treeRefMark(meta) });
              }
              entries.push({ node: node, values: g ? g.values.slice() : null });
            }
            // optional の階層は、値が1種類以下なら丸ごと省く
            spec.levels.forEach((lv, li) => {
              if (!lv.optional) return;
              const distinct = new Set();
              entries.forEach(e => { if (e.values && e.values[li]) distinct.add(e.values[li]); });
              if (distinct.size <= 1) entries.forEach(e => { if (e.values) e.values[li] = ''; });
            });

            // 分類情報のないファイルは末尾のバケツへ
            const ungrouped = [];
            const rootBucket = { children: new Map(), files: [] };
            for (const e of entries) {
              if (!e.values) { ungrouped.push(e.node); continue; }
              const path = [];
              spec.levels.forEach((lv, li) => {
                const v = e.values[li];
                if (v) path.push({ level: lv.name, value: v });
              });
              if (path.length === 0) { ungrouped.push(e.node); continue; }
              let cur = rootBucket;
              for (const p of path) {
                if (!cur.children.has(p.value)) {
                  cur.children.set(p.value, { children: new Map(), files: [], level: p.level, value: p.value });
                }
                cur = cur.children.get(p.value);
              }
              cur.files.push(e.node);
            }

            // 【v0.96】showEmpty 指定の階層は、基準の値をすべて並べる (0 件も出す)。
            // 最初に実際に使われている階層に対してだけ適用する。
            const firstLevel = spec.levels.find((lv, li) =>
              entries.some(e => e.values && e.values[li]));
            if (firstLevel && firstLevel.showEmpty && spec.order[firstLevel.name]) {
              for (const v of spec.order[firstLevel.name]) {
                if (!rootBucket.children.has(v)) {
                  rootBucket.children.set(v, {
                    children: new Map(), files: [], level: firstLevel.name, value: v
                  });
                }
              }
            }

            // 並び順: 基準に定義がある階層はその順、無ければ日本語ロケール順
            // 【変更 0.227】「及び」と「および」の表記の揺れは同じものとして照らし合わせる (コードレビュー_0226 の N1)
            const normOrder = v => String(v).replace(/および/g, '及び');
            const sortKeys = (keys, levelName) => {
              const fixed = spec.order[levelName] ? spec.order[levelName].map(normOrder) : null;
              return keys.sort((a, b) => {
                if (fixed) {
                  const ia = fixed.indexOf(normOrder(a)), ib = fixed.indexOf(normOrder(b));
                  if (ia >= 0 && ib >= 0) return ia - ib;
                  if (ia >= 0) return -1;
                  if (ib >= 0) return 1;
                }
                return String(a).localeCompare(String(b), 'ja');
              });
            };

            let total = 0;
            // ここで作った分類ノードの実体 (id → レコード)
            const groupRecs = new Map();
            const emit = (bucket, idPrefix) => {
              const out = [];
              const keys = sortKeys([...bucket.children.keys()],
                bucket.children.size ? bucket.children.values().next().value.level : '');
              for (const k of keys) {
                const b = bucket.children.get(k);
                const gid = idPrefix + GROUP_ID_SEP + k;
                const kids = emit(b, gid);
                // 件数はこのグループ配下のファイル総数
                let n = 0;
                const countFiles = x => { n += x.files.length; x.children.forEach(countFiles); };
                countFiles(b);
                const memberIds = kids.map(c => c.id);
                const groupRec = {
                  id: gid, name: k, type: 'folder', file: null,
                  attrHtml: '<div class="attr-row attr-header">分類: ' + escapeHtml(b.level) + '</div>' +
                    '<div class="attr-row"><span class="attr-tag">' + escapeHtml(b.level) + '</span> ' + escapeHtml(k) + '</div>' +
                    '<div class="attr-row"><span class="attr-tag">件数</span> ' + n + ' 件</div>',
                  tooltip: '', hasRef: false, refFiles: [],
                  smartLabel: k, groupMembers: memberIds
                };
                AppState.files.push(groupRec);
                // 【性能改善 0.104】あとで groupMembers を直すときに
                // AppState.files を線形探索しないよう、ここで控えておく。
                groupRecs.set(gid, groupRec);
                // 0 件の分類は件数を出さない (市販ソフトの見え方に合わせる)
                // 【修正 0.104】値がコードだけ (図面の「対象工種」= 001 など) だと
                // 何の階層か分からず、実在するフォルダと見分けもつかない。
                // コードらしい値のときだけ階層名を前に出す。
                out.push({ id: gid, text: labelForGroup(b.level, k) + (n > 0 ? '  (' + n + ')' : ''),
                  icon: '📁', isGroup: true,
                  state: { collapsed: true }, children: kids.length ? kids : undefined });
                total += 0;
              }
              // このバケツに直接ぶら下がるファイル
              for (const f of bucket.files) out.push(f);
              return out;
            };

            const result = emit(rootBucket, baseId);
            // グループノードの groupMembers に、直下のファイルも足しておく
            const fixMembers = (nodes) => {
              nodes.forEach(nd => {
                if (nd.icon !== '📁') return;
                // 【性能改善 0.104】以前はノードごとに AppState.files を
                // findIndex で線形探索していた (分類ノード数 × 全ファイル数)。
                // fileIdMap → 直前に控えた groupRecs の順で引く。
                const i = AppState.fileIdMap.get(nd.id);
                const rec = (i !== undefined) ? AppState.files[i] : (groupRecs.get(nd.id) || null);
                if (rec && nd.children) rec.groupMembers = nd.children.map(c => c.id);
                if (nd.children) fixMembers(nd.children);
              });
            };
            fixMembers(result);

            if (ungrouped.length) {
              const gid = baseId + GROUP_ID_SEP + '(分類情報なし)';
              AppState.files.push({
                id: gid, name: '(分類情報なし)', type: 'folder', file: null,
                attrHtml: '<div class="attr-row attr-header">分類情報なし</div>' +
                  '<div class="attr-row attr-note">XML に分類項目が見つからなかったファイルです。</div>',
                tooltip: '', hasRef: false, refFiles: [],
                smartLabel: '(分類情報なし)', groupMembers: ungrouped.map(f => f.id)
              });
              result.push({ id: gid, text: '(分類情報なし)  (' + ungrouped.length + ')', icon: '📁',
                state: { collapsed: true }, children: ungrouped });
            }
            return result;
          };

          const transform = (nodes) => nodes.map(n => {
            // フォルダ名 (id の末尾) で分類定義を引く
            const leafName = String(n.id).split('/').pop();
            const hit = (n.icon === '📁') ? groupSpecForFolder(leafName) : null;
            if (hit) {
              const files = [];
              collectFiles(n, files);
              const withGroup = files.filter(f => {
                const i = AppState.fileIdMap.get(f.id);
                return i !== undefined && AppState.files[i] && AppState.files[i].group;
              });
              if (withGroup.length > 0) {
                produced = true;
                return Object.assign({}, n, { state: { collapsed: false }, children: buildGroups(files, hit.spec, n.id) });
              }
            }
            if (n.children && n.children.length) {
              return Object.assign({}, n, { children: transform(n.children) });
            }
            return n;
          });

          const out = transform(nativeTreeData);
          // 分類情報が 1 件も無ければ、分類モードを出さない
          if (!produced) return nativeTreeData;
          // 追加したグループノードを id 索引に登録する
          AppState.files.forEach((f, i) => {
            if (String(f.id).includes(GROUP_ID_SEP)) AppState.fileIdMap.set(f.id, i);
          });
          return out;
        }

        // =================================================================================================
        // 【v0.95】ツリーの表示モード (フォルダ / 分類)
        // =================================================================================================
        const TreeMode = {
          KEY: 'edeliv-viewer-treemode',
          current: 'folder',
          trees: null,
          hasGroups: false,
          init() {
            let m = null;
            try { m = localStorage.getItem(TreeMode.KEY); } catch (e) {}
            // 【v0.96】既定を「分類」にした。電子成果品は要領・基準に沿った分類で
            // 見るのが本来なので、最初からその並びを出す。
            // 利用者が明示的に「フォルダ」を選んでいればそれを尊重する。
            if (m !== 'folder' && m !== 'group') m = 'group';
            if (m === 'group' && !TreeMode.hasGroups) m = 'folder';
            TreeMode._syncButtons();
            TreeMode.apply(m, true);
          },
          // 【v0.97】いま表示しているツリーの「直下の子」を id で持つ。
          // 右ペインの一覧はこれを見るので、ツリーの見え方と必ず一致する。
          childIds: new Map(),
          // 【追加 0.103】「一階層上へ(↑)」用の親 id。以前は id 文字列を
          // 最後の '/' で切って親を求めていたため、分類ツリーのグループ id
          // (…::g::…)やフォルダ名に '/' を含まない構成では実際の親と一致せず、
          // ルート→完成図→001→*.sfc で↑を押すと2階層上の「完成図」へ
          // 飛んでいた。表示中のツリーそのものから親子関係を作る。
          parentIds: new Map(),
          // 【追加 0.104】各ノード配下の「ファイル(葉)」の総数。
          // ステータスバーの「下位合計」に使う。表示のたびに数え直すと
          // ノード数×深さの走査になるので、ツリーを作るときに1回で求める。
          leafCounts: new Map(),
          _indexChildren(nodes) {
            // 戻り値 = そのリスト配下の葉の総数(後順走査で1回だけ数える)
            const walk = (list, parentId) => {
              let leaves = 0;
              for (const n of list) {
                if (parentId !== undefined) TreeMode.parentIds.set(n.id, parentId);
                if (n.children && n.children.length) {
                  TreeMode.childIds.set(n.id, n.children.map(c => c.id));
                  const sub = walk(n.children, n.id);
                  TreeMode.leafCounts.set(n.id, sub);
                  leaves += sub;
                } else {
                  TreeMode.childIds.set(n.id, []);
                  TreeMode.leafCounts.set(n.id, 0);
                  leaves++;
                }
              }
              return leaves;
            };
            TreeMode.childIds = new Map();
            TreeMode.parentIds = new Map();
            TreeMode.leafCounts = new Map();
            walk(nodes || [], undefined);
          },
          apply(mode, silent) {
            if (!TreeMode.trees) return;
            if (mode === 'group' && !TreeMode.hasGroups) mode = 'folder';
            TreeMode.current = mode;
            TreeMode._indexChildren(TreeMode.trees[mode]);
            if (!silent) { try { localStorage.setItem(TreeMode.KEY, mode); } catch (e) {} }
            // 現在の選択を覚えておき、切り替え後も同じファイルを選び直す。
            //
            // 【修正 0.139】切り替え先に無い id のとき、以前は選択を復元せず
            // そのまま放置していた。ファイルの id は両方のツリーで共通なので
            // 大半は無事だが、フォルダ・グループの行は片方にしか無い。
            // 実測 (手元の成果品): 分類表示にしか無い行が 104、フォルダ表示に
            // しか無い行が 3 (root/MEET/ORG, root/PHOTO/PIC, root/PHOTO/DRA)。
            // 放置すると TreeView.selectedId も AppState.currentIndex も
            // 「今のツリーに載っていない行」を指したままになり、
            //   ・ツリーの反転表示が消える
            //   ・treeNeighborIndex() が起点を見つけられず、←/→ が
            //     AppState.files の添字順に落ちる (0.137 で捨てた挙動)
            //   ・↑(一階層上へ) やステータスバーの件数も噛み合わない
            // という状態になっていた。実在する祖先まで寄せて選び直す。
            const keep = TreeView.selectedId;
            initTrees(TreeMode.trees[mode]);
            const target = TreeMode._nearestExisting(keep);
            if (target) {
              const idx = AppState.fileIdMap.has(target) ? AppState.fileIdMap.get(target) : -1;
              // 同じ行なら選択だけ、別の行に寄せたならプレビューも合わせる
              if (target !== keep && idx >= 0) showPreview(idx);
              else TreeView.select(target, true);
            }
            TreeMode._syncButtons();
            if (TreeView.filterText) TreeView.filter(document.getElementById('tb-search').value, { scroll: 'selected' });
            updateNavState();  // 0.230: 同じファイルを維持した分類切替でも送り表示を更新
          },
          // 表示中のツリーに実在する、いちばん近い祖先の id を返す。
          // グループ id (…::g::…) は末尾の区切りから、実パスは末尾の '/' から
          // 1 段ずつ落とす。どこにも当たらなければ null。
          _nearestExisting(id) {
            let t = id;
            for (let i = 0; t && i < 64; i++) {
              if (TreeView.idIndex.has(t)) return t;
              const g = t.lastIndexOf(GROUP_ID_SEP);
              if (g > 0) { t = t.slice(0, g); continue; }
              const s = t.lastIndexOf('/');
              if (s > 0) { t = t.slice(0, s); continue; }
              return null;
            }
            return null;
          },
          _syncButtons() {
            const bf = document.getElementById('tb-mode-folder');
            const bg = document.getElementById('tb-mode-group');
            if (bf) bf.classList.toggle('active', TreeMode.current === 'folder');
            if (bg) {
              bg.classList.toggle('active', TreeMode.current === 'group');
              bg.disabled = !TreeMode.hasGroups;
              bg.title = TreeMode.hasGroups
                ? '写真は 写真区分→工種→種別→細別、図面は 図面種類→工種 でまとめて表示します'
                : 'この成果品には分類情報を持つ XML がありません';
            }
          },
          toggle() { TreeMode.apply(TreeMode.current === 'group' ? 'folder' : 'group'); }
        };

        // -------------------------------------------------------------------------------------------------
        let globalTiffWorkerUrl = null;
        // Workerにも同じ関数を渡し、Canvasや展開配列を確保する前に判定する。
        // 主表示は利用者が選んだ1枚、一覧は自動処理なので別の上限とする。
        // 【変更 0.160】主表示には概算メモリの上限をかけず、デコーダと同じ
        // 「画素数 120e6 まで」だけで判定する。codex 0.159 は主表示に概算 1024MiB
        // (約 6700 万画素) の上限を置いていたが、A1 を 300dpi でスキャンした図面
        // (約 7000 万画素) のような成果品が開けなくなる。0.156 までは 120e6 まで
        // 開けていたこと、閲覧ソフトが成果品そのものを拒むと代わりの手段が無い
        // ことから、利用者が選んだ 1 枚はデコーダの上限まで開く。多数を自動で
        // 処理するサムネイルだけ、控えめな上限 (384MiB) を保つ。
        // 【変更 0.162】主表示の概算の上限は、この PC のメモリ量で決める
        // (tiffMainLimit)。メモリが 4GB 以下と分かる PC では codex 版と同じ考えで
        // 上限をかけ (4GB → 1024MiB、2GB → 512MiB)、8GB 以上の PC や、メモリ量を
        // 教えないブラウザでは 0.160 / 0.161 と同じく上限をかけない。mainLimit を
        // 超える画像は、主表示でも開けないので、一覧でも「省略」(🖼️) ではなく
        // 理由つきの ❌ にする (codex 版の区別と同じ)。
        function checkTiffMemory(bufferBytes, width, height, thumbPx, mainLimit) {
          const pixels = width * height;
          // 【変更 0.161】寸法の不正と大きすぎる画像を分け、大きすぎるときは
          // 打てる手 (別のビューワで元のファイルを開く) を添える。成果品の
          // 作り直しは求めない (codex 0.161 の案内の考え方と同じ)。
          if (!(width > 0 && height > 0 && Number.isFinite(pixels))) {
            throw Object.assign(new Error('画像の寸法が不正です (' + width + '×' + height + ')。'), { code: 'TIFF_SIZE_LIMIT' });
          }
          if (pixels > 120e6) {
            throw Object.assign(new Error('画像が大きすぎます (' + width + '×' + height + '、約' + Math.round(pixels / 1e6) +
              '百万画素)。このビューワで展開できるのは120百万画素までです。元のTIFFファイルを、大きな画像に対応した別のビューワで開いてください。'), { code: 'TIFF_SIZE_LIMIT' });
          }
          const estimated = bufferBytes + pixels * 16;
          const thumbLimit = 384 * 1024 * 1024;
          if (mainLimit > 0 && estimated > mainLimit) {
            throw Object.assign(new Error('画像の展開に必要なメモリ(概算' + Math.round(estimated / 1048576) + 'MiB)が、この PC のメモリ(約' +
              (mainLimit / 268435456) + 'GB)に合わせた主表示の上限(概算' + Math.round(mainLimit / 1048576) +
              'MiB)を超えます。元のTIFFファイルを、大きな画像に対応した別のビューワで開いてください。'), { code: 'TIFF_MEMORY_LIMIT' });
          }
          if (thumbPx && estimated > thumbLimit) {
            throw Object.assign(new Error('大きい画像のため縮小画像を省略しました (' + width + '×' + height + ')。'), { code: 'TIFF_THUMB_SKIPPED' });
          }
        }
        // 【追加 0.162】主表示の概算メモリの上限 (バイト)。0 は「かけない」。
        // navigator.deviceMemory は Chrome / Edge が返す PC のメモリ量の目安 (GB。
        // 2 の累乗に丸めた値で、版によっては 8 で頭打ち)。1GB あたり 256MiB とし、
        // 4GB の PC で codex 版と同じ 1024MiB になる。8 以上と、値を返さない
        // ブラウザ (Firefox など) は 0 (上限なし)。
        function tiffMainLimit() {
          let gb = 0;
          try { gb = Number(navigator.deviceMemory) || 0; } catch (e) {}
          return gb > 0 && gb < 8 ? gb * 256 * 1024 * 1024 : 0;
        }
        // -------------------------------------------------------------------------------------------------
        function getTiffWorkerUrl() {
          if (globalTiffWorkerUrl) return globalTiffWorkerUrl;
          // 【v0.90】UTIF(CDN) をやめ、HTML 内に埋め込んだ内蔵デコーダ
          // (script#tiff-decoder-core) を Worker へ流し込む。
          // CADエンジン(script#cad-engine-core)と同じ方式で、外部通信は発生しない。
          const decoderCode = document.getElementById('tiff-decoder-core').textContent;
          const workerCode = decoderCode + '\n' + checkTiffMemory.toString() + `
         self.onmessage = async function(e) {
           try {
             const buffer = e.data.buffer;
             const pageIndex = e.data.pageIndex || 0;
              const pages = TiffDecoder.listPages(buffer);
              const pg = pages[Math.max(0, Math.min(pages.length - 1, pageIndex))];
              if (pg) checkTiffMemory(buffer.byteLength, pg.width, pg.height, e.data.thumbPx, e.data.mainLimit);
              const r = await TiffDecoder.decode(buffer, pageIndex);
              const px = e.data.thumbPx;
              if (px && typeof OffscreenCanvas !== 'undefined') {
                let full, small;
                try {
                  full = new OffscreenCanvas(r.width, r.height);
                  full.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(r.rgba.buffer, r.rgba.byteOffset, r.rgba.byteLength), r.width, r.height), 0, 0);
                  const scale = Math.min(1, px / r.width, px / r.height);
                  small = new OffscreenCanvas(Math.max(1, Math.round(r.width * scale)), Math.max(1, Math.round(r.height * scale)));
                  small.getContext('2d').drawImage(full, 0, 0, small.width, small.height);
                  const pngBlob = await small.convertToBlob({ type: 'image/png' });
                  self.postMessage({ success: true, pngBlob, width: r.width, height: r.height, pageCount: r.pageCount, pageIndex: r.pageIndex });
                  return;
                } finally {
                  if (full) { full.width = 0; full.height = 0; }
                  if (small) { small.width = 0; small.height = 0; }
                }
              }
             self.postMessage({
               success: true, width: r.width, height: r.height,
               pageCount: r.pageCount, pageIndex: r.pageIndex,
               info: r.info, rgba: r.rgba
             }, [r.rgba.buffer]);
           } catch (err) {
             self.postMessage({ success: false, error: err.message, code: err.code || null });
           }
         };
       `;
          const blob = new Blob([workerCode], {
            type: 'application/javascript'
          });
          globalTiffWorkerUrl = URL.createObjectURL(blob);
          return globalTiffWorkerUrl;
        }
        // -------------------------------------------------------------------------------------------------
        // TIFF を PNG の Blob URL にデコードする。
        // 戻り値: { url, pageCount, pageIndex, width, height }
        // 【整理 0.110】CAD 側と同じく new Promise(async …) をやめ、
        // ファイル読み出しを Promise の外へ出した。
        // 0.153: 主表示・一覧・参考図帯のTIFFを共通の1件キューで処理する。
        const TiffQueue = {
          pending: [], busy: false,
          async pump() {
            if (TiffQueue.busy) return;
            TiffQueue.busy = true;
            try {
              while (TiffQueue.pending.length) {
                const primary = TiffQueue.pending.findIndex(t => !t.options.thumbPx);
                const task = TiffQueue.pending.splice(primary < 0 ? 0 : primary, 1)[0];
                try {
                  if (task.options.stale && task.options.stale()) throw Object.assign(new Error('表示が切り替わりました。'), { name: 'AbortError' });
                  task.resolve(await decodeTiffPageNow(task.file, task.pageIndex, task.options));
                } catch (e) { task.reject(e); }
              }
            } finally { TiffQueue.busy = false; }
          }
        };
        function decodeTiffPage(file, pageIndex = 0, options = {}) {
          return new Promise((resolve, reject) => {
            TiffQueue.pending.push({ file, pageIndex, options, resolve, reject });
            TiffQueue.pump();
          });
        }
        async function decodeTiffPageNow(file, pageIndex, options) {
          const MAX_FILE_SIZE = 100 * 1024 * 1024;
          if (file.size > MAX_FILE_SIZE) {
            throw new Error(`ファイルサイズが大きすぎます (${Math.round(file.size / 1024 / 1024)}MB)。ブラウザのフリーズ防止のためスキップしました。`);
          }
          let buffer;
          try {
            buffer = await file.arrayBuffer();
          } catch (error) {
            throw new Error('ファイルの読み込み中にエラーが発生しました: ' + error.message);
          }
          return new Promise((resolve, reject) => {
            {
              const workerUrl = getTiffWorkerUrl();
              const worker = new Worker(workerUrl);
              const timeoutId = setTimeout(() => {
                worker.terminate();
                reject(new Error('TIFFのデコード処理がタイムアウトしました。データが破損しているか、処理が重すぎます。'));
              }, 20000);
              worker.onmessage = function(e) {
                clearTimeout(timeoutId);
                worker.terminate();
                if (e.data.success) {
                  if (e.data.pngBlob) {
                    resolve({ ...e.data, url: URL.createObjectURL(e.data.pngBlob) });
                    return;
                  }
                  let canvas;
                  try {
                    canvas = document.createElement('canvas');
                    canvas.width = e.data.width;
                    canvas.height = e.data.height;
                    const ctx = canvas.getContext('2d');
                    const imageData = new ImageData(
                      new Uint8ClampedArray(e.data.rgba.buffer, e.data.rgba.byteOffset, e.data.rgba.byteLength),
                      e.data.width,
                      e.data.height
                    );
                    ctx.putImageData(imageData, 0, 0);
                    canvas.toBlob(pngBlob => {
                      canvas.width = 0; canvas.height = 0;
                      if (pngBlob) {
                        resolve({
                          url: URL.createObjectURL(pngBlob),
                          pageCount: e.data.pageCount || 1,
                          pageIndex: e.data.pageIndex || 0,
                          width: e.data.width,
                          height: e.data.height,
                          info: e.data.info || null
                        });
                      } else {
                        reject(new Error('CanvasからPNGへの変換に失敗しました。画像が大きすぎる可能性があります。'));
                      }
                    }, 'image/png');
                  } catch (canvasErr) {
                    if (canvas) { canvas.width = 0; canvas.height = 0; }
                    reject(new Error('画像の描画処理でエラーが発生しました: ' + canvasErr.message));
                  }
                } else {
                  const error = new Error('TIFFデコードエラー: ' + e.data.error);
                  if (e.data.code) error.code = e.data.code;
                  reject(error);
                }
              };
              worker.onerror = function(err) {
                clearTimeout(timeoutId);
                worker.terminate();
                reject(new Error('TIFFデコード用 Web Worker を起動できませんでした。'));
              };
              // 【追加 0.108】構造化複製で復元できなかった返信を拾う (CAD 側と同じ理由)
              worker.onmessageerror = function() {
                clearTimeout(timeoutId);
                worker.terminate();
                reject(new Error('TIFFデコードの結果を受け取れませんでした (データの復元に失敗)。'));
              };
              try {
                worker.postMessage({ buffer: buffer, pageIndex: pageIndex, thumbPx: options.thumbPx || 0, mainLimit: tiffMainLimit() }, [buffer]);
              } catch (err) {
                clearTimeout(timeoutId);
                worker.terminate();
                reject(err);
              }
            }
          });
        }
        // -------------------------------------------------------------------------------------------------
        // 旧APIとの互換(サムネイル生成などで使用)
        async function decodeTiffToBlobUrl(file, stale, thumbPx = 256) {
          const r = await decodeTiffPage(file, 0, { thumbPx, stale });
          return r.url;
        }
        // -------------------------------------------------------------------------------------------------
        // 【追加 0.131】BOM とバイト列から文字コードを推定する。
        //
        // 判定の順序・条件は FileInfo.detectCharset() と揃えてある。
        //   ・BOM があればそれが答え
        //   ・非 ASCII を 1 バイトも含まないなら、どの推定でも復号結果は同じ
        //   ・ファイル「全体」が UTF-8 として妥当なときだけ UTF-8 とみなす。
        //     先頭だけで判定すると、頭が ASCII で後半が Shift_JIS のファイル
        //     (電子納品のテキストでは珍しくない) を UTF-8 と誤判定してしまう。
        //   ・それ以外は従来どおり Shift_JIS
        // 日本語を含む Shift_JIS の文書が丸ごと UTF-8 として妥当になることは
        // 事実上ないので、この向きの誤判定は起きない。
        function sniffTextEncoding(u8) {
          if (u8.length >= 3 && u8[0] === 0xEF && u8[1] === 0xBB && u8[2] === 0xBF) return 'utf-8';
          if (u8.length >= 2 && u8[0] === 0xFF && u8[1] === 0xFE) return 'utf-16le';
          if (u8.length >= 2 && u8[0] === 0xFE && u8[1] === 0xFF) return 'utf-16be';
          let hasNonAscii = false;
          for (let i = 0; i < u8.length; i++) {
            if (u8[i] >= 0x80) { hasNonAscii = true; break; }
          }
          if (!hasNonAscii) return 'utf-8';   // ASCII のみ: Shift_JIS で読んでも同一
          try {
            new TextDecoder('utf-8', { fatal: true }).decode(u8);
            return 'utf-8';
          } catch (e) {
            return 'Shift_JIS';
          }
        }
        // -------------------------------------------------------------------------------------------------
        // 【バグ修正 0.131】XML 宣言が無いテキストを常に Shift_JIS として読んでいた。
        //
        // 電子納品要領は Shift_JIS を前提にしているので既定としては妥当だが、
        // 実務では BOM も宣言も持たない UTF-8 のテキスト (成果品に混ざる納品書き・
        // メモ・CSV など) があり、それが必ず文字化けしていた。XML も、宣言が無い
        // 場合の既定は仕様上 UTF-8 なので、Shift_JIS 決め打ちは正しくない。
        // 判定できる材料 (BOM・バイト列) を使うようにする。
        //
        // あわせて FileReader を 2 回回すのをやめ、ArrayBuffer を 1 回読んで
        // TextDecoder で復号する形にした (先頭 1KB と本体で二重に読んでいた)。
        // BOM は宣言より優先する。UTF-16 の XML では、宣言を UTF-8 として
        // 読もうとすると値に NUL が混ざり、TextDecoder が知らない名前になるため。
        async function detectEncodingAndReadText(file) {
          const u8 = new Uint8Array(await file.arrayBuffer());
          const hasBom = (u8.length >= 2 && ((u8[0] === 0xFF && u8[1] === 0xFE) || (u8[0] === 0xFE && u8[1] === 0xFF))) ||
            (u8.length >= 3 && u8[0] === 0xEF && u8[1] === 0xBB && u8[2] === 0xBF);
          let encoding = null;
          if (!hasBom) {
            const head = new TextDecoder('utf-8').decode(u8.subarray(0, Math.min(1024, u8.length)));
            const m = head.match(/encoding\s*=\s*['"]([^'"]+)['"]/i);
            if (m && m[1]) encoding = m[1];
          }
          if (!encoding) encoding = sniffTextEncoding(u8);
          // 宣言された名前をブラウザが知らないことがある (TextDecoder は例外を投げる。
          // FileReader は黙って UTF-8 に落としていた)。推定値 → Shift_JIS の順に下がる。
          let decoder = null;
          try { decoder = new TextDecoder(encoding); } catch (e) {}
          if (!decoder) { try { decoder = new TextDecoder(sniffTextEncoding(u8)); } catch (e) {} }
          if (!decoder) { try { decoder = new TextDecoder('shift_jis'); } catch (e) {} }
          return decoder ? decoder.decode(u8) : '';
        }
        // -------------------------------------------------------------------------------------------------
        const FileTypeConfig = {
          doc: {
            exts: ['pdf'],
            icon: '📄'
          },
          image: {
            exts: ['tif', 'tiff', 'jpg', 'jpeg', 'jpe', 'jfif', 'jif', 'pjpeg', 'pjp',
              'webp', 'gif', 'png', 'apng', 'svg', 'svgz', 'bmp', 'ico', 'cur', 'jxl',   // 【変更 0.250】svgz
              'heic', 'heif', 'heifs', 'heics', 'avci', 'avcs', 'hif', 'avif'
            ],
            icon: '🖼'
          },
          cad: {
            // 【追加 0.142】sfz = SFC の ZIP 圧縮、p2z = P21 の ZIP 圧縮
            exts: ['p21', 'sfc', 'sxf', 'sfz', 'p2z', 'dxf', 'dwg', 'jww', 'jwc'],
            icon: '📐'
          },
          // 【追加 0.178】Excel・Word・PowerPoint (閲覧のみ。中身は先頭のバイトで見分ける)
          office: {
            exts: ['xlsx', 'xlsm', 'xltx', 'xltm', 'xls', 'xlt', 'docx', 'docm', 'dotx', 'dotm', 'doc', 'dot',
              'pptx', 'pptm', 'potx', 'potm', 'ppsx', 'ppsm', 'ppt', 'pps', 'pot',
              'jtd', 'jtt', 'jttc'],   // 【追加 0.247】一太郎 (本文だけの簡易表示)
            icon: '📄'
          },
          // 【追加 0.179】テキスト (文字コードは中身から判定する)。ワールドファイル (tfw など)・
          // 座標系の定義 (prj) も中身は文字。これら以外の拡張子でも、中身が文字なら
          // 文字として表示する (PreviewStrategies.unsupported)。
          text: {
            exts: ['txt', 'text', 'log', 'csv', 'tsv', 'tab', 'md', 'markdown', 'json', 'yaml', 'yml', 'prj',
              'tfw', 'tifw', 'tiffw', 'jgw', 'jpgw', 'pgw', 'pngw', 'gfw', 'bpw', 'wld'],
            icon: '📝'
          }
        };
        // -------------------------------------------------------------------------------------------------
        // 【追加 0.210】線画のアイコン (UIの洗練化_0209 の B-4)。
        // 絵文字 (📁 📄 🖨 ⚙) は Windows の版や機種で絵柄が変わり、ファイルは種類にかかわらず 📄 だった。
        // 16 の升目の線画を HTML に内蔵し、ファイルの種類で形と色を分ける (色は CSS の .qi-<種類>)。
        const Icons = {
          PAGE: '<path d="M3.5 1.5h6l3 3v10h-9z" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/>' +
            '<path d="M9.5 1.5v3h3" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/>',
          SHAPES: {
            folder: '<path d="M1.5 4a1 1 0 0 1 1-1h3.7l1.5 1.6h5.8a1 1 0 0 1 1 1V12.5a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1z" fill="currentColor"/>' +
              '<path d="M1.5 6.2h13" stroke="rgba(0,0,0,.25)" stroke-width="1"/>',
            group: '<path d="M1.8 2.5h5.6l6.6 6.6-5 5-6.6-6.6z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/>' +
              '<circle cx="5" cy="5.6" r="1.2" fill="currentColor"/>',
            photo: '<rect x="1.5" y="3" width="13" height="10" rx="1.2" fill="none" stroke="currentColor" stroke-width="1.2"/>' +
              '<path d="M2.5 11.8l3.3-3.8 2.6 2.6 1.6-1.6 3.4 2.8" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/>' +
              '<circle cx="10.6" cy="6" r="1.2" fill="currentColor"/>',
            cad: 'PAGE<path d="M5.5 13V7.6l5.4 5.4z" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round"/>' +
              '<path d="M6.8 11.6h1.6V10" fill="none" stroke="currentColor" stroke-width=".9"/>',
            pdf: 'PAGE<rect x="3.5" y="9" width="9" height="3.6" fill="currentColor"/>' +
              '<path d="M5.5 6.2h4" stroke="currentColor" stroke-width="1.1"/>',
            sheet: 'PAGE<path d="M5.2 7h5.6v5.8H5.2zM5.2 8.9h5.6M5.2 10.8h5.6M7.8 7v5.8" fill="none" stroke="currentColor" stroke-width=".95"/>',
            doc: 'PAGE<path d="M5.5 7h5M5.5 9h5M5.5 11h5M5.5 13h3" stroke="currentColor" stroke-width="1.1"/>',
            slide: 'PAGE<rect x="5.2" y="7.2" width="5.6" height="4" rx=".4" fill="none" stroke="currentColor" stroke-width="1.1"/>' +
              '<path d="M8 11.2v1.8" stroke="currentColor" stroke-width="1.1"/>',
            xml: 'PAGE<path d="M6.6 7.6L5 9.6l1.6 2M9.4 7.6l1.6 2-1.6 2" fill="none" stroke="currentColor" stroke-width="1.15" stroke-linejoin="round" stroke-linecap="round"/>',
            text: 'PAGE<path d="M5.5 7h5M5.5 9h5M5.5 11h3.5" stroke="currentColor" stroke-width="1.1"/>',
            archive: 'PAGE<path d="M7.5 2v1.2M8.5 3.4v1.2M7.5 4.8V6M8.5 6.2v1.2" stroke="currentColor" stroke-width="1"/>' +
              '<rect x="6.6" y="8" width="2.8" height="3.2" rx=".5" fill="none" stroke="currentColor" stroke-width="1"/>',
            other: 'PAGE',
            print: '<path d="M4.5 6V2.2h7V6" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/>' +
              '<path d="M4.5 11.5H2.6a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h10.8a1 1 0 0 1 1 1v3.5a1 1 0 0 1-1 1h-1.9" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/>' +
              '<path d="M4.5 9.3h7v4.5h-7z" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/>',
            gear: '<circle cx="8" cy="8" r="2.1" fill="none" stroke="currentColor" stroke-width="1.2"/>' +
              '<path d="M8 1.6v1.9M8 12.5v1.9M1.6 8h1.9M12.5 8h1.9M3.5 3.5l1.3 1.3M11.2 11.2l1.3 1.3M3.5 12.5l1.3-1.3M11.2 4.8l1.3-1.3" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>' +
              '<circle cx="8" cy="8" r="4.6" fill="none" stroke="currentColor" stroke-width="1.2"/>'
          },
          // 【追加 0.213】表示の回転 (左へ・右へ)。kindOf() は返さないので、ファイルの種類とは混ざらない
          ROT: '<path d="M3.2 9.2a5 5 0 1 0 1.5-4.6" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>' +
            '<path d="M4.4 1.8v3.2h3.2" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/>',
          html(kind, label) {
            if (kind === 'rotl' || kind === 'rotr') {
              return '<span class="qi qi-' + kind + '"' + (label ? ' role="img" aria-label="' + label + '"' : ' aria-hidden="true"') +
                '><svg viewBox="0 0 16 16" focusable="false"' + (kind === 'rotr' ? ' style="transform:scaleX(-1)"' : '') + '>' + Icons.ROT + '</svg></span>';
            }
            const k = Icons.SHAPES[kind] ? kind : 'other';
            const body = Icons.SHAPES[k].replace('PAGE', Icons.PAGE);
            return '<span class="qi qi-' + k + '"' + (label ? ' role="img" aria-label="' + label + '"' : ' aria-hidden="true"') +
              '><svg viewBox="0 0 16 16" focusable="false">' + body + '</svg></span>';
          },
          // ファイル名 (拡張子) から種類を決める
          kindOf(name) {
            const ext = String(name || '').split('.').pop().toLowerCase();
            if (FileTypeConfig.image.exts.includes(ext)) return 'photo';
            if (FileTypeConfig.cad.exts.includes(ext)) return 'cad';
            if (ext === 'pdf') return 'pdf';
            if (/^(xls|xlsx|xlsm|xlt|xltx|xltm|csv|tsv|tab)$/.test(ext)) return 'sheet';
            if (/^(doc|docx|docm|dot|dotx|dotm|rtf|jtd|jtt|jttc)$/.test(ext)) return 'doc';   // 【変更 0.247】一太郎も
            if (/^(ppt|pptx|pptm|pps|ppsx|ppsm|pot|potx|potm)$/.test(ext)) return 'slide';
            if (/^(xml|dtd|xsl|xsd)$/.test(ext)) return 'xml';
            if (/^(zip|lzh|7z|rar|gz|tar)$/.test(ext)) return 'archive';
            if (FileTypeConfig.text.exts.includes(ext)) return 'text';
            return 'other';
          }
        };
        // -------------------------------------------------------------------------------------------------
        function getFileCategory(ext) {
          for (const [type, config] of Object.entries(FileTypeConfig)) {
            if (config.exts.includes(ext)) return type;
          }
          return 'unsupported';
        }
        // -------------------------------------------------------------------------------------------------
        function findRecordNode(startNode, folderName) {
          let p = startNode.parentNode;
          let fileNode = null;
          for (let i = 0; i < 6; i++) {
            if (!p || p.nodeType !== 1) break;
            let nName = p.nodeName.toUpperCase();
            if (nName.includes("REC")) return p;
            if (nName.includes("FILE") || nName.includes("ファイル")) fileNode = p;
            const targetNames = [
              "ALIGNMENT_GEOMETRY", "BIMCIM", "BORING", "BRG", "B_CHECK", "B_DEVICE",
              "B_EXAM", "B_INST", "B_MANUAL", "B_SPC", "CHIKEI", "DATA", "DOC", "DOCUMENT",
              "DRA", "DRAWING", "FACILITY", "GEOLOGICAL", "ICON", "IMAGE", "INSPECT",
              "KASEN", "KITEN", "K_BOOK", "LANDSCAPING", "LOG", "MAINT", "MATERIAL",
              "MEET", "MODEL", "NNICT", "ORG", "OTHRS", "OTHRSOYO", "PHOTO", "PIC", "PLAN",
              "PROCESS", "REPORT", "REQUIREMENT", "REGISTER", "ROSEN", "SALVAGE",
              "SCHEDULE", "SGTN", "SIT", "STRUCTURAL_MODEL", "SUIJUN", "SURVEY", "TEST",
              "TS", "YOUCHI", "WORK"
            ];
            if (targetNames.includes(nName) || nName === folderName.toUpperCase()) {
              if (fileNode && fileNode.parentNode) return fileNode.parentNode;
              return p;
            }
            p = p.parentNode;
          }
          return fileNode ? fileNode.parentNode : startNode.parentNode;
        }
        // =================================================================================================
        // 【v0.95】XML の分類項目からツリーの階層を作るための定義と抽出
        //
        // デジタル写真管理情報基準の「撮影工種区分」は
        //   写真-大分類 → 写真区分 → 工種 → 種別 → 細別
        // という入れ子になっている。このうち写真区分・工種・種別・細別は任意項目
        // (基準表の「○」)なので、実データでは途中が空のことが多い。
        // そのまま5階層掘ると「(未設定)」だらけになるため、
        //   ・空の値は階層を作らずに詰める
        //   ・値が1種類しかない階層は省く(optional 指定のもののみ)
        // という方針でたたむ。
        //
        // タグ名は要領・ベンダによって日本語/ローマ字の揺れがあるため、
        // 完全一致 → 部分一致 の順で拾う。葉要素だけを見るので、親要素の
        // 「撮影工種区分」が「工種」に誤ヒットすることはない。
        // =================================================================================================
        const GROUP_SPECS = {
          photo: {
            label: '写真',
            folders: ['photo'],
            levels: [
              // optional: 値が1種類しかなければこの階層自体を省く
              { name: '写真-大分類', optional: true, tags: ['写真-大分類', '写真大分類', 'PHOTO-CLASS', 'PHOTOCLASS'] },
              { name: '写真区分', tags: ['写真区分', 'PHOTO-DIVISION', 'PHOTODIVISION'] },
              { name: '工種', tags: ['工種', 'KOSHU', 'WORK-TYPE', 'WORKTYPE'] },
              { name: '種別', tags: ['種別', 'SYUBETU', 'SHUBETSU', 'TYPE-NAME'] },
              { name: '細別', tags: ['細別', 'SAIBETU', 'SAIBETSU', 'DETAIL-NAME'] }
            ],
            // 基準に載っている並び。50音順ではなくこの順に出す。
            order: {
              '写真区分': ['着手前及び完成写真', '施工状況写真', '安全管理写真', '使用材料写真',
                '品質管理写真', '出来形管理写真', '災害写真', '事故写真', 'その他']
            }
          },
          // 打合せ簿は実フォルダではなく MEET.XML の「打合せ簿種類」で分かれる。
          // 市販の電子納品ソフト(CALS Manager 等)の左ツリーと同じ見え方になる。
          meet: {
            label: '打合せ簿',
            folders: ['meet'],
            levels: [
              // showEmpty: 基準が値を列挙している階層なので、0 件の種類も並べる。
              // 「承諾は 0 件」自体が検査では情報になるため。
              { name: '打合せ簿種類', showEmpty: true, tags: ['打合せ簿種類', '打合せ簿種別', 'MEET-TYPE', 'MEETTYPE'] },
              { name: '管理区分', optional: true, tags: ['管理区分', 'KANRI-KUBUN'] }
            ],
            order: {
              '打合せ簿種類': ['指示', '承諾', '協議', '提出', '提示', '報告', '通知', 'その他']
            }
          },
          drawing: {
            label: '図面',
            folders: ['drawing', 'drawingf', 'drawings', 'draw'],
            levels: [
              { name: '図面種類', tags: ['図面種類', '図面種別', 'DRAWING-TYPE', 'DRAWINGTYPE'] },
              { name: '追加図面種類', optional: true, tags: ['追加図面種類', 'ADDITIONAL-DRAWING-TYPE'] },
              // 【修正 0.104】図面管理項目での名称は「対象工種」。写真の「工種」とは
              // 別の項目なので、階層名もそのとおりに出す (値がコードのとき前に付く)。
              { name: '対象工種', tags: ['対象工種', '工種', 'KOSHU', 'WORK-TYPE'] }
            ],
            order: {}
          }
        };

        // フォルダ名から適用する分類定義を選ぶ
        function groupSpecForFolder(folderName) {
          const f = String(folderName || '').toLowerCase();
          for (const key in GROUP_SPECS) {
            if (GROUP_SPECS[key].folders.includes(f)) return { key: key, spec: GROUP_SPECS[key] };
          }
          return null;
        }

        // 【性能改善 0.104】レコード配下の葉ノード列は、属性HTML・表題・分類パス・
        // 管理項目一覧の 4〜5 か所で同じものを作り直していた。1 レコードにつき
        // querySelectorAll を 5 回走らせることになり、写真 1 万枚規模では
        // 読み込み時間に効く。レコードノードごとに 1 回だけ作って使い回す。
        // WeakMap なので XML を捨てたときの解放を妨げない。
        const _recordLeafCache = new WeakMap();
        function recordLeaves(node) {
          if (!node) return [];
          let v = _recordLeafCache.get(node);
          if (v === undefined) {
            v = Array.from(node.querySelectorAll('*')).filter(el => el.children.length === 0);
            _recordLeafCache.set(node, v);
          }
          return v;
        }
        // タグ名の大文字化も、同じ葉に対して階層数×タグ候補数だけ繰り返していた。
        // 葉の配列ごとに 1 回だけ作る (recordLeaves は同じ配列を返すのでヒットする)。
        const _upperNameCache = new WeakMap();
        function leafUpperNames(leaves) {
          let u = _upperNameCache.get(leaves);
          if (u === undefined) {
            u = leaves.map(l => l.nodeName.toUpperCase());
            _upperNameCache.set(leaves, u);
          }
          return u;
        }

        // レコードから 1 階層分の値を取り出す (完全一致 → 部分一致)
        function pickLevelValue(leaves, tags) {
          const names = leafUpperNames(leaves);
          for (const t of tags) {
            const up = t.toUpperCase();
            for (let i = 0; i < leaves.length; i++) {
              if (names[i] === up) {
                const v = leaves[i].textContent.trim().replace(/ /g, ' ');
                if (v) return v;
              }
            }
          }
          // 部分一致は誤ヒットしやすいので、タグ名が短いものを優先する
          let best = null;
          for (const t of tags) {
            const up = t.toUpperCase();
            for (let i = 0; i < leaves.length; i++) {
              const nn = names[i];
              if (nn !== up && nn.includes(up)) {
                const v = leaves[i].textContent.trim().replace(/ /g, ' ');
                if (v && (!best || nn.length < best.len)) best = { val: v, len: nn.length };
              }
            }
          }
          return best ? best.val : '';
        }

        // レコード 1 件から分類パスを作る。空の階層は詰める。
        function extractGroupPath(recordNode, folderName) {
          if (!recordNode) return null;
          let hit = groupSpecForFolder(folderName);
          const leaves = recordLeaves(recordNode);
          const run = (key, spec) => {
            const vals = spec.levels.map(lv => pickLevelValue(leaves, lv.tags));
            return vals.some(v => v) ? { key: key, values: vals } : null;
          };
          if (hit) {
            const r = run(hit.key, hit.spec);
            if (r) return r;
          }
          // フォルダ名で決まらない場合 (要領外の構成) は全定義を試す
          for (const key in GROUP_SPECS) {
            if (hit && key === hit.key) continue;
            const r = run(key, GROUP_SPECS[key]);
            if (r) return r;
          }
          return null;
        }

        // -------------------------------------------------------------------------------------------------
        function extractAttributesHtml(recordNode, actualFileName) {
          if (!recordNode) return "";
          let html = `<div class="attr-row attr-header">属性情報: ${escapeHtml(actualFileName)}</div>`;
          const leaves = recordLeaves(recordNode);
          for (let leaf of leaves) {
            let val = leaf.textContent.trim().replace(/ /g, ' ');
            if (val) {
              let upperNodeName = leaf.nodeName.toUpperCase();
              let pName = leaf.parentNode ? leaf.parentNode.nodeName.toUpperCase() : "";
              let isRefFile = false;
              if (val.includes('.') && val.toLowerCase() !== actualFileName.toLowerCase()) {
                if (upperNodeName.includes('REF') || upperNodeName.includes('参考') || pName.includes('REF') || pName.includes('参考')) {
                  isRefFile = true;
                }
              }
              if (isRefFile) {
                html += `<div class="attr-row"><span class="attr-tag">${escapeHtml(leaf.nodeName)}</span> <button class="ref-jump-btn" data-filename="${escapeHtml(val)}">🗺️ ${escapeHtml(val)} を開く</button></div>`;
              } else {
                html += `<div class="attr-row"><span class="attr-tag">${escapeHtml(leaf.nodeName)}</span> ${escapeHtml(val)}</div>`;
              }
            }
          }
          return html;
        }
        // -------------------------------------------------------------------------------------------------
        // 【v0.98】管理項目一覧表のために、レコードを [タグ名, 値] の配列で取り出す。
        // extractAttributesHtml() は表示用 HTML を作ってしまうので、表に流し込めない。
        // 同じタグが複数回出てくる場合(参考図など)は「タグ名(2)」として区別する。
        function extractRecordFields(recordNode) {
          if (!recordNode) return null;
          const out = [];
          const seen = new Map();
          const leaves = recordLeaves(recordNode);
          for (const leaf of leaves) {
            const val = leaf.textContent.trim().replace(/ /g, ' ');
            if (!val) continue;
            let tag = leaf.nodeName;
            const n = (seen.get(tag) || 0) + 1;
            seen.set(tag, n);
            if (n > 1) tag = tag + '(' + n + ')';
            out.push([tag, val]);
          }
          return out.length ? out : null;
        }
        // -------------------------------------------------------------------------------------------------
        function extractFolderAttributesHtml(xmlDoc, folderName) {
          let html = `<div class="attr-row attr-header">フォルダ情報: ${escapeHtml(folderName)}</div>`;
          let root = xmlDoc.documentElement;
          const leaves = Array.from(root.querySelectorAll('*')).filter(el => {
            if (el.children.length > 0) return false;
            let p = el.parentNode;
            let depth = 0;
            while (p && p !== root) {
              depth++;
              if (p.nodeName.toUpperCase().includes('REC') || p.nodeName.toUpperCase() === 'FILE') return false;
              p = p.parentNode;
            }
            if (depth > 2) return false;
            return true;
          });
          for (let leaf of leaves) {
            let val = leaf.textContent.trim().replace(/ /g, ' ');
            if (val) {
              html += `<div class="attr-row"><span class="attr-tag">${escapeHtml(leaf.nodeName)}</span> ${escapeHtml(val)}</div>`;
            }
          }
          return html;
        }
        // -------------------------------------------------------------------------------------------------
        function extractSmartLabel(recordNode, actualFileName) {
          if (!recordNode) return null;
          const leaves = recordLeaves(recordNode);
          const typeTags = ["CLASS", "TYPE", "種類", "区分", "工種"];
          const titleTags = ["TITLE", "名称", "タイトル", "DRAWING", "図面", "SUBJECT", "被写体", "件名", "品名"];
          const jpnNameTags = ["JPN", "日本語名"];
          const contTags = ["CONT", "内容", "DESC", "説明", "概要"];
          let foundType = "";
          let foundTitle = "";
          let foundJpnName = "";
          let foundCont = "";
          for (let leaf of leaves) {
            let nName = leaf.nodeName.toUpperCase();
            let val = leaf.textContent.trim().replace(/ /g, ' ');
            if (!val || val === actualFileName) continue;
            let lowerVal = val.toLowerCase();
            const exts = ['tif', 'tiff', 'jpg', 'jpeg', 'jpe', 'jfif', 'jif', 'pjpeg', 'pjp',
              'webp', 'gif', 'png', 'apng', 'svg', 'svgz', 'bmp', 'ico', 'cur', 'jxl',
              'heic', 'heif', 'heifs', 'heics', 'avci', 'avcs', 'hif', 'avif',
              '.pdf', '.sfc', '.sxf', '.p21', '.dxf', '.dwg', '.jww', 'jwc'
            ];
            if (exts.some(ext => lowerVal.endsWith(ext))) continue;
            if (!foundType && typeTags.some(t => nName.includes(t))) {
              foundType = val;
              continue;
            }
            if (!foundJpnName && jpnNameTags.some(t => nName.includes(t))) {
              foundJpnName = val;
              continue;
            }
            if (!foundTitle && (titleTags.some(t => nName.includes(t)) || (nName.includes("NAME") && !nName.includes("FILE_NAME") && !nName.includes("DIR_NAME")))) {
              foundTitle = val;
              continue;
            }
            if (!foundCont && contTags.some(t => nName.includes(t))) {
              foundCont = val;
              continue;
            }
          }
          let descParts = [];
          if (foundTitle) descParts.push(foundTitle);
          if (foundJpnName && !descParts.includes(foundJpnName)) descParts.push(foundJpnName);
          if (foundCont && !descParts.includes(foundCont)) descParts.push(foundCont);
          const title = descParts.join("：");
          // 【v1.00】種類と表題を分けて返す。呼び出し側で使い分けるため。
          //   ・ツリー(フォルダ表示)      … [種類] 表題
          //   ・ツリー(分類表示)          … 表題だけ (種類は親ノードが示している)
          //   ・サムネイルのキャプション  … 表題だけ (幅が狭い)
          return { type: foundType, title: title,
            full: (foundType ? '[' + foundType + ']' : '') + (foundType && title ? ' ' : '') + title };
        }
        // -------------------------------------------------------------------------------------------------
        // 【新設 0.137】← / → (と ◀ ▶ の帯) の移動先を、いま画面に出ている
        // ツリーの並び順で決める。
        //
        // AppState.files は読み込みの最後に「フォルダ表示のツリー順」へ
        // 並べ替えている (buildDirectoryAndMetadata の sortedTreeIds)。
        // そのためフォルダ表示のときは配列の並び = 画面の並びで、
        // 添字を ±1 する従来のやり方でも隣の行に移れていた。
        //
        // ところが v0.96 で既定を分類表示にしたあと、この前提が崩れていた。
        // 分類表示は管理 XML の分類項目 (打合せ簿種類・写真区分など) で
        // ファイルを並べ直した別の木で、AppState.files の並びとは一致しない。
        // 実測 (手元の成果品 / ファイル 757 件) では、
        // 画面の並びと配列の並びが同じ位置にあるのは 306 件だけで、
        // 「→ で次の行に移れる」のは 756 回中 699 回。残り 57 回は
        // 関係のない行へ飛んでいた (例: 打合せ簿の最後の SFC から → を
        // 押すと、画面では次が M0004_01.PDF なのに M0001_01.PDF へ跳ぶ)。
        //
        // そこで TreeView.nodes (画面の木を行きがけ順に並べたもの) をたどる。
        //   ・折りたたまれている枝の中も対象にする。移動先を選ぶと
        //     TreeView.select(id, true) が祖先を自動で開いてくれるので、
        //     「見えていない行に飛んだ」ことにはならない。
        //   ・検索で絞り込んでいるときは、隠れている行 (match=false) を飛ばす。
        //   ・【変更 0.138】フォルダ (分類表示のグループ行を含む) も移動先にする。
        //     0.137 まではファイルだけを移動先にしていたので、ツリーで隣に
        //     見えているフォルダを飛び越していた。フォルダを選んだときは
        //     右ペインにその配下の一覧が出るので、行を 1 つずつ順に見ていく
        //     ぶんには飛ばす理由がない。
        // ツリーがまだ無いときだけ、従来の AppState.files 順に落とす。
        function treeNeighborIndex(dir) {
          const nodes = TreeView.nodes;
          if (!nodes || !nodes.length || !TreeView.idIndex.size) return undefined;
          // 【修正 0.139】起点の決め方と、見つからなかったときの戻り値を直した。
          //  ・プレビュー中の行を第一候補、ツリーの選択を第二候補にする。
          //    (表示モードを切り替えた直後など、片方だけ今のツリーに載って
          //     いないことがある)
          //  ・どちらも載っていないときは undefined ではなく -1 を返す。
          //    undefined は呼び出し側で「ツリーが無い」の合図として使われ、
          //    AppState.files の添字順へ落ちてしまうため。配列の並びは
          //    分類表示の画面の並びと一致しないので、そこへ落ちると
          //    0.137 で直した「関係のない行へ飛ぶ」が再発する。
          const cur = AppState.files[AppState.currentIndex];
          let curId = null;
          if (cur && TreeView.idIndex.has(cur.id)) curId = cur.id;
          else if (TreeView.selectedId != null && TreeView.idIndex.has(TreeView.selectedId)) curId = TreeView.selectedId;
          if (curId == null) return -1;
          for (let k = TreeView.idIndex.get(curId) + dir; k >= 0 && k < nodes.length; k += dir) {
            const n = nodes[k];
            if (!n.match) continue;
            const idx = AppState.fileIdMap.has(n.id) ? AppState.fileIdMap.get(n.id) : -1;
            if (idx < 0) continue;
            return idx;
          }
          return -1;   // ツリーはあるが、この向きにはもう行が無い
        }
        // -------------------------------------------------------------------------------------------------
        // -------------------------------------------------------------------------------------------------
        // 【追加 0.202】ファイル送りの範囲 (NavScope)。UI改善提案_0199 の 6.2。
        //   'folder' (既定) … 今のファイルと同じフォルダ (分類表示では同じ分類) のファイルだけを、
        //                     ツリーの並びで送る。端では止まる。写真を続けて見ている途中で、
        //                     隣のフォルダの一覧へ飛ばないようにするため。
        //   'tree'          … 0.201 までと同じ。ツリーの並びで、フォルダも含めて送る。
        // フォルダ (一覧) を表示しているときは、どちらでもツリーの並びで送る。
        // 検索で絞り込んでいるときは、隠れているファイルを飛ばす。
        const NavScope = {
          KEY: 'edeliv-viewer-nav-scope',
          mode: 'tree',   // 【変更 0.224】既定をツリーの順に (作者の依頼)
          init() {
            try { const v = localStorage.getItem(NavScope.KEY); if (v === 'folder' || v === 'tree') NavScope.mode = v; } catch (e) {}
          },
          set(mode) {
            NavScope.mode = mode === 'tree' ? 'tree' : 'folder';
            try { localStorage.setItem(NavScope.KEY, NavScope.mode); } catch (e) {}
            try { updateNavState(); } catch (e) {}
          },
          // 今のファイルと同じフォルダのファイルの id (ツリーの並び)。範囲を作れないときは null。
          files() {
            const f = AppState.files[AppState.currentIndex];
            if (!f || f.type === 'folder' || !TreeMode.parentIds) return null;
            const pid = TreeMode.parentIds.get(f.id);
            if (!pid) return null;
            const kids = (TreeMode.childIds && TreeMode.childIds.get(pid)) || [];
            return kids.filter(id => {
              if (!AppState.fileIdMap.has(id)) return false;
              const d = AppState.files[AppState.fileIdMap.get(id)];
              if (!d || d.type === 'folder') return false;
              if (TreeView.idIndex && TreeView.idIndex.has(id)) {
                const n = TreeView.nodes[TreeView.idIndex.get(id)];
                if (n && !n.match) return false;
              }
              return true;
            });
          },
          // 【変更 0.230】表示と移動で、実際に適用される範囲を共有する。
          effective() {
            if (NavScope.mode !== 'folder') return { mode: 'tree' };
            const l = NavScope.files();
            const f = AppState.files[AppState.currentIndex];
            if (!l || !f) return { mode: 'tree' };
            const i = l.indexOf(f.id);
            return i < 0 ? { mode: 'tree' } : { mode: 'folder', ids: l, index: i };
          },
          // 同一範囲で送る場合だけ位置を返す (ツリー順に局所件数を混ぜない)。
          position() {
            const scope = NavScope.effective();
            return scope.mode === 'folder' ? { i: scope.index + 1, n: scope.ids.length } : null;
          },
          // 隣の添字。範囲を使わないときは undefined、端なら -1。
          neighbor(dir) {
            const scope = NavScope.effective();
            if (scope.mode !== 'folder') return undefined;
            const j = scope.index + dir;
            if (j < 0 || j >= scope.ids.length) return -1;
            return AppState.fileIdMap.get(scope.ids[j]);
          }
        };
        NavScope.init();
        // -------------------------------------------------------------------------------------------------
        // ツリーがまだ無いときの保険。ここも 0.138 でフォルダを飛ばさなくした。
        // 【変更 0.202】送る範囲が「同じフォルダ」のときは NavScope に従い、端では知らせて止まる。
        function navPrev() {
          const sc = NavScope.neighbor(-1);
          if (sc !== undefined) { if (sc >= 0) showPreview(sc); else showToast('この一覧の最初のファイルです', 'warn'); return; }
          const t = treeNeighborIndex(-1);
          if (t !== undefined) { if (t >= 0) showPreview(t); return; }
          if (AppState.currentIndex - 1 >= 0) showPreview(AppState.currentIndex - 1);
        }
        // -------------------------------------------------------------------------------------------------
        function navNext() {
          const sc = NavScope.neighbor(1);
          if (sc !== undefined) { if (sc >= 0) showPreview(sc); else showToast('この一覧の最後のファイルです', 'warn'); return; }
          const t = treeNeighborIndex(1);
          if (t !== undefined) { if (t >= 0) showPreview(t); return; }
          if (AppState.currentIndex + 1 < AppState.files.length) showPreview(AppState.currentIndex + 1);
        }
        // -------------------------------------------------------------------------------------------------
        // =================================================================================================
        // 【追加 0.148】参考図の逆引き索引
        //
        // 管理XMLには「この写真の参考図は ○○.jpg」という向きしか書かれていない。
        // 画面で出したいのは逆向き —— 参考図を開いたときの「この図を参照している
        // 写真」—— なので、全ファイルを 1 回走査して逆引きの Map を作る。
        //
        // ● ファイル名の正規化について
        //   XML の参考図ファイル名は、フォルダ付き (PHOTO/REF/位置図.JPG) で
        //   書かれていることがある。一方 AppState.fileNameMap の鍵はファイル名
        //   だけ (位置図.jpg) なので、そのままでは一致せず「参考図が見つかりま
        //   せん」になる。区切り (/ と \) より後ろだけを取り出し、前後の空白を
        //   落として小文字に揃える。全角空白は refFiles を作る時点 (XML 解析)
        //   で半角にしてあるので、ここでは触らない。
        //
        // ● 索引の値を添字にした理由
        //   ファイルの id ではなく AppState.files の添字 (Index) にした。画面側の
        //   showPreview() が添字を受け取るので、そのまま渡せる。添字は files を
        //   並べ替えた後に確定し、それ以降に files へ増えるのは分類ツリー用の
        //   擬似フォルダ (末尾へ push) だけなので、既存の添字はずれない。
        // =================================================================================================
        function normRefName(name) {
          if (!name) return '';
          let t = String(name).trim();
          // フォルダ付きで書かれていたら、ファイル名だけにする
          const cut = Math.max(t.lastIndexOf('/'), t.lastIndexOf('\\'));
          if (cut >= 0) t = t.slice(cut + 1);
          return t.trim().toLowerCase();
        }
        // -------------------------------------------------------------------------------------------------
        // AppState.files の並べ替えと fileIdMap / fileNameMap の構築が終わった後に
        // 1 回だけ呼ぶ。走査量は (ファイル数 + 参考図の記載数) で O(n)。
        // 【追加 0.279】名前 (normRefName の形) からファイルの添字を引く (コードレビュー_0277 の R1)。
        // 成果品が 1 つのときは今までどおり AppState.fileNameMap。INDEX_*.XML のある成果品を 2 つ以上開いたときは、
        // from (参照元の添字) と同じ成果品の中のものだけを返す (別の成果品の同じ名前の図を指さない)。無ければ -1
        // 【追加 0.280】ファイルのパス (customPath) から成果品の根 (deliveryOf と同じ形) を引く。ツリーの id を作る前に使う
        function deliveryOfPath(customPath) {
          return deliveryOf(['root'].concat(String(customPath || '').split('/').filter(p => p !== '').slice(1)).join('/'));
        }
        function deliveryOf(id) {
          const s = String(id || '');
          let d = AppState.deliveryCache.get(s);
          if (d !== undefined) return d;
          d = 'root/';
          for (const r of AppState.deliveryRoots) if (s.startsWith(r) && r.length > d.length) d = r;
          AppState.deliveryCache.set(s, d);
          return d;
        }
        function refIndexOf(key, from) {
          if (!key || !AppState.fileNameMap.has(key)) return -1;
          const f = AppState.files[from];
          if (AppState.deliveryRoots.length < 2 || !f) return AppState.fileNameMap.get(key);
          const d = deliveryOf(f.id);
          const hit = (AppState.fileNameAll.get(key) || []).find(i => AppState.files[i] && deliveryOf(AppState.files[i].id) === d);
          return hit === undefined ? -1 : hit;
        }
        function buildRefIndex() {
          AppState.refByMap.clear();
          AppState.refMissing = [];
          // 正規化した名前 → 管理XMLに書かれていたとおりの綴り。欠落を知らせる
          // ときはこちらを出す。小文字に均した名前を見せても、利用者は XML や
          // フォルダの中でそれを探せない。
          const rawOf = new Map();
          AppState.files.forEach((f, index) => {
            if (!f || !f.refFiles || f.refFiles.length === 0) return;
            // 同じ写真が同じ図を 2 回挙げていても 1 回だけ数える
            const seen = new Set();
            f.refFiles.forEach(raw => {
              const key = normRefName(raw);
              if (!key || seen.has(key)) return;
              seen.add(key);
              if (!rawOf.has(key)) rawOf.set(key, String(raw).trim());
              let list = AppState.refByMap.get(key);
              if (!list) { list = []; AppState.refByMap.set(key, list); }
              list.push(index);
            });
          });
          // 【追加 0.152】管理XMLに書かれているのに実体が同梱されていない参考図を
          // 数える。これは成果品の不備なので、読み込みが終わった時点で 1 度だけ
          // 知らせる。押してみるまで分からない、という状態を避ける。
          // 【変更 0.280】成果品を 2 つ以上開いたときは、写真ごとに同じ成果品の中で引けるかを見る (コードレビュー_0279 の
          // C4・Codex R5)。0.279 は全体の名前で見ていたので、A に無い参考図でも B に同じ名前の図があると数えなかった
          // (開こうとすると「見つかりませんでした」になる)。数えるのは成果品ごとに 1 回で、名前に成果品のフォルダ名を添える
          AppState.refByMap.forEach((list, key) => {
            const raw = rawOf.get(key) || key;
            if (AppState.deliveryRoots.length < 2) {
              if (!AppState.fileNameMap.has(key)) AppState.refMissing.push(raw);
              return;
            }
            const seen = new Set();
            for (const i of list) {
              if (refIndexOf(key, i) >= 0) continue;
              const d = deliveryOf(AppState.files[i].id);
              if (seen.has(d)) continue;
              seen.add(d);
              const dn = d === 'root/' ? ((AppState.projectInfo && AppState.projectInfo.folder) || '成果品') : d.replace(/\/$/, '').split('/').pop();
              AppState.refMissing.push(dn + ' の ' + raw);
            }
          });
        }
        // -------------------------------------------------------------------------------------------------
        // 参考図 → その図を参照している写真。Index の配列を返す (無ければ空配列)。
        // 呼び出し側が並べ替えても索引が壊れないよう、控えを返す。
        function refSourcesOf(fileObj) {
          if (!fileObj || !fileObj.name) return [];
          const key = normRefName(fileObj.name);
          const list = AppState.refByMap.get(key);
          if (!list) return [];
          // 【変更 0.279】成果品が複数あるときは、この図を引き当てる写真 (同じ成果品のもの) だけ (コードレビュー_0277 の R1)
          const me = AppState.fileIdMap.get(fileObj.id);
          if (AppState.deliveryRoots.length < 2 || me === undefined) return list.slice();
          return list.filter(i => refIndexOf(key, i) === me);
        }
        // -------------------------------------------------------------------------------------------------
        // 【追加 0.152】ツリーの行末に付ける参考図の印。
        //   🗺️     この写真は参考図を持つ
        //   📷 n   この図を n 枚の写真が参照している
        // 逆引き索引 (buildRefIndex) が出来た後でないと枚数が分からないので、
        // 呼べるのはツリーを組み終えた後だけ。
        //
        // 【重要】素の文字列を返す。ツリーのノードの text は HTML ではない。
        // buildNativeTreeData が jsTreeNode.text から
        //   rawText = text.replace(/<[^>]*>?/gm, '')
        // でタグを落として作っており、描画側もその素の文字列を出す。ここで
        // <span> を返すと、行に生のタグがそのまま並ぶ (実測で確認)。
        function treeRefMark(f) {
          if (!f) return '';
          if (f.hasRef) return '  🗺️';
          const n = refSourcesOf(f).length;
          return n > 0 ? '  📷' + n : '';
        }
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
        // -------------------------------------------------------------------------------------------------
        // =================================================================================================
        // 左ペインのツリー (v0.90 で仮想スクロール化)
        //
        // 0.89 は全ノードを DOM に持っていた。大規模な電子成果品では数千〜数万ノードに
        // なり、初期描画・検索・開閉のたびに全 DOM を触るため体感が重かった。
        // 0.90 では
        //   ・全ノードを「フラットな配列(nodes)」+「可視インデックス配列(visible)」で保持
        //   ・実際に DOM 化するのはスクロール位置から見える 40 行程度だけ
        //   ・行の高さを固定(--tree-row-h)して位置計算を O(1) にする
        // という構成にした。ノード数に関係なく DOM 数が一定になる。
        //
        // 操作感は 0.89 と同じ(エクスプローラー風):
        //   ・行全体がクリック/ホバー対象、▶/▼ だけが開閉
        //   ・フォルダのダブルクリック / Enter で開閉
        //   ・キーボード ↑↓←→ / Home / End / Enter
        // =================================================================================================
        const TreeView = {
          rootEl: null,
          canvasEl: null,
          nodes: [],        // 先行順(pre-order)の全ノード
          visible: [],      // 表示対象の nodes インデックス
          rowH: 22,
          selectedId: null,
          idIndex: new Map(),
          filterText: '',
          _renderedRange: [-1, -1],

          // ツリーを組み直す。成果品を読み込んだときに 1 回だけ呼ぶ。
          //
          // ここで作るのは「行の一次元配列」(TreeView.nodes) で、階層は
          // 各行が持つ深さと親番号で表す。1 万件規模でも軽く動かすために、
          // 実際に DOM を作るのは画面に見えている範囲だけ (仮想スクロール)。
          // 描画は rebuild() / renderWindow() が担当する。
          build(treeDataNodes) {
            const el = document.getElementById('file-tree');
            TreeView.rootEl = el;
            el.innerHTML = '<div id="tree-canvas"></div>';
            TreeView.canvasEl = document.getElementById('tree-canvas');
            TreeView.nodes = [];
            TreeView.idIndex = new Map();
            const walk = (list, depth, parentIdx) => {
              for (const n of list) {
                const idx = TreeView.nodes.length;
                const kids = n.children || [];
                TreeView.nodes.push({
                  id: n.id,
                  text: n.text,
                  isFolder: n.icon === '📁',
                  // 【追加 0.104】分類ツリーが作った階層(実在しないフォルダ)と、
                  // 要領のフォルダ一覧に無い実フォルダを、アイコンで見分けられるようにする。
                  isGroup: !!n.isGroup,
                  offSpec: !!n.offSpec,
                  depth: depth,
                  parent: parentIdx,
                  hasKids: kids.length > 0,
                  collapsed: !!(n.state && n.state.collapsed) && kids.length > 0,
                  match: true
                });
                TreeView.idIndex.set(n.id, idx);
                walk(kids, depth + 1, idx);
              }
            };
            walk(treeDataNodes, 0, -1);
            try { TreeAuth.recount(); } catch (e) {}   // 【追加 0.219】フォルダの NG の数
            const probeH = parseInt(getComputedStyle(document.documentElement)
              .getPropertyValue('--tree-row-h'), 10);
            if (probeH > 0) TreeView.rowH = probeH;
            TreeView.rebuild();
            el.addEventListener('scroll', TreeView._onScroll, { passive: true });
            el.addEventListener('click', TreeView._onClick);
            // 【v0.94】dblclick は使わない。行を作り直すと発火しないため、
            // _onClick 側で e.detail === 2 を見て判定している。
            // 併せて、ダブルクリックでの意図しない範囲選択(青反転)を止める。
            //
            // 【修正 0.110】ここだけ無名関数で登録していたため、build() のたびに
            // 別の関数オブジェクトになり、addEventListener の重複排除が効かず
            // 積み上がっていた。他の 4 つは同じ関数参照なので弾かれる。
            // 実測: build() を 30 回呼ぶと mousedown だけ 1 → 31 になっていた
            // (window の resize は同一参照なので 2 のまま。増えていたのは
            //  resize ではなくこちらだった)。
            el.addEventListener('mousedown', TreeView._onMouseDown);
            el.addEventListener('keydown', TreeView._onKeyDown);
            window.addEventListener('resize', TreeView._onScroll);
          },

          // 可視ノード一覧を作り直す (折りたたみ・検索の結果を反映)
          rebuild(keepScroll) {
            const nodes = TreeView.nodes;
            const vis = [];
            for (let i = 0; i < nodes.length; i++) {
              const n = nodes[i];
              if (!n.match) continue;
              if (n.collapsed) {
                vis.push(i);
                // 折りたたまれている枝は丸ごと飛ばす
                const d = n.depth;
                let j = i + 1;
                while (j < nodes.length && nodes[j].depth > d) j++;
                i = j - 1;
              } else {
                vis.push(i);
              }
            }
            TreeView.visible = vis;
            TreeView.canvasEl.style.height = (vis.length * TreeView.rowH) + 'px';
            TreeView._renderedRange = [-1, -1];
            TreeView.renderWindow(true);
          },

          _onScroll() { TreeView.renderWindow(false); },
          // 【追加 0.110】ダブルクリック時の範囲選択(青反転)を止める。
          // build() ごとの重複登録を避けるため、名前付きで 1 つだけ持つ。
          _onMouseDown(ev) { if (ev.detail > 1) ev.preventDefault(); },

          // スクロール位置から見える範囲だけを DOM 化する
          renderWindow(force) {
            const el = TreeView.rootEl, vis = TreeView.visible;
            if (!el) return;
            const h = el.clientHeight || 400;
            const BUF = 8;
            let start = Math.max(0, Math.floor(el.scrollTop / TreeView.rowH) - BUF);
            let end = Math.min(vis.length, Math.ceil((el.scrollTop + h) / TreeView.rowH) + BUF);
            if (!force && start === TreeView._renderedRange[0] && end === TreeView._renderedRange[1]) return;
            TreeView._renderedRange = [start, end];
            const nodes = TreeView.nodes;
            let html = '';
            for (let k = start; k < end; k++) {
              const n = nodes[vis[k]];
              const twisty = n.hasKids ? (n.collapsed ? '▶' : '▼') : '';
              html += '<div class="tree-row title' + (n.id === TreeView.selectedId ? ' selected' : '') +
                '" data-id="' + escapeHtml(n.id) + '" data-folder="' + (n.isFolder ? 1 : 0) +
                '" data-vi="' + k + '"' +
                (n.hasKids ? ' aria-expanded="' + (n.collapsed ? 'false' : 'true') + '"' : '') +
                ' style="top:' + (k * TreeView.rowH) + 'px;padding-left:' + (4 + n.depth * 14) + 'px">' +
                '<span class="tree-twisty' + (n.hasKids ? '' : ' leaf') + '">' + twisty + '</span>' +
                '<span class="tree-ico">' + TreeView._icon(n) + '</span>' +
                '<span class="tree-label">' + escapeHtml(n.text) + '</span>' +
                (n.offSpec ? '<span class="tree-offspec" title="要領のフォルダ一覧にない名前です">要領外</span>' : '') +
                TreeAuth.badgeHtml(n) +   // 【追加 0.219】
                '</div>';
            }
            TreeView.canvasEl.innerHTML = html;
          },

          // 【追加 0.104】🏷 = XML の分類情報から作った階層(実在するフォルダではない)
          //               📁 = 実在するフォルダ / 📄 = ファイル
          _icon(n) {
            // 【変更 0.210】絵文字をやめ、線画のアイコンにした (ファイルは種類で形と色を分ける)
            if (n.isGroup) return Icons.html('group');
            if (n.isFolder) return Icons.html('folder');
            const i = AppState.fileIdMap ? AppState.fileIdMap.get(n.id) : undefined;
            const f = i === undefined ? null : AppState.files[i];
            return Icons.html(Icons.kindOf(f ? f.name : n.text));
          },

          nodeAt(id) {
            const i = TreeView.idIndex.get(id);
            return (i === undefined) ? null : TreeView.nodes[i];
          },

          setCollapsed(id, collapsed) {
            const n = TreeView.nodeAt(id);
            if (!n || !n.hasKids) return false;
            n.collapsed = collapsed;
            TreeView.rebuild();
            return true;
          },

          expandTo(id) {
            let i = TreeView.idIndex.get(id);
            if (i === undefined) return false;
            let changed = false;
            let p = TreeView.nodes[i].parent;
            while (p >= 0) {
              if (TreeView.nodes[p].collapsed) { TreeView.nodes[p].collapsed = false; changed = true; }
              p = TreeView.nodes[p].parent;
            }
            if (changed) TreeView.rebuild();
            return true;
          },

          select(id, scroll) {
            TreeView.selectedId = id;
            TreeView.expandTo(id);
            const vi = TreeView.visible.indexOf(TreeView.idIndex.get(id));
            if (scroll !== false && vi >= 0) {
              const el = TreeView.rootEl;
              const top = vi * TreeView.rowH;
              const h = el.clientHeight;
              if (top < el.scrollTop) el.scrollTop = top;
              else if (top + TreeView.rowH > el.scrollTop + h) el.scrollTop = top + TreeView.rowH - h;
            }
            // 【v0.94】以前はここで renderWindow(true) を呼び、選択が変わるたびに
            // 表示中の行を innerHTML ごと作り直していた。すると 1 回目のクリックで
            // クリック対象の DOM が消えてしまい、ブラウザが 2 回続いたクリックを
            // 同じ要素上のものとして扱えず、dblclick イベントが一度も発火しなかった
            // (実測 0 件)。そのためエクスプローラー標準の「フォルダをダブル
            // クリックして開閉」が効かなかった。
            // 選択が変わっただけなら、行を作り直さず class の付け替えだけで済ませる。
            TreeView.renderWindow(false);
            TreeView._paintSelection();
          },

          // 表示中の行の .selected を付け替えるだけ (DOM は作り直さない)
          _paintSelection() {
            const rows = TreeView.canvasEl.children;
            for (let i = 0; i < rows.length; i++) {
              rows[i].classList.toggle('selected', rows[i].dataset.id === TreeView.selectedId);
            }
          },

          // ツリーの行が選ばれたときの入口。
          //
          // AppState.files にはファイルもフォルダも入っていて (フォルダは
          // type:'folder')、fileIdMap から引ければどちらも showPreview に渡す。
          // フォルダを渡すと folder 戦略が働いて、その配下の一覧が右ペインに出る。
          // 既に開いている行を選び直したときだけ showPreview を呼ばず選択だけ
          // 動かすのは、閲覧履歴が同じ項目で埋まるのを避けるため。
          // 【修正 0.139】選択を先に済ませてから showPreview を呼ぶ。
          //
          // showPreview は AppState.currentIndex を先頭で同期的に入れるが、
          // TreeView.select を呼ぶのは中身を読み込む await のあとだった。
          // ツリーのキー操作 (_onKeyDown) は起点を TreeView.selectedId から
          // 取るので、読み込みが終わるまでのあいだに押したキーは同じ起点から
          // 同じ行を選び直すだけになり、押したぶんだけ動かない。
          // 実測: ↑ を 6 回連打して 3 行しか動かない (13→12→12→11→11→10)。
          // ←/→ (プレビュー側) は currentIndex を起点にしているので、
          // もともとこの取りこぼしは起きていない (6 回で 6 行)。
          _open(id) {
            const idx = AppState.fileIdMap.has(id) ? AppState.fileIdMap.get(id) : -1;
            TreeView.select(id, true);
            if (idx >= 0 && idx !== AppState.currentIndex) showPreview(idx);
          },

          // 【v0.94】Windows エクスプローラーのツリー操作に合わせる。
          //   ・「▶」「▼」をクリック  → その枝の開閉だけ。選択は動かさない
          //   ・「📁 名前」をクリック  → その行の選択だけ。開閉はしない
          //   ・フォルダをダブルクリック → 開閉 (エクスプローラー標準)
          _onClick(e) {
            const row = e.target.closest('.tree-row');
            if (!row) return;
            const n = TreeView.nodeAt(row.dataset.id);
            if (!n) return;

            // ▶ / ▼ 部分: 開閉のみ。選択もプレビューも変えない。
            const tw = e.target.closest('.tree-twisty');
            if (tw && !tw.classList.contains('leaf')) {
              TreeView.setCollapsed(n.id, !n.collapsed);
              return;
            }

            TreeView.rootEl.focus({ preventScroll: true });

            // ダブルクリックはフォルダの開閉。dblclick イベントに頼らず
            // click の detail(連続クリック回数) で判定する。行を作り直しても
            // detail はマウスイベント列から算出されるため取りこぼさない。
            if (e.detail === 2 && n.hasKids) {
              TreeView.setCollapsed(n.id, !n.collapsed);
              return;
            }

            // 📁 / 📄 と名前の部分: 選択のみ (ファイルならプレビューも開く)
            TreeView._open(n.id);
          },

          // ツリーのキーボード操作。Windows エクスプローラーの作法に合わせる。
          //   ↑ ↓      … 見えている行を 1 つ上/下へ移動
          //   →        … 閉じた枝なら開く。それ以外は次の行へ
          //   ←        … 開いた枝なら閉じる。それ以外は一つ前の兄弟へ。
          //               兄弟が無ければ親の行へ 【変更 0.136】
          //   Home End … 見えている範囲の先頭/末尾へ
          //   Enter    … 枝の開閉を切り替える (葉では何もしない)
          // 移動対象が TreeView.visible (折りたたみを反映した可視行) なのが要点で、
          // 閉じた枝の中の行は飛ばされる。処理したキーは preventDefault して、
          // ページ全体のスクロールやショートカットと二重に効かないようにする。
          _onKeyDown(e) {
            const vis = TreeView.visible;
            if (!vis.length) return;
            let vi = vis.indexOf(TreeView.idIndex.get(TreeView.selectedId));
            if (vi < 0) vi = 0;
            const cur = TreeView.nodes[vis[vi]];
            let handled = true;
            switch (e.key) {
              case 'ArrowDown':
                if (vi + 1 < vis.length) TreeView._open(TreeView.nodes[vis[vi + 1]].id);
                break;
              case 'ArrowUp':
                if (vi - 1 >= 0) TreeView._open(TreeView.nodes[vis[vi - 1]].id);
                break;
              case 'ArrowRight':
                if (cur.hasKids && cur.collapsed) TreeView.setCollapsed(cur.id, false);
                else if (vi + 1 < vis.length) TreeView._open(TreeView.nodes[vis[vi + 1]].id);
                break;
              // 【変更 0.136】枝を閉じる動きは従来どおり。それ以外は
              // 「一つ前の兄弟 → 無ければ親」の順にした。エクスプローラーは
              // 無条件に親へ上がるが、ここは葉がファイル(図面)なので、
              // フォルダ内の 2 件目以降で毎回親まで跳ね上がるのが不便だった。
              case 'ArrowLeft': {
                if (cur.hasKids && !cur.collapsed) { TreeView.setCollapsed(cur.id, true); break; }
                // 可視行を後ろ向きにたどり、最初に見つかる「親が同じ」ノードが
                // 直前の兄弟。間に挟まるのは開いた兄弟の子孫だけなので確実に当たる。
                // 親ノード自身に達したら先頭の子だったということで打ち切る。
                let pv = -1;
                for (let i = vi - 1; i >= 0; i--) {
                  const k = vis[i];
                  if (k === cur.parent) break;
                  if (TreeView.nodes[k].parent === cur.parent) { pv = k; break; }
                }
                if (pv >= 0) TreeView._open(TreeView.nodes[pv].id);
                else if (cur.parent >= 0) TreeView._open(TreeView.nodes[cur.parent].id);
                break;
              }
              case 'Home':
                TreeView._open(TreeView.nodes[vis[0]].id);
                break;
              case 'End':
                TreeView._open(TreeView.nodes[vis[vis.length - 1]].id);
                break;
              case 'Enter':
                if (cur.hasKids) TreeView.setCollapsed(cur.id, !cur.collapsed);
                break;
              default:
                handled = false;
            }
            if (handled) { e.preventDefault(); e.stopPropagation(); }
          },

          parentId(id) {
            const n = TreeView.nodeAt(id);
            if (!n || n.parent < 0) return null;
            return TreeView.nodes[n.parent].id;
          },

          /**
           * 検索。一致したノードとその祖先だけを表示対象にする。
           * ノード数に対して O(n) の 2 パスで済ませる。
           */
          // 【追加 0.206】検索欄の右に、一致したファイルの数を出す (フォルダ・分類の行は数えない)。
          // n < 0 で消す。UI改善提案_0204 の 6.3。
          showHits(n) {
            TreeView.searchHits = n;
            const c = document.getElementById('tb-search-count');
            if (!c) return;
            c.hidden = n < 0;
            c.textContent = n < 0 ? '' : (n > 0 ? '一致 ' + n + ' 件' : '一致なし');
          },
          filter(q, { scroll = 'top' } = {}) {
            const v = (q || '').trim().toLowerCase();
            TreeView.filterText = v;
            const nodes = TreeView.nodes;
            if (!v) {
              for (const n of nodes) n.match = true;
              TreeView.showHits(-1);   // 【追加 0.206】
              TreeView.rebuild();
              updateNavState();  // 0.230: 検索解除後の送り範囲と件数を更新
              return 0;
            }
            let hits = 0, fileHits = 0;
            for (const n of nodes) {
              n.match = n.text.toLowerCase().includes(v);
              if (n.match) { hits++; if (!n.isFolder && !n.isGroup && !n.hasKids) fileHits++; }
            }
            TreeView.showHits(fileHits);   // 【追加 0.206】
            // 後ろから走査して「子孫に一致があれば自分も表示」を伝播させる
            for (let i = nodes.length - 1; i >= 0; i--) {
              if (nodes[i].match && nodes[i].parent >= 0) {
                let p = nodes[i].parent;
                while (p >= 0 && !nodes[p].match) { nodes[p].match = true; nodes[p].collapsed = false; p = nodes[p].parent; }
                if (p >= 0) nodes[p].collapsed = false;
              }
            }
            // 一致したフォルダの直下は開いて見せる
            for (const n of nodes) if (n.match && n.hasKids) n.collapsed = false;
            TreeView.rebuild();
            const selected = TreeView.idIndex.get(TreeView.selectedId);
            if (scroll === 'selected' && TreeView.visible.includes(selected)) TreeView.select(TreeView.selectedId, true);
            else { TreeView.rootEl.scrollTop = 0; TreeView.renderWindow(true); }
            updateNavState();  // 0.230: 絞り込み後の送り範囲と件数を更新
            return hits;
          }
        };

        // -------------------------------------------------------------------------------------------------
        function initTrees(treeDataNodes) {
          TreeView.build(treeDataNodes);
          document.getElementById('start-screen').style.display = 'none';
          document.getElementById('workspace').style.opacity = '1';
          document.getElementById('toolbar').classList.add('ready');
          document.getElementById('statusbar').classList.add('ready');
        }
        // -------------------------------------------------------------------------------------------------

        // =================================================================================================
        // 【新設 v0.89】ファイル属性 / EXIF の抽出
        //   管理XML由来の属性(従来から表示)に加えて、
        //     ・ファイルそのものの形式・バージョン
        //     ・DXF の ASCII / バイナリ の別、$ACADVER
        //     ・DWG のバージョン(AC1015=2000 …)
        //     ・SXF(SFC/P21)のレベル・схема・作成システム
        //     ・JWW のバージョン
        //     ・テキスト/XML の文字コード
        //     ・画像の画素数・ページ数
        //     ・JPEG/TIFF の EXIF(撮影日時・機種・GPS 等)
        //   を表示する。電子成果品のチェック(要領適合の確認)で実際に必要になる情報。
        // =================================================================================================
        // 内蔵ビューワ内部は別オリジンの場合があり、loadを成功判定には使えない。
        const NativePdf = {
          timer: null, WAIT_MS: 3000, CONFIRM_MS: 500, MAX_WAIT_MS: 30000,
          stop() {
            clearTimeout(NativePdf.timer);
            NativePdf.timer = null;
            document.getElementById('native-pdf-help').hidden = true;
          },
          help(message) {
            document.getElementById('native-pdf-message').textContent = message;
            document.getElementById('native-pdf-help').hidden = false;
          },
          inspect(frame) {
            try {
              const d = frame.contentDocument;
              if (!d) return 'unknown';
              if (d.readyState !== 'complete') return 'loading';
              if (d.contentType === 'application/pdf') return 'ok';
              if (d.URL === 'about:blank') return 'blank';
              if (d.contentType === 'text/html' && d.body && !d.body.textContent.trim() && !d.body.children.length) return 'blank';
              return 'unknown';
            } catch (e) { return 'unknown'; }
          },
          watch(token) {
            NativePdf.stop();
            let waited = 0, confirmed = false;
            const check = () => {
              NativePdf.timer = null;
              if (isPreviewStale(token) || PdfDisplay.activeMode !== 'native') return;
              if (document.hidden) { schedule(NativePdf.WAIT_MS); return; }
              const state = NativePdf.inspect(document.getElementById('view-doc'));
              if (state === 'ok') { NativePdf.stop(); return; }
              if (state === 'blank') {
                if (!confirmed) { confirmed = true; schedule(NativePdf.CONFIRM_MS); return; }
                if (!PdfDisplay.fallback('pdfjs', token, '標準PDF表示が空のままです。')) {
                  NativePdf.help('PDFiumと標準PDFの両方で表示を確認できませんでした。再試行する場合は');
                }
                return;
              }
              confirmed = false;
              if (state === 'loading' && waited < NativePdf.MAX_WAIT_MS) {
                schedule(NativePdf.WAIT_MS);
                return;
              }
              NativePdf.help(state === 'loading'
                ? '標準PDFの読み込みが終わりません。別の方式で表示する場合は'
                : '標準PDFの表示状態を確認できません。白画面・ダウンロードになった場合は');
            };
            const schedule = ms => {
              NativePdf.timer = setTimeout(() => { if (!document.hidden) waited += ms; check(); }, ms);
            };
            schedule(NativePdf.WAIT_MS);
          }
        };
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

        const PdfMetadata = {
          cache: new WeakMap(),
          cancel: null,
          paper(page) {
            const box = page.view, unit = page.userUnit || 1;
            let w = Math.abs(box[2] - box[0]) * unit * 25.4 / 72;
            let h = Math.abs(box[3] - box[1]) * unit * 25.4 / 72;
            if (!(w > 0 && h > 0 && Number.isFinite(w) && Number.isFinite(h))) return '寸法不明';
            if (Math.abs(page.rotate || 0) % 180 === 90) [w, h] = [h, w];
            const short = Math.min(w, h), long = Math.max(w, h);
            // 許容差は従来の±2mmに統一。B列はJIS寸法。
            const sizes = [['A0',841,1189],['A1',594,841],['A2',420,594],['A3',297,420],
              ['A4',210,297],['A5',148,210],['A6',105,148],['B0',1030,1456],['B1',728,1030],
              ['B2',515,728],['B3',364,515],['B4',257,364],['B5',182,257],['B6',128,182]];
            const match = sizes.find(([, a, b]) => Math.abs(a - short) <= 2 && Math.abs(b - long) <= 2);
            return w.toFixed(1) + ' × ' + h.toFixed(1) + ' mm' +
              (match ? '／' + match[0] + ' ' + (w >= h ? '横' : '縦') + '相当（推定）' : '／定形判定なし');
          },
          // 【変更 0.161】「Z」(UTC) の後に時差が続く書き方は、時差が 0 のとき
          // (D:20240102030405Z00'00' など) だけ UTC として読む。0.160 は Z の後の
          // 数字を何でも受け付け、Z09'00' や Z99'99' も UTC と出していた。UTC と
          // 9 時間の時差は食い違っていてどちらが正しいか分からないので、こうした
          // 値は codex 0.160 と同じく元の文字列のまま出す。+09'00 のように末尾の '
          // を省いた書き方 (PDF 2.0) も受け付けているのと揃え、Z00'00 / Z0000 /
          // Z00 も UTC とする。
          date(value) {
            if (!value) return null;
            const text = String(value);
            const normalized = text.trim().replace(/Z00(?:'?00)?'?$/i, 'Z');
            const m = /^(?:D:)?(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?(Z|[+-]\d{2}(?:'?\d{2})?'?)?$/i.exec(normalized);
            if (!m) return text;
            const year = Number(m[1]), month = Number(m[2] || 1), day = Number(m[3] || 1);
            const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
            const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
            if (month < 1 || month > 12 || day < 1 || day > days[month - 1] ||
                Number(m[4] || 0) > 23 || Number(m[5] || 0) > 59 || Number(m[6] || 0) > 59) return text;
            const zone = m[7] ? m[7].replace(/'/g, '').toUpperCase() : '';
            const utc = zone === 'Z';
            if (zone && !utc && (Number(zone.slice(1, 3)) > 23 || Number(zone.slice(3) || 0) > 59)) return text;
            let result = m[1] + (m[2] ? '-' + m[2] : '') + (m[3] ? '-' + m[3] : '');
            if (m[4]) result += ' ' + m[4] + ':' + (m[5] || '00') + ':' + (m[6] || '00');
            if (utc) result += ' UTC';
            else if (zone) {
              result += ' UTC' + zone.slice(0, 3) + ':' + (zone.slice(3, 5) || '00');
            } else if (m[4]) result += '（タイムゾーン不明）';
            return result;
          },
          async html(fileData) {
            const cached = PdfMetadata.cache.get(fileData.file);
            if (cached) return cached;
            if (PdfMetadata.cancel) PdfMetadata.cancel();
            const token = AppState.previewToken;
            let task, worker, url, page;
            const operation = PdfAsync.operation(PdfAsync.INFO_MS, 'PDF情報の取得が12秒以内に終わりませんでした。');
            const cancel = () => operation.cancel(new Error('PDF情報取得を中止しました。'));
            PdfMetadata.cancel = cancel;
            const check = () => {
              operation.check();
              if (isPreviewStale(token)) throw new Error('表示が切り替わりました。');
            };
            try {
              let pdf;
              const s = PdfPane.session;
              if (s && s.fileData === fileData && s.pdf && PdfPane.current(s)) pdf = s.pdf;
              else {
                await operation.wait(window.ensurePdfJs()); check();
                worker = window.createPdfWorker();
                if (!worker || !window.pdfjsLib) throw new Error('PDF情報を取得できません。');
                url = URL.createObjectURL(fileData.file);
                task = window.pdfjsLib.getDocument({ url, worker, isEvalSupported: false,
                  cMapPacked: true, CMapReaderFactory: window.PdfCMapReaderFactory });
                task.onPassword = (updatePassword) => {
                  operation.cancel(new Error('暗号化PDFの情報はPDFiumで開いて確認してください。'));
                  updatePassword(null);   // 【追加 0.212】読み込み役の待ちを終わらせる (コードレビュー_0209 の M4)
                };
                pdf = await operation.wait(task.promise); check();
              }
              let metadata;
              try { metadata = await operation.wait(pdf.getMetadata()); }
              catch (e) { check(); metadata = null; }
              check();
              // 表示中のページや描画用scaleを使わず、必ず先頭ページの実寸を読む。
              page = await operation.wait(pdf.getPage(1)); check();
              const info = (metadata && metadata.info) || {};
              let html = FileInfo.row('ページ数', pdf.numPages + ' ページ');
              html += FileInfo.row('先頭ページの表示領域', PdfMetadata.paper(page));
              html += FileInfo.row('用紙判定について', '表示領域（CropBox）から推定。トリミング前の用紙寸法とは異なる場合があります。' +
                (pdf.numPages > 1 ? ' 2ページ目以降の用紙サイズは未確認です。' : ''));
              // 【変更 0.160】PDF の中に書かれた値の行は、Creator / Producer と同じく
              // 元の項目名を添えて揃えた。
              // 【変更 0.161】日時には「PDF」も付けた (codex 0.160 の名前)。0.160 の
              // 「更新日時（ModDate）」は、ファイル属性の「更新日時」(ファイルの
              // 保存日時) と頭が同じで、並ぶと見分けにくかった。
              if (info.Title) html += FileInfo.row('題名（Title）', info.Title);
              if (info.Author) html += FileInfo.row('作成者（Author）', info.Author);
              if (info.Creator) html += FileInfo.row('作成ソフト（Creator）', info.Creator);
              if (info.Producer) html += FileInfo.row('PDF生成ソフト（Producer）', info.Producer);
              if (info.CreationDate) html += FileInfo.row('PDF作成日時（CreationDate）', PdfMetadata.date(info.CreationDate));
              if (info.ModDate) html += FileInfo.row('PDF更新日時（ModDate）', PdfMetadata.date(info.ModDate));
              if (info.PDFFormatVersion) html += FileInfo.row('PDF解析バージョン', info.PDFFormatVersion);
              check();
              // メタデータ取得に失敗した場合は、次回もう一度試せるようキャッシュしない。
              if (metadata) PdfMetadata.cache.set(fileData.file, html);
              return html;
            } catch (e) {
              return FileInfo.row('PDF詳細情報', e.message);
            } finally {
              operation.finish();
              if (PdfMetadata.cancel === cancel) PdfMetadata.cancel = null;
              // 借りた文書は破棄しない。専用に開いた文書だけを閉じる。
              try { if (page && task) page.cleanup(); } catch (e) {}
              PdfAsync.release(task, worker).then(() => { if (url) URL.revokeObjectURL(url); });
            }
          }
        };

        // =================================================================================================
        // 【追加 0.197】工事写真の信憑性確認・改ざん検知 (PhotoAuth)
        //
        // J-COMSIA の「デジタル工事写真 信憑性チェックツール」は、写真をまるごと J-COMSIA の
        // サーバーへ送って判定している (ログインが要る)。このビューワは写真を外へ出さず、
        // 写真の中に書かれている信憑性確認・改ざん検知値を手元で計算し直して照らし合わせる。
        //
        // 調べて分かったこと (見本: ダットジャパン「現場DEカメラ」、ルクレ「蔵衛門クラウド」):
        //   ・小黒板情報電子化対応ソフトで撮った JPEG には APP5 (FFE5) に "DCPMI\0" で始まる
        //     区画があり、「信憑性確認・改ざん検知値（画像）」「信憑性確認・改ざん検知値（撮影日時）」の 2 つが
        //     64 桁の 16 進 (SHA-256) で、この順に入っている。
        //   ・画像の値 = SOS マーカー (FFDA) からファイルの終わりまでのバイト列の SHA-256。
        //   ・撮影日時の値 = Exif の DateTimeOriginal (9003) と SubSecTimeOriginal (9291) の
        //     値を、ファイルに入っているとおり (終端の NUL を含む) つないだバイト列の SHA-256。
        //   2 社の見本 3 枚で 6 つの値がすべて一致した。公式の仕様書を見たわけではないので、
        //   SubSecTimeOriginal が無い写真などの扱いは推定 (DateTimeOriginal だけで計算する)。
        //
        // レイヤー化写真 (SVG) は、写真レイヤ (dcp_org_img) と黒板レイヤ (dcp_chalkboard_img) に
        // 埋め込まれた JPEG を同じ方法で調べる。SVG 自身の dcpm:hashCode (注釈を含む SVG 全体の
        // 値と思われる) は計算方法が分からず、照合していない。
        //
        // J-COMSIA の「ベンダーチェック」(認定ソフトかどうか) は J-COMSIA の名簿が要るので
        // 行わず、写真に書かれたソフト名を出すだけにした。
        // =================================================================================================
        const PhotoAuth = {
          MAX_BYTES: 200 * 1024 * 1024,
          cache: new WeakMap(),
          pending: new WeakMap(),   // 【追加 0.219】調べている最中の写真 (同じ写真を二重に読まない)
          LABEL: { ok: 'OK', ng: 'NG', 'ng-img': 'NG(画像)', 'ng-date': 'NG(撮影日時)', partial: '一部未照合', none: '対象外', error: '読めません' },
          isTarget(name) {
            const ext = (String(name).split('.').pop() || '').toLowerCase();
            return ['jpg', 'jpeg', 'jpe', 'svg', 'svgz'].includes(ext);   // 【変更 0.250】svgz
          },
          hex(buf) {
            const u8 = new Uint8Array(buf);
            let s = '';
            for (let i = 0; i < u8.length; i++) s += (u8[i] < 16 ? '0' : '') + u8[i].toString(16);
            return s;
          },
          async sha256(u8) {
            try {
              if (window.crypto && crypto.subtle) return PhotoAuth.hex(await crypto.subtle.digest('SHA-256', u8));
            } catch (e) { /* 下の自前の計算へ */ }
            return PhotoAuth.hex(PhotoAuth.sha256js(u8));
          },
          // crypto.subtle が使えない環境 (安全な文脈と見なされない場合) 向けの SHA-256
          sha256js(data) {
            const K = new Uint32Array([
              0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
              0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
              0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
              0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
              0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
              0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
              0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
              0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);
            const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
            const n = data.length;
            const total = Math.ceil((n + 9) / 64) * 64;
            const tail = new Uint8Array(total - Math.floor(n / 64) * 64);
            tail.set(data.subarray(Math.floor(n / 64) * 64));
            tail[n % 64] = 0x80;
            const bits = n * 8;
            const tv = new DataView(tail.buffer);
            tv.setUint32(tail.length - 4, bits >>> 0);
            tv.setUint32(tail.length - 8, Math.floor(bits / 0x100000000));
            const W = new Uint32Array(64);
            const block = (dv, off) => {
              for (let i = 0; i < 16; i++) W[i] = dv.getUint32(off + i * 4);
              for (let i = 16; i < 64; i++) {
                const a = W[i - 15], b = W[i - 2];
                const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3);
                const s1 = ((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10);
                W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
              }
              let [a, b, c, d, e, f, g, h] = H;
              for (let i = 0; i < 64; i++) {
                const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
                const t1 = (h + S1 + ((e & f) ^ (~e & g)) + K[i] + W[i]) >>> 0;
                const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
                const t2 = (S0 + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
                h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
              }
              H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
            };
            const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
            const full = Math.floor(n / 64);
            for (let i = 0; i < full; i++) block(dv, i * 64);
            for (let off = 0; off < tail.length; off += 64) block(tv, off);
            const out = new Uint8Array(32);
            const ov = new DataView(out.buffer);
            for (let i = 0; i < 8; i++) ov.setUint32(i * 4, H[i]);
            return out;
          },
          // JPEG のマーカーを頭から辿る。Exif のサムネイルや MakerNote の中にも FFDA が
          // 現れるので、バイト列を探すのではなく区画の長さで飛ばす。
          scanJpeg(u8) {
            if (u8.length < 4 || u8[0] !== 0xFF || u8[1] !== 0xD8) return null;
            const r = { sos: -1, app1: [], appn: [] };   // 【変更 0.225】appn: APP0〜APP15 の区画 { m, seg }
            let off = 2;
            while (off + 4 <= u8.length) {
              if (u8[off] !== 0xFF) return r;
              const m = u8[off + 1];
              if (m === 0xFF) { off++; continue; }
              if (m === 0xD8 || m === 0x01 || (m >= 0xD0 && m <= 0xD7)) { off += 2; continue; }
              if (m === 0xDA) { r.sos = off; return r; }
              if (m === 0xD9) return r;
              const len = (u8[off + 2] << 8) | u8[off + 3];
              if (len < 2 || off + 2 + len > u8.length) return r;
              const seg = u8.subarray(off + 4, off + 2 + len);
              if (m === 0xE1) r.app1.push(seg);
              if (m >= 0xE0 && m <= 0xEF) r.appn.push({ m, seg });   // 【変更 0.225】APP5 だけでなく APP0〜APP15
              off += 2 + len;
            }
            return r;
          },
          // "DCPMI\0" で始まる区画の中の 64 桁の 16 進を順に拾う (1 つ目が画像、2 つ目が撮影日時)
          // 【変更 0.225】APP5 だけでなく APP0〜APP15 のどれでも探す (作り手によって使う区画が違うため)。
          // ファイルの頭から順に見て、最初に見つかった DCPMI の区画を使う。
          // 【変更 0.227】値 (64 桁の 16 進) を 1 つ以上拾えた区画を優先し、どの区画にも値が無いときだけ
          // 最初の DCPMI の区画を返す (値の無い区画が前にあっても後ろの値を見るため。コードレビュー_0226 の N9)
          dcpmiHashes(appn) {
            let first = null;
            for (const { m, seg } of appn) {
              if (seg.length < 6 || String.fromCharCode(...seg.subarray(0, 5)) !== 'DCPMI' || seg[5] !== 0) continue;
              const out = [];
              let run = '';
              for (let i = 6; i < seg.length && out.length < 2; i++) {
                const c = seg[i];
                const isHex = (c >= 0x30 && c <= 0x39) || (c >= 0x41 && c <= 0x46) || (c >= 0x61 && c <= 0x66);
                if (isHex) { run += String.fromCharCode(c); continue; }
                if (run.length === 64) out.push(run.toLowerCase());
                run = '';
              }
              if (run.length === 64 && out.length < 2) out.push(run.toLowerCase());
              const r = { found: true, img: out[0] || '', date: out[1] || '', seg: 'APP' + (m - 0xE0) };
              if (out.length) return r;
              if (!first) first = r;
            }
            return first || { found: false };
          },
          // Exif の ASCII 項目を、ファイルに入っているままのバイト列で取り出す
          exifRaw(app1) {
            for (const seg of app1) {
              if (seg.length < 14 || String.fromCharCode(...seg.subarray(0, 4)) !== 'Exif') continue;
              const t = seg.subarray(6);
              const dv = new DataView(t.buffer, t.byteOffset, t.byteLength);
              const le = t[0] === 0x49;
              const u16 = o => dv.getUint16(o, le), u32 = o => dv.getUint32(o, le);
              const readIfd = (o) => {
                const tags = new Map();
                if (o < 8 || o + 2 > t.length) return tags;
                const cnt = u16(o);
                for (let i = 0; i < cnt; i++) {
                  const e = o + 2 + i * 12;
                  if (e + 12 > t.length) break;
                  tags.set(u16(e), { type: u16(e + 2), count: u32(e + 4), at: e + 8 });
                }
                return tags;
              };
              const bytesOf = (tg) => {
                if (!tg || tg.type !== 2) return null;
                const p = tg.count <= 4 ? tg.at : u32(tg.at);
                if (p + tg.count > t.length) return null;
                return t.slice(p, p + tg.count);
              };
              try {
                const ifd0 = readIfd(u32(4));
                const ex = ifd0.get(0x8769);
                const exif = ex ? readIfd(u32(ex.at)) : new Map();
                const sw = bytesOf(ifd0.get(0x0131));
                return { dto: bytesOf(exif.get(0x9003)), sub: bytesOf(exif.get(0x9291)),
                  software: sw ? new TextDecoder().decode(sw).replace(/\0+$/, '') : '' };
              } catch (e) { return null; }
            }
            return null;
          },
          async checkJpeg(u8) {
            const j = PhotoAuth.scanJpeg(u8);
            if (!j) return { status: 'error', note: 'JPEGとして読めません' };
            const d = PhotoAuth.dcpmiHashes(j.appn);
            const ex = PhotoAuth.exifRaw(j.app1) || {};
            const dto = ex.dto ? new TextDecoder().decode(ex.dto).replace(/\0+$/, '') : '';
            const base = { software: ex.software || '', shotAt: dto };
            if (!d.found) return Object.assign(base, { status: 'none', note: 'J-COMSIA方式の信憑性確認・改ざん検知値がありません (普通のカメラの写真か、別の方式の製品の写真)' });
            if (d.seg) base.seg = d.seg;   // 【追加 0.225】値が入っていた区画 (例 APP5)
            if (!d.img && !d.date) return Object.assign(base, { status: 'none', note: '小黒板情報はあるが、J-COMSIA方式の信憑性確認・改ざん検知値がありません' });
            let imgOk = null, dateOk = null;
            if (d.img) {
              if (j.sos < 0) imgOk = false;
              else imgOk = (await PhotoAuth.sha256(u8.subarray(j.sos))) === d.img;
            }
            if (d.date) {
              if (!ex.dto) dateOk = false;
              else {
                const parts = ex.sub ? [ex.dto, ex.sub] : [ex.dto];
                const buf = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
                let o = 0;
                for (const p of parts) { buf.set(p, o); o += p.length; }
                dateOk = (await PhotoAuth.sha256(buf)) === d.date;
              }
            }
            const imgBad = imgOk === false, dateBad = dateOk === false;
            // 【変更 0.200】OK は画像と撮影日時の両方が一致したときだけ (コードレビュー_0199 の 4)。
            // 0.199 までは片方の値しか無くても「不一致が無い」ので OK にしていた。J-COMSIA 方式の写真は
            // 2 つの値を持つので、片方しか無いのは区画の破損か書き換えを疑う状態。「一部未照合」と出す。
            const status = imgBad && dateBad ? 'ng' : imgBad ? 'ng-img' : dateBad ? 'ng-date' :
              (imgOk === true && dateOk === true) ? 'ok' : 'partial';
            const out = Object.assign(base, { status, imgOk, dateOk });
            if (status === 'partial') out.note = !d.date ? '撮影日時の信憑性確認・改ざん検知値がありません (画像だけ照合しました)'
              : '画像の信憑性確認・改ざん検知値がありません (撮影日時だけ照合しました)';
            return out;
          },
          b64(s) {
            const bin = atob(s.replace(/\s+/g, ''));
            const u8 = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
            return u8;
          },
          // SVG の中で id の付いた <g> の最初の埋め込み JPEG を取り出す
          // 【変更 0.200】SVG を XML として読み、その <g> の中の <image> だけを見る (コードレビュー_0199 の 2)。
          // 0.199 までは <g> の位置から文書の残り全体を文字列で探していたため、写真レイヤの JPEG が
          // 外部参照のとき、レイヤの外にある別の埋め込み JPEG を写真として照合することがあった。
          svgJpeg(doc, id) {
            const SVG = 'http://www.w3.org/2000/svg', XL = 'http://www.w3.org/1999/xlink';
            let g = null;
            for (const el of doc.getElementsByTagNameNS(SVG, 'g')) { if (el.getAttribute('id') === id) { g = el; break; } }
            if (!g) return null;
            for (const im of g.getElementsByTagNameNS(SVG, 'image')) {
              const h = (im.getAttribute('href') || im.getAttributeNS(XL, 'href') || '').trim();
              const m = /^data:image\/jpe?g;base64,([A-Za-z0-9+/=\s]+)$/i.exec(h);
              if (m) { try { return { u8: PhotoAuth.b64(m[1]) }; } catch (e) { return { broken: true }; } }   // 0.203: 読めないことを伝える
            }
            return { external: true };
          },
          async checkSvg(text) {
            const xmp = (tag) => { const m = new RegExp('<dcpm:' + tag + '>([^<]*)</dcpm:' + tag + '>').exec(text); return m ? m[1].trim() : ''; };
            const vendor = xmp('vender'), software = xmp('software'), svgHash = xmp('hashCode');
            let doc = null;
            try {
              doc = new DOMParser().parseFromString(text, 'image/svg+xml');
              if (!doc.documentElement || doc.getElementsByTagName('parsererror').length) doc = null;
            } catch (e) { doc = null; }
            if (!doc) return { status: 'error', svg: true, note: 'SVG (XML) として読めません', software: [vendor, software].filter(Boolean).join(' ') };
            const photo = PhotoAuth.svgJpeg(doc, 'dcp_org_img');
            if (!photo) return { status: 'none', svg: true, note: 'レイヤー化写真 (写真レイヤ dcp_org_img) ではありません', software: [vendor, software].filter(Boolean).join(' ') };
            if (photo.broken) return { status: 'error', svg: true, note: '写真レイヤの JPEG (base64) を読めません', software: [vendor, software].filter(Boolean).join(' ') };
            if (photo.external) return { status: 'none', svg: true, note: '写真レイヤに JPEG が埋め込まれていません', software: [vendor, software].filter(Boolean).join(' ') };
            const r = await PhotoAuth.checkJpeg(photo.u8);
            r.svg = true;
            r.vendor = vendor;
            r.svgSoftware = software;
            r.svgHash = svgHash;
            const board = PhotoAuth.svgJpeg(doc, 'dcp_chalkboard_img');
            // 【変更 0.203】黒板レイヤがあるのに照合できないときも全体に反映する (コードレビュー_0200 の 3)。
            // 0.202 までは黒板の画像が不一致のときだけ反映し、黒板に信憑性確認・改ざん検知値が無い・読めない・
            // 外部参照のときも、写真レイヤが OK なら全体を OK にしていた。黒板レイヤが無い SVG (写真に
            // 焼き込んだもの) は今までどおり写真レイヤの判定だけで決める。
            if (board) {
              if (board.u8) r.board = await PhotoAuth.checkJpeg(board.u8);
              else r.board = { status: 'error', note: board.external ? '黒板レイヤに JPEG が埋め込まれていません' : '黒板レイヤの JPEG (base64) を読めません' };
            }
            if (r.board) {
              const b = r.board;
              const imgBad = r.imgOk === false || b.imgOk === false;
              const dateBad = r.dateOk === false || b.dateOk === false;
              if (imgBad || dateBad) r.status = imgBad && dateBad ? 'ng' : imgBad ? 'ng-img' : 'ng-date';
              else if (b.status !== 'ok' && r.status === 'ok') {
                r.status = 'partial';
                r.note = '黒板レイヤの画像を照合できませんでした (' + (b.note || PhotoAuth.LABEL[b.status] || b.status) + ')';
              }
            }
            return r;
          },
          // 【変更 0.219】一覧とツリーの裏の処理が同じ写真を同時に調べるときは、先の結果を待つ
          async check(file) {
            if (!file) return null;
            if (PhotoAuth.cache.has(file)) return PhotoAuth.cache.get(file);
            if (PhotoAuth.pending.has(file)) return PhotoAuth.pending.get(file);
            const p = PhotoAuth._check(file);
            PhotoAuth.pending.set(file, p);
            try { return await p; } finally { PhotoAuth.pending.delete(file); }
          },
          async _check(file) {
            let r;
            try {
              if (file.size > PhotoAuth.MAX_BYTES) r = { status: 'error', note: '大きすぎるため調べていません' };
              else {
                // 【変更 0.250】SVGZ は展開してから調べる (読めなければ理由が「読めません」の注記になる)
                // 【変更 0.279】拡張子が .svg の gzip も展開する (閲覧では出るのに「読めません」になっていた。コードレビュー_0277 の R3)
                const z = Svgz.isName(file.name) || (/\.svg$/i.test(file.name || '') && await Svgz.sniffGzip(file));
                const u8 = new Uint8Array(await (z ? await Svgz.toSvg(file, false) : file).arrayBuffer());   // 【変更 0.251】覚えない (R2)
                const isSvg = z || /\.svg$/i.test(file.name || '') || (u8[0] !== 0xFF && /<svg[\s>]/i.test(new TextDecoder().decode(u8.subarray(0, 4096))));
                r = isSvg ? await PhotoAuth.checkSvg(new TextDecoder().decode(u8)) : await PhotoAuth.checkJpeg(u8);
              }
            } catch (e) {
              r = { status: 'error', note: e && e.message ? e.message : String(e) };
            }
            PhotoAuth.cache.set(file, r);
            try { TreeAuth.onResult(file, r); } catch (e) {}   // 【追加 0.219】ツリーの印
            return r;
          },
          // 【追加 0.219】属性パネルの先頭とツリーのプレビューに出す 1 行
          icon(r) { return r.status === 'ok' ? '✅ ' : /^ng/.test(r.status) ? '❌ ' : r.status === 'partial' ? '⚠️ ' : ''; },
          summaryRow(r, more) {
            if (!r) return '';
            return FileInfo.row('信憑性確認・改ざん検知', PhotoAuth.icon(r) + (PhotoAuth.LABEL[r.status] || r.status) + (more ? ' (詳しくは下の「信憑性確認・改ざん検知」の段)' : ''));
          },
          mark(ok) { return ok === true ? '✅ 一致' : ok === false ? '❌ 不一致 (改竄の疑い)' : '—'; },
          async html(fileData) {
            if (!fileData || !fileData.file || !PhotoAuth.isTarget(fileData.name)) return '';
            const r = await PhotoAuth.check(fileData.file);
            if (!r) return '';
            const icon = PhotoAuth.icon(r);
            let h = '<div class="attr-row attr-header">信憑性確認・改ざん検知 (写真の中の値で照合)</div>';
            h += FileInfo.row('信憑性確認・改ざん検知', icon + PhotoAuth.LABEL[r.status] + (r.note ? ' : ' + r.note : ''));
            if (r.imgOk !== undefined) h += FileInfo.row(r.svg ? '画像 (写真レイヤ)' : '画像', PhotoAuth.mark(r.imgOk));
            if (r.dateOk !== undefined) h += FileInfo.row('撮影日時', PhotoAuth.mark(r.dateOk) + (r.shotAt ? ' ' + r.shotAt : ''));
            if (r.board) h += FileInfo.row('画像 (黒板レイヤ)', PhotoAuth.mark(r.board.imgOk) +
              (r.board.status !== 'ok' && r.board.imgOk !== false && r.board.note ? ' (' + r.board.note + ')' : ''));
            if (r.vendor || r.svgSoftware) h += FileInfo.row('作成ソフト (SVG)', [r.vendor, r.svgSoftware].filter(Boolean).join(' '));
            if (r.software && !r.svg) h += FileInfo.row('撮影ソフト', r.software);
            if (r.seg) h += FileInfo.row('信憑性確認・改ざん検知値の区画', r.seg + (r.svg ? ' (写真レイヤの JPEG)' : ''));   // 【追加 0.225】
            if (r.svgHash) h += FileInfo.row('SVG 全体の改竄検知値', '照合していません (計算方法が非公開のため、注釈の書き換えは見分けられません)');
            if (r.status !== 'none' && r.status !== 'error') {
              h += FileInfo.row('この照合について', 'J-COMSIA の公式ツールではありません。写真を外へ送らず手元で計算しています。認定ソフトかどうか (ベンダーチェック) は調べていません。');
            }
            return h;
          }
        };

        // 【追加 0.197】信憑性確認・改ざん検知の一覧 (読み込んだ成果品の JPEG・SVG をまとめて調べる)
        const AuthList = {
          el: null, rows: [], running: 0, ngOnly: false,
          isOpen() { return !!AuthList.el && AuthList.el.style.display === 'flex'; },
          toggle() { AuthList.isOpen() ? AuthList.hide() : AuthList.show(); },
          hide() { if (AuthList.el) AuthList.el.style.display = 'none'; AuthList.running++; },
          show() {
            AuthList.el = document.getElementById('overlay-auth');
            AuthList.el.style.display = 'flex';
            const ps = document.getElementById('auth-paper');   // 【追加 0.219】
            if (ps && PrintUI.prefs.authPaper) ps.value = PrintUI.prefs.authPaper;
            const pc = document.getElementById('auth-cols');   // 【追加 0.241】
            if (pc) pc.value = PrintUI.prefs.authCols === 'detail' ? 'detail' : 'std';
            AuthList.run();
          },
          // 【追加 0.241】写真 (PHOTO の下)、参考図 (PHOTO/DRA)
          PHOTO_RE: /(^|\/)PHOTO\//i,
          REF_RE: /(^|\/)PHOTO\/DRA\//i,
          // 【追加 0.241】ツリーの「分類」表示 (TreeMode.trees.group) を上からたどり、写真ごとに、その上の分類の
          // 名前 (写真-大分類・写真区分・工種・種別・細別のうち、ツリーに出ているもの) と分類の順番を返す。
          // 同じ分類の中はファイル名の順にする (ツリーは写真タイトルで並ぶが、紙では撮影・整理の順が読みやすい)
          classOrder() {
            const out = new Map();   // File → { seq: 分類の順番, path }
            if (!TreeMode.hasGroups || !TreeMode.trees || !TreeMode.trees.group) return out;
            const gseq = new Map();
            const walk = (nodes, path) => {
              for (const n of nodes) {
                const i = AppState.fileIdMap.get(n.id);
                const rec = i === undefined ? null : AppState.files[i];
                if (n.children && n.children.length) {
                  const isGroup = String(n.id).includes(GROUP_ID_SEP);
                  // 【変更 0.243】親と同じ名前の分類 (種別と細別が同じなど) は見出しを重ねない
                  const nm = isGroup ? ((rec && rec.name) || String(n.text || '')) : '';
                  walk(n.children, isGroup && nm !== path[path.length - 1] ? path.concat(nm) : path);
                } else if (rec && rec.file && rec.type !== 'folder' && !out.has(rec.file)) {
                  const key = path.join('\u0001');
                  if (!gseq.has(key)) gseq.set(key, gseq.size);
                  out.set(rec.file, { seq: gseq.get(key), path });
                }
              }
            };
            walk(TreeMode.trees.group, []);
            return out;
          },
          // 【変更 0.241】並びを写真の分類 (ツリーの「分類」表示と同じ順) にした。分類の無い成果品は
          // これまでどおり場所の名前順。参考図 (PHOTO/DRA) と PHOTO の外の画像は後ろに見出しを立ててまとめる。
          // sec: 0 = 分類のある写真、1 = 分類の無い写真、2 = 参考図、3 = PHOTO の外
          targets() {
            const seen = new Set();
            const out = [];
            const cls = AuthList.classOrder();
            AppState.files.forEach((fd, idx) => {
              if (!fd || fd.type === 'folder' || !fd.file || seen.has(fd.file) || !PhotoAuth.isTarget(fd.name)) return;
              seen.add(fd.file);
              const path = String(fd.file.customPath || fd.name);
              const c = cls.get(fd.file);
              const sec = AuthList.REF_RE.test(path) ? 2 : !AuthList.PHOTO_RE.test(path) ? 3 : c ? 0 : 1;
              const heads = sec === 2 ? ['参考図 (PHOTO/DRA)'] : sec === 3 ? ['PHOTO フォルダの外の画像'] : sec === 0 ? c.path : [];
              const title = fd.title && fd.title !== fd.name ? String(fd.title) : '';
              out.push({ idx, fd, path, sec, seq: c ? c.seq : 0, heads, title });
            });
            // 【変更 0.243】分類の並び: 写真区分 (基準に順のあるもの) はツリーと同じ基準の順、それより下の工種・種別・
            // 細別などは、その分類の最初の写真 (ファイル名の順) の順。PHOTO.XML の並びと同じになる (PhotoManager と同じ読み方)
            const cmpPath = (x, y) => String(x).localeCompare(String(y), 'ja', { numeric: true });
            const norm = v => String(v).replace(/および/g, '及び');
            const FIXED = new Set(((GROUP_SPECS.photo.order || {})['写真区分'] || []).map(norm));
            const SEP = '\u0001';
            const firstPath = new Map(), firstSeq = new Map();
            out.forEach(t => {
              if (t.sec !== 0) return;
              for (let k = 1; k <= t.heads.length; k++) {
                const key = t.heads.slice(0, k).join(SEP);
                const fp = firstPath.get(key);
                if (fp === undefined || cmpPath(t.path, fp) < 0) firstPath.set(key, t.path);
                const fs = firstSeq.get(key);
                if (fs === undefined || t.seq < fs) firstSeq.set(key, t.seq);
              }
            });
            const cmpClass = (a, b) => {
              const n = Math.min(a.heads.length, b.heads.length);
              for (let k = 0; k < n; k++) {
                if (a.heads[k] === b.heads[k]) continue;
                const ka = a.heads.slice(0, k + 1).join(SEP), kb = b.heads.slice(0, k + 1).join(SEP);
                if (FIXED.has(norm(a.heads[k])) && FIXED.has(norm(b.heads[k]))) return firstSeq.get(ka) - firstSeq.get(kb);
                return cmpPath(firstPath.get(ka), firstPath.get(kb)) || firstSeq.get(ka) - firstSeq.get(kb);
              }
              // 片方がもう片方の分類の中の分類にある: 直下の写真と、中の分類 (その最初の写真) を比べる
              if (a.heads.length < b.heads.length) return cmpPath(a.path, firstPath.get(b.heads.slice(0, n + 1).join(SEP))) || -1;
              if (b.heads.length < a.heads.length) return cmpPath(firstPath.get(a.heads.slice(0, n + 1).join(SEP)), b.path) || 1;
              return cmpPath(a.path, b.path);
            };
            out.sort((a, b) => a.sec - b.sec || (a.sec === 0 ? cmpClass(a, b) : cmpPath(a.path, b.path)));
            return out;
          },
          async run() {
            const my = ++AuthList.running;
            const list = AuthList.targets();
            AuthList.rows = list.map(t => ({ idx: t.idx, path: t.path, r: PhotoAuth.cache.get(t.fd.file) || null, file: t.fd.file,
              sec: t.sec, heads: t.heads, title: t.title }));   // 【変更 0.241】分類の見出し・写真タイトル
            AuthList.render();
            for (let i = 0; i < AuthList.rows.length; i++) {
              if (my !== AuthList.running) return;
              const row = AuthList.rows[i];
              if (!row.r) {
                row.r = await PhotoAuth.check(row.file);
                if (i % 10 === 9 || i === AuthList.rows.length - 1) AuthList.render();
              }
            }
            if (my === AuthList.running) AuthList.render();
          },
          render() {
            const rows = AuthList.rows;
            const cnt = { ok: 0, ng: 0, part: 0, none: 0, wait: 0 };
            rows.forEach(x => { if (!x.r) cnt.wait++; else if (x.r.status === 'ok') cnt.ok++; else if (/^ng/.test(x.r.status)) cnt.ng++;
              else if (x.r.status === 'partial') cnt.part++; else cnt.none++; });
            const sum = document.getElementById('auth-summary');
            sum.textContent = rows.length === 0 ? 'JPEG・SVG の写真がありません。'
              : `全 ${rows.length} 件 ・ OK ${cnt.ok} ・ NG ${cnt.ng}` + (cnt.part ? ` ・ 一部未照合 ${cnt.part}` : '') + ` ・ 対象外 ${cnt.none}` + (cnt.wait ? ` ・ 調べています… 残り ${cnt.wait}` : '');
            // 【追加 0.199】PHOTO/DRA の参考図は写真ではないので、内訳を添える
            const dra = rows.filter(x => /(^|\/)PHOTO\/DRA\//i.test(x.path)).length;
            if (dra) sum.textContent += ` (うち参考図 PHOTO/DRA ${dra} 件、写真 ${rows.length - dra} 件)`;
            // 【追加 0.219】調べ終わるまでは印刷できない (「…」の行が紙に出ないように)
            const pb = document.getElementById('auth-print');
            if (pb) {
              pb.disabled = rows.length === 0 || cnt.wait > 0;
              pb.title = rows.length === 0 ? '印刷する写真がありません' : cnt.wait > 0 ? '調べ終わると印刷できます' : 'この一覧を印刷します (Ctrl+P)';
            }
            const body = document.getElementById('auth-tbody');
            body.textContent = '';
            const frag = document.createDocumentFragment();
            AuthList.withHeads(AuthList.visible()).forEach((it) => {
              // 【追加 0.241】分類の見出し行 (押しても何もしない)
              if (it.head !== undefined) {
                const tr = document.createElement('tr');
                tr.className = 'auth-head';
                const td = document.createElement('td');
                td.colSpan = 7;
                td.style.paddingLeft = (6 + it.depth * 14) + 'px';
                td.textContent = it.head;
                tr.appendChild(td);
                frag.appendChild(tr);
                return;
              }
              const { x, i } = it;
              const tr = document.createElement('tr');
              tr.className = AuthList.rowClass(x);
              AuthList.cells(x, i).forEach(c => { const td = document.createElement('td'); td.textContent = c; tr.appendChild(td); });
              tr.title = 'クリックでこの写真を開きます';
              tr.addEventListener('click', () => { AuthList.hide(); showPreview(x.idx); });
              frag.appendChild(tr);
            });
            body.appendChild(frag);
          },
          // 【追加 0.219】画面と印刷で共通の、表示する行・行の色・行の中身
          visible() {
            const out = [];
            AuthList.rows.forEach((x, i) => {
              const st = x.r ? x.r.status : '';
              if (AuthList.ngOnly && !/^ng/.test(st) && st !== 'partial') return;   // 一部未照合も確かめるべき写真として出す (0.200)
              out.push({ x, i });
            });
            return out;
          },
          // 【追加 0.241】行の並びに、分類の変わり目の見出し { head, depth } を挟む (画面と印刷で共通)
          withHeads(list) {
            const out = [];
            let prev = [];
            list.forEach(it => {
              const h = it.x.heads || [];
              let d = 0;
              while (d < h.length && d < prev.length && h[d] === prev[d]) d++;
              for (let k = d; k < h.length; k++) out.push({ head: h[k], depth: k });
              prev = h;
              out.push(it);
            });
            return out;
          },
          rowClass(x) {
            const st = x.r ? x.r.status : '';
            return st === 'ok' ? 'auth-ok' : /^ng/.test(st) ? 'auth-ng' : st === 'partial' ? 'auth-part' : 'auth-none';
          },
          cells(x, i) {
            const st = x.r ? x.r.status : '';
            const ynd = v => v === true ? '一致' : v === false ? '不一致' : '';
            return [String(i + 1), x.path.replace(/\//g, '/\u200B'), x.r ? PhotoAuth.LABEL[st] : '…',
              x.r ? ynd(x.r.imgOk) : '', x.r ? ynd(x.r.dateOk) : '', x.r ? (x.r.shotAt || '') : '',
              x.r ? (st === 'partial' ? [[x.r.vendor, x.r.svgSoftware].filter(Boolean).join(' ') || x.r.software, x.r.note].filter(Boolean).join(' ・ ')
                : ([x.r.vendor, x.r.svgSoftware].filter(Boolean).join(' ') || x.r.software || x.r.note || '')) : ''];
          },
          csv() {
            // 【変更 0.279】= + - @ (とタブ・CR) で始まる値は、Excel が式として動かさないよう頭に ' を付ける
            // (写真タイトル・作成ソフト・パスは成果品を作った側が書ける。コードレビュー_0277 の R2)
            const q = s => {
              let t = String(s == null ? '' : s);
              if (/^[=+\-@\t\r]/.test(t)) t = "'" + t;
              return '"' + t.replace(/"/g, '""') + '"';
            };
            const ynd = v => v === true ? '一致' : v === false ? '不一致' : '';
            const lines = [['No.', 'ファイル', '分類', '写真タイトル', '信憑性確認・改ざん検知', '画像', '撮影日時の値', '撮影日時', '作成ソフト', '備考'].map(q).join(',')];
            AuthList.rows.forEach((x, i) => {
              const r = x.r || {};
              lines.push([i + 1, x.path, (x.heads || []).join(' / '), x.title || '', r.status ? PhotoAuth.LABEL[r.status] : '未', ynd(r.imgOk), ynd(r.dateOk), r.shotAt || '',
                [r.vendor, r.svgSoftware].filter(Boolean).join(' ') || r.software || '', r.note || ''].map(q).join(','));
            });
            const blob = new Blob(['\uFEFF' + lines.join('\r\n') + '\r\n'], { type: 'text/csv' });
            const a = document.createElement('a');
            a.href = URL.createObjectURL(blob);
            a.download = '信憑性確認・改ざん検知結果.csv';
            document.body.appendChild(a);
            a.click();
            setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
          },
          init() {
            const b = document.getElementById('tb-auth');
            if (b) b.addEventListener('click', () => AuthList.toggle());
            document.getElementById('auth-close').addEventListener('click', () => AuthList.hide());
            document.getElementById('auth-ngonly').addEventListener('change', (e) => { AuthList.ngOnly = e.target.checked; AuthList.render(); });
            document.getElementById('auth-csv').addEventListener('click', () => AuthList.csv());
            // 【追加 0.219】印刷 (用紙は印刷の設定と一緒に覚える)
            document.getElementById('auth-print').addEventListener('click', () => PrintUI.run());
            const ps = document.getElementById('auth-paper');
            ps.addEventListener('change', () => { PrintUI.prefs.authPaper = ps.value; PrintUI.save(); });
            // 【追加 0.241】明細の列。標準は縦、詳しくは横に用紙を合わせる (選び直せる)
            const pc = document.getElementById('auth-cols');
            pc.addEventListener('change', () => {
              PrintUI.prefs.authCols = pc.value === 'detail' ? 'detail' : 'std';
              const pap = String(ps.value || 'A4-port').split('-')[0];
              const want = pap + (PrintUI.prefs.authCols === 'detail' ? '-land' : '-port');
              if (Array.from(ps.options).some(o => o.value === want)) { ps.value = want; PrintUI.prefs.authPaper = want; }
              PrintUI.save();
            });
            document.getElementById('overlay-auth').addEventListener('click', (e) => { if (e.target.id === 'overlay-auth') AuthList.hide(); });
          }
        };
        AuthList.init();

        // =================================================================================================
        // 【追加 0.219】ツリーの信憑性確認・改ざん検知の印 (TreeAuth)
        //
        // 写真の行の末尾に、OK は青地の「OK」、NG は赤地の「NG」、一部未照合は黄地の「一部」を付ける。
        // 対象外 (J-COMSIA 方式の値が無い) と読めない写真には付けない。行の文字の色は変えない
        // (選んだ行の地や黒の背景で青・赤の文字が読みにくくなるのと、色の見分けにくい人のため)。
        // フォルダ・分類の行には、その下の NG の数を「NG 3」と出す (畳んだ枝の中の NG も見つかる)。
        //
        // 印は調べ終わった写真 (PhotoAuth.cache) にだけ付ける。成果品を開いたとき (最初のファイルの
        // スキャン) には調べない (作者の指示。写真をすべて読むと CD やネットワークのフォルダで重い)。
        // 開いた写真と、信憑性確認・改ざん検知の一覧で調べた写真に印が付く (lazy、既定)。
        // ⚙ の設定で auto を選んだときだけ、ツリーを組み終えた後に裏で 1 枚ずつ調べる。
        //
        // ツリーは見えている行だけを DOM にしている (TreeView.renderWindow)。結果が出たら、その行と
        // 祖先の行が画面にあれば印だけ差し替える (行を作り直すとダブルクリックが効かなくなるため。v0.94)。
        // =================================================================================================
        const TreeAuth = {
          KEY: 'edeliv-viewer-tree-auth',
          mode: 'lazy',   // 既定は調べない (作者の指示)
          gen: 0,
          idsOf: new Map(),   // File → その写真のノード id (同じ File を持つ行が複数あることもある)
          init() {
            try { const v = localStorage.getItem(TreeAuth.KEY); if (v === 'auto' || v === 'lazy') TreeAuth.mode = v; } catch (e) {}
            const pop = document.getElementById('settings-pop');
            if (!pop) return;
            const r = document.createElement('div');
            r.className = 'set-row';
            r.innerHTML = '<span class="set-label">ツリーの検証の印</span><div class="set-value">' +
              '<label><input type="radio" name="tree-auth" value="lazy"> 開いた写真と、信憑性確認・改ざん検知の一覧で調べた写真に付ける</label>' +
              '<label><input type="radio" name="tree-auth" value="auto"> 成果品を開いたら、裏ですべての写真を調べて付ける</label>' +
              '<span class="set-note">青の OK・赤の NG・黄の「一部」(一部未照合)。対象外の写真には付きません。一覧 (K キー) を一度開けば、すべての写真に付きます。下を選ぶと写真をすべて読むので、CD やネットワークのフォルダでは重くなります</span></div>';
            pop.appendChild(r);
            r.querySelectorAll('input[name="tree-auth"]').forEach(x => {
              x.checked = x.value === TreeAuth.mode;
              x.addEventListener('change', () => {
                if (!x.checked) return;
                TreeAuth.mode = x.value;
                try { localStorage.setItem(TreeAuth.KEY, TreeAuth.mode); } catch (e) {}
                if (TreeAuth.mode === 'auto') TreeAuth.scan(++TreeAuth.gen, AppState.datasetGeneration);
                else TreeAuth.gen++;
              });
            });
          },
          // 成果品のツリーを組み終えたときに呼ぶ
          start() {
            const g = ++TreeAuth.gen;
            TreeAuth.idsOf = new Map();
            AppState.files.forEach(fd => {
              if (!fd || fd.type === 'folder' || !fd.file || !PhotoAuth.isTarget(fd.name)) return;
              const l = TreeAuth.idsOf.get(fd.file);
              if (l) l.push(fd.id); else TreeAuth.idsOf.set(fd.file, [fd.id]);
            });
            if (TreeAuth.mode === 'auto') TreeAuth.scan(g, AppState.datasetGeneration);
          },
          alive(g, ds) { return g === TreeAuth.gen && ds === AppState.datasetGeneration && TreeAuth.mode === 'auto'; },
          idle() {
            return new Promise(res => {
              if (window.requestIdleCallback) requestIdleCallback(() => res(), { timeout: 300 });
              else setTimeout(res, 0);
            });
          },
          // 裏で 1 枚ずつ調べる。ツリーの上から (TreeView.nodes の並び) 調べるので、見えている写真から印が付く
          async scan(g, ds) {
            await TreeAuth.idle();
            const order = [];
            const seen = new Set();
            const take = (id) => {
              const i = AppState.fileIdMap.get(id);
              const fd = i === undefined ? null : AppState.files[i];
              if (!fd || fd.type === 'folder' || !fd.file || seen.has(fd.file) || !PhotoAuth.isTarget(fd.name)) return;
              seen.add(fd.file);
              order.push(fd.file);
            };
            (TreeView.nodes || []).forEach(n => take(n.id));
            AppState.files.forEach(fd => { if (fd) take(fd.id); });
            for (const file of order) {
              if (!TreeAuth.alive(g, ds)) return;
              if (PhotoAuth.cache.has(file)) continue;
              await TreeAuth.idle();
              if (!TreeAuth.alive(g, ds)) return;
              await PhotoAuth.check(file);
            }
          },
          // TreeView.build の後に呼ぶ。フォルダの NG の数を数え直す
          recount() {
            const nodes = TreeView.nodes;
            for (const n of nodes) n.authNg = 0;
            nodes.forEach((n, idx) => {
              if (n.hasKids) return;
              const i = AppState.fileIdMap ? AppState.fileIdMap.get(n.id) : undefined;
              const fd = i === undefined ? null : AppState.files[i];
              const r = fd && fd.file ? PhotoAuth.cache.get(fd.file) : null;
              if (r && /^ng/.test(r.status)) for (let p = n.parent; p >= 0; p = nodes[p].parent) nodes[p].authNg++;
            });
          },
          badgeHtml(n) {
            if (n.hasKids || n.isFolder || n.isGroup) {
              return n.authNg ? '<span class="tree-auth ng" title="この下に信憑性確認・改ざん検知が NG の写真が ' + n.authNg + ' 枚あります">NG ' + n.authNg + '</span>' : '';
            }
            const i = AppState.fileIdMap ? AppState.fileIdMap.get(n.id) : undefined;
            const fd = i === undefined ? null : AppState.files[i];
            const r = fd && fd.file ? PhotoAuth.cache.get(fd.file) : null;
            if (!r) return '';
            if (r.status === 'ok') return '<span class="tree-auth ok" title="信憑性確認・改ざん検知: OK">OK</span>';
            if (/^ng/.test(r.status)) return '<span class="tree-auth ng" title="信憑性確認・改ざん検知: ' + escapeHtml(PhotoAuth.LABEL[r.status]) + '">NG</span>';
            if (r.status === 'partial') return '<span class="tree-auth part" title="信憑性確認・改ざん検知: 一部未照合">一部</span>';
            return '';
          },
          onResult(file, r) {
            const ids = TreeAuth.idsOf.get(file);
            if (!ids || !TreeView.rootEl) return;
            const touched = new Set();
            for (const id of ids) {
              const idx = TreeView.idIndex.get(id);
              if (idx === undefined) continue;
              touched.add(id);
              if (/^ng/.test(r.status)) {
                for (let p = TreeView.nodes[idx].parent; p >= 0; p = TreeView.nodes[p].parent) {
                  TreeView.nodes[p].authNg = (TreeView.nodes[p].authNg || 0) + 1;
                  touched.add(TreeView.nodes[p].id);
                }
              }
            }
            if (!touched.size || !TreeView.canvasEl) return;
            for (const row of TreeView.canvasEl.children) {
              if (!touched.has(row.dataset.id)) continue;
              const n = TreeView.nodeAt(row.dataset.id);
              if (!n) continue;
              const old = row.querySelector('.tree-auth');
              if (old) old.remove();
              const h = TreeAuth.badgeHtml(n);
              if (h) row.insertAdjacentHTML('beforeend', h);
            }
          },
          // ツリーのプレビュー (ツールチップ) に足す 1 行。調べ終わっていなければ空
          tipHtml(fd) {
            if (!fd || !fd.file || !PhotoAuth.isTarget(fd.name)) return '';
            return PhotoAuth.summaryRow(PhotoAuth.cache.get(fd.file), false);
          }
        };

        const FileInfo = {
          fmt(bytes) {
            if (bytes < 1024) return bytes + ' B';
            if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
            return (bytes / 1024 / 1024).toFixed(2) + ' MB';
          },
          // 【追加 0.257】一太郎の「シート」と数の行 (0.253・0.249 の行を切り出した)。シートを切り替えたときは
          // replaceJtdRows で、属性の中のこの行だけを差し替える (Claude のコードレビュー_0256 の C2。0.256 は開いたときのまま)
          JTD_TAGS: ['シート', '文字数', 'ルビ', '表', '改ページ', '文字のある枠', '画像', '文字枠・図形'],
          jtdRows(c) {
            let html = '';
            if (c.jtdSheets && c.jtdSheets.length > 1) {   // 【追加 0.253】シート
              const k = c.jtdCurrent || 0;
              html += FileInfo.row('シート', c.jtdSheets.length + ' 枚中 ' + (k + 1) + ' 枚目「' + c.jtdSheets[k] + '」' +
                (k === c.jtdActive ? ' (一太郎で開いたときのシート)' : ' (一太郎で開いたときは ' + (c.jtdActive + 1) + ' 枚目「' + c.jtdSheets[c.jtdActive] + '」)'));
            }
            if (c.stats) {   // 【追加 0.249】jtdviewer.html の「文書の情報」に合わせる
              const st = c.stats, nf = (v) => Number(v || 0).toLocaleString('ja-JP');
              html += FileInfo.row('文字数', nf(st.chars) + ' 字 (空白を除く本文)');
              html += FileInfo.row('ルビ', nf(st.ruby) + ' 箇所');
              html += FileInfo.row('表', nf(st.tables) + ' 個');
              html += FileInfo.row('改ページ', nf(st.pageBreaks) + ' 箇所');
              html += FileInfo.row('文字のある枠', nf(st.boxes) + ' 個');
              html += FileInfo.row('画像', nf(st.images) + ' 枚' + (st.placed ? ' (うち本文の位置 ' + nf(st.placed) + ' 枚)' : '') +   // 【追加 0.252】(0.254 本文の位置)
                (st.unsupported ? '、表示できない埋め込み ' + nf(st.unsupported) + ' 個' : ''));
              if (st.vectors) html += FileInfo.row('文字枠・図形', nf(st.vectors) + ' 個 (本文の後ろに一覧。位置は再現しない)');   // 【追加 0.255】
            }
            return html;
          },
          replaceJtdRows(c) {
            const attrEl = document.getElementById('overlay-attr');
            if (!attrEl || !c || c.format !== 'jtd') return;
            const tagOf = (r) => { const t = r.querySelector('.attr-tag'); return t ? t.textContent : ''; };
            const rows = Array.from(attrEl.children).filter(r => r.classList.contains('attr-row'));
            const k = rows.findIndex(r => tagOf(r) === '表示の範囲');   // 一太郎の行はこの行の直後に並ぶ
            if (k < 0) return;
            const old = [];
            for (let j = k + 1; j < rows.length && FileInfo.JTD_TAGS.includes(tagOf(rows[j])); j++) old.push(rows[j]);
            rows[k].insertAdjacentHTML('afterend', safeSanitize(FileInfo.jtdRows(c)));
            old.forEach(r => r.remove());
          },
          row(tag, val) {
            if (val === undefined || val === null || val === '') return '';
            return `<div class="attr-row"><span class="attr-tag">${escapeHtml(String(tag))}</span> ${escapeHtml(String(val))}</div>`;
          },
          async head(file, n) {
            return new Uint8Array(await file.slice(0, n).arrayBuffer());
          },
          ascii(u8, from, len) {
            let s = '';
            for (let i = from; i < Math.min(u8.length, from + len); i++) s += String.fromCharCode(u8[i]);
            return s;
          },
          // 【追加】バイナリDXFのヘッダから $ACADVER の値(AC1032 等)を取り出す。
          //
          // バイナリDXFは "AutoCAD Binary DXF\r\n\x1A\x00" という22バイトの
          // 固定シグネチャで始まり、その直後からグループコードが並ぶ。
          // 実ファイル(電子成果品CADsample の arc_2000〜2013・line_2000〜2013 等)
          // を実測したところ、グループコードは大小に関わらず常に2バイトの
          // リトルエンディアン整数、値が文字列型のときは NUL 終端の ASCII
          // という単純な形で読めた。ヘッダー冒頭は必ず
          //   0/SECTION, 2/HEADER, 9/$ACADVER, 1/<バージョン>, …
          // の順(すべて文字列型のグループコード)なので、この並びだけを
          // 目当てに軽く辿れば十分で、汎用のバイナリDXFパーサは要らない。
          // 想定と違う並びに出会ったら例外にせず null を返す(表示が1行
          // 増えないだけで、他の属性表示には影響しない)。
          binaryDxfAcadVer(u8) {
            let pos = 22; // シグネチャ22バイトの直後から
            let sawAcadVerTag = false;
            for (let i = 0; i < 20 && pos + 2 <= u8.length; i++) {
              const code = u8[pos] | (u8[pos + 1] << 8);
              pos += 2;
              let s = '';
              while (pos < u8.length && u8[pos] !== 0) { s += String.fromCharCode(u8[pos]); pos++; }
              pos++; // NUL 終端を読み飛ばす
              if (sawAcadVerTag && code === 1) return s || null;
              sawAcadVerTag = (code === 9 && s === '$ACADVER');
            }
            return null;
          },
          // ---- 文字コードの推定 ------------------------------------------------------------------
          detectCharset(u8) {
            if (u8.length >= 3 && u8[0] === 0xEF && u8[1] === 0xBB && u8[2] === 0xBF) return 'UTF-8 (BOM付き)';
            if (u8.length >= 2 && u8[0] === 0xFF && u8[1] === 0xFE) return 'UTF-16LE (BOM付き)';
            if (u8.length >= 2 && u8[0] === 0xFE && u8[1] === 0xFF) return 'UTF-16BE (BOM付き)';
            // XML 宣言の encoding= を優先
            const head = FileInfo.ascii(u8, 0, 200);
            const m = /encoding\s*=\s*['"]([\w\-]+)['"]/i.exec(head);
            if (m) return m[1] + ' (宣言)';
            // UTF-8 として妥当かどうかで判定
            try {
              new TextDecoder('utf-8', { fatal: true }).decode(u8.subarray(0, Math.min(u8.length, 4096) & ~3));
              let hasMulti = false;
              for (let i = 0; i < u8.length; i++) if (u8[i] >= 0x80) { hasMulti = true; break; }
              return hasMulti ? 'UTF-8(推定)' : 'ASCII';
            } catch (e) {
              return 'Shift_JIS(推定)';
            }
          },
          // ---- 形式ごとの情報 --------------------------------------------------------------------
          async describeFormat(fileData) {
            const file = fileData.file;
            const ext = (fileData.name.split('.').pop() || '').toLowerCase();
            const u8 = await FileInfo.head(file, 4096);
            let html = '';
            if (ext === 'dxf') {
              const sentinel = FileInfo.ascii(u8, 0, 18);
              const isBinary = sentinel === 'AutoCAD Binary DXF';
              html += FileInfo.row('形式', 'DXF(Drawing Exchange Format)');
              html += FileInfo.row('DXF種別', isBinary ? 'バイナリDXF' : 'アスキーDXF');
              if (!isBinary) {
                const txt = new TextDecoder('shift_jis').decode(u8);
                const m = /\$ACADVER\s*[\r\n]+\s*1\s*[\r\n]+\s*(AC\d+)/.exec(txt);
                if (m) html += FileInfo.row('$ACADVER', m[1] + ' (' + FileInfo.acadVer(m[1]) + ')');
                html += FileInfo.row('文字コード', FileInfo.detectCharset(u8));
              } else {
                const ver = FileInfo.binaryDxfAcadVer(u8);
                if (ver) html += FileInfo.row('$ACADVER', ver + ' (' + FileInfo.acadVer(ver) + ')');
              }
            } else if (ext === 'dwg') {
              const ver = FileInfo.ascii(u8, 0, 6);
              html += FileInfo.row('形式', 'DWG (AutoCAD 図面)');
              html += FileInfo.row('バージョン', ver + ' (' + FileInfo.acadVer(ver) + ')');
            } else if (ext === 'sfc' || ext === 'p21' || ext === 'sxf' ||
              ext === 'sfz' || ext === 'p2z') {
              // 【追加 0.142】sfz / p2z は ZIP 圧縮された SXF。書庫の情報を先に
              // 出してから、中身を展開して従来と同じ HEADER の読み方をする。
              // 展開に失敗しても書庫の情報だけは出す (何が入っているかは見える)。
              let sxfBytes = u8;
              let innerKind = ext;
              const isZipped = (ext === 'sfz' || ext === 'p2z') &&
                u8.length >= 2 && u8[0] === 0x50 && u8[1] === 0x4B;
              if (ext === 'sfz' || ext === 'p2z') {
                html += FileInfo.row('形式',
                  ext === 'sfz' ? 'SXF (SFZ / SFC を ZIP 圧縮)' : 'SXF (P2Z / P21 を ZIP 圧縮)');
              }
              if (!isZipped && (ext === 'sfz' || ext === 'p2z')) {
                // 中身が ZIP でない (圧縮せずに名前だけ変えたもの)。素の SXF として読む。
                html += FileInfo.row('書庫', 'ZIP ではありません (中身をそのまま SXF として読みます)');
                innerKind = SxfZipReader.sniffKind(u8, fileData.name);
              } else if (isZipped) {
                try {
                  if (typeof SxfZipReader === 'undefined') throw new Error('解析部が読み込まれていません');
                  const buf = await file.arrayBuffer();
                  const entries = SxfZipReader.listEntries(buf);
                  const target = SxfZipReader.pickEntry(entries);
                  if (entries.length > 1) html += FileInfo.row('書庫の中身', entries.length + ' 件');
                  if (target) {
                    html += FileInfo.row('圧縮前のファイル名', target.name);
                    html += FileInfo.row('圧縮前のサイズ', FileInfo.fmt(target.uSize));
                    html += FileInfo.row('圧縮方式', target.method === 0 ? '無圧縮' :
                      (target.method === 8 ? 'Deflate' : 'method=' + target.method));
                    // 【変更 0.212】先頭 4 KB だけ展開する (コードレビュー_0209 の M3)
                    const raw = await SxfZipReader.extract(buf, target, 4096);
                    sxfBytes = raw.subarray(0, Math.min(raw.length, 4096));
                    innerKind = SxfZipReader.sniffKind(raw, target.name);
                  } else {
                    // 書庫は開けたが SXF が入っていない。中身の名前を出して終わる。
                    html += FileInfo.row('書庫', 'SXF (SFC / P21) が見つかりません' +
                      (entries.length ? ': ' + entries.map(e => e.name).slice(0, 5).join(', ') : ''));
                    sxfBytes = null;
                  }
                } catch (e) {
                  html += FileInfo.row('展開', '失敗: ' + (e && e.message ? e.message : e));
                  sxfBytes = null;
                }
              } else {
                html += FileInfo.row('形式', ext === 'p21' ? 'SXF (P21 / STEP物理ファイル)' : 'SXF (SFC / フィーチャコメント形式)');
              }
              if (!sxfBytes) return html;
              const txt = new TextDecoder('shift_jis').decode(sxfBytes);
              if (ext === 'sfz' || ext === 'p2z') {
                html += FileInfo.row('中身の形式',
                  innerKind === 'p21' ? 'P21 (STEP物理ファイル)' : 'SFC (フィーチャコメント形式)');
              }
              // 【削除 0.128】FILE_SCHEMA は表示していたが、SXF の仕様上
              // 常に "ASSOCIATIVE_DRAUGHTING" 固定であり(実データでも全件
              // 一致)、ファイルごとに変わらない値を表示しても意味が無いとの
              // 指摘を受けて削除した。
              // 【追加 0.141】HEADER の文字列は ISO 10303-21 の書き方で
              // 符号化されている。日本語は \X2\<UTF-16 の 16 進>\X0\ になり、
              // そのまま出すと「\X2\FF2130DE…\X0\.p21」と見えてしまう。
              // 解析部が図形の文字に使っているデコーダをそのまま使う。
              const stepStr = (v) => {
                if (v == null) return v;
                try {
                  if (typeof SxfFeatureParser !== 'undefined' &&
                    typeof SxfFeatureParser.decodeStepString === 'function') {
                    return SxfFeatureParser.decodeStepString(v);
                  }
                } catch (e) {}
                return v;   // 解析部が居ないときは従来どおり素のまま
              };
              const desc = /FILE_DESCRIPTION\s*\(\s*\(\s*'([^']*)'/i.exec(txt);
              if (desc) html += FileInfo.row('FILE_DESCRIPTION', stepStr(desc[1]));
              const lvl = /SXF\s*(?:Ver\.?\s*)?([0-9]+\.[0-9]+)/i.exec(txt);
              if (lvl) html += FileInfo.row('SXFレベル', 'Ver. ' + lvl[1]);
              // 【追加】FILE_NAME の 5 番目のパラメータ(PREPROCESSOR_VERSION)。
              // SXF の HEADER は
              //   FILE_NAME(name, time_stamp, (author...), (organization...),
              //             preprocessor_version, originating_system, authorisation)
              // という並びで、3・4 番目がリスト(丸括弧)になっている。
              // 単純に文字列を順に拾うと3番目のリストの中身を作成日時と
              // 誤認するため、リスト2つぶんを読み飛ばしてから5番目を拾う。
              // 【追加 0.127】6 番目の ORIGINATING_SYSTEM(作成システム。
              // 実データでは "Jw_cad" 等)も同じ正規表現で拾えるので表示する。
              const fn = /FILE_NAME\s*\(\s*'([^']*)'\s*,\s*'([^']*)'\s*,\s*\(([^)]*)\)\s*,\s*\(([^)]*)\)\s*,\s*'([^']*)'\s*,\s*'([^']*)'/i.exec(txt);
              if (fn) {
                // 【変更 0.141】4 つとも STEP の文字列なので同じ扱いにする。
                // 実データで符号化が現れるのは原ファイル名 (123 件中 81 件) と
                // ORIGINATING_SYSTEM (63 件) だが、符号化されていない文字列は
                // デコーダがそのまま返すので、field ごとに分けない。
                html += FileInfo.row('原ファイル名', stepStr(fn[1]));
                html += FileInfo.row('作成日時', stepStr(fn[2]));
                html += FileInfo.row('PREPROCESSOR_VERSION', stepStr(fn[5]));
                html += FileInfo.row('ORIGINATING_SYSTEM', stepStr(fn[6]));
              }
              // 【変更 0.142】sfz / p2z では展開後の中身から判定する
              html += FileInfo.row('文字コード', FileInfo.detectCharset(sxfBytes));
            } else if (ext === 'jww' || ext === 'jwc') {
              // 【バグ修正】バージョンは "JwwData."/"JwcData." というASCII
              // シグネチャ(8バイト)の直後に、文字列ではなく4バイトの
              // リトルエンディアン符号なし整数として入っている(実測: 230→2.30、
              // 300→3.00、351→3.51、420→4.20、600→6.00、700→7.00。
              // ファイル名に付く "v2.30-2.51" 等のバージョン範囲表記とも一致)。
              // 以前はこれを ASCII の "JwwData.(\d+)" として正規表現で拾おうと
              // していたが、実体が数字の文字コードと一致しない生のバイト列
              // なのでほぼ常に不一致となり、バージョンが一度も表示されて
              // いなかった。
              const sig = FileInfo.ascii(u8, 0, 8);
              // 【追加 0.190】DOS 版の JWC は先頭が "jw_cad(c)data" で、版数は持たない
              if (FileInfo.ascii(u8, 0, 13) === 'jw_cad(c)data') html += FileInfo.row('形式', 'Jw_cad 図面 (DOS 版 JWC)');
              else html += FileInfo.row('形式', 'Jw_cad 図面');
              if ((sig === 'JwwData.' || sig === 'JwcData.') && u8.length >= 12) {
                const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
                const verRaw = dv.getUint32(8, true);
                html += FileInfo.row('バージョン', (verRaw / 100).toFixed(2));
              }
            } else if (ext === 'pdf') {
              const m = /%PDF-([0-9.]+)/.exec(FileInfo.ascii(u8, 0, 16));
              html += FileInfo.row('形式', 'PDF');
              if (m) html += FileInfo.row('PDFバージョン（ヘッダー）', m[1]);
              html += await PdfMetadata.html(fileData);
            } else if (ext === 'tif' || ext === 'tiff') {
              const le = u8[0] === 0x49 && u8[1] === 0x49;
              html += FileInfo.row('形式', 'TIFF');
              html += FileInfo.row('バイト順', le ? 'リトルエンディアン (II)' : 'ビッグエンディアン (MM)');
              if (TiffPager.fileData === fileData) {
                if (TiffPager.count) html += FileInfo.row('ページ数', TiffPager.count + ' ページ');
                if (TiffPager.size) html += FileInfo.row('画素数', TiffPager.size.w + ' × ' + TiffPager.size.h + ' px');
                const ti = TiffPager.info;
                if (ti) {
                  html += FileInfo.row('圧縮方式', ti.compression);
                  html += FileInfo.row('色の解釈', ti.photometric);
                  html += FileInfo.row('ビット/サンプル', ti.bitsPerSample);
                  html += FileInfo.row('サンプル/画素', ti.samplesPerPixel);
                  if (ti.xResolution) html += FileInfo.row('解像度', Math.round(ti.xResolution) + ' × ' + Math.round(ti.yResolution || ti.xResolution) + ' / ' + (ti.resolutionUnit || ''));
                  if (ti.software) html += FileInfo.row('作成ソフト', ti.software);
                  if (ti.description) html += FileInfo.row('説明', ti.description);
                }
              }
            } else if (ext === 'svgz') {   // 【追加 0.250】
              const gz = Svgz.isGzip(u8);
              html += FileInfo.row('形式', gz ? 'SVGZ (SVG を gzip で圧縮)' : (Svgz.looksSvg(u8) ? 'SVG (拡張子は .svgz だが圧縮していない)' : '不明 (gzip でも SVG でもない)'));
              if (gz) {
                try {
                  const svg = await Svgz.toSvg(file);
                  html += FileInfo.row('展開後のサイズ', FileInfo.fmt(svg.size) + ' (' + svg.size.toLocaleString() + ' バイト)');
                } catch (e) {
                  html += FileInfo.row('展開', e && e.message ? e.message : String(e));
                }
              }
            } else if (ext === 'png') {
              html += FileInfo.row('形式', 'PNG');
              if (u8.length > 24) {
                const dv = new DataView(u8.buffer, u8.byteOffset);
                html += FileInfo.row('画素数', dv.getUint32(16) + ' × ' + dv.getUint32(20) + ' px');
              }
            } else if (['jpg', 'jpeg', 'jpe', 'jfif'].includes(ext)) {
              html += FileInfo.row('形式', 'JPEG');
              // 【追加 0.104】JPEG だけ画素数が出ていなかった。
              const px = await FileInfo.pixelSize(fileData);
              if (px) html += FileInfo.row('画素数', px.w + ' × ' + px.h + ' px (' + FileInfo.megaPixels(px.w, px.h) + ')');
            } else if (TextView.active && TextView.file === file) {
              // 【追加 0.179】表示のときに判定した文字コードと行数を出す
              const nm = (TextView.ENCODINGS.find(x => x[0] === TextView.encoding()) || ['', TextView.encoding()])[1];
              html += FileInfo.row('文字コード', nm + (TextView.enc === 'auto' ? ' (自動判定)' : ' (手動で選択)'));
              html += FileInfo.row('行数', TextView.lines.toLocaleString());
              if (TextView.guessed) html += FileInfo.row('表示', '中身が文字のため、文字として表示');
            } else if (['xml', 'txt', 'csv', 'htm', 'html'].includes(ext)) {
              html += FileInfo.row('文字コード', FileInfo.detectCharset(u8));
            } else if (FileTypeConfig.office.exts.includes(ext)) {
              // 【追加 0.178】Excel・Word: 表示のときに読んだ概要 (文書のプロパティ) を出す
              const c = OfficeView.infoCache.get(file);
              const fmtName = { xlsx: 'Excel ブック (Office Open XML)', xls: 'Excel 97-2003 ブック (BIFF8)',
                docx: 'Word 文書 (Office Open XML)', doc: 'Word 97-2003 文書', pptx: 'PowerPoint プレゼンテーション (Office Open XML)',
                jtd: '一太郎文書' };   // 【追加 0.247】
              html += FileInfo.row('形式', c ? fmtName[c.format] : (StatusBar.KIND[ext] || ext.toUpperCase()));
              if (c) {
                const inf = c.info || {};
                const d = (v) => v instanceof Date && !isNaN(v) ? v.toLocaleString('ja-JP') : '';
                html += FileInfo.row('表題', inf.title || '');
                html += FileInfo.row('作成者', inf.creator || '');
                html += FileInfo.row('最終更新者', inf.lastModifiedBy || '');
                html += FileInfo.row('作成日時 (文書)', d(inf.created));
                html += FileInfo.row('更新日時 (文書)', d(inf.modified));
                html += FileInfo.row('作成アプリ', inf.application || '');
                if (c.sheets) {
                  const hid = c.sheets.filter(s => s.state !== 'visible').length;
                  html += FileInfo.row('シート数', c.sheets.length + (hid ? ' (うち非表示 ' + hid + ')' : ''));
                }
                if (inf.pages) html += FileInfo.row(c.format === 'jtd' ? 'ページ数 (一太郎の記録)' : 'ページ数 (Word の記録)', inf.pages);   // 【変更 0.251】R12
                html += FileInfo.row('表示の方法', c.lib ? '表示用ライブラリ (@silurus/ooxml)' : (c.lite ? '内蔵の読み取り (簡易表示)' : '内蔵の読み取り'));
                if (c.format === 'jtd') html += FileInfo.row('表示の範囲', '本文の文字・ルビ・改ページ・表と、用紙・余白・行数、文字の書体・大きさ・太字・下線・色、段落の揃え・字下げ・行送り、表の罫線と線の種類 (読み取れた文書のみ)、埋め込まれた画像 (JPEG・PNG・GIF) と文字枠・図形 (位置の分かるものは用紙の上に重ねる)、枠の中の文字 (セルの結合・文字の回り込み・縦書き・ヘッダー・脚注・原本の改行位置とページ割りは再現しない)');   // 【追加 0.247】(0.249 で表と枠、0.260 で書式、0.261 で書体・行送り・罫線)
                if (c.format === 'jtd') html += FileInfo.jtdRows(c);   // 【変更 0.257】シートと数の行は jtdRows に (切り替えで差し替える)
              }
            }
            return html;
          },
          // ---- 画素数 --------------------------------------------------------------------------
          // 【追加 0.104】JPEG/PNG/GIF/BMP の画素数をヘッダから読む。
          // 表示中の <img> の naturalWidth に頼ると、サムネイル一覧のように
          // まだ読み込んでいない場合に取れないので、ファイル自身から求める。
          // 同じファイルを何度も読まないよう結果を控えておく。
          // Fileを鍵にして、別の成果品の同一IDや遅れて完了した旧処理を分離する。
          _pxCache: new WeakMap(),
          async pixelSize(fileData) {
            if (!fileData || !fileData.file) return null;
            const key = fileData.file;
            if (FileInfo._pxCache.has(key)) return FileInfo._pxCache.get(key);
            let r = null;
            try {
              r = await FileInfo._readPixelSize(fileData);
            } catch (e) {
              r = null;
            }
            if (r) FileInfo._pxCache.set(key, r);
            return r;
          },
          async _readPixelSize(fileData) {
            const ext = (fileData.name.split('.').pop() || '').toLowerCase();
            const f = fileData.file;
            if (ext === 'png') {
              const u8 = await FileInfo.head(f, 32);
              if (u8.length < 24) return null;
              const dv = new DataView(u8.buffer, u8.byteOffset);
              return { w: dv.getUint32(16), h: dv.getUint32(20) };
            }
            if (ext === 'gif') {
              const u8 = await FileInfo.head(f, 12);
              if (u8.length < 10) return null;
              return { w: u8[6] | (u8[7] << 8), h: u8[8] | (u8[9] << 8) };
            }
            if (ext === 'bmp') {
              const u8 = await FileInfo.head(f, 32);
              if (u8.length < 26) return null;
              const dv = new DataView(u8.buffer, u8.byteOffset);
              return { w: dv.getInt32(18, true), h: Math.abs(dv.getInt32(22, true)) };
            }
            if (['jpg', 'jpeg', 'jpe', 'jfif'].includes(ext)) {
              // JPEG は SOFn マーカー(0xC0〜0xCF、ただし C4/C8/CC を除く)に
              // 縦横が入っている。マーカーを順に辿るだけなので先頭数十KBで足りるが、
              // EXIF サムネイルが大きいこともあるので 512KB まで見る。
              const u8 = await FileInfo.head(f, 512 * 1024);
              const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
              if (dv.byteLength < 4 || dv.getUint16(0) !== 0xFFD8) return null;
              let off = 2;
              while (off + 9 < dv.byteLength) {
                if (dv.getUint8(off) !== 0xFF) { off++; continue; }
                const m = dv.getUint8(off + 1);
                if (m === 0xD8 || m === 0x01 || (m >= 0xD0 && m <= 0xD7)) { off += 2; continue; }
                if (m === 0xDA) break; // 画像データ開始
                const size = dv.getUint16(off + 2);
                if (size < 2) break;
                if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) {
                  return { h: dv.getUint16(off + 5), w: dv.getUint16(off + 7) };
                }
                off += 2 + size;
              }
              return null;
            }
            if (['tif', 'tiff'].includes(ext) && TiffPager.fileData === fileData && TiffPager.size) {
              return { w: TiffPager.size.w, h: TiffPager.size.h };
            }
            return null;
          },
          // 「123 万画素」表記。カタログ等で使われる丸め方に合わせる。
          megaPixels(w, h) {
            const mp = (w * h) / 10000;
            if (mp >= 100) return Math.round(mp) + ' 万画素';
            if (mp >= 10) return mp.toFixed(1) + ' 万画素';
            return Math.round(w * h / 1000) / 10 + ' 万画素';
          },
          acadVer(code) {
            const m = {
              'AC1006': 'R10', 'AC1009': 'R11/R12', 'AC1012': 'R13', 'AC1014': 'R14',
              'AC1015': '2000/2000i/2002', 'AC1018': '2004/2005/2006',
              'AC1021': '2007/2008/2009', 'AC1024': '2010/2011/2012',
              'AC1027': '2013〜2017', 'AC1032': '2018以降'
            };
            return m[code] || '不明';
          },
          // ---- EXIF ------------------------------------------------------------------------------
          async exifHtml(fileData) {
            const ext = (fileData.name.split('.').pop() || '').toLowerCase();
            const isJpeg = ['jpg', 'jpeg', 'jpe', 'jfif'].includes(ext);
            const isTiff = ['tif', 'tiff'].includes(ext);
            if (!isJpeg && !isTiff) return '';
            try {
              const buf = await fileData.file.slice(0, 256 * 1024).arrayBuffer();
              const tags = isJpeg ? Exif.fromJpeg(buf) : Exif.fromTiff(buf);
              if (!tags || Object.keys(tags).length === 0) return '';
              let html = '<div class="attr-row attr-header">EXIF情報</div>';
              for (const [k, v] of Object.entries(tags)) html += FileInfo.row(k, v);
              return html;
            } catch (e) {
              return '';
            }
          },
          // ---- まとめ ----------------------------------------------------------------------------
          async html(fileData) {
            if (!fileData || !fileData.file) return '';
            const f = fileData.file;
            let html = '<div class="attr-row attr-header">ファイル属性</div>';
            html += FileInfo.row('ファイル名', fileData.name);
            html += FileInfo.row('格納パス', f.customPath || '');
            html += FileInfo.row('サイズ', FileInfo.fmt(f.size) + ' (' + f.size.toLocaleString() + ' バイト)');
            if (f.lastModified) html += FileInfo.row('更新日時', new Date(f.lastModified).toLocaleString('ja-JP'));
            try { html += await FileInfo.describeFormat(fileData); } catch (e) {}
            try { html += await FileInfo.exifHtml(fileData); } catch (e) {}
            try { html += await PhotoAuth.html(fileData); } catch (e) {}   // 【追加 0.197】
            return html;
          }
        };

        // =================================================================================================
        // 最小構成の EXIF リーダ(外部ライブラリ不要)
        //  ・JPEG の APP1(Exif) と TIFF の IFD を読む
        //  ・IFD0 / ExifIFD / GPSIFD の主要タグのみを人間可読な形にして返す
        // =================================================================================================
        const Exif = {
          TAGS: {
            0x010F: 'メーカー', 0x0110: '機種', 0x0112: '向き(Orientation)',
            0x011A: 'X解像度', 0x011B: 'Y解像度', 0x0128: '解像度単位',
            0x0131: 'ソフトウェア', 0x0132: '更新日時', 0x013B: '作成者',
            0x8298: '著作権', 0x0100: '画像幅', 0x0101: '画像高さ',
            0x9003: '撮影日時', 0x9004: 'デジタル化日時',
            0x829A: '露出時間', 0x829D: 'F値', 0x8827: 'ISO感度',
            0x9204: '露出補正', 0x920A: '焦点距離', 0xA002: '画素数(幅)', 0xA003: '画素数(高さ)',
            0x9207: '測光モード', 0x9209: 'フラッシュ', 0xA405: '35mm換算焦点距離',
            0xA434: 'レンズ'
          },
          GPS_TAGS: {
            0x0001: 'GPS緯度(N/S)', 0x0002: 'GPS緯度', 0x0003: 'GPS経度(E/W)',
            0x0004: 'GPS経度', 0x0005: 'GPS高度基準', 0x0006: 'GPS高度',
            0x0012: 'GPS測地系', 0x001D: 'GPS日付'
          },
          fromJpeg(buf) {
            const dv = new DataView(buf);
            if (dv.getUint16(0) !== 0xFFD8) return null;
            let off = 2;
            while (off + 4 < dv.byteLength) {
              if (dv.getUint8(off) !== 0xFF) break;
              const marker = dv.getUint8(off + 1);
              const size = dv.getUint16(off + 2);
              if (marker === 0xE1) {
                const sig = String.fromCharCode(dv.getUint8(off + 4), dv.getUint8(off + 5),
                  dv.getUint8(off + 6), dv.getUint8(off + 7));
                if (sig === 'Exif') return Exif._readTiff(dv, off + 10);
              }
              if (marker === 0xDA) break; // 画像データ開始
              off += 2 + size;
            }
            return null;
          },
          fromTiff(buf) {
            return Exif._readTiff(new DataView(buf), 0);
          },
          _readTiff(dv, base) {
            if (base + 8 > dv.byteLength) return null;
            const b0 = dv.getUint8(base), b1 = dv.getUint8(base + 1);
            let le;
            if (b0 === 0x49 && b1 === 0x49) le = true;
            else if (b0 === 0x4D && b1 === 0x4D) le = false;
            else return null;
            if (dv.getUint16(base + 2, le) !== 42) return null;
            const ifd0 = dv.getUint32(base + 4, le);
            const out = {};
            const sub = Exif._readIfd(dv, base, base + ifd0, le, Exif.TAGS, out);
            if (sub.exif) Exif._readIfd(dv, base, base + sub.exif, le, Exif.TAGS, out);
            if (sub.gps) {
              const g = {};
              Exif._readIfd(dv, base, base + sub.gps, le, Exif.GPS_TAGS, g);
              Exif._formatGps(g, out);
            }
            return out;
          },
          _readIfd(dv, base, off, le, dict, out) {
            const links = {};
            if (off + 2 > dv.byteLength) return links;
            const count = dv.getUint16(off, le);
            for (let i = 0; i < count; i++) {
              const e = off + 2 + i * 12;
              if (e + 12 > dv.byteLength) break;
              const tag = dv.getUint16(e, le);
              const type = dv.getUint16(e + 2, le);
              const num = dv.getUint32(e + 4, le);
              if (tag === 0x8769) { links.exif = dv.getUint32(e + 8, le); continue; }
              if (tag === 0x8825) { links.gps = dv.getUint32(e + 8, le); continue; }
              const name = dict[tag];
              if (!name) continue;
              const v = Exif._value(dv, base, e, type, num, le);
              if (v !== null && v !== undefined && v !== '') out[name] = Exif._pretty(tag, v);
            }
            return links;
          },
          _value(dv, base, entry, type, num, le) {
            const sizes = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };
            const sz = sizes[type];
            if (!sz) return null;
            const total = sz * num;
            let p = entry + 8;
            if (total > 4) {
              p = base + dv.getUint32(entry + 8, le);
              if (p + total > dv.byteLength) return null;
            }
            if (type === 2) {
              let s2 = '';
              for (let i = 0; i < num; i++) {
                const c = dv.getUint8(p + i);
                if (c === 0) break;
                s2 += String.fromCharCode(c);
              }
              return s2.trim();
            }
            const vals = [];
            for (let i = 0; i < num && i < 8; i++) {
              const q = p + i * sz;
              if (q + sz > dv.byteLength) break;
              if (type === 1 || type === 7) vals.push(dv.getUint8(q));
              else if (type === 3) vals.push(dv.getUint16(q, le));
              else if (type === 4) vals.push(dv.getUint32(q, le));
              else if (type === 9) vals.push(dv.getInt32(q, le));
              else if (type === 5) {
                const a = dv.getUint32(q, le), b = dv.getUint32(q + 4, le);
                vals.push(b ? a / b : 0);
              } else if (type === 10) {
                const a = dv.getInt32(q, le), b = dv.getInt32(q + 4, le);
                vals.push(b ? a / b : 0);
              }
            }
            return vals.length === 1 ? vals[0] : vals;
          },
          _pretty(tag, v) {
            if (tag === 0x0112) {
              return { 1: '通常', 3: '180°回転', 6: '時計回り90°', 8: '反時計回り90°' }[v] || v;
            }
            if (tag === 0x829A) return (v < 1 && v > 0) ? ('1/' + Math.round(1 / v) + ' 秒') : (v + ' 秒');
            if (tag === 0x829D) return 'F' + (Math.round(v * 10) / 10);
            if (tag === 0x920A || tag === 0xA405) return (Math.round(v * 10) / 10) + ' mm';
            if (Array.isArray(v)) return v.join(', ');
            if (typeof v === 'number') return Math.round(v * 10000) / 10000;
            return v;
          },
          _formatGps(g, out) {
            const dms = (a) => Array.isArray(a) ? (a[0] + a[1] / 60 + a[2] / 3600) : a;
            if (g['GPS緯度'] !== undefined) {
              const lat = dms(g['GPS緯度']);
              const ref = g['GPS緯度(N/S)'] || 'N';
              out['GPS緯度'] = ref + ' ' + (Math.round(lat * 1000000) / 1000000) + '°';
            }
            if (g['GPS経度'] !== undefined) {
              const lon = dms(g['GPS経度']);
              const ref = g['GPS経度(E/W)'] || 'E';
              out['GPS経度'] = ref + ' ' + (Math.round(lon * 1000000) / 1000000) + '°';
            }
            if (g['GPS高度'] !== undefined) out['GPS高度'] = (Math.round(g['GPS高度'] * 100) / 100) + ' m';
            if (g['GPS日付'] !== undefined) out['GPS日付'] = g['GPS日付'];
          }
        };

        // =================================================================================================
        // ============================ v0.89 UI レイヤ ====================================================
        // =================================================================================================

        // =================================================================================================
        // レイヤーの表示 / 非表示 パネル (v0.90 新設)
        //
        // 図面の判読では「注記だけ消す」「寸法だけ残す」といった操作が効く。
        // CadColor 導入でレイヤー名と色が正しく取れるようになったので、実用になった。
        // ・チェックで個別に表示/非表示
        // ・[単独] でそのレイヤーだけ表示
        // ・全表示 / 全非表示 / 反転
        // 状態は図面ごと(表示中のファイルごと)にリセットされる。
        // =================================================================================================
        // =================================================================================================
        // 【追加 0.250】SVGZ (SVG を gzip で圧縮したもの)
        //
        // サーバーから届くときは Content-Encoding で展開されるが、ここでは手元のファイルを Blob URL で
        // <img> に渡すので、ブラウザは展開してくれない。DecompressionStream('gzip') で展開した SVG を
        // File にして返し、閲覧・縮小画像・信憑性確認はそれを SVG として使う。同じファイルは 1 度だけ
        // 展開する (WeakMap に約束を持つ)。中身が gzip でなく素の SVG なら、そのまま SVG として返す。
        // 読めないときは、利用者に見せる理由を message に入れた Error を投げる。
        // =================================================================================================
        const Svgz = {
          MAX_BYTES: 200 * 1024 * 1024,   // 展開後の上限
          // 【変更 0.251】覚えるのは新しい順に CACHE_MAX 件だけ (File → 約束)。0.250 は WeakMap で、鍵の File を
          // データセットが持ち続けるため、展開した中身が全部残っていた (コードレビュー_0250 の R2)。
          // 一覧の縮小画像・関連の帯・信憑性確認は覚えずに展開する (toSvg の第 2 引数を false にする)。
          cache: new Map(),
          CACHE_MAX: 3,
          isName(name) {
            return /\.svgz$/i.test(String(name || ''));
          },
          isGzip(u8) {
            return !!u8 && u8.length >= 2 && u8[0] === 0x1F && u8[1] === 0x8B;
          },
          // 【追加 0.279】ファイルの先頭が gzip の印か (拡張子が .svg の gzip を見分ける。コードレビュー_0277 の R3)
          async sniffGzip(file) {
            try { return Svgz.isGzip(new Uint8Array(await file.slice(0, 2).arrayBuffer())); } catch (e) { return false; }
          },
          // 先頭が SVG の文書らしいか (UTF-16 の BOM も見る)
          // 【変更 0.251】先頭 64 KB まで見る。0.250 は 4 KB で、長い注記や DOCTYPE の後に <svg が来る SVG を断っていた (R10)
          HEAD_BYTES: 65536,
          looksSvg(u8) {
            const head = u8.subarray(0, Svgz.HEAD_BYTES);
            let enc = 'utf-8';
            if (head.length >= 2 && head[0] === 0xFF && head[1] === 0xFE) enc = 'utf-16le';
            else if (head.length >= 2 && head[0] === 0xFE && head[1] === 0xFF) enc = 'utf-16be';
            return /<svg[\s>:]/i.test(new TextDecoder(enc).decode(head));
          },
          toSvg(file, remember = true) {
            let p = Svgz.cache.get(file);
            if (p) {
              Svgz.cache.delete(file);   // 新しい側へ並べ直す
              Svgz.cache.set(file, p);
              return p;
            }
            p = Svgz._toSvg(file);
            if (remember) {
              Svgz.cache.set(file, p);
              while (Svgz.cache.size > Svgz.CACHE_MAX) Svgz.cache.delete(Svgz.cache.keys().next().value);
              // 【変更 0.257】失敗も覚える (0251 の N1)。0.256 は失敗を外していたので、閲覧・属性・信憑性確認がそれぞれ
              // 展開し直した。覚えるのは 3 件までなので増えない
              p.catch(() => {});
            }
            return p;
          },
          // 【追加 0.251】一覧の縮小画像は 1 件ずつ展開する (見えている分を一度に展開しない。R5)
          thumbTail: Promise.resolve(),
          // 【変更 0.257】stale: 順番が来たときにもう要らなければ展開せずに AbortError で断る (0251 の N2)
          thumb(file, stale) {
            const p = Svgz.thumbTail.then(() => (stale && stale()) ? Promise.reject(new DOMException('', 'AbortError')) : Svgz.toSvg(file, false));
            Svgz.thumbTail = p.then(() => {}, () => {});
            return p;
          },
          async _toSvg(file) {
            const name = String(file.name || 'image.svgz').replace(/z$/i, '') || 'image.svg';
            const opt = { type: 'image/svg+xml', lastModified: file.lastModified || Date.now() };
            const head = new Uint8Array(await file.slice(0, Svgz.HEAD_BYTES).arrayBuffer());
            if (!Svgz.isGzip(head)) {
              if (Svgz.looksSvg(head)) return new File([file], name, opt);
              throw new Error('gzip で圧縮した SVG ではありません (gzip の印 1F 8B で始まらず、SVG の文書でもありません)。');
            }
            if (typeof DecompressionStream !== 'function') throw new Error('このブラウザは gzip の展開に対応していないため、SVGZ を開けません。');
            const chunks = [];
            let total = 0;
            try {
              const reader = file.stream().pipeThrough(new DecompressionStream('gzip')).getReader();
              for (;;) {
                const { done, value } = await reader.read();
                if (done) break;
                total += value.length;
                if (total > Svgz.MAX_BYTES) {
                  reader.cancel().catch(() => {});
                  throw Object.assign(new Error('展開すると ' + Math.round(Svgz.MAX_BYTES / 1048576) + ' MB を超えるため開きません。'), { svgzReason: true });
                }
                chunks.push(value);
              }
            } catch (e) {
              if (e && e.svgzReason) throw e;
              throw new Error('gzip の展開に失敗しました。ファイルが壊れているか、途中で切れています。');
            }
            const blob = new Blob(chunks, opt);
            if (!Svgz.looksSvg(new Uint8Array(await blob.slice(0, Svgz.HEAD_BYTES).arrayBuffer()))) {
              throw new Error('gzip は展開できましたが、中身が SVG ではありません。');
            }
            return new File([blob], name, opt);
          }
        };
        // =================================================================================================
        // 【追加 0.195】レイヤー化工事写真 (SVG) のレイヤの表示 / 非表示
        //
        // J-COMSIA・日建連の「工事写真レイヤ化」(デジタル写真管理情報基準 令和5年3月版で SVG 形式が
        // 明記された) は、写真・電子小黒板・注釈を 1 つの SVG に重ねたもの。0.194 までは SVG を
        // <img> にそのまま渡していたので、全部重ねた絵しか見られなかった。
        //
        // ● レイヤの見つけ方
        //   【0.196】J-COMSIA の形は <g id="dcp_org_img"> (写真)・<g id="dcp_chalkboard_img"> (電子小黒板)・
        //   <g id="dcp_annotation"> (注釈) が <svg> 直下に並ぶ (同会の SVG ビューワと見本 2 社で確認)。
        //   この形はそのまま下の拾い方で 1 枚ずつのレイヤになる。それ以外の SVG も、作ったソフトに依らない形で拾う。
        //   ルートの <svg> 直下の g・image・svg・use・a・switch を 1 枚のレイヤとする。直下が
        //   包みの g 1 つだけなら、その中へ (3 段まで) 降りる。直下に散らばった図形 (path・text など)
        //   は「その他の図形」として 1 枚にまとめる。2 枚以上見つかったときだけレイヤパネルを使える。
        // ● 名前
        //   inkscape:label → data-name → aria-label → 子の <title> → id → class の順に取り、
        //   写真 / 電子小黒板 / 注釈 らしい語を含めば、その日本語名を前に付ける。上に重なる
        //   (文書の後ろにある) ものから並べる。
        // ● 表示の切り替え
        //   読み込んだ SVG の DOM の display を書き換え、文字列に戻して Blob URL を作り直す。
        //   <img> に渡すので、SVG の中のスクリプトや外部の読み込みは今までどおり動かない。
        //   拡大率と位置は変えない。
        // ● 外部の画像
        //   <img> の SVG は隣のファイルを読めないので、<image> が相対パスで指している画像が
        //   読み込んだフォルダの中にあれば、data: URL に埋め込んでから表示する。
        // ● 状態はファイルごとに戻る (図面のレイヤと同じ)。
        // =================================================================================================
        const SvgLayers = {
          MAX_BYTES: 256 * 1024 * 1024,
          doc: null,
          layers: [],     // { el: [要素], name, kind, visible, count, origStyle: [..] }
          seq: 0,
          img: null,
          active() {
            return !!SvgLayers.doc && SvgLayers.layers.length >= 2 && currentViewKind() === 'image';
          },
          dispose() {
            ++SvgLayers.seq;
            SvgLayers.doc = null;
            SvgLayers.layers = [];
            SvgLayers.img = null;
          },
          isSvgFile(fileData) {
            const ext = String(fileData.name || '').split('.').pop().toLowerCase();
            return ext === 'svg' || ext === 'svgz';   // 【変更 0.250】svgz (load は gzip を展開して読む)
          },
          // 写真・電子小黒板・注釈のどれらしいか (名前・id・class から)
          classify(s) {
            const t = String(s || '').toLowerCase();
            if (!t) return '';
            if (/kokuban|blackboard|black_board|chalk|board|黒板|こくばん/.test(t)) return '電子小黒板';
            if (/annot|anotation|chuu?shaku|注釈|note|marker|マーカ|comment|memo|drawing|draw|handwrit|手書|overlay|markup/.test(t)) return '注釈';
            if (/photo|picture|pict|shashin|写真|背景|background|\bbg\b|image|img/.test(t)) return '写真';
            return '';
          },
          _isHidden(el) {
            if (el.getAttribute('display') === 'none' || el.getAttribute('visibility') === 'hidden') return true;
            const st = el.getAttribute('style') || '';
            return /(^|;)\s*display\s*:\s*none/i.test(st) || /(^|;)\s*visibility\s*:\s*hidden/i.test(st);
          },
          findLayers(root) {
            const SVG = 'http://www.w3.org/2000/svg';
            const SKIP = new Set(['defs', 'title', 'desc', 'metadata', 'style', 'script', 'symbol', 'clipPath', 'mask',
              'linearGradient', 'radialGradient', 'pattern', 'filter', 'marker', 'font', 'font-face', 'cursor', 'view']);
            const GROUP = new Set(['g', 'svg', 'image', 'use', 'a', 'switch']);
            const kids = (el) => Array.from(el.children).filter(c => c.namespaceURI === SVG && !SKIP.has(c.localName));
            let list = kids(root);
            for (let d = 0; d < 3 && list.length === 1 && list[0].localName !== 'image' && list[0].localName !== 'use'; d++) {
              const inner = kids(list[0]);
              if (inner.filter(c => GROUP.has(c.localName)).length < 2 && inner.length < 2) break;
              list = inner;
            }
            const out = [];
            const loose = [];
            for (const el of list) {
              if (GROUP.has(el.localName)) out.push({ el: [el] });
              else loose.push(el);
            }
            if (loose.length) out.push({ el: loose, loose: true });
            const INK = 'http://www.inkscape.org/namespaces/inkscape';
            out.forEach((L, i) => {
              const e = L.el[0];
              let label = '';
              if (!L.loose) {
                const title = Array.from(e.children).find(c => c.localName === 'title');
                label = (e.getAttributeNS(INK, 'label') || e.getAttribute('data-name') || e.getAttribute('aria-label') ||
                  (title ? title.textContent : '') || e.getAttribute('id') || e.getAttribute('class') || '').trim();
              }
              const hint = L.loose ? '' : [label, e.getAttribute('id'), e.getAttribute('class'), e.getAttribute('data-layer'),
                e.getAttribute('data-type')].filter(Boolean).join(' ');
              // J-COMSIA の決まった id (同会の SVG ビューワが見ている名前。見本 2 社とも同じ)
              const DCP = { dcp_org_img: '写真', dcp_chalkboard_img: '電子小黒板', dcp_annotation: '注釈' };
              const dcp = L.loose ? '' : (DCP[e.getAttribute('id')] || '');
              if (dcp) label = '';
              let kind = dcp || SvgLayers.classify(hint);
              // 名前の無い画像 1 枚だけのレイヤ
              const imgs = L.el.reduce((n, x) => n + (x.localName === 'image' ? 1 : 0) + x.getElementsByTagNameNS(SVG, 'image').length, 0);
              const shapes = L.el.reduce((n, x) => n + 1 + x.getElementsByTagName('*').length, 0);
              L.count = shapes;
              L.kind = kind;
              if (L.loose) L.name = 'その他の図形';
              else if (kind && label && !label.includes(kind)) L.name = kind + ' (' + label.slice(0, 40) + ')';
              else if (kind && label) L.name = label.slice(0, 60);
              else if (kind) L.name = kind;
              else if (label) L.name = label.slice(0, 60);
              else L.name = (imgs > 0 && shapes - imgs <= 1 ? '画像 ' : 'レイヤ ') + (i + 1);
              L.visible = !L.el.every(x => SvgLayers._isHidden(x));
              L.origStyle = L.el.map(x => x.getAttribute('style'));
              L.origDisplay = L.el.map(x => x.getAttribute('display'));
              L.origVis = L.el.map(x => x.getAttribute('visibility'));
            });
            // 名前の無い一番下の画像は写真とみなす (写真の上に黒板・注釈を重ねる形のため)
            if (out.length >= 2 && !out[0].loose && !out[0].kind && /^画像 /.test(out[0].name)) { out[0].kind = '写真'; out[0].name = '写真'; }
            // 同じ名前が並ぶと区別できないので番号を付ける
            const seen = new Map();
            for (const L of out) seen.set(L.name, (seen.get(L.name) || 0) + 1);
            const no = new Map();
            for (const L of out) {
              if (seen.get(L.name) > 1) { const k = (no.get(L.name) || 0) + 1; no.set(L.name, k); L.name += ' ' + k; }
            }
            out.forEach((L, i) => { L.key = String(i); });
            // 上に重なるものから並べる
            return out.reverse();
          },
          // <image> が隣のファイルを指していたら data: URL に埋め込む
          // 【変更 0.200】参照先は SVG の場所から相対パスをたどって探す (コードレビュー_0199 の 3)。
          // 0.199 まではファイル名だけで探し、同じフォルダ、無ければ成果品のどこかの同じ名前の
          // ファイルを使っていた。電子納品の写真は P0000001.JPG のように名前が重なりやすく、
          // 別の写真を正しい画像のように出しうる。見つからないときは埋め込まない (画像は出ない)。
          // 大文字・小文字は区別しない (Windows で作られ、.JPG と .jpg が混ざるため)。
          async inlineExternal(doc, fileData, stale) {
            const XL = 'http://www.w3.org/1999/xlink';
            const imgs = Array.from(doc.getElementsByTagNameNS('http://www.w3.org/2000/svg', 'image'));
            const base = String((fileData.file && fileData.file.customPath) || fileData.name || '').split('/');
            base.pop();
            let index = null;   // 小文字にした完全なパス → ファイル (要るときに 1 回だけ作る)
            let n = 0;
            const urls = new Map();   // 【追加 0.280】File → data: URL
            let total = 0;
            for (const im of imgs) {
              const href = im.getAttribute('href') || im.getAttributeNS(XL, 'href') || '';
              if (!href || /^(data:|blob:|#)/i.test(href) || /^[a-z][a-z0-9+.-]*:\/\//i.test(href)) continue;
              let rel = href.split(/[?#]/)[0];
              try { rel = decodeURIComponent(rel); } catch (e) {}
              rel = rel.replace(/\\/g, '/');
              if (!rel || rel[0] === '/' || /^[a-z]:\//i.test(rel)) continue;   // 絶対パスは成果品の中を指せない
              let parts = base.slice();
              for (const seg of rel.split('/')) {
                if (!seg || seg === '.') continue;
                if (seg === '..') { if (parts.length > 1) parts.pop(); else { parts = null; break; } }
                else parts.push(seg);
              }
              if (!parts) continue;
              if (!index) {
                index = new Map();
                for (const f of AppState.files) {
                  const cp = f && f.file && f.file.customPath;
                  if (cp && !index.has(cp.toLowerCase())) index.set(cp.toLowerCase(), f);
                }
              }
              const hit = index.get(parts.join('/').toLowerCase());
              if (!hit || hit.file.size > 64 * 1024 * 1024) continue;
              // 【追加 0.280】同じファイルの data: URL は 1 回だけ作って使い回し、読む合計は 256 MB までにする
              // (コードレビュー_0279 の C6)。0.279 は同じ画像を何度指しても毎回読み、合計の上限も無かった
              let url = urls.get(hit.file);
              if (url === undefined) {
                if (total + hit.file.size > 256 * 1024 * 1024) continue;
                total += hit.file.size;
                url = await new Promise((res) => {
                  const r = new FileReader();
                  r.onload = () => res(r.result);
                  r.onerror = () => res(null);
                  r.readAsDataURL(hit.file);
                });
                urls.set(hit.file, url);
              }
              if (stale()) return n;
              if (!url) continue;
              im.setAttribute('href', url);
              if (im.hasAttributeNS(XL, 'href')) im.setAttributeNS(XL, 'xlink:href', url);
              n++;
            }
            return n;
          },
          async load(fileData, img, token) {
            SvgLayers.dispose();
            const seq = SvgLayers.seq;
            const stale = () => isPreviewStale(token) || seq !== SvgLayers.seq;
            const file = fileData.file;
            if (!file || file.size > SvgLayers.MAX_BYTES) return false;
            let doc = null;
            try {
              // 【変更 0.251】.svgz は閲覧で展開したもの (Svgz が覚えている) を読む。0.250 は圧縮したままの File を
              // 読み直してもう一度展開し、レイヤが無くても描き直していた (コードレビュー_0250 の R3)
              // 【変更 0.279】拡張子が .svg の gzip も同じく Svgz の展開を読む (上限 200 MB)。0.278 まではここで上限なしに
              // 展開し、<img> に出し直していた。今は閲覧 (PreviewStrategies.image) が展開したものを <img> に出している
              const z = Svgz.isName(fileData.name) || await Svgz.sniffGzip(file);
              let u8 = new Uint8Array(await (z ? await Svgz.toSvg(file) : file).arrayBuffer());
              if (stale()) return false;
              let enc = 'utf-8';
              if (u8.length >= 2 && ((u8[0] === 0xFF && u8[1] === 0xFE) || (u8[0] === 0xFE && u8[1] === 0xFF))) enc = u8[0] === 0xFF ? 'utf-16le' : 'utf-16be';
              else {
                const m = new TextDecoder('utf-8').decode(u8.subarray(0, 256)).match(/^<\?xml[^>]*encoding\s*=\s*['"]([^'"]+)['"]/i);
                if (m) enc = m[1];
              }
              let text;
              try { text = new TextDecoder(enc).decode(u8); } catch (e) { text = new TextDecoder('utf-8').decode(u8); }
              u8 = null;
              doc = new DOMParser().parseFromString(text, 'image/svg+xml');
            } catch (e) {
              console.debug('SVG の解析に失敗', e);
              return false;
            }
            if (stale() || !doc) return false;
            const root = doc.documentElement;
            if (!root || root.localName !== 'svg' || doc.getElementsByTagName('parsererror').length) return false;
            const layers = SvgLayers.findLayers(root);
            let inlined = 0;
            try { inlined = await SvgLayers.inlineExternal(doc, fileData, stale); } catch (e) { console.debug(e); }
            if (stale()) return false;
            if (layers.length < 2 && !inlined) return false;
            SvgLayers.doc = doc;
            SvgLayers.layers = layers;
            SvgLayers.img = img;
            if (inlined) SvgLayers.render();
            return true;
          },
          _apply(L) {
            L.el.forEach((x, i) => {
              const strip = (s) => String(s || '').replace(/(^|;)\s*display\s*:\s*none\s*(!important)?\s*(?=;|$)/gi, '$1')
                .replace(/(^|;)\s*visibility\s*:\s*hidden\s*(!important)?\s*(?=;|$)/gi, '$1').replace(/^[;\s]+|[;\s]+$/g, '');
              const base = strip(L.origStyle[i]);
              if (L.visible) {
                if (base) x.setAttribute('style', base); else x.removeAttribute('style');
                if (L.origDisplay[i] && L.origDisplay[i] !== 'none') x.setAttribute('display', L.origDisplay[i]); else x.removeAttribute('display');
                if (L.origVis[i] && L.origVis[i] !== 'hidden') x.setAttribute('visibility', L.origVis[i]); else x.removeAttribute('visibility');
              } else {
                x.setAttribute('style', (base ? base + ';' : '') + 'display:none');
              }
            });
          },
          render() {
            if (!SvgLayers.doc || !SvgLayers.img) return;
            for (const L of SvgLayers.layers) SvgLayers._apply(L);
            const s = new XMLSerializer().serializeToString(SvgLayers.doc);
            const url = createTrackedObjectURL(new Blob([s], { type: 'image/svg+xml' }));
            const old = AppState.previewUrl;
            AppState.previewUrl = url;
            SvgLayers.img.src = url;
            if (old) revokePreviewUrl(old);
          },
          // ---- レイヤパネルの受け口 (図面と同じ形) ----
          infos() {
            return SvgLayers.layers.map(L => ({ key: L.key, name: L.name, visible: L.visible, count: null, hex: null }));
          },
          setVisible(key, on) {
            const L = SvgLayers.layers.find(x => x.key === key);
            if (!L) return;
            L.visible = !!on;
            SvgLayers.render();
          },
          setAll(on, onlyKey) {
            for (const L of SvgLayers.layers) L.visible = (onlyKey !== undefined) ? (L.key === onlyKey) : !!on;
            SvgLayers.render();
          },
          invert() {
            for (const L of SvgLayers.layers) L.visible = !L.visible;
            SvgLayers.render();
          }
        };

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

        // =================================================================================================
        // 初期化
        // =================================================================================================
        // =================================================================================================
        // 【追加 0.194】指の操作と画面の配置 (TouchUI)
        //
        // 0.193 までは、写真 (img#view-image) と図面 (canvas#view-cad-drawing) が
        // touch-action:none なのに、受け手がマウスの mousedown / mousemove だけだった。
        // 指で触るとブラウザもビューワも動かず、移動も拡大もできなかった
        // (タッチ入力の試験で、写真・図面とも位置が変わらないことを確かめた)。
        // PDFium の表示は Pointer Events なので 1 本指の移動はできたが、ピンチは無かった。
        //
        // ここでは指 (pointerType === 'touch') だけを引き受け、マウスはこれまでどおり
        // 各表示の受け手に任せる。3 つの表示で同じ操作にする:
        //   1 本指のドラッグ … 移動 (パン)
        //   2 本指のピンチ   … 指の間を中心に拡大縮小 (2 本指のまま動かせば移動も)
        //   ダブルタップ     … 全体に合わせた表示 ⇔ 2.5 倍 を切り替え
        //   左右のスワイプ   … 全体に合わせて表示しているときだけ、前 / 次のファイルへ
        //                      (拡大しているときは、横に払っても移動になる)
        //
        // あわせて、画面の配置にかかわる次のものもここで受け持つ。
        //   ・ツリーの表示 / 非表示 (T キー・ツールバーの「ツリー」)。幅が狭い画面
        //     (900px 以下) では、ツリーを左から引き出す形にする。
        //   ・パンくず (#crumbs): 今いる場所を 1 行で出し、どの段も押せば移る。
        //   ・ツールバーの整理: 表示中のファイル用の操作 (拡大縮小・合わせ方・
        //     PDF の表示方式・レイヤ・サムネイルの列数) を右下の操作盤 (#view-dock) へ、
        //     一度決めたら変えない設定 (背景色・ホイールの向き・ツールバーの大きさ・
        //     共通キー優先) を ⚙ の設定 (#settings-pop) へ移す。要素は作り直さず
        //     移すだけなので、id とイベントはそのまま働く。
        // =================================================================================================
        const TouchUI = {
          DRAWER_MQ: '(max-width: 900px)',
          TREE_KEY: 'edeliv-viewer-tree-hidden',
          drawer: false,
          lastIndex: -1,
          init() {
            TouchUI.arrangeToolbar();
            TouchUI.initExtras();   // 【追加 0.202】
            TouchUI.initPhase1();   // 【追加 0.206】
            TouchUI.initPolish();   // 【追加 0.210】
            TouchUI.initRotate();   // 【追加 0.213】
            TouchUI.initTree();
            TouchUI.initCrumbs();
            TouchUI.initResizer();
            TouchUI.attachGestures();
            TouchUI.initPhase2();
            TouchUI.initPhase3();
            TouchUI.initStableDock();
          },
          // 0.233: DOM順とTab順を揃え、可変操作だけをスクロールする。
          initStableDock() {
            const dock = document.getElementById('view-dock');
            const tools = document.createElement('div'); tools.id = 'dock-tools';
            const file = document.getElementById('dock-file');
            Array.from(dock.children).forEach(el => { if (el !== file) tools.appendChild(el); });
            dock.append(tools, file);
            const layout = () => {
              const width = dock.parentElement.clientWidth;
              const scale = ToolbarSize.current / 100;
              const stacked = width < 720 * scale;
              const compact = width - 40 < 230 * scale;
              if (dock.classList.contains('dock-stacked') !== stacked || dock.classList.contains('dock-compact') !== compact) TouchUI.closeZoomMenu?.();
              dock.classList.toggle('dock-stacked', stacked);
              dock.classList.toggle('dock-compact', compact);
              TouchUI.updateRot();
            };
            let pending = false;
            const schedule = () => { if (!pending) { pending = true; requestAnimationFrame(() => { pending = false; layout(); }); } };
            if (window.ResizeObserver) { const ro = new ResizeObserver(schedule); ro.observe(document.getElementById('viewer-column')); ro.observe(dock); }
            window.addEventListener('resize', schedule);
            layout(); TouchUI.refresh();
          },
          visibleControl(el) {
            if (!el || el.hidden || !el.getClientRects().length) return false;
            if (el.closest('#sidebar') && (document.body.classList.contains('tree-hidden') ||
                (document.body.classList.contains('tree-drawer') && !document.body.classList.contains('tree-open')))) return false;
            return getComputedStyle(el).visibility !== 'hidden';
          },
          bindMenuKeys(pop, trigger, close) {
            pop.addEventListener('keydown', e => {
              if (e.ctrlKey || e.altKey || e.metaKey) return;
              e.stopPropagation();
              if (e.key === 'Tab') { close(); trigger.focus(); return; }
              if (e.key === 'Escape') { e.preventDefault(); close(); trigger.focus(); return; }
              if (['ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Backspace'].includes(e.key)) { e.preventDefault(); return; }
              if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
              e.preventDefault();
              const buttons = Array.from(pop.querySelectorAll('button:not([hidden]):not(:disabled)'));
              if (!buttons.length) return;
              const i = buttons.indexOf(document.activeElement);
              const next = e.key === 'Home' ? 0 : e.key === 'End' ? buttons.length - 1 :
                (i + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
              buttons[next].focus();
            });
            pop.addEventListener('focusout', e => {
              if (e.relatedTarget && !pop.contains(e.relatedTarget) && e.relatedTarget !== trigger) close();
            });
          },
          openSearch() {
            if (TouchUI.drawer) TouchUI.setDrawerOpen(true);
            else if (document.body.classList.contains('tree-hidden')) TouchUI.toggleTree();
            document.getElementById('tb-search').focus();
          },
          initPhase3() {
            const pane = document.getElementById('content-pane');
            const workspace = document.getElementById('workspace');
            const column = document.createElement('div'); column.id = 'viewer-column';
            pane.before(column); column.appendChild(pane);
            const shelf = document.createElement('div'); shelf.id = 'viewer-shelf'; column.appendChild(shelf);
            const attr = document.getElementById('overlay-attr');
            const host = document.createElement('aside'); host.id = 'attr-host'; host.setAttribute('aria-label', 'ファイル属性');
            host.innerHTML = '<div class="attr-heading"><strong>属性</strong><button type="button" id="attr-close">閉じる</button></div>';
            pane.appendChild(host); host.appendChild(attr);
            const close = document.getElementById('attr-close');
            close.addEventListener('click', () => {
              document.getElementById('attr-toggle-btn').click();
              const trigger = document.getElementById('attr-toggle-btn');
              (trigger.getClientRects().length ? trigger : document.getElementById('tb-more')).focus();
            });
            close.addEventListener('keydown', e => { if (e.key === ' ' || e.key === 'Enter') e.stopPropagation(); });
            host.addEventListener('keydown', e => {
              if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close.click(); }
            });
            const controls = document.createElement('div'); controls.id = 'tree-controls';
            document.getElementById('sidebar').prepend(controls);
            const searchGroup = document.getElementById('tb-search').closest('.tb-group');
            const modeGroup = document.getElementById('tb-mode-group').closest('.tb-group');
            const entry = document.createElement('button'); entry.type = 'button'; entry.className = 'tb-btn';
            entry.id = 'tb-search-entry'; entry.textContent = '名前で検索'; entry.title = 'ツリーを開いて名前で検索 ( / )';
            const entryGroup = document.createElement('div'); entryGroup.className = 'tb-group';
            searchGroup.before(entryGroup); entryGroup.appendChild(entry);
            controls.append(modeGroup, searchGroup);
            controls.addEventListener('keydown', e => {
              if (e.target.tagName === 'BUTTON' && (e.key === ' ' || e.key === 'Enter')) e.stopPropagation();
            });
            entry.addEventListener('click', () => TouchUI.openSearch());
            entry.addEventListener('keydown', e => { if (e.key === ' ' || e.key === 'Enter') e.stopPropagation(); });
            const row = document.createElement('div'); row.className = 'set-row';
            row.innerHTML = '<span class="set-label">閲覧領域の配置</span><div class="set-value">' +
              '<label><input type="checkbox" id="layout-pin-attr">属性を右側に固定 (広い画面のみ)</label>' +
              '<label><input type="checkbox" id="layout-bottom-dock">操作盤を内容の外の下端に置く</label>' +
              '<span class="set-note">未選択の場合は内容に重ねて表示します。右側固定は、ツリーを除いた幅が900px以上のときに適用します。</span></div>';
            document.getElementById('settings-pop').appendChild(row);
            const pin = document.getElementById('layout-pin-attr'), bottom = document.getElementById('layout-bottom-dock');
            for (const input of [pin, bottom]) {
              try { input.checked = localStorage.getItem('edeliv-' + input.id) === '1'; } catch (e) {}
              input.addEventListener('change', () => {
                try { localStorage.setItem('edeliv-' + input.id, input.checked ? '1' : '0'); } catch (e) {}
                apply();
              });
            }
            const tools = ['page-bar', 'text-tools', 'view-dock'].map(id => document.getElementById(id));
            const apply = () => {
              // object-fitの基準寸法が変わっても、自由拡大した写真の実倍率と中心を保つ。
              const imageState = AppState.imgState;
              const keepImage = currentViewKind() === 'image' && imageState && !imageState.fit;
              const imageWidth = keepImage ? ImageView.renderedSize().w : 0;
              const shown = attr.classList.contains('show');
              // 非表示になる直前の横幅を使い、固定状態の往復で判定が揺れないようにする。
              const available = column.clientWidth + (host.parentElement === workspace && !host.hidden ? host.offsetWidth : 0);
              host.hidden = !shown;
              document.getElementById('attr-toggle-btn').setAttribute('aria-expanded', String(shown));
              const pinned = pin.checked && !TouchUI.drawer && available >= 900;
              const target = pinned ? workspace : pane;
              let changed = false;
              if (host.parentElement !== target) { target.appendChild(host); changed = true; }
              const toolTarget = bottom.checked ? shelf : pane;
              for (const tool of tools) if (tool.parentElement !== toolTarget) { toolTarget.appendChild(tool); changed = true; }
              if (imageWidth > 0) {
                const width = ImageView.renderedSize().w;
                if (width > 0 && Math.abs(width - imageWidth) > 0.01) {
                  imageState.scale *= imageWidth / width;
                  ImageView.apply();
                }
              }
              const key = [shown, pinned, bottom.checked].join('/');
              if (changed || TouchUI.layoutKey !== key) { TouchUI.closeZoomMenu?.(); TouchUI.layoutKey = key; TouchUI.relayout(); }
            };
            new MutationObserver(apply).observe(attr, { attributes: true, attributeFilter: ['class'] });
            let scheduled = false;
            const schedule = () => { if (!scheduled) { scheduled = true; requestAnimationFrame(() => { scheduled = false; apply(); }); } };
            if (window.ResizeObserver) { const observer = new ResizeObserver(schedule); observer.observe(workspace); observer.observe(column); }
            window.addEventListener('resize', schedule);
            apply();
          },
          // 0.231: リサイズ、ボタン倍率、実際の折り返しから整理段階を決める。
          initPhase2() {
            const tb = document.getElementById('toolbar');
            const pane = document.getElementById('content-pane');
            let frame = 0;
            const fit = () => {
              frame = 0;
              if (!tb.clientWidth) return;
              tb.classList.remove('toolbar-compact', 'toolbar-small', 'toolbar-tiny');
              const overflow = () => {
                const groups = Array.from(tb.children).filter(el => el.getBoundingClientRect().width > 0);
                return tb.scrollWidth > tb.clientWidth + 1 || groups.some(el =>
                  el.getBoundingClientRect().top > groups[0].getBoundingClientRect().top + 4);
              };
              if (overflow()) tb.classList.add('toolbar-compact');
              if (overflow()) tb.classList.add('toolbar-small');
              if (overflow()) tb.classList.add('toolbar-tiny');
              const scale = parseFloat(getComputedStyle(tb).getPropertyValue('--tb-scale')) || 1;
              pane.classList.toggle('controls-narrow', pane.clientWidth < 720 * scale);
            };
            const schedule = () => { if (!frame) frame = requestAnimationFrame(fit); };
            if (window.ResizeObserver) {
              const observer = new ResizeObserver(schedule);
              observer.observe(tb); observer.observe(pane);
            }
            new MutationObserver(schedule).observe(tb, { attributes: true, attributeFilter: ['style'] });
            window.addEventListener('resize', schedule);
            document.getElementById('search-reset').addEventListener('click', () => {
              document.getElementById('tb-search-clear').click();
              const entry = document.getElementById('tb-search-entry');
              if (entry) entry.focus();
            });
            document.getElementById('search-show-results').addEventListener('click', () => {
              if (TouchUI.drawer) TouchUI.setDrawerOpen(true);
              else if (document.body.classList.contains('tree-hidden')) TouchUI.toggleTree();
              document.getElementById('file-tree').focus();
            });
            for (const id of ['search-reset', 'search-show-results']) {
              document.getElementById(id).addEventListener('keydown', e => {
                if (e.key === ' ' || e.key === 'Enter') e.stopPropagation();
              });
            }
            schedule();
          },
          updateSearchState() {
            const state = document.getElementById('search-state');
            const query = TreeView.filterText;
            state.hidden = !query;
            if (!query) return;
            const count = TreeView.searchHits || 0;
            const current = AppState.files[AppState.currentIndex];
            const nodeIndex = current && TreeView.idIndex.get(current.id);
            const excluded = current && (nodeIndex === undefined || !TreeView.nodes[nodeIndex].match);
            const label = '「' + document.getElementById('tb-search').value.trim() + '」' +
              (count ? ' ファイル一致 ' + count + ' 件' : ' 一致するファイルはありません') +
              (excluded ? '。表示中の項目は検索結果の対象外です。' : '');
            const text = document.getElementById('search-state-text');
            if (text.textContent !== label) text.textContent = label;
          },
          // -----------------------------------------------------------------------------------------------
          // ツールバーの整理
          arrangeToolbar() {
            const dock = document.getElementById('view-dock');
            const pop = document.getElementById('settings-pop');
            const groupOf = id => { const el = document.getElementById(id); return el ? el.closest('.tb-group') : null; };
            // 右下の操作盤: サムネイルの列数 / 拡大縮小・合わせ方 / PDF の表示方式 / レイヤ
            const cols = groupOf('tb-cols-dec');
            const zoom = groupOf('tb-fit-both');
            const pdf = document.getElementById('tb-pdf-mode');
            const layerBtn = document.getElementById('layer-toggle-btn');
            const layer = document.createElement('div');
            layer.className = 'tb-group';
            layer.id = 'dock-layer';
            if (layerBtn) layer.appendChild(layerBtn);
            if (cols) { cols.id = 'dock-cols'; dock.appendChild(cols); }
            if (zoom) { zoom.id = 'dock-zoom'; dock.appendChild(zoom); }
            if (pdf) dock.appendChild(pdf);
            dock.appendChild(layer);
            // 設定: 背景色 / ホイールの向き / ツールバーの大きさ / 共通キー優先
            const row = (label, node, note) => {
              if (!node) return;
              const r = document.createElement('div');
              r.className = 'set-row';
              const l = document.createElement('span');
              l.className = 'set-label';
              l.textContent = label;
              r.appendChild(l);
              const v = document.createElement('div');
              v.className = 'set-value';
              v.appendChild(node);
              if (note) { const n = document.createElement('span'); n.className = 'set-note'; n.textContent = note; v.appendChild(n); }
              r.appendChild(v);
              pop.appendChild(r);
            };
            row('右側の背景', groupOf('tb-bg-white'), '白・黒・システム。システムは Windows のダーク・ライトの設定に合わせます');
            const wheel = groupOf('tb-wheel-zoom-dir');
            row('ホイールの向き', wheel, 'ボタンを押すと、拡大と縮小の向きが入れ替わります');
            const size = document.querySelector('#statusbar .sb-size');
            if (size) {
              // 見出しの「ツールバー」は行の見出しと重なるので、選択欄だけを移す
              const sel = document.getElementById('sb-toolbar-size');
              size.remove();
              const g = document.createElement('div');
              g.className = 'tb-group';
              if (sel) g.appendChild(sel);
              row('ボタンの大きさ', g, '上のツールバーと右下の操作盤のボタンをまとめて変えます');
            }
            const keyBox = document.getElementById('pdf-key-priority');
            const keyLabel = keyBox ? keyBox.closest('label') : null;
            if (keyLabel) {
              const g = document.createElement('div');
              g.className = 'tb-group';
              g.appendChild(keyLabel);
              row('標準PDF', g, 'ON にすると、標準PDFの表示をクリックしたあとも ← → などのキーでファイルを送れます。PDF の中の検索・文字の選択を使うときは OFF にしてください');
            }
            // 空になったツールバーの区切りを消す
            document.querySelectorAll('#toolbar > .tb-group').forEach(g => { if (!g.children.length) g.remove(); });
            const btn = document.getElementById('tb-settings');
            const close = () => { pop.hidden = true; btn.classList.remove('active'); btn.setAttribute('aria-expanded', 'false'); };
            // 【追加 0.204】右上の × でも閉じる
            const x = document.getElementById('settings-close');
            if (x) x.addEventListener('click', () => { close(); btn.focus(); });
            btn.addEventListener('click', (e) => {
              e.stopPropagation();
              const open = pop.hidden;
              pop.hidden = !open;
              btn.classList.toggle('active', open);
              btn.setAttribute('aria-expanded', String(open));
            });
            document.addEventListener('pointerdown', (e) => {
              if (!pop.hidden && !e.target.closest('#settings-pop') && !e.target.closest('#tb-settings')) close();
            });
            document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !pop.hidden) { close(); btn.focus(); e.stopPropagation(); } }, true);
          },
          // -----------------------------------------------------------------------------------------------
          // 【追加 0.202】右下の操作盤に足すもの (UI改善提案_0199 の 5.2・5.3・6.1・10)
          //   ・ファイルの位置「ファイル 12 / 84」と前 / 次
          //   ・今の合わせ方と倍率「全体 · 83%」。押すと合わせ方と倍率を選べる
          //   ・サムネイルの列数のボタンを「小さく / 大きく」に (＋で小さくなるのが分かりにくかった)
          //   ・PDF の表示方式のボタンに目的を書く
          // あわせて ⚙ の設定に「ファイルを送る範囲」を足し、ツールバーに「開く」を置く。
          initExtras() {
            const dock = document.getElementById('view-dock');
            // ファイルの位置と前 / 次
            const fg = document.createElement('div');
            fg.className = 'tb-group';
            fg.id = 'dock-file';
            fg.innerHTML = '<button class="tb-btn" id="dock-prev" title="同じ一覧の前のファイル (←)">◀</button>' +
              '<span id="dock-filepos" class="dock-label"></span>' +
              '<button class="tb-btn" id="dock-next" title="同じ一覧の次のファイル (→)">▶</button>';
            dock.insertBefore(fg, dock.firstChild);
            document.getElementById('dock-prev').addEventListener('click', () => navPrev());
            document.getElementById('dock-next').addEventListener('click', () => navNext());
            // 合わせ方と倍率
            const out = document.getElementById('tb-zoom-out');
            if (out) {
              const rb = document.createElement('button');
              rb.className = 'tb-btn';
              rb.id = 'zoom-readout';
              rb.title = '今の合わせ方と倍率。押すと合わせ方と倍率を選べます';
              rb.setAttribute('aria-haspopup', 'menu');
              rb.setAttribute('aria-expanded', 'false');
              out.after(rb);
              const menu = document.createElement('div');
              menu.id = 'zoom-menu';
              menu.setAttribute('role', 'menu');
              menu.hidden = true;
              // 【変更 0.206】操作盤の ⛶ ⇔ ⇕ 1:1 を隠し、このメニューにまとめた (UI改善提案_0204 の 4.3)
              // 【変更 0.211】表示の種類に合う項目だけを出す (UI洗練化提案_0209 の 5)。文字のファイルは
              // 文字の大きさを選ぶ (0.206 で 1:1 を隠したため、標準の大きさへ戻す手段が無くなっていた)。
              const items = [['both', '全体に合わせる'], ['width', '幅に合わせる'], ['height', '高さに合わせる'],
                ['1', '100% (等倍)'], null, [0.5, '50%'], [2, '200%'], [4, '400%'],
                ['tstd', '標準の大きさ (15px)'], null, ['t12', '12px'], ['t18', '18px'], ['t24', '24px'],
                null, ['rl', '左へ 90° 回す'], ['rr', '右へ 90° 回す']];   // 【追加 0.213】操作盤に収まらないときだけ出す
              menu.innerHTML = items.map(it => it ? '<button type="button" role="menuitem" data-v="' + it[0] + '">' + it[1] + '</button>'
                : '<div class="zm-sep" role="separator"></div>').join('');
              // 使えない合わせ方は薄くする (元のボタンが無効なとき)
              const src = { both: 'tb-fit-both', width: 'tb-fit-width', height: 'tb-fit-height', '1': 'tb-zoom-100' };
              document.body.appendChild(menu);
              const close = () => { menu.hidden = true; rb.setAttribute('aria-expanded', 'false'); };
              TouchUI.closeZoomMenu = close;
              TouchUI.bindMenuKeys(menu, rb, close);
              let anchorRect = null;
              const position = () => {
                const r = rb.getBoundingClientRect(), margin = 8, gap = 6;
                anchorRect = r;
                const vv = window.visualViewport;
                const left = vv ? vv.offsetLeft : 0, top = vv ? vv.offsetTop : 0;
                const width = vv ? vv.width : innerWidth, height = vv ? vv.height : innerHeight;
                menu.style.maxHeight = 'none'; menu.style.maxWidth = Math.max(0, width - margin * 2) + 'px';
                const h = menu.getBoundingClientRect().height;
                const above = Math.max(0, r.top - top - margin - gap);
                const below = Math.max(0, top + height - r.bottom - margin - gap);
                const up = h <= above || (h > below && above >= below);
                menu.style.maxHeight = (up ? above : below) + 'px';
                const box = menu.getBoundingClientRect();
                menu.style.left = Math.max(left + margin, Math.min(r.right - box.width, left + width - margin - box.width)) + 'px';
                menu.style.top = (up ? Math.max(top + margin, r.top - gap - box.height) : r.bottom + gap) + 'px';
              };
              window.addEventListener('resize', close);
              window.visualViewport?.addEventListener('resize', close);
              window.visualViewport?.addEventListener('scroll', close);
              document.addEventListener('scroll', e => {
                if (menu.hidden || menu.contains(e.target) || !anchorRect) return;
                const r = rb.getBoundingClientRect();
                // 入口を表示するためのスクロール通知が遅れて届く場合は閉じない。
                if (Math.abs(r.x - anchorRect.x) > 0.5 || Math.abs(r.y - anchorRect.y) > 0.5) close();
              }, true);
              rb.addEventListener('click', (e) => {
                e.stopPropagation();
                if (menu.hidden) {
                  TouchUI.closeMoreMenu?.();
                  const z = TouchUI.zoomState() || {};
                  const text = !!z.textPx, cad = !!z.rel;
                  menu.querySelectorAll('button[data-v]').forEach(b => {
                    const v = b.getAttribute('data-v');
                    const tv = v.charAt(0) === 't';
                    const o = document.getElementById(src[v] || '');
                    b.hidden = text ? !tv : (tv || (cad && v === '1'));
                    if (v === 'rl' || v === 'rr') b.hidden = !(dock.classList.contains('rot-in-menu') && ViewCmd.rotation() !== null);
                    b.disabled = !!(o && o.disabled);
                    if (!tv && !isNaN(Number(v)) && v !== '1') b.textContent = (cad ? '全体の ' : '') + Math.round(Number(v) * 100) + '%';
                  });
                  // 区切りは、前後に見える項目があるときだけ
                  menu.querySelectorAll('.zm-sep').forEach(sp => {
                    const vis = el => { while (el && (el.hidden || el.classList.contains('zm-sep'))) el = el.nextElementSibling; return el; };
                    const prevVis = (() => { let el = sp.previousElementSibling; while (el && el.hidden) el = el.previousElementSibling; return el && !el.classList.contains('zm-sep'); })();
                    const nx = vis(sp.nextElementSibling);
                    sp.hidden = !(prevVis && nx && !nx.classList.contains('zm-sep'));
                  });
                }
                menu.hidden = !menu.hidden;
                rb.setAttribute('aria-expanded', String(!menu.hidden));
                if (!menu.hidden) { position(); menu.querySelector('button:not([hidden]):not(:disabled)')?.focus(); }
              });
              menu.addEventListener('click', (e) => {
                const b = e.target.closest('button[data-v]');
                if (!b || b.disabled) return;
                const v = b.getAttribute('data-v');
                if (v === 'rl' || v === 'rr') ViewCmd.rotate(v === 'rl' ? -90 : 90);   // 【追加 0.213】
                else if (v === 'both' || v === 'width' || v === 'height') ViewCmd.fit(v);
                else if (v === 'tstd') TextView.actual();
                else if (v.charAt(0) === 't') { TextView.size = Number(v.slice(1)); TextView.save(); TextView.applyStyle(); }
                else {
                  const z = TouchUI.zoomState();
                  if (z && z.scale > 0) ViewCmd.zoom(Number(v) / z.scale);
                }
                close();
                if (TouchUI.visibleControl(rb)) rb.focus();
                TouchUI.updateReadout();
              });
              document.addEventListener('pointerdown', (e) => {
                if (!menu.hidden && !e.target.closest('#zoom-menu') && !e.target.closest('#zoom-readout')) close();
              });
              document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !menu.hidden) { close(); rb.focus(); e.preventDefault(); e.stopPropagation(); } }, true);
              // 倍率はホイール・指・キーなど色々な所で変わるので、見えている間だけ少しずつ見直す
              setInterval(() => { if (!document.hidden) { TouchUI.updateReadout(); TouchUI.updateRot(); } }, 250);
            }
            // サムネイルの大きさ: 「小さく」(列を増やす) を左、「大きく」(列を減らす) を右に
            const dec = document.getElementById('tb-cols-dec'), inc = document.getElementById('tb-cols-inc');
            if (dec && inc) {
              inc.textContent = '小さく';
              inc.title = 'サムネイルを小さくする (1 行に並ぶ枚数が増える)';
              dec.textContent = '大きく';
              dec.title = 'サムネイルを大きくする (1 行に並ぶ枚数が減る)';
              const g = dec.parentElement;
              g.insertBefore(inc, g.firstChild);
              g.appendChild(dec);
              g.title = 'サムネイルの大きさ';
            }
            // PDF の表示方式に目的を書く
            const pj = document.getElementById('tb-pdf-js'), pn = document.getElementById('tb-pdf-native');
            // 【変更 0.206】括弧の部分は指の画面では隠す (操作盤を 1 段に収めるため。titleに全文がある)
            if (pj) pj.innerHTML = '見る<span class="pdf-eng">(PDFium)</span>';
            if (pn) pn.innerHTML = '検索・印刷<span class="pdf-eng">(標準)</span>';
            // ⚙ の設定: ファイルを送る範囲
            const pop = document.getElementById('settings-pop');
            if (pop) {
              const r = document.createElement('div');
              r.className = 'set-row';
              r.innerHTML = '<span class="set-label">ファイルを送る範囲</span><div class="set-value">' +
                '<label><input type="radio" name="nav-scope" value="folder"> 同じフォルダ (分類表示では同じ分類) のファイルだけ</label>' +
                '<label><input type="radio" name="nav-scope" value="tree"> ツリーの順 (フォルダも含む)</label>' +
                '<span class="set-note">← → ・◀ ▶ ・左右のスワイプで移る範囲です。「同じフォルダのファイルだけ」では、フォルダの最後で止まります</span></div>';
              const first = pop.querySelector('.set-row');
              pop.insertBefore(r, first || null);
              r.querySelectorAll('input[name="nav-scope"]').forEach(x => {
                x.checked = x.value === NavScope.mode;
                x.addEventListener('change', () => { if (x.checked) NavScope.set(x.value); });
              });
            }
            // 開く: 別の成果品フォルダを開くため、起動画面に戻る
            const ob = document.getElementById('tb-open');
            if (ob) ob.addEventListener('click', () => {
              if (window.confirm('別の電子成果品(電子納品物)フォルダを開くため、起動画面に戻ります。よろしいですか？')) { AppState.leaving = true; location.reload(); }
            });
          },
          // -----------------------------------------------------------------------------------------------
          // 【追加 0.206】UI改善提案_0204 の第 1 段 (作者が「第1段まで」を選んだ)
          //   ・⚙ 設定と印刷のパネルを、ツールバーの実際の下端の下に出す (--tb-bottom)。
          //     指の画面でツールバーが 2 段になると、設定が 2 段目に重なっていた。
          //   ・指で操作する画面では、使う頻度の低いボタン (ルート・属性・信憑性確認・全画面・印刷・?) を
          //     「…」の「その他」メニューへ移し、ツールバーを 1 段に収める。幅 900px 以下では
          //     分類 / フォルダもここへ。元のボタンは隠すだけで、メニューは元のボタンを押す。
          //     マウスの画面は今の並びのまま (CSS の pointer: coarse のときだけ)。
          initPhase1() {
            const root = document.documentElement;
            const tb = document.getElementById('toolbar');
            const setBottom = () => {
              const r = tb.getBoundingClientRect();
              if (r.height > 0) root.style.setProperty('--tb-bottom', Math.round(r.bottom) + 'px');
            };
            if (window.ResizeObserver) new ResizeObserver(setBottom).observe(tb);
            window.addEventListener('resize', setBottom);
            setBottom();
            // 「その他」
            const set = document.getElementById('tb-settings');
            if (!set) return;
            const more = document.createElement('button');
            more.className = 'tb-btn';
            more.id = 'tb-more';
            more.textContent = '…';
            more.title = 'その他の操作';
            more.setAttribute('aria-label', 'その他の操作');
            more.setAttribute('aria-haspopup', 'menu');
            more.setAttribute('aria-expanded', 'false');
            more.setAttribute('aria-controls', 'more-pop');
            set.after(more);
            const pop = document.createElement('div');
            pop.id = 'more-pop';
            pop.setAttribute('role', 'menu');
            pop.hidden = true;
            // 【変更 0.211】見出しでまとめた (UI洗練化提案_0209 の 3)
            const items = ['表示', ['tb-mode-group', '分類で表示', 'mode'], ['tb-mode-folder', 'フォルダで表示', 'mode'],
              ['fullscreen-btn', '全画面', 'fs'], '場所', ['tb-root', 'ルートへ'], ['tb-up', '1階層上へ'],
              ['btn-back', '閲覧履歴を戻る'], ['btn-forward', '閲覧履歴を進む'],
              '確認・出力', ['attr-toggle-btn', '属性', 'toggle'], ['tb-auth', '信憑性確認'], ['tb-print', '印刷'],
              'アプリ', ['tb-open', '別の成果品を開く'], ['tb-help', 'ヘルプ(キー操作)']];
            pop.innerHTML = items.map(it => typeof it === 'string'
              ? '<div class="mp-head" role="presentation">' + it + '</div>'
              : '<button type="button" role="menuitem" data-for="' + it[0] + '" data-kind="' + (it[2] || '') + '">' + it[1] + '</button>').join('');
            document.body.appendChild(pop);
            // ツールバーから全部「その他」へ移るまとまりは、区切りごと隠す
            const moved = new Set(['tb-root', 'attr-toggle-btn', 'tb-auth', 'fullscreen-btn', 'tb-print', 'tb-help']);
            document.querySelectorAll('#toolbar > .tb-group').forEach(g => {
              const kids = Array.from(g.children);
              if (kids.length && kids.every(k => moved.has(k.id))) g.classList.add('more-only');
            });
            const close = () => { pop.hidden = true; more.classList.remove('active'); more.setAttribute('aria-expanded', 'false'); };
            TouchUI.closeMoreMenu = close;
            TouchUI.bindMenuKeys(pop, more, close);
            const open = () => {
              TouchUI.closeZoomMenu?.();
              pop.querySelectorAll('button[data-for]').forEach(b => {
                const o = document.getElementById(b.getAttribute('data-for'));
                if (!o) { b.hidden = true; return; }
                b.hidden = TouchUI.visibleControl(o);
                b.disabled = !!o.disabled;
                const k = b.getAttribute('data-kind');
                if (k === 'mode' || k === 'toggle') b.setAttribute('aria-pressed', String(o.classList.contains('active')));
                else if (k === 'fs') b.setAttribute('aria-pressed', String(!!document.fullscreenElement));
              });
              pop.querySelectorAll('.mp-head').forEach(head => {
                let next = head.nextElementSibling, any = false;
                while (next && !next.classList.contains('mp-head')) { if (!next.hidden) any = true; next = next.nextElementSibling; }
                head.hidden = !any;
              });
              pop.hidden = false;
              more.classList.add('active');
              more.setAttribute('aria-expanded', 'true');
              const first = pop.querySelector('button:not([hidden]):not(:disabled)');
              if (first) first.focus();
            };
            more.addEventListener('click', (e) => { e.stopPropagation(); if (pop.hidden) open(); else close(); });
            pop.addEventListener('click', (e) => {
              const b = e.target.closest('button[data-for]');
              if (!b || b.disabled) return;
              close();
              more.focus();
              const o = document.getElementById(b.getAttribute('data-for'));
              if (o) o.click();
            });
            document.addEventListener('pointerdown', (e) => {
              if (!pop.hidden && !e.target.closest('#more-pop') && !e.target.closest('#tb-more')) close();
            });
            document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !pop.hidden) { close(); more.focus(); e.stopPropagation(); } }, true);
          },
          // -----------------------------------------------------------------------------------------------
          // 【追加 0.210】見た目の洗練 (UIの洗練化_0209)。CSS は [CSS] 10。
          //   ・ヘルプの中身を .help-body に包み、見出しと × を残して中だけを送る
          //   ・⚙ を線画のアイコンに
          //   ・操作盤の高さを --dock-h に入れ、ページ送り・文字の切替をその真上に置く
          initPolish() {
            const card = document.querySelector('#overlay-help .help-card');
            if (card && !card.querySelector('.help-body')) {
              const body = document.createElement('div');
              body.className = 'help-body';
              Array.from(card.children).forEach(el => {
                if (el.tagName !== 'H2' && !el.classList.contains('help-close')) body.appendChild(el);
              });
              card.appendChild(body);
            }
            const set = document.getElementById('tb-settings');
            if (set) { set.innerHTML = Icons.html('gear'); set.setAttribute('aria-label', '設定'); }
            const dock = document.getElementById('view-dock');
            if (dock && window.ResizeObserver) {
              const root = document.documentElement;
              new ResizeObserver(() => {
                const h = dock.hidden ? 0 : Math.round(dock.getBoundingClientRect().height);
                if (h > 0) root.style.setProperty('--dock-h', h + 'px');
              }).observe(dock);
            }
          },
          // 今の表示の倍率。{ scale: 1 = 100%, mode: 'both'|'width'|'height'|null }。出せないときは null。
          zoomState() {
            const s = PdfPane.session;
            if (s && s.pdf) return { scale: s.scale, mode: s.fitMode || null };
            const kind = currentViewKind();
            if (kind === 'image') {
              const r = ImageView.renderedSize(), el = ImageView.el;
              const nw = el.naturalWidth;
              if (!nw || !r.w) return null;
              const st = AppState.imgState, k = r.w / nw;
              const near = (a, b) => Math.abs(a - b) < 0.005 * Math.max(1, b);
              let mode = null;
              // 【変更 0.213】回しているときも、回したあとの見た目で合わせ方を判定する
              if (near(st.scale, ImageView.fitScale('both'))) mode = 'both';
              else if (near(st.scale, ImageView.fitScale('width'))) mode = 'width';
              else if (near(st.scale, ImageView.fitScale('height'))) mode = 'height';
              return { scale: k * st.scale, mode };
            }
            if (kind === 'cad') {
              const r = window.currentCadRenderer;
              if (!r || !r.doc || !r.view) return null;
              const mode = r.fitScale && Math.abs(r.view.scale / r.fitScale - 1) < 0.01 ? 'both' : null;
              // 【変更 0.211】図面の倍率は「全体に合わせた大きさ」を 100% として出す (画面の画素あたりの
              // 図面の単位では、人が読んで意味の分かる数にならなかった)。UI洗練化提案_0209 の 5
              if (r.fitScale > 0) return { scale: r.view.scale / r.fitScale, mode, rel: true };
              return { scale: r.view.scale, mode };
            }
            // 【追加 0.211】文字のファイル: 表 (CSV) は Excel と同じ倍率、文字は文字の大きさ (px)
            if (kind === 'text' && TextView.mode !== 'table') {
              return { scale: TextView.size / 15, mode: null, textPx: TextView.size };
            }
            if (kind === 'office' || kind === 'text') {
              const lib = OfficeView.lib;
              let z = null;
              if (lib) { try { z = lib.viewer.getScale(); } catch (e) {} } else if (OfficeView.content) z = OfficeView.zoom;
              return (typeof z === 'number' && z > 0) ? { scale: z, mode: null } : null;
            }
            return null;
          },
          updateReadout() {
            const rb = document.getElementById('zoom-readout');
            if (!rb) return;
            const g = document.getElementById('dock-zoom');
            if (g && g.hidden) return;
            const z = TouchUI.zoomState();
            let t = '';
            if (z) {
              const p = z.scale * 100;
              const pct = (p < 10 ? p.toFixed(1) : String(Math.round(p))) + '%';
              const name = { both: '全体', width: '幅', height: '高さ' }[z.mode];
              if (z.textPx) t = '文字 ' + z.textPx + 'px';            // 【追加 0.211】
              else if (z.rel) t = z.mode === 'both' ? '全体' : '全体の ' + pct;   // 【追加 0.211】図面
              else t = name ? name + ' · ' + pct : pct;
            }
            rb.hidden = !t;
            if (t) t += ' ▾';
            if (rb.textContent !== t) rb.textContent = t;
          },
          // 【追加 0.213】表示の回転のボタン (操作盤の倍率の右)。写真・画像・図面・PDF (PDFium) のときだけ出す。
          // 狭い画面で操作盤が 2 段に折り返すときは、ボタンを隠して倍率のメニューの中に出す (rot-in-menu)。
          initRotate() {
            const dock = document.getElementById('view-dock');
            if (!dock) return;
            const g = document.createElement('div');
            g.className = 'tb-group';
            g.id = 'dock-rot';
            g.hidden = true;
            g.innerHTML = '<button type="button" class="tb-btn" id="dock-rotl" title="左へ 90 度回す (Shift+R)">' + Icons.html('rotl', '左へ回す') + '</button>' +
              '<span class="dock-label" id="dock-rotdeg" hidden></span>' +
              '<button type="button" class="tb-btn" id="dock-rotr" title="右へ 90 度回す (R)">' + Icons.html('rotr', '右へ回す') + '</button>';
            const zoom = document.getElementById('dock-zoom');
            if (zoom && zoom.parentNode === dock) zoom.after(g); else dock.appendChild(g);
            document.getElementById('dock-rotl').addEventListener('click', () => ViewCmd.rotate(-90));
            document.getElementById('dock-rotr').addEventListener('click', () => ViewCmd.rotate(90));
          },
          updateRot() {
            const g = document.getElementById('dock-rot');
            if (!g) return;
            const dock = document.getElementById('view-dock');
            const tools = document.getElementById('dock-tools') || dock;
            const deg = ViewCmd.rotation();
            const on = deg !== null;
            if (g.hidden === on) g.hidden = !on;
            const lab = document.getElementById('dock-rotdeg');
            const t = on && deg ? deg + '°' : '';
            if (lab.textContent !== t) lab.textContent = t;
            if (lab.hidden !== !t) lab.hidden = !t;
            const title = t ? '表示を ' + t + ' 回しています (ファイルは変わりません)' : '';
            if (g.title !== title) g.title = title;
            // 操作盤が折り返して 2 段になるなら、倍率のメニューへ移す
            // 【変更 0.216】判定は、操作盤の置き場所の幅・見えている部品・文字が変わったときだけにする。
            // 0.215 までは 250 ms ごとに class を外して付け直し、何もしていない間も配置を計算し直していた
            // (コードレビュー_0213 の N4)。
            const host = tools;
            // 【変更 0.217】操作部の大きさ (⚙ の設定、--tb-scale) と指の画面かどうかも含める。0.216 は含めず、
            // 大きさを 200% などに変えて回転ボタンが 2 段目に折り返しても、メニューへ移さなかった
            // (外部のコードレビュー_0216 の R2)。
            const coarse = (TouchUI._coarseMq || (TouchUI._coarseMq = window.matchMedia ? window.matchMedia('(pointer: coarse)') : null));
            const sig = on + '|' + dock.hidden + '|' + (host ? host.clientWidth : 0) + '|' +
              ToolbarSize.current + '|' + (coarse && coarse.matches ? 1 : 0) + '|' +
              Array.from(tools.children).map(c => c.hidden ? 0 : 1).join('') + '|' + tools.textContent;
            if (sig === TouchUI._rotSig) return;
            TouchUI._rotSig = sig;
            dock.classList.remove('rot-in-menu');
            if (on && !dock.hidden) {
              const children = Array.from(tools.children).filter(c => !c.hidden && getComputedStyle(c).display !== 'none');
              const gap = parseFloat(getComputedStyle(tools).columnGap) || 0;
              const needed = children.reduce((sum, c) => sum + c.getBoundingClientRect().width, 0) + Math.max(0, children.length - 1) * gap;
              if (needed > tools.clientWidth + 1 && TouchUI.visibleControl(document.getElementById('zoom-readout'))) dock.classList.add('rot-in-menu');
            }
          },
          updateFilePos() {
            const g = document.getElementById('dock-file');
            if (!g) return false;
            const pos = NavScope.position();
            const on = !!AppState.files[AppState.currentIndex];
            g.hidden = !on;
            if (on) {
              const grouped = TreeMode.current === 'group';
              const label = pos ? (grouped ? '分類内 ' : 'フォルダ内 ') + pos.i + ' / ' + pos.n : 'ツリー順';
              const descriptionText = label + (TreeView.filterText ? ' (絞込中)' : '');
              const labelEl = document.getElementById('dock-filepos');
              labelEl.textContent = label; labelEl.title = descriptionText;
              g.setAttribute('role', 'group'); g.setAttribute('aria-label', descriptionText);
              document.getElementById('dock-prev').disabled = !hasPrevFile();
              document.getElementById('dock-next').disabled = !hasNextFile();
              for (const [dir, word, key] of [['prev', '前', '←'], ['next', '次', '→']]) {
                const description = pos ? '同じ' + (grouped ? '分類' : 'フォルダ') + 'の' + word + 'のファイル' : 'ツリー順の' + word + 'の項目（フォルダを含む）';
                for (const id of ['dock-' + dir, 'nav-' + dir]) {
                  const button = document.getElementById(id);
                  if (button) {
                    button.title = description + ' (' + key + ')';
                    button.setAttribute('aria-label', description);
                  }
                }
              }
            }
            return on;
          },
          // 選択や表示が変わったとき (updateNavState の末尾から呼ぶ)
          refresh() {
            if (TouchUI._menuIndex !== AppState.currentIndex) { TouchUI.closeZoomMenu?.(); TouchUI._menuIndex = AppState.currentIndex; }
            TouchUI.updateSearchState();
            const kind = currentViewKind();
            document.body.classList.toggle('view-gallery', kind === 'gallery');   // 【追加 0.210】端の ◀ ▶ を一覧で隠す
            const zoomBtn = document.getElementById('tb-fit-both');
            const show = (id, on) => { const el = document.getElementById(id); if (el) el.hidden = !on; };
            show('dock-cols', kind === 'gallery');
            show('dock-zoom', !!(zoomBtn && !zoomBtn.disabled));
            show('dock-layer', LayerPanel.available());   // 【変更 0.195】レイヤー化工事写真も
            TouchUI.updateFilePos();    // 【追加 0.202】
            TouchUI.updateReadout();    // 【追加 0.202】
            TouchUI.updateRot();        // 【追加 0.213】
            const dock = document.getElementById('view-dock');
            const tools = document.getElementById('dock-tools');
            const anyTools = Array.from((tools || dock).children).some(c => !c.hidden && getComputedStyle(c).display !== 'none');
            if (tools) tools.hidden = !anyTools;
            const any = anyTools || !document.getElementById('dock-file').hidden;
            dock.hidden = !any;
            if (!TouchUI.visibleControl(document.getElementById('zoom-readout'))) TouchUI.closeZoomMenu?.();
            TouchUI.updateCrumbs();
            // 引き出し式のツリーは、何かを選んだら引っ込める (選んだものが見えるように)。
            // フォルダを開くだけ (▶) なら選択は変わらないので、出したまま。
            // 読み込んだ直後の最初の選択 (ルート) では引っ込めない。
            if (AppState.currentIndex !== TouchUI.lastIndex) {
              const first = TouchUI.lastIndex === -1;
              TouchUI.lastIndex = AppState.currentIndex;
              if (TouchUI.drawer && !first) TouchUI.setDrawerOpen(false);
            }
          },
          // -----------------------------------------------------------------------------------------------
          // ツリーの表示 / 非表示と引き出し式
          initTree() {
            const mq = window.matchMedia ? window.matchMedia(TouchUI.DRAWER_MQ) : null;
            let hidden = false;
            try { hidden = localStorage.getItem(TouchUI.TREE_KEY) === '1'; } catch (e) {}
            document.body.classList.toggle('tree-hidden', hidden);
            const applyMode = (initial) => {
              TouchUI.drawer = !!(mq && mq.matches);
              document.body.classList.toggle('tree-drawer', TouchUI.drawer);
              // 引き出し式になった最初は、ツリーを出しておく (何も選べない画面にしない)
              if (TouchUI.drawer && initial) document.body.classList.add('tree-open');
              if (!TouchUI.drawer) document.body.classList.remove('tree-open');
              TouchUI.syncTreeButton();
              if (!initial) TouchUI.relayout();
            };
            applyMode(true);
            if (mq) {
              if (mq.addEventListener) mq.addEventListener('change', () => applyMode(false));
              else if (mq.addListener) mq.addListener(() => applyMode(false));
            }
            document.getElementById('tb-tree').addEventListener('click', () => TouchUI.toggleTree());
            document.getElementById('tree-backdrop').addEventListener('click', () => TouchUI.setDrawerOpen(false));
          },
          toggleTree() {
            if (TouchUI.drawer) { TouchUI.setDrawerOpen(!document.body.classList.contains('tree-open')); return; }
            const hidden = !document.body.classList.contains('tree-hidden');
            document.body.classList.toggle('tree-hidden', hidden);
            try { localStorage.setItem(TouchUI.TREE_KEY, hidden ? '1' : '0'); } catch (e) {}
            TouchUI.syncTreeButton();
            TouchUI.relayout();
          },
          setDrawerOpen(open) {
            document.body.classList.toggle('tree-open', !!open);
            TouchUI.syncTreeButton();
          },
          syncTreeButton() {
            const b = document.getElementById('tb-tree');
            if (!b) return;
            const shown = TouchUI.drawer ? document.body.classList.contains('tree-open')
              : !document.body.classList.contains('tree-hidden');
            b.classList.toggle('active', shown);
            b.setAttribute('aria-pressed', String(shown));
          },
          // 右側の幅が変わったことを、図面・サムネイル・PDF に知らせる
          relayout() {
            requestAnimationFrame(() => {
              window.dispatchEvent(new Event('resize'));
              try { Gallery.reflow(); } catch (e) {}
            });
          },
          // -----------------------------------------------------------------------------------------------
          // パンくず
          initCrumbs() {
            document.getElementById('crumbs').addEventListener('click', (e) => {
              if (e.target.closest('#crumb-list')) { goUp(); return; }   // 【追加 0.211】一覧へ
              const b = e.target.closest('button[data-id]');
              if (b) goToId(b.getAttribute('data-id'));
            });
          },
          updateCrumbs() {
            const host = document.getElementById('crumbs');
            if (!host) return;
            const f = AppState.files[AppState.currentIndex];
            if (!f) { host.textContent = ''; return; }
            const chain = [];
            let id = f.id, guard = 0;
            while (id && guard++ < 200) { chain.unshift(id); id = parentFolderId(id); }
            const label = (nid) => {
              const idx = AppState.fileIdMap.has(nid) ? AppState.fileIdMap.get(nid) : -1;
              const d = idx >= 0 ? AppState.files[idx] : null;
              return StatusBar._label(nid) || (d && d.name) || nid;
            };
            const parts = chain.map((nid, i) => {
              const last = i === chain.length - 1;
              const t = escapeHtml(label(nid));
              return last ? '<span class="crumb-cur" aria-current="location">' + t + '</span>'
                : '<button type="button" class="crumb" data-id="' + escapeHtml(nid) + '">' + t + '</button>';
            });
            host.innerHTML = parts.join('<span class="crumb-sep" aria-hidden="true">›</span>') +
              // 【追加 0.211】ファイルを見ているときは「一覧へ」(このファイルのある一覧に戻る。位置は保たれる)
              (f.type !== 'folder' && parentFolderId(f.id)
                ? '<button type="button" class="crumb-list" id="crumb-list" title="このファイルのある一覧へ戻る (Backspace)">一覧へ</button>' : '');
            host.scrollLeft = host.scrollWidth;   // 長いときは、今いる場所 (右端) を見せる
          },
          // -----------------------------------------------------------------------------------------------
          // ツリーとの境目: マウスの処理 (mousedown 等) はそのまま。指は Pointer Events で受ける。
          // ダブルクリック・ダブルタップでツリーを畳む / 戻す。
          initResizer() {
            const rz = document.getElementById('resizer-h');
            const side = document.getElementById('sidebar');
            let drag = null, lastTap = 0;
            rz.addEventListener('dblclick', () => TouchUI.toggleTree());
            rz.addEventListener('pointerdown', (e) => {
              if (e.pointerType !== 'touch') return;
              e.preventDefault();
              const now = Date.now();
              if (now - lastTap < 350) { lastTap = 0; TouchUI.toggleTree(); return; }
              lastTap = now;
              drag = { id: e.pointerId, x: e.clientX, w: side.offsetWidth };
              rz.setPointerCapture(e.pointerId);
              rz.classList.add('is-dragging');
            });
            rz.addEventListener('pointermove', (e) => {
              if (!drag || drag.id !== e.pointerId) return;
              const max = Math.max(240, window.innerWidth - 260);
              side.style.width = Math.min(max, Math.max(160, drag.w + e.clientX - drag.x)) + 'px';
            });
            const end = (e) => {
              if (!drag || drag.id !== e.pointerId) return;
              const moved = Math.abs(e.clientX - drag.x) > 4;
              drag = null;
              rz.classList.remove('is-dragging');
              if (moved) { lastTap = 0; TouchUI.relayout(); }
            };
            rz.addEventListener('pointerup', end);
            rz.addEventListener('pointercancel', end);
          },
          // -----------------------------------------------------------------------------------------------
          // 指の操作
          attachGestures() {
            const img = document.getElementById('view-image');
            TouchUI.gesture(img, {
              ready: () => img.offsetWidth > 0 && !!img.getAttribute('src'),
              fitted: () => AppState.imgState.scale <= ImageView.fitScale('both') * 1.001,
              // 【追加 0.202】横に収まっているときだけスワイプ (はみ出していればパン)
              // 【変更 0.213】回したあとの見た目の幅で調べる
              canSwipe: () => { const v = ImageView.visualSize(); return v.w * AppState.imgState.scale <= v.cw + 1; },
              pan: (dx, dy) => { AppState.imgState.tx += dx; AppState.imgState.ty += dy; requestAnimationFrame(ImageView.apply); },
              zoomAt: (x, y, f) => {
                const r = img.parentElement.getBoundingClientRect();
                ImageView.zoomAt(x - r.left, y - r.top, f);
              },
              fit: () => ImageView.fit('both')   // 【変更 0.213】reset() だと回転まで戻るため
            });
            const cad = document.getElementById('view-cad-drawing');
            const R = () => { const r = window.currentCadRenderer; return r && r.canvas === cad && r.doc ? r : null; };
            TouchUI.gesture(cad, {
              ready: () => !!R(),
              fitted: () => { const r = R(); return !r || !r.fitScale || r.view.scale <= r.fitScale * 1.01; },
              canSwipe: () => {
                const r = R(); if (!r) return true;
                const b = r._viewBounds || r.doc.effectiveBounds();
                return r.screenSpan(b).w * r.view.scale <= cad.clientWidth + 1;   // 【変更 0.213】回した向き
              },
              pan: (dx, dy) => { const r = R(); if (r) r.panBy(dx, dy); },   // 【変更 0.213】回した向きに直して動かす
              zoomAt: (x, y, f) => {
                const r = R(); if (!r) return;
                const b = cad.getBoundingClientRect();
                r.zoomAt(x - b.left, y - b.top, f);
              },
              fit: () => { const r = R(); if (r) r.fitToScreen('both'); }
            });
            const stage = PdfPane.stage;
            const S = () => { const s = PdfPane.session; return s && s.pdf && PdfPane.current(s) ? s : null; };
            TouchUI.gesture(stage, {
              ready: () => !!S(),
              fitted: () => { const s = S(); return !s || !!s.fitMode; },
              // 【修正 0.202】0.201 までは「幅・高さ・全体のどれかに合わせているか」で判定していたので、
              // 高さに合わせて横にはみ出したページを横へ動かそうとすると、別のファイルへ移っていた。
              canSwipe: () => {
                // 【変更 0.235】canvas は表示領域いっぱいになったので、ページの幅で判定する
                const s = S();
                return !s || PdfPane.pageCssWidth(s) <= stage.clientWidth + 1;
              },
              pan: (dx, dy) => { const s = S(); if (!s) return; s.tx += dx; s.ty += dy; PdfPane.applyTransform(s); },
              zoomAt: (x, y, f) => {
                const r = stage.getBoundingClientRect();
                PdfPane.zoom(f, x - r.left - r.width / 2, y - r.top - r.height / 2);
              },
              fit: () => PdfPane.fit(PdfPane.defaultFit())
            });
          },
          // el に指の操作をつける。ad は表示ごとの受け口:
          //   ready()  … 今この表示が出ているか
          //   fitted() … 全体に合わせた倍率以下か (ダブルタップで拡大するか全体に戻すかの判定)
          //   canSwipe() … 内容が横に収まっているか (このときだけ横スワイプでファイルを送る)。
          //                無ければ fitted() で代える
          //   pan(dx, dy) / zoomAt(clientX, clientY, 倍率) / fit()
          gesture(el, ad) {
            if (!el) return;
            const pts = new Map();
            let g = null;          // 今の操作
            let lastTap = { t: 0, x: 0, y: 0 };
            const SLOP = 10, SWIPE = 70, DOUBLE_MS = 320;
            const center = () => {
              const a = Array.from(pts.values());
              return { x: (a[0].x + a[1].x) / 2, y: (a[0].y + a[1].y) / 2, d: Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y) };
            };
            const startOne = (p, lock) => ({ n: 1, sx: p.x, sy: p.y, lx: p.x, ly: p.y, t0: Date.now(), lock, moved: false });
            const resetSwipe = () => { el.style.translate = ''; };
            el.addEventListener('pointerdown', (e) => {
              if (e.pointerType !== 'touch' || !ad.ready()) return;
              e.preventDefault();
              e.stopPropagation();
              try { el.setPointerCapture(e.pointerId); } catch (err) {}
              pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
              if (pts.size === 1) {
                g = startOne({ x: e.clientX, y: e.clientY }, null);
              } else if (pts.size === 2) {
                resetSwipe();
                const c = center();
                g = { n: 2, cx: c.x, cy: c.y, d: c.d || 1 };
              }
            });
            el.addEventListener('pointermove', (e) => {
              if (e.pointerType !== 'touch' || !pts.has(e.pointerId) || !g) return;
              pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
              if (g.n === 2 && pts.size >= 2) {
                const c = center();
                if (c.d > 0 && g.d > 0) ad.zoomAt(c.x, c.y, c.d / g.d);
                ad.pan(c.x - g.cx, c.y - g.cy);
                g.cx = c.x; g.cy = c.y; g.d = c.d || g.d;
                return;
              }
              if (g.n !== 1) return;
              const dx = e.clientX - g.sx, dy = e.clientY - g.sy;
              if (!g.lock) {
                if (Math.hypot(dx, dy) < SLOP) return;
                g.moved = true;
                // 全体を見ているときの横向きの動きはスワイプ。それ以外は移動。
                const swipeOk = ad.canSwipe ? ad.canSwipe() : ad.fitted();
                g.lock = (swipeOk && Math.abs(dx) > Math.abs(dy) * 1.2) ? 'swipe' : 'pan';
                if (g.lock === 'pan') { ad.pan(dx, dy); g.lx = e.clientX; g.ly = e.clientY; return; }
              }
              if (g.lock === 'swipe') {
                // 指に少しついてくるように見せる (離すと戻る)
                el.style.translate = Math.max(-120, Math.min(120, dx * 0.4)) + 'px 0';
              } else {
                ad.pan(e.clientX - g.lx, e.clientY - g.ly);
                g.lx = e.clientX; g.ly = e.clientY;
              }
            });
            const up = (e) => {
              if (e.pointerType !== 'touch' || !pts.has(e.pointerId)) return;
              const p = pts.get(e.pointerId);
              pts.delete(e.pointerId);
              if (!g) return;
              if (g.n === 2) {
                // 2 本指から 1 本に減ったら、残った指で移動を続ける (倍率は飛ばさない)
                if (pts.size === 1) { const q = pts.values().next().value; g = startOne(q, 'pan'); g.moved = true; }
                else if (pts.size === 0) g = null;
                lastTap.t = 0;
                return;
              }
              if (pts.size > 0) return;
              const cur = g; g = null;
              if (cur.lock === 'swipe') {
                resetSwipe();
                const dx = p.x - cur.sx;
                if (e.type === 'pointerup' && Math.abs(dx) >= SWIPE) { if (dx < 0) navNext(); else navPrev(); }
                lastTap.t = 0;
                return;
              }
              if (cur.moved || e.type !== 'pointerup') { lastTap.t = 0; return; }
              // 触れて離しただけ: ダブルタップの判定
              const now = Date.now();
              if (now - lastTap.t < DOUBLE_MS && Math.hypot(p.x - lastTap.x, p.y - lastTap.y) < 40) {
                lastTap.t = 0;
                if (ad.fitted()) ad.zoomAt(p.x, p.y, 2.5); else ad.fit();
              } else {
                lastTap = { t: now, x: p.x, y: p.y };
              }
            };
            el.addEventListener('pointerup', up);
            el.addEventListener('pointercancel', up);
          }
        };

        ViewTheme.init();
        WheelZoomDir.init();
        ToolbarSize.init();   // 【追加 0.172】
        LayerPanel.init();
        Gallery.init();
        PageBar.init();
        RefStrip.init();   // 【追加 0.150】
        ImageView.init();
        initToolbar();
        // =================================================================================================
        // 【追加 0.201】印刷 (PrintUI・SvgPrintContext・CadPrint)
        //
        // 方針 (reports/印刷機能の検討_0194.md の第 1 段・第 2 段):
        //   ・ツールバーの 🖨 か Ctrl+P で印刷パネルを出し、「印刷」で Edge の印刷画面を開く。
        //   ・印刷するものは 1 つの要素 (印刷の的) に決め、その要素と祖先だけを残して
        //     ほかを印刷から外す (.pr-target / .pr-anc / .pr-hide)。画面の部品は紙に出ない。
        //   ・文字・Markdown・xls・doc (内蔵 OfficeCore)・フォルダの管理項目一覧表は、
        //     画面の HTML をそのまま印刷する (文字はくっきり、メモリーもほぼ増えない)。
        //   ・写真・TIFF は表示中の画像をそのまま用紙に合わせて出す。
        //   ・図面は SVG (線のまま) に書き出して印刷する。CadRenderer の描画コードを
        //     そのまま使い、描き先 (ctx) だけを SVG を書き出すもの (SvgPrintContext) に替える。
        //     画像にすると 50 枚で数 GB 増えるのに対し、線のままなら 0.5 GB 程度で済む (実測)。
        //   ・docx・pptx は表示中のページを印刷用の解像度で描き直す (200dpi、メモリーの
        //     少ない PC では 150dpi)。xlsx と PDFium は表示中の絵をそのまま出す。
        //   ・PDF は Edge 自身の印刷 (標準PDF) が一番きれいなので、自前では印刷しない。
        //   ・パネルを通さずに Edge のメニューから印刷されたときも、beforeprint で
        //     同じ準備を (待たずにできる範囲で) してから印刷させる。
        // =================================================================================================
        // canvas の 2D 描画命令を受け取り、SVG の文字列を組み立てる描き先。
        // CadRenderer が使う命令 (線・円弧・楕円・塗り・切り抜き・文字・変換・線種) を備える。
        // 座標は呼ばれた時点の変換行列で SVG の座標に直してから書くので、
        // 出来上がる SVG は変換の入れ子を持たない (印刷のときに一番素直に扱える)。
        class SvgPrintPath {
          // Path2D の代わり。命令を覚えておき、塗る・引くときに ctx の変換で書き出す。
          constructor() { this.ops = []; }
          moveTo(x, y) { this.ops.push(['moveTo', x, y]); }
          lineTo(x, y) { this.ops.push(['lineTo', x, y]); }
          closePath() { this.ops.push(['closePath']); }
          rect(x, y, w, h) { this.ops.push(['rect', x, y, w, h]); }
          arc(x, y, r, a0, a1, ccw) { this.ops.push(['arc', x, y, r, a0, a1, ccw]); }
          ellipse(x, y, rx, ry, rot, a0, a1, ccw) { this.ops.push(['ellipse', x, y, rx, ry, rot, a0, a1, ccw]); }
        }
        class SvgPrintContext {
          constructor(opts = {}) {
            this.mono = !!opts.mono;
            this.out = [];            // 書き出した SVG の部品
            this.defs = [];
            this.clipSeq = 0;
            this.pending = null;      // 同じ見た目の線をまとめて 1 つの path にする
            this.st = this._initState();
            this.stack = [];
            this._d = '';
            this._has = false;
            this._cx = 0; this._cy = 0; this._sx = 0; this._sy = 0;
            this._measure = null;
          }
          _initState() {
            return {
              m: [1, 0, 0, 1, 0, 0], strokeStyle: '#000000', fillStyle: '#000000', lineWidth: 1,
              dash: [], lineDashOffset: 0, globalAlpha: 1, font: '10px sans-serif',
              textAlign: 'start', textBaseline: 'alphabetic', lineCap: 'butt', lineJoin: 'miter', clips: 0
            };
          }
          // ---- 状態 (canvas と同じ名前の属性) ----
          get strokeStyle() { return this.st.strokeStyle; } set strokeStyle(v) { this.st.strokeStyle = v; }
          get fillStyle() { return this.st.fillStyle; } set fillStyle(v) { this.st.fillStyle = v; }
          get lineWidth() { return this.st.lineWidth; } set lineWidth(v) { if (v > 0 && isFinite(v)) this.st.lineWidth = v; }
          get lineDashOffset() { return this.st.lineDashOffset; } set lineDashOffset(v) { if (isFinite(v)) this.st.lineDashOffset = v; }
          get globalAlpha() { return this.st.globalAlpha; } set globalAlpha(v) { if (v >= 0 && v <= 1) this.st.globalAlpha = v; }
          get font() { return this.st.font; } set font(v) { this.st.font = v; }
          get textAlign() { return this.st.textAlign; } set textAlign(v) { this.st.textAlign = v; }
          get textBaseline() { return this.st.textBaseline; } set textBaseline(v) { this.st.textBaseline = v; }
          get lineCap() { return this.st.lineCap; } set lineCap(v) { this.st.lineCap = v; }
          get lineJoin() { return this.st.lineJoin; } set lineJoin(v) { this.st.lineJoin = v; }
          setLineDash(a) { this.st.dash = Array.isArray(a) ? a.filter(x => isFinite(x) && x >= 0) : []; }
          getLineDash() { return this.st.dash.slice(); }
          save() {
            // 【修正 0.205】積む状態は開いている切り抜きの数ごと残し、新しい状態は 0 から数える。
            // (内側の restore が外側の切り抜きまで閉じていた)
            this.stack.push(Object.assign({}, this.st, { m: this.st.m.slice(), dash: this.st.dash.slice() }));
            this.st.clips = 0;
          }
          restore() {
            if (!this.stack.length) return;
            // save の後に開いた切り抜きの <g> を閉じる
            if (this.st.clips > 0) { this._flush(); for (let i = 0; i < this.st.clips; i++) this.out.push('</g>'); }
            this.st = this.stack.pop();
          }
          // ---- 変換 ----
          setTransform(a, b, c, d, e, f) {
            if (typeof a === 'object' && a) { const o = a; a = o.a; b = o.b; c = o.c; d = o.d; e = o.e; f = o.f; }
            this.st.m = [a, b, c, d, e, f];
          }
          resetTransform() { this.st.m = [1, 0, 0, 1, 0, 0]; }
          transform(a, b, c, d, e, f) {
            const m = this.st.m;
            this.st.m = [m[0] * a + m[2] * b, m[1] * a + m[3] * b, m[0] * c + m[2] * d, m[1] * c + m[3] * d,
              m[0] * e + m[2] * f + m[4], m[1] * e + m[3] * f + m[5]];
          }
          translate(x, y) { this.transform(1, 0, 0, 1, x, y); }
          scale(x, y) { this.transform(x, 0, 0, y, 0, 0); }
          rotate(r) { const c = Math.cos(r), s = Math.sin(r); this.transform(c, s, -s, c, 0, 0); }
          _p(x, y) {
            const m = this.st.m;
            return SvgPrintContext.n(m[0] * x + m[2] * y + m[4]) + ' ' + SvgPrintContext.n(m[1] * x + m[3] * y + m[5]);
          }
          _k() { const m = this.st.m; return Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1; }
          static n(v) { return isFinite(v) ? String(Math.round(v * 100) / 100) : '0'; }
          static esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
          // ---- 経路 ----
          beginPath() { this._d = ''; this._has = false; }
          moveTo(x, y) { this._d += 'M' + this._p(x, y); this._has = true; this._cx = this._sx = x; this._cy = this._sy = y; }
          lineTo(x, y) { if (!this._has) { this.moveTo(x, y); return; } this._d += 'L' + this._p(x, y); this._cx = x; this._cy = y; }
          closePath() { if (this._has) { this._d += 'Z'; this._cx = this._sx; this._cy = this._sy; } }
          rect(x, y, w, h) { this.moveTo(x, y); this.lineTo(x + w, y); this.lineTo(x + w, y + h); this.lineTo(x, y + h); this.closePath(); }
          arc(x, y, r, a0, a1, ccw) { this.ellipse(x, y, r, r, 0, a0, a1, ccw); }
          // 円弧・楕円弧は 90° 以下に分けた 3 次ベジェにする (どんな変換の下でも形が崩れない)
          ellipse(x, y, rx, ry, rot, a0, a1, ccw) {
            if (!(rx >= 0 && ry >= 0) || !isFinite(a0) || !isFinite(a1)) return;
            const TAU = Math.PI * 2;
            let sweep;
            if (!ccw) { sweep = a1 - a0; if (sweep >= TAU) sweep = TAU; else { sweep %= TAU; if (sweep < 0) sweep += TAU; } }
            else { sweep = a0 - a1; if (sweep >= TAU) sweep = TAU; else { sweep %= TAU; if (sweep < 0) sweep += TAU; } sweep = -sweep; }
            const cr = Math.cos(rot || 0), sr = Math.sin(rot || 0);
            const P = t => { const c = Math.cos(t), s = Math.sin(t); return [x + rx * c * cr - ry * s * sr, y + rx * c * sr + ry * s * cr]; };
            const D = t => { const c = Math.cos(t), s = Math.sin(t); return [-rx * s * cr - ry * c * sr, -rx * s * sr + ry * c * cr]; };
            const p0 = P(a0);
            if (this._has) this.lineTo(p0[0], p0[1]); else this.moveTo(p0[0], p0[1]);
            if (sweep === 0) return;
            const segs = Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI / 2) - 1e-9));
            const dt = sweep / segs, k = 4 / 3 * Math.tan(dt / 4);
            let t = a0;
            for (let i = 0; i < segs; i++) {
              const t1 = t + dt, q0 = P(t), q1 = P(t1), d0 = D(t), d1 = D(t1);
              this._d += 'C' + this._p(q0[0] + k * d0[0], q0[1] + k * d0[1]) + ' ' + this._p(q1[0] - k * d1[0], q1[1] - k * d1[1]) + ' ' + this._p(q1[0], q1[1]);
              this._cx = q1[0]; this._cy = q1[1];
              t = t1;
            }
          }
          // Path2D の代わりに覚えた命令を、今の変換で書き出す
          _pathD(path) {
            if (!(path instanceof SvgPrintPath)) return this._d;
            const saveD = this._d, saveHas = this._has, sx = this._sx, sy = this._sy, cx = this._cx, cy = this._cy;
            this._d = ''; this._has = false;
            for (const op of path.ops) this[op[0]].apply(this, op.slice(1));
            const d = this._d;
            this._d = saveD; this._has = saveHas; this._sx = sx; this._sy = sy; this._cx = cx; this._cy = cy;
            return d;
          }
          // ---- 色 ----
          _color(c) {
            if (typeof c !== 'string') return '#000000';
            if (!this.mono) return c;
            // 白黒: 白はそのまま (白抜き)、それ以外はすべて黒にする
            const s = c.trim().toLowerCase();
            if (s === '#fff' || s === '#ffffff' || s === 'white' || /^rgba?\(\s*255\s*,\s*255\s*,\s*255\b/.test(s)) return '#ffffff';
            const a = /^rgba\([^)]*,\s*([0-9.]+)\s*\)$/.exec(s);
            return a ? 'rgba(0,0,0,' + a[1] + ')' : '#000000';
          }
          // ---- 書き出し ----
          _emit(key, attrs, d) {
            if (!d) return;
            if (this.pending && this.pending.key === key) { this.pending.d.push(d); return; }
            this._flush();
            this.pending = { key, attrs, d: [d] };
          }
          _flush() {
            const p = this.pending;
            if (!p) return;
            this.out.push('<path' + p.attrs + ' d="' + p.d.join('') + '"/>');
            this.pending = null;
          }
          stroke(path) {
            const d = this._pathD(path);
            if (!d) return;
            const k = this._k();
            const w = SvgPrintContext.n(this.st.lineWidth * k);
            const col = this._color(this.st.strokeStyle);
            const dash = this.st.dash.length ? this.st.dash.map(v => SvgPrintContext.n(v * k)).join(' ') : '';
            const off = dash && this.st.lineDashOffset ? SvgPrintContext.n(this.st.lineDashOffset * k) : '';
            const al = this.st.globalAlpha < 1 ? SvgPrintContext.n(this.st.globalAlpha) : '';
            const cap = this.st.lineCap !== 'butt' ? this.st.lineCap : '';
            const key = 'S|' + col + '|' + w + '|' + dash + '|' + off + '|' + al + '|' + cap;
            let attrs = ' fill="none" stroke="' + SvgPrintContext.esc(col) + '" stroke-width="' + w + '"';
            if (dash) attrs += ' stroke-dasharray="' + dash + '"';
            if (off) attrs += ' stroke-dashoffset="' + off + '"';
            if (al) attrs += ' stroke-opacity="' + al + '"';
            if (cap) attrs += ' stroke-linecap="' + cap + '"';
            this._emit(key, attrs, d);
          }
          fill(a, b) {
            const path = (a instanceof SvgPrintPath) ? a : null;
            const rule = (typeof a === 'string') ? a : (typeof b === 'string' ? b : 'nonzero');
            const d = this._pathD(path);
            if (!d) return;
            const col = this._color(this.st.fillStyle);
            const al = this.st.globalAlpha < 1 ? SvgPrintContext.n(this.st.globalAlpha) : '';
            let attrs = ' fill="' + SvgPrintContext.esc(col) + '" stroke="none"';
            if (rule === 'evenodd') attrs += ' fill-rule="evenodd"';
            if (al) attrs += ' fill-opacity="' + al + '"';
            // 塗りは重なり順が見た目に効くので、まとめない
            this._flush();
            this.out.push('<path' + attrs + ' d="' + d + '"/>');
          }
          clip(a, b) {
            const path = (a instanceof SvgPrintPath) ? a : null;
            const rule = (typeof a === 'string') ? a : (typeof b === 'string' ? b : 'nonzero');
            const d = this._pathD(path);
            this._flush();
            const id = 'qdpc' + (++this.clipSeq) + '_' + SvgPrintContext.seq;
            this.defs.push('<clipPath id="' + id + '"><path d="' + (d || 'M0 0') + '"' + (rule === 'evenodd' ? ' clip-rule="evenodd"' : '') + '/></clipPath>');
            this.out.push('<g clip-path="url(#' + id + ')">');
            this.st.clips++;
          }
          fillRect(x, y, w, h) { const d = this._d, has = this._has; this.beginPath(); this.rect(x, y, w, h); this.fill(); this._d = d; this._has = has; }
          strokeRect(x, y, w, h) { const d = this._d, has = this._has; this.beginPath(); this.rect(x, y, w, h); this.stroke(); this._d = d; this._has = has; }
          clearRect() {}
          // ---- 文字 ----
          _fontParts() {
            const f = this.st.font || '';
            const m = /(?:^|\s)([0-9.]+)px\s+(.+)$/.exec(f);
            const size = m ? parseFloat(m[1]) : 10;
            const family = m ? m[2] : 'sans-serif';
            return { size, family, weight: /\bbold\b/.test(f) ? 'bold' : '', italic: /\bitalic\b/.test(f) };
          }
          fillText(text, x, y) {
            if (text === null || text === undefined || text === '') return;
            this._flush();
            const fp = this._fontParts();
            const m = this.st.m;
            const al = this.st.textAlign;
            const anchor = (al === 'center') ? 'middle' : ((al === 'right' || al === 'end') ? 'end' : 'start');
            const bl = this.st.textBaseline;
            const base = bl === 'top' ? 'text-before-edge' : bl === 'middle' ? 'central' : bl === 'bottom' ? 'text-after-edge' :
              bl === 'hanging' ? 'hanging' : bl === 'ideographic' ? 'ideographic' : 'alphabetic';
            const col = this._color(this.st.fillStyle);
            let s = '<text transform="matrix(' + m.map(SvgPrintContext.n).join(' ') + ')" x="' + SvgPrintContext.n(x) + '" y="' + SvgPrintContext.n(y) +
              '" font-size="' + SvgPrintContext.n(fp.size) + '" font-family="' + SvgPrintContext.esc(fp.family) + '" fill="' + SvgPrintContext.esc(col) + '"';
            if (anchor !== 'start') s += ' text-anchor="' + anchor + '"';
            if (base !== 'alphabetic') s += ' dominant-baseline="' + base + '"';
            if (fp.weight) s += ' font-weight="bold"';
            if (fp.italic) s += ' font-style="italic"';
            if (this.st.globalAlpha < 1) s += ' fill-opacity="' + SvgPrintContext.n(this.st.globalAlpha) + '"';
            // 【変更 0.209】空白を詰めない (SVG の文字は既定で続く空白を 1 つにし、前後の空白を落とす)
            this.out.push(s + ' style="white-space:pre">' + SvgPrintContext.esc(text) + '</text>');
          }
          strokeText(text, x, y) { this.fillText(text, x, y); }
          measureText(text) {
            if (!this._measure) this._measure = document.createElement('canvas').getContext('2d');
            this._measure.font = this.st.font;
            return this._measure.measureText(text);
          }
          // ---- 画像 (図面の中の画像。ほぼ使われないが、来たら画像のまま入れる) ----
          drawImage(img, a, b, c, d, e, f, g, h) {
            let sx = 0, sy = 0, sw, sh, dx, dy, dw, dh;
            const iw = img.naturalWidth || img.videoWidth || img.width, ih = img.naturalHeight || img.videoHeight || img.height;
            if (arguments.length >= 9) { sx = a; sy = b; sw = c; sh = d; dx = e; dy = f; dw = g; dh = h; }
            else { sw = iw; sh = ih; dx = a; dy = b; dw = (arguments.length >= 5) ? c : iw; dh = (arguments.length >= 5) ? d : ih; }
            if (!(sw > 0 && sh > 0 && dw && dh)) return;
            let url = '';
            try {
              const cv = document.createElement('canvas');
              cv.width = Math.max(1, Math.round(sw)); cv.height = Math.max(1, Math.round(sh));
              cv.getContext('2d').drawImage(img, sx, sy, sw, sh, 0, 0, cv.width, cv.height);
              url = cv.toDataURL('image/png');
            } catch (err) { return; }
            this._flush();
            this.out.push('<image transform="matrix(' + this.st.m.map(SvgPrintContext.n).join(' ') + ')" x="' + SvgPrintContext.n(dx) + '" y="' + SvgPrintContext.n(dy) +
              '" width="' + SvgPrintContext.n(dw) + '" height="' + SvgPrintContext.n(dh) + '" preserveAspectRatio="none" href="' + url + '"/>');
          }
          // 書き終えた SVG 本体 (<svg> の中身)
          finish() {
            this._flush();
            while (this.stack.length) this.restore();
            for (let i = 0; i < this.st.clips; i++) this.out.push('</g>');
            this.st.clips = 0;
            return (this.defs.length ? '<defs>' + this.defs.join('') + '</defs>' : '') + this.out.join('');
          }
        }
        SvgPrintContext.seq = 0;
        // -------------------------------------------------------------------------------------------------
        // 図面を SVG に書き出す。表示中の CadRenderer が組み上げた図形の控え (レイヤー別の
        // キャッシュ・ビューポート・用紙の外形) をそのまま使い、変換と線幅だけを紙に合わせる。
        const CadPrint = {
          U: 5,   // SVG の 1 単位 = 0.2 mm (紙の上)。細い線 (0.13 mm) もそのままの太さで出せる
          // 印刷する範囲 (図面の座標) と、図面の用紙の大きさが mm で分かるか
          region(src, range) {
            if (range === 'view' && src.canvas) {
              // 【変更 0.213】回しているときは、回す前の仮の画面の四隅 (_vsize)
              const { w, h } = src._vsize ? src._vsize() : { w: src.canvas.clientWidth || 1000, h: src.canvas.clientHeight || 700 };
              const a = src._screenToWorld(0, 0), b = src._screenToWorld(w, h);
              return { minX: Math.min(a[0], b[0]), minY: Math.min(a[1], b[1]), maxX: Math.max(a[0], b[0]), maxY: Math.max(a[1], b[1]) };
            }
            const r = (range === 'sheet' && src._sheetRect) ? src._sheetRect : (src._viewBounds || src._sheetRect || src.doc.effectiveBounds());
            return { minX: r.minX, minY: r.minY, maxX: r.maxX, maxY: r.maxY };
          },
          // 図面の用紙の名前 (A1 など)。用紙の外形が分かり、mm 単位のときだけ
          sheetName(src) {
            const r = src._sheetRect;
            if (!r) return '';
            let mmPerUnit = 1;
            try { mmPerUnit = src._lwPolicy().mmPerUnit || 1; } catch (e) {}
            const w = (r.maxX - r.minX) * mmPerUnit, h = (r.maxY - r.minY) * mmPerUnit;
            const L = Math.max(w, h), S = Math.min(w, h);
            for (const [name, ps] of Object.entries(PrintUI.PAPERS)) {
              if (Math.abs(L - ps[1]) <= ps[1] * 0.02 && Math.abs(S - ps[0]) <= ps[0] * 0.02) return name;
            }
            return Math.round(w) + '×' + Math.round(h) + 'mm';
          },
          // 図面 → 紙 の倍率 (紙の mm / 図面の mm) を「1/2」などの読みやすい形に
          ratioLabel(r) {
            if (!(r > 0) || !isFinite(r)) return '';
            if (Math.abs(r - 1) < 0.01) return '等倍';
            const inv = 1 / r;
            // 【修正 0.209】拡大 (r > 1) は r そのものを比べる (0.208 は 1/r を比べていたので「2倍」が出なかった)
            const q = r < 1 ? inv : r;
            for (const d of [2, 3, 4, 5, 10]) if (Math.abs(q - d) / d < 0.012) return (r < 1 ? '1/' + d : d + '倍');
            if (Math.abs(r - Math.SQRT1_2) < 0.01) return '約 71%';
            if (Math.abs(r - Math.SQRT2) < 0.02) return '約 141%';
            return '約 ' + Math.round(r * 100) + '%';
          },
          // 印刷の設定から、紙の大きさ・向き・倍率を決める
          plan(src, o) {
            const reg = CadPrint.region(src, o.range);
            // 【変更 0.213】画面で 90・270 度回しているときは、回した向きで紙に置く (紙の上の幅と高さが入れ替わる)
            const odd = ((src.rot || 0) % 180) !== 0;
            const ew = Math.max(1e-9, reg.maxX - reg.minX), eh = Math.max(1e-9, reg.maxY - reg.minY);
            const rw = odd ? eh : ew, rh = odd ? ew : eh;
            const ps = PrintUI.PAPERS[o.paper] || PrintUI.PAPERS.A3;
            const land = o.orient === 'land' || (o.orient !== 'port' && rw >= rh);
            const PW = land ? ps[1] : ps[0], PH = land ? ps[0] : ps[1];
            // 図面の用紙ごと縮小するときは余白無し (図面の用紙の余白がそのまま残る)
            const margin = (o.range === 'sheet' && src._sheetRect) ? 0 : 7;
            const scale = Math.min((PW - 2 * margin) / rw, (PH - 2 * margin) / rh);   // 紙の mm / 図面の 1 単位
            let mmPerUnit = 1;
            try { mmPerUnit = src._lwPolicy().mmPerUnit || 1; } catch (e) {}
            return { reg, PW, PH, margin, scale, ratio: scale / mmPerUnit, mmPerUnit };
          },
          // SVG の文字列を作る。o: { paper, orient, range, mono, lw, footer, title }
          buildSvg(src, o) {
            const p = CadPrint.plan(src, o);
            const U = CadPrint.U;
            const ctx = new SvgPrintContext({ mono: o.mono });
            SvgPrintContext.seq++;
            const W = p.PW * U, H = p.PH * U;
            const fake = { width: W, height: H, clientWidth: W, clientHeight: H, getContext: () => ctx };
            // 表示中の Renderer の控えを借りた、印刷専用の Renderer (イベントは付けない)
            const r = Object.create(CadRenderer.prototype);
            Object.assign(r, src);
            r.canvas = fake;
            r.ctx = ctx;
            r.isThumbnail = false;
            r.superSample = 1;
            r.theme = 'white';
            r.view = { scale: p.scale * U, tx: 0, ty: 0 };
            // 【変更 0.213】画面と同じ向きに回して紙に描く。描くのは回す前の仮の紙 (VW × VH) で、
            // 全体を回して実際の紙 (W × H) へ写す (文字の下の注記は回さない)
            r.rot = src.rot || 0;
            const VW = (r.rot % 180) ? H : W, VH = (r.rot % 180) ? W : H;
            const cx = (p.reg.minX + p.reg.maxX) / 2, cy = (p.reg.minY + p.reg.maxY) / 2;
            r.view.tx = VW / 2 - cx * r.view.scale;
            r.view.ty = VH / 2 + cy * r.view.scale;
            ctx.save();
            ctx.setTransform(...r._rotMatrix(1, W, H));
            r._lastLineWidth = r._lastColor = r._lastDashKey = undefined;
            r._dashLastPoint = null;
            // 線の太さ:
            //   asis   … 図面の指定 (mm) のまま紙に出す (縮小しても線は細くならない。CAD の印刷の普通)
            //   scaled … 図面ごと縮める (コピー機で縮小したのと同じ)
            //   thin   … すべて 0.13 mm
            // 【変更 0.209】scaled も fitScale で表す。0.208 は scaleLineWeight にしていたので、ビューポートの中の線は
            // 合成の縮尺 (例 1/100) をもう一度掛けられて、最も細い線になっていた。
            r.scaleLineWeight = false;
            r._printing = true;
            if (o.lw === 'thin') r.resolveStrokeWidth = () => 0.13;
            const baseRender = CadRenderer.prototype.renderEntitiesByLayer;
            r.renderEntitiesByLayer = function (cache, cs = 1.0) {
              let mpu = 1;
              try { mpu = this._lwPolicy().mmPerUnit || 1; } catch (e) {}
              this.fitScale = (o.lw === 'scaled' ? U * p.scale : U * mpu) / (cs || 1);
              return baseRender.call(this, cache, cs);
            };
            // 表示中の範囲だけを印刷するときは、範囲の外の図形を書き出さない (SVG を小さくする)
            r._cullRect = (o.range === 'view') ? {
              minX: p.reg.minX - (p.reg.maxX - p.reg.minX) * 0.05, maxX: p.reg.maxX + (p.reg.maxX - p.reg.minX) * 0.05,
              minY: p.reg.minY - (p.reg.maxY - p.reg.minY) * 0.05, maxY: p.reg.maxY + (p.reg.maxY - p.reg.minY) * 0.05
            } : null;
            // 塗りの境界 (Path2D) は、描いている間だけ SVG 用の代わりに差し替える (同期処理なので安全)
            const RealPath2D = global.Path2D;
            global.Path2D = SvgPrintPath;
            // 【追加 0.207】表示中の範囲は、その四角で図面全体を切り抜く (_cullRect は間引きだけで、
            // 境目をまたぐ線や用紙の余った部分の図形はそのまま出ていた)。余白の文字はこの外に描く。
            const viewClip = (o.range === 'view');
            if (viewClip) {
              const a = r.toScreen(p.reg.minX, p.reg.minY), b = r.toScreen(p.reg.maxX, p.reg.maxY);
              ctx.save();
              ctx.beginPath();
              ctx.rect(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
              ctx.clip();
            }
            try {
              r.renderEntitiesByLayer(r._byLayerCache, r._compositionScale);
              for (const vpc of (r._viewportClips || [])) {
                const rc = vpc.rect;
                const c1 = r.toScreen(rc.minX, rc.minY), c2 = r.toScreen(rc.maxX, rc.maxY);
                ctx.save();
                ctx.beginPath();
                ctx.rect(Math.min(c1[0], c2[0]), Math.min(c1[1], c2[1]), Math.abs(c2[0] - c1[0]), Math.abs(c2[1] - c1[1]));
                ctx.clip();
                r.renderEntitiesByLayer(vpc.layerCache, vpc.compositionScale);
                ctx.restore();
              }
            } finally {
              global.Path2D = RealPath2D;
              if (viewClip) ctx.restore();
              ctx.restore();   // 【追加 0.213】回転
            }
            let body = ctx.finish();
            if (o.footer) {
              const sn = CadPrint.sheetName(src);
              const parts = [o.title || ''];
              if (sn) parts.push(sn + ' → ' + o.paper);
              else parts.push(o.paper);
              if (sn) parts.push(CadPrint.ratioLabel(p.ratio));
              else parts.push('用紙に合わせて縮小');
              if (o.range === 'view') parts.push('表示中の範囲');
              parts.push(PrintUI.today());
              body += '<text x="' + (W - 4 * U) + '" y="' + (H - 3 * U) + '" font-size="' + (2.4 * U) + '" text-anchor="end" fill="#555" stroke="#fff" stroke-width="' + (0.8 * U) + '" paint-order="stroke" style="white-space:pre" font-family="\'MS Gothic\', sans-serif">' +
                SvgPrintContext.esc(parts.filter(Boolean).join('  ')) + '</text>';
            }
            return {
              svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + W + ' ' + H + '" width="' + p.PW + 'mm" height="' + p.PH + 'mm" style="display:block">' + body + '</svg>',
              plan: p
            };
          }
        };
        // -------------------------------------------------------------------------------------------------
        const PrintUI = {
          KEY: 'edeliv-viewer-print',
          // 用紙 (短辺, 長辺) mm。B4 は JIS
          PAPERS: { A4: [210, 297], A3: [297, 420], B4: [257, 364], A2: [420, 594], A1: [594, 841], A0: [841, 1189] },
          prefs: { cadPaper: 'A3', cadOrient: 'auto', cadRange: 'fit', mono: true, lw: 'asis', footer: true,
            imgPaper: 'A4', imgOrient: 'auto', docPaper: 'A4', docOrient: 'port', authPaper: 'A4-port', authCols: 'std', recPaper: 'A4-land' },   // 【変更 0.241】authPaper 既定を A4 縦に、authCols を足した
          busy: false,        // パネルから準備して印刷している最中
          prepared: false,    // 印刷の準備が済んで、後片付けを待っている
          marked: [],
          undo: [],
          init() {
            try {
              const v = JSON.parse(localStorage.getItem(PrintUI.KEY) || '{}');
              for (const k of Object.keys(PrintUI.prefs)) if (v[k] !== undefined && typeof v[k] === typeof PrintUI.prefs[k]) PrintUI.prefs[k] = v[k];
              // 【追加 0.241】0.240 までに覚えた信憑性確認・改ざん検知の用紙 (既定の A4 横) は、標準の列に合わせて一度だけ A4 縦に戻す
              if (v.authCols === undefined) PrintUI.prefs.authPaper = 'A4-port';
            } catch (e) {}
            // ⚙ の左にボタンを置く
            const set = document.getElementById('tb-settings');
            const btn = document.createElement('button');
            btn.className = 'tb-btn';
            btn.id = 'tb-print';
            btn.title = '印刷 (Ctrl+P)';
            btn.setAttribute('aria-controls', 'print-pop');
            btn.setAttribute('aria-expanded', 'false');
            btn.innerHTML = Icons.html('print') + '<span class="tb-lbl">印刷</span>';   // 【変更 0.210】絵文字をやめた (0.211 で文字も)
            btn.setAttribute('aria-label', '印刷');
            if (set && set.parentNode) set.parentNode.insertBefore(btn, set);
            PrintUI.btn = btn;
            const pop = document.createElement('div');
            pop.id = 'print-pop';
            pop.setAttribute('role', 'dialog');
            pop.setAttribute('aria-label', '印刷');
            pop.hidden = true;
            document.body.appendChild(pop);
            PrintUI.pop = pop;
            const root = document.createElement('div');
            root.id = 'print-root';
            document.body.appendChild(root);
            PrintUI.root = root;
            btn.addEventListener('click', () => { if (pop.hidden) PrintUI.open(); else PrintUI.close(); });
            // Ctrl+P は Edge の印刷をすぐ出さず、このパネルを開く (文字入力中も)
            window.addEventListener('keydown', (e) => {
              if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.key === 'p' || e.key === 'P')) {
                // 標準PDFで「共通キー優先」のときは、これまでどおり PDF 側の印刷へ渡す
                const c = PrintUI.current();
                if (c.kind === 'pdf' && c.mode !== 'pdfjs' && PdfFocus.enabled()) return;
                e.preventDefault();
                e.stopPropagation();
                if (c.kind === 'auth') { if (!document.getElementById('auth-print').disabled) PrintUI.run(); else showToast('調べ終わると印刷できます', 'warning'); }   // 【追加 0.219】
                else if (PrintUI.pop.hidden) PrintUI.open(); else PrintUI.run();
              } else if (e.key === 'Escape' && !PrintUI.pop.hidden) {
                e.preventDefault();
                e.stopPropagation();
                PrintUI.close();
              }
            }, true);
            document.addEventListener('pointerdown', (e) => {
              if (!pop.hidden && !pop.contains(e.target) && e.target !== btn) PrintUI.close();
            }, true);
            // Edge のメニューなど、パネルを通さずに印刷されたとき
            window.addEventListener('beforeprint', () => {
              if (PrintUI.prepared) return;
              try { PrintUI.prepareSync(); } catch (e) { console.warn('印刷の準備に失敗しました', e); PrintUI.cleanup(); }
            });
            window.addEventListener('afterprint', () => PrintUI.cleanup());
          },
          save() { try { localStorage.setItem(PrintUI.KEY, JSON.stringify(PrintUI.prefs)); } catch (e) {} },
          today() {
            const d = new Date();
            return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
          },
          shown(id) {
            const el = document.getElementById(id);
            return !!(el && el.style.display !== 'none' && getComputedStyle(el).display !== 'none');
          },
          // 今表示しているものの種類
          current() {
            const i = AppState.currentIndex;
            const fd = (i >= 0 && i < AppState.files.length) ? AppState.files[i] : null;
            if (AuthList.isOpen()) return { kind: 'auth', fd };   // 【追加 0.219】信憑性確認・改ざん検知の一覧
            const start = document.getElementById('start-screen');
            if (!fd || (start && start.style.display !== 'none')) return { kind: 'none', fd: null };
            if (fd.type === 'folder' && PrintUI.shown('view-folder')) return { kind: 'folder', fd };
            if (PdfDisplay.isPdf(fd)) return { kind: 'pdf', fd, mode: PdfDisplay.activeMode };
            const r = window.currentCadRenderer;
            if (PrintUI.shown('view-cad-drawing') && r && r.doc && r.ctx) return { kind: 'cad', fd, renderer: r };
            if (PrintUI.shown('view-image') && document.getElementById('view-image').getAttribute('src')) return { kind: 'image', fd };
            if (PrintUI.shown('view-md') && TextView.mdEl && TextView.mdEl.childElementCount) return { kind: 'md', fd };
            if (PrintUI.shown('view-text') && document.getElementById('view-text').textContent) return { kind: 'text', fd };
            if (PrintUI.shown('view-office')) {
              if (OfficeView.lib) return { kind: 'ooxml', fd, sub: OfficeView.lib.kind };
              if (OfficeView.content) return { kind: 'office', fd };
            }
            return { kind: 'none', fd };
          },
          // ---- パネル ----
          open() {
            const cur = PrintUI.current();
            PrintUI.cur = cur;
            const pop = PrintUI.pop;
            const esc = SvgPrintContext.esc;
            const opt = (name, value, list) => '<select data-pref="' + name + '">' + list.map(([v, t]) =>
              '<option value="' + v + '"' + (String(value) === String(v) ? ' selected' : '') + '>' + esc(t) + '</option>').join('') + '</select>';
            const papers = Object.keys(PrintUI.PAPERS).map(k => [k, k + ' (' + PrintUI.PAPERS[k][0] + '×' + PrintUI.PAPERS[k][1] + ')']);
            const row = (label, html) => '<div class="set-row"><div class="set-label">' + label + '</div><div class="set-value">' + html + '</div></div>';
            const p = PrintUI.prefs;
            let h = '<h2>印刷</h2><button type="button" class="pop-close" id="pr-x" aria-label="印刷を閉じる" title="閉じる (Esc)">&times;</button>';   // 【変更 0.210】×
            const name = cur.fd ? esc(cur.fd.name) : '';
            let can = true;
            const note = [];
            switch (cur.kind) {
              case 'auth':   // 【追加 0.219】一覧の上に出すことは普段ないが、念のため
                h += '<p class="pr-what">工事写真の信憑性確認・改ざん検知の一覧</p>';
                note.push('一覧の「印刷…」で印刷します。用紙は一覧の右上で選べます。');
                can = false;
                break;
              case 'cad': {
                const sn = CadPrint.sheetName(cur.renderer);
                h += '<p class="pr-what">図面: ' + name + (sn ? ' <span class="set-note">(図面の用紙 ' + esc(sn) + ')</span>' : '') + '</p>';
                h += row('用紙', opt('cadPaper', p.cadPaper, papers));
                h += row('向き', opt('cadOrient', p.cadOrient, [['auto', '図面に合わせる'], ['land', '横'], ['port', '縦']]));
                h += row('範囲', opt('cadRange', p.cadRange, [['fit', '図面全体を用紙に合わせる'], ['sheet', '図面の用紙ごと縮小 (A1→A3 は 1/2)'], ['view', '表示中の範囲']]) +
                  '<span class="set-note" id="pr-scale"></span>');
                h += row('色', opt('mono', p.mono ? '1' : '0', [['1', '白黒 (線をすべて黒)'], ['0', 'カラー']]));
                h += row('線の太さ', opt('lw', p.lw, [['asis', '図面の指定どおり (mm)'], ['scaled', '縮小に合わせて細く'], ['thin', 'すべて細線 (0.13 mm)']]));
                h += row('余白', '<label><input type="checkbox" data-pref="footer"' + (p.footer ? ' checked' : '') + '>ファイル名・縮尺・日付を入れる</label>');
                note.push('図面は線のまま (ベクトル) 印刷するので、拡大しても線がにじみません。');
                break;
              }
              case 'image':
                h += '<p class="pr-what">画像: ' + name + '</p>';
                h += row('用紙', opt('imgPaper', p.imgPaper, papers));
                h += row('向き', opt('imgOrient', p.imgOrient, [['auto', '画像に合わせる'], ['land', '横'], ['port', '縦']]));
                h += row('余白', '<label><input type="checkbox" data-pref="footer"' + (p.footer ? ' checked' : '') + '>ファイル名と日付を入れる</label>');
                if (TiffPager.fileData === cur.fd && TiffPager.count > 1) note.push('TIFF は表示中のページ (' + (TiffPager.index + 1) + ' / ' + TiffPager.count + ') を印刷します。');
                break;
              case 'folder': {   // 【変更 0.246】管理項目一覧は印刷用の表を組み直す (prepareRecords)
                const d = recordTableData(cur.fd.id);
                if (!d.withFields.length) {
                  can = false;
                  h += '<p class="set-note pr-msg">この一覧には印刷する管理項目がありません。</p>';
                  break;
                }
                h += '<p class="pr-what">' + esc(recordListTitle(cur.fd.id)) + ' <span class="set-note">(' + esc(recordCountText(d)) + ')</span></p>';
                h += row('用紙', opt('recPaper', p.recPaper, [['A4-port', 'A4 縦'], ['A4-land', 'A4 横'], ['A3-port', 'A3 縦'], ['A3-land', 'A3 横'], ['B4-port', 'B4 縦'], ['B4-land', 'B4 横']]));
                note.push('全 ' + d.withFields.length + ' 件を印刷します (サムネイルは印刷しません)。1 ページ目の上に表題・場所・工事名称などを入れ、各ページにページ番号を入れます。');
                note.push('長い値は折り返します。列が多くて用紙の幅に収まらないときは縮めます。字が小さすぎるときは、用紙を横にするか A3 にしてください。');
                if (d.withFields.length > 300) {
                  const [pap, ori] = String(p.recPaper || 'A4-land').split('-');
                  const pd = PrintUI.PAPERS[pap] || PrintUI.PAPERS.A4;
                  const ph = (ori === 'port' ? pd[1] : pd[0]) - 26;
                  note.push('およそ ' + Math.max(1, Math.ceil(d.withFields.length / Math.max(10, Math.floor((ph - 6) / 4.6)))) + ' ページになります (値の長さで変わります)。');
                }
                break;
              }
              case 'text': case 'md': case 'office': {
                const what = { text: '文字', md: 'Markdown', office: '文書' }[cur.kind];
                h += '<p class="pr-what">' + what + ': ' + name + '</p>';
                const isWordPages = cur.kind === 'office' && OfficeView.content && OfficeView.content.querySelector('.ofd-page');
                if (isWordPages) note.push('Word の文書は、文書の用紙の大きさで全ページを印刷します。');
                else {
                  h += row('用紙', opt('docPaper', p.docPaper, papers.slice(0, 3)));
                  h += row('向き', opt('docOrient', p.docOrient, [['port', '縦'], ['land', '横']]));
                  note.push('用紙の幅に収まらないときは、幅に合わせて縮めます。');
                }
                if (cur.kind === 'office' && OfficeView.sheet) note.push('Excel は読み込み済みの行まで印刷します。下までスクロールすると残りの行も読み込まれます。');
                break;
              }
              case 'ooxml':
                h += '<p class="pr-what">文書: ' + name + '</p>';
                if (cur.sub === 'xlsx') note.push('Excel (xlsx) は、表示中の範囲を画面の解像度のまま印刷します。きれいに印刷したいときは Excel をお使いください。');
                else {
                  const v = OfficeView.lib.viewer;
                  const pg = (cur.sub === 'docx' ? v.topVisiblePage : v.topVisibleSlide) | 0;
                  note.push('表示中の' + (cur.sub === 'docx' ? 'ページ' : 'スライド') + ' (' + (pg + 1) + ' 枚目) を ' + PrintUI.dpi() + 'dpi の画像にして印刷します。');
                }
                break;
              case 'pdf':
                h += '<p class="pr-what">PDF: ' + name + '</p>';
                if (cur.mode === 'pdfjs') {
                  can = false;
                  h += '<p class="set-note pr-msg">PDF は「標準PDF」に切り替えて、Edge の PDF の印刷を使うのが一番きれいです。</p>' +
                    '<p><button type="button" class="pr-btn" id="pr-to-native">標準PDFに切り替える</button></p>';
                } else {
                  can = false;
                  h += '<p class="set-note pr-msg">PDF の右上の印刷ボタン (🖨) か、PDF の上をクリックしてから Ctrl+P を押すと、Edge の PDF の印刷になります。</p>';
                }
                break;
              default:
                can = false;
                h += '<p class="set-note pr-msg">印刷できるものを表示していません。ファイルを開いてから印刷してください。</p>';
            }
            if (can) note.push('印刷画面の「送信先」で「PDF に保存」を選ぶと PDF にできます。用紙の大きさは印刷画面でも同じものを選んでください。');
            if (note.length) h += '<div class="set-note pr-notes">' + note.map(t => '<p>' + esc(t) + '</p>').join('') + '</div>';
            h += '<div class="pr-actions">' + (can ? '<button type="button" class="pr-btn pr-go" id="pr-go">印刷…</button>' : '') +
              '<button type="button" class="pr-btn" id="pr-close">閉じる</button></div>';
            pop.innerHTML = h;
            pop.hidden = false;
            PrintUI.btn.setAttribute('aria-expanded', 'true');
            pop.querySelectorAll('[data-pref]').forEach(el => el.addEventListener('change', () => {
              const k = el.dataset.pref;
              if (el.type === 'checkbox') PrintUI.prefs[k] = el.checked;
              else if (k === 'mono') PrintUI.prefs.mono = (el.value === '1');
              else PrintUI.prefs[k] = el.value;
              PrintUI.save();
              PrintUI.updateScaleNote();
              if (k === 'recPaper') PrintUI.open();   // 【追加 0.246】ページ数の目安を出し直す
            }));
            const go = pop.querySelector('#pr-go');
            if (go) { go.addEventListener('click', () => PrintUI.run()); go.focus(); }
            pop.querySelector('#pr-close').addEventListener('click', () => PrintUI.close());
            pop.querySelector('#pr-x').addEventListener('click', () => PrintUI.close());
            const nat = pop.querySelector('#pr-to-native');
            if (nat) nat.addEventListener('click', () => { PrintUI.close(); const b = document.getElementById('tb-pdf-native'); if (b) b.click(); });
            PrintUI.updateScaleNote();
          },
          // 図面: 選んだ用紙での縮尺を見せる
          updateScaleNote() {
            const el = PrintUI.pop && PrintUI.pop.querySelector('#pr-scale');
            const cur = PrintUI.cur;
            if (!el || !cur || cur.kind !== 'cad') return;
            try {
              const o = PrintUI.cadOptions(cur);
              const p = CadPrint.plan(cur.renderer, o);
              const sn = CadPrint.sheetName(cur.renderer);
              el.textContent = (sn ? '図面の ' + CadPrint.ratioLabel(p.ratio) + ' で印刷します' : '用紙に合わせて縮小します') +
                ' (' + o.paper + (p.PW > p.PH ? ' 横' : ' 縦') + ')' + (o.range === 'sheet' && !cur.renderer._sheetRect ? '。図面の用紙が分からないので、図面全体を合わせます' : '');
            } catch (e) { el.textContent = ''; }
          },
          close() {
            if (!PrintUI.pop) return;
            PrintUI.pop.hidden = true;
            PrintUI.btn.setAttribute('aria-expanded', 'false');
          },
          cadOptions(cur) {
            const p = PrintUI.prefs;
            return { paper: p.cadPaper, orient: p.cadOrient, range: p.cadRange, mono: p.mono, lw: p.lw, footer: p.footer, title: cur.fd ? cur.fd.name : '' };
          },
          // PC のメモリーが少ないときは解像度を下げる (Edge が教える目安。8 以上は 8)
          dpi() { const m = navigator.deviceMemory; return (m && m <= 4) ? 150 : 200; },
          // ---- 準備と後片付け ----
          pageStyle(css) {
            let st = document.getElementById('print-page-style');
            if (!st) { st = document.createElement('style'); st.id = 'print-page-style'; document.head.appendChild(st); }
            st.textContent = '@media print { ' + css + ' }';
          },
          // 印刷する要素と、その祖先だけを残す
          markTarget(target) {
            PrintUI.unmark();
            document.documentElement.classList.add('qd-printing');
            for (let n = target; n && n !== document.body && n.parentElement; n = n.parentElement) {
              n.classList.add(n === target ? 'pr-target' : 'pr-anc');
              PrintUI.marked.push(n);
              for (const s of n.parentElement.children) {
                if (s !== n && !s.classList.contains('pr-hide')) { s.classList.add('pr-hide'); PrintUI.marked.push(s); }
              }
            }
          },
          unmark() {
            for (const n of PrintUI.marked) n.classList.remove('pr-target', 'pr-anc', 'pr-hide');
            PrintUI.marked = [];
            document.documentElement.classList.remove('qd-printing');
          },
          cleanup() {
            PrintUI.unmark();
            for (const f of PrintUI.undo.splice(0)) { try { f(); } catch (e) {} }
            if (PrintUI.root) PrintUI.root.textContent = '';
            const st = document.getElementById('print-page-style');
            if (st) st.textContent = '';
            PrintUI.prepared = false;
          },
          // 1 枚の用紙 (mm) を作る
          page(W, H) {
            const pg = document.createElement('div');
            pg.className = 'pr-page';
            // 高さをわずかに小さくして、余分な白紙のページが出ないようにする
            pg.style.width = W + 'mm';
            pg.style.height = (H - 0.6) + 'mm';
            PrintUI.root.appendChild(pg);
            return pg;
          },
          footer(pg, text) {
            const f = document.createElement('div');
            f.className = 'pr-footer';
            f.textContent = text;
            pg.appendChild(f);
          },
          paperDims(name, orient, landscapeHint) {
            const ps = PrintUI.PAPERS[name] || PrintUI.PAPERS.A4;
            const land = orient === 'land' || (orient === 'auto' && landscapeHint);
            return land ? [ps[1], ps[0]] : [ps[0], ps[1]];
          },
          // 画像を 1 枚の用紙に置く
          imagePage(src, iw, ih, paper, orient, footerText, marginMm) {
            const [W, H] = PrintUI.paperDims(paper, orient, iw > ih);
            PrintUI.pageStyle('@page { size: ' + W + 'mm ' + H + 'mm; margin: 0; }');
            const pg = PrintUI.page(W, H);
            pg.style.padding = (marginMm === undefined ? 10 : marginMm) + 'mm';
            pg.classList.add('pr-imgpage');
            const img = document.createElement('img');
            img.src = src;
            img.alt = '';
            pg.appendChild(img);
            if (footerText) PrintUI.footer(pg, footerText);
            return img;
          },
          // 画面の HTML をそのまま印刷する (文字・Markdown・内蔵の Office・一覧表)
          prepareLive(cur) {
            const p = PrintUI.prefs;
            let target = null;
            if (cur.kind === 'text') target = document.getElementById('view-text');
            else if (cur.kind === 'md') target = TextView.mdEl;
            else target = OfficeView.el;
            if (!target) return false;
            if (cur.kind === 'text' || cur.kind === 'md') { target.classList.add('pr-plain'); PrintUI.undo.push(() => target.classList.remove('pr-plain')); }
            // 内蔵 Office の拡大縮小は外しておく (紙の上は実寸)
            if (cur.kind === 'office' && OfficeView.content && OfficeView.content.style.zoom) {
              const c = OfficeView.content, z = c.style.zoom;
              c.style.zoom = '';
              PrintUI.undo.push(() => { c.style.zoom = z; });
            }
            const firstPage = cur.kind === 'office' && OfficeView.content ? OfficeView.content.querySelector('.ofd-page') : null;
            if (firstPage) {
              // Word: 文書の用紙の大きさのまま (余白は文書の中にある)
              const r = firstPage.getBoundingClientRect();
              const mmW = Math.round(r.width * 25.4 / 96), mmH = Math.round(r.height * 25.4 / 96);
              PrintUI.pageStyle('@page { size: ' + mmW + 'mm ' + mmH + 'mm; margin: 0; }');
            } else {
              const [W, H] = PrintUI.paperDims(p.docPaper, p.docOrient, false);
              const M = 12;
              PrintUI.pageStyle('@page { size: ' + W + 'mm ' + H + 'mm; margin: ' + M + 'mm; }');
              // 幅が用紙に収まらないときは縮める
              const avail = (W - 2 * M) * 96 / 25.4;
              const inner = (cur.kind === 'office' && OfficeView.content) ? OfficeView.content : target;
              const cw = Math.max(inner.scrollWidth || 0, target.scrollWidth || 0);
              if (cur.kind !== 'text' && cur.kind !== 'md' && cw > avail) {
                const z = Math.max(0.2, avail / cw);
                target.style.setProperty('--pr-zoom', String(z));
                PrintUI.undo.push(() => target.style.removeProperty('--pr-zoom'));
              }
            }
            PrintUI.markTarget(target);
            return true;
          },
          prepareCad(cur) {
            const o = PrintUI.cadOptions(cur);
            const res = CadPrint.buildSvg(cur.renderer, o);
            PrintUI.pageStyle('@page { size: ' + res.plan.PW + 'mm ' + res.plan.PH + 'mm; margin: 0; }');
            const pg = PrintUI.page(res.plan.PW, res.plan.PH);
            pg.innerHTML = res.svg;
            PrintUI.markTarget(PrintUI.root);
          },
          // 【変更 0.215】async にした。回しているときは回した画像を Blob で作る (下の rotatedImage)。
          //   回した画像を作れないときは、元の向きへ黙って戻さず、理由を出して印刷を止める
          //   (外部のコードレビュー_0213 の R2)。
          async prepareImage(cur) {
            const el = document.getElementById('view-image');
            const p = PrintUI.prefs;
            const ft = p.footer ? (cur.fd.name + (TiffPager.fileData === cur.fd && TiffPager.count > 1 ? '  ' + (TiffPager.index + 1) + ' / ' + TiffPager.count + ' ページ' : '') + '  ' + PrintUI.today()) : '';
            const rot = AppState.imgState.rot || 0;
            let img;
            if (rot) {
              const rr = await PrintUI.rotatedImage(el, rot, cur.fd.name);
              PrintUI.undo.push(() => URL.revokeObjectURL(rr.src));
              img = PrintUI.imagePage(rr.src, rr.w, rr.h, p.imgPaper, p.imgOrient, ft);
            } else {
              img = PrintUI.imagePage(el.currentSrc || el.src, el.naturalWidth, el.naturalHeight, p.imgPaper, p.imgOrient, ft);
            }
            PrintUI.markTarget(PrintUI.root);
            // 【変更 0.215】読めなかった画像では印刷へ進まない (0.214 までは decode の失敗を握りつぶしていた)
            try { await img.decode(); } catch (e) {
              if (!(img.naturalWidth > 0)) throw new Error('印刷する画像を読み込めませんでした。');
            }
            return img;
          },
          // 【追加 0.213・変更 0.215】表示中の画像を rot 度 (時計回り) 回した canvas。作れないときは例外。
          // 大きすぎる画像は 2,400 万画素 (A4 でおよそ 500dpi) まで、また一辺 16,384 画素までに縮める。
          // 0.214 までは総画素数しか見ず、100000×10 のような細長い画像では canvas が作れず、
          // toDataURL が「data:,」を返したまま印刷へ進んだ (外部のコードレビュー_0213 の R2)。
          rotatedCanvas(el, rot) {
            const nw = el.naturalWidth, nh = el.naturalHeight;
            if (!(nw > 0 && nh > 0)) throw new Error('表示中の画像の大きさが分かりません。');
            const SIDE = 16384;
            const k = Math.min(1, Math.sqrt(24e6 / (nw * nh)), SIDE / nw, SIDE / nh);
            const iw = Math.max(1, Math.round(nw * k)), ih = Math.max(1, Math.round(nh * k));
            const odd = rot % 180 !== 0;
            const c = document.createElement('canvas');
            c.width = odd ? ih : iw;
            c.height = odd ? iw : ih;
            const g = c.getContext('2d');
            if (!g || c.width !== (odd ? ih : iw) || c.height !== (odd ? iw : ih)) {
              c.width = c.height = 0;
              throw new Error('回した画像を作れませんでした (画像が大きすぎます)。');
            }
            g.translate(c.width / 2, c.height / 2);
            g.rotate(rot * Math.PI / 180);
            g.drawImage(el, -iw / 2, -ih / 2, iw, ih);
            return c;
          },
          // 【変更 0.215】Blob にして Object URL で返す ({ src, w, h })。0.214 までは同期の toDataURL で、
          // 色のある 2,400 万画素の PNG では 2 秒ほど画面が止まり、55 MB の文字列を持った
          // (コードレビュー_0213 の N3)。URL は呼び出し側が印刷の後片付けで revoke する。
          async rotatedImage(el, rot, name) {
            const c = PrintUI.rotatedCanvas(el, rot);
            try {
              // 写真 (JPEG) は JPEG、ほかは PNG にする (TIFF の白黒の図面を JPEG にすると線がにじむ)
              const jpeg = /\.(jpe?g)$/i.test(String(name || ''));
              const blob = await new Promise(res => {
                try { if (jpeg) c.toBlob(res, 'image/jpeg', 0.95); else c.toBlob(res, 'image/png'); } catch (e) { res(null); }
              });
              if (!blob || !blob.size) throw new Error('回した画像を作れませんでした。');
              return { src: URL.createObjectURL(blob), w: c.width, h: c.height };
            } finally {
              c.width = c.height = 0;
            }
          },
          // 【追加 0.215】パネルを通さない印刷の画像。回した画像を作れなければ準備しない (false)
          prepareImageSync(cur) {
            const el = document.getElementById('view-image');
            const p = PrintUI.prefs;
            const ft = p.footer ? (cur.fd.name + (TiffPager.fileData === cur.fd && TiffPager.count > 1 ? '  ' + (TiffPager.index + 1) + ' / ' + TiffPager.count + ' ページ' : '') + '  ' + PrintUI.today()) : '';
            const rot = AppState.imgState.rot || 0;
            if (rot) {
              const rr = PrintUI.rotatedImageSync(el, rot, cur.fd.name);
              if (!rr) { showToast('回した画像を作れませんでした。右下の印刷パネルから印刷してください', 'warn'); return false; }
              PrintUI.imagePage(rr.src, rr.w, rr.h, p.imgPaper, p.imgOrient, ft);
            } else {
              if (!(el.naturalWidth > 0)) return false;
              PrintUI.imagePage(el.currentSrc || el.src, el.naturalWidth, el.naturalHeight, p.imgPaper, p.imgOrient, ft);
            }
            PrintUI.markTarget(PrintUI.root);
            return true;
          },
          // 【追加 0.215】パネルを通さない印刷 (beforeprint、待てない) のための同期版。作れなければ null
          rotatedImageSync(el, rot, name) {
            let c = null;
            try {
              c = PrintUI.rotatedCanvas(el, rot);
              const jpeg = /\.(jpe?g)$/i.test(String(name || ''));
              const src = jpeg ? c.toDataURL('image/jpeg', 0.95) : c.toDataURL('image/png');
              if (!/^data:image\/(jpeg|png);base64,./.test(src.slice(0, 40))) return null;   // 「data:,」は失敗
              return { src, w: c.width, h: c.height };
            } catch (e) {
              console.debug('回した画像を作れませんでした', e);
              return null;
            } finally {
              if (c) c.width = c.height = 0;
            }
          },
          // 画面の canvas をそのまま 1 枚に (xlsx・PDFium・パネルを通さないとき)
          snapshotCanvas(container, cur) {
            let best = null, area = 0;
            for (const c of container.querySelectorAll('canvas')) {
              const r = c.getBoundingClientRect();
              const vis = Math.max(0, Math.min(r.right, innerWidth) - Math.max(r.left, 0)) * Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0));
              if (vis > area && c.width > 0 && c.height > 0) { best = c; area = vis; }
            }
            if (!best) return false;
            let url;
            try { url = best.toDataURL('image/png'); } catch (e) { return false; }
            const p = PrintUI.prefs;
            PrintUI.imagePage(url, best.width, best.height, p.imgPaper, 'auto', p.footer ? cur.fd.name + '  ' + PrintUI.today() : '');
            PrintUI.markTarget(PrintUI.root);
            return true;
          },
          // docx・pptx の表示中のページを印刷用の解像度で描き直す
          async prepareOoxml(cur) {
            const kind = cur.sub;
            if (kind === 'xlsx') return PrintUI.snapshotCanvas(OfficeView.el, cur);
            const v = OfficeView.lib.viewer;
            const idx = Math.max(0, (kind === 'docx' ? v.topVisiblePage : v.topVisibleSlide) | 0);
            // 【修正 0.205】待つ前にファイルを控える (待つ間に別の文書へ移っても、控えた文書だけを読む)
            const file = OfficeView.file;
            if (!file) return false;
            const m = await OoxmlLib.module(kind);
            PrintUI.checkSame(cur);
            const buf = await file.arrayBuffer();
            PrintUI.checkSame(cur);
            const opts = { useGoogleFonts: false, cjkFallback: 'jp' };
            const dpi = PrintUI.dpi();
            let doc = null, bmp = null;
            try {
              let Wmm, Hmm;
              if (kind === 'docx') {
                doc = await m.DocxDocument.load(buf, opts);
                const sz = doc.pageSize(idx) || doc.pageSize(0);
                Wmm = sz.widthPt * 25.4 / 72; Hmm = sz.heightPt * 25.4 / 72;
                bmp = await doc.renderPageToBitmap(idx, { width: Math.round(Wmm / 25.4 * dpi), dpr: 1 });
              } else {
                doc = await m.PptxPresentation.load(buf, opts);
                const sw = doc.slideWidth || 16, sh = doc.slideHeight || 9;
                const [W, H] = PrintUI.paperDims('A4', 'auto', sw >= sh);
                const k = Math.min((W - 16) / sw, (H - 16) / sh);
                Wmm = sw * k; Hmm = sh * k;
                bmp = await doc.renderSlideToBitmap(idx, { width: Math.round(Wmm / 25.4 * dpi), dpr: 1 });
              }
              // 画像は 1 枚ずつ PNG に縮めて持ち、canvas はすぐ捨てる
              const cv = document.createElement('canvas');
              cv.width = bmp.width; cv.height = bmp.height;
              const g = cv.getContext('2d');
              g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height);
              g.drawImage(bmp, 0, 0);
              const blob = await new Promise(res => cv.toBlob(res, 'image/png'));
              cv.width = cv.height = 1;
              if (!blob) return false;
              const url = URL.createObjectURL(blob);
              PrintUI.undo.push(() => URL.revokeObjectURL(url));
              let img;
              if (kind === 'docx') {
                // Word は文書の用紙の大きさのまま (余白は文書の中にある)
                const W = Math.round(Wmm * 10) / 10, H = Math.round(Hmm * 10) / 10;
                PrintUI.pageStyle('@page { size: ' + W + 'mm ' + H + 'mm; margin: 0; }');
                const pg = PrintUI.page(W, H);
                pg.classList.add('pr-imgpage');
                img = document.createElement('img');
                img.src = url;
                pg.appendChild(img);
              } else {
                img = PrintUI.imagePage(url, bmp.width, bmp.height, 'A4', 'auto', PrintUI.prefs.footer ? cur.fd.name + '  ' + (idx + 1) + ' 枚目  ' + PrintUI.today() : '', 8);
              }
              try { await img.decode(); } catch (e) {}
              PrintUI.markTarget(PrintUI.root);
              return true;
            } finally {
              if (bmp && bmp.close) { try { bmp.close(); } catch (e) {} }
              if (doc) { try { doc.destroy(); } catch (e) {} }
            }
          },
          // 【追加 0.246】フォルダの管理項目一覧を印刷用の表に組む (reports/管理項目一覧の改善案_0243.md の 1-B)。
          // 画面の表 (先頭 500 件・「…」で省略) ではなく、管理項目から全件を組み直す。1 ページ目の上に表題の欄、
          // 2 ページ目から左上に表題・右上に工事名称と出力日時、下にページ番号 (prepareAuth と同じ @page の余白の箱)。
          prepareRecords(cur) {
            const id = cur.fd && cur.fd.id;
            if (!id) return false;
            const d = recordTableData(id);
            if (!d.withFields.length) { showToast('この一覧には印刷する管理項目がありません', 'warning'); return false; }
            const [pap, ori] = String(PrintUI.prefs.recPaper || 'A4-land').split('-');
            const pd = PrintUI.PAPERS[pap] || PrintUI.PAPERS.A4;
            const W = ori === 'port' ? pd[0] : pd[1], H = ori === 'port' ? pd[1] : pd[0];
            const MX = 9;
            const info = AppState.projectInfo || {};
            const title = recordListTitle(id);
            const now = new Date();
            const stamp = now.getFullYear() + '年' + (now.getMonth() + 1) + '月' + now.getDate() + '日 ' +
              now.getHours() + '時' + String(now.getMinutes()).padStart(2, '0') + '分';
            const cssStr = v => '"' + String(v).replace(/[\\"]/g, '\\$&').replace(/[\r\n]+/g, ' ') + '"';
            const runHead = (info.name ? (info.nameLabel || '工事名称') + ': ' + info.name + '　　' : (info.folder ? '電子成果品: ' + info.folder + '　　' : '')) + '出力日時: ' + stamp;
            const mfont = 'font-family: "Yu Gothic UI", "Meiryo", sans-serif; color: #333; ';
            PrintUI.pageStyle('@page { size: ' + W + 'mm ' + H + 'mm; margin: 14mm ' + MX + 'mm 12mm; ' +
              '@top-left { content: ' + cssStr(title) + '; font-size: 7.5pt; ' + mfont + '} ' +
              '@top-right { content: ' + cssStr(runHead) + '; font-size: 7.5pt; ' + mfont + '} ' +
              '@bottom-center { content: counter(page) " / " counter(pages); font-size: 8pt; ' + mfont + '} } ' +
              '@page :first { @top-left { content: ""; } @top-right { content: ""; } }');   // none だと Edge の見出しが入る (0.243)
            const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
            const box = el('div', 'pr-rec');
            // ---- 表題の欄 ----
            const head = el('div', 'pr-rec-head');
            head.appendChild(el('h1', '', title));
            const line = (pairs) => {
              const p = el('p', 'pr-rec-line');
              pairs.filter(x => x[1]).forEach(([k, v]) => {
                const s = el('span', 'pr-rec-item');
                if (k) s.appendChild(el('b', '', k + ': '));
                s.appendChild(document.createTextNode(v));
                p.appendChild(s);
              });
              if (p.childNodes.length) head.appendChild(p);
            };
            line([['場所', recordListPlace(id)], ['', recordCountText(d)]]);
            line([[info.nameLabel || '工事名称', info.name], ['発注者', info.orderer], ['受注者', info.contractor]]);
            line([['出力日時', stamp], ['出力ソフトウェア', 'Qolédé ' + APP_VERSION]]);
            box.appendChild(head);
            const maps = d.withFields.map(r => new Map(r.f.fields));
            const heads = ['#', 'ファイル名'].concat(d.cols);
            const cell = (n, k) => k === 0 ? String(n + 1) : k === 1 ? d.withFields[n].f.name : (maps[n].get(d.cols[k - 2]) || '');
            // ---- 列の幅: 値の長さから決める (表の組み方は fixed。紙に出る幅が値で決まり、ページで変わらない) ----
            //   ・値が短い列 (番号・日付・ファイル名など、半角 16 字ぶんまで) はちょうどの幅で折り返さない
            //   ・長い列 (写真タイトル・写真区分など) は残りの幅を長さに応じて分け、折り返す
            //   ・用紙の幅に収まらなければ字を 60% まで小さくし、なお収まらなければ文字の途中でも折り返して知らせる
            //     (CSS の zoom は印刷で幅がずれたので使わず、字の大きさと列の幅を同じ割合で縮める)
            const dw = v => { let n = 0; for (const ch of String(v)) n += /[ -~｡-ﾟ]/.test(ch) ? 1 : 2; return n; };
            const FONT = 7.5, UNIT = FONT * 25.4 / 72 / 2, PAD = 2.4;   // 字の大きさ (pt)、半角 1 字の幅と、セルの余白・罫線 (mm)
            const units = heads.map((hd, k) => {
              let m = Math.min(dw(hd), 8);   // 見出しは折り返してよい
              for (let n = 0; n < d.withFields.length; n++) { const w = dw(cell(n, k)); if (w > m) m = w; }
              return Math.max(m, 2) + 1;
            });
            const SHORT = 17, LONG_MIN = 16, LONG_MAX = 120;
            const isShort = units.map(u => u <= SHORT);
            const availMm = W - 2 * MX;
            const baseU = units.reduce((t, u, k) => t + (isShort[k] ? u : LONG_MIN), 0);
            const padMm = units.length * PAD;
            let sc = 1, tight = false, widths;
            if (baseU * UNIT + padMm <= availMm) {
              // 残りを長い列に、長さに応じて分ける (多くても LONG_MAX 字ぶん。長い列が無ければ短い列を広げる)
              const want = units.map((u, k) => isShort[k] ? 0 : Math.min(u, LONG_MAX));
              const wantSum = want.reduce((t, v) => t + v, 0);
              const rest = availMm - padMm - units.reduce((t, u, k) => t + (isShort[k] ? u * UNIT : 0), 0);
              widths = units.map((u, k) => isShort[k] ? u * UNIT + PAD
                : (wantSum ? Math.max(LONG_MIN * UNIT, rest * want[k] / wantSum) : LONG_MIN * UNIT) + PAD);
            } else {
              sc = (availMm - padMm) / (baseU * UNIT);
              if (sc < 0.6) { sc = 0.6; tight = true; }
              widths = units.map((u, k) => (isShort[k] ? u : LONG_MIN) * UNIT * sc + PAD);
              if (tight) { const f = availMm / widths.reduce((t, v) => t + v, 0); widths = widths.map(w => w * f); }
            }
            const tableMm = widths.reduce((t, v) => t + v, 0);
            const tb = el('table', 'pr-rec-tbl');
            const cg = el('colgroup');
            widths.forEach(w => { const c = el('col'); c.style.width = (Math.floor(w * 100) / 100) + 'mm'; cg.appendChild(c); });
            tb.appendChild(cg);
            tb.style.width = (Math.floor(tableMm * 100) / 100) + 'mm';
            if (sc < 1) tb.style.fontSize = (Math.floor(FONT * sc * 100) / 100) + 'pt';
            if (tight) {
              tb.classList.add('pr-rec-tight');
              showToast('印刷: 列が多くて用紙の幅に収まらないので、文字の途中でも折り返します。用紙を横にするか A3 にすると読みやすくなります。', 'warning');
            }
            const th = el('thead'), hr = el('tr');
            heads.forEach((hd, k) => hr.appendChild(el('th', k === 0 ? 'c-no' : '', hd)));
            th.appendChild(hr);
            tb.appendChild(th);
            const body = el('tbody');
            for (let n = 0; n < d.withFields.length; n++) {
              const tr = el('tr');
              heads.forEach((hd, k) => tr.appendChild(el('td', k === 0 ? 'c-no' : (isShort[k] ? 'c-short' : ''), cell(n, k))));
              body.appendChild(tr);
            }
            tb.appendChild(body);
            box.appendChild(tb);
            PrintUI.root.appendChild(box);
            PrintUI.markTarget(PrintUI.root);
            return true;
          },
          // 【追加 0.219】信憑性確認・改ざん検知の一覧を印刷用の表に組む (画面の一覧と同じ行・同じ中身)
          // 【変更 0.241】PhotoManager の「信憑性確認結果」を参考に、表紙・確認が必要な写真・明細 (分類の見出し付き)
          // の 3 部に組む。2 ページ目から右上に工事名称と出力日時、下にページ番号 (@page の余白の箱)。
          prepareAuth() {
            const all = AuthList.rows;
            if (!all.length) return false;
            const [pap, ori] = String(PrintUI.prefs.authPaper || 'A4-port').split('-');
            const d = PrintUI.PAPERS[pap] || PrintUI.PAPERS.A4;
            const W = ori === 'port' ? d[0] : d[1], H = ori === 'port' ? d[1] : d[0];
            const info = AppState.projectInfo || {};
            const now = new Date();
            const stamp = now.getFullYear() + '年' + (now.getMonth() + 1) + '月' + now.getDate() + '日 ' +
              now.getHours() + '時' + String(now.getMinutes()).padStart(2, '0') + '分';
            const cssStr = v => '"' + String(v).replace(/[\\"]/g, '\\$&').replace(/[\r\n]+/g, ' ') + '"';
            const runHead = (info.name ? (info.nameLabel || '工事名称') + ': ' + info.name + '　　' : (info.folder ? '電子成果品: ' + info.folder + '　　' : '')) + '出力日時: ' + stamp;
            const mfont = 'font-family: "Yu Gothic UI", "Meiryo", sans-serif; color: #333; ';
            PrintUI.pageStyle('@page { size: ' + W + 'mm ' + H + 'mm; margin: 14mm 9mm 12mm; ' +
              '@top-right { content: ' + cssStr(runHead) + '; font-size: 7.5pt; ' + mfont + '} ' +
              '@bottom-center { content: counter(page) " / " counter(pages); font-size: 8pt; ' + mfont + '} } ' +
              '@page :first { @top-right { content: ""; } }');   // 【変更 0.243】none だと Edge の見出し (日付・題名) が表紙に入る
            const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
            const STAT = ['ok', 'ng', 'ng-img', 'ng-date', 'partial', 'none', 'error'];
            const count = rows => {
              const c = {};
              STAT.forEach(k => { c[k] = 0; });
              rows.forEach(x => { const st = x.r ? x.r.status : 'error'; c[STAT.includes(st) ? st : 'error']++; });
              return c;
            };
            const photos = all.filter(x => x.sec < 2), refs = all.filter(x => x.sec === 2), others = all.filter(x => x.sec === 3);
            const box = el('div', 'pr-auth');

            // ---- 表紙 ----
            const cover = el('section', 'pr-auth-cover');
            cover.appendChild(el('h1', '', 'デジタル工事写真　信憑性確認・改ざん検知結果'));
            const it = el('table', 'pr-auth-info');
            const addInfo = (k, v) => { if (!v) return; const tr = el('tr'); tr.appendChild(el('th', '', k)); tr.appendChild(el('td', '', v)); it.appendChild(tr); };
            addInfo('出力日時', stamp);
            addInfo(info.nameLabel || '工事名称', info.name);
            addInfo('発注者', info.orderer);
            addInfo('受注者', info.contractor);
            addInfo('電子成果品', info.folder);
            addInfo('出力ソフトウェア', 'Qolédé ' + APP_VERSION);
            cover.appendChild(it);
            cover.appendChild(el('h2', '', 'チェック結果'));
            const ct = el('table', 'pr-auth-count');
            const line = (tb, label, n, desc, cls) => {
              const tr = el('tr', cls || '');
              tr.appendChild(el('th', '', label));
              tr.appendChild(el('td', 'c-n', String(n)));
              tr.appendChild(el('td', 'c-u', '枚'));
              tr.appendChild(el('td', 'c-d', desc || ''));
              tb.appendChild(tr);
            };
            const c = count(photos);
            line(ct, '対象写真', photos.length, refs.length || others.length ? '参考図・PHOTO フォルダの外の画像は下に別に数える' : '', 'c-total');
            line(ct, 'OK', c.ok, '信憑性確認・改ざん検知値と一致 (正常)');
            line(ct, 'NG', c.ng, '画像と撮影日時の両方が一致しない', c.ng ? 'c-bad' : '');
            line(ct, 'NG(画像)', c['ng-img'], '画像が一致しない', c['ng-img'] ? 'c-bad' : '');
            line(ct, 'NG(撮影日時)', c['ng-date'], '撮影日時が一致しない', c['ng-date'] ? 'c-bad' : '');
            if (c.partial) line(ct, '一部未照合', c.partial, 'レイヤー化写真の一部の画像だけ照合できた', 'c-part');
            line(ct, '対象外', c.none, 'J-COMSIA 方式の信憑性確認・改ざん検知値が無い');
            if (c.error) line(ct, '読めません', c.error, 'ファイルが壊れているなどで読めない');
            cover.appendChild(ct);
            if (refs.length || others.length) {
              const brief = rows => {
                const k = count(rows);
                return [['OK', k.ok], ['NG', k.ng + k['ng-img'] + k['ng-date']], ['一部未照合', k.partial], ['対象外', k.none], ['読めません', k.error]]
                  .filter(p => p[1]).map(p => p[0] + ' ' + p[1]).join('・');
              };
              const et = el('table', 'pr-auth-count pr-auth-extra');
              if (refs.length) line(et, '参考図 (PHOTO/DRA)', refs.length, brief(refs), count(refs).ng + count(refs)['ng-img'] + count(refs)['ng-date'] ? 'c-bad' : '');
              if (others.length) line(et, 'PHOTO フォルダの外の画像', others.length, brief(others), count(others).ng + count(others)['ng-img'] + count(others)['ng-date'] ? 'c-bad' : '');
              cover.appendChild(et);
            }
            const bad = [];
            all.forEach((x, i) => { if (x.r && (/^ng/.test(x.r.status) || x.r.status === 'partial')) bad.push({ x, i }); });
            if (AuthList.ngOnly) cover.appendChild(el('p', 'pr-auth-sum', bad.length ? 'NG・一部未照合の写真だけを印刷 (全件の明細は省く)' : 'NG・一部未照合の写真はありません。'));
            const nt = document.querySelector('#overlay-auth .auth-note');
            if (nt) {
              const how = el('div', 'pr-auth-how');
              how.appendChild(el('h2', '', '照合のしかた'));
              how.appendChild(el('p', 'pr-auth-note', nt.textContent.replace(/\s+/g, ' ').trim()));
              cover.appendChild(how);
            }
            box.appendChild(cover);

            // ---- 表 (標準と詳しく) ----
            const shot = v => String(v || '').replace(/^(\d{4}):(\d\d):(\d\d)/, '$1/$2/$3');
            const shortName = x => /(^|\/)PHOTO\/(PIC|DRA)\/[^/]+$/i.test(x.path) ? x.path.split('/').pop() : x.path.split('/').slice(1).join('/') || x.path;
            const table = (list, mode, heads) => {
              const withTitle = list.some(t => t.x.title);
              let cols = mode === 'detail'
                ? [['No.', 'c-no'], ['写真タイトル', 'c-title'], ['ファイル', 'c-path'], ['信憑性確認・改ざん検知', 'c-res'], ['画像', 'c-yn'], ['撮影日時の値', 'c-yn'], ['撮影日時', 'c-shot'], ['作成ソフト・備考', 'c-soft']]
                : [['No.', 'c-no'], ['写真タイトル', 'c-title'], ['ファイル名', 'c-file'], ['撮影日時', 'c-shot'], ['信憑性確認・改ざん検知', 'c-res']];
              const keep = cols.map(cd => withTitle || cd[1] !== 'c-title');
              cols = cols.filter((cd, k) => keep[k]);
              const tb = el('table', 'pr-auth-tbl');
              const th = el('thead'), hr = el('tr');
              cols.forEach(cd => hr.appendChild(el('th', cd[1], cd[0])));
              th.appendChild(hr);
              tb.appendChild(th);
              const body = el('tbody');
              (heads ? AuthList.withHeads(list) : list).forEach(t => {
                if (t.head !== undefined) {
                  const tr = el('tr', 'pr-auth-head');
                  const td = el('td', '', t.head);
                  td.colSpan = cols.length;
                  td.style.paddingLeft = (1.2 + t.depth * 3.5) + 'mm';
                  tr.appendChild(td);
                  body.appendChild(tr);
                  return;
                }
                const { x, i } = t;
                const cc = AuthList.cells(x, i);   // No.・場所・結果・画像・撮影日時の値・撮影日時・作成ソフト・備考
                const vals = (mode === 'detail'
                  ? [cc[0], x.title || '', cc[1], cc[2], cc[3], cc[4], shot(x.r && x.r.shotAt), cc[6]]
                  : [cc[0], x.title || '', shortName(x), shot(x.r && x.r.shotAt), cc[2]]).filter((v, k) => keep[k]);
                const tr = el('tr', AuthList.rowClass(x));
                vals.forEach((v, k) => tr.appendChild(el('td', cols[k][1], v)));
                body.appendChild(tr);
              });
              tb.appendChild(body);
              return tb;
            };

            // ---- 確認が必要な写真 (NG・一部未照合) ----
            if (bad.length) {
              const sec = el('section', 'pr-auth-bad');
              sec.appendChild(el('h2', '', '確認が必要な写真 (NG・一部未照合)　' + bad.length + ' 枚'));
              sec.appendChild(table(bad, 'detail', false));
              box.appendChild(sec);
            }
            // ---- 明細 ----
            if (!AuthList.ngOnly) {
              const sec = el('section', 'pr-auth-list');
              sec.appendChild(el('h2', '', '信憑性確認・改ざん検知結果 (明細)'));
              sec.appendChild(table(all.map((x, i) => ({ x, i })), PrintUI.prefs.authCols === 'detail' ? 'detail' : 'std', true));
              box.appendChild(sec);
            }
            // 表紙に出せなかったものを知らせる (印刷は止めない)。markTarget より前に出して、紙には載せない
            const warn = [];
            if (!info.name) warn.push('工事名称 (INDEX_C.XML) が見つかりません');
            if (photos.length && !photos.some(x => x.heads && x.heads.length)) warn.push('写真の分類 (PHOTO.XML) が読めないので、場所の名前順にします');
            if (warn.length && typeof showToast === 'function') showToast('印刷: ' + warn.join('。') + '。', 'warning');
            PrintUI.root.appendChild(box);
            PrintUI.markTarget(PrintUI.root);
            return true;
          },
          // 【追加 0.205】印刷の準備を始めたときと表示中のファイルが違えば中止する
          checkSame(cur) {
            const i = AppState.currentIndex;
            const fd = (i >= 0 && i < AppState.files.length) ? AppState.files[i] : null;
            // 【修正 0.207】開き直しの世代も比べる (別のファイルへ移って戻った場合も中止する)
            if (fd !== cur.fd || AppState.previewToken !== cur.token) { const e = new Error('moved'); e.name = 'PrintMoved'; throw e; }
          },
          // パネルの「印刷」
          async run() {
            if (PrintUI.busy) return;
            const cur = PrintUI.current();
            if (!['cad', 'image', 'text', 'md', 'office', 'folder', 'ooxml', 'auth'].includes(cur.kind)) { PrintUI.open(); return; }
            PrintUI.busy = true;
            cur.token = AppState.previewToken;   // 【追加 0.207】
            const go = PrintUI.pop.querySelector('#pr-go');
            if (go) { go.disabled = true; go.textContent = '準備しています…'; }
            let ok = false;
            try {
              PrintUI.cleanup();
              if (cur.kind === 'cad') { PrintUI.prepareCad(cur); ok = true; }
              else if (cur.kind === 'auth') ok = PrintUI.prepareAuth();   // 【追加 0.219】
              else if (cur.kind === 'folder') ok = PrintUI.prepareRecords(cur);   // 【追加 0.246】
              else if (cur.kind === 'image') { await PrintUI.prepareImage(cur); ok = true; }   // 【変更 0.215】失敗は例外で止める
              else if (cur.kind === 'ooxml') ok = await PrintUI.prepareOoxml(cur);
              else ok = PrintUI.prepareLive(cur);
              if (ok) PrintUI.checkSame(cur);
            } catch (e) {
              if (e && e.name === 'PrintMoved') showToast('準備中に表示が変わったため、印刷を中止しました', 'warn');
              else { console.error(e); showToast('印刷の準備に失敗しました: ' + (e && e.message), 'error'); }
              ok = false;
            }
            PrintUI.busy = false;
            if (!ok) { PrintUI.cleanup(); if (go) { go.disabled = false; go.textContent = '印刷…'; } return; }
            PrintUI.close();
            PrintUI.prepared = true;
            // 描画が反映されてから印刷画面を開く
            await new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));
            try { PrintUI.checkSame(cur); } catch (e) {
              PrintUI.cleanup();
              showToast('準備中に表示が変わったため、印刷を中止しました', 'warn');
              return;
            }
            try { window.print(); } finally {
              // Edge の印刷画面は閉じるまで戻ってこない。閉じた後で片付ける (afterprint と二重でも害は無い)
              setTimeout(() => PrintUI.cleanup(), 0);
            }
          },
          // パネルを通さずに印刷されたときの準備 (待たずにできることだけ)
          prepareSync() {
            const cur = PrintUI.current();
            PrintUI.cleanup();
            let ok = false;
            if (cur.kind === 'cad') { PrintUI.prepareCad(cur); ok = true; }
            else if (cur.kind === 'auth') ok = PrintUI.prepareAuth();   // 【追加 0.219】
            else if (cur.kind === 'image') ok = PrintUI.prepareImageSync(cur);   // 【変更 0.215】
            else if (cur.kind === 'folder') ok = PrintUI.prepareRecords(cur);   // 【追加 0.246】
            else if (['text', 'md', 'office'].includes(cur.kind)) ok = PrintUI.prepareLive(cur);
            else if (cur.kind === 'ooxml') ok = PrintUI.snapshotCanvas(OfficeView.el, cur);
            else if (cur.kind === 'pdf' && cur.mode === 'pdfjs') ok = PrintUI.snapshotCanvas(document.getElementById('view-pdf'), cur);
            if (ok) PrintUI.prepared = true;
            else PrintUI.cleanup();
          }
        };
        TouchUI.init();    // 【追加 0.194】
        PrintUI.init();    // 【追加 0.201】
        TreeAuth.init();   // 【追加 0.219】⚙ の設定の行は印刷・操作盤の行の後に置く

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
    