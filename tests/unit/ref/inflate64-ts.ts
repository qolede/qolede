// =================================================================================================
// 【追加 0.1118】ZIP の Deflate64 (圧縮方式 9。PKWARE の「Enhanced Deflating」) の展開。
// Windows のエクスプローラーが 2 GB を超えるフォルダーを ZIP にするときなどに使う。ブラウザーの DecompressionStream は
// Deflate64 を読まないので、ここに書く。決まりは RFC 1951 (Deflate) と、PKWARE の APPNOTE 6.3.10 の 5.5 の違い:
//   ・辺りの窓 (遡れる距離) が 32 KB でなく 64 KB。距離の符号 30・31 を使う (基 32,769・49,153、追加 14 ビット)。
//   ・長さの符号 285 は「258」でなく「3 + 追加 16 ビット」(3〜65,538)。
// ふつうの Deflate (deflate64 = false) も読める (試験で突き合わせる)。外の部品は使わない。
// =================================================================================================
import { FormatError } from '../../../src/common/errors';

const LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577, 32769, 49153];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13, 14, 14];
const CL_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

const broken = () => new FormatError('ZIP 書庫の中身 (Deflate64) が壊れているか、途中で切れていて展開できません。');

/** 符号の長さの並びから、引くための表 (count: 長さごとの数、symbol: 長さ順の記号) */
interface Huff { count: Uint16Array; symbol: Uint16Array }
function huff(lengths: Uint8Array, n: number): Huff {
  const count = new Uint16Array(16), offs = new Uint16Array(16), symbol = new Uint16Array(n);
  for (let i = 0; i < n; i++) count[lengths[i]]++;
  count[0] = 0;
  let left = 1;
  for (let len = 1; len < 16; len++) { left <<= 1; left -= count[len]; if (left < 0) throw broken(); }   // 長さの組が多すぎる
  for (let len = 1; len < 15; len++) offs[len + 1] = offs[len] + count[len];
  for (let i = 0; i < n; i++) if (lengths[i]) symbol[offs[lengths[i]]++] = i;
  return { count, symbol };
}

/**
 * Deflate64 (deflate64 = true) か Deflate を展開する。cap を超えたら、そこで止めて cap バイトまでを返す (呼ぶ側が超えたかを見る)
 * 【追加 0.1301】info を渡すと、最後の塊まで読み終えたとき、使った入力のバイト数を info.consumed に入れる (gzip のメンバーの境目を知るため)
 */
export function inflate64(src: Uint8Array, cap: number, deflate64 = true, info?: { consumed: number }): Uint8Array {
  let pos = 0, bitBuf = 0, bitCnt = 0;
  let out = new Uint8Array(Math.min(cap, Math.max(1024, src.length * 4)));
  let n = 0;
  const bits = (k: number) => {
    while (bitCnt < k) {
      if (pos >= src.length) throw broken();
      bitBuf |= src[pos++] << bitCnt; bitCnt += 8;
    }
    const v = bitBuf & ((1 << k) - 1);
    bitBuf >>>= k; bitCnt -= k;
    return v;
  };
  // 16 ビットの追加は 2 回に分ける (32 ビットの数の上で溢れないように)
  const bitsWide = (k: number) => (k > 12 ? bits(8) | (bits(k - 8) << 8) : bits(k));
  const decode = (h: Huff) => {
    let code = 0, first = 0, index = 0;
    for (let len = 1; len < 16; len++) {
      code |= bits(1);
      const c = h.count[len];
      if (code - c < first) return h.symbol[index + (code - first)];
      index += c; first += c; first <<= 1; code <<= 1;
    }
    throw broken();
  };
  const grow = (k: number) => {
    if (n + k <= out.length) return true;
    if (out.length >= cap) return false;
    const b = new Uint8Array(Math.min(cap, Math.max(out.length * 2, n + k)));
    b.set(out.subarray(0, n));
    out = b;
    return n + k <= out.length;
  };
  const window = deflate64 ? 65536 : 32768;
  const lenBase = LEN_BASE.slice(), lenExtra = LEN_EXTRA.slice();
  if (deflate64) { lenBase[28] = 3; lenExtra[28] = 16; }
  const nDist = deflate64 ? 32 : 30;
  // 固定の符号 (型 1)
  const fl = new Uint8Array(288);
  fl.fill(8, 0, 144); fl.fill(9, 144, 256); fl.fill(7, 256, 280); fl.fill(8, 280, 288);
  const fixedLit = huff(fl, 288), fixedDist = huff(new Uint8Array(32).fill(5), 32);
  let last = 0;
  outer: while (!last) {
    last = bits(1);
    const type = bits(2);
    if (type === 0) {
      bitBuf = 0; bitCnt = 0;   // 次のバイトの頭へ
      if (pos + 4 > src.length) throw broken();
      const len = src[pos] | (src[pos + 1] << 8), nlen = src[pos + 2] | (src[pos + 3] << 8);
      pos += 4;
      if (len !== (~nlen & 0xffff) || pos + len > src.length) throw broken();
      const k = grow(len) ? len : Math.max(0, out.length - n);
      out.set(src.subarray(pos, pos + k), n);
      n += k; pos += len;
      if (k < len) break;
      continue;
    }
    let lit: Huff, dist: Huff;
    if (type === 1) { lit = fixedLit; dist = fixedDist; }
    else if (type === 2) {
      const nlen = bits(5) + 257, ndist = bits(5) + 1, ncode = bits(4) + 4;
      if (nlen > 288 || ndist > 32) throw broken();
      const cl = new Uint8Array(19);
      for (let i = 0; i < ncode; i++) cl[CL_ORDER[i]] = bits(3);
      const clh = huff(cl, 19);
      const lens = new Uint8Array(nlen + ndist);
      for (let i = 0; i < nlen + ndist;) {
        const sym = decode(clh);
        if (sym < 16) { lens[i++] = sym; continue; }
        let rep = 0, val = 0;
        if (sym === 16) { if (!i) throw broken(); val = lens[i - 1]; rep = 3 + bits(2); }
        else if (sym === 17) rep = 3 + bits(3);
        else rep = 11 + bits(7);
        if (i + rep > nlen + ndist) throw broken();
        lens.fill(val, i, i + rep); i += rep;
      }
      if (!lens[256]) throw broken();
      lit = huff(lens.subarray(0, nlen), nlen);
      dist = huff(lens.subarray(nlen), ndist);
    } else throw broken();
    for (;;) {
      const sym = decode(lit);
      if (sym < 256) {
        if (!grow(1)) break outer;
        out[n++] = sym;
        continue;
      }
      if (sym === 256) break;
      const li = sym - 257;
      if (li >= 29) throw broken();
      const len = lenBase[li] + bitsWide(lenExtra[li]);
      const di = decode(dist);
      if (di >= nDist) throw broken();
      const d = DIST_BASE[di] + bitsWide(DIST_EXTRA[di]);
      if (d > n || d > window) throw broken();
      const k = grow(len) ? len : Math.max(0, out.length - n);
      // 重なる写し (距離が長さより短い) もあるので 1 バイトずつ
      for (let j = 0; j < k; j++, n++) out[n] = out[n - d];
      if (k < len) break outer;
    }
  }
  if (info) info.consumed = pos - (bitCnt >> 3);   // 読み込んだが使っていない丸ごとのバイトは返す
  return out.subarray(0, n);
}
