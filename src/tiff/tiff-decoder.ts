import { FormatError, UserError } from '../common/errors';   // 【追加 0.567】
import { TIFF_DECODE_BYTES, TIFF_IFD_PAGES, TIFF_LZW_CODES, TIFF_PIXELS, TIFF_REDUCE_PIXELS, TIFF_TAG_VALUES, TIFF_TAG_VALUE_BUDGET } from '../common/limits';   // 【変更 0.516】上限は台帳から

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

// ---- ビットリーダ (MSB first) ---------------------------------------------------
// 【変更 0.328】関数と prototype で作っていたものを class にした (型を書くため。中身は同じ)
class BitReader {
  declare d: Uint8Array;
  declare pos: number;
  declare len: number;
  constructor(u8: Uint8Array) {
    this.d = u8;
    this.pos = 0;   // bit position
    this.len = u8.length * 8;
  }
  peek(n: number) {
    // 【変更 0.639】3 バイトをまとめて読む。1 ビットずつ回していて、G4 の大きな図面で遅かった。
    // データの外は 0 として読む (1 ビットずつのときと同じ)
    const p = this.pos;
    if (n <= 17 && p >= 0) {
      const b = p >> 3, d = this.d;
      return ((((d[b] | 0) << 16) | ((d[b + 1] | 0) << 8) | (d[b + 2] | 0)) >>> (24 - (p & 7) - n)) & ((1 << n) - 1);
    }
    let v = 0;
    for (let i = 0; i < n; i++) {
      const bit = (p + i < this.len) ? ((this.d[(p + i) >> 3] >> (7 - ((p + i) & 7))) & 1) : 0;
      v = (v << 1) | bit;
    }
    return v;
  }
  skip(n: number) { this.pos += n; }
  read(n: number) { const v = this.peek(n); this.pos += n; return v; }
  eof() { return this.pos >= this.len; }
  align() { this.pos = (this.pos + 7) & ~7; }
}
/** IFD のタグ → 値の並び (数。ASCII (型 2) だけは文字列 1 つ) */
export type TiffTags = Record<number, any[]>;   // 【変更 0.685】export (tiff-pdf が使う)
/** ページ 1 枚 (IFD) */
export interface TiffPage { tags: TiffTags; width: number; height: number; le: boolean; }
/** CCITT の引き表 (長さ別: 符号値 → 連続画素数) */
type CcittTable = Record<number, number>[];

// ---- CCITT 符号表 ---------------------------------------------------------------
// [run, "ビット列"] の素直な表から、長さ別のルックアップを作る。
const WHITE_TERM: [number, string][] = [
  [0, '00110101'], [1, '000111'], [2, '0111'], [3, '1000'], [4, '1011'], [5, '1100'],
  [6, '1110'], [7, '1111'], [8, '10011'], [9, '10100'], [10, '00111'], [11, '01000'],
  [12, '001000'], [13, '000011'], [14, '110100'], [15, '110101'], [16, '101010'],
  [17, '101011'], [18, '0100111'], [19, '0001100'], [20, '0001000'], [21, '0010111'],
  [22, '0000011'], [23, '0000100'], [24, '0101000'], [25, '0101011'], [26, '0010011'],
  [27, '0100100'], [28, '0011000'], [29, '00000010'], [30, '00000011'], [31, '00011010'],
  [32, '00011011'], [33, '00010010'], [34, '00010011'], [35, '00010100'], [36, '00010101'],
  [37, '00010110'], [38, '00010111'], [39, '00101000'], [40, '00101001'], [41, '00101010'],
  [42, '00101011'], [43, '00101100'], [44, '00101101'], [45, '00000100'], [46, '00000101'],
  [47, '00001010'], [48, '00001011'], [49, '01010010'], [50, '01010011'], [51, '01010100'],
  [52, '01010101'], [53, '00100100'], [54, '00100101'], [55, '01011000'], [56, '01011001'],
  [57, '01011010'], [58, '01011011'], [59, '01001010'], [60, '01001011'], [61, '00110010'],
  [62, '00110011'], [63, '00110100']
];
const WHITE_MAKEUP: [number, string][] = [
  [64, '11011'], [128, '10010'], [192, '010111'], [256, '0110111'], [320, '00110110'],
  [384, '00110111'], [448, '01100100'], [512, '01100101'], [576, '01101000'],
  [640, '01100111'], [704, '011001100'], [768, '011001101'], [832, '011010010'],
  [896, '011010011'], [960, '011010100'], [1024, '011010101'], [1088, '011010110'],
  [1152, '011010111'], [1216, '011011000'], [1280, '011011001'], [1344, '011011010'],
  [1408, '011011011'], [1472, '010011000'], [1536, '010011001'], [1600, '010011010'],
  [1664, '011000'], [1728, '010011011']
];
const BLACK_TERM: [number, string][] = [
  [0, '0000110111'], [1, '010'], [2, '11'], [3, '10'], [4, '011'], [5, '0011'],
  [6, '0010'], [7, '00011'], [8, '000101'], [9, '000100'], [10, '0000100'],
  [11, '0000101'], [12, '0000111'], [13, '00000100'], [14, '00000111'], [15, '000011000'],
  [16, '0000010111'], [17, '0000011000'], [18, '0000001000'], [19, '00001100111'],
  [20, '00001101000'], [21, '00001101100'], [22, '00000110111'], [23, '00000101000'],
  [24, '00000010111'], [25, '00000011000'], [26, '000011001010'], [27, '000011001011'],
  [28, '000011001100'], [29, '000011001101'], [30, '000001101000'], [31, '000001101001'],
  [32, '000001101010'], [33, '000001101011'], [34, '000011010010'], [35, '000011010011'],
  [36, '000011010100'], [37, '000011010101'], [38, '000011010110'], [39, '000011010111'],
  [40, '000001101100'], [41, '000001101101'], [42, '000011011010'], [43, '000011011011'],
  [44, '000001010100'], [45, '000001010101'], [46, '000001010110'], [47, '000001010111'],
  [48, '000001100100'], [49, '000001100101'], [50, '000001010010'], [51, '000001010011'],
  [52, '000000100100'], [53, '000000110111'], [54, '000000111000'], [55, '000000100111'],
  [56, '000000101000'], [57, '000001011000'], [58, '000001011001'], [59, '000000101011'],
  [60, '000000101100'], [61, '000001011010'], [62, '000001100110'], [63, '000001100111']
];
const BLACK_MAKEUP: [number, string][] = [
  [64, '0000001111'], [128, '000011001000'], [192, '000011001001'], [256, '000001011011'],
  [320, '000000110011'], [384, '000000110100'], [448, '000000110101'],
  [512, '0000001101100'], [576, '0000001101101'], [640, '0000001001010'],
  [704, '0000001001011'], [768, '0000001001100'], [832, '0000001001101'],
  [896, '0000001110010'], [960, '0000001110011'], [1024, '0000001110100'],
  [1088, '0000001110101'], [1152, '0000001110110'], [1216, '0000001110111'],
  [1280, '0000001010010'], [1344, '0000001010011'], [1408, '0000001010100'],
  [1472, '0000001010101'], [1536, '0000001011010'], [1600, '0000001011011'],
  [1664, '0000001100100'], [1728, '0000001100101']
];
const EXT_MAKEUP: [number, string][] = [
  [1792, '00000001000'], [1856, '00000001100'], [1920, '00000001101'],
  [1984, '000000010010'], [2048, '000000010011'], [2112, '000000010100'],
  [2176, '000000010101'], [2240, '000000010110'], [2304, '000000010111'],
  [2368, '000000011100'], [2432, '000000011101'], [2496, '000000011110'],
  [2560, '000000011111']
];

// CCITT の符号表を「ビット長ごとの引き表」に組み替える。
//
// FAX 符号は可変長 (2〜14 ビット) のハフマン符号なので、読む側は
// 「2 ビット読んで表に有るか、無ければ 3 ビット…」と伸ばしながら探す。
// そのため長さ別に分けた表 byLen[長さ][符号値] = 連続画素数 を作る。
function buildTable(lists: [number, string][][]) {
  // byLen[len] = { code -> run }
  const byLen: CcittTable = [];
  lists.forEach(function (list) {
    list.forEach(function (e) {
      const run = e[0], bits = e[1], len = bits.length;
      if (!byLen[len]) byLen[len] = {};
      byLen[len][parseInt(bits, 2)] = run;
    });
  });
  return byLen;
}
const WHITE_TABLE = buildTable([WHITE_TERM, WHITE_MAKEUP, EXT_MAKEUP]);
const BLACK_TABLE = buildTable([BLACK_TERM, BLACK_MAKEUP, EXT_MAKEUP]);

// 「同じ色が続く長さ」を 1 つ読む。
//
// CCITT では 64 以上の長さを makeup 符号 (64 の倍数) と
// terminating 符号 (0〜63) の組で表す。1728 画素なら
// makeup 1728 + terminating 0 のように続くので、terminating が
// 来るまで足し込む。guard は壊れたデータで無限に回らないための保険。
// 戻り値 -1 は「表に無い符号が来た」= これ以上読めない、の意。
function readRun(br: BitReader, table: CcittTable) {
  // makeup を積みながら terminating (<64) が来るまで読む
  let total = 0;
  for (let guard = 0; guard < 64; guard++) {
    let found = -1, flen = 0;
    const v14 = br.peek(14);   // 【変更 0.639】長さごとに読み直さず、14 ビットを 1 回読んで頭から切り出す
    for (let len = 2; len <= 14; len++) {
      const t = table[len];
      if (!t) continue;
      const v = v14 >>> (14 - len);
      if (t[v] !== undefined) { found = t[v]; flen = len; break; }
    }
    if (found < 0) return total > 0 ? total : -1;
    br.skip(flen);
    total += found;
    if (found < 64) return total;   // terminating code
  }
  return total;
}

// 変化点リスト(cur)から 1 行分の 0/1 画素を書き出す
function fillRow(rowBuf: Uint8Array, changes: number[], width: number) {
  let color = 0, pos = 0;
  for (let i = 0; i < changes.length && pos < width; i++) {
    const end = Math.min(changes[i], width);
    if (color) { for (let x = pos; x < end; x++) rowBuf[x] = 1; }
    pos = end;
    color ^= 1;
  }
  if (color) { for (let x2 = pos; x2 < width; x2++) rowBuf[x2] = 1; }
}

// 1 行を「1 次元符号 (MH)」として読む。
//
// 出力の changes は「色が変わる位置」の配列で、必ず白から始まる。
// 例: 白 10 / 黒 5 / 白 … なら [10, 15, …]。
// 画素の並びではなく変化点で持つのは、次の行を 2 次元符号で読むときに
// 参照行として使うためで、CCITT の仕様がその形を前提にしている。
// 【追加 0.975】非圧縮モード (T.4 の 4.5・T.6 の 2.3、TIFF 6.0 の 11 章 Uncompressed Mode)。入口の符号の後は、0 が白・1 が黒の画素を
// そのまま並べ、0 が 5 つ続くたびに 1 を挟む。「0000001t」の前の 0 の数 (0〜4) だけ白を足して抜け、t が次の連なりの色。
// st は今の位置 (pos) と、今続いている色 (color。changes の数の偶奇と同じ)。色が変わる所を changes に足す。
// 0.974 までは入口の符号を知らず、そこで行の展開をやめていた (T4Options・T6Options の bit 1 の付いたファイル)
function readUncompressed(br: BitReader, width: number, st: { pos: number; color: number }, changes: number[]) {
  const put = function (c: number) {
    if (st.pos >= width) return;
    if (c !== st.color) { changes.push(st.pos); st.color = c; }
    st.pos++;
  };
  for (let guard = 0; guard < 1 << 20; guard++) {
    if (br.eof()) return false;
    let z = 0;
    while (z < 11 && br.peek(z + 1) === 0) z++;
    if (z >= 11) return false;                        // 0 が 11 以上続くのは EOL など。抜けの符号ではない
    br.skip(z + 1);
    if (z <= 4) { for (let k = 0; k < z; k++) put(0); put(1); }
    else if (z === 5) { for (let k2 = 0; k2 < 5; k2++) put(0); }
    else {                                            // 0000001t … 00000000001t: (z - 6) 個の白の後に抜ける
      for (let k3 = 0; k3 < z - 6; k3++) put(0);
      const t = br.read(1);
      if (t !== st.color) { changes.push(st.pos); st.color = t; }
      return true;
    }
  }
  return false;
}

function decode1DRow(br: BitReader, width: number, changes: number[]) {
  let pos = 0, color = 0;
  while (pos < width) {
    if (br.peek(12) === 15) {                    // 【追加 0.975】非圧縮モードの入口 (1 次元: 000000001111)
      br.skip(12);
      const st = { pos: pos, color: color };
      if (!readUncompressed(br, width, st, changes)) return false;
      pos = st.pos; color = st.color;
      continue;
    }
    const run = readRun(br, color ? BLACK_TABLE : WHITE_TABLE);
    if (run < 0) return false;
    pos += run;
    if (pos > width) pos = width;
    changes.push(pos);
    color ^= 1;
  }
  return true;
}

// 1 行を「2 次元符号 (MR/MMR)」として読む。G4 はこれだけを使う。
//
// 2 次元符号は「1 つ上の行との差分」で表す。用語は T.4/T.6 の規定どおり:
//   a0 … 今見ている位置        a1 … 次に色が変わる位置
//   b1 … 参照行で a0 より右にある、a0 と反対色への最初の変化点
//   b2 … b1 の次の変化点
// 垂直モードなら a1 を b1 からの ±3 画素以内で表し、水平モードなら
// 1 次元と同じ長さ符号を 2 つ読み、パスモードなら b2 まで進む。
// ref は 1 つ上の行の変化点配列 (最初の行は「全部白」として空配列)。
function decode2DRow(br: BitReader, width: number, ref: number[], changes: number[]) {
  // 【修正 0.209】参照行は毎回頭から探さず、前の位置から進める (変化の多い行で 2 乗の時間がかかっていた)
  let a0 = -1, color = 0, i = 0;
  while (a0 < width) {
    // b1 / b2 を参照行から求める
    while (i > 0 && ref[i - 1] > a0) i--;
    while (i < ref.length && ref[i] <= a0) i++;
    if ((i & 1) !== color) i++;
    let b1 = (i < ref.length) ? ref[i] : width;
    let b2 = (i + 1 < ref.length) ? ref[i + 1] : width;
    if (b1 > width) b1 = width;
    if (b2 > width) b2 = width;

    // モード符号
    if (br.peek(1) === 1) {                      // V0 : 1
      br.skip(1);
      changes.push(b1); a0 = b1; color ^= 1;
    } else if (br.peek(3) === 1) {               // H : 001
      br.skip(3);
      const s = (a0 < 0) ? 0 : a0;
      const r1 = readRun(br, color ? BLACK_TABLE : WHITE_TABLE);
      const r2 = readRun(br, color ? WHITE_TABLE : BLACK_TABLE);
      if (r1 < 0 || r2 < 0) return false;
      const a1 = Math.min(width, s + r1);
      const a2 = Math.min(width, a1 + r2);
      changes.push(a1); changes.push(a2);
      a0 = a2;
    } else if (br.peek(4) === 1) {               // Pass : 0001
      br.skip(4);
      a0 = b2;
    } else if (br.peek(3) === 3) {               // VR1 : 011
      br.skip(3);
      const p = Math.min(width, b1 + 1);
      changes.push(p); a0 = p; color ^= 1;
    } else if (br.peek(3) === 2) {               // VL1 : 010
      br.skip(3);
      const p2 = Math.max(0, b1 - 1);
      changes.push(p2); a0 = p2; color ^= 1;
    } else if (br.peek(6) === 3) {               // VR2 : 000011
      br.skip(6);
      const p3 = Math.min(width, b1 + 2);
      changes.push(p3); a0 = p3; color ^= 1;
    } else if (br.peek(6) === 2) {               // VL2 : 000010
      br.skip(6);
      const p4 = Math.max(0, b1 - 2);
      changes.push(p4); a0 = p4; color ^= 1;
    } else if (br.peek(7) === 3) {               // VR3 : 0000011
      br.skip(7);
      const p5 = Math.min(width, b1 + 3);
      changes.push(p5); a0 = p5; color ^= 1;
    } else if (br.peek(7) === 2) {               // VL3 : 0000010
      br.skip(7);
      const p6 = Math.max(0, b1 - 3);
      changes.push(p6); a0 = p6; color ^= 1;
    } else if (br.peek(10) === 15) {             // 【追加 0.975】非圧縮モードの入口 (2 次元の拡張: 0000001111)
      br.skip(10);
      const st = { pos: a0 < 0 ? 0 : a0, color: color };
      if (!readUncompressed(br, width, st, changes)) return false;
      a0 = st.pos; color = st.color;
    } else {
      return false;                              // EOL / EOFB / 未対応の拡張
    }
  }
  return true;
}

function skipEol(br: BitReader) {
  // 000000000001 (12bit) の EOL を、詰めビットを飛ばしつつ読み捨てる
  let skipped = false;
  for (let guard = 0; guard < 64; guard++) {
    if (br.eof()) return skipped;
    if (br.peek(12) === 1) { br.skip(12); skipped = true; continue; }
    if (br.peek(1) === 0 && br.peek(12) === 0) { br.skip(1); continue; } // fill bits
    break;
  }
  return skipped;
}

/**
 * CCITT G3/G4 を 1bpp の Uint8Array(0=白,1=黒) に展開する。
 * mode: 2 = modified Huffman, 3 = G3, 4 = G4
 */
// 【変更 0.986】onRow を渡すと、1 画素 1 バイトの絵 (width × height バイト) を作らず、行ごとに変化点の並び (fillRow と同じ形) を渡す。
// 返すのは空の配列。本体の decode は、間引く行を飛ばしながら返す絵へ直に書く (26456×9368 の 1 ストリップで 2.5 億バイトを確保していた)
function decodeCCITT(u8: Uint8Array, width: number, height: number, mode: number, t4options: number, byteAlign: boolean, onRow?: (y: number, changes: number[]) => void) {
  const br = new BitReader(u8);
  const out = new Uint8Array(onRow ? 0 : width * height);
  let ref = [width, width];
  const g3_2d = (mode === 3) && ((t4options & 1) !== 0);

  for (let y = 0; y < height; y++) {
    if (br.eof()) break;
    const changes: number[] = [];
    let ok;

    if (mode === 2) {
      // modified Huffman は行の先頭がバイト境界に揃う
      br.align();
      ok = decode1DRow(br, width, changes);
    } else if (mode === 3) {
      // 【修正 0.209】EOL のバイト揃え (T4Options の 4) は、EOL の「終わり」が揃うように前に 0 を詰めるもの。
      // 先に align() すると EOL の頭の 0 を飛ばして EOL を見失っていた。詰めた 0 は skipEol が読み飛ばす。
      skipEol(br);
      let rowIs2D = false;
      if (g3_2d) { rowIs2D = (br.read(1) === 0); }
      ok = rowIs2D ? decode2DRow(br, width, ref, changes) : decode1DRow(br, width, changes);
    } else {
      if (byteAlign) br.align();
      ok = decode2DRow(br, width, ref, changes);
    }
    if (!ok && changes.length === 0) break;

    if (onRow) onRow(y, changes); else fillRow(out.subarray(y * width, (y + 1) * width), changes, width);
    changes.push(width); changes.push(width);
    ref = changes;
  }
  return out;
}

// ---- PackBits -------------------------------------------------------------------
function decodePackBits(u8: Uint8Array, expected: number) {
  const out = new Uint8Array(expected);
  let o = 0, i = 0;
  while (i < u8.length && o < expected) {
    const n = u8[i++];
    if (n < 128) {
      const c = n + 1;
      for (let k = 0; k < c && o < expected && i < u8.length; k++) out[o++] = u8[i++];
    } else if (n > 128) {
      const c2 = 257 - n;
      const v = u8[i++];
      for (let k2 = 0; k2 < c2 && o < expected; k2++) out[o++] = v;
    } // n === 128 は no-op
  }
  return out;
}

// ---- LZW (TIFF 版: MSB first, early change) --------------------------------------
// 【変更 0.639】辞書の語を配列で持ち、符号ごとに concat で新しい配列を作っていたのをやめ、
// 「1 つ前の語の番号 + 最後の 1 バイト」の表で持つ。語は後ろから前へたどって書き出す。
// 51 MB の写真で 12 秒かかっていた。読み方 (符号長の伸ばし方・壊れたデータでの止まり方) は変えていない。
// 【変更 0.975】compat = 古い形 (TIFF 5.0 より前の書き手。ビットを下位から詰め、符号の幅は辞書が 512・1024・2048 に「達してから」広げる。
// libtiff の LZWDecodeCompat と同じ)。0.974 までは古い形を断っていた
function decodeLZW(u8: Uint8Array, expected: number, compat = false) {
  const out = new Uint8Array(expected);
  let o = 0;
  const prefix = new Int32Array(4096);   // 1 つ前の語の番号 (-1 は 1 バイトの語)
  const suffix = new Uint8Array(4096);   // 語の最後のバイト
  const first = new Uint8Array(4096);    // 語の最初のバイト
  const length = new Int32Array(4096);   // 語の長さ
  for (let i = 0; i < 256; i++) { prefix[i] = -1; suffix[i] = i; first[i] = i; length[i] = 1; }
  // 0〜255 は 1 バイトそのもの、256=Clear、257=EOD が予約なので
  // 新しい語は 258 番から積む。TIFF は Clear 符号のたびにここへ戻る。
  let dictLen = 258;
  let bitLen = 9, bitPos = 0, total = u8.length * 8, prev = -1;
  // 次の符号を 1 つ読む。TIFF の LZW は符号長が 9→12 ビットへ
  // 伸びていくので、bitLen は呼び出し側が辞書の埋まり具合で増やす。
  // データが尽きたら EOD(257) を返して打ち切る。
  function next() {
    if (bitPos + bitLen > total) return 257;
    const b = bitPos >> 3;
    const v = compat ? (((u8[b] | 0) | ((u8[b + 1] | 0) << 8) | ((u8[b + 2] | 0) << 16)) >>> (bitPos & 7)) & ((1 << bitLen) - 1)
      : ((((u8[b] | 0) << 16) | ((u8[b + 1] | 0) << 8) | (u8[b + 2] | 0)) >>> (24 - (bitPos & 7) - bitLen)) & ((1 << bitLen) - 1);
    bitPos += bitLen;
    return v;
  }
  for (let guard = 0; guard < TIFF_LZW_CODES; guard++) {
    const code = next();
    if (code === 257) break;               // EOI
    if (code === 256) { dictLen = 258; bitLen = 9; prev = -1; continue; }
    let entry;
    if (code < dictLen) entry = code;
    else if (prev >= 0) {
      // 辞書にまだ無い符号 (KwKwK)。語は「1 つ前の語 + その最初のバイト」で、これが次に辞書へ入る語と同じ
      if (dictLen >= 4096) break;   // 辞書が満ちていると、この場合は起きない (符号は 4095 まで)
      prefix[dictLen] = prev; suffix[dictLen] = first[prev]; first[dictLen] = first[prev]; length[dictLen] = length[prev] + 1;
      entry = dictLen;
    }
    else break;
    // 語を後ろから書き出す。出力の大きさを超える分は書かない
    const len = length[entry];
    for (let k = entry, at = o + len - 1; k >= 0; k = prefix[k], at--) { if (at < expected) out[at] = suffix[k]; }
    o = Math.min(expected, o + len);
    if (prev >= 0 && dictLen < 4096) {   // 【修正 0.209】辞書は 4096 まで
      if (entry !== dictLen) { prefix[dictLen] = prev; suffix[dictLen] = first[entry]; first[dictLen] = first[prev]; length[dictLen] = length[prev] + 1; }
      dictLen++;
    }
    prev = entry;
    // early change: 次のコードを読む前に 1 個手前で幅を広げる (古い形は手前でなく、達してから)
    const early = compat ? 0 : 1;
    if (dictLen + early >= 512 && bitLen === 9) bitLen = 10;
    else if (dictLen + early >= 1024 && bitLen === 10) bitLen = 11;
    else if (dictLen + early >= 2048 && bitLen === 11) bitLen = 12;
    if (o >= expected) break;
  }
  return out;
}

// ---- ThunderScan・NeXT (libtiff の対応表にある圧縮) ------------------------------------------------
// 【追加 0.975】ThunderScan 4 ビット (32809)。1 バイトごとに上 2 ビットが種類: 00 = 同じ値の連続 (下 6 ビットが数)、01 = 2 ビットの差分 3 つ、
// 10 = 3 ビットの差分 2 つ、11 = 値そのもの (下 4 ビット)。行の頭で直前の値は 0。差分の 2 (2 ビット)・4 (3 ビット) は「書かない」印。
// 4 ビットの灰色 (2 画素で 1 バイト、行はバイトの境目まで) にして返す (libtiff の tif_thunder.c と同じ読み方)
function decodeThunder(u8: Uint8Array, w: number, h: number, bps: number) {
  if (bps !== 4) throw new UserError('ThunderScan 圧縮の TIFF は 4 ビットのものだけ読めます (' + bps + ' ビット)。');
  let rowBytes = Math.ceil(w / 2), out = new Uint8Array(rowBytes * h), p = 0;
  const D2 = [0, 1, 0, -1], D3 = [0, 1, 2, 3, 0, -3, -2, -1];
  for (let y = 0; y < h && p < u8.length; y++) {
    let last = 0, x = 0, base = y * rowBytes;
    const put = function (v: number) { if (x < w) { out[base + (x >> 1)] |= (x & 1) ? v & 15 : (v & 15) << 4; } x++; };
    while (x < w && p < u8.length) {
      const n = u8[p++];
      switch (n & 0xC0) {
        case 0x00: for (let k = n & 0x3F; k > 0 && x < w; k--) put(last); break;
        case 0x40:
          for (let sh = 4; sh >= 0; sh -= 2) { const d = (n >> sh) & 3; if (d !== 2) { last = (last + D2[d]) & 15; put(last); } }
          break;
        case 0x80:
          for (let sh3 = 3; sh3 >= 0; sh3 -= 3) { const d3 = (n >> sh3) & 7; if (d3 !== 4) { last = (last + D3[d3]) & 15; put(last); } }
          break;
        default: last = n & 15; put(last); break;
      }
    }
  }
  return out;
}

// 【追加 0.975】NeXT 2 ビット (32766)。行の頭の 1 バイトが 0 = 行をそのまま、0x40 = 位置 (2 バイト)・長さ (2 バイト) の後に一部分だけ、
// それ以外 = 「上 2 ビットが色・下 6 ビットが数」の連続を行が埋まるまで。行は白 (値 3) から始める (libtiff の tif_next.c と同じ)
function decodeNext(u8: Uint8Array, w: number, h: number, bps: number) {
  if (bps !== 2) throw new UserError('NeXT 圧縮の TIFF は 2 ビットのものだけ読めます (' + bps + ' ビット)。');
  let rowBytes = Math.ceil(w / 4), out = new Uint8Array(rowBytes * h).fill(0xFF), p = 0;
  for (let y = 0; y < h && p < u8.length; y++) {
    let base = y * rowBytes, n = u8[p++];
    if (n === 0x00) { out.set(u8.subarray(p, Math.min(u8.length, p + rowBytes)), base); p += rowBytes; continue; }
    if (n === 0x40) {
      if (p + 4 > u8.length) break;
      const off = (u8[p] << 8) | u8[p + 1], len = (u8[p + 2] << 8) | u8[p + 3];
      p += 4;
      if (off + len > rowBytes) break;
      out.set(u8.subarray(p, Math.min(u8.length, p + len)), base + off); p += len;
      continue;
    }
    let x = 0;
    for (;;) {
      const grey = (n >> 6) & 3;
      for (let k = n & 0x3F; k > 0 && x < w; k--, x++) {
        const sh = 6 - 2 * (x & 3), bi = base + (x >> 2);
        out[bi] = (out[bi] & ~(3 << sh)) | (grey << sh);
      }
      if (x >= w || p >= u8.length) break;
      n = u8[p++];
    }
  }
  return out;
}

// ---- Deflate --------------------------------------------------------------------
async function inflate(u8: Uint8Array, limit: number) {
  // 【修正 0.185】limit (このブロックに要る大きさ) を超えて展開しない (圧縮爆弾対策)
  if (!(limit > 0)) limit = MAX_DECODE_BYTES;
  if (typeof DecompressionStream === 'undefined') {
    throw new UserError('この環境では Deflate 圧縮の TIFF を展開できません。');
  }
  const tryOne = async function (fmt: CompressionFormat) {
    const ds = new DecompressionStream(fmt);
    const w = ds.writable.getWriter();
    w.write(u8 as Uint8Array<ArrayBuffer>).catch(function () {}); w.close().catch(function () {});
    let chunks = [], r = ds.readable.getReader(), len = 0;
    for (;;) {
      // 【修正 0.506】途中で切れたストリームは、読めた分を返す (LZW・PackBits と同じ。0.503 まではページ全体が失敗した)
      let s;
      try { s = await r.read(); } catch (e) { if (len > 0) break; throw e; }
      if (s.done) break;
      chunks.push(s.value); len += s.value.length;
      if (len >= limit) { try { await r.cancel(); } catch (e) {} break; }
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
  catch (e) {
    try { return await tryOne('deflate-raw'); }
    catch (e2) { throw new FormatError('Deflate 圧縮のデータが壊れているため、展開できませんでした。'); }
  }
}

// ---- FillOrder 2 (LSB first) のためのビット反転 -----------------------------------
const REV = (function () {
  const t = new Uint8Array(256);
  for (let i = 0; i < 256; i++) {
    let v = i, r = 0;
    for (let b = 0; b < 8; b++) { r = (r << 1) | (v & 1); v >>= 1; }
    t[i] = r;
  }
  return t;
})();
// 各バイトのビット順を逆にする (0b10110000 → 0b00001101)。
// TIFF の FillOrder=2 は「1 バイトの中で下位ビットから並ぶ」という
// 珍しい格納順で、そのままでは符号表と噛み合わないため入れ替える。
// REV は 256 通りを先に作っておいた対応表。
function reverseBits(u8: Uint8Array) {
  const o = new Uint8Array(u8.length);
  for (let i = 0; i < u8.length; i++) o[i] = REV[u8[i]];
  return o;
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
  return (v && v.length) ? v[0] : dflt;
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
    if (w > 0 && h > 0 && !(t1(r.tags, 254, 0) & 5) && t1(r.tags, 255, 1) !== 2) pages.push(page);   // 【変更 0.870】0.860 と同じく、縮小版 (bit0) と透明のマスク (bit2) はページに数えない
    off = r.next;
  }
  return pages.length ? pages : all;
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
  const budget = { left: TIFF_TAG_VALUE_BUDGET };
  while (off > 0 && off < dv.byteLength && guard++ < TIFF_IFD_PAGES && !seen[off]) {
    seen[off] = true;
    const r = readIfd(dv, off, le, budget);
    const w = t1(r.tags, 256, 0), h = t1(r.tags, 257, 0);
    const sub = t1(r.tags, 254, 0);
    const page: TiffPage = { tags: r.tags, width: w, height: h, le: le };
    all.push(page);
    // 【変更 0.975】古い SubfileType (255) が 2 (縮小版) のものもページに数えない (TIFF 6.0 の 8 章。0.974 までは NewSubfileType だけを見ていた)
    if (w > 0 && h > 0 && !(sub & 1) && !(sub & 4) && t1(r.tags, 255, 1) !== 2) pages.push(page);   // 【変更 0.860】透明のマスク (bit2) もページに数えない (0.680 のレビュー 680-052)
    off = r.next;
  }
  return pages.length ? pages : all;
}

// ---- サンプル取り出し -------------------------------------------------------------
function sampleReader(bytes: Uint8Array, bps: number, le: boolean): (i: number) => number {
  // bps に応じて i 番目のサンプルを 0..255 に正規化して返す関数を作る
  if (bps === 8) return function (i: number) { return bytes[i]; };
  // 16bit は上位バイトのみを採る。バイト順で位置が変わる。
  if (bps === 16) return le ? function (i: number) { return bytes[i * 2 + 1] | 0; }
                            : function (i: number) { return bytes[i * 2] | 0; };
  if (bps === 1) return function (i: number) { return ((bytes[i >> 3] >> (7 - (i & 7))) & 1) * 255; };
  if (bps === 2) return function (i: number) { return (((bytes[i >> 2] >> (6 - 2 * (i & 3))) & 3) * 255 / 3) | 0; };
  if (bps === 4) return function (i: number) { return (((bytes[i >> 1] >> (4 - 4 * (i & 1))) & 15) * 255 / 15) | 0; };
  return function () { return 0; };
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
function applyPredictor(bytes: Uint8Array, predictor: number, width: number, spp: number, bps: number, le: boolean) {
  if (predictor !== 2) return bytes;
  if (bps === 8) {
    for (let y = 0, rowLen = width * spp; y * rowLen < bytes.length; y++) {
      const base = y * rowLen;
      for (let x = spp; x < rowLen; x++) {
        if (base + x >= bytes.length) break;
        bytes[base + x] = (bytes[base + x] + bytes[base + x - spp]) & 0xff;
      }
    }
  } else if (bps === 16 || bps === 32 || bps === 64) {   // 【変更 0.766】64 ビット (浮動小数点の Predictor 2) も
    const nb = bps / 8;
    const rowSamples = width * spp;
    const rowBytes = rowSamples * nb;
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let y2 = 0; y2 * rowBytes < bytes.length; y2++) {
      const base2 = y2 * rowBytes;
      for (let x2 = spp; x2 < rowSamples; x2++) {
        const at = base2 + x2 * nb;
        if (at + nb > bytes.length) break;
        const prev = at - spp * nb;
        if (nb === 2) dv.setUint16(at, (dv.getUint16(at, le) + dv.getUint16(prev, le)) & 0xffff, le);
        else if (nb === 4) dv.setUint32(at, (dv.getUint32(at, le) + dv.getUint32(prev, le)) >>> 0, le);
        else dv.setBigUint64(at, BigInt.asUintN(64, dv.getBigUint64(at, le) + dv.getBigUint64(prev, le)), le);
      }
    }
  }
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

// 浮動小数点の差分 (Predictor 3) を戻す。1 行ごとに、横の差分 (spp バイトおき) を足し戻してから、
// 「全サンプルの最上位バイト・次のバイト…」と平面に並んだバイトを、サンプルごとの上位から順 (ビッグエンディアン) に組み直す
function floatPredictor(bytes: Uint8Array, width: number, spp: number, bps: number, lsbFirst = false) {
  const nb = bps / 8, wc = width * spp, rowBytes = wc * nb;
  const out = new Uint8Array(bytes.length);
  const tmp = new Uint8Array(rowBytes);
  for (let y = 0; (y + 1) * rowBytes <= bytes.length; y++) {
    const base = y * rowBytes;
    tmp.set(bytes.subarray(base, base + rowBytes));
    for (let i = spp; i < rowBytes; i++) tmp[i] = (tmp[i] + tmp[i - spp]) & 255;
    for (let k = 0; k < wc; k++) for (let j = 0; j < nb; j++) out[base + k * nb + j] = tmp[(lsbFirst ? nb - 1 - j : j) * wc + k];
  }
  return out;
}

// 組み直した浮動小数点 (ビッグエンディアン) の荒れ具合 (先頭の 512 個まで)。隣どうしの相対的な差の平均で、
// 有限でない・絶対値 1e30 以上の値は 1 と数える。実際のデータは 0 に近く、並びを取り違えたバイトは 1 に近い
function floatRoughness(bytes: Uint8Array, bps: number, strict?: boolean) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), nb = bps / 8, n = Math.min(512, Math.floor(bytes.length / nb));
  let prev = 0, sum = 0, cnt = 0, prevBad = false, seen = false;
  for (let i = 0; i < n; i++) {
    const v = nb === 8 ? dv.getFloat64(i * 8, false) : dv.getFloat32(i * 4, false);
    // 【変更 0.953】NaN・無限大 (値なしの印に使う) は荒れと数えず、比べる相手から外す。0 でないのに絶対値が 1e-30 より小さい値
    // (並びを取り違えたバイトに多い) は荒れと数える。0.952 までは、NaN で始まる標高の絵や、隣どうしの差が大きい 64 ビットの絵で、
    // 逆の並びの方が「なめらか」と出て、正しい絵を壊して出した (0.952 のレビュー M-1)
    // 値なしの印によく使う ±3.4028235e38 (32 ビットの最大) も同じく外す。逆の並びを試すとき (strict) は、比べられる値が
    // 4 分の 1 に満たなければ「荒れている」とする (値なしばかりに見える並びを選ばない)
    if (isNaN(v) || !isFinite(v) || Math.abs(v) === 3.4028234663852886e38) continue;
    const bad = Math.abs(v) >= 1e30 || (v !== 0 && Math.abs(v) < 1e-30);
    if (seen) { sum += bad || prevBad ? 1 : Math.abs(v - prev) / (Math.abs(v) + Math.abs(prev) + 1e-30); cnt++; }
    prev = v; prevBad = bad; seen = true;
  }
  if (strict && cnt < n / 4) return 1;
  return cnt ? sum / cnt : 0;
}

// 16・32・64 ビットや、符号つき・浮動小数点のサンプルを読み、0〜255 にそろえる関数を作る (ch は色の番号)。
// rawOut を渡すと、0〜255 にせず値のまま返す (浮動小数点で範囲の指定が無いとき。後で実際の最小・最大で 0〜255 にする)
// 【変更 0.975】値の読み取りは numReader (半端なビット数・24 ビット・半精度の浮動小数点も読む) に任せ、ここでは 0〜255 にそろえるだけにした
// 【削除 0.1012】wideReader (numReader と wideFrom をつなぐだけ。0.975 からどこも呼ばず、wideFrom を直に使う)
function wideFrom(readAt: (i: number) => number, lo: number[], hi: number[], rawOut = false) {
  return function (i: number, ch: number) {
    const v = readAt(i);
    if (rawOut) return v;
    const a = lo[ch] !== undefined ? lo[ch] : lo[0], b = hi[ch] !== undefined ? hi[ch] : hi[0];
    if (!(v === v)) return 0;   // NaN
    const t = b > a ? (v - a) / (b - a) : 0;
    return t <= 0 ? 0 : t >= 1 ? 255 : Math.round(t * 255);
  };
}

// 【追加 0.975】16 ビット (IEEE 754 の半精度) と 24 ビット (libtiff の形。符号 1・指数 7 (偏り 63)・仮数 16) の浮動小数点を数にする
function halfToNum(h: number) {
  const e = (h >> 10) & 31, m = h & 1023, sg = h & 32768 ? -1 : 1;
  if (e === 0) return sg * m * Math.pow(2, -24);
  if (e === 31) return m ? NaN : sg * Infinity;
  return sg * (1 + m / 1024) * Math.pow(2, e - 15);
}
function fp24ToNum(v: number) {
  const e = (v >> 16) & 127, m = v & 65535, sg = v & 0x800000 ? -1 : 1;
  if (e === 0) return sg * m * Math.pow(2, -62 - 16);
  if (e === 127) return m ? NaN : sg * Infinity;
  return sg * (1 + m / 65536) * Math.pow(2, e - 63);
}

// 【追加 0.975】i 番目のサンプルの値 (0〜255 にそろえる前の、そのままの数) を読む関数を作る。8・16・32・64 ビットはバイト順 (le) どおり、
// 24 ビットは 3 バイトをバイト順どおりに (libtiff と同じ)、それ以外 (3・5・6・7・9〜15・17〜31 ビット) は上位のビットから詰めたもの
// (TIFF 6.0 の 8 章 Compression = 1: 「Otherwise BYTE」) として読む。sfmt 2 は符号つき、3 は浮動小数点 (16・24・32・64 ビット)
function numReader(bytes: Uint8Array, bps: number, sfmt: number, le: boolean): (i: number) => number {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), n = bytes.length;
  if (bps === 8) return sfmt === 2 ? function (i) { return i < n ? dv.getInt8(i) : 0; } : function (i) { return i < n ? bytes[i] : 0; };
  if (bps === 16) {
    if (sfmt === 3) return function (i) { return i * 2 + 2 <= n ? halfToNum(dv.getUint16(i * 2, le)) : 0; };
    return sfmt === 2 ? function (i) { return i * 2 + 2 <= n ? dv.getInt16(i * 2, le) : 0; } : function (i) { return i * 2 + 2 <= n ? dv.getUint16(i * 2, le) : 0; };
  }
  if (bps === 32) {
    if (sfmt === 3) return function (i) { return i * 4 + 4 <= n ? dv.getFloat32(i * 4, le) : 0; };
    return sfmt === 2 ? function (i) { return i * 4 + 4 <= n ? dv.getInt32(i * 4, le) : 0; } : function (i) { return i * 4 + 4 <= n ? dv.getUint32(i * 4, le) : 0; };
  }
  if (bps === 64) {
    if (sfmt === 3) return function (i) { return i * 8 + 8 <= n ? dv.getFloat64(i * 8, le) : 0; };
    return sfmt === 2 ? function (i) { return i * 8 + 8 <= n ? Number(dv.getBigInt64(i * 8, le)) : 0; } : function (i) { return i * 8 + 8 <= n ? Number(dv.getBigUint64(i * 8, le)) : 0; };
  }
  if (bps === 24) {
    return function (i) {
      const p = i * 3;
      if (p + 3 > n) return 0;
      const v = le ? bytes[p] | (bytes[p + 1] << 8) | (bytes[p + 2] << 16) : (bytes[p] << 16) | (bytes[p + 1] << 8) | bytes[p + 2];
      return sfmt === 3 ? fp24ToNum(v) : sfmt === 2 ? (v << 8) >> 8 : v;
    };
  }
  const mask = bps >= 32 ? 0xffffffff : (1 << bps) - 1;
  return function (i) {
    let bit = i * bps, v = 0;
    for (let k = 0; k < bps; k++, bit++) {
      const b = bit >> 3;
      v = v * 2 + (b < n ? (bytes[b] >> (7 - (bit & 7))) & 1 : 0);
    }
    v = v & mask;
    return sfmt === 2 && v >= Math.pow(2, bps - 1) ? v - Math.pow(2, bps) : v;
  };
}

// 【追加 0.975】8・16・32・64 ビット以外の差分 (Predictor 2) を戻す。TIFF 6.0 の 14 章は 4 ビットの例で「1 サンプルずつ広げて差分をとり、
// また詰める」と書く。行ごとにサンプルを広げ、spp 個前を足し (桁あふれは捨てる)、同じ形に詰め直す。0.974 までは何もしなかった
function predictorOdd(bytes: Uint8Array, width: number, spp: number, bps: number, le: boolean) {
  const rowSamples = width * spp, rowBytes = Math.ceil(rowSamples * bps / 8), mod = Math.pow(2, bps);
  const get24 = numReader(bytes, 24, 1, le);
  const vals = new Float64Array(rowSamples);
  for (let y = 0; (y + 1) * rowBytes <= bytes.length; y++) {
    const base = y * rowBytes;
    for (let i = 0; i < rowSamples; i++) {
      vals[i] = bps === 24 ? get24(base / 3 + i) : readBits(bytes, base * 8 + i * bps, bps);
      if (i >= spp) vals[i] = (vals[i] + vals[i - spp]) % mod;
    }
    for (let j = 0; j < rowSamples; j++) {
      const v = vals[j];
      if (bps === 24) { const p = base + j * 3; if (le) { bytes[p] = v & 255; bytes[p + 1] = (v >> 8) & 255; bytes[p + 2] = (v >> 16) & 255; } else { bytes[p] = (v >> 16) & 255; bytes[p + 1] = (v >> 8) & 255; bytes[p + 2] = v & 255; } }
      else writeBits(bytes, base * 8 + j * bps, bps, v);
    }
  }
  return bytes;
}
function readBits(bytes: Uint8Array, bit: number, n: number) {
  let v = 0;
  for (let k = 0; k < n; k++, bit++) v = v * 2 + ((bytes[bit >> 3] >> (7 - (bit & 7))) & 1);
  return v;
}
function writeBits(bytes: Uint8Array, bit: number, n: number, v: number) {
  for (let k = n - 1; k >= 0; k--, bit++) {
    const b = Math.floor(v / Math.pow(2, k)) & 1, m = 1 << (7 - (bit & 7));
    bytes[bit >> 3] = b ? bytes[bit >> 3] | m : bytes[bit >> 3] & ~m;
  }
}

// 【追加 0.975】上位のビットから詰めた半端なビット数 (3・5・6・7・9〜15・17〜23・25〜31) のサンプルを、行ごとに広げて数の並びにする。
// 行の終わりはバイトの境目まで詰めてある (TIFF 6.0 の 8 章) ので、行ごとに位置を数え直す
// 【変更 0.977】値は 31 ビットまでなので 32 ビットの整数で持つ (0.976 は 8 バイトの Float64Array で、詰めた大きさの 7 倍ほどを確かめずに確保した)
function unpackOdd(bytes: Uint8Array, rowSamples: number, rows: number, bps: number, sfmt: number) {
  if (rowSamples * rows * 4 > MAX_DECODE_BYTES) throw new UserError('画像データのブロックサイズが大きすぎます。');
  const out: Int32Array | Uint32Array = sfmt === 2 ? new Int32Array(rowSamples * rows) : new Uint32Array(rowSamples * rows), rowBits = Math.ceil(rowSamples * bps / 8) * 8, half = Math.pow(2, bps - 1), full = Math.pow(2, bps);
  for (let y = 0; y < rows; y++) {
    if ((y * rowBits + rowSamples * bps) > bytes.length * 8) break;
    for (let x = 0; x < rowSamples; x++) {
      const v = readBits(bytes, y * rowBits + x * bps, bps);
      out[y * rowSamples + x] = sfmt === 2 && v >= half ? v - full : v;
    }
  }
  return out;
}

// YCbCr (8 ビット) の 1 画素を RGB にする。係数 (529) と黒白の基準 (532) は規格の既定を使える
function yccConverter(tags: TiffTags) {
  const co = tags[529] && tags[529].length >= 3 ? tags[529] : [0.299, 0.587, 0.114];
  const rbw = tags[532] && tags[532].length >= 6 ? tags[532] : [0, 255, 128, 255, 128, 255];
  const lr = co[0], lg = co[1], lb = co[2];
  const code = function (c: number, rb: number, rw: number, cr: number) { return rw !== rb ? (c - rb) * cr / (rw - rb) : 0; };
  const clamp = function (v: number) { v = Math.round(v); return v < 0 ? 0 : v > 255 ? 255 : v; };
  return function (Y: number, Cb: number, Cr: number, out: Uint8Array, o: number) {
    const y = code(Y, rbw[0], rbw[1], 255), cb = code(Cb, rbw[2], rbw[3], 127), cr = code(Cr, rbw[4], rbw[5], 127);
    const r = y + cr * (2 - 2 * lr), b = y + cb * (2 - 2 * lb);
    const g = lg ? (y - lb * b - lr * r) / lg : y;
    out[o] = clamp(r); out[o + 1] = clamp(g); out[o + 2] = clamp(b);
  };
}

// CIELab (L 0〜100 を 0〜255、a・b は符号つき 8 ビット) を sRGB にする。白は D50、sRGB へは Bradford で合わせた行列
function labToRgb(L: number, a: number, b: number, out: Uint8Array, o: number) {
  const fy = (L + 16) / 116, fx = fy + a / 500, fz = fy - b / 200;
  const e = 6 / 29;
  const f = function (t: number) { return t > e ? t * t * t : 3 * e * e * (t - 4 / 29); };
  const X = 0.96422 * f(fx), Y = f(fy), Z = 0.82521 * f(fz);
  const lin = [3.1338561 * X - 1.6168667 * Y - 0.4906146 * Z, -0.9787684 * X + 1.9161415 * Y + 0.0334540 * Z, 0.0719453 * X - 0.2289914 * Y + 1.4052427 * Z];
  for (let k = 0; k < 3; k++) {
    let v = lin[k];
    v = v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
    v = Math.round(v * 255);
    out[o + k] = v < 0 ? 0 : v > 255 ? 255 : v;
  }
}

// 向き (Orientation 274) を出力に付ける。1 はそのまま。5〜8 は幅と高さを入れ替える (tiff-pdf の orientMatrix と同じ向き)
function orientResult<T extends { width: number; height: number; rgba: Uint8Array }>(r: T, tags: TiffTags): T {
  const o = t1(tags, 274, 1);
  if (!(o >= 2 && o <= 8)) return r;
  const W = r.width, H = r.height, src = r.rgba;
  const swap = o >= 5, OW = swap ? H : W, OH = swap ? W : H;
  const out = new Uint8Array(src.length);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let X, Y;
    switch (o) {
      case 2: X = W - 1 - x; Y = y; break;
      case 3: X = W - 1 - x; Y = H - 1 - y; break;
      case 4: X = x; Y = H - 1 - y; break;
      case 5: X = y; Y = x; break;
      case 6: X = H - 1 - y; Y = x; break;
      case 7: X = H - 1 - y; Y = W - 1 - x; break;
      default: X = y; Y = W - 1 - x; break;   // 8
    }
    const s = (y * W + x) * 4, d = (Y * OW + X) * 4;
    out[d] = src[s]; out[d + 1] = src[s + 1]; out[d + 2] = src[s + 2]; out[d + 3] = src[s + 3];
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
async function decode(buffer: ArrayBuffer, pageIndex: number, opts?: { maxOut?: number }) {
  const pages = listPages(buffer);
  if (!pages.length) throw new FormatError('TIFFのページ(IFD)が見つかりません。');
  pageIndex = Math.max(0, Math.min(pages.length - 1, pageIndex | 0));
  const pg = pages[pageIndex];
  const tags = pg.tags, le = pg.le;
  const width = pg.width, height = pg.height;
  if (!(width > 0 && height > 0)) throw new FormatError('画像サイズが不正です。');
  const maxOut = (opts && opts.maxOut) || 0;
  const red = maxOut > 0 && width * height > maxOut ? Math.ceil(Math.sqrt(width * height / maxOut)) : 1;   // 【追加 0.871】間引く割合
  if (width * height > (red > 1 ? TIFF_REDUCE_PIXELS : TIFF_PIXELS)) throw new UserError('画像が大きすぎます (' + width + '×' + height + ')。');
  const outW = Math.ceil(width / red), outH = Math.ceil(height / red);
  // 原寸の画素 (gx, gy) を、返す絵の画素の番号にする。間引いて捨てる画素は -1
  const at = function (gx: number, gy: number) { return red === 1 ? gy * width + gx : (gx % red || gy % red) ? -1 : ((gy / red) | 0) * outW + ((gx / red) | 0); };

  const comp = t1(tags, 259, 1);
  const photometric = t1(tags, 262, comp === 4 || comp === 3 || comp === 2 ? 0 : 1);
  const spp = t1(tags, 277, 1);
  // 【バグ修正】SamplesPerPixel はタグ由来の値で上限が無いため、細工された
  // 値だと後段の width*height*spp のバッファ確保が肥大化する。現実の CAD
  // 成果物で使われる形式(グレースケール/RGB/RGBA/パレット程度)を大きく
  // 超えないよう上限を設ける。
  if (!(spp > 0 && spp <= 32)) throw new FormatError('SamplesPerPixelの値が不正です (' + spp + ')。');
  const bpsArr = tags[258] && tags[258].length ? tags[258] : [1];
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
  if (!((bps >= 1 && bps <= 32) || bps === 64) || bps !== Math.floor(bps) || bpsArr.some(function (b: number) { return b !== bps; })) {
    throw new UserError('この TIFF のビット深度 (' + bpsArr.join('・') + ' ビット) には対応していません。');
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
    else if (sfmt === 2) { lo = [-Math.pow(2, bps - 1)]; hi = [Math.pow(2, bps - 1) - 1]; }
    else { lo = [0]; hi = [Math.pow(2, bps) - 1]; }
  }
  // 【追加 0.975】パレットの色の番号 (そのままの値)。灰色・色の値とは別に持つ
  // 【変更 0.977】番号は 16 ビットまで (上で確かめた) なので Uint16Array。確保の前に大きさを確かめる (0.976 は 4 バイト × 画素数を確かめずに確保した)
  if (photometric === 3 && palette && outW * outH * 2 > MAX_DECODE_BYTES) throw new UserError('画像データが大きすぎます (' + width + '×' + height + ' のパレット)。');
  const pidx = photometric === 3 && palette ? new Uint16Array(outW * outH) : null;
  const ycc2rgb = ycc ? yccConverter(tags) : null;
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
  if (comp === 7 || comp === 6 || comp === 50001) {
    if (red > 1) throw new UserError((comp === 50001 ? 'WebP' : 'JPEG') + ' 圧縮の大きな TIFF (' + width + '×' + height + ') は、縮めて表示できません。');   // 【追加 0.871】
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
    const jPlanar = planar === 2 && spp > 1 && comp !== 50001;
    const jPerPlane = jPlanar ? Math.ceil(jOffs.length / spp) : jOffs.length;
    const jSub = photometric === 6 && tags[530] && tags[530].length >= 2 ? tags[530] : (photometric === 6 ? [2, 2] : [1, 1]);
    const jChromaSmall = jPlanar && photometric === 6;   // 面順次の YCbCr は Cb・Cr の面が間引いた大きさ
    const jPlaneW = function (p: number) { return p > 0 && jChromaSmall ? Math.ceil(width / jSub[0]) : width; };
    const jPlaneH = function (p: number) { return p > 0 && jChromaSmall ? Math.ceil(height / jSub[1]) : height; };
    const jPlanes: Uint8Array[] = [];
    // 【追加 0.977】面の大きさの合計を確保の前に確かめる (SamplesPerPixel 32 の面順次で数 GB を確保しかけた)
    if (jPlanar && width * height * spp > MAX_DECODE_BYTES) throw new UserError('画像データが大きすぎます (' + width + '×' + height + ' × ' + spp + ' 面)。');
    if (jPlanar) for (let jp = 0; jp < spp; jp++) jPlanes.push(new Uint8Array(jPlaneW(jp) * jPlaneH(jp)));
    const out = new Uint8Array(width * height * 4);
    // 展開する単位: bytes (JPEG・WebP のストリーム)、x0・y0 (面の中の位置)、plane
    const jobs: { bytes: Uint8Array; x0: number; y0: number; plane: number }[] = [];
    const blockOf = function (jb: number) {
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
        const eachSos = sBlocks.length > 1 && sBlocks.every(function (b) { return b.length > 1 && b[0] === 0xFF && b[1] === 0xDA; });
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
          sBlocks.forEach(function (b) { total += b.length + 2; });
          if (total > MAX_DECODE_BYTES) throw new UserError('画像データが大きすぎます。');
          let cat = new Uint8Array(total), cp = 0;
          sBlocks.forEach(function (b, bi) {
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
        if (comp === 7 && jTables && jTables.length > 2 && strip.length > 2 && strip[0] === 0xFF && strip[1] === 0xD8) {
          // JPEGTables は SOI…EOI。末尾 EOI を除いた部分を前置し、
          // ストリップ側は先頭 SOI を落として連結する。
          const head = new Uint8Array(jTables.slice(0, jTables.length - 2));
          jbuf = new Uint8Array(head.length + strip.length - 2);
          jbuf.set(head, 0);
          jbuf.set(strip.subarray(2), head.length);
        } else {
          jbuf = strip.slice();
        }
        jobs.push({ bytes: jbuf, x0: (k0 % jAcross) * bw0, y0: ((k0 / jAcross) | 0) * bh0, plane: p0 });
      }
    }
    let jDone = 0, jErr: unknown = null;   // 【追加 0.506】展開できたブロックの数と、最後の失敗
    const jRawYcc = yccConverter(tags);
    for (let ji = 0; ji < jobs.length; ji++) {
      const job = jobs[ji];
      let jbytes = job.bytes;
      let mime = 'image/jpeg', jRaw = false;
      if (comp === 50001) mime = 'image/webp';
      else {
        // 【追加 0.975】ブラウザで読めない JPEG (12 ビット・可逆) は、はっきり断る
        const jInfo = jpegFrame(jbytes);
        if (jInfo && jInfo.lossless) throw new UserError('可逆圧縮 (Lossless) の JPEG で圧縮した TIFF には対応していません。');
        if (jInfo && jInfo.precision !== 8) throw new UserError(jInfo.precision + ' ビットの JPEG で圧縮した TIFF には対応していません。');
        // 【追加 0.975】RGB のまま圧縮した JPEG (Photometric 2) は、色を変換しないよう Adobe の印 (変換 0) を足す。
        // 印が無いと、ブラウザは 3 成分の JPEG を YCbCr とみなして色を変えてしまう (Technical Note 2: Photometric は JPEG の中の色の形式)
        if (photometric === 2 && !jPlanar && jInfo && jInfo.comps === 3 && !jInfo.adobe) jbytes = jpegWithAdobe(jbytes, 0);
        // 【追加 0.975】Adobe の印の無い CMYK の JPEG (libtiff などが書くもの。インクの量をそのまま持つ) は、ブラウザーが反転した CMYK とみなして
        // 真っ黒に描くので断る (包めるものは PDFium で描く)。0.974 までは黒い絵を正常なものとして出した
        if (photometric === 5 && jInfo && jInfo.comps === 4 && !jInfo.adobe) throw new UserError('この CMYK の JPEG 圧縮の TIFF (Adobe の印なし) は、この表示方法では描けません。');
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
      try { px = await blobToRgbaRaw(new Blob([jbytes as BlobPart], { type: mime })); } catch (e) { jErr = e; continue; }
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
        for (let xx = 0; xx < px.width; xx++) {
          const gx = job.x0 + xx;
          if (gx >= width) break;
          let si = (yy * px.width + xx) * 4, di = (gy * width + gx) * 4;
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
    return orientResult({ width: width, height: height, rgba: out, pageCount: pages.length, pageIndex: pageIndex, info: pageInfo(tags, comp, photometric, bps, spp) }, tags);   // 【変更 0.766】向き
  }

  // --- ストリップ / タイル ---------------------------------------------------------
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

  const blockCount = blocksAcross * blocksDown;
  for (let pl = 0; pl < planes; pl++) {
    for (let bi = 0; bi < blockCount; bi++) {
      const idx = pl * blockCount + bi;
      if (idx >= offsets.length) break;
      const so = offsets[idx];
      let sc = (counts && counts.length > idx) ? counts[idx] : (u8all.length - so);
      if (so >= u8all.length) continue;
      if (so + sc > u8all.length) sc = u8all.length - so;
      let raw = u8all.subarray(so, so + sc);
      if (fillOrder === 2) raw = reverseBits(raw);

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
      // 【バグ修正】ストリップは高さを height に対してクランプしているが、
      // タイル(TileWidth/TileLength、タグ322/323)は仕様上クランプ対象では
      // なく、ページ全体の画素数チェック(120e6件)も素通りする。細工された
      // TileWidth/TileLength や BitsPerSample を入れると、ここで数百MB〜数GB
      // のバッファ確保を試みることになるため、展開前に上限を設ける。
      // 【変更 0.131】上限値を MAX_DECODE_BYTES に切り出した(ページ全体の
      // 確保にも同じ上限を使うため。2 か所の値がずれないようにする)。
      if (expected > MAX_DECODE_BYTES) throw new UserError('画像データのブロックサイズが大きすぎます。');

      let data;
      if (comp === 1) data = raw;
      else if (comp === 32773) data = decodePackBits(raw, expected);
      else if (comp === 5) {
        // 【追加 0.860】古い形の LZW (ビットの順が逆。TIFF 5.0 より前の書き手) は断る。PDF に包む側 (tiff-pdf) は同じ式で見分けて
        //   ここへ回していたが、ここは見分けずに今の形として読み、違う絵を黙って出した (0.642 のレビュー X26)
        // 【変更 0.975】古い形も読む (libtiff と同じ見分け方: 先頭の Clear 符号 256 を下位のビットから詰めると、1 バイト目が 0 で 2 バイト目の最下位が 1)
        data = decodeLZW(raw, expected, raw.length > 1 && raw[0] === 0 && (raw[1] & 1) === 1);
      }
      else if (comp === 8 || comp === 32946) data = await inflate(raw, expected);
      else if (comp === 32809) data = decodeThunder(raw, bwPix, bhPix, bps);   // 【追加 0.975】ThunderScan 4 ビット (libtiff の対応表)
      else if (comp === 32766) data = decodeNext(raw, bwPix, bhPix, bps);      // 【追加 0.975】NeXT 2 ビット (libtiff の対応表)
      else if (comp === 2 || comp === 3 || comp === 4) {
        // 【修正 0.185】CCITT は 1 画素 1 バイトで展開するので、画素数でも上限を見る
        if (bwPix * bhPix > MAX_DECODE_BYTES) throw new UserError('画像データのブロックサイズが大きすぎます。');
        const mode = comp;
        const byteAlign = (comp === 2) ? true : ((comp === 3 ? (t4opt & 4) : (t6opt & 4)) !== 0);
        // 【変更 0.986】行ごとに変化点から返す絵へ直に書く。0.985 までは 1 画素 1 バイトの絵を作ってから、間引いて捨てる画素も含めて
        // 1 画素ずつ at() を呼んで写し、G4 の図面 (2.4 億画素を間引く) で展開そのものの 2〜3 倍の時間がかかっていた。
        // 書く値は前と同じ: 黒 (変化点の奇数番目からの区間) は 255、白は 0 を「生のサンプル値」として書き、白黒の向きは後段の
        // PhotometricInterpretation (0=WhiteIsZero なら反転) に委ねる。パレットの番号は黒 1・白 0。読めなかった残りの行は白で埋める
        let cx0: number = bx * blockW, cy0: number = by * blockH, cxEnd = Math.min(bwPix, width - cx0);
        let cRow = function (yy: number, changes: number[] | null) {
          const gy = cy0 + yy;
          if (gy >= height || cxEnd <= 0) return;
          if (red > 1 && gy % red) return;   // 間引く行
          if (changes) {
            // 壊れたデータで変化点が後戻りする行は、前と同じく fillRow で 1 行を作ってから写す (黒の重なり方を前と同じにする)
            let cm = 1;
            for (; cm < changes.length; cm++) if (changes[cm] < changes[cm - 1]) break;
            if (cm < changes.length) {
              const rowBuf = new Uint8Array(bwPix);
              fillRow(rowBuf, changes, bwPix);
              for (let xb = 0; xb < cxEnd; xb++) {
                const ocb = red > 1 ? ((cx0 + xb) % red ? -1 : ((gy / red) | 0) * outW + (((cx0 + xb) / red) | 0)) : gy * width + cx0 + xb;
                if (ocb < 0) continue;
                samples[ocb * spp] = rowBuf[xb] ? 255 : 0;
                if (pidx) pidx[ocb] = rowBuf[xb] ? 1 : 0;
              }
              return;
            }
          }
          let color = 0, pos = 0, ci = 0;
          for (;;) {
            const end = changes && ci < changes.length ? Math.min(changes[ci], cxEnd) : cxEnd;
            if (end > pos) {
              const v = color ? 255 : 0, pv = color ? 1 : 0;
              if (red === 1) {
                const o0 = gy * width + cx0;
                if (spp === 1) samples.fill(v, o0 + pos, o0 + end);
                else for (let xa = pos; xa < end; xa++) samples[(o0 + xa) * spp] = v;
                if (pidx) pidx.fill(pv, o0 + pos, o0 + end);
              } else {
                const ob = ((gy / red) | 0) * outW;
                // 原寸の列 cx0 + x が red の倍数になる x だけを書く
                for (let xr = pos + ((red - (cx0 + pos) % red) % red); xr < end; xr += red) {
                  const oc = ob + (((cx0 + xr) / red) | 0);
                  samples[oc * spp] = v;
                  if (pidx) pidx[oc] = pv;
                }
              }
            }
            pos = Math.max(pos, end);
            if (pos >= cxEnd || !changes || ci >= changes.length) break;
            ci++; color ^= 1;
          }
        };
        let cDone = 0;
        decodeCCITT(raw, bwPix, bhPix, mode, t4opt, byteAlign, function (yy, changes) { cRow(yy, changes); cDone = yy + 1; });
        for (let yz = cDone; yz < bhPix; yz++) cRow(yz, null);
        continue;
      } else {
        throw new UserError('未対応の圧縮方式です (Compression=' + comp + ')。');
      }

      // 【追加 0.975】面順次の YCbCr の Cb・Cr は、間引いたままの面に置き、最後に Y と合わせて RGB にする
      if (chroma && cbcr) {
        let cplane = cbcr[pl - 1], cx0 = (bx * blockW) / yh, cy0 = (by * blockH) / yv;
        for (let cyy = 0; cyy < bhPix; cyy++) for (let cxx = 0; cxx < bwPix; cxx++) {
          const gcx = cx0 + cxx, gcy = cy0 + cyy;
          if (gcx < cW && gcy < cH && cyy * bwPix + cxx < data.length) cplane[gcy * cW + gcx] = data[cyy * bwPix + cxx];
        }
        continue;
      }
      // 【追加 0.766】YCbCr: 組 (data unit) ごとに RGB にして、サンプルの欄に入れる (後は RGB と同じ)
      if (ycc && ycc2rgb && !yccPlanar) {
        const unit = yh * yv + 2, pix = new Uint8Array(3);
        for (let uy = 0; uy < yUnitsY; uy++) for (let ux = 0; ux < yUnitsX; ux++) {
          const up = (uy * yUnitsX + ux) * unit;
          if (up + unit > data.length) break;
          const cb = data[up + yh * yv], cr = data[up + yh * yv + 1];
          for (let iy = 0; iy < yv; iy++) for (let ix = 0; ix < yh; ix++) {
            const gyy = by * blockH + uy * yv + iy, gxx = bx * blockW + ux * yh + ix;
            if (uy * yv + iy >= bhPix || ux * yh + ix >= bwPix || gyy >= height || gxx >= width) continue;
            const oy3 = at(gxx, gyy);
            if (oy3 < 0) continue;
            ycc2rgb(data[up + iy * yh + ix], cb, cr, pix, 0);
            const so3 = oy3 * spp;
            samples[so3] = pix[0]; samples[so3 + 1] = pix[1]; samples[so3 + 2] = pix[2];
          }
        }
        continue;
      }
      // 【修正 0.191】無圧縮のときの data はファイルの中身そのもの (raw) なので、差分を戻すと
      // 元のバッファを書き換えてしまい、2 回目の表示で二重に足される。そのときは写しに戻す。
      if (predictor === 2 && data === raw) data = raw.slice();
      let dataLe = le;
      if (predictor === 3) {   // 【追加 0.766】組み直すと上位から順 (ビッグエンディアン)
        // 規格 (libtiff・GDAL) は、平面を上位のバイトから並べる。下位から並べた見本 (tiff6 の float-pred3) もあるので、
        // 規格の並びで値が荒れ (隣どうしがばらばら)、逆の並びの方がはっきりなめらかなときだけ、逆の並びを使う (32・64 ビットだけ)
        let fp = floatPredictor(data, bwPix, sppPerPlane, bps);
        if (bps === 32 || bps === 64) {
          const rp = floatRoughness(fp, bps);
          if (rp > 0.5) { const fq = floatPredictor(data, bwPix, sppPerPlane, bps, true); if (floatRoughness(fq, bps, true) < rp - 0.2) fp = fq; }
        }
        data = fp; dataLe = false;
      }
      else if (predictor === 2 && ![8, 16, 32, 64].includes(bps)) data = predictorOdd(data, bwPix, sppPerPlane, bps, le);   // 【追加 0.975】
      else data = applyPredictor(data, predictor, bwPix, sppPerPlane, bps, le);
      // 【追加 0.975】半端なビット数は行ごとに広げてから読む。パレットは色の番号をそのままの値で読む
      let oddVals = odd ? unpackOdd(data, bwPix * sppPerPlane, bhPix, bps, sfmt) : null;
      const rawAt = oddVals ? function (i: number) { return oddVals![i] || 0; } : numReader(data, bps, sfmt, dataLe);
      const get: (i: number, ch: number) => number = wide ? wideFrom(rawAt, lo, hi, !!fbuf) : sampleReader(data, bps, le);   // 【変更 0.766・0.975】
      for (let y2 = 0; y2 < bhPix; y2++) {
        const gy2 = by * blockH + y2;
        if (gy2 >= height) break;
        if (red > 1 && gy2 % red) continue;   // 【追加 0.871】間引く行は読まない
        const rowStartSample = oddVals ? y2 * bwPix * sppPerPlane : Math.floor(y2 * rowBytes * 8 / bps);
        for (let x2 = 0; x2 < bwPix; x2++) {
          const gx2 = bx * blockW + x2;
          if (gx2 >= width) break;
          const o2 = at(gx2, gy2);
          if (o2 < 0) continue;
          for (let c = 0; c < sppPerPlane; c++) {
            let si = rowStartSample + x2 * sppPerPlane + c;
            const dstC = (planar === 2) ? pl : c;
            if (pidx && dstC === 0) pidx[o2] = rawAt(si);
            else if (fbuf) fbuf[o2 * spp + dstC] = get(si, dstC);
            else samples[o2 * spp + dstC] = get(si, dstC);
          }
        }
      }
    }
  }

  // 【追加 0.766】浮動小数点 (範囲の指定なし) を 0〜255 にする
  if (fbuf) {
    const nodata = parseFloat(String(t1(tags, 42113, null as any)));
    let fmin = Infinity, fmax = -Infinity;
    for (let fi = 0; fi < fbuf.length; fi++) { const fv = fbuf[fi]; if (fv === fv && isFinite(fv) && fv !== nodata) { if (fv < fmin) fmin = fv; if (fv > fmax) fmax = fv; } }
    if (!(fmin <= fmax)) { fmin = 0; fmax = 1; }
    else if (fmin >= 0 && fmax <= 1) { fmin = 0; fmax = 1; }
    const fspan = fmax > fmin ? fmax - fmin : 1;
    for (let fj = 0; fj < fbuf.length; fj++) {
      const fw = fbuf[fj];
      if (!(fw === fw) || !isFinite(fw) || fw === nodata) { samples[fj] = 0; continue; }
      const ft = (fw - fmin) / fspan;
      samples[fj] = ft <= 0 ? 0 : ft >= 1 ? 255 : Math.round(ft * 255);
    }
  }

  // --- RGBA へ ---------------------------------------------------------------------
  const rgbaOut = new Uint8Array(outW * outH * 4);   // 【変更 0.871】返す絵の大きさ
  const n = outW * outH;
  const invert = (photometric === 0);
  // 【追加 0.975】面順次の YCbCr: 間引いた Cb・Cr を Y の画素に割り当て (隣の画素に写す。libtiff と同じ)、RGB にする
  if (yccPlanar && cbcr && ycc2rgb) {
    const pixP = new Uint8Array(3);
    for (let yy3 = 0; yy3 < outH; yy3++) for (let xx3 = 0; xx3 < outW; xx3++) {
      const o3 = yy3 * outW + xx3, ci = ((yy3 / yv) | 0) * cW + ((xx3 / yh) | 0);
      ycc2rgb(samples[o3 * spp], cbcr[0][ci], cbcr[1][ci], pixP, 0);
      samples[o3 * spp] = pixP[0]; samples[o3 * spp + 1] = pixP[1]; samples[o3 * spp + 2] = pixP[2];
    }
  }
  // 【追加 0.975】透明度 (ExtraSamples の 1 = 色に掛けてある・2 = 掛けていない) の欄。色の欄 (nColor 個) の次の欄を使う
  const alphaAt = function (nColor: number) { return spp > nColor && (extraSamples[0] === 1 || extraSamples[0] === 2) ? nColor : -1; };
  if (photometric === 3 && palette) {
    const entries = palette.length / 3;
    const pa = alphaAt(1);   // 【追加 0.975】パレット + 透明度 (TIFF 6.0 の 18 章: 掛けてあるのは色の表の方)
    for (let i = 0; i < n; i++) {
      // 【変更 0.975】色の番号はそのままの値 (pidx) で引く。0.974 までは 0〜255 に縮めた値から戻していた (8 ビットまで)
      let pi = pidx ? pidx[i] : 0;
      if (pi >= entries) pi = entries - 1;
      rgbaOut[i * 4] = palette[pi] >> 8;
      rgbaOut[i * 4 + 1] = palette[entries + pi] >> 8;
      rgbaOut[i * 4 + 2] = palette[2 * entries + pi] >> 8;
      rgbaOut[i * 4 + 3] = pa >= 0 ? samples[i * spp + pa] : 255;
    }
  } else if (photometric === 5) {   // CMYK・インクの版 (【変更 0.975】版が 4 つ未満のものもここで。0.974 までは灰色として明暗が逆に出た)
    // 【追加 0.975】インクの数 (NumberOfInks 334。既定は 4) と DotRange (336。0% と 100% の網点に当たる値、既定は 0 と 2^bps - 1) を見る
    // (TIFF 6.0 の 16 章)。InkSet (332) が 2 (CMYK でない) で版が 1 つなら、インクの量を灰色の濃さにする。2 つ以上の CMYK でない
    // インクは色が決まらないので、前の 4 つを CMYK として描く (今まで通り)
    const inks = Math.min(spp, t1(tags, 334, spp - extraSamples.length) || spp);
    const dr = tags[336] || [];
    const dfull = Math.pow(2, bps) - 1;   // DotRange はファイルの値の幅。ここのサンプルは 0〜255 にそろえてあるので、同じ割合にする
    const dotLo = function (k: number) { return (dr.length >= 2 * inks ? dr[2 * k] : dr.length >= 2 ? dr[0] : 0) * 255 / dfull; };
    const dotHi = function (k: number) { return (dr.length >= 2 * inks ? dr[2 * k + 1] : dr.length >= 2 ? dr[1] : dfull) * 255 / dfull; };
    const dl = [0, 1, 2, 3].map(dotLo), dh = [0, 1, 2, 3].map(dotHi);
    const ink = function (v: number, k: number) { const t = dh[k] > dl[k] ? (v - dl[k]) / (dh[k] - dl[k]) * 255 : v; return t < 0 ? 0 : t > 255 ? 255 : t; };
    const ca = alphaAt(inks);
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
  } else if (photometric === 8 || photometric === 9) {   // 【追加 0.766】CIELab (L は 0〜255 で 0〜100)
    // a・b は、CIELab (8) では符号つき 8 ビット (規格・libtiff・Pillow と同じ)、ICCLab (9) では 128 を 0 とする符号なし
    const labOut = new Uint8Array(3), icc = photometric === 9;
    for (let i8 = 0; i8 < n; i8++) {
      const Lv = samples[i8 * spp] * 100 / 255;
      const a8 = samples[i8 * spp + 1], b8 = samples[i8 * spp + 2];
      const av = spp >= 3 ? (icc ? a8 - 128 : (a8 << 24 >> 24)) : 0, bv = spp >= 3 ? (icc ? b8 - 128 : (b8 << 24 >> 24)) : 0;
      labToRgb(Lv, av, bv, labOut, 0);
      rgbaOut[i8 * 4] = labOut[0]; rgbaOut[i8 * 4 + 1] = labOut[1]; rgbaOut[i8 * 4 + 2] = labOut[2];
      rgbaOut[i8 * 4 + 3] = spp >= 4 && extraSamples.length ? samples[i8 * spp + 3] : 255;
    }
  } else if (spp >= 3) {
    const hasAlpha = spp >= 4 && extraSamples.length > 0;
    // 【追加 0.953】ExtraSamples が 1 (色に透明度を掛けてある) のときは、色を透明度で割って戻す (画面は掛けていない色を待つ)。
    // 0.952 までは掛けたままで、半透明の所が暗く出た (0.952 のレビュー M-4)
    const premul = hasAlpha && extraSamples[0] === 1;
    // 【追加 0.975】RGB の ReferenceBlackWhite (532。黒と白に当たる値の組、既定は 0 と 2^bps - 1) で幅を広げる (TIFF 6.0 の 20 章)。
    // 0.974 までは見ておらず、映像の 16〜235 の幅で書いた絵が白っぽく出た
    let rbw = photometric === 2 && tags[532] && tags[532].length >= 6 ? tags[532].map(function (v: number) { return v * 255 / (Math.pow(2, bps) - 1); }) : null;
    if (rbw && rbw[0] === 0 && rbw[2] === 0 && rbw[4] === 0 && rbw[1] === 255 && rbw[3] === 255 && rbw[5] === 255) rbw = null;
    // 【追加 0.977】YCbCr の既定の組 (Cb・Cr の黒が中央) が RGB に写し残されたものは見ない (YCbCr から RGB に直す道具が 532 を写すことがある。
    // そのまま使うと緑・青の下半分が 0 になる。libtiff は RGB で 532 を見ない)
    if (rbw && rbw[0] < rbw[2] && Math.abs(rbw[2] - 128) < 1 && Math.abs(rbw[4] - 128) < 1) rbw = null;
    const expand = function (v: number, k: number) { if (!rbw || !(rbw[2 * k + 1] > rbw[2 * k])) return v; const t = Math.round((v - rbw[2 * k]) * 255 / (rbw[2 * k + 1] - rbw[2 * k])); return t < 0 ? 0 : t > 255 ? 255 : t; };
    for (let i3 = 0; i3 < n; i3++) {
      let r3 = expand(samples[i3 * spp], 0), g3 = expand(samples[i3 * spp + 1], 1), b3 = expand(samples[i3 * spp + 2], 2), a3 = hasAlpha ? samples[i3 * spp + 3] : 255;
      if (premul && a3 > 0 && a3 < 255) { r3 = Math.min(255, Math.round(r3 * 255 / a3)); g3 = Math.min(255, Math.round(g3 * 255 / a3)); b3 = Math.min(255, Math.round(b3 * 255 / a3)); }
      rgbaOut[i3 * 4] = r3;
      rgbaOut[i3 * 4 + 1] = g3;
      rgbaOut[i3 * 4 + 2] = b3;
      rgbaOut[i3 * 4 + 3] = a3;
    }
  } else {
    for (let i1 = 0; i1 < n; i1++) {
      let g = samples[i1 * spp];
      if (invert) g = 255 - g;
      if (spp >= 2 && extraSamples[0] === 1) { const a1 = samples[i1 * spp + 1]; if (a1 > 0 && a1 < 255) g = Math.min(255, Math.round(g * 255 / a1)); }   // 【追加 0.953】M-4
      rgbaOut[i1 * 4] = g;
      rgbaOut[i1 * 4 + 1] = g;
      rgbaOut[i1 * 4 + 2] = g;
      // 【修正 0.860】グレーの 2 番目の標本を透明度にするのは、ExtraSamples が 1 (掛けた透明度) か 2 (掛けていない透明度) のときだけ。
      //   0.859 までは値を見ず、0 (意味を決めていない補助の標本) でも透明度にしたので、補助の標本が 0 の絵は丸ごと透明になった (0.418 のレビュー T6)。
      //   RGB の 4 番目は、libtiff と同じく 0 でも透明度として扱う (今までどおり)。
      rgbaOut[i1 * 4 + 3] = (spp >= 2 && (extraSamples[0] === 1 || extraSamples[0] === 2)) ? samples[i1 * spp + 1] : 255;
    }
  }

  const info: any = pageInfo(tags, comp, photometric, bps, spp);
  if (red > 1) {   // 【追加 0.871】間引いたときは、原寸 (向きを付けた後の幅と高さ) と割合を info に入れる
    const sw = t1(tags, 274, 1) >= 5;
    info.fullWidth = sw ? height : width; info.fullHeight = sw ? width : height; info.reducedBy = red;
  }
  return orientResult({   // 【変更 0.766】向き
    width: outW, height: outH, rgba: rgbaOut,
    pageCount: pages.length, pageIndex: pageIndex,
    info: info
  }, tags);
}

// ステータスバーと属性パネルに出す「TIFF の諸元」を組み立てる。
// 圧縮方式と測光解釈は数値のままでは伝わらないので日本語名にする。
function pageInfo(tags: TiffTags, comp: number, photometric: number, bps: number, spp: number) {
  const COMP: Record<number, string> = {
    1: '無圧縮', 2: 'CCITT 1D (Modified Huffman)', 3: 'CCITT Group 3 (T.4)',
    4: 'CCITT Group 4 (T.6)', 5: 'LZW', 6: 'JPEG (旧方式)', 7: 'JPEG', 32809: 'ThunderScan', 32766: 'NeXT', 50001: 'WebP',   // 【追加 0.975】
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
        if (sof) return { whole: u8.subarray(ifOff, end), build: null as unknown as (d: Uint8Array, w: number, h: number) => Uint8Array, restart: true, mcusPerStrip: function () { return 0; }, setRestart: function () { /* 使わない */ } };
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
  const tableIds = function (offs: number[] | undefined) {
    const ids: number[] = [], seen: number[] = [];
    for (let k = 0; k < nc; k++) {
      const o = offs && offs.length ? offs[Math.min(k, offs.length - 1)] : 0;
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
    const huff = function (offs: number[], cls: number) {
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
  const build = function (data: Uint8Array, w: number, h: number) {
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
    parts.forEach(function (p) { size += p.length; });
    let r = new Uint8Array(size), at = 0;
    r[0] = 0xFF; r[1] = 0xD8; at = 2;
    parts.forEach(function (p) { r.set(p, at); at += p.length; });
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
  const mcusPerStrip = function (w: number, rows: number) {
    return rows % (8 * vMax) === 0 ? Math.ceil(w / (8 * hMax)) * (rows / (8 * vMax)) : 0;
  };
  const setRestart = function (n: number) { parts.push(new Uint8Array([0xFF, 0xDD, 0x00, 0x04, (n >> 8) & 255, n & 255])); };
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
  pageCount: function (buffer: ArrayBuffer) { return listPages(buffer).length; },
  // テスト用に内部関数も公開する
  _internal: { decodeCCITT: decodeCCITT, decodeLZW: decodeLZW, decodePackBits: decodePackBits, inflate: inflate, jpegSize: jpegSize, decodeThunder: decodeThunder, decodeNext: decodeNext, jpegFrame: jpegFrame, jpegWithAdobe: jpegWithAdobe, ojpegHeader: ojpegHeader }   // 【変更 0.975】試験のため
};
// 【追加 0.685】PDFium で描く経路 (tiff-pdf.ts・本体の formats/image/tiff-queue) が、ページの一覧と諸元をこのデコーダーと同じものにするために使う
export { listPages, pageInfo };
