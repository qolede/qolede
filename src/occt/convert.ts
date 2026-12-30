// =================================================================================================
// 【追加 0.756】occt-import-js の読み取り結果 (three.js 向けの JSON) を、IFC の 3D (formats/ifc/ifc-gl の IfcGl) がそのまま描ける頂点の並びにする。
// Worker (worker.ts) の中で動き、試験からも直に呼ぶ。画面の部品を読まない。
//
//   ・頂点は 1 つ 32 バイト: 位置 3f・法線 3f・色 4ub・部品の通し番号 1f (formats/ifc/ifc-geom の IFC_VERTEX_BYTES と同じ形。試験で揃えを確かめる)。
//   ・部品の通し番号 (ord) は meshes の番号。木で選んだ部品を光らせ、3D でクリックした部品を木で選ぶのに使う。
//   ・座標は変えない。OCCT は高さが z で、IfcGl (Gl3d) も高さが z (IFC は web-ifc が y を高さで返すので formats/ifc/ifc-geom で入れ替えている)。
//     頂点は組み立ての置き場所を掛けた後の座標で返る。単位は linearUnit で mm にそろえる (BREP には効かず、ファイルのまま)。
//   ・色は面の色 (brep_faces[].color) → 部品の色 (color) → 既定の灰色の順。真っ黒は背景に溶けるので、少しだけ明るくする。
//   ・【追加 0.2062】3D メッシュ (mesh/convert) の貼る画像 (テクスチャー): attributes.uv と brep_faces[].tex があれば、その面の三角形は
//     画像ごとの束 (uv と tex を持つ StepBatch) に入れる。頂点の形は同じ 32 バイトで、テクスチャーの座標は別の配列 (uv、頂点ごとに 2 つ)。
// =================================================================================================
import { IFC_GEOM_BATCH_VERTS, STEP_TREE_NODES, STEP_TRIS } from '../common/limits';
import type { MeshTexture } from '../mesh/types';
import { takeF64, withKernels, type KernelsExports } from '../common/wasm/kernels';   // 【追加 0.10983】

export const STEP_VERTEX_BYTES = 32;

type Arr = { array: ArrayLike<number> };   // 数の並び (occt の返す形)
export interface OcctMesh {   // occt の返す部品 1 つ
  name?: string;
  color?: number[] | null;
  brep_faces?: { first: number; last: number; color: number[] | null; tex?: number }[];
  attributes: { position: Arr; normal?: Arr; uv?: Arr };
  index: Arr;
}
export interface OcctNode { name?: string; meshes?: number[]; children?: OcctNode[] }   // occt の返す組み立ての節
export interface OcctResult { success: boolean; root?: OcctNode; meshes?: OcctMesh[] }   // occt の返す結果

export interface StepBatch { data: ArrayBuffer; nV: number; idx: Uint32Array; alpha: boolean; uv?: Float32Array; tex?: number }   // GPU に載せる三角形のまとまり 1 つ
interface StepPart { ord: number; name: string; tris: number; box: [number, number, number, number, number, number]; color: [number, number, number] | null; faces: number }   // 部品 1 つ (ord は番号、tris は三角形の数)
export interface StepNode { name: string; meshes: number[]; children: StepNode[] }   // 組み立ての木の節
export interface StepGeom {   // 表示に渡す形の全体
  parts: StepPart[];        // ord の順。形の無かった部品も入れる (tris 0)
  tree: StepNode;
  batches: StepBatch[];
  tris: number;
  rest: number;             // 三角形の上限で読まなかった部品の数
  textures?: MeshTexture[]; // 【追加 0.2062】batches[].tex の番号で引く貼る画像 (3D メッシュだけ)
}

// 【変更 0.10983】頂点の束を作る所 (頂点の 32 バイトの形・面の色と部品の色・真っ黒を持ち上げる所・貼る画像ごとの束・束の頂点の上限・
//   三角形の上限・部品の箱) は計算の部品 (rust/kernels の step_geom.rs の step_geom_begin・step_geom_mesh・step_geom_end) に移した。
//   0.10982 までの TypeScript (TexAcc・rgbOf・lift を含む) は tests/unit/ref/occt-10983/convert.ts。
//   JS は値を数の並び (Float64Array。+値 と同じ Number の決まり) にして部品に置き、返った束を写して物を作るだけ。木 (nodeOf) は JS
const num = (v: unknown) => (typeof v === 'number' ? v : NaN);
/* 色を部品に渡す形 [配列なら長さ・でなければ -1, 頭の 3 つ (数でなければ NaN)] */
const colorArg = (c: unknown, out: Float64Array, o: number) => {
  const ok = Array.isArray(c);
  out[o] = ok ? c.length : -1;
  for (let i = 0; i < 3; i++) out[o + 1 + i] = ok ? num(c[i]) : NaN;
};

// OCCT (STEP・IGES など) の三角形を STEP の表示の形 (部品・バッチ) にする
export function convertOcct(res: OcctResult): StepGeom {
  const meshes = res.meshes || [];
  return withKernels((k) => {
    const held: [number, number][] = [];
    // 数の並びを部品に置く。Float32Array・Uint32Array はそのまま (種類 1・2)、ほかは Float64Array (種類 0) にする
    const place = (a: ArrayLike<number> | null | undefined): [number, number, number] => {
      if (!a) return [0, -1, 0];
      const f = a instanceof Float64Array || a instanceof Float32Array || a instanceof Uint32Array ? a : Float64Array.from(a);
      const ptr = k.alloc8(f.byteLength) >>> 0;
      new Uint8Array(k.memory.buffer, ptr, f.byteLength).set(new Uint8Array(f.buffer, f.byteOffset, f.byteLength));
      held.push([ptr, f.byteLength]);
      return [ptr, f.length, f instanceof Float32Array ? 1 : f instanceof Uint32Array ? 2 : 0];
    };
    k.step_geom_begin(IFC_GEOM_BATCH_VERTS, STEP_TRIS);
    let rest = 0;
    try {
      for (let ord = 0; ord < meshes.length; ord++) {
        const m = meshes[ord];
        const at = m.attributes;
        const fcs = m.brep_faces || [];
        const fa = new Float64Array(fcs.length * 8), col = new Float64Array(4);
        fcs.forEach((fc, i) => {
          fa[i * 8] = fc.first | 0; fa[i * 8 + 1] = fc.last | 0;
          colorArg(fc.color, fa, i * 8 + 2);
          const tn = typeof fc.tex === 'number';
          fa[i * 8 + 6] = tn ? 1 : 0; fa[i * 8 + 7] = tn ? fc.tex! : 0;
        });
        colorArg(m.color, col, 0);
        const P = place(at?.position ? at.position.array : null), I = place(m.index ? m.index.array : null);
        const has = !!(at?.position && m.index);
        const N = place(has && at.normal ? at.normal.array : null), U = place(has && at.uv ? at.uv.array : null);
        const F = place(fa), C = place(col);
        const r = k.step_geom_mesh(ord, P[0], P[1], N[0], N[1], U[0], U[1], I[0], I[1], P[2] | N[2] << 2 | U[2] << 4 | I[2] << 6, F[0], fcs.length, C[0]);
        for (const [p, n] of held) k.free8(p, n);
        held.length = 0;
        if (r === 2) { rest = meshes.length - ord; break; }
      }
      k.step_geom_end();
      return takeStepGeom(k, ord => meshes[ord].name || '', res.root || { meshes: meshes.map((_, i) => i) }, rest);
    } finally {
      try { for (const [p, n] of held) k.free8(p, n); k.step_geom_free(); } catch { /* 部品が止まった後 (withKernels が起こし直す) */ }
    }
  });
}

/* 【追加 0.10984】step_geom_end の後の部品と束を写して StepGeom にする (convertOcct と mesh/convert の meshToStepGeom が使う)。nameOf は部品の名前 */
export function takeStepGeom(k: KernelsExports, nameOf: (ord: number) => string, root: OcctNode, rest: number): StepGeom {
  const o = takeF64(k);
  const mem = k.memory.buffer;
  const parts: StepPart[] = [];
  let i = 0;
  const np = o[i++];
  for (let j = 0; j < np; j++, i += 13) {
    parts.push({ ord: o[i], name: nameOf(o[i]), tris: o[i + 1], box: [o[i + 2], o[i + 3], o[i + 4], o[i + 5], o[i + 6], o[i + 7]],
      color: o[i + 8] ? [o[i + 9], o[i + 10], o[i + 11]] : null, faces: o[i + 12] });
  }
  const tris = o[i++], nb = o[i++];
  const batches: StepBatch[] = [];
  for (let j = 0; j < nb; j++, i += 6) {
    const nV = o[i + 1];
    const b: StepBatch = { data: mem.slice(o[i], o[i] + nV * STEP_VERTEX_BYTES), nV, idx: new Uint32Array(mem, o[i + 2], o[i + 3]).slice(), alpha: false };
    if (o[i + 4]) { b.uv = new Float32Array(mem, o[i + 4], nV * 2).slice(); b.tex = o[i + 5]; }
    batches.push(b);
  }
  const ok = new Set(parts.filter(p => p.tris > 0).map(p => p.ord));
  return { parts, tree: nodeOf(root, ok, { n: 0 }), batches, tris, rest };
}

// 木の行の数に上限を設ける (壊れた組み立てで、同じ部品が何十万回も並ぶことがある)
function nodeOf(n: OcctNode, ok: Set<number>, cnt: { n: number }): StepNode {
  cnt.n++;
  const kids: StepNode[] = [];
  for (const c of n.children || []) { if (cnt.n >= STEP_TREE_NODES) break; kids.push(nodeOf(c, ok, cnt)); }
  return { name: n.name || '', meshes: (n.meshes || []).filter(i => ok.has(i)), children: kids };
}
