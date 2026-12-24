// 【追加 0.1168】ezpzfile-cad 0.1.0 (MIT、Copyright (c) 2026 EZPZ File、https://github.com/ezpzfile/ezpzfile-cad) の src/cad/mesh/common.ts を写した。
// Qolede で変えた所: 知らせ・誤りの文を日本語に、import の .ts を外した。コメントを日本語に (0.6171)。【変更 0.1168】の印の所 (OBJ の材質のファイル・glTF の別のファイル)。
// (元のファイルの説明) 3D メッシュの読み手 (glTF・OBJ・STL・3DS・FBX) が分け合う道具。
// ezpzfile.com のために一から書いたもの。出力の形は RvtGeometry (types.ts。元はサイトのものをそのまま写した)。
// Web Worker の中で動く (DOM も Node の API も使わない)。
import { MESH_DEDUP_TRIS, MESH_KERNEL_FLOATS, MESH_KERNEL_TRIS, MESH_TRIS } from '../common/limits';
import { openKernels, type KernelsExports } from '../common/kernels';   // 【追加 0.9791】
import { detectTextEncoding } from '../common/text-encoding';   // 【追加 0.2501】

import type { BBox3, GeomBucket, GeomElement, MeshTexture, RvtGeometry, RvtMaterial } from './types';

export type MeshErrorCode = 'unsupported-version' | 'corrupt' | 'encrypted' | 'too-large' | 'not-format';

export class MeshError extends Error {
  code: MeshErrorCode;
  constructor(code: MeshErrorCode, message: string) {
    super(message);
    this.name = 'MeshError';
    this.code = code;
  }
}

export type Progress = (stage: string, ratio: number) => void;
type Info = Record<string, string | number>;
export interface MeshResult { kind: '3d'; geometry: RvtGeometry; info: Info }

/** 【追加 0.5531】3 つの座標が単精度 (Float32Array) に無限大にならずに入るか (|v| ≦ 3.4028234663852886e38。丸めで最大値になる少し上も入るが、ここでは厳しめに見る) */
const F32_MAX = 3.4028234663852886e38;
function f32Fits(p: ArrayLike<number>): boolean { return Math.abs(p[0]) <= F32_MAX && Math.abs(p[1]) <= F32_MAX && Math.abs(p[2]) <= F32_MAX; }   // 3 つの値がすべて f32 で表せる大きさ以内か

// ------------------------------------------------------------------ 伸ばせる型付き配列
export class GrowF32 {
  a: Float32Array; n = 0;
  constructor(cap = 1024) { this.a = new Float32Array(cap); }
  reserve(extra: number) {   // あと extra 個入るように広げる
    if (this.n + extra <= this.a.length) return;
    let c = this.a.length * 2; while (c < this.n + extra) c *= 2;
    const b = new Float32Array(c); b.set(this.a.subarray(0, this.n)); this.a = b;
  }
  push3(x: number, y: number, z: number) { this.reserve(3); const a = this.a, n = this.n; a[n] = x; a[n + 1] = y; a[n + 2] = z; this.n = n + 3; }   // 3 つの数を足す
  push(v: number) { this.reserve(1); this.a[this.n++] = v; }   // 数を 1 つ足す
  append(src: Float32Array) { this.reserve(src.length); this.a.set(src, this.n); this.n += src.length; }   // 【追加 0.9791】
  take(): Float32Array { return this.a.slice(0, this.n); }   // 足した分だけの配列を取り出す
}
/** 【追加 0.5421】倍精度の数を足していく配列 (値は number[] と同じ。OBJ の面の頂点を number[] に伸ばす手間が 100 万面で 0.5 秒あった) */
export class GrowF64 {
  a: Float64Array; n = 0;
  constructor(cap = 4096) { this.a = new Float64Array(cap); }
  push3(x: number, y: number, z: number) {   // 3 つの数を足す
    if (this.n + 3 > this.a.length) { const b = new Float64Array(this.a.length * 2); b.set(this.a); this.a = b; }
    const a = this.a, n = this.n; a[n] = x; a[n + 1] = y; a[n + 2] = z; this.n = n + 3;
  }
  /** 書いた所まで (写さない) */
  view(): Float64Array { return this.a.subarray(0, this.n); }
}
class GrowU32 {
  a: Uint32Array; n = 0;
  constructor(cap = 1024) { this.a = new Uint32Array(cap); }
  reserve(extra: number) {   // あと extra 個入るように広げる
    if (this.n + extra <= this.a.length) return;
    let c = this.a.length * 2; while (c < this.n + extra) c *= 2;
    const b = new Uint32Array(c); b.set(this.a.subarray(0, this.n)); this.a = b;
  }
  push3(x: number, y: number, z: number) { this.reserve(3); const a = this.a, n = this.n; a[n] = x; a[n + 1] = y; a[n + 2] = z; this.n = n + 3; }   // 3 つの数を足す
  push(v: number) { this.reserve(1); this.a[this.n++] = v; }   // 数を 1 つ足す
  append(src: Uint32Array) { this.reserve(src.length); this.a.set(src, this.n); this.n += src.length; }   // 【追加 0.9791】
  take(): Uint32Array { return this.a.slice(0, this.n); }   // 足した分だけの配列を取り出す
}

// ------------------------------------------------------------------ 4×4 の行列 (列優先、glTF と同じ)
export type Mat4 = Float64Array;
export function identity(): Mat4 { const m = new Float64Array(16); m[0] = m[5] = m[10] = m[15] = 1; return m; }   // 4×4 の単位行列
export function mat4Mul(a: Mat4, b: Mat4): Mat4 {   // 4×4 行列の積 a × b
  const r = new Float64Array(16);
  for (let c = 0; c < 4; c++) for (let rr = 0; rr < 4; rr++) {
    let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + rr] * b[c * 4 + k];
    r[c * 4 + rr] = s;
  }
  return r;
}
export function translation(x: number, y: number, z: number): Mat4 { const m = identity(); m[12] = x; m[13] = y; m[14] = z; return m; }   // 平行移動の行列
export function scaling(x: number, y: number, z: number): Mat4 { const m = identity(); m[0] = x; m[5] = y; m[10] = z; return m; }   // 拡大縮小の行列
export function fromQuat(x: number, y: number, z: number, w: number): Mat4 {   // 四元数 (x, y, z, w) から回転の行列を作る
  const m = identity();
  m[0] = 1 - 2 * (y * y + z * z); m[1] = 2 * (x * y + z * w); m[2] = 2 * (x * z - y * w);
  m[4] = 2 * (x * y - z * w); m[5] = 1 - 2 * (x * x + z * z); m[6] = 2 * (y * z + x * w);
  m[8] = 2 * (x * z + y * w); m[9] = 2 * (y * z - x * w); m[10] = 1 - 2 * (x * x + y * y);
  return m;
}
// x・y・z の軸の回りに deg 度回す行列
export function rotX(deg: number): Mat4 { const r = deg * Math.PI / 180, c = Math.cos(r), s = Math.sin(r); const m = identity(); m[5] = c; m[6] = s; m[9] = -s; m[10] = c; return m; }
export function rotY(deg: number): Mat4 { const r = deg * Math.PI / 180, c = Math.cos(r), s = Math.sin(r); const m = identity(); m[0] = c; m[2] = -s; m[8] = s; m[10] = c; return m; }   // Y 軸まわりに deg 度回す行列
export function rotZ(deg: number): Mat4 { const r = deg * Math.PI / 180, c = Math.cos(r), s = Math.sin(r); const m = identity(); m[0] = c; m[1] = s; m[4] = -s; m[5] = c; return m; }   // Z 軸まわりに deg 度回す行列
// 4×4 行列の逆行列 (余因子展開。行列式が 0 なら単位行列)
export function invert(m: Mat4): Mat4 {
  const inv = new Float64Array(16);
  inv[0] = m[5] * m[10] * m[15] - m[5] * m[11] * m[14] - m[9] * m[6] * m[15] + m[9] * m[7] * m[14] + m[13] * m[6] * m[11] - m[13] * m[7] * m[10];
  inv[4] = -m[4] * m[10] * m[15] + m[4] * m[11] * m[14] + m[8] * m[6] * m[15] - m[8] * m[7] * m[14] - m[12] * m[6] * m[11] + m[12] * m[7] * m[10];
  inv[8] = m[4] * m[9] * m[15] - m[4] * m[11] * m[13] - m[8] * m[5] * m[15] + m[8] * m[7] * m[13] + m[12] * m[5] * m[11] - m[12] * m[7] * m[9];
  inv[12] = -m[4] * m[9] * m[14] + m[4] * m[10] * m[13] + m[8] * m[5] * m[14] - m[8] * m[6] * m[13] - m[12] * m[5] * m[10] + m[12] * m[6] * m[9];
  inv[1] = -m[1] * m[10] * m[15] + m[1] * m[11] * m[14] + m[9] * m[2] * m[15] - m[9] * m[3] * m[14] - m[13] * m[2] * m[11] + m[13] * m[3] * m[10];
  inv[5] = m[0] * m[10] * m[15] - m[0] * m[11] * m[14] - m[8] * m[2] * m[15] + m[8] * m[3] * m[14] + m[12] * m[2] * m[11] - m[12] * m[3] * m[10];
  inv[9] = -m[0] * m[9] * m[15] + m[0] * m[11] * m[13] + m[8] * m[1] * m[15] - m[8] * m[3] * m[13] - m[12] * m[1] * m[11] + m[12] * m[3] * m[9];
  inv[13] = m[0] * m[9] * m[14] - m[0] * m[10] * m[13] - m[8] * m[1] * m[14] + m[8] * m[2] * m[13] + m[12] * m[1] * m[10] - m[12] * m[2] * m[9];
  inv[2] = m[1] * m[6] * m[15] - m[1] * m[7] * m[14] - m[5] * m[2] * m[15] + m[5] * m[3] * m[14] + m[13] * m[2] * m[7] - m[13] * m[3] * m[6];
  inv[6] = -m[0] * m[6] * m[15] + m[0] * m[7] * m[14] + m[4] * m[2] * m[15] - m[4] * m[3] * m[14] - m[12] * m[2] * m[7] + m[12] * m[3] * m[6];
  inv[10] = m[0] * m[5] * m[15] - m[0] * m[7] * m[13] - m[4] * m[1] * m[15] + m[4] * m[3] * m[13] + m[12] * m[1] * m[7] - m[12] * m[3] * m[5];
  inv[14] = -m[0] * m[5] * m[14] + m[0] * m[6] * m[13] + m[4] * m[1] * m[14] - m[4] * m[2] * m[13] - m[12] * m[1] * m[6] + m[12] * m[2] * m[5];
  inv[3] = -m[1] * m[6] * m[11] + m[1] * m[7] * m[10] + m[5] * m[2] * m[11] - m[5] * m[3] * m[10] - m[9] * m[2] * m[7] + m[9] * m[3] * m[6];
  inv[7] = m[0] * m[6] * m[11] - m[0] * m[7] * m[10] - m[4] * m[2] * m[11] + m[4] * m[3] * m[10] + m[8] * m[2] * m[7] - m[8] * m[3] * m[6];
  inv[11] = -m[0] * m[5] * m[11] + m[0] * m[7] * m[9] + m[4] * m[1] * m[11] - m[4] * m[3] * m[9] - m[8] * m[1] * m[7] + m[8] * m[3] * m[5];
  inv[15] = m[0] * m[5] * m[10] - m[0] * m[6] * m[9] - m[4] * m[1] * m[10] + m[4] * m[2] * m[9] + m[8] * m[1] * m[6] - m[8] * m[2] * m[5];
  let det = m[0] * inv[0] + m[1] * inv[4] + m[2] * inv[8] + m[3] * inv[12];
  if (!det || !Number.isFinite(det)) return identity();
  det = 1 / det;
  for (let i = 0; i < 16; i++) inv[i] *= det;
  return inv;
}
function det3(m: Mat4): number {   // 行列の左上 3×3 の行列式
  return m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2]);
}
/** Y が上 (glTF・OBJ・FBX の既定) から Z が上へ: (x, y, z) → (x, -z, y) */
export const Y_UP_TO_Z_UP: Mat4 = (() => { const m = new Float64Array(16); m[0] = 1; m[6] = 1; m[9] = -1; m[15] = 1; return m; })();

// ------------------------------------------------------------------ 色
export function linearToSrgb(c: number): number {
  c = Math.min(1, Math.max(0, c));
  return c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;
}
export const DEFAULT_GREY: [number, number, number] = [0.72, 0.72, 0.72];

/**
 * 【追加 0.2062】画像の下が v = 0 の向き (OBJ・FBX・3DS) のテクスチャーの座標を、拡大・移動 (xf = [su, ou, sv, ov]。three.js の repeat・offset と同じく
 * 元の座標に掛ける) してから、glTF の向き (画像の上が v = 0) に返す
 */
export function uvFromBottom(u: number, v: number, xf: ArrayLike<number> | null): [number, number] {
  const a = xf ? xf[0] * u + xf[1] : u, b = xf ? xf[2] * v + xf[3] : v;
  return [Number.isFinite(a) ? a : 0, Number.isFinite(b) ? 1 - b : 0];
}

// ------------------------------------------------------------------ 文字の道具
export function latin1(bytes: Uint8Array, start = 0, end = bytes.length): string {
  let s = '';
  for (let i = start; i < end; i += 8192) s += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, Math.min(end, i + 8192))));
  return s;
}
export function utf8(bytes: Uint8Array): string { return new TextDecoder('utf-8', { fatal: false }).decode(bytes); }   // バイト列を UTF-8 の文字列にする (不正なバイトは置き換える)
/** 文字を読む: UTF-8 として正しければ UTF-8、そうでなければ推し量った文字コード (Shift_JIS・EUC-JP など) */
// 【変更 0.2501】UTF-8 でなければ common/text-encoding の推し量り (Shift_JIS・EUC-JP ほか) で読む。0.2500 までは Latin-1 で読み、
// OBJ・STL の Shift_JIS のグループ・材料・solid の名前が化けた (「擁壁」→「•Ç」。同じ OBJ の .mtl は Shift_JIS で読んでいた。E3)
export function decodeText(bytes: Uint8Array): string {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { /* 下で推し量る */ }
  try { return new TextDecoder(detectTextEncoding(bytes).enc).decode(bytes); } catch { return new TextDecoder('latin1').decode(bytes); }
}

// ------------------------------------------------------------------ 形の組み立て
export interface MatSpec {
  name: string;
  color: [number, number, number];   // 表示の色 0〜1 (sRGB)
  opacity?: number;
  textureName?: string;
  texture?: MeshTexture;             // 【追加 0.2062】貼る画像。あれば入れ物は頂点ごとのテクスチャーの座標 (uv) も持つ
  schema?: string;                   // 例 'glTF pbrMetallicRoughness'・'OBJ usemtl'・'FBX Lambert'
  roughness?: number;
  metallic?: boolean;
}
export interface ElemSpec {
  name: string | null;
  className: string;
  categoryName?: string | null;
  typeName?: string | null;
  familyName?: string | null;
}
interface BucketAcc {
  mat: MatSpec; materialId: number;
  pos: GrowF32; nrm: GrowF32; idx: GrowU32;
  uv: GrowF32 | null;   // 【追加 0.2062】貼る画像のある入れ物だけ
  ranges: Array<{ elementId: number; start: number; count: number }>;
}

// メッシュを材料ごとの入れ物 (bucket) に溜め、要素の範囲・警告・範囲の箱を持つ
export class GeomBuilder {
  warnings: string[] = [];
  private warnCounts = new Map<string, number>();
  private buckets: BucketAcc[] = [];
  private bucketByKey = new Map<string, number>();
  private elements: GeomElement[] = [];
  private elBox = new Map<number, BBox3>();
  private lines: GrowF32 = new GrowF32(64);
  triangles = 0;
  skippedFaces = 0;
  maxTriangles: number;
  private t0 = Date.now();
  private capped = false;

  constructor(maxTriangles = MESH_TRIS) { this.maxTriangles = maxTriangles; }

  /** 知らせを足す。同じ鍵の知らせは 1 行にまとめて数を付ける */
  warn(msg: string, key?: string) {
    const k = key ?? msg;
    const n = this.warnCounts.get(k) ?? 0;
    this.warnCounts.set(k, n + 1);
    if (n === 0) { this.warnKeys.push(k); this.warnMsg.set(k, msg); this.warnings.push(msg); }
  }
  private warnKeys: string[] = [];
  private warnMsg = new Map<string, string>();

  bucket(key: string, mat: MatSpec): number {   // 材質 mat の入れ物の番号 (無ければ作る)
    let i = this.bucketByKey.get(key);
    if (i !== undefined) return i;
    i = this.buckets.length;
    this.buckets.push({ mat, materialId: i, pos: new GrowF32(), nrm: new GrowF32(), idx: new GrowU32(), uv: mat.texture ? new GrowF32() : null, ranges: [] });
    this.bucketByKey.set(key, i);
    return i;
  }

  element(spec: ElemSpec): number {   // 部材を足し、その番号 (1 から) を返す
    const id = this.elements.length + 1;
    this.elements.push({
      id, category: null, categoryName: spec.categoryName ?? null, className: spec.className,
      name: spec.name ?? null, typeName: spec.typeName ?? null, familyName: spec.familyName ?? null,
      levelId: null, levelName: null, bbox: null,
    });
    return id;
  }

  /** 線分 (x0,y0,z0,x1,y1,z1 …)。すでに出力の座標 (例: glTF の LINES の部品) */
  addLines(seg: ArrayLike<number>, m: Mat4 | null) {
    // 【変更 0.5531】端が数でない (NaN・無限大・単精度に入らない) 線分は入れない。0.5521 までは OBJ の l で -1e309 の頂点を結ぶ線も入れ、
    //   無限大の座標の線を渡していた (三角形の方は描かない)
    const A = [0, 0, 0], B = [0, 0, 0];
    const at = (j: number, out: number[]) => {   // 線の端の点を取り出す (変換があれば掛ける)
      const x = seg[j], y = seg[j + 1], z = seg[j + 2];
      if (m) { out[0] = m[0] * x + m[4] * y + m[8] * z + m[12]; out[1] = m[1] * x + m[5] * y + m[9] * z + m[13]; out[2] = m[2] * x + m[6] * y + m[10] * z + m[14]; }
      else { out[0] = x; out[1] = y; out[2] = z; }
    };
    for (let i = 0; i + 5 < seg.length; i += 6) {
      at(i, A); at(i + 3, B);
      if (!Number.isFinite(A[0] + A[1] + A[2] + B[0] + B[1] + B[2]) || !f32Fits(A) || !f32Fits(B)) continue;
      this.lines.push3(A[0], A[1], A[2]); this.lines.push3(B[0], B[1], B[2]);
    }
  }

  /**
   * 添字付きの三角形のメッシュを 1 つ足す。
   * pos: メッシュの局所座標の xyz。m: 局所から出力 (メートル、Z が上) への行列、または null。
   * nrm: 頂点ごとの法線 (局所座標)、または null (null なら面ごとの法線を計算し、頂点を添字なしに並べ直す)。
   * idx: 三角形の添字、または null (順の並び)。
   * 【追加 0.2062】uv: 頂点ごとのテクスチャーの座標 (u・v) か null。入れ物に貼る画像があるときだけ使う (無ければ 0, 0)
   */
  addMesh(elementId: number, bucketIdx: number, pos: ArrayLike<number>, nrm: ArrayLike<number> | null, idx: ArrayLike<number> | null, m: Mat4 | null, uv: ArrayLike<number> | null = null) {
    const nv = Math.floor(pos.length / 3);
    const ntri = idx ? Math.floor(idx.length / 3) : Math.floor(nv / 3);
    if (ntri === 0 || nv === 0) return;
    if (!this.room(ntri)) return;
    // 【変更 0.9791】三角形を出力の座標にして入れ物に足す所 (下の 2 つの道) を計算の部品 (rust/kernels の mesh.rs の mesh_add) に移した。
    //   0.9790 までの TypeScript は tests/unit/ref/mesh-common-ts.ts (試験 wasm-kernels-9791 が結果を比べる)。
    //   ・頂点ごとの法線があれば: 頂点をそのまま並べ、数でない位置 (NaN・無限大・単精度に入らない) の頂点を使う三角形は描かない (【変更 0.5531】)。
    //     長さが数でない・0 の向きは上向き
    //   ・無ければ面ごとの法線 (平らな陰): 添字を外して並べ直す
    //   添字の無い平らなメッシュは三角形 MESH_KERNEL_TRIS 個ずつ渡す (部品のメモリーを小さく保つ)
    const b = this.buckets[bucketIdx];
    const k = this.kern();
    const call = this.callOf(elementId, m, !!b.uv && !!uv && uv.length >= nv * 2);
    const start = b.idx.n;
    let added = 0;
    if (!(nrm && nrm.length >= nv * 3) && !idx && ntri > MESH_KERNEL_TRIS) {
      for (let t0 = 0; t0 < ntri; t0 += MESH_KERNEL_TRIS) {
        const t1 = Math.min(ntri, t0 + MESH_KERNEL_TRIS);
        added += this.kAdd(k, b, call, part(pos, t0 * 9, t1 * 9), null, null, call.uvOk ? part(uv!, t0 * 6, t1 * 6) : null);
      }
    } else added = this.kAdd(k, b, call, pos, nrm && nrm.length >= nv * 3 ? nrm : null, idx, call.uvOk ? uv : null);
    this.addRange(b, elementId, start, added);
  }

  /** 【追加 0.9791】2 進の STL の三角形 n 個 (bytes の 84 バイト目から 50 バイトずつ) を、色の無い 1 つのメッシュとして足す (addMesh(…, null, null, null) と同じ)。
   *  0.9790 までは stl.ts が Float32Array に読んでから addMesh に渡した。ここでは部品が記録から直に読む */
  addStlBinary(elementId: number, bucketIdx: number, bytes: Uint8Array, n: number, onProgress?: Progress) {
    if (n === 0 || !this.room(n)) return;
    const b = this.buckets[bucketIdx];
    const k = this.kern();
    const call = this.callOf(elementId, null, false);
    const start = b.idx.n;
    let added = 0;
    for (let t0 = 0; t0 < n; t0 += MESH_KERNEL_TRIS) {
      const t1 = Math.min(n, t0 + MESH_KERNEL_TRIS), len = (t1 - t0) * 50;
      const p = k.alloc8(len) >>> 0;
      new Uint8Array(k.memory.buffer, p, len).set(bytes.subarray(84 + t0 * 50, 84 + t1 * 50));
      const pp = k.mesh_stl(p, t1 - t0) >>> 0;
      k.free8(p, len);
      added += this.kAddPlaced(k, b, call, pp, 0, (t1 - t0) * 9, 0, 0, 0, 0, 0, 0, 0);
      if (onProgress) onProgress('triangles', t1 / n);
    }
    this.addRange(b, elementId, start, added);
  }

  // 三角形の上限を超えるなら知らせて false
  private room(ntri: number): boolean {
    if (this.triangles + ntri > this.maxTriangles) {
      if (!this.capped) this.warn(`三角形の数が上限 (${this.maxTriangles.toLocaleString('ja-JP')}) に達したので、残りは描いていません`);
      this.capped = true;
      this.skippedFaces += ntri;
      return false;
    }
    return true;
  }
  // 【追加 0.9791】この GeomBuilder の計算の部品 (finish で捨てる)
  private k: KernelsExports | null = null;
  private kern(): KernelsExports { return (this.k ??= openKernels()); }
  // 1 回の addMesh の分の行列 (m と法線の行列 = 左上の 3×3 の逆行列の転置)・裏返し・要素の範囲
  private callOf(elementId: number, m: Mat4 | null, uvOk: boolean) {
    let mat: Float64Array | null = null;
    if (m) {
      mat = new Float64Array(32); mat.set(m.subarray(0, 16));
      const inv = invert(m); for (let c = 0; c < 3; c++) for (let r = 0; r < 3; r++) mat[16 + c * 4 + r] = inv[r * 4 + c];
    }
    let box = this.elBox.get(elementId);
    if (!box) { box = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] }; this.elBox.set(elementId, box); }
    return { mat, flip: m ? det3(m) < 0 : false, box, uvOk };
  }
  // 入力を部品のメモリーに置いて mesh_add を呼ぶ (位置は Float32Array ならそのまま、ほかは f64。添字は Uint32Array ならそのまま、ほかは f64)
  private kAdd(k: KernelsExports, b: BucketAcc, call: ReturnType<GeomBuilder['callOf']>, pos: ArrayLike<number>, nrm: ArrayLike<number> | null, idx: ArrayLike<number> | null, uv: ArrayLike<number> | null): number {
    const held: Array<[number, number]> = [];
    const place = (a: ArrayLike<number>, f32: boolean, u32: boolean): number => {   // 数の並びを部品のメモリーに置く
      const bytes = a.length * (f32 || u32 ? 4 : 8), p = k.alloc8(bytes) >>> 0;
      held.push([p, bytes]);
      if (f32) new Float32Array(k.memory.buffer, p, a.length).set(a);
      else if (u32) new Uint32Array(k.memory.buffer, p, a.length).set(a);
      else new Float64Array(k.memory.buffer, p, a.length).set(a);
      return p;
    };
    try {
      const pf32 = pos instanceof Float32Array, iu32 = idx instanceof Uint32Array;
      const pp = place(pos, pf32, false);
      const np = nrm ? place(nrm, false, false) : 0;
      const ip = idx ? place(idx, false, iu32) : 0;
      const up = uv ? place(uv, false, false) : 0;
      return this.kAddPlaced(k, b, call, pp, pf32 ? 0 : 1, pos.length, np, nrm ? nrm.length : 0, ip, idx ? (iu32 ? 2 : 1) : 0, idx ? idx.length : 0, up, uv ? uv.length : 0);
    } finally {
      for (const [p, n] of held) k.free8(p, n);
    }
  }
  private kAddPlaced(k: KernelsExports, b: BucketAcc, call: ReturnType<GeomBuilder['callOf']>, pp: number, pt: number, pn: number, np: number, nn: number, ip: number, it: number, inn: number, up: number, un: number): number {   // 部品 (kernels) で、置き方を掛けた形を入れ物に足す
    const mp = call.mat ? k.alloc8(256) >>> 0 : 0, bp = k.alloc8(48) >>> 0;
    if (call.mat) new Float64Array(k.memory.buffer, mp, 32).set(call.mat);
    const B = call.box, bx = new Float64Array(k.memory.buffer, bp, 6);
    bx[0] = B.min[0]; bx[1] = B.min[1]; bx[2] = B.min[2]; bx[3] = B.max[0]; bx[4] = B.max[1]; bx[5] = B.max[2];
    const added = k.mesh_add(pp, pt, pn, np, nn, ip, it, inn, up, un, b.uv ? 1 : 0, mp, call.flip ? 1 : 0, b.pos.n / 3, bp) >>> 0;
    const mem = k.memory.buffer, r = new Float64Array(mem, bp, 6);
    B.min[0] = r[0]; B.min[1] = r[1]; B.min[2] = r[2]; B.max[0] = r[3]; B.max[1] = r[4]; B.max[2] = r[5];
    if (mp) k.free8(mp, 256);
    k.free8(bp, 48);
    this.skippedFaces += k.mesh_skipped();
    const f32 = (kind: number) => new Float32Array(mem, k.mesh_out_ptr(kind) >>> 0, k.mesh_out_len(kind) >>> 0);   // 部品の結果の並び (32 ビットの実数)
    b.pos.append(f32(0)); b.nrm.append(f32(1));
    if (b.uv) b.uv.append(f32(2));
    b.idx.append(new Uint32Array(mem, k.mesh_out_ptr(3) >>> 0, k.mesh_out_len(3) >>> 0));
    return added;
  }
  // 足した三角形を要素の範囲 (ranges) に
  private addRange(b: BucketAcc, elementId: number, start: number, added: number) {
    if (added === 0) return;
    this.triangles += added;
    const last = b.ranges[b.ranges.length - 1];
    if (last && last.elementId === elementId && last.start + last.count === start) last.count += added * 3;
    else b.ranges.push({ elementId, start, count: added * 3 });
  }

  /** ここまでに足したすべての範囲 (postScale の前の出力の座標) */
  extents(): BBox3 | null {
    const bb: BBox3 = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
    for (const b of this.elBox.values()) for (let k = 0; k < 3; k++) { bb.min[k] = Math.min(bb.min[k], b.min[k]); bb.max[k] = Math.max(bb.max[k], b.max[k]); }
    return Number.isFinite(bb.min[0]) ? bb : null;
  }

  /** 【追加 0.9791】位置に倍率 s を掛け (1 なら掛けない)、範囲 bbox を広げる。cosLim があれば目立つ辺も作って返す (無ければ null)。
   *  輪郭線を作らないときは数 MESH_KERNEL_FLOATS 個ずつ渡す */
  private scaleBox(positions: Float32Array, idx: GrowU32, s: number, bbox: BBox3, cosLim: number | null): Float32Array | null {
    const k = this.kern();
    const bp = k.alloc8(48) >>> 0;
    const bx = new Float64Array(k.memory.buffer, bp, 6);
    bx[0] = bbox.min[0]; bx[1] = bbox.min[1]; bx[2] = bbox.min[2]; bx[3] = bbox.max[0]; bx[4] = bbox.max[1]; bx[5] = bbox.max[2];
    const step = cosLim === null ? MESH_KERNEL_FLOATS : Math.max(positions.length, 1);
    let edges: Float32Array | null = null;
    for (let i0 = 0; i0 < positions.length; i0 += step) {
      const sub = positions.subarray(i0, Math.min(positions.length, i0 + step)), pb = sub.length * 4;
      const pp = k.alloc8(pb) >>> 0;
      new Float32Array(k.memory.buffer, pp, sub.length).set(sub);
      k.mesh_scale_box(pp, sub.length, s, bp);
      sub.set(new Float32Array(k.memory.buffer, pp, sub.length));
      if (cosLim !== null) {
        const ib = idx.n * 4, ip = k.alloc8(ib) >>> 0;
        new Uint32Array(k.memory.buffer, ip, idx.n).set(idx.a.subarray(0, idx.n));
        const n = k.mesh_edges(pp, sub.length, ip, idx.n, cosLim) >>> 0;
        edges = new Float32Array(n);
        edges.set(new Float32Array(k.memory.buffer, k.mesh_out_ptr(4) >>> 0, n));
        k.free8(ip, ib);
      }
      k.free8(pp, pb);
    }
    const r = new Float64Array(k.memory.buffer, bp, 6);
    bbox.min[0] = r[0]; bbox.min[1] = r[1]; bbox.min[2] = r[2]; bbox.max[0] = r[3]; bbox.max[1] = r[4]; bbox.max[2] = r[5];
    k.free8(bp, 48);
    return edges;
  }

  // 溜めた三角形を表示の形 (入れ物・材料・テクスチャー・範囲・稜線) にまとめる
  finish(opts: { postScale?: number; edges?: boolean; edgeAngleDeg?: number } = {}): RvtGeometry {
    const s = opts.postScale ?? 1;
    const buckets: GeomBucket[] = [];
    const materials: RvtMaterial[] = [];
    const textures: MeshTexture[] = [], texIdx = new Map<MeshTexture, number>();   // 【追加 0.2062】
    const bbox: BBox3 = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
    const withEdges = opts.edges !== false && this.triangles <= MESH_DEDUP_TRIS;   // 【追加 0.9791】
    const cosLim = Math.cos(((opts.edgeAngleDeg ?? 35) * Math.PI) / 180);
    const featured: Array<Float32Array | null> = [];
    for (const b of this.buckets) {
      if (b.idx.n === 0) continue;
      const positions = b.pos.take();
      // 【変更 0.9791】倍率・範囲・目立つ辺は計算の部品 (mesh.rs の mesh_scale_box・mesh_edges)
      const ed = this.scaleBox(positions, b.idx, s, bbox, withEdges ? cosLim : null);
      const materialId = materials.length + 1;
      const mat = b.mat;
      materials.push({
        id: materialId, name: mat.name, materialClass: null, color: mat.color, opacity: mat.opacity ?? 1,
        appearance: {
          kind: mat.opacity !== undefined && mat.opacity < 0.6 ? 'glass' : mat.metallic ? 'metal' : 'generic',
          schema: mat.schema ?? null, assetName: mat.name, assetCategory: null, color: mat.color,
          ...(mat.textureName ? { textureName: mat.textureName } : {}),
          ...(mat.roughness !== undefined ? { roughness: mat.roughness } : {}),
          ...(mat.metallic !== undefined ? { metallic: mat.metallic } : {}),
        },
      });
      const bucket: GeomBucket = {
        category: null, categoryName: mat.name, color: mat.color, materialId,
        positions, normals: b.nrm.take(), indices: b.idx.take(), ranges: b.ranges,
      };
      if (mat.opacity !== undefined && mat.opacity < 1) bucket.opacity = mat.opacity;
      if (b.uv && mat.texture) {   // 【追加 0.2062】
        let t = texIdx.get(mat.texture);
        if (t === undefined) { t = textures.length; textures.push(mat.texture); texIdx.set(mat.texture, t); }
        bucket.uvs = b.uv.take();
        bucket.texture = t;
      }
      buckets.push(bucket);
      featured.push(ed);
    }
    this.k = null;   // 【追加 0.9791】部品を捨てる (メモリーを放す)
    for (const e of this.elements) {
      const b = this.elBox.get(e.id);
      if (b && Number.isFinite(b.min[0])) e.bbox = { min: [b.min[0] * s, b.min[1] * s, b.min[2] * s], max: [b.max[0] * s, b.max[1] * s, b.max[2] * s] };
    }
    if (this.lines.n) for (let i = 0; i < this.lines.n; i++) {
      const v = this.lines.a[i] * s, k = i % 3; this.lines.a[i] = v;
      if (v < bbox.min[k]) bbox.min[k] = v; if (v > bbox.max[k]) bbox.max[k] = v;
    }
    if (!Number.isFinite(bbox.min[0])) { bbox.min = [0, 0, 0]; bbox.max = [0, 0, 0]; }
    let edges: RvtGeometry['edges'];
    if (opts.edges !== false) {
      edges = [];
      if (withEdges) {
        for (let i = 0; i < buckets.length; i++) { const e = featured[i]; if (e && e.length) edges.push({ category: null, categoryName: buckets[i].categoryName, positions: e }); }
      } else this.warn('形が大きいので、輪郭の線は作っていません');
      if (this.lines.n) edges.push({ category: null, positions: this.lines.take() });
    }
    const geometry: RvtGeometry = {
      units: 'm', up: 'z', bbox, buckets, elements: this.elements, materials,
      stats: { elements: this.elements.length, triangles: this.triangles, skippedFaces: this.skippedFaces, ms: Date.now() - this.t0 },
      warnings: this.warnKeys.map((k) => { const n = this.warnCounts.get(k) ?? 1, m = this.warnMsg.get(k) ?? k; return n > 1 ? `${m} (x${n})` : m; }),
    };
    if (edges) geometry.edges = edges;
    if (textures.length) geometry.textures = textures;
    return geometry;
  }
}

// 【削除 0.9791】目立つ辺 (featureEdges: 位置で頂点をまとめ、境界の辺と、面どうしの角度が限りより鋭い辺を残す) は rust/kernels の mesh.rs の mesh_edges に移した
//   (0.9790 までの TypeScript は tests/unit/ref/mesh-common-ts.ts)

/** 【追加 0.9791】ArrayLike の [from, to) (型付き配列は写さずに、ほかは数の並びに写す) */
function part(a: ArrayLike<number>, from: number, to: number): ArrayLike<number> {
  if (a instanceof Float32Array || a instanceof Float64Array || a instanceof Uint32Array) return a.subarray(from, to);
  const out = new Float64Array(Math.max(0, Math.min(to, a.length) - from));
  for (let i = 0; i < out.length; i++) out[i] = a[from + i];
  return out;
}

// ------------------------------------------------------------------ 単位の無い形式 (OBJ・STL) の単位の見当
/** メートルへの倍率と、見当の説明の文を返す */
export function guessUnits(ext: BBox3 | null, hint?: 'mm' | 'm' | 'cm' | 'in' | null, mmAbove = 200): { scale: number; unit: string; why: string } {
  if (hint) {
    const s = { mm: 0.001, m: 1, cm: 0.01, in: 0.0254 }[hint];
    return { scale: s, unit: hint, why: `単位は見出しの指定 (${hint}) に従いました` };
  }
  // 【変更 0.5541】形が無いとき why は空 (呼ぶ側は単位の知らせを出さない)。0.5531 までは「形が無いので、m とみなしました」を返し、
  //   OBJ・3DS・STL の知らせが「OBJ は単位を持たないので、形が無いので、m とみなしました」と崩れた (形の無いことは表示の側が別に知らせる)
  if (!ext) return { scale: 1, unit: 'm', why: '' };
  const size = Math.max(ext.max[0] - ext.min[0], ext.max[1] - ext.min[1], ext.max[2] - ext.min[2]);
  if (size > mmAbove) return { scale: 0.001, unit: 'mm', why: `一番長い辺が ${fmt(size)} なので mm とみなしました` };
  return { scale: 1, unit: 'm', why: `一番長い辺が ${fmt(size)} なので m とみなしました` };
}
function fmt(v: number): string { return v >= 100 ? v.toFixed(0) : v.toPrecision(3); }   // 数を表示用に整える (100 以上は整数、未満は有効数字 3 桁)

