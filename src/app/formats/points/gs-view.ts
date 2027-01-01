// =================================================================================================
// 【追加 0.11081】3D Gaussian Splatting (3DGS) の表示 (GsView)。作者の依頼 (2026-12-20「点群に関連して 3D Gaussian Splatting の表示を追加」)。
//   ・開く形式: 3DGS の学習結果の PLY (x y z・f_dc_0〜2・opacity・scale_0〜2・rot_0〜3 を持つ 2 進の little endian)・.splat (1 点 32 バイト)。
//     PLY は点群の画面 (PointView) が開くとき見出しで見分けて、ここに渡す。「点群として開く」で今までの点だけの画面にも戻れる。
//   ・読み (見出し・塊ごとの変換・間引き)・中心と広がり・奥から手前の並べ替え・canvas 用の射影は rust/kernels の points/gs/read.rs。ここは画面だけ。
//   ・描き手は gs-render.ts (WebGPU・WebGL2・canvas。設定「図面の描き方」に従い、使えなければ次へ落ちる)。
//   ・.spz・.ksplat・SOG・glTF の拡張 (GLB) も読む。球面調和関数の高次 (見る向きで変わる色) は .splat のほかで読み、色は描き手が作る (gs-render.ts)。
//   ・回転: 左ドラッグ / 1 本指 / ← → ↑ ↓    移動: 右ドラッグ・Shift+左ドラッグ / 2 本指    拡大縮小: ホイール / ピンチ / + −    全体: 0・ダブルクリック
// =================================================================================================
import { openKernels } from '../../../common/wasm/kernels';
import { ZipReader } from '../../../common/archive/zip';
import type { KernelsExports } from '../../../common/wasm/kernels';
import { FormatError, UserError, failText } from '../../../common/errors';
import { readLcc, readLcc2 } from './gs-lcc';
import { createLodView, type LodLeaf, type LodView } from './gs-lod';
import { GS_CHUNK_BYTES as CHUNK_BYTES, GS_LOD_META_BYTES as LOD_META_BYTES, GS_LOD_BUDGET as LOD_BUDGET, GS_HEAD_BYTES as HEAD_BYTES, GS_MAX_SPLATS as MAX_SPLATS, GS_SPZ_BYTES as SPZ_BYTES, GS_GLB_BYTES as GLB_BYTES, GS_KSPLAT_BYTES as KSPLAT_BYTES, POINT_THUMB_BYTES as THUMB_BYTES } from '../../../common/limits';
import { mat4LookAt, mat4Perspective } from '../../../common/gl-common';
import { htmlButton, htmlEl } from '../../../common/text/html';
import { mbText } from '../../../common/size-text';
import { Busy } from '../../base/busy';
import { canvasRenderer, makeGsRenderer } from './gs-render';
import type { GsCam, GsKind, GsRenderer } from './gs-render';

const UP_LABEL = { yDown: 'Y が下 (COLMAP・既定)', zUp: 'Z が上', yUp: 'Y が上' } as const;
type Up = keyof typeof UP_LABEL;   // 上の向きの選び方
const UP_VEC: Record<Up, [number, number, number]> = { yDown: [0, -1, 0], zUp: [0, 0, 1], yUp: [0, 1, 0] };
const KIND_LABEL: Record<GsKind, string> = { webgpu: 'WebGPU', webgl2: 'WebGL2', canvas: 'canvas (GPU を使わない。間引いて描く)' };

type V3 = [number, number, number];   // 3 次元の点
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];   // 外積
const norm = (a: V3): V3 => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };   // 長さを 1 にしたベクトル (長さ 0 はそのまま)
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];   // 内積

interface Loaded { lodView?: LodView; k: KernelsExports; n: number; shown: number; total: number; step: number; center: V3; radius: number; splat: boolean; compressed: boolean; note?: string; byDistance?: boolean; aa?: boolean; noAuto?: boolean; lods?: Array<{ i: number; n: number }>; lodAt?: number }   // 読み込んだガウスの点

/* 3DGS として開けるか。.splat は拡張子、PLY は見出しの欄 (3DGS の欄が全部ある 2 進の PLY) で見分ける */
async function sniff(file: File): Promise<boolean> {
  if (/\.(splat|sog|spz|ksplat|lcc|lcc2)$/i.test(file.name)) return true;
  if (/\.json$/i.test(file.name)) {   // 【追加 0.11203】展開した SOG の meta.json
    if (/(^|[\\/])lod-meta\.json$/i.test(file.name)) return file.size <= LOD_META_BYTES && isLodMeta(await readLodMeta(file));   // 【追加 0.11371】
    if (file.size > (1 << 20)) return false;
    try { return isSogMeta(JSON.parse(await file.text())); } catch { return false; }
  }
  if (/\.glb$/i.test(file.name)) return (await glbHead(file))?.gs === true;   // 【追加 0.11202】KHR_gaussian_splatting を使う GLB
  if (!/\.ply$/i.test(file.name)) return false;
  try {
    const head = new Uint8Array(await file.slice(0, HEAD_BYTES).arrayBuffer());
    const k = openKernels();
    const p = k.alloc(Math.max(1, head.length));
    new Uint8Array(k.memory.buffer, p, head.length).set(head);
    const r = k.gs_head(p, head.length);
    k.free(p, Math.max(1, head.length));
    return r === 0;
  } catch { return false; }
}

/* .ksplat (GaussianSplats3D の形式。区画・桶の表つき) を読む。全体を部品の記憶に置いて変換するのは部品 (points/gs/ksplat.rs) */
async function loadKsplat(file: File, alive: () => boolean, progress: (f: number, s: string) => void): Promise<Loaded> {
  const k = openKernels();
  if (file.size > KSPLAT_BYTES) throw new FormatError('.ksplat が大きすぎます (' + mbText(KSPLAT_BYTES) + ' まで)');
  progress(0.05, '.ksplat を読んでいます');
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!alive()) throw new UserError('中止しました');
  const p = k.alloc8(Math.max(1, bytes.length)) >>> 0;
  new Uint8Array(k.memory.buffer, p, bytes.length).set(bytes);
  progress(0.5, 'ガウスに変換しています');
  const total = bytes.length >= 20 ? new DataView(bytes.buffer).getUint32(16, true) : 0;
  const r = k.gs_ksplat_build(p, bytes.length, MAX_SPLATS);
  k.free8(p, Math.max(1, bytes.length));
  if (r !== 0) {
    throw new FormatError(r === 1 ? '.ksplat のファイルではありません (小さすぎます)' : r === 2 ? 'この version の .ksplat には対応していません (0.1 以上を読めます)'
      : r === 3 ? '.ksplat の圧縮の段・SH の次数が未知です' : r === 4 ? '.ksplat が途中で切れているか、区画の表が正しくありません' : '.ksplat にガウスがありません');
  }
  return finish(k, total, false, false);
}

/* GLB の見出しと JSON の塊 (小さいので TS で読む)。GLB でなければ null。gs = KHR_gaussian_splatting を使う primitive があるか */
interface GlbHead { json: Record<string, unknown>; binAt: number; binLen: number; gs: boolean }
// GLB の頭を読み、JSON の塊 (64 MB まで)・BIN の塊の位置と長さ・Gaussian Splatting の有無を返す (GLB の印・版 2・JSON の印が合わなければ null)
async function glbHead(file: Blob): Promise<GlbHead | null> {
  try {
    const h = new DataView(await file.slice(0, 20).arrayBuffer());
    if (h.byteLength < 20 || h.getUint32(0, true) !== 0x46546c67 || h.getUint32(4, true) !== 2 || h.getUint32(16, true) !== 0x4e4f534a) return null;
    const jl = h.getUint32(12, true);
    if (jl > (64 << 20)) return null;
    const json = JSON.parse(new TextDecoder().decode(await file.slice(20, 20 + jl).arrayBuffer())) as Record<string, unknown>;
    let at = 20 + jl; at = (at + 3) & ~3;
    let binAt = 0, binLen = 0;
    const c = new DataView(await file.slice(at, at + 8).arrayBuffer());
    if (c.byteLength === 8 && c.getUint32(4, true) === 0x004e4942) { binAt = at + 8; binLen = Math.min(c.getUint32(0, true), Math.max(0, file.size - binAt)); }
    const meshes = (json.meshes as { primitives?: { extensions?: Record<string, unknown> }[] }[] | undefined) ?? [];
    const gs = meshes.some(m => m.primitives?.some(p => p.extensions && Object.hasOwn(p.extensions, 'KHR_gaussian_splatting')));
    return { json, binAt, binLen, gs };
  } catch { return null; }
}

/* GLB の場面をたどって、Gaussian Splatting の primitive と、置かれた節の変換 (このビューアーの座標系の 3×3 と平行移動の 12 個) の組を作る。
 * 仕様: 節の全体の変換を位置と共分散に掛ける。どの節にも置かれていない primitive しか無いときは、そのまま (変換なし) で読む */
type Mat = number[];   // 4×4 (列ごと。glTF の matrix と同じ)
function glbPlacements(json: Record<string, unknown>): Array<{ prim: unknown; m: Float32Array }> {
  type Node = { matrix?: number[]; translation?: number[]; rotation?: number[]; scale?: number[]; mesh?: number; children?: number[] };
  const j = json as { scene?: number; scenes?: { nodes?: number[] }[]; nodes?: Node[]; meshes?: { primitives?: { extensions?: Record<string, unknown> }[] }[] };
  const isGs = (p: { extensions?: Record<string, unknown> }) => !!p.extensions && Object.hasOwn(p.extensions, 'KHR_gaussian_splatting');
  const nodes = j.nodes ?? [];
  const local = (n: Node): Mat => {
    if (n.matrix?.length === 16) return n.matrix;
    const [x, y, z, w] = n.rotation ?? [0, 0, 0, 1], [sx, sy, sz] = n.scale ?? [1, 1, 1], [tx, ty, tz] = n.translation ?? [0, 0, 0];
    return [(1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + w * z) * sx, 2 * (x * z - w * y) * sx, 0,
      2 * (x * y - w * z) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + w * x) * sy, 0,
      2 * (x * z + w * y) * sz, 2 * (y * z - w * x) * sz, (1 - 2 * (x * x + y * y)) * sz, 0, tx, ty, tz, 1];
  };
  const mul = (a: Mat, b: Mat): Mat => Array.from({ length: 16 }, (_, i) => { const c = i >> 2, r = i & 3; return a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]; });
  const F = [-1, -1, 1];   // glTF (左・上・前) と、このビューアー (右・下・前) は x・y の符号が逆
  const toViewer = (m: Mat): Float32Array => new Float32Array([...[0, 1, 2].flatMap(r => [0, 1, 2].map(c => F[r] * m[c * 4 + r] * F[c])), ...[0, 1, 2].map(r => F[r] * m[12 + r])]);
  const out: Array<{ prim: unknown; m: Float32Array }> = [];
  const identity: Mat = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const children = new Set(nodes.flatMap(n => n.children ?? []));
  const roots = j.scenes?.[j.scene ?? 0]?.nodes ?? nodes.map((_, i) => i).filter(i => !children.has(i));
  const todo: Array<[number, Mat]> = roots.map(i => [i, identity]);
  const seen = new Set<number>();   // 節は木なので 1 度だけ (輪になった壊れたファイルで止まる)
  while (todo.length) {
    const [i, parent] = todo.pop()!;
    const n = nodes[i];
    if (!n || seen.has(i)) continue;
    seen.add(i);
    const world = mul(parent, local(n));
    for (const prim of (n.mesh === undefined ? [] : j.meshes?.[n.mesh]?.primitives ?? []).filter(isGs)) out.push({ prim, m: toViewer(world) });
    for (const c of n.children ?? []) todo.push([c, world]);
  }
  if (!out.length) for (const prim of (j.meshes ?? []).flatMap(m => m.primitives ?? []).filter(isGs)) out.push({ prim, m: toViewer(identity) });
  return out;
}

/* GLB の KHR_gaussian_splatting (BIN は GLB の中) を読む。primitive が複数あればつなぎ、節の変換を掛ける。値の取り出しと変換は部品 (points/gs/glb.rs) */
async function loadGlb(file: File, alive: () => boolean, progress: (f: number, s: string) => void): Promise<Loaded> {
  const k = openKernels();
  const head = await glbHead(file);
  if (!head || !head.gs) throw new FormatError('KHR_gaussian_splatting を使う GLB ではありません');
  type Acc = { bufferView?: number; byteOffset?: number; componentType?: number; normalized?: boolean; count?: number; type?: string; sparse?: unknown };   // glTF の accessor のうち使う欄
  type View = { buffer?: number; byteOffset?: number; byteStride?: number };   // glTF の bufferView のうち使う欄
  type Prim = { attributes?: Record<string, number>; extensions?: Record<string, unknown> };   // glTF の primitive のうち使う欄
  const j = head.json as { meshes?: { primitives?: Prim[] }[]; accessors?: Acc[]; bufferViews?: View[]; buffers?: { uri?: string }[] };
  const parts = glbPlacements(head.json);
  if (!parts.length) throw new FormatError('GLB の場面に Gaussian Splatting の primitive がありません');
  if (!head.binLen || head.binLen > GLB_BYTES) throw new FormatError(head.binLen ? 'GLB の BIN が大きすぎます (' + mbText(GLB_BYTES) + ' まで)' : 'GLB に BIN の塊がありません');
  progress(0.1, 'GLB の BIN を読んでいます');
  const bin = new Uint8Array(await file.slice(head.binAt, head.binAt + head.binLen).arrayBuffer());
  if (!alive()) throw new UserError('中止しました');
  const bp = k.alloc8(Math.max(1, bin.length)) >>> 0;
  new Uint8Array(k.memory.buffer, bp, bin.length).set(bin);
  // primitive ごとの点の数 (多すぎるときは、上限を数の割合で分けて間引く)
  const countOf = (p: Prim) => Number(j.accessors?.[p.attributes?.POSITION ?? -1]?.count) || 0;
  const total = parts.reduce((s, p) => s + countOf(p.prim as Prim), 0);
  const build = (prim: Prim, max: number): void => {
  const ext = prim.extensions!.KHR_gaussian_splatting as { kernel?: string; compression?: unknown; colorSpace?: string };
  if (ext.kernel !== undefined && ext.kernel !== 'ellipse') throw new FormatError('KHR_gaussian_splatting の kernel "' + String(ext.kernel) + '" には対応していません (ellipse を読めます)');
  if (Object.keys(prim.extensions!).some(n => /compression/i.test(n))) throw new FormatError('圧縮した Gaussian Splatting の GLB (KHR_gaussian_splatting_compression_*) には対応していません');
  const attrs = prim.attributes ?? {};
  const names = ['POSITION', 'KHR_gaussian_splatting:ROTATION', 'KHR_gaussian_splatting:SCALE', 'KHR_gaussian_splatting:OPACITY', 'KHR_gaussian_splatting:SH_DEGREE_0_COEF_0'];
  const ncomp: Record<string, number> = { SCALAR: 1, VEC3: 3, VEC4: 4 };
  const ncompOf = (n: string, into: Uint32Array, slot: number) => {   // アクセサーの置き場所・間隔・型を into に書き、成分の数を返す
    const ai = attrs[n];
    const a = ai === undefined ? undefined : j.accessors?.[ai];
    if (!a) throw new FormatError('GLB に ' + n + ' がありません');
    if (a.sparse) throw new FormatError('GLB の sparse なアクセサーには対応していません');
    const v = a.bufferView === undefined ? undefined : j.bufferViews?.[a.bufferView];
    if (!v || (v.buffer ?? 0) !== 0 || (j.buffers?.[0]?.uri)) throw new FormatError('GLB の BIN の塊の外にあるデータには対応していません');
    const nc = ncomp[a.type ?? ''] ?? 0;
    const cs = ({ 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 } as Record<number, number>)[a.componentType ?? 0] ?? 0;
    into.set([(v.byteOffset ?? 0) + (a.byteOffset ?? 0), v.byteStride || nc * cs, a.count ?? 0, a.componentType ?? 0, a.normalized ? 1 : 0, nc], slot * 6);
  };
  const desc = new Uint32Array(30);
  names.forEach((n, i) => ncompOf(n, desc, i));
  // 【追加 0.11701】高次の SH: 次数ごとに SH_DEGREE_l_COEF_0〜(2l) が全部あるものだけ (仕様: 次数は途中までの定義にしない)。1 次 3 個・2 次 5 個・3 次 7 個
  const shNames: string[] = [];
  for (const [l, m] of [[1, 3], [2, 5], [3, 7]] as const) {
    const part = Array.from({ length: m }, (_, c) => 'KHR_gaussian_splatting:SH_DEGREE_' + l + '_COEF_' + c);
    if (!part.every(n => attrs[n] !== undefined)) break;
    shNames.push(...part);
  }
  const sdesc = new Uint32Array(Math.max(6, shNames.length * 6));
  shNames.forEach((n, i) => ncompOf(n, sdesc, i));
  const dp = k.alloc8(120) >>> 0;
  new Uint32Array(k.memory.buffer, dp, 30).set(desc);
  const sp = k.alloc8(sdesc.byteLength) >>> 0;
  new Uint32Array(k.memory.buffer, sp, sdesc.length).set(sdesc);
  const r = k.gs_glb_build(bp, bin.length, dp, max, sp, shNames.length);
  k.free8(dp, 120); k.free8(sp, sdesc.byteLength);
  if (r !== 0) throw new FormatError(r === 1 ? 'GLB の属性の型・成分の数が KHR_gaussian_splatting の決まりと合いません' : r === 2 ? 'GLB のアクセサーが BIN の塊に収まりません' : 'GLB の属性の要素の数がそろいません');
  if (ext.colorSpace === 'lin_rec709_display') k.gs_linear_colors();
  };
  progress(0.6, 'ガウスに変換しています');
  k.gs_accum_begin();
  try {
    for (const p of parts) {
      build(p.prim as Prim, parts.length === 1 ? MAX_SPLATS : Math.max(1, Math.floor(MAX_SPLATS * countOf(p.prim as Prim) / Math.max(1, total))));
      const mp = k.alloc8(48) >>> 0;
      new Float32Array(k.memory.buffer, mp, 12).set(p.m);
      k.gs_transform(mp);
      k.free8(mp, 48);
      k.gs_accum_push();
    }
  } catch (e) { k.gs_accum_end(); k.gs_free(); throw e; }
  finally { k.free8(bp, Math.max(1, bin.length)); }
  k.gs_accum_end();
  return { ...finish(k, total, false, false), byDistance: true };   // glTF の決まり: 目からの距離の順に重ねる
}

interface LodNode { bound?: { min?: number[]; max?: number[] }; children?: LodNode[]; lods?: Record<string, { file?: number; offset?: number; count?: number }> }   // 細かさの段の木の節
interface LodMeta { environment?: string; version?: number; lodLevels: number; counts?: number[]; filenames: string[]; tree: LodNode }   // 細かさの段の目録 (lod-meta.json)
async function readLodMeta(file: File): Promise<unknown> { try { return JSON.parse(await file.text()); } catch { return null; } }   // 段階つきのデータの説明 (JSON) を読む (読めなければ null)
/* 【追加 0.11371】lod-meta.json (splat-transform の段階つき SOG の目録: 段階の数・各段階の SOG の組の名前・空間の木) か */
function isLodMeta(m: unknown): m is LodMeta {
  const o = m as Partial<LodMeta> | null;
  return !!o && typeof o === 'object' && Number.isInteger(o.lodLevels) && o.lodLevels! > 0 && o.lodLevels! <= 32 && Array.isArray(o.filenames) && o.filenames.length > 0
    && o.filenames.every(f => typeof f === 'string') && !!o.tree && typeof o.tree === 'object';
}

/* 【追加 0.11371】段階つき SOG (lod-meta.json と、組ごとのフォルダ 0_0/meta.json など)。予算に収まる一番細かい段階の組を全部読んで 1 つにつなぐ。一番細かい段階が予算を超えるときは、見ている所に合わせる (gs-lod) */
async function loadLod(file: File, alive: () => boolean, progress: (f: number, s: string) => void): Promise<Loaded> {
  const sib = GsView.siblings;
  if (!sib) throw new FormatError('同じフォルダの SOG の組を探せません (段階つき SOG は、成果品のフォルダ・ZIP から開いてください)');
  if (file.size > LOD_META_BYTES) throw new FormatError('lod-meta.json が大きすぎます (' + mbText(LOD_META_BYTES) + ' まで)');
  const meta = await readLodMeta(file);
  if (!isLodMeta(meta)) throw new FormatError('lod-meta.json の内容が正しくありません');
  // 木をたどって、段階ごとの (組の番号 → ガウス数) を集める (深い木でも溢れないよう、再帰でなく積み)
  const per: Array<Map<number, number>> = Array.from({ length: meta.lodLevels }, () => new Map());
  const todo: LodNode[] = [meta.tree];
  const leaves: LodLeaf[] = [];   // 見ている所に合わせる表示用: 節の箱と段階ごとの範囲
  let ranged = true;              // すべての節に箱と先頭の位置があるか
  while (todo.length) {   // 【修正 0.11931】null の子で黙って終わらせない (下の確かめで断る)
    const n = todo.pop();
    if (!n || typeof n !== 'object') throw new FormatError('lod-meta.json の木が正しくありません');
    const entries = Object.entries(n.lods ?? {});
    const min = n.bound?.min, max = n.bound?.max;
    const leaf: LodLeaf | null = entries.length && min?.length === 3 && max?.length === 3 && [...min, ...max].every(Number.isFinite) ? { min, max, refs: [] } : null;
    if (leaf) leaves.push(leaf); else if (entries.length) ranged = false;
    for (const [key, ref] of entries) {
      const lod = Number(key), f = Number(ref?.file), c = Number(ref?.count);
      if (!Number.isInteger(lod) || lod < 0 || lod >= meta.lodLevels || !Number.isInteger(f) || f < 0 || f >= meta.filenames.length || !(c >= 0)) throw new FormatError('lod-meta.json の段階の参照が正しくありません');
      per[lod].set(f, (per[lod].get(f) ?? 0) + c);
      const off = Number(ref?.offset);
      if (Number.isInteger(off) && off >= 0 && off + c <= 0xffffffff) { if (leaf) leaf.refs[lod] = [f, off, c]; } else ranged = false;
    }
    if (Array.isArray(n.children)) for (const c of n.children) todo.push(c);
  }
  const sum = (m: Map<number, number>) => [...m.values()].reduce((a, b) => a + b, 0);   // 数を合計する
  const have = per.map((m, i) => ({ i, n: sum(m) })).filter(x => x.n > 0);
  if (!have.length) throw new FormatError('lod-meta.json にガウスの参照がありません');
  // 【追加 0.11431】利用者が選んだ段階 (GsView.lodNext。1 回だけ使う) があればそれ、無ければ予算に収まる一番細かい段階
  const want = GsView.lodNext; GsView.lodNext = null;
  const pick = have.find(x => x.i === want) ?? have.find(x => x.n <= LOD_BUDGET) ?? have[have.length - 1];
  // 背景 (environment。空などの SOG の組) は、どの段階でも足して描く。組が無い・個数が読めないときは背景なし
  const files = [...meta.filenames];
  let env = 0;
  if (typeof meta.environment === 'string') {
    const b = sib(meta.environment.replaceAll('\\', '/'));
    const m = b && b.size <= LOD_META_BYTES ? await readLodMeta(new File([b], 'meta.json')) as { count?: number; means?: { shape?: number[] } } | null : null;
    const n = Number(m?.count ?? m?.means?.shape?.[0]);
    if (Number.isInteger(n) && n > 0 && n <= MAX_SPLATS) { env = n; files.push(meta.environment); }
  }
  // 一番細かい段階が予算を超えるときは、見ている場所に合わせる (段階を番号で選んだときは、その段階だけを開く)
  const auto = ranged && have.length > 1 && have[0].n + env > LOD_BUDGET && (want === null || want === LOD_AUTO);
  const readUnit = async (f: number, part: (p: number, s: string) => void, k: KernelsExports): Promise<void> => {   // 組 f を部品の実体 k に読む
    const path = files[f].replaceAll('\\', '/');
    const dir = path.slice(0, path.lastIndexOf('/') + 1);
    await loadSogFiles(async (name: string): Promise<Uint8Array> => {
      const b = sib(dir + name);
      if (!b) throw new FormatError('同じフォルダに ' + dir + name + ' がありません');
      return new Uint8Array(await b.arrayBuffer());
    }, alive, part, k);
  };
  let k = openKernels();
  if (auto) {
    if (env) leaves.push({ min: [0, 0, 0], max: [0, 0, 0], refs: Array.from({ length: meta.lodLevels }, () => [files.length - 1, 0, env] as [number, number, number]) });
    const view = createLodView(k, leaves, meta.lodLevels, files.length, async f => { const u = openKernels(); await readUnit(f, () => { /* 組ごとの進み具合は出さない */ }, u); return u; });
    try {
      // 初めは粗い段階で全体を出す (予算をその段階の数にすると、全部の節がその段階になる)。細かい組は画面を出した後で読む
      const n = await view.refine([0, 0, 0], pick.n + env, alive, (i, all) => progress(i / all, '段階 ' + pick.i + ' の ' + (i + 1) + ' / ' + all + ' 組目を読んでいます'));
      if (!alive()) throw new UserError('中止しました');
      const d = finish(k, n, false, false);
      d.lods = have; d.lodAt = LOD_AUTO; d.lodView = view;
      d.note = lodAutoNote(have[0].n) + envNote(env);
      return d;
    } catch (e) {   // 見ている所に合わせられないデータは、今までどおり 1 つの段階で開く
      try { k.gs_lod_free(); k.gs_free(); } catch { /* 部品が落ちた後は片付けられない */ }
      if (!alive()) throw e;
      k = openKernels();   // 【修正 0.14011】落ちたかもしれない実体は使い回さない
      console.debug('段階つき SOG を見ている所に合わせられない', e);
    }
  }
  const units = [...per[pick.i].keys()].sort((a, b) => a - b);
  if (env) units.push(files.length - 1);
  const step = Math.max(1, Math.ceil((pick.n + env) / Math.max(1, MAX_SPLATS - units.length)));   // 段階が上限より大きければ間引く
  k.gs_accum_begin();
  try {
    for (let u = 0; u < units.length; u++) {
      if (!alive()) throw new UserError('中止しました');
      const part = (f: number, s: string) => progress((u + f) / units.length, '段階 ' + pick.i + ' の ' + (u + 1) + ' / ' + units.length + ' 組目: ' + s);   // 何組目を読んでいるかを進み具合に出す
      await readUnit(units[u], part, k);
      k.gs_thin(step);
      k.gs_accum_push();
    }
  } catch (e) { k.gs_accum_end(); k.gs_free(); throw e; }
  k.gs_accum_end();
  const d = finish(k, pick.n + env, false, false);
  d.lods = have; d.lodAt = pick.i;
  d.note = '段階 ' + pick.i + ' / ' + (meta.lodLevels - 1) + ' (0 が一番細かい。全 ' + have[0].n.toLocaleString('ja-JP') + ' 個のうち ' + pick.n.toLocaleString('ja-JP') + ' 個の段階を開いています)' + envNote(env);
  return d;
}

const LOD_AUTO = -1;   // 段階の選びの「自動」
const envNote = (n: number) => (n ? ' ・ 背景 ' + n.toLocaleString('ja-JP') + ' 個を含む' : '');
const lodAutoNote = (finest: number) => '段階は自動 (見ている所の近くを細かく。一番細かい段階は ' + finest.toLocaleString('ja-JP') + ' 個)';

/* meta.json の中身が SOG (version を持ち、位置・大きさ・回転・色の表がある) か */
function isSogMeta(m: unknown): boolean {
  const o = m as { version?: unknown; count?: unknown; means?: { files?: unknown; shape?: unknown }; scales?: { codebook?: unknown; mins?: unknown }; quats?: unknown; sh0?: { codebook?: unknown; mins?: unknown } } | null;
  if (!o || typeof o !== 'object') return false;
  // 【追加 0.11303】version 1 (version が無い。個数は means.shape、scales・sh0 は codebook でなく mins・maxs)
  if (o.version === undefined) return Array.isArray(o.means?.shape) && !!o.means?.files && Array.isArray(o.scales?.mins) && !!o.quats && Array.isArray(o.sh0?.mins);
  return typeof o.version === 'number' && typeof o.count === 'number' && !!o.means?.files && !!o.scales?.codebook && !!o.quats && !!o.sh0?.codebook;
}

/* SOG (ZIP の中の meta.json と無劣化の WebP。version 3) を読む。復号と画素からガウスを作る所は部品 (points/gs/sog.rs) */
async function loadSog(file: File, alive: () => boolean, progress: (f: number, s: string) => void, k?: KernelsExports): Promise<Loaded> {
  let entries;
  try { entries = await ZipReader.listEntriesOfBlob(file); } catch { throw new FormatError('SOG は ZIP の書庫です。ZIP として読めませんでした'); }
  const find = (name: string) => entries.find(e => e.name === name || e.name.endsWith('/' + name));   // 書庫の中のファイルを名前で探す
  return loadSogFiles(async (name: string): Promise<Uint8Array> => {
    const e = find(name);
    if (!e) throw new FormatError('SOG に ' + name + ' がありません');
    return ZipReader.extractOfBlob(file, e);
  }, alive, progress, k);
}

/* 【追加 0.11203】展開した SOG (meta.json と WebP が同じフォルダにある形)。meta.json を開いたとき、同じフォルダから WebP を探す。【追加 0.11371】lod-meta.json なら段階つき */
async function loadSogFolder(_file: File, alive: () => boolean, progress: (f: number, s: string) => void): Promise<Loaded> {
  if (/(^|[\\/])lod-meta\.json$/i.test(_file.name)) return loadLod(_file, alive, progress);
  const sib = GsView.siblings;
  if (!sib) throw new FormatError('同じフォルダの WebP を探せません (展開した SOG は、成果品のフォルダから開いてください)');
  return loadSogFiles(async (name: string): Promise<Uint8Array> => {
    const b = name === 'meta.json' ? _file : sib(name);
    if (!b) throw new FormatError('同じフォルダに ' + name + ' がありません');
    return new Uint8Array(await b.arrayBuffer());
  }, alive, progress);
}

// SOG (meta.json と各画像) の組を take で順に取り出して 3DGS の点の並びにする。進み具合を progress に知らせる
async function loadSogFiles(take: (name: string) => Promise<Uint8Array>, alive: () => boolean, progress: (f: number, s: string) => void, k: KernelsExports = openKernels()): Promise<Loaded> {
  type Meta = { version?: number; count?: number; means?: { mins?: number[]; maxs?: number[]; files?: string[]; shape?: number[] }; scales?: { codebook?: number[]; mins?: number[]; maxs?: number[]; files?: string[] }; quats?: { files?: string[] }; sh0?: { codebook?: number[]; mins?: number[]; maxs?: number[]; files?: string[] }; shN?: { count?: number; bands?: number; codebook?: number[]; mins?: number; maxs?: number; files?: string[] } };   // SOG の目録 (meta.json)
  let meta: Meta;
  try { meta = JSON.parse(new TextDecoder().decode(await take('meta.json'))) as Meta; } catch (e) { if (e instanceof FormatError) throw e; throw new FormatError('SOG の meta.json を読めません'); }
  // 【追加 0.11303】version が無いものは version 1 (codebook が無く、チャンネルごとの mins〜maxs の線形。個数は means.shape[0])
  const ver = meta.version === undefined ? 1 : meta.version;
  if (ver !== 1 && ver !== 2 && ver !== 3) throw new FormatError('SOG の version ' + String(meta.version) + ' には対応していません (version 1〜3 を読めます)');
  const count = ver === 1 ? Number(meta.means?.shape?.[0]) : Number(meta.count);
  const mins = meta.means?.mins, maxs = meta.means?.maxs, mf = meta.means?.files, sc = meta.scales?.codebook, c0 = meta.sh0?.codebook;
  const v1ok = ver !== 1 || (meta.scales?.mins?.length === 3 && meta.scales.maxs?.length === 3 && meta.sh0?.mins?.length === 4 && meta.sh0.maxs?.length === 4);
  if (!(count > 0) || mins?.length !== 3 || maxs?.length !== 3 || mf?.length !== 2 || !v1ok || (ver !== 1 && (sc?.length !== 256 || c0?.length !== 256)) || !meta.scales?.files?.[0] || !meta.quats?.files?.[0] || !meta.sh0?.files?.[0]) {
    throw new FormatError('SOG の meta.json の内容が正しくありません');
  }
  const put = (f: Float32Array): number => { const p = k.alloc8(f.byteLength) >>> 0; new Float32Array(k.memory.buffer, p, f.length).set(f); return p; };   // 数の並びを部品のメモリーに置く
  const mm = put(new Float32Array([...mins, ...maxs]));
  k.gs_sog_begin(count, mm); k.free8(mm, 24);
  k.gs_sog_version(ver);
  if (ver === 1) {
    const p = put(new Float32Array([...meta.scales!.mins!, ...meta.scales!.maxs!, ...meta.sh0!.mins!, ...meta.sh0!.maxs!, Number(meta.shN?.mins ?? 0), Number(meta.shN?.maxs ?? 0)]));
    k.gs_sog_v1(p); k.free8(p, 64);
  } else for (const [kind, cb] of [[0, sc], [1, c0]] as const) { const p = put(new Float32Array(cb!)); k.gs_sog_codebook(kind, p, 256); k.free8(p, 1024); }
  const files = [mf[0], mf[1], meta.quats.files[0], meta.scales.files[0], meta.sh0.files[0]];
  for (let i = 0; i < files.length; i++) {
    if (!alive()) throw new UserError('中止しました');
    progress(i / files.length, files[i] + ' を読んでいます');
    const b = await take(files[i]);
    const p = k.alloc8(Math.max(1, b.length)) >>> 0;
    new Uint8Array(k.memory.buffer, p, b.length).set(b);
    const r = k.gs_sog_image(i, p, b.length);
    k.free8(p, Math.max(1, b.length));
    if (r === 1) throw new FormatError('SOG の ' + files[i] + ' を WebP として読めません (無劣化の WebP が要ります)');
    if (r === 2) throw new FormatError('SOG の画像の大きさが揃っていません');
  }
  // 【追加 0.11302】球面調和関数の高次 (shN)。無い・壊れているときは 0 次だけで読む
  const sn = meta.shN;
  if (sn && sn.files?.length === 2 && (ver === 1 ? Number.isFinite(sn.mins) && Number.isFinite(sn.maxs) : Number(sn.bands) >= 1 && Number(sn.bands) <= 4 && Number(sn.count) > 0 && sn.codebook?.length === 256)) {
    try {
      const p = put(ver === 1 ? new Float32Array(256) : new Float32Array(sn.codebook!));
      const okb = k.gs_sog_sh_begin(Number(sn.bands), Number(sn.count), p, 256) === 0;
      k.free8(p, 1024);
      for (let i = 0; okb && i < 2; i++) {
        if (!alive()) throw new UserError('中止しました');
        progress(0.9, sn.files![i] + ' を読んでいます');
        const b = await take(sn.files![i]);
        const q = k.alloc8(Math.max(1, b.length)) >>> 0;
        new Uint8Array(k.memory.buffer, q, b.length).set(b);
        const r = k.gs_sog_sh_image(i, q, b.length);
        k.free8(q, Math.max(1, b.length));
        if (r !== 0) { console.debug('SOG の shN を読めません', sn.files[i], r); break; }
      }
    } catch (e) { if (e instanceof UserError) throw e; console.debug('SOG の shN を読めません', e); }
  }
  const r = k.gs_sog_build(MAX_SPLATS);
  if (r !== 0) throw new FormatError(r === 2 ? 'SOG の画像にガウスの数が入りきりません' : 'SOG の内容が足りません');
  return finish(k, count, false, false);
}

/* SPZ (Niantic) を読む。version 2・3 は gzip の 1 つの流れ (展開はブラウザーの DecompressionStream)、version 4 は NGSP (流れごとの ZSTD。展開は部品)。
 *  ガウスへの変換は部品 (points/gs/spz.rs) */
async function loadSpz(file: File, alive: () => boolean, progress: (f: number, s: string) => void, k: KernelsExports = openKernels()): Promise<Loaded> {
  progress(0, 'SPZ を展開しています');
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  const ngsp = head.length === 4 && head[0] === 0x4e && head[1] === 0x47 && head[2] === 0x53 && head[3] === 0x50;   // "NGSP" (version 4)
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    if (ngsp) {
      if (file.size > SPZ_BYTES) throw new FormatError('SPZ が大きすぎます (' + mbText(SPZ_BYTES) + ' まで)');
      parts.push(new Uint8Array(await file.arrayBuffer())); size = file.size;
    } else {
      const rd = file.stream().pipeThrough(new DecompressionStream('gzip')).getReader();
      for (;;) {
        if (!alive()) throw new UserError('中止しました');
        const { done, value } = await rd.read();
        if (done) break;
        size += value.length;
        if (size > SPZ_BYTES) throw new FormatError('SPZ の展開後が大きすぎます (' + mbText(SPZ_BYTES) + ' まで)');
        parts.push(value);
      }
    }
  } catch (e) {
    if (e instanceof FormatError || e instanceof UserError) throw e;
    throw new FormatError('SPZ を gzip として展開できません (SPZ ではないか、壊れています)');
  }
  const p = k.alloc8(Math.max(1, size)) >>> 0;
  let at = 0;
  for (const b of parts) { new Uint8Array(k.memory.buffer, p + at, b.length).set(b); at += b.length; }
  parts.length = 0;
  progress(0.6, 'ガウスに変換しています');
  const total = size >= 12 ? new DataView(k.memory.buffer).getUint32(p + 8, true) : 0;
  const r = k.gs_spz_build(p, size, MAX_SPLATS);
  k.free8(p, Math.max(1, size));
  if (r !== 0) {
    throw new FormatError(r === 1 ? 'SPZ のファイルではありません' : r === 2 ? 'この version の SPZ には対応していません (version 2・3・4 を読めます)'
      : r === 3 ? 'SPZ が途中で切れているか、ZSTD として読めません' : 'SPZ の点の数・SH の次数・流れの大きさが正しくありません');
  }
  return finish(k, total, false, false);
}

/* XGRIDS の LCC・LCC2 (読みは gs-lcc)。段階の選びは段階つき SOG と同じ */
async function loadLcc(file: File, alive: () => boolean, progress: (f: number, s: string) => void): Promise<Loaded> {
  const sib = GsView.siblings;
  if (!sib) throw new FormatError('同じフォルダのデータを探せません (LCC は、成果品のフォルダ・ZIP から開いてください)');
  const want = GsView.lodNext; GsView.lodNext = null;
  const chunk = async (b: Blob, spz: boolean, k: KernelsExports) => { await (spz ? loadSpz : loadSog)(new File([b], spz ? 'chunk.spz' : 'chunk.sog'), alive, () => { /* 塊ごとの進み具合は出さない */ }, k); };
  const r = await (/\.lcc2$/i.test(file.name) ? readLcc2 : readLcc)(file, { sib, chunk, alive, progress, want });
  const d = finish(r.k, r.total, false, false);
  d.noAuto = true;   // LCC は見ている所に合わせる表示が無い
  const finest = r.lods[0].n, shown = r.lods.find(x => x.i === r.lodAt)!.n;
  if (r.lods.length > 1) { d.lods = r.lods; d.lodAt = r.lodAt; }
  d.note = (r.lods.length > 1 ? '段階 ' + r.lodAt + ' (0 が一番細かい。全 ' + finest.toLocaleString('ja-JP') + ' 個のうち ' + shown.toLocaleString('ja-JP') + ' 個の段階を開いています)' : 'XGRIDS の LCC') + envNote(r.env);
  return d;
}

/* 読み終わった後の中心・広がり (どの形式でも同じ) */
function finish(k: KernelsExports, total: number, splat: boolean, compressed: boolean): Loaded {
  const n = k.gs_count();
  if (!n) throw new FormatError('読めるガウスがありませんでした (値が壊れています)');
  k.gs_bounds();
  const b = new Float64Array(k.memory.buffer, k.f64_ptr() >>> 0, 4).slice();
  return { k, n, aa: !!k.gs_antialiased(), shown: n, total, step: Math.max(1, Math.ceil(total / n)), center: [b[0], b[1], b[2]], radius: b[3], splat, compressed };
}

// .splat と PLY の 3DGS を読む。.splat は大きさから、PLY は頭を部品 (gs_head) に調べさせ、点の並びを作って Loaded にする。中止 (alive が偽) なら途中でやめる
async function load(file: File, alive: () => boolean, progress: (f: number, s: string) => void): Promise<Loaded> {
  const k = openKernels();
  const splat = /\.splat$/i.test(file.name);
  let r: number;
  if (splat) r = k.gs_head_splat(file.size);
  else {
    const head = new Uint8Array(await file.slice(0, HEAD_BYTES).arrayBuffer());
    const p = k.alloc(Math.max(1, head.length));
    new Uint8Array(k.memory.buffer, p, head.length).set(head);
    r = k.gs_head(p, head.length);
    k.free(p, Math.max(1, head.length));
  }
  if (r !== 0) {
    throw new FormatError(splat ? '.splat の大きさが 1 点 32 バイトの倍数ではありません' : r === 1 ? 'PLY のファイルではありません'
      : r === 2 ? '3D Gaussian Splatting の欄 (f_dc_0〜2・opacity・scale_0〜2・rot_0〜3) が足りません'
      : r === 3 ? '対応していない PLY の形式です (3DGS は 2 進の little endian の float だけ読めます)' : 'PLY の見出しが終わりません');
  }
  const h = new Float64Array(k.memory.buffer, k.f64_ptr() >>> 0, 9).slice();   // [6] [7] は圧縮 PLY の sh の位置と 1 点のバイト数 (0.11301)、[8] は範囲の表の 1 行のバイト数
  const [total, bodyAt, rec] = [h[0], h[1], h[2]];
  const [shAt, shRec] = h[3] === 2 ? [h[6], h[7]] : [0, 0];
  const compressed = h[3] === 2;
  if (compressed) {   // SuperSplat の圧縮 PLY: 256 点ごとの範囲の表を先に置く
    const tb = new Uint8Array(await file.slice(h[4], h[4] + h[5] * h[8]).arrayBuffer());
    const tp = k.alloc8(tb.length) >>> 0;
    new Uint8Array(k.memory.buffer, tp, tb.length).set(tb);
    if (tb.length !== h[5] * h[8] || k.gs_set_chunks(tp, tb.length) !== 0) throw new FormatError('圧縮 PLY の範囲の表が途中で切れています');
    k.free8(tp, tb.length);
  }
  if (!(total > 0)) throw new FormatError('ガウスがありません');
  if (bodyAt + total * rec > file.size) throw new FormatError('ファイルが途中で切れています (見出しの ' + total.toLocaleString('ja-JP') + ' 個に足りません)');
  const step = k.gs_begin(total, MAX_SPLATS);
  const per = Math.max(1, Math.floor(CHUNK_BYTES / rec));
  const buf = k.alloc8(per * rec) >>> 0;
  const shBuf = shRec > 0 ? k.alloc8(per * shRec) >>> 0 : 0;
  if (shRec > 0 && shAt + total * shRec > file.size) throw new FormatError('圧縮 PLY の sh が途中で切れています');
  for (let i = 0; i < total; i += per) {
    if (!alive()) throw new UserError('中止しました');
    const m = Math.min(per, total - i);
    const bytes = new Uint8Array(await file.slice(bodyAt + i * rec, bodyAt + (i + m) * rec).arrayBuffer());
    new Uint8Array(k.memory.buffer, buf, bytes.length).set(bytes);
    if (shRec > 0) {   // 【追加 0.11301】同じ範囲の点の sh (1 点 shRec バイト) を先に渡す
      const sb = new Uint8Array(await file.slice(shAt + i * shRec, shAt + (i + m) * shRec).arrayBuffer());
      new Uint8Array(k.memory.buffer, shBuf, sb.length).set(sb);
      k.gs_sh_pending(shBuf, sb.length);
    }
    k.gs_chunk(buf, bytes.length, i);
    progress((i + m) / total, (i + m).toLocaleString('ja-JP') + ' / ' + total.toLocaleString('ja-JP') + ' 個');
  }
  k.free8(buf, per * rec);
  if (shBuf) { k.gs_sh_pending(0, 0); k.free8(shBuf, per * shRec); }
  return { ...finish(k, total, splat, compressed), step };
}

export const GsView = {
  /* 【追加 0.11431】次に開く段階つき SOG で使う段階 (段階の選びが reload の前に入れる。loadLod が 1 回で使い切る) */
  lodNext: null as number | null,
  alive0: (() => true) as () => boolean,   // show に渡された、画面が古くなっていないかの問い (段階を選び直す読み直しで使う)
  /* 展開した SOG の WebP を、開いたファイルと同じフォルダから探す (文書の画面が渡す) */
  siblings: null as ((name: string) => Blob | null) | null,
  isSogMeta,
  isLodMeta,
  glbPlacements,   // GLB の節の変換 (試験が確かめる)
  host: null as HTMLElement | null,
  gen: 0,
  raf: 0,
  cleanup: [] as Array<() => void>,
  rend: null as GsRenderer | null,
  data: null as Loaded | null,

  /* 3DGS として開けるファイルか (PointView.show が最初に呼ぶ) */
  sniff,

  /*
   * 【追加 0.11208】一覧の縮小画像: 3DGS を読み (自分の部品の記憶で。開いている画面とは別)、canvas の描き手で size × size に描いて canvas を返す。
   * 3DGS でない・大きすぎる (点群の縮小画像と同じ上限)・読めないときは null (投げない)。展開した SOG の meta.json は対象外 (同じフォルダの WebP が要る)
   */
  async thumb(file: File, size: number, alive: () => boolean): Promise<HTMLCanvasElement | null> {
    if (file.size > THUMB_BYTES || /\.json$/i.test(file.name) || !(await sniff(file))) return null;
    let d: Loaded | null = null;
    try {
      d = await (/\.sog$/i.test(file.name) ? loadSog : /\.spz$/i.test(file.name) ? loadSpz : /\.glb$/i.test(file.name) ? loadGlb : /\.ksplat$/i.test(file.name) ? loadKsplat : /\.lcc2?$/i.test(file.name) ? loadLcc : load)(file, alive, () => { /* 進みは出さない */ });
      if (!alive()) return null;
      const k = d.k;
      const U = UP_VEC.yDown;
      const A = norm(cross(U, [1, 0, 0])), B = cross(U, A);
      const [yaw, pitch, dist] = [0.6, 0.35, d.radius * 4.5];
      const cp = Math.cos(pitch), sp = Math.sin(pitch);
      const eye = [0, 1, 2].map(i => d!.center[i] + dist * (cp * Math.cos(yaw) * A[i] + cp * Math.sin(yaw) * B[i] + sp * U[i])) as V3;
      const fwd = norm([d.center[0] - eye[0], d.center[1] - eye[1], d.center[2] - eye[2]]);
      k.gs_sort(fwd[0], fwd[1], fwd[2]);
      const project = (cam: GsCam, every: number, max: number): Float32Array => {   // 粒を視点から写す部品を呼ぶ (every 個おき、max 個まで)
        const vp = k.alloc8(64) >>> 0;
        new Float32Array(k.memory.buffer, vp, 16).set(cam.view);
        const m = k.gs_project(vp, cam.fx, cam.fy, cam.w, cam.h, cam.near, every, max);
        k.free8(vp, 64);
        return new Float32Array(k.memory.buffer, k.gs_proj_ptr() >>> 0, m * 10);
      };
      const rend = canvasRenderer(project);
      if (!rend) return null;
      rend.setSplats(new Float32Array(k.memory.buffer, k.gs_ptr() >>> 0, d.n * 16));   // canvas の描き手は点の数だけ覚える (中身は部品の中)
      const fovy = (50 * Math.PI) / 180, near = Math.max(d.radius * 0.002, 1e-4), f = size / 2 / Math.tan(fovy / 2);
      rend.draw({ view: mat4LookAt(eye, d.center, U), proj: mat4Perspective(fovy, 1, near, d.radius * 200), w: size, h: size, fx: f, fy: f, near, eye, bg: [0.05, 0.05, 0.06] });
      return rend.canvas;
    } catch (e) {
      console.debug('3DGS の縮小画像', file.name, e);
      return null;
    } finally {
      try { d?.k.gs_free(); } catch { /* 無視 */ }
    }
  },

  /* wrap (点群の画面の入れ物) に 3DGS の画面を作って読み込む。onPoints があれば「点群として開く」を出す */
  async show(wrap: HTMLElement, file: File, alive: () => boolean, onPoints?: () => void): Promise<boolean> {
    GsView.dispose();
    const my = ++GsView.gen;
    GsView.alive0 = alive;
    const live = () => GsView.gen === my && alive();   // この表示がまだ続いているか
    GsView.host = wrap;
    const busy = Busy.show(wrap, '3D Gaussian Splatting を読み込んでいます', { cancel: () => { GsView.gen++; busy.done(); wrap.textContent = ''; wrap.appendChild(htmlEl('div', 'pv-msg', '読み込みを中止しました')); }, cancelNow: file.size > (64 << 20) });
    let d: Loaded;
    try {
      d = await (/\.sog$/i.test(file.name) ? loadSog : /\.json$/i.test(file.name) ? loadSogFolder : /\.spz$/i.test(file.name) ? loadSpz : /\.glb$/i.test(file.name) ? loadGlb : /\.ksplat$/i.test(file.name) ? loadKsplat : /\.lcc2?$/i.test(file.name) ? loadLcc : load)(file, live, (f, s) => busy.set(f, s));
    } catch (e) {
      if (!live()) return false;
      busy.done();
      wrap.textContent = '';
      const box = htmlEl('div', 'pv-msg');
      box.append(htmlEl('div', 'pv-msg-title', '3D Gaussian Splatting を表示できません'), htmlEl('div', null, failText('この 3DGS', e)));
      if (onPoints && /\.ply$/i.test(file.name)) box.appendChild(htmlButton('点群として開く', '位置と色の点だけで見る', onPoints));
      wrap.appendChild(box);
      return false;
    }
    if (!live()) { d.k.gs_free(); return false; }
    busy.done();
    wrap.textContent = '';
    GsView.data = d;
    await GsView.build(wrap, file, d, live, onPoints);
    return true;
  },

  async build(wrap: HTMLElement, file: File, d: Loaded, live: () => boolean, onPoints?: () => void) {   // 3D Gaussian Splatting の表示の欄を作って描き始める
    const k = d.k;
    const stage = htmlEl('div', 'pv-canvas-host');
    stage.style.cssText = 'position:absolute;inset:0;';
    wrap.appendChild(stage);
    const project = (cam: GsCam, every: number, max: number): Float32Array => {   // 粒を視点から写す部品を呼ぶ (every 個おき、max 個まで)
      const vp = k.alloc8(64) >>> 0;
      new Float32Array(k.memory.buffer, vp, 16).set(cam.view);
      const m = k.gs_project(vp, cam.fx, cam.fy, cam.w, cam.h, cam.near, every, max);
      k.free8(vp, 64);
      return new Float32Array(k.memory.buffer, k.gs_proj_ptr() >>> 0, m * 10);
    };
    const tools = htmlEl('div', 'pv-tools');
    const info = htmlEl('div', 'pv-info');
    const hint = htmlEl('div', 'pv-hint', '左ドラッグ: 回す ・ 右ドラッグ: 動かす ・ ホイール: 拡大縮小 ・ ダブルクリック: 全体');
    wrap.append(tools, info, hint);

    // ---- カメラ (ターゲットの回りを回る) ----
    let up: Up = 'yDown';
    let yaw = 0.6, pitch = 0.35, dist = d.radius * 4.5;
    let target: V3 = [...d.center];
    let lightBg = false;
    const frame = () => { target = [...d.center]; dist = d.radius * 4.5; yaw = 0.6; pitch = 0.35; };   // 全体が入る視点に戻す
    const basis = () => {   // 上の向き U と、それに直交する 2 つの向き A・B
      const U = UP_VEC[up];
      const A = norm(cross(U, Math.abs(U[0]) > 0.9 ? [0, 1, 0] : [1, 0, 0]));
      const B = cross(U, A);
      return { U, A, B };
    };
    const eyeOf = (): V3 => {   // 目の位置
      const { U, A, B } = basis();
      const cp = Math.cos(pitch), sp = Math.sin(pitch);
      return [0, 1, 2].map(i => target[i] + dist * (cp * Math.cos(yaw) * A[i] + cp * Math.sin(yaw) * B[i] + sp * U[i])) as V3;
    };

    // ---- 描き手 ----
    let rend: GsRenderer;
    let dead = false;
    const shDeg = k.gs_sh_degree();
    let gpuSh = false;   // 【追加 0.12021】描き手が高次の色を自分で作っているか
    const skip: GsKind[] = [];
    const attach = async () => {   // 描く仕組み (GPU か canvas) を付け直す
      rend?.dispose();
      rend?.canvas.remove();
      rend = await makeGsRenderer(project, skip);
      if (!live()) { rend.dispose(); return; }
      rend.canvas.className = 'pv-canvas';
      stage.appendChild(rend.canvas);
      GsView.rend = rend;
      const data = new Float32Array(k.memory.buffer, k.gs_ptr() >>> 0, d.n * 16);
      try { rend.setSplats(data); }
      catch (e) { skip.push(rend.kind); console.debug('3DGS の描き手を替える', e); await attach(); return; }
      lastDir = null;   // 並べ替え直す
      lastEye = null;   // 見る向きの色も作り直す
      // 【追加 0.12021】高次の色は描き手が毎コマ作る (回している間も色が追う)
      gpuSh = shDeg > 0 && rend.setSh(new Uint8Array(k.memory.buffer, k.gs_sh_ptr() >>> 0, d.n * 3 * ((shDeg + 1) ** 2 - 1)), shDeg);
      status();
    };
    const status = () => {   // 状態欄の文 (名前・粒の数・描き方) を書く
      const thin = d.step > 1 ? ' (' + d.total.toLocaleString('ja-JP') + ' 個から ' + d.step + ' 個おきに間引き)' : '';
      info.textContent = file.name + ' ・ ' + (d.shown < d.n ? d.shown.toLocaleString('ja-JP') + ' / ' : '') + d.n.toLocaleString('ja-JP') + ' 個のガウス' + thin + (d.note ? ' ・ ' + d.note : '') + ' ・ 描き方: ' + (rend ? KIND_LABEL[rend.kind] : '');
      if (rend) { const e = rend.kind === 'canvas' ? ' ・ 見た目が粗いときは設定の「図面の描き方」で GPU を選んでください' : ''; info.textContent += e; }
    };

    // ---- 描く ----
    let lastDir: V3 | null = null;
    let sortEye: V3 | null = null;   // 距離の順で並べた時の目の位置
    let lastEye: V3 | null = null;   // 【0.11206】見る向きの色を作った目の位置
    let shTimer = 0;
    let dirty = true;
    const draw = () => {   // 1 コマ描く
      GsView.raf = 0;
      if (!live() || !rend || dead) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const W = Math.max(2, Math.round(stage.clientWidth * dpr)), H = Math.max(2, Math.round(stage.clientHeight * dpr));
      const eye = eyeOf();
      const fwd = norm([target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]]);
      const moved = !!d.byDistance && !!sortEye && Math.hypot(eye[0] - sortEye[0], eye[1] - sortEye[1], eye[2] - sortEye[2]) > d.radius * 0.01;
      if (!lastDir || moved || (!d.byDistance && dot(fwd, lastDir) < 0.99995)) {
        const n = d.byDistance ? k.gs_sort_eye(eye[0], eye[1], eye[2]) : k.gs_sort(fwd[0], fwd[1], fwd[2]);
        lastDir = fwd; sortEye = eye;
        rend.setOrder(new Uint32Array(k.memory.buffer, k.gs_idx_ptr() >>> 0, n));
      }
      const fovy = (50 * Math.PI) / 180;
      const near = Math.max(d.radius * 0.002, 1e-4);
      const cam: GsCam = {
        view: mat4LookAt(eye, target, UP_VEC[up]), proj: mat4Perspective(fovy, W / H, near, Math.max(d.radius * 200, dist * 4)),
        w: W, h: H, fy: H / 2 / Math.tan(fovy / 2), fx: H / 2 / Math.tan(fovy / 2), near, eye,
        bg: lightBg ? [0.94, 0.94, 0.94] : [0.05, 0.05, 0.06],
        aa: d.aa,
      };
      if (shDeg > 0 && !gpuSh && (!lastEye || Math.hypot(eye[0] - lastEye[0], eye[1] - lastEye[1], eye[2] - lastEye[2]) > d.radius * 0.01)) {
        // 描き手が高次の色を作れないときの控え: 動きが止まってから CPU で作る (数百万個では 1 回に時間がかかる)
        clearTimeout(shTimer);
        shTimer = window.setTimeout(() => {
          if (!live() || !rend || dead) return;
          const e2 = eyeOf();
          if (k.gs_colors(e2[0], e2[1], e2[2]) > 0) rend.setColors(new Uint8Array(k.memory.buffer, k.gs_cols_ptr() >>> 0, d.n * 4));
          lastEye = e2;
          schedule();
        }, lastEye ? 120 : 0);
      }
      try { rend.draw(cam); }
      catch (e) {   // 描き手が止まったら次の描き手で描き直す
        console.debug('3DGS を描けない', e);
        skip.push(rend.kind);
        void attach().then(() => schedule());
      }
    };
    const schedule = () => { if (!GsView.raf) GsView.raf = requestAnimationFrame(draw); };   // 次の描画の番に 1 回だけ描く
    let onView = () => { /* 視点が変わったときの続き (段階の自動) */ };
    const touch = () => { dirty = true; schedule(); onView(); };   // 視点が変わった印を付けて描く
    void dirty;

    // ---- 操作 ----
    const cv = stage;
    const pts = new Map<number, { x: number; y: number }>();
    let pinch = 0;
    const orbit = (dx: number, dy: number) => { yaw -= dx * 0.008; pitch = Math.max(-1.5, Math.min(1.5, pitch + dy * 0.008)); touch(); };   // 回す
    const pan = (dx: number, dy: number) => {   // 平行に動かす
      const { U } = basis();
      const eye = eyeOf();
      const f = norm([target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]]);
      const r = norm(cross(f, U));
      const u = cross(r, f);
      const s = dist * Math.tan((50 * Math.PI) / 360) * 2 / Math.max(1, stage.clientHeight);
      for (let i = 0; i < 3; i++) target[i] += (-dx * r[i] + dy * u[i]) * s;
      touch();
    };
    const zoom = (f: number) => { dist = Math.max(d.radius * 0.01, Math.min(d.radius * 100, dist * f)); touch(); };   // 近づく・離れる
    const on = <K extends keyof HTMLElementEventMap>(t: HTMLElement | Window, ev: K | string, fn: (e: never) => void, o?: AddEventListenerOptions) => {   // 操作の受け口を付け、片付けのときに外れるようにする
      t.addEventListener(ev, fn as EventListener, o);
      GsView.cleanup.push(() => t.removeEventListener(ev, fn as EventListener, o));
    };
    on(cv, 'pointerdown', ((e: PointerEvent) => { cv.setPointerCapture(e.pointerId); pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = Math.hypot(a.x - b.x, a.y - b.y); } }) as never);
    on(cv, 'pointermove', ((e: PointerEvent) => {
      const p = pts.get(e.pointerId);
      if (!p) return;
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      p.x = e.clientX; p.y = e.clientY;
      if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        const dd = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinch > 0 && dd > 0) zoom(pinch / dd);
        pinch = dd;
        pan(dx / 2, dy / 2);
      } else if (e.buttons & 2 || e.shiftKey) pan(dx, dy);
      else orbit(dx, dy);
    }) as never);
    const up_ = ((e: PointerEvent) => { pts.delete(e.pointerId); pinch = 0; }) as never;   // 指やマウスを離したとき
    on(cv, 'pointerup', up_); on(cv, 'pointercancel', up_);
    on(cv, 'contextmenu', ((e: Event) => e.preventDefault()) as never);
    on(cv, 'wheel', ((e: WheelEvent) => { e.preventDefault(); zoom(Math.exp(e.deltaY * 0.0015)); }) as never, { passive: false });
    on(cv, 'dblclick', (() => { frame(); touch(); }) as never);
    on(wrap, 'keydown', ((e: KeyboardEvent) => {
      const s = e.shiftKey;
      if (e.key === 'ArrowLeft') s ? pan(-20, 0) : orbit(-20, 0);
      else if (e.key === 'ArrowRight') s ? pan(20, 0) : orbit(20, 0);
      else if (e.key === 'ArrowUp') s ? pan(0, -20) : orbit(0, -20);
      else if (e.key === 'ArrowDown') s ? pan(0, 20) : orbit(0, 20);
      else if (e.key === '+' || e.key === '=') zoom(0.85);
      else if (e.key === '-') zoom(1 / 0.85);
      else if (e.key === '0') { frame(); touch(); } else return;
      e.preventDefault();
    }) as never);
    wrap.tabIndex = 0;
    const ro = new ResizeObserver(() => touch());
    ro.observe(stage);
    GsView.cleanup.push(() => ro.disconnect());

    // ---- 道具の帯 ----
    tools.appendChild(htmlButton('全体', 'ガウス全体が入る見え方に戻す (0)', () => { frame(); touch(); }));
    // 部屋・店内のように中から見る撮影 (外からだと壁・もやに隠れる) 向け。中心に立ち、ホイールで進む・戻る
    tools.appendChild(htmlButton('中から', '中心の近くに立って見る (室内の撮影向け。ホイールで進み、「全体」で戻る)', () => { target = [...d.center]; dist = d.radius * 0.05; touch(); }));
    const sel = htmlEl('select');
    sel.setAttribute('aria-label', '上の向き');
    sel.title = '3DGS の座標の上の向き。写真から作った 3DGS (COLMAP) は Y が下向き、測量・CAD の座標は Z が上向きのことが多い';
    for (const [v, t] of Object.entries(UP_LABEL)) { const o = htmlEl('option', null, t); o.value = v; sel.appendChild(o); }
    sel.value = up;
    sel.addEventListener('change', () => { up = sel.value as Up; touch(); });
    tools.appendChild(sel);
    if (d.lods && d.lods.length > 1) {   // 【追加 0.11431】段階つき SOG: 開く段階を選ぶ (選ぶと読み直す)
      const ls = htmlEl('select');
      ls.setAttribute('aria-label', '段階 (LOD)');
      ls.title = '段階つき SOG の細かさ。0 が一番細かい (ガウスが多く、重い)。選ぶと読み直します';
      if (d.lodView || (!d.noAuto && d.lods[0].n > LOD_BUDGET)) { const o = htmlEl('option', null, '自動 (見ている所を細かく)'); o.value = String(LOD_AUTO); ls.appendChild(o); }
      for (const l of d.lods) { const o = htmlEl('option', null, '段階 ' + l.i + ' (' + l.n.toLocaleString('ja-JP') + ' 個)'); o.value = String(l.i); ls.appendChild(o); }
      ls.value = String(d.lodAt);
      ls.addEventListener('change', () => { GsView.lodNext = Number(ls.value); void GsView.show(wrap, file, GsView.alive0, onPoints); });
      tools.appendChild(ls);
    }
    tools.appendChild(htmlButton('背景', '背景を暗い色・明るい色に替える', () => { lightBg = !lightBg; touch(); }));
    // ---- 切り出し (0.11207): 軸ごとの範囲 (分位) と薄いガウスの除外。表示だけを絞る (書き出しはしない) ----
    const cropBox = htmlEl('div', 'pv-crop');
    cropBox.style.cssText = 'display:none;position:absolute;left:8px;top:48px;z-index:3;padding:8px 10px;border-radius:8px;background:rgba(255,255,255,.92);color:#222;font-size:12px;min-width:240px;';
    const cq = { lo: [0, 0, 0], hi: [100, 100, 100], op: 0 };
    let ext: Float64Array | null = null;
    const applyCrop = () => {   // 切り抜きの範囲を部品に渡す
      if (!ext) { k.gs_extent(); ext = new Float64Array(k.memory.buffer, k.f64_ptr() >>> 0, 303).slice(); }
      const e = ext;
      const lo = (a: number) => (cq.lo[a] <= 0 ? -Infinity : e[a * 101 + cq.lo[a]]);   // 軸 a の下の端 (0 % なら切らない)
      const hi = (a: number) => (cq.hi[a] >= 100 ? Infinity : e[a * 101 + cq.hi[a]]);   // 軸 a の上の端 (100 % なら切らない)
      const m = k.gs_crop(lo(0), hi(0), lo(1), hi(1), lo(2), hi(2), cq.op);
      d.shown = m;
      lastDir = null;
      status();
      touch();
    };
    for (const [a, name] of ['X', 'Y', 'Z'].entries()) {
      for (const [side, label] of [['lo', '以上'], ['hi', '以下']] as const) {
        const row = htmlEl('label'); row.style.cssText = 'display:flex;align-items:center;gap:6px;margin:2px 0;';
        const t = htmlEl('span', null, name + ' が ' + label); t.style.cssText = 'width:64px;';
        const r = htmlEl('input') as HTMLInputElement; r.type = 'range'; r.min = '0'; r.max = '100'; r.step = '1'; r.value = side === 'lo' ? '0' : '100'; r.style.flex = '1';
        r.setAttribute('aria-label', name + ' の範囲 (' + label + ')');
        r.addEventListener('input', () => { cq[side][a] = Number(r.value); if (cq.lo[a] > cq.hi[a]) { if (side === 'lo') { cq.hi[a] = cq.lo[a]; } else { cq.lo[a] = cq.hi[a]; } } applyCrop(); });
        row.append(t, r); cropBox.appendChild(row);
      }
    }
    {
      const row = htmlEl('label'); row.style.cssText = 'display:flex;align-items:center;gap:6px;margin:2px 0;';
      const t = htmlEl('span', null, '薄い物を除く'); t.style.cssText = 'width:64px;';
      const r = htmlEl('input') as HTMLInputElement; r.type = 'range'; r.min = '0'; r.max = '90'; r.step = '1'; r.value = '0'; r.style.flex = '1';
      r.setAttribute('aria-label', '不透明度がこれ未満のガウスを描かない (浮いた粒を除く)');
      r.addEventListener('input', () => { cq.op = Number(r.value) / 100; applyCrop(); });
      row.append(t, r); cropBox.appendChild(row);
    }
    // ---- 段階つき SOG の自動: 動きが止まったら、目の位置に合わせて組み立て直す ----
    let lodTimer = 0, lodBusy = false;
    let lodEye: V3 | null = null;
    const swap = (n: number) => {   // 組み立て直した点を描き手に渡し直す
      d.n = n; d.shown = n;
      const cropped = cq.op > 0 || cq.lo.some(v => v > 0) || cq.hi.some(v => v < 100);
      ext = null;
      rend.setSplats(new Float32Array(k.memory.buffer, k.gs_ptr() >>> 0, n * 16));
      gpuSh = k.gs_sh_degree() > 0 && rend.setSh(new Uint8Array(k.memory.buffer, k.gs_sh_ptr() >>> 0, n * 3 * ((k.gs_sh_degree() + 1) ** 2 - 1)), k.gs_sh_degree());
      lastDir = null; lastEye = null;
      if (cropped) applyCrop(); else { status(); touch(); }
    };
    const refine = async () => {
      const view = d.lodView;
      if (!view || lodBusy || !live() || !rend || dead) return;
      const eye = eyeOf();
      if (lodEye && Math.hypot(eye[0] - lodEye[0], eye[1] - lodEye[1], eye[2] - lodEye[2]) < Math.min(d.radius, dist) * 0.1) return;
      lodBusy = true;
      try {
        const n = await view.refine(eye, LOD_BUDGET, () => live() && !dead, (i, all) => { info.textContent = file.name + ' ・ 細かい段階を読んでいます (' + (i + 1) + ' / ' + all + ' 組目)'; });
        if (!live() || dead) return;
        lodEye = eye;
        if (n) swap(n); else status();
      } catch (e) {
        console.debug('段階つき SOG の組み立て直し', e);
        d.lodView = undefined;
        d.note = '段階の自動の切り替えに失敗しました (段階の番号を選ぶと読み直します)';
        status();
      } finally { lodBusy = false; }
      if (live() && !dead) lodLater();
    };
    const lodLater = () => { if (!d.lodView) return; clearTimeout(lodTimer); lodTimer = window.setTimeout(() => { if (pts.size) lodLater(); else void refine(); }, 400); };

    cropBox.appendChild(htmlButton('もとに戻す', '切り出しをやめて全部を描く', () => {
      cq.lo = [0, 0, 0]; cq.hi = [100, 100, 100]; cq.op = 0;
      cropBox.querySelectorAll('input').forEach((x, i) => { (x as HTMLInputElement).value = i % 2 === 0 && i < 6 ? '0' : i < 6 ? '100' : '0'; });
      applyCrop();
    }));
    wrap.appendChild(cropBox);
    tools.appendChild(htmlButton('切り出し', '範囲を絞って見る (軸ごとの範囲と、薄いガウスの除外。表示だけで、ファイルは変わりません)', () => { cropBox.style.display = cropBox.style.display === 'none' ? 'block' : 'none'; }));
    if (onPoints && !d.compressed) tools.appendChild(htmlButton('点群として開く', '位置と色の点だけで見る (今までの点群の画面)', onPoints));

    await attach();
    if (!live()) return;
    onView = lodLater;
    touch();
    cv.focus?.();
    GsView.cleanup.push(() => { dead = true; clearTimeout(shTimer); clearTimeout(lodTimer); });
  },

  dispose() {   // 表示を片付ける
    GsView.gen++;
    if (GsView.raf) cancelAnimationFrame(GsView.raf);
    GsView.raf = 0;
    for (const f of GsView.cleanup) { try { f(); } catch { /* 無視 */ } }
    GsView.cleanup = [];
    try { GsView.rend?.dispose(); } catch { /* 無視 */ }
    GsView.rend = null;
    try { if (GsView.data?.lodView) GsView.data.k.gs_lod_free(); } catch { /* 無視 */ }
    try { GsView.data?.k.gs_free(); } catch { /* 無視 */ }
    GsView.data = null;
    GsView.host = null;
  },
};
