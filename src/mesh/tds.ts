/*! 【追加 0.1168】ezpzfile-cad 0.1.0 (MIT、Copyright (c) 2026 EZPZ File、https://github.com/ezpzfile/ezpzfile-cad) の src/cad/mesh/tds.ts を写した。 */
// Qolede で変えた所: 知らせ・誤りの文を日本語に、import の .ts を外した。コメントを日本語に (0.6171)。【変更 0.1168】の印の所 (OBJ の材質のファイル・glTF の別のファイル)。
// Autodesk 3D Studio (.3ds) の読み取り。ほかのコードを見ずに、出回っている塊 (chunk) の並びの説明
// (公式の仕様書は出ていない) と見本のファイルの調べ (元のリポジトリの NOTEBOOK.md) から書いた。
// 3DS は Z が上。当てになる単位が無いので、OBJ・STL と同じく単位は推し量る。

import { GeomBuilder, MeshError, guessUnits, DEFAULT_GREY, type MeshResult, type Progress } from './common';
import { openKernels, takeResult, withKernels } from '../common/wasm/kernels';   // 【追加 0.9801】
import type { MeshTexture } from './types';

// 【変更 0.10979】塊 (チャンク) の木の読み (材質・物・頂点・面・組・スムージンググループ・テクスチャーの座標・行列・キーフレームの親子) と
//   物ごとの面の組分けは部品 (rust/kernels の tds_read.rs の tds_sniff・tds_read・tds_use・tds_emit_group)。ここは返った値で形を作るだけ。
//   0.10978 までの TypeScript は tests/unit/ref/mesh-10979/tds.ts
type TdsRead = { err?: string; range?: number; ev: [number, string | number][]; end: number; version: number; meshVersion: number; masterScale: string; lights: number; cameras: number;
  mats: [string, string[] | null, string, string | null, string[] | null][]; objs: [string, number, string | null, number][] };
interface Mat { name: string; color: [number, number, number] | null; opacity: number; texture?: string; uvXf?: number[] }   // 【変更 0.2063】uvXf: 画像の拡大・移動 [su, ou, sv, ov]

export function sniff3ds(bytes: Uint8Array): boolean {   // 中身が 3DS か (頭の 16 バイトと大きさで見る)
  return withKernels((k, put) => { const d = put(bytes.subarray(0, 16)); return k.tds_sniff(d.ptr, d.len, bytes.length) === 1; });   // 【変更 0.10979】部品 (tds_read.rs)
}

// 3D Studio (.3ds) を読む。チャンクをたどって物 (頂点・面・材料) と位置を取る
export async function read3ds(bytes: Uint8Array, onProgress?: Progress): Promise<MeshResult> {
  const t0 = Date.now();
  const k = openKernels();   // 【追加 0.9801】
  const bp = k.alloc8(bytes.length) >>> 0;
  new Uint8Array(k.memory.buffer, bp, bytes.length).set(bytes);
  k.tds_read(bp, bytes.length);
  const r = JSON.parse(new TextDecoder().decode(takeResult(k))) as TdsRead;
  if (r.err) throw new MeshError('not-format', r.err);
  if (r.range) {   // 前と同じく、そこまでの進み具合を知らせてから投げる
    for (const [, v] of r.ev) onProgress?.('chunks', (v as number) / r.end);
    throw new RangeError('Offset is outside the bounds of the DataView');
  }
  const gb = new GeomBuilder();
  for (const [kind, v] of r.ev) { if (kind === 0) gb.warn(v as string); else onProgress?.('chunks', (v as number) / r.end); }
  const N = (a: string[]) => a.map(Number);   // 文字の数の並びを数に
  const mats = new Map<string, Mat>();
  for (const [name, color, opacity, texture, xf] of r.mats) {
    const m: Mat = { name, color: color ? N(color) as [number, number, number] : null, opacity: Number(opacity) };
    if (texture !== null) m.texture = texture;
    if (xf) m.uvXf = N(xf);
    mats.set(name, m);
  }
  // 【変更 0.2063】画像の名前のある材質は、貼る画像 (同じフォルダから本体が名前で探す。3DS の名前は 8.3 の大文字が多いが、探すときに大小を問わない)
  const texByName = new Map<string, MeshTexture>();
  const bucketXf = new Map<number, number[]>();
  const matBucket = (name: string | null): number => {   // 材質の入れ物の番号 (初めてなら作る)
    if (!name) return gb.bucket('', { name: 'default', color: DEFAULT_GREY, schema: '3DS' });
    const m = mats.get(name);
    let texture: MeshTexture | undefined;
    if (m?.texture) { texture = texByName.get(m.texture); if (!texture) texByName.set(m.texture, texture = { name: m.texture }); }
    const bk = gb.bucket('m:' + name, { name, color: m?.color ?? DEFAULT_GREY, opacity: m && m.opacity < 1 ? m.opacity : undefined, textureName: m?.texture, ...(texture ? { texture } : {}), schema: '3DS material' });
    if (texture) bucketXf.set(bk, m?.uvXf ?? [1, 0, 1, 0]);
    return bk;
  };

  let mirrored = 0;
  r.objs.forEach(([name, has, parent, mir], oi) => {
    if (!has) return;
    const el = gb.element({ name: name || `object ${oi + 1}`, className: '3dsObject', categoryName: parent ?? '3DS', typeName: null });
    if (mir) mirrored++;
    // 頂点はもともと全体の座標で入っている。MESH_MATRIX は物の局所の軸を表すだけ。
    // 【変更 0.9801】面ごとの法線・スムージンググループの頂点の法線・三角形の位置とテクスチャーの座標は計算の部品 (rust/kernels の tds.rs)。
    // 【変更 0.10979】物の値は部品の中にあり (tds_use)、材質の組ごとの面の並び (前の組に出た面を除く) も部品が作る
    const hasUv = k.tds_use(oi) === 1;
    const groups = JSON.parse(new TextDecoder().decode(takeResult(k))) as (string | null)[];
    groups.forEach((mat, g) => {
      const bucket = matBucket(mat);
      const xf = bucketXf.get(bucket);   // 【追加 0.2063】
      if (xf && !hasUv) gb.warn('テクスチャーの座標 (0x4140) の無い形には、画像を貼れません', 'tds-nouv');
      k.tds_emit_group(g, xf ? 1 : 0, xf ? xf[0] : 1, xf ? xf[1] : 0, xf ? xf[2] : 1, xf ? xf[3] : 0);
      gb.skippedFaces += k.tds_skipped();
      const f32 = (i: number) => new Float32Array(k.memory.buffer, k.tds_ptr(i) >>> 0, k.tds_len(i) >>> 0).slice();   // 部品の結果の並びを写して取り出す
      gb.addMesh(el, bucket, f32(0), f32(1), null, null, xf ? f32(2) : null);
    });
  });
  k.tds_read_free();
  if (!r.objs.length) gb.warn('形 (メッシュ) が見つかりません');
  const ext = gb.extents();
  const u = guessUnits(ext, null);
  if (u.why) gb.warn(`3DS は単位を持たないので、${u.why}`);   // 【変更 0.5541】形が無ければ出さない
  const geometry = gb.finish({ postScale: u.scale });
  geometry.stats.ms = Date.now() - t0;
  const info: Record<string, string | number> = {
    format: '3D Studio (.3ds)', version: r.version, meshVersion: r.meshVersion, objects: r.objs.length, materials: mats.size,
    lights: r.lights, cameras: r.cameras, masterScale: Number(r.masterScale), units: u.unit, unitAssumption: u.why, upAxis: 'Z', triangles: geometry.stats.triangles,
  };
  if (mirrored) info.mirroredObjects = mirrored;
  return { kind: '3d', geometry, info };
}
