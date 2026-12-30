// =================================================================================================
// 【追加 0.1168】3D メッシュ (glTF・GLB・OBJ・STL・FBX・3DS) の読み取り結果 (RvtGeometry。ezpzfile-cad の形) を、
// STEP と同じ形 (occt/convert の StepGeom) にする。StepView (formats/step/step-view) がそのまま木と 3D に出す。
//   ・要素 (element) 1 つを部品 1 つにする。要素の三角形は、材質ごとの入れ物 (bucket) の範囲 (ranges) に散っているので集める。
//   ・色は入れ物の色を面の色 (brep_faces) にして、occt の変換 (convertOcct) に渡す。頂点の並べ方・三角形の上限・木の行の上限は STEP と同じ。
//   ・長さは m で返るので mm にする (StepGeom は mm)。
//   ・【追加 0.2062】貼る画像 (テクスチャー) のある入れ物は、頂点ごとのテクスチャーの座標と面ごとの画像の番号を渡す (convertOcct が画像ごとの束にする)。
// Worker (mesh/worker.ts) の中で動き、試験からも直に呼ぶ。画面の部品を読まない。
// =================================================================================================
import { takeStepGeom, type OcctNode, type StepGeom } from '../occt/convert';
import { takeF64, withKernels } from '../common/wasm/kernels';   // 【追加 0.10984】
import { IFC_GEOM_BATCH_VERTS, STEP_TRIS } from '../common/limits';
import type { RvtGeometry } from './types';

// メッシュの形 (RvtGeometry) を STEP の表示と同じ形 (部品・バッチ) にする
// 【変更 0.10984】要素ごとに入れ物の範囲から三角形を集め、頂点の番号を付け替え、m を mm にし、面の色と画像の番号を決める所は
//   計算の部品 (rust/kernels の step_geom.rs の step_geom_bucket・step_geom_els) に移し、続けて同じ部品の中で頂点の束にする (convertOcct と同じ芯)。
//   0.10983 までの TypeScript は tests/unit/ref/mesh-10984/convert.ts。JS は入れ物の並びを部品に置き、名前と木を作るだけ
export function meshToStepGeom(g: RvtGeometry): StepGeom {
  const out = withKernels((k) => {
    const held: [number, number][] = [];
    const place = (a: Float32Array | Uint32Array | Float64Array): number => {   // 数の並びを部品のメモリーに置く
      const ptr = k.alloc8(a.byteLength) >>> 0;
      new Uint8Array(k.memory.buffer, ptr, a.byteLength).set(new Uint8Array(a.buffer, a.byteOffset, a.byteLength));
      held.push([ptr, a.byteLength]);
      return ptr;
    };
    k.step_geom_begin(IFC_GEOM_BATCH_VERTS, STEP_TRIS);
    try {
      for (const bk of g.buckets) {
        const col = Float64Array.of(bk.color.length, ...[0, 1, 2].map(i => (typeof bk.color[i] === 'number' ? bk.color[i] : NaN)));
        const rs = new Float64Array(bk.ranges.length * 3);
        bk.ranges.forEach((r, i) => { rs[i * 3] = r.elementId; rs[i * 3 + 1] = r.start; rs[i * 3 + 2] = r.count; });
        const texNum = !!bk.uvs && typeof bk.texture === 'number';
        k.step_geom_bucket(place(bk.positions), bk.positions.length, place(bk.normals), bk.normals.length, bk.uvs ? place(bk.uvs) : 0, bk.uvs ? bk.uvs.length : -1,
          place(bk.indices), bk.indices.length, place(col), texNum ? 1 : 0, texNum ? bk.texture! : 0, place(rs), bk.ranges.length);
      }
      const ids = Float64Array.from(g.elements, el => el.id);
      k.step_geom_els(place(ids), ids.length);
      k.step_geom_els_out();
      const e = takeF64(k);
      const n = e[0], rest = e[1], els = e.subarray(2);
      k.step_geom_end();
      const nameOf = (ord: number) => { const el = g.elements[els[ord]]; return el.name || el.typeName || el.categoryName || ''; };   // 物の表示の名前
      const kids: OcctNode[] = Array.from({ length: n }, (_, i) => ({ name: nameOf(i), meshes: [i] }));   // 木は部品ごとに 1 行 (打ち切った後も)
      return takeStepGeom(k, nameOf, { name: '', meshes: [], children: kids }, rest);
    } finally {
      try { for (const [p, n] of held) k.free8(p, n); k.step_geom_free(); } catch { /* 部品が止まった後 (withKernels が起こし直す) */ }
    }
  });
  if (g.textures?.length) out.textures = g.textures;   // 【追加 0.2062】
  return out;
}
