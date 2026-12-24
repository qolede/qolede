// 【追加 0.11972】0.11951 までの src/ios/convert.ts の凍結した写し。直さないこと
// =================================================================================================
// 【追加 0.1128】IfcOpenShell が三角形にした物 1 つを、web-ifc で取った形と同じ置き場・同じ向きの頂点にする (src/ios/worker.ts から呼ぶ)。
//   ・IfcOpenShell は use-world-coords で、ファイルのままの座標 (高さが z、単位は m) を返す。
//   ・web-ifc は高さが y の座標 (x, z, -y) にしてから、原点へ寄せる行列 (GetCoordinationMatrix) を掛け、Qolédé はそれを
//     (x, -z, y) で高さが z に戻している (formats/ifc/ifc-geom)。同じ順に掛けて、web-ifc の形と重なる所に置く。
//   ・面の向きの法線は三角形ごとに求める (頂点を三角形ごとに分ける)。色は面の材料の拡散色、無ければ灰色。
//     透明 (transparency > 0) の三角形は別の部品にする (ifc-geom の Writer が透明と不透明を分けて描くため)。
// 画面の部品を読まない (試験から直に呼ぶ)。
// =================================================================================================

export interface IosMaterial { rgb: number[] | null; transparency: number }
interface IosPart { pos: Float32Array; nrm: Float32Array; rgba: Uint8Array; alpha: boolean }
export interface IosElem { id: number; parts: IosPart[]; tris: number }

const GREY = [0.7, 0.7, 0.7];

/** 高さが z のファイルの座標 (x, y, z) を、web-ifc の寄せ方で Qolédé の座標にする。coord は列の順に 16 個 */
export function iosPlace(coord: ArrayLike<number>, x: number, y: number, z: number): [number, number, number] {
  const ux = x, uy = z, uz = -y;
  const qx = coord[0] * ux + coord[4] * uy + coord[8] * uz + coord[12];
  const qy = coord[1] * ux + coord[5] * uy + coord[9] * uz + coord[13];
  const qz = coord[2] * ux + coord[6] * uy + coord[10] * uz + coord[14];
  return [qx, -qz, qy];
}

/** verts は x, y, z の並び、faces は頂点の番号を 3 つずつ、matIds は三角形ごとの材料の番号 */
export function iosElem(id: number, verts: ArrayLike<number>, faces: ArrayLike<number>, matIds: ArrayLike<number>, mats: IosMaterial[], coord: ArrayLike<number>): IosElem {
  const nT = Math.floor(faces.length / 3);
  const nV = Math.floor(verts.length / 3);
  const placed = new Float64Array(nV * 3);
  for (let v = 0; v < nV; v++) {
    const p = iosPlace(coord, verts[v * 3], verts[v * 3 + 1], verts[v * 3 + 2]);
    placed[v * 3] = p[0]; placed[v * 3 + 1] = p[1]; placed[v * 3 + 2] = p[2];
  }
  const groups = [[] as number[], [] as number[]];   // 不透明・透明の三角形の番号
  for (let t = 0; t < nT; t++) {
    const m = mats[matIds[t] ?? -1];
    groups[m && m.transparency > 0 ? 1 : 0].push(t);
  }
  const parts: IosPart[] = [];
  let tris = 0;
  groups.forEach((list, g) => {
    if (!list.length) return;
    const pos = new Float32Array(list.length * 9), nrm = new Float32Array(list.length * 9), rgba = new Uint8Array(list.length * 12);
    let k = 0;
    for (const t of list) {
      const a = faces[t * 3], b = faces[t * 3 + 1], c = faces[t * 3 + 2];
      if (a >= nV || b >= nV || c >= nV) continue;
      const ax = placed[a * 3], ay = placed[a * 3 + 1], az = placed[a * 3 + 2];
      const ex = placed[b * 3] - ax, ey = placed[b * 3 + 1] - ay, ez = placed[b * 3 + 2] - az;
      const fx = placed[c * 3] - ax, fy = placed[c * 3 + 1] - ay, fz = placed[c * 3 + 2] - az;
      let nx = ey * fz - ez * fy, ny = ez * fx - ex * fz, nz = ex * fy - ey * fx;
      const len = Math.hypot(nx, ny, nz);
      if (!(len > 0)) continue;   // 潰れた三角形は描かない
      nx /= len; ny /= len; nz /= len;
      const m = mats[matIds[t] ?? -1], rgb = m?.rgb && m.rgb.length >= 3 ? m.rgb : GREY;
      const al = Math.round(255 * Math.min(1, Math.max(0, 1 - (m ? m.transparency : 0))));
      for (const v of [a, b, c]) {
        pos[k * 3] = placed[v * 3]; pos[k * 3 + 1] = placed[v * 3 + 1]; pos[k * 3 + 2] = placed[v * 3 + 2];
        nrm[k * 3] = nx; nrm[k * 3 + 1] = ny; nrm[k * 3 + 2] = nz;
        rgba[k * 4] = Math.round(rgb[0] * 255); rgba[k * 4 + 1] = Math.round(rgb[1] * 255); rgba[k * 4 + 2] = Math.round(rgb[2] * 255); rgba[k * 4 + 3] = al;
        k++;
      }
    }
    if (!k) return;
    tris += k / 3;
    parts.push({ pos: pos.slice(0, k * 3), nrm: nrm.slice(0, k * 3), rgba: rgba.slice(0, k * 4), alpha: g === 1 });
  });
  return { id, parts, tris };
}
