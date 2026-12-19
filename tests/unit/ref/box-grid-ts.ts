// 【追加 0.10712】0.10711 までの src/cad-engine/box-grid.ts を凍結した (rust/kernels/src/box_grid.rs に移した前の版)。import の位置だけ直した。直さない。
// 【追加 0.1351】外接矩形の列の格子の索引 (BoxGrid)。図面で測るときの線の形 (cad-pick) と、【0.1354 から】吸い付く点 (cad-measure) を引く。
// formats/cad/cad-grid の CadGrid (描くための索引) と同じ考え方を、小さな物を作らずに型付き配列のまま。0.1354 で cad-pick.ts から分けた。
export class BoxGrid {
  private x0 = 0; private y0 = 0; private cw = 1; private ch = 1; private nx = 1; private ny = 1;
  private start: Int32Array;
  private list: Int32Array;
  private big: Int32Array;
  private stamp: Uint32Array;
  private gen = 0;
  /** bb は n 個の外接矩形 (minX, minY, maxX, maxY)。perCell は升 1 つに入れる数のめやす */
  private bb: Float64Array;
  readonly n: number;   // 【変更 0.3751】constructor の引数のプロパティをやめた (erasableSyntaxOnly、K6)
  constructor(bb: Float64Array, n: number, perCell = 8, maxSide = 2048, bigCells = 64) { this.bb = bb; this.n = n;
    let ex0 = Infinity, ey0 = Infinity, ex1 = -Infinity, ey1 = -Infinity;
    for (let i = 0; i < n; i++) {
      const o = i * 4;
      if (!(bb[o] <= bb[o + 2] && bb[o + 1] <= bb[o + 3])) continue;
      if (bb[o] < ex0) ex0 = bb[o]; if (bb[o + 1] < ey0) ey0 = bb[o + 1];
      if (bb[o + 2] > ex1) ex1 = bb[o + 2]; if (bb[o + 3] > ey1) ey1 = bb[o + 3];
    }
    if (!(ex1 >= ex0) || !(ey1 >= ey0)) { ex0 = ey0 = 0; ex1 = ey1 = 1; }
    const side = Math.max(1, Math.min(maxSide, Math.round(Math.sqrt(n / perCell))));
    const W = Math.max(ex1 - ex0, 1e-9), H = Math.max(ey1 - ey0, 1e-9);
    this.nx = W >= H ? side : Math.max(1, Math.round(side * W / H));
    this.ny = W >= H ? Math.max(1, Math.round(side * H / W)) : side;
    this.x0 = ex0; this.y0 = ey0; this.cw = W / this.nx; this.ch = H / this.ny;
    const nc = this.nx * this.ny, counts = new Int32Array(nc + 1), isBig = new Uint8Array(n), big: number[] = [];
    const sp = new Int32Array(4);
    for (let i = 0; i < n; i++) {
      if (!this.span(i, sp) || (sp[1] - sp[0] + 1) * (sp[3] - sp[2] + 1) > bigCells) { isBig[i] = 1; big.push(i); continue; }
      for (let y = sp[2]; y <= sp[3]; y++) for (let x = sp[0]; x <= sp[1]; x++) counts[y * this.nx + x + 1]++;
    }
    for (let k = 1; k <= nc; k++) counts[k] += counts[k - 1];
    const fill = counts.slice(0, nc), list = new Int32Array(counts[nc]);
    for (let i = 0; i < n; i++) {
      if (isBig[i]) continue;
      this.span(i, sp);
      for (let y = sp[2]; y <= sp[3]; y++) for (let x = sp[0]; x <= sp[1]; x++) list[fill[y * this.nx + x]++] = i;
    }
    this.start = counts; this.list = list; this.big = Int32Array.from(big); this.stamp = new Uint32Array(n);
  }
  // 範囲 i が掛かる升の番号 (x の始め・終わり、y の始め・終わり) を out に入れる。升の外は端の升に寄せる。範囲が空 (最小 > 最大) なら false
  private span(i: number, out: Int32Array): boolean {
    const bb = this.bb, o = i * 4;
    if (!(bb[o] <= bb[o + 2] && bb[o + 1] <= bb[o + 3])) return false;
    const cl = (v: number, m: number) => v < 0 ? 0 : v > m ? m : v;
    out[0] = cl(Math.floor((bb[o] - this.x0) / this.cw), this.nx - 1);
    out[1] = cl(Math.floor((bb[o + 2] - this.x0) / this.cw), this.nx - 1);
    out[2] = cl(Math.floor((bb[o + 1] - this.y0) / this.ch), this.ny - 1);
    out[3] = cl(Math.floor((bb[o + 3] - this.y0) / this.ch), this.ny - 1);
    return true;
  }
  /** 矩形にかかる番号を fn に渡す (外接矩形が NaN のものは渡さない)。fn が false を返したら止める */
  query(minX: number, minY: number, maxX: number, maxY: number, fn: (i: number) => boolean | void) {
    this.gen = (this.gen + 1) >>> 0;
    if (this.gen === 0) { this.stamp.fill(0); this.gen = 1; }
    const g = this.gen, bb = this.bb, st = this.stamp;
    const hit = (i: number) => { const o = i * 4; return !(bb[o + 2] < minX || bb[o] > maxX || bb[o + 3] < minY || bb[o + 1] > maxY); };
    const cx0 = Math.max(0, Math.floor((minX - this.x0) / this.cw)), cx1 = Math.min(this.nx - 1, Math.floor((maxX - this.x0) / this.cw));
    const cy0 = Math.max(0, Math.floor((minY - this.y0) / this.ch)), cy1 = Math.min(this.ny - 1, Math.floor((maxY - this.y0) / this.ch));
    for (let y = cy0; y <= cy1; y++) for (let x = cx0; x <= cx1; x++) {
      const k = y * this.nx + x;
      for (let j = this.start[k]; j < this.start[k + 1]; j++) {
        const i = this.list[j];
        if (st[i] === g) continue;
        st[i] = g;
        if (hit(i) && fn(i) === false) return;
      }
    }
    for (const i of this.big) if (hit(i) && fn(i) === false) return;
  }
}
