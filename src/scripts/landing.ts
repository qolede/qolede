
      // =================================================================================================
      // 【0.101】版番号は MAME 方式にする。先頭は常に "0." で、以降を 1 ずつ増やす。
      //   … 0.98 → 0.99 → 0.100 → 0.101 → …
      // 桁上がりで 1.0 になることは無く、永久に 1 未満のままになる。
      // (旧 1.00 は 0.100 に読み替える)
      //
      // 版番号の実体はこの APP_VERSION だけ。起動画面の版番号の欄 (#app-version など) の
      // 文字列は JavaScript を切っている場合の控えなので、次からはここだけ直せばよい。
      // 【変更 0.166】<title> は「Qolédé」のままにし、版番号は入れない。
      // 【変更 0.454】<title> を「Qolédé 0.NNN」にした。npm run bump がここと一緒に書き換える。
      // =================================================================================================
      const APP_VERSION = '0.3757';
      // 【追加 0.164】起動画面の下端に出す更新日。版番号を上げるときに一緒に直す。
      const APP_UPDATED = '2026-12-12';
      (function () {
        // 【変更 0.166】タブの題名 (document.title) は書き換えない (0.164 までは「電子成果品ビューワ0.164」にしていた)。
        // 【変更 0.454】題名の版番号は HTML の <title> に初めから書いてある (bump が入れる)。
        // 版番号は、起動画面の右上の札 (#app-version) と下端 (#qd-footer-ver) に入れる。
        const el = document.getElementById('app-version');
        if (el) el.textContent = APP_VERSION;
        // 【追加 0.164】フッターの「版 0.179 (2026-10-02 更新)」
        const fv = document.getElementById('qd-footer-ver');
        if (fv) fv.textContent = APP_VERSION + ' (' + APP_UPDATED + ' 更新)';
      })();
      // 【追加 0.1261】古いブラウザーの知らせ (0.1261 のレビューの R4)。本体は Edge・Chrome 134 から使える書き方 (using など) を使うので、
      // それより前のブラウザーでは本体のスクリプトが読めず、起動画面のボタンを押しても何も起きなかった。using と同じ版で入った
      // DisposableStack が無ければ、起動画面の上に知らせを出す (この部分は古いブラウザーでも動く書き方にしておく)
      (function () {
        if (typeof DisposableStack === 'function') return;
        const ss = document.getElementById('start-screen');
        if (!ss) return;
        const n = document.createElement('div');
        n.id = 'qd-old-browser';
        n.setAttribute('role', 'alert');
        n.style.cssText = 'margin: 12px auto; max-width: 46em; padding: 12px 16px; border: 2px solid #c62828; border-radius: 8px; background: #fff3f3; color: #b71c1c; font-weight: bold; line-height: 1.6;';
        n.textContent = 'このブラウザーは古いため、Qolédé を動かせません。Microsoft Edge または Google Chrome を 134 以降 (2025 年 3 月以降の版) に更新してから開き直してください。';
        ss.insertBefore(n, ss.firstChild);
      })();
      // 【追加 0.214】起動画面のライセンスと謝辞は畳んであるので、印刷するときだけ開き、終わったら戻す
      // 【変更 0.494】対応形式の「拡張子と詳しい説明」(details.qd-fmt-more) も同じように開く
      (function () {
        let opened: HTMLDetailsElement[] = [];
        window.addEventListener('beforeprint', () => {
          const ss = document.getElementById('start-screen');
          if (!ss || ss.style.display === 'none') return;
          opened = Array.from(ss.querySelectorAll<HTMLDetailsElement>('details.qd-fold:not([open]), details.qd-fmt-more:not([open])'));
          opened.forEach(d => { d.open = true; });
        });
        window.addEventListener('afterprint', () => { opened.forEach(d => { d.open = false; }); opened = []; });
      })();
      // 【追加 0.1811】本体が動き出す前に押された「電子成果品フォルダを開く」「ZIP を開く」を受け止める。
      // 本体 (後ろの type="module" のスクリプト) は大きく、読み終えて動き出すまでに時間がかかる (この PC の Chromium で約 0.6 秒、
      // 遅い PC ではその何倍か)。ボタンは先に画面に出るので、0.1781 まではその間に押しても何も起きず (押したことが捨てられ)、
      // もう一度押すまで選ぶ画面が出なかった。
      // ・フォルダ: 押したその場で選ぶ画面 (showDirectoryPicker) を開き、選ばれた扱い口の Promise を window.QdEarlyFolder.pick に置く。
      //   本体は動き出したときにこれを受け取り、いつもと同じ流れで読む (src/app/shell/start.ts の takeEarlyClicks)。
      //   showDirectoryPicker が無いブラウザー (input の webkitdirectory で選ぶもの) は、押したことだけを覚える。
      // ・ZIP: 押したことだけを覚え、本体が動き出したときに押し直す (利用者の操作の権利は押してから数秒は残る)。
      // 本体が動き出した後 (ready) は、何もしない (本体の受け手が動く)。
      // 【追加 0.1811】前に「最近開いた成果品」を出していたら、本体が一覧を読む前から、題字を小さくした並び (qd-has-recent) と、
      // 覚えておいた文字の仮の行で描く (仮の行は押しても何もしない。本体が一覧を読むと本物の行に替わる)。
      // 0.1781 までは本体が動き出して一覧を読み終えた時 (作者の PC の Edge で起動から約 1.1 秒) に並びが変わり、
      // 「電子成果品フォルダを開く」が上へ約 230 px 跳んだので、見えた所を押そうとすると外れた (作者の「履歴があると遅い」)。
      // 覚えるのは src/app/shell/recent-open.ts (RECENT_SHOWN_KEY・RecentOpen.text)。履歴を持てないブラウザーでは使わない
      // 【変更 0.1821】「履歴を持てない」の見分けを本体 (src/common/recent-store.ts の recentSupported) と同じにした (31 回目のレビュー R2)。
      //   0.1811 は showDirectoryPicker だけを見たので、本体が履歴を出さない (一覧を取り除く) ブラウザーでも題字が小さいまま残りえた。
      // 【追加 0.1821】仮の行を押したら、押したことを覚える (window.QdEarlyFolder.recent)。本体が一覧を読み終えたとき、押してから 4 秒までで
      //   同じ行ならその成果品を開く (src/app/shell/recent-open.ts の takeEarlyRecent)。0.1811 は押しても何も起きず、押したことが捨てられた (R1)。
      // 【追加 0.1821】日付の言い方 (「今日 14:30」など) は覚えた日のものなので、日が変わっていたら仮の行には出さない (R2)
      (function () {
        try {
          if (typeof window.showDirectoryPicker !== 'function' || !window.indexedDB || typeof window.FileSystemHandle !== 'function' ||
            typeof (window.FileSystemHandle as any).prototype.requestPermission !== 'function') return;
          const list = JSON.parse(localStorage.getItem('edeliv-viewer-recent-shown') || '[]');
          const ss = document.getElementById('start-screen');
          const box = document.getElementById('qd-recent');
          const ul = box && box.querySelector('ul');
          if (!Array.isArray(list) || !list.length || !ss || !box || !ul) return;
          ss.classList.add('qd-has-recent');
          const now = new Date();
          const today = now.getFullYear() + '-' + (now.getMonth() + 1) + '-' + now.getDate();
          list.slice(0, 5).forEach(function (t, i) {
            const li = document.createElement('li');
            if (t.gone) li.className = 'qd-recent-gone';
            const open = document.createElement('button');
            open.type = 'button';
            open.className = 'qd-recent-open';
            const ic = document.createElement('span');
            ic.className = 'qd-recent-ic';
            ic.setAttribute('aria-hidden', 'true');
            ic.textContent = t.dir ? '📁' : '🗜';
            const nm = document.createElement('span');
            nm.className = 'qd-recent-nm';
            const b = document.createElement('b');
            b.textContent = String(t.name);
            const sub = document.createElement('small');
            sub.textContent = String(t.sub);
            nm.append(b, sub);
            const dt = document.createElement('span');
            dt.className = 'qd-recent-dt';
            dt.textContent = t.day === today ? String(t.when) : '';
            open.append(ic, nm, dt);
            open.addEventListener('click', function () {
              const early = window.QdEarlyFolder;
              if (!early) return;
              early.recent = { at: performance.now(), i: i, name: String(t.name) };
              const status = document.getElementById('loading-status');
              if (status) status.textContent = '準備をしています…';
            });
            const x = document.createElement('button');
            x.type = 'button';
            x.className = 'qd-recent-x';
            x.textContent = '×';
            x.tabIndex = -1;
            li.append(open, x);
            ul.appendChild(li);
          });
          box.hidden = false;
        } catch (e) { /* 読めなければ、本体が一覧を読んでから決める */ }
      })();
      (function () {
        const main = document.getElementById('folder-btn') as HTMLButtonElement | null;
        const zip = document.getElementById('zip-btn');
        const status = document.getElementById('loading-status');
        const early: NonNullable<Window['QdEarlyFolder']> = { ready: false, pick: null, folderAt: 0, zipAt: 0, recent: null, drop: null };
        window.QdEarlyFolder = early;
        const wait = function () { if (!early.ready && status) status.textContent = '準備をしています…'; };
        if (main) main.addEventListener('click', function () {
          if (early.ready || early.pick || main.disabled) return;
          if (typeof window.showDirectoryPicker !== 'function') { early.folderAt = performance.now(); wait(); return; }
          main.disabled = true;
          main.classList.add('is-busy');
          const ss = document.getElementById('start-screen');
          if (ss) ss.classList.add('qd-still');
          early.pick = window.showDirectoryPicker();
          // 選び終えても本体がまだなら、待っていることを出す (取り消しは本体が受け取って戻す)
          early.pick.then(wait, function () {});
        });
        if (zip) zip.addEventListener('click', function () {
          if (early.ready) return;
          early.zipAt = performance.now();
          wait();
        });
        // 【追加 0.3361】本体が動き出す前に落としたフォルダ・ZIP も受け止める。0.3351 までは、ドロップの受け手は本体が動き出してから
        // 付いたので (作者の PC の Edge で起動から約 0.7〜0.9 秒)、それより前に落とすとブラウザーがそのファイルを開いて Qolédé の画面から離れた。
        // 落とした物は drop の処理の中でしか取り出せないので、ここで取り出して window.QdEarlyFolder.drop に置き、
        // 本体が動き出したときに読む (src/app/shell/start.ts の dropOf・openDropped・takeEarlyClicks。形も dropOf と同じ)。
        // 本体が動き出した後は何もしない (本体の受け手が動く)
        const hasFiles = function (e: DragEvent) { return !!e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') >= 0; };
        window.addEventListener('dragover', function (e) {
          if (early.ready || !hasFiles(e)) return;
          e.preventDefault();   // 落とせる場所にする (しないとブラウザーがファイルを開いてしまう)
          if (e.dataTransfer) e.dataTransfer.dropEffect = early.drop || early.pick ? 'none' : 'copy';
        });
        window.addEventListener('drop', function (e) {
          if (early.ready || !hasFiles(e)) return;
          e.preventDefault();
          if (early.drop || early.pick || !e.dataTransfer) return;
          const items = Array.prototype.filter.call(e.dataTransfer.items || [], function (it) { return it.kind === 'file'; });
          const it = items.length === 1 ? items[0] : null;
          early.drop = {
            count: items.length,
            entry: it && it.webkitGetAsEntry ? it.webkitGetAsEntry() : null,
            file: it && it.getAsFile ? it.getAsFile() : null,
            handle: it && it.getAsFileSystemHandle ? it.getAsFileSystemHandle().catch(function () { return null; }) : null,
          };
          wait();
        });
      })();
      // 【追加 0.164】起動画面 (ランディングページ) の小さな仕掛け 2 つ。
      (function () {
        const ss = document.getElementById('start-screen');
        const main = document.getElementById('folder-btn');
        if (!ss || !main) return;
        // ・起動直後から Space・PageDown・矢印でスクロールできるよう、
        //   スクロールする箱 (#start-screen) にフォーカスを置く。
        try { ss.focus({ preventScroll: true }); } catch (e) {}
        // ・ページ下の「開く」ボタンは、上のボタンを押したのと同じにする。
        //   読み込みの進み具合は上のボタンの下に出るので、先頭へ戻す。
        //   click() は利用者のクリックの中で呼ぶので、フォルダ選択の
        //   ダイアログを開くのに要る「利用者の操作」もそのまま引き継がれる。
        const reduce = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
        document.querySelectorAll('[data-open-folder]').forEach(function (b) {
          b.addEventListener('click', function () {
            main.click();
            ss.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
          });
        });
        // 【追加 0.931】ページ下の「ZIP を開く」も、上の「ZIP を開く」(#zip-btn) を押したのと同じにする
        const zipMain = document.getElementById('zip-btn');
        document.querySelectorAll('[data-open-zip]').forEach(function (b) {
          b.addEventListener('click', function () {
            if (zipMain) zipMain.click();
            ss.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
          });
        });
      })();
      // 【削除 0.896】起動画面の背景アニメーション (マンデルブロ集合の名所巡り・シャボン玉・粒子と線・水面) と、
      // それを選ぶ「起動画面の見た目」の欄を取り除いた (オープンソースとしての公開に向けて。作者の依頼)。
      // 背景は地の色 (--qd-ink) だけ。0.895 までのコードは git の履歴にある。
