// 【追加 0.1168】ezpzfile-cad 0.1.0 (MIT、Copyright (c) 2026 EZPZ File、https://github.com/ezpzfile/ezpzfile-cad) の src/cad/mesh/obj.ts を写した。
// Qolede で変えた所: 知らせ・誤りの文を日本語に、import の .ts を外した。コメントを日本語に (0.6171)。【変更 0.1168】の印の所 (OBJ の材質のファイル・glTF の別のファイル)。
// Wavefront OBJ の読み取り。ほかのコードを見ずに、公開されている OBJ の形式の説明
// (Wavefront の「Advanced Visualizer」の説明書の付録 B1「Object Files (.obj)」) と見本の調べから書いた。
// .obj 1 つだけでは .mtl を持って来られないので、材質は `usemtl` の名前の灰色の組にする (【変更 0.1168】で .mtl があれば読む)。
// OBJ は単位が無く、たいていの書き出しは Y が上: Y が上を Z が上に直し、単位は推し量る。

import { GeomBuilder, MeshError, Y_UP_TO_Z_UP, decodeText, guessUnits, DEFAULT_GREY, type MeshResult, type Progress } from './common';
import type { MeshTexture } from './types';
import { openKernels } from '../common/kernels';   // 【追加 0.9801】

// 中身が OBJ の文字か (2 進の字が無く、頂点と面などの行がある)
export function sniffObj(bytes: Uint8Array): boolean {
  const n = Math.min(bytes.length, 65536);
  for (let i = 0; i < Math.min(n, 4096); i++) { const c = bytes[i]; if (c === 0 || (c < 9) || (c > 13 && c < 32 && c !== 27)) return false; }
  const s = new TextDecoder('latin1').decode(bytes.subarray(0, n));
  // 頂点の行と (面・線・点の) 行があり、コメントでない行がどれも OBJ の言葉で始まること
  let v = 0, f = 0, other = 0;
  for (const raw of s.split(/\r?\n/).slice(0, 400)) {
    const l = raw.trim();
    if (!l || l[0] === '#') continue;
    const k = l.split(/\s+/, 1)[0];
    if (k === 'v') v++;
    else if (k === 'f' || k === 'l' || k === 'p') f++;
    else if (!/^(vn|vt|vp|g|o|s|usemtl|mtllib|usemap|maplib|cstype|deg|curv|curv2|surf|parm|trim|hole|scrv|sp|end|con|mg|bevel|c_interp|d_interp|lod|shadow_obj|trace_obj|ctech|stech|bmat|step|call|csh)$/.test(k)) other++;
  }
  return v >= 3 && other <= 2 && (f > 0 || v > 50);
}

// 【削除 0.9801】interface Chunk (材質と色の組の位置・法線・添字・uv)。入れ物の中身は計算の部品 (obj.rs) が持つ

/** 【追加 0.2062】材質の貼る画像 (map_Kd)。uvXf は OBJ の向き (v が下から) の座標に掛ける [su, ou, sv, ov] (-s・-o) */
interface MtlTex { tex: MeshTexture; uvXf: number[] }
interface MtlMat { color: [number, number, number]; opacity?: number; map?: MtlTex }

// 【追加 0.2062】map_Kd などの選択肢と、それに続く数の個数 (Wavefront の MTL の決まり。-o・-s・-t は 1〜3 個)。残りがファイルの名前 (空白を含んでもよい)
const MTL_OPT: Record<string, [number, number]> = {
  '-blendu': [1, 1], '-blendv': [1, 1], '-bm': [1, 1], '-boost': [1, 1], '-cc': [1, 1], '-clamp': [1, 1], '-imfchan': [1, 1],
  '-mm': [2, 2], '-o': [1, 3], '-s': [1, 3], '-t': [1, 3], '-texres': [1, 1],
};
/** 【追加 0.2062】map_Kd の行の残りを、選択肢 (-s・-o・-clamp) とファイルの名前に分ける (three.js の MTLLoader の getTextureParams を決まりどおりに広げた) */
export function parseMapArgs(rest: string): { name: string; s: number[]; o: number[]; clamp: boolean } {
  const tk = rest.trim().split(/\s+/);
  const r = { name: '', s: [1, 1], o: [0, 0], clamp: false };
  let i = 0;
  while (i < tk.length && Object.hasOwn(MTL_OPT, tk[i].toLowerCase())) {
    const opt = tk[i].toLowerCase(), [lo, hi] = MTL_OPT[opt];
    const args: string[] = [];
    i++;
    while (args.length < hi && i < tk.length - 1 && (args.length < lo || /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(tk[i]))) args.push(tk[i++]);
    const nums = args.map(Number);
    if (opt === '-s') r.s = [Number.isFinite(nums[0]) ? nums[0] : 1, Number.isFinite(nums[1]) ? nums[1] : 1];
    else if (opt === '-o') r.o = [Number.isFinite(nums[0]) ? nums[0] : 0, Number.isFinite(nums[1]) ? nums[1] : 0];
    else if (opt === '-clamp') r.clamp = /^on$/i.test(args[0] || '');
  }
  r.name = tk.slice(i).join(' ');
  return r;
}

/** 【追加 0.1168】材質のファイル (.mtl) の newmtl ごとの色 (Kd) と不透明度 (d、無ければ 1 - Tr)。色は 0〜1。【追加 0.2062】貼る画像 (map_Kd) */
function parseMtl(text: string): Map<string, MtlMat> {
  const out = new Map<string, MtlMat>();
  const texByName = new Map<string, MeshTexture>();
  let cur: MtlMat | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const t = raw.trim().split(/\s+/);
    const k = t[0];
    if (k === 'newmtl') { cur = { color: [...DEFAULT_GREY] as [number, number, number] }; out.set(t.slice(1).join(' '), cur); }
    else if (!cur) continue;
    else if (k.toLowerCase() === 'map_kd' && !cur.map) {
      const a = parseMapArgs(raw.trim().slice(k.length));
      if (!a.name) continue;
      const key = a.name + (a.clamp ? '\u0000c' : '');
      let tex = texByName.get(key);
      if (!tex) { tex = { name: a.name, ...(a.clamp ? { wrap: [33071, 33071] as [number, number] } : {}) }; texByName.set(key, tex); }
      cur.map = { tex, uvXf: [a.s[0], a.o[0], a.s[1], a.o[1]] };
    }
    else if (k === 'Kd' && t.length >= 4) { const c = [+t[1], +t[2], +t[3]]; if (c.every(v => Number.isFinite(v))) cur.color = c.map(v => Math.min(1, Math.max(0, v))) as [number, number, number]; }
    else if (k === 'd' && Number.isFinite(+t[1])) cur.opacity = Math.min(1, Math.max(0, +t[1]));
    else if (k === 'Tr' && Number.isFinite(+t[1]) && cur.opacity === undefined) cur.opacity = Math.min(1, Math.max(0, 1 - +t[1]));
  }
  return out;
}

/** 【変更 0.1168】mtl: 同じフォルダの材質のファイル (.mtl) の中身 (Qolede が mtllib の名前で探して渡す) */
export async function readObj(bytes: Uint8Array, onProgress?: Progress, mtlText?: string | null): Promise<MeshResult> {
  const mats = mtlText ? parseMtl(mtlText) : null;
  const t0 = Date.now();
  if (!sniffObj(bytes)) throw new MeshError('not-format', 'Wavefront OBJ (文字) のファイルではありません');
  const gb = new GeomBuilder();
  const text = decodeText(bytes);
  // 【変更 0.9801】v・vn・vt・f の行を数にして材質と色の組 (入れ物) に並べる所を計算の部品 (rust/kernels の obj.rs) に移した。
  //   0.9800 までの TypeScript は tests/unit/ref/obj-ts.ts (試験 wasm-kernels-9801 が結果を比べる)。部品は文字を UTF-8 で受け取り、
  //   o・g・usemtl・mtllib・l などの行は JS に返す。要素と入れ物 (gb.bucket) を作るのは今までどおり JS で、作る時に部品が知らせる
  let objName: string | null = null, grpName: string | null = null;
  let mtl = '(default)';
  const mtllibs: string[] = [];
  const materialsSeen = new Set<string>();
  let el = -1;
  const elByKey = new Map<string, number>();
  let lineSegs = 0, curves = 0;
  const lines: number[] = [];
  const k = openKernels();
  const utf8 = new TextEncoder().encode(text);
  const at = k.obj_begin(utf8.length) >>> 0;   // 先に場所を作る (メモリーが伸びると前の buffer は使えない)
  new Uint8Array(k.memory.buffer, at, utf8.length).set(utf8);
  const mtlId = new Map<string, number>();   // 材質の名前 → 部品の番号 (貼る画像の -s・-o を渡す)
  const useMtl = () => {
    let id = mtlId.get(mtl);
    if (id === undefined) {
      const X = mats?.get(mtl)?.map?.uvXf ?? null;
      id = k.obj_mtl(X ? 1 : 0, X ? X[0] : 0, X ? X[1] : 0, X ? X[2] : 0, X ? X[3] : 0) >>> 0;
      mtlId.set(mtl, id);
    }
    k.obj_use(id);
  };
  useMtl();
  let chunkBuckets: number[] = [];   // 部品の入れ物の順の gb の入れ物の番号
  const ensureElement = () => {
    if (el > 0) return;
    const key = `${objName ?? ''}\u0000${grpName ?? ''}`;
    const ex = elByKey.get(key);
    if (ex) { el = ex; return; }
    const name = grpName ?? objName ?? 'OBJ mesh';
    el = gb.element({ name, className: grpName ? 'ObjGroup' : objName ? 'ObjObject' : 'ObjMesh', categoryName: objName ?? 'OBJ', typeName: objName && grpName && objName !== grpName ? objName : null });
    elByKey.set(key, el);
  };
  const flush = () => {
    const n = k.obj_chunk_count() >>> 0;
    for (let i = 0; i < n; i++) {
      const f64 = (kind: number) => new Float64Array(k.memory.buffer, k.obj_chunk_ptr(i, kind) >>> 0, k.obj_chunk_len(i, kind) >>> 0);
      const uvOn = !!mats?.get(chunkMtl[i])?.map;
      const idx = new Uint32Array(k.memory.buffer, k.obj_chunk_ptr(i, 2) >>> 0, k.obj_chunk_len(i, 2) >>> 0);
      if (idx.length) gb.addMesh(el, chunkBuckets[i], f64(0), f64(1), idx, Y_UP_TO_Z_UP, uvOn ? f64(3) : null);
      if (k.obj_chunk_len(i, 4) >>> 0) gb.addMesh(el, chunkBuckets[i], f64(4), null, null, Y_UP_TO_Z_UP, uvOn ? f64(5) : null);
    }
    k.obj_flush();
    chunkBuckets = []; chunkMtl = [];
  };
  let chunkMtl: string[] = [];
  const len = utf8.length;
  for (;;) {
    const ev = k.obj_next() >>> 0;
    if (ev === 0) break;
    if (ev === 2) { ensureElement(); k.obj_need_el(0); continue; }
    if (ev === 3) {
      // 入れ物 (材質と色の組) の最初の面
      const i = (k.obj_chunk_count() >>> 0) - 1;
      let colKey = '', col: [number, number, number] | null = null;
      if (k.obj_chunk_col(i, 3)) {
        col = [k.obj_chunk_col(i, 0), k.obj_chunk_col(i, 1), k.obj_chunk_col(i, 2)];
        colKey = `rgb(${col.map((x) => Math.round(x * 255)).join(',')})`;
      }
      const key = mtl + '\u0000' + colKey;
      const mm = mats ? mats.get(mtl) : undefined;   // 【追加 0.1168】材質のファイルの色
      chunkBuckets[i] = gb.bucket(key, { name: col ? `${mtl} ${colKey}` : mtl, color: col ?? (mm ? mm.color : DEFAULT_GREY), ...(mm && mm.opacity !== undefined && mm.opacity < 1 ? { opacity: mm.opacity } : {}), ...(mm?.map ? { texture: mm.map.tex, textureName: mm.map.tex.name } : {}), schema: 'OBJ usemtl' });
      chunkMtl[i] = mtl;
      continue;
    }
    // 部品が返した行 (o・g・usemtl・mtllib・l など)
    const line = new TextDecoder().decode(new Uint8Array(k.memory.buffer, k.obj_line_ptr() >>> 0, k.obj_line_len() >>> 0));
    if (line.charCodeAt(0) === 35 /* # */ || line.length < 2) continue;
    const t = line.trim().split(/\s+/);
    const kw = t[0];
    if (kw === 'o') { flush(); objName = t.slice(1).join(' ') || null; grpName = null; el = -1; k.obj_need_el(1); }
    else if (kw === 'g') { flush(); grpName = t.slice(1).join(' ') || null; el = -1; k.obj_need_el(1); }
    else if (kw === 'usemtl') { mtl = t.slice(1).join(' ') || '(default)'; materialsSeen.add(mtl); useMtl(); }
    else if (kw === 'mtllib') mtllibs.push(t.slice(1).join(' '));
    else if (kw === 'l') {
      const nV = k.obj_stat(0);
      const V = new Float64Array(k.memory.buffer, k.obj_stat(8), nV * 3);
      const ids = t.slice(1).map((x) => { const v = parseInt(x, 10); return v < 0 ? nV + v : v - 1; }).filter((v) => v >= 0 && v < nV);
      for (let i = 0; i + 1 < ids.length; i++) { lines.push(V[ids[i] * 3], V[ids[i] * 3 + 1], V[ids[i] * 3 + 2], V[ids[i + 1] * 3], V[ids[i + 1] * 3 + 1], V[ids[i + 1] * 3 + 2]); lineSegs++; }
    } else if (kw === 'curv' || kw === 'surf' || kw === 'curv2') curves++;
    if (onProgress) onProgress('faces', k.obj_stat(9) / len);
  }
  flush();
  const nV = k.obj_stat(0), nN = k.obj_stat(1), vtCount = k.obj_stat(2), faces = k.obj_stat(3), ngons = k.obj_stat(4), badRefs = k.obj_stat(5);
  const hasColors = !!k.obj_stat(6), colorVaries = !!k.obj_stat(7);
  k.obj_free();
  if (lines.length) gb.addLines(lines, Y_UP_TO_Z_UP);
  if (nV === 0) throw new MeshError('corrupt', 'OBJ に頂点がありません');

  const ext = gb.extents();
  const u = guessUnits(ext, null);
  if (u.why) gb.warn(`OBJ は単位を持たないので、${u.why} (上は Y とみなしました)`);   // 【変更 0.5541】形が無ければ出さない
  if (mtllibs.length && !mats) gb.warn(`材質のファイル (${mtllibs.join(', ')}) が同じフォルダに無いので、灰色で描きました`);
  if (badRefs) gb.warn(`頂点の番号が正しくない面 ${badRefs} 個を描いていません`);
  if (curves) gb.warn(`自由曲線・自由曲面 ${curves} 個は描いていません`);
  if (faces === 0 && lineSegs === 0) gb.warn('OBJ に頂点はありますが面がありません (「点群」で見られます)');
  const geometry = gb.finish({ postScale: u.scale });
  geometry.stats.ms = Date.now() - t0;
  const info: Record<string, string | number> = {
    format: 'Wavefront OBJ', vertices: nV, normals: nN, texcoords: vtCount, faces, ngons,
    lineSegments: lineSegs, groups: elByKey.size, materials: materialsSeen.size,
    units: u.unit, unitAssumption: u.why, upAxis: 'Y (assumed, converted to Z-up)', triangles: geometry.stats.triangles,
  };
  if (mtllibs.length) info.mtllib = mtllibs.join(', ');
  if (hasColors) info.vertexColors = colorVaries ? 'yes (faces bucketed by average colour)' : 'yes (uniform, ignored)';
  const m = /^#\s*(.+)$/m.exec(text.slice(0, 500));
  if (m) info.comment = m[1].trim().slice(0, 120);
  return { kind: '3d', geometry, info };
}
