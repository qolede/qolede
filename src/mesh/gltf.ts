/*! 【追加 0.1168】ezpzfile-cad 0.1.0 (MIT、Copyright (c) 2026 EZPZ File、https://github.com/ezpzfile/ezpzfile-cad) の src/cad/mesh/gltf.ts を写した。 */
// Qolede で変えた所: 知らせ・誤りの文を日本語に、import の .ts を外した。コメントを日本語に (0.6171)。【変更 0.1168】の印の所 (OBJ の材質のファイル・glTF の別のファイル)。
// glTF 2.0 の読み取り (データ URI を埋めた .gltf の JSON と .glb)。ほかのコードを見ずに、
// Khronos の glTF 2.0 の仕様書 (https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html) と
// 拡張の仕様書 https://github.com/KhronosGroup/glTF/tree/main/extensions (文だけ) から書いた。
// glTF は Y が上でメートル。Z が上に直す。
//
// 【変更 0.10981】JSON の読み・GLB の入れ物・バッファー (data URI・別のファイル)・bufferView・accessor・材質と貼る画像・場面と節の木・
//   GPU の並べ・Draco の結果の当てはめ・情報は部品 (rust/kernels の gltf_read.rs と gltf.rs)。ここは返った手順で形を作るだけ。
//   meshopt の復号 (meshoptimizer) と Draco の復号 (draco.ts) は JS の部品のまま (meshopt は部品から同期に呼ばれる)。
//   前の TypeScript が JSON の型の違う値で英語の TypeError になった所は「JSON の作りが読めません」で止める。
//   0.10980 までの TypeScript は tests/unit/ref/mesh-10981/gltf.ts (試験 wasm-kernels-10981 が比べる)
import { MESH_TRIS } from '../common/limits';   // 【追加 0.1281】
import { MeshoptDecoder } from 'meshoptimizer/decoder';   // 【追加 0.1422】meshoptimizer 1.3.0 (MIT) の復号 (WebAssembly を中に持つ 29 KB)
import { decodeDraco } from './draco';   // 【追加 0.1423】
import { DEFAULT_GREY, GeomBuilder, MeshError, type MatSpec, type MeshResult, type Progress } from './common';
import type { MeshTexture } from './types';
import { openKernels, setGltfMeshopt, takeResult, withKernels, type KernelsExports } from '../common/wasm/kernels';

export function sniffGltf(bytes: Uint8Array): boolean {   // 中身が glTF・GLB か (頭の 1 MB で見る)
  return withKernels((k, put) => { const d = put(bytes.subarray(0, 1 << 20)); return k.gltf_sniff(d.ptr, d.len, bytes.length) === 1; });
}

type Raw = unknown;   // JSON の値そのまま (名前など)
type Num = number | string;   // 有限でない数は "NaN" などの文字
type Op = ['w', string, string | null]   // 部品の返す手順 1 つ (頭の文字が種類)
  | ['t', number, number, Raw, Raw, number, number, Raw, number, number, Raw]
  | ['s', number, Raw, Num[], string, number, Raw, number, number, Num, number, Num, number, number]
  | ['e', Raw, string, Raw, Raw, string | null]
  | ['b', string, number, number, Num[], string | null]
  | ['m', number, number, number, number, number, number, number]
  | ['l', number, number] | ['p', Num];
/* JSON の値そのまま。部品は ±Infinity を {"\u0000n": ±1} で書く */
// 0, 1, 2, … の番号 (Uint32Array.from に関数を渡すより 15 倍ほど速い)
const sequence = (n: number) => { const a = new Uint32Array(n); for (let i = 0; i < n; i++) a[i] = i; return a; };
const jv = (v: Raw): Raw => {
  if (Array.isArray(v)) return v.map(jv);
  if (v && typeof v === 'object') {
    const e = Object.entries(v);
    if (e.length === 1 && e[0][0] === '\u0000n') return e[0][1] === 1 ? Infinity : -Infinity;
    return Object.fromEntries(e.map(([k, x]) => [k, jv(x)]));
  }
  return v;
};
const MODES = ['ATTRIBUTES', 'TRIANGLES', 'INDICES'];
const json = <T>(k: KernelsExports): T => JSON.parse(new TextDecoder().decode(takeResult(k))) as T;   // 部品の答えの JSON
const corrupt = () => new MeshError('corrupt', 'glTF の JSON の作りが読めません (思っていたのと違う種類の値があります)');   // glTF の作りが読めないときの誤り
type Err = { e?: ['m', string, string] | ['t'] };   // 部品の返す誤り
const fail = (r: Err): never => { const e = r.e!; throw e[0] === 't' ? corrupt() : new MeshError(e[1] as never, e[2]); };   // 部品の誤りを投げる

/* 【変更 0.1168】externals: 別のファイルのデータ (.bin)。uri (decodeURIComponent した名前) → 中身。Qolede が同じフォルダから探して渡す */
export async function readGltf(bytes: Uint8Array, onProgress?: Progress, externals?: Record<string, Uint8Array> | null): Promise<MeshResult> {
  const t0 = Date.now();
  const k = openKernels();   // glTF を 1 つ読むごとに起こす (ファイルのバイトは読み終わるまで部品の中に置く)
  const place = (b: Uint8Array): number => { const p = k.alloc8(b.length) >>> 0; new Uint8Array(k.memory.buffer, p, b.length).set(b); return p; };   // バイト列を部品のメモリーに置く
  if (externals) for (const [name, data] of Object.entries(externals)) {
    const np = k.alloc8(name.length * 2) >>> 0;
    const nv = new Uint16Array(k.memory.buffer, np, name.length);
    for (let i = 0; i < name.length; i++) nv[i] = name.charCodeAt(i);
    k.gltf_ext(np, name.length, place(data), data.length);
  }
  k.gltf_open(place(bytes), bytes.length);
  const r = json<Err & { w: Op[]; mo: number }>(k);
  if (r.e) fail(r);
  const gb = new GeomBuilder();
  onProgress?.('json', 0.05);
  // 置き場の値を JS の型付き配列に写す (同じ番号は 1 度だけ)
  const arrs = new Map<number, Float32Array | Uint32Array | Float64Array | Uint8Array>();
  const arr = (id: number) => {   // 番号の並びを写して取り出す (覚えておく)
    let a = arrs.get(id);
    if (a) return a;
    const p = k.gltf_arr_ptr(id) >>> 0, n = k.gltf_arr_len(id) >>> 0, kind = k.gltf_arr_kind(id);
    const m = k.memory.buffer;
    a = kind === 0 ? new Float32Array(m, p, n).slice() : kind === 1 ? new Uint32Array(m, p, n).slice() : kind === 2 ? new Float64Array(m, p, n).slice() : new Uint8Array(m, p, n).slice();
    arrs.set(id, a);
    return a;
  };
  const textures: MeshTexture[] = [], specs: MatSpec[] = [], els: number[] = [];
  let bucket = 0;
  const N = (x: Num) => Number(x);   // 文字で来た数も数に
  const replay = (ops: Op[]) => {   // 部品が書いた指図を順に行う (知らせ・材質・形など)
    for (const op of ops) {
      switch (op[0]) {
        case 'w': gb.warn(op[1], op[2] ?? undefined); break;
        case 't': {
          const [, id, hasWrap, ws, wt, cut, hasName, name, bid, hasMime, mime] = op;
          textures[id] = { ...(hasWrap ? { wrap: [jv(ws), jv(wt)] as [number, number] } : {}), ...(cut ? { cut: true } : {}), ...(hasName ? { name: jv(name) as string } : {}),
            ...(bid >= 0 ? { bytes: arr(bid) as Uint8Array } : {}), ...(hasMime ? { mime: jv(mime) as string } : {}) };
          break;
        }
        case 's': {
          const [, i, name, col, schema, hasTn, tn, ti, hasOp, opv, hasR, rv, hasM, mv] = op;
          const s: MatSpec = { name: jv(name) as string, color: col.map(N) as [number, number, number], schema, textureName: hasTn ? jv(tn) as string : undefined };
          if (ti >= 0) s.texture = textures[ti];
          if (hasOp) s.opacity = N(opv);
          if (hasR) s.roughness = N(rv);
          if (hasM) s.metallic = mv === 1;
          specs[i] = s;
          break;
        }
        case 'e': els.push(gb.element({ name: jv(op[1]) as string, className: op[2], categoryName: jv(op[3]) as string, typeName: jv(op[4]) as string | null, familyName: op[5] })); break;
        case 'b': {
          const [, key, kind, i, vc, name] = op;
          const color = vc.map(N) as [number, number, number];
          bucket = kind === 0 ? gb.bucket(key, { name: 'default', color: DEFAULT_GREY, schema: 'glTF default material' })
            : kind === 1 ? gb.bucket(key, { name: 'vertex colours', color, schema: 'glTF COLOR_0 (average)' })
            : kind === 2 ? gb.bucket(key, specs[i]) : gb.bucket(key, { ...specs[i], color, name: name! });
          break;
        }
        case 'm': {
          const [, el, p, n, ix, iota, w, uv] = op;
          const idx = ix >= 0 ? arr(ix) : iota >= 0 ? sequence(iota) : null;
          gb.addMesh(els[el], bucket, arr(p), n >= 0 ? arr(n) : null, idx, arr(w) as Float64Array, uv >= 0 ? arr(uv) : null);
          break;
        }
        case 'l': gb.addLines(arr(op[1]), arr(op[2]) as Float64Array); break;
        case 'p': onProgress?.('meshes', N(op[1])); break;
      }
    }
  };
  // 【追加 0.1422】meshopt (EXT_meshopt_compression・KHR_meshopt_compression) の bufferView は部品がここを呼んで戻す
  const meshopt = (o: number, count: number, stride: number, sp: number, sl: number, mode: number, fp: number, fl: number): number => {
    const m = k.memory.buffer;
    const fu = new Uint16Array(m, fp, fl);
    let filter = '';
    for (let i = 0; i < fl; i += 0x2000) filter += String.fromCharCode(...fu.subarray(i, i + 0x2000));
    try { MeshoptDecoder.decodeGltfBuffer(new Uint8Array(m, o, count * stride), count, stride, new Uint8Array(m, sp, sl), MODES[mode] as never, filter as never); return 1; }
    catch { return 0; }
  };
  const step = <T>(f: () => T): T => { setGltfMeshopt(meshopt); try { return f(); } finally { setGltfMeshopt(null); } };   // meshopt の復号を入れている間だけ f を行う
  try {
    replay(r.w);
    if (r.mo) {
      try { await MeshoptDecoder.ready; } catch { gb.warn('meshopt の復号の部品を用意できませんでした'); }
    }
    if (!step(() => k.gltf_mats(MeshoptDecoder.supported ? 1 : 0))) fail(json<Err>(k));
    replay(json<Op[]>(k));
    // 【追加 0.1423】Draco で圧縮した形は、描く前に戻して部品に渡す (部品が属性・番号の accessor の読み取り結果に入れる)
    for (;;) {
      const st = step(() => k.gltf_draco_next());
      if (st < 0) break;
      if (st === 2) fail(json<Err>(k));
      const job = json<{ w: Op[]; ids: number[] }>(k);
      replay(job.w);
      if (st === 0) continue;
      const src = new Uint8Array(k.memory.buffer, k.gltf_draco_ptr() >>> 0, k.gltf_draco_len() >>> 0).slice();
      let d: Awaited<ReturnType<typeof decodeDraco>>;
      try { d = await decodeDraco(src, Object.fromEntries(job.ids.map((v, i) => [String(i), v])), MESH_TRIS * 3); }
      catch (e) { k.gltf_draco_fail(); gb.warn(`Draco の形を戻せませんでした (${e instanceof Error ? e.message : String(e)})`, 'draco-fail'); continue; }
      job.ids.forEach((id, j) => {
        const got = d.attrs.get(id);
        if (!got) return;
        const p = place(new Uint8Array(got.data.buffer, got.data.byteOffset, got.data.byteLength));
        k.gltf_draco_attr(j, p, got.data.length, got.comps, got.normalized ? 1 : 0);
      });
      k.gltf_draco_idx(place(new Uint8Array(d.indices.buffer, d.indices.byteOffset, d.indices.byteLength)), d.indices.length);
      if (!k.gltf_draco_end()) fail(json<Err>(k));
      replay(json<Op[]>(k));
    }
    if (!step(() => k.gltf_walk())) fail(json<Err>(k));
    replay(json<Op[]>(k));
    if (!k.gltf_end()) fail(json<Err>(k));
    const end = json<{ glb: number; gen: Raw; ver: string; hasNodes: number; nodes: Raw; meshes: number; materials: number; used: string | null; inst: Num; copyright: string | null; skipped: number }>(k);
    if (end.skipped && gb.triangles === 0) gb.warn('形がすべて Draco で圧縮されていて、描けるものがありません。Draco の圧縮をせずに書き出し直すと見られます');
    const geometry = gb.finish({});
    geometry.stats.ms = Date.now() - t0;
    const info: Record<string, string | number> = {
      format: end.glb ? 'glTF 2.0 binary (.glb)' : 'glTF 2.0 (.gltf)',
      generator: jv(end.gen) as string, version: end.ver,
      nodes: (end.hasNodes ? jv(end.nodes) : undefined) as number, meshes: end.meshes, materials: end.materials,
      triangles: geometry.stats.triangles, units: 'm', upAxis: 'Y (converted to Z-up)',
    };
    if (end.used !== null) info.extensionsUsed = end.used;
    if (N(end.inst)) info.gpuInstances = N(end.inst);
    if (end.copyright !== null) info.copyright = end.copyright;
    return { kind: '3d', geometry, info };
  } finally { k.gltf_close(); }
}
