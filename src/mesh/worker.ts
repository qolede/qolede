// =================================================================================================
// 【追加 0.1168】3D メッシュ (glTF・GLB・OBJ・STL・FBX・3DS) を読む Worker。本体は src/app/formats/step/step-read.ts の readMeshGeometry。
//   ・読み取りは ezpzfile-cad (MIT) の src/cad/mesh を写したもの (mesh/*.ts)。WASM は使わない。
//   ・受け取り {buffer, mtl, externals, kernels (【追加 0.9812】計算の部品)}。返す {ok: true, geom, notes, info} (頂点の配列は手渡し) か {ok: false, error}。
//   ・【追加 0.2241】thumb (画素の数) があれば一覧の縮小画像: 形は返さず {ok: true, thumb: {w, h, rgba}} (形が無ければ thumb: null)。
// =================================================================================================
import { readMesh } from './index';
import { meshToStepGeom } from './convert';
import { postGeomThumb } from '../common/geom-thumb';   // 【追加 0.2241】【変更 0.2261】
import { provideKernels } from '../common/kernels';   // 【追加 0.9812】

self.onmessage = async (e: MessageEvent) => {
  const { buffer, mtl, externals, thumb, hint, kernels } = e.data as { buffer: ArrayBuffer; mtl?: string | null; externals?: Record<string, Uint8Array> | null; thumb?: number; hint?: string | null; kernels?: WebAssembly.Module };   // 【変更 0.8461】hint 【変更 0.9812】kernels
  if (kernels) provideKernels(kernels);   // 【追加 0.9812】本体が組み立てた計算の部品 (OBJ などの文字コードの見分け。common/text-encoding)
  try {
    const r = await readMesh(new Uint8Array(buffer), undefined, { mtl, externals, hint });
    const geom = meshToStepGeom(r.geometry);
    if (thumb) { postGeomThumb(geom.batches, thumb); return; }   // 【変更 0.2261】画素にして返す所を common/geom-thumb に
    (self as unknown as Worker).postMessage({ ok: true, geom, notes: r.geometry.warnings, info: r.info }, geom.batches.flatMap(b => [b.data, b.idx.buffer as ArrayBuffer, ...(b.uv ? [b.uv.buffer as ArrayBuffer] : [])]));
  } catch (err) {
    (self as unknown as Worker).postMessage({ ok: false, error: String((err as Error)?.message || err) });
  }
};
