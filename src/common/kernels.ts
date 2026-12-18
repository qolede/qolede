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
  // 【追加 0.9081】OLE 複合文書 (CFB) のセクタの鎖 (cfb.rs)。結果は (初めのセクタ, 数) の組 (u32 LE)
  cfb_chain(table: number, n: number, start: number, fileSecs: number): number;
  cfb_outside(): number;
  cfb_count(): number;
  // 【追加 0.9082】Office の暗号 (office_crypt.rs)
  md5_digest(p: number, n: number): void;
  sha1_digest(p: number, n: number): void;
  rc4_apply(key: number, klen: number, data: number, len: number, drop: number): void;
  office_rc4(data: number, len: number, mark: number, skip: number, block: number, mode: number, base: number, baseLen: number, keyBits: number): void;
  xls_xor(wb: number, mark: number, out: number, len: number, xor: number): void;
  blowfish_cfb(key: number, klen: number, iv: number, data: number, len: number, decrypt: number): void;
  // 【追加 0.9083】Excel 97-2003 のシート 1 枚のセルの値 (xls.rs)。結果は f64 の置き場に 5 つずつ (種類・行・列・書式・値)。戻り値は f64 の数
  xls_sheet(data: number, len: number, start: number, b5: number): number;   // 【変更 0.9094】b5: BIFF5 (文字はコードページのバイト)
  // 【追加 0.9084】Visio (.vsd) (vsd.rs)。vsd_inflate は結果を RESULT に置き 1 = 上限を超えた。vsd_chunks は f64 の置き場に 7 つずつ
  vsd_inflate(data: number, len: number, limit: number): number;
  vsd_chunks(data: number, len: number, version: number, maxChunks: number): number;
  // 【追加 0.9085】Access のデータベース (mdb.rs)。部品はデータベースごとに openKernels で起こす
  mdb_open(data: number, len: number): number;
  mdb_table(first: number): number;
  mdb_columns(first: number): number;
  mdb_created(): number;
  mdb_rows(first: number, want: number, nw: number, limit: number): number;
  mdb_strs_ptr(): number;
  mdb_strs_len(): number;
  /** 【追加 0.9086】MS Project の計画 (rust/kernels/src/mpp.rs) */
  mpp_read(ptr: number, len: number): number;
  /** 【追加 0.9088】Excel 97-2003・5.0/95 のブックの全体部 (rust/kernels/src/xls_book.rs) */
  xls_book(ptr: number, len: number, b5: number): number;
  /** 【追加 0.9087】Word の本文の並びと書式の表 (rust/kernels/src/doc.rs) */
  doc_layout(wd: number, wdLen: number, tbl: number, tblLen: number, mode: number, clxFc: number, clxLcb: number, fcMin: number, fcMac: number, chpFc: number, chpLcb: number, papFc: number, papLcb: number): number;
  /** 【追加 0.9089】Word の書式の指定の並び (ファイルの base からを写したもの) を指図 (種類, a, b, c) の並びにして OUT_F64 へ ([数, 指図…])。rust/kernels/src/doc_sprm.rs */
  doc_sprm_ops(ptr: number, len: number, mode: number, base: number): number;
  /** 【追加 0.9090】Word の表の行の書式 (rust/kernels/src/doc_sprm.rs の doc_tap)。prm は f64 の並び */
  doc_tap(prm: number, nPrm: number, data: number, len: number): number;
  /** 【追加 0.9091】Word 6.0 / 95 の書体の表 (rust/kernels/src/doc_tables.rs) */
  doc_ffn6(ptr: number, len: number, fc: number, lcb: number): number;
  /** 【追加 0.9091】Word の書体・スタイル・箇条書きの表 (rust/kernels/src/doc_tables.rs) */
  doc_tables(ptr: number, len: number, mode: number, ffFc: number, ffLcb: number, stFc: number, stLcb: number, plFc: number, plLcb: number, pfFc: number, pfLcb: number): number;
  /** 【追加 0.9093】Word の文字位置の表 (セクション・脚注・ヘッダー・コメント。rust/kernels/src/doc_tables.rs) */
  doc_plcs(ptr: number, len: number, w6: number, prm: number, nPrm: number): number;
  /** 【追加 0.9095】Word の図 (rust/kernels/src/doc_art.rs)。doc_pics = 本文の図 (PICF、図ごとの切れ端を続けて置き spans に (始め, 長さ))、doc_art_blip = 浮動する図の BLIP、doc_shapes = 浮動する図形、dib_to_bmp = DIB に BMP の頭 */
  doc_pics(ptr: number, len: number, spans: number, n: number, word6: number, cap: number): number;
  doc_art_blip(ptr: number, len: number, cap: number): number;
  doc_shapes(tbl: number, tblLen: number, wdLen: number, spaFc: number, spaLcb: number, dggFc: number, dggLcb: number): number;
  dib_to_bmp(ptr: number, len: number): number;
  /** 【追加 0.9096】Word の段落・文字の書式を当てる (rust/kernels/src/doc_fmt.rs)。doc_fmt_init で文書の表を置き、doc_paras で段落 (始め, 終わり) n 個 */
  doc_fmt_init(prm: number, nPrm: number): number;
  doc_paras(wd: number, wdLen: number, tbl: number, tblLen: number, ranges: number, n: number, lvls: number): number;
  /** 【追加 0.9096】Word のセクションの書式 (rust/kernels/src/doc_fmt.rs) */
  doc_sects(wd: number, wdLen: number, prm: number, nPrm: number): number;
  doc_field(ptr: number, len: number): number;   // 【追加 0.9098】
  rtf_read(ptr: number, len: number): number;   // 【追加 0.9099】
  xmlss_read(ptr: number, len: number, lim: number): number;   // 【追加 0.9100】
  wordml_parts(ptr: number, len: number): number;   // 【追加 0.9101】
  ods_read(cp: number, cn: number, sp: number, sn: number, gp: number, gn: number, mp: number, mn: number, flat: number, lim: number): number;   // 【追加 0.9102】
  odf_numfmt_fixes(sp: number, sn: number, hp: number, hn: number, all: number): number;   // 【追加 0.9102】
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
/** 【追加 0.9099】RTF の書体の名前をデコードする関数 (rtf.ts が rtf_read の間だけ入れる。部品の rtf.rs が js_rtf_font で呼ぶ) */
export type RtfFontHook = (p: number, n: number, cp: number, cpn: number, semi: number) => number;
let rtfFont: RtfFontHook | null = null;
export function setRtfFont(f: RtfFontHook | null) { rtfFont = f; }
const KERNELS_IMPORTS: WebAssembly.Imports = { env: { js_atan2: Math.atan2, js_sin: Math.sin, js_cos: Math.cos,
  js_rtf_font: (p: number, n: number, cp: number, cpn: number, semi: number) => (rtfFont ? rtfFont(p, n, cp, cpn, semi) : 1) } };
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
