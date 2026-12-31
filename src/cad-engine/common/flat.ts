// =================================================================================================
// 【追加 0.11944】図形の物から拾った数を並べて rust/kernels (common/flat.rs) に渡すための入れ物。記録の並びは common/flat.rs の注釈。
// 計算は部品がする (スプライン・線の形・地図に重ねる線・図枠・新旧の比べなど)。画面の部品を読まない
// =================================================================================================
import { type KernelsExports, takeF64, withKernels } from '../../common/wasm/kernels';

/* 伸びる f64 の並び */
export class FlatBuf {
  d = new Float64Array(1024);
  n = 0;
  /* あと k 個入るように広げる */
  room(k: number) {
    if (this.n + k <= this.d.length) return;
    const nd = new Float64Array(Math.max(this.d.length * 2, this.n + k));
    nd.set(this.d.subarray(0, this.n));
    this.d = nd;
  }
  push(...v: number[]) { this.room(v.length); for (const x of v) this.d[this.n++] = x; }   // 数を続けて足す
  /* 点の列 (x, y) */
  points(pts: ArrayLike<{ x: number; y: number }>) {
    this.room(pts.length * 2);
    for (let i = 0; i < pts.length; i++) { const p = pts[i]; this.d[this.n++] = p.x; this.d[this.n++] = p.y; }
  }
  /* 折れ線の頂点 (x, y, ふくらみ) */
  vertices(vs: ArrayLike<{ point: { x: number; y: number }; bulge: number }>) {
    this.room(vs.length * 3);
    for (let i = 0; i < vs.length; i++) { const v = vs[i], p = v.point; this.d[this.n++] = p.x; this.d[this.n++] = p.y; this.d[this.n++] = v.bulge; }
  }
  bytes() { return new Uint8Array(this.d.buffer, 0, this.n * 8); }   // 溜めた並びをバイトで見る (写さない)
  /* 溜めた並びを部品に置いて f を呼び、空にする (大きな図面を少しずつ渡すとき)。空なら何もしない */
  send(k: KernelsExports, f: (ptr: number, n: number) => void) {
    if (!this.n) return;
    const len = this.n * 8, p = k.alloc8(len) >>> 0;
    new Uint8Array(k.memory.buffer, p, len).set(this.bytes());
    f(p, this.n);
    k.free8(p, len);
    this.n = 0;
  }
  clear() { this.n = 0; if (this.d.length > 1 << 20) this.d = new Float64Array(1024); }   // 空にする (大きく伸びた置き場は縮める)
}
/* 並びを部品に置いて f を呼ぶ */
export function withFlat<T>(b: FlatBuf, f: (k: KernelsExports, ptr: number, n: number) => T): T {
  return withKernels((k, put) => f(k, put(b.bytes()).ptr, b.n));
}
/* 並びを部品に渡し、数の結果 (OUT_F64) を写して返す */
export function flatF64(b: FlatBuf, f: (k: KernelsExports, ptr: number, n: number) => void): Float64Array {
  return withFlat(b, (k, p, n) => { f(k, p, n); return takeF64(k); });
}
