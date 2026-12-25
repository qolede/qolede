import { TIFF_DECODE_BYTES, TIFF_ICC_BYTES, TIFF_PDF_BLOCKS, TIFF_PIXELS } from '../common/limits';
import { ICC_TAG, listPages, maskFor, pickOverview, type TiffPage, type TiffTags } from './tiff-decoder';
import { kernelsF64, takeResult, withKernels } from '../common/kernels';   // 【追加 0.9964】
// =================================================================================================
// 【追加 0.685】TIFF を、圧縮したままのデータで 1 ページの PDF に包む (TiffPdf)
//
// PDFium の中には CCITT・LZW・Flate・RunLength・DCT の復号部品があり、自前のデコーダー (JavaScript) より
// 速い (カラーの LZW で 5〜7 倍、縮小画像で約 2.5 倍)。そこで、TIFF のストリップ・タイルを 1 つずつ
// 画像 (XObject) にした PDF をその場で作り、本体 (formats/image/tiff-queue) が PDFium で描く。
//   ・圧縮データは再圧縮しない (PackBits の 0x80 を抜くとき・16 ビットの無圧縮のバイト順を直すときだけ写す)。
//   ・1 画素 = 1 pt。MediaBox は画像の大きさ。ストリップ・タイルは cm で置く。
//   ・包めないもの (面順次・アルファ付き・FillOrder 2・JPEGTables 付きの JPEG・YCbCr の非 JPEG・
//     リトルエンディアンの 16 ビットで圧縮あり・未知の圧縮・壊れた位置) は null を返し、本体は自前の
//     デコーダーに落とす。
//   ・ページの一覧は自前の listPages と同じ (【変更 0.870】BigTIFF の 64 ビットの IFD も、自前の listPages が読む)。
//   ・Orientation は既定では付けない (orient: true で付ける)。【変更 0.766】自前のデコーダーが向きを付けるようになったので、
//     本体 (formats/image/tiff-queue・shell/preview-strategies) は orient: true で呼び、どの経路でも同じ向きで出す。
// 【変更 0.9964】PDF を組み立てる所 (タグから包めるかを決める所・JPEG の頭・PackBits の写し・16 ビットのバイト順・向き・ICC・
//   マスク・PDF の書き出し) は rust/kernels の tiff_pdf.rs に移した。ここはページの一覧とタグを部品に渡すだけ。前の TypeScript は
//   tests/unit/ref/tiff-pdf-ts.ts に凍結。数のタグを文字 (ASCII) で書いた壊れた TIFF は包まない (null、自前のデコーダーに落ちる)。
//   ・PDFium (本体の window.pdfjsLib) には触らない。描くのは本体の formats/image/tiff-queue。
// 0.606 の JPEG 2000 (formats/image/jpx の wrapPdf) とは別に置いた (0.606 が先に載ったら、PDF の書き出しを寄せる)。
// =================================================================================================

/** 包んだ結果 */
export interface TiffPdf {
  pdf: Uint8Array<ArrayBuffer>;
  width: number; height: number;          // 画像の大きさ (orient のときは向きを付けた後)
  pageCount: number; pageIndex: number;
  tags: TiffTags; big: boolean;
  icc: boolean;                            // 【追加 0.1124】埋め込みの ICC で色を変換させる
  comp: number; photometric: number; bps: number; spp: number;
  ccitt: boolean;                          // 白黒の CCITT (2・3・4)
  tiled: boolean; blocks: number; rowsPerStrip: number;
  blockW: number; blockH: number;          // ストリップ・タイル 1 つの大きさ (画素)
  // 【追加 0.7971】縮小版 (概観) を包んだときの原寸 (向きを付けた後)。縮小版でなければ width・height と同じ
  fullWidth: number; fullHeight: number; overview: boolean;
  mask: boolean;                           // 【追加 0.7973】透明のマスクを /SMask にした
}
export interface TiffPdfOpts {   // TIFF を PDF に包むときの指定
  orient?: boolean;
  // 【追加 0.687】白黒の CCITT に許す画素数 (既定は自前と同じ TIFF_PIXELS)。原寸の絵を作らずに描く所 (窓で描く主表示・
  // 縮小画像) が上げる。PDFium は CCITT を 1 画素 1 ビットで持つので、5 億画素でも 70 MB ほど。カラーは上げない
  ccittPixels?: number;
  // 【追加 0.688】カラー・灰色・パレットに許す画素数 (既定は TIFF_PIXELS)。窓で描く主表示だけが上げる。PDFium はカラーを
  // 全部 1 画素 4 バイトほどで復号するので、上げる量は呼ぶ側が PC のメモリーで決める (shell/preview-strategies の TiffPane.colorLimit)
  colorPixels?: number;
  // 【追加 0.7971】縮小画像の一辺。ページに縮小版 (概観。GDAL・COG の overview、SubIFDs) があれば、この大きさを満たす最も小さい縮小版を包む
  // (原寸の全部を PDFium に復号させない)
  fitPx?: number;
  // 【追加 0.12183】形 (大きさ・圧縮など) を見て、PDF を使うかを決める。偽なら PDF を書かずに返す (pdf は空)。無圧縮の大きな TIFF は PDFium に
  // 任せないのに、0.12182 までは包むたびに全部を写していた
  want?: (w: TiffPdf) => boolean;
}

/** ページの一覧 (自前の listPages と同じもの。BigTIFF も読む)。TIFF でなければ例外 */
// 【変更 0.870】BigTIFF の 64 ビットの IFD の読み取りは、自前のデコーダー (tiff-decoder の listPages) に移して共通にした
export function tiffPages(buffer: ArrayBuffer): { pages: TiffPage[]; big: boolean } {
  const dv = new DataView(buffer);
  const le = dv.byteLength >= 2 && dv.getUint8(0) === 0x49;
  const big = dv.byteLength >= 8 && dv.getUint16(2, le) === 43;
  return { pages: listPages(buffer), big };
}

// ---- 【変更 0.9964】部品 (rust/kernels の tiff_pdf.rs) との受け渡し ----------------------------------------
// 包めるかを決める所 (0.9963 までの plan・maskPlan)・埋め込みの ICC (iccOf)・JPEG の表と大きさ・PackBits の 0x80 を抜く所・向きの行列・
// PDF の組み立ては tiff_pdf.rs。ここはタグを数の並びにして渡し、結果を TiffPdf にするだけ。0.9963 までの TypeScript は tests/unit/ref/tiff-pdf-ts.ts
/** 包む所が見るタグ (ページ) */
const PLAN_TAGS = [258, 259, 262, 266, 273, 274, 277, 278, 279, 284, 292, 293, 317, 320, 322, 323, 324, 325, 332, 334, 336, 338, 339, 340, 341, 347, 532, ICC_TAG];
/** 包む所が見るタグ (マスク) */
const MASK_TAGS = [258, 259, 266, 273, 277, 278, 279, 284, 317, 322, 323, 324, 325];
/** タグを [数, (タグ, 個数, 値…)…] にして out に足す。数でない値 (ASCII で書いたもの) があれば false */
function pushTags(out: number[], tags: TiffTags, which: number[]): boolean {
  const at = out.length;
  out.push(0);
  for (const t of which) {
    const v = tags[t];
    if (!v) continue;
    if (!v.every(x => typeof x === 'number')) return false;
    out.push(t, v.length);
    for (const x of v) out.push(x);   // 値は数十万個のこともある (... で渡すと呼び出しの引数の上限を超える)
    out[at]++;
  }
  return true;
}

/** 埋め込みの ICC (RGB・CMYK で、印と色空間が版の数と合うもの)。使えなければ null */
export function iccOf(u8: Uint8Array, tags: TiffTags, spp: number): Uint8Array | null {
  const d = [spp, TIFF_ICC_BYTES];
  if (!pushTags(d, tags, [ICC_TAG])) return null;
  const r = withKernels((k, put) => {
    const f = put(u8), q = put(new Uint8Array(new Float64Array(d).buffer));
    const at = k.tiff_pdf_icc(f.ptr, f.len, q.ptr, d.length);
    if (at < 0) return null;
    const n = kernelsF64(k)[0];
    k.f64_free();
    return [at, n];
  });
  return r ? u8.subarray(r[0], r[0] + r[1]) : null;
}
// PackBits の 0x80 を抜く (試験のため。無ければそのまま)
function packBitsForPdf(d: Uint8Array): Uint8Array {
  return withKernels((k, put) => { const p = put(d); return k.tiff_pdf_packbits(p.ptr, p.len) ? takeResult(k) : d; });
}
// 向き (TIFF の Orientation 1〜8) の変換行列 (試験のため)
function orientMatrix(o: number, W: number, H: number): number[] | null {
  return withKernels(k => { if (!k.tiff_pdf_orient(o, W, H)) return null; const m = [...kernelsF64(k)]; k.f64_free(); return m; });
}

/**
 * pageIndex ページ目を 1 ページの PDF に包む。包めないときは null (呼ぶ側は自前のデコーダーに落とす)。
 * TIFF として読めない (先頭の印が無いなど) ときも null。
 * 【変更 0.9964】数のタグを文字 (ASCII) で書いた壊れた TIFF は包まない (自前のデコーダーに任せる)。マスクのタグがそうならマスクを付けない。
 * 0.9963 までは文字のまま比べ、包むこともあった (前と違うのはここだけ)
 */
export function wrapTiffPage(buffer: ArrayBuffer, pageIndex: number, opts?: TiffPdfOpts): TiffPdf | null {
  const u8 = new Uint8Array(buffer);
  // 【変更 0.12183】ファイルを部品に写すのは 1 回だけ (0.12182 まではページの一覧と包む所で 1 回ずつ)
  let read = false;   // ページの一覧を読めたか (読めないものは、理由によらず包まない)
  const wrap = () => withKernels((k, put) => {   // ファイルを部品に置き、ページを選んで包む (数を返したら、受け皿を作れない長さ)
    const f = put(u8);
    const pages = listPages(buffer, { k, d: f });
    read = true;
    if (!pages.length) return null;
    const index = Math.max(0, Math.min(pages.length - 1, pageIndex | 0));
    const full = pages[index];
    const pg = (opts?.fitPx ? pickOverview(full, opts.fitPx, 0) : null) || full;   // 【追加 0.7971】
    // 【追加 0.7973】透明のマスク (区切りが同じなら、ブロックごとに /SMask)
    const mrec = maskFor(full, pg);
    const orient = opts?.orient ? 1 : 0;
    const d: number[] = [pg.width, pg.height, pg.le ? 1 : 0, opts?.ccittPixels || TIFF_PIXELS, opts?.colorPixels || TIFF_PIXELS, TIFF_PIXELS, TIFF_DECODE_BYTES, TIFF_PDF_BLOCKS,
      TIFF_ICC_BYTES, orient, 0, mrec ? mrec.height : 0];
    if (!pushTags(d, pg.tags, PLAN_TAGS)) return null;
    if (mrec) { const at = d.length; if (pushTags(d, mrec.tags, MASK_TAGS)) d[10] = 1; else d.length = at; }
    const run = (flags: number): TiffPdf | number | null => {   // 部品に包ませる (flags = 1 向き・2 形だけ)
      d[9] = flags;
      const q = put(new Uint8Array(new Float64Array(d).buffer));
      const st = k.tiff_pdf(f.ptr, f.len, q.ptr, d.length);
      if (st === 0) return null;
      const m = kernelsF64(k).slice();
      k.f64_free();
      if (st === 2) return m[0];
      const [width, height, icc, comp, photometric, bps, spp, ccitt, tiled, blocks, blockW, blockH, swap, mask] = m;
      return {
        pdf: takeResult(k) as Uint8Array<ArrayBuffer>, width, height, pageCount: pages.length, pageIndex: index, tags: pg.tags,
        big: u8.length >= 8 && u8[pg.le ? 2 : 3] === 43 && u8[pg.le ? 3 : 2] === 0, icc: !!icc,
        comp, photometric, bps, spp, ccitt: !!ccitt,
        tiled: !!tiled, blocks, rowsPerStrip: tiled ? 0 : blockH, blockW, blockH,
        fullWidth: swap ? full.height : full.width, fullHeight: swap ? full.width : full.height, overview: pg !== full, mask: !!mask,
      };
    };
    // 【追加 0.12183】使う見込みの無い形なら PDF を書かない。JPEG は形を調べる所で中身も写すので、初めから包む
    if (opts?.want && pg.tags[259]?.[0] !== 7) {
      const plan = run(orient | 2);
      if (!plan || typeof plan === 'number' || !opts.want(plan)) return plan;
    }
    return run(orient);
  });
  let r: TiffPdf | number | null;
  try { r = wrap(); } catch (e) { if (!read) return null; throw e; }
  if (typeof r === 'number') { void new Uint8Array(r); return null; }   // 長さに使えない数で受け皿を作ろうとした (0.9963 までと同じ RangeError を投げる)
  return r;
}

// 縮めて描くときに PDFium に描かせる倍率。PDFium は部分 (ストリップ・タイル) を 1 枚ずつ画面の画素に合わせて置くので、
// 部分が画面で数画素より薄いと、細い線が消えたり濃くなったりする (0.685 で確かめた: 1 行ストリップを 0.5 倍で描くと、
// 1 画素の線が消えた)。部分が画面で BLOCK_PX 画素以上になる倍率まで上げて描き、残りはキャンバスで縮める。
const TIFF_PDF_BLOCK_PX = 4;
export function pdfRenderScale(w: Pick<TiffPdf, 'tiled' | 'blockW' | 'blockH'>, scale: number) {   // scale 以上で、部分が画面で薄くなりすぎない描画の倍率 (1 まで)
  const b = w.tiled ? Math.min(w.blockW, w.blockH) : w.blockH;
  return Math.min(1, Math.max(scale, TIFF_PDF_BLOCK_PX / Math.max(1, b)));
}

export const TiffPdf = { wrap: wrapTiffPage, pages: tiffPages, _internal: { packBitsForPdf, orientMatrix, iccOf } };
