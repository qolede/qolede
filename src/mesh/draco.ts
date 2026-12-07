// =================================================================================================
// 【追加 0.1423】glTF の Draco 圧縮 (KHR_draco_mesh_compression) を戻す。部品は draco3dgltf 1.5.9 (Apache-2.0、Google) の glTF 向けの
// 復号だけの版を src/vendor/draco に gzip + base64 で置いたもの (作り方 tools/draco-pack.mjs、使用許諾 23-draco-note.html)。
// 3D メッシュの Worker (src/mesh/worker.ts) の中で、Draco の形を開いたときに初めて展開する。
// 呼び方は three.js の DRACOLoader (MIT) と同じ: DecodeArrayToMesh → GetTrianglesUInt32Array (三角形の番号) と
// GetAttributeDataArrayForAllPoints (属性。量子化は部品が戻す)。属性は glTF の拡張の attributes に書かれた番号 (unique id) で引く。
// =================================================================================================
import dracoGlueGz from '../vendor/draco/draco.glue.gz.b64.txt?raw';
import dracoWasmGz from '../vendor/draco/draco.wasm.gz.b64.txt?raw';
import { base64ToBytes } from '../common/base64';
import { bundled, bundledDataUrl, importBundled, startEmscripten } from '../common/bundled-code';

/* eslint-disable @typescript-eslint/no-explicit-any */
type DracoMod = any;
type Factory = (o: object) => Promise<DracoMod>;

const unpack = async (b64: string): Promise<Uint8Array<ArrayBuffer>> => {
  const gz = base64ToBytes(b64);
  return new Uint8Array(await new Response(new Blob([gz]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
};
let testFactory: Factory | null = null;
/** 試験 (Node) だけ: 接続部は Node の中では require を使うので、npm の draco3dgltf の口を渡す */
export function setDracoFactoryForTest(f: Factory | null) { testFactory = f; modPromise = null; }

let modPromise: Promise<DracoMod> | null = null;
function dracoMod(): Promise<DracoMod> {
  if (!modPromise) {
    modPromise = (async () => {
      if (testFactory) return testFactory({});
      const g = await unpack(dracoGlueGz);
      const m = await importBundled(bundledDataUrl(bundled(new TextDecoder().decode(g))));
      return startEmscripten(m.default as Factory, await unpack(dracoWasmGz), {});
    })();
    modPromise.catch(() => { modPromise = null; });
  }
  return modPromise;
}

// 【変更 0.1461】normalized: Draco の属性に「正規化」の印があり、部品が 0〜1 (-1〜1) に直して返したか。
// GetAttributeDataArrayForAllPoints は、印のある整数の属性を浮動小数で取ると、最大値で割って返す (Draco の GeometryAttribute::ConvertComponentValue)。
// 0.1460 までは印を見ず、呼ぶ側 (gltf.ts) がもう一度割ったので、印を付けて書き出した頂点の色 (COLOR_0 の 8 ビット) が黒になった (22 回目のレビューの R1)
export interface DracoAttr { data: Float32Array; comps: number; normalized: boolean }
export interface DracoPrim { indices: Uint32Array; attrs: Map<number, DracoAttr> }

/** Draco の塊を戻す。ids: glTF の属性の名前 → Draco の unique id。戻せなければ例外 */
export async function decodeDraco(src: Uint8Array, ids: Record<string, number>, maxPoints: number): Promise<DracoPrim> {
  const M = await dracoMod();
  const dec = new M.Decoder();
  const mesh = new M.Mesh();
  try {
    const st = dec.DecodeArrayToMesh(src, src.length, mesh);
    if (!st.ok() || mesh.ptr === 0) throw new Error('Draco の塊を戻せません: ' + st.error_msg());
    const nf = mesh.num_faces(), np = mesh.num_points();
    if (np > maxPoints || nf * 3 > maxPoints * 6) throw new Error('Draco の形が大きすぎます (点 ' + np + ')');
    const ib = nf * 3 * 4;
    const ip = M._malloc(ib);
    let indices: Uint32Array;
    try {
      dec.GetTrianglesUInt32Array(mesh, ib, ip);
      indices = new Uint32Array(M.HEAPU32.buffer, ip, nf * 3).slice();
    } finally { M._free(ip); }
    const attrs = new Map<number, DracoAttr>();
    for (const id of new Set(Object.values(ids))) {
      if (typeof id !== 'number') continue;
      const at = dec.GetAttributeByUniqueId(mesh, id);
      if (!at || at.ptr === 0) continue;
      const comps = at.num_components();
      const n = np * comps, bytes = n * 4;
      const p = M._malloc(bytes);
      try {
        dec.GetAttributeDataArrayForAllPoints(mesh, at, M.DT_FLOAT32, bytes, p);
        attrs.set(id, { data: new Float32Array(M.HEAPF32.buffer, p, n).slice(), comps, normalized: !!at.normalized() });
      } finally { M._free(p); }
    }
    return { indices, attrs };
  } finally {
    M.destroy(mesh);
    M.destroy(dec);
  }
}
