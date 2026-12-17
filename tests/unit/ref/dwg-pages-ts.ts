// 【追加 0.5891】0.5890 までの TypeScript の DWG のページの展開 (cad-engine/dwg-bits.ts の DwgDecompressor.decompress、
// dwg-2007.ts の Dwg2007Parser.decodeRs・decompressR2007) を凍結したもの。rust/kernels の dwg.rs と同じ結果かを
// wasm-kernels-5891.test.ts が比べる。中身は字下げと static を外した以外そのまま。
import { FormatError } from '../../../src/common/errors';
import { ParseWarn } from '../../../src/cad-engine/model';
import { DWG_SECTION_BYTES } from '../../../src/common/limits';
export function decompress(comp: Uint8Array, decSize: number) {
  // 【追加 0.760】展開後の大きさの記録を確かめる。0.755 までは記録のまま確保し、数十 KB の細工した DWG が 1 ページで 2 GB 近くを確保した。
  // この方式の 1 バイトは長くても約 255 倍にしかならないので、圧縮データの 1024 倍 + 64 KB を超える記録は偽り
  if (!(decSize >= 0) || decSize > DWG_SECTION_BYTES || decSize > comp.length * 1024 + 65536) throw new FormatError('DWG の展開後の大きさの記録が正しくありません');
  const out = new Uint8Array(decSize);
  let inPos = 0,
    outPos = 0;
  // 【バグ修正】comp は Uint8Array なので、範囲外を comp[inPos] で読むと
  // 例外にならず undefined を返す。undefined はどの比較(!==0x11 等)も
  // true 側に転び、算術に混ざれば NaN になって < 0x10 も false になるため、
  // 壊れた/末尾を切り詰めた圧縮データでは inPos が際限なく進み続けて
  // ループが終わらなくなる(ワーカーがハングする)。1バイトずつこの
  // nextByte() 経由で読み、バッファ終端に達したら例外にして呼び出し元の
  // try/catch (ParseWarn.skip 等)に処理を委ねる。
  const nextByte = () => {
    if (inPos >= comp.length) throw new FormatError("DwgDecompressor: 圧縮データが途中で終わっています");
    return comp[inPos++];
  };
  // Read initial literal run
  /**
   * Reads a literal length value. Peeks at the next byte first;
   * if it's an opcode (> 0x0F), returns 0 without consuming.
   */
  const getLitLen = () => {
    let op = comp[inPos];
    if (op === undefined) throw new FormatError("DwgDecompressor: 圧縮データが途中で終わっています");
    if (op > 0x0F) return 0;
    inPos++;
    let run = 0;
    if (op === 0x00) {
      run += 0x0F;
      while ((op = nextByte()) === 0x00) run += 0xFF;
    }
    return run + op + 3;
  };
  const initLit = getLitLen();
  // 【変更 0.857】出力がいっぱいになったら止める (下の 2 つの輪も)。0.802 までは長さの符号 (0x00 が 1 つ続くごとに 255) のぶんだけ回り続け、
  // 出力 16 バイトの指定でも、0 が 4 MB 続く入力で 5 秒かかった (0.802 のレビューの C8)
  const cap = out.length;
  for (let i = 0; i < initLit && outPos < cap; i++) out[outPos++] = nextByte();
  let op1;
  // 【追加 0.1223】入力が命令の区切りでちょうど終わったら、終わりの印 (0x11) が無くても終わりとする。LibreCAD (libdxfrw 2.0) の
  // R2004 以降の書き出しは、ページを 1 つの写すだけの並びにして 0x11 を付けない。0.1222 までは「途中で終わっています」で開けなかった
  // (LibreDWG は読める)。命令の途中で終わるものは今までどおり誤り
  while (inPos < comp.length && (op1 = nextByte()) !== 0x11) {
    if (op1 < 0x10) break;
    let compBytes, compOff, litCount;
    if (op1 === 0x10) {
      let run = 0,
        op;
      while ((op = nextByte()) === 0x00) run += 0xFF;
      compBytes = run + op + 9;
      const b1 = nextByte(),
        b2 = nextByte();
      compOff = ((b1 >> 2) | (b2 << 6)) + 0x3FFF;
      litCount = b1 & 3;
      if (litCount === 0) litCount = getLitLen();
    } else if (op1 <= 0x1F) {
      compBytes = (op1 & 0x0F) + 2;
      const b1 = nextByte(),
        b2 = nextByte();
      compOff = ((b1 >> 2) | (b2 << 6)) + 0x3FFF;
      litCount = b1 & 3;
      if (litCount === 0) litCount = getLitLen();
    } else if (op1 === 0x20) {
      let run = 0,
        op;
      while ((op = nextByte()) === 0x00) run += 0xFF;
      compBytes = run + op + 0x21;
      const b1 = nextByte(),
        b2 = nextByte();
      compOff = (b1 >> 2) | (b2 << 6);
      litCount = b1 & 3;
      if (litCount === 0) litCount = getLitLen();
    } else if (op1 <= 0x3F) {
      compBytes = op1 - 0x1E;
      const b1 = nextByte(),
        b2 = nextByte();
      compOff = (b1 >> 2) | (b2 << 6);
      litCount = b1 & 3;
      if (litCount === 0) litCount = getLitLen();
    } else {
      compBytes = ((op1 & 0xF0) >> 4) - 1;
      const op2 = nextByte();
      compOff = (op2 << 2) | ((op1 & 0x0C) >> 2);
      litCount = op1 & 3;
      if (litCount === 0) litCount = getLitLen();
    }
    // Copy duplicated bytes from previous output
    // Note: length can exceed offset (overlapping copy is intentional in LZ77)
    let dupFrom = outPos - compOff - 1;
    // 【追加 0.944】壊れたデータで、写す元が出力の先頭より前を指すとき (Q42-04)。今までどおり 0 で埋めて読み進めるが、読めなかった所として数える
    // (0.943 までは範囲の外を読んだ undefined が黙って 0 になっていた)
    if (dupFrom < 0 && compBytes > 0) ParseWarn.skip("DwgDecompressor.decompress", new FormatError("DWG の圧縮の写す元が展開済みより前を指しています"));   // 【変更 0.1301】0.1282 までは英語
    for (let i = 0; i < compBytes && outPos < cap; i++) { out[outPos++] = dupFrom >= 0 ? out[dupFrom] : 0; dupFrom++; }
    // Copy literal bytes from input
    for (let i = 0; i < litCount && outPos < cap; i++) out[outPos++] = nextByte();
    if (outPos >= cap) break;   // 【追加 0.857】
  }
  return out;
}
export function decodeRs(src: Uint8Array, blocks: number, size: number) {
  // 【追加 0.760】節の大きさの記録を信じて 2 GB 近くを確保・並べ替えしない
  if (!(blocks >= 0 && size > 0 && blocks * size <= DWG_SECTION_BYTES)) throw new FormatError('DWG の節の大きさの記録が正しくありません');
  const dst = new Uint8Array(blocks * size);
  for (let i = 0; i < blocks; i++) {
    let b = i;
    for (let j = 0; j < size; j++) {
      if (b < src.length) dst[i * size + j] = src[b];
      b += blocks;
    }
  }
  return dst;
}
export function decompressR2007(src: Uint8Array, dstSize: number) {
  if (!(dstSize >= 0) || dstSize > DWG_SECTION_BYTES || dstSize > src.length * 1024 + 65536) throw new FormatError('DWG の展開後の大きさの記録が正しくありません');   // 【追加 0.760】
  const dst = new Uint8Array(dstSize);
  let si = 0,
    di = 0;
  if (src.length < 2 || dstSize === 0) return dst;
  let op = src[si++];
  let len = 0;
  if ((op & 0xF0) === 0x20) {
    // 【重大バグ修正】Java版は length を読む前に2バイトスキップしている
    // (si += 2)。この処理が欠落していたため、最初から2バイトずれた
    // 位置を読んでおり、R2007形式のファイルヘッダー解凍が常に破綻していた。
    si += 2;
    len = src[si++] & 7;
    if (len === 0) return dst;
  }
  const readLit = () => {
    let l = op + 8;
    if (l === 0x17) {
      if (si >= src.length) return l;
      let n = src[si++];
      l += n;
      if (n === 0xFF) {
        do {
          if (si + 1 >= src.length) break;
          n = src[si++] | (src[si++] << 8);
          l += n;
        } while (n === 0xFFFF);
      }
    }
    return l;
  };
  const copyMap = [
    [],
    [0],
    [1, 0],
    [2, 1, 0],
    [0, 1, 2, 3],
    [4, 0, 1, 2, 3],
    [5, 1, 2, 3, 4, 0],
    [6, 5, 1, 2, 3, 4, 0],
    [0, 1, 2, 3, 4, 5, 6, 7],
    [8, 0, 1, 2, 3, 4, 5, 6, 7],
    [9, 1, 2, 3, 4, 5, 6, 7, 8, 0],
    [10, 9, 1, 2, 3, 4, 5, 6, 7, 8, 0],
    [8, 9, 10, 11, 0, 1, 2, 3, 4, 5, 6, 7],
    [12, 8, 9, 10, 11, 0, 1, 2, 3, 4, 5, 6, 7],
    [13, 9, 10, 11, 12, 1, 2, 3, 4, 5, 6, 7, 8, 0],
    [14, 13, 9, 10, 11, 12, 1, 2, 3, 4, 5, 6, 7, 8, 0],
    [8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7],
    [9, 10, 11, 12, 13, 14, 15, 16, 8, 0, 1, 2, 3, 4, 5, 6, 7],
    [17, 9, 10, 11, 12, 13, 14, 15, 16, 1, 2, 3, 4, 5, 6, 7, 8, 0],
    [18, 17, 16, 8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7],
    [16, 17, 18, 19, 8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7],
    [20, 16, 17, 18, 19, 8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7],
    [21, 20, 16, 17, 18, 19, 8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7],
    [22, 21, 20, 16, 17, 18, 19, 8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7],
    [16, 17, 18, 19, 20, 21, 22, 23, 8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7],
    [17, 18, 19, 20, 21, 22, 23, 24, 16, 8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7],
    [25, 17, 18, 19, 20, 21, 22, 23, 24, 16, 8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7],
    [26, 25, 17, 18, 19, 20, 21, 22, 23, 24, 16, 8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7],
    [24, 25, 26, 27, 16, 17, 18, 19, 20, 21, 22, 23, 8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7],
    [28, 24, 25, 26, 27, 16, 17, 18, 19, 20, 21, 22, 23, 8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7],
    [29, 28, 24, 25, 26, 27, 16, 17, 18, 19, 20, 21, 22, 23, 8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7],
    [30, 26, 27, 28, 29, 18, 19, 20, 21, 22, 23, 24, 25, 10, 11, 12, 13, 14, 15, 16, 17, 2, 3, 4, 5, 6, 7, 8, 9, 1, 0]
  ];
  while (si < src.length) {
    if (len === 0) len = readLit();
    if (di + len > dstSize || si + len > src.length) len = Math.min(dstSize - di, src.length - si);
    if (len <= 0) break;
    while (len >= 32) {
      dst.set(src.subarray(si + 24, si + 32), di);
      dst.set(src.subarray(si + 16, si + 24), di + 8);
      dst.set(src.subarray(si + 8, si + 16), di + 16);
      dst.set(src.subarray(si, si + 8), di + 24);
      si += 32;
      di += 32;
      len -= 32;
    }
    if (len > 0) {
      const m = copyMap[len];
      for (let k = 0; k < len; k++) dst[di + k] = src[si + m[k]];
      si += len;
      di += len;
      len = 0;
    }
    if (si >= src.length) break;
    op = src[si++];
    let off = 0,
      iLen = 0;
    const rI = () => {
      switch (op >> 4) {
        case 0:
          iLen = (op & 0xF) + 0x13;
          off = src[si++];
          op = src[si++];
          iLen += ((op >> 3) & 0x10);
          off += ((op & 0x78) << 5) + 1;
          break;
        case 1:
          iLen = (op & 0xF) + 3;
          off = src[si++];
          op = src[si++];
          off += ((op & 0xF8) << 5) + 1;
          break;
        case 2:
          off = src[si++] | (src[si++] << 8);
          iLen = op & 7;
          if ((op & 8) === 0) {
            op = src[si++];
            iLen += (op & 0xF8);
          } else {
            off++;
            iLen += (src[si++] << 3);
            op = src[si++];
            iLen += ((op & 0xF8) << 8) + 0x100;
          }
          break;
        default:
          iLen = op >> 4;
          off = op & 0xF;
          op = src[si++];
          off += ((op & 0xF8) << 1) + 1;
          break;
      }
    };
    rI();
    while (true) {
      if (di + iLen > dstSize) iLen = dstSize - di;
      if (iLen <= 0 || off > di) break;
      let ref = di - off;
      for (let k = 0; k < iLen; k++) dst[di + k] = dst[ref + k];
      di += iLen;
      len = op & 7;
      if (len !== 0 || si >= src.length) break;
      op = src[si++];
      if ((op >> 4) === 0) break;
      if ((op >> 4) === 0xF) op &= 0xF;
      rI();
    }
  }
  return dst;
}
