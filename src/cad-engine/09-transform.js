      // =================================================================================================
      /**
       * Evaluates B-spline curves using De Boor's algorithm.
       */
      class CoordinateTransform { // mathacad/transform/CoordinateTransform.java
        // 引数の形からJavaの3つのコンストラクタ((bounds,margin,scale) / (bounds,margin) / (offsetX,offsetY,maxY,scale))
        // を判別する。(offsetX,offsetY,maxY,scale)はJavaではprivateでforModelInPaper()/forViewport()専用。
        constructor(a, b, c, d) {
          if (a instanceof Bounds2D) {
            const bounds = a,
              margin = b,
              scale = (c === undefined ? 1.0 : c);
            this.offsetX = -bounds.minX + margin;
            this.offsetY = -bounds.minY + margin;
            this.maxY = bounds.height() + 2 * margin;
            this.scale = scale;
          } else {
            this.offsetX = a;
            this.offsetY = b;
            this.maxY = c;
            this.scale = d;
          }
        }
        // -------------------------------------------------------------------------------------------------
        // mathacad/transform/CoordinateTransform.java: forModelInPaper()
        // モデル空間をdrawingArea(用紙座標系)へアスペクト比を保って中央寄せで収める変換を作る。
        static forModelInPaper(modelBounds, drawingArea, paperBounds, margin, outputScale = 1.0) {
          const fitScaleX = drawingArea.width() / modelBounds.width();
          const fitScaleY = drawingArea.height() / modelBounds.height();
          const fitScale = Math.min(fitScaleX, fitScaleY);
          const usedW = modelBounds.width() * fitScale;
          const usedH = modelBounds.height() * fitScale;
          const padX = (drawingArea.width() - usedW) / 2;
          const padY = (drawingArea.height() - usedH) / 2;
          const oX = -modelBounds.minX + (drawingArea.minX + padX - paperBounds.minX + margin) / fitScale;
          const oY = -modelBounds.minY + (drawingArea.minY + padY - paperBounds.minY + margin) / fitScale;
          const mY = (paperBounds.height() + 2 * margin) / fitScale;
          return new CoordinateTransform(oX, oY, mY, fitScale * outputScale);
        }
        // -------------------------------------------------------------------------------------------------
        // mathacad/transform/CoordinateTransform.java: forViewport()
        static forViewport(viewport, paperBounds, margin, outputScale = 1.0) {
          const modelH = viewport.modelHeight();
          const vpScale = modelH > 0 ? viewport.paperHeight() / modelH : 1.0;
          const mc = viewport.modelCenter(),
            pc = viewport.paperCenter();
          const oX = -mc.x + (pc.x - paperBounds.minX + margin) / vpScale;
          const oY = -mc.y + (pc.y - paperBounds.minY + margin) / vpScale;
          const mY = (paperBounds.height() + 2 * margin) / vpScale;
          return new CoordinateTransform(oX, oY, mY, vpScale * outputScale);
        }
        // -------------------------------------------------------------------------------------------------
        x(worldX) {
          return (worldX + this.offsetX) * this.scale;
        }
        // -------------------------------------------------------------------------------------------------
        // mathacad同様、SVG/PDF出力用にY軸を反転する(上原点)。キャンバスのtoScreen()は
        // 別途独自にY反転を行うため、キャンバス合成用途ではこのy()ではなくoffsetY/scale
        // フィールドを直接使い、反転なしの用紙Y座標を計算する。
        y(worldY) {
          return (this.maxY - (worldY + this.offsetY)) * this.scale;
        }
        // -------------------------------------------------------------------------------------------------
        length(worldLength) {
          return Math.abs(worldLength) * this.scale;
        }
        // -------------------------------------------------------------------------------------------------
        transform(world) {
          return new Point2D(this.x(world.x), this.y(world.y));
        }
        // -------------------------------------------------------------------------------------------------
        // キャンバス合成専用: Y反転を行わない「用紙座標系」へのオフセット+スケール変換。
        // toScreen()が別途Y反転込みで画面へ写像するため、ここでは反転させない。
        toPaperPoint(world) {
          return new Point2D((world.x + this.offsetX) * this.scale, (world.y + this.offsetY) * this.scale);
        }
      }
      // =================================================================================================
      class SplineEvaluator { // mathacad/transform/SplineEvaluator.java
        // -------------------------------------------------------------------------------------------------
        /**
         * Evaluates a B-spline at sample points, returning an approximation as a polyline.
         */
        // 【性能改善 0.120】制御点・ノット・次数はエンティティごとに不変なので、
        // De Boor 法によるサンプリング結果は毎フレーム(パン・ズームのたび)
        // 再計算する必要が無い。ent.__bb (バウンディングボックス) と同じ要領で
        // エンティティ自身にキャッシュする。
        static evaluate(spline) {
          if (spline.__splineEvalCache !== undefined) return spline.__splineEvalCache;
          const result = SplineEvaluator._evaluateUncached(spline);
          spline.__splineEvalCache = result;
          return result;
        }
        // -------------------------------------------------------------------------------------------------
        static _evaluateUncached(spline) {
          const controlPoints = spline.controlPoints();
          if (controlPoints.length === 0) {
            return spline.fitPoints().length === 0 ? [] : spline.fitPoints();
          }
          const knots = spline.knots();
          const degree = spline.degree();
          const n = controlPoints.length;
          // 【修正 0.185】次数が 1〜10 の整数でなければ制御点を結ぶだけにする (負の次数で例外になっていた)
          if (!Number.isInteger(degree) || degree < 1 || degree > 10) return controlPoints;
          if (!knots || knots.length < n + degree + 1) {
            // ノットベクトルが不足している場合は制御点を直接結ぶ
            return controlPoints;
          }
          const tMin = knots[degree];
          const tMax = knots[n];
          const samples = Math.min(Math.max(n * 8, 64), 20000);   // 【修正 0.185】上限 (制御点がとても多いと固まった)
          const result = [];
          for (let i = 0; i <= samples; i++) {
            let t = tMin + (tMax - tMin) * i / samples;
            t = Math.max(tMin, Math.min(tMax - 1e-10, t));
            result.push(this.deBoor(degree, knots, controlPoints, t));
          }
          return result;
        }
        // -------------------------------------------------------------------------------------------------
        // De Boor's Algorithm
        static deBoor(degree, knots, controlPoints, t) {
          const n = controlPoints.length;
          let k = degree;
          // 【性能改善 0.185】区間は二分探索で探す (0.184 は先頭から順に見ていた)。
          // knots[i] <= t となる最大の i を探し、t < knots[i + 1] なら採る。ノットは昇順なので結果は同じ。
          {
            let lo = degree, hi = n - 1;
            if (lo <= hi && t >= knots[lo]) {
              while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (knots[mid] <= t) lo = mid; else hi = mid - 1; }
              if (t < knots[lo + 1]) k = lo;
            }
          }
          const d = Array.from({
            length: degree + 1
          }, () => [0, 0]);
          for (let j = 0; j <= degree; j++) {
            const idx = Math.max(0, Math.min(n - 1, k - degree + j));
            d[j][0] = controlPoints[idx].x;
            d[j][1] = controlPoints[idx].y;
          }
          for (let r = 1; r <= degree; r++) {
            for (let j = degree; j >= r; j--) {
              const idx = k - degree + j;
              const denom = knots[idx + degree - r + 1] - knots[idx];
              if (Math.abs(denom) < 1e-12) continue;
              const alpha = (t - knots[idx]) / denom;
              d[j][0] = (1 - alpha) * d[j - 1][0] + alpha * d[j][0];
              d[j][1] = (1 - alpha) * d[j - 1][1] + alpha * d[j][1];
            }
          }
          return new Point2D(d[degree][0], d[degree][1]);
        }
      }
      // =================================================================================================
    