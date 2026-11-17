import { TIFF_DECODE_BYTES, TIFF_IFD_PAGES, TIFF_PDF_BLOCKS, TIFF_PIXELS, TIFF_TAG_VALUES, TIFF_TAG_VALUE_BUDGET } from '../common/limits';
import { listPages, type TiffPage, type TiffTags } from './tiff-decoder';
// =================================================================================================
// 【追加 0.685】TIFF を、圧縮したままのデータで 1 ページの PDF に包む (TiffPdf)
//
// PDFium の中には CCITT・LZW・Flate・RunLength・DCT の復号部品があり、自前のデコーダー (JavaScript) より
// 速い (カラーの LZW で 5〜7 倍、縮小画像で約 2.5 倍)。そこで、TIFF のストリップ・タイルを 1 つずつ
// 画像 (XObject) にした PDF をその場で作り、本体 (10-tiff) が PDFium で描く。
//   ・圧縮データは再圧縮しない (PackBits の 0x80 を抜くとき・16 ビットの無圧縮のバイト順を直すときだけ写す)。
//   ・1 画素 = 1 pt。MediaBox は画像の大きさ。ストリップ・タイルは cm で置く。
//   ・包めないもの (面順次・アルファ付き・FillOrder 2・JPEGTables 付きの JPEG・YCbCr の非 JPEG・
//     リトルエンディアンの 16 ビットで圧縮あり・未知の圧縮・壊れた位置) は null を返し、本体は自前の
//     デコーダーに落とす。
//   ・ページの一覧は自前の listPages と同じ (自前が断る BigTIFF だけ、ここで 64 ビットの IFD を読む)。
//   ・Orientation は既定では付けない (orient: true で付ける)。【変更 0.766】自前のデコーダーが向きを付けるようになったので、
//     本体 (10-tiff・06-preview) は orient: true で呼び、どの経路でも同じ向きで出す。
//   ・PDFium (本体の window.pdfjsLib) には触らない。描くのは本体の 10-tiff。
// 0.606 の JPEG 2000 (42-jpx の wrapPdf) とは別に置いた (0.606 が先に載ったら、PDF の書き出しを寄せる)。
// =================================================================================================

/** 包んだ結果 */
export interface TiffPdf {
  pdf: Uint8Array<ArrayBuffer>;
  width: number; height: number;          // 画像の大きさ (orient のときは向きを付けた後)
  pageCount: number; pageIndex: number;
  tags: TiffTags; big: boolean;
  comp: number; photometric: number; bps: number; spp: number;
  ccitt: boolean;                          // 白黒の CCITT (2・3・4)
  tiled: boolean; blocks: number; rowsPerStrip: number;
  blockW: number; blockH: number;          // ストリップ・タイル 1 つの大きさ (画素)
}
export interface TiffPdfOpts {
  orient?: boolean;
  // 【追加 0.687】白黒の CCITT に許す画素数 (既定は自前と同じ TIFF_PIXELS)。原寸の絵を作らずに描く所 (窓で描く主表示・
  // 縮小画像) が上げる。PDFium は CCITT を 1 画素 1 ビットで持つので、5 億画素でも 70 MB ほど。カラーは上げない
  ccittPixels?: number;
  // 【追加 0.688】カラー・灰色・パレットに許す画素数 (既定は TIFF_PIXELS)。窓で描く主表示だけが上げる。PDFium はカラーを
  // 全部 1 画素 4 バイトほどで復号するので、上げる量は呼ぶ側が PC のメモリーで決める (06-preview の TiffPane.colorLimit)
  colorPixels?: number;
}

// ---- BigTIFF の IFD (自前の listPages は BigTIFF を断るので、ここで読む) -------------------------
const TYPE_SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 16: 8, 17: 8, 18: 8 };
function u64(dv: DataView, p: number, le: boolean) {
  const lo = dv.getUint32(p + (le ? 0 : 4), le), hi = dv.getUint32(p + (le ? 4 : 0), le);
  return hi * 4294967296 + lo;   // 2^53 を超える位置はファイルの外なので、下で弾かれる
}
function readBigIfd(dv: DataView, off: number, le: boolean, budget: { left: number }) {
  const tags: TiffTags = {};
  if (off + 8 > dv.byteLength) return { tags, next: 0 };
  const count = u64(dv, off, le);
  let i = 0;
  for (; i < count; i++) {
    const e = off + 8 + i * 20;
    if (e + 20 > dv.byteLength || budget.left <= 0) break;
    budget.left--;
    const tag = dv.getUint16(e, le), type = dv.getUint16(e + 2, le), num = u64(dv, e + 4, le);
    const unit = TYPE_SIZE[type] || 1;
    const p = unit * num > 8 ? u64(dv, e + 12, le) : e + 12;
    const vals: any[] = [];
    if (type === 2) {
      let s = '';
      for (let k = 0; k < num && budget.left > 0; k++, budget.left--) {
        if (p + k >= dv.byteLength) break;
        const c = dv.getUint8(p + k);
        if (c === 0) break;
        s += String.fromCharCode(c);
      }
      vals.push(s);
    } else {
      const limit = Math.max(0, Math.min(num, TIFF_TAG_VALUES, budget.left));
      budget.left -= limit;
      for (let j = 0; j < limit; j++) {
        const q = p + j * unit;
        if (q + unit > dv.byteLength) break;
        switch (type) {
          case 3: vals.push(dv.getUint16(q, le)); break;
          case 4: vals.push(dv.getUint32(q, le)); break;
          case 5: vals.push(dv.getUint32(q, le) / (dv.getUint32(q + 4, le) || 1)); break;
          case 8: vals.push(dv.getInt16(q, le)); break;
          case 9: vals.push(dv.getInt32(q, le)); break;
          case 10: vals.push(dv.getInt32(q, le) / (dv.getInt32(q + 4, le) || 1)); break;
          case 16: case 18: vals.push(u64(dv, q, le)); break;
          case 6: vals.push(dv.getInt8(q)); break;
          default: vals.push(dv.getUint8(q)); break;
        }
      }
    }
    tags[tag] = vals;
  }
  const np = off + 8 + count * 20;
  return { tags, next: np + 8 <= dv.byteLength ? u64(dv, np, le) : 0 };
}
function listBigPages(buffer: ArrayBuffer, le: boolean): TiffPage[] {
  const dv = new DataView(buffer);
  if (dv.byteLength < 16 || dv.getUint16(4, le) !== 8) return [];
  let off = u64(dv, 8, le), guard = 0;
  const pages: TiffPage[] = [], all: TiffPage[] = [], seen = new Set<number>();
  const budget = { left: TIFF_TAG_VALUE_BUDGET };
  while (off > 0 && off < dv.byteLength && guard++ < TIFF_IFD_PAGES && !seen.has(off)) {
    seen.add(off);
    const r = readBigIfd(dv, off, le, budget);
    const w = first(r.tags, 256, 0), h = first(r.tags, 257, 0);
    const page: TiffPage = { tags: r.tags, width: w, height: h, le };
    all.push(page);
    if (w > 0 && h > 0 && !(first(r.tags, 254, 0) & 5)) pages.push(page);   // 【変更 0.860】縮小版 (bit0) に加えて、透明のマスク (bit2) もページに数えない (tiff-decoder と同じ)
    off = r.next;
  }
  return pages.length ? pages : all;
}
function first(tags: TiffTags, tag: number, dflt: number): any {
  const v = tags[tag];
  return v && v.length ? v[0] : dflt;
}

/** ページの一覧 (自前の listPages と同じもの。BigTIFF も読む)。TIFF でなければ例外 */
export function tiffPages(buffer: ArrayBuffer): { pages: TiffPage[]; big: boolean } {
  const dv = new DataView(buffer);
  if (dv.byteLength >= 8) {
    const le = dv.getUint8(0) === 0x49 && dv.getUint8(1) === 0x49;
    const be = dv.getUint8(0) === 0x4D && dv.getUint8(1) === 0x4D;
    if ((le || be) && dv.getUint16(2, le) === 43) return { pages: listBigPages(buffer, le), big: true };
  }
  return { pages: listPages(buffer), big: false };
}

// ---- 包めるかを決める ---------------------------------------------------------------------------
const COMPS = new Set([1, 2, 3, 4, 5, 7, 8, 32946, 32773]);
interface Plan {
  comp: number; photometric: number; bps: number; spp: number; predictor: number;
  colorSpace: string; decode: string; tiled: boolean; bw: number; bh: number; across: number; down: number;
  offsets: number[]; counts: number[];
}
function plan(pg: TiffPage, fileLen: number, ccittPixels: number, colorPixels: number): Plan | null {
  const tags = pg.tags, W = pg.width, H = pg.height;
  const comp = first(tags, 259, 1);
  if (!COMPS.has(comp)) return null;
  const ccitt = comp === 2 || comp === 3 || comp === 4;
  if (!(W > 0 && H > 0) || W * H > Math.max(TIFF_PIXELS, ccitt ? ccittPixels : colorPixels)) return null;   // 【変更 0.687・0.688】
  const photometric = first(tags, 262, ccitt ? 0 : 1);
  const spp = first(tags, 277, 1);
  const bpsArr: number[] = tags[258] && tags[258].length ? tags[258] : [1];
  const bps = bpsArr[0];
  if (bpsArr.some(b => b !== bps) || ![1, 2, 4, 8, 16].includes(bps)) return null;
  if (first(tags, 284, 1) === 2 && spp > 1) return null;   // 面順次
  if (tags[338] && tags[338].length) return null;            // アルファなどの余分なサンプル
  if (first(tags, 266, 1) === 2) return null;                // FillOrder 2 (下位ビットから)
  const predictor = first(tags, 317, 1);
  if (predictor !== 1 && !(predictor === 2 && (comp === 5 || comp === 8 || comp === 32946) && bps >= 8)) return null;
  if (bps === 16 && pg.le && comp !== 1) return null;        // PDF の 16 ビットは上位から。圧縮したものは並べ替えられない
  let colorSpace = '', decode = '';
  if (ccitt) {
    if (spp !== 1 || bps !== 1 || (photometric !== 0 && photometric !== 1)) return null;
    if (comp === 3 && (first(tags, 292, 0) & 2)) return null;   // 非圧縮モード付き
    if (comp === 4 && (first(tags, 293, 0) & 2)) return null;
    colorSpace = '/DeviceGray';
  } else if (comp === 7) {
    if (bps !== 8 || (tags[347] && tags[347].length)) return null;   // JPEGTables 付きは自前 (ブラウザー)
    if (spp === 1 && photometric === 1) colorSpace = '/DeviceGray';
    else if (spp === 3 && (photometric === 2 || photometric === 6)) colorSpace = '/DeviceRGB';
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
  if (comp === 7 && blocks !== 1) return null;   // JPEG は単一ストリップだけ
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
  try { ({ pages, big } = tiffPages(buffer)); } catch (e) { return null; }
  if (!pages.length) return null;
  const index = Math.max(0, Math.min(pages.length - 1, pageIndex | 0));
  const pg = pages[index];
  const u8 = new Uint8Array(buffer);
  const pl = plan(pg, u8.length, (opts && opts.ccittPixels) || TIFF_PIXELS, (opts && opts.colorPixels) || TIFF_PIXELS);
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
  let content = '';
  let names = '';
  const o = opts && opts.orient ? orientMatrix(first(tags, 274, 1), W, H) : null;
  const swap = !!o && first(tags, 274, 1) >= 5;
  const outW = swap ? H : W, outH = swap ? W : H;
  if (o) content += 'q ' + o.join(' ') + ' cm\n';
  for (let i = 0; i < blocks; i++) {
    const x0 = (i % pl.across) * pl.bw, y0 = ((i / pl.across) | 0) * pl.bh;
    const h = pl.tiled ? pl.bh : Math.min(pl.bh, H - y0);
    content += 'q ' + pl.bw + ' 0 0 ' + h + ' ' + x0 + ' ' + (H - y0 - h) + ' cm /I' + i + ' Do Q\n';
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
    const h = pl.tiled ? pl.bh : Math.min(pl.bh, H - y0);
    let data: Uint8Array = u8.subarray(pl.offsets[i], pl.offsets[i] + pl.counts[i]);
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
    } else if (pl.comp === 1) {
      const need = rowBytes * h;
      if (data.length < need || (pl.bps === 16 && pg.le)) {
        const copy = new Uint8Array(need);
        copy.set(data.subarray(0, need));
        if (pl.bps === 16 && pg.le) for (let j = 0; j + 1 < need; j += 2) { const t = copy[j]; copy[j] = copy[j + 1]; copy[j + 1] = t; }
        data = copy;
      }
    }
    obj(firstImg + i, '<< /Type /XObject /Subtype /Image /Width ' + pl.bw + ' /Height ' + h + ' /ColorSpace ' + pl.colorSpace +
      ' /BitsPerComponent ' + pl.bps + pl.decode + (filter ? ' /Filter ' + filter : '') + (parms ? ' /DecodeParms ' + parms : '') +
      ' /Length ' + data.length + ' >>\nstream\n', data, '\nendstream');
  }
  const size = firstImg + blocks;
  const xrefAt = off;
  let tbl = 'xref\n0 ' + size + '\n0000000000 65535 f \n';
  for (let n = 1; n < size; n++) tbl += String(xref[n]).padStart(10, '0') + ' 00000 n \n';
  push(tbl);
  push('trailer\n<< /Size ' + size + ' /Root 1 0 R >>\nstartxref\n' + xrefAt + '\n%%EOF\n');
  const pdf = new Uint8Array(off);
  let p = 0;
  for (const b of parts) { pdf.set(b, p); p += b.length; }
  return {
    pdf, width: outW, height: outH, pageCount: pages.length, pageIndex: index, tags, big,
    comp: pl.comp, photometric: pl.photometric, bps: pl.bps, spp: pl.spp, ccitt,
    tiled: pl.tiled, blocks, rowsPerStrip: pl.tiled ? 0 : pl.bh, blockW: pl.bw, blockH: pl.bh,
  };
}

// 縮めて描くときに PDFium に描かせる倍率。PDFium は部分 (ストリップ・タイル) を 1 枚ずつ画面の画素に合わせて置くので、
// 部分が画面で数画素より薄いと、細い線が消えたり濃くなったりする (0.685 で確かめた: 1 行ストリップを 0.5 倍で描くと、
// 1 画素の線が消えた)。部分が画面で BLOCK_PX 画素以上になる倍率まで上げて描き、残りはキャンバスで縮める。
export const TIFF_PDF_BLOCK_PX = 4;
export function pdfRenderScale(w: Pick<TiffPdf, 'tiled' | 'blockW' | 'blockH'>, scale: number) {
  const b = w.tiled ? Math.min(w.blockW, w.blockH) : w.blockH;
  return Math.min(1, Math.max(scale, TIFF_PDF_BLOCK_PX / Math.max(1, b)));
}

export const TiffPdf = { wrap: wrapTiffPage, pages: tiffPages, _internal: { packBitsForPdf, orientMatrix } };
