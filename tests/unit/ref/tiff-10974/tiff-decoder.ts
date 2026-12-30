// 【試験のため 0.10974】0.10973 の src/tiff/tiff-decoder.ts の写し (IFD・ページの一覧 readIfd・readBigIfd・listPages は 0.10974 で rust/kernels の tiff_ifd.rs に移した)。比べるのは tests/unit/wasm-kernels-10974.test.ts
import { FormatError, UserError, errName } from '../../../../src/common/errors';   // 【追加 0.567】
import { TIFF_DECODE_BYTES, TIFF_IFD_PAGES, TIFF_LZW_CODES, TIFF_PIXELS, TIFF_REDUCE_PIXELS, TIFF_TAG_VALUES, TIFF_TAG_VALUE_BUDGET } from '../../../../src/common/limits';   // 【変更 0.516】上限は台帳から
import { takeResult, withKernels } from '../../../../src/common/wasm/kernels';   // 【追加 0.1598】CCITT・LZW の展開
import type { KernelsExports, Placed } from '../../../../src/common/wasm/kernels';   // 【追加 0.6345】色の変換
import { decodeJpeg } from '../../../../src/common/jpeg-decode';   // 【追加 0.7972】ブラウザーが読めない JPEG (12 ビット・可逆・算術符号・印の無い CMYK)
import { jxlDecodeWith, JxlTrap, type JxlMod } from '../../../../src/common/jxl-core';   // 【追加 0.8521】JPEG XL 圧縮 (50002・52546)

/* =====================================================================================
 TiffDecoder — 電子成果品ビューワ内蔵 TIFF デコーダ (外部ライブラリ不要)

 対応:
   ・バイト順 II / MM、マルチページ(IFDチェーン)、SubIFD(縮小版)の除外
   ・圧縮 1(無圧縮) / 2(CCITT modified Huffman) / 3(CCITT G3 T.4)
           / 4(CCITT G4 T.6) / 5(LZW) / 7(JPEG) / 8,32946(Deflate) / 32773(PackBits)
   ・PhotometricInterpretation 0(WhiteIsZero) / 1(BlackIsZero) / 2(RGB)
           / 3(Palette) / 5(CMYK)
   ・BitsPerSample 1 / 2 / 4 / 8 / 16、SamplesPerPixel 1 / 3 / 4
   ・PlanarConfiguration 1(chunky) / 2(planar)
   ・ストリップ配置・タイル配置、Predictor 2(水平差分)、FillOrder 2(LSB first)

 電子納品の図面ラスタは CCITT G4 の白黒が圧倒的に多いため、G4 を最優先で
 実装・検証している。
 ===================================================================================== */
// 【変更 0.295】即時実行関数 (self.TiffDecoder を作る) をやめ、TiffDecoder を export するモジュールにした。

/** IFD のタグ → 値の並び (数。ASCII (型 2) だけは文字列 1 つ) */
export type TiffTags = Record<number, any[]>;   // 【変更 0.685】export (tiff-pdf が使う)
export interface TiffPage {
  tags: TiffTags; width: number; height: number; le: boolean;
  // 【追加 0.7971】このページの縮小版 (GDAL・COG の概観 (overview)、SubIFDs) と透明のマスク (GDAL の内部マスク)。
  // ページの後ろに続く NewSubfileType が 1 (縮小版)・4 (マスク)・5 (縮小版のマスク) の IFD と、SubIFDs (330) の指す IFD を、
  // 前のページに付ける (GDAL の GTiff・geotiff.js・libvips と同じ読み方)。ページとしては数えない (今までどおり)
  ovr?: TiffPage[]; masks?: TiffPage[];
}


// ---- CCITT (MH・G3・G4) ---------------------------------------------------------
// 【変更 0.1598】展開は rust/kernels (WebAssembly) の ccitt で行う。0.1597 までの TypeScript (ビットリーダ・符号表・1 次元と 2 次元の
// 行・非圧縮モード・EOL の読み飛ばし) をそのまま写したので、変化点も壊れたデータでの止まり方も同じ
// (試験 wasm-kernels-1598 が tests/unit/ref/tiff-ccitt-ts.ts と比べる)。行ごとの変化点を受け取り、絵を作るのは今までどおりここ。
// 変化点リスト(cur)から 1 行分の 0/1 画素を書き出す
function fillRow(rowBuf: Uint8Array, changes: ArrayLike<number>, width: number) {
  let color = 0, pos = 0;
  for (let i = 0; i < changes.length && pos < width; i++) {
    const end = Math.min(changes[i], width);
    if (color) { for (let x = pos; x < end; x++) rowBuf[x] = 1; }
    pos = end;
    color ^= 1;
  }
  if (color) { for (let x2 = pos; x2 < width; x2++) rowBuf[x2] = 1; }
}

/**
 * CCITT G3/G4 を 1bpp の Uint8Array(0=白,1=黒) に展開する。
 * mode: 2 = modified Huffman, 3 = G3, 4 = G4
 * 【変更 0.986】onRow を渡すと、1 画素 1 バイトの絵 (width × height バイト) を作らず、行ごとに変化点の並び (fillRow と同じ形) を渡す。
 * 返すのは空の配列
 */
function decodeCCITT(u8: Uint8Array, width: number, height: number, mode: number, t4options: number, byteAlign: boolean, onRow?: (y: number, changes: Int32Array) => void) {
  const rows = withKernels((k, put) => {
    const d = put(u8);
    const n = k.ccitt(d.ptr, d.len, width, height, mode, t4options, byteAlign ? 1 : 0);
    return { n, all: new Int32Array(takeResult(k).buffer) };
  });
  const out = new Uint8Array(onRow ? 0 : width * height);
  for (let y = 0, p = 0; y < rows.n; y++) {
    const c = rows.all[p], changes = rows.all.subarray(p + 1, p + 1 + c);
    if (onRow) onRow(y, changes); else fillRow(out.subarray(y * width, (y + 1) * width), changes, width);
    p += 1 + c;
  }
  return out;
}

// ---- PackBits -------------------------------------------------------------------
// 【変更 0.6342】展開は rust/kernels (WebAssembly) の packbits で行う (0.6341 までの TypeScript をそのまま写した。128 は何もしない、
//   入力が途中で終わった所は 0 のまま)。TS より約 2 倍速い (reports/WASM化の再検討3_6341.md)
function decodePackBits(u8: Uint8Array, expected: number) {
  return withKernels((k, put) => { const d = put(u8); k.packbits(d.ptr, d.len, expected); return takeResult(k); });
}

// ---- LZW (TIFF 版: MSB first, early change) --------------------------------------
// 【変更 0.1598】展開は rust/kernels (WebAssembly) の lzw で行う (0.639〜0.1597 の TypeScript をそのまま写した。符号長の伸ばし方・
// 古い形 (compat、TIFF 5.0 より前の書き手)・壊れたデータでの止まり方も同じ)
function decodeLZW(u8: Uint8Array, expected: number, compat = false) {
  return withKernels((k, put) => { const d = put(u8); k.lzw(d.ptr, d.len, expected, compat ? 1 : 0, TIFF_LZW_CODES); return takeResult(k); });
}

// ThunderScan 圧縮 (4 ビット) を解く
// 【変更 0.6931】展開は rust/kernels (tiff_page.rs の thunder・next2)。ページの復号では tiff_block の中で呼ぶ。ここは試験のための入口
// 【追加 0.6931】ThunderScan は 4 ビット、NeXT は 2 ビットのものだけ読める (ページの復号と試験の入口の両方が確かめる)
function codecBits(comp: number, bps: number) {
  if (comp === 32809 && bps !== 4) throw new UserError('ThunderScan 圧縮の TIFF は 4 ビットのものだけ読めます (' + bps + ' ビット)。');
  if (comp === 32766 && bps !== 2) throw new UserError('NeXT 圧縮の TIFF は 2 ビットのものだけ読めます (' + bps + ' ビット)。');
}
function decodeThunder(u8: Uint8Array, w: number, h: number, bps: number) {
  codecBits(32809, bps);
  return withKernels((k, put) => { const d = put(u8); k.tiff_thunder(d.ptr, d.len, w, h); return takeResult(k); });
}

// 【追加 0.975】NeXT 2 ビット (32766)。行の頭の 1 バイトが 0 = 行をそのまま、0x40 = 位置 (2 バイト)・長さ (2 バイト) の後に一部分だけ、
// それ以外 = 「上 2 ビットが色・下 6 ビットが数」の連続を行が埋まるまで。行は白 (値 3) から始める (libtiff の tif_next.c と同じ)
function decodeNext(u8: Uint8Array, w: number, h: number, bps: number) {
  codecBits(32766, bps);
  return withKernels((k, put) => { const d = put(u8); k.tiff_next(d.ptr, d.len, w, h); return takeResult(k); });
}
// ---- Deflate --------------------------------------------------------------------
async function inflate(u8: Uint8Array, limit: number) {
  // 【修正 0.185】limit (このブロックに要る大きさ) を超えて展開しない (圧縮爆弾対策)
  if (!(limit > 0)) limit = MAX_DECODE_BYTES;
  if (typeof DecompressionStream === 'undefined') {
    throw new UserError('この環境では Deflate 圧縮の TIFF を展開できません。');
  }
  const tryOne = async (fmt: CompressionFormat) => {
    const ds = new DecompressionStream(fmt);
    const w = ds.writable.getWriter();
    w.write(u8 as Uint8Array<ArrayBuffer>).catch(() => {}); w.close().catch(() => {});
    let chunks = [], r = ds.readable.getReader(), len = 0;
    for (;;) {
      // 【修正 0.506】途中で切れたストリームは、読めた分を返す (LZW・PackBits と同じ。0.503 まではページ全体が失敗した)
      let s;
      try { s = await r.read(); } catch (e) { if (len > 0) break; throw e; }
      if (s.done) break;
      chunks.push(s.value); len += s.value.length;
      if (len >= limit) { try { await r.cancel(); } catch {} break; }
    }
    len = Math.min(len, limit);
    let out = new Uint8Array(len), off = 0;
    for (let ci = 0; ci < chunks.length && off < len; ci++) {
      const c = chunks[ci], k = Math.min(c.length, len - off);
      out.set(k === c.length ? c : c.subarray(0, k), off); off += k;
    }
    return out;
  };
  // 【修正 0.874】(0.848 のレビュー D7) どちらの形でも先頭から展開できないときは、ファイルの壊れとして伝える。0.873 までは
  // DecompressionStream の TypeError がそのまま出て、「ビューワの不具合かもしれません」と出ていた
  try { return await tryOne('deflate'); }
  catch {
    try { return await tryOne('deflate-raw'); }
    catch (e2) { throw new FormatError('Deflate 圧縮のデータが壊れているため、展開できませんでした。', { cause: e2 }); }
  }
}

// ---- FillOrder 2 (LSB first) のためのビット反転 -----------------------------------
// 【変更 0.6931】rust/kernels の tiff_reverse で行う (Deflate の前だけ。ほかの圧縮は tiff_block の中で反転する)
function reverseBits(u8: Uint8Array) {
  return withKernels((k, put) => { const d = put(u8); k.tiff_reverse(d.ptr, d.len); return takeResult(k); });
}
// ---- IFD 解析 --------------------------------------------------------------------
// 【変更 0.975】型 13 (IFD。TIFF Technical Note 1 の SubIFDs など、LONG と同じ 4 バイト) を足した。0.974 までは 1 バイトと数え、
// 値の置き場 (項目の中か外か) を取り違えていた
const TYPE_SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 13: 4 };

/** 【追加 0.1124】埋め込みの ICC (InterColorProfile)。tags[ICC_TAG] は値でなく [ファイルの中の位置, バイト数] */
export const ICC_TAG = 34675;
// budget: 1 つのファイルで読む値の数の残り (【追加 0.185】listPages が全 IFD で共有する)。
// 0.184 は 1 項目あたり 10 万個までの上限しか無く、全項目が同じ場所を指す細工した
// 100 KB ほどのファイルで、何十秒も止まり何 GB も使った。
function readIfd(dv: DataView, off: number, le: boolean, budget?: { left: number }): { tags: TiffTags; next: number } {
  budget = budget || { left: TIFF_TAG_VALUE_BUDGET };
  // 【バグ修正】count・エントリ・次IFDオフセットはすべてファイル由来の値で、
  // 壊れた/末尾を切り詰めたTIFFでは実際のバッファ長を超えうる。以前は
  // 数値型(ASCII以外)の読み取りだけ dv.byteLength と突き合わせていたが、
  // ASCII(type===2)の読み取りとエントリ自体の読み取りには無く、
  // DataView の getUint8/getUint16/getUint32 は範囲外だと例外を投げるため
  // 未捕捉の RangeError になりうる。他の箇所と同じく、範囲外なら
  // 静かに打ち切る方針に揃える。
  if (off + 2 > dv.byteLength) return { tags: {}, next: 0 };
  const count = dv.getUint16(off, le);
  const tags: TiffTags = {};
  for (let i = 0; i < count; i++) {
    const e = off + 2 + i * 12;
    if (e + 12 > dv.byteLength) break;
    // 【修正 0.209】項目の数も予算から引く (重なった IFD を何千もつないだファイルで、数十秒止まっていた)
    if (budget.left <= 0) break;
    budget.left--;
    const tag = dv.getUint16(e, le);
    const type = dv.getUint16(e + 2, le);
    const num = dv.getUint32(e + 4, le);
    const size = (TYPE_SIZE[type] || 1) * num;
    const p = (size > 4) ? dv.getUint32(e + 8, le) : (e + 8);
    let vals = [];
    // 【追加 0.1124】ICC (InterColorProfile、34675) は値を読まず、[位置, バイト数] だけを覚える (数百 KB あり、値の数の上限で切れる)。
    // 読むのは PDF に包むとき (tiff-pdf の iccOf) だけ
    if (tag === ICC_TAG) { tags[tag] = [p, num]; continue; }
    if (type === 2) {
      let s = '';
      for (let k = 0; k < num && budget.left > 0; k++, budget.left--) {
        if (p + k >= dv.byteLength) break;
        const c = dv.getUint8(p + k);
        if (c === 0) break;
        s += String.fromCharCode(c);
      }
      vals = [s];
    } else {
      const limit = Math.max(0, Math.min(num, TIFF_TAG_VALUES, budget.left));
      budget.left -= limit;
      for (let j = 0; j < limit; j++) {
        const q = p + j * (TYPE_SIZE[type] || 1);
        if (q + (TYPE_SIZE[type] || 1) > dv.byteLength) break;
        switch (type) {
          case 1: case 7: vals.push(dv.getUint8(q)); break;
          case 3: vals.push(dv.getUint16(q, le)); break;
          case 4: case 13: vals.push(dv.getUint32(q, le)); break;   // 【変更 0.975】13 (IFD)
          case 5: vals.push(dv.getUint32(q, le) / (dv.getUint32(q + 4, le) || 1)); break;
          case 6: vals.push(dv.getInt8(q)); break;
          case 8: vals.push(dv.getInt16(q, le)); break;
          case 9: vals.push(dv.getInt32(q, le)); break;
          case 10: vals.push(dv.getInt32(q, le) / (dv.getInt32(q + 4, le) || 1)); break;
          case 11: vals.push(dv.getFloat32(q, le)); break;   // 【追加 0.766】SMinSampleValue などの浮動小数点
          case 12: vals.push(dv.getFloat64(q, le)); break;
          default: vals.push(dv.getUint8(q)); break;
        }
      }
    }
    tags[tag] = vals;
  }
  const nextOffPos = off + 2 + count * 12;
  const nextOff = (nextOffPos + 4 <= dv.byteLength) ? dv.getUint32(nextOffPos, le) : 0;
  return { tags: tags, next: nextOff };
}

// IFD タグの「最初の 1 個」を取り出す小さな補助。
// TIFF のタグ値は常に配列 (要素数 1 のことが多い) だが、単一値として
// 使いたい場所が多く、その都度書き下すと読みにくい。名前の t1 は
// 「tag の 1 個目」の意。
function t1(tags: TiffTags, tag: number, dflt: number | null): any {   // 値は数 (ASCII のタグは文字列)
  const v = tags[tag];
  return (v?.length) ? v[0] : dflt;
}

// ---- BigTIFF の IFD -----------------------------------------------------------------------------
// 【変更 0.870】0.685 で PDF に包む関数 (tiff-pdf.ts) に書いたものを、ここに移して共通にした。0.869 までは自前は BigTIFF を
// 「BigTIFF形式には対応していません」と断っていた (GIS の標高データなど、BigTIFF の浮動小数点が開けなかった)。
// 64 ビットの位置・個数を読む。上限 (値の数・IFD の数・画素数・展開の大きさ) は普通の TIFF と同じ
const BIG_TYPE_SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 13: 4, 16: 8, 17: 8, 18: 8 };   // 【変更 0.975】13 (IFD)
function u64(dv: DataView, p: number, le: boolean) {
  const lo = dv.getUint32(p + (le ? 0 : 4), le), hi = dv.getUint32(p + (le ? 4 : 0), le);
  return hi * 4294967296 + lo;   // 2^53 を超える位置はファイルの外なので、下で弾かれる
}
// BigTIFF の IFD (8 バイトの数と位置) を読む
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
    const unit = BIG_TYPE_SIZE[type] || 1;
    const p = unit * num > 8 ? u64(dv, e + 12, le) : e + 12;
    const vals: any[] = [];
    if (tag === ICC_TAG) { tags[tag] = [p, num]; continue; }   // 【追加 0.1124】readIfd と同じ (位置とバイト数だけ)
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
          case 4: case 13: vals.push(dv.getUint32(q, le)); break;
          case 5: vals.push(dv.getUint32(q, le) / (dv.getUint32(q + 4, le) || 1)); break;
          case 8: vals.push(dv.getInt16(q, le)); break;
          case 9: vals.push(dv.getInt32(q, le)); break;
          case 10: vals.push(dv.getInt32(q, le) / (dv.getInt32(q + 4, le) || 1)); break;
          case 11: vals.push(dv.getFloat32(q, le)); break;
          case 12: vals.push(dv.getFloat64(q, le)); break;
          case 16: case 18: vals.push(u64(dv, q, le)); break;
          case 17: vals.push(Number(dv.getBigInt64(q, le))); break;   // 【追加 0.975】SLONG8 (0.974 までは 1 バイト目だけを読んでいた)
          case 1: case 7: vals.push(dv.getUint8(q)); break;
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
// 【追加 0.7971】縮小版・マスクの IFD を前のページに付ける (ページに数えないもの)。寸法の無いものは付けない
function attachSub(last: TiffPage | null, page: TiffPage) {
  if (!last || !(page.width > 0 && page.height > 0)) return;
  const sub = t1(page.tags, 254, 0);
  if (sub & 4) (last.masks ??= []).push(page);
  else if ((sub & 1) || t1(page.tags, 255, 1) === 2) (last.ovr ??= []).push(page);
}
// 【追加 0.7971】SubIFDs (330。TIFF Technical Note 1。Photoshop・DNG・OME-TIFF などが縮小版を置く) の IFD を読んで付ける (16 個まで)
function attachSubIfds(dv: DataView, page: TiffPage, le: boolean, big: boolean, budget: { left: number }, seen: Set<number>) {
  const subs: number[] | undefined = page.tags[330];
  if (!subs?.length) return;
  for (const so of subs.slice(0, 16)) {
    if (!(so > 0 && so < dv.byteLength) || seen.has(so)) continue;
    seen.add(so);
    try {
      const r = big ? readBigIfd(dv, so, le, budget) : readIfd(dv, so, le, budget);
      const w = t1(r.tags, 256, 0), h = t1(r.tags, 257, 0);
      const sp: TiffPage = { tags: r.tags, width: w, height: h, le };
      if (!(w > 0 && h > 0)) continue;
      if (t1(r.tags, 254, 0) & 4) (page.masks ??= []).push(sp); else (page.ovr ??= []).push(sp);
    } catch { /* 壊れた SubIFD は使わない */ }
  }
}
// BigTIFF のページの一覧を作る (同じ IFD を 2 度たどらない)
function listBigPages(buffer: ArrayBuffer, le: boolean): TiffPage[] {
  const dv = new DataView(buffer);
  if (dv.byteLength < 16 || dv.getUint16(4, le) !== 8) return [];
  let off = u64(dv, 8, le), guard = 0;
  const pages: TiffPage[] = [], all: TiffPage[] = [], seen = new Set<number>();
  const budget = { left: TIFF_TAG_VALUE_BUDGET };
  while (off > 0 && off < dv.byteLength && guard++ < TIFF_IFD_PAGES && !seen.has(off)) {
    seen.add(off);
    const r = readBigIfd(dv, off, le, budget);
    const w = t1(r.tags, 256, 0), h = t1(r.tags, 257, 0);
    const page: TiffPage = { tags: r.tags, width: w, height: h, le };
    all.push(page);
    if (w > 0 && h > 0 && !(t1(r.tags, 254, 0) & 5) && t1(r.tags, 255, 1) !== 2) { pages.push(page); attachSubIfds(dv, page, le, true, budget, seen); }   // 【変更 0.870】0.860 と同じく、縮小版 (bit0) と透明のマスク (bit2) はページに数えない
    else attachSub(pages.length ? pages[pages.length - 1] : null, page);   // 【追加 0.7971】
    off = r.next;
  }
  // 【修正 0.3541】全部が縮小版のときも、寸法 0 の IFD は除いて返す (残らなければ今までどおり全部)。0.3540 までは先頭が 0×0 だと、後ろに正しい
  // 縮小版があっても「画像サイズが不正です」で開けなかった (0.418 のレビューの T5)
  const sized = all.filter(p => p.width > 0 && p.height > 0);
  return pages.length ? pages : (sized.length ? sized : all);
}

/** ページ(IFD)の一覧を返す。SubIFD(縮小版)は除外する。 */
function listPages(buffer: ArrayBuffer) {
  const dv = new DataView(buffer);
  if (dv.byteLength < 8) throw new FormatError('TIFFとして短すぎます。');
  const b0 = dv.getUint8(0), b1 = dv.getUint8(1);
  let le;
  if (b0 === 0x49 && b1 === 0x49) le = true;
  else if (b0 === 0x4D && b1 === 0x4D) le = false;
  else throw new FormatError('TIFFのバイト順マーク(II/MM)がありません。');
  const magic = dv.getUint16(2, le);
  if (magic === 43) return listBigPages(buffer, le);   // 【変更 0.870】BigTIFF も読む (0.869 までは断っていた)
  if (magic !== 42) throw new FormatError('TIFFのマジックナンバーが不正です。');

  let off = dv.getUint32(4, le);
  let pages: TiffPage[] = [], all: TiffPage[] = [], guard = 0;
  const seen: Record<number, boolean> = {};
  const seenSet = new Set<number>();   // 【追加 0.7971】SubIFDs で読んだ位置
  const budget = { left: TIFF_TAG_VALUE_BUDGET };
  while (off > 0 && off < dv.byteLength && guard++ < TIFF_IFD_PAGES && !seen[off]) {
    seen[off] = true;
    const r = readIfd(dv, off, le, budget);
    const w = t1(r.tags, 256, 0), h = t1(r.tags, 257, 0);
    const sub = t1(r.tags, 254, 0);
    const page: TiffPage = { tags: r.tags, width: w, height: h, le: le };
    all.push(page);
    // 【変更 0.975】古い SubfileType (255) が 2 (縮小版) のものもページに数えない (TIFF 6.0 の 8 章。0.974 までは NewSubfileType だけを見ていた)
    if (w > 0 && h > 0 && !(sub & 1) && !(sub & 4) && t1(r.tags, 255, 1) !== 2) { pages.push(page); attachSubIfds(dv, page, le, false, budget, seenSet); }   // 【変更 0.860】透明のマスク (bit2) もページに数えない (0.680 のレビュー 680-052)
    else attachSub(pages.length ? pages[pages.length - 1] : null, page);   // 【追加 0.7971】
    off = r.next;
  }
  // 【修正 0.3541】全部が縮小版のときも、寸法 0 の IFD は除いて返す (残らなければ今までどおり全部)。0.3540 までは先頭が 0×0 だと、後ろに正しい
  // 縮小版があっても「画像サイズが不正です」で開けなかった (0.418 のレビューの T5)
  const sized = all.filter(p => p.width > 0 && p.height > 0);
  return pages.length ? pages : (sized.length ? sized : all);
}

// TIFF の Predictor=2 (水平差分) を元に戻す。
//
// 圧縮率を上げるため、画素値をそのままではなく「左隣との差」で
// 格納していることがある。復号後にここで左隣を足し戻さないと、
// 右へ行くほど階調が崩れた画像になる。
// predictor が 2 以外 (1 = 差分なし) なら何もしない。
// spp は 1 画素あたりのサンプル数 (RGB なら 3)。同じ色成分どうしで
// 差分を取るので、spp 個ぶん手前の値を足す。
// 【修正 0.191】0.190 までは 8 ビットのときしか差分を戻しておらず、16 ビットの
// 灰色や RGB (Deflate・LZW + Predictor 2) で、右へ行くほど値が崩れていた。
// 16・32 ビットは 1 サンプルを複数バイトで持つので、ファイルのバイト順 (le) で
// 値に組み立ててから足し、同じ順で書き戻す。桁あふれは切り捨てる (仕様どおり)。
// 【変更 0.6342】戻すのは rust/kernels (WebAssembly) の predictor2 で行う (0.6341 までの TypeScript をそのまま写した。bytes をその場で書き換える
//   のも同じ)。8・16・32・64 ビット以外は何もしない (それ以外は predictorOdd)。TS より約 1.5 倍速い (reports/WASM化の再検討3_6341.md)
function applyPredictor(bytes: Uint8Array, predictor: number, width: number, spp: number, bps: number, le: boolean) {
  if (predictor !== 2 || !(bps === 8 || bps === 16 || bps === 32 || bps === 64) || !bytes.length) return bytes;
  withKernels((k, put) => {
    const d = put(bytes);
    k.predictor2(d.ptr, d.len, width, spp, bps, le ? 1 : 0);
    bytes.set(new Uint8Array(k.memory.buffer, d.ptr, d.len));
  });
  return bytes;
}

// =================================================================================================
// 【追加 0.766】TIFF 6.0 の、これまで黒く化けたり形が崩れたりしたもの (規格どおりに自分で書いた。参考にした tiff6.js の
// 正解の見本 (tests/fixtures/tiff6) と照らして確かめてある)
//   ・32・64 ビット、符号つき整数、浮動小数点 (SampleFormat 339)。SMinSampleValue・SMaxSampleValue (340・341) が
//     あればその範囲、無ければ整数は型の範囲、浮動小数点は 0〜1 を 0〜255 にする (wideReader)
//   ・浮動小数点の差分 (Predictor 3。バイトを上位から順に平面に並べ替えてから、横の差分をとった形。floatPredictor)
//   ・YCbCr (Photometric 6、JPEG 以外)。間引き (530)・係数 (529)・黒白の基準 (532) を見る (yccToRgb)
//   ・CIELab (Photometric 8、8 ビット)。D50 の白から、Bradford で合わせた sRGB にする (labToRgb)
//   ・向き (Orientation 274) の 8 通りを出力に付ける。5〜8 は幅と高さが入れ替わる (orientResult)
// 対応できない組み合わせは、黒く出さずに理由つきで断る (UserError)。
// =================================================================================================

// YCbCr (8 ビット) の 1 画素を RGB にする。係数 (529) と黒白の基準 (532) は規格の既定を使える
function yccConverter(tags: TiffTags) {
  const co = tags[529] && tags[529].length >= 3 ? tags[529] : [0.299, 0.587, 0.114];
  const rbw = tags[532] && tags[532].length >= 6 ? tags[532] : [0, 255, 128, 255, 128, 255];
  const lr = co[0], lg = co[1], lb = co[2];
  const code = (c: number, rb: number, rw: number, cr: number) => rw !== rb ? (c - rb) * cr / (rw - rb) : 0;
  const clamp = (v: number) => { v = Math.round(v); return v < 0 ? 0 : v > 255 ? 255 : v; };
  return (Y: number, Cb: number, Cr: number, out: Uint8Array, o: number) => {
    const y = code(Y, rbw[0], rbw[1], 255), cb = code(Cb, rbw[2], rbw[3], 127), cr = code(Cr, rbw[4], rbw[5], 127);
    const r = y + cr * (2 - 2 * lr), b = y + cb * (2 - 2 * lb);
    const g = lg ? (y - lb * b - lr * r) / lg : y;
    out[o] = clamp(r); out[o + 1] = clamp(g); out[o + 2] = clamp(b);
  };
}

// 【追加 0.6931】yccConverter と同じ係数を、rust/kernels (tiff_block・tiff_ycc_merge) に渡す 13 個の数にする:
//   lr・lg・lb、lg が真か、黒白の基準 6 つ、「白 ≠ 黒」の 3 つ (JS の !== で比べた結果)
function yccParams(tags: TiffTags) {
  const co = tags[529] && tags[529].length >= 3 ? tags[529] : [0.299, 0.587, 0.114];
  const rbw = tags[532] && tags[532].length >= 6 ? tags[532] : [0, 255, 128, 255, 128, 255];
  return new Float64Array([Number(co[0]), Number(co[1]), Number(co[2]), co[1] ? 1 : 0, ...rbw.slice(0, 6).map(Number),
    rbw[1] !== rbw[0] ? 1 : 0, rbw[3] !== rbw[2] ? 1 : 0, rbw[5] !== rbw[4] ? 1 : 0]);
}

// 向き (Orientation 274) を出力に付ける。1 はそのまま。5〜8 は幅と高さを入れ替える (tiff-pdf の orientMatrix と同じ向き)
// 【変更 0.6931】画素の並べ替えは rust/kernels の tiff_orient (0.6930 までの TypeScript をそのまま写した)。元の絵を行の帯で区切って渡し、
//   帯が行き先で占める長方形を行ごとに写す
function orientResult<T extends { width: number; height: number; rgba: Uint8Array }>(r: T, tags: TiffTags): T {
  const o = t1(tags, 274, 1);
  if (!(o >= 2 && o <= 8)) return r;
  const W = r.width, H = r.height, src = r.rgba;
  const swap = o >= 5, OW = swap ? H : W, OH = swap ? W : H;
  const out = new Uint8Array(src.length);
  const band = Math.max(1, Math.floor((2 << 20) / Math.max(1, W)));
  for (let y0 = 0; y0 < H; y0 += band) {
    const rows = Math.min(band, H - y0);
    // 帯 (元の行 y0〜y0+rows) が行き先で占める長方形: 左 X0・幅 RW・上 Y0・高さ RH
    const X0 = o === 5 || o === 8 ? y0 : o >= 6 ? H - y0 - rows : 0, RW = swap ? rows : W;
    const Y0 = o === 3 || o === 4 ? H - y0 - rows : o === 2 ? y0 : 0, RH = swap ? W : rows;
    withKernels((k, put) => {
      const d = put(src.subarray(y0 * W * 4, (y0 + rows) * W * 4));
      k.tiff_orient(d.ptr, W, H, y0, rows, o);
      const res = new Uint8Array(k.memory.buffer, k.result_ptr() >>> 0, k.result_len() >>> 0);
      for (let rr = 0; rr < RH; rr++) out.set(res.subarray(rr * RW * 4, (rr + 1) * RW * 4), ((Y0 + rr) * OW + X0) * 4);
      k.result_clear();
    });
  }
  r.width = OW; r.height = OH; r.rgba = out;
  return r;
}
// ---- 本体 -------------------------------------------------------------------------
// 【追加 0.131】展開バッファの上限。細工された TIFF に数百MB〜数GBの確保を
// 試みさせられるのを防ぐ。ページ全体(width×height×SamplesPerPixel)と
// ブロック単位(タイル/ストリップ)の両方で同じ値を使う。
// 現実の上限との関係: 画素数の上限は 120e6 なので、RGBA(4サンプル)の
// 最大構成でも 480MB でこの値に収まる。
const MAX_DECODE_BYTES = TIFF_DECODE_BYTES;
/**
 * pageIndex ページ目を RGBA に展開する。
 * @returns {Promise<{width:number,height:number,rgba:Uint8Array,pageCount:number,pageIndex:number,info:object}>}
 */
// 【変更 0.871】opts.maxOut を渡すと、画素数がそれを超えるときは、展開しながら k 画素ごとに 1 画素だけ拾って (間引いて)
// 縮めた絵を返す (k は整数。返す絵は maxOut 画素以下)。1.2 億画素 (TIFF_PIXELS) を超えて PDFium で描けないもの
// (浮動小数点・リトルエンディアン 16 ビットで圧縮ありなど) を、原寸の絵を作らずに出すため。info に原寸 (fullWidth・
// fullHeight) と縮めた割合 (reducedBy) を入れる。JPEG 圧縮のものは間引けないので断る
// 【追加 0.7971】opts.fitPx (縮小画像の一辺) を渡すと、ページに縮小版 (概観) があれば、その大きさを満たす最も小さい縮小版を読む。
//   間引くとき (maxOut) も、maxOut に収まる最も大きい縮小版があれば、それを読む (JPEG も縮めて出せる)。info に原寸と割合を入れる
async function decode(buffer: ArrayBuffer, pageIndex: number, opts?: { maxOut?: number; fitPx?: number }) {
  const pages = listPages(buffer);
  if (!pages.length) throw new FormatError('TIFFのページ(IFD)が見つかりません。');
  pageIndex = Math.max(0, Math.min(pages.length - 1, pageIndex | 0));
  const full = pages[pageIndex];
  const ov = pickOverview(full, opts?.fitPx || 0, opts?.maxOut || 0);
  const r = await decodeIfd(buffer, ov || full, pages.length, pageIndex, opts?.maxOut ? { maxOut: opts.maxOut } : undefined);
  await applyMask(buffer, full, ov || full, r, opts?.maxOut || 0);   // 【追加 0.7973】
  if (ov && r.info) {
    const sw = t1(full.tags, 274, 1) >= 5;
    r.info.fullWidth = sw ? full.height : full.width; r.info.fullHeight = sw ? full.width : full.height;
    r.info.reducedBy = Math.max(2, Math.round(full.width / Math.max(1, r.info.reducedBy > 1 ? ov.width / r.info.reducedBy : ov.width)));
    r.info.overview = true;
  }
  return r;
}

/**
 * 【追加 0.7973】読んだ絵 (ページか縮小版) と同じ大きさの透明のマスク (GDAL の内部マスク。NewSubfileType 4・5、PhotometricInterpretation 4。
 * GDAL_TIFF_INTERNAL_MASK で書く。値 1 が見える所) があれば、それを読んで RGBA の透明度にする (GDAL・QGIS と同じく、写真の無い所を透かす)。
 * 航空写真・オルソ画像の JPEG は、写真の無い所が真っ黒にならず (JPEG の 0 はにじむ)、マスクで透かす作りが多い。読めないマスクは使わない
 */
export function maskFor(full: TiffPage, img: TiffPage): TiffPage | null {
  const m = full.masks?.find(k => k.width === img.width && k.height === img.height && t1(k.tags, 277, 1) === 1 && (t1(k.tags, 258, 1) === 1 || t1(k.tags, 258, 1) === 8));
  if (!m) return null;
  // 1 ビット・8 ビットの灰色 (BlackIsZero) として読む。向きは本体の値を写す
  const tags: TiffTags = { ...m.tags, 262: [1] };
  if (img.tags[274]) tags[274] = img.tags[274];
  return { ...m, tags };
}
async function applyMask(buffer: ArrayBuffer, full: TiffPage, img: TiffPage, r: { width: number; height: number; rgba: Uint8Array }, maxOut: number) {
  const m = maskFor(full, img);
  if (!m) return;
  let mr;
  try { mr = await decodeIfd(buffer, m, 1, 0, maxOut ? { maxOut } : undefined); } catch { return; }
  if (mr.width !== r.width || mr.height !== r.height) return;
  const a = r.rgba, b = mr.rgba;
  for (let i = 3; i < a.length; i += 4) if (b[i - 3] < a[i]) a[i] = b[i - 3];
}

/**
 * 【追加 0.7971】ページの縮小版 (概観) から読むものを選ぶ。無ければ null。
 *   ・fitPx > 0 (縮小画像): 原寸を fitPx に収めた大きさ以上で、最も小さいもの (GDAL の「最も合う概観」、geotiff.js の readRasters の width/height と同じ考え)。
 *   ・maxOut > 0 (原寸が maxOut を超えて間引くとき): maxOut に収まる中で最も大きいもの。
 * 色の形式 (Photometric・SamplesPerPixel・BitsPerSample) が本体と違う縮小版は使わない。向き (274) は本体の値を写す
 */
export function pickOverview(pg: TiffPage, fitPx: number, maxOut: number): TiffPage | null {
  if (!pg.ovr?.length) return null;
  const same = (a: TiffPage) => [262, 277, 258, 339].every(k => String(pg.tags[k] ?? '') === String(a.tags[k] ?? ''));
  const cands = pg.ovr.filter(o => o.width > 0 && o.height > 0 && o.width < pg.width && o.height < pg.height && same(o));
  let best: TiffPage | null = null;
  if (fitPx > 0) {
    const s = Math.min(1, fitPx / pg.width, fitPx / pg.height);
    const nw = Math.round(pg.width * s), nh = Math.round(pg.height * s);
    for (const o of cands) if (o.width >= nw && o.height >= nh && (!best || o.width < best.width)) best = o;
  }
  if (!best && maxOut > 0 && pg.width * pg.height > maxOut) {
    for (const o of cands) if (o.width * o.height <= maxOut && (!best || o.width > best.width)) best = o;
  }
  if (!best) return null;
  return pg.tags[274] && !best.tags[274] ? { ...best, tags: { ...best.tags, 274: pg.tags[274] } } : best;
}

async function decodeIfd(buffer: ArrayBuffer, pg: TiffPage, pageCount: number, pageIndex: number, opts?: { maxOut?: number }) {
  const tags = pg.tags, le = pg.le;
  const width = pg.width, height = pg.height;
  if (!(width > 0 && height > 0)) throw new FormatError('画像サイズが不正です。');
  const maxOut = opts?.maxOut || 0;
  const red = maxOut > 0 && width * height > maxOut ? Math.ceil(Math.sqrt(width * height / maxOut)) : 1;   // 【追加 0.871】間引く割合
  if (width * height > (red > 1 ? TIFF_REDUCE_PIXELS : TIFF_PIXELS)) throw new UserError('画像が大きすぎます (' + width + '×' + height + ')。');
  const outW = Math.ceil(width / red), outH = Math.ceil(height / red);
  // 【変更 0.6931】原寸の画素から返す絵の画素への割り当て (k 画素ごとに 1 画素) は rust/kernels の tiff_block が行う (0.6930 までの at())

  const comp = t1(tags, 259, 1);
  const photometric = t1(tags, 262, comp === 4 || comp === 3 || comp === 2 ? 0 : 1);
  const spp = t1(tags, 277, 1);
  // 【バグ修正】SamplesPerPixel はタグ由来の値で上限が無いため、細工された
  // 値だと後段の width*height*spp のバッファ確保が肥大化する。現実の CAD
  // 成果物で使われる形式(グレースケール/RGB/RGBA/パレット程度)を大きく
  // 超えないよう上限を設ける。
  if (!(spp > 0 && spp <= 32)) throw new FormatError('SamplesPerPixelの値が不正です (' + spp + ')。');
  const bpsArr = tags[258]?.length ? tags[258] : [1];
  const bps = bpsArr[0];
  const planar = t1(tags, 284, 1);
  const predictor = t1(tags, 317, 1);
  const fillOrder = t1(tags, 266, 1);
  const t4opt = t1(tags, 292, 0);
  const t6opt = t1(tags, 293, 0);
  const palette = tags[320] || null;
  const extraSamples = tags[338] || [];
  // 【変更 0.975】パレットは 16 ビットまで読む (ColorMap は 3 × 2^BitsPerSample 個。TIFF 6.0 の 5 章)。色の番号は 0〜255 に縮めず、そのままの値で引く。
  // 0.860〜0.974 は 8 ビットを超えるパレットを断っていた
  if (photometric === 3 && palette && bps > 16) throw new UserError('色の番号が ' + bps + ' ビットのパレットの TIFF には対応していません。');
  // 【追加 0.766】SampleFormat (1 符号なし・2 符号つき・3 浮動小数点)、YCbCr (JPEG 以外)、CIELab
  // 【変更 0.975】4 (形式が決まっていない) は 1 (符号なし) として読む (TIFF 6.0 の 19 章: 「無いものとして扱う」)。0.974 までは断っていた
  let sfmt = t1(tags, 339, 1);
  if (sfmt === 4) sfmt = 1;
  const ycc = photometric === 6 && comp !== 6 && comp !== 7;
  let yh = 1, yv = 1;
  // 【追加 0.975】面順次 (PlanarConfiguration 2) の YCbCr も読む。Cb・Cr の面は間引いた大きさ (TIFF 6.0 の 21 章、Technical Note 2 の 21 章の直し)
  const yccPlanar = ycc && planar === 2;
  if (ycc) {
    if (yccPlanar && red > 1) throw new UserError('面順次 (PlanarConfiguration 2) の YCbCr の大きな TIFF (' + width + '×' + height + ') は、縮めて表示できません。');
    if (predictor !== 1) throw new UserError('差分 (Predictor) を使った YCbCr の TIFF には対応していません。');
    if (bps !== 8 || spp !== 3) throw new UserError('この YCbCr の TIFF (' + bps + ' ビット・' + spp + ' サンプル) には対応していません。');
    const subs = tags[530] && tags[530].length >= 2 ? tags[530] : [2, 2];
    yh = subs[0]; yv = subs[1];
    if (![1, 2, 4].includes(yh) || ![1, 2, 4].includes(yv) || yv > yh) throw new UserError('この YCbCr の間引き (' + yh + '×' + yv + ') には対応していません。');
  }
  // 【変更 0.975】CIELab は 16 ビットも読む (libtiff と同じく、L は 0〜65535、a・b は符号つき 16 ビット。上位のバイトを 8 ビットのものと同じに使う)
  if ((photometric === 8 || photometric === 9) && bps !== 8 && bps !== 16) throw new UserError('この CIELab の TIFF のビット深度 (' + bps + ' ビット) には対応していません。');
  // 【変更 0.975】ビット深度は 1〜32 と 64 のすべてを読む (6・10・12・14・24 ビットなど。0.974 までは 1・2・4・8・16・32・64 だけ)
  if (!((bps >= 1 && bps <= 32) || bps === 64) || bps !== Math.floor(bps) || bpsArr.some((b: number) => b !== bps)) {
    // 【修正 0.5841】値は頭の 4 つまで (BitsPerSample の数は 20 万まで読むので、壊れたファイルでは知らせが 1 MB を超えた)
    throw new UserError('この TIFF のビット深度 (' + bpsArr.slice(0, 4).join('・') + (bpsArr.length > 4 ? ' ほか ' + bpsArr.length + ' 個' : '') + ' ビット) には対応していません。');
  }
  // 【変更 0.975】浮動小数点は 16 ビット (半精度)・24 ビット (libtiff の形) も読む
  if (sfmt === 3 && bps !== 16 && bps !== 24 && bps !== 32 && bps !== 64) throw new UserError('この TIFF の浮動小数点 (' + bps + ' ビット) には対応していません。');
  if (sfmt !== 1 && sfmt !== 2 && sfmt !== 3) throw new UserError('この TIFF のサンプルの形式 (SampleFormat ' + sfmt + ') には対応していません。');
  if (predictor !== 1 && predictor !== 2 && predictor !== 3) throw new UserError('この TIFF の差分の方式 (Predictor ' + predictor + ') には対応していません。');
  if (predictor === 3 && sfmt !== 3) throw new UserError('浮動小数点でない TIFF の浮動小数点の差分 (Predictor 3) には対応していません。');
  if (bps > 16 && (photometric === 3 || photometric === 8 || photometric === 9)) {
    throw new UserError('この TIFF のビット深度 (' + bps + ' ビット) の色の形式には対応していません。');
  }
  // 8 の倍数でない半端なビット数 (1・2・4 を除く) は、行ごとに広げてから読む
  const odd = ![1, 2, 4, 8, 16, 24, 32, 64].includes(bps);
  // 16 ビットの符号なしは、今までどおり上位バイトを使う (wide にしない)。範囲の指定があるとき・符号つき・浮動小数点・32/64 ビットは wide
  // 【変更 0.975】半端なビット数と 24 ビットも wide (型の範囲で 0〜255 にする)
  const wide = !ycc && photometric !== 8 && photometric !== 9 && (sfmt !== 1 || bps === 32 || bps === 64 || bps === 24 || odd || !!(tags[340] && tags[341] && bps >= 8));
  let lo: number[] = [], hi: number[] = [];
  if (wide) {
    if (tags[340] && tags[341] && tags[340].length && tags[341].length) { lo = tags[340]; hi = tags[341]; }
    else if (sfmt === 3) { lo = [0]; hi = [1]; }
    else if (sfmt === 2) { lo = [-(2 ** (bps - 1))]; hi = [2 ** (bps - 1) - 1]; }
    else { lo = [0]; hi = [2 ** bps - 1]; }
  }
  // 【追加 0.975】パレットの色の番号 (そのままの値)。灰色・色の値とは別に持つ
  // 【変更 0.977】番号は 16 ビットまで (上で確かめた) なので Uint16Array。確保の前に大きさを確かめる (0.976 は 4 バイト × 画素数を確かめずに確保した)
  if (photometric === 3 && palette && outW * outH * 2 > MAX_DECODE_BYTES) throw new UserError('画像データが大きすぎます (' + width + '×' + height + ' のパレット)。');
  const pidx = photometric === 3 && palette ? new Uint16Array(outW * outH) : null;
  const yccP = ycc ? yccParams(tags) : null;   // 【変更 0.6931】YCbCr の係数は rust/kernels に渡す数の並びに
  // 浮動小数点で範囲 (340・341) の指定が無いときは、値をいったん持ち、0〜1 に収まっていれば 0〜1、収まらなければ
  // 実際の最小・最大で 0〜255 にする (標高などの単位のある値が真っ白にならないように。NaN と GDAL の NoData (42113) は除く)
  const floatAuto = wide && sfmt === 3 && !(tags[340] && tags[341]);
  if (floatAuto && outW * outH * spp * 4 > MAX_DECODE_BYTES) throw new UserError('画像データが大きすぎます (' + width + '×' + height + ' の浮動小数点)。');
  const fbuf = floatAuto ? new Float32Array(outW * outH * spp) : null;   // 【変更 0.871】返す絵の大きさ

  const u8all = new Uint8Array(buffer);

  // --- JPEG (compression 7)・旧方式の JPEG (6)・WebP (50001) は ImageBitmap に任せる ----------
  // JPEG 圧縮 TIFF は「ストリップ(またはタイル)ごとに 1 つの JPEG ストリーム」に
  // なっているのが普通で、1 枚目だけ展開すると画像の一部しか取れない。
  // 各ブロックを個別に展開して合成する。
  // 【変更 0.975】旧方式の JPEG (6) は、TIFF のタグ (513〜521) から JPEG の見出しを組み立てて読む (0.974 までは 7 と同じに扱い、ほとんど開けなかった)。
  // 面順次 (PlanarConfiguration 2) の JPEG も読む (Technical Note 2: 面ごとに 1 成分の JPEG)。WebP (50001、libtiff の対応表) も読む
  // 【追加 0.8521】JPEG XL (50002 = GDAL 3.6〜・imagecodecs、52546 = DNG 1.7) もブロックごとに 1 つの符号なので同じ道で読む
  if (comp === 7 || comp === 6 || comp === 50001 || isJxl(comp)) {
    if (isJxl(comp) && planar === 2 && spp > 1) throw new UserError('面順次 (PlanarConfiguration 2) の JPEG XL 圧縮の TIFF には対応していません。');
    // 【変更 0.7972】大きなものも間引いて出す (ブロックごとに展開し、k 画素ごとに 1 画素を拾う。ほかの圧縮の間引きと同じ)。
    //   0.7971 までは「縮めて表示できません」と断っていた。面順次は今までどおり断る
    if (red > 1 && planar === 2 && spp > 1 && comp !== 50001) throw new UserError((comp === 50001 ? 'WebP' : 'JPEG') + ' 圧縮の大きな面順次の TIFF (' + width + '×' + height + ') は、縮めて表示できません。');   // 【追加 0.871】
    const out = await decodeJpegBlocks(u8all, tags, width, height, comp, photometric, spp, planar, extraSamples, red);   // 【変更 0.1731】
    const jinfo: any = pageInfo(tags, comp, photometric, bps, spp);
    if (red > 1) { const sw = t1(tags, 274, 1) >= 5; jinfo.fullWidth = sw ? height : width; jinfo.fullHeight = sw ? width : height; jinfo.reducedBy = red; }
    return orientResult({ width: outW, height: outH, rgba: out, pageCount: pageCount, pageIndex: pageIndex, info: jinfo }, tags);   // 【変更 0.766】向き
  }

  // --- ストリップ / タイル ---------------------------------------------------------
  // 【変更 0.1731】ストリップ・タイルの並びは blockLayout に分けた
  const { isTiled, offsets, counts, blockW, blockH, blocksAcross, blocksDown } = blockLayout(tags, width, height);

  const planes = (planar === 2) ? spp : 1;
  const sppPerPlane = (planar === 2) ? 1 : spp;

  // 出力バッファ (サンプル値を 0..255 で保持)
  // 【バグ修正 0.131】0.119 で SamplesPerPixel の上限(32)と、下のブロック単位の
  // 上限は設けたが、この配列だけ「画素数 × サンプル数」の上限が無かった。
  // 画素数の上限は 120e6 なので、SamplesPerPixel を 32 と宣言されると
  // ここで 3.8GB の確保を試みることになる。実際には RangeError になって
  // ワーカーの try/catch に拾われるが、「確保を試みる前に弾く」という
  // 0.119 の方針からは漏れていた。ブロック側と同じ上限を使う。
  if (outW * outH * spp > MAX_DECODE_BYTES) {   // 【変更 0.871】返す絵の大きさ
    throw new UserError('画像データが大きすぎます (' + width + '×' + height +
      ' × ' + spp + ' サンプル)。');
  }
  const samples = new Uint8Array(outW * outH * spp);   // 【変更 0.871】返す絵の大きさ (間引くときは縮めた大きさ)
  // 【追加 0.975】面順次の YCbCr の Cb・Cr の面 (間引いた大きさ)
  const cW = Math.ceil(width / yh), cH = Math.ceil(height / yv);
  const cbcr = yccPlanar ? [new Uint8Array(cW * cH).fill(128), new Uint8Array(cW * cH).fill(128)] : null;

  // 【変更 0.6931】ブロックごとの展開・差分・値の読み取り・間引き・CCITT の行・YCbCr の組は rust/kernels の tiff_block で行う
  //   (0.6930 までの TypeScript をそのまま写した。tests/unit/ref/tiff-decoder-ts.ts と wasm-kernels-6931 の試験で比べる)。
  //   tiff_block はブロックが受け持つ「返す絵の長方形」の値だけを返し、ここで行ごとに samples (・fbuf・pidx) へ写す。Deflate の展開は
  //   今までどおりブラウザ (DecompressionStream)。広げる値の欄ごとの範囲 (下・上・下 < 上 か) は JS の比べ方のまま先に決めて渡す
  const W = new Float64Array(3 * spp);
  if (wide) for (let ch = 0; ch < spp; ch++) {
    const a = lo[ch] !== undefined ? lo[ch] : lo[0], b = hi[ch] !== undefined ? hi[ch] : hi[0];
    W[3 * ch] = Number(a); W[3 * ch + 1] = Number(b); W[3 * ch + 2] = b > a ? 1 : 0;
  }
  const P = new Float64Array(36);
  P.set([0, 0, 0, 0, sppPerPlane, bps, sfmt, le ? 1 : 0, predictor, 0, TIFF_LZW_CODES, red, width, height, 0, 0,
    (wide ? 1 : 0) | (fbuf ? 2 : 0) | (pidx ? 4 : 0) | (ycc && !yccPlanar ? 8 : 0) | (odd ? 16 : 0), 0, planar === 2 ? 1 : 0, t4opt, yh, yv, 0]);
  if (yccP) P.set(yccP, 23);
  const blockCount = blocksAcross * blocksDown;
  for (let pl = 0; pl < planes; pl++) {
    for (let bi = 0; bi < blockCount; bi++) {
      const idx = pl * blockCount + bi;
      if (idx >= offsets.length) break;
      const so = offsets[idx];
      let sc = (counts && counts.length > idx) ? counts[idx] : (u8all.length - so);
      if (so >= u8all.length) continue;
      if (so + sc > u8all.length) sc = u8all.length - so;
      let raw: Uint8Array = u8all.subarray(so, so + sc);

      const bx = bi % blocksAcross, by = (bi / blocksAcross) | 0;
      let bwPix = isTiled ? blockW : width;
      let bhPix = isTiled ? blockH : Math.min(blockH, height - by * blockH);
      if (bhPix <= 0) continue;
      // 【追加 0.975】面順次の YCbCr の Cb・Cr の面は、ブロックの大きさを間引いた分だけ小さい (端は切り上げ)
      const chroma = yccPlanar && pl > 0;
      if (chroma) { bwPix = Math.ceil(bwPix / yh); bhPix = Math.ceil(bhPix / yv); }
      const rowBytes = Math.ceil(bwPix * sppPerPlane * bps / 8);
      // 【変更 0.766】YCbCr の間引きは、yh×yv 画素ごとに「Y を yh×yv 個・Cb・Cr」の組 (data unit) が並ぶ
      const yUnitsX = Math.ceil(bwPix / yh), yUnitsY = Math.ceil(bhPix / yv);
      const expected = ycc && !yccPlanar ? yUnitsX * yUnitsY * (yh * yv + 2) : rowBytes * bhPix;
      // 【バグ修正】タイル(TileWidth/TileLength)は高さのクランプ対象ではなく、ページ全体の画素数チェックも素通りするので、
      // 展開前にブロックの大きさの上限を見る (【変更 0.131】上限値は MAX_DECODE_BYTES)
      if (expected > MAX_DECODE_BYTES) throw new UserError('画像データのブロックサイズが大きすぎます。');

      let ccitt = false, kcomp = comp, fill = fillOrder === 2;
      if (comp === 1 || comp === 32773 || comp === 5) { /* tiff_block が展開する */ }
      else if (comp === 8 || comp === 32946) {
        if (fill) raw = reverseBits(raw);
        raw = await inflate(raw, expected); kcomp = 1; fill = false;
      }
      else if (comp === 32809 || comp === 32766) codecBits(comp, bps);   // 【追加 0.975】ThunderScan 4 ビット・NeXT 2 ビット (libtiff の対応表)
      else if (comp === 2 || comp === 3 || comp === 4) {
        // 【修正 0.185】CCITT は 1 画素 1 バイトで展開するので、画素数でも上限を見る
        if (bwPix * bhPix > MAX_DECODE_BYTES) throw new UserError('画像データのブロックサイズが大きすぎます。');
        ccitt = true;
      } else {
        throw new UserError('未対応の圧縮方式です (Compression=' + comp + ')。');
      }
      // 【追加 0.975】半端なビット数は行ごとに広げてから読む (【変更 0.977】広げた値は 4 バイトずつ。確保の前に大きさを確かめる)
      if (odd && !ccitt && !chroma && bwPix * sppPerPlane * bhPix * 4 > MAX_DECODE_BYTES) throw new UserError('画像データのブロックサイズが大きすぎます。');

      P[0] = kcomp; P[1] = fill ? 1 : 0; P[2] = bwPix; P[3] = bhPix; P[9] = expected; P[14] = bx * blockW; P[15] = by * blockH; P[17] = pl;
      P[22] = comp === 2 ? 1 : ((comp === 3 ? (t4opt & 4) : (t6opt & 4)) !== 0 ? 1 : 0);
      // 8 ビットの値を並べたまま写すだけのもの (無圧縮・差分なし・間引かず・平面に分けず、パレット・浮動小数点・広げる値でない) は、
      // 部品へ往復させずに行ごとに写す (0.3801 の rowCopy と同じ。データが行の途中で切れていれば、ある所まで。無い所は 0 のまま)
      if (kcomp === 1 && !fill && predictor === 1 && !wide && bps === 8 && !fbuf && !pidx && red === 1 && sppPerPlane === spp && !ycc && !ccitt && !chroma) {
        const gx0 = bx * blockW, cnt = Math.min(bwPix, width - gx0) * spp;
        if (cnt > 0) for (let y2 = 0; y2 < bhPix; y2++) {
          const gy2 = by * blockH + y2;
          if (gy2 >= height) break;
          const s0 = y2 * rowBytes, e0 = Math.min(raw.length, s0 + cnt);
          if (s0 < e0) samples.set(raw.subarray(s0, e0), (gy2 * width + gx0) * spp);
        }
        continue;
      }
      const flags0 = P[16];
      if (chroma && !ccitt) P[16] = 32;   // CCITT は面順次の YCbCr の Cb・Cr の面でも、今までどおり 1 欄目に書く
      // 無圧縮の大きなブロック (1 本のストリップの絵など) は行で区切って渡す (部品のメモリーを 32 MB の内に。結果は区切らないときと同じ。
      // 浮動小数点の差分 (Predictor 3) はブロックの頭の値で並びを選ぶので区切らない)
      const unitRows = ycc && !yccPlanar ? yv : 1, unitBytes = ycc && !yccPlanar ? yUnitsX * (yh * yv + 2) : rowBytes;
      const step = kcomp === 1 && !ccitt && !chroma && predictor !== 3 && raw.length > (16 << 20) && unitBytes > 0
        ? Math.max(1, Math.floor((8 << 20) / unitBytes)) * unitRows : bhPix;
      for (let r0 = 0; r0 < bhPix; r0 += step) {
        const rows = Math.min(step, bhPix - r0);
        const part = step === bhPix ? raw : raw.subarray(Math.min(raw.length, r0 / unitRows * unitBytes), Math.min(raw.length, (r0 + rows) / unitRows * unitBytes));
        if (step !== bhPix) { P[3] = rows; P[15] = by * blockH + r0; }
        withKernels((k, put) => {
          const d = put(part), pp = put(new Uint8Array(P.buffer)), ww = put(new Uint8Array(W.buffer));
          k.tiff_block(d.ptr, d.len, pp.ptr, ww.ptr, W.length);
          const res = new Uint8Array(k.memory.buffer, k.result_ptr() >>> 0, k.result_len() >>> 0);
          if (chroma && cbcr && !ccitt) {
            // 【追加 0.975】面順次の YCbCr の Cb・Cr は、間引いたままの面に置き、最後に Y と合わせて RGB にする
            const cplane = cbcr[pl - 1], cx0 = (bx * blockW) / yh, cy0 = (by * blockH) / yv;
            for (let cyy = 0; cyy < bhPix; cyy++) for (let cxx = 0; cxx < bwPix; cxx++) {
              const gcx = cx0 + cxx, gcy = cy0 + cyy;
              if (gcx < cW && gcy < cH && cyy * bwPix + cxx < res.length) cplane[gcy * cW + gcx] = res[cyy * bwPix + cxx];
            }
          } else placeBlock(res, P[14], P[15], bwPix, P[3], ccitt ? 1 : sppPerPlane, ccitt ? 0 : (planar === 2 ? pl : -1), ccitt);
          k.result_clear();
        });
      }
      P[16] = flags0;
    }
  }
  // tiff_block の返した長方形を返す絵に写す。dst は書く欄 (−1 なら欄をそのまま並べる)。パレットの番号の欄 (0) は pidx へ
  function placeBlock(res: Uint8Array, gx0: number, gy0: number, bw: number, bh: number, cpp: number, dst: number, isCcitt: boolean) {
    const gx1 = Math.min(width, gx0 + bw), gy1 = Math.min(height, gy0 + bh);
    const ox0 = Math.ceil(gx0 / red), oy0 = Math.ceil(gy0 / red);
    const nx = gx1 > gx0 ? Math.max(0, Math.ceil(gx1 / red) - ox0) : 0, ny = gy1 > gy0 ? Math.max(0, Math.ceil(gy1 / red) - oy0) : 0;
    if (!nx || !ny) return;
    const nv = nx * ny * cpp, vb = fbuf && !isCcitt ? 4 : 1;
    const vals = vb === 4 ? new Float32Array(res.slice(0, nv * 4).buffer) : res.subarray(0, nv);
    const out: Uint8Array | Float32Array = vb === 4 ? fbuf! : samples;
    for (let r = 0; r < ny; r++) {
      const s = r * nx * cpp, o = ((oy0 + r) * outW + ox0) * spp;
      if ((dst < 0 && cpp === spp) || (spp === 1 && cpp === 1)) out.set(vals.subarray(s, s + nx * cpp) as any, o);
      else {
        const c0 = dst < 0 ? 0 : dst;
        if (pidx && c0 === 0 && !isCcitt) continue;   // パレットの番号は pidx だけに書く
        for (let x = 0; x < nx; x++) for (let c = 0; c < cpp; c++) out[o + x * spp + c0 + c] = vals[s + x * cpp + c];
      }
    }
    if (pidx && (isCcitt || dst <= 0)) {   // 面順次の 2 つ目からの面は番号を書かない
      const ix = new Uint16Array(res.slice(nv * vb, nv * vb + nx * ny * 2).buffer);
      for (let r = 0; r < ny; r++) pidx.set(ix.subarray(r * nx, (r + 1) * nx), (oy0 + r) * outW + ox0);
    }
  }
  // 【追加 0.766】浮動小数点 (範囲の指定なし) を 0〜255 にする (【変更 0.1731】floatToSamples に分けた)
  if (fbuf) floatToSamples(fbuf, samples, tags);

  // --- RGBA へ ---------------------------------------------------------------------
  // 【変更 0.1731】色の形式ごとの写しは samplesToRgba に分けた
  const rgbaOut = samplesToRgba({ samples, spp, outW, outH, photometric, extraSamples, palette, pidx, tags, bps, yccPlanar, cbcr, yccP, yh, yv, cW });

  const info: any = pageInfo(tags, comp, photometric, bps, spp);
  if (red > 1) {   // 【追加 0.871】間引いたときは、原寸 (向きを付けた後の幅と高さ) と割合を info に入れる
    const sw = t1(tags, 274, 1) >= 5;
    info.fullWidth = sw ? height : width; info.fullHeight = sw ? width : height; info.reducedBy = red;
  }
  return orientResult({   // 【変更 0.766】向き
    width: outW, height: outH, rgba: rgbaOut,
    pageCount: pageCount, pageIndex: pageIndex,
    info: info
  }, tags);
}

// 【変更 0.1731】JPEG (7)・旧方式の JPEG (6)・WebP (50001) で圧縮した TIFF を、原寸の RGBA (向きを付ける前) にする。
//   0.1714 までは decode の中にあった (中身はそのまま。間引けないものを断るのと向きを付けるのは decode に残した)
// 【変更 0.7972】red > 1 のときは、ブロックごとに展開してから k 画素ごとに 1 画素を拾い、縮めた絵 (幅 ⌈width / red⌉) を返す
async function decodeJpegBlocks(u8all: Uint8Array, tags: TiffTags, width: number, height: number, comp: number, photometric: number, spp: number, planar: number, extraSamples: number[], red = 1): Promise<Uint8Array<ArrayBuffer>> {
  if (comp === 6 && t1(tags, 512, 1) === 14) throw new UserError('旧方式の JPEG の可逆圧縮 (JPEGProc 14) の TIFF には対応していません。');
  const jOffs = tags[324] || tags[273] || [];
  const jCnts = tags[325] || tags[279] || [];
  if (!jOffs.length && !(comp === 6 && tags[513])) throw new FormatError('JPEG圧縮TIFFのデータ位置が不明です。');
  const jTileW = t1(tags, 322, 0), jTileH = t1(tags, 323, 0);
  const jTiled = jTileW > 0 && jTileH > 0;
  let jRps = t1(tags, 278, height);
  if (!(jRps > 0) || jRps > height) jRps = height;
  const jBlockW = jTiled ? jTileW : width;
  const jBlockH = jTiled ? jTileH : jRps;
  const jAcross = jTiled ? Math.ceil(width / jTileW) : 1;
  const jTables = comp === 7 ? tags[347] : null;
  const jPlanar = planar === 2 && spp > 1 && comp !== 50001 && !isJxl(comp);
  const jPerPlane = jPlanar ? Math.ceil(jOffs.length / spp) : jOffs.length;
  const jSub = photometric === 6 && tags[530] && tags[530].length >= 2 ? tags[530] : (photometric === 6 ? [2, 2] : [1, 1]);
  const jChromaSmall = jPlanar && photometric === 6;   // 面順次の YCbCr は Cb・Cr の面が間引いた大きさ
  const jPlaneW = (p: number) => p > 0 && jChromaSmall ? Math.ceil(width / jSub[0]) : width;
  const jPlaneH = (p: number) => p > 0 && jChromaSmall ? Math.ceil(height / jSub[1]) : height;
  const jPlanes: Uint8Array[] = [];
  // 【追加 0.977】面の大きさの合計を確保の前に確かめる (SamplesPerPixel 32 の面順次で数 GB を確保しかけた)
  if (jPlanar && width * height * spp > MAX_DECODE_BYTES) throw new UserError('画像データが大きすぎます (' + width + '×' + height + ' × ' + spp + ' 面)。');
  if (jPlanar) for (let jp = 0; jp < spp; jp++) jPlanes.push(new Uint8Array(jPlaneW(jp) * jPlaneH(jp)));
  const outW = Math.ceil(width / red), outH = Math.ceil(height / red);   // 【追加 0.7972】
  const out = new Uint8Array(outW * outH * 4);
  // 展開する単位: bytes (JPEG・WebP のストリーム)、x0・y0 (面の中の位置)、plane
  const jobs: { bytes: Uint8Array; x0: number; y0: number; plane: number }[] = [];
  const blockOf = (jb: number) => {
    let jso = jOffs[jb], jsc = (jCnts.length > jb) ? jCnts[jb] : (u8all.length - jso);
    if (!(jso >= 0) || jso >= u8all.length) return null;
    if (jso + jsc > u8all.length) jsc = u8all.length - jso;
    return u8all.subarray(jso, jso + jsc);
  };
  if (comp === 6) {
    const oj = ojpegHeader(u8all, tags, photometric, spp, jSub);
    if (oj.whole) {
      // JPEGInterchangeFormat (513) が絵全体の JPEG を指しているとき (ストリップはその中を指している) は、それをそのまま読む
      jobs.push({ bytes: oj.whole, x0: 0, y0: 0, plane: 0 });
    } else if (jTiled) {
      for (let jt = 0; jt < jOffs.length; jt++) {
        const tb = blockOf(jt);
        if (tb) jobs.push({ bytes: oj.build(tb, jTileW, jTileH), x0: (jt % jAcross) * jTileW, y0: ((jt / jAcross) | 0) * jTileH, plane: 0 });
      }
    } else {
      // 旧方式のストリップは、多くが 1 つの JPEG ストリームを切り分けたもの (2 つ目以降のストリップに SOS が無い)。つないで 1 枚として読む。
      // どのストリップも SOS で始まるときだけ、ストリップごとに読む
      const sBlocks: Uint8Array[] = [];
      for (let js = 0; js < jOffs.length; js++) { const sb = blockOf(js); if (sb) sBlocks.push(sb); }
      const eachSos = sBlocks.length > 1 && sBlocks.every((b) => b.length > 1 && b[0] === 0xFF && b[1] === 0xDA);
      if (eachSos) {
        for (let js2 = 0; js2 < sBlocks.length; js2++) {
          const sy0 = js2 * jRps;
          if (sy0 >= height) break;
          jobs.push({ bytes: oj.build(sBlocks[js2], width, Math.min(jRps, height - sy0)), x0: 0, y0: sy0, plane: 0 });
        }
      } else if (sBlocks.length) {
        // ストリップの切れ目は、libtiff と同じく再開の区切り (RST) とみなす (再開の間隔が決まっていないとき)。
        // 切れ目ごとに DC の予測が始めからになっているため、ただつなぐと 2 つ目のストリップから絵が崩れる
        const rstEvery = oj.restart ? 0 : oj.mcusPerStrip(width, jRps);
        if (sBlocks.length > 1 && !oj.restart && rstEvery > 0) oj.setRestart(rstEvery);
        const useRst = sBlocks.length > 1 && rstEvery > 0;
        let total = 0;
        sBlocks.forEach((b) => { total += b.length + 2; });
        if (total > MAX_DECODE_BYTES) throw new UserError('画像データが大きすぎます。');
        let cat = new Uint8Array(total), cp = 0;
        sBlocks.forEach((b, bi) => {
          let bl = b.length;
          if (bi < sBlocks.length - 1 && bl > 1 && b[bl - 2] === 0xFF && b[bl - 1] === 0xD9) bl -= 2;   // 途中の EOI は除く
          cat.set(b.subarray(0, bl), cp); cp += bl;
          if (useRst && bi < sBlocks.length - 1) { cat[cp] = 0xFF; cat[cp + 1] = 0xD0 + (bi & 7); cp += 2; }
        });
        jobs.push({ bytes: oj.build(cat.subarray(0, cp), width, height), x0: 0, y0: 0, plane: 0 });
      }
    }
  } else {
    for (let jb = 0; jb < jOffs.length; jb++) {
      const strip = blockOf(jb);
      if (!strip) continue;
      const p0 = jPlanar ? Math.min(spp - 1, (jb / jPerPlane) | 0) : 0;
      const k0 = jPlanar ? jb - p0 * jPerPlane : jb;
      const bw0 = p0 > 0 && jChromaSmall ? Math.ceil(jBlockW / jSub[0]) : jBlockW;
      const bh0 = p0 > 0 && jChromaSmall ? Math.ceil(jBlockH / jSub[1]) : jBlockH;
      let jbuf: Uint8Array;
      // 【変更 0.7971】表の前置きは jpegWithTables に分けた (PDF に包む側 tiff-pdf も使う)
      jbuf = comp === 7 && jTables ? jpegWithTables(jTables, strip) : strip.slice();
      jobs.push({ bytes: jbuf, x0: (k0 % jAcross) * bw0, y0: ((k0 / jAcross) | 0) * bh0, plane: p0 });
    }
  }
  let jDone = 0, jErr: unknown = null;   // 【追加 0.506】展開できたブロックの数と、最後の失敗
  const jRawYcc = yccConverter(tags);
  for (let ji = 0; ji < jobs.length; ji++) {
    const job = jobs[ji];
    let jbytes = job.bytes;
    let mime = 'image/jpeg', jRaw = false, useKernel = false;
    if (comp === 50001) mime = 'image/webp';
    else if (isJxl(comp)) { /* 下で rust/jxl (jxl-oxide) が読む */ }
    else {
      // 【変更 0.7972】ブラウザで読めない JPEG (12 ビット・可逆) は、rust/kernels の JPEG の復号 (libjpeg-turbo 3.1 を写したもの) で読む
      // (libtiff の 12 ビットの JPEG・JPEGProc 14 と同じく読める。0.7971 までは断っていた)
      const jInfo = jpegFrame(jbytes);
      if (jInfo && (jInfo.lossless || jInfo.precision !== 8)) useKernel = true;
      // 【追加 0.975】RGB のまま圧縮した JPEG (Photometric 2) は、色を変換しないよう Adobe の印 (変換 0) を足す。
      // 印が無いと、ブラウザは 3 成分の JPEG を YCbCr とみなして色を変えてしまう (Technical Note 2: Photometric は JPEG の中の色の形式)
      if (photometric === 2 && !jPlanar && jInfo && jInfo.comps === 3 && !jInfo.adobe) jbytes = jpegWithAdobe(jbytes, 0);
      // 【追加 0.975】Adobe の印の無い CMYK の JPEG (libtiff などが書くもの。インクの量をそのまま持つ) は、ブラウザーが反転した CMYK とみなして
      // 真っ黒に描くので断る (包めるものは PDFium で描く)。0.974 までは黒い絵を正常なものとして出した
      // 【変更 0.7972】これも rust/kernels で読む (libjpeg と同じく、印の無い 4 成分はインクの量のままの CMYK。0.7971 までは断っていた)
      if (photometric === 5 && jInfo && jInfo.comps === 4 && !jInfo.adobe) useKernel = true;
      // 【追加 0.975】旧方式の JPEG の YCbCr は、変換せずに Y・Cb・Cr のまま受け取り、TIFF の YCbCrCoefficients (529)・ReferenceBlackWhite (532) で
      // RGB にする (TIFF 6.0 の 20〜22 章。libtiff も同じ。0.974 までは範囲 16〜235 の絵が白っぽく出た)
      if (comp === 6 && photometric === 6 && jInfo && jInfo.comps === 3 && !jInfo.adobe) { jbytes = jpegWithAdobe(jbytes, 0); jRaw = true; }
      // 【修正 0.506】JPEG が名乗る寸法を先に確かめる (メモリーの判定はタグの寸法で済んでいるので、ここで大きく確保させない)
      // 【修正 0.874】(0.848 のレビュー D7) 素の Error を FormatError に (壊れたファイルが「ビューワの不具合かもしれません」と出ていた)
      const jSize = jpegSize(jbytes);
      if (jSize && jSize.w * jSize.h > Math.max(width * height, jBlockW * jBlockH) * 4) { jErr = new FormatError('JPEG の寸法 (' + jSize.w + '×' + jSize.h + ') が TIFF の寸法と合いません。'); continue; }
    }
    // 【修正 0.506】壊れたブロックは飛ばして残りを描く。全部だめなときだけ失敗にする
    let px;
    // 【変更 0.3861】ブラウザーが JPEG を解けなかったとき (DOMException: The source image could not be decoded) は壊れとして伝える。
    //   0.3851 までは全部のブロックがそれで失敗すると「ビューワの不具合かもしれません (TIFFデコードエラー: …)」と出た (59 回目のレビュー)
    // 【追加 0.7972】ブラウザーが読めない JPEG (算術符号など) も、rust/kernels で読み直す
    if (isJxl(comp)) {
      try { px = jxlBlockRgba(jbytes, Math.max(width * height, jBlockW * jBlockH)); }
      catch (e) { jErr = e; if (e instanceof UserError && !jxlInst && !jxlModule) break; continue; }
    } else if (!useKernel) {
      try { px = await blobToRgbaRaw(new Blob([jbytes as BlobPart], { type: mime })); }
      catch (e) {
        if (mime === 'image/jpeg' && (errName(e) === 'InvalidStateError' || errName(e) === 'EncodingError')) useKernel = true;
        else { jErr = e; continue; }
      }
    }
    if (useKernel) {
      try { px = kernelJpegRgba(jbytes, photometric, Math.max(width * height, jBlockW * jBlockH) * 4); }
      catch (e) { jErr = e instanceof FormatError || e instanceof UserError ? new FormatError('JPEG 圧縮の画素を展開できませんでした。') : e; continue; }
    }
    if (!px) continue;
    jDone++;
    if (jPlanar) {
      // 面順次: 1 成分の JPEG なので赤の値を面に置く
      const pl0 = jPlanes[job.plane], pw0 = jPlaneW(job.plane), ph0 = jPlaneH(job.plane);
      for (let py = 0; py < px.height && job.y0 + py < ph0; py++) {
        for (let pxx = 0; pxx < px.width && job.x0 + pxx < pw0; pxx++) pl0[(job.y0 + py) * pw0 + job.x0 + pxx] = px.data[(py * px.width + pxx) * 4];
      }
      continue;
    }
    for (let yy = 0; yy < px.height; yy++) {
      const gy = job.y0 + yy;
      if (gy >= height) break;
      if (gy % red) continue;   // 【追加 0.7972】間引くときは k 行ごとに 1 行
      for (let xx = 0; xx < px.width; xx++) {
        const gx = job.x0 + xx;
        if (gx >= width) break;
        if (gx % red) continue;
        let si = (yy * px.width + xx) * 4, di = ((gy / red) * outW + gx / red) * 4;
        if (jRaw) { jRawYcc(px.data[si], px.data[si + 1], px.data[si + 2], out, di); out[di + 3] = 255; continue; }
        out[di] = px.data[si]; out[di + 1] = px.data[si + 1];
        out[di + 2] = px.data[si + 2]; out[di + 3] = px.data[si + 3];
      }
    }
  }
  if (!jDone && jErr) throw jErr;
  if (!jDone && !jobs.length) throw new FormatError('JPEG圧縮TIFFのデータ位置が不明です。');
  if (jPlanar) {
    // 面を合わせる (RGB・YCbCr・灰色。4 つ目以降の面は ExtraSamples の透明度だけ使う)
    const nCol = photometric === 2 || photometric === 6 ? 3 : 1;
    if (photometric !== 2 && photometric !== 6 && photometric !== 0 && photometric !== 1) throw new UserError('面順次 (PlanarConfiguration 2) の JPEG 圧縮の、この色の形式 (Photometric ' + photometric + ') には対応していません。');
    if (spp < nCol) throw new FormatError('面の数が足りません。');
    const jAlphaPlane = spp > nCol && (extraSamples[0] === 1 || extraSamples[0] === 2) ? nCol : -1;
    const jycc = photometric === 6 ? yccConverter(tags) : null;
    const cw0 = jPlaneW(1);
    for (let y3 = 0; y3 < height; y3++) {
      for (let x3 = 0; x3 < width; x3++) {
        let o4 = (y3 * width + x3) * 4, i3 = y3 * width + x3;
        if (jycc) {
          const ci3 = jChromaSmall ? ((y3 / jSub[1]) | 0) * cw0 + ((x3 / jSub[0]) | 0) : i3;
          jycc(jPlanes[0][i3], jPlanes[1][ci3], jPlanes[2][ci3], out, o4);
        } else if (nCol === 3) {
          out[o4] = jPlanes[0][i3]; out[o4 + 1] = jPlanes[1][i3]; out[o4 + 2] = jPlanes[2][i3];
        } else {
          const gv = jPlanes[0][i3];
          out[o4] = out[o4 + 1] = out[o4 + 2] = gv;
        }
        out[o4 + 3] = jAlphaPlane >= 0 ? jPlanes[jAlphaPlane][i3] : 255;
      }
    }
  }
  // 【追加 0.975】WhiteIsZero (0) の JPEG は白黒を返す (JPEG の中は値をそのまま持つ)
  if (photometric === 0) for (let q0 = 0; q0 < out.length; q0 += 4) { out[q0] = 255 - out[q0]; out[q0 + 1] = 255 - out[q0 + 1]; out[q0 + 2] = 255 - out[q0 + 2]; }
  return out;
}

// 【追加 0.8521】JPEG XL 圧縮 (50002 は GDAL・imagecodecs、52546 は DNG 1.7。どちらもブロックごとに 1 つの JPEG XL の符号)
export const isJxl = (comp: number) => comp === 50002 || comp === 52546;
// JPEG XL の部品 (rust/jxl の jxl-oxide)。本体が組み立てた WebAssembly.Module を Worker が provideJxl で渡す (JPEG XL の TIFF のときだけ)。
// 起こした部品は使い回し、中で止まったら (JxlTrap) 捨てて次のブロックで起こし直す
let jxlModule: WebAssembly.Module | null = null;
let jxlInst: JxlMod | null = null;
// 本体が Worker に部品を渡すか決めるために、そのページ (縮小版を含む) が JPEG XL 圧縮かを見る。JPEG XL ならページの画素数
// (待つ時間を決める)、そうでなければ 0 (読めない TIFF も 0。失敗は Worker が知らせる)
export function jxlPagePixels(buffer: ArrayBuffer, pageIndex: number): number {
  try {
    const pages = listPages(buffer);
    const pg = pages[Math.max(0, Math.min(pages.length - 1, pageIndex))];
    return pg && [pg, ...(pg.ovr || [])].some((q) => isJxl(t1(q.tags, 259, 1))) ? Math.max(1, pg.width * pg.height) : 0;
  } catch { return 0; }
}
export function provideJxl(m: WebAssembly.Module | null) { if (m && m !== jxlModule) { jxlModule = m; jxlInst = null; } }
// 1 つのブロックの JPEG XL を読み、blobToRgbaRaw と同じ形 (8 ビットの RGBA) にする。色空間は変えず (decode_raw)、16 ビット・浮動小数点は
// 0〜255 に縮める。灰色は R = G = B、透明度はそのまま
function jxlBlockRgba(bytes: Uint8Array, maxPixels: number) {
  if (bytes.length >= 2 && bytes[0] === 0xFF && bytes[1] === 0x0A && jxlSmallSize(bytes) > maxPixels * 4) throw new FormatError('JPEG XL の寸法が TIFF の寸法と合いません。');
  if (!jxlInst) {
    if (!jxlModule) throw new UserError('JPEG XL 圧縮の TIFF を読む部品がありません。');
    jxlInst = new WebAssembly.Instance(jxlModule, {}).exports as unknown as JxlMod;
  }
  try {
    const r = jxlDecodeWith(jxlInst, bytes, true);   // 色は変えない (sRGB に直さない)
    return { width: r.width, height: r.height, data: r.rgba };
  } catch (e) {
    if (e instanceof JxlTrap) jxlInst = null;
    throw e;
  }
}
// 符号の頭 (SizeHeader) の小さい形だけ見て画素数を返す (大きい形・箱の形は 0 = 部品に任せる。部品も JXL_WORK_BYTES で断る)
function jxlSmallSize(b: Uint8Array) {
  if (b.length < 4) return 0;
  const v = b[2] | (b[3] << 8);
  if (!(v & 1)) return 0;
  const h = (((v >> 1) & 31) + 1) * 8, ratio = (v >> 6) & 7;
  if (ratio) return 0;
  return h * (((v >> 9) & 31) + 1) * 8;
}

// 【追加 0.7972】ブラウザーが読めない JPEG (12 ビット・可逆・算術符号・印の無い CMYK) を rust/kernels の jpeg_decode で読み、
// blobToRgbaRaw と同じ形 (RGBA 8 ビット) にする。8 ビットより上は最大値で 0〜255 に縮める。CMYK はインクの量のままとみなし、
// 自前の CMYK と同じ掛け算の式 (R = (255 − C) × (255 − K) / 255。libtiff の RGBA の読み取りと同じ) で RGB にする
function kernelJpegRgba(jbytes: Uint8Array, photometric: number, maxPixels: number) {
  const im = decodeJpeg(jbytes, maxPixels);
  const n = im.width * im.height, nc = im.components, d = im.data;
  const rgba = new Uint8Array(n * 4);
  const sc = im.maxval > 0 && im.maxval !== 255 ? 255 / im.maxval : 1;
  const v = (i: number) => { const x = sc === 1 ? d[i] : Math.round(d[i] * sc); return x > 255 ? 255 : x; };
  for (let i = 0, o = 0; i < n; i++, o += 4) {
    if (nc === 1) { rgba[o] = rgba[o + 1] = rgba[o + 2] = v(i); }
    else if (nc === 4 && (im.colorSpace === 'cmyk' || photometric === 5)) {
      const k = 255 - v(i * 4 + 3);
      rgba[o] = Math.round((255 - v(i * 4)) * k / 255); rgba[o + 1] = Math.round((255 - v(i * 4 + 1)) * k / 255); rgba[o + 2] = Math.round((255 - v(i * 4 + 2)) * k / 255);
    } else { rgba[o] = v(i * nc); rgba[o + 1] = v(i * nc + 1); rgba[o + 2] = v(i * nc + 2); }
    rgba[o + 3] = 255;
  }
  return { width: im.width, height: im.height, data: rgba };
}

// 【変更 0.1731】ストリップ・タイルの並び (ブロックの位置と大きさ・横と縦の数)。0.1714 までは decode の中にあった (中身はそのまま)
function blockLayout(tags: TiffTags, width: number, height: number) {
  let tileW = t1(tags, 322, 0), tileH = t1(tags, 323, 0);
  const isTiled = tileW > 0 && tileH > 0;
  let offsets, counts, blockW, blockH, blocksAcross, blocksDown;
  if (isTiled) {
    // 【変更 0.868】タイルの位置を TileOffsets・TileByteCounts (324・325) でなく、StripOffsets・StripByteCounts (273・279) に
    // 書いたファイルがある (tiff viewer の cramps-tile.tif。古い SGI の書き出し)。タイルの位置が無ければ、ストリップの位置をタイルの位置として読む
    offsets = tags[324] || tags[273] || []; counts = tags[325] || tags[279] || [];
    // 【修正 0.874】(0.848 のレビュー D8) タイルの大きさも同じ (1 より小さい実数で、ブロックの数が Infinity になる)
    if (tileW < 1 || tileH < 1) throw new FormatError('タイルの大きさ (' + tileW + '×' + tileH + ') が正しくありません。');
    tileW = Math.floor(tileW); tileH = Math.floor(tileH);
    blockW = tileW; blockH = tileH;
    blocksAcross = Math.ceil(width / tileW);
    blocksDown = Math.ceil(height / tileH);
    // 【修正 0.948】タイルを並べた面積が絵より極端に大きいものは断る (余白を含めて絵の 4 倍 + 1,600 万画素まで)。0.946 までは
    // 上限がタイル 1 つずつだけで、1×200,000 画素の絵に 16384×10000 のタイルを 20 枚 (同じ LZW を指す) 並べた 563 KB の TIFF に
    // 20 秒かかった (PDF に包む側は 0.857 で合計を見るようにした。0802 のレビューの D1 の残り)
    if (blocksAcross * tileW * blocksDown * tileH > width * height * 4 + 16777216) {
      throw new FormatError('タイルの大きさ (' + tileW + '×' + tileH + ') が絵の大きさ (' + width + '×' + height + ') に合いません。');
    }
  } else {
    offsets = tags[273] || []; counts = tags[279] || [];
    let rps = t1(tags, 278, height);
    if (!(rps > 0)) rps = height;
    // 【修正 0.874】(0.848 のレビュー D8) 1 より小さい RowsPerStrip は断る。型が DOUBLE で値が極端に小さい (5e-312 など) と、
    // 下の blocksDown が Infinity になり、0 × Infinity = NaN の添字で「オフセットの数を超えたら抜ける」が効かず、展開が終わらなかった
    if (rps < 1) throw new FormatError('RowsPerStrip の値 (' + rps + ') が正しくありません。');
    rps = Math.floor(rps);
    blockW = width; blockH = rps;
    blocksAcross = 1;
    blocksDown = Math.ceil(height / rps);
  }
  if (!offsets.length) throw new FormatError('画像データの位置(StripOffsets/TileOffsets)がありません。');
  return { isTiled, offsets, counts, blockW, blockH, blocksAcross, blocksDown };
}

// 【変更 0.6931】浮動小数点 (範囲の指定なし) の値を、NaN と NoData (42113) を除いた最小・最大で 0〜255 にする。計算は rust/kernels の
//   tiff_float_range・tiff_float_map (0.6930 までの TypeScript をそのまま写した)。値は画素の範囲を区切って渡す (最小・最大は区切りの順に比べるので同じ)
function floatToSamples(fbuf: Float32Array, samples: Uint8Array, tags: TiffTags) {
  const nodata = parseFloat(String(t1(tags, 42113, null as any)));
  const step = 2 << 20;
  let fmin = Infinity, fmax = -Infinity;
  for (let i = 0; i < fbuf.length; i += step) {
    const part = fbuf.subarray(i, Math.min(fbuf.length, i + step));
    withKernels((k, put) => {
      const d = put(new Uint8Array(part.buffer, part.byteOffset, part.byteLength));
      k.tiff_float_range(d.ptr, part.length, nodata);
      const r = new Float64Array(takeResult(k).buffer);
      if (r[0] < fmin) fmin = r[0];
      if (r[1] > fmax) fmax = r[1];
    });
  }
  if (!(fmin <= fmax)) { fmin = 0; fmax = 1; }
  else if (fmin >= 0 && fmax <= 1) { fmin = 0; fmax = 1; }
  const fspan = fmax > fmin ? fmax - fmin : 1;
  for (let i = 0; i < fbuf.length; i += step) {
    const part = fbuf.subarray(i, Math.min(fbuf.length, i + step));
    withKernels((k, put) => {
      const d = put(new Uint8Array(part.buffer, part.byteOffset, part.byteLength));
      k.tiff_float_map(d.ptr, part.length, nodata, fmin, fspan);
      samples.set(new Uint8Array(k.memory.buffer, k.result_ptr() >>> 0, k.result_len() >>> 0), i);
      k.result_clear();
    });
  }
}

// 【変更 0.1731】0〜255 にそろえたサンプルを、色の形式 (Photometric) ごとに RGBA にする。0.1714 までは decode の中にあった
interface SampleSet {
  samples: Uint8Array; spp: number; outW: number; outH: number; photometric: number; extraSamples: number[]; palette: number[] | null;
  pidx: Uint16Array | null; tags: TiffTags; bps: number; yccPlanar: boolean; cbcr: Uint8Array[] | null;
  yccP: Float64Array | null; yh: number; yv: number; cW: number;
}
// 読んだ標本を画面に出す RGBA にする (写真の解釈ごとの変換に渡す)
function samplesToRgba(S: SampleSet): Uint8Array<ArrayBuffer> {
  const { spp, outW, outH, photometric, palette, yccPlanar, cbcr, yccP } = S;
  const rgbaOut = new Uint8Array(outW * outH * 4);   // 【変更 0.871】返す絵の大きさ
  const n = outW * outH;
  // 【追加 0.975】面順次の YCbCr: 間引いた Cb・Cr を Y の画素に割り当て (隣の画素に写す。libtiff と同じ)、RGB にする
  if (yccPlanar && cbcr && yccP) mergePlanarYcc(S, cbcr, yccP);
  if (photometric === 3 && palette) paletteToRgba(S, palette, rgbaOut, n);
  else if (photometric === 5) inkToRgba(S, rgbaOut, n);   // CMYK・インクの版 (【変更 0.975】版が 4 つ未満のものもここで。0.974 までは灰色として明暗が逆に出た)
  else if (photometric === 8 || photometric === 9) labSamplesToRgba(S, rgbaOut, n);   // 【追加 0.766】CIELab (L は 0〜255 で 0〜100)
  else if (spp >= 3) colorToRgba(S, rgbaOut, n);
  else grayToRgba(S, rgbaOut, n);
  return rgbaOut;
}

// 【追加 0.975】透明度 (ExtraSamples の 1 = 色に掛けてある・2 = 掛けていない) の欄。色の欄 (nColor 個) の次の欄を使う。無ければ -1
function alphaCol(spp: number, extraSamples: number[], nColor: number) { return spp > nColor && (extraSamples[0] === 1 || extraSamples[0] === 2) ? nColor : -1; }
// 【変更 0.6931】以下の 4 つ (面順次の YCbCr・パレット・インク・CIELab) の画素ごとの計算は rust/kernels の tiff_ycc_merge・tiff_palette・
//   tiff_ink・tiff_lab (0.6930 までの TypeScript をそのまま写した。tests/unit/ref/tiff-decoder-ts.ts)。画素の範囲を区切って呼ぶ
function mergePlanarYcc(S: SampleSet, cbcr: Uint8Array[], yccP: Float64Array) {
  const { samples, spp, outW, outH, yh, yv, cW } = S;
  const prm = new Float64Array(15);
  prm.set(yccP); prm[13] = yh; prm[14] = yv;
  const rows = Math.max(1, Math.floor((8 << 20) / Math.max(1, outW * spp)));
  for (let y0 = 0; y0 < outH; y0 += rows) {
    const r = Math.min(rows, outH - y0), c0 = (y0 / yv) | 0, c1 = (((y0 + r - 1) / yv) | 0) + 1;
    withKernels((k, put) => {
      const s = put(samples.subarray(y0 * outW * spp, (y0 + r) * outW * spp));
      const cb = put(cbcr[0].subarray(c0 * cW, c1 * cW)), cr = put(cbcr[1].subarray(c0 * cW, c1 * cW));
      k.tiff_ycc_merge(s.ptr, outW, r, spp, cb.ptr, cr.ptr, cb.len, cW, y0, c0, put(new Uint8Array(prm.buffer)).ptr);
      samples.set(new Uint8Array(k.memory.buffer, k.result_ptr() >>> 0, k.result_len() >>> 0), y0 * outW * spp);
      k.result_clear();
    });
  }
}
// 色の表 (パレット) の番号を RGBA にする。色は番号 (0〜65535) ごとに JS の式のまま先に表にする (番号が表の外なら最後の色、
// 表の長さが 3 の倍数でないときの undefined も 0)
/* 【変更 0.11971】部品の口が変わったので、0.6930 までの TypeScript (tiff-decoder-ts.ts) に戻した (試験のため) */ function paletteToRgba(S: SampleSet, palette: number[], rgbaOut: Uint8Array, n: number) {
  const { samples, spp, extraSamples, pidx } = S;
  const entries = palette.length / 3;
  const pa = alphaCol(spp, extraSamples, 1);   // 【追加 0.975】パレット + 透明度 (TIFF 6.0 の 18 章: 掛けてあるのは色の表の方)
  for (let i = 0; i < n; i++) {
    // 【変更 0.975】色の番号はそのままの値 (pidx) で引く。0.974 までは 0〜255 に縮めた値から戻していた (8 ビットまで)
    let pi = pidx ? pidx[i] : 0;
    if (pi >= entries) pi = entries - 1;
    rgbaOut[i * 4] = palette[pi] >> 8;
    rgbaOut[i * 4 + 1] = palette[entries + pi] >> 8;
    rgbaOut[i * 4 + 2] = palette[2 * entries + pi] >> 8;
    rgbaOut[i * 4 + 3] = pa >= 0 ? samples[i * spp + pa] : 255;
  }
}
// 印刷のインク (CMYK・特色) の量を RGBA にする
/* 【変更 0.11971】部品の口が変わったので、0.6930 までの TypeScript (tiff-decoder-ts.ts) に戻した (試験のため) */ function inkToRgba(S: SampleSet, rgbaOut: Uint8Array, n: number) {
  const { samples, spp, extraSamples, tags, bps } = S;
  // 【追加 0.975】インクの数 (NumberOfInks 334。既定は 4) と DotRange (336。0% と 100% の網点に当たる値、既定は 0 と 2^bps - 1) を見る
  // (TIFF 6.0 の 16 章)。InkSet (332) が 2 (CMYK でない) で版が 1 つなら、インクの量を灰色の濃さにする。2 つ以上の CMYK でない
  // インクは色が決まらないので、前の 4 つを CMYK として描く (今まで通り)
  const inks = Math.min(spp, t1(tags, 334, spp - extraSamples.length) || spp);
  const dr = tags[336] || [];
  const dfull = 2 ** bps - 1;   // DotRange はファイルの値の幅。ここのサンプルは 0〜255 にそろえてあるので、同じ割合にする
  const dotLo = (k: number) => (dr.length >= 2 * inks ? dr[2 * k] : dr.length >= 2 ? dr[0] : 0) * 255 / dfull;
  const dotHi = (k: number) => (dr.length >= 2 * inks ? dr[2 * k + 1] : dr.length >= 2 ? dr[1] : dfull) * 255 / dfull;
  const dl = [0, 1, 2, 3].map(dotLo), dh = [0, 1, 2, 3].map(dotHi);
  const ink = (v: number, k: number) => { const t = dh[k] > dl[k] ? (v - dl[k]) / (dh[k] - dl[k]) * 255 : v; return t < 0 ? 0 : t > 255 ? 255 : t; };
  const ca = alphaCol(spp, extraSamples, inks);
  // 【変更 0.869】掛け算の式 (R = (255 - C) × (255 - K) / 255。libtiff の RGBA の読み取りと同じ) にした。0.868 までの足し算の式
  // (R = 255 - min(255, C + K)) は、K の多い所がすぐ真っ黒になり、PDFium の経路 (Acrobat に近い換算) と色が大きく違った。
  // flower-separated-contig-08.tif を同じ絵の RGB 版と比べると、平均の差は 足し算 70・掛け算 42・PDFium 35。掛け算と PDFium の差は 9。
  // 包める CMYK は PDFium で描く (formats/image/tiff-queue の tiffPdfiumWanted) ので、この式を使うのは包めないもの (面順次・アルファ付きなど) だけ
  for (let i5 = 0; i5 < n; i5++) {
    const A5 = ca >= 0 ? samples[i5 * spp + ca] : 255;
    if (inks < 4) {   // 版が 1〜3 つ: 1 つ目のインクの量を濃さにする
      const g5 = Math.round(255 - ink(samples[i5 * spp], 0));
      rgbaOut[i5 * 4] = rgbaOut[i5 * 4 + 1] = rgbaOut[i5 * 4 + 2] = g5; rgbaOut[i5 * 4 + 3] = A5;
      continue;
    }
    const C = ink(samples[i5 * spp], 0), M = ink(samples[i5 * spp + 1], 1), Y = ink(samples[i5 * spp + 2], 2), K = 255 - ink(samples[i5 * spp + 3], 3);
    rgbaOut[i5 * 4] = Math.round((255 - C) * K / 255);
    rgbaOut[i5 * 4 + 1] = Math.round((255 - M) * K / 255);
    rgbaOut[i5 * 4 + 2] = Math.round((255 - Y) * K / 255);
    rgbaOut[i5 * 4 + 3] = A5;
  }
}
// CIELab・ICCLab を RGBA にする。a・b は、CIELab (8) では符号つき 8 ビット (規格・libtiff・Pillow と同じ)、ICCLab (9) では 128 を 0 とする符号なし。
// 白は D50、sRGB へは Bradford で合わせた行列
function labSamplesToRgba(S: SampleSet, rgbaOut: Uint8Array, n: number) {
  const { samples, spp, extraSamples, photometric } = S;
  const alpha = spp >= 4 && extraSamples.length ? 1 : 0;
  byPixelRanges(samples, spp, rgbaOut, n, (k, _put, d, count) => k.tiff_lab(d, count, spp, photometric === 9 ? 1 : 0, alpha));
}

// RGB・YCbCr (変換後) を RGBA にする (透明度を掛けてあれば戻す)
function colorToRgba(S: SampleSet, rgbaOut: Uint8Array, n: number) {
  const { samples, spp, extraSamples, photometric, tags, bps } = S;
  const hasAlpha = spp >= 4 && extraSamples.length > 0;
  // 【追加 0.953】ExtraSamples が 1 (色に透明度を掛けてある) のときは、色を透明度で割って戻す (画面は掛けていない色を待つ)。
  // 0.952 までは掛けたままで、半透明の所が暗く出た (0.952 のレビュー M-4)
  const premul = hasAlpha && extraSamples[0] === 1;
  // 【追加 0.975】RGB の ReferenceBlackWhite (532。黒と白に当たる値の組、既定は 0 と 2^bps - 1) で幅を広げる (TIFF 6.0 の 20 章)。
  // 0.974 までは見ておらず、映像の 16〜235 の幅で書いた絵が白っぽく出た
  let rbw = photometric === 2 && tags[532] && tags[532].length >= 6 ? tags[532].map((v: number) => v * 255 / (2 ** bps - 1)) : null;
  if (rbw && rbw[0] === 0 && rbw[2] === 0 && rbw[4] === 0 && rbw[1] === 255 && rbw[3] === 255 && rbw[5] === 255) rbw = null;
  // 【追加 0.977】YCbCr の既定の組 (Cb・Cr の黒が中央) が RGB に写し残されたものは見ない (YCbCr から RGB に直す道具が 532 を写すことがある。
  // そのまま使うと緑・青の下半分が 0 になる。libtiff は RGB で 532 を見ない)
  if (rbw && rbw[0] < rbw[2] && Math.abs(rbw[2] - 128) < 1 && Math.abs(rbw[4] - 128) < 1) rbw = null;
  // 広げ方: 黒と白の値 (lo・hi) が hi > lo なら round((v − lo) × 255 / (hi − lo)) を 0〜255 に。そうでなければそのまま (rust/kernels の tiff_color)
  // 【変更 0.6345】画素ごとの変換は rust/kernels (WebAssembly) の tiff_color (0.6344 までの TypeScript の繰り返しをそのまま写した。結果は 1 バイトも同じ)
  const flags = (hasAlpha ? 1 : 0) | (premul ? 2 : 0) | (rbw ? 4 : 0);
  const rb = new Float64Array(6);
  if (rbw) rb.set(rbw.slice(0, 6));
  byPixelRanges(samples, spp, rgbaOut, n, (k, put, d, count) => k.tiff_color(d, count, spp, flags, put(new Uint8Array(rb.buffer)).ptr));
}
// 灰色 (0 が白か黒か) を RGBA にする
function grayToRgba(S: SampleSet, rgbaOut: Uint8Array, n: number) {
  const { samples, spp, extraSamples, photometric } = S;
  // 【変更 0.6345】画素ごとの変換は rust/kernels (WebAssembly) の tiff_gray (0.6344 までの TypeScript の繰り返しをそのまま写した。結果は 1 バイトも同じ)。
  //   2 番目の標本を透明度にするのは ExtraSamples が 1 (掛けた透明度) か 2 (掛けていない透明度) のときだけ (【修正 0.860】0.418 のレビュー T6)。掛けてあれば色を戻す (【追加 0.953】M-4)
  const flags = (photometric === 0 ? 1 : 0) | (extraSamples[0] === 1 ? 2 : 0) | (extraSamples[0] === 1 || extraSamples[0] === 2 ? 4 : 0);
  byPixelRanges(samples, spp, rgbaOut, n, (k, _put, d, count) => k.tiff_gray(d, count, spp, flags));
}
// 【追加 0.6345】画素の範囲を区切って計算の芯に渡し、RGBA を rgbaOut に写す。大きな絵 (数億画素) も、部品のメモリーには 1 回に
//   標本 8 MB ほどと RGBA だけを置く (withKernels は部品が 32 MB を超えると使い捨てにするので、その内に収める)
function byPixelRanges(samples: Uint8Array, spp: number, rgbaOut: Uint8Array, n: number,
  call: (k: KernelsExports, put: (b: Uint8Array) => Placed, data: number, count: number, i0: number) => void) {
  const step = Math.max(1, Math.floor((8 << 20) / Math.max(spp, 4)));
  for (let i = 0; i < n; i += step) {
    const count = Math.min(step, n - i);
    withKernels((k, put) => {
      const d = put(samples.subarray(i * spp, (i + count) * spp));
      call(k, put, d.ptr, count, i);
      rgbaOut.set(new Uint8Array(k.memory.buffer, k.result_ptr() >>> 0, k.result_len() >>> 0), i * 4);
      k.result_clear();
    });
  }
}

// ステータスバーと属性パネルに出す「TIFF の諸元」を組み立てる。
// 圧縮方式と測光解釈は数値のままでは伝わらないので日本語名にする。
function pageInfo(tags: TiffTags, comp: number, photometric: number, bps: number, spp: number) {
  const COMP: Record<number, string> = {
    1: '無圧縮', 2: 'CCITT 1D (Modified Huffman)', 3: 'CCITT Group 3 (T.4)',
    4: 'CCITT Group 4 (T.6)', 5: 'LZW', 6: 'JPEG (旧方式)', 7: 'JPEG', 32809: 'ThunderScan', 32766: 'NeXT', 50001: 'WebP', 50002: 'JPEG XL', 52546: 'JPEG XL (DNG)',   // 【追加 0.975】【追加 0.8521】JPEG XL
    8: 'Deflate', 32773: 'PackBits', 32946: 'Deflate'
  };
  const PHOTO: Record<number, string> = { 0: 'WhiteIsZero', 1: 'BlackIsZero', 2: 'RGB', 3: 'パレット', 4: 'マスク', 5: 'CMYK', 6: 'YCbCr', 8: 'CIELab', 9: 'ICCLab' };   // 【変更 0.766】Lab の名前
  return {
    compression: COMP[comp] || ('不明 (' + comp + ')'),
    photometric: PHOTO[photometric] || String(photometric),
    bitsPerSample: bps,
    samplesPerPixel: spp,
    xResolution: t1(tags, 282, null),
    yResolution: t1(tags, 283, null),
    resolutionUnit: ({ 1: '単位なし', 2: 'inch', 3: 'cm' } as Record<number, string>)[t1(tags, 296, 2)] || null,
    software: t1(tags, 305, null),
    description: t1(tags, 270, null)
  };
}

// 【追加 0.506】JPEG が名乗る寸法 (SOF) を読む。見つからなければ null
function jpegSize(u8: Uint8Array) {
  let i = 2;
  while (i + 9 < u8.length) {
    if (u8[i] !== 0xFF) { i++; continue; }
    const m = u8[i + 1];
    if (m === 0xFF) { i++; continue; }
    if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) return { h: (u8[i + 5] << 8) | u8[i + 6], w: (u8[i + 7] << 8) | u8[i + 8] };
    if (m === 0xDA || m === 0xD9) return null;
    if (m === 0xD8 || (m >= 0xD0 && m <= 0xD7) || m === 0x01) { i += 2; continue; }
    i += 2 + ((u8[i + 2] << 8) | u8[i + 3]);
  }
  return null;
}

// 【変更 0.7971】JPEGTables (347。SOI・DQT・DHT…EOI) をストリップ・タイルの JPEG (略式。表を持たない) の前に置き、1 つの JPEG にする。
// 表の末尾の EOI を除いた部分を前置し、ストリップ側は先頭の SOI を落として続ける (libtiff の JPEGDecode・geotiff.js の jpeg と同じ考え)。
// 表が無い・形が違うときは写しをそのまま返す
export function jpegWithTables(jTables: number[] | Uint8Array | null | undefined, strip: Uint8Array): Uint8Array {
  if (!(jTables && jTables.length > 4 && strip.length > 2 && strip[0] === 0xFF && strip[1] === 0xD8)) return strip.slice();
  let n = jTables.length;
  if (jTables[n - 2] === 0xFF && jTables[n - 1] === 0xD9) n -= 2;
  const out = new Uint8Array(n + strip.length - 2);
  for (let i = 0; i < n; i++) out[i] = jTables[i];
  out.set(strip.subarray(2), n);
  return out;
}

// 【追加 0.975】JPEG のフレーム (SOF) の精度・成分の数・可逆かと、Adobe の印 (APP14) の有無を読む。見つからなければ null
function jpegFrame(u8: Uint8Array) {
  let i = 2, adobe = false;
  while (i + 9 < u8.length) {
    if (u8[i] !== 0xFF) { i++; continue; }
    const m = u8[i + 1];
    if (m === 0xFF) { i++; continue; }
    if (m === 0xEE && u8[i + 4] === 0x41 && u8[i + 5] === 0x64 && u8[i + 6] === 0x6F && u8[i + 7] === 0x62 && u8[i + 8] === 0x65) adobe = true;
    if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) {
      return { precision: u8[i + 4], comps: u8[i + 9], lossless: m === 0xC3 || m === 0xC7 || m === 0xCB || m === 0xCF, adobe: adobe || jpegAdobeAfter(u8, i) };
    }
    if (m === 0xDA || m === 0xD9) return null;
    if (m === 0xD8 || (m >= 0xD0 && m <= 0xD7) || m === 0x01) { i += 2; continue; }
    i += 2 + ((u8[i + 2] << 8) | u8[i + 3]);
  }
  return null;
}
// SOF より後ろ (SOS まで) に Adobe の印があるか
function jpegAdobeAfter(u8: Uint8Array, i: number) {
  i += 2 + ((u8[i + 2] << 8) | u8[i + 3]);
  while (i + 9 < u8.length) {
    if (u8[i] !== 0xFF) { i++; continue; }
    const m = u8[i + 1];
    if (m === 0xFF) { i++; continue; }
    if (m === 0xDA || m === 0xD9) return false;
    if (m === 0xEE && u8[i + 4] === 0x41 && u8[i + 5] === 0x64) return true;
    if (m === 0xD8 || (m >= 0xD0 && m <= 0xD7) || m === 0x01) { i += 2; continue; }
    i += 2 + ((u8[i + 2] << 8) | u8[i + 3]);
  }
  return false;
}

// 【追加 0.975】SOI の直後に Adobe の印 (APP14、transform 0 = 色の変換なし / 1 = YCbCr) を入れる
function jpegWithAdobe(u8: Uint8Array, transform: number) {
  const app = [0xFF, 0xEE, 0x00, 0x0E, 0x41, 0x64, 0x6F, 0x62, 0x65, 0x00, 0x64, 0x00, 0x00, 0x00, 0x00, transform];
  const r = new Uint8Array(u8.length + app.length);
  r.set(u8.subarray(0, 2), 0);
  r.set(app, 2);
  r.set(u8.subarray(2), 2 + app.length);
  return r;
}

// 【追加 0.975】旧方式の JPEG (Compression 6、TIFF 6.0 の 22 章。Technical Note 2 で使わないよう改められたもの) の見出しを作る。
// JPEGInterchangeFormat (513) が絵全体の JPEG を指していれば whole にそれを返す。
// そうでなければ、513 の見出し (表) か、JPEGQTables (519)・JPEGDCTables (520)・JPEGACTables (521) から表を作り、
// build(データ, 幅, 高さ) で SOI・表・SOF・SOS・データ・EOI をつないだ JPEG を返す
function ojpegHeader(u8: Uint8Array, tags: TiffTags, photometric: number, spp: number, sub: number[]) {
  const parts: Uint8Array[] = [];
  let sof: Uint8Array | null = null;
  let hasDri = false;
  const ifOff = t1(tags, 513, 0), ifLen = t1(tags, 514, 0);
  if (ifOff > 0 && ifOff + 2 < u8.length && u8[ifOff] === 0xFF && u8[ifOff + 1] === 0xD8) {
    const end = ifLen > 0 ? Math.min(u8.length, ifOff + ifLen) : u8.length;
    let i = ifOff + 2;
    while (i + 3 < end) {
      if (u8[i] !== 0xFF) { i++; continue; }
      const m = u8[i + 1];
      if (m === 0xFF) { i++; continue; }
      if (m === 0xD9) break;
      if (m === 0xDA) {
        // 見出しの中に SOS がある = 絵全体の JPEG
        if (sof) return { whole: u8.subarray(ifOff, end), build: null as unknown as (d: Uint8Array, w: number, h: number) => Uint8Array, restart: true, mcusPerStrip: () => 0, setRestart: () => { /* 使わない */ } };
        break;
      }
      if ((m >= 0xD0 && m <= 0xD7) || m === 0x01) { i += 2; continue; }
      const len = (u8[i + 2] << 8) | u8[i + 3];
      const seg = u8.subarray(i, Math.min(end, i + 2 + len));
      if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) sof = seg.slice();
      else if (m === 0xDB || m === 0xC4 || m === 0xDD) { parts.push(seg); if (m === 0xDD) hasDri = true; }
      i += 2 + len;
    }
  }
  let nc = photometric === 6 || photometric === 2 ? 3 : photometric === 5 ? 4 : 1;
  if (nc > spp) nc = spp;
  let qIds: number[] = [], dcIds: number[] = [], acIds: number[] = [];
  // 表の位置が同じ成分は同じ番号の表を使う
  const tableIds = (offs: number[] | undefined) => {
    const ids: number[] = [], seen: number[] = [];
    for (let k = 0; k < nc; k++) {
      const o = offs?.length ? offs[Math.min(k, offs.length - 1)] : 0;
      let at = seen.indexOf(o);
      if (at < 0) { seen.push(o); at = seen.length - 1; }
      ids.push(Math.min(at, 3));
    }
    return { ids: ids, offs: seen };
  };
  const qt = tableIds(tags[519]), dc = tableIds(tags[520]), ac = tableIds(tags[521]);
  qIds = qt.ids; dcIds = dc.ids; acIds = ac.ids;
  if (!parts.length) {
    if (!tags[519] || !tags[520] || !tags[521]) throw new FormatError('旧方式の JPEG の表 (JPEGQTables・JPEGDCTables・JPEGACTables) がありません。');
    for (let q = 0; q < qt.offs.length && q < 4; q++) {
      const qo = qt.offs[q];
      if (qo + 64 > u8.length) throw new FormatError('旧方式の JPEG の量子化表がファイルの外を指しています。');
      const dqt = new Uint8Array(69);
      dqt.set([0xFF, 0xDB, 0x00, 0x43, q], 0);
      dqt.set(u8.subarray(qo, qo + 64), 5);
      parts.push(dqt);
    }
    const huff = (offs: number[], cls: number) => {
      for (let h = 0; h < offs.length && h < 4; h++) {
        const ho = offs[h];
        if (ho + 16 > u8.length) throw new FormatError('旧方式の JPEG のハフマン表がファイルの外を指しています。');
        let n = 0;
        for (let c = 0; c < 16; c++) n += u8[ho + c];
        if (ho + 16 + n > u8.length) throw new FormatError('旧方式の JPEG のハフマン表がファイルの外を指しています。');
        const dht = new Uint8Array(5 + 16 + n);
        const L = 3 + 16 + n;
        dht.set([0xFF, 0xC4, L >> 8, L & 255, (cls << 4) | h], 0);
        dht.set(u8.subarray(ho, ho + 16 + n), 5);
        parts.push(dht);
      }
    };
    huff(dc.offs, 0);
    huff(ac.offs, 1);
  }
  const ri = t1(tags, 515, 0);
  if (!hasDri && ri > 0) parts.push(new Uint8Array([0xFF, 0xDD, 0x00, 0x04, (ri >> 8) & 255, ri & 255]));
  const restart = hasDri || ri > 0;
  const compIds: number[] = [];
  if (sof && sof.length >= 10) {
    const nf = sof[9];
    for (let f = 0; f < nf && 12 + f * 3 < sof.length; f++) compIds.push(sof[10 + f * 3]);
  } else {
    for (let f2 = 0; f2 < nc; f2++) compIds.push(f2 + 1);
  }
  // ストリップ・タイル 1 つの JPEG の中身に、SOF (大きさを合わせる)・表を足して、1 枚の JPEG にする
  const build = (data: Uint8Array, w: number, h: number) => {
    let sofSeg: Uint8Array;
    if (sof && sof.length >= 10) {
      sofSeg = sof.slice();
      sofSeg[5] = (h >> 8) & 255; sofSeg[6] = h & 255; sofSeg[7] = (w >> 8) & 255; sofSeg[8] = w & 255;
    } else {
      const Ls = 8 + 3 * nc;
      sofSeg = new Uint8Array(2 + Ls);
      sofSeg.set([0xFF, 0xC0, Ls >> 8, Ls & 255, 8, (h >> 8) & 255, h & 255, (w >> 8) & 255, w & 255, nc], 0);
      for (let k = 0; k < nc; k++) {
        const hv = k === 0 && photometric === 6 ? ((sub[0] << 4) | sub[1]) : 0x11;
        sofSeg.set([compIds[k], hv, qIds[k]], 10 + k * 3);
      }
    }
    let sos: Uint8Array | null = null;
    if (!(data.length > 1 && data[0] === 0xFF && data[1] === 0xDA)) {
      const ns = compIds.length, Lo = 6 + 2 * ns;
      sos = new Uint8Array(2 + Lo);
      sos.set([0xFF, 0xDA, Lo >> 8, Lo & 255, ns], 0);
      for (let s = 0; s < ns; s++) sos.set([compIds[s], ((dcIds[s] || 0) << 4) | (acIds[s] || 0)], 5 + s * 2);
      sos.set([0, 63, 0], 5 + ns * 2);
    }
    const eoi = !(data.length > 1 && data[data.length - 2] === 0xFF && data[data.length - 1] === 0xD9);
    let size = 2 + sofSeg.length + (sos ? sos.length : 0) + data.length + (eoi ? 2 : 0);
    parts.forEach((p) => { size += p.length; });
    let r = new Uint8Array(size), at = 0;
    r[0] = 0xFF; r[1] = 0xD8; at = 2;
    parts.forEach((p) => { r.set(p, at); at += p.length; });
    r.set(sofSeg, at); at += sofSeg.length;
    if (sos) { r.set(sos, at); at += sos.length; }
    r.set(data, at); at += data.length;
    if (eoi) { r[at] = 0xFF; r[at + 1] = 0xD9; }
    return r;
  };
  // MCU の大きさ (成分の間引きの最大 × 8)
  let hMax = 1, vMax = 1;
  if (sof && sof.length >= 10) {
    for (let g = 0; g < sof[9] && 12 + g * 3 < sof.length; g++) { hMax = Math.max(hMax, sof[11 + g * 3] >> 4); vMax = Math.max(vMax, sof[11 + g * 3] & 15); }
  } else if (photometric === 6) { hMax = sub[0]; vMax = sub[1]; }
  const mcusPerStrip = (w: number, rows: number) => rows % (8 * vMax) === 0 ? Math.ceil(w / (8 * hMax)) * (rows / (8 * vMax)) : 0;
  const setRestart = (n: number) => { parts.push(new Uint8Array([0xFF, 0xDD, 0x00, 0x04, (n >> 8) & 255, n & 255])); };
  return { whole: null as Uint8Array | null, build: build, restart: restart, mcusPerStrip: mcusPerStrip, setRestart: setRestart };
}

// JPEG 圧縮された TIFF を、ブラウザのデコーダに任せて RGBA 画素へ展開する。
// JPEG デコーダを自前で書くのは割に合わないので、Blob にして
// createImageBitmap へ渡す。ここはワーカーの中で DOM の canvas が
// 使えないため、OffscreenCanvas がある環境ではそれを使う。
async function blobToRgbaRaw(blob: Blob) {
  if (typeof createImageBitmap === 'undefined') {
    throw new UserError('この環境ではJPEG圧縮TIFFを展開できません。');
  }
  const bmp = await createImageBitmap(blob);
  let cv: OffscreenCanvas | null = null, cv2: HTMLCanvasElement | null = null;   // 【変更 0.381】後片付けのため try の外で宣言
  try {
  let cx;
  if (typeof OffscreenCanvas !== 'undefined') {
    cv = new OffscreenCanvas(bmp.width, bmp.height);
    cx = cv.getContext('2d');
  } else if (typeof document !== 'undefined') {
    cv2 = document.createElement('canvas');
    cv2.width = bmp.width; cv2.height = bmp.height;
    cx = cv2.getContext('2d');
  } else {
    throw new UserError('この環境ではJPEG圧縮TIFFを展開できません。');
  }
  if (!cx) throw new UserError('この環境ではJPEG圧縮TIFFを展開できません (canvas が使えません)。');
  cx.drawImage(bmp, 0, 0);
  const id = cx.getImageData(0, 0, bmp.width, bmp.height);
  return { width: id.width, height: id.height, data: new Uint8Array(id.data.buffer) };
  } finally {
    bmp.close();
    if (cv) { cv.width = 0; cv.height = 0; }
    if (cv2) { cv2.width = 0; cv2.height = 0; }
  }
}

export const TiffDecoder = {
  listPages: listPages,
  decode: decode,
  pageCount: (buffer: ArrayBuffer) => listPages(buffer).length,
  // テスト用に内部関数も公開する
  _internal: { decodeCCITT: decodeCCITT, decodeLZW: decodeLZW, decodePackBits: decodePackBits, inflate: inflate, jpegSize: jpegSize, decodeThunder: decodeThunder, decodeNext: decodeNext, jpegFrame: jpegFrame, jpegWithAdobe: jpegWithAdobe, ojpegHeader: ojpegHeader, applyPredictor: applyPredictor, colorToRgba: colorToRgba, grayToRgba: grayToRgba }   // 【変更 0.975】試験のため (applyPredictor は 0.6342、colorToRgba・grayToRgba は 0.6345)
};
// 【追加 0.685】PDFium で描く経路 (tiff-pdf.ts・本体の formats/image/tiff-queue) が、ページの一覧と諸元をこのデコーダーと同じものにするために使う
export { listPages, pageInfo, jpegSize, jpegFrame };   // 【変更 0.7971】jpegSize・jpegFrame (PDF に包む側が JPEG の大きさと形を見る)
