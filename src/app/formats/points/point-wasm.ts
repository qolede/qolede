// =================================================================================================
// 【追加 0.9811】点群の画面の操作を計算の部品 (rust/kernels の points/view.rs) で行うための受け渡し。
//   ・点の位置など点群ごとに変わらない並び (hold) は、開いている点群の 1 つ分だけ部品のメモリーに置いたままにし、
//     操作のたびに写さない (5 百万点で 30 ms ほどかかるため)。別の点群の並びが来たら部品ごと捨てて起こし直す。releasePts で放す。
//   ・切り出しの印・描く点の印など操作ごとの並び (put) は、操作が終われば放す。
//   ・結果は部品の中の並び (0 U8・1〜3 F32・4 U32) から JS の配列に写す。
// 「描く点・使う点」は印の並び (Uint8Array、0 で外す。null は全部) で渡す。
// =================================================================================================
import { openKernels, type KernelsExports } from '../../../common/wasm/kernels';

export interface PtsK {   // 点群の計算の部品と、置いた並びを使い回す口
  k: KernelsExports;
  /* 点群ごとに変わらない並び (点の位置・分類・強度・色) を置く。同じ並びなら前に置いた所を返す (null は 0) */
  hold(a: ArrayBufferView | null | undefined): number;
  /* 【追加 0.11971】名前つきの置き場 (断面の帯・地図の点の位置と色など、描くたびに読むが、ときどき作り直す並び)。同じ並びなら前に置いた所を返し、別の並びなら前のものを放して置き直す */
  slot(name: string, a: ArrayBufferView | null | undefined): number;
  /* 操作ごとの並びを置く (操作が終われば放す。null は 0。空でも 0 でない位置) */
  put(a: ArrayBufferView | null | undefined): number;
  /* 数の並びを f64 で置く (操作ごと) */
  f64(a: ArrayLike<number>): number;
  /* 結果の並び (0 U8・1〜3 F32・4 U32) を写す */
  u8(): Uint8Array<ArrayBuffer>;
  f32(kind: number): Float32Array<ArrayBuffer>;
  u32(): Uint32Array<ArrayBuffer>;
}

interface Host { k: KernelsExports; key: ArrayBufferView; held: Map<ArrayBufferView, number>; slots: Map<string, { a: ArrayBufferView; p: number }> }   // 部品 1 つと、置いてある並びの控え
let host: Host | null = null;

/* 開いている点群の並びを置いた部品を放す (点群を閉じたとき) */
export function releasePts(): void { host = null; }

/*
 * 部品で f を行う。key (点群の位置の並び) を渡すと、その点群の部品を使い回す (hold した並びを置いたまま)。
 * key が無ければ、その場で部品を起こして終われば捨てる
 */
export function withPts<T>(f: (q: PtsK) => T, key?: ArrayBufferView | null): T {
  let h: Host;
  if (key) {
    if (!host || host.key !== key) host = { k: openKernels(), key, held: new Map(), slots: new Map() };
    h = host;
  } else h = { k: openKernels(), key: new Uint8Array(0), held: new Map(), slots: new Map() };
  const k = h.k;
  const temp: [number, number][] = [];
  const place = (a: ArrayBufferView): number => {   // 並びを部品のメモリーに写し、場所を返す
    const n = a.byteLength, p = k.alloc8(Math.max(n, 1)) >>> 0;
    if (n) new Uint8Array(k.memory.buffer, p, n).set(new Uint8Array(a.buffer, a.byteOffset, n));
    return p;
  };
  const put = (a: ArrayBufferView | null | undefined): number => {   // 1 回の呼び出しの間だけ置く (無ければ 0)
    if (!a) return 0;
    const p = place(a); temp.push([p, Math.max(a.byteLength, 1)]);
    return p;
  };
  const hold = (a: ArrayBufferView | null | undefined): number => {   // 同じ点群の間は置いたままにする (次からは写さない)
    if (!a) return 0;
    if (!key) return put(a);
    let p = h.held.get(a);
    if (p === undefined) { k.heap_reserve(a.byteLength + (1 << 20)); p = place(a); h.held.set(a, p); }
    return p;
  };
  const slot = (name: string, a: ArrayBufferView | null | undefined): number => {   // 名前ごとに 1 つだけ置いておく (無ければ 0)
    if (!key) return put(a);
    const old = h.slots.get(name);
    if (old && old.a === a) return old.p;
    if (old) { k.free8(old.p, Math.max(old.a.byteLength, 1)); h.slots.delete(name); }
    if (!a) return 0;
    const p = place(a); h.slots.set(name, { a, p });
    return p;
  };
  const q: PtsK = {
    k, put, hold, slot,
    f64: (a) => put(Float64Array.from(a)),
    u8: () => new Uint8Array(k.memory.buffer, k.pts_view_ptr(0) >>> 0, k.pts_view_len(0) >>> 0).slice(),
    f32: (kind) => new Float32Array(k.memory.buffer, k.pts_view_ptr(kind) >>> 0, k.pts_view_len(kind) >>> 0).slice(),
    u32: () => new Uint32Array(k.memory.buffer, k.pts_view_ptr(4) >>> 0, k.pts_view_len(4) >>> 0).slice(),
  };
  try {
    return f(q);
  } catch (e) {
    if (host === h) host = null;   // 部品の中で止まったら (trap) 使い回さない
    throw e;
  } finally {
    if (host === h) for (const [p, n] of temp) k.free8(p, n);
  }
}

/* 【追加 0.11971】描いた画素 (points/draw.rs) を画像にする */
export const canvasPixels = (k: KernelsExports, w: number, h: number): ImageData => new ImageData(new Uint8ClampedArray(k.memory.buffer, k.pts_draw_ptr() >>> 0, w * h * 4).slice(), w, h);

/* 隠した分類の集まりを 256 ビット (u32 × 8) に */
export function classBits(hid: Set<number>): Uint32Array {
  const b = new Uint32Array(8);
  for (const c of hid) if (Number.isInteger(c) && c >= 0 && c < 256) b[c >> 5] |= 1 << (c & 31);
  return b;
}
