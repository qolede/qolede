// =================================================================================================
// 【追加 0.1128】IfcOpenShell が三角形にした物 1 つを、web-ifc で取った形と同じ置き場・同じ向きの頂点にする (src/ios/worker.ts から呼ぶ)。
//   ・IfcOpenShell は use-world-coords で、ファイルのままの座標 (高さが z、単位は m) を返す。
//   ・web-ifc は高さが y の座標 (x, z, -y) にしてから、原点へ寄せる行列 (GetCoordinationMatrix) を掛け、Qolédé はそれを
//     (x, -z, y) で高さが z に戻している (formats/ifc/ifc-geom)。同じ順に掛けて、web-ifc の形と重なる所に置く。
//   ・面の向きの法線は三角形ごとに求める (頂点を三角形ごとに分ける)。色は面の材料の拡散色、無ければ灰色。
//     透明 (transparency > 0) の三角形は別の部品にする (ifc-geom の Writer が透明と不透明を分けて描くため)。
// 画面の部品を読まない (試験から直に呼ぶ)。
// =================================================================================================

// 【変更 0.11972】計算は rust/kernels の view_calc.rs の ios_place・ios_elem (0.11971 までの TypeScript は tests/unit/ref/view-11972/ios-convert.ts)
import { f64Bytes, takeF64, takeResult, withKernels } from '../common/wasm/kernels';

export interface IosMaterial { rgb: number[] | null; transparency: number }   // IfcOpenShell の材質 (色と透け具合)
interface IosPart { pos: Float32Array; nrm: Float32Array; rgba: Uint8Array; alpha: boolean }   // 三角形のまとまり 1 つ
export interface IosElem { id: number; parts: IosPart[]; tris: number }   // 物 1 つの形

/* 高さが z のファイルの座標 (x, y, z) を、web-ifc の寄せ方で Qolédé の座標にする。coord は列の順に 16 個 */
export function iosPlace(coord: ArrayLike<number>, x: number, y: number, z: number): [number, number, number] {
  return withKernels((k, put) => { k.ios_place(put(f64Bytes(coord)).ptr, x, y, z); const r = takeF64(k); return [r[0], r[1], r[2]]; });
}

/* verts は x, y, z の並び、faces は頂点の番号を 3 つずつ、matIds は三角形ごとの材料の番号 */
export function iosElem(id: number, verts: ArrayLike<number>, faces: ArrayLike<number>, matIds: ArrayLike<number>, mats: IosMaterial[], coord: ArrayLike<number>): IosElem {
  const nT = Math.floor(faces.length / 3), nV = Math.floor(verts.length / 3);
  return withKernels((k, put) => {
    const mi = Int32Array.from({ length: nT }, (_, t) => matIds[t] ?? -1);
    // 材料ごとに [r, g, b, 透明さ, 色があるか]。色が無ければ灰色
    const mt = mats.flatMap(m => m.rgb && m.rgb.length >= 3 ? [m.rgb[0], m.rgb[1], m.rgb[2], m.transparency, 1] : [0, 0, 0, m.transparency, 0]);
    k.ios_elem(put(f64Bytes(verts)).ptr, nV, put(new Uint8Array(Uint32Array.from(faces).buffer)).ptr, nT, put(new Uint8Array(mi.buffer)).ptr,
      put(f64Bytes(mt)).ptr, mats.length, put(f64Bytes(coord)).ptr);
    const n = takeF64(k), b = takeResult(k).buffer as ArrayBuffer;   // n = [不透明, 透明] の頂点の数
    const parts: IosPart[] = [];
    let at = 0;
    n.forEach((nv, g) => {
      if (!nv) return;
      parts.push({ pos: new Float32Array(b.slice(at, at + nv * 12)), nrm: new Float32Array(b.slice(at + nv * 12, at + nv * 24)), rgba: new Uint8Array(b.slice(at + nv * 24, at + nv * 28)), alpha: g === 1 });
      at += nv * 28;
    });
    return { id, parts, tris: (n[0] + n[1]) / 3 };
  });
}
