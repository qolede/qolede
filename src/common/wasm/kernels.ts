// =================================================================================================
// 【追加 0.1591】計算の芯 (rust/kernels を WebAssembly にしたもの) を呼ぶ所。作者の基準「TypeScript と速さが同程度以上なら
// WebAssembly にする」(2026-12-08、reports/WASM化の再検討2_1541.md)。
// 呼ぶ側 (展開・照合値など) が同期なので、gzip にせず base64 のまま埋め込み、new WebAssembly.Module で同期に組み立てる
// (Chrome は 8 MB まで主の流れでも同期に組み立てられる。この部品は数十 KB)。
// 【変更 0.11381】部品は数 MB になった。Chromium は 8 MB (8,388,608 バイト) を超えると主の流れでは組み立て (new WebAssembly.Module) も
//   起こし (new WebAssembly.Instance) も止める (0.11331〜0.11371 は超えて RangeError)。0.11381 は大きさを優先して組んで下回らせた。
// 【変更 0.11391】速さ優先の組み方 (opt-level 3、8 MB 超え) に戻し、本体の画面では起動の最初に非同期で組み立て、起こした部品の置き場を
//   用意して 1 回待つ (initKernels・fillKernelsPool。src/entry/kernels-ready.ts)。同期に組み立てる所が残っていないかは
//   tests/unit/kernels-sync.test.ts、ブラウザー (旗なし) では tests/regress/kernels-sync-smoke.mjs で確かめる。
// 受け渡し: alloc でもらった受け皿に入力を置き、計算の関数を呼び、結果は result_ptr・result_len から写して result_clear で放す。
// 部品の中で止まったら (panic・メモリー不足の trap) 次は起こし直す。メモリーが 32 MB を超えて膨らんだ部品も使い終わったら捨てる
// (WebAssembly のメモリーは縮まないため)。画面に触らない。
// 【変更 0.1601】部品は HTML に 1 回だけ埋め込む (id="qd-kernels-pack"、src/html/19-kernels-note.html)。0.1591〜0.1600 は ?raw で読み、
//   本体・CAD の Worker・TIFF の Worker の組み立てがそれぞれ持っていた (HTML に 3 回、約 760 KB)。本体は埋め込みから組み立て、
//   Worker には本体が組み立てた WebAssembly.Module を仕事の知らせと一緒に渡す (provideKernels。組み立て直さない)。
//   試験 (Node) は tests/unit/setup-kernels.ts が渡す。
// =================================================================================================
import { base64ToBytes } from './base64';
import { ignored } from '../ignore';

export interface KernelsExports {   // 計算の部品 (rust/kernels) の口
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
  e57_scan_scan(d: number, n: number): void;   // 【追加 0.11941】E57 の走査を 1 つ始める (points/e57_feed.rs。点群ごとに起こした部品で使う)
  e57_scan_feed(b: number, n: number): number;
  e57_scan_const(lot: number): number;
  e57_scan_state(i: number): number;
  ifc_geom_begin(lim: number): void;   // 【追加 0.11943】IFC の頂点の束・線形・最初に見せる範囲・断面の面・階の高さ (ifc/geom.rs)
  ifc_geom_free(): void;
  ifc_geom_elem(): void;
  ifc_geom_in(nf: number, ni: number): number;
  ifc_geom_in_idx(): number;
  ifc_geom_part(ord: number, m: number): void;
  ifc_geom_reserve(ord: number, pos: number, nrm: number, rgba: number, nv: number, alpha: number): void;
  ifc_geom_parts(): number;
  ifc_geom_full(p: number): number;
  ifc_geom_commit(p: number): void;
  ifc_geom_box(): number;
  ifc_geom_out(a: number, k: number): number;
  ifc_geom_clear(a: number): void;
  ifc_geom_align(p: number, n: number, c: number, w: number): void;
  ifc_geom_main_box(e: number, n: number): number;
  ifc_geom_station(d: number, n: number, at: number): void;
  ifc_geom_span(b: number): void;
  ifc_geom_clip(a: number, v: number, has: number, d: number, nd: number): void;
  ifc_geom_storeys(v: number, n: number): void;
  cad_spline_eval(p: number, n: number): number;   // 【追加 0.11944】図形の並びから計算する小さな処理 (common/flat.rs)
  cad_curve_pts(p: number, n: number): void;
  cad_ellipse_pts(g: number): void;
  cad_ellipse_ent(g: number): number;
  cad_pieces(p: number, n: number, n0: number, max: number): void;
  cad_geo_lines_begin(a: number, max: number): void;
  cad_geo_lines_add(p: number, n: number): number;
  cad_geo_lines_end(): void;
  cad_segs(p: number, n: number): void;
  cad_frames_begin(x0: number, y0: number, x1: number, y1: number): number;
  cad_frames_add(p: number, n: number, pass: number): void;
  cad_frames_cand(pairs: number): number;
  cad_frames_end(max: number): void;
  cad_diff_begin(): void;
  cad_diff_add(p: number, n: number, cur: number): void;
  cad_diff_end(): void;
  p21_decode(p: number, n: number, flags: number): void;   // 【追加 0.11945】P21・SFC の値の文字 (p21_text.rs)
  p21_params(p: number, n: number, sxf: number): void;
  sxf_at_parse(p: number, pn: number, d: number, dn: number): void;   // 【追加 0.11945】SXF の図面確認 (sxf/check.rs)
  sxf_dim_note(p: number, pn: number, d: number, n: number): void;
  sxf_background(p: number, pn: number, seen: number): number;
  sxf_sheet_begin(w: number, h: number, bg: number): void;
  sxf_sheet_group(): void;
  sxf_sheet_pattern(i: number, p: number, n: number): void;
  sxf_sheet_word(p: number, n: number): void;
  sxf_sheet_add(p: number, n: number): void;
  sxf_sheet_end(): void;
  json_scan(p: number, n: number): number;   // 【追加 0.11946】JSON の確かめ (json_check.rs)
  json_error(p: number, n: number): void;
  json_reindent(p: number, n: number, budget: number): number;
  xlsx_text_shared(p: number, n: number): void;   // 【追加 0.11946】検索・比べ合わせ用の xlsx (xlsx_text.rs)
  xlsx_text_cells(p: number, n: number, fmt: number): void;
  xlsx_text_sheets(w: number, wn: number, r: number, rn: number): void;
  xlsx_text_numfmts(p: number, n: number): void;
  xlsx_text_comments(p: number, n: number): void;
  point_measure(kind: number, p: number, n: number, ox: number, oy: number, oz: number, ft: number): void;   // 【追加 0.11946】点群の測定 (points/measure.rs)
  point_measure_csv(s: number, sn: number, c: number, cn: number, p: number, pn: number, ox: number, oy: number, oz: number): void;
  point_kept_box(pos: number, keep: number, n: number): void;
  ojpeg_head(p: number, n: number, a: number, an: number): number;   // 【追加 0.11946】旧方式の JPEG の TIFF (ojpeg.rs)
  ojpeg_build(h: number, hn: number, d: number, dn: number, w: number, ht: number, rst: number): void;
  ojpeg_mcus(h: number, hn: number, w: number, rows: number): number;
  sniff_format(p: number, n: number, ep: number, en: number, np: number, nn: number, exts: number, stage: number): void;   // 【追加 0.11946】形式の見分け (sniff.rs)
  sniff_native(p: number, n: number): number;
  sniff_image(p: number, n: number): number;
  photo_plan(f: number, fn: number, x: number, xn: number): void;   // 【追加 0.11946】写真の確かめ (photo_check.rs)
  jpeg_facts(p: number, n: number): void;
  photo_findings(pool: number, pn: number, shape: number, sn: number): void;
  board_diffs(pool: number, pn: number, shape: number, sn: number): void;
  catalog_rows(pool: number, pn: number, shape: number, sn: number): void;   // 【追加 0.11946】目録と並べ替え (file_lists.rs)
  catalog_exts(pool: number, pn: number, shape: number, sn: number): void;
  exif_time_of_day(p: number, n: number): number;
  name_parts(pool: number, pn: number, shape: number, sn: number): void;
  tree_sort(mode: number, pool: number, pn: number, shape: number, sn: number): void;
  paper_size_of(w: number, h: number): void;   // 【追加 0.11946】用紙・図枠の選び方、表の列そろえ (paper_pick.rs)
  viewport_is_sheet(mx: number, my: number, mh: number, px: number, py: number, pw: number, ph: number, ratio: number): number;
  title_block(pool: number, pn: number, shape: number, sn: number): number;
  table_align(a: number, n: number): void;
  xls_xor_key(p: number, n: number): number;   // 【追加 0.11946】Excel の XOR 難読化の鍵 (office_crypt.rs)
  pts_lines_begin(mode: number, d: number, n: number): void;   // 【追加 0.11942】文字の PLY・PCD・OBJ・PTX の行 (points/lines.rs。同じく)
  pts_lines_feed(b: number, n: number, last: number): number;
  pts_lines_state(i: number): number;
  pts_lines_obj_color_max(b: number, n: number): number;
  alloc8(n: number): number;   // 【追加 0.1596】8 バイト境界の受け皿
  free8(p: number, n: number): void;
  near_init(start: number, xyz: number, empty: number, nx: number, ny: number, i0: number, j0: number, cell: number, ox: number, oy: number, oz: number): void;
  tin_init(pts: number, tri: number, start: number, items: number, nx: number, ny: number, x0: number, y0: number, cell: number): void;
  tin_build(pts: number, np: number, tri: number, nt: number, maxCells: number): number;   // 【追加 0.11251】TIN の升分け (0 = 出来た: takeF64 = [x0, y0, cell, nx, ny, 始まりの数, 三角形の表の数]・takeResult = u32 の始まりと表、1 = 升が多すぎる)
  surface_mesh(pts: number, np: number, tri: number, nt: number, o0: number, o1: number, o2: number, flip: number): void;   // 【追加 0.11251】面の描く形 (takeF64 = [番号の数]・takeResult = f32 の点と u32 の番号)
  diff_stats(diff: number, n: number, tol: number, cell: number, pos: number, shown: number): void;   // 【追加 0.11251】差の集計 (takeF64 = 14 個 + ヒストグラム 40 個)
  cell_order(pos: number, n: number, cell: number, swap: number, maxCells: number): void;   // 【追加 0.11251】点を升の順に回す番号の並び (takeResult = u32 × n)
  wav_info(head: number, n: number, fsize: number, cols: number): number;   // 【追加 0.11253】WAV の見出し (0 = 読めた: takeF64 = [fmt, 声, 速さ, align, ビット, 1 標本のバイト, データの始まり, 長さ, 1 列の組の数, 組の数]、1 = 読めない形)
  wav_peak(d: number, n: number, align: number, by: number, fmt: number): void;   // 【追加 0.11253】区切りの最小・最大 (takeF64 = 2 個)
  jww_line_types(p: number, n: number): void;   // 【追加 0.11258】takeResult = 線種の表の JSON
  cad_snaps(p: number, n: number, max: number): void;   // 【追加 0.11257】takeF64 = [切り詰めたか, 点ごとに x y 種類 f]
  cad_text_frame(a: number, p: number, n: number): void;
  cad_text_frames(a: number, n: number, p: number, sn: number): void;   // 【追加 0.12243】
  cad_texts(a: number, n: number, p: number, sn: number, max: number): void;
  cad_plain_mtext(p: number, n: number): void;
  cad_find_texts(p: number, sn: number, ys: number, xs: number, n: number, q: number, qn: number): void;
  cad_poly(p: number, n: number): void;
  cad_fmt(kind: number, a: number, b: number): void;
  jpeg_scan(p: number, n: number, total: number): number;   // 【追加 0.11256】0 = JPEG でない・1 = 読めた (takeF64)・2 = 頭が足りない
  dcpmi_hashes(p: number, n: number): void;   // takeF64 = [見つかったか, 区画の番号]、takeResult = 画像の値 NUL 撮影日時の値
  album_date(p: number, n: number): void;   // 【追加 0.11255】takeResult = 和暦西暦併記
  album_era(y: number, m: number, d: number): void;
  album_ymd(p: number, n: number): void;   // takeF64 = [読めたか, 年, 月, 日]
  album_parts(ids: number, n: number, size: number): void;   // takeF64 = 始め・終わりの並び
  album_plan(ids: number, n: number, per: number, cls: number, cover: number): void;
  album_paper(pw: number, ph: number): void;
  album_frame_right(cols: number, rows: number, pw: number, ph: number, heads: number): void;
  album_frame_below(cols: number, rows: number, pw: number, ph: number, withHead: number): void;
  album_pixels(iw: number, ih: number, fw: number, fh: number, dpi: number): void;
  album_no_ranges(p: number, n: number): void;
  album_first_key(p: number, n: number): number;
  chart_svg(nums: number, nn: number, strs: number, ns: number): void;   // 【追加 0.11254】グラフの SVG の文字列 (takeResult = UTF-8)
  boring_svg(nums: number, nn: number, strs: number, ns: number): void;   // 【追加 0.11259】ボーリング柱状図の SVG の文字列 (takeResult = UTF-8)
  w2d_emit(g: number, n: number): void;   // 【追加 0.11260】W2D の形を紙の座標の図形の記録に (takeF64)
  w2d_bounds(g: number, n: number): void;   // 【追加 0.11260】形全体の範囲 (takeF64 = [あるか, 左, 下, 右, 上])
  wav_peak_i16(s: number, n: number, channels: number): void;   // 【追加 0.11253】ADPCM を展開した標本の最小・最大 (takeF64 = 2 個)
  pts_cmp_hg_build(pos: number, n: number, o0: number, o1: number, o2: number, cell: number, shown: number, maxCells: number): void;   // 【追加 0.11252】HeightGrid の升分け (takeF64 = [有る, i0, j0, nx, ny, cell]・takeResult = f64 の和と u32 の数)
  pts_cmp_hg_init(sum: number, cnt: number, nx: number, ny: number, i0: number, j0: number, cell: number): void;   // 【追加 0.11252】升の表を渡す
  pts_cmp_hg_z(x: number, y: number, mode: number): number;   // 【追加 0.11252】1 点の高さ (0 升の平均・1 周りも・2 滑らか)
  volume_between(pos: number, n: number, o0: number, o1: number, cell: number, shown: number, diff: number, maxCells: number): void;   // 【追加 0.11252】盛土・切土 (takeF64 = 7 個)
  empty_distance(start: number, nx: number, ny: number): void;   // 【追加 0.11252】空の升までの距離 (takeResult = u8 × 升の数)
  near_build(pos: number, n: number, o0: number, o1: number, cell: number, shown: number, maxCells: number): void;   // 【追加 0.11252】NearIndex の升分け
  // 【追加 0.11971】点ごとの差の計算 (points/nearest.rs。点・結果・順を置いたまま少しずつ) と、点群の断面図・地図重ねの描き (points/draw.rs)
  cmp_begin(pos: number, out: number, order: number, ox: number, oy: number, oz: number, maxDist: number): void;
  cmp_step(kind: number, i0: number, i1: number): void;
  tin_flip(xy: number, n: number, ox: number, oy: number): void;
  pts_draw_ptr(): number;
  pts_draw_ramp(t: number): number;
  pts_draw_diff_rgb(d: number, tol: number): number;
  pts_draw_class_counts(cls: number, n: number, out: number): void;
  pts_draw_percentile(v: number, len: number, n: number, stride: number, off: number, min: number, max: number, lo: number, hi: number): number;
  pts_prof_fit(z: number, n: number): void;
  pts_prof_pick(t: number, z: number, n: number, w: number, h: number, cx: number, cz: number, k: number, vex: number, x: number, y: number): number;
  pts_prof_draw(pw: number, ph: number, bg: number, r: number, dpr: number, t: number, z: number, idx: number, n: number, w: number, h: number, cx: number, cz: number, k: number, vex: number,
    mode: number, lo: number, hi: number, tol: number, oz: number, data: number, total: number, tbl: number): void;
  pts_map_build(pos: number, n: number, ox: number, oy: number, x0: number, y0: number, x1: number, y1: number, zone: number, swap: number, cap: number, cell: number, gmax: number): number;
  pts_map_ptr(k: number): number;
  pts_map_len(): number;
  pts_map_free(): void;
  pts_map_color(idx: number, m: number, mode: number, data: number, n: number, z0: number, z1: number, tbl: number, out: number): void;
  pts_map_draw(w: number, h: number, scale: number, ox: number, oy: number, r: number, mx: number, my: number, rgb: number, idx: number, m: number, pos: number, n: number, axis: number, lo: number, hi: number): void;
  near_one(x: number, y: number, z: number, maxDist: number): number;
  tin_z(x: number, y: number): number;
  textpts_begin(nl: number, delim: number, cols: number, skip: number, k: number, cs: number, wide: number): void;   // 【変更 0.11971】文字の点群 (前は text_points・text_state)
  textpts_feed(b: number, n: number, last: number): void;
  textpts_state(i: number): number;
  ccitt(data: number, len: number, width: number, height: number, mode: number, t4options: number, byteAlign: number): number;   // 【追加 0.1598】
  lzw(data: number, len: number, expected: number, compat: number, guard: number): void;
  jpeg_decode(data: number, len: number, maxPixels: number): number;   // 【追加 0.1599】
  jpeg_rgba(data: number, len: number, maxPixels: number, tiff: number, cmyk: number): number;   // 【追加 0.11971】復号して RGBA に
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
  // 【追加 0.10052】DXF の群コードの並びを部品の中に持ち、字句・節に分ける (dxf_doc.rs)。0.10051 までの dxf_lines・dxf_sjis_units は消した
  dxf_doc_buf(len: number): number;
  dxf_doc_text(): number;
  dxf_doc_extra(): number;
  dxf_doc_codes(meta: number, n: number): number;
  dxf_doc_toks(s: number, e: number): number;
  dxf_doc_split(): number;
  dxf_doc_ents(s: number, e: number): number;
  dxf_doc_blocks(s: number, e: number): number;
  dxf_doc_paper(bs: number, be: number, os: number, oe: number): number;   // 【追加 0.10859】用紙空間のビューポートと LAYOUT の用紙
  dxf_doc_objects(os: number, oe: number): number;   // 【追加 0.10860】OBJECTS の描く順・切り抜き・地理的位置・図面のプロパティ
  // 【追加 0.11051】ブロックの展開の座標の変換の式 (rust/kernels/src/cad/common/geom.rs。呼ぶ所は src/cad-engine/common/geom.ts)。結果は f64_ptr・f64_len
  cad_bulge_points(ptr: number, n: number, closed: number): void;
  cad_wide_pl(ptr: number, n: number, closed: number): void;   // 【追加 0.11261】幅のある折れ線の帯 (common/geom.rs)
  dwg_info(ptr: number, n: number, ver: number, kind: number, lp: number, ln: number, maxChars: number, maxProps: number): void;   // 【追加 0.11271】DWG のファイルの情報 (dwg/info.rs)
  dwg_page_map(ptr: number, n: number, fileLength: number): void;   // 【追加 0.11281】DWG の R2004 形式のページの表 (dwg/maps.rs)
  dwg_sec_map(ptr: number, n: number): void;   // 【追加 0.11281】DWG の R2004 形式の区画の表 (dwg/maps.rs)
  dwg_assemble_len(p: number, n: number, size: number, max: number): number;   // 【追加 0.11281】ページを区画に置くときの長さ (dwg/maps.rs)
  dwg_r2007_fh(ptr: number, n: number): void;   // 【追加 0.11332】DWG R2007 のファイルの頭の値 (dwg/maps.rs)
  dwg_r2007_pages(ptr: number, n: number, fileLength: number): void;   // 【追加 0.11332】DWG R2007 のページの表 (dwg/maps.rs)
  dwg_r2007_secs(ptr: number, n: number, nb: number): void;   // 【追加 0.11332】DWG R2007 の区画の表 (dwg/maps.rs)
  dwg_r2000_locs(ptr: number, n: number, fileLength: number): void;   // 【追加 0.11361】DWG R13〜R2000 の区画の位置の表 (dwg/maps.rs)
  dwg_r2004_head(ptr: number, n: number): void;   // 【追加 0.11361】DWG R2004 形式のファイルの頭 (dwg/maps.rs)
  dwg_r2004_sys(ptr: number, n: number, expected: number): void;   // 【追加 0.11361】DWG R2004 形式のシステムの区画の頭 (dwg/maps.rs)
  dwg_acds(ptr: number, n: number, max: number): number;   // 【追加 0.11401】DWG の立体の保管庫 (dwg/acds.rs)
  dwg_r2007_head(ptr: number, n: number, max: number): number;   // 【追加 0.11411】DWG R2007 のファイルの頭 (dwg/r2007.rs)
  dwg_r2007_sys(ptr: number, n: number, c: number, u: number, rep: number, off: number, max: number): number;   // 【追加 0.11411】R2007 のシステムのページ
  dwg_r2007_data(ptr: number, n: number, pg: number, np: number, ph: number, nph: number, sec: number, raw: number, max: number): number;   // 【追加 0.11411】R2007 のデータの区画
  dwg_r2004_secs(p: number, n: number, mp: number, mn: number, pg: number, npg: number, want: number, nw: number, max: number): number;   // 【追加 0.11461】R2004 形式の区画をページから組み立てる (dwg/r2004.rs)
  cad_ocs(kind: number, ptr: number, n: number): void;   // 【追加 0.11481】押し出しの向き (OCS) の当てはめ (common/geom.rs)
  cad_mesh(kind: number, ptr: number, n: number): void;   // 【追加 0.11511】3DFACE の辺・3D メッシュ・画像の枠 (common/geom.rs)
  cad_minsert(x: number, y: number, rot: number, dx: number, dy: number, cols: number, rows: number): void;   // 【追加 0.11521】列・行に並べる挿入の挿入点 (common/geom.rs)
  cad_ocs_matrix(nx: number, ny: number, nz: number): void;   // 【追加 0.11481】任意軸のアルゴリズム (common/geom.rs)
  cad_ellipse_params(sp: number, ep: number, nz: number): void;   // 【追加 0.11481】法線が下向きのだ円弧のパラメーター (common/geom.rs)
  cad_text_affine(rotDeg: number, a: number, b: number, c: number, d: number): void;
  cad_linear_ellipse(ux: number, uy: number, vx: number, vy: number, sp: number, ep: number, a: number, b: number, c: number, d: number): void;
  cad_place(kind: number, ptr: number, n: number): void;   // 【追加 0.11052】ブロックの展開で図形 1 つの形を置く先へ
  cad_vp_clip(kind: number, ptr: number, n: number): void;   // 【追加 0.11113】ビューポートの切り抜きの形を点の列に (common/geom.rs)
  cad_dim_build(ptr: number, n: number, tp: number, tn: number): void;   // 【追加 0.11054】寸法のブロックの無い寸法の組み立て (common/dim.rs)
  js_sort_check(ptr: number, n: number): void;   // 【追加 0.11055】V8 と同じ並べ替え (jsutil.rs の js_sort_by) の答え合わせ用
  cad_mline(ptr: number, n: number): void;   // 【追加 0.11055】多重線の組み立て (common/mline.rs)
  cad_annot_build(kind: number, ptr: number, n: number, tp: number, tn: number): void;   // 【追加 0.11056】注釈の図形の組み立て (common/build.rs)
  cad_fit_spline(ptr: number, n: number): void;   // 【追加 0.11111】通過点のスプラインの制御点とノット (common/spline.rs)
  cad_text_decode(ptr: number, n: number): void;   // 【追加 0.11114】図面の文字の書き方の印を直す (common/mtext.rs)
  cad_mtext_layout(dp: number, dn: number, sp: number, sn: number, native: number): void;   // 【追加 0.11141】MTEXT の組み版 (common/mtext.rs)
  cad_dim_dedupe(dp: number, n: number, sp: number, sn: number): void;   // 【追加 0.11182】寸法の文字の重なり (common/dim.rs)
  cad_dim_fill(x0: number, y0: number, x1: number, y1: number, tp: number, tn: number): void;   // 【追加 0.11221】寸法のブロックに入れる文 (common/dim.rs)
  cad_dim_text_h(dp: number, n: number): void;   // 【追加 0.11221】寸法の文字の高さの見積り (common/dim.rs)
  cad_mtext_cols(ptr: number, n: number, cnt: number, defH0: number): void;   // 【追加 0.11142】DWG の拡張データの MTEXT の段組み (common/annot.rs)
  cad_mtext_parse(ptr: number, n: number, h: number, wf: number, trk: number, deco: number, height: number, mode: number): void;   // 【追加 0.11121】MTEXT の書式の読み (common/mtext.rs)
  dxf_doc_acds(s: number, e: number): number;   // 【追加 0.10860】ACDSDATA の ASM_Data
  // 【追加 0.10871】3D の形と点群の一覧の縮小画像 (geom_thumb.rs)
  geom_thumb_begin(size: number): void;
  geom_thumb_bounds(ptr: number, n: number): void;
  geom_thumb_setup(): number;
  geom_thumb_draw(ptr: number, n: number, idx: number, m: number): void;
  geom_thumb_finish(): number;
  points_thumb(pos: number, n: number, col: number, size: number): number;
  dxf_doc_tables(hs: number, he: number, ts: number, te: number, os: number, oe: number, maxDashes: number): number;   // 【追加 0.10621】HEADER と表 (dxf/tables.rs、結果は JSON)。【変更 0.10622】OBJECTS の範囲も (寸法スタイル・小さな表)
  dxf_doc_dimvars(): number;   // 【追加 0.10852】図形の寸法の変数の表 (結果は JSON)
  dxf_enc(data: number, len: number): number;   // 【追加 0.10051】DXF の文字コードの決め方 (結果は JSON)
  dxf_code_page(data: number, len: number): number;   // 【追加 0.10051】試験用 ($DWGCODEPAGE の値の行)
  dxf_charset_name(data: number, len: number): number;   // 【追加 0.10051】$DWGCODEPAGE の値 → TextDecoder の名前
  jbig_kind(p: number, n: number): number;   // 【追加 0.12361】JBIG・JBIG2 の見分け (rust/kernels/src/image/jbig.rs)
  jbig_tiff(p: number, n: number): number;   // 【追加 0.12361】単体の JBIG・JBIG2 を TIFF に包む
  tiff_block(data: number, len: number, params: number, wide: number, nWide: number): number;   // 【追加 0.6931】TIFF の 1 ページの復号 (rust/kernels/src/image/tiff_page.rs)
  tiff_reverse(data: number, len: number): number;
  /* 【追加 0.10975】LAS の見出し (0 = 出来た: takeF64・takeResult、1 = LAS でない、2 = 対応していない点形式: takeF64 = [点形式, 1 点のバイト]) */
  las_head(data: number, len: number, fileSize: number): number;
  /* 【追加 0.10975】見出しの VLR の座標系 (takeResult、1 バイト = 1 字) */
  las_cs(data: number, len: number): number;
  /* 【追加 0.10975】EVLR の見出し 60 バイト → takeF64 = [0 飛ばす・1 座標系・-1 やめる, 長さ, id] */
  las_evlr(data: number, len: number, rest: number, csMax: number): number;
  /* 【追加 0.10975】EVLR の中身の座標系 (takeResult) */
  las_evlr_cs(data: number, len: number, id: number): number;
  /* 【追加 0.10975】色の枠 (0 = 8 ビット、8 = 16 ビット、1 = 色なし) */
  las_col_scale(data: number, len: number, pdrf: number, recLen: number, probe: number): number;
  /* 【追加 0.10975】LAS 1.5 の知らせ (takeResult = JSON の文字の並び) */
  las_notes(data: number, len: number): number;
  // 【追加 0.10976】点群の PLY・PCD の見出し (points/text_head.rs。結果は RESULT の JSON)
  ply_head(data: number, len: number): number;
  ply_face_count(data: number, len: number): number;
  pcd_head(data: number, len: number): number;
  e57_xml(p: number, n: number): number;   // 【追加 0.10977】E57 の XML の見出し (UTF-16 を置く。結果は RESULT の JSON)
  stl_sniff(data: number, len: number): number;   // 【追加 0.10978】STL (mesh/stl.rs)
  stl_plan(data: number, len: number): number;
  stl_ascii(p: number, n: number): number;
  tds_sniff(data: number, len: number, total: number): number;   // 【追加 0.10979】3DS の塊の木 (tds_read.rs)
  tds_read(data: number, len: number): number;
  tds_use(i: number): number;
  tds_emit_group(g: number, want: number, x0: number, x1: number, x2: number, x3: number): void;
  tds_read_free(): void;
  fbx_sniff(head: number, len: number, total: number): number;   // 【追加 0.10980】FBX の節の木・場面 (fbx_read.rs)
  fbx_open(data: number, len: number): void;
  fbx_model(i: number): void;
  fbx_tex(i: number): void;
  fbx_end(): void;
  fbx_close(): void;
  /* 【追加 0.10974】TIFF の IFD とページの一覧 (0 = 出来た: takeF64・takeResult、1 短い・2 バイト順の印が無い・3 マジックナンバー) */
  tiff_pages(data: number, len: number, budget: number, values: number, pagesMax: number): number;
  /* 【追加 0.10974】JPEG 圧縮の YCbCr のブロック (RGBA) を RGB に (takeResult) */
  tiff_ycc_rgba(data: number, len: number, prm: number): number;
  /* 【追加 0.10974】面順次の JPEG 圧縮の YCbCr の 1 行を RGBA に (takeResult) */
  tiff_ycc_row(y: number, cb: number, cr: number, a: number, alen: number, w: number, cw: number, sub: number, small: number, hasA: number, prm: number): number;
  tiff_thunder(data: number, len: number, w: number, h: number): number;
  tiff_next(data: number, len: number, w: number, h: number): number;
  tiff_float_range(data: number, n: number, nodata: number): number;
  tiff_float_map(data: number, n: number, nodata: number, fmin: number, fspan: number): number;
  tiff_palette(idx: number, samples: number, n: number, spp: number, pa: number, pal: number, m: number): number;
  tiff_ink(samples: number, n: number, spp: number, inks: number, ca: number, dr: number, m: number, bps: number): number;
  // 【追加 0.11971】JPEG などのブロックの合わせ・面ごとの標本の合わせ・白黒反転
  tiff_pick(px: number, pw: number, ph: number, x0: number, y0: number, w: number, h: number, red: number, nb: number): number;
  tiff_interleave(p: number, spp: number, n: number, size: number): number;
  tiff_planes_rgba(r: number, g: number, b: number, a: number, n: number): number;
  tiff_invert(px: number, n: number): number;
  tiff_lab(samples: number, n: number, spp: number, icc: number, alpha: number): number;
  tiff_ycc_merge(samples: number, w: number, rows: number, spp: number, cb: number, cr: number, clen: number, cw: number, y0: number, c0: number, prm: number): number;
  tiff_orient(src: number, w: number, h: number, y0: number, rows: number, o: number): number;
  // 【追加 0.10741】図面の 1 コマの描く手順 (rust/kernels/src/cad/common/draw.rs。呼ぶ所は src/app/formats/cad/cad-draw-wasm.ts)
  cad_draw_seg_names(id: number, p: number, n: number): number;
  cad_draw_scene(data: number, len: number, n: number, layerEnd: number, nl: number, dash: number, dlen: number): number;
  cad_draw_colors(id: number, colors: number, n: number): number;
  cad_draw_free(id: number): void;
  cad_draw_begin(id: number, params: number, vis: number, nv: number): number;
  cad_draw_end(h: number): void;
  cad_draw_step(h: number, budget: number): number;
  cad_draw_last_layer(h: number): number;
  cad_draw_out_ptr(): number;
  cad_draw_out_len(): number;
  cad_gl_build(id: number, lod: number, ox: number, oy: number): number;   // 【追加 0.10742】図面のかけらを GPU に送る並びに (common/gl.rs)
  cad_gl_inst_ptr(): number;
  cad_gl_inst_len(): number;
  cad_gl_js_ptr(): number;
  cad_gl_js_len(): number;
  cad_gl_release(): void;
  dcz_file(len: number): number;   // 【追加 0.6941】DynaCAD の読み取り (rust/kernels/src/cad/dcz/doc.rs)。図面ごとに起こした部品にファイルと戻した本体を置く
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
  dcz_layout(v7: number, partFile: number, layers: number, v21: number): number;   // 【追加 0.10941】
  dcz_emit(budget: number): number;   // 【追加 0.10942】
  dcz_dib(data: number, len: number, total: number): number;
  dcz_thumb(data: number, len: number, at: number, w: number, h0: number, nCol: number, pix: number, stride: number): number;
  thumb_mask(rgba: number, n: number): number;
  thumb_dilate(m: number, w: number, h: number): number;
  thumb_rasterize(segs: number, ns: number, w: number, h: number, win: number): number;
  dcz_paper_score(rgba: number, w: number, h: number, segs: number, ns: number, wins: number): number;
  // 【追加 0.6951】SXF (P21・SFC) の文字の切り分け (rust/kernels/src/cad/sxf/text.rs)
  sxf_text(len: number): number;
  sxf_text_grow(len: number): number;
  sxf_cut_begin(mode: number, len: number): void;
  sxf_cut_step(limit: number): number;
  sxf_out_ptr(): number;
  sxf_out_len(): number;
  sxf_str_ptr(): number;
  sxf_str_len(): number;
  sxf_cut_free(): void;
  sxf_vals_ptr(): number;   // 【追加 0.9691】記録 7 の値 (mode 4)
  sxf_vals_len(): number;
  // 【追加 0.10971】SXF のフィーチャの形 (SFC・P21) の図面の組み立て (rust/kernels/src/cad/sxf/feat.rs)。並びは f64、文字は result (UTF-16LE)
  sxf_feat_convert(kind: number, curveMembers: number, ellipseMax: number, tileMax: number, tileSegs: number): number;
  sxf_feat_free(): void;
  // 【追加 0.6952】SXF の第 2 段 (rust/kernels/src/cad/sxf/ap202.rs): AP202 のインスタンスを部品に蓄えて表を作る
  sxf_store_clear(): void;
  sxf_store_failed(): number;
  sxf_ap202_finish(): number;
  /* 【追加 0.10972】AP202 の図形を作る (0 = 出来た: takeF64・takeResult、1 = 例外の文が takeResult) */
  sxf_ap202_doc(tileMax: number, tileSegs: number): number;
  /* 【追加 0.10973】Jw_cad の点の矢印・点マーカー (結果は sxfFeatOut の並び、図形の数を返す) */
  sxf_mark(code: number, x: number, y: number, ux: number, uy: number, deg: number, scale: number): number;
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
  // 【変更 0.9901】Jw_cad の JWW・JWS の読み取り全部 (rust/kernels/src/cad/jww/tape.rs)。結果は result (JSON)・f64 (図形の並び)・text (文字列)
  jww_read(data: number, len: number): void;
  jwc_doc(data: number, len: number, kind: number, poolMax: number, recordsMax: number, textBytes: number): void;   // 【追加 0.9942】JWC・JWK を図形の並びに (jwc_doc.rs)
  jww_pages(v: number, n: number, paperW: number, paperH: number): void;   // 【追加 0.9943】Jw_cad の図面を用紙に並べる (jww/pages.rs)
  jww_overlaps(text: number, len: number, prm: number, n: number): void;   // 【追加 0.10022】Jw_cad の同じ位置の違う文字を数える (jww/image.rs)
  f64_ptr(): number;   // 【追加 0.6991】f64 の結果の置き場 (写さずに Float64Array で読む)
  f64_len(): number;
  f64_free(): void;
  // 【追加 0.6991】バイナリ DXF の読み分け (dxf/lines.rs) と DWG のオブジェクトの表 (dwg/pages.rs)
  dxf_binary(data: number, len: number, start: number, oneByte: number, maxPairs: number, prevCode: number, gfxRun: number): number;
  dwg_handles(data: number, len: number): number;
  // 【追加 0.9421】大きな LandXML の面の点・三角形 (landxml/surface.rs)。流し読み 1 回ごとに起こした部品で使う
  mesh_lines(p: number, n: number, m: number): void;   // 【追加 0.11972】
  mesh_lines_box(p: number, n: number, s: number, box: number): void;
  wav_cols(p: number, len: number, n: number, cols: number, c0: number, c1: number): void;
  wav_draw(p: number, cols: number, n: number): void;
  // 【追加 0.11973】文書・納品の小さな処理 (text_calc.rs・ifc/detail.rs・epub_book.rs)
  csv_rows(p: number, n: number): void;
  xml_paras(p: number, n: number, ns: number, tab: number): void;
  ooxml_path(b: number, bn: number, t: number, tn: number): void;
  part_rels(p: number, n: number, b: number, bn: number): void;
  pptx_order(p: number, n: number): void;
  ooxml_flag(p: number, n: number, kind: number): number;
  pair_files(pool: number, pn: number, shape: number, sn: number): void;
  pick_index(pool: number, pn: number, shape: number, sn: number): number;
  class_groups(pool: number, pn: number, shape: number, sn: number): void;
  doc_hdd6(cps: number, n: number, total: number, flags: number, m: number): void;
  xls_unlock(wb: number, out: number, n: number, mode: number, key: number, keyLen: number, bits: number): void;
  sort_ents(pool: number, pn: number, shape: number, sn: number): void;
  ifc_ent_buf(len: number): number;
  ifc_detail(pool: number, pn: number, shape: number, sn: number): void;
  ifc_units(p: number, k: number): void;
  ifc_head(p: number, n: number): void;
  step_head(p: number, n: number): void;
  epub_path(b: number, bn: number, r: number, rn: number): void;
  epub_part(p: number, n: number, b: number, bn: number, kind: number, max: number, depth: number): number;
  epub_flat(pool: number, pn: number, shape: number, sn: number): void;
  // 【追加 0.11972】画面に出す形・画素の小さな計算 (view_calc.rs)
  view_px_mask(p: number, n: number): void;
  view_px_fit(p: number, w: number, h: number, size: number): void;
  lx_gl(p: number, n: number, at: number, ox: number, oy: number, zmin: number, box: number): void;
  lx_tin_svg(pts: number, n: number, faces: number, nf: number, ox: number, oy: number, count: number, max: number): number;
  lx_tin_idx(faces: number, nf: number, n: number): void;
  lx_plan_z(cum: number, n: number, sta: number, prof: number, np: number, zbase: number, z0: number, z1: number): void;
  lx_zrange(p: number, n: number, zbase: number, z0: number, z1: number): void;
  lx_map_begin(zone: number, ox: number, oy: number, w: number, h: number, cell: number, max: number): void;
  lx_map_pos(p: number, n: number): void;
  shp_scene(p: number, nl: number, nt: number, np: number, geographic: number): number;
  ios_place(c: number, x: number, y: number, z: number): void;
  ios_elem(v: number, nv: number, f: number, nt: number, mi: number, mats: number, nm: number, c: number): void;
  geo_ll_many(zone: number, swap: number, p: number, n: number): number;
  dm_shapes(p: number, len: number, zone: number): void;
  dm_pick(p: number, len: number, vis: number, nl: number, wx: number, wy: number, tol: number): number;
  sxf_pick(p: number, len: number, boxes: number, ng: number, x: number, y: number, tol: number): number;
  lx_begin(abs: number): void;
  lx_tin_begin(): void;
  lx_buf(len: number): number;
  lx_points(len: number): number;
  lx_plan(p: number, n: number, mode: number, abs: number): number;   // 【追加 0.10943】平面線形 (landxml/align.rs)
  lx_clothoid(p: number, n: number, sx: number, sy: number, px: number, py: number, ex: number, ey: number): number;   // 【追加 0.10943】
  soil_read(ptr: number, len: number): number;   // 【追加 0.10945】土質試験の表 (soil.rs)
  boring_read(ptr: number, len: number, depthMax: number): number;   // 【追加 0.10946】柱状図の読み (boring.rs)
  spec_begin(fp: number, fl: number, dp: number, dl: number): number;   // 【追加 0.11011】簡易整合確認 (spec_xml.rs): 成果品のファイルと DTD
  spec_index(id: number, p: number, n: number): void;   // 【追加 0.11011】INDEX_*.XML のメディア総枚数
  spec_xml(id: number, p: number, n: number): number;   // 【追加 0.11011】管理ファイル 1 つの中身
  spec_end(id: number): void;   // 【追加 0.11011】
  spec_probe(op: number, p: number, n: number): number;   // 【追加 0.11011】表を引く (spec_tables.rs、spec-probe.ts)
  spec_head(id: number, kp: number, kl: number, up: number, ul: number): number;   // 【追加 0.11012】名前の打ち間違い・読まなかった管理ファイル (spec_names.rs)
  spec_walk(id: number): number;   // 【追加 0.11012】名前・置き場所・フォルダの中身 (1 = 済み、0 = まだ)
  spec_list(op: number, p: number, n: number): number;   // 【追加 0.11012】根・名前の打ち間違い・要領の版・版の食い違い
  scan_begin(p: number, n: number, skimChars: number): number;   // 【追加 0.11071】フォルダを開いたときの管理ファイルの 1 回目のなめ (scan_meta.rs)
  scan_xml(id: number, p: number, n: number): number;   // 【追加 0.11071】
  scan_clean(id: number): number;   // 【追加 0.11071】DOMParser に渡す字
  scan_folders(id: number): number;   // 【追加 0.11071】フォルダ名と日本語名
  scan_items(id: number, idx: number, deep: number): number;   // 【追加 0.11072】後の走査が使う XML の項目 (extractFolderItems)
  scan_specs(id: number, p: number, n: number): number;   // 【追加 0.11091】分類の定義
  scan_leaves(id: number, idx: number): number;   // 【追加 0.11091】「.」を含む葉
  scan_record(id: number, idx: number, leaf: number, p: number, n: number, max: number): number;   // 【追加 0.11091】葉の記録 (項目・分類)
  scan_hints(id: number, idx: number, rec: number): number;   // 【追加 0.11091】記録の付く先を選ぶとき (scan_pick) の手掛かり
  scan_files(id: number, p: number, n: number): number;   // 【追加 0.11341】成果品の全ファイルの表
  scan_claim(id: number, file: number, strong: number, p: number, n: number): number;   // 【追加 0.11351】近い XML の記録を先にする
  scan_phantom(id: number, p: number, n: number): number;   // 【追加 0.11351】無いファイルの行の置き場
  scan_pick(id: number, idx: number, rec: number, p: number, n: number): number;   // 【追加 0.11341】同じ名前のファイルから記録の付く先を選ぶ
  scan_note(id: number, idx: number, leaf: number, prof: number, p: number, n: number): number;   // 【追加 0.11231】管理ファイルに書かれた順・管理番号・日付を集める
  scan_orders(id: number): number;   // 【追加 0.11231】集めた記載
  scan_info(id: number, idx: number): number;   // 【追加 0.11241】全体の管理ファイルの工事名称・発注者など (projectInfo と根の名前)
  scan_smart(id: number, idx: number, rec: number, p: number, n: number): number;   // 【追加 0.11151】記録の表題・種類 (extractSmartLabel)
  scan_end(id: number): void;   // 【追加 0.11071】
  lx_prof(p: number, n: number, mode: number, abs: number): number;   // 【追加 0.10944】縦断・横断・測点の付け替え (landxml/prof.rs)
  lx_faces(len: number): number;
  lx_out_p(): number;
  lx_out_f(): number;
  lx_out_free(): void;
  lx_n(): number;
  lx_skipped(): number;
  /* 【追加 0.9501】面の F の要素の数 (見えない三角形も) */
  lx_f_seen(): number;
  lx_range(i: number): number;
  dwg_r12(data: number, len: number, gen: number, itemMax: number): number;   // 【追加 0.9731】R12 以前の DWG の読み取り (dwg/r12.rs)
  // 【追加 0.9851】DWG のオブジェクトを開く所・図形の共通の見出しと共通のハンドル (dwg/bits.rs・dwg/obj.rs)。結果は dwg_rec_ptr の f64 の並び
  dwg_rec_ptr(): number;
  dwg_obj_set(p: number, n: number): void;
  dwg_obj_mtext_types(p: number, n: number): void;
  dwg_obj_open(offset: number, mode: number): number;
  dwg_ent_head(pos: number, end: number, ver: number, flags: number, gfxMax: number): number;
  dwg_ent_handles(pos: number, end: number, ver: number, a: number): number;
  dwg_hseq(pos: number, end: number, n: number, room: number): number;   // 【追加 0.10951】図形のハンドルの区画の続きを n 個
  dwg_acis(pos: number, end: number, start: number, ds: number, max: number): number;   // 【追加 0.10952】図形の中の ACIS (版 1 の SAT・版 2 の SAB)
  dwg_classes(start: number, end: number, spos: number, send: number, ver: number): number;   // 【追加 0.10953】クラスの表の項目
  dwg_classes_all(ver: number, maint: number, lp: number, ln: number): number;   // 【追加 0.11331】クラスの表の全部 (dwg/tbl.rs)
  dwg_header(ver: number, maint: number): number;   // 【追加 0.10954】ヘッダーの変数
  dwg_xrec(pos: number, end: number, uni: number, max: number): number;   // 【追加 0.10961】XRECORD の群コードと値
  dwg_eed_decode(pos: number, len: number, ver: number): number;   // 【追加 0.10962】拡張データの塊 1 つの中身 (REC 8 = 項目の数、RESULT = 項目)
  /* 【追加 0.9871】DWG の図形ごとの本体 (dwg/ent.rs)。REC[1] は読み終えた位置、REC[2..] は種類ごとの数 */
  dwg_ent_body(kind: number, pos: number, end: number, ver: number): number;
  /* 【追加 0.9924】文字の流れも使う本体 (TEXT・ATTRIB・ATTDEF)。REC[63] は文字の流れの読み終えた位置、文字のバイトは RESULT */
  dwg_ent_body_s(kind: number, pos: number, end: number, ver: number, spos: number, send: number): number;
  /* 【追加 0.10891】DWG の表のオブジェクトの共通の見出し (dwg/obj.rs)。REC[1] は読み終えた位置、2 = ds、3 = 反応の数、4 = 外部辞書なし */
  dwg_obj_tbl_head(pos: number, end: number, ver: number, flags: number): number;
  /* 【追加 0.10892】DWG の表のオブジェクトを 1 回で読む (dwg/tbl.rs)。REC[1] は読み終えた位置、2〜4 は見出し、5〜 は種類ごと。名前などのバイトは RESULT */
  dwg_tbl(kind: number, pos: number, end: number, ver: number, flags: number, spos: number, send: number, hpos: number, hend: number, start: number, ds: number): number;
  // 【追加 0.9481】DWG・DXF の ACIS (acis.rs) と代理図形 (proxy_gfx.rs)。結果は f64 の置き場
  acis_wire(data: number, len: number, mode: number, maxRecs: number, maxEdges: number, maxKnots: number, maxCtrl: number): number;
  acis_err_tag(): number;
  proxy_gfx(data: number, len: number, depth: number, ver: number, maxPts: number): number;
  // 【追加 0.7551】Argon2id (argon2.rs。合言葉つきの OpenDocument の鍵)
  argon2id(pw: number, pwLen: number, salt: number, saltLen: number, secret: number, secretLen: number, ad: number, adLen: number, t: number, mKib: number, lanes: number, tagLen: number): number;
  // 【追加 0.9431】ESRI Shapefile の図形・索引 (shp.rs)。結果は f64_ptr・f64_len、文は text_ptr・text_len (kernelsText で読む)
  shp_shx(shp: number, shpLen: number, shx: number, shxLen: number): number;
  shp_parse(data: number, len: number, shx: number, shxLen: number, hasShx: number, budget: number): number;
  shp_read3d(data: number, len: number, offs: number, nOffs: number, useOffs: number, max: number): number;
  shp_record_zm(data: number, len: number, off: number): number;
  shp_shx_max(shpBytes: number): number;
  shp_base_type(t: number): number;
  // 【追加 0.9431】dBASE の表 (dbf.rs)。行の値は i32_ptr・i32_len、文は text_ptr・text_len
  dbf_head(data: number, len: number): number;
  dbf_text_bytes(rows: number, len: number, recordLen: number, fields: number, nf: number, hidden: number): number;
  dbf_rows(data: number, len: number, start: number, recordLen: number, count: number, fields: number, nf: number, nullsOff: number, nullsLen: number, vfp: number,
    memo: number, memoLen: number, memoKind: number, version: number, ascii: number): number;
  // 【追加 0.9721】Shapefile の本体の側 (shp_view.rs): .cpg の名前の候補・文字コードの決め方・.prj の座標系・巻き数・地物の選び方。文字は UTF-16 で置く
  shp_cpg(p: number, n: number): number;
  shp_enc_label(p: number, n: number): number;
  shp_encoding(cpg: number, cpgEnc: number, cpgEncLen: number, cpgRaw: number, cpgRawLen: number, ldid: number, hasSniff: number, sniff: number, sniffLen: number, sjis: number): number;
  prj_describe(p: number, n: number): number;
  prj_zone_from_params(p: number, n: number): number;
  shp_winding(xy: number, n: number, x: number, y: number): number;
  shp_pick(g: number, gn: number, vis: number, vn: number, wx: number, wy: number, tol: number, base: number): number;
  i32_ptr(): number;
  i32_len(): number;
  i32_free(): void;
  text_ptr(): number;   // 【追加 0.9431】文の置き場 (UTF-16)
  text_len(): number;
  text_free(): void;
  // 【追加 0.9031】EPUB の XML の読み (book/epub_xml.rs。目録・目次の要素の木と、本文で探す章の文字)
  epub_tree(data: number, len: number): number;
  epub_text(data: number, len: number): number;
  // 【追加 0.12391】青空文庫 (aozora.rs)
  aozora_book(data: number, len: number): void;
  aozora_gaiji(data: number, len: number): void;
  // 【追加 0.12391】Mobipocket・Kindle の本 (mobi.rs)。0 = できた、1 = 開けない (result に理由の語)
  mobi_book(data: number, len: number): number;
  // 【追加 0.9371】一太郎 (jtd/scan.rs。呼ぶ所は src/office-core/jtd/wasm.ts)。base64 (BMP の頭を付けられる)
  b64(data: number, len: number, bmp: number, head: number): number;
  // 【追加 0.9371】複合文書のセクタの鎖 (cfb.rs。呼ぶ所は src/office-core/common/cfb.ts)
  cfb_chain(table: number, n: number, start: number, secSize: number, outsideFrom: number): number;
  // 【追加 0.9371】一太郎の本文のブロック格納庫・書式の範囲・字句の区切り (jtd/scan.rs)
  jtdx_normalize(data: number, len: number): number;
  taro_old(p: number, n: number, q: number, m: number, a: number, z: number, f: number, w: number, mode: number): number;   // 【追加 0.11921】一太郎 Ver.4〜6。【変更 0.11961】q・m: Ver.2・3 の用紙の設定 (.ctl)。【変更 0.12121】a・z: 飾り (.atr)、f・w: ファイル名 (UTF-8)
  lotus_book(p: number, n: number, q: number, m: number, cap: number): number;   // 【追加 0.11921】Lotus 1-2-3
  jhd_doc(nums: number, data: number, len: number): number;   // 【追加 0.11981】花子の図面 (.jhd) を頁ごとの部品の JSON に (jhd.rs)
  hanako_old(nums: number, data: number, len: number): number;   // 花子 8 までの図面 (.jbh・.jah) を同じ形の JSON に (hanako_old.rs)
  jac_kind(p: number, n: number): number;   // 【追加 0.11992】古い三四郎のワークシートか (0 = いいえ) (jac.rs)
  jac_book(p: number, n: number, cap: number): number;
  jsd_book(nums: number, n: number, data: number, len: number, cap: number): number;   // 【追加 0.11991】三四郎のブック (.jsd・.jst) (jsd.rs)
  lotus_is(p: number, n: number): number;   // 【追加 0.11946】Lotus 1-2-3 か (1 = はい)
  // 【追加 0.9861】一太郎 2004 以降の書式付きの本文を JSON に (jtdx.rs。kind 1 parseBlocks・2 pageSetup・3 headerTexts・4 frames・5 footnotes・6 background・7 textBoxes・8 fonts)
  jtdx_json(kind: number, a: number, al: number, b: number, bl: number, c: number, cl: number): number;
  // 【追加 0.9371】一太郎の本文の流れの字句 (jtd/scan.rs)
  jtd_parse(data: number, len: number, scan: number): number;
  jtd_fragments(data: number, len: number): number;
  // 【追加 0.9891】一太郎の埋め込みの画像・JSSnapShot32・図 (gciSvg)・埋め込みと枠の組 (jtd/pic.rs。kind 1 JPEG・2 画像・3 DIB・4 JSSnapShot32)
  jtd_pic(kind: number, data: number, len: number, pix: number, recs: number): number;
  jtd_gci(data: number, len: number, side: number): number;
  // 【追加 0.10611】一太郎の本文の段落・表 (jtd/blocks.rs。jtd_paragraphs は jtd_parse の結果と同じ形の字句、jtd_layout_boxes は LayoutBoxText)
  jtd_paragraphs(data: number, len: number): number;
  jtd_layout_boxes(data: number, len: number, scan: number, limit: number): number;
  // 【追加 0.10651】一太郎の図形 (jtd/fig.rs。lim は u32 × 6 の上限、nums は f64 の並び)
  jtd_figures(data: number, len: number, bm: number, bl: number, lim: number): number;
  jtd_expand_figures(data: number, len: number, index: number, il: number, main: number, ml: number, lim: number): number;
  jtd_frame_figures(nums: number, nl: number, data: number, dl: number, lim: number): number;
  // 【追加 0.10652】一太郎のシートの並び (jtd/sheets.rs。has: 1 SheetInfo・2 DocItemInfo・4 OleSheet/ItemInfo があるか)
  jtd_sheets(info: number, il: number, items: number, tl: number, oi: number, ol: number, has: number, dirs: number, dl: number): number;
  // 【追加 0.10731】一太郎の文書 1 枚の読みの段取り (jtd/read.rs。1 枚ごとに起こした部品で begin → embed・press → figs → end の順に呼ぶ)
  jtd_read_begin(cfg: number, cl: number, data: number, dl: number): number;
  jtd_read_embed(n: number, data: number, len: number): number;
  jtd_read_press(n: number, data: number, len: number): number;
  jtd_read_figs(nums: number, nl: number, data: number, dl: number, lim: number): number;
  jtd_read_end(): number;
  jtd_read_drawn(n: number, was: number): void;   // 【追加 0.12002】埋め込み n を花子の元データから描けた (jtd/read.rs)
  jtd_link_match(info: number, il: number, frame: number, fl: number, maxFrames: number, nums: number, nl: number): number;   // 【追加 0.10731】画像・図と本文の目印 (Jtd.linkAnchors)
  // 【追加 0.9381】MPEG のプログラムストリーム・MPEG-TS の分け方、AC-3・ADTS の区切り、DVD の LPCM (demux.rs)
  ps_parse(data: number, len: number, ts: number, last: number, state: number): number;
  audio_frames(data: number, len: number, kind: number): number;
  lpcm_f32(data: number, len: number, bits: number, channels: number): void;
  // 【追加 0.9966】AVI の idx1 の起点・前の 2 つの音・MP4 の箱 (avi.rs)
  avi_idx1_first(data: number, len: number): number;
  avi_idx1_rel(data: number, len: number, n: number, rel: number, relLen: number, moviPos: number, count: number, max: number): number;
  pcm_downmix(data: number, len: number, ch: number): void;
  mp4_box(data: number, len: number, p: number, fsize: number): number;
  mp4_stsd(data: number, len: number): number;
  dwf_image(kind: number, cols: number, rows: number, map: number, mapLen: number, data: number, len: number, limit: number): number;   // 【追加 0.9967】
  // 【追加 0.9968】JPEG XL・JPEG XR の先頭の欄と JPEG XR の画素 (jxl_jxr.rs)
  jxl_size(data: number, len: number): number;
  jxl_boxes(state: number, data: number, len: number, fsize: number): number;
  jxr_head(data: number, len: number): number;
  jxr_cs_size(data: number, len: number): number;
  jxr_rgba(data: number, len: number, info: number): number;
  // 【追加 0.9969】MIME (mime.rs)。mime_parse は OUT_F64・OUT_TEXT・RESULT、mime_str は op ごとに OUT_TEXT か RESULT
  mime_parse(data: number, len: number): number;
  msg_to_eml(p: number, n: number): number;   // 【追加 0.12101】Outlook の .msg を .eml に (msg.rs。0 = できた: takeResult、1 = 複合文書として読めない、2 = メールの入れ物が無い (ほかの複合文書))
  mime_str(op: number, data: number, len: number, s: number, sn: number, a: number, b: number, c: number): number;
  // 【追加 0.9970】音声の情報 (audio_tags.rs)。audio_feed で読んだ切れ端を積み、audio_run が 0 読めた・1 次を読む・2 分からない
  audio_feed(data: number, len: number): void;
  audio_reset(): void;
  audio_run(size: number, name: number, nameLen: number): number;
  wav_codec_name(tag: number): number;
  mpa_header(data: number, len: number, from: number): number;
  // 【追加 0.9971】文字コードの見分け (text_encoding.rs)。text_enc_detect は 0 答え・1 次に置く所 (OUT_F64)。text_enc_op は小さな確かめ
  text_enc_detect(p: number, n: number, off: number, total: number, sniff: number, step: number): number;
  text_enc_op(op: number, p: number, n: number): number;
  text_enc_names(mode: number, data: number, n: number, meta: number, count: number): number;
  csv_parse(p: number, n: number, skipBom: number, delim: number, maxCells: number, info: number): number;   // 【追加 0.9973】CSV・TSV (csv.rs)。OUT_I32 = 欄ごとの位置と見分け、OUT_F64 = 行の数・cut・unclosed・列の幅・行ごとの欄の数
  svg_looks(p: number, n: number): number;   // 【追加 0.9974】SVG の文書らしいか (svgz.rs。先頭 64 KB)
  svg_skim(p: number, n: number, utf16: number, min: number): number;   // 【追加 0.9974】下見の文字の空にする値 (OUT_I32 = [頭, 終わり, data:,])
  // 【追加 0.9381】AVI の見出しとチャンクの位置の並び (avi.rs)
  avi_hdrl(data: number, len: number): number;
  avi_idx1(data: number, len: number, n: number, base: number, count: number, max: number): number;
  avi_movi(data: number, len: number, winStart: number, eof: number, stack: number, nstack: number, n: number, count: number, max: number): number;
  // 【追加 0.9381】【変更 0.9752】CD・DVD・BD のイメージの目次 (disc.rs。呼ぶ所は src/common/archive/disc-image.ts。0.9381 の iso_records・rr_area・udf_* は中に入れた)
  disc_open(size: number, chunk: number, keep: number, limit: number, dirMax: number, suspMax: number): void;
  disc_step(): number;
  disc_feed(data: number, len: number): void;
  disc_feed_fail(id: number): void;
  disc_items(): void;
  disc_is_head(data: number, len: number): number;
  // 【追加 0.9401】ZIP の Deflate の展開 (【変更 0.9951】inflate.rs、zlib-rs)。0 = できた、1 = 壊れている、2 = limit に届いた (先頭の limit バイト)
  zip_inflate(data: number, len: number, hint: number, limit: number): number;
  // 【追加 0.9411】写真地図の重ねの GeoTIFF の座標のタグから幅・高さと位置・座標系 (切れ端を渡し、足りなければ位置と長さが返る)・ワールドファイル (geo/photo.rs)
  geo_tiff_read(data: number, len: number, size: number): number;
  geo_world_file(data: number, len: number): number;
  // 【追加 0.9411】平面直角座標と緯度経度の変換 (plane.rs。2 つ目の値は plane_out1)
  plane_to_ll(zone: number, x: number, y: number): number;
  plane_from_ll(zone: number, lat: number, lon: number): number;
  plane_out1(): number;
  plane_origin(zone: number, i: number): number;
  plane_zone_of_epsg(e: number): number;   // 【追加 0.9721】zoneOfEpsg (合わなければ NaN、旧日本測地系なら plane_out1 が 1)
  // 【追加 0.9421】DGN V7・V8 の読み取り (dgn.rs)。手順の並びは f64_ptr・f64_len、文字のバイト列は result_ptr・result_len
  dgn7_read(data: number, len: number): number;
  dgn8_read(data: number, len: number, params: number, nParams: number): number;
  // 【追加 0.9441】IFC (STEP の文字) の流し読みと引数の読み (rust/kernels/src/mesh/ifc/scan.rs。formats/ifc/ifc-read の IfcBytesScanner・parseIfcArgs が呼ぶ)
  ifc_begin(bom: number, typeLimit: number): void;
  ifc_buf(len: number): number;
  ifc_feed(len: number): void;
  ifc_finish(): void;
  ifc_full(): void;
  ifc_total(): number;
  ifc_counts(): number;
  ifc_counts_ptr(): number;
  ifc_out_ptr(): number;
  ifc_out_len(): number;
  ifc_keep_ptr(): number;
  ifc_keep_len(): number;
  ifc_keep2_ptr(): number;
  ifc_keep2_len(): number;
  ifc_tape_ptr(): number;   // 【追加 0.9441】関係の行の引数を読んだもの
  ifc_tape_len(): number;
  ifc_free(): void;
  ifc_args_buf(len: number): number;   // JS の文字 1 つ (UTF-8) の引数を読む (parseIfcArgs)
  ifc_args(len: number): void;
  // 【追加 0.9451】DWF の W2D の読み取り (w2d.rs)。w2d_begin で読む用意をし、w2d_step で区切りごとに f64 の置き場 (記録の並び) と
  //   result (文字の UTF-16 と画像のバイト) を返す (0 = 続く、1 = 終わり)。w2d_end で放す
  w2d_begin(data: number, len: number, colors: number, colorsLen: number, zdict: number, zdictLen: number, lz: number, lzLen: number, limit: number, nest: number, depth: number): void;
  w2d_step(max: number): number;
  w2d_end(): void;
  // 【追加 0.9461】PDF の簡易な確かめの文字探し (pdf_facts.rs。formats/pdf/pdf-facts-scan)
  pdf_facts(data: number, len: number, check: number): number;
  pdf_page_size(data: number, len: number): number;   // 【追加 0.9462】1 ページ目の大きさ
  // 【追加 0.9471】写真の Exif の読み (exif.rs。呼ぶ所は wasm/exif-wasm.ts)
  exif_read(data: number, len: number, kind: number): number;
  exif_finish(data: number, len: number): number;
  exif_raw(data: number, len: number): number;
  exif_date(data: number, len: number): number;
  exif_orient(data: number, len: number): number;
  // 【追加 0.9701】グリッドデータ (grid.rs。formats/geo/grid-read・grid-view): 値の読み・X Y Z の行・段彩・3D の網
  grid_z_new(n: number): number;
  grid_z_ptr(): number;
  grid_z_len(): number;
  grid_z_free(): void;
  grid_in(len: number): number;
  grid_out(i: number): number;
  grid_stats(): void;
  grid_parse(len: number, kind: number, boms: number, maxCells: number): number;   // 【追加 0.9702】
  grid_utf8(len: number): number;
  grid_str_ptr(i: number): number;
  grid_str_len(i: number): number;
  grid_head_val(i: number): number;
  grid_label_ptr(i: number): number;
  grid_label_len(i: number): number;
  grid_label_count(i: number): number;
  grid_xyz_begin(limit: number): void;
  grid_xyz_feed(len: number, skipBom: number): void;
  grid_xyz_scan(last: number): void;
  grid_xyz_idcol(): number;
  grid_xyz_sniff(len: number, mode: number): number;
  grid_xyz_count(i: number): number;
  grid_xyz_steps(swap: number): void;
  grid_xyz_fill(nx: number, ny: number, swap: number, sxlo: number, sxd: number, syhi: number, syd: number): number;
  grid_shade(z: number, nx: number, ny: number, lo: number, hi: number, shade: number, contour: number, s: number, mx: number, my: number): number;
  grid_mesh(z: number, nx: number, ny: number, s: number, mx: number, my: number, zb: number): number;
  grid_mesh_pos(): number;
  grid_mesh_idx(): number;
  grid_mesh_free(): void;
  grid_ramp(t: number): void;
  // 【追加 0.9741】DM の読み (dm.rs)・SIMA の読み (sima.rs)
  dm_read(data: number, len: number, mode: number, limit: number): number;
  dm_looks(data: number, len: number): number;
  dmi_zone(data: number, len: number): number;
  dm_code_name(code: number): void;
  sima_read(data: number, len: number, mode: number, limit: number): number;
  sima_decode(data: number, len: number): number;
  sima_looks(data: number, len: number): number;
  sima_has_points(data: number, len: number): number;
  // 【追加 0.9751】MPEG の形の見分け (demux.rs。呼ぶ所は src/app/formats/media/mpeg-kind.ts)
  mpeg_video_kind(data: number, len: number): number;
  ts_packet_size(data: number, len: number): number;
  ts_probe(data: number, len: number): number;
  mpeg_ps_start(data: number, len: number, limit: number): number;
  // 【追加 0.9751】AVI の一番上のたどり・Motion JPEG のハフマン表・PCM の音 (avi.rs。呼ぶ所は src/app/formats/media/avi.ts)
  avi_top(data: number, len: number, winStart: number, fileSize: number, headerMax: number, state: number): number;
  mjpeg_huffman(data: number, len: number): number;
  jpeg_std_dht(): void;
  pcm_s16(data: number, len: number, bits: number): number;
  // 【追加 0.9771】EMF・WMF の図を SVG にする (metafile.rs。呼ぶ所は src/common/wasm/metafile-wasm.ts)
  meta_limits(fontHeight: number, polyItems: number, polyPoints: number, drawSide: number, imagePixels: number, emfWrap: number, wmfWrap: number, dibBytes: number, wmfExtent: number, wmfRecords: number, svgParts: number, emfRecordsJtd: number, playRecords: number, playParts: number, playPixels: number, playBytes: number): void;
  meta_emf(data: number, len: number, start: number, length: number, maxRecords: number, more: number): number;
  meta_wmf(data: number, len: number): number;
  meta_wants(kind: number, head: number, headLen: number, total: number): number;
  meta_press(data: number, len: number): number;
  wmfc_split(data: number, len: number): number;
  // 【追加 0.12401】単体の EMF・WMF・EMF+ のファイルを SVG にする (metafile_play.rs。呼ぶ所は src/common/wasm/metafile-wasm.ts)
  meta_play(data: number, len: number, maxRecords: number, maxParts: number, maxPixels: number, maxBytes: number): number;
  // 【追加 0.9781】点群の読み取りの芯 (points/thin.rs): 間引き・決まった長さの記録・PCD の LZF。点群を 1 つ読むごとに openKernels した部品で
  pts_new(cap: number, alloc: number, withCol: number, withInten: number, withCls: number): void;
  pts_add(p: number, count: number): void;
  pts_records(data: number, len: number, desc: number): number;
  pts_state(i: number): number;
  pts_set_range(a0: number, a1: number, a2: number, b0: number, b1: number, b2: number): void;
  pts_finish(): number;
  pts_ptr(kind: number): number;
  pts_lzf(src: number, len: number, outLen: number): number;
  // 【追加 0.9791】3D メッシュの組み立て (mesh/build.rs): addMesh の本体・finish の倍率と範囲・目立つ辺・2 進の STL。GeomBuilder ごとに openKernels した部品で
  mesh_add(pos: number, posTy: number, posLen: number, nrm: number, nrmLen: number, idx: number, idxTy: number, idxLen: number, uv: number, uvLen: number, wantUv: number, mat: number, base: number, box: number): number;
  mesh_skipped(): number;
  mesh_out_ptr(kind: number): number;
  mesh_out_len(kind: number): number;
  mesh_free(): void;
  mesh_scale_box(pos: number, n: number, s: number, box: number): void;
  mesh_stl(data: number, n: number): number;
  mesh_edges(pos: number, npos: number, idx: number, nidx: number, cosLim: number): number;
  mesh_hypot(x: number, y: number, z: number): number;   // 試験用 (Math.hypot と比べる)
  // 【追加 0.9801】Wavefront OBJ の読みの芯 (obj.rs)。OBJ を 1 つ読むごとに openKernels した部品で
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
  // 【追加 0.9801】PLY の面の読みの芯 (ply.rs)。PLY を 1 つ読むごとに openKernels した部品で
  ply_read(data: number, len: number, ascii: number, little: number, bodyAt: number, desc: number, nel: number): number;
  ply_state(k: number): number;
  ply_group_col(g: number, k: number): number;
  ply_group_ptr(g: number): number;
  ply_group_len(g: number): number;
  ply_free(): void;
  // 【追加 0.11081】3D Gaussian Splatting の読みと並べ替え (gs/read.rs)
  gs_head(data: number, len: number): number;
  gs_sog_begin(count: number, mm: number): void;   // 【追加 0.11082】SOG (gs/sog.rs)
  gs_sog_codebook(kind: number, data: number, n: number): number;
  gs_sog_image(kind: number, data: number, len: number): number;
  gs_sog_build(max: number): number;
  gs_sog_version(v: number): number;   // 【追加 0.11302】SOG version 1〜3
  gs_sog_v1(p: number): void;   // 【追加 0.11303】version 1 の mins・maxs 16 個
  gs_sog_sh_begin(bands: number, count: number, cb: number, n: number): number;
  gs_sog_sh_image(kind: number, data: number, len: number): number;
  gs_ksplat_build(data: number, len: number, max: number): number;
  gs_glb_build(bin: number, len: number, desc: number, max: number, sdesc: number, sn: number): number;   // 【変更 0.11701】高次の SH の表と個数 (0 = 無し) を足した
  gs_spz_build(data: number, len: number, max: number): number;
  gs_set_chunks(data: number, len: number): number;
  gs_head_splat(len: number): number;
  gs_begin(total: number, max: number): number;
  gs_chunk(data: number, len: number, first: number): number;
  gs_ptr(): number;
  gs_count(): number;
  gs_free(): void;
  gs_bounds(): void;
  gs_sort(dx: number, dy: number, dz: number): number;
  gs_idx_ptr(): number;
  gs_project(view: number, fx: number, fy: number, vw: number, vh: number, near: number, every: number, max: number): number;
  gs_proj_ptr(): number;
  gs_sh_degree(): number;   // 【追加 0.11206】球面調和関数の高次の次数 (0 = 無し)
  gs_colors(ex: number, ey: number, ez: number): number;
  gs_cols_ptr(): number;
  gs_sh_ptr(): number;   // 【追加 0.12021】量子化した高次の係数の並び (GPU で色を作る)
  gs_sh_pending(data: number, len: number): void;   // 【追加 0.11301】圧縮 PLY の sh の塊
  gs_lod_tree(boxes: number, refs: number, nodes: number, levels: number, files: number): void;   // 段階つき SOG を見ている所に合わせる (points/gs/lod.rs)
  gs_lod_put(id: number, out: number, n: number, sh: number, kk: number): void;
  gs_lod_pick(ex: number, ey: number, ez: number, budget: number): number;
  gs_lod_need_ptr(): number;
  gs_lod_pick_ptr(): number;
  gs_lod_compose(): number;
  gs_lod_drop(id: number): void;
  gs_lod_free(): void;
  gs_transform(m: number): void;   // 全ガウスを行列 (12 個の f32) で動かす
  gs_lcc_build(data: number, len: number, stride: number, sh: number, shLen: number, shStride: number, n: number, range: number, first: number, step: number): number;   // LCC の記録から
  gs_sort_eye(x: number, y: number, z: number): number;   // 目から遠い順に並べる
  gs_antialiased(): number;   // にじみ止めを掛けて学習したものか
  gs_linear_colors(): void;   // 線形の色を sRGB に直す
  gs_accum_begin(): void;   // 【追加 0.11381】LOD の SOG の組を 1 つにつなぐ入れ物
  gs_accum_push(): number;
  gs_accum_end(): number;
  gs_extent(): void;   // 【追加 0.11207】軸ごとの分位 (OUT_F64 に 303 個)
  gs_crop(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, minOp: number): number;
  // 【追加 0.9801】3DS の物ごとの法線と三角形 (tds.rs)
  tds_obj(v: number, nv: number, f: number, nf: number, sg: number): void;
  tds_emit(list: number, n: number, want: number, tex: number, ntex: number, x0: number, x1: number, x2: number, x3: number): void;
  tds_ptr(k: number): number;
  tds_len(k: number): number;
  tds_skipped(): number;
  tds_free(): void;
  // 【追加 0.9801】FBX の形の多角形 (fbx.rs)
  fbx_geom(v: number, nv: number, pvi: number, npvi: number, n: number, nn: number, ni: number, nni: number, nMap: number,
    uv: number, nuv: number, ui: number, nui: number, uMap: number, mi: number, nmi: number, has: number): void;
  fbx_state(k: number): number;
  fbx_acc_mi(g: number): number;
  fbx_acc_ptr(g: number, kind: number): number;
  fbx_acc_len(g: number, kind: number): number;
  fbx_free(): void;
  // 【追加 0.9801】glTF の数の芯 (gltf.rs)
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
  // 【追加 0.10981】glTF の JSON・入れ物・材質・節の木 (gltf_read.rs)
  gltf_sniff(p: number, n: number, total: number): number;
  gltf_ext(np: number, nn: number, p: number, n: number): void;
  gltf_open(p: number, n: number): number;
  gltf_mats(meshoptOk: number): number;
  gltf_draco_next(): number;
  gltf_draco_ptr(): number;
  gltf_draco_len(): number;
  gltf_draco_attr(j: number, p: number, n: number, comps: number, norm: number): void;
  gltf_draco_idx(p: number, n: number): void;
  gltf_draco_end(): number;
  gltf_draco_fail(): void;
  gltf_ops(): void;
  gltf_walk(): number;
  gltf_end(): number;
  gltf_close(): void;
  /* 【追加 0.10982】材質のファイル (.mtl) の読み (文字は UTF-16、takeResult = JSON {m, t}) */
  obj_mtl_read(text: number, len: number): void;
  /* 【追加 0.10982】TGA の見出しの画素数 */
  tga_pixels(p: number, n: number): number;
  /* 【追加 0.10982】TGA を RGBA に (takeResult)。返り値は 幅 << 16 | 高さ、読めなければ 0 */
  tga_decode(p: number, n: number, limit: number): number;
  /* 【追加 0.10983】STEP・メッシュの頂点の束 (step_geom.rs): 始め (束の頂点の上限・三角形の上限) */
  step_geom_begin(limV: number, limT: number): void;
  /* 【追加 0.10983】部品 1 つ (長さが負なら無い。kinds は並びの種類 2 ビットずつ、faces は面ごとに 8 つ、col は 4 つ)。2 = 三角形の上限 */
  step_geom_mesh(ord: number, pos: number, nPos: number, nor: number, nNor: number, uv: number, nUv: number, ix: number, nIx: number, kinds: number, faces: number, nFaces: number, col: number): number;
  /* 【追加 0.10983】終わり (takeF64 = 部品と束の並び。束の中身は step_geom_free まで部品の中) */
  step_geom_end(): void;
  step_geom_free(): void;
  /* 【追加 0.10984】3D メッシュの入れ物 1 つ (位置・法線・uv は Float32Array、番号は Uint32Array、col は [長さ, r, g, b]、ranges は [要素の id, 始まり, 数]…) */
  step_geom_bucket(pos: number, nPos: number, nor: number, nNor: number, uv: number, nUv: number, idx: number, nIdx: number, col: number, texNum: number, tex: number, ranges: number, nRanges: number): void;
  /* 【追加 0.10984】要素の id の並びで部品を作る (step_geom_els_out で takeF64 = [部品の数, 打ち切りの残り, 要素の番号…]) */
  step_geom_els(ids: number, n: number): void;
  step_geom_els_out(): void;
  /* 【追加 0.10985】Visio (.vsd) の VisioDocument を読む (lims は 7 つの f64 の位置。takeResult = JSON)。vsd_doc_bytes で貼った画像のバイト (takeResult) */
  vsd_doc(p: number, n: number, lims: number): void;
  vsd_doc_bytes(): void;
  /* 【追加 0.10986】Visio (.vsdx) の XML の部品 1 つを読む (t は elTree の字の UTF-16、n は字数。kind 0 文書・1 マスターの一覧・2 図形・3 ページの一覧)。takeResult = JSON。vsdx_bytes で base64 の画像のバイト */
  vsdx_part(t: number, n: number, kind: number, count: number, limit: number): void;
  vsdx_bytes(): void;
  /* 【追加 0.10988】Visio のページを描く物に (nd・ns は model.ts の packDoc の数の並びと文字の数。page はページの番号、max は物の上限)。takeF64 = [幅, 高さ, 打ち切り, 物の数, 物…]、takeResult = 文字 (UTF-16LE) */
  vsd_layout(nd: number, nn: number, s: number, ns: number, page: number, max: number): void;
  /* 【追加 0.10989】DWF の XML (t は UTF-16、n は字数。mode 0 manifest・1 シートの説明・2 .fdseq・3 .fdoc)。takeResult = JSON */
  dwf_xml(t: number, n: number, mode: number): void;
  /* 【追加 0.10989】DWFx の 1 ページ (XPS の FixedPage) を描く手順に (refFigs はこれまでの参照の形の数、cap はその上限)。takeF64 = 手順、takeResult = 文字 (UTF-16LE) */
  dwfx_page(t: number, n: number, refFigs: number, cap: number): void;
  /* 【追加 0.10990】地図の座標系の名前 (t は UTF-16、n は字数) の見分け。takeF64 = [平面直角か, 系 (無ければ NaN), 旧日本測地系か, 知っている経緯度か] */
  geo_srs_kind(t: number, n: number): void;
  /* 【追加 0.10990】KML の LatLonBox の 4 隅。takeF64 = [経度, 緯度] × 4 (左下・右下・右上・左上) */
  geo_overlay_corners(n: number, s: number, e: number, w: number, rot: number): void;
  /* 【追加 0.10990】KML・GML・TopoJSON (t は UTF-16、n は字数) を GeoJSON の形に。takeResult = JSON (Conv か {err})、takeF64 = [座標に NaN があるか] */
  geo_kml(t: number, n: number): void;
  geo_gml(t: number, n: number, zone: number, swap: number): void;
  geo_topo(t: number, n: number): void;
  /* 【追加 0.10991】Jw_cad の 2.5D の立体の線 (ents は図形 13 個ずつ、labs は文字 4 個ずつ、t は文字の中身 (UTF-16)、scales はレイヤの縮尺)。takeF64 = 結果の並び (jww/solid25d.rs) */
  jww_25d(ents: number, ne: number, labs: number, nl: number, t: number, nt: number, scales: number, nlay: number, unitMm: number, maxMm: number): void;
  /* 【追加 0.10991】2.5D の文字 1 つの値。takeF64 = [a, b] (mm) か空 */
  jww_25d_values(t: number, n: number, unitMm: number, maxMm: number): void;
  /* 【追加 0.10992】電子小黒板の記入内容 (mode 0 JPEG の頭・1 区画の並び [マーカー, 長さ (4 バイト LE), 中身]…)。takeResult = Board の JSON (terms は組の並び) か null */
  chalk_board(p: number, n: number, mode: number): void;
  /* 【追加 0.10992】写真の XMP (t は UTF-16) から黒板の項目。takeResult = Board の JSON か null */
  chalk_xmp(t: number, n: number): void;
  /* 【追加 0.10992】蔵衛門の独自の記録 (t は UTF-16) の欄。takeResult = [[名前, 値]…] か null */
  chalk_vendor(t: number, n: number): void;
  /* 【追加 0.10993】OpenDocument の META-INF/manifest.xml (t は UTF-16) の暗号の記録。takeResult = JSON ({err:1}・null・{entries, whole}) */
  odf_manifest(t: number, n: number): void;
  /* 【追加 0.10993】manifest から encryption-data を外す。takeResult = UTF-16LE の文字 */
  odf_manifest_strip(t: number, n: number): void;
  /* 【追加 0.10994】ファイルの属性の欄の頭の読み (kind 0 DXF・1 DWG・2 DWF・3 DynaCAD・4 DGN・5 SXF の HEADER・6 Jw_cad・7 PDF・8 画素の大きさ (mode 0 PNG・1 GIF・2 BMP・3 JPEG))。takeResult = JSON */
  file_head(kind: number, p: number, n: number, mode: number): void;
  gltf_arr_ptr(id: number): number;
  gltf_arr_len(id: number): number;
  gltf_arr_kind(id: number): number;
  // 【追加 0.10812】3D の形の断面と光線 (mesh/cut.rs)。結果は mesh_cut_ptr・mesh_cut_len (0 線・1 ふた・2 ふたの色) と mesh_cut_stat
  mesh_cut_ptr(k: number): number;
  mesh_cut_len(k: number): number;
  mesh_cut_stat(k: number): number;
  mesh_cut_free(): void;
  mesh_cut_reset(): void;
  mesh_cut_tris(): number;
  mesh_cut_add(data: number, nv: number, idx: number, ni: number): number;
  mesh_cut_section(planes: number, nPlanes: number, flags: number, nFlags: number, caps: number): number;
  mesh_cut_ray(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, planes: number, nPlanes: number, flags: number, nFlags: number): number;
  /* 【追加 0.10813】物の縁の線 (折れ目・開いた縁)。渡した束だけを見て線分を mesh_cut_ptr(0) に置き、本数を返す */
  mesh_cut_edges(data: number, nv: number, idx: number, ni: number, cosMax: number): number;
  // 【追加 0.9811】点群の画面の操作 (points/view.rs)。結果は pts_view_ptr・pts_view_len (0 U8・1〜3 F32・4 U32) と pts_view_stat
  pts_view_ptr(k: number): number;
  pts_view_len(k: number): number;
  pts_view_stat(k: number): number;
  pts_view_free(): void;
  heap_reserve(n: number): void;
  pts_view_shown(n: number, pos: number, keep: number, cls: number, hid: number, any: number, c0: number, byRange: number, lo: number, hi: number, height: number, oz: number, inten: number): number;
  pts_view_count(n: number, keep: number, mask: number): number;
  pts_view_band(n: number, pos: number, a0: number, a1: number, b0: number, b1: number, width: number, mask: number): number;
  pts_view_band_csv(nb: number, t: number, z: number, off: number, idx: number, np: number, pos: number, o0: number, o1: number, o2: number): number;
  pts_view_grid(n: number, pos: number, o0: number, o1: number, o2: number, swap: number, cell: number, stat: number, mask: number, maxCells: number): number;
  pts_view_asc(z: number, nx: number, ny: number, cell: number, c: number, f: number): number;
  pts_view_crop(n: number, pos: number, vp: number, swap: number, w: number, h: number, poly: number, npoly: number, keep: number, want: number): number;
  pts_view_inside(x: number, y: number, poly: number, npoly: number): number;
  pts_view_pick(n: number, pos: number, ca: number, cl0: number, cl1: number, mask: number, swap: number, vp: number, w: number, h: number, px: number, py: number, r2: number, h2: number): number;
  pts_view_las(n: number, pos: number, o0: number, o1: number, o2: number, col: number, inten: number, cls: number, mask: number, epsg: number, doy: number, year: number): number;
  pts_view_csv(n: number, pos: number, o0: number, o1: number, o2: number, inten: number, cls: number, col: number, diff: number, mask: number, from: number, maxRows: number): number;
  js_num_text(x: number, k: number): number;   // 試験用 (String(x)・x.toFixed(3) と比べる)
  // 【追加 0.9821】Office の暗号 (office_crypt.rs)
  md5_digest(p: number, n: number): void;
  sha1_digest(p: number, n: number): void;
  rc4_apply(key: number, klen: number, data: number, len: number, drop: number): void;
  office_rc4(data: number, len: number, mark: number, skip: number, block: number, mode: number, base: number, baseLen: number, keyBits: number): void;
  xls_xor(wb: number, mark: number, out: number, len: number, xor: number): void;
  blowfish_cfb(key: number, klen: number, iv: number, data: number, len: number, decrypt: number): void;
  // 【追加 0.9822】Excel 97-2003 のシート 1 枚のセルの値 (excel/cells.rs)。結果は f64 の置き場に 5 つずつ (種類・行・列・書式・値)。戻り値は f64 の数
  xls_sheet(data: number, len: number, start: number, b5: number): number;   // 【変更 0.9833】b5: BIFF5 (文字はコードページのバイト)
  // 【追加 0.9823】Visio (.vsd) (visio/chunks.rs)。vsd_inflate は結果を RESULT に置き 1 = 上限を超えた。vsd_chunks は f64 の置き場に 7 つずつ
  vsd_inflate(data: number, len: number, limit: number): number;
  vsd_chunks(data: number, len: number, version: number, maxChunks: number): number;
  // 【追加 0.9824】Access のデータベース (mdb.rs)。部品はデータベースごとに openKernels で起こす
  mdb_open(data: number, len: number): number;
  mdb_table(first: number): number;
  mdb_columns(first: number): number;
  mdb_created(): number;
  mdb_rows(first: number, want: number, nw: number, limit: number): number;
  mdb_strs_ptr(): number;
  mdb_strs_len(): number;
  /* 【追加 0.9825】MS Project の計画 (rust/kernels/src/office/mpp.rs) */
  mpp_read(ptr: number, len: number, ver: number): number;
  /* 【追加 0.9827】Excel 97-2003・5.0/95 のブックの全体部 (rust/kernels/src/office/excel/book.rs) */
  xls_book(ptr: number, len: number, b5: number): number;
  /* 【追加 0.9826】Word の本文の並びと書式の表 (rust/kernels/src/office/word/text.rs) */
  doc_layout(wd: number, wdLen: number, tbl: number, tblLen: number, mode: number, clxFc: number, clxLcb: number, fcMin: number, fcMac: number, chpFc: number, chpLcb: number, papFc: number, papLcb: number): number;
  /* 【追加 0.9828】Word の書式の指定の並び (ファイルの base からを写したもの) を指図 (種類, a, b, c) の並びにして OUT_F64 へ ([数, 指図…])。rust/kernels/src/doc_sprm.rs */
  doc_sprm_ops(ptr: number, len: number, mode: number, base: number): number;
  /* 【追加 0.9829】Word の表の行の書式 (rust/kernels/src/office/word/sprm.rs の doc_tap)。prm は f64 の並び */
  doc_tap(prm: number, nPrm: number, data: number, len: number): number;
  /* 【追加 0.9830】Word 6.0 / 95 の書体の表 (rust/kernels/src/office/word/tables.rs) */
  doc_ffn6(ptr: number, len: number, fc: number, lcb: number): number;
  /* 【追加 0.9830】Word の書体・スタイル・箇条書きの表 (rust/kernels/src/office/word/tables.rs) */
  doc_tables(ptr: number, len: number, mode: number, ffFc: number, ffLcb: number, stFc: number, stLcb: number, plFc: number, plLcb: number, pfFc: number, pfLcb: number): number;
  /* 【追加 0.9832】Word の文字位置の表 (セクション・脚注・ヘッダー・コメント。rust/kernels/src/office/word/tables.rs) */
  doc_plcs(ptr: number, len: number, w6: number, prm: number, nPrm: number): number;
  /* 【追加 0.9834】Word の図 (rust/kernels/src/office/word/art.rs)。doc_pics = 本文の図 (PICF、図ごとの切れ端を続けて置き spans に (始め, 長さ))、doc_art_blip = 浮動する図の BLIP、doc_shapes = 浮動する図形、dib_to_bmp = DIB に BMP の頭 */
  doc_pics(ptr: number, len: number, spans: number, n: number, word6: number, cap: number): number;
  doc_pic_fx(ptr: number, len: number, spans: number, n: number): number;   // 【追加 0.13011】図の切り取り・明るさなど (図ごとに 8 つ)
  doc_art_blip(ptr: number, len: number, cap: number): number;
  doc_shapes(tbl: number, tblLen: number, wdLen: number, spaFc: number, spaLcb: number, dggFc: number, dggLcb: number): number;
  dib_to_bmp(ptr: number, len: number): number;
  /* 【追加 0.9835】Word の段落・文字の書式を当てる (rust/kernels/src/office/word/fmt.rs)。doc_fmt_init で文書の表を置き、doc_paras で段落 (始め, 終わり) n 個 */
  doc_fmt_init(prm: number, nPrm: number): number;
  doc_paras(wd: number, wdLen: number, tbl: number, tblLen: number, ranges: number, n: number, lvls: number): number;
  /* 【追加 0.9835】Word のセクションの書式 (rust/kernels/src/office/word/fmt.rs) */
  doc_sects(wd: number, wdLen: number, prm: number, nPrm: number): number;
  doc_field(ptr: number, len: number): number;   // 【追加 0.9837】
  rtf_read(ptr: number, len: number): number;   // 【追加 0.9838】
  xmlss_read(ptr: number, len: number, lim: number): number;   // 【追加 0.9839】
  wordml_parts(ptr: number, len: number): number;   // 【追加 0.9840】
  ods_read(cp: number, cn: number, sp: number, sn: number, gp: number, gn: number, mp: number, mn: number, flat: number, lim: number): number;   // 【追加 0.9911】
  odf_numfmt_fixes(sp: number, sn: number, hp: number, hn: number, all: number): number;   // 【追加 0.9911】
  /* 【追加 0.9912】OpenDocument の文書 (rust/kernels/src/office/odf/odt.rs)。結果は JSON */
  odt_read(cp: number, cn: number, sp: number, sn: number, mp: number, mn: number, flat: number, lim: number): number;
  odp_read(cp: number, cn: number, sp: number, sn: number, mp: number, mn: number, flat: number, lim: number): number;   // 【追加 0.9913】
  odf_numfmt_fixes(sp: number, sn: number, hp: number, hn: number, all: number): number;   // 【追加 0.9911】
  /* 【追加 0.9914】Office Open XML の部品の関係・テーマ (rust/kernels/src/office/ooxml/package.rs)、Excel ブックの全体 (xlsx.rs)。結果は JSON */
  ooxml_rels(tp: number, tn: number, pp: number, pn: number): number;
  ooxml_theme(tp: number, tn: number, has: number): number;
  xlsx_sheet(tp: number, tn: number, big: number, rp: number, rn: number, hasRels: number, pp: number, pn: number, cp: number, cn: number, lim: number): number;   // 【追加 0.9915】
  xlsx_sheet8(tp: number, tn: number, big: number, rp: number, rn: number, hasRels: number, pp: number, pn: number, cp: number, cn: number, lim: number): number;   // 【追加 0.12244】シートを UTF-8 のバイトで渡す
  xlsx_cf(tp: number, tn: number, yp: number, yn: number, cp: number, cn: number): number;   // 【追加 0.14011】条件付き書式
  xlsx_book(wp: number, wn: number, rp: number, rn: number, pp: number, pn: number, tp: number, tn: number, sp: number, sn: number, yp: number, yn: number, has: number): number;
  /* 【追加 0.9931】YAML の読み (yaml.rs、saphyr-parser)。手順の並びは f64_ptr・f64_len、字は text_ptr・text_len。読めなければ 1 (知らせは字、行・桁は f64) */
  yaml_read(ptr: number, len: number): number;
  // 【追加 0.9961】DWG・DXF の埋め込み縮小画像 (common/thumb.rs。呼ぶ所は common/thumb.ts)
  cad_dwg_addr(data: number, len: number): number;
  cad_dwg_pick(data: number, len: number, fileSize: number): number;
  cad_png_ok(data: number, len: number): number;
  cad_dxf_tail(data: number, len: number, binary: number): number;
  cad_dib(data: number, len: number): number;
  cad_for_list(data: number, n: number): number;
  // 【追加 0.9962】ZIP 書庫の目次 (zip_toc.rs。呼ぶ所は archive/zip.ts)。目次は f64 の置き場
  zip_list(data: number, len: number, max: number): number;
  zip_tail(data: number, len: number, tailStart: number, size: number): number;
  zip_z64(data: number, len: number): number;
  zip_cd_ok(cdOff: number, cdSize: number, size: number, max: number): number;
  zip_central(data: number, len: number, cdOff: number, count: number, max: number): number;
  zip_salvage(data: number, len: number, withPartial: number, max: number): number;
  // 【追加 0.9963】LZH・tar・gz の目次 (archive/toc.rs。呼ぶ所は archive/archive.ts)
  lzh_find(data: number, len: number): number;
  lzh_head(data: number, len: number, p: number, l3: number): number;
  lzh_list(data: number, len: number, max: number, l3: number): number;
  tar_head(data: number, len: number, p: number, total: number): number;
  tar_pax(data: number, len: number): number;
  gz_name(data: number, len: number): number;
  gz_members(data: number, len: number, limit: number): number;
  // 【追加 0.9964】TIFF を PDF に包む所と RGBA を BMP にする所 (tiff_pdf.rs。呼ぶ所は tiff/tiff-pdf.ts・tiff/bmp.ts)
  tiff_pdf(file: number, len: number, desc: number, n: number): number;
  tiff_pdf_icc(file: number, len: number, desc: number, n: number): number;
  tiff_pdf_packbits(data: number, len: number): number;
  tiff_pdf_orient(o: number, w: number, h: number): number;
  tiff_bmp_head(w: number, h: number, bits: number): number;
  tiff_bmp_rows(data: number, len: number, w: number, rows: number, bits: number): number;
  dml_chart(tp: number, tn: number, hp: number, hn: number, hasTheme: number, values: number, series: number, points: number): number;   // 【追加 0.9991】
  ooxml_chart_ref(tp: number, tn: number, mode: number): number;   // 【追加 0.9991】
  dml_geom(tp: number, tn: number, w: number, h: number): number;   // 【追加 0.9992】
  dml_geom_names(): number;   // 【追加 0.9992】
  dml_node(tp: number, tn: number, hp: number, hn: number, x: number, y: number, w: number, h: number, flags: number): number;   // 【追加 0.10671】0.10401〜0.10631 の dml_sp・dml_text・dml_blip をまとめた
  xlsx_drawing(tp: number, tn: number): number;   // 【追加 0.10672】Excel のシートの図の部品
  // 【追加 0.10711】ZIP を書く所 (zip_write.rs。呼ぶ所は archive/write.ts)
  zip_heads(names: number, namesLen: number, meta: number, n: number): number;
  // 【追加 0.10712】外接矩形の格子の索引 (box_grid.rs。部品 1 つに 1 つ。呼ぶ所は common/box-grid.ts)
  grid_build(bb: number, n: number, perCell: number, maxSide: number, bigCells: number, mode: number): void;
  grid_query(minX: number, minY: number, maxX: number, maxY: number): number;
  // 【追加 0.10713】納品の比べ合わせの違いの文 (office_diff.rs。呼ぶ所は delivery/office-diff.ts・delivery/diff.ts)
  diff_seq(pool: number, poolLen: number, shape: number, shapeLen: number): void;
  diff_pdf(pool: number, poolLen: number, shape: number, shapeLen: number): void;
  diff_xlsx(pool: number, poolLen: number, shape: number, shapeLen: number): number;
  diff_xml(pool: number, poolLen: number, shape: number, shapeLen: number): void;
  // 【追加 0.10714】図面で測るときの線の形 (common/pick.rs。呼ぶ所は common/pick.ts。pieces_* は PieceGrid の部品で)
  seg_dist(px: number, py: number, ax: number, ay: number, bx: number, by: number): number;
  in_sweep(a: number, a0: number, sw: number, eps: number): number;
  pieces_isect2(a: number, b: number): number;
  pieces_grid(p: number, n: number): void;
  pieces_near(x: number, y: number, r: number, max: number): number;
  pieces_cross(x: number, y: number, r: number, max: number): number;
  pieces_pick(x: number, y: number, r: number): number;
  poly_in(x: number, y: number, p: number, n: number): number;
  poly_measure(p: number, n: number, closed: number): void;
  // 【追加 0.10715】座標系の名前・番号の見分け (cs_name.rs。PlaneCoords.info)
  plane_info(pool: number, lens: number): void;
  // 【追加 0.10716】DWG・DXF の地理的位置 (cs_name.rs。CadGeo の座標系の見分け・GeoRSS・接平面・図面の点 → 緯度経度)
  cad_geo_cs(p: number, n: number): void;
  cad_geo_rss(p: number, n: number): number;
  cad_geo_offset(lat0: number, lon0: number, n: number, e: number): number;
  cad_geo_pt(mode: number, zone: number, r0: number, r1: number, nx: number, ny: number, k: number, dx0: number, dy0: number, x: number, y: number): number;
  cad_geo_out1(): number;
  // 【追加 0.10717】JPEG 2000 (jpx.rs。頭の読み・PDF に包む・RGBA に)
  jpx_parse(p: number, n: number): number;
  jpx_pdf(w: number, h: number, len: number): number;
  jpx_rgba(p: number, n: number, w: number, h: number, comps: number, bits: number, signed: number, enumcs: number): number;
  // 【追加 0.10718】Excel の表示形式 (numfmt.rs)
  numfmt_compile(p: number, n: number): number;
  numfmt_is_date(id: number): number;
  numfmt_num(id: number, v: number, width: number, date1904: number): number;
  numfmt_str(id: number, p: number, n: number): number;
  numfmt_general(v: number, width: number): number;
  numfmt_buf(): number;
  zip_dos(y: number, mo: number, d: number, h: number, mi: number, s: number): number;
  docx_props(tp: number, tn: number): number;   // 【追加 0.10781】部品 1 つの書式の要素をまとめて
  docx_prop(tp: number, tn: number, kind: number): number;   // 【追加 0.10781】Word の書式の要素 (0 段落・1 文字・2 罫線・3 網掛け)
  docx_numfmt(kind: number, n: number, tp: number, tn: number): number;   // 【追加 0.10782】番号の書式・記号の書体の文字
  docx_tbl_conds(p: number, n: number, look: number, rowBand: number, colBand: number, gEnd: number, nRows: number): number;   // 【追加 0.11131】表のセルの条件付き書式の当たり
  omml_math(tp: number, tn: number, para: number, display: number, undInt: number, undNary: number): number;   // 【追加 0.11211】Word の数式を MathML の木に
  odf_chart_read(cp: number, cn: number, sp: number, sn: number): number;   // 【追加 0.11321】OpenDocument のグラフの読み (0 読めた・-2 RangeError)
  odf_math_clean(tp: number, tn: number): number;   // 【追加 0.11212】OpenDocument の数式を許した要素・属性だけの木に
  odf_math_svg(tp: number, tn: number, mode: number, w: number, h: number): number;   // 【追加 0.11213】MathML の木を文字・SVG に
  // 【追加 0.12341】DjVu (djvu.rs)。開いた文書は部品の中に残る。data は部品を使う間そのまま置いておく
  djvu_open(data: number, len: number): number;   // 0 = 開けた (takeF64 = ページごとに [幅, 高さ, dpi, 見出しの位置, 長さ]、文字 = 見出し)・1 = 読めない (takeResult = 理由)・2 = ページが別々のファイル
  djvu_page(page: number, maxSide: number, maxPixels: number): number;   // 0 = 描けた (takeF64 = [幅, 高さ]、takeResult = RGBA)・1 = 理由
  djvu_text(page: number): number;   // 0 = takeResult が文字の層の UTF-8 (無ければ空)・1 = 理由
  docx_defs(sp: number, sn: number, hasS: number, np: number, nn: number, hasN: number): number;   // 【追加 0.10783】スタイルと番号の定義
}

let mod: WebAssembly.Module | null = null;
let inst: KernelsExports | null = null;

/* 【追加 0.1601】組み立て済みの部品 (本体から Worker へ) か wasm のバイト列 (試験) を受け取る。もう持っていれば何もしない */
export function provideKernels(m: WebAssembly.Module | Uint8Array<ArrayBuffer>): void {
  mod ??= m instanceof WebAssembly.Module ? m : new WebAssembly.Module(m);
}
/*
 * 【追加 0.1601】組み立て済みの部品。Worker へ渡すのにも使う。
 * 【変更 0.11391】本体の画面では起動の最初に initKernels が非同期で組み立てる。0.11381 までは HTML の埋め込みから
 *   ここで同期に組み立てていた (new WebAssembly.Module)。Chromium はメインスレッドで 8 MB を超える wasm を同期に組み立てられない
 */
export function kernelsModule(): WebAssembly.Module {
  if (mod) return mod;
  throw new Error('計算の部品 (qd-kernels-pack) がまだ組み立てられていません。');
}
/*
 * 【追加 0.11391】起こしておいた部品の置き場 (本体の画面だけ)。Chromium はメインスレッドで 8 MB を超える wasm の部品を同期に起こせない
 * (new WebAssembly.Instance が RangeError)。計算の部品は速さ優先で組むと 8 MB を超え、呼ぶ所は同期なので、起動の最初に非同期で
 * POOL_SIZE 個を起こしておき、openKernels は置き場から 1 つ渡して、減った分を裏で非同期に起こし足す。置き場の部品は一度も使っていない
 * 起こしたての部品で、同期に起こしたものと同じ。Worker と試験 (Node) は置き場を使わず、今までどおり同期に起こす。
 */
const POOL_SIZE = 16;
const pool: KernelsExports[] = [];
let filling: Promise<void> | null = null;
/* 置き場の様子 (試験・煙試験が見る)。taken = 渡した数、low = 置き場の残りのいちばん少なかった数、dry = 空のときに求められた数 */
const poolStats = { taken: 0, low: POOL_SIZE, dry: 0 };
export function kernelsPoolStats(): { size: number; left: number; taken: number; low: number; dry: number } {   // 部品の置き場の様子 (大きさ・残り・渡した数・最少の残り・空だった回数)
  return { size: POOL_SIZE, left: pool.length, ...poolStats };
}
/* 置き場を POOL_SIZE 個まで非同期に起こし足す (起こしている間に呼ばれたら、その終わりを返す) */
export function fillKernelsPool(): Promise<void> {
  if (!mod) return Promise.reject(new Error('計算の部品 (qd-kernels-pack) がまだ組み立てられていません。'));
  const m = mod;
  filling ??= (async () => {
    try {
      while (pool.length < POOL_SIZE) {
        const { imports, bind } = kernelsImports();
        const k = (await WebAssembly.instantiate(m, imports)).exports as unknown as KernelsExports;
        bind(k);
        pool.push(k);
      }
    } finally { filling = null; }
  })();
  return filling;
}
/*
 * 【追加 0.11391】本体の画面の起動の最初に 1 回だけ待つ (src/entry/kernels-ready.ts)。HTML の埋め込み (id="qd-kernels-pack") を
 * 非同期で組み立て (WebAssembly.compile)、置き場に部品を起こしておく。2 回目からは同じ約束を返す
 */
let ready: Promise<void> | null = null;
export function initKernels(): Promise<void> {   // 部品 (kernels の wasm) を起こす (起こし済みなら同じものを返す)
  ready ??= (async () => {
    if (!mod) {
      const el = typeof document !== 'undefined' ? document.getElementById('qd-kernels-pack') : null;
      if (!el) throw new Error('計算の部品 (qd-kernels-pack) が見つかりません。');
      mod = await WebAssembly.compile(base64ToBytes(el.textContent || ''));   // 【変更 0.1611】空白は base64ToBytes が読み飛ばす
    }
    await fillKernelsPool();
  })();
  return ready;
}
// 【追加 0.9421】DGN の読み取り (dgn.rs) は Math.hypot (2 つと 4 つの引数) と、名前を JS の文字にして番号にする所 (setNameHook) も呼ぶ
let nameHook: ((ptr: number, len: number) => number) | null = null;
/* 【追加 0.9431】部品が名前のバイト列 (部品のメモリーの ptr・len) を渡してくる所を差し替える。null なら -1 を返す */
export function setNameHook(f: ((ptr: number, len: number) => number) | null): void { nameHook = f; }
/* 【追加 0.9838】RTF の書体の名前をデコードする関数 (rtf.ts が rtf_read の間だけ入れる。部品の rtf.rs が js_rtf_font で呼ぶ) */
export type RtfFontHook = (p: number, n: number, cp: number, cpn: number, semi: number) => number;
let rtfFont: RtfFontHook | null = null;
export function setRtfFont(f: RtfFontHook | null) { rtfFont = f; }   // RTF の書体の決め方のフックを入れる (null で外す)
/* 【追加 0.10981】glTF の meshopt の復号 (gltf.ts が gltf_mats・gltf_draco_next・gltf_walk の間だけ入れる。部品の gltf_read.rs が js_gltf_meshopt で呼ぶ) */
export type GltfMeshoptHook = (out: number, count: number, stride: number, src: number, len: number, mode: number, fp: number, fl: number) => number;
let gltfMeshopt: GltfMeshoptHook | null = null;
export function setGltfMeshopt(f: GltfMeshoptHook | null) { gltfMeshopt = f; }   // glTF の meshopt の復号のフックを入れる (null で外す)
/* 【追加 0.11141】MTEXT の組み版の字の幅を測る関数 (mtext-layout.ts が cad_mtext_layout の間だけ入れる。部品の common/mtext.rs が js_mt_measure で呼ぶ) */
export type MtMeasureHook = (item: number, kind: number, s0: number, s1: number, hAbs: number) => number;
let mtMeasure: MtMeasureHook | null = null;
export function setMtMeasure(f: MtMeasureHook | null) { mtMeasure = f; }   // MTEXT の字の幅を測るフックを入れる (null で外す)
export function getMtMeasure() { return mtMeasure; }   // 入れてある字の幅を測るフックを返す
/* 【追加 0.11946】名前の並びの i 番目と j 番目を比べる関数 (tree-sort.ts が tree_sort の間だけ入れる。部品の file_lists.rs が js_collate で呼ぶ) */
let collate: ((i: number, j: number) => number) | null = null;
export function setCollate(f: ((i: number, j: number) => number) | null) { collate = f; }   // 名前の比べのフックを入れる (null で外す)
/* 【追加 0.11973】IFC の実体の行を部品に渡す関数 (ifc-read.ts が ifc_detail・ifc_units の間だけ入れる。部品の ifc/detail.rs が js_ifc_ent で呼ぶ) */
export type IfcEntHook = (id: number) => number;
let ifcEnt: IfcEntHook | null = null;
export function setIfcEnt(f: IfcEntHook | null) { ifcEnt = f; }   // 実体の行を渡すフックを入れる (null で外す)
const JA_ORDER = new Intl.Collator('ja');   // 【追加 0.11973】a.localeCompare(b, 'ja') と同じ比べ
/*
 * 【追加 0.6952】部品が呼ぶ JS の関数。SXF の第 2 段の三角関数は JS の Math と 1 ビットも同じ値にするため JS のものを使う。
 * 【変更 0.9451】部品ごとに作る (部品のメモリーを読み書きする関数があるため)。
 *   【変更 0.9971】js_text_decode (W2D の文字を JS の decodeShortText で読む) はやめた (text_encoding.rs の short_text)。
 * 【変更 0.9411】平面直角座標の変換 (plane.rs) も、前の TypeScript と同じ値にするため sinh・cosh・asin・atan・atanh・pow (** と同じ) を JS のものを使う
 *   js_hypot は Math.hypot (W2D の文字の高さ)
 * 【追加 0.9741】DM・SIMA の読み取り (dm.rs・sima.rs) も Math.hypot と Math.atan2 を使う
 */
function kernelsImports(): { imports: WebAssembly.Imports; bind: (k: KernelsExports) => void } {
  let own: KernelsExports | null = null;   // 【追加 0.11973】この部品 (メモリーの文字を読む js_locale_cmp のため)
  const str = (p: number, n: number) => u16String(new Uint16Array(own!.memory.buffer, p >>> 0, n >>> 0));   // 部品のメモリーの UTF-16 の文字
  const env = {
    js_locale_cmp: (ap: number, al: number, bp: number, bl: number) => JA_ORDER.compare(str(ap, al), str(bp, bl)),   // 【追加 0.11973】日本語の順 (text_calc.rs)
    js_ifc_ent: (id: number) => (ifcEnt ? ifcEnt(id) : -1),   // 【追加 0.11973】
    js_atan2: Math.atan2, js_sin: Math.sin, js_cos: Math.cos, js_hypot: Math.hypot, js_tan: Math.tan,   // 【変更 0.9992】js_tan (DrawingML の形の計算 dml_geom.rs)
    js_sinh: Math.sinh, js_cosh: Math.cosh, js_asin: Math.asin, js_atan: Math.atan, js_atanh: Math.atanh, js_pow: Math.pow, js_hypot4: Math.hypot,
    js_hypot2: Math.hypot, js_hypot3: Math.hypot,   // 【追加 0.9481】ACIS・代理図形 (acis.rs・proxy_gfx.rs)
    js_log10: Math.log10,   // 【追加 0.10718】Excel の表示形式の指数 (numfmt.rs)
    js_log2: Math.log2,   // 【追加 0.10977】E57 の整数の幅 (e57.rs の e57_xml)
    js_log: Math.log,   // 【追加 0.11971】メルカトル図法の縦の位置 (points/draw.rs の merc_y)
    js_acos: Math.acos,   // 【追加 0.11701】DWG の引出線の引っかけ線 (dwg/ent.rs の leader)
    js_dgn_name: (ptr: number, len: number) => (nameHook ? nameHook(ptr >>> 0, len >>> 0) : -1),
    js_mt_measure: (i: number, k: number, s0: number, s1: number, h: number) => (mtMeasure ? mtMeasure(i >>> 0, k >>> 0, s0 >>> 0, s1 >>> 0, h) : 0),   // 【追加 0.11141】
    js_collate: (i: number, j: number) => (collate ? collate(i >>> 0, j >>> 0) : 0),   // 【追加 0.11946】
    js_rtf_font: (p: number, n: number, cp: number, cpn: number, semi: number) => (rtfFont ? rtfFont(p, n, cp, cpn, semi) : 1),   // 【追加 0.9838】
    js_gltf_meshopt: (o: number, c: number, st: number, sp: number, sl: number, m: number, fp: number, fl: number) => (gltfMeshopt ? gltfMeshopt(o >>> 0, c >>> 0, st >>> 0, sp >>> 0, sl >>> 0, m, fp >>> 0, fl >>> 0) : 0),   // 【追加 0.10981】
    // 【変更 0.10041】js_td・js_td_enc・js_td8・js_text_take (文字コードの名前とバイトを文字にする所を JS の TextDecoder で) はやめた。
    //   部品の textdec.rs (encoding_rs、TextDecoder と同じ WHATWG の決まり) が受け持つ
  };
  return { imports: { env }, bind: k => { own = k; } };
}
/*
 * 【追加 0.1596】部品を新しく起こす (メモリーは別。呼んだ側が持ち、要らなくなれば捨てる = JS のごみ集めで放される)
 * 【変更 0.11391】起こしておいた部品があれば、それを渡して置き場を裏で起こし足す (本体の画面。fillKernelsPool)。
 *   無ければ同期に起こす (Worker・試験。本体の画面で置き場が空になったときもここで、Chromium では 8 MB を超えると RangeError)
 */
export function openKernels(): KernelsExports {
  const p = pool.pop();
  if (p) {
    poolStats.taken++;
    if (pool.length < poolStats.low) poolStats.low = pool.length;
    fillKernelsPool().catch(e => ignored('起こせなければ次に求められたときに同期で起こす', e));
    return p;
  }
  if (ready) poolStats.dry++;
  const { imports, bind } = kernelsImports();
  const k = new WebAssembly.Instance(kernelsModule(), imports).exports as unknown as KernelsExports;
  bind(k);
  return k;
}
function kernels(): KernelsExports {   // 部品の出口の表 (初めて呼ばれたときに起こす)
  inst ??= openKernels();
  return inst;
}
// WebAssembly のメモリーは縮まないので、大きな中身を扱って膨らんだ部品は使い終わったら捨てる (次は起こし直す。組み立て済みなので速い)
const KEEP_BYTES = 32 << 20;

/* 受け皿に置いた入力 (ptr・len) */
export interface Placed { ptr: number; len: number }

/*
 * 部品を借りて f を呼ぶ。put(bytes) で入力を受け皿に置ける (f が終われば放す)。
 * 部品の中で止まった (trap) ときは部品を捨て、次は起こし直す。例外はそのまま呼んだ側へ。
 */
export function withKernels<T>(f: (k: KernelsExports, put: (b: Uint8Array) => Placed) => T): T {
  const k = kernels();
  const placed: Placed[] = [];
  const put = (b: Uint8Array): Placed => {   // バイト列を部品のメモリーに置く (終わったらまとめて返す)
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

/*
 * 【追加 0.11931】続けて使う部品の入れ物 (CAD の計算のように、1 つずつ細かく何度も呼ぶ所)。take で借り、無事に終わったら give で戻す。
 * 途中で部品が止まる (trap) と give まで来ないので、止まった部品は戻らず次は起こし直す (0.11611 までは止まった部品を使い続けた)。
 * 膨らんだ部品は戻さない (KEEP_BYTES)
 */
export class KernelsSlot {
  private kept: KernelsExports | null = null;
  take(): KernelsExports { const k = this.kept ?? openKernels(); this.kept = null; return k; }   // 借りる (取り置きが無ければ起こす)
  give(k: KernelsExports) { this.kept = k.memory.buffer.byteLength > KEEP_BYTES ? null : k; }   // 戻す (膨らんだ部品は取り置かない)
}

/* 【追加 0.9381】f64 の置き場 (f64_ptr・f64_len) を JS の配列に写して、部品の側は放す */
export function takeF64(k: KernelsExports): Float64Array {
  const out = new Float64Array(k.memory.buffer, k.f64_ptr() >>> 0, k.f64_len() >>> 0).slice();
  k.f64_free();
  return out;
}

/* 結果を JS の配列に写して、部品の側は放す */
export function takeResult(k: KernelsExports): Uint8Array {
  const p = k.result_ptr() >>> 0, n = k.result_len() >>> 0;
  const out = new Uint8Array(n);
  out.set(new Uint8Array(k.memory.buffer, p, n));
  k.result_clear();
  return out;
}

/* 【追加 0.11945】部品の i32 の結果の置き場を写して返し、部品の側を放す */
export function takeI32(k: KernelsExports): Int32Array {
  const out = new Int32Array(k.memory.buffer, k.i32_ptr() >>> 0, k.i32_len() >>> 0).slice();
  k.i32_free();
  return out;
}
/* 【追加 0.11943】数の並びを f64 のバイトにする (部品に put で置く) */
export function f64Bytes(v: ArrayLike<number>): Uint8Array { return new Uint8Array(Float64Array.from(v).buffer); }
/* 【追加 0.9721】JS の文字列を UTF-16 のバイトにする (部品に put で置き、長さは単位の数 = バイト数 / 2) */
export function utf16Bytes(s: string): Uint8Array {
  const a = new Uint16Array(s.length);
  for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i);
  return new Uint8Array(a.buffer);
}
/* 【追加 0.11973】結果 (UTF-8 の JSON) を読んで、部品の側は放す */
export function takeJson<T>(k: KernelsExports): T { return JSON.parse(new TextDecoder().decode(takeResult(k))) as T; }
/* 【追加 0.9431】部品の f64 の結果の置き場を写さずに読む (この後に部品を呼ぶとメモリーが動きうるので、読み終えるまで呼ばないこと) */
export function kernelsF64(k: KernelsExports): Float64Array {
  return new Float64Array(k.memory.buffer, k.f64_ptr() >>> 0, k.f64_len() >>> 0);
}
/* 【追加 0.9969】UTF-16 の単位をそのまま文字列に (対になっていないサロゲートも変えない。TextDecoder('utf-16le') は U+FFFD にする) */
export function u16String(u: Uint16Array): string {
  let s = '';
  for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192));
  return s;
}
/* 【追加 0.9969】部品の文の置き場 (UTF-16) を単位のまま文字列にし (u16String)、(位置, 長さ) で切り出す関数を返す */
export function kernelsTextExact(k: KernelsExports): (pos: number, len: number) => string {
  const all = u16String(new Uint16Array(k.memory.buffer, k.text_ptr() >>> 0, k.text_len() >>> 0));
  return (pos, len) => all.slice(pos, pos + len);
}
/* 【追加 0.9431】部品の文の置き場 (UTF-16) をまとめて文字列にし、(位置, 長さ) で切り出す関数を返す */
export function kernelsText(k: KernelsExports): (pos: number, len: number) => string {
  const n = k.text_len() >>> 0;
  // 【修正 0.9972】ignoreBOM: 置き場の先頭の字が U+FEFF だと TextDecoder が落とし、位置が 1 つずつずれていた (0.9431 から)
  const all = n ? new TextDecoder('utf-16le', { ignoreBOM: true }).decode(new Uint16Array(k.memory.buffer, k.text_ptr() >>> 0, n)) : '';
  return (pos, len) => all.slice(pos, pos + len);
}
