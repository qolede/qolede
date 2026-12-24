// =================================================================================================
// 【追加 0.4441】閉じた輪をたくさん持つ 1 本の道 (68 回目のコード全体レビュー R1)
//
// Chrome (158 で確かめた) の closePath() は、それまでに足した道の長さに比例する手間がかかる。1 本の道に閉じた輪を n 個
// 足すと n² になり、三角形 7,500 個で 0.16 秒、3 万個で 2.6 秒、20 万個では数分止まる (ctx でも Path2D でも同じ。
// rect・arc・SVG の文字 'Z' で作った道は遅くならない)。
// ここでは輪ごとに小さな Path2D を作って閉じ、大きな道へ addPath で足す。できる道は同じ (塗り・線の画素も同じ。
// 0.4441 の試しで 8,000 個の三角形の画素が全部一致) で、手間は輪の数に比例する。
// Path2D の無い所 (試験の happy-dom) では、渡された ctx にそのまま書く (今までと同じ)。
// ほかの分野を import しない。
// =================================================================================================

/** moveTo・lineTo・closePath を受ける物 (CanvasRenderingContext2D・Path2D・試験の代わり) */
export interface PathSink {
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  bezierCurveTo(x1: number, y1: number, x2: number, y2: number, x: number, y: number): void;
  closePath(): void;
}

// 閉じた輪の道筋を Path2D に足していく (Path2D の無い所では描き先に直に書く)
export class LoopPath {
  /** 足し先。Path2D の無い所では null (そのときは fallback に直に書く) */
  readonly path: Path2D | null;
  private sub: Path2D | null = null;
  private sx = 0;
  private sy = 0;
  private closed = false;   // 直前が closePath (次の lineTo は閉じた輪の始点から)
  private readonly fallback: PathSink | undefined;
  constructor(fallback?: PathSink) {
    this.fallback = fallback;
    this.path = typeof Path2D === 'function' ? new Path2D() : null;
  }
  moveTo(x: number, y: number) {   // (x, y) から新しい線を始める
    if (!this.path) { this.fallback?.moveTo(x, y); return; }
    this.flush();
    this.sub = new Path2D();
    this.sub.moveTo(x, y);
    this.sx = x; this.sy = y;
    this.closed = false;
  }
  lineTo(x: number, y: number) {   // (x, y) まで直線を引く
    if (!this.path) { this.fallback?.lineTo(x, y); return; }
    this.open().lineTo(x, y);
  }
  bezierCurveTo(x1: number, y1: number, x2: number, y2: number, x: number, y: number) {   // 3 次の曲線を引く
    if (!this.path) { this.fallback?.bezierCurveTo(x1, y1, x2, y2, x, y); return; }
    this.open().bezierCurveTo(x1, y1, x2, y2, x, y);
  }
  closePath() {   // 線を閉じる
    if (!this.path) { this.fallback?.closePath(); return; }
    if (!this.sub) return;   // 何も無い所の closePath は何もしない (canvas と同じ)
    this.sub.closePath();
    this.flush();
    this.closed = true;
  }
  /** 書きかけの輪 (閉じていない線も) を足して、道を返す */
  done(): Path2D | null {
    this.flush();
    return this.path;
  }
  /** 道を塗る。Path2D の無い所では ctx の今の道を塗る */
  fill(ctx: CanvasRenderingContext2D, rule?: CanvasFillRule) {
    const p = this.done();
    if (p) ctx.fill(p, rule); else ctx.fill(rule);
  }
  /** 道の線を引く。Path2D の無い所では ctx の今の道を引く */
  stroke(ctx: CanvasRenderingContext2D) {
    const p = this.done();
    if (p) ctx.stroke(p); else ctx.stroke();
  }
  // 閉じた直後の線は、canvas と同じく閉じた輪の始点から引く
  private open(): Path2D {
    if (this.sub) return this.sub;
    const s = this.sub = new Path2D();
    if (this.closed) { s.moveTo(this.sx, this.sy); this.closed = false; }
    return s;
  }
  private flush() {   // 作りかけの線を道筋にまとめる
    if (this.sub && this.path) this.path.addPath(this.sub);
    this.sub = null;
  }
}
