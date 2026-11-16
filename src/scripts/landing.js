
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
      const APP_VERSION = '0.821';
      // 【追加 0.164】起動画面の下端に出す更新日。版番号を上げるときに一緒に直す。
      const APP_UPDATED = '2026-11-17';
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
      })();
      // =================================================================================================
      // 【追加 0.171】起動画面の背景: シャボン玉 (SVG Bubbles を元にした)
      // 【戻す 0.286】0.271 で外したが、WebGL で描けないときの背景として 0.270 のまま戻した。
      // マンデルブロ集合の名所巡り (下) が WebGL で描けない・途中で失われたときに、qdStartBubbles() で始める。
      //
      //
      // 0.169 の「点の野原」をやめ、SVG Bubbles の玉 (背景の色は除く) にした。
      // 玉の形は HTML の #qd-bubble-defs (グラデーションとマスク) と #qd-bubble-tpl (玉 1 つ)。
      // ここでは、玉を写して増やし、画面の辺から辺へ漂わせ、クリックではじけさせる。
      //
      // 元にしたもの: SVG Bubbles by yoksel (@yoksel)
      //   https://codepen.io/yoksel/pen/EyZgLo (2016-06-24 作成)
      //   MIT License。著作権表示と許諾の文 (CodePen の License 欄の表記のまま):
      //
      //   Copyright (c) 2026 by yoksel (https://codepen.io/yoksel/pen/EyZgLo)
      //
      //   Permission is hereby granted, free of charge, to any person obtaining a copy
      //   of this software and associated documentation files (the "Software"), to deal
      //   in the Software without restriction, including without limitation the rights
      //   to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
      //   copies of the Software, and to permit persons to whom the Software is
      //   furnished to do so, subject to the following conditions:
      //
      //   The above copyright notice and this permission notice shall be included in
      //   all copies or substantial portions of the Software.
      //
      //   THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
      //   IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
      //   FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
      //   AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
      //   LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
      //   OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
      //   SOFTWARE.
      //
      // 元から変えた点:
      //   ・背景の色 (黄〜金〜青緑〜藍の放射グラデーション)、題字「Bubbles」、題字の書体
      //     (Google Fonts) は使わない。
      //   ・GSAP (TweenMax) の代わりに、ブラウザの Web Animations API で動かす
      //     (GSAP のライセンスは本ソフトウェアの GPLv3 と合わないため、取り込まない)。
      //   ・玉の色を起動画面の 4 色にした (CSS の .qd-sky と HTML の #qd-bubble-defs)。
      //     暗い地では「乗算」で重ねると玉が見えなくなるので、ふつうに重ねる。
      //   ・玉の数は画面の広さに合わせる (8〜25 個。元は 25 個)。
      //   ・最初は画面の中に散らし、0〜2 秒のうちに動き出す (元は辺の上から、0〜7 秒)。
      //   ・玉は文字の後ろにあるので、玉の上をクリックしたとき (リンクやボタンの上でなく、
      //     文字を選んでいないとき) に、その玉をはじけさせる。玉の上ではマウスの形を指にする。
      //   ・はじけた玉は、その場を漂い続け、2 秒後に大きさを変えて戻る。
      //   ・【変更 0.238】はじける様子を見やすくした。玉はふくらみながら消え、しぶきと縁の輪は
      //     背景の層の外 (#qd-pops) で、元より長く (しぶき 0.75 秒) 広がって消える。
      //   ・起動画面を閉じたら止めて、玉を取り除く。
      //   ・「動きを抑える」設定のときは、玉を散らして置くだけにする (動かさず、はじけない)。
      // =================================================================================================
      let qdBubblesStarted = false;
      // 【追加 0.471】シャボン玉を止める関数 (動いている間だけ入る)。背景を選び直したとき (下の qdApplySky) に呼ぶ
      let qdBubblesStop = null;
      function qdStopBubbles() {
        if (qdBubblesStop) qdBubblesStop();
      }
      function qdStartBubbles() {
        if (qdBubblesStarted) return;
        qdBubblesStarted = true;
        const ss = document.getElementById('start-screen');
        const sky = document.getElementById('qd-sky');
        const tpl = /** @type {HTMLTemplateElement | null} */ (document.getElementById('qd-bubble-tpl'));
        const pops = document.getElementById('qd-pops');   // 【追加 0.238】はじけの層
        const SVGNS = 'http://www.w3.org/2000/svg';
        if (!ss || !sky || !tpl || !tpl.content || !tpl.content.firstElementChild || !sky.animate) return;
        const reduce = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
        const MIN_SIZE = 50, MAX_SIZE = 200;   // 玉の大きさ (px)
        const TIME = 7, MIN_TIME = 4;          // 片道にかける時間 (秒)。玉ごとに 4〜11 秒
        const SIDES = ['top', 'right', 'bottom', 'left'];
        const INTERACTIVE = 'a, button, input, select, textarea, label, summary, [role="button"], [contenteditable]';

        let width = 0, height = 0;
        function measure() {
          const box = sky.getBoundingClientRect();
          width = box.width || window.innerWidth;
          height = box.height || window.innerHeight;
        }

        function Bubble() {
          this.el = tpl.content.firstElementChild.cloneNode(true);
          this.body = this.el.querySelector('.qd-bubble-body');
          this.side = '';
          this.anim = null;
          this.popped = false;
          this.time = (Math.random() * TIME + MIN_TIME) * 1000;
          this.setSize();
          // 最初は画面の中に散らす
          this.x = Math.round(Math.random() * Math.max(0, width - this.size));
          this.y = Math.round(Math.random() * Math.max(0, height - this.size));
          this.place();
          sky.appendChild(this.el);
        }

        Bubble.prototype.setSize = function () {
          this.size = Math.round(Math.random() * (MAX_SIZE - MIN_SIZE)) + MIN_SIZE;
          this.el.style.width = this.size + 'px';
          this.el.style.height = this.size + 'px';
        };

        Bubble.prototype.place = function () {
          this.el.style.transform = 'translate(' + this.x + 'px, ' + this.y + 'px)';
        };

        // 画面の 4 辺のうち、今いる辺とは別の辺を選び、その上の 1 点を返す
        Bubble.prototype.pick = function () {
          const maxX = Math.max(0, width - this.size);
          const maxY = Math.max(0, height - this.size);
          const rx = Math.round(Math.random() * maxX);
          const ry = Math.round(Math.random() * maxY);
          const points = {
            top: { x: rx, y: 0 },
            right: { x: maxX, y: ry },
            bottom: { x: rx, y: maxY },
            left: { x: 0, y: ry }
          };
          const side = this.side;
          const keys = SIDES.filter(function (s) { return s !== side; });
          this.side = keys[Math.floor(Math.random() * keys.length)];
          return points[this.side];
        };

        // 次の辺へ漂う。着いたら、その位置を書き留めてから次へ。
        Bubble.prototype.move = function (delay) {
          const self = this;
          const to = this.pick();
          const a = this.el.animate([
            { transform: 'translate(' + this.x + 'px, ' + this.y + 'px)' },
            { transform: 'translate(' + to.x + 'px, ' + to.y + 'px)' }
          ], { duration: this.time, delay: delay, easing: 'ease-in-out', fill: 'forwards' });
          this.anim = a;
          a.onfinish = function () {
            if (!running) return;
            self.x = to.x;
            self.y = to.y;
            self.place();
            a.cancel();
            self.move(0);
          };
        };

        // 【追加 0.238】はじけの層に、玉の今の位置でしぶきと輪を描き、終わったら取り除く
        function burst(box) {
          if (!pops) return;
          const fx = document.createElementNS(SVGNS, 'svg');
          fx.setAttribute('class', 'qd-pop');
          fx.setAttribute('viewBox', '0 0 200 200');
          fx.setAttribute('focusable', 'false');
          fx.style.width = box.width + 'px';
          fx.style.height = box.height + 'px';
          fx.style.transform = 'translate(' + box.left + 'px, ' + box.top + 'px)';
          const ring = document.createElementNS(SVGNS, 'circle');
          ring.setAttribute('cx', '100');
          ring.setAttribute('cy', '100');
          ring.setAttribute('r', '97');
          ring.setAttribute('fill', 'none');
          ring.setAttribute('stroke', 'currentColor');
          ring.setAttribute('stroke-width', '3');
          const drops = document.createElementNS(SVGNS, 'use');
          drops.setAttribute('href', '#qd-bub-splash');
          drops.setAttribute('width', '200');
          drops.setAttribute('height', '200');
          fx.appendChild(ring);
          fx.appendChild(drops);
          pops.appendChild(fx);
          ring.animate([
            { transform: 'scale(1)', opacity: 0.9 },
            { transform: 'scale(1.35)', opacity: 0 }
          ], { duration: 400, easing: 'ease-out' });
          drops.animate([
            { transform: 'scale(0.6)', opacity: 1, offset: 0 },
            { transform: 'scale(1.25)', opacity: 1, offset: 0.35 },
            { transform: 'scale(1.7)', opacity: 0, offset: 1 }
          ], { duration: 750, easing: 'cubic-bezier(.2, .7, .3, 1)' }).onfinish = function () {
            fx.remove();
          };
        }

        // はじける。玉をふくらませながら消し、しぶきと輪を広げて消し、2 秒後に大きさを変えて戻る。
        Bubble.prototype.pop = function () {
          if (this.popped) return;
          this.popped = true;
          const self = this;
          burst(this.el.getBoundingClientRect());
          this.body.style.opacity = '0';
          this.body.style.transform = 'scale(0)';
          this.body.animate([
            { transform: 'scale(1)', opacity: 1 },
            { transform: 'scale(1.15)', opacity: 0 }
          ], { duration: 220, easing: 'ease-out' });
          setTimeout(function () {
            if (!running) return;
            self.setSize();
            self.body.style.opacity = '';
            self.body.style.transform = '';
            self.body.animate([
              { transform: 'scale(0)', opacity: 0 },
              { transform: 'scale(1)', opacity: 1 }
            ], { duration: 300, easing: 'ease-out' }).onfinish = function () {
              self.popped = false;
            };
          }, 150 + 2000);
        };

        // (x, y) にある玉 (いちばん手前のもの)。はじけている玉は数えない。
        function bubbleAt(x, y) {
          for (let i = bubbles.length - 1; i >= 0; i--) {
            const b = bubbles[i];
            if (b.popped) continue;
            const r = b.el.getBoundingClientRect();
            const dx = x - (r.left + r.width / 2), dy = y - (r.top + r.height / 2);
            if (dx * dx + dy * dy <= r.width * r.width / 4) return b;
          }
          return null;
        }

        let running = true, mo = null, still = false;   // 【追加 0.221】still: フォルダを開く操作中で止めている
        const bubbles = [];
        let onClick = null, onMove = null, onLeave = null;   // 【追加 0.471】起動画面に付けた受け手 (止めるときに外す)

        function stop() {
          running = false;
          // 【追加 0.471】背景を選び直したときに、もう一度始められるようにする
          qdBubblesStarted = false;
          if (qdBubblesStop === stop) qdBubblesStop = null;
          if (onClick) ss.removeEventListener('click', onClick);
          if (onMove) ss.removeEventListener('pointermove', onMove);
          if (onLeave) ss.removeEventListener('pointerleave', onLeave);
          onClick = onMove = onLeave = null;
          if (mo) mo.disconnect();
          mo = null;
          window.removeEventListener('resize', measure);
          ss.classList.remove('qd-on-bubble');
          bubbles.forEach(function (b) {
            if (b.anim) b.anim.cancel();
            b.el.remove();
          });
          bubbles.length = 0;
          if (pops) pops.textContent = '';   // 【追加 0.238】
        }

        qdBubblesStop = stop;   // 【追加 0.471】
        measure();
        // 玉の数は画面の広さに合わせる (1280×720 で 25 個、スマホ幅で 8 個)
        const count = Math.round(Math.min(25, Math.max(8, width * height / (1280*720/25))));
        for (let i = 0; i < count; i++) bubbles.push(new Bubble());
        window.addEventListener('resize', measure);
        // 成果品を読み込んで起動画面を閉じたら止める (initTrees が display を none にする)
        if (window.MutationObserver) {
          mo = new MutationObserver(function () {
            if (ss.style.display === 'none') { stop(); return; }
            // 【追加 0.221】ボタンを押したら (class「qd-still」) 泡を止め、外れたら続きから動かす
            const s = ss.classList.contains('qd-still');
            if (s === still) return;
            still = s;
            bubbles.forEach(function (b) {
              if (!b.anim) return;
              try { if (still) b.anim.pause(); else b.anim.play(); } catch (e) {}
            });
            if (still) ss.classList.remove('qd-on-bubble');
          });
          mo.observe(ss, { attributes: true, attributeFilter: ['style', 'class'] });
        }
        if (reduce) return;

        bubbles.forEach(function (b) { b.move(Math.random() * 2000); });

        // 玉は文字の後ろにあるので、クリックした位置に玉があるかを調べてはじけさせる
        function onTarget(e) {
          return !(e.target && e.target.closest && e.target.closest(INTERACTIVE));
        }
        // 【変更 0.471】受け手を変数に入れ、止めるとき (stop) に外す
        onClick = function (e) {
          if (!running || still || !onTarget(e)) return;   // 【変更 0.221】止めている間ははじけない
          if (window.getSelection && String(window.getSelection())) return;   // 文字を選んだとき
          const b = bubbleAt(e.clientX, e.clientY);
          if (b) {
            b.pop();
            ss.classList.remove('qd-on-bubble');
          }
        };
        ss.addEventListener('click', onClick);
        // 玉の上ではマウスの形を指にする (1 コマに 1 回だけ調べる)
        let hoverEvent = null, hoverRaf = 0;
        onMove = function (e) {
          if (!running || still || e.pointerType !== 'mouse') return;   // 【変更 0.221】
          hoverEvent = e;
          if (hoverRaf) return;
          hoverRaf = requestAnimationFrame(function () {
            hoverRaf = 0;
            if (!running) return;
            const ev = hoverEvent;
            ss.classList.toggle('qd-on-bubble', onTarget(ev) && !!bubbleAt(ev.clientX, ev.clientY));
          });
        };
        ss.addEventListener('pointermove', onMove, { passive: true });
        onLeave = function () {
          ss.classList.remove('qd-on-bubble');
        };
        ss.addEventListener('pointerleave', onLeave);
      }
      // =================================================================================================
      // 【変更 0.271】起動画面の背景: マンデルブロ集合の名所巡り (Sightseeing tour of the Mandelbrot set を元にした)
      //
      // 0.171〜0.270 のシャボン玉 (SVG Bubbles を元にした) をやめ、マンデルブロ集合の決まった名所 29 か所を、
      // 寄ったり引いたりしながら順に巡る絵にした。#qd-sky の中に canvas を作り、WebGL のシェーダーで
      // 1 画素ずつ色を決める。
      //
      // 元にしたもの: Sightseeing tour of the Mandelbrot set by Dillon (@Dillo)
      //   https://codepen.io/Dillo/pen/WNZvXpy
      //   MIT License。著作権表示と許諾の文 (CodePen の License 欄の表記のまま):
      //
      //   Copyright (c) 2026 by Dillon (https://codepen.io/Dillo/pen/WNZvXpy)
      //
      //   Permission is hereby granted, free of charge, to any person obtaining a copy
      //   of this software and associated documentation files (the "Software"), to deal
      //   in the Software without restriction, including without limitation the rights
      //   to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
      //   copies of the Software, and to permit persons to whom the Software is
      //   furnished to do so, subject to the following conditions:
      //
      //   The above copyright notice and this permission notice shall be included in
      //   all copies or substantial portions of the Software.
      //
      //   THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
      //   IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
      //   FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
      //   AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
      //   LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
      //   OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
      //   SOFTWARE.
      //
      // 元から変えた点:
      //   ・元も外部のライブラリは使っていない。HTML の「change color animation」の札と「Click canvas to
      //     pause / resume」の案内、書体 (Verdana) の指定は使わない。色は元の既定 (colorSchema 0。
      //     繰り返しを終えた値を cos・sin で色にする) だけにした。
      //   ・canvas は画面全体でなく、背景の層 (#qd-sky。濃さ 40%) の中に置き、層の大きさに合わせる。
      //     大きさは層が変わったときだけ変える (元は描くたびに canvas の幅・高さを入れ直していた)。
      //   ・端末が対応していれば highp で計算する (元は mediump。mediump が 16 ビットの端末でも粗くならない)。
      //     【変更 0.272】ただし highp も 32 ビットなので、いちばん深く寄る名所 (高さ 0.0001 など) では、
      //     数画素ずつのかたまりが見える (元と同じ)。
      //   ・色の移ろいに使う時間は、描き始めからの経過にした (元は performance.now())。
      //   ・名所の表 (POI) と、寄り引きを指数で補う式は元のまま。元の状態機械は、巡った時間から今の区間と
      //     位置を求める形に書き直した。
      //     【変更 0.415】名所を表の順でなく、くじで選んで巡る (同じ名所は続けない)。名所ごとに全体へ引いてから次へ行く。
      //     繰り返しの回数は、元の 60 回を浅い所で残し、深い名所では 120・180・240 回に増やす (CPU で描く環境は 60 回のまま)。
      //   ・【変更 0.272】描くのは requestAnimationFrame の毎コマ (60Hz の画面で 60 枚/秒。元は setInterval で
      //     20 ミリ秒ごと)。120Hz 以上の画面では、15 ミリ秒より短い間隔では描かない。
      //   ・【変更 0.285】クリックしても止めない (元と 0.271〜0.284 は、起動画面のリンクやボタンの上でない所を
      //     クリックすると止まり、もう一度で続きから巡った)。
      //   ・フォルダを開く操作中 (class「qd-still」) は描くのを止め、起動画面を閉じたら止めて canvas を取り除く。
      //   ・「動きを抑える」設定のときは、最初の名所を 1 枚だけ描いて止める。
      //   ・WebGL が使えないときや、途中で失われたときは何も出さない (地の色だけになる)。
      //     【変更 0.286】地の色だけにせず、0.270 までのシャボン玉 (qdStartBubbles。上) を描く。
      //   ・【追加 0.272】WebGL を CPU でまかなう環境 (ハードウェア アクセラレーションを切ったときなど) でも
      //     描かない (failIfMajorPerformanceCaveat。画面全体を計算し続けるので重くなる)。【変更 0.286】このときもシャボン玉を描く。
      //     【変更 0.399】このときもマンデルブロ集合を描く。ただし canvas の画素を縦横半分にし、30 枚/秒にする。
      //     シャボン玉は WebGL がまったく使えないときと、途中で失われたときだけ。
      //     【変更 0.438】途中で失われたときは、3 秒までブラウザが戻すのを待ち、戻ったら作り直して続ける (3 回まで)。
      //   ・【追加 0.473】注目点 (画面の中心) を軸に、絵全体をゆっくり回す (120 秒で 1 回り。作者の依頼。AMIX「深淵フラクタル」の
      //     回り方にならった)。背景の設定の「ゆっくり回す」で切れる (切るとその角度で止まる)。「動きを抑える」設定では回さない。
      //   ・【変更 0.471】すぐに動かす関数 (IIFE) をやめ、qdStartTour にした。背景の選択 (下の qdApplySky) が呼ぶ。
      //     止めるときは qdStopTour (canvas を取り除き、WebGL を手放す)。
      // =================================================================================================
      let qdTourStop = null;   // 【追加 0.471】名所巡りを止める関数 (動いている間だけ入る)
      function qdStopTour() {
        if (qdTourStop) qdTourStop();
      }
      function qdStartTour() {
        if (qdTourStop) return;
        const ss = document.getElementById('start-screen');
        const sky = document.getElementById('qd-sky');
        if (!ss || !sky) return;
        const reduce = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
        const NB_ITER = 60;     // 繰り返しの回数 (整数)。【変更 0.415】名所ごとに 60・120・180・240 から選ぶ (下の iterFor)。これは浅い所の回数
        const MAX_ITER = 240;   // 【追加 0.415】繰り返しの回数の上限 (シェーダーのループの上限)
        const FOV = '1.0';      // 見える範囲の半分の幅 ÷ 高さ
        const STEP = 15;        // 描く間隔の下限 (ミリ秒)。【変更 0.272】20 → 15 (60Hz の画面で毎コマ描く)

        // 【変更 0.415】0.414 までは下の名所を表の順に巡り、最後まで行くと先頭へ戻った。0.415 からは、名所 (COURSES の 1 項目。
        // 寄って行く道のりの止まり所の並び) をくじで選んで巡る。名所を 1 つ見たら全体 (HOME) へ引き、次の名所を選ぶ。
        // 同じ名所は、全部を 1 回ずつ見終わるまで選ばない。見終わって引き直すときも、いま見た名所を最初にはしない。
        // 止まり所の x・y は中心、z は高さ (横幅。小さいほど寄る)、duration はそこまでの時間、wait は着いてから待つ時間
        const START = { x: -0.5, y: 0, z: 5 };                     // 描き始め (元の POI の先頭)。「動きを抑える」設定ではこれだけを描く
        // 【変更 0.424】戻るのにかける時間を 3 秒から 10 秒にし、戻ったら 1 秒止まってから次の名所へ行く (作者の依頼)
        const HOME = { x: -0.5, y: 0, z: 3, duration: 10000, wait: 1000 };   // 名所を見たら引いて戻る全体
        const COURSES = [
          // 元 (Dillon) の巡り。0.414 までの POI (元の名所の表) の 2〜29 番目を、全体へ引く所で 5 つに分けた (値は元のまま)。
          // 15・19 番目 (高さ 2 へ引く所) は HOME へ引くのに替えた
          [
            { x: -0.08281250000000001, y: -0.65625, z: 1, duration: 2000, wait: 500 },
            { x: 0.23212580240193906, y: -0.5949556709546434, z: 0.56, duration: 2000 },
            { x: 0.4131094930683646, y: -0.27767836557259273, z: 0.29, duration: 2000 },
            { x: 0.3651805323359944, y: 0, z: 0.29, duration: 4000 },
            { x: 0.2609, y: 0, z: 0.01, duration: 4000 },
            { x: 0.260910844255071, y: 0.0018815379395498522, z: 0.0013, duration: 2000, wait: 2000 }
          ],
          [
            { x: 0.3919887414197095, y: 0, z: 0.78, duration: 2000, wait: 500 },
            { x: 0.47, y: 0.29, z: 1.5, duration: 1000 },
            { x: 0.38, y: 0.50, z: 0.5, duration: 1000 },
            { x: 0.359887443993058, y: 0.586849692419685, z: 0.0036, duration: 3000, wait: 2000 },
            { x: 0.3591751442720101, y: 0.5880694650739761, z: 0.0036, duration: 1000 },
            { x: 0.3598244708372448, y: 0.5889377305741905, z: 0.0036, duration: 1000 },
            { x: 0.36006750102055657, y: 0.5902175182420433, z: 0.00017, duration: 2000, wait: 2000 }
          ],
          [
            { x: -0.756, y: 0.12450252543226688, z: 2.0, duration: 2000 },
            { x: -0.756, y: 0.12450252543226688, z: 0.27, duration: 2000 },
            { x: -0.7479536372653206, y: 0.12450252543226688, z: 0.005019824996531184, duration: 4000, wait: 2000 }
          ],
          [
            { x: -1.996378165001725, y: 0, z: 3, duration: 2000 },
            { x: -1.996378165001725, y: 0, z: 0.01, duration: 4000, wait: 2000 },
            { x: -1.996378165001725, y: 0, z: 0.0001, duration: 4000, wait: 2000 }
          ],
          [
            { x: -1.6268759631564824, y: 0, z: 1.5, duration: 4000 },
            { x: -1.40223811694657, y: 0, z: 0.7809246147438568, duration: 2000 },
            { x: -1.3953509537990478, y: 0, z: 0.075, duration: 2000 },
            { x: -1.4153762519736488, y: -0.04345155845238676, z: 0.01, duration: 4000 },
            { x: -1.4191580626304106, y: -0.04617646064308192, z: 0.0026, duration: 4000 },
            { x: -1.419258106974251, y: -0.04738699720354962, z: 0.00094, duration: 4000, wait: 2000 },
            { x: -1.419258106974251, y: -0.04738699720354962, z: 0.027, duration: 4000, wait: 2000 }
          ],
          // 【追加 0.281】ここから先は マンデルブロ集合_名所.txt の名所。
          // teoria.com「Benoit」の places (rMin〜rMax・iMin〜iMax は 1e-14 単位の整数) を中心と幅 (= z) に換算したもの。
          // 【変更 0.415】0.414 までは、繰り返し 60 回では一色にしか見えない深いもの・float で描けない深さのものは入れていなかった。
          // 繰り返しを深さで増やしたので (iterFor)、0.415 で残りの places からも足した (下の「0.415」の印のもの)
          [{ x: 0.36739930760177, y: 0.13874497229521, z: 0.00453, duration: 10000, wait: 2000 }],   // Colliding galaxies
          [{ x: 0.35570398193595, y: 0.34483826982583, z: 0.00192, duration: 10000, wait: 2000 }],   // Eastern spiral
          [{ x: 0.30681327858069, y: 0.03049182071978, z: 0.000329, duration: 10000, wait: 2000 }],   // Elephant
          [{ x: -1.7859839712748, y: -0.00001045676339, z: 0.000725, duration: 10000, wait: 2000 }],   // Far away
          [{ x: 0.36672058798946, y: 0.13372274179531, z: 0.00192, duration: 10000, wait: 2000 }],   // Feux d'artifice
          [{ x: -1.74437785262005, y: 0.02202301619154, z: 0.00192, duration: 10000, wait: 2000 }],   // Fractal patterns
          [{ x: -0.74740138435313, y: -0.0808838087032, z: 0.00536, duration: 10000, wait: 2000 }],   // Heads
          [{ x: -1.53644366919397, y: 0.0036219260464, z: 0.536, duration: 10000, wait: 2000 }],   // Laser beam
          [{ x: 0.04068619514488, y: -0.62862746434101, z: 0.00192, duration: 10000, wait: 2000 }],   // Southern spirals
          [{ x: -1.74828135986113, y: -0.000004444651, z: 0.00346, duration: 10000, wait: 2000 }],   // Time travel
          [{ x: -1.74801775771134, y: 0.00167190964709, z: 0.00062, duration: 10000, wait: 2000 }],   // Wave
          [{ x: -0.76288216438206, y: 0.0826897424409, z: 0.000343, duration: 10000, wait: 2000 }],   // 0.415 Crazy comet (幅 0.000314 を float の精度の分だけ引いた)
          [{ x: 0.37081578296743, y: 0.13753372586215, z: 0.00337, duration: 10000, wait: 2000 }],   // 0.415 Fern forest
          [{ x: 0.36638794792305, y: 0.1341649158937, z: 0.000249, duration: 10000, wait: 2000 }],   // 0.415 Flowers
          [{ x: 0.37181570246951, y: -0.26927974939367, z: 0.000593, duration: 10000, wait: 2000 }],   // 0.415 Gentle storms
          [{ x: -0.74748998075569, y: -0.08297505783125, z: 0.000343, duration: 10000, wait: 2000 }],   // 0.415 Going down (= Lizard's tail。幅 0.000329 を引いた)
          [{ x: 0.33663238459403, y: 0.39274947009541, z: 0.000183, duration: 10000, wait: 2000 }],   // 0.415 Les fees sont d'exquisses danseuses
          [{ x: -0.52318202107441, y: 0.53631410390594, z: 0.00107, duration: 10000, wait: 2000 }],   // 0.415 Stardust (= Les sons et le parfums tournent dans l'air du soir)
          [
            { x: -0.41576635260954, y: -0.57464294889966, z: 0.00346, duration: 10000, wait: 2000 },   // 0.415 South view
            { x: -0.41628125545324, y: -0.57507750284067, z: 0.00107, duration: 3000, wait: 2000 }     // 0.415 Le vent dans la plaine (South view のすぐ近く)
          ],
          [{ x: -0.10935060285607, y: -0.89480982209782, z: 0.00192, duration: 10000, wait: 2000 }],   // 0.415 Red sky, black trees
          [{ x: -1.0007567196453, y: -0.28077861715777, z: 0.00107, duration: 10000, wait: 2000 }],   // 0.415 Sea horses
          [{ x: -0.76009516889637, y: 0.0804937724841, z: 0.00107, duration: 10000, wait: 2000 }],   // 0.415 Spiral
          [{ x: 0.31594981465545, y: -0.04182008631084, z: 0.000293, duration: 10000, wait: 2000 }],   // 0.415 Strange creatures
          [{ x: -0.75144006275564, y: -0.02934884736315, z: 0.000593, duration: 10000, wait: 2000 }],   // 0.415 Sun bay
          [{ x: -1.3442974345178, y: 0.05542717759916, z: 0.0168, duration: 8000, wait: 2000 }],   // 0.415 Surrounded
          [{ x: -0.54148027986385, y: 0.58281593042776, z: 0.000593, duration: 10000, wait: 2000 }],   // 0.415 Under the sea
          // paulbourke.net のズーム列 (ズーム4 は一色になるので除く)。中心はそのまま、z は 5 倍ずつ寄る 5 段目 (3125 倍) を全体幅 3 から割り出したもの
          // 【変更 0.421】繰り返しを増やした (0.415) のでズーム4 も見えるようになり、足した
          [{ x: -0.170337, y: -1.06506, z: 0.00096, duration: 10000, wait: 2000 }],   // Paul Bourke ズーム1 (触手・稲妻)
          [{ x: 0.42884, y: -0.231345, z: 0.00096, duration: 10000, wait: 2000 }],   // Paul Bourke ズーム2
          [{ x: -1.62917, y: -0.0203968, z: 0.00096, duration: 10000, wait: 2000 }],   // Paul Bourke ズーム3
          [{ x: -0.761574, y: -0.0847596, z: 0.00096, duration: 10000, wait: 2000 }],   // 0.421 Paul Bourke ズーム4 (渦巻き)
          // 【追加 0.415】FractalSet の Explore (https://www.fractalset.com/explore) の Mandelbrot の名所。各ページの
          // centerX・centerY・zoom を使う。FractalSet の zoom は、画面の短い辺に 4 ÷ zoom の幅が入る倍率なので、
          // 横長 (16:10) の画面で同じ範囲が見えるよう z = 6.4 ÷ zoom にした。float の精度を超えるものは引いた。
          // 倍率がもっと深くて (100 万倍〜) float では描けないもの (Needle Coast・Golden Tendril Field・bertbaron の 6 つ・
          // Seahorse Valley) と、Satellite Island と同じ中心の Crystal Lattice は入れていない
          [{ x: 0.2894, y: 0.01258, z: 0.00152, duration: 10000, wait: 2000 }],   // Elephant Valley (4,200 倍)
          [{ x: -1.7686774605423412, y: 0.00423684791873126, z: 0.0032, duration: 10000, wait: 2000 }],   // Mini Mandelbrot Island (2,000 倍)
          [{ x: -0.7453, y: 0.113, z: 0.000343, duration: 10000, wait: 2000 }],   // Feigenbaum Spiral (30,000 倍。float の精度の分だけ引いた)
          [{ x: -0.15252, y: 1.03971, z: 0.00533, duration: 10000, wait: 2000 }],   // Lightning Filaments (1,200 倍)
          [{ x: -0.748176, y: 0.099351, z: 0.000356, duration: 10000, wait: 2000 }],   // Double Spiral Basin (18,000 倍)
          [{ x: -0.5024, y: 0.5629, z: 0.256, duration: 4000, wait: 2000 }],   // Starburst Bay (25 倍)
          [{ x: -0.52813, y: 0.52814, z: 0.00256, duration: 10000, wait: 2000 }],   // Coral Rift (2,500 倍)
          [{ x: -0.7472, y: 0.1104, z: 0.000427, duration: 10000, wait: 2000 }],   // Satellite Island (15,000 倍)
          [{ x: -0.74543, y: 0.11301, z: 0.00457, duration: 10000, wait: 2000 }],   // Black Cardioid Shore (1,400 倍)
          [{ x: -0.1226, y: 0.7449, z: 0.64, duration: 4000, wait: 2000 }],   // Period-3 Spiral (10 倍)
          [{ x: -0.75633, y: 0.18901, z: 0.000457, duration: 10000, wait: 2000 }],   // San Marco Bay (14,000 倍)
          [{ x: -0.74732, y: 0.10758, z: 0.000533, duration: 10000, wait: 2000 }],   // Deep Spiral Cluster (12,000 倍)
          [{ x: -0.74792, y: 0.11534, z: 0.000674, duration: 10000, wait: 2000 }],   // Neon Radials (9,500 倍)
          [{ x: 0.3706242334225288, y: -0.6704283318780464, z: 0.00128, duration: 10000, wait: 2000 }],   // Diamond Cross Junction (5,000 倍)
          [{ x: 0.25987352282496196, y: 0.001632983045490581, z: 0.000923, duration: 10000, wait: 2000 }],   // East Gate (6,932 倍)
          // 【追加 0.415】Wikimedia Commons の「Mandel zoom」の列 (Wolfgang Beyer。英語版 Wikipedia の Mandelbrot set の
          // ギャラリーの絵)。各ファイルの説明の center と diameter of the image (= z) を使い、00 (全体) から順に寄る。
          // 06 から先は float の精度を超えるので 05 まで。https://commons.wikimedia.org/wiki/File:Mandel_zoom_00_mandelbrot_set.jpg ほか
          [
            { x: -0.87591, y: 0.20464, z: 0.53784, duration: 3000, wait: 1000 },        // 01 head and shoulder
            { x: -0.759856, y: 0.125547, z: 0.051579, duration: 3000, wait: 1000 },     // 02 seehorse valley
            { x: -0.743030, y: 0.126433, z: 0.016110, duration: 3000, wait: 1000 },     // 03 seehorse
            { x: -0.7435669, y: 0.1314023, z: 0.0022878, duration: 4000, wait: 1000 },  // 04 seehorse tail
            { x: -0.74364990, y: 0.13188204, z: 0.00073801, duration: 4000, wait: 2000 } // 05 tail part
          ],
          // 【追加 0.421】Robot Moon「The Mandelbrot Set」(https://robotmoon.com/mandelbrot-set/) の名所。中心の座標が
          // 書いてあるものだけ。z は各名所の絵の札の span (横幅)。Wikimedia Commons の列と同じ所 (Upside-Down 25-Spoke
          // Seahorse など) と、float では描けない深さのもの (10 の -5 乗より細かい) は入れていない
          [{ x: -0.77568377, y: 0.13646737, z: 0.0016, duration: 10000, wait: 2000 }],   // Double Spiral Nexus
          [{ x: -0.658448, y: -0.466852, z: 0.000867, duration: 10000, wait: 2000 }],   // Snowflake
          [{ x: -1.401155, y: 0, z: 0.0867, duration: 6000, wait: 2000 }],   // Feigenbaum Cascade
          // 【追加 0.421】Mandelbrot Neocities の Gallery (https://mandelbrot.neocities.org/gallery) の名所。各絵のリンクの
          // x・y・z を使う。z は正方形の画面の縦横に 4 × z の幅が入る値なので、横長 (16:10) の画面で縦が同じ範囲になるよう
          // 幅 = 6.4 × z にした。10 の -5 乗より深いもの (Wormhole・Galaxies など 11 枚) は float で描けないので入れていない。
          // Seahorse's Horn は、Robot Moon の Scepter Crown (同じ中心で、もう少し寄る) へ続けて 1 つの名所にした
          [{ x: -0.7451968299999999, y: 0.10186988500000009, z: 0.0378, duration: 6000, wait: 2000 }],   // Seahorse Valley
          [{ x: 0.27205033514905763, y: 0.006118038612346085, z: 0.0154, duration: 8000, wait: 2000 }],   // Elephant Valley
          [{ x: -0.0875937321188787, y: 0.6550902802386774, z: 0.0142, duration: 8000, wait: 2000 }],   // Triple Spiral Valley
          [
            { x: -1.25066, y: 0.02012, z: 0.00146, duration: 10000, wait: 2000 },   // Seahorse's Horn (Neocities)
            { x: -1.25066, y: 0.02012, z: 0.000693, duration: 3000, wait: 2000 }    // Scepter Crown (Robot Moon)
          ],
          // 【追加 0.470】Princeton 大学 COS 126 の Mandelbrot Set Gallery (https://www.cs.princeton.edu/~wayne/mandel/gallery/)。
          // 各絵の「(左下) to (右上)」の角から中心を出す。絵は縦横同じ幅なので、横長 (16:10) の画面で縦が同じ範囲になるよう
          // z = 高さ × 1.6 (横の方が広い絵は横幅) にした。全体の絵 (mandel・newcolors)、浅くて全体と変わらないもの (polar1・
          // randel・turquoiseArches・beach)、float では描けない深さのもの (double_spiral・linesofsnowmen・tipdark・toes_in_ocean)、
          // 近くにある名所と同じに見えるもの (glowingantenna・mydata1・trippin)、繰り返し 240 回でもほぼ一色のもの (toxicswamp・sunset) は入れていない
          [{ x: -0.84905, y: 0.21045, z: 0.00144, duration: 10000, wait: 2000 }],   // 3Dblues
          [{ x: 0.263165, y: 0.0025, z: 0.000544, duration: 10000, wait: 2000 }],   // black_hole
          [{ x: -0.4649, y: -0.5648, z: 0.00064, duration: 10000, wait: 2000 }],   // blue-spiral
          [{ x: -0.76835, y: 0.1077, z: 0.00496, duration: 10000, wait: 2000 }],   // blue_spiral
          [{ x: 0.10684, y: -0.63675, z: 0.0136, duration: 8000, wait: 2000 }],   // blue_vortex
          [{ x: -0.63, y: 0.685, z: 0.016, duration: 8000, wait: 2000 }],   // boogie_man
          [{ x: -1.239, y: -0.374, z: 0.352, duration: 4000, wait: 2000 }],   // electric
          [{ x: -0.104, y: 0.93488, z: 0.00864, duration: 10000, wait: 2000 }],   // eye
          [{ x: 0.29335, y: 0.01935, z: 0.00368, duration: 10000, wait: 2000 }],   // gnarled_spruce
          [{ x: -1.3575, y: 0.0715, z: 0.008, duration: 10000, wait: 2000 }],   // inverted-spinalcord
          [{ x: -0.67033, y: -0.45795, z: 0.0008, duration: 10000, wait: 2000 }],   // iris
          [{ x: 0.413, y: -0.154, z: 0.032, duration: 8000, wait: 2000 }],   // italy
          [{ x: 0.39725, y: -0.1335, z: 0.0048, duration: 10000, wait: 2000 }],   // jer
          [{ x: -0.1285, y: 0.8865, z: 0.023, duration: 8000, wait: 2000 }],   // lavaflow
          [{ x: -0.2955, y: -0.6555, z: 0.04, duration: 8000, wait: 2000 }],   // mand-zoomed-gray
          [{ x: -1.425, y: 0, z: 0.32, duration: 4000, wait: 2000 }],   // mandme
          [{ x: 0.292, y: -0.618, z: 0.32, duration: 4000, wait: 2000 }],   // mandross
          [{ x: 0.4434, y: 0.3759, z: 0.0256, duration: 8000, wait: 2000 }],   // mini
          [{ x: -1.09195, y: 0.239425, z: 0.0132, duration: 8000, wait: 2000 }],   // mydata3
          [{ x: -0.86284, y: 0.24084, z: 0.0384, duration: 8000, wait: 2000 }],   // ocean
          [{ x: -1.25625, y: -0.38125, z: 0.012, duration: 8000, wait: 2000 }],   // pnelson
          [{ x: -0.6745, y: -0.3605, z: 0.008, duration: 10000, wait: 2000 }],   // purplewhirlwind
          [{ x: 0.3742, y: -0.59055, z: 0.142, duration: 4000, wait: 2000 }],   // rainbow-rooster
          [{ x: 0.425, y: 0.225, z: 0.08, duration: 8000, wait: 2000 }],   // rednight
          [{ x: -1, y: 0.35, z: 0.8, duration: 4000, wait: 2000 }],   // solarflare
          [{ x: -0.37325, y: 0.65995, z: 0.0024, duration: 10000, wait: 2000 }],   // star
          [{ x: -0.1039, y: 0.935015, z: 0.000432, duration: 10000, wait: 2000 }],   // weird
          // 【追加 0.470】Sci-Pi の Mandelbrot Gallery (https://www.sci-pi.org.uk/mandel/mandel_gallery/)。角から中心と幅を出す (Princeton と同じ)。
          // Banner はページの上の 3:1 の絵。幅が 1e-5 より細かいもの (Four Spirals・Square・Surrounded by Spirals など 10 枚) は入れていない
          [{ x: -0.735, y: 0.1835, z: 0.03, duration: 8000, wait: 2000 }],   // Banner
          [{ x: -1.0258, y: 0.3525, z: 0.15, duration: 4000, wait: 2000 }],   // A Thread
          [{ x: -0.74765, y: 0.07885, z: 0.00112, duration: 10000, wait: 2000 }],   // A Spiral
          [{ x: -0.56285, y: 0.64175, z: 0.0325, duration: 8000, wait: 2000 }],   // Snowflake five-fold
          [{ x: -0.746, y: 0.1007, z: 0.0016, duration: 10000, wait: 2000 }],   // Intricate detail
          [{ x: -1.03, y: 0, z: 1.66, duration: 4000, wait: 2000 }],   // Head of the Mandel-beetle
          [{ x: -0.771855, y: 0.106955, z: 0.00101, duration: 10000, wait: 2000 }],   // A Double Spiral
          [{ x: -0.2137, y: 0.6843, z: 0.0202, duration: 8000, wait: 2000 }],   // A Triple Spiral
          [{ x: 0.27475, y: -0.48525, z: 0.004, duration: 10000, wait: 2000 }],   // A Quadruple Spiral
          [{ x: -1.257225, y: 0.038355, z: 0.00264, duration: 10000, wait: 2000 }],   // Spirals with Spikes
          [{ x: -0.74715, y: 0.10025, z: 0.00208, duration: 10000, wait: 2000 }],   // Black Hole
          // 【追加 0.470】Mandelbrot Gallery (https://mandelbrot.silversky.dev/gallery/)。各絵のリンクの re・im・width を使う。
          // ほかの 10 枚は float では描けない深さ
          [{ x: 0.256031023167726, y: -0.000754629203726269, z: 0.000172, duration: 10000, wait: 2000 }],   // Spiral and Black Hole (幅 0.0000858 を float の精度の分だけ引いた)
          [{ x: -0.0428468094251668, y: 0.989750194475645, z: 0.000343, duration: 10000, wait: 2000 }],   // Flashy Minibrot (幅 0.000225 を float の精度の分だけ引いた)
          // 【追加】マンデルブロ集合 名所総覧 (2026-11-15 に 3 つの編集版を統合した 369 件) の名所。
          // 総覧の「表示幅」を z (高さ) とし、duration 10000・wait 2000 にそろえた。巡りの既存の止まり所と
          // 中心・深さが重なるものは除いてある。表示幅 3.4e-4 以上はそのまま、8.6e-5 以上 3.4e-4 未満は
          // float の精度の分だけ引いて 2 倍にした。表示幅の無い座標だけの名所は、z に既定値を置いた
          // (定番は 0.01、Misiurewicz 点は 0.01、Feigenbaum 点列と mrob Table I は 0.02、ミニブロの核は 0.005)。
          // 表示幅が 8.6e-5 より小さい名所は float では描けないので、巡りには入れていない
          // (描き方が 32 ビット float のままで、データを足しても精度が上がらないため。POI_DEEP も置いていない)。
          // ―― 名所総覧 3.1 総合表（出典横断） ――
          [{ x: -0.75, y: 0, z: 0.01, duration: 10000, wait: 2000 }],   // 首元（The Neck） (座標のみの点。z は既定値)
          [{ x: -1, y: 0, z: 0.01, duration: 10000, wait: 2000 }],   // 周期2バルブ中心（ビッグ・ディスク） (座標のみの点。z は既定値)
          [{ x: -0.125, y: 0.75, z: 0.01, duration: 10000, wait: 2000 }],   // 周期3バルブ（頭上の円） (座標のみの点。z は既定値)
          [{ x: 0.25, y: 0.5, z: 0.01, duration: 10000, wait: 2000 }],   // 周期4バルブ（右上の円） (座標のみの点。z は既定値)
          [{ x: 0.375, y: 0.25, z: 0.01, duration: 10000, wait: 2000 }],   // 周期5バルブ（右下の円） (座標のみの点。z は既定値)
          [{ x: -0.77, y: -0.13, z: 0.1, duration: 10000, wait: 2000 }],   // タツノオトシゴの谷（南側）Valley of the Seahorses
          [{ x: -0.736, y: 0.182, z: 0.01, duration: 10000, wait: 2000 }],   // 藻類のうねり（Algae Wave） (座標のみの点。z は既定値)
          [{ x: -0.738, y: 0.205, z: 0.01, duration: 10000, wait: 2000 }],   // 八方星の広場（Octagonal Plaza） (座標のみの点。z は既定値)
          [{ x: -0.722, y: 0.217, z: 0.01, duration: 10000, wait: 2000 }],   // シダの葉脈（Fern Veins） (座標のみの点。z は既定値)
          [{ x: -0.748, y: 0.100, z: 0.01, duration: 10000, wait: 2000 }],   // サンゴ礁（Coral Reef Boundary） (座標のみの点。z は既定値)
          [{ x: -0.750, y: 0.020, z: 0.01, duration: 10000, wait: 2000 }],   // シダの葉（ジュリア・フェルン） (座標のみの点。z は既定値)
          [{ x: -0.75, y: 0.25, z: 0.01, duration: 10000, wait: 2000 }],   // 六角の雪の結晶（Hexagonal Snow Flake） (座標のみの点。z は既定値)
          [{ x: 0.25, y: 0, z: 0.01, duration: 10000, wait: 2000 }],   // 象の谷（カスプ） (座標のみの点。z は既定値)
          [{ x: 0.26, y: 0, z: 0.01, duration: 10000, wait: 2000 }],   // 象の谷（DeepWiki）
          [{ x: 0.2925, y: 0.0151, z: 0.016, duration: 10000, wait: 2000 }],   // 象の谷（Info-Smith）
          [{ x: 0.3, y: 0, z: 0.1, duration: 10000, wait: 2000 }],   // 象の谷（MathWorld）
          [{ x: 0.2894, y: 0.012578, z: 0.01, duration: 10000, wait: 2000 }],   // 象の谷（shadertoy） (座標のみの点。z は既定値)
          [{ x: 0.3045, y: -0.0238, z: 0.00975609756097560975609756097560975609756097560975609756097561, duration: 10000, wait: 2000 }],   // 象の谷付近（note.com「東の谷付近」）
          [{ x: 0.282, y: -0.01, z: 0.006826, duration: 10000, wait: 2000 }],   // 象の谷付近の拡大（Weblio）
          [{ x: 0.34, y: 0.127, z: 8e-4, duration: 10000, wait: 2000 }],   // 象の谷（Oxford Turtle）
          [{ x: -0.16070136, y: 1.0375665, z: 0.01, duration: 10000, wait: 2000 }],   // 北の樹冠 (座標のみの点。z は既定値)
          [{ x: -0.160, y: 1.033, z: 0.01, duration: 10000, wait: 2000 }],   // 回転木馬の輪（Carousel） (座標のみの点。z は既定値)
          [{ x: -0.1, y: 1.04, z: 0.01, duration: 10000, wait: 2000 }],   // ダブル・ホーン（Double Horns） (座標のみの点。z は既定値)
          [{ x: -0.12515, y: 0.98825, z: 0.01, duration: 10000, wait: 2000 }],   // 稲妻の迷宮（Lightning Labyrinth） (座標のみの点。z は既定値)
          [{ x: -0.1, y: 0.838, z: 0.01, duration: 10000, wait: 2000 }],   // 松かさの断面（Pine Cone Section） (座標のみの点。z は既定値)
          [{ x: -0.2355, y: 0.8275, z: 0.01, duration: 10000, wait: 2000 }],   // 歯車の迷宮・第2層（Gear Labyrinth Tier 2） (座標のみの点。z は既定値)
          [{ x: -0.56, y: 0.64, z: 0.01, duration: 10000, wait: 2000 }],   // 蓮の葉の重なり（Lotus Leaves） (座標のみの点。z は既定値)
          [{ x: 0.281717921930775, y: 0.577105284148850, z: 0.01, duration: 10000, wait: 2000 }],   // 螺旋の環（Spiral Ring / Triple-Spiral） (座標のみの点。z は既定値)
          [{ x: 0.274, y: 0.482, z: 0.01, duration: 10000, wait: 2000 }],   // クアッド・スパイラル（4重の渦） (座標のみの点。z は既定値)
          [{ x: -0.554, y: 0.627, z: 0.01, duration: 10000, wait: 2000 }],   // ペンタ・スパイラル（5重の渦） (座標のみの点。z は既定値)
          [{ x: -0.55, y: 0.62, z: 0.01, duration: 10000, wait: 2000 }],   // 孔雀の羽（Peacock Feathers） (座標のみの点。z は既定値)
          [{ x: -0.624, y: 0.403, z: 0.01, duration: 10000, wait: 2000 }],   // 7重の渦（7-Fold Spiral） (座標のみの点。z は既定値)
          [{ x: 0.3663629203, y: 0.5915337732, z: 0.01, duration: 10000, wait: 2000 }],   // 黄金の触手（Golden Tendril Field） (座標のみの点。z は既定値)
          [{ x: -1.25, y: 0.005, z: 0.01, duration: 10000, wait: 2000 }],   // 針の海溝（Needle Trench） (座標のみの点。z は既定値)
          [{ x: -1.25, y: 0.035, z: 0.01, duration: 10000, wait: 2000 }],   // 氷柱の迷宮（Icicle Maze） (座標のみの点。z は既定値)
          [{ x: -1.25, y: 0, z: 0.01, duration: 10000, wait: 2000 }],   // 無限連鎖のネック（Infinite Chain Neck） (座標のみの点。z は既定値)
          [{ x: -1.254, y: 0.053, z: 0.01, duration: 10000, wait: 2000 }],   // 海溝の最果て（Trench End） (座標のみの点。z は既定値)
          [{ x: -1.749759145130298, y: 0, z: 0.0006, duration: 10000, wait: 2000 }],   // アンテナ先端のミニブロ
          [{ x: -1.75, y: 0, z: 0.01, duration: 10000, wait: 2000 }],   // 西側実軸のミニブロ（-1.75） (座標のみの点。z は既定値)
          [{ x: -1.775110599, y: 0.00000000000000002, z: 0.01, duration: 10000, wait: 2000 }],   // 西の果てのフィラメント・ミニブロ (座標のみの点。z は既定値)
          [{ x: -1.18, y: 0.32, z: 0.235294117647058823529411764705882352941176470588235294117647, duration: 10000, wait: 2000 }],   // note.com 北西部分
          [{ x: 0.374, y: 0.61, z: 0.0975609756097560975609756097560975609756097560975609756097561, duration: 10000, wait: 2000 }],   // note.com 北東部分
          [{ x: -0.52228, y: 0.68768, z: 0.02, duration: 10000, wait: 2000 }],   // note.com -0.523+0.689i 付近
          [{ x: -1.74711, y: 0.012945, z: 0.0004, duration: 10000, wait: 2000 }],   // note.com -1.74725+0.1285i 付近 (表示幅を float の精度の分だけ引いた)
          [{ x: -0.379054, y: 0.655208, z: 0.01, duration: 10000, wait: 2000 }],   // 周期6バルブの接続部 (座標のみの点。z は既定値)
          [{ x: -0.38, y: 0.665, z: 0.01, duration: 10000, wait: 2000 }],   // 周期13の結節点（Period-13 Node） (座標のみの点。z は既定値)
          [{ x: -0.375, y: 0.65, z: 0.01, duration: 10000, wait: 2000 }],   // 周期16の交差回廊（Period-16 Corridor） (座標のみの点。z は既定値)
          [{ x: 0.3905411010, y: -0.0586787900, z: 0.01, duration: 10000, wait: 2000 }],   // 星屑の海（Stardust Field） (座標のみの点。z は既定値)
          [{ x: -0.390541, y: -0.058678, z: 0.01, duration: 10000, wait: 2000 }],   // 周期7バルブの接続部 (座標のみの点。z は既定値)
          [{ x: 0.32352, y: 0.04144, z: 0.01, duration: 10000, wait: 2000 }],   // 周期8バルブの渦 (座標のみの点。z は既定値)
          [{ x: -0.75, y: 0.05, z: 0.01, duration: 10000, wait: 2000 }],   // 周期9の交差点（Period-9 Node） (座標のみの点。z は既定値)
          [{ x: -0.00164372197115, y: 0.99991212871900, z: 0.01, duration: 10000, wait: 2000 }],   // 周期10の隠れ島（Period-10 Hidden Island） (座標のみの点。z は既定値)
          [{ x: 0.35, y: 0.35, z: 0.01, duration: 10000, wait: 2000 }],   // 高次バルブの極小の門（Micro Gateway） (座標のみの点。z は既定値)
          [{ x: -1.10999, y: 0.22923, z: 0.01, duration: 10000, wait: 2000 }],   // フィラメントの森（Filament Forest） (座標のみの点。z は既定値)
          [{ x: -1.125, y: 0.216506354, z: 0.01, duration: 10000, wait: 2000 }],   // 壊れた鏡の破片（Broken Mirror Shards） (座標のみの点。z は既定値)
          [{ x: -0.1592, y: -1.0317, z: 0.01, duration: 10000, wait: 2000 }],   // クモの巣の洞窟（Spiderweb Cavern） (座標のみの点。z は既定値)
          [{ x: -0.835, y: 0.2321, z: 0.01, duration: 10000, wait: 2000 }],   // クラゲの海（Jellyfish Cove） (座標のみの点。z は既定値)
          [{ x: -0.1225, y: 0.7448, z: 0.01, duration: 10000, wait: 2000 }],   // 蝶の羽（Butterfly Wings） (座標のみの点。z は既定値)
          [{ x: 0.282570051253, y: 0.53033008251, z: 0.01, duration: 10000, wait: 2000 }],   // 周期4バルブ深部のミニブロ (座標のみの点。z は既定値)
          [{ x: 0.359259224758007, y: 0.642513737138542, z: 0.01, duration: 10000, wait: 2000 }],   // 歪んだミニ・マンデルブロ（周期5、wake 1/4） (座標のみの点。z は既定値)
          [{ x: -0.763926983955582, y: 0.092287538419582, z: 0.01, duration: 10000, wait: 2000 }],   // 周期36の島 (座標のみの点。z は既定値)
          [{ x: -0.1565201668337550811, y: 1.03224710892283178, z: 0.03394, duration: 10000, wait: 2000 }],   // 象の谷の周期倍分岐列・周期4中心
          [{ x: -0.170337, y: -1.06506, z: 0.01, duration: 10000, wait: 2000 }],   // paulbourke ズーム1 触手（稲妻） (座標のみの点。z は既定値)
          [{ x: 0.42884, y: -0.231345, z: 0.01, duration: 10000, wait: 2000 }],   // paulbourke ズーム2 (座標のみの点。z は既定値)
          [{ x: -1.62917, y: -0.0203968, z: 0.01, duration: 10000, wait: 2000 }],   // paulbourke ズーム3 (座標のみの点。z は既定値)
          [{ x: -0.761574, y: -0.0847596, z: 0.00036, duration: 10000, wait: 2000 }],   // paulbourke ズーム4 スパイラル (表示幅を float の精度の分だけ引いた)
          [{ x: -1.04180483110546, y: 0.346342664848392, z: 0.01, duration: 10000, wait: 2000 }],   // Messner 寄稿 1 (座標のみの点。z は既定値)
          [{ x: -0.751095959125087, y: -0.116817186889238, z: 0.01, duration: 10000, wait: 2000 }],   // Messner 寄稿 2 (座標のみの点。z は既定値)
          [{ x: -0.812223315621338, y: -0.185453926110785, z: 0.01, duration: 10000, wait: 2000 }],   // Messner 寄稿 3 (座標のみの点。z は既定値)
          [{ x: -0.761229, y: 0.084785, z: 0.01, duration: 10000, wait: 2000 }],   // Spiral Galaxy Region (座標のみの点。z は既定値)
          [{ x: -1.7682, y: 0.00425, z: 0.01, duration: 10000, wait: 2000 }],   // Mini Mandelbrot Island（shadertoy） (座標のみの点。z は既定値)
          [{ x: -0.80026, y: 0.15574, z: 0.01, duration: 10000, wait: 2000 }],   // Golden Tendril Field（shadertoy） (座標のみの点。z は既定値)
          [{ x: -1.6735, y: -0.0003318, z: 0.0003, duration: 10000, wait: 2000 }],   // West Wing (表示幅を float の精度の分だけ引いた)
          [{ x: -0.4, y: 0.6, z: 0.01, duration: 10000, wait: 2000 }],   // 雷・樹状突起エリア（Dendrite Region） (座標のみの点。z は既定値)
          [{ x: -0.132092670500045136, y: -0.649687307311691859, z: 0.01, duration: 10000, wait: 2000 }],   // （無名）FC2 お気に入り中心 2 (座標のみの点。z は既定値)
          [{ x: -0.145672482292303886, y: -0.65121678406481855, z: 0.01, duration: 10000, wait: 2000 }],   // （無名）FC2 お気に入り中心 3 (座標のみの点。z は既定値)
          [{ x: -1.47468800352592298, y: 4.52979881421040101E-7, z: 0.01, duration: 10000, wait: 2000 }],   // （無名）FC2 お気に入り中心 4 (座標のみの点。z は既定値)
          [{ x: -1.78916976755134474, y: 2.25399071457833518E-8, z: 0.01, duration: 10000, wait: 2000 }],   // （無名）FC2 お気に入り中心 5 (座標のみの点。z は既定値)
          // ―― 名所総覧 3.2 Beyer ズーム列（Wikipedia / Wikimedia Commons） ――
          [{ x: -.74364085, y: .13182733, z: 0.00024136, duration: 10000, wait: 2000 }],   // Beyer ズーム step 06 — Double hook / Satellite (表示幅を float の精度の分だけ引いた)
          // ―― 名所総覧 3.3 Rich's Mandelbrot Gallery（浅いもの） ――
          [{ x: -0.8652600711754, y: 0.2428386451466, z: 0.0022, duration: 10000, wait: 2000 }],   // Fuzzy Minibrot
          [{ x: -0.925, y: 0.266, z: 0.1, duration: 10000, wait: 2000 }],   // Mandelbulb with Lightning
          [{ x: -0.766777799563, y: 0.108252832961, z: 0.0004, duration: 10000, wait: 2000 }],   // Minibrot with Double Spirals (表示幅を float の精度の分だけ引いた)
          [{ x: -0.7453, y: 0.1127, z: 0.0016, duration: 10000, wait: 2000 }],   // Seahorse Tail
          [{ x: 0.453356524534, y: 0.348110803291, z: 0.02, duration: 10000, wait: 2000 }],   // Stars and Brots
          // ―― 名所総覧 3.4 John Linton『The Mandelbrot Map』（26件） ――
          [{ x: 0.271787, y: -0.005557, z: 0.00347826086956521739130434782608695652173913043478260869565217, duration: 10000, wait: 2000 }],   // Elephant in Elephant Valley
          [{ x: -0.741444, y: 0.168525, z: 0.0266666666666666666666666666666666666666666666666666666666667, duration: 10000, wait: 2000 }],   // Sea Horse in Sea Horse Valley
          [{ x: -0.781100, y: 0.141529, z: 0.00217391304347826086956521739130434782608695652173913043478261, duration: 10000, wait: 2000 }],   // Candlestick bracket
          [{ x: 0.356693, y: 0.352001, z: 0.002, duration: 10000, wait: 2000 }],   // Butterfly wing
          [{ x: -1.377177, y: 0.023304, z: 0.025, duration: 10000, wait: 2000 }],   // Forest fire
          [{ x: -0.039879, y: 0.682584, z: 0.00520833333333333333333333333333333333333333333333333333333333, duration: 10000, wait: 2000 }],   // Spiral synapse in Sea Horse Valley
          [{ x: -1.403593, y: 0.029453, z: 0.00520833333333333333333333333333333333333333333333333333333333, duration: 10000, wait: 2000 }],   // Lightning bolt
          [{ x: -0.744009, y: 0.148175, z: 9.36768149882903981264637002341920374707259953161592505854801e-4, duration: 10000, wait: 2000 }],   // Peacock synapse
          [{ x: -0.063756, y: 0.663692, z: 0.000235294117647058823529411764705882352941176470588235294117648, duration: 10000, wait: 2000 }],   // Wedgwood plate (表示幅を float の精度の分だけ引いた)
          [{ x: -0.063854, y: 0.665319, z: 6.51041666666666666666666666666666666666666666666666666666667e-4, duration: 10000, wait: 2000 }],   // Principal Spiral of Lobe 3.10
          [{ x: -1.262349, y: 0.045676, z: 0.00727272727272727272727272727272727272727272727272727272727273, duration: 10000, wait: 2000 }],   // Fire dragon
          // ―― 名所総覧 3.5 Moritz Finke のギャラリー（neocities、14件） ――
          [{ x: -0.7451968299999999, y: 0.10186988500000009, z: 0.0119402985074626865671641791044776119402985074626865671641791, duration: 10000, wait: 2000 }],   // Seahorse Valley
          [{ x: 0.27205033514905763, y: 0.006118038612346085, z: 0.00485436893203883495145631067961165048543689320388349514563107, duration: 10000, wait: 2000 }],   // Elephant Valley
          [{ x: -0.0875937321188787, y: 0.6550902802386774, z: 0.00447928331466965285554311310190369540873460246360582306830907, duration: 10000, wait: 2000 }],   // Triple Spiral Valley
          // ―― 名所総覧 3.6 FractalSet explore の名所（新規分、14件） ――
          [{ x: -0.72733, y: 0.18901, z: 0.000571428571428571428571428571428571428571428571428571428571428, duration: 10000, wait: 2000 }],   // San Marco Bay (表示幅を float の精度の分だけ引いた)
          // ―― 名所総覧 4. teoria "Benoit" コレクション（56件） ――
          [{ x: -1.25032890907758, y: 0.00749817357672, z: 0.00036598004, duration: 10000, wait: 2000 }],   // Canope (表示幅を float の精度の分だけ引いた)
          [{ x: -1.3496715090805, y: 0.06150429680706, z: 0.0003049087164, duration: 10000, wait: 2000 }],   // Coral reef (表示幅を float の精度の分だけ引いた)
          [{ x: -0.52318202107441, y: 0.52631410390594, z: 0.001067197796, duration: 10000, wait: 2000 }],   // Les sons et le parfums tournent dans l'air du soir
          // ―― 名所総覧 5.1 総合表（出典横断） ――
          [{ x: -0.10109636384562, y: 0.95619163200155, z: 0.01, duration: 10000, wait: 2000 }],   // 周期46の極小島（Period-46 Mini Mandelbrot） (座標のみの点。z は既定値)
          // ―― 名所総覧 6.1 Misiurewicz 点 ――
          [{ x: -0.228155493653962, y: 1.115142508039937, z: 0.01, duration: 10000, wait: 2000 }],   // M3,1（1/3 リム枝の先端） (座標のみの点。z は既定値)
          [{ x: -1.54368901269208, y: 0, z: 0.01, duration: 10000, wait: 2000 }],   // M3,1（主アンテナ） (座標のみの点。z は既定値)
          [{ x: 0.397391822296541, y: 0.133511204871878, z: 0.01, duration: 10000, wait: 2000 }],   // M7,7 (座標のみの点。z は既定値)
          [{ x: 0.026593792304386393, y: 0.8095285579867694, z: 0.01, duration: 10000, wait: 2000 }],   // 外線の例 (座標のみの点。z は既定値)
          // ―― 名所総覧 6.2 Feigenbaum 点列（実軸） ――
          [{ x: -1.430357632451307, y: 0, z: 0.02, duration: 10000, wait: 2000 }],   // Feigenbaum 列 m2 (座標のみの点。z は既定値)
          [{ x: -1.407405118164702, y: 0, z: 0.02, duration: 10000, wait: 2000 }],   // Feigenbaum 列 m3 (座標のみの点。z は既定値)
          [{ x: -1.401441494253588, y: 0, z: 0.02, duration: 10000, wait: 2000 }],   // Feigenbaum 列 m5 (座標のみの点。z は既定値)
          // ―― 名所総覧 6.3 ミニブロの核 ――
          [{ x: -1.754878, y: 0, z: 0.005, duration: 10000, wait: 2000 }],   // 周期3ミニブロの核 (座標のみの点。z は既定値)
          // ―― 名所総覧 6.4 mrob Table I（有理座標に対応する点、28件） ――
          [{ x: 0.31610688, y: 0.04214784, z: 0.02, duration: 10000, wait: 2000 }],   // Table I #5 (座標のみの点。z は既定値)
          [{ x: 0.33, y: 0.06, z: 0.02, duration: 10000, wait: 2000 }],   // Table I #6 (座標のみの点。z は既定値)
          [{ x: 0.343199597568, y: 0.081645797376, z: 0.02, duration: 10000, wait: 2000 }],   // Table I #7 (座標のみの点。z は既定値)
          [{ x: 0.362368402432, y: 0.128269797376, z: 0.02, duration: 10000, wait: 2000 }],   // Table I #8 (座標のみの点。z は既定値)
          [{ x: 0.37, y: 0.16, z: 0.02, duration: 10000, wait: 2000 }],   // Table I #9 (座標のみの点。z は既定値)
          [{ x: 0.37429312, y: 0.19494784, z: 0.02, duration: 10000, wait: 2000 }],   // Table I #10 (座標のみの点。z は既定値)
          [{ x: 0.364048, y: 0.303264, z: 0.02, duration: 10000, wait: 2000 }],   // Table I #11 (座標のみの点。z は既定値)
          [{ x: 0.3508, y: 0.3456, z: 0.02, duration: 10000, wait: 2000 }],   // Table I #12 (座標のみの点。z は既定値)
          [{ x: 0.33189576183808, y: 0.38826331693056, z: 0.02, duration: 10000, wait: 2000 }],   // Table I #13 (座標のみの点。z は既定値)
          [{ x: 0.2850441472, y: 0.4607492096, z: 0.02, duration: 10000, wait: 2000 }],   // Table I #14 (座標のみの点。z は既定値)
          [{ x: 0.2092041472, y: 0.5363707904, z: 0.02, duration: 10000, wait: 2000 }],   // Table I #15 (座標のみの点。z は既定値)
          [{ x: 0.12550856183808, y: 0.59020708306944, z: 0.02, duration: 10000, wait: 2000 }],   // Table I #16 (座標のみの点。z は既定値)
          [{ x: 0.0708, y: 0.6144, z: 0.02, duration: 10000, wait: 2000 }],   // Table I #17 (座標のみの点。z は既定値)
          [{ x: 0.012048, y: 0.632736, z: 0.02, duration: 10000, wait: 2000 }],   // Table I #18 (座標のみの点。z は既定値)
          [{ x: -0.16330688, y: 0.64825216, z: 0.02, duration: 10000, wait: 2000 }],   // Table I #19 (座標のみの点。z は既定値)
          [{ x: -0.23, y: 0.64, z: 0.02, duration: 10000, wait: 2000 }],   // Table I #20 (座標のみの点。z は既定値)
          [{ x: -0.296575597568, y: 0.623922202624, z: 0.02, duration: 10000, wait: 2000 }],   // Table I #21 (座標のみの点。z は既定値)
          [{ x: -0.408992402432, y: 0.577298202624, z: 0.02, duration: 10000, wait: 2000 }],   // Table I #22 (座標のみの点。z は既定値)
          [{ x: -0.47, y: 0.54, z: 0.02, duration: 10000, wait: 2000 }],   // Table I #23 (座標のみの点。z は既定値)
          [{ x: -0.52709312, y: 0.49545216, z: 0.02, duration: 10000, wait: 2000 }],   // Table I #24 (座標のみの点。z は既定値)
          [{ x: -0.656048, y: 0.340736, z: 0.02, duration: 10000, wait: 2000 }],   // Table I #25 (座標のみの点。z は既定値)
          [{ x: -0.6908, y: 0.2744, z: 0.02, duration: 10000, wait: 2000 }],   // Table I #26 (座標のみの点。z は既定値)
          [{ x: -0.71793736183808, y: 0.20416548306944, z: 0.02, duration: 10000, wait: 2000 }],   // Table I #27 (座標のみの点。z は既定値)
          [{ x: -0.7456841472, y: 0.0757307904, z: 0.02, duration: 10000, wait: 2000 }],   // Table I #28 (座標のみの点。z は既定値)
          // ―― 名所総覧 6.5 Munafo の基準点（追加） ――
          [{ x: -1, y: 0.25, z: 0.02, duration: 10000, wait: 2000 }],   // 周期2・4の接合点 (座標のみの点。z は既定値)
          // ―― 名所総覧 7. 座標のみの候補（codex 版由来） ――
          [{ x: -1.25067, y: 0.02012, z: 0.01, duration: 10000, wait: 2000 }],   // Small Mandelbrot Downtown (座標のみの点。z は既定値)
        ];

        const VS = 'attribute vec2 position;\nvoid main() { gl_Position = vec4(position, 0.0, 1.0); }\n';
        const FS = [
          '#ifdef GL_FRAGMENT_PRECISION_HIGH',
          'precision highp float;',
          '#else',
          'precision mediump float;',
          '#endif',
          '#define MAX_ITER ' + MAX_ITER,
          '#define FOV ' + FOV,
          'uniform float width;',
          'uniform float height;',
          'uniform float xc;',
          'uniform float yc;',
          'uniform float z;      // 高さ',
          'uniform float time;',
          'uniform float iter;   // 繰り返しの回数 (0.415。名所ごとに変える)',
          'uniform float scheme; // 色の付け方 (0.472。SCHEMES の番号。0 は元の色)',
          'uniform float ang;    // 回す角度 (0.473。ラジアン)',
          '#define TAU 6.2831853',
          // 【追加 0.472】余弦の色の帯 (Inigo Quilez「Palettes」の a + b cos(2π(c t + d)))
          'vec3 pal(float t, vec3 a, vec3 b, vec3 c, vec3 d) { return a + b * cos(TAU * (c * t + d)); }',
          'vec3 rainbow(float t) { return pal(t, vec3(0.5), vec3(0.5), vec3(1.0), vec3(0.0, 0.33, 0.67)); }',
          'vec3 ice(float t) { return pal(t, vec3(0.5), vec3(0.5), vec3(1.0), vec3(0.3, 0.2, 0.2)); }',
          'vec3 fn(vec2 z0, float px) {',
          '  vec2 w = vec2(0.0, 0.0);',
          '  vec2 dw = vec2(0.0, 0.0);   // w を c で微分したもの (距離の見積もり。ネオン)',
          '  float n = 0.0;              // 外へ出るまでの回数',
          '  float trap = 1e10;          // 軌道が十字 (実軸・虚軸) に最も近づいた距離',
          '  bool esc = false;',
          '  for (int k = 0; k < MAX_ITER; ++k) {',
          '    if (float(k) >= iter) break;',
          '    dw = 2.0 * vec2(w.x * dw.x - w.y * dw.y, w.x * dw.y + w.y * dw.x) + vec2(1.0, 0.0);',
          '    w = vec2(w.x * w.x - w.y * w.y, 2.0 * w.x * w.y) + z0;',
          '    trap = min(trap, min(abs(w.x), abs(w.y)));',
          '    if (scheme < 0.5) { if (length(w) > 2.0) break; }   // 集合の外 (元のまま)',
          '    else if (dot(w, w) > 256.0) { esc = true; break; }   // なめらかにするため、半径 16 まで回す',
          '    n += 1.0;',
          '  }',
          '  if (scheme < 0.5) {',
          '    w.x = cos(w.x + 10.0 * sin(time / 5500.0));',
          '    w.y = sin(w.y + 10.0 * sin(time / 6123.0));',
          '    return vec3((w + 1.0) / 2.0, abs(w.x * w.y));',
          '  }',
          '  if (!esc) return scheme > 5.5 && scheme < 6.5 ? vec3(0.0) : vec3(0.04, 0.04, 0.06);   // 集合の内側',
          '  float nu = n - log2(log2(dot(w, w))) + 4.0;   // なめらかな回数 (連続ポテンシャル)',
          '  float sh = time / 40000.0;                     // 色をゆっくり移ろわせる',
          '  vec3 col;',
          '  if (scheme < 1.5) col = rainbow(nu * 0.03 + sh);',
          '  else if (scheme < 2.5) col = pal(nu * 0.03 + sh, vec3(0.5), vec3(0.5), vec3(1.0, 0.7, 0.4), vec3(0.0, 0.15, 0.2));',
          '  else if (scheme < 3.5) col = pal(nu * 0.03 + sh, vec3(0.8, 0.5, 0.4), vec3(0.2, 0.4, 0.2), vec3(2.0, 1.0, 1.0), vec3(0.0, 0.25, 0.25));',
          '  else if (scheme < 4.5) col = ice(nu * 0.03 + sh);',
          '  else if (scheme < 5.5) {   // 縞: 回数を 16 で割った余りで色を段に分け、1 回おきに暗くする',
          '    col = rainbow(floor(mod(n, 16.0)) / 16.0 + sh) * (mod(n, 2.0) >= 1.0 ? 0.75 : 1.0);',
          '  } else if (scheme < 6.5) {   // 白黒の縞: 回数の偶奇',
          '    col = mod(n, 2.0) >= 1.0 ? vec3(1.0) : vec3(0.1, 0.1, 0.12);',
          '  } else if (scheme < 7.5) {   // 偏角: 外へ出たときの角度',
          '    col = rainbow(atan(w.y, w.x) / TAU + 0.5 + sh) * (0.55 + 0.45 * cos(nu * 0.25));',
          '  } else if (scheme < 8.5) {   // 軌道捕捉: 十字に近づいた距離',
          '    col = ice(log(trap + 1e-6) * 0.18 + sh) * min(1.0, 0.25 + 1.2 * exp(-trap * 6.0));',
          '  } else if (scheme < 9.5) {   // ネオン: 境目からの距離の見積もりで光らせる',
          '    float r = length(w);',
          '    float de = 0.5 * r * log(r) / max(length(dw), 1e-30);',
          '    float g = exp(-de / px / 6.0);',
          '    col = min(vec3(1.0), rainbow(nu * 0.02 + sh) * (0.12 + g * 1.3) + g * g * 0.35);',
          '  } else {   // 四象限: 外へ出たときの実部・虚部の符号',
          '    vec3 q = w.x > 0.0 ? (w.y > 0.0 ? vec3(0.95, 0.35, 0.3) : vec3(0.98, 0.8, 0.25))',
          '                       : (w.y > 0.0 ? vec3(0.25, 0.6, 0.95) : vec3(0.35, 0.85, 0.5));',
          '    col = q * (0.6 + 0.4 * cos(nu * 0.3));',
          '  }',
          '  return col;',
          '}',
          'void main() {',
          '  vec2 center = vec2(width, height) / 2.0;',
          '  vec2 uv = (gl_FragCoord.xy - center) / width * z * FOV;',
          '  float ca = cos(ang), sa = sin(ang);',
          '  uv = vec2(ca * uv.x - sa * uv.y, sa * uv.x + ca * uv.y);   // 画面の中心 (注目点) を軸に回す (0.473)',
          '  gl_FragColor = vec4(fn(uv + vec2(xc, yc), z * FOV / width), 1.0);',
          '}'
        ].join('\n');

        const canvas = document.createElement('canvas');
        let gl = null;
        // 【変更 0.399】CPU で描く環境 (failIfMajorPerformanceCaveat で断られる) でもシャボン玉にせず、
        // 画素を縦横半分 (数で 1/4) に減らし、30 枚/秒で描く。元の codepen は描けるのに Qolédé ではシャボン玉に
        // なる、と分かったため (GPU の処理が落ちたあと・GPU が使えないと判断されたときの Edge など)。
        let soft = false;
        // 【追加 0.418】WebGL を取れなかったわけ (ブラウザが webglcontextcreationerror で知らせる文)。コンソールに出す
        let createError = '';
        canvas.addEventListener('webglcontextcreationerror', function (e) { createError = /** @type {WebGLContextEvent} */ (e).statusMessage || ''; });
        function getGL(caveat) {
          const opt = { alpha: false, antialias: false, depth: false, stencil: false, failIfMajorPerformanceCaveat: caveat };   // 【変更 0.272】
          createError = '';
          let g = null;
          try {
            g = canvas.getContext('webgl', opt) || canvas.getContext('experimental-webgl', opt);
          } catch (e) { createError = String(e && e.message || e); }
          if (!g) console.info('[Qolédé] 起動画面の背景: WebGL を取れませんでした (failIfMajorPerformanceCaveat: ' + caveat + ')' +
            (createError ? ' ' + createError : ''));   // 【追加 0.418】
          return g;
        }
        gl = getGL(true);
        if (!gl) { gl = getGL(false); soft = !!gl; }
        if (!gl) {
          console.info('[Qolédé] 起動画面の背景: WebGL を使えないので、シャボン玉を描きます');
          qdStartBubbles();   // 【変更 0.286】地の色だけにせず、シャボン玉を描く
          return;
        }
        const SCALE = soft ? 0.5 : 1;            // 【追加 0.399】canvas の画素の倍率 (CSS で層いっぱいに広げる)
        const MIN_STEP = soft ? 33 : STEP;       // 【追加 0.399】描く間隔の下限 (ミリ秒)
        try {
          const dbg = gl.getExtension('WEBGL_debug_renderer_info');
          // 【変更 0.418】「CPU で描く環境」→「性能に制約がある環境」(断られるわけは CPU で描くときだけとは限らない)
          console.info('[Qolédé] 起動画面の背景: WebGL' + (soft ? ' (ブラウザが性能に制約があると答えたので、粗めに描きます)' : '') + ' ' +
            gl.getParameter(dbg ? dbg.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
        } catch (e) {}

        function compile(src, type) {
          const sh = gl.createShader(type);
          gl.shaderSource(sh, src);
          gl.compileShader(sh);
          if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh) || 'shader');
          return sh;
        }
        let uW, uH, uX, uY, uZ, uT, uI, uS, uA;
        // 【変更 0.438】シェーダー・四角の頂点・uniform の場所を用意する。WebGL が失われて戻ったとき (webglcontextrestored) にも
        // 作り直すので関数にした。失敗したら例外を投げる
        function setupGL() {
          const prog = gl.createProgram();
          gl.attachShader(prog, compile(VS, gl.VERTEX_SHADER));
          gl.attachShader(prog, compile(FS, gl.FRAGMENT_SHADER));
          gl.linkProgram(prog);
          if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || 'link');
          gl.useProgram(prog);
          // 画面全体を覆う四角 (左上・左下・右上・右下)
          gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
          gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, 1, -1, -1, 1, 1, 1, -1]), gl.STATIC_DRAW);
          const pos = gl.getAttribLocation(prog, 'position');
          gl.enableVertexAttribArray(pos);
          gl.vertexAttribPointer(pos, 2, gl.FLOAT, false, 8, 0);
          uW = gl.getUniformLocation(prog, 'width');
          uH = gl.getUniformLocation(prog, 'height');
          uX = gl.getUniformLocation(prog, 'xc');
          uY = gl.getUniformLocation(prog, 'yc');
          uZ = gl.getUniformLocation(prog, 'z');
          uT = gl.getUniformLocation(prog, 'time');
          uI = gl.getUniformLocation(prog, 'iter');   // 【追加 0.415】
          uS = gl.getUniformLocation(prog, 'scheme');   // 【追加 0.472】
          uA = gl.getUniformLocation(prog, 'ang');   // 【追加 0.473】
        }
        try {
          setupGL();
        } catch (e) {
          console.warn('[Qolédé] 起動画面の背景を描けないので、シャボン玉を描きます (シェーダーの用意に失敗):', e && e.message,
            gl.isContextLost() ? '(WebGL が失われている)' : '');   // 【変更 0.418】わけを足した
          qdStartBubbles();   // 【変更 0.286】
          return;
        }
        sky.appendChild(canvas);
        qdTourStop = stop;   // 【追加 0.471】
        qdTourRedraw = function () { if (reduce || still) draw(); };   // 【追加 0.472】

        let running = true, still = false, mo = null, raf = 0;   // 【変更 0.285】クリックで止める paused を外した
        // 【追加 0.438】WebGL が失われて、戻るのを待っている間は true。待つのは RESTORE_WAIT ミリ秒まで、戻すのは RESTORE_MAX 回まで
        let lost = false, lostCount = 0, restoreTimer = 0;
        const RESTORE_WAIT = 3000, RESTORE_MAX = 3;
        let colorT = 0;      // 色の移ろいの時間
        let angle = 0;       // 【追加 0.473】回した角度 (ラジアン)。回すのを切ったら、その角度で止まる
        const SPIN = Math.PI * 2 / 120000;   // 【追加 0.473】回す速さ (ラジアン/ミリ秒。120 秒で 1 回り)
        let last = 0, lastDraw = -Infinity;

        function resize() {
          const box = sky.getBoundingClientRect();
          const w = Math.max(1, Math.round((box.width || window.innerWidth) * SCALE));    // 【変更 0.399】× SCALE
          const h = Math.max(1, Math.round((box.height || window.innerHeight) * SCALE));
          if (canvas.width !== w || canvas.height !== h) {
            canvas.width = w;
            canvas.height = h;
          }
          gl.viewport(0, 0, w, h);
          gl.uniform1f(uW, w);
          gl.uniform1f(uH, h);
          if (reduce || still) draw();
        }

        // 【変更 0.415】名所をくじで選んで巡る。0.414 までは、巡った時間から表の中の区間と位置を求めていた。
        // いまの区間は from から to へ。legT はその区間に入ってからの時間 (to の duration で着き、wait だけ待つ)。
        // 寄り引きの式は元の MandelMove のまま (下の where)。
        let bag = [];          // まだ選んでいない名所の番号 (末尾から取る)
        let lastCourse = -1;   // いま見ている (見た) 名所
        let queue = [];        // いまの名所の、まだ着いていない止まり所 (最後は HOME)
        let iter = NB_ITER;    // いまの繰り返しの回数
        let from = START, to = nextStop(), legT = 0;

        // 繰り返しの回数は、名所のいちばん深い所の高さで決める。深いほど境目のすぐ近くまで外へ出ないので、60 回では
        // 一色になる。回数は 60 の倍数にする (内側の点は周期 2・3・4・5・6 で回るので、回数を変えても内側の色が変わりにくい)。
        // 変えるのは全体 (HOME) にいるときだけ。CPU で描く環境 (soft) では重くなるので 60 回のまま
        function iterFor(course) {
          if (soft) return NB_ITER;
          let z = Infinity;
          for (let i = 0; i < course.length; i++) z = Math.min(z, course[i].z);
          return z >= 0.05 ? 60 : z >= 3e-3 ? 120 : z >= 8e-4 ? 180 : MAX_ITER;
        }
        // 次の名所をくじで選ぶ。全部を 1 回ずつ見るまで同じものは選ばず、引き直したときも、いま見た名所を最初にしない
        function pickCourse() {
          if (!bag.length) {
            for (let i = 0; i < COURSES.length; i++) bag.push(i);
            for (let i = bag.length - 1; i > 0; i--) {
              const j = Math.floor(Math.random() * (i + 1));
              const t = bag[i]; bag[i] = bag[j]; bag[j] = t;
            }
            if (bag.length > 1 && bag[bag.length - 1] === lastCourse) {
              const t = bag[0]; bag[0] = bag[bag.length - 1]; bag[bag.length - 1] = t;
            }
          }
          lastCourse = bag.pop();
          return COURSES[lastCourse];
        }
        function nextStop() {
          if (!queue.length) {
            const c = pickCourse();
            iter = iterFor(c);
            queue = c.concat([HOME]);
          }
          return queue.shift();
        }
        // dt (ミリ秒) だけ進める
        function advance(dt) {
          legT += dt;
          for (;;) {
            const span = to.duration + (to.wait || 0);
            if (legT < span) break;
            legT -= span;
            from = to;
            to = nextStop();
          }
        }
        // いまの中心と高さ
        function where() {
          const a = from, b = to, t = legT;
          if (t >= b.duration) return b;
          // 寄り引きは指数で補う (高さが 1 区間で大きく変わらないときは、まっすぐ動く)。元の MandelMove のまま。
          const kt = Math.log(b.z / a.z);
          const k = Math.abs(kt) > 0.1 ? (a.z / (a.z - b.z)) * (1 - Math.exp(kt * t / b.duration)) : t / b.duration;
          return { x: b.x * k + a.x * (1 - k), y: b.y * k + a.y * (1 - k), z: b.z * k + a.z * (1 - k) };
        }

        function draw() {
          if (!running || gl.isContextLost()) return;
          const p = reduce ? START : where();   // 【変更 0.415】
          gl.uniform1f(uX, p.x);
          gl.uniform1f(uY, p.y);
          gl.uniform1f(uZ, p.z);
          gl.uniform1f(uT, colorT);
          gl.uniform1f(uI, reduce ? NB_ITER : iter);   // 【追加 0.415】
          gl.uniform1f(uS, QdSky.schemeIndex());   // 【追加 0.472】色の付け方
          gl.uniform1f(uA, reduce ? 0 : angle);   // 【追加 0.473】
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }

        function frame(now) {
          raf = 0;
          if (!running || still || lost) return;   // 【変更 0.438】lost
          // 隠れていたタブから戻ったときなどに、一気に先へ飛ばない
          const dt = last ? Math.min(now - last, 100) : 0;
          last = now;
          colorT += dt;
          advance(dt);   // 【変更 0.415】
          if (QdSky.rotate) angle = (angle + dt * SPIN) % (Math.PI * 2);   // 【追加 0.473】
          if (now - lastDraw >= MIN_STEP) {   // 【変更 0.399】STEP → MIN_STEP
            lastDraw = now;
            draw();
          }
          raf = requestAnimationFrame(frame);
        }
        function start() {
          if (reduce || raf || !running || still || lost) return;   // 【変更 0.438】lost
          last = 0;
          raf = requestAnimationFrame(frame);
        }

        function stop() {
          running = false;
          if (qdTourStop === stop) { qdTourStop = null; qdTourRedraw = null; }   // 【追加 0.471】【変更 0.472】
          if (raf) cancelAnimationFrame(raf);
          raf = 0;
          if (restoreTimer) clearTimeout(restoreTimer);   // 【追加 0.438】
          restoreTimer = 0;
          if (mo) mo.disconnect();
          mo = null;
          window.removeEventListener('resize', resize);
          canvas.remove();
          try { const ext = gl.getExtension('WEBGL_lose_context'); if (ext) ext.loseContext(); } catch (e) {}
        }

        // 【変更 0.438】描いている途中で WebGL が失われたら (GPU の処理が落ちた・ドライバが更新されたなど)、すぐにシャボン玉に
        // 替えず、ブラウザが戻すのを待つ (preventDefault で、戻してほしいと伝える)。戻ったらシェーダーなどを作り直して、
        // 続きから巡る。RESTORE_WAIT ミリ秒たっても戻らないとき・RESTORE_MAX 回を超えて失われたとき・作り直しに失敗したときは、
        // 0.437 までと同じく止めて canvas を取り除き、起動画面を出していればシャボン玉に替える。
        // 0.437 までは、失われたらすぐにシャボン玉に替えていた (一時的に失われただけでも、その起動の間はシャボン玉のまま)。
        function giveUp(why) {
          const shown = running && ss.style.display !== 'none';
          console.warn('[Qolédé] 起動画面の背景: ' + why + (shown ? '。シャボン玉に替えます' : ''));
          stop();
          if (shown) qdStartBubbles();   // 【変更 0.286】起動画面を出しているうちに失われたら、シャボン玉に替える
        }
        canvas.addEventListener('webglcontextlost', function (e) {
          e.preventDefault();
          // 起動画面を閉じるときに自分で手放した (stop の loseContext) ときは何もしない
          if (!running) return;
          lostCount++;
          if (lostCount > RESTORE_MAX) { giveUp('WebGL が ' + lostCount + ' 回失われたので、戻すのをやめました'); return; }
          console.warn('[Qolédé] 起動画面の背景: 描いている途中で WebGL が失われました。戻るのを待ちます (' + lostCount + ' 回目)');   // 【追加 0.418】
          lost = true;
          if (raf) cancelAnimationFrame(raf);
          raf = 0;
          if (restoreTimer) clearTimeout(restoreTimer);
          restoreTimer = setTimeout(function () {
            restoreTimer = 0;
            if (running && lost) giveUp('WebGL が ' + (RESTORE_WAIT / 1000) + ' 秒たっても戻りませんでした');
          }, RESTORE_WAIT);
        });
        canvas.addEventListener('webglcontextrestored', function () {
          if (!running || !lost) return;
          if (restoreTimer) clearTimeout(restoreTimer);
          restoreTimer = 0;
          try {
            setupGL();
          } catch (e) {
            giveUp('WebGL は戻りましたが、シェーダーの用意に失敗しました (' + (e && e.message) + ')');
            return;
          }
          lost = false;
          console.info('[Qolédé] 起動画面の背景: WebGL が戻ったので、続きから描きます');
          resize();
          if (reduce || still) draw(); else start();
        });

        resize();
        window.addEventListener('resize', resize);
        // 成果品を読み込んで起動画面を閉じたら止める (initTrees が display を none にする)
        if (window.MutationObserver) {
          mo = new MutationObserver(function () {
            if (ss.style.display === 'none') { stop(); return; }
            // ボタンを押したら (class「qd-still」) 描くのを止め、外れたら続きから描く
            const s = ss.classList.contains('qd-still');
            if (s === still) return;
            still = s;
            if (still) {
              if (raf) cancelAnimationFrame(raf);
              raf = 0;
            } else {
              start();
            }
          });
          mo.observe(ss, { attributes: true, attributeFilter: ['style', 'class'] });
        }
        if (reduce) { draw(); return; }
        start();
        // 【変更 0.285】0.271〜0.284 にあった、クリックで巡るのを止める・続ける動き (ss の click) は外した
      }
      // =================================================================================================
      // 【追加 0.471】起動画面の背景を選ぶ (作者の依頼)。「マンデルブロ集合の名所巡り」(既定)・「シャボン玉」・「単色」
      // (地の墨色だけ) から、右上の札の隣の「背景」の欄で選ぶ。選んだものは localStorage (キー qd-sky) に覚え、次に開いたときも使う。
      // 名所巡りを選んでも WebGL で描けないときは、0.470 までと同じくシャボン玉になる。
      // JavaScript を切っているときは「背景」を出さない (HTML では hidden にしてある)。
      // =================================================================================================
      // 【追加 0.472】名所巡りの色の付け方 (作者の依頼)。番号はシェーダーの scheme。名前は「背景の設定」の「色」に出す。
      // 参考にしたもの (式は書き直した。コードは写していない):
      //   ・元の色: Dillon の codepen の colorSchema 0 (0.271 から)
      //   ・なめらか (連続ポテンシャル)・縞 (回数の余り)・白黒の縞 (回数の偶奇): Wikipedia「Plotting algorithms for the Mandelbrot set」、
      //     azisava「マンデルブロ集合を描く」(https://azisava.sakura.ne.jp/mandelbrot/algorithm.html)、Ultra Fractal の Smooth の説明
      //   ・色の帯 (虹・夕焼け・珊瑚・氷): Inigo Quilez「Palettes」(https://iquilezles.org/articles/palettes/) の a + b cos(2π(c t + d)) と、そこに載っている係数
      //   ・偏角・ネオン: FractalSet「How fractal colors work」(https://www.fractalset.com/learn/how-fractal-colors-work) の Angle・Neon。
      //     ネオンは、境目からの距離の見積もり (外の距離の推定。Wikipedia 同上) で境目の近くを光らせる
      //   ・軌道捕捉 (十字): Wikipedia 同上の Orbit traps
      //   ・四象限: Edda Aardvark「Mandelbrot Colouring Algorithms」(https://www.eddaardvark.co.uk/python_patterns/schemes.html) の Quadrants
      //   ヒストグラムで色を均す方法は、画面全体の回数を数えてから塗る 2 度の描画が要るので入れていない。
      //   元の色のほかは、集合の内側を黒に近い色にし、外は色を 40 秒ほどでゆっくり移ろわせる。
      const QD_SCHEMES = [
        { id: 'dillon', name: '元の色 (名所巡りの元の作者の色)' },
        { id: 'rainbow', name: '虹 (なめらか)' },
        { id: 'sunset', name: '夕焼け (なめらか)' },
        { id: 'coral', name: '珊瑚 (なめらか)' },
        { id: 'ice', name: '氷 (なめらか)' },
        { id: 'bands', name: '縞 (回数の余り)' },
        { id: 'parity', name: '白黒の縞 (回数の偶奇)' },
        { id: 'angle', name: '偏角 (外へ出た向き)' },
        { id: 'trap', name: '軌道捕捉 (十字)' },
        { id: 'neon', name: 'ネオン (境目を光らせる)' },
        { id: 'quad', name: '四象限' }
      ];
      // =================================================================================================
      // 【追加 0.595】起動画面の背景: 粒子と線 (particles.js を元にした)
      //
      // 粒子がゆっくり漂い、近い粒子どうしを線で結ぶ絵。#qd-sky の中に canvas (2D) を作って描く。
      // 元の particles.js は使わず (CDN も同梱もしない)、考え方だけ同じにして自前で書いた。
      //   ・粒の数は画面の広さに合わせる。動きは端で反対側へ回り込む。
      //   ・近い粒どうしを線で結び、遠いほど薄くする。
      //   ・ポインターを近づけると、その周りの粒へ線が伸びる (元の grab)。クリックで粒が数個増える (元の push)。
      //   ・色は元の赤系や白でなく、起動画面の明暗に合わせて白と黒 (暗い配色は白、明るい配色は黒)。
      //     地は起動画面の地 (--qd-ink) のまま。層 (#qd-sky) の濃さ 40% で薄まるので、canvas の中は濃いめに描く
      //     (いちばん濃くても層の 40% なので、文字との差 5:1 は変わらない)。
      //   ・「動きを抑える」設定のときは、動かさず 1 枚だけ描く。ボタンを押している間 (qd-still) は止める。
      //
      // 元にしたもの: particles.js by Vincent Garreau (@VincentGarreau)
      //   https://github.com/VincentGarreau/particles.js ・ https://codepen.io/VincentGarreau/pen/bGxvQd
      //   MIT License。著作権表示と許諾の文:
      //
      //   The MIT License (MIT)
      //
      //   Copyright (c) 2015, Vincent Garreau
      //
      //   Permission is hereby granted, free of charge, to any person obtaining a copy
      //   of this software and associated documentation files (the "Software"), to deal
      //   in the Software without restriction, including without limitation the rights
      //   to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
      //   copies of the Software, and to permit persons to whom the Software is
      //   furnished to do so, subject to the following conditions:
      //
      //   The above copyright notice and this permission notice shall be included in
      //   all copies or substantial portions of the Software.
      //
      //   THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
      //   IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
      //   FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
      //   AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
      //   LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
      //   OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
      //   SOFTWARE.
      // =================================================================================================
      let qdParticlesStop = null;   // 粒子を止める関数 (動いている間だけ入る)
      function qdStopParticles() {
        if (qdParticlesStop) qdParticlesStop();
      }
      function qdStartParticles() {
        if (qdParticlesStop) return;
        const ss = document.getElementById('start-screen');
        const sky = document.getElementById('qd-sky');
        if (!ss || !sky) return;
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        const reduce = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
        const INTERACTIVE = 'a, button, input, select, textarea, label, summary, [role="button"], [contenteditable]';
        const LINK = 150;       // 線で結ぶ距離 (px)
        const GRAB = 170;       // ポインターから線を伸ばす距離 (px)
        const SPEED = 36;       // 粒の速さ (px/秒)
        const MAX = 220;        // 粒の数の上限 (クリックで増やしても)
        /** @type {{x:number,y:number,vx:number,vy:number,r:number,a:number}[]} */
        const ps = [];
        let w = 0, h = 0, dpr = 1, raf = 0, last = 0, running = true, still = false;
        let mx = -1e4, my = -1e4;
        let rgb = '255,255,255';
        let mo = null;

        function readColor() {
          // 起動画面の地 (--qd-ink) が暗ければ白、明るければ黒
          const v = getComputedStyle(ss).getPropertyValue('--qd-ink').trim();
          let r = 15, g = 14, b = 23;
          const m = /^#([0-9a-f]{6})$/i.exec(v);
          if (m) { const n = parseInt(m[1], 16); r = n >> 16; g = (n >> 8) & 255; b = n & 255; }
          rgb = (0.299 * r + 0.587 * g + 0.114 * b) < 128 ? '255,255,255' : '0,0,0';
        }
        function make(x, y) {
          const ang = Math.random() * Math.PI * 2;
          const sp = SPEED * (0.4 + Math.random() * 0.6);
          return { x: x, y: y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, r: 1 + Math.random() * 2.5, a: 0.7 + Math.random() * 0.3 };
        }
        function resize() {
          const box = sky.getBoundingClientRect();
          w = Math.max(1, box.width || window.innerWidth);
          h = Math.max(1, box.height || window.innerHeight);
          dpr = Math.min(window.devicePixelRatio || 1, 2);
          canvas.width = Math.round(w * dpr);
          canvas.height = Math.round(h * dpr);
          const want = Math.round(Math.min(110, Math.max(30, w * h / 14000)));
          while (ps.length < want) ps.push(make(Math.random() * w, Math.random() * h));
          if (ps.length > want && ps.length <= want + 8) { /* クリックで増えた分は残す */ } else if (ps.length > want + 8) ps.length = want + 8;
          if (!raf) draw();
        }
        function draw() {
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx.clearRect(0, 0, w, h);
          ctx.lineWidth = 1;
          for (let i = 0; i < ps.length; i++) {
            const p = ps[i];
            for (let j = i + 1; j < ps.length; j++) {
              const q = ps[j];
              const dx = p.x - q.x, dy = p.y - q.y;
              const d2 = dx * dx + dy * dy;
              if (d2 >= LINK * LINK) continue;
              ctx.strokeStyle = 'rgba(' + rgb + ',' + (1 - Math.sqrt(d2) / LINK).toFixed(3) + ')';
              ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke();
            }
            const gx = p.x - mx, gy = p.y - my;
            const g2 = gx * gx + gy * gy;
            if (g2 < GRAB * GRAB) {
              ctx.strokeStyle = 'rgba(' + rgb + ',' + (1 - Math.sqrt(g2) / GRAB).toFixed(3) + ')';
              ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(mx, my); ctx.stroke();
            }
          }
          for (let i = 0; i < ps.length; i++) {
            const p = ps[i];
            ctx.fillStyle = 'rgba(' + rgb + ',' + p.a.toFixed(2) + ')';
            ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill();
          }
        }
        function frame(now) {
          raf = 0;
          if (!running || still) return;
          const dt = last ? Math.min(now - last, 100) / 1000 : 0;   // 隠れていたタブから戻っても先へ飛ばない
          last = now;
          for (let i = 0; i < ps.length; i++) {
            const p = ps[i];
            p.x += p.vx * dt; p.y += p.vy * dt;
            if (p.x < -10) p.x = w + 10; else if (p.x > w + 10) p.x = -10;   // 端で反対側へ回り込む
            if (p.y < -10) p.y = h + 10; else if (p.y > h + 10) p.y = -10;
          }
          draw();
          raf = requestAnimationFrame(frame);
        }
        function start() {
          if (reduce || raf || !running || still) return;
          last = 0;
          raf = requestAnimationFrame(frame);
        }
        function target(e) { return !(e.target && e.target.closest && e.target.closest(INTERACTIVE)); }
        function onMove(e) {
          if (!target(e)) { mx = my = -1e4; return; }
          const box = sky.getBoundingClientRect();
          mx = e.clientX - box.left; my = e.clientY - box.top;
          if (reduce) draw();
        }
        function onLeave() { mx = my = -1e4; if (reduce) draw(); }
        function onClick(e) {
          if (!target(e) || reduce) return;
          const box = sky.getBoundingClientRect();
          for (let i = 0; i < 4 && ps.length < MAX; i++) ps.push(make(e.clientX - box.left, e.clientY - box.top));
        }
        function stop() {
          running = false;
          if (qdParticlesStop === stop) qdParticlesStop = null;
          if (raf) cancelAnimationFrame(raf);
          raf = 0;
          if (mo) mo.disconnect();
          mo = null;
          window.removeEventListener('resize', resize);
          ss.removeEventListener('pointermove', onMove);
          ss.removeEventListener('pointerleave', onLeave);
          ss.removeEventListener('click', onClick);
          if (colorMq) colorMq.removeEventListener('change', recolor);
          canvas.remove();
          ps.length = 0;
        }
        function recolor() { readColor(); if (!raf) draw(); }
        const colorMq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: light)') : null;

        qdParticlesStop = stop;
        readColor();
        sky.appendChild(canvas);
        resize();
        window.addEventListener('resize', resize);
        ss.addEventListener('pointermove', onMove);
        ss.addEventListener('pointerleave', onLeave);
        ss.addEventListener('click', onClick);
        if (colorMq) colorMq.addEventListener('change', recolor);
        // 起動画面を閉じたら止める。ボタンを押している間 (qd-still) は止め、外れたら続ける。色の札が変わったら読み直す
        if (window.MutationObserver) {
          mo = new MutationObserver(function () {
            if (ss.style.display === 'none') { stop(); return; }
            const s = ss.classList.contains('qd-still');
            if (s !== still) { still = s; if (!still) start(); }
            recolor();
          });
          mo.observe(ss, { attributes: true, attributeFilter: ['style', 'class', 'data-theme'] });
          mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme', 'style'] });
        }
        start();
      }
      // =================================================================================================
      // 【追加 0.597】起動画面の背景: 水面
      //
      // 水面がゆっくり揺れ、ポインターでなぞると波紋が広がり、光が滑る絵。#qd-sky の中に canvas (WebGL2) を作って描く。
      // 「液体のように揺れて金属のように光る背景」という見た目だけを手がかりに、中身は一から自前で書いた。
      // 外の部品もコードも画像も使わない (CDN も同梱もしない)。使った考え方は、よく知られた次の 2 つだけ。
      //   ・波の式: 高さ h と速さ v を持つ格子で、隣 4 つの平均との差で v を引き、h に v を足し、少しずつ減らす (2 次元の波動方程式の差分)。
      //   ・描き方: 高さの傾きから面の向きを出し、光の向きとの内積で明るさ、反射の向きとの内積の累乗で光沢を付ける。
      //   ・色は元の作品のように写真でなく、起動画面の明暗に合わせて白と黒 (暗い配色は白、明るい配色は黒)。濃さは明るさを不透明度にして、
      //     地は起動画面の地 (--qd-ink) のまま。層 (#qd-sky) の濃さ 40% で薄まるので、文字との差 5:1 は変わらない。
      //   ・ポインターが動くと波紋、クリックで大きな波、ときどき雨粒が落ちる。「動きを抑える」設定のときは 1 枚だけ描く。
      //   ・浮動小数点の描き込み (EXT_color_buffer_float) が無いときは、粒子と線に替える。
      // =================================================================================================
      let qdWaterStop = null;   // 水面を止める関数 (動いている間だけ入る)
      function qdStopWater() {
        if (qdWaterStop) qdWaterStop();
      }
      function qdStartWater() {
        if (qdWaterStop) return;
        const ss = document.getElementById('start-screen');
        const sky = document.getElementById('qd-sky');
        if (!ss || !sky) return;
        const canvas = document.createElement('canvas');
        const gl = /** @type {WebGL2RenderingContext | null} */ (canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false }));
        if (!gl || !gl.getExtension('EXT_color_buffer_float')) {
          console.info('[Qolédé] 起動画面の背景: 水面を描けないので、粒子と線を描きます');
          qdStartParticles();
          return;
        }
        const reduce = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
        const INTERACTIVE = 'a, button, input, select, textarea, label, summary, [role="button"], [contenteditable]';
        const VS = '#version 300 es\nout vec2 uv;void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);uv=p;gl_Position=vec4(p*2.-1.,0.,1.);}';
        // 1 刻み: r = 高さ, g = 速さ。drop は (x, y, 半径, 強さ)。x・y は 0〜1
        const FS_STEP = '#version 300 es\nprecision highp float;in vec2 uv;out vec4 o;uniform sampler2D s;uniform vec2 px;uniform vec4 drop;uniform float aspect;' +
          'void main(){vec2 c=texture(s,uv).rg;' +
          'float l=texture(s,uv-vec2(px.x,0.)).r,r=texture(s,uv+vec2(px.x,0.)).r,d=texture(s,uv-vec2(0.,px.y)).r,u=texture(s,uv+vec2(0.,px.y)).r;' +
          'float v=c.g+(0.25*(l+r+d+u)-c.r)*0.9;v*=0.995;float h=(c.r+v)*0.9995;' +
          'if(drop.w!=0.){vec2 q=(uv-drop.xy)*vec2(aspect,1.);h+=drop.w*exp(-dot(q,q)/(drop.z*drop.z));}' +
          'o=vec4(h,v,0.,1.);}';
        // 描く: 傾きから向きを出す。明るさ = 面の向きと光、光沢 = 反射の向きと視線。色は col (白か黒) で、濃さを不透明度にする
        const FS_DRAW = '#version 300 es\nprecision highp float;in vec2 uv;out vec4 o;uniform sampler2D s;uniform vec2 px;uniform vec3 col;uniform float t;uniform float aspect;' +
          'void main(){float l=texture(s,uv-vec2(px.x,0.)).r,r=texture(s,uv+vec2(px.x,0.)).r,d=texture(s,uv-vec2(0.,px.y)).r,u=texture(s,uv+vec2(0.,px.y)).r;' +
          'vec2 sl=vec2(r-l,u-d)*7.;' +
          // 揺れ続ける広い起伏 (波紋が無いときも液体に見えるように)。ゆっくり動く 3 つの波の重なりの傾き
          'vec2 q=uv*vec2(aspect,1.)*3.;vec2 w=vec2(cos(q.x*1.3+t*.23+sin(q.y*.9+t*.17)),cos(q.y*1.1-t*.19+sin(q.x*.8-t*.13)))*.06;' +
          'vec3 n=normalize(vec3(-(sl+w),1.));vec3 L=normalize(vec3(-.4,.55,.75));vec3 V=vec3(0.,0.,1.);' +
          'float dif=max(dot(n,L),0.);float sp=pow(max(dot(reflect(-L,n),V),0.),48.);' +
          'float rim=pow(1.-n.z,1.6);float a=clamp(.10+.35*dif+.75*sp+1.4*rim,0.,1.);' +
          'o=vec4(col*a,a);}';
        function sh(type, src) {
          const s = gl.createShader(type);
          if (!s) return null;
          gl.shaderSource(s, src); gl.compileShader(s);
          return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
        }
        function prog(fs) {
          const v = sh(gl.VERTEX_SHADER, VS), f = sh(gl.FRAGMENT_SHADER, fs);
          const p = gl.createProgram();
          if (!v || !f || !p) return null;
          gl.attachShader(p, v); gl.attachShader(p, f); gl.linkProgram(p);
          return gl.getProgramParameter(p, gl.LINK_STATUS) ? p : null;
        }
        const pStep = prog(FS_STEP), pDraw = prog(FS_DRAW);
        if (!pStep || !pDraw) {
          console.warn('[Qolédé] 起動画面の背景: 水面のシェーダーを用意できないので、粒子と線を描きます');
          qdStartParticles();
          return;
        }
        const U = (p, n) => gl.getUniformLocation(p, n);
        const uStep = { s: U(pStep, 's'), px: U(pStep, 'px'), drop: U(pStep, 'drop'), aspect: U(pStep, 'aspect') };
        const uDraw = { s: U(pDraw, 's'), px: U(pDraw, 'px'), col: U(pDraw, 'col'), t: U(pDraw, 't'), aspect: U(pDraw, 'aspect') };
        const vao = gl.createVertexArray();
        /** @type {{tex: WebGLTexture, fbo: WebGLFramebuffer}[]} */
        let buf = [];
        let gw = 2, gh = 2, cur = 0, raf = 0, last = 0, acc = 0, rainAt = 0, t0 = 0;
        let running = true, still = false, mo = null;
        /** @type {number[]} 次の刻みで落とす (x, y, 半径, 強さ) の列 */
        let drops = [];
        let rgb = [1, 1, 1];

        function readColor() {
          const v = getComputedStyle(ss).getPropertyValue('--qd-ink').trim();
          let r = 15, g = 14, b = 23;
          const m = /^#([0-9a-f]{6})$/i.exec(v);
          if (m) { const n = parseInt(m[1], 16); r = n >> 16; g = (n >> 8) & 255; b = n & 255; }
          const dark = (0.299 * r + 0.587 * g + 0.114 * b) < 128;
          rgb = dark ? [1, 1, 1] : [0, 0, 0];
        }
        function mk() {
          const tex = gl.createTexture(), fbo = gl.createFramebuffer();
          gl.bindTexture(gl.TEXTURE_2D, tex);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG16F, gw, gh, 0, gl.RG, gl.HALF_FLOAT, null);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
          gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
          gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
          return { tex: /** @type {WebGLTexture} */ (tex), fbo: /** @type {WebGLFramebuffer} */ (fbo) };
        }
        function freeBuf() {
          buf.forEach(function (b) { gl.deleteTexture(b.tex); gl.deleteFramebuffer(b.fbo); });
          buf = [];
        }
        function resize() {
          const box = sky.getBoundingClientRect();
          const w = Math.max(1, box.width || window.innerWidth), h = Math.max(1, box.height || window.innerHeight);
          const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
          canvas.width = Math.max(1, Math.round(w * dpr)); canvas.height = Math.max(1, Math.round(h * dpr));
          // 波の格子は短い辺が 200 ほど (細かすぎると重く、波が速く見えない)
          const k = 200 / Math.min(w, h);
          gw = Math.max(32, Math.round(w * k)); gh = Math.max(32, Math.round(h * k));
          freeBuf();
          buf = [mk(), mk()];
          cur = 0;
          if (reduce) { drops.push(0.35, 0.45, 0.05, 0.5, 0.7, 0.6, 0.04, -0.4); settle(); }
          if (!raf) draw(performance.now());
        }
        // 「動きを抑える」: 何刻みか進めて 1 枚だけ描く
        function settle() {
          for (let i = 0; i < 40; i++) step();
        }
        function step() {
          const a = buf[cur], b = buf[1 - cur];
          gl.bindFramebuffer(gl.FRAMEBUFFER, b.fbo);
          gl.viewport(0, 0, gw, gh);
          gl.useProgram(pStep);
          gl.bindTexture(gl.TEXTURE_2D, a.tex);
          gl.uniform1i(uStep.s, 0);
          gl.uniform2f(uStep.px, 1 / gw, 1 / gh);
          gl.uniform1f(uStep.aspect, gw / gh);
          const d = drops.length ? drops.splice(0, 4) : [0, 0, 1, 0];
          gl.uniform4f(uStep.drop, d[0], d[1], d[2], d[3]);
          gl.bindVertexArray(vao);
          gl.drawArrays(gl.TRIANGLES, 0, 3);
          cur = 1 - cur;
        }
        function draw(now) {
          gl.bindFramebuffer(gl.FRAMEBUFFER, null);
          gl.viewport(0, 0, canvas.width, canvas.height);
          gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
          gl.useProgram(pDraw);
          gl.bindTexture(gl.TEXTURE_2D, buf[cur].tex);
          gl.uniform1i(uDraw.s, 0);
          gl.uniform2f(uDraw.px, 1 / gw, 1 / gh);
          gl.uniform3f(uDraw.col, rgb[0], rgb[1], rgb[2]);
          gl.uniform1f(uDraw.t, (now - t0) / 1000);
          gl.uniform1f(uDraw.aspect, gw / gh);
          gl.bindVertexArray(vao);
          gl.drawArrays(gl.TRIANGLES, 0, 3);
        }
        function frame(now) {
          raf = 0;
          if (!running || still) return;
          const dt = last ? Math.min(now - last, 100) : 0;   // 隠れていたタブから戻っても先へ飛ばない
          last = now;
          acc += dt;
          // 波は 60 刻み/秒の決まった速さで進める (画面の速さに左右されない)
          let n = 0;
          while (acc >= 1000 / 60 && n < 3) { acc -= 1000 / 60; n++; if (now > rainAt) { rain(now); } step(); }
          if (acc > 100) acc = 0;
          draw(now);
          raf = requestAnimationFrame(frame);
        }
        function rain(now) {
          rainAt = now + 700 + Math.random() * 1800;
          drops.push(Math.random(), Math.random(), 0.012 + Math.random() * 0.012, 0.35 + Math.random() * 0.25);
        }
        function start() {
          if (reduce || raf || !running || still) return;
          last = 0; acc = 0;
          raf = requestAnimationFrame(frame);
        }
        function target(e) { return !(e.target && e.target.closest && e.target.closest(INTERACTIVE)); }
        let px0 = -1, py0 = -1;
        function pos(e) {
          const box = sky.getBoundingClientRect();
          return [(e.clientX - box.left) / Math.max(1, box.width), 1 - (e.clientY - box.top) / Math.max(1, box.height)];
        }
        function onMove(e) {
          if (!target(e) || reduce) { px0 = -1; return; }
          const p = pos(e);
          if (px0 >= 0) {
            // 動いた道筋に沿って、小さな波源を置く (速く動かしても途切れない)
            const dx = (p[0] - px0) * (gw / gh), dy = p[1] - py0;
            const m = Math.min(4, Math.ceil(Math.hypot(dx, dy) / 0.02));
            for (let i = 1; i <= m && drops.length < 160; i++) drops.push(px0 + (p[0] - px0) * i / m, py0 + (p[1] - py0) * i / m, 0.018, 0.12);
          }
          px0 = p[0]; py0 = p[1];
        }
        function onLeave() { px0 = -1; }
        function onClick(e) {
          if (!target(e) || reduce) return;
          const p = pos(e);
          drops.push(p[0], p[1], 0.04, 1.2);
        }
        function stop() {
          running = false;
          if (qdWaterStop === stop) qdWaterStop = null;
          if (raf) cancelAnimationFrame(raf);
          raf = 0;
          if (mo) mo.disconnect();
          mo = null;
          window.removeEventListener('resize', resize);
          ss.removeEventListener('pointermove', onMove);
          ss.removeEventListener('pointerleave', onLeave);
          ss.removeEventListener('click', onClick);
          canvas.removeEventListener('webglcontextlost', lost);
          if (colorMq) colorMq.removeEventListener('change', recolor);
          freeBuf();
          canvas.remove();
          const ext = gl.getExtension('WEBGL_lose_context');
          if (ext) ext.loseContext();
        }
        function lost(e) {
          e.preventDefault();
          console.warn('[Qolédé] 起動画面の背景: 水面の描画中に WebGL が失われたので、粒子と線に替えます');
          stop();
          qdStartParticles();
        }
        function recolor() { readColor(); if (!raf) draw(performance.now()); }
        const colorMq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: light)') : null;

        qdWaterStop = stop;
        t0 = performance.now();
        readColor();
        sky.appendChild(canvas);
        canvas.addEventListener('webglcontextlost', lost);
        resize();
        window.addEventListener('resize', resize);
        ss.addEventListener('pointermove', onMove);
        ss.addEventListener('pointerleave', onLeave);
        ss.addEventListener('click', onClick);
        if (colorMq) colorMq.addEventListener('change', recolor);
        // 起動画面を閉じたら止める。ボタンを押している間 (qd-still) は止め、外れたら続ける。色の札が変わったら読み直す
        if (window.MutationObserver) {
          mo = new MutationObserver(function () {
            if (ss.style.display === 'none') { stop(); return; }
            const s = ss.classList.contains('qd-still');
            if (s !== still) { still = s; if (!still) start(); }
            recolor();
          });
          mo.observe(ss, { attributes: true, attributeFilter: ['style', 'class', 'data-theme'] });
          mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme', 'style'] });
        }
        start();
      }
      const QdSky = {
        KEY: 'qd-sky',
        BGS: ['tour', 'bubbles', 'particles', 'water', 'plain'],
        bg: 'tour',
        scheme: 'dillon',   // 【追加 0.472】
        rotate: true,       // 【追加 0.473】注目点を中心にゆっくり回す (既定は回す)
        schemeIndex() {
          for (let i = 0; i < QD_SCHEMES.length; i++) if (QD_SCHEMES[i].id === QdSky.scheme) return i;
          return 0;
        },
        load() {
          let v = null;
          try { v = JSON.parse(localStorage.getItem(QdSky.KEY) || 'null'); } catch (e) {}
          if (v && typeof v === 'object') {
            if (QdSky.BGS.indexOf(v.bg) >= 0) QdSky.bg = v.bg;
            if (QD_SCHEMES.some(function (c) { return c.id === v.scheme; })) QdSky.scheme = v.scheme;
            if (typeof v.rotate === 'boolean') QdSky.rotate = v.rotate;
          }
        },
        save() {
          try { localStorage.setItem(QdSky.KEY, JSON.stringify({ bg: QdSky.bg, scheme: QdSky.scheme, rotate: QdSky.rotate })); } catch (e) {}
        }
      };
      // 【追加 0.472】色の付け方を変えたとき、止まっている名所巡り (「動きを抑える」・フォルダを開く操作中) を描き直す
      let qdTourRedraw = null;
      // 選んだ背景で描き直す (今の背景を止めてから始める)
      function qdApplySky() {
        qdStopTour();
        qdStopBubbles();
        qdStopParticles();   // 【追加 0.595】
        qdStopWater();   // 【追加 0.597】
        const ss = document.getElementById('start-screen');
        if (!ss || ss.style.display === 'none') return;
        if (QdSky.bg === 'tour') qdStartTour();
        else if (QdSky.bg === 'bubbles') qdStartBubbles();
        else if (QdSky.bg === 'particles') qdStartParticles();   // 【追加 0.595】
        else if (QdSky.bg === 'water') qdStartWater();   // 【追加 0.597】
      }
      (function () {
        QdSky.load();
        const set = /** @type {HTMLDetailsElement | null} */ (document.getElementById('qd-skyset'));
        const bgSel = /** @type {HTMLSelectElement | null} */ (document.getElementById('qd-sky-bg'));
        const scSel = /** @type {HTMLSelectElement | null} */ (document.getElementById('qd-sky-scheme'));
        const scRow = document.getElementById('qd-sky-scheme-row');
        const rotBox = /** @type {HTMLInputElement | null} */ (document.getElementById('qd-sky-rotate'));
        const rotRow = document.getElementById('qd-sky-rotate-row');
        // 【追加 0.472】「色」は名所巡りを選んでいるときだけ出す。【変更 0.473】「ゆっくり回す」も
        function showRows() {
          if (scRow) scRow.hidden = QdSky.bg !== 'tour';
          if (rotRow) rotRow.hidden = QdSky.bg !== 'tour';
        }
        if (set && bgSel) {
          set.hidden = false;
          bgSel.value = QdSky.bg;
          bgSel.addEventListener('change', function () {
            if (QdSky.BGS.indexOf(bgSel.value) < 0) return;
            QdSky.bg = bgSel.value;
            QdSky.save();
            showRows();
            qdApplySky();
          });
          if (scSel) {
            QD_SCHEMES.forEach(function (c) {
              const o = document.createElement('option');
              o.value = c.id;
              o.textContent = c.name;
              scSel.appendChild(o);
            });
            scSel.value = QdSky.scheme;
            scSel.addEventListener('change', function () {
              QdSky.scheme = scSel.value;
              QdSky.save();
              if (qdTourRedraw) qdTourRedraw();   // 動いているときは次のコマから新しい色になる
            });
          }
          if (rotBox) {   // 【追加 0.473】
            rotBox.checked = QdSky.rotate;
            rotBox.addEventListener('change', function () {
              QdSky.rotate = rotBox.checked;
              QdSky.save();
            });
          }
          showRows();
          // 開いた欄は、外をクリックしたとき・Esc で閉じる
          document.addEventListener('click', function (e) {
            if (set.open && !set.contains(/** @type {Node} */ (e.target))) set.open = false;
          });
          set.addEventListener('keydown', function (e) {
            if (e.key === 'Escape' && set.open) {
              set.open = false;
              const sm = set.querySelector('summary');
              if (sm) sm.focus();
            }
          });
        }
        qdApplySky();
      })();
    