// 【追加 0.9964】0.9963 までの src/tiff/tiff-pdf.ts をそのまま凍結した (rust/kernels の tiff_pdf.rs と突き合わせる試験 tests/unit/wasm-kernels-9964.test.ts が使う)。
// import の位置だけ直した。直さない。
import { TIFF_DECODE_BYTES, TIFF_ICC_BYTES, TIFF_PDF_BLOCKS, TIFF_PIXELS } from '../../../src/common/limits';
import { ICC_TAG, jpegFrame, jpegSize, jpegWithTables, listPages, maskFor, pickOverview, type TiffPage, type TiffTags } from '../../../src/tiff/tiff-decoder';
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
export interface TiffPdfOpts {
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
}

function first(tags: TiffTags, tag: number, dflt: number): any {
  const v = tags[tag];
  return v?.length ? v[0] : dflt;
}

/** ページの一覧 (自前の listPages と同じもの。BigTIFF も読む)。TIFF でなければ例外 */
// 【変更 0.870】BigTIFF の 64 ビットの IFD の読み取りは、自前のデコーダー (tiff-decoder の listPages) に移して共通にした
export function tiffPages(buffer: ArrayBuffer): { pages: TiffPage[]; big: boolean } {
  const dv = new DataView(buffer);
  const le = dv.byteLength >= 2 && dv.getUint8(0) === 0x49;
  const big = dv.byteLength >= 8 && dv.getUint16(2, le) === 43;
  return { pages: listPages(buffer), big };
}

// ---- 【追加 0.1124】埋め込みの ICC -------------------------------------------------------------------
// RGB・CMYK の TIFF に ICC (InterColorProfile) があれば、PDF の色空間を [/ICCBased] にして PDFium (中の Little CMS) に sRGB へ変換させる。
// 0.1123 までは /DeviceCMYK の簡単な式 (印刷用の CMYK だと全体に濃く・鮮やかに出る) や、Adobe RGB などを sRGB とみなして描いていた。
// 見出し (128 バイト) の印 acsp・色空間 (RGB / CMYK) が版の数と合うときだけ使う。合わなければ今までどおり。
const ICC_SPACE: Record<number, string> = { 3: 'RGB ', 4: 'CMYK' };
export function iccOf(u8: Uint8Array, tags: TiffTags, spp: number): Uint8Array | null {
  const loc = tags[ICC_TAG];
  if (!loc || loc.length < 2 || !ICC_SPACE[spp]) return null;
  const at = loc[0], n = loc[1];
  if (!(at >= 0 && n >= 132 && n <= TIFF_ICC_BYTES && at + n <= u8.length)) return null;
  const icc = u8.subarray(at, at + n);
  // ICC の o バイト目からの 4 文字の印
  const str = (o: number) => String.fromCharCode(icc[o], icc[o + 1], icc[o + 2], icc[o + 3]);
  const size = ((icc[0] << 24) | (icc[1] << 16) | (icc[2] << 8) | icc[3]) >>> 0;
  if (str(36) !== 'acsp' || str(16) !== ICC_SPACE[spp] || size > n || size < 132) return null;
  return icc.subarray(0, size);
}

// ---- 包めるかを決める ---------------------------------------------------------------------------
const COMPS = new Set([1, 2, 3, 4, 5, 7, 8, 32946, 32773]);
interface Plan {
  comp: number; photometric: number; bps: number; spp: number; predictor: number;
  colorSpace: string; decode: string; tiled: boolean; bw: number; bh: number; across: number; down: number;
  offsets: number[]; counts: number[];
}
// TIFF の 1 ページを PDF に包めるか調べ、包むときの区切り (圧縮・位置・長さ) を決める
function plan(pg: TiffPage, fileLen: number, ccittPixels: number, colorPixels: number): Plan | null {
  const tags = pg.tags, W = pg.width, H = pg.height;
  const comp = first(tags, 259, 1);
  if (!COMPS.has(comp)) return null;
  const ccitt = comp === 2 || comp === 3 || comp === 4;
  if (!(W > 0 && H > 0) || W * H > Math.max(TIFF_PIXELS, ccitt ? ccittPixels : colorPixels)) return null;   // 【変更 0.687・0.688】
  const photometric = first(tags, 262, ccitt ? 0 : 1);
  const spp = first(tags, 277, 1);
  const bpsArr: number[] = tags[258]?.length ? tags[258] : [1];
  const bps = bpsArr[0];
  if (bpsArr.some(b => b !== bps) || ![1, 2, 4, 8, 16].includes(bps)) return null;
  if (first(tags, 284, 1) === 2 && spp > 1) return null;   // 面順次
  if (tags[338]?.length) return null;            // アルファなどの余分なサンプル
  if (first(tags, 266, 1) === 2) return null;                // FillOrder 2 (下位ビットから)
  const predictor = first(tags, 317, 1);
  if (predictor !== 1 && !(predictor === 2 && (comp === 5 || comp === 8 || comp === 32946) && bps >= 8)) return null;
  if (bps === 16 && pg.le && comp !== 1) return null;        // PDF の 16 ビットは上位から。圧縮したものは並べ替えられない
  // 【追加 0.975】自前のデコーダーと描き方をそろえる。符号つき・浮動小数点 (SampleFormat 2・3)、値の範囲 (SMinSampleValue・SMaxSampleValue) の
  // 指定があるもの、RGB の ReferenceBlackWhite が既定でないもの、CMYK の DotRange・NumberOfInks があるものは、自前が式どおりに描くので包まない
  const sfmt = first(tags, 339, 1);
  if (sfmt !== 1 && sfmt !== 4) return null;
  if (tags[340] && tags[341] && bps >= 8) return null;
  if (photometric === 2 && comp !== 7 && tags[532] && tags[532].length >= 6) {
    const top = 2 ** bps - 1, rbw: number[] = tags[532];
    if (rbw[0] !== 0 || rbw[2] !== 0 || rbw[4] !== 0 || rbw[1] !== top || rbw[3] !== top || rbw[5] !== top) return null;
  }
  if (photometric === 5 && (tags[336]?.length || first(tags, 334, 4) !== 4)) return null;
  let colorSpace = '', decode = '';
  if (ccitt) {
    if (spp !== 1 || bps !== 1 || (photometric !== 0 && photometric !== 1)) return null;
    if (comp === 3 && (first(tags, 292, 0) & 2)) return null;   // 非圧縮モード付き
    if (comp === 4 && (first(tags, 293, 0) & 2)) return null;
    colorSpace = '/DeviceGray';
  } else if (comp === 7) {
    if (bps !== 8) return null;   // 【変更 0.7971】JPEGTables 付きも包む (表をストリップ・タイルの前に置く。0.7970 までは自前 (ブラウザー))
    if (spp === 1 && photometric === 1) colorSpace = '/DeviceGray';
    else if (spp === 3 && (photometric === 2 || photometric === 6)) colorSpace = '/DeviceRGB';
    else if (spp === 4 && photometric === 5 && first(tags, 332, 1) === 1) colorSpace = '/DeviceCMYK';   // 【追加 0.975】CMYK の JPEG (ブラウザーは Adobe の反転した CMYK とみなすので、PDFium で描く)
    else return null;
  } else if (photometric === 0 || photometric === 1) {
    if (spp !== 1) return null;
    colorSpace = '/DeviceGray';
    if (photometric === 0) decode = ' /Decode [1 0]';
  } else if (photometric === 2) {
    if (spp !== 3) return null;
    colorSpace = '/DeviceRGB';
  } else if (photometric === 5) {
    if (spp !== 4 || first(tags, 332, 1) !== 1) return null;
    colorSpace = '/DeviceCMYK';
  } else if (photometric === 3) {
    const pal: number[] | undefined = tags[320];
    if (spp !== 1 || bps > 8 || !pal || !pal.length || pal.length % 3) return null;
    const n = pal.length / 3;
    let hex = '';
    for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) hex += ((pal[c * n + i] >> 8) & 255).toString(16).padStart(2, '0');
    colorSpace = '[/Indexed /DeviceRGB ' + (n - 1) + ' <' + hex + '>]';
  } else return null;   // YCbCr の非 JPEG・マスク・Lab など
  const tw = first(tags, 322, 0), th = first(tags, 323, 0);
  const tiled = tw > 0 && th > 0;
  let bw, bh, across, down, offsets: number[], counts: number[];
  if (tiled) {
    bw = tw; bh = th; across = Math.ceil(W / tw); down = Math.ceil(H / th);
    // 【変更 0.868】タイルの位置を TileOffsets・TileByteCounts (324・325) でなく、StripOffsets・StripByteCounts (273・279) に
    // 書いたファイルがある (tiff viewer の cramps-tile.tif。古い SGI の書き出し)。タイルの位置が無ければ、ストリップの位置をタイルの位置として読む
    offsets = tags[324] || tags[273] || []; counts = tags[325] || tags[279] || [];
  } else {
    let rps = first(tags, 278, H);
    if (!(rps > 0) || rps > H) rps = H;
    bw = W; bh = rps; across = 1; down = Math.ceil(H / rps);
    offsets = tags[273] || []; counts = tags[279] || [];
  }
  const blocks = across * down;
  if (blocks > TIFF_PDF_BLOCKS || offsets.length < blocks || counts.length < blocks) return null;
  // 【変更 0.7971】JPEG もストリップ・タイルが複数のものを包む (0.7970 までは 1 つだけ。GDAL などが書く航空写真・オルソ画像の
  // タイルの JPEG (YCbCr・表は JPEGTables) は自前で 1.2 億画素まで、それより大きいものは開けなかった)
  if (Math.ceil(bw * spp * bps / 8) * bh > TIFF_DECODE_BYTES) return null;
  // 【追加 0.857】全部のブロックを合わせた大きさでも見る。タイルの大きさは画像の大きさと突き合わせていないので、幅 1000 × 高さ 1 の画像に
  // 「幅 1 × 高さ 100 万」のタイルを指定した 8 KB の TIFF から、タイルごとに 1 MB を確保して 1 GB の PDF を主スレッドで組み立てていた
  // (縮小画像を作るだけでも通る。0.802 のレビューの D1)。超えたら包まず、自前の復号に任せる
  if (blocks * Math.ceil(bw * spp * bps / 8) * bh > TIFF_DECODE_BYTES) return null;
  for (let i = 0; i < blocks; i++) {
    if (!(offsets[i] >= 0 && counts[i] > 0 && offsets[i] + counts[i] <= fileLen)) return null;   // 壊れた位置は自前に任せる
  }
  return { comp, photometric, bps, spp, predictor, colorSpace, decode, tiled, bw, bh, across, down, offsets, counts };
}

// 【追加 0.7973】透明のマスク (GDAL の内部マスク) を、画像のストリップ・タイルごとの /SMask にできるか調べる。
// ストリップ・タイルの区切りが画像と同じで、1 ビット・8 ビットの灰色を無圧縮・LZW・Deflate・PackBits で持つものだけ (GDAL は Deflate の 1 ビット)
interface MaskPlan { comp: number; bps: number; offsets: number[]; counts: number[]; }
function maskPlan(m: TiffPage, pl: Plan, fileLen: number): MaskPlan | null {
  const t = m.tags;
  const comp = first(t, 259, 1), bps = first(t, 258, 1);
  if (![1, 5, 8, 32946, 32773].includes(comp) || (bps !== 1 && bps !== 8) || first(t, 277, 1) !== 1) return null;
  if (first(t, 317, 1) !== 1 || first(t, 266, 1) !== 1 || first(t, 284, 1) !== 1) return null;
  const tw = first(t, 322, 0), th = first(t, 323, 0);
  if (pl.tiled ? (tw !== pl.bw || th !== pl.bh) : (tw > 0 || Math.min(first(t, 278, m.height) || m.height, m.height) !== pl.bh)) return null;
  const offsets: number[] = (pl.tiled ? t[324] || t[273] : t[273]) || [], counts: number[] = (pl.tiled ? t[325] || t[279] : t[279]) || [];
  const blocks = pl.across * pl.down;
  if (offsets.length < blocks || counts.length < blocks) return null;
  for (let i = 0; i < blocks; i++) if (!(offsets[i] >= 0 && counts[i] > 0 && offsets[i] + counts[i] <= fileLen)) return null;
  return { comp, bps, offsets, counts };
}

// PackBits の 0x80 (TIFF では何もしない印、PDF の RunLengthDecode では終わりの印) を抜く。無ければそのまま
function packBitsForPdf(d: Uint8Array): Uint8Array {
  let p = 0, has = false;
  while (p < d.length) {
    const n = d[p];
    if (n === 128) { has = true; break; }
    p += n < 128 ? n + 2 : 2;
  }
  if (!has) return d;
  const out = new Uint8Array(d.length);
  let o = 0;
  p = 0;
  while (p < d.length) {
    const n = d[p];
    if (n === 128) { p++; continue; }
    const len = Math.min(n < 128 ? n + 2 : 2, d.length - p);
    out.set(d.subarray(p, p + len), o);
    o += len; p += len;
  }
  return out.subarray(0, o);
}

// 向き (TIFF の Orientation 1〜8) の変換行列。画像を置いた座標 (左下が原点) から表示の座標へ
function orientMatrix(o: number, W: number, H: number): number[] | null {
  switch (o) {
    case 2: return [-1, 0, 0, 1, W, 0];
    case 3: return [-1, 0, 0, -1, W, H];
    case 4: return [1, 0, 0, -1, 0, H];
    case 5: return [0, -1, -1, 0, H, W];
    case 6: return [0, -1, 1, 0, 0, W];
    case 7: return [0, 1, 1, 0, 0, 0];
    case 8: return [0, 1, -1, 0, H, 0];
    default: return null;
  }
}

/**
 * pageIndex ページ目を 1 ページの PDF に包む。包めないときは null (呼ぶ側は自前のデコーダーに落とす)。
 * TIFF として読めない (先頭の印が無いなど) ときも null。
 */
export function wrapTiffPage(buffer: ArrayBuffer, pageIndex: number, opts?: TiffPdfOpts): TiffPdf | null {
  let pages: TiffPage[], big: boolean;
  try { ({ pages, big } = tiffPages(buffer)); } catch { return null; }
  if (!pages.length) return null;
  const index = Math.max(0, Math.min(pages.length - 1, pageIndex | 0));
  const full = pages[index];
  const pg = (opts?.fitPx ? pickOverview(full, opts.fitPx, 0) : null) || full;   // 【追加 0.7971】
  const u8 = new Uint8Array(buffer);
  const pl = plan(pg, u8.length, opts?.ccittPixels || TIFF_PIXELS, opts?.colorPixels || TIFF_PIXELS);
  if (!pl) return null;
  const W = pg.width, H = pg.height, tags = pg.tags;
  const ccitt = pl.comp === 2 || pl.comp === 3 || pl.comp === 4;
  const t4 = first(tags, 292, 0), t6 = first(tags, 293, 0);

  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const xref: number[] = [];
  let off = 0;
  const push = (x: string | Uint8Array) => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); off += b.length; };
  const obj = (n: number, ...body: Array<string | Uint8Array>) => { xref[n] = off; push(n + ' 0 obj\n'); body.forEach(push); push('\nendobj\n'); };

  const blocks = pl.across * pl.down;
  const firstImg = 5;
  // 【追加 0.1124】ICC があれば、画像の後ろに置く ICC の流れを色空間にする (CCITT・パレット・JPEG の灰色は対象外)
  const icc = !ccitt && (pl.colorSpace === '/DeviceRGB' || pl.colorSpace === '/DeviceCMYK') ? iccOf(u8, tags, pl.spp) : null;
  const iccObj = firstImg + blocks;
  const colorSpace = icc ? '[/ICCBased ' + iccObj + ' 0 R]' : pl.colorSpace;
  let content = '';
  let names = '';
  const o = opts?.orient ? orientMatrix(first(tags, 274, 1), W, H) : null;
  const swap = !!o && first(tags, 274, 1) >= 5;
  const outW = swap ? H : W, outH = swap ? W : H;
  // 【追加 0.7971】JPEG はブロックごとに表を前に置いた JPEG にし、絵の大きさは JPEG のフレーム (SOF) の値を使う
  // (libtiff は最後のストリップを残りの行数で書くが、行数を RowsPerStrip のまま書くものもある。はみ出した所は MediaBox の外)
  const jpegs: { data: Uint8Array; w: number; h: number }[] = [];
  if (pl.comp === 7) {
    const tables: number[] | undefined = tags[347]?.length ? tags[347] : undefined;
    for (let i = 0; i < blocks; i++) {
      const data = tables ? jpegWithTables(tables, u8.subarray(pl.offsets[i], pl.offsets[i] + pl.counts[i])) : u8.subarray(pl.offsets[i], pl.offsets[i] + pl.counts[i]);
      const fr = jpegFrame(data), sz = jpegSize(data);
      // 8 ビットの非可逆で、成分の数が TIFF と合い、大きさがブロック以下のものだけ (ほかは自前に任せる)
      if (!fr || !sz || fr.precision !== 8 || fr.lossless || fr.comps !== pl.spp || !(sz.w > 0 && sz.h > 0) || sz.w > pl.bw || sz.h > pl.bh) return null;
      jpegs.push({ data, w: sz.w, h: sz.h });
    }
  }
  // 【追加 0.7973】透明のマスクがあり、区切りが同じなら、ブロックごとに /SMask を付ける (マスクの無い所は PDFium が透かす)。
  // JPEG のブロックの大きさ (SOF) がマスクのブロックと違うときは付けない
  const mrec = maskFor(full, pg);
  let mk = mrec ? maskPlan(mrec, pl, u8.length) : null;
  const blockRows = (i: number) => pl.tiled ? pl.bh : Math.min(pl.bh, H - ((i / pl.across) | 0) * pl.bh);
  if (mk && jpegs.length && jpegs.some((j, i) => j.w !== pl.bw || j.h !== blockRows(i))) mk = null;
  const maskObj = firstImg + blocks + (icc ? 1 : 0);
  if (o) content += 'q ' + o.join(' ') + ' cm\n';
  for (let i = 0; i < blocks; i++) {
    const x0 = (i % pl.across) * pl.bw, y0 = ((i / pl.across) | 0) * pl.bh;
    const h = jpegs.length ? jpegs[i].h : pl.tiled ? pl.bh : Math.min(pl.bh, H - y0);
    const bw = jpegs.length ? jpegs[i].w : pl.bw;
    content += 'q ' + bw + ' 0 0 ' + h + ' ' + x0 + ' ' + (H - y0 - h) + ' cm /I' + i + ' Do Q\n';
    names += '/I' + i + ' ' + (firstImg + i) + ' 0 R ';
  }
  if (o) content += 'Q\n';

  push('%PDF-1.7\n%\xE2\xE3\xCF\xD3\n');
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  obj(3, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + outW + ' ' + outH + '] /Resources << /XObject << ' + names + '>> >> /Contents 4 0 R >>');
  obj(4, '<< /Length ' + content.length + ' >>\nstream\n', content, '\nendstream');
  for (let i = 0; i < blocks; i++) {
    const y0 = ((i / pl.across) | 0) * pl.bh;
    const h = jpegs.length ? jpegs[i].h : pl.tiled ? pl.bh : Math.min(pl.bh, H - y0);
    let data: Uint8Array = jpegs.length ? jpegs[i].data : u8.subarray(pl.offsets[i], pl.offsets[i] + pl.counts[i]);
    if (pl.comp === 5 && data.length > 1 && data[0] === 0 && (data[1] & 1)) return null;   // 古い形の LZW (ビットの順が逆)
    let filter = '', parms = '';
    const rowBytes = Math.ceil(pl.bw * pl.spp * pl.bps / 8);
    if (ccitt) {
      let k = -1, align = false, eol = false;
      if (pl.comp === 2) { k = 0; align = true; }
      else if (pl.comp === 3) { k = (t4 & 1) ? 4 : 0; eol = true; align = !!(t4 & 4); }   // G3 は行ごとに EOL を持つ。埋め草 (bit2) 付きは EOL が 1 バイトの終わりに揃う
      else if (t6 & 4) align = true;
      filter = '/CCITTFaxDecode';
      parms = '<< /K ' + k + ' /Columns ' + pl.bw + ' /Rows ' + h + ' /BlackIs1 ' + (pl.photometric !== 0) +
        ' /EncodedByteAlign ' + align + ' /EndOfLine ' + eol + ' /EndOfBlock false >>';
    } else if (pl.comp === 5 || pl.comp === 8 || pl.comp === 32946) {
      filter = pl.comp === 5 ? '/LZWDecode' : '/FlateDecode';
      if (pl.predictor === 2) parms = '<< /Predictor 2 /Colors ' + pl.spp + ' /BitsPerComponent ' + pl.bps + ' /Columns ' + pl.bw + ' >>';
    } else if (pl.comp === 32773) {
      filter = '/RunLengthDecode';
      data = packBitsForPdf(data);
    } else if (pl.comp === 7) {
      filter = '/DCTDecode';
      // 【追加 0.975】RGB のまま圧縮した JPEG (Photometric 2) は色を変換させない (PDF の既定は 3 成分なら YCbCr とみなす。Technical Note 2)
      if (pl.photometric === 2) parms = '<< /ColorTransform 0 >>';
    } else if (pl.comp === 1) {
      const need = rowBytes * h;
      if (data.length < need || (pl.bps === 16 && pg.le)) {
        const copy = new Uint8Array(need);
        copy.set(data.subarray(0, need));
        if (pl.bps === 16 && pg.le) for (let j = 0; j + 1 < need; j += 2) { const t = copy[j]; copy[j] = copy[j + 1]; copy[j + 1] = t; }
        data = copy;
      }
    }
    obj(firstImg + i, '<< /Type /XObject /Subtype /Image /Width ' + (jpegs.length ? jpegs[i].w : pl.bw) + ' /Height ' + h + (mk ? ' /SMask ' + (maskObj + i) + ' 0 R' : '') + ' /ColorSpace ' + colorSpace +
      ' /BitsPerComponent ' + pl.bps + pl.decode + (filter ? ' /Filter ' + filter : '') + (parms ? ' /DecodeParms ' + parms : '') +
      ' /Length ' + data.length + ' >>\nstream\n', data, '\nendstream');
  }
  if (icc) obj(iccObj, '<< /N ' + pl.spp + ' /Alternate ' + pl.colorSpace + ' /Length ' + icc.length + ' >>\nstream\n', icc, '\nendstream');
  if (mk) for (let i = 0; i < blocks; i++) {   // 【追加 0.7973】マスク (1 = 見える所。/SMask の白)
    const h = blockRows(i);
    let data: Uint8Array = u8.subarray(mk.offsets[i], mk.offsets[i] + mk.counts[i]);
    let filter = '';
    if (mk.comp === 5) { if (data.length > 1 && data[0] === 0 && (data[1] & 1)) return null; filter = '/LZWDecode'; }
    else if (mk.comp === 8 || mk.comp === 32946) filter = '/FlateDecode';
    else if (mk.comp === 32773) { filter = '/RunLengthDecode'; data = packBitsForPdf(data); }
    else {
      const need = Math.ceil(pl.bw * mk.bps / 8) * h;
      if (data.length < need) { const c = new Uint8Array(need); c.set(data); data = c; }
    }
    obj(maskObj + i, '<< /Type /XObject /Subtype /Image /Width ' + pl.bw + ' /Height ' + h + ' /ColorSpace /DeviceGray /BitsPerComponent ' + mk.bps +
      (filter ? ' /Filter ' + filter : '') + ' /Length ' + data.length + ' >>\nstream\n', data, '\nendstream');
  }
  const size = firstImg + blocks + (icc ? 1 : 0) + (mk ? blocks : 0);
  const xrefAt = off;
  let tbl = 'xref\n0 ' + size + '\n0000000000 65535 f \n';
  for (let n = 1; n < size; n++) tbl += String(xref[n]).padStart(10, '0') + ' 00000 n \n';
  push(tbl);
  push('trailer\n<< /Size ' + size + ' /Root 1 0 R >>\nstartxref\n' + xrefAt + '\n%%EOF\n');
  const pdf = new Uint8Array(off);
  let p = 0;
  for (const b of parts) { pdf.set(b, p); p += b.length; }
  return {
    pdf, width: outW, height: outH, pageCount: pages.length, pageIndex: index, tags, big, icc: !!icc,
    comp: pl.comp, photometric: pl.photometric, bps: pl.bps, spp: pl.spp, ccitt,
    tiled: pl.tiled, blocks, rowsPerStrip: pl.tiled ? 0 : pl.bh, blockW: pl.bw, blockH: pl.bh,
    fullWidth: swap ? full.height : full.width, fullHeight: swap ? full.width : full.height, overview: pg !== full, mask: !!mk,
  };
}

// 縮めて描くときに PDFium に描かせる倍率。PDFium は部分 (ストリップ・タイル) を 1 枚ずつ画面の画素に合わせて置くので、
// 部分が画面で数画素より薄いと、細い線が消えたり濃くなったりする (0.685 で確かめた: 1 行ストリップを 0.5 倍で描くと、
// 1 画素の線が消えた)。部分が画面で BLOCK_PX 画素以上になる倍率まで上げて描き、残りはキャンバスで縮める。
const TIFF_PDF_BLOCK_PX = 4;
export function pdfRenderScale(w: Pick<TiffPdf, 'tiled' | 'blockW' | 'blockH'>, scale: number) {
  const b = w.tiled ? Math.min(w.blockW, w.blockH) : w.blockH;
  return Math.min(1, Math.max(scale, TIFF_PDF_BLOCK_PX / Math.max(1, b)));
}

export const TiffPdf = { wrap: wrapTiffPage, pages: tiffPages, _internal: { packBitsForPdf, orientMatrix, iccOf } };
