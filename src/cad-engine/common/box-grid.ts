// 【追加 0.1351】外接矩形の列の格子の索引 (BoxGrid)。図面で測るときの線の形 (cad-pick) と、【0.1354 から】吸い付く点 (cad-measure) を引く。
// formats/cad/cad-grid の CadGrid (描くための索引) と同じ考え方を、小さな物を作らずに型付き配列のまま。0.1354 で cad-pick.ts から分けた。
// 【変更 0.10712】索引を作る所と引く所は rust/kernels/src/cad/common/box_grid.rs (grid_build・grid_query)。索引ごとに部品を 1 つ起こし (openKernels)、
//   外接矩形の並びを部品の中に置いたままにする。ここは矩形を渡して番号を受け取るだけ。CadGrid も KernelGrid を使う。
//   0.10711 までの TypeScript は tests/unit/ref/box-grid-ts.ts・cad-grid-ts.ts (試験 wasm-kernels-10712 が比べる)。
import { openKernels, type KernelsExports } from '../../common/wasm/kernels';

/* 部品の中の格子の索引。mode 0 は描くとき (外接矩形の無い図形 = x0 が NaN はいつも当たり、番号の小さい順)、1 は測るとき (升を回った順) */
export class KernelGrid {
  private k: KernelsExports;
  constructor(bb: Float64Array, n: number, perCell: number, maxSide: number, bigCells: number, mode: 0 | 1) {
    const k = this.k = openKernels();
    const bytes = n * 32, p = k.alloc8(Math.max(bytes, 1)) >>> 0;
    if (bytes) new Float64Array(k.memory.buffer, p, n * 4).set(bb.subarray(0, n * 4));
    k.grid_build(p, n, perCell, maxSide, bigCells, mode);
    k.free8(p, Math.max(bytes, 1));
  }
  /* 矩形にかかる番号 (部品の中の並びを写したもの) */
  query(minX: number, minY: number, maxX: number, maxY: number): Int32Array {
    const k = this.k, c = k.grid_query(minX, minY, maxX, maxY);
    const out = new Int32Array(k.memory.buffer, k.i32_ptr() >>> 0, Math.max(c, 0)).slice();
    k.i32_free();
    return out;
  }
}

export class BoxGrid {   // 外接矩形を升に入れて、近くのものを早く引く表 (中身は部品)
  private g: KernelGrid;
  readonly n: number;   // 【変更 0.3751】constructor の引数のプロパティをやめた (erasableSyntaxOnly、K6)
  /* bb は n 個の外接矩形 (minX, minY, maxX, maxY)。perCell は升 1 つに入れる数のめやす */
  constructor(bb: Float64Array, n: number, perCell = 8, maxSide = 2048, bigCells = 64) {
    this.n = n;
    this.g = new KernelGrid(bb, n, perCell, maxSide, bigCells, 1);
  }
  /* 矩形にかかる番号を fn に渡す (外接矩形が NaN のものも比べの式どおり)。fn が false を返したら止める */
  query(minX: number, minY: number, maxX: number, maxY: number, fn: (i: number) => boolean | void) {
    for (const i of this.g.query(minX, minY, maxX, maxY)) if (fn(i) === false) return;
  }
}
