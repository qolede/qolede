// 【試験のため 0.11944】0.11943 の src/cad-engine/transform.ts を凍結したもの (読み込みの道だけ直した)。計算は rust/kernels の cad_flat.rs に移した
import { Bounds2D, CadSpline, CadViewport, Point2D } from '../../../../src/cad-engine/common/model';
import { kernelsF64, openKernels } from '../../../../src/common/wasm/kernels';
import type { KernelsExports } from '../../../../src/common/wasm/kernels';
let fitK: KernelsExports | null = null;   // 【追加 0.11111】通過点のスプラインの部品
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
  // 【変更 0.11111】計算は rust/kernels の cad_spline.rs (cad_fit_spline)。ここは並びを渡し、答えから制御点を作るだけ
  //   (0.11056 までの式は凍結した tests/unit/ref/spline-fit-ts.ts)。頭と尻の制御点は通過点の物そのもの (番号で返る)
  static fromFitPoints(fit: Point2D[], t0: Point2D | null, t1: Point2D | null, closed: boolean, opt?: { z?: number[]; t0z?: number; t1z?: number; param?: number }): { knots: number[]; ctrl: Point2D[] } | null {
    const n = fit.length, z = opt?.z ?? [], nz = z.length, len = 12 + 2 * n + nz;
    const num = (v: unknown) => typeof v === 'number' ? v : NaN;
    const kk = (fitK ??= openKernels()), nb = Math.max(8, len * 8), dp = kk.alloc8(nb) >>> 0;
    let F: Float64Array;
    try {
      const D = new Float64Array(kk.memory.buffer, dp, len);
      D[0] = n; D[1] = closed ? 1 : 0;
      D[2] = t0 ? 1 : 0; D[3] = t0 ? num(t0.x) : 0; D[4] = t0 ? num(t0.y) : 0;
      D[5] = t1 ? 1 : 0; D[6] = t1 ? num(t1.x) : 0; D[7] = t1 ? num(t1.y) : 0;
      D[8] = num(opt?.t0z); D[9] = num(opt?.t1z); D[10] = num(opt?.param); D[11] = nz;
      for (let i = 0; i < n; i++) { const p = fit[i]; D[12 + 2 * i] = p ? num(p.x) : NaN; D[13 + 2 * i] = p ? num(p.y) : NaN; }
      for (let i = 0; i < nz; i++) D[12 + 2 * n + i] = num(z[i]);
      kk.cad_fit_spline(dp, len);
      F = kernelsF64(kk).slice();
      kk.f64_free();
    } finally { kk.free8(dp, nb); }
    if (kk.memory.buffer.byteLength > 32 << 20) fitK = null;
    if (!F[0]) return null;
    const nk = F[1], knots = Array.from(F.subarray(2, 2 + nk)), nc = F[2 + nk], ctrl: Point2D[] = new Array(nc);
    for (let i = 0, j = 3 + nk; i < nc; i++, j += 3) ctrl[i] = F[j] ? fit[F[j] - 1] : new Point2D(F[j + 1], F[j + 2]);
    return { knots, ctrl };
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
