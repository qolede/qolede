// =================================================================================================
// 【追加 0.1169】図形の格子の索引 (CadGrid)。拡大して一部だけを見ているとき、画面にかかる升の図形だけを調べる。
//   0.1168 までは、描くたびに図面のすべての図形の外接矩形を画面と比べていた (10 万図形なら 1 コマごとに 10 万回)。
//   考え方は ezpzfile-cad (MIT) の src/cad/draw2d.ts の prepare・query (升 1 つに平均 8 図形、64 升を超える大きな図形は別の列) に従い、
//   コードは自前で書いた。返す並びは描く順 (元の番号の小さい順) で、画面と比べる式も 0.1168 までの間引きと同じ
//   (外接矩形が無い図形はいつも描く)。だから描いた結果は 0.1168 までと同じになる。
// 【変更 0.10712】索引を作る所と引く所は rust/kernels/src/cad/common/box_grid.rs (common/box-grid.ts の KernelGrid、mode 0)。
//   ここは外接矩形を並びにして渡すだけ (外接矩形が無い図形は 4 つとも NaN)。0.10711 までの TypeScript は tests/unit/ref/cad-grid-ts.ts。
// =================================================================================================
import { CAD_GRID_BIG_CELLS, CAD_GRID_MAX_SIDE, CAD_GRID_PER_CELL } from '../../../common/limits';
import { KernelGrid } from '../../../cad-engine/common/box-grid';

export interface Box4 { minX: number; minY: number; maxX: number; maxY: number }   // 四角の範囲

// 図形の外接矩形を升目に分けて持ち、見えている範囲にかかる図形だけを速く選ぶ (描く図形の多い図面のため)
export class CadGrid {
  readonly n: number;
  private g: KernelGrid;
  /* boxes[i] が null なら、その図形はいつも描く */
  constructor(boxes: (Box4 | null)[]) {
    const n = this.n = boxes.length;
    const bb = new Float64Array(n * 4);
    for (let i = 0; i < n; i++) {
      const b = boxes[i];
      if (!b) { bb.fill(NaN, i * 4, i * 4 + 4); continue; }
      bb[i * 4] = b.minX; bb[i * 4 + 1] = b.minY; bb[i * 4 + 2] = b.maxX; bb[i * 4 + 3] = b.maxY;
    }
    this.g = new KernelGrid(bb, n, CAD_GRID_PER_CELL, CAD_GRID_MAX_SIDE, CAD_GRID_BIG_CELLS, 0);
  }
  /* 矩形 r にかかる図形の番号 (小さい順)。外接矩形の無い図形はいつも入る。比べる式は 0.1168 までの間引きと同じ */
  query(r: Box4): Int32Array { return this.g.query(r.minX, r.minY, r.maxX, r.maxY); }
}
