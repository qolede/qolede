// 【追加 0.10712】0.10711 までの src/app/formats/cad/cad-grid.ts を凍結した (rust/kernels/src/box_grid.rs に移した前の版)。import の位置だけ直した。直さない。
// =================================================================================================
// 【追加 0.1169】図形の格子の索引 (CadGrid)。拡大して一部だけを見ているとき、画面にかかる升の図形だけを調べる。
//   0.1168 までは、描くたびに図面のすべての図形の外接矩形を画面と比べていた (10 万図形なら 1 コマごとに 10 万回)。
//   考え方は ezpzfile-cad (MIT) の src/cad/draw2d.ts の prepare・query (升 1 つに平均 8 図形、64 升を超える大きな図形は別の列) に従い、
//   コードは自前で書いた。返す並びは描く順 (元の番号の小さい順) で、画面と比べる式も 0.1168 までの間引きと同じ
//   (外接矩形が無い図形はいつも描く)。だから描いた結果は 0.1168 までと同じになる。
// =================================================================================================
import { CAD_GRID_BIG_CELLS, CAD_GRID_MAX_SIDE, CAD_GRID_PER_CELL } from '../../../src/common/limits';

export interface Box4 { minX: number; minY: number; maxX: number; maxY: number }

// 図形の外接矩形を升目に分けて持ち、見えている範囲にかかる図形だけを速く選ぶ (描く図形の多い図面のため)
export class CadGrid {
  readonly n: number;
  private bb: Float64Array;       // 図形ごとの x0・y0・x1・y1 (外接矩形が無ければ NaN)
  private x0 = 0; private y0 = 0; private cw = 1; private ch = 1; private nx = 1; private ny = 1;
  private cellStart: Int32Array;
  private cellList: Int32Array;
  private always: Int32Array;     // 外接矩形が無いか、升を CAD_GRID_BIG_CELLS より多くまたぐ図形 (毎回比べる)
  private stamp: Uint32Array;
  private gen = 0;
  /** boxes[i] が null なら、その図形はいつも描く */
  constructor(boxes: (Box4 | null)[]) {
    const n = this.n = boxes.length;
    const bb = this.bb = new Float64Array(n * 4);
    let ex0 = Infinity, ey0 = Infinity, ex1 = -Infinity, ey1 = -Infinity;
    for (let i = 0; i < n; i++) {
      const b = boxes[i];
      if (!b) { bb[i * 4] = NaN; continue; }
      bb[i * 4] = b.minX; bb[i * 4 + 1] = b.minY; bb[i * 4 + 2] = b.maxX; bb[i * 4 + 3] = b.maxY;
      if (b.minX < ex0) ex0 = b.minX; if (b.minY < ey0) ey0 = b.minY;
      if (b.maxX > ex1) ex1 = b.maxX; if (b.maxY > ey1) ey1 = b.maxY;
    }
    if (!(ex1 >= ex0) || !(ey1 >= ey0)) { ex0 = ey0 = 0; ex1 = ey1 = 1; }
    const side = Math.max(1, Math.min(CAD_GRID_MAX_SIDE, Math.round(Math.sqrt(n / CAD_GRID_PER_CELL))));
    const W = Math.max(ex1 - ex0, 1e-9), H = Math.max(ey1 - ey0, 1e-9);
    this.nx = W >= H ? side : Math.max(1, Math.round(side * W / H));
    this.ny = W >= H ? Math.max(1, Math.round(side * H / W)) : side;
    this.x0 = ex0; this.y0 = ey0; this.cw = W / this.nx; this.ch = H / this.ny;
    const nc = this.nx * this.ny;
    const counts = new Int32Array(nc + 1);
    const always: number[] = [];
    const big = new Uint8Array(n);
    const span = new Int32Array(4);
    for (let i = 0; i < n; i++) {
      if (!this.span(i, span)) { always.push(i); big[i] = 1; continue; }
      if ((span[1] - span[0] + 1) * (span[3] - span[2] + 1) > CAD_GRID_BIG_CELLS) { always.push(i); big[i] = 1; continue; }
      for (let y = span[2]; y <= span[3]; y++) for (let x = span[0]; x <= span[1]; x++) counts[y * this.nx + x + 1]++;
    }
    for (let k = 1; k <= nc; k++) counts[k] += counts[k - 1];
    const fill = counts.slice(0, nc);
    const list = new Int32Array(counts[nc]);
    for (let i = 0; i < n; i++) {
      if (big[i] || !this.span(i, span)) continue;
      for (let y = span[2]; y <= span[3]; y++) for (let x = span[0]; x <= span[1]; x++) list[fill[y * this.nx + x]++] = i;
    }
    this.cellStart = counts;
    this.cellList = list;
    this.always = Int32Array.from(always);
    this.stamp = new Uint32Array(n);
  }
  private span(i: number, out: Int32Array): boolean {
    const bb = this.bb;
    const a = bb[i * 4], b = bb[i * 4 + 1], c = bb[i * 4 + 2], d = bb[i * 4 + 3];
    if (!(a <= c) || !(b <= d)) return false;
    const cl = (v: number, m: number) => v < 0 ? 0 : v > m ? m : v;
    out[0] = cl(Math.floor((a - this.x0) / this.cw), this.nx - 1);
    out[1] = cl(Math.floor((c - this.x0) / this.cw), this.nx - 1);
    out[2] = cl(Math.floor((b - this.y0) / this.ch), this.ny - 1);
    out[3] = cl(Math.floor((d - this.y0) / this.ch), this.ny - 1);
    return true;
  }
  /** 矩形 r にかかる図形の番号 (小さい順)。外接矩形の無い図形はいつも入る。比べる式は 0.1168 までの間引きと同じ */
  query(r: Box4): Int32Array {
    this.gen = (this.gen + 1) >>> 0;
    if (this.gen === 0) { this.stamp.fill(0); this.gen = 1; }
    const g = this.gen, bb = this.bb, stamp = this.stamp, out: number[] = [];
    const hit = (i: number) => {
      const a = bb[i * 4];
      if (a !== a) return true;   // 外接矩形が無い (NaN)
      return !(bb[i * 4 + 2] < r.minX || a > r.maxX || bb[i * 4 + 3] < r.minY || bb[i * 4 + 1] > r.maxY);
    };
    const cx0 = Math.max(0, Math.floor((r.minX - this.x0) / this.cw)), cx1 = Math.min(this.nx - 1, Math.floor((r.maxX - this.x0) / this.cw));
    const cy0 = Math.max(0, Math.floor((r.minY - this.y0) / this.ch)), cy1 = Math.min(this.ny - 1, Math.floor((r.maxY - this.y0) / this.ch));
    for (let y = cy0; y <= cy1; y++) {
      for (let x = cx0; x <= cx1; x++) {
        const k = y * this.nx + x;
        for (let j = this.cellStart[k]; j < this.cellStart[k + 1]; j++) {
          const i = this.cellList[j];
          if (stamp[i] === g) continue;
          stamp[i] = g;
          if (hit(i)) out.push(i);
        }
      }
    }
    for (const i of this.always) if (hit(i)) out.push(i);
    const a = Int32Array.from(out);
    a.sort();
    return a;
  }
}
