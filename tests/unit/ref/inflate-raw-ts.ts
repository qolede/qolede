// =================================================================================================
// 【追加 0.1491】DWF の W2D と DGN V8 の展開 (inflate) を TypeScript で行う。0.594〜0.1490 は rust/inflate を WebAssembly にしたもの。
// 辞書 (距離の参照先) を渡せるのが要点で、ブラウザーの DecompressionStream では代わりにならない。
// 動きは rust/inflate (0.1490 まで) と同じにした。壊れた入力で例外になる所・展開後の上限の数え方 (辞書を含む)・
// 使った入力のバイト数 (consumed) も同じ。試験 tests/unit/inflate-raw.test.ts は、0.1490 の WASM の出力を記録した台帳と比べる。
//   ・符号の表は、長さの組が溢れていない (oversubscribed でない) ときだけ 10 ビットの早引きの表を作る。溢れているときと
//     10 ビットより長い符号は、1 ビットずつたどる (RFC 1951 の正規の符号の引き方。Rust の版と同じ)。
//   ・先読みしたバイトは、終わりに返す (consumed は、実際に使ったビットを含むバイトまで)。
// 【変更 0.1541】壊れの見分けを zlib (inflate_table・inflate.c) と同じにした (23 回目のレビュー R1。13 回目の 1152 X1 の見直し):
//   ・無圧縮の塊の長さの補数 (NLEN) が LEN と合わなければ壊れている。文字・長さの記号が 286 個・距離の記号が 30 個を超える組、
//     塊の終わり (256) の符号が無い組も壊れている。
//   ・符号の長さの組が溢れている (oversubscribed) なら壊れている。足りない (incomplete) 組は、符号の長さの符号では壊れている。
//     文字・長さと距離の符号では、いちばん長い符号が 1 ビット (符号が 1 つだけ) のときだけ受け取る。
//   0.1540 までは Rust の版と同じく受け取って展開を続け、zlib が「壊れている」とするものの一部 (でたらめな入力の 3 万回に 18 回) で、
//   中身のちがう結果を返していた。正しい流れの結果は変わらない (固定の符号の表は、この確かめをしない)。
// =================================================================================================
import { FormatError, UserError } from '../../../src/common/errors';
import { W2D_EXPANDED_BYTES } from '../../../src/common/limits';

export interface Expanded { bytes: Uint8Array; consumed: number; }

const LEN_BASE = Uint16Array.of(3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258);
const LEN_EXTRA = Uint8Array.of(0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0);
const DIST_BASE = Uint16Array.of(1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577);
const DIST_EXTRA = Uint8Array.of(0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13);
const ORDER = Uint8Array.of(16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15);

const FAST = 10;            // 早引きの表のビット数
const FAST_SIZE = 1 << FAST;

const broken = () => new FormatError('W2D の圧縮データが壊れています。');
const tooBig = () => new UserError('W2D の展開後の大きさが上限を超えました。');

/**
 * 正規の符号の表。count: 長さごとの数、symbol: 長さ順の記号 (Rust の版と同じく 288 個の枠。枠の外を引いたら壊れている)。
 * fast: 先頭 FAST ビット (逆順) → (記号 << 4) | 長さ。0 は早引きできない (1 ビットずつたどる)
 */
interface Huff { count: Int32Array; symbol: Uint16Array; fast: Uint16Array | null }

/**
 * 【追加 0.1541】符号の長さの組が zlib で受け取られるか。kind: 'code' = 符号の長さの符号 (足りない組も壊れている)、
 * 'lit' = 文字・長さと距離の符号 (足りない組は、いちばん長い符号が 1 ビットのときだけ受け取る。zlib の inflate_table と同じ)
 */
function complete(h: Huff, kind: 'code' | 'lit') {
  let left = 1, max = 0;
  for (let len = 1; len < 16; len++) {
    left = (left << 1) - h.count[len];
    if (left < 0) return false;   // 溢れている
    if (h.count[len]) max = len;
  }
  // 符号が 1 つも無い組は受け取る (使えば壊れている。zlib も同じ)
  return left === 0 || max === 0 || (kind === 'lit' && max === 1);
}

function huff(lengths: Uint8Array, n: number): Huff {
  const count = new Int32Array(16), offs = new Int32Array(16), symbol = new Uint16Array(288);
  for (let i = 0; i < n; i++) count[lengths[i] & 15]++;
  count[0] = 0;
  for (let i = 1; i < 15; i++) offs[i + 1] = offs[i] + count[i];
  for (let i = 0; i < n; i++) { const l = lengths[i] & 15; if (l) symbol[offs[l]++] = i; }
  // 溢れていなければ早引きの表を作る (足りない組 = incomplete はかまわない。引けない所は 0 のまま)
  let left = 1;
  for (let len = 1; len < 16; len++) { left = (left << 1) - count[len]; if (left < 0) return { count, symbol, fast: null }; }
  const fast = new Uint16Array(FAST_SIZE);
  let code = 0, idx = 0;
  for (let len = 1; len <= FAST; len++) {
    for (let k = 0; k < count[len]; k++, code++, idx++) {
      // code (len ビット、上位から) を逆順にした値が、ビットの流れから読んだ値
      let r = 0;
      for (let b = 0; b < len; b++) r |= ((code >> b) & 1) << (len - 1 - b);
      const v = (symbol[idx] << 4) | len;
      for (let j = r; j < FAST_SIZE; j += 1 << len) fast[j] = v;
    }
    code <<= 1;
  }
  return { count, symbol, fast };
}

let fixedLit: Huff | null = null, fixedDist: Huff | null = null;
function fixedTables() {
  if (!fixedLit) {
    const l = new Uint8Array(288).fill(8);
    l.fill(9, 144, 256); l.fill(7, 256, 280);
    fixedLit = huff(l, 288);
    fixedDist = huff(new Uint8Array(30).fill(5), 30);
  }
  return [fixedLit, fixedDist!] as const;
}

/** DEFLATE を展開する。prefix は辞書 (距離の参照先)。返すのは prefix を除いた分。limit は辞書を含めた出力の上限 */
export function inflateRaw(input: Uint8Array, start: number, prefix: Uint8Array, limit = W2D_EXPANDED_BYTES): Expanded {
  const end = input.length;
  let p = Math.min(start, end);   // 次に読むバイト
  let bits = 0, nb = 0;           // 読んだがまだ使っていないビット (nb は 0〜32)
  let past = 0;                   // 入力の終わりを越えて 0 を足したビットの数

  let cap = Math.min(Math.max(65536, prefix.length * 2), Math.max(limit, prefix.length));
  let buf = new Uint8Array(cap);
  buf.set(prefix);
  let n = prefix.length;
  const grow = (k: number) => {
    if (n + k > limit) throw tooBig();
    const want = Math.min(Math.max(cap * 2, n + k), limit);
    const b = new Uint8Array(want); b.set(buf.subarray(0, n)); buf = b; cap = want;
  };

  /** k ビット (0〜16) を使う。入力が足りなければ壊れている */
  const need = (k: number) => {
    while (nb < k) {
      if (p >= end) throw broken();
      bits |= input[p++] << nb; nb += 8;
    }
    const v = bits & ((1 << k) - 1);
    bits >>>= k; nb -= k;
    return v;
  };
  /** 符号を 1 つ引く */
  const decode = (h: Huff) => {
    if (h.fast) {
      // 先読み: 足りないバイトは 0 とみなす (使ったら壊れている)
      while (nb < FAST) {
        if (p < end) bits |= input[p++] << nb; else past += 8;
        nb += 8;
      }
      const v = h.fast[bits & (FAST_SIZE - 1)];
      if (v) {
        const len = v & 15;
        if (nb - past < len) throw broken();
        bits >>>= len; nb -= len;
        if (past > nb) past = nb;
        return v >> 4;
      }
      // 早引きできない: 足した 0 を取り除いてから 1 ビットずつ
      if (past) { nb -= past; bits &= nb ? (nb >= 32 ? -1 : (1 << nb) - 1) : 0; past = 0; }
    }
    let code = 0, first = 0, index = 0;
    const count = h.count;
    for (let len = 1; len <= 15; len++) {
      code |= need(1);
      const c = count[len];
      if (code - c < first) {
        const at = index + (code - first);
        if (at < 0 || at >= 288) throw broken();
        return h.symbol[at];
      }
      index += c; first += c; first <<= 1; code <<= 1;
    }
    throw broken();
  };
  /** 先読みで足した 0 を取り除く (need の前に呼ぶ) */
  const settle = () => {
    if (past) { nb -= past; bits &= nb ? (1 << nb) - 1 : 0; past = 0; }
  };

  for (;;) {
    settle();
    const last = need(1);
    const kind = need(2);
    if (kind === 0) {
      // 残りのビットを捨てて、バイトの境目から (先読みした丸ごとのバイトは戻す)
      p -= nb >> 3; bits = 0; nb = 0;
      if (p + 4 > end) throw broken();
      const len = input[p] | (input[p + 1] << 8);
      if ((len ^ (input[p + 2] | (input[p + 3] << 8))) !== 0xFFFF) throw broken();   // 【追加 0.1541】NLEN (LEN の補数)
      p += 4;
      if (p + len > end) throw broken();
      if (n + len > cap) grow(len);
      buf.set(input.subarray(p, p + len), n);
      n += len; p += len;
    } else if (kind === 3) {
      throw broken();
    } else {
      let lit: Huff, dist: Huff;
      if (kind === 1) {
        [lit, dist] = fixedTables();
      } else {
        const nlen = need(5) + 257, ndist = need(5) + 1, ncode = need(4) + 4;
        if (nlen > 286 || ndist > 30) throw broken();   // 【追加 0.1541】使えない記号まで数えた組 (zlib と同じ)
        const cl = new Uint8Array(19);
        for (let i = 0; i < ncode; i++) cl[ORDER[i]] = need(3);
        const ch = huff(cl, 19);
        if (!complete(ch, 'code')) throw broken();   // 【追加 0.1541】
        const ls = new Uint8Array(320), total = nlen + ndist;
        let i = 0;
        while (i < total) {
          const sym = decode(ch);
          settle();
          if (sym < 16) { ls[i++] = sym; continue; }
          if (sym === 16 && i === 0) throw broken();
          const prev = sym === 16 ? ls[i - 1] : 0;
          const rep = sym === 16 ? 3 + need(2) : sym === 17 ? 3 + need(3) : 11 + need(7);
          if (i + rep > total) throw broken();
          ls.fill(prev, i, i + rep);
          i += rep;
        }
        if (!ls[256]) throw broken();   // 【追加 0.1541】塊の終わり (256) の符号が無い (zlib と同じ)
        lit = huff(ls.subarray(0, nlen), nlen);
        dist = huff(ls.subarray(nlen, total), ndist);
        if (!complete(lit, 'lit') || !complete(dist, 'lit')) throw broken();   // 【追加 0.1541】
      }
      for (;;) {
        const sym = decode(lit);
        if (sym < 256) {
          if (n + 1 > cap) grow(1);
          buf[n++] = sym;
          continue;
        }
        if (sym === 256) break;
        if (sym > 285) throw broken();
        settle();
        const len = LEN_BASE[sym - 257] + need(LEN_EXTRA[sym - 257]);
        const ds = decode(dist);
        if (ds > 29) throw broken();
        settle();
        const d = DIST_BASE[ds] + need(DIST_EXTRA[ds]);
        if (d > n) throw broken();
        if (n + len > cap) grow(len);
        // 重なることがあるので、離れているときだけまとめて写す
        if (d >= len) buf.copyWithin(n, n - d, n - d + len);
        else for (let k = 0, f = n - d; k < len; k++) buf[n + k] = buf[f + k];
        n += len;
      }
    }
    if (last) break;
  }
  settle();
  // 使ったビットを含むバイトまでが consumed (先読みして使っていない丸ごとのバイトは戻す)
  p -= nb >> 3;
  return { bytes: buf.slice(prefix.length, n), consumed: p - Math.min(start, end) };
}
