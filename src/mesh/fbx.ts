/*! 【追加 0.1168】ezpzfile-cad 0.1.0 (MIT、Copyright (c) 2026 EZPZ File、https://github.com/ezpzfile/ezpzfile-cad) の src/cad/mesh/fbx.ts を写した。 */
// Qolede で変えた所: 知らせ・誤りの文を日本語に、import の .ts を外した。コメントを日本語に (0.6171)。【変更 0.1168】の印の所 (OBJ の材質のファイル・glTF の別のファイル)。
// (元のファイルの説明) FBX の読み手 (2 進の 7.x、7500 からの 64 ビットの位置を含む。文字の 7.x。文字・2 進の 6.x はできる範囲で)。
// 一から書いた: ファイルの並びの公式の仕様書は無い。並びは見本のファイルをバイトごとに
// 調べて分かったもの (元のリポジトリの NOTEBOOK.md)。物の属性 (Lcl Translation・PreRotation・
// RotationOrder・UnitScaleFactor・UpAxis など) の意味は、Autodesk の公開の FBX SDK の API の参考資料
// (FbxNode・FbxAxisSystem・FbxSystemUnit の頁) に従う。ほかの人のコードは使っていない。
//
// 【変更 0.10980】節の木 (2 進・文字)・配列の展開・属性 (Properties70・60 と雛形)・行列 (変換の連なり・軸と単位)・物とつながり・材質・
//   貼る画像 (埋め込みの画像の base64 も)・モデルごとの形の組分けは部品 (rust/kernels の fbx_read.rs と fbx.rs)。ここは返った手順で形を作るだけ。
//   0.10979 までの TypeScript は tests/unit/ref/mesh-10980/fbx.ts (試験 wasm-kernels-10980 が比べる)
import { DEFAULT_GREY, GeomBuilder, MeshError, type MeshResult, type Progress } from './common';
import type { MeshTexture } from './types';
import { openKernels, takeF64, takeResult, withKernels, type KernelsExports } from '../common/wasm/kernels';

export function sniffFbx(bytes: Uint8Array): boolean {   // 中身が FBX か (頭の 4 KB で見る)
  return withKernels((k, put) => { const d = put(bytes.subarray(0, 4096)); return k.fbx_sniff(d.ptr, d.len, bytes.length) === 1; });
}

type Op = ['e', string, string, string | null, string] | ['w', string, string | null] | ['t', number, string | null, number, [number, number] | null]   // 部品の返す手順 1 つ (頭の文字が種類)
  | ['b', string, 0] | ['b', string, 1, string, string[], string | null, string | null, number | null, string] | ['m', string, number, number, number];
const json = <T>(k: KernelsExports): T => JSON.parse(new TextDecoder().decode(takeResult(k))) as T;   // 部品の答えの JSON

// ------------------------------------------------------------------ 読み手
export async function readFbx(bytes: Uint8Array, onProgress?: Progress): Promise<MeshResult> {
  const t0 = Date.now();
  const k = openKernels();   // FBX を 1 つ読むごとに起こす (ファイルのバイトは読み終わるまで部品の中に置く)
  const bp = k.alloc8(bytes.length) >>> 0;
  new Uint8Array(k.memory.buffer, bp, bytes.length).set(bytes);
  k.fbx_open(bp, bytes.length);
  const r = json<{ e?: [string, string, string]; parsed?: number; w: string[]; models: number }>(k);
  if (r.e) {
    if (r.parsed) onProgress?.('parsed', 0.3);
    const [kind, code, msg] = r.e;
    if (kind === 'r') throw new RangeError(msg);
    throw new MeshError(code as never, msg);
  }
  const gb = new GeomBuilder();
  for (const w of r.w) gb.warn(w);
  onProgress?.('parsed', 0.3);
  const textures: MeshTexture[] = [];
  const buckets = new Map<string, number>();
  const view = (gi: number, kind: number) => {   // 部品の中の頂点などの並びを写して取り出す
    const p = k.fbx_acc_ptr(gi, kind) >>> 0, n = k.fbx_acc_len(gi, kind) >>> 0;
    return kind === 2 ? new Uint32Array(k.memory.buffer, p, n).slice() : new Float64Array(k.memory.buffer, p, n).slice();
  };
  for (let i = 0; i < r.models; i++) {
    if (onProgress && (i + 1) % 8 === 0) onProgress('models', 0.3 + 0.65 * ((i + 1) / r.models));
    k.fbx_model(i);
    const ops = json<Op[]>(k);
    let el = 0, M: Float64Array | null = null, name = '';
    try {
      for (const op of ops) {
        switch (op[0]) {
          case 'e': name = op[1]; M = takeF64(k); el = gb.element({ name: op[1], className: 'FbxModel', categoryName: op[2], typeName: op[3], familyName: op[4] }); break;
          case 'w': gb.warn(op[1], op[2] ?? undefined); break;
          case 't': {
            let tb: Uint8Array | undefined;
            if (op[3]) { k.fbx_tex(op[1]); tb = takeResult(k); }
            textures[op[1]] = { ...(op[2] !== null ? { name: op[2] } : {}), ...(tb ? { bytes: tb } : {}), ...(op[4] ? { wrap: op[4] } : {}) };
            break;
          }
          case 'b': {
            if (op[2] === 0) { buckets.set(op[1], gb.bucket(op[1], { name: 'default', color: DEFAULT_GREY, schema: 'FBX default' })); break; }
            const [, key, , nm, col, op1, tn, ti, schema] = op;
            const texture = ti !== null ? textures[ti] : undefined;
            buckets.set(key, gb.bucket(key, { name: nm, color: col.map(Number) as [number, number, number], opacity: op1 !== null ? Number(op1) : undefined,
              textureName: tn ?? undefined, ...(texture ? { texture } : {}), schema }));
            break;
          }
          case 'm': {
            const [, key, gi, nrm, hasUv] = op;
            const uv = hasUv ? new Float32Array(view(gi, 3)) : null;
            gb.addMesh(el, buckets.get(key)!, view(gi, 0), nrm ? view(gi, 1) : null, view(gi, 2), M!, uv);
            break;
          }
        }
      }
    } catch (e) {
      if (e instanceof MeshError && e.code === 'corrupt') gb.warn(`形「${name}」を描いていません (${e.message})`);
      else if (e instanceof TypeError || e instanceof RangeError) gb.warn(`形「${name}」を描いていません (${(e as Error).message})`);
      else throw e;
    } finally { k.fbx_free(); }
  }
  k.fbx_end();
  const end = json<{ w: string[]; info: [string, string, string, string, string, string, string, number, number, number, number, number, number] }>(k);
  k.fbx_close();
  for (const w of end.w) gb.warn(w);
  const geometry = gb.finish({});
  geometry.stats.ms = Date.now() - t0;
  const [format, version, creator, application, unit, units, upAxis, models, meshModels, polygons, ngons, materials, otherNodes] = end.info;
  const info: Record<string, string | number> = {
    format, version: Number(version), creator, application, unitScaleFactor: Number(unit), units, upAxis,
    models, meshModels, polygons, ngons, materials, triangles: geometry.stats.triangles,
  };
  if (otherNodes) info.otherNodes = otherNodes;
  return { kind: '3d', geometry, info };
}
