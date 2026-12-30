// =================================================================================================
// 【追加 0.1423】glTF の Draco 圧縮 (KHR_draco_mesh_compression) を戻す。3D メッシュの Worker (src/mesh/worker.ts) の中で、Draco の形を
// 開いたときに初めて部品を展開する。属性は glTF の拡張の attributes に書かれた番号 (unique id) で引く。
// 【変更 0.10012】部品を draco3dgltf 1.5.9 (Google の C++ を Emscripten で WASM にしたもの) から、Rust の draco-core 2.6 (Apache-2.0、
// Draco 1.5.9 を純 Rust に写したもの) を組んだ rust/draco に換えた。読み方 (三角形の番号・属性を f32 に広げる・正規化の印のある整数を
// 型の最大値で割る) はすべて部品の中。ここはバイト列を置いて呼び、状態の値を例外にするだけ。前の呼び方 (three.js の DRACOLoader と同じ
// DecodeArrayToMesh → GetTrianglesUInt32Array・GetAttributeDataArrayForAllPoints) と同じ値になることは wasm-draco-10012 で確かめる
// (前の作りは tests/unit/ref/draco-ts.ts に凍結)。Worker の中では Brotli を広げられないので、部品は gzip + base64 (?raw)。
// =================================================================================================
import dracoWasmGz from '../vendor/draco/draco.wasm.gz.b64.txt?raw';
import { unpackGzipBase64 } from '../common/wasm/base64';

interface DracoExports {   // Draco の部品の口
  memory: WebAssembly.Memory;
  alloc(n: number): number;
  decode(n: number, maxPoints: number): number;
  num_faces(): number; num_points(): number;
  indices_ptr(): number; out_ptr(): number;
  attr(uniqueId: number): number;
  normalized(): number;
}

let modPromise: Promise<WebAssembly.Module> | null = null;
function dracoModule(): Promise<WebAssembly.Module> {   // Draco の部品を組み立てたもの (1 度だけ。失敗したら次に組み立て直す)
  if (!modPromise) {
    modPromise = (async () => WebAssembly.compile(await unpackGzipBase64(dracoWasmGz)))();
    modPromise.catch(() => { modPromise = null; });   // 起こせなかったときは覚えず、次の形で起こし直す
  }
  return modPromise;
}
/* 部品 (インスタンス) は使い回す。部品の中で止まった (trap) ときは捨てて、次は起こし直す */
let inst: DracoExports | null = null;
async function dracoInstance(): Promise<DracoExports> {   // Draco の部品 (初めてのときだけ起こす)
  inst ??= (await WebAssembly.instantiate(await dracoModule(), {})).exports as unknown as DracoExports;
  return inst;
}

// 【変更 0.1461】normalized: Draco の属性に「正規化」の印があり、部品が 0〜1 (-1〜1) に直して返したか。
// 部品は、印のある整数の属性を型の最大値で割って返す (Draco の GeometryAttribute::ConvertComponentValue と同じ)。
// 0.1460 までは印を見ず、呼ぶ側 (gltf.ts) がもう一度割ったので、印を付けて書き出した頂点の色 (COLOR_0 の 8 ビット) が黒になった (22 回目のレビューの R1)
interface DracoAttr { data: Float32Array; comps: number; normalized: boolean }
export interface DracoPrim { indices: Uint32Array; attrs: Map<number, DracoAttr> }   // 展開した三角形と属性

/* Draco の塊を戻す。ids: glTF の属性の名前 → Draco の unique id。戻せなければ例外 (呼ぶ側の gltf.ts が知らせに替える) */
export async function decodeDraco(src: Uint8Array, ids: Record<string, number>, maxPoints: number): Promise<DracoPrim> {
  const k = await dracoInstance();
  try {
    const p = k.alloc(src.length) >>> 0;
    if (!p) throw new Error('メモリが足りません');
    new Uint8Array(k.memory.buffer, p, src.length).set(src);
    const st = k.decode(src.length, Math.min(maxPoints, 0xffffffff) >>> 0);
    if (st === 3) throw new Error('Draco の形が大きすぎます');
    if (st === 2) throw new Error('Draco の塊を戻せません: 対応していない作りです');
    if (st !== 0) throw new Error('Draco の塊を戻せません: 壊れているか、途中で切れています');
    const nf = k.num_faces(), np = k.num_points();
    const indices = new Uint32Array(k.memory.buffer, k.indices_ptr() >>> 0, nf * 3).slice();
    const attrs = new Map<number, DracoAttr>();
    for (const id of new Set(Object.values(ids))) {
      if (typeof id !== 'number' || !(id >= 0 && id <= 0xffffffff)) continue;
      const comps = k.attr(id >>> 0);
      if (comps < 0) continue;
      attrs.set(id, { data: new Float32Array(k.memory.buffer, k.out_ptr() >>> 0, np * comps).slice(), comps, normalized: k.normalized() === 1 });
    }
    k.alloc(0);   // 戻した形と入力を放す (部品のメモリーは縮まないが、次の形で使い回す)
    return { indices, attrs };
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError) { inst = null; throw new Error('Draco の塊を戻せません: 壊れているか、途中で切れています'); }
    throw e;
  }
}
