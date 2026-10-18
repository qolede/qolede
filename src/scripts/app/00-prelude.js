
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
