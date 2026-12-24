import { Bounds2D, CadSpline, CadViewport, Point2D } from './model';
import { FlatBuf, withFlat } from './cad-flat';   // 【追加 0.11944】
import { kernelsF64, openKernels, takeF64 } from '../common/kernels';
import type { KernelsExports } from '../common/kernels';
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
  // 【変更 0.11944】計算 (De Boor の方法・有理の重み・標本の数) は rust/kernels の cad_flat.rs (cad_spline_eval)。制御点・ノット・重みを渡し、点を受け取る。
  //   次数が 1〜10 の整数でない・ノットが足りないときは制御点を、数でない値があれば数の制御点だけを結ぶ。0.11943 までの式は tests/unit/ref/cad-11944/transform.ts
  static _evaluateUncached(spline: CadSpline): Point2D[] {
    const cp = spline.controlPoints();
    if (cp.length === 0) return spline.fitPoints().length === 0 ? [] : spline.fitPoints();
    const knots = spline.knots() || [], w = spline.weights && spline.weights.length === cp.length ? spline.weights : [];
    const b = new FlatBuf();
    b.room(4 + knots.length + cp.length * 3);
    b.push(spline.degree(), cp.length, knots.length, w.length);
    for (const v of knots) b.d[b.n++] = v;
    b.points(cp);
    for (const v of w) b.d[b.n++] = v;
    const o = withFlat(b, (k, p, n) => { const r = k.cad_spline_eval(p, n); return r === 2 ? takeF64(k) : r; });
    if (o === 0) return cp;
    if (o === 1) return cp.filter(p => Number.isFinite(p.x) && Number.isFinite(p.y));
    const F = o as Float64Array, out: Point2D[] = [];
    for (let i = 0; i < F.length; i += 2) out.push(new Point2D(F[i], F[i + 1]));
    return out;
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
    const num = (v: unknown) => typeof v === 'number' ? v : NaN;   // 数でなければ NaN にする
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
}
// =================================================================================================
