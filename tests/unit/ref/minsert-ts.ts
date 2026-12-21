// 【凍結 0.11521】0.11511 の src/cad-engine/dxf.ts の insertArrayOf と dwg-base.ts の MINSERT の挿入点の計算の写し (挿入点の並びを返す関数にした)。
//   本体からは使わず、直さない。計算は rust/kernels の cad_geom.rs (cad_minsert)

/** dxf.ts の insertArrayOf (g = [配列か, 10, 20, 41, 42, 50, 2 の位置, 列の数, 行の数, 44, 45]) */
export function dxfArrayTs(g: number[]): number[][] {
  const n0 = g[7], m0 = g[8];
  const n = Math.min(n0, 1024), m = Math.min(m0, 1024);
  const dx = g[9], dy = g[10], a = g[5] * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), o = { x: g[1], y: g[2] };
  const out: number[][] = [];
  for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) {
    const u = i * dx, v = j * dy;
    out.push([o.x + u * c - v * s, o.y + u * s + v * c]);
  }
  return out;
}
/** dwg-base.ts の MINSERT (cols・rows は Math.max(1, …) の後) */
export function dwgMinsertTs(pos: { x: number; y: number }, rot: number, pdx: number, pdy: number, cols: number, rows: number): number[][] {
  const out: number[][] = [];
  const n = Math.min(cols, 1024), m = Math.min(rows, 1024), a = rot * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  for (let j = 0; j < m; j++) {
    for (let i = 0; i < n; i++) {
      const dx = i * pdx, dy = j * pdy;
      out.push([pos.x + dx * c - dy * s, pos.y + dx * s + dy * c]);
    }
  }
  return out;
}
