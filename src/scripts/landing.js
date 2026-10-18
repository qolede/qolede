
      // =================================================================================================
      // 【0.101】版番号は MAME 方式にする。先頭は常に "0." で、以降を 1 ずつ増やす。
      //   … 0.98 → 0.99 → 0.100 → 0.101 → …
      // 桁上がりで 1.0 になることは無く、永久に 1 未満のままになる。
      // (旧 1.00 は 0.100 に読み替える)
      //
      // 版番号の実体はこの APP_VERSION だけ。起動画面の版番号の欄 (#app-version など) の
      // 文字列は JavaScript を切っている場合の控えなので、次からはここだけ直せばよい。
      // 【変更 0.166】<title> は「Qolédé」のままにし、版番号は入れない。
      // =================================================================================================
      const APP_VERSION = '0.285';
      // 【追加 0.164】起動画面の下端に出す更新日。版番号を上げるときに一緒に直す。
      const APP_UPDATED = '2026-10-18';
      (function () {
        // 【変更 0.166】タブの題名 (document.title) は書き換えない。<title> の
        // 「Qolédé」のまま (0.164 までは「電子成果品ビューワ0.164」にしていた)。
        // 版番号は、起動画面の右上の札 (#app-version) と下端 (#qd-footer-ver) に入れる。
        const el = document.getElementById('app-version');
        if (el) el.textContent = APP_VERSION;
        // 【追加 0.164】フッターの「版 0.179 (2026-10-02 更新)」
        const fv = document.getElementById('qd-footer-ver');
        if (fv) fv.textContent = APP_VERSION + ' (' + APP_UPDATED + ' 更新)';
      })();
      // 【追加 0.214】起動画面のライセンスと謝辞は畳んであるので、印刷するときだけ開き、終わったら戻す
      (function () {
        let opened = [];
        window.addEventListener('beforeprint', () => {
          const ss = document.getElementById('start-screen');
          if (!ss || ss.style.display === 'none') return;
          opened = Array.from(ss.querySelectorAll('details.qd-fold:not([open])'));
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
      //   ・【変更 0.272】描くのは requestAnimationFrame の毎コマ (60Hz の画面で 60 枚/秒。元は setInterval で
      //     20 ミリ秒ごと)。120Hz 以上の画面では、15 ミリ秒より短い間隔では描かない。
      //   ・【変更 0.285】クリックしても止めない (元と 0.271〜0.284 は、起動画面のリンクやボタンの上でない所を
      //     クリックすると止まり、もう一度で続きから巡った)。
      //   ・フォルダを開く操作中 (class「qd-still」) は描くのを止め、起動画面を閉じたら止めて canvas を取り除く。
      //   ・「動きを抑える」設定のときは、最初の名所を 1 枚だけ描いて止める。
      //   ・WebGL が使えないときや、途中で失われたときは何も出さない (地の色だけになる)。
      //   ・【追加 0.272】WebGL を CPU でまかなう環境 (ハードウェア アクセラレーションを切ったときなど) でも
      //     描かない (failIfMajorPerformanceCaveat。画面全体を計算し続けるので重くなる)。
      // =================================================================================================
      (function () {
        const ss = document.getElementById('start-screen');
        const sky = document.getElementById('qd-sky');
        if (!ss || !sky) return;
        const reduce = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
        const NB_ITER = 60;     // 繰り返しの回数 (整数)
        const FOV = '1.0';      // 見える範囲の半分の幅 ÷ 高さ
        const STEP = 15;        // 描く間隔の下限 (ミリ秒)。【変更 0.272】20 → 15 (60Hz の画面で毎コマ描く)

        // 巡る名所 (元のまま)。x・y は中心、z は高さ (小さいほど寄る)、duration はそこまでの時間、wait は着いてから待つ時間
        const POI = [
          { x: -0.5, y: 0, z: 5, duration: 4000, wait: 2000 },
          { x: -0.08281250000000001, y: -0.65625, z: 1, duration: 2000, wait: 500 },
          { x: 0.23212580240193906, y: -0.5949556709546434, z: 0.56, duration: 2000 },
          { x: 0.4131094930683646, y: -0.27767836557259273, z: 0.29, duration: 2000 },
          { x: 0.3651805323359944, y: 0, z: 0.29, duration: 4000 },
          { x: 0.2609, y: 0, z: 0.01, duration: 4000 },
          { x: 0.260910844255071, y: 0.0018815379395498522, z: 0.0013, duration: 2000, wait: 2000 },
          { x: 0.3919887414197095, y: 0, z: 0.78, duration: 2000, wait: 500 },
          { x: 0.47, y: 0.29, z: 1.5, duration: 1000 },
          { x: 0.38, y: 0.50, z: 0.5, duration: 1000 },
          { x: 0.359887443993058, y: 0.586849692419685, z: 0.0036, duration: 3000, wait: 2000 },
          { x: 0.3591751442720101, y: 0.5880694650739761, z: 0.0036, duration: 1000 },
          { x: 0.3598244708372448, y: 0.5889377305741905, z: 0.0036, duration: 1000 },
          { x: 0.36006750102055657, y: 0.5902175182420433, z: 0.00017, duration: 2000, wait: 2000 },
          { x: 0.36006750102055657, y: 0.5902175182420433, z: 2.0, duration: 4000 },
          { x: -0.756, y: 0.12450252543226688, z: 2.0, duration: 2000 },
          { x: -0.756, y: 0.12450252543226688, z: 0.27, duration: 2000 },
          { x: -0.7479536372653206, y: 0.12450252543226688, z: 0.005019824996531184, duration: 4000, wait: 2000 },
          { x: -0.7479536372653206, y: 0.12450252543226688, z: 2, duration: 4000 },
          { x: -1.996378165001725, y: 0, z: 3, duration: 2000 },
          { x: -1.996378165001725, y: 0, z: 0.01, duration: 4000, wait: 2000 },
          { x: -1.996378165001725, y: 0, z: 0.0001, duration: 4000, wait: 2000 },
          { x: -1.6268759631564824, y: 0, z: 1.5, duration: 4000 },
          { x: -1.40223811694657, y: 0, z: 0.7809246147438568, duration: 2000 },
          { x: -1.3953509537990478, y: 0, z: 0.075, duration: 2000 },
          { x: -1.4153762519736488, y: -0.04345155845238676, z: 0.01, duration: 4000 },
          { x: -1.4191580626304106, y: -0.04617646064308192, z: 0.0026, duration: 4000 },
          { x: -1.419258106974251, y: -0.04738699720354962, z: 0.00094, duration: 4000, wait: 2000 },
          { x: -1.419258106974251, y: -0.04738699720354962, z: 0.027, duration: 4000, wait: 2000 },
          // 【追加 0.281】ここから先は マンデルブロ集合_名所.txt の名所。名所ごとに、寄って待ち、全体へ引く。
          // teoria.com「Benoit」の places (rMin〜rMax・iMin〜iMax は 1e-14 単位の整数) を中心と幅 (= z) に換算したもの。
          // 繰り返し 60 回のこのシェーダーでは一色にしか見えない深いもの・float で描けない深さのものは入れていない
          { x: -0.5, y: 0, z: 3, duration: 3000 },
          { x: 0.36739930760177, y: 0.13874497229521, z: 0.00453, duration: 10000, wait: 2000 },   // Colliding galaxies
          { x: -0.5, y: 0, z: 3, duration: 3000 },
          { x: 0.35570398193595, y: 0.34483826982583, z: 0.00192, duration: 10000, wait: 2000 },   // Eastern spiral
          { x: -0.5, y: 0, z: 3, duration: 3000 },
          { x: 0.30681327858069, y: 0.03049182071978, z: 0.000329, duration: 10000, wait: 2000 },   // Elephant
          { x: -0.5, y: 0, z: 3, duration: 3000 },
          { x: -1.7859839712748, y: -0.00001045676339, z: 0.000725, duration: 10000, wait: 2000 },   // Far away
          { x: -0.5, y: 0, z: 3, duration: 3000 },
          { x: 0.36672058798946, y: 0.13372274179531, z: 0.00192, duration: 10000, wait: 2000 },   // Feux d'artifice
          { x: -0.5, y: 0, z: 3, duration: 3000 },
          { x: -1.74437785262005, y: 0.02202301619154, z: 0.00192, duration: 10000, wait: 2000 },   // Fractal patterns
          { x: -0.5, y: 0, z: 3, duration: 3000 },
          { x: -0.74740138435313, y: -0.0808838087032, z: 0.00526, duration: 10000, wait: 2000 },   // Heads
          { x: -0.5, y: 0, z: 3, duration: 3000 },
          { x: -1.53644366919397, y: 0.0036219260464, z: 0.526, duration: 10000, wait: 2000 },   // Laser beam
          { x: -0.5, y: 0, z: 3, duration: 3000 },
          { x: 0.04068619514488, y: -0.62862746434101, z: 0.00192, duration: 10000, wait: 2000 },   // Southern spirals
          { x: -0.5, y: 0, z: 3, duration: 3000 },
          { x: -1.74828135986113, y: -0.000004444651, z: 0.00346, duration: 10000, wait: 2000 },   // Time travel
          { x: -0.5, y: 0, z: 3, duration: 3000 },
          { x: -1.74801775771134, y: 0.00167190964709, z: 0.00062, duration: 10000, wait: 2000 },   // Wave
          { x: -0.5, y: 0, z: 3, duration: 3000 },
          // paulbourke.net のズーム列 (ズーム4 は一色になるので除く)。中心はそのまま、z は 5 倍ずつ寄る 5 段目 (3125 倍) を全体幅 3 から割り出したもの
          { x: -0.170337, y: -1.06506, z: 0.00096, duration: 10000, wait: 2000 },   // Paul Bourke ズーム1 (触手・稲妻)
          { x: -0.5, y: 0, z: 3, duration: 3000 },
          { x: 0.42884, y: -0.231345, z: 0.00096, duration: 10000, wait: 2000 },   // Paul Bourke ズーム2
          { x: -0.5, y: 0, z: 3, duration: 3000 },
          { x: -1.62917, y: -0.0203968, z: 0.00096, duration: 10000, wait: 2000 },   // Paul Bourke ズーム3
          { x: -0.5, y: 0, z: 3, duration: 3000 }
        ];

        const VS = 'attribute vec2 position;\nvoid main() { gl_Position = vec4(position, 0.0, 1.0); }\n';
        const FS = [
          '#ifdef GL_FRAGMENT_PRECISION_HIGH',
          'precision highp float;',
          '#else',
          'precision mediump float;',
          '#endif',
          '#define NB_ITER ' + NB_ITER,
          '#define FOV ' + FOV,
          'uniform float width;',
          'uniform float height;',
          'uniform float xc;',
          'uniform float yc;',
          'uniform float z;      // 高さ',
          'uniform float time;',
          'vec3 fn(vec2 z0) {',
          '  vec2 w = vec2(0.0, 0.0);',
          '  for (int k = 0; k < NB_ITER; ++k) {',
          '    w = vec2(w.x * w.x - w.y * w.y, 2.0 * w.x * w.y) + z0;',
          '    if (length(w) > 2.0) break;   // 集合の外',
          '  }',
          '  w.x = cos(w.x + 10.0 * sin(time / 5500.0));',
          '  w.y = sin(w.y + 10.0 * sin(time / 6123.0));',
          '  return vec3((w + 1.0) / 2.0, abs(w.x * w.y));',
          '}',
          'void main() {',
          '  vec2 center = vec2(width, height) / 2.0;',
          '  vec2 uv = (gl_FragCoord.xy - center) / width * z * FOV;',
          '  gl_FragColor = vec4(fn(uv + vec2(xc, yc)), 1.0);',
          '}'
        ].join('\n');

        const canvas = document.createElement('canvas');
        let gl = null;
        try {
          const opt = { alpha: false, antialias: false, depth: false, stencil: false, failIfMajorPerformanceCaveat: true };   // 【変更 0.272】CPU で描く環境では使わない
          gl = canvas.getContext('webgl', opt) || canvas.getContext('experimental-webgl', opt);
        } catch (e) { gl = null; }
        if (!gl) return;

        function compile(src, type) {
          const sh = gl.createShader(type);
          gl.shaderSource(sh, src);
          gl.compileShader(sh);
          if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh) || 'shader');
          return sh;
        }
        let uW, uH, uX, uY, uZ, uT;
        try {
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
        } catch (e) {
          console.warn('[Qolédé] 起動画面の背景を描けませんでした:', e && e.message);
          return;
        }
        sky.appendChild(canvas);

        let running = true, still = false, mo = null, raf = 0;   // 【変更 0.285】クリックで止める paused を外した
        let tourT = 0;       // 巡った時間
        let colorT = 0;      // 色の移ろいの時間
        let last = 0, lastDraw = -Infinity;

        function resize() {
          const box = sky.getBoundingClientRect();
          const w = Math.max(1, Math.round(box.width || window.innerWidth));
          const h = Math.max(1, Math.round(box.height || window.innerHeight));
          if (canvas.width !== w || canvas.height !== h) {
            canvas.width = w;
            canvas.height = h;
          }
          gl.viewport(0, 0, w, h);
          gl.uniform1f(uW, w);
          gl.uniform1f(uH, h);
          if (reduce || still) draw();
        }

        // 巡った時間 t (ミリ秒) のときの中心と高さ。区間 i は POI[i] から POI[i + 1] へ (最後は先頭へ戻る)。
        let TOTAL = 0;
        for (let i = 0; i < POI.length; i++) {
          const d = POI[(i + 1) % POI.length];
          TOTAL += d.duration + (d.wait || 0);
        }
        function at(t) {
          t %= TOTAL;
          for (let i = 0; i < POI.length; i++) {
            const a = POI[i], b = POI[(i + 1) % POI.length];
            if (t < b.duration) {
              // 寄り引きは指数で補う (高さが 1 区間で大きく変わらないときは、まっすぐ動く)。元の MandelMove のまま。
              const kt = Math.log(b.z / a.z);
              const k = Math.abs(kt) > 0.1 ? (a.z / (a.z - b.z)) * (1 - Math.exp(kt * t / b.duration)) : t / b.duration;
              return { x: b.x * k + a.x * (1 - k), y: b.y * k + a.y * (1 - k), z: b.z * k + a.z * (1 - k) };
            }
            t -= b.duration;
            if (t < (b.wait || 0)) return b;
            t -= (b.wait || 0);
          }
          return POI[0];
        }

        function draw() {
          if (!running || gl.isContextLost()) return;
          const p = reduce ? POI[0] : at(tourT);
          gl.uniform1f(uX, p.x);
          gl.uniform1f(uY, p.y);
          gl.uniform1f(uZ, p.z);
          gl.uniform1f(uT, colorT);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }

        function frame(now) {
          raf = 0;
          if (!running || still) return;
          // 隠れていたタブから戻ったときなどに、一気に先へ飛ばない
          const dt = last ? Math.min(now - last, 100) : 0;
          last = now;
          colorT += dt;
          tourT += dt;
          if (now - lastDraw >= STEP) {
            lastDraw = now;
            draw();
          }
          raf = requestAnimationFrame(frame);
        }
        function start() {
          if (reduce || raf || !running || still) return;
          last = 0;
          raf = requestAnimationFrame(frame);
        }

        function stop() {
          running = false;
          if (raf) cancelAnimationFrame(raf);
          raf = 0;
          if (mo) mo.disconnect();
          mo = null;
          window.removeEventListener('resize', resize);
          canvas.remove();
          try { const ext = gl.getExtension('WEBGL_lose_context'); if (ext) ext.loseContext(); } catch (e) {}
        }

        canvas.addEventListener('webglcontextlost', function (e) {
          e.preventDefault();
          stop();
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
      })();
    