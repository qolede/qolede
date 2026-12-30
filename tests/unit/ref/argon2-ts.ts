// =================================================================================================
// 【追加 0.7551】Argon2id (RFC 9106) の鍵の導出の TypeScript の版 (試験で rust/kernels の argon2id と突き合わせるための控え)。
// 本体は rust/kernels/src/codec/argon2.rs を使う (この版は 64 MB・3 回で約 7 秒かかった)。
// 以下は書いたときの説明:合言葉つきの OpenDocument (LibreOffice 24.2 からの「丸ごとの暗号化」と ODF 1.5 の案) が
// 鍵を作るのに使う (office-core/odf-crypt.ts)。WebCrypto に Argon2 は無いので、ここに書く。外の部品は使わない。
//   ・中の 64 ビットの計算は、上と下の 32 ビットの組 (Uint32Array の 2 つ) で行う (BigInt は遅いため)。
//   ・決まりは RFC 9106 の 3 章 (H0・H'・圧縮関数 G・索引の選び方)。版は 0x13 だけ。秘密の値 (K) と添え (X) は空。
//   ・試験 tests/unit/odf-crypt-7551.test.ts が RFC 9106 の 5.3 の試験値 (秘密と添えのあるもの) と、LibreOffice が書いた文書で確かめる。
// 参考: OpenDocument.core (MPL-2.0) の odf_crypto.cpp が LibreOffice の文書の Argon2id の使い方 (loext:argon2-* の 3 つの値) を示す。
// 計算そのものは RFC から書いた。
// =================================================================================================

// ---- BLAKE2b (RFC 7693)。64 ビットの語は [下, 上] の組で持つ ----
const IV32 = new Uint32Array([
  0xf3bcc908, 0x6a09e667, 0x84caa73b, 0xbb67ae85, 0xfe94f82b, 0x3c6ef372, 0x5f1d36f1, 0xa54ff53a,
  0xade682d1, 0x510e527f, 0x2b3e6c1f, 0x9b05688c, 0xfb41bd6b, 0x1f83d9ab, 0x137e2179, 0x5be0cd19,
]);
const SIGMA = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15], [14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3],
  [11, 8, 12, 0, 5, 2, 15, 13, 10, 14, 3, 6, 7, 1, 9, 4], [7, 9, 3, 1, 13, 12, 11, 14, 2, 6, 5, 10, 4, 0, 15, 8],
  [9, 0, 5, 7, 2, 4, 10, 15, 14, 1, 11, 12, 6, 8, 3, 13], [2, 12, 6, 10, 0, 11, 8, 3, 4, 13, 7, 5, 15, 14, 1, 9],
  [12, 5, 1, 15, 14, 13, 4, 10, 0, 7, 6, 3, 9, 2, 8, 11], [13, 11, 7, 14, 12, 1, 3, 9, 5, 0, 15, 4, 8, 6, 2, 10],
  [6, 15, 14, 9, 11, 3, 0, 8, 12, 2, 13, 7, 1, 4, 10, 5], [10, 2, 8, 4, 7, 6, 1, 5, 15, 11, 9, 14, 3, 12, 13, 0],
];

/** v[a] += v[b] + m (m は [ml, mh])。v は語の組の並び (語 i は v[2i]・v[2i+1]) */
function add64(v: Uint32Array, a: number, b: number, ml: number, mh: number) {
  const lo = v[2 * a] + v[2 * b] + ml;
  v[2 * a + 1] = v[2 * a + 1] + v[2 * b + 1] + mh + Math.floor(lo / 0x100000000);
  v[2 * a] = lo;
}
/** v[d] = (v[d] ^ v[a]) を右へ n ビット回す */
function xorRot(v: Uint32Array, d: number, a: number, n: number) {
  const xl = v[2 * d] ^ v[2 * a], xh = v[2 * d + 1] ^ v[2 * a + 1];
  if (n === 32) { v[2 * d] = xh; v[2 * d + 1] = xl; }
  else if (n < 32) { v[2 * d] = (xl >>> n) | (xh << (32 - n)); v[2 * d + 1] = (xh >>> n) | (xl << (32 - n)); }
  else { const k = n - 32; v[2 * d] = (xh >>> k) | (xl << (32 - k)); v[2 * d + 1] = (xl >>> k) | (xh << (32 - k)); }
}

class Blake2b {
  private h = new Uint32Array(16);
  private buf = new Uint8Array(128);
  private n = 0;          // buf に溜めたバイト数
  private t = 0;          // 処理したバイト数 (2^53 まで)
  private readonly v = new Uint32Array(32);
  private readonly m = new Uint32Array(32);
  constructor(readonly outLen: number) {
    this.h.set(IV32);
    this.h[0] ^= 0x01010000 ^ outLen;   // 鍵なし・扇の数 1・深さ 1
  }
  update(b: Uint8Array): this {
    for (let i = 0; i < b.length; i++) {
      if (this.n === 128) { this.t += 128; this.compress(false); this.n = 0; }
      this.buf[this.n++] = b[i];
    }
    return this;
  }
  digest(): Uint8Array {
    this.t += this.n;
    this.buf.fill(0, this.n);
    this.compress(true);
    const out = new Uint8Array(this.outLen);
    for (let i = 0; i < this.outLen; i++) out[i] = this.h[i >> 2] >>> (8 * (i & 3));
    return out;
  }
  private compress(last: boolean) {
    const v = this.v, m = this.m, h = this.h, b = this.buf;
    for (let i = 0; i < 32; i++) m[i] = b[4 * i] | (b[4 * i + 1] << 8) | (b[4 * i + 2] << 16) | (b[4 * i + 3] << 24);
    v.set(h); v.set(IV32, 16);
    v[24] ^= this.t >>> 0; v[25] ^= Math.floor(this.t / 0x100000000);
    if (last) { v[28] = ~v[28]; v[29] = ~v[29]; }
    const G = (a: number, bb: number, c: number, d: number, x: number, y: number) => {
      add64(v, a, bb, m[2 * x], m[2 * x + 1]); xorRot(v, d, a, 32);
      add64(v, c, d, 0, 0); xorRot(v, bb, c, 24);
      add64(v, a, bb, m[2 * y], m[2 * y + 1]); xorRot(v, d, a, 16);
      add64(v, c, d, 0, 0); xorRot(v, bb, c, 63);
    };
    for (let r = 0; r < 12; r++) {
      const s = SIGMA[r % 10];
      G(0, 4, 8, 12, s[0], s[1]); G(1, 5, 9, 13, s[2], s[3]); G(2, 6, 10, 14, s[4], s[5]); G(3, 7, 11, 15, s[6], s[7]);
      G(0, 5, 10, 15, s[8], s[9]); G(1, 6, 11, 12, s[10], s[11]); G(2, 7, 8, 13, s[12], s[13]); G(3, 4, 9, 14, s[14], s[15]);
    }
    for (let i = 0; i < 16; i++) h[i] ^= v[i] ^ v[i + 16];
  }
}

/** BLAKE2b (出力 outLen バイト、1〜64) */
export function blake2b(data: Uint8Array, outLen = 64): Uint8Array { return new Blake2b(outLen).update(data).digest(); }

const le32 = (n: number) => new Uint8Array([n, n >>> 8, n >>> 16, n >>> 24]);
/** 長さの決まった BLAKE2b (RFC 9106 の 3.3 の H') */
function hPrime(outLen: number, ...parts: Uint8Array[]): Uint8Array {
  const first = new Blake2b(Math.min(outLen, 64)).update(le32(outLen));
  for (const p of parts) first.update(p);
  if (outLen <= 64) return first.digest();
  const out = new Uint8Array(outLen);
  const r = Math.ceil(outLen / 32) - 2;
  let v = first.digest();
  out.set(v.subarray(0, 32), 0);
  for (let i = 1; i < r; i++) { v = blake2b(v, 64); out.set(v.subarray(0, 32), 32 * i); }
  out.set(blake2b(v, outLen - 32 * r), 32 * r);
  return out;
}

// ---- 圧縮関数 G (RFC 9106 の 3.5・3.6)。1 ブロックは 128 語 = Uint32Array の 256 ----
/** 掛け算つきの足し算 a + b + 2 * 下32(a) * 下32(b) (BlaMka) で v[a] を更新する */
function fBlaMka(v: Uint32Array, a: number, b: number) {
  const al = v[2 * a], bl = v[2 * b];
  // 下 32 ビットどうしの積 (64 ビット) を 16 ビットに分けて正確に出す
  const a0 = al & 0xffff, a1 = al >>> 16, b0 = bl & 0xffff, b1 = bl >>> 16;
  const p00 = a0 * b0, p01 = a0 * b1, p10 = a1 * b0, p11 = a1 * b1;
  const mid = p01 + p10;   // 33 ビットまで
  let lo = p00 + (mid % 0x10000) * 0x10000;
  let hi = p11 + Math.floor(mid / 0x10000) + Math.floor(lo / 0x100000000);
  lo %= 0x100000000;
  // 2 倍する
  hi = (hi * 2 + Math.floor(lo * 2 / 0x100000000)) >>> 0;
  lo = (lo * 2) % 0x100000000;
  const sl = al + bl + lo;
  v[2 * a + 1] = v[2 * a + 1] + v[2 * b + 1] + hi + Math.floor(sl / 0x100000000);
  v[2 * a] = sl;
}
function gb(v: Uint32Array, a: number, b: number, c: number, d: number) {
  fBlaMka(v, a, b); xorRot(v, d, a, 32);
  fBlaMka(v, c, d); xorRot(v, b, c, 24);
  fBlaMka(v, a, b); xorRot(v, d, a, 16);
  fBlaMka(v, c, d); xorRot(v, b, c, 63);
}
/** 16 語 (idx の位置) に P を当てる */
function permute(v: Uint32Array, w: Uint32Array, idx: number[]) {
  for (let i = 0; i < 16; i++) { w[2 * i] = v[2 * idx[i]]; w[2 * i + 1] = v[2 * idx[i] + 1]; }
  gb(w, 0, 4, 8, 12); gb(w, 1, 5, 9, 13); gb(w, 2, 6, 10, 14); gb(w, 3, 7, 11, 15);
  gb(w, 0, 5, 10, 15); gb(w, 1, 6, 11, 12); gb(w, 2, 7, 8, 13); gb(w, 3, 4, 9, 14);
  for (let i = 0; i < 16; i++) { v[2 * idx[i]] = w[2 * i]; v[2 * idx[i] + 1] = w[2 * i + 1]; }
}
const ROWS: number[][] = [], COLS: number[][] = [];
for (let i = 0; i < 8; i++) {
  ROWS.push(Array.from({ length: 16 }, (_, k) => 16 * i + k));
  COLS.push(Array.from({ length: 16 }, (_, k) => 2 * i + (k & 1) + 16 * (k >> 1)));
}
const R = new Uint32Array(256), Z = new Uint32Array(256), W16 = new Uint32Array(32);
/**
 * mem の out の位置のブロックに G(x, y) を書く (x・y・out は語の組の位置 = ブロックの番号 × 256)。
 * withXor なら前の値に重ねる (2 回目からの通り道、版 0x13)
 */
function fillBlock(src: Uint32Array, x: number, y: number, dst: Uint32Array, out: number, withXor: boolean) {
  for (let i = 0; i < 256; i++) R[i] = src[x + i] ^ src[y + i];
  Z.set(R);
  for (let i = 0; i < 8; i++) permute(Z, W16, ROWS[i]);
  for (let i = 0; i < 8; i++) permute(Z, W16, COLS[i]);
  if (withXor) for (let i = 0; i < 256; i++) dst[out + i] ^= Z[i] ^ R[i];
  else for (let i = 0; i < 256; i++) dst[out + i] = Z[i] ^ R[i];
}

export interface Argon2Params { iterations: number; memoryKiB: number; lanes: number; tagLength: number; }
/** 上限: 1 GB (LibreOffice の既定は 64 MB・4 筋・3 回) */
const MAX_MEMORY_KIB = 1024 * 1024;

/** Argon2id (版 0x13) の鍵。秘密の値と添えも渡せる (試験用) */
export function argon2id(password: Uint8Array, salt: Uint8Array, p: Argon2Params, secret = new Uint8Array(0), ad = new Uint8Array(0)): Uint8Array {
  const lanes = p.lanes | 0, t = p.iterations | 0;
  if (lanes < 1 || lanes > 0xffffff || t < 1 || p.tagLength < 4 || p.memoryKiB < 8 * lanes) throw new RangeError('Argon2 の値が範囲の外です');
  if (p.memoryKiB > MAX_MEMORY_KIB) throw new RangeError('Argon2 の使うメモリーが大きすぎます');
  const mBlocks = 4 * lanes * Math.floor(p.memoryKiB / (4 * lanes));
  const q = mBlocks / lanes, seg = q / 4;
  const h0 = new Blake2b(64)
    .update(le32(lanes)).update(le32(p.tagLength)).update(le32(p.memoryKiB)).update(le32(t)).update(le32(0x13)).update(le32(2))
    .update(le32(password.length)).update(password).update(le32(salt.length)).update(salt)
    .update(le32(secret.length)).update(secret).update(le32(ad.length)).update(ad).digest();
  const mem = new Uint32Array(mBlocks * 256);
  const putBlock = (blk: number, bytes: Uint8Array) => {
    for (let i = 0; i < 256; i++) mem[blk * 256 + i] = bytes[4 * i] | (bytes[4 * i + 1] << 8) | (bytes[4 * i + 2] << 16) | (bytes[4 * i + 3] << 24);
  };
  for (let l = 0; l < lanes; l++) {
    putBlock(l * q, hPrime(1024, h0, le32(0), le32(l)));
    putBlock(l * q + 1, hPrime(1024, h0, le32(1), le32(l)));
  }
  const input = new Uint32Array(256), addr = new Uint32Array(256), tmp = new Uint32Array(256);
  const both = new Uint32Array(512);          // [0..255] 0 のブロック、[256..511] input か G(0, input)
  const nextAddresses = () => {
    input[12] = (input[12] + 1) >>> 0;          // 語 6 (数え) の下 32 ビット
    both.fill(0, 0, 256); both.set(input, 256);
    fillBlock(both, 0, 256, tmp, 0, false);     // G(0, input)
    both.set(tmp, 256);
    fillBlock(both, 0, 256, addr, 0, false);    // G(0, G(0, input))
  };
  for (let pass = 0; pass < t; pass++) {
    for (let sl = 0; sl < 4; sl++) {
      for (let l = 0; l < lanes; l++) {
        const indep = pass === 0 && sl < 2;
        if (indep) {
          input.fill(0);
          input[0] = pass; input[2] = l; input[4] = sl; input[6] = mBlocks; input[8] = t; input[10] = 2;
        }
        let start = 0;
        if (pass === 0 && sl === 0) { start = 2; if (indep) nextAddresses(); }
        for (let i = start; i < seg; i++) {
          const col = sl * seg + i;                 // 筋の中の位置
          const cur = l * q + col;
          const prev = col === 0 ? l * q + q - 1 : cur - 1;
          let j1: number, j2: number;
          if (indep) {
            if (i % 128 === 0) nextAddresses();
            j1 = addr[2 * (i % 128)]; j2 = addr[2 * (i % 128) + 1];
          } else { j1 = mem[prev * 256]; j2 = mem[prev * 256 + 1]; }
          const refLane = pass === 0 && sl === 0 ? l : j2 % lanes;
          const same = refLane === l;
          let area: number;
          if (pass === 0) area = same ? sl * seg + i - 1 : sl * seg + (i === 0 ? -1 : 0);
          else area = same ? q - seg + i - 1 : q - seg + (i === 0 ? -1 : 0);
          // x = j1^2 / 2^32、y = area * x / 2^32 (64 ビットの掛け算の上の 32 ビット)
          const x = mulHi32(j1, j1);
          const y = mulHi32(area, x);
          const rel = area - 1 - y;
          const startPos = pass === 0 ? 0 : (sl === 3 ? 0 : (sl + 1) * seg);
          const refCol = (startPos + rel) % q;
          fillBlock(mem, prev * 256, (refLane * q + refCol) * 256, mem, cur * 256, pass > 0);
        }
      }
    }
  }
  const c = new Uint32Array(256);
  for (let l = 0; l < lanes; l++) for (let i = 0; i < 256; i++) c[i] ^= mem[(l * q + q - 1) * 256 + i];
  const cb = new Uint8Array(1024);
  for (let i = 0; i < 256; i++) { cb[4 * i] = c[i]; cb[4 * i + 1] = c[i] >>> 8; cb[4 * i + 2] = c[i] >>> 16; cb[4 * i + 3] = c[i] >>> 24; }
  return hPrime(p.tagLength, cb);
}

/** 32 ビットどうしの積 (64 ビット) の上の 32 ビット */
function mulHi32(a: number, b: number): number {
  const a0 = a & 0xffff, a1 = a >>> 16, b0 = b & 0xffff, b1 = b >>> 16;
  const lo = a0 * b0, mid1 = a0 * b1, mid2 = a1 * b0;
  const carry = Math.floor(((lo >>> 16) + (mid1 & 0xffff) + (mid2 & 0xffff)) / 0x10000);
  return (a1 * b1 + Math.floor(mid1 / 0x10000) + Math.floor(mid2 / 0x10000) + carry) >>> 0;
}
