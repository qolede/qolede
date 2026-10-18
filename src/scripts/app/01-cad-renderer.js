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
