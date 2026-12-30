// 【追加 0.9801】凍結: accessor の読みと形の回りを rust/kernels (gltf.rs) に移す前の src/mesh/gltf.ts (0.8521 のまま)。
// 試験 wasm-kernels-9801 が今の readGltf と結果を比べる。直さない (import の位置だけ変えた)。
// =================================================================================================
// 【追加 0.1168】ezpzfile-cad 0.1.0 (MIT、Copyright (c) 2026 EZPZ File、https://github.com/ezpzfile/ezpzfile-cad) の src/cad/mesh/gltf.ts を写した。
// Qolede で変えた所: 知らせ・誤りの文を日本語に、import の .ts を外した。コメントを日本語に (0.6171)。【変更 0.1168】の印の所 (OBJ の材質のファイル・glTF の別のファイル)。
// glTF 2.0 の読み取り (データ URI を埋めた .gltf の JSON と .glb)。ほかのコードを見ずに、
// Khronos の glTF 2.0 の仕様書 (https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html) と
// 拡張の仕様書 https://github.com/KhronosGroup/glTF/tree/main/extensions (文だけ) から書いた。
// glTF は Y が上でメートル。Z が上に直す。

import { MESH_TRIS, MESH_MESHOPT_BYTES } from '../../../src/common/limits';   // 【追加 0.1281】【変更 0.1422】
import { base64ToBytes } from '../../../src/common/wasm/base64';   // 【追加 0.1821】
import { MeshoptDecoder } from 'meshoptimizer/decoder';
import { decodeDraco } from '../../../src/mesh/draco';   // 【追加 0.1423】   // 【追加 0.1422】meshoptimizer 1.3.0 (MIT) の復号 (WebAssembly を中に持つ 29 KB)
import {
  GeomBuilder, MeshError, Y_UP_TO_Z_UP, fromQuat, identity, linearToSrgb, mat4Mul, scaling, translation, utf8,
  DEFAULT_GREY, type Mat4, type MatSpec, type MeshResult, type Progress,
} from './mesh-common-ts';
import type { MeshTexture } from '../../../src/mesh/types';

/* eslint-disable @typescript-eslint/no-explicit-any */
type J = any;

export function sniffGltf(bytes: Uint8Array): boolean {
  if (bytes.length >= 12 && bytes[0] === 0x67 && bytes[1] === 0x6c && bytes[2] === 0x54 && bytes[3] === 0x46) return true; // 'glTF'
  // JSON: { で始まり、"asset" と版 (version) がある
  let i = 0;
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) i = 3;
  while (i < bytes.length && (bytes[i] === 32 || bytes[i] === 9 || bytes[i] === 10 || bytes[i] === 13)) i++;
  if (bytes[i] !== 0x7b) return false;
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, Math.min(bytes.length, 1 << 20)));
  return /"asset"\s*:/.test(head) && /"version"\s*:\s*"2/.test(head);
}

const COMP: Record<number, { size: number; get: (dv: DataView, o: number) => number; norm: number }> = {
  5120: { size: 1, get: (d, o) => d.getInt8(o), norm: 127 },
  5121: { size: 1, get: (d, o) => d.getUint8(o), norm: 255 },
  5122: { size: 2, get: (d, o) => d.getInt16(o, true), norm: 32767 },
  5123: { size: 2, get: (d, o) => d.getUint16(o, true), norm: 65535 },
  5125: { size: 4, get: (d, o) => d.getUint32(o, true), norm: 4294967295 },
  5126: { size: 4, get: (d, o) => d.getFloat32(o, true), norm: 1 },
};
const NCOMP: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };

/** 【追加 0.1168】uri を名前にする (%xx を戻す。壊れた %xx はそのまま) */
function safeUri(uri: string): string { try { return decodeURIComponent(uri); } catch { return uri; } }

class Unreadable extends Error { why: string; constructor(why: string) { super(why); this.why = why; } }
/** 【追加 0.1461】バイトの位置・長さ・間隔の欄 (byteOffset・byteLength・byteStride・count) は 0 以上の整数だけ。省けば d。
 *  0.1460 までは負の数・小数・大きすぎる数を確かめず、負の byteOffset で DataView の範囲の外 (英語の RangeError) になった (22 回目のレビューの R2) */
const byteNum = (v: unknown, what: string, d = 0): number => {
  if (v === undefined) return d;
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0) throw new Unreadable(`${what} is not a non-negative integer`);
  return v;
};

/** 【変更 0.1168】externals: 別のファイルのデータ (.bin)。uri (decodeURIComponent した名前) → 中身。Qolede が同じフォルダから探して渡す */
export async function readGltf(bytes: Uint8Array, onProgress?: Progress, externals?: Record<string, Uint8Array> | null): Promise<MeshResult> {
  const t0 = Date.now();
  const gb = new GeomBuilder();
  let json: J;
  let bin: Uint8Array | null = null;
  let container = 'gltf';
  if (bytes.length >= 12 && bytes[0] === 0x67 && bytes[1] === 0x6c && bytes[2] === 0x54 && bytes[3] === 0x46) {
    container = 'glb';
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const version = dv.getUint32(4, true);
    if (version !== 2) throw new MeshError('unsupported-version', `GLB の入れ物の版 ${version} は読めません (glTF 2.0 だけ)`);
    const total = Math.min(dv.getUint32(8, true), bytes.length);
    if (dv.getUint32(8, true) > bytes.length) gb.warn('GLB のファイルが途中で切れています');
    let o = 12;
    while (o + 8 <= total) {
      const clen = dv.getUint32(o, true), ctype = dv.getUint32(o + 4, true);
      const data = bytes.subarray(o + 8, Math.min(total, o + 8 + clen));
      if (ctype === 0x4e4f534a && !json) { try { json = JSON.parse(utf8(data)); } catch { throw new MeshError('corrupt', 'GLB の JSON の塊が JSON として読めません'); } }
      else if (ctype === 0x004e4942 && !bin) bin = data;
      o += 8 + clen + ((4 - (clen % 4)) % 4);
    }
    if (!json) throw new MeshError('corrupt', 'GLB に JSON の塊がありません');
  } else {
    try { json = JSON.parse(utf8(bytes)); } catch { throw new MeshError('not-format', 'glTF (JSON) のファイルではありません'); }
  }
  const ver = String(json?.asset?.version ?? '');
  if (!ver.startsWith('2')) throw new MeshError('unsupported-version', `glTF の版「${ver || '不明'}」は読めません (2.0 だけ。1.0 は作りが違う)`);
  onProgress?.('json', 0.05);

  const used: string[] = json.extensionsUsed ?? [];
  const required: string[] = json.extensionsRequired ?? [];
  const SUPPORTED = new Set(['KHR_mesh_quantization', 'KHR_materials_unlit', 'KHR_materials_emissive_strength', 'KHR_texture_transform', 'KHR_materials_pbrSpecularGlossiness', 'KHR_materials_transmission', 'KHR_materials_volume', 'KHR_materials_ior', 'KHR_materials_specular', 'KHR_materials_clearcoat', 'KHR_materials_sheen', 'KHR_materials_iridescence', 'KHR_materials_anisotropy', 'KHR_materials_dispersion', 'KHR_materials_diffuse_transmission', 'KHR_materials_variants', 'KHR_lights_punctual', 'KHR_texture_basisu', 'EXT_texture_webp', 'EXT_texture_avif', 'EXT_mesh_gpu_instancing', 'KHR_xmp_json_ld', 'KHR_animation_pointer', 'KHR_node_visibility']);
  for (const r of required) if (!SUPPORTED.has(r) && !/draco|meshopt/i.test(r)) gb.warn(`必須の拡張 ${r} に対応していないので、形が違って見えるかもしれません`);

  // ---- バッファー
  const buffers: Array<Uint8Array | null> = [];
  const bufWhy: string[] = [];
  (json.buffers ?? []).forEach((b: J, i: number) => {
    if (b.uri === undefined) {
      if (container === 'glb' && i === 0 && bin) { buffers.push(bin); bufWhy.push(''); }
      else { buffers.push(null); bufWhy.push(b.extensions?.EXT_meshopt_compression?.fallback || b.extensions?.KHR_meshopt_compression?.fallback ? 'meshopt fallback buffer (no data)' : 'buffer has no data'); }
      return;
    }
    const uri: string = b.uri;
    const m = /^data:([^,]*?)(;base64)?,(.*)$/s.exec(uri);
    if (m) {
      try {
        if (m[2]) buffers.push(base64ToBytes(m[3]));   // 【変更 0.1821】common/base64 (31 回目のレビュー F1。0.1820 までは atob の写し)
        else buffers.push(new TextEncoder().encode(decodeURIComponent(m[3])));
        bufWhy.push('');
      } catch { buffers.push(null); bufWhy.push('data URI could not be decoded'); }
    } else if (externals && externals[safeUri(uri)]) {   // 【追加 0.1168】
      buffers.push(externals[safeUri(uri)]); bufWhy.push('');
    } else {
      buffers.push(null);
      bufWhy.push(`external file "${safeUri(uri)}"`);
      gb.warn(`データ ${i} の別のファイル「${safeUri(uri)}」が同じフォルダに無いので、それを使う形は描いていません`);
    }
  });
  // 【追加 0.1422】EXT_meshopt_compression・KHR_meshopt_compression の bufferView を meshoptimizer の復号で戻す。
  // 0.1421 までは「meshopt で圧縮されていて読めない」と飛ばしていた (gltfpack・gltf-transform の既定の圧縮の 1 つ)。
  // three.js の GLTFLoader (MIT) と同じく、拡張の buffer・byteOffset・byteLength の中身を count × byteStride に戻し、mode と filter を渡す
  const usesMeshopt = [...used, ...required].some(e => /^(EXT|KHR)_meshopt_compression$/.test(e));
  if (usesMeshopt) {
    try { await MeshoptDecoder.ready; } catch { gb.warn('meshopt の復号の部品を用意できませんでした'); }
  }
  const meshoptCache = new Map<number, Uint8Array>();
  const meshoptView = (vi: number, ext: J): Uint8Array => {
    const hit = meshoptCache.get(vi);
    if (hit) return hit;
    const src = buffers[ext.buffer];
    if (!src) throw new Unreadable(bufWhy[ext.buffer] || `buffer ${ext.buffer} missing`);
    const off = byteNum(ext.byteOffset, 'meshopt byteOffset'), len = byteNum(ext.byteLength, 'meshopt byteLength'), count = byteNum(ext.count, 'meshopt count'), stride = byteNum(ext.byteStride, 'meshopt byteStride');   // 【変更 0.1461】
    if (off + len > src.length) throw new Unreadable('meshopt data outside its buffer (truncated file)');
    if (!(count >= 0 && stride > 0 && stride <= 256) || count * stride > MESH_MESHOPT_BYTES) throw new Unreadable('meshopt count or byteStride out of range');
    const mode = ext.mode, filter = ext.filter ?? 'NONE';
    if (mode !== 'ATTRIBUTES' && mode !== 'TRIANGLES' && mode !== 'INDICES') throw new Unreadable(`meshopt mode ${String(mode)}`);
    let out: Uint8Array;
    try { out = new Uint8Array(count * stride); } catch { throw new Unreadable('meshopt data too large to decode'); }   // 【追加 0.1461】確保できなければ英語の RangeError でなく知らせ
    try { MeshoptDecoder.decodeGltfBuffer(out, count, stride, src.subarray(off, off + len), mode, filter); }
    catch { throw new Unreadable('meshopt data could not be decoded'); }
    meshoptCache.set(vi, out);
    return out;
  };
  const views: J[] = json.bufferViews ?? [];
  const accessors: J[] = json.accessors ?? [];
  const viewBytes = (vi: number): { data: Uint8Array; stride: number } => {
    const v = views[vi];
    if (!v) throw new Unreadable(`bufferView ${vi} missing`);
    const mx = v.extensions?.EXT_meshopt_compression || v.extensions?.KHR_meshopt_compression;
    if (mx) {
      if (!MeshoptDecoder.supported) throw new Unreadable('meshopt');
      return { data: meshoptView(vi, mx), stride: byteNum(v.byteStride, 'byteStride') };
    }
    const b = buffers[v.buffer];
    if (!b) throw new Unreadable(bufWhy[v.buffer] || `buffer ${v.buffer} missing`);
    const off = byteNum(v.byteOffset, 'byteOffset'), len = byteNum(v.byteLength, 'byteLength');   // 【変更 0.1461】
    if (off + len > b.length) throw new Unreadable('bufferView outside its buffer (truncated file)');
    return { data: b.subarray(off, off + len), stride: byteNum(v.byteStride, 'byteStride') };
  };
  const accCache = new Map<number, Float32Array | Uint32Array>();
  /** accessor を小数 (番号なら uint32) で読む。normalized と sparse も当てる */
  const readAcc = (ai: number, asIndex = false): Float32Array | Uint32Array => {
    const key = asIndex ? -1 - ai : ai;
    const c = accCache.get(key); if (c) return c;
    const a = accessors[ai];
    if (!a) throw new Unreadable(`accessor ${ai} missing`);
    const nc = NCOMP[a.type]; const ct = COMP[a.componentType];
    if (!nc || !ct) throw new Unreadable(`accessor ${ai} has an unknown type`);
    const count = a.count | 0;
    // 【変更 0.1281】数を確かめてから配列を作る。0.1280 までは先に count 個の配列を作ってから範囲を見たので、壊れた count (数億) で
    // 大きな確保が起き、英語の「Array buffer allocation failed」で止まった (16 回目のコード全体レビューの R3)
    if (count < 0 || count * nc > MESH_TRIS * 9) throw new Unreadable(`accessor ${ai} has a bad count`);
    const view = a.bufferView !== undefined ? viewBytes(a.bufferView) : null;
    const es = ct.size * nc, st = (view && view.stride) || es, base = byteNum(a.byteOffset, 'accessor byteOffset');   // 【変更 0.1461】
    if (view && count > 0 && base + st * (count - 1) + es > view.data.length) throw new Unreadable(`accessor ${ai} reads past its bufferView`);
    const out = asIndex ? new Uint32Array(count * nc) : new Float32Array(count * nc);
    const norm = !!a.normalized && a.componentType !== 5126;
    if (view) {
      const { data } = view;
      const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
      if (a.componentType === 5126 && !asIndex && (st === es) && ((data.byteOffset + base) % 4 === 0)) {
        out.set(new Float32Array(data.buffer, data.byteOffset + base, count * nc));
      } else {
        for (let i = 0; i < count; i++) for (let k = 0; k < nc; k++) {
          let v = ct.get(dv, base + i * st + k * ct.size);
          if (norm) v = Math.max(v / ct.norm, -1);
          out[i * nc + k] = v;
        }
      }
    }
    if (a.sparse) {
      const sp = a.sparse, n = sp.count | 0;
      if (!sp.indices || !sp.values) throw new Unreadable(`accessor ${ai} sparse has no indices or values`);   // 【追加 0.1281】
      const iv = viewBytes(sp.indices.bufferView), vv = viewBytes(sp.values.bufferView);
      const ict = COMP[sp.indices.componentType];
      if (!ict) throw new Unreadable(`accessor ${ai} sparse indices have an unknown type`);   // 【追加 0.1281】
      const idv = new DataView(iv.data.buffer, iv.data.byteOffset, iv.data.byteLength);
      const vdv = new DataView(vv.data.buffer, vv.data.byteOffset, vv.data.byteLength);
      const io = byteNum(sp.indices.byteOffset, 'sparse byteOffset'), vo = byteNum(sp.values.byteOffset, 'sparse byteOffset');   // 【変更 0.1461】
      // 【追加 0.1281】疎な値の範囲 (0.1280 までは見ず、壊れた数で DataView の範囲外 (英語の RangeError) になった)
      if (n < 0 || io + n * ict.size > iv.data.length || vo + n * nc * ct.size > vv.data.length) throw new Unreadable(`accessor ${ai} sparse data is outside its bufferView`);
      for (let j = 0; j < n; j++) {
        const target = ict.get(idv, io + j * ict.size);
        if (target >= count) continue;
        for (let k = 0; k < nc; k++) {
          let v = ct.get(vdv, vo + (j * nc + k) * ct.size);
          if (norm) v = Math.max(v / ct.norm, -1);
          out[target * nc + k] = v;
        }
      }
    }
    accCache.set(key, out);
    return out;
  };

  // ---- 材質
  const images: J[] = json.images ?? [], textures: J[] = json.textures ?? [];
  const texName = (ti: J): string | undefined => {
    if (!ti) return undefined;
    const t = textures[ti.index]; if (!t) return undefined;
    const src = t.source ?? t.extensions?.KHR_texture_basisu?.source ?? t.extensions?.EXT_texture_webp?.source ?? t.extensions?.EXT_texture_avif?.source;
    const im = images[src]; if (!im) return undefined;
    if (im.uri && !im.uri.startsWith('data:')) return safeUri(im.uri);
    return im.name ?? (im.mimeType ? `embedded image ${src} (${im.mimeType})` : `embedded image ${src}`);
  };
  // 【追加 0.2062】貼る画像 (テクスチャー)。three.js の GLTFLoader (MIT) と同じく、画像は bufferView (GLB の中)・data: の URI・外のファイル
  // (同じフォルダから本体が探す)。ブラウザが復号できる source (PNG・JPEG) → EXT_texture_webp → EXT_texture_avif の順に選び、
  // KHR_texture_basisu (KTX2) だけのものは読めない。端の扱いは sampler の wrapS・wrapT (既定は繰り返す)。
  // 座標は TEXCOORD_n (n は texCoord。KHR_texture_transform の texCoord が先) に KHR_texture_transform (offset・rotation・scale) を掛ける
  const samplers: J[] = json.samplers ?? [];
  const texCache = new Map<string, MeshTexture | null>();
  // 材質のテクスチャーを読む。cut は透けを使う材質 (MASK・BLEND) か。同じ画像・同じ cut は 1 度だけ
  const texOf = (ti: J, cut: boolean): MeshTexture | undefined => {
    if (!ti || typeof ti.index !== 'number') return undefined;
    const key = ti.index + (cut ? 'c' : '');
    if (texCache.has(key)) return texCache.get(key) ?? undefined;
    let tex: MeshTexture | null = null;
    const t = textures[ti.index];
    const ex = t?.extensions ?? {};
    const src = t ? (t.source ?? ex.EXT_texture_webp?.source ?? ex.EXT_texture_avif?.source) : undefined;
    const im = typeof src === 'number' ? images[src] : undefined;
    if (t && src === undefined && ex.KHR_texture_basisu) gb.warn('KTX2 (Basis Universal) の画像は読めないので、その面は材質の色で描きました', 'basisu');
    if (im) {
      const smp = typeof t.sampler === 'number' ? samplers[t.sampler] ?? {} : {};
      const wrap: [number, number] = [smp.wrapS ?? 10497, smp.wrapT ?? 10497];
      const base = { ...(wrap[0] !== 10497 || wrap[1] !== 10497 ? { wrap } : {}), ...(cut ? { cut } : {}) };
      if (im.bufferView !== undefined) {
        try { tex = { ...base, name: im.name ?? undefined, bytes: viewBytes(im.bufferView).data.slice(), mime: typeof im.mimeType === 'string' ? im.mimeType : undefined }; }
        catch (e) { gb.warn(`画像 ${src} のデータを読めません (${e instanceof Unreadable ? e.why : String(e)})`, 'img:' + src); }
      } else if (typeof im.uri === 'string') {
        const m = /^data:([^,;]*)([^,]*?),(.*)$/s.exec(im.uri);
        if (m) {
          try { tex = { ...base, bytes: /;base64$/i.test(m[2]) ? base64ToBytes(m[3]) : new TextEncoder().encode(decodeURIComponent(m[3])), mime: m[1] || undefined }; }
          catch { gb.warn(`画像 ${src} の data: の URI を読めません`, 'img:' + src); }
        } else tex = { ...base, name: safeUri(im.uri) };
      }
    }
    texCache.set(key, tex);
    return tex ?? undefined;
  };
  // 材質ごとの、色の画像に使うテクスチャーの座標の組の番号と変換 (u' = a u + b v + c、v' = d u + e v + f)
  const matUv: ({ set: number; xf: number[] | null } | null)[] = [];
  const uvXf = (tt: J): number[] | null => {
    if (!tt) return null;
    const ox = +(tt.offset?.[0] ?? 0) || 0, oy = +(tt.offset?.[1] ?? 0) || 0, r = +(tt.rotation ?? 0) || 0;
    const sx = +(tt.scale?.[0] ?? 1), sy = +(tt.scale?.[1] ?? 1);
    const c = Math.cos(r), s = Math.sin(r), kx = Number.isFinite(sx) ? sx : 1, ky = Number.isFinite(sy) ? sy : 1;
    // 拡張の決まり: T(offset) · R(rotation) · S(scale)。R は [cos sin; -sin cos]
    return [c * kx, s * ky, ox, -s * kx, c * ky, oy];
  };
  const matSpecs: MatSpec[] = (json.materials ?? []).map((m: J, i: number) => {
    const pbr = m.pbrMetallicRoughness ?? {};
    const sg = m.extensions?.KHR_materials_pbrSpecularGlossiness;
    const f: number[] = sg?.diffuseFactor ?? pbr.baseColorFactor ?? [1, 1, 1, 1];
    let opacity = m.alphaMode === 'BLEND' ? (f[3] ?? 1) : 1;
    const tr = m.extensions?.KHR_materials_transmission?.transmissionFactor;
    if (tr && tr > 0.2) opacity = Math.min(opacity, 1 - 0.65 * Math.min(1, tr));
    const spec: MatSpec = {
      name: m.name || `material ${i}`,
      color: [linearToSrgb(f[0] ?? 1), linearToSrgb(f[1] ?? 1), linearToSrgb(f[2] ?? 1)],
      schema: sg ? 'glTF KHR_materials_pbrSpecularGlossiness' : 'glTF pbrMetallicRoughness',
      textureName: texName(sg?.diffuseTexture ?? pbr.baseColorTexture),
    };
    const ti = sg?.diffuseTexture ?? pbr.baseColorTexture;   // 【追加 0.2062】
    const tex = texOf(ti, m.alphaMode === 'MASK' || m.alphaMode === 'BLEND');
    if (tex) {
      spec.texture = tex;
      const tt = ti.extensions?.KHR_texture_transform;
      const set = typeof tt?.texCoord === 'number' ? tt.texCoord : typeof ti.texCoord === 'number' ? ti.texCoord : 0;
      matUv[i] = { set, xf: uvXf(tt) };
    }
    if (opacity < 1) spec.opacity = Math.max(0.05, opacity);
    if (typeof pbr.roughnessFactor === 'number') spec.roughness = pbr.roughnessFactor;
    if (typeof pbr.metallicFactor === 'number') spec.metallic = pbr.metallicFactor > 0.5;
    return spec;
  });
  const bucketFor = (mi: number | undefined, vcolor: [number, number, number] | null): number => {
    if (mi === undefined || !matSpecs[mi]) {
      if (vcolor) return gb.bucket(`vc${vcolor.join(',')}`, { name: 'vertex colours', color: vcolor, schema: 'glTF COLOR_0 (average)' });
      return gb.bucket('default', { name: 'default', color: DEFAULT_GREY, schema: 'glTF default material' });
    }
    const s = matSpecs[mi];
    if (vcolor && s.color.every((c) => c > 0.98)) return gb.bucket(`m${mi}vc${vcolor.join(',')}`, { ...s, color: vcolor, name: `${s.name} (vertex colours)` });
    return gb.bucket(`m${mi}`, s);
  };

  // ---- ノード
  const nodes: J[] = json.nodes ?? [];
  const meshes: J[] = json.meshes ?? [];
  const nodeMatrix = (n: J): Mat4 => {
    if (Array.isArray(n.matrix) && n.matrix.length === 16) return Float64Array.from(n.matrix);
    let m = identity();
    if (n.translation) m = mat4Mul(m, translation(n.translation[0], n.translation[1], n.translation[2]));
    if (n.rotation) m = mat4Mul(m, fromQuat(n.rotation[0], n.rotation[1], n.rotation[2], n.rotation[3]));
    if (n.scale) m = mat4Mul(m, scaling(n.scale[0], n.scale[1], n.scale[2]));
    return m;
  };
  let roots: number[];
  const sceneIdx = json.scene ?? 0;
  if (json.scenes?.[sceneIdx]?.nodes) roots = json.scenes[sceneIdx].nodes;
  else {
    const child = new Set<number>(); nodes.forEach((n) => (n.children ?? []).forEach((c: number) => child.add(c)));
    roots = nodes.map((_, i) => i).filter((i) => !child.has(i));
    if (!json.scenes) gb.warn('場面 (scene) が無いので、一番上の節をすべて描きました');
  }
  if ((json.scenes?.length ?? 0) > 1) gb.warn(`場面が ${json.scenes.length} 個あり、${sceneIdx} 番の場面を描きました`);
  if (json.skins?.length) gb.warn('骨組みで動く形は元の姿勢で描き、動きは見ません');
  if (meshes.some((m) => m.primitives?.some((p: J) => p.targets?.length))) gb.warn('形の変化 (morph) は見ず、元の形を描きました');

  let primDone = 0;
  const primTotal = meshes.reduce((s, m) => s + (m.primitives?.length ?? 0), 0) || 1;
  const visited = new Set<number>();
  const meshNamesSkipped = new Set<string>();
  let instancesDrawn = 0;

  // メッシュ mi を、節の行列 world で写して足す
  const drawMesh = (mi: number, world: Mat4, el: number) => {
    const mesh = meshes[mi]; if (!mesh) return;
    const mname = mesh.name ?? `mesh ${mi}`;
    for (const prim of mesh.primitives ?? []) {
      primDone++;
      const mode = prim.mode ?? 4;
      if (prim.extensions?.KHR_draco_mesh_compression && !dracoDone.has(prim)) {
        // 【変更 0.1461】戻そうとして失敗した形は、その知らせ (Draco の形を戻せませんでした) を出してあるので、重ねて出さない
        if (!dracoFailed.has(prim) && !meshNamesSkipped.has(mname)) gb.warn(`形「${mname}」は Draco で圧縮されていて読めないので描いていません`, 'draco:' + mname);
        meshNamesSkipped.add(mname);
        continue;
      }
      try {
        if (prim.attributes?.POSITION === undefined) continue;
        const P = readAcc(prim.attributes.POSITION) as Float32Array;
        const nv = P.length / 3;
        let Nrm: Float32Array | null = prim.attributes.NORMAL !== undefined ? (readAcc(prim.attributes.NORMAL) as Float32Array) : null;
        if (Nrm && Nrm.length !== P.length) Nrm = null;
        let idx: Uint32Array | null = prim.indices !== undefined ? (readAcc(prim.indices, true) as Uint32Array) : (dracoIdx.get(prim) ?? null);   // 【変更 0.1461】番号の無い Draco の形は Draco の三角形の番号
        let vcolor: [number, number, number] | null = null;
        if (prim.attributes.COLOR_0 !== undefined) {
          const a = accessors[prim.attributes.COLOR_0];
          const C = readAcc(prim.attributes.COLOR_0) as Float32Array;
          const nc = NCOMP[a.type] ?? 4;
          let r = 0, g = 0, b = 0; const n = C.length / nc;
          for (let i = 0; i < n; i++) { r += C[i * nc]; g += C[i * nc + 1]; b += C[i * nc + 2]; }
          if (n) { const q = (x: number) => Math.round(linearToSrgb(x / n) * 32) / 32; vcolor = [q(r), q(g), q(b)]; }
        }
        if (mode === 4 || mode === 5 || mode === 6) {
          const seq = idx ?? (() => { const s = new Uint32Array(nv); for (let i = 0; i < nv; i++) s[i] = i; return s; })();
          let tri: Uint32Array;
          if (mode === 4) tri = idx ?? seq.subarray(0, nv - (nv % 3));
          else {
            const n = Math.max(0, seq.length - 2); tri = new Uint32Array(n * 3);
            for (let i = 0; i < n; i++) {
              if (mode === 5) { if (i % 2 === 0) { tri[i * 3] = seq[i]; tri[i * 3 + 1] = seq[i + 1]; tri[i * 3 + 2] = seq[i + 2]; } else { tri[i * 3] = seq[i + 1]; tri[i * 3 + 1] = seq[i]; tri[i * 3 + 2] = seq[i + 2]; } }
              else { tri[i * 3] = seq[0]; tri[i * 3 + 1] = seq[i + 1]; tri[i * 3 + 2] = seq[i + 2]; }
            }
          }
          idx = tri;
          // 【追加 0.2062】色の画像のある材質は、その組のテクスチャーの座標を渡す (無ければ 0, 0 で材質の色 × 画像の 1 点)
          let uv: Float32Array | null = null;
          const mu = typeof prim.material === 'number' ? matUv[prim.material] : null;
          if (mu) {
            const ai = prim.attributes['TEXCOORD_' + mu.set];
            if (ai !== undefined) {
              const T = readAcc(ai) as Float32Array;
              if (T.length >= nv * 2) {
                if (mu.xf) {
                  const x = mu.xf, o = new Float32Array(nv * 2);
                  for (let i = 0; i < nv; i++) { const u0 = T[i * 2], v0 = T[i * 2 + 1]; o[i * 2] = x[0] * u0 + x[1] * v0 + x[2]; o[i * 2 + 1] = x[3] * u0 + x[4] * v0 + x[5]; }
                  uv = o;
                } else uv = T;
              }
            }
            if (!uv) gb.warn(`形「${mname}」はテクスチャーの座標 (TEXCOORD_${mu.set}) が無いので、画像を貼れません`, 'nouv:' + mname);
          }
          gb.addMesh(el, bucketFor(prim.material, vcolor), P, Nrm, idx, world, uv);
        } else if (mode === 1 || mode === 2 || mode === 3) {
          const seq = idx ?? Uint32Array.from({ length: nv }, (_, i) => i);
          const seg: number[] = [];
          const push = (a: number, b: number) => { seg.push(P[a * 3], P[a * 3 + 1], P[a * 3 + 2], P[b * 3], P[b * 3 + 1], P[b * 3 + 2]); };
          if (mode === 1) for (let i = 0; i + 1 < seq.length; i += 2) push(seq[i], seq[i + 1]);
          else { for (let i = 0; i + 1 < seq.length; i++) push(seq[i], seq[i + 1]); if (mode === 2 && seq.length > 2) push(seq[seq.length - 1], seq[0]); }
          gb.addLines(seg, world);
        } else if (mode === 0) gb.warn('点だけの形は描いていません');
      } catch (e) {
        if (e instanceof Unreadable) {
          if (e.why === 'meshopt') gb.warn(`形「${mname}」は meshopt で圧縮されていて読めないので描いていません`, 'meshopt:' + mname);
          else gb.warn(`形「${mname}」を描いていません (${e.why})`, 'skip:' + mname + e.why);
        } else throw e;
      }
      if (onProgress && primDone % 16 === 0) onProgress('meshes', 0.1 + 0.85 * (primDone / primTotal));
    }
  };

  // 【追加 0.1423】Draco で圧縮した形 (KHR_draco_mesh_compression) は、描く前に戻して、属性・番号の accessor の読み取り結果 (accCache) に入れておく。
  // 0.1422 までは「Draco で圧縮されていて読めない」と飛ばしていた。戻した値は量子化を戻した数 (部品が戻す)。accessor が正規化した整数なら 0〜1 にする
  // 【変更 0.1461】(22 回目のレビューの R1・R2)
  //   ・Draco の属性に正規化の印があれば、部品がもう 0〜1 に直して返すので割らない (0.1460 までは二度割り、印付きの頂点の色が黒になった)。
  //   ・属性の accessor が無い・成分の数が Draco と違うときは、その形を戻せなかったとする (0.1460 までは無い accessor の読み取り結果を
  //     置いて、描くときに英語の TypeError になった)。置くのは全部の属性を確かめた後。
  //   ・番号 (indices) の無い形も Draco の三角形の番号で描く (Draco は点の順と数を変えることがある。three.js の DRACOLoader と同じ)。
  const dracoDone = new Set<J>(), dracoFailed = new Set<J>();
  const dracoIdx = new Map<J, Uint32Array>();
  for (const mesh of meshes) for (const prim of mesh?.primitives ?? []) {
    const dx = prim?.extensions?.KHR_draco_mesh_compression;
    if (!dx || dracoDone.has(prim) || dracoFailed.has(prim)) continue;
    try {
      const v = viewBytes(dx.bufferView);
      const ids: Record<string, number> = dx.attributes ?? {};
      const d = await decodeDraco(v.data, ids, MESH_TRIS * 3);
      const put: [number, Float32Array][] = [];
      for (const [name, id] of Object.entries(ids)) {
        const ai = prim.attributes?.[name];
        const got = d.attrs.get(id);
        if (ai === undefined || !got) continue;
        const a = accessors[ai];
        if (!a || NCOMP[a.type] !== got.comps) throw new Error(`属性 ${name} の accessor が Draco の中身と合いません`);
        const ct = COMP[a.componentType];
        if (a.normalized && a.componentType !== 5126 && ct && !got.normalized) { const k = 1 / ct.norm; for (let i = 0; i < got.data.length; i++) got.data[i] = Math.max(-1, got.data[i] * k); }
        put.push([ai, got.data]);
      }
      for (const [ai, data] of put) accCache.set(ai, data);
      if (prim.indices !== undefined) accCache.set(-1 - prim.indices, d.indices);
      else dracoIdx.set(prim, d.indices);
      dracoDone.add(prim);
    } catch (e) {
      dracoFailed.add(prim);
      gb.warn(`Draco の形を戻せませんでした (${e instanceof Error ? e.message : String(e)})`, 'draco-fail');
    }
  }

  // 節 ni とその子をたどり、行列をかけ合わせながらメッシュを足す (輪・深すぎる所は止める)
  const walk = (ni: number, parent: Mat4, path: string[], depth: number) => {
    const n = nodes[ni];
    if (!n || depth > 256) return;
    if (visited.has(ni)) { gb.warn('節のつながりが輪になっているか共有されているので、2 度目の節は描いていません'); return; }
    visited.add(ni);
    const world = mat4Mul(parent, nodeMatrix(n));
    const name = n.name ?? (n.mesh !== undefined ? meshes[n.mesh]?.name : null) ?? `node ${ni}`;
    const here = [...path, name];
    if (n.mesh !== undefined) {
      const inst = n.extensions?.EXT_mesh_gpu_instancing?.attributes;
      const el = gb.element({
        name, className: 'GltfNode', categoryName: path[0] ?? name,
        typeName: meshes[n.mesh]?.name ?? null, familyName: here.join(' / '),
      });
      if (inst) {
        try {
          const T = inst.TRANSLATION !== undefined ? readAcc(inst.TRANSLATION) : null;
          const R = inst.ROTATION !== undefined ? readAcc(inst.ROTATION) : null;
          const S = inst.SCALE !== undefined ? readAcc(inst.SCALE) : null;
          const count = (T?.length ?? 0) / 3 || (R?.length ?? 0) / 4 || (S?.length ?? 0) / 3;
          for (let i = 0; i < count; i++) {
            let m = identity();
            if (T) m = mat4Mul(m, translation(T[i * 3], T[i * 3 + 1], T[i * 3 + 2]));
            if (R) m = mat4Mul(m, fromQuat(R[i * 4], R[i * 4 + 1], R[i * 4 + 2], R[i * 4 + 3]));
            if (S) m = mat4Mul(m, scaling(S[i * 3], S[i * 3 + 1], S[i * 3 + 2]));
            drawMesh(n.mesh, mat4Mul(world, m), el);
            instancesDrawn++;
          }
        } catch (e) { if (e instanceof Unreadable) gb.warn(`同じ形を並べる指定が読めません (${e.why})`); else throw e; }
      } else drawMesh(n.mesh, world, el);
    }
    for (const c of n.children ?? []) walk(c, world, here, depth + 1);
  };
  for (const r of roots) walk(r, Y_UP_TO_Z_UP, [], 0);
  if (!nodes.length && meshes.length) {
    gb.warn('形はあるが節が無いので、原点に置いて描きました');
    meshes.forEach((m, i) => drawMesh(i, Y_UP_TO_Z_UP, gb.element({ name: m.name ?? `mesh ${i}`, className: 'GltfMesh', categoryName: 'glTF' })));
  }
  if (meshNamesSkipped.size && gb.triangles === 0) gb.warn('形がすべて Draco で圧縮されていて、描けるものがありません。Draco の圧縮をせずに書き出し直すと見られます');

  const geometry = gb.finish({});
  geometry.stats.ms = Date.now() - t0;
  const info: Record<string, string | number> = {
    format: container === 'glb' ? 'glTF 2.0 binary (.glb)' : 'glTF 2.0 (.gltf)',
    generator: json.asset?.generator ?? '', version: ver,
    nodes: nodes.length, meshes: meshes.length, materials: (json.materials ?? []).length,
    triangles: geometry.stats.triangles, units: 'm', upAxis: 'Y (converted to Z-up)',
  };
  if (used.length) info.extensionsUsed = used.join(', ');
  if (instancesDrawn) info.gpuInstances = instancesDrawn;
  if (json.asset?.copyright) info.copyright = String(json.asset.copyright);
  return { kind: '3d', geometry, info };
}
