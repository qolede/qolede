// =================================================================================================
// 【追加 0.10812】3D の形 (IFC・STEP・3D メッシュ) の計算の Worker。IfcGl (formats/ifc/ifc-gl) が描く三角形の写しを計算の部品
// (rust/kernels の mesh/cut.rs) に持ち、断面の切り口の線とふた・押した所の光線を返す。画面は止まらない。
//   受け取り {t: 'init', kernels} / {t: 'add', data, idx, edges, key} (描くのと同じ頂点の並びと索引。edges は縁の線の折れ角の cos で、
//     無ければ縁の線を作らない。key は返す縁の線の印、0.10813) / {t: 'cut', seq, planes, flags, caps} / {t: 'ray', seq, o, dir, planes, flags}
//   返す {t: 'edges', key, lines} (縁の線、0.10813) / {t: 'cut', seq, lines, caps, cols} / {t: 'ray', seq, hit} / {t: 'full'} (持てる三角形の上限を超えた) / {t: 'err', seq, message}
// 呼ぶ所は formats/ifc/mesh-tools の MeshTools。部品のメモリーは Worker ごと (ファイルを閉じたら Worker ごと捨てる)
// =================================================================================================
import { openKernels, provideKernels, type KernelsExports } from '../../../common/wasm/kernels';
import { MESH_CUT_TRIS } from '../../../common/limits';

let k: KernelsExports | null = null;
let full = false;
const post = (m: unknown, tr: Transferable[] = []) => (self as unknown as Worker).postMessage(m, tr);   // 本体へ知らせる
/* 数の並びを部品のメモリーに置いて f を呼び、置いた所を放す */
function withPut<T>(bufs: (ArrayBufferView | null)[], f: (ptrs: number[]) => T): T {
  const kk = k as KernelsExports, ptrs: number[] = [], lens: number[] = [];
  for (const b of bufs) {
    const n = b ? b.byteLength : 0;
    const p = n ? kk.alloc8(n) >>> 0 : 0;
    if (b && n) new Uint8Array(kk.memory.buffer, p, n).set(new Uint8Array(b.buffer, b.byteOffset, n));
    ptrs.push(p); lens.push(n);
  }
  try { return f(ptrs); } finally { ptrs.forEach((p, i) => { if (p) kk.free8(p, lens[i]); }); }
}
const take = <T extends Float32Array | Uint8Array>(C: new (b: ArrayBuffer, o: number, n: number) => T, i: number): T => {   // 部品の i 番目の答えの配列 (写し)
  const kk = k as KernelsExports;
  return new C(kk.memory.buffer, kk.mesh_cut_ptr(i) >>> 0, kk.mesh_cut_len(i) >>> 0).slice() as T;
};

self.onmessage = (e: MessageEvent) => {
  const d = e.data as { t: string; seq?: number; kernels?: WebAssembly.Module; data?: ArrayBuffer; idx?: Uint32Array; planes?: Float64Array; flags?: Uint8Array; caps?: boolean; o?: number[]; dir?: number[]; edges?: number; key?: number };
  try {
    if (d.t === 'init') { if (d.kernels) provideKernels(d.kernels); k = openKernels(); return; }
    if (!k) return;
    if (d.t === 'add') {
      if (!d.data || !d.idx) return;
      const nv = d.data.byteLength / 32, ni = d.idx.length;
      const keep = !full && k.mesh_cut_tris() + ni / 3 <= MESH_CUT_TRIS;
      if (!full && !keep) { full = true; post({ t: 'full' }); }
      withPut([new Uint8Array(d.data), d.idx], ([pd, pi]) => {
        // 【追加 0.10813】縁の線は持てる三角形の上限に関わらず束ごとに作る
        if (d.edges !== undefined && k!.mesh_cut_edges(pd, nv, pi, ni, d.edges) > 0) {
          const lines = take(Float32Array, 0);
          k!.mesh_cut_free();
          post({ t: 'edges', key: d.key, lines }, [lines.buffer]);
        }
        if (keep) k!.mesh_cut_add(pd, nv, pi, ni);
      });
      return;
    }
    if (d.t === 'cut') {
      const planes = d.planes as Float64Array, flags = d.flags as Uint8Array;
      withPut([planes, flags], ([pp, pf]) => k!.mesh_cut_section(pp, planes.length / 4, pf, flags.length, d.caps ? 1 : 0));
      const lines = take(Float32Array, 0), caps = take(Float32Array, 1), cols = take(Uint8Array, 2);
      k.mesh_cut_free();
      post({ t: 'cut', seq: d.seq, lines, caps, cols }, [lines.buffer, caps.buffer, cols.buffer]);
      return;
    }
    if (d.t === 'ray') {
      const planes = d.planes as Float64Array, flags = d.flags as Uint8Array, o = d.o as number[], dir = d.dir as number[];
      const got = withPut([planes, flags], ([pp, pf]) => k!.mesh_cut_ray(o[0], o[1], o[2], dir[0], dir[1], dir[2], pp, planes.length / 4, pf, flags.length));
      const s = (i: number) => k!.mesh_cut_stat(i);   // 部品の結果の i 番目の値
      post({ t: 'ray', seq: d.seq, hit: got ? { t: s(0), p: [s(1), s(2), s(3)], n: [s(4), s(5), s(6)], ord: s(7) } : null });
    }
  } catch (err) {
    // 部品の中で止まった (メモリーが足りないなど) ときは、それ以上は受けない
    k = null;
    post({ t: 'err', seq: d.seq ?? -1, message: String((err as Error)?.message || err) });
  }
};
