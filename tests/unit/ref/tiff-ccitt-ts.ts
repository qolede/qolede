// 【追加 0.1598】0.975〜0.1597 の src/tiff/tiff-decoder.ts の CCITT と LZW の展開 (試験で rust/kernels と比べる)
import { TIFF_LZW_CODES } from '../../../src/common/limits';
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
/** ページ 1 枚 (IFD) */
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
export function fillRow(rowBuf: Uint8Array, changes: number[], width: number) {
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
export function decodeCCITT(u8: Uint8Array, width: number, height: number, mode: number, t4options: number, byteAlign: boolean, onRow?: (y: number, changes: number[]) => void) {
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

// ---- LZW (TIFF 版: MSB first, early change) --------------------------------------
// 【変更 0.639】辞書の語を配列で持ち、符号ごとに concat で新しい配列を作っていたのをやめ、
// 「1 つ前の語の番号 + 最後の 1 バイト」の表で持つ。語は後ろから前へたどって書き出す。
// 51 MB の写真で 12 秒かかっていた。読み方 (符号長の伸ばし方・壊れたデータでの止まり方) は変えていない。
// 【変更 0.975】compat = 古い形 (TIFF 5.0 より前の書き手。ビットを下位から詰め、符号の幅は辞書が 512・1024・2048 に「達してから」広げる。
// libtiff の LZWDecodeCompat と同じ)。0.974 までは古い形を断っていた
export function decodeLZW(u8: Uint8Array, expected: number, compat = false) {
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