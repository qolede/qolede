/*
 * 段階つき SOG を、見ている場所の近くは細かく遠くは粗く表示する。節ごとの段階の選びと組み立ては部品 (rust/kernels の points/gs/lod.rs)。
 * ここは組 (SOG 1 つ) を要る分だけ読んで部品に控えさせる。
 */
import type { KernelsExports } from '../../../common/wasm/kernels';

// 節の箱と、段階ごとの (組の番号, 組の中の先頭, 個数)
export interface LodLeaf { min: number[]; max: number[]; refs: Array<[number, number, number] | undefined> }
// 組 file を読み、部品の実体 (読んだ点が出力にある) を返す
export type LodUnitReader = (file: number) => Promise<KernelsExports>;

export interface LodView {
  // 目の位置に合わせて組み立て直す。部品の出力が変わったら点の数、変わらなければ 0
  refine(eye: [number, number, number], budget: number, alive: () => boolean, loading: (done: number, all: number) => void): Promise<number>;
}

// 控える点の数の上限 (予算の何倍まで)。超えたら、いま使わない組を捨てる
const KEEP_FACTOR = 3;

export function createLodView(k: KernelsExports, leaves: LodLeaf[], levels: number, files: number, read: LodUnitReader): LodView {
  const boxes = new Float32Array(leaves.length * 6), refs = new Uint32Array(leaves.length * levels * 3);
  leaves.forEach((n, i) => {
    boxes.set([...n.min, ...n.max], i * 6);
    for (let v = 0; v < levels; v++) { const r = n.refs[v]; if (r) refs.set(r, (i * levels + v) * 3); }
  });
  const bp = k.alloc8(boxes.byteLength) >>> 0, rp = k.alloc8(refs.byteLength) >>> 0;
  new Float32Array(k.memory.buffer, bp, boxes.length).set(boxes);
  new Uint32Array(k.memory.buffer, rp, refs.length).set(refs);
  k.gs_lod_tree(bp, rp, leaves.length, levels, files);
  k.free8(bp, boxes.byteLength); k.free8(rp, refs.byteLength);

  const held = new Map<number, number>();   // 控えている組の番号 → 点の数
  let shown: Uint8Array | null = null;      // いま出力にある組み立ての、節ごとの段階

  const put = (file: number, from: KernelsExports): void => {   // 読んだ実体の出力を、表示の実体へ写して控える
    const n = from.gs_count(), deg = from.gs_sh_degree(), kk = deg ? (deg + 1) ** 2 - 1 : 0;
    const op = k.alloc8(n * 64) >>> 0, sp = kk ? k.alloc8(n * 3 * kk) >>> 0 : 0;
    new Uint8Array(k.memory.buffer, op, n * 64).set(new Uint8Array(from.memory.buffer, from.gs_ptr() >>> 0, n * 64));
    if (kk) new Uint8Array(k.memory.buffer, sp, n * 3 * kk).set(new Uint8Array(from.memory.buffer, from.gs_sh_ptr() >>> 0, n * 3 * kk));
    k.gs_lod_put(file, op, n, sp, kk);
    k.free8(op, n * 64); if (kk) k.free8(sp, n * 3 * kk);
    held.set(file, n);
    from.gs_free();
  };

  return {
    async refine(eye, budget, alive, loading) {
      const m = k.gs_lod_pick(eye[0], eye[1], eye[2], budget);
      const need = [...new Uint32Array(k.memory.buffer, k.gs_lod_need_ptr() >>> 0, m)];
      const pick = new Uint8Array(k.memory.buffer, k.gs_lod_pick_ptr() >>> 0, leaves.length).slice();
      if (shown && pick.every((v, i) => v === shown![i])) return 0;
      const missing = need.filter(f => !held.has(f));
      for (let i = 0; i < missing.length; i++) {
        if (!alive()) return 0;
        loading(i, missing.length);
        const from = await read(missing[i]);
        if (!alive()) { from.gs_free(); return 0; }
        put(missing[i], from);
      }
      const total = k.gs_lod_compose();
      if (!total) throw new Error('段階つき SOG の組の中身が目録と合いません');
      shown = pick;
      let sum = [...held.values()].reduce((a, b) => a + b, 0);
      for (const [f, n] of [...held]) {
        if (sum <= budget * KEEP_FACTOR) break;
        if (!need.includes(f)) { k.gs_lod_drop(f); held.delete(f); sum -= n; }
      }
      return total;
    },
  };
}
