// =================================================================================================
// 【追加 0.1168】3D メッシュ (glTF・GLB・OBJ・STL・FBX・3DS) の読み取り結果 (RvtGeometry。ezpzfile-cad の形) を、
// STEP と同じ形 (occt/convert の StepGeom) にする。StepView (formats/step/step-view) がそのまま木と 3D に出す。
//   ・要素 (element) 1 つを部品 1 つにする。要素の三角形は、材質ごとの入れ物 (bucket) の範囲 (ranges) に散っているので集める。
//   ・色は入れ物の色を面の色 (brep_faces) にして、occt の変換 (convertOcct) に渡す。頂点の並べ方・三角形の上限・木の行の上限は STEP と同じ。
//   ・長さは m で返るので mm にする (StepGeom は mm)。
//   ・【追加 0.2062】貼る画像 (テクスチャー) のある入れ物は、頂点ごとのテクスチャーの座標と面ごとの画像の番号を渡す (convertOcct が画像ごとの束にする)。
// Worker (mesh/worker.ts) の中で動き、試験からも直に呼ぶ。画面の部品を読まない。
// =================================================================================================
import { convertOcct, type OcctMesh, type OcctNode, type StepGeom } from '../occt/convert';
import type { RvtGeometry } from './types';

export function meshToStepGeom(g: RvtGeometry): StepGeom {
  const byEl = new Map<number, { b: number; start: number; count: number }[]>();
  g.buckets.forEach((bk, b) => {
    for (const r of bk.ranges) {
      let a = byEl.get(r.elementId);
      if (!a) byEl.set(r.elementId, a = []);
      a.push({ b, start: r.start, count: r.count });
    }
  });
  const meshes: OcctMesh[] = [];
  const kids: OcctNode[] = [];
  for (const el of g.elements) {
    const rs = byEl.get(el.id);
    if (!rs) continue;
    let nv = 0, ni = 0;
    for (const r of rs) ni += r.count;
    const pos: number[] = [], nor: number[] = [], index = new Uint32Array(ni);
    const faces: { first: number; last: number; color: number[] | null; tex?: number }[] = [];
    // 【追加 0.2062】貼る画像のある入れ物があれば、頂点ごとのテクスチャーの座標 (無い入れ物の頂点は 0, 0) と、面ごとの画像の番号を渡す
    const textured = rs.some(r => g.buckets[r.b].uvs);
    const uv: number[] = [];
    let k = 0;
    for (const r of rs) {
      const bk = g.buckets[r.b];
      const map = new Map<number, number>();
      const first = k / 3;
      for (let i = r.start; i < r.start + r.count; i++) {
        const v = bk.indices[i];
        let w = map.get(v);
        if (w === undefined) {
          w = nv++;
          map.set(v, w);
          pos.push(bk.positions[v * 3] * 1000, bk.positions[v * 3 + 1] * 1000, bk.positions[v * 3 + 2] * 1000);
          nor.push(bk.normals[v * 3] || 0, bk.normals[v * 3 + 1] || 0, bk.normals[v * 3 + 2] || 0);
          if (textured) uv.push(bk.uvs ? bk.uvs[v * 2] : 0, bk.uvs ? bk.uvs[v * 2 + 1] : 0);
        }
        index[k++] = w;
      }
      faces.push({ first, last: k / 3 - 1, color: [...bk.color], ...(bk.uvs && bk.texture !== undefined ? { tex: bk.texture } : {}) });
    }
    const name = el.name || el.typeName || el.categoryName || '';
    meshes.push({
      name, color: faces.length === 1 ? faces[0].color : null, brep_faces: faces.length > 1 || textured ? faces : undefined,
      attributes: { position: { array: pos }, normal: { array: nor }, ...(textured ? { uv: { array: uv } } : {}) }, index: { array: index },
    });
    kids.push({ name, meshes: [meshes.length - 1] });
  }
  const out = convertOcct({ success: true, root: { name: '', meshes: [], children: kids }, meshes });
  if (g.textures?.length) out.textures = g.textures;   // 【追加 0.2062】
  return out;
}
