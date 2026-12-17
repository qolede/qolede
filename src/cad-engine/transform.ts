import { Bounds2D, CadSpline, CadViewport, Point2D } from './model';
// =================================================================================================
// 図形の座標から出力 (SVG・PDF・用紙) の座標への変換。範囲と余白から作るか、ずらしの値と倍率から作る。y() は上下を返す (上が原点)
export class CoordinateTransform { // mathacad/transform/CoordinateTransform.java
  // 【変更 0.309】型を書いた (0.294 では any)
  declare offsetX: number;
  declare offsetY: number;
  declare maxY: number;
  declare scale: number;
  // 引数の形からJavaの3つのコンストラクタ((bounds,margin,scale) / (bounds,margin) / (offsetX,offsetY,maxY,scale))
  // を判別する。(offsetX,offsetY,maxY,scale)はJavaではprivateでforModelInPaper()/forViewport()専用。
  constructor(bounds: Bounds2D, margin: number, scale?: number);
  constructor(offsetX: number, offsetY: number, maxY: number, scale: number);
  constructor(a: Bounds2D | number, b: number, c?: number, d?: number) {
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
      this.maxY = c ?? 0;
      this.scale = d ?? 1.0;
    }
  }
  // -------------------------------------------------------------------------------------------------
  // mathacad/transform/CoordinateTransform.java: forModelInPaper()
  // モデル空間をdrawingArea(用紙座標系)へアスペクト比を保って中央寄せで収める変換を作る。
  static forModelInPaper(modelBounds: Bounds2D, drawingArea: Bounds2D, paperBounds: Bounds2D, margin: number, outputScale = 1.0) {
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
  static forViewport(viewport: CadViewport, paperBounds: Bounds2D, margin: number, outputScale = 1.0) {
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
  x(worldX: number) {
    return (worldX + this.offsetX) * this.scale;
  }
  // -------------------------------------------------------------------------------------------------
  // mathacad同様、SVG/PDF出力用にY軸を反転する(上原点)。キャンバスのtoScreen()は
  // 別途独自にY反転を行うため、キャンバス合成用途ではこのy()ではなくoffsetY/scale
  // フィールドを直接使い、反転なしの用紙Y座標を計算する。
  y(worldY: number) {
    return (this.maxY - (worldY + this.offsetY)) * this.scale;
  }
  // -------------------------------------------------------------------------------------------------
  length(worldLength: number) {
    return Math.abs(worldLength) * this.scale;
  }
  // -------------------------------------------------------------------------------------------------
  transform(world: Point2D) {
    return new Point2D(this.x(world.x), this.y(world.y));
  }
  // -------------------------------------------------------------------------------------------------
  // キャンバス合成専用: Y反転を行わない「用紙座標系」へのオフセット+スケール変換。
  // toScreen()が別途Y反転込みで画面へ写像するため、ここでは反転させない。
  toPaperPoint(world: Point2D) {
    return new Point2D((world.x + this.offsetX) * this.scale, (world.y + this.offsetY) * this.scale);
  }
}
// =================================================================================================
/**
 * B スプラインの曲線を De Boor の方法で求める。
 */
export class SplineEvaluator { // mathacad/transform/SplineEvaluator.java
  // -------------------------------------------------------------------------------------------------
  /**
   * B スプラインを決めた点で求め、近似の折れ線として返す。
   */
  // 【性能改善 0.120】制御点・ノット・次数はエンティティごとに不変なので、
  // De Boor 法によるサンプリング結果は毎フレーム(パン・ズームのたび)
  // 再計算する必要が無い。ent.__bb (バウンディングボックス) と同じ要領で
  // エンティティ自身にキャッシュする。
  static evaluate(spline: CadSpline & { __splineEvalCache?: Point2D[] }): Point2D[] {
    if (spline.__splineEvalCache !== undefined) return spline.__splineEvalCache;
    const result = SplineEvaluator._evaluateUncached(spline);
    spline.__splineEvalCache = result;
    return result;
  }
  // -------------------------------------------------------------------------------------------------
  static _evaluateUncached(spline: CadSpline): Point2D[] {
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
    // 【追加 0.5651】ノット・制御点に数でない値 (NaN・無限大) があれば、ノットが足りないときと同じく制御点を結ぶ (数の制御点だけ)。
    //   0.5641 までは de Boor の計算がすべて NaN になり、曲線が丸ごと描かれなかった (壊した DXF の SPLINE・HELIX で見つけた。
    //   ノット 1 つ・制御点 1 つが読めないだけで消えた。誤り・安定のレビュー 14 巡目 1 回目)
    let finite = true;
    for (let i = 0; i < n + degree + 1 && finite; i++) finite = Number.isFinite(knots[i]);
    for (let i = 0; i < n && finite; i++) finite = Number.isFinite(controlPoints[i].x) && Number.isFinite(controlPoints[i].y);
    if (!finite) return controlPoints.filter(p => Number.isFinite(p.x) && Number.isFinite(p.y));
    const tMin = knots[degree];
    const tMax = knots[n];
    const samples = Math.min(Math.max(n * 8, 64), 20000);
    // 【追加 0.706】有理スプラインは重みで同次座標にして評価する (重みが無ければ今までどおり)
    const w = spline.weights && spline.weights.length === n ? spline.weights : null;   // 【修正 0.185】上限 (制御点がとても多いと固まった)
    // 【変更 0.857】同次座標の配列は曲線 1 本につき 1 回だけ作る。0.802 までは標本 1 点ごとに全制御点ぶんを作り直したので、
    // 制御点 2 万個の有理スプライン 1 本 (540 KB の DXF) で 21 秒、画面が固まった (描くたびに。0.802 のレビューの C6)
    const hp = w ? controlPoints.map((p, i) => new Point2D(p.x * w[i], p.y * w[i])) : null;
    const wp = w ? w.map(v => new Point2D(v, 0)) : null;
    const result: Point2D[] = [];
    for (let i = 0; i <= samples; i++) {
      let t = tMin + (tMax - tMin) * i / samples;
      t = Math.max(tMin, Math.min(tMax - 1e-10, t));
      if (hp && wp) {
        const a = this.deBoor(degree, knots, hp, t), b = this.deBoor(degree, knots, wp, t);
        result.push(b.x !== 0 ? new Point2D(a.x / b.x, a.y / b.x) : a);
      } else result.push(this.deBoor(degree, knots, controlPoints, t));
    }
    return result;
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.968】通過点 (フィットポイント) だけで書かれたスプラインを、その点を通る 3 次の B スプライン (制御点とノット) にする。
  // AutoCAD で「通過点」の方法で描いたスプラインは、DWG では通過点と両端の接線だけを持ち (制御点が無い)、DXF でも制御点の無い
  // ものを書く道具がある。0.967 までは通過点を直線でつないで描いたので、なめらかな曲線が折れ線になった (0.967 のレビューの C-1)。
  // CAD の作り方 (Piegl・Tiller『The NURBS Book』9.2 の 3 次の全体の補間): 媒介変数は弦の長さの割合、ノットは両端 4 重で中は
  // 媒介変数そのもの。両端は、接線が書かれていれば その向き × 弦の長さの合計 を微分とし、無ければ 2 階微分を 0 とする (自然な端)。
  // 中の制御点は三重対角の連立一次方程式で解く。閉じた (closed) ものは頭の点を尻にも置き、両端の接線を頭の前後の点から同じに
  // 決める。点が 2 つ未満・同じ点ばかりのときは null (今までどおり点をつなぐ)。
  // 【変更 0.8206】opt.z は通過点の高さ (弦の長さを 3D で測る。AutoCAD は 3D の点で曲線を作り、平面図はその影)、opt.t0z・t1z は接線の Z、
  // opt.param は媒介変数の取り方 (DWG R2013 からの knot parameterization: 0 弦の長さ・1 弦の長さの平方根・2 等間隔)。
  // 0.8205 までは XY の弦の長さだけで作り、高さのある 3D のスプラインと「平方根」「等間隔」で描いたものの形が AutoCAD と少し違った
  static fromFitPoints(fit: Point2D[], t0: Point2D | null, t1: Point2D | null, closed: boolean, opt?: { z?: number[]; t0z?: number; t1z?: number; param?: number }): { knots: number[]; ctrl: Point2D[] } | null {
    const Q: Point2D[] = [], Z: number[] = [];
    const zin = opt?.z && opt.z.length === fit.length ? opt.z : null;
    fit.forEach((p, i) => {
      if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return;
      const z = zin && Number.isFinite(zin[i]) ? zin[i] : 0;
      const l = Q[Q.length - 1];
      if (!l || l.x !== p.x || l.y !== p.y || Z[Z.length - 1] !== z) { Q.push(p); Z.push(z); }   // 続けて同じ点は 1 つにする (弦の長さ 0 で割らない)
    });
    if (closed && Q.length >= 3 && (Q[0].x !== Q[Q.length - 1].x || Q[0].y !== Q[Q.length - 1].y || Z[0] !== Z[Z.length - 1])) { Q.push(Q[0]); Z.push(Z[0]); }
    const n = Q.length - 1;
    if (n < 1) return null;
    let total = 0, chord = 0;
    const u: number[] = [0], param = opt?.param || 0;
    for (let k = 1; k <= n; k++) {
      const d = Math.hypot(Q[k].x - Q[k - 1].x, Q[k].y - Q[k - 1].y, Z[k] - Z[k - 1]);
      chord += d;
      total += param === 1 ? Math.sqrt(d) : param === 2 ? 1 : d;
      u.push(total);
    }
    if (!(total > 0) || !Number.isFinite(total) || !(chord > 0)) return null;
    for (let k = 1; k < n; k++) u[k] /= total;
    u[n] = 1;
    const unit = (v: Point2D | null, vz = 0) => { if (!v) return null; const l = Math.hypot(v.x, v.y, Number.isFinite(vz) ? vz : 0); return l > 1e-12 && Number.isFinite(l) ? new Point2D(v.x / l, v.y / l) : null; };
    let s = unit(t0, opt?.t0z), e = unit(t1, opt?.t1z);
    if (closed && n >= 3 && !s && !e) { s = e = unit(new Point2D(Q[1].x - Q[n - 1].x, Q[1].y - Q[n - 1].y), Z[1] - Z[n - 1]); }   // 閉じたもの: 頭の前後の点を通る向き
    total = chord;   // 端の接線の大きさは弦の長さの合計 (ezdxf の estimate_end_tangent_magnitude の chord と同じ)
    // ノット: 0 0 0 0 u1 … u(n-1) 1 1 1 1。制御点 P_0 … P_(n+2)
    const knots = [0, 0, 0, 0, ...u.slice(1, n), 1, 1, 1, 1];
    const P: Point2D[] = new Array(n + 3);
    P[0] = Q[0];
    P[n + 2] = Q[n];
    // 端の決まり: 接線があれば P_1 (P_(n+1)) が決まる。無ければ 2 階微分 0 で P_1 = α·P_0 + β·P_2 (P_(n+1) = α·P_(n+2) + β·P_n)
    const k4 = knots[4], k5 = knots[5], kA = 1 - knots[n + 2], kB = 1 - knots[n + 1];
    if (s) P[1] = new Point2D(Q[0].x + s.x * total * k4 / 3, Q[0].y + s.y * total * k4 / 3);
    if (e) P[n + 1] = new Point2D(Q[n].x - e.x * total * kA / 3, Q[n].y - e.y * total * kA / 3);
    const sA = k5 / (k4 + k5), sB = k4 / (k4 + k5);   // 自然な頭: P_1 = sA·P_0 + sB·P_2
    const eA = kB / (kA + kB), eB = kA / (kA + kB);   // 自然な尻: P_(n+1) = eA·P_(n+2) + eB·P_n
    if (n === 1) {
      // 2 点: 中の未知は無い。自然な端は直線の 1/3・2/3
      if (!P[1]) P[1] = new Point2D(Q[0].x + (Q[1].x - Q[0].x) / 3, Q[0].y + (Q[1].y - Q[0].y) / 3);
      if (!P[2]) P[2] = new Point2D(Q[0].x + 2 * (Q[1].x - Q[0].x) / 3, Q[0].y + 2 * (Q[1].y - Q[0].y) / 3);
      return { knots, ctrl: P };
    }
    // Q_k (k = 1 … n-1) = N0·P_k + N1·P_(k+1) + N2·P_(k+2)。未知は P_2 … P_n (n - 1 個)
    const basis = (span: number, t: number) => {   // 3 次の基底関数 (Piegl・Tiller A2.2。knots[span] <= t < knots[span+1])
      const N = [1, 0, 0, 0], left = [0, 0, 0, 0], right = [0, 0, 0, 0];
      for (let j = 1; j <= 3; j++) {
        left[j] = t - knots[span + 1 - j]; right[j] = knots[span + j] - t;
        let saved = 0;
        for (let r = 0; r < j; r++) { const den = right[r + 1] + left[j - r]; const tmp = den !== 0 ? N[r] / den : 0; N[r] = saved + right[r + 1] * tmp; saved = left[j - r] * tmp; }
        N[j] = saved;
      }
      return N;
    };
    const m = n - 1;
    const a = new Float64Array(m), b = new Float64Array(m), c = new Float64Array(m), rx = new Float64Array(m), ry = new Float64Array(m);
    for (let k = 1; k <= n - 1; k++) {
      const N = basis(k + 3, u[k]);   // knots[k+3] = u_k。0 でない基底は P_k・P_(k+1)・P_(k+2)
      const i = k - 1;
      a[i] = N[0]; b[i] = N[1]; c[i] = N[2];
      let x = Q[k].x, y = Q[k].y;
      if (k === 1) {   // P_1 は既知か、P_0 と P_2 で書ける
        if (P[1]) { x -= N[0] * P[1].x; y -= N[0] * P[1].y; }
        else { x -= N[0] * sA * Q[0].x; y -= N[0] * sA * Q[0].y; b[i] += N[0] * sB; }
        a[i] = 0;
      }
      if (k === n - 1) {   // P_(n+1) は既知か、P_(n+2) と P_n で書ける
        if (P[n + 1]) { x -= N[2] * P[n + 1].x; y -= N[2] * P[n + 1].y; }
        else { x -= N[2] * eA * Q[n].x; y -= N[2] * eA * Q[n].y; b[i] += N[2] * eB; }
        c[i] = 0;
      }
      rx[i] = x; ry[i] = y;
    }
    // 三重対角 (Thomas 法。補間の行列は対角が優位で、軸の入れ替えは要らない)
    for (let i = 1; i < m; i++) {
      if (b[i - 1] === 0) return null;
      const w = a[i] / b[i - 1];
      b[i] -= w * c[i - 1]; rx[i] -= w * rx[i - 1]; ry[i] -= w * ry[i - 1];
    }
    if (b[m - 1] === 0) return null;
    const xs = new Float64Array(m), ys = new Float64Array(m);
    xs[m - 1] = rx[m - 1] / b[m - 1]; ys[m - 1] = ry[m - 1] / b[m - 1];
    for (let i = m - 2; i >= 0; i--) { xs[i] = (rx[i] - c[i] * xs[i + 1]) / b[i]; ys[i] = (ry[i] - c[i] * ys[i + 1]) / b[i]; }
    for (let i = 0; i < m; i++) {
      if (!Number.isFinite(xs[i]) || !Number.isFinite(ys[i])) return null;
      P[i + 2] = new Point2D(xs[i], ys[i]);
    }
    if (!P[1]) P[1] = new Point2D(sA * Q[0].x + sB * P[2].x, sA * Q[0].y + sB * P[2].y);
    if (!P[n + 1]) P[n + 1] = new Point2D(eA * Q[n].x + eB * P[n].x, eA * Q[n].y + eB * P[n].y);
    return { knots, ctrl: P };
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.706】有理の De Boor: (x·w, y·w, w) を同じ漸化式で混ぜ、最後に w で割る (DXF の SPLINE の 41。0.680 のレビューの DXF の有理スプライン)
  static deBoorRational(degree: number, knots: number[], cp: Point2D[], wts: number[], t: number) {
    const hp = cp.map((p, i) => new Point2D(p.x * wts[i], p.y * wts[i]));
    const wp = wts.map(v => new Point2D(v, 0));
    const a = this.deBoor(degree, knots, hp, t), b = this.deBoor(degree, knots, wp, t);
    return b.x !== 0 ? new Point2D(a.x / b.x, a.y / b.x) : a;
  }
  // De Boor の方法
  static _dx = new Float64Array(16);
  static _dy = new Float64Array(16);
  static deBoor(degree: number, knots: number[], controlPoints: Point2D[], t: number) {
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
    // 【変更 0.8371】途中の点は使い回す 2 本の数の並び (dx・dy) に置く。0.8361 までは標本 1 点ごとに [x, y] の配列を次数 + 1 個作った
    //   (図面を開いて最初に描くときの本体の止まりの一部。計算の順は同じなので結果は同じ)
    let dx = SplineEvaluator._dx, dy = SplineEvaluator._dy;
    if (dx.length < degree + 1) { dx = SplineEvaluator._dx = new Float64Array(degree + 1); dy = SplineEvaluator._dy = new Float64Array(degree + 1); }
    for (let j = 0; j <= degree; j++) {
      const idx = Math.max(0, Math.min(n - 1, k - degree + j));
      dx[j] = controlPoints[idx].x;
      dy[j] = controlPoints[idx].y;
    }
    for (let r = 1; r <= degree; r++) {
      for (let j = degree; j >= r; j--) {
        const idx = k - degree + j;
        const denom = knots[idx + degree - r + 1] - knots[idx];
        if (Math.abs(denom) < 1e-12) continue;
        const alpha = (t - knots[idx]) / denom;
        dx[j] = (1 - alpha) * dx[j - 1] + alpha * dx[j];
        dy[j] = (1 - alpha) * dy[j - 1] + alpha * dy[j];
      }
    }
    return new Point2D(dx[degree], dy[degree]);
  }
}
// =================================================================================================
