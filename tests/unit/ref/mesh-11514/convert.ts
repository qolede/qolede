// 【追加 0.11514】0.11513 までの src/mesh/convert.ts を凍結した写し (試験 wasm-kernels-11514 が今の meshToStepGeom と比べる)。import の道だけ変えた (convertOcct も凍結した 0.11512 の TypeScript)
// =================================================================================================
// 【追加 0.1168】3D メッシュ (glTF・GLB・OBJ・STL・FBX・3DS) の読み取り結果 (RvtGeometry。ezpzfile-cad の形) を、
// STEP と同じ形 (occt/convert の StepGeom) にする。StepView (formats/step/step-view) がそのまま木と 3D に出す。
//   ・要素 (element) 1 つを部品 1 つにする。要素の三角形は、材質ごとの入れ物 (bucket) の範囲 (ranges) に散っているので集める。
//   ・色は入れ物の色を面の色 (brep_faces) にして、occt の変換 (convertOcct) に渡す。頂点の並べ方・三角形の上限・木の行の上限は STEP と同じ。
//   ・長さは m で返るので mm にする (StepGeom は mm)。
//   ・【追加 0.2062】貼る画像 (テクスチャー) のある入れ物は、頂点ごとのテクスチャーの座標と面ごとの画像の番号を渡す (convertOcct が画像ごとの束にする)。
// Worker (mesh/worker.ts) の中で動き、試験からも直に呼ぶ。画面の部品を読まない。
// =================================================================================================
import { convertOcct, type OcctMesh, type OcctNode, type StepGeom } from '../occt-11513/convert';
import type { RvtGeometry } from '../../../../src/mesh/types';

// メッシュの形 (RvtGeometry) を STEP の表示と同じ形 (部品・バッチ) にする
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
  // 【変更 0.5421】入れ物の頂点の番号 → 部品の頂点の番号の対応を Map でなく番号の表 (stamp が今の範囲の印) で引き、位置・法線・
  //   テクスチャーの座標を数の配列 (number[]) に 1 つずつ足さずに Float64Array に書く (速さ 1 回目)。三角形 98 万の OBJ で 0.7 秒かかっていた。
  //   値は同じ (どちらも倍精度の数。法線の || 0 も同じ)
  let maxV = 0;
  for (const bk of g.buckets) maxV = Math.max(maxV, Math.floor(bk.positions.length / 3));
  const stamp = new Int32Array(maxV), slot = new Int32Array(maxV);
  let gen = 0;
  for (const el of g.elements) {
    const rs = byEl.get(el.id);
    if (!rs) continue;
    let nv = 0, ni = 0;
    for (const r of rs) ni += r.count;
    // 頂点は多くても番号の数まで。書いた所までを subarray で渡す
    const posA = new Float64Array(ni * 3), norA = new Float64Array(ni * 3), index = new Uint32Array(ni);
    const faces: { first: number; last: number; color: number[] | null; tex?: number }[] = [];
    // 【追加 0.2062】貼る画像のある入れ物があれば、頂点ごとのテクスチャーの座標 (無い入れ物の頂点は 0, 0) と、面ごとの画像の番号を渡す
    const textured = rs.some(r => g.buckets[r.b].uvs);
    const uvA = textured ? new Float64Array(ni * 2) : null;
    let k = 0;
    for (const r of rs) {
      const bk = g.buckets[r.b];
      const P = bk.positions, N = bk.normals, U = bk.uvs, bnv = Math.floor(P.length / 3);
      if (++gen === 0x7fffffff) { stamp.fill(0); gen = 1; }
      const outside = new Map<number, number>();   // 範囲の外の番号 (今の読み手は作らないが、前と同じく 1 つの頂点にまとめる)
      const first = k / 3;
      for (let i = r.start; i < r.start + r.count; i++) {
        const v = bk.indices[i];
        let w: number;
        const known = v < bnv ? (stamp[v] === gen ? slot[v] : -1) : outside.get(v) ?? -1;
        if (known >= 0) w = known;
        else {
          w = nv++;
          if (v < bnv) { stamp[v] = gen; slot[v] = w; } else outside.set(v, w);
          posA[w * 3] = P[v * 3] * 1000; posA[w * 3 + 1] = P[v * 3 + 1] * 1000; posA[w * 3 + 2] = P[v * 3 + 2] * 1000;
          norA[w * 3] = N[v * 3] || 0; norA[w * 3 + 1] = N[v * 3 + 1] || 0; norA[w * 3 + 2] = N[v * 3 + 2] || 0;
          if (uvA) { uvA[w * 2] = U ? U[v * 2] : 0; uvA[w * 2 + 1] = U ? U[v * 2 + 1] : 0; }
        }
        index[k++] = w;
      }
      faces.push({ first, last: k / 3 - 1, color: [...bk.color], ...(bk.uvs && bk.texture !== undefined ? { tex: bk.texture } : {}) });
    }
    const pos = posA.subarray(0, nv * 3), nor = norA.subarray(0, nv * 3), uv = uvA ? uvA.subarray(0, nv * 2) : null;
    const name = el.name || el.typeName || el.categoryName || '';
    meshes.push({
      name, color: faces.length === 1 ? faces[0].color : null, brep_faces: faces.length > 1 || textured ? faces : undefined,
      attributes: { position: { array: pos }, normal: { array: nor }, ...(uv ? { uv: { array: uv } } : {}) }, index: { array: index },
    });
    kids.push({ name, meshes: [meshes.length - 1] });
  }
  const out = convertOcct({ success: true, root: { name: '', meshes: [], children: kids }, meshes });
  if (g.textures?.length) out.textures = g.textures;   // 【追加 0.2062】
  return out;
}
