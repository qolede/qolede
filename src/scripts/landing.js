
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
      const APP_VERSION = '0.1354';
      // 【追加 0.164】起動画面の下端に出す更新日。版番号を上げるときに一緒に直す。
      const APP_UPDATED = '2026-12-07';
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
        let opened = [];
        window.addEventListener('beforeprint', () => {
          const ss = document.getElementById('start-screen');
          if (!ss || ss.style.display === 'none') return;
          opened = Array.from(ss.querySelectorAll('details.qd-fold:not([open]), details.qd-fmt-more:not([open])'));
          opened.forEach(d => { d.open = true; });
        });
        window.addEventListener('afterprint', () => { opened.forEach(d => { d.open = false; }); opened = []; });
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
