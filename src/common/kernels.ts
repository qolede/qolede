// =================================================================================================
// 【追加 0.1591】計算の芯 (rust/kernels を WebAssembly にしたもの) を呼ぶ所。作者の基準「TypeScript と速さが同程度以上なら
// WebAssembly にする」(2026-12-08、reports/WASM化の再検討2_1541.md)。
// 呼ぶ側 (展開・照合値など) が同期なので、gzip にせず base64 のまま埋め込み、new WebAssembly.Module で同期に組み立てる
// (Chrome は 8 MB まで主の流れでも同期に組み立てられる。この部品は数十 KB)。
// 受け渡し: alloc でもらった受け皿に入力を置き、計算の関数を呼び、結果は result_ptr・result_len から写して result_clear で放す。
// 部品の中で止まったら (panic・メモリー不足の trap) 次は起こし直す。メモリーが 32 MB を超えて膨らんだ部品も使い終わったら捨てる
// (WebAssembly のメモリーは縮まないため)。画面に触らない。
// 【変更 0.1601】部品は HTML に 1 回だけ埋め込む (id="qd-kernels-pack"、src/html/19-kernels-note.html)。0.1591〜0.1600 は ?raw で読み、
//   本体・CAD の Worker・TIFF の Worker の組み立てがそれぞれ持っていた (HTML に 3 回、約 760 KB)。本体は埋め込みから組み立て、
//   Worker には本体が組み立てた WebAssembly.Module を仕事の知らせと一緒に渡す (provideKernels。組み立て直さない)。
//   試験 (Node) は tests/unit/setup-kernels.ts が渡す。
// =================================================================================================
import { base64ToBytes } from './base64';

export interface KernelsExports {
  memory: WebAssembly.Memory;
  alloc(n: number): number;
  free(p: number, n: number): void;
  result_ptr(): number;
  result_len(): number;
  result_clear(): void;
  consumed(): number;
  inflate_raw(input: number, inputLen: number, start: number, prefix: number, prefixLen: number, limit: number): number;
  inflate64(src: number, len: number, cap: number, deflate64: number): number;
  lh5_decode(data: number, len: number, size: number, np: number, pbit: number): number;   // 【追加 0.1592】
  lh1_decode(data: number, len: number, size: number): number;
  crc16(data: number, len: number): number;
  zipcrypto_decrypt(data: number, len: number, pw: number, pwLen: number, check0: number, check1: number): number;   // 【追加 0.1593】
  winzip_aes_ctr(key: number, keyLen: number, data: number, len: number): number;
  crc32_update(crc: number, data: number, len: number): number;   // 【追加 0.1594】
  e57_unpack(data: number, len: number, bits: number, a0: number, a1: number, nb: number): number;   // 【追加 0.1595】
  e57_acc(i: number): number;
  e57_nb(): number;
  alloc8(n: number): number;   // 【追加 0.1596】8 バイト境界の受け皿
  free8(p: number, n: number): void;
  near_init(start: number, xyz: number, empty: number, nx: number, ny: number, i0: number, j0: number, cell: number, ox: number, oy: number, oz: number): void;
  c2c(q: number, n: number, ox: number, oy: number, oz: number, maxDist: number, out: number): void;
  tin_init(pts: number, tri: number, start: number, items: number, nx: number, ny: number, x0: number, y0: number, cell: number): void;
  surface_diff(q: number, n: number, ox: number, oy: number, oz: number, flip: number, out: number): void;
  near_one(x: number, y: number, z: number, maxDist: number): number;
  tin_z(x: number, y: number): number;
  text_points(buf: number, len: number, a: number, nl: number, delim: number, cols: number, skip: number, lineNo: number, k: number, last: number, max: number): number;   // 【追加 0.1597】
  text_state(i: number): number;
  ccitt(data: number, len: number, width: number, height: number, mode: number, t4options: number, byteAlign: number): number;   // 【追加 0.1598】
  lzw(data: number, len: number, expected: number, compat: number, guard: number): void;
  jpeg_decode(data: number, len: number, maxPixels: number): number;   // 【追加 0.1599】
  jwc_read(data: number, len: number, stage: number, poolMax: number, recordsMax: number, textBytes: number): number;   // 【追加 0.1600】
  sha256_new(): number;   // 【追加 0.1631】SHA-256 の流し読み (common/sha256-wasm。0.1630 までは別の部品 rust/sha256)
  sha256_free(s: number): void;
  sha256_reset(s: number): void;
  sha256_update(s: number, data: number, len: number): void;
  sha256_finish(s: number): number;
  dwg_lz77(data: number, len: number, dec: number): number;   // 【追加 0.6341】
  dwg_rs(data: number, len: number, blocks: number, size: number): number;
  dwg_r2007(data: number, len: number, dstSize: number): number;
  packbits(data: number, len: number, expected: number): number;   // 【追加 0.6342】
  predictor2(data: number, len: number, width: number, spp: number, bps: number, le: number): void;
  adpcm(data: number, len: number, align: number, kind: number, ch: number, spb: number, coefs: number, ncoef: number): number;   // 【追加 0.6343】
  dcz_rows(data: number, len: number, rows: number, prev: number): number;   // 【追加 0.6344】
  tiff_color(data: number, n: number, spp: number, flags: number, rbw: number): number;   // 【追加 0.6345】
  tiff_gray(data: number, n: number, spp: number, flags: number): number;
  dxf_lines(data: number, len: number, last: number, mode: number, maxPairs: number, skipBom: number): number;   // 【追加 0.6346】
  dxf_sjis_units(data: number, len: number, last: number): number;
  tiff_block(data: number, len: number, params: number, wide: number, nWide: number): number;   // 【追加 0.6931】TIFF の 1 ページの復号 (rust/kernels/src/tiff_page.rs)
  tiff_reverse(data: number, len: number): number;
  tiff_thunder(data: number, len: number, w: number, h: number): number;
  tiff_next(data: number, len: number, w: number, h: number): number;
  tiff_float_range(data: number, n: number, nodata: number): number;
  tiff_float_map(data: number, n: number, nodata: number, fmin: number, fspan: number): number;
  tiff_palette(idx: number, samples: number, n: number, spp: number, pa: number, lut: number): number;
  tiff_ink(samples: number, n: number, spp: number, inks: number, ca: number, ink: number): number;
  tiff_lab(samples: number, n: number, spp: number, icc: number, alpha: number): number;
  tiff_ycc_merge(samples: number, w: number, rows: number, spp: number, cb: number, cr: number, clen: number, cw: number, y0: number, c0: number, prm: number): number;
  tiff_orient(src: number, w: number, h: number, y0: number, rows: number, o: number): number;
  dcz_file(len: number): number;   // 【追加 0.6941】DynaCAD の読み取り (rust/kernels/src/dcz_doc.rs)。図面ごとに起こした部品にファイルと戻した本体を置く
  dcz_file_free(): void;
  dcz_candidates(data: number, len: number): number;
  dcz_walk(pos: number, maxRows: number, lim: number): number;
  dcz_unpack_begin(pos: number, capRows: number, maxRows: number): number;
  dcz_unpack_step(step: number): number;
  dcz_body_ptr(): number;
  dcz_body_len(): number;
  dcz_body_set(len: number): number;
  dcz_cand_score(cand: number, sane: number): number;
  dcz_score(data: number, len: number, rows: number, sane: number): number;
  dcz_declared(data: number, len: number, cand: number, back: number, declaredMax: number, expanded: number): number;
  dcz_find(data: number, len: number, kind: number, end: number): number;
  dcz_images(data: number, len: number, from: number, max: number): number;
  dcz_ole_images(data: number, len: number, from: number, max: number): number;
  dcz_is_ole_class(data: number, len: number, end: number): number;
  dcz_repair(saneCoord: number): number;
  dcz_tables(layers: number, recordRows: number): number;
  dcz_sec_ptr(): number;
  dcz_dib(data: number, len: number, total: number): number;
  dcz_thumb(data: number, len: number, at: number, w: number, h0: number, nCol: number, pix: number, stride: number): number;
  thumb_mask(rgba: number, n: number): number;
  thumb_dilate(m: number, w: number, h: number): number;
  thumb_rasterize(segs: number, ns: number, w: number, h: number, win: number): number;
  dcz_paper_score(rgba: number, w: number, h: number, segs: number, ns: number, wins: number): number;
  // 【追加 0.6951】SXF (P21・SFC) の文字の切り分け (rust/kernels/src/sxf_text.rs)
  sxf_text(len: number): number;
  sxf_text_grow(len: number): number;
  sxf_cut_begin(mode: number, len: number): void;
  sxf_cut_step(limit: number): number;
  sxf_out_ptr(): number;
  sxf_out_len(): number;
  sxf_str_ptr(): number;
  sxf_str_len(): number;
  sxf_cut_free(): void;
  // 【追加 0.6952】SXF の第 2 段 (rust/kernels/src/sxf_ap202.rs): AP202 のインスタンスを部品に蓄えて表を作る
  sxf_store_clear(): void;
  sxf_store_failed(): number;
  sxf_ap202_finish(): number;
  sxf_tab_ptr(): number;
  sxf_tab_len(): number;
  sxf_kept(): number;
  sxf_inst_get(id: number): number;
  sxf_rec_ptr(): number;
  sxf_own_ptr(): number;
  sxf_own_len(): number;
  sxf_point_of(id: number): number;
  sxf_axis_of(id: number): number;
  sxf_axis_angle(): number;
  // 【追加 0.6961】Jw_cad の JWW・JWS のバイトをなめる所 (rust/kernels/src/jww.rs)
  jww_tape(data: number, len: number, mode: number, start: number, version: number, count: number): number;   // mode 0 は jww_first_class の値を返す
  jww_first_class(data: number, len: number): number;
  jww_keys_ptr(): number;
  jww_vals_ptr(): number;
  jww_tape_len(): number;
  jww_tape_free(): void;
  f64_ptr(): number;   // 【追加 0.6991】f64 の結果の置き場 (写さずに Float64Array で読む)
  f64_len(): number;
  f64_free(): void;
  // 【追加 0.6991】バイナリ DXF の読み分け (dxf.rs) と DWG のオブジェクトの表 (dwg.rs)
  dxf_binary(data: number, len: number, start: number, oneByte: number, maxPairs: number, prevCode: number, gfxRun: number): number;
  dwg_handles(data: number, len: number): number;
  // 【追加 0.7551】Argon2id (argon2.rs。合言葉つきの OpenDocument の鍵)
  argon2id(pw: number, pwLen: number, salt: number, saltLen: number, secret: number, secretLen: number, ad: number, adLen: number, t: number, mKib: number, lanes: number, tagLen: number): number;
  // 【追加 0.8841】点群の読み取りの芯 (pts.rs): 間引き・決まった長さの記録・PCD の LZF。点群を 1 つ読むごとに openKernels した部品で
  pts_new(cap: number, alloc: number, withCol: number, withInten: number, withCls: number): void;
  pts_add(p: number, count: number): void;
  pts_records(data: number, len: number, desc: number): number;
  pts_state(i: number): number;
  pts_set_range(a0: number, a1: number, a2: number, b0: number, b1: number, b2: number): void;
  pts_finish(): number;
  pts_ptr(kind: number): number;
  pts_lzf(src: number, len: number, outLen: number): number;
  // 【追加 0.8861】3D メッシュの組み立て (mesh.rs): addMesh の本体・finish の倍率と範囲・目立つ辺・2 進の STL。GeomBuilder ごとに openKernels した部品で
  mesh_add(pos: number, posTy: number, posLen: number, nrm: number, nrmLen: number, idx: number, idxTy: number, idxLen: number, uv: number, uvLen: number, wantUv: number, mat: number, flip: number, base: number, box: number): number;
  mesh_skipped(): number;
  mesh_out_ptr(kind: number): number;
  mesh_out_len(kind: number): number;
  mesh_free(): void;
  mesh_scale_box(pos: number, n: number, s: number, box: number): void;
  mesh_stl(data: number, n: number): number;
  mesh_edges(pos: number, npos: number, idx: number, nidx: number, cosLim: number): number;
  mesh_hypot(x: number, y: number, z: number): number;   // 試験用 (Math.hypot と比べる)
  // 【追加 0.8871】Wavefront OBJ の読みの芯 (obj.rs)。OBJ を 1 つ読むごとに openKernels した部品で
  obj_begin(len: number): number;
  obj_free(): void;
  obj_mtl(has: number, x0: number, x1: number, x2: number, x3: number): number;
  obj_use(id: number): void;
  obj_need_el(v: number): void;
  obj_line_ptr(): number;
  obj_line_len(): number;
  obj_stat(k: number): number;
  obj_chunk_count(): number;
  obj_chunk_col(i: number, k: number): number;
  obj_chunk_ptr(i: number, kind: number): number;
  obj_chunk_len(i: number, kind: number): number;
  obj_flush(): void;
  obj_next(): number;
  // 【追加 0.8871】PLY の面の読みの芯 (ply.rs)。PLY を 1 つ読むごとに openKernels した部品で
  ply_read(data: number, len: number, ascii: number, little: number, bodyAt: number, desc: number, nel: number): number;
  ply_state(k: number): number;
  ply_group_col(g: number, k: number): number;
  ply_group_ptr(g: number): number;
  ply_group_len(g: number): number;
  ply_free(): void;
  // 【追加 0.8871】3DS の物ごとの法線と三角形 (tds.rs)
  tds_obj(v: number, nv: number, f: number, nf: number, sg: number): void;
  tds_emit(list: number, n: number, want: number, tex: number, ntex: number, x0: number, x1: number, x2: number, x3: number): void;
  tds_ptr(k: number): number;
  tds_len(k: number): number;
  tds_skipped(): number;
  tds_free(): void;
  // 【追加 0.8871】FBX の形の多角形 (fbx.rs)
  fbx_geom(v: number, nv: number, pvi: number, npvi: number, n: number, nn: number, ni: number, nni: number, nMap: number,
    uv: number, nuv: number, ui: number, nui: number, uMap: number, mi: number, nmi: number, has: number): void;
  fbx_state(k: number): number;
  fbx_acc_mi(g: number): number;
  fbx_acc_ptr(g: number, kind: number): number;
  fbx_acc_len(g: number, kind: number): number;
  fbx_free(): void;
  // 【追加 0.8871】glTF の数の芯 (gltf.rs)
  gltf_acc(src: number, srcLen: number, st: number, count: number, nc: number, ct: number, norm: number, asIndex: number, hasView: number): number;
  gltf_sparse(ip: number, ilen: number, ict: number, vp: number, vlen: number, n: number, count: number, nc: number, ct: number, norm: number, asIndex: number): void;
  gltf_tri(seq: number, n: number, mode: number): number;
  gltf_lines(p: number, np: number, seq: number, n: number, mode: number): number;
  gltf_uvxf(t: number, nv: number, x0: number, x1: number, x2: number, x3: number, x4: number, x5: number): number;
  gltf_csum(c: number, len: number, nc: number): number;
  gltf_sum(k: number): number;
  gltf_out_ptr(): number;
  gltf_lines_ptr(): number;
  gltf_free(): void;
  // 【追加 0.9191】点群の画面の操作 (pts_view.rs)。結果は pv_ptr・pv_len (0 U8・1〜3 F32・4 U32) と pv_stat
  pv_ptr(k: number): number;
  pv_len(k: number): number;
  pv_stat(k: number): number;
  pv_free(): void;
  heap_reserve(n: number): void;
  pv_shown(n: number, pos: number, keep: number, cls: number, hid: number, any: number, c0: number, byRange: number, lo: number, hi: number, height: number, oz: number, inten: number): number;
  pv_count(n: number, keep: number, mask: number): number;
  pv_band(n: number, pos: number, a0: number, a1: number, b0: number, b1: number, width: number, mask: number): number;
  pv_band_csv(nb: number, t: number, z: number, off: number, idx: number, np: number, pos: number, o0: number, o1: number, o2: number): number;
  pv_grid(n: number, pos: number, o0: number, o1: number, o2: number, swap: number, cell: number, stat: number, mask: number, maxCells: number): number;
  pv_asc(z: number, nx: number, ny: number, cell: number, c: number, f: number): number;
  pv_crop(n: number, pos: number, vp: number, swap: number, w: number, h: number, poly: number, npoly: number, keep: number, want: number): number;
  pv_inside(x: number, y: number, poly: number, npoly: number): number;
  pv_pick(n: number, pos: number, ca: number, cl0: number, cl1: number, mask: number, swap: number, vp: number, w: number, h: number, px: number, py: number, r2: number, h2: number): number;
  pv_las(n: number, pos: number, o0: number, o1: number, o2: number, col: number, inten: number, cls: number, mask: number, epsg: number, doy: number, year: number): number;
  pv_csv(n: number, pos: number, o0: number, o1: number, o2: number, inten: number, cls: number, col: number, diff: number, mask: number, from: number, maxRows: number): number;
  js_num_text(x: number, k: number): number;   // 試験用 (String(x)・x.toFixed(3) と比べる)
}

let mod: WebAssembly.Module | null = null;
let inst: KernelsExports | null = null;

/** 【追加 0.1601】組み立て済みの部品 (本体から Worker へ) か wasm のバイト列 (試験) を受け取る。もう持っていれば何もしない */
export function provideKernels(m: WebAssembly.Module | Uint8Array<ArrayBuffer>): void {
  mod ??= m instanceof WebAssembly.Module ? m : new WebAssembly.Module(m);
}
/** 【追加 0.1601】組み立て済みの部品。本体の画面では HTML の埋め込み (id="qd-kernels-pack") から組み立てる。Worker へ渡すのにも使う */
export function kernelsModule(): WebAssembly.Module {
  if (mod) return mod;
  const el = typeof document !== 'undefined' ? document.getElementById('qd-kernels-pack') : null;
  if (!el) throw new Error('計算の部品 (qd-kernels-pack) が見つかりません。');
  mod = new WebAssembly.Module(base64ToBytes(el.textContent || ''));   // 【変更 0.1611】空白は base64ToBytes が読み飛ばす (0.1610 までは先にも外していた)
  return mod;
}
/** 【追加 0.6952】部品が呼ぶ JS の関数。SXF の第 2 段の三角関数は JS の Math と 1 ビットも同じ値にするため JS のものを使う */
const KERNELS_IMPORTS: WebAssembly.Imports = { env: { js_atan2: Math.atan2, js_sin: Math.sin, js_cos: Math.cos } };
/** 【追加 0.1596】部品を新しく起こす (メモリーは別。呼んだ側が持ち、要らなくなれば捨てる = JS のごみ集めで放される) */
export function openKernels(): KernelsExports {
  return new WebAssembly.Instance(kernelsModule(), KERNELS_IMPORTS).exports as unknown as KernelsExports;
}
function kernels(): KernelsExports {
  inst ??= openKernels();
  return inst;
}
// WebAssembly のメモリーは縮まないので、大きな中身を扱って膨らんだ部品は使い終わったら捨てる (次は起こし直す。組み立て済みなので速い)
const KEEP_BYTES = 32 << 20;

/** 受け皿に置いた入力 (ptr・len) */
export interface Placed { ptr: number; len: number }

/**
 * 部品を借りて f を呼ぶ。put(bytes) で入力を受け皿に置ける (f が終われば放す)。
 * 部品の中で止まった (trap) ときは部品を捨て、次は起こし直す。例外はそのまま呼んだ側へ。
 */
export function withKernels<T>(f: (k: KernelsExports, put: (b: Uint8Array) => Placed) => T): T {
  const k = kernels();
  const placed: Placed[] = [];
  const put = (b: Uint8Array): Placed => {
    const ptr = k.alloc8(b.length) >>> 0;   // 【変更 0.1597】8 バイト境界 (数の並びも置けるように)
    new Uint8Array(k.memory.buffer, ptr, b.length).set(b);
    const p = { ptr, len: b.length };
    placed.push(p);
    return p;
  };
  try {
    return f(k, put);
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError || e instanceof RangeError) { inst = null; placed.length = 0; }
    throw e;
  } finally {
    if (inst === k) {
      for (const p of placed) k.free8(p.ptr, p.len);
      if (k.memory.buffer.byteLength > KEEP_BYTES) inst = null;
    }
  }
}

/** 結果を JS の配列に写して、部品の側は放す */
export function takeResult(k: KernelsExports): Uint8Array {
  const p = k.result_ptr() >>> 0, n = k.result_len() >>> 0;
  const out = new Uint8Array(n);
  out.set(new Uint8Array(k.memory.buffer, p, n));
  k.result_clear();
  return out;
}
