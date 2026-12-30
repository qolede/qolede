// =================================================================================================
// 【追加 0.2241】3D の形 (STEP・IGES・BREP・3D メッシュ) と点群を、一覧の縮小画像の画素に描く (z バッファーの小さな描き手)。
//   ・WebGL を使わない。一覧のタイルは数が多く、タイルごとに WebGL の文脈を作るとブラウザーの上限 (16 ほど) にすぐ届き、
//     描き終えた後も GPU の仕事を待って止まるため (0.2181 の縮小画像の canvas を CPU にしたのと同じ理由)。
//   ・画面の部品を読まない。STEP・3D メッシュの Worker (occt/worker・mesh/worker) の中で動き、形を本体へ戻さずに画素だけを返す
//     (形を本体へ戻すと、数百 MB の頂点を受け渡し、本体で捨てる手間がかかる)。点群は本体で描く (読み取りが本体にあるため)。
//   ・向き: 高さが z。右手前の上から見下ろす (方位 45 度・仰角 30 度) 平行投影。点群は真上から (平面図)。
//   ・【変更 0.10871】描く所は rust/kernels の geom_thumb.rs。Worker には本体が組み立てた部品を渡す (provideKernels)。
//   ・頂点の形は occt/convert の StepBatch (1 つ 32 バイト: 位置 3f・法線 3f・色 4ub・部品の番号 1f)。面の明るさは三角形の向きで決める
//     (法線は使わない。裏返った面も同じ明るさにするため、向きの正負は見ない)。
// =================================================================================================

import { takeResult, withKernels } from './wasm/kernels';

export interface ThumbPixels { w: number; h: number; rgba: Uint8ClampedArray }   // 縮小画像の画素
export interface GeomBatchLike { data: ArrayBuffer; nV: number; idx: Uint32Array }   // 三角形のまとまり 1 つ

const VB = 32;   // 頂点 1 つのバイト数 (occt/convert の STEP_VERTEX_BYTES と同じ。試験で揃えを確かめる)

/* 3D の形を size × size の画素に描く。形が無ければ null。背景は白、形の外も白。
 *  【変更 0.10871】描く所は rust/kernels の geom_thumb.rs (0.10863 までの TypeScript は tests/unit/ref/geom-thumb-ts.ts)。
 *  束は 1 つずつ部品に置く (2 回: 範囲を測るときと塗るとき。大きな形でも部品の中に全部を写さない) */
export function renderGeomThumb(batches: GeomBatchLike[], size: number): ThumbPixels | null {
  return withKernels(k => {
    const place = (b: Uint8Array) => { const ptr = k.alloc8(b.length) >>> 0; new Uint8Array(k.memory.buffer, ptr, b.length).set(b); return ptr; };   // バイト列を部品のメモリーに置く
    k.geom_thumb_begin(size);
    for (const b of batches) {
      const v = new Uint8Array(b.data, 0, b.nV * VB), p = place(v);
      k.geom_thumb_bounds(p, b.nV);
      k.free8(p, v.length);
    }
    const S = k.geom_thumb_setup() >>> 0;
    if (!S) return null;
    for (const b of batches) {
      const v = new Uint8Array(b.data, 0, b.nV * VB), ix = new Uint8Array(b.idx.buffer, b.idx.byteOffset, b.idx.byteLength);
      const p = place(v), q = place(ix);
      k.geom_thumb_draw(p, b.nV, q, b.idx.length);
      k.free8(p, v.length); k.free8(q, ix.length);
    }
    if (!k.geom_thumb_finish()) { takeResult(k); return null; }
    return { w: S, h: S, rgba: new Uint8ClampedArray(takeResult(k).buffer) };
  });
}

/*
 * 【追加 0.2261】Worker の中で、形を縮小画像の画素に描いて本体へ返す ({ok: true, thumb}。形が無ければ thumb: null)。
 * STEP の Worker (occt/worker) と 3D メッシュの Worker (mesh/worker) が分け合う (0.2241 は同じ 3 行が両方にあった)
 */
export function postGeomThumb(batches: GeomBatchLike[], size: number) {
  const px = renderGeomThumb(batches, size);
  (self as unknown as Worker).postMessage({ ok: true, thumb: px }, px ? [px.rgba.buffer as ArrayBuffer] : []);
}

/*
 * 点群を真上から見た size × size の画素に描く (平面図)。pos は 3n (東・北・高さ)、col は 3n の RGB か null (null なら高さで色を付ける)。
 * 高い点を上に重ねる。点は 1 画素 (点が少ないときは 6 画素まで大きく)。点が無ければ null。
 * 【変更 0.10871】描く所は rust/kernels の geom_thumb.rs の points_thumb (0.10863 までの TypeScript は tests/unit/ref/geom-thumb-ts.ts)
 */
export function renderPointsThumb(pos: Float32Array, n: number, col: Uint8Array | null, size: number): ThumbPixels | null {
  const m = Math.max(0, Math.min(n, Math.floor(pos.length / 3)));   // 並びの外の点は数でないので描かない (前と同じ)
  let cl = col ? col.subarray(0, m * 3) : null;
  if (cl && cl.length < m * 3) { const c2 = new Uint8Array(m * 3); c2.set(cl); cl = c2; }   // 色の外は 0 (前の Uint8ClampedArray と同じ)
  return withKernels((k, put) => {
    const p = put(new Uint8Array(pos.buffer, pos.byteOffset, m * 12)).ptr;
    const c = cl ? put(cl).ptr : 0;
    const S = k.points_thumb(p, m, c, size) >>> 0;
    const rgba = takeResult(k);
    return S ? { w: S, h: S, rgba: new Uint8ClampedArray(rgba.buffer) } : null;
  });
}
