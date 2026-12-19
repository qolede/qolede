// 【追加 0.11513】0.11512 までの src/occt/convert.ts を凍結した写し (試験 wasm-kernels-11513 が今の convertOcct と比べる)。import の道だけ変えた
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
import { IFC_GEOM_BATCH_VERTS, STEP_TREE_NODES, STEP_TRIS } from '../../../../src/common/limits';
import type { MeshTexture } from '../../../../src/mesh/types';

export const STEP_VERTEX_BYTES = 32;

type Arr = { array: ArrayLike<number> };
export interface OcctMesh {
  name?: string;
  color?: number[] | null;
  brep_faces?: { first: number; last: number; color: number[] | null; tex?: number }[];
  attributes: { position: Arr; normal?: Arr; uv?: Arr };
  index: Arr;
}
export interface OcctNode { name?: string; meshes?: number[]; children?: OcctNode[] }
export interface OcctResult { success: boolean; root?: OcctNode; meshes?: OcctMesh[] }

export interface StepBatch { data: ArrayBuffer; nV: number; idx: Uint32Array; alpha: boolean; uv?: Float32Array; tex?: number }
interface StepPart { ord: number; name: string; tris: number; box: [number, number, number, number, number, number]; color: [number, number, number] | null; faces: number }
export interface StepNode { name: string; meshes: number[]; children: StepNode[] }
export interface StepGeom {
  parts: StepPart[];        // ord の順。形の無かった部品も入れる (tris 0)
  tree: StepNode;
  batches: StepBatch[];
  tris: number;
  rest: number;             // 三角形の上限で読まなかった部品の数
  textures?: MeshTexture[]; // 【追加 0.2062】batches[].tex の番号で引く貼る画像 (3D メッシュだけ)
}

/** 【追加 0.2062】貼る画像ごとの束を作る入れ物 (tex が -1 なら画像の無い面。uv を持たない束になる) */
class TexAcc {
  cap = 1 << 12; nV = 0; nI = 0;
  data = new ArrayBuffer(this.cap * STEP_VERTEX_BYTES); f = new Float32Array(this.data); u = new Uint8Array(this.data);
  uv = new Float32Array(this.cap * 2); idx = new Uint32Array(this.cap * 3);
  tex: number;
  private out: StepBatch[];   // 【変更 0.3751】constructor の引数のプロパティをやめた (erasableSyntaxOnly、K6)
  constructor(tex: number, out: StepBatch[]) { this.tex = tex; this.out = out;}
  flush() {
    if (!this.nV) return;
    this.out.push({ data: this.data.slice(0, this.nV * STEP_VERTEX_BYTES), nV: this.nV, idx: this.idx.slice(0, this.nI), alpha: false,
      ...(this.tex >= 0 ? { uv: this.uv.slice(0, this.nV * 2), tex: this.tex } : {}) });
    this.nV = 0; this.nI = 0;
  }
  /** 頂点を v 個・番号を i 個足せるようにする。束の頂点の上限を超えるなら先に書き出す (true を返す: 頂点の番号の対応は捨てる) */
  room(v: number, i: number): boolean {
    let flushed = false;
    if (this.nV && this.nV + v > IFC_GEOM_BATCH_VERTS) { this.flush(); flushed = true; }
    if (this.nV + v > this.cap) {
      this.cap = Math.max(this.cap * 2, this.nV + v);
      const d = new ArrayBuffer(this.cap * STEP_VERTEX_BYTES);
      new Uint8Array(d).set(this.u.subarray(0, this.nV * STEP_VERTEX_BYTES));
      this.data = d; this.f = new Float32Array(d); this.u = new Uint8Array(d);
      const w = new Float32Array(this.cap * 2); w.set(this.uv.subarray(0, this.nV * 2)); this.uv = w;
    }
    if (this.nI + i > this.idx.length) { const x = new Uint32Array(Math.max(this.idx.length * 2, this.nI + i)); x.set(this.idx.subarray(0, this.nI)); this.idx = x; }
    return flushed;
  }
}

const STEP_DEFAULT_RGB: [number, number, number] = [0.72, 0.74, 0.78];
// 色の並びの頭の 3 つが数なら [R, G, B]、そうでなければ null
const rgbOf = (c: number[] | null | undefined): [number, number, number] | null =>
  Array.isArray(c) && c.length >= 3 && c.slice(0, 3).every(v => typeof v === 'number' && Number.isFinite(v)) ? [c[0], c[1], c[2]] : null;
// 真っ黒 (多くの CAD の既定の書き出し) は背景や陰と見分けられないので、暗い灰色まで持ち上げる
const lift = (v: number) => Math.round(Math.max(0.16, Math.min(1, v)) * 255);

// OCCT (STEP・IGES など) の三角形を STEP の表示の形 (部品・バッチ) にする
export function convertOcct(res: OcctResult): StepGeom {
  const meshes = res.meshes || [];
  const parts: StepPart[] = [];
  const batches: StepBatch[] = [];
  let tris = 0, rest = 0;
  let cap = 1 << 14, data = new ArrayBuffer(cap * STEP_VERTEX_BYTES), f = new Float32Array(data), u = new Uint8Array(data);
  let idx = new Uint32Array(cap * 3), nV = 0, nI = 0;
  const texAcc = new Map<number, TexAcc>();   // 【追加 0.2062】
  const flush = () => {
    if (!nV) return;
    batches.push({ data: data.slice(0, nV * STEP_VERTEX_BYTES), nV, idx: idx.slice(0, nI), alpha: false });
    nV = 0; nI = 0;
  };
  const room = (v: number, i: number) => {
    if (nV && nV + v > IFC_GEOM_BATCH_VERTS) flush();
    if (nV + v > cap) {
      cap = Math.max(cap * 2, nV + v);
      const d = new ArrayBuffer(cap * STEP_VERTEX_BYTES);
      new Uint8Array(d).set(u.subarray(0, nV * STEP_VERTEX_BYTES));
      data = d; f = new Float32Array(d); u = new Uint8Array(d);
    }
    if (nI + i > idx.length) { const x = new Uint32Array(Math.max(idx.length * 2, nI + i)); x.set(idx.subarray(0, nI)); idx = x; }
  };
  for (let ord = 0; ord < meshes.length; ord++) {
    const m = meshes[ord];
    const color = rgbOf(m.color);
    const part: StepPart = { ord, name: m.name || '', tris: 0, box: [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity], color, faces: (m.brep_faces || []).length };
    parts.push(part);
    const pos = m.attributes?.position ? m.attributes.position.array : null;
    const ix = m.index ? m.index.array : null;
    if (!pos || !ix) continue;
    const nv = Math.floor(pos.length / 3), ni = ix.length - ix.length % 3;
    if (!nv || !ni) continue;
    if (tris + ni / 3 > STEP_TRIS) { rest = meshes.length - ord; parts.pop(); break; }
    const nor = m.attributes.normal && m.attributes.normal.array.length >= nv * 3 ? m.attributes.normal.array : null;
    const uvs = m.attributes.uv && m.attributes.uv.array.length >= nv * 2 ? m.attributes.uv.array : null;
    if (uvs && m.brep_faces?.some(fc => typeof fc.tex === 'number')) {   // 【追加 0.2062】貼る画像のある部品
      const box = part.box;
      for (const fc of m.brep_faces) {
        const tk = typeof fc.tex === 'number' && fc.tex >= 0 ? fc.tex : -1;
        let a = texAcc.get(tk);
        if (!a) texAcc.set(tk, a = new TexAcc(tk, batches));
        const c = rgbOf(fc.color) || color || STEP_DEFAULT_RGB;
        const cr = lift(c[0]), cg = lift(c[1]), cb = lift(c[2]);
        let map = new Map<number, number>();
        const lo = Math.max(0, fc.first | 0), hi = Math.min(ni / 3 - 1, fc.last | 0);
        for (let t = lo; t <= hi; t++) {
          const i0 = ix[t * 3], i1 = ix[t * 3 + 1], i2 = ix[t * 3 + 2];
          if (!(i0 < nv && i1 < nv && i2 < nv)) continue;
          if (a.room(3, 3)) map = new Map();
          for (const v of [i0, i1, i2]) {
            let w = map.get(v);
            if (w === undefined) {
              w = a.nV++;
              map.set(v, w);
              const o = w * 8, b = w * STEP_VERTEX_BYTES + 24;
              const x = +pos[v * 3], y = +pos[v * 3 + 1], z = +pos[v * 3 + 2];
              a.f[o] = x; a.f[o + 1] = y; a.f[o + 2] = z;
              if (nor) { a.f[o + 3] = nor[v * 3]; a.f[o + 4] = nor[v * 3 + 1]; a.f[o + 5] = nor[v * 3 + 2]; } else { a.f[o + 3] = 0; a.f[o + 4] = 0; a.f[o + 5] = 0; }
              a.u[b] = cr; a.u[b + 1] = cg; a.u[b + 2] = cb; a.u[b + 3] = 255;
              a.f[o + 7] = ord;
              a.uv[w * 2] = +uvs[v * 2]; a.uv[w * 2 + 1] = +uvs[v * 2 + 1];
              if (x < box[0]) box[0] = x; if (y < box[1]) box[1] = y; if (z < box[2]) box[2] = z;
              if (x > box[3]) box[3] = x; if (y > box[4]) box[4] = y; if (z > box[5]) box[5] = z;
            }
            a.idx[a.nI++] = w;
          }
        }
      }
      part.tris = ni / 3;
      tris += ni / 3;
      continue;
    }
    room(nv, ni);
    const base = nV, box = part.box;
    // 頂点ごとの色 (面の色で塗り分ける。面に入らない頂点は部品の色)
    const col = new Uint8Array(nv * 3);
    const c0 = color || STEP_DEFAULT_RGB;
    for (let v = 0; v < nv; v++) { col[v * 3] = lift(c0[0]); col[v * 3 + 1] = lift(c0[1]); col[v * 3 + 2] = lift(c0[2]); }
    for (const fc of m.brep_faces || []) {
      const c = rgbOf(fc.color);
      if (!c) continue;
      const a = Math.max(0, fc.first | 0), b = Math.min(ni / 3 - 1, fc.last | 0);
      for (let t = a; t <= b; t++) for (let k = 0; k < 3; k++) {
        const v = ix[t * 3 + k];
        if (v < nv) { col[v * 3] = lift(c[0]); col[v * 3 + 1] = lift(c[1]); col[v * 3 + 2] = lift(c[2]); }
      }
    }
    for (let v = 0; v < nv; v++) {
      const o = (base + v) * 8, b = (base + v) * STEP_VERTEX_BYTES + 24;
      const x = +pos[v * 3], y = +pos[v * 3 + 1], z = +pos[v * 3 + 2];
      f[o] = x; f[o + 1] = y; f[o + 2] = z;
      if (nor) { f[o + 3] = nor[v * 3]; f[o + 4] = nor[v * 3 + 1]; f[o + 5] = nor[v * 3 + 2]; } else { f[o + 3] = 0; f[o + 4] = 0; f[o + 5] = 0; }
      u[b] = col[v * 3]; u[b + 1] = col[v * 3 + 1]; u[b + 2] = col[v * 3 + 2]; u[b + 3] = 255;
      f[o + 7] = ord;
      if (x < box[0]) box[0] = x; if (y < box[1]) box[1] = y; if (z < box[2]) box[2] = z;
      if (x > box[3]) box[3] = x; if (y > box[4]) box[4] = y; if (z > box[5]) box[5] = z;
    }
    let bad = 0;
    for (let k = 0; k < ni; k++) { const v = ix[k]; idx[nI + k] = v < nv ? base + v : (bad++, base); }
    nI += ni; nV += nv;
    part.tris = ni / 3;
    tris += ni / 3;
  }
  flush();
  for (const a of texAcc.values()) a.flush();   // 【追加 0.2062】
  const ok = new Set(parts.filter(p => p.tris > 0).map(p => p.ord));
  return { parts, tree: nodeOf(res.root || { meshes: meshes.map((_, i) => i) }, ok, { n: 0 }), batches, tris, rest };
}

// 木の行の数に上限を設ける (壊れた組み立てで、同じ部品が何十万回も並ぶことがある)
function nodeOf(n: OcctNode, ok: Set<number>, cnt: { n: number }): StepNode {
  cnt.n++;
  const kids: StepNode[] = [];
  for (const c of n.children || []) { if (cnt.n >= STEP_TREE_NODES) break; kids.push(nodeOf(c, ok, cnt)); }
  return { name: n.name || '', meshes: (n.meshes || []).filter(i => ok.has(i)), children: kids };
}
