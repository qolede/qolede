// =================================================================================================
// 【追加 0.1118】暗号化した ZIP の中身を、利用者が入れた合言葉 (パスワード) で解く。
//   ・ZipCrypto (従来の PKWARE の暗号。APPNOTE 6.3.10 の 6.1): Windows のエクスプローラー・Info-ZIP・多くの圧縮ソフトの既定。
//     中身の頭の 12 バイトの最後の 1 バイトで合言葉を確かめる (256 分の 1 は違っていても通るので、展開後の CRC-32 でも確かめる)。
//   ・WinZip の AES (圧縮方式 99 と拡張フィールド 0x9901。AE-1・AE-2、鍵 128・192・256 ビット): 7-Zip・WinZip・Lhaplus など。
//     鍵は PBKDF2-HMAC-SHA1 (1,000 回) で作り、2 バイトの確かめの値で合言葉を確かめ、HMAC-SHA1 (前の 10 バイト) で中身の改変を確かめる。
//     AES の CTR は WinZip の決まり (16 バイトの数を 1 から、下の桁が先の並びで 1 ずつ足す) で、WebCrypto の AES-CTR (上の桁が先) と
//     合わないので、AES の 1 ブロックの暗号化をここに書く (FIPS-197)。PBKDF2・HMAC は WebCrypto を使う。
// 合言葉はどこにも保存しない (開いている間だけ持つ)。外の部品は使わない。
// =================================================================================================
import { FormatError, UserError } from './errors';

// ---- CRC-32 (ZipCrypto の鍵の更新に使う) ----
const CRC_T = (() => { const t = new Uint32Array(256); for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[i] = c >>> 0; } return t; })();
const crcByte = (c: number, b: number) => (CRC_T[(c ^ b) & 0xff] ^ (c >>> 8)) >>> 0;

/** 合言葉の文字をバイトにする (UTF-8。7-Zip・WinZip の AES と、今の Info-ZIP はこの形。英数字だけならどの書き手でも同じ) */
export const passwordBytes = (pw: string) => new TextEncoder().encode(pw);

// ---- ZipCrypto ----
function zcKeys(pw: Uint8Array) {
  const k = new Uint32Array([0x12345678, 0x23456789, 0x34567890]);
  for (const b of pw) zcUpdate(k, b);
  return k;
}
function zcUpdate(k: Uint32Array, b: number) {
  k[0] = crcByte(k[0], b);
  k[1] = (Math.imul((k[1] + (k[0] & 0xff)) >>> 0, 134775813) + 1) >>> 0;
  k[2] = crcByte(k[2], k[1] >>> 24);
}
const zcStream = (k: Uint32Array) => { const t = (k[2] | 2) & 0xffff; return (Math.imul(t, t ^ 1) >>> 8) & 0xff; };
/** ZipCrypto で解く。check は頭の 12 バイトの最後の値 (CRC の上の 1 バイトか、データ記述子のある書庫では更新時刻の上の 1 バイト) */
export function zipCryptoDecrypt(data: Uint8Array, pw: Uint8Array, check: number[]): Uint8Array | null {
  if (data.length < 12) throw new FormatError('暗号化された ZIP の中身が短すぎます。');
  const k = zcKeys(pw);
  const out = new Uint8Array(data.length - 12);
  let last = 0;
  for (let i = 0; i < data.length; i++) {
    const c = data[i] ^ zcStream(k);
    zcUpdate(k, c);
    if (i < 12) last = c; else out[i - 12] = c;
    if (i === 11 && !check.includes(last)) return null;
  }
  return out;
}
/** 合言葉が合うか (頭の 12 バイトだけで見る) */
export function zipCryptoCheck(head: Uint8Array, pw: Uint8Array, check: number[]) {
  if (head.length < 12) return false;
  const k = zcKeys(pw);
  let c = 0;
  for (let i = 0; i < 12; i++) { c = head[i] ^ zcStream(k); zcUpdate(k, c); }
  return check.includes(c);
}

// ---- AES (暗号化の向きだけ。CTR の鍵の流れを作るのに使う) ----
const SBOX = new Uint8Array(256), T0 = new Uint32Array(256), T1 = new Uint32Array(256), T2 = new Uint32Array(256), T3 = new Uint32Array(256);
(() => {
  // 有限体 GF(2^8) の逆元とアフィン変換から S 箱を作る
  const pow = new Uint8Array(256), log = new Uint8Array(256);
  for (let i = 0, x = 1; i < 255; i++) { pow[i] = x; log[x] = i; x ^= (x << 1) ^ (x & 0x80 ? 0x11b : 0); x &= 0xff; }
  for (let i = 0; i < 256; i++) {
    let s = i ? pow[(255 - log[i]) % 255] : 0;   // 1 の逆元は pow[0]
    s = s ^ ((s << 1) | (s >> 7)) ^ ((s << 2) | (s >> 6)) ^ ((s << 3) | (s >> 5)) ^ ((s << 4) | (s >> 4)) ^ 0x63;
    SBOX[i] = s & 0xff;
  }
  const x2 = (v: number) => ((v << 1) ^ (v & 0x80 ? 0x11b : 0)) & 0xff;
  for (let i = 0; i < 256; i++) {
    const s = SBOX[i], s2 = x2(s), s3 = s2 ^ s;
    const t = ((s2 << 24) | (s << 16) | (s << 8) | s3) >>> 0;
    T0[i] = t; T1[i] = ((t >>> 8) | (t << 24)) >>> 0; T2[i] = ((t >>> 16) | (t << 16)) >>> 0; T3[i] = ((t >>> 24) | (t << 8)) >>> 0;
  }
})();
/** 鍵を広げる (16・24・32 バイト) */
export function aesExpandKey(key: Uint8Array): Uint32Array {
  const nk = key.length / 4, nr = nk + 6, w = new Uint32Array(4 * (nr + 1));
  for (let i = 0; i < nk; i++) w[i] = ((key[4 * i] << 24) | (key[4 * i + 1] << 16) | (key[4 * i + 2] << 8) | key[4 * i + 3]) >>> 0;
  let rcon = 1;
  for (let i = nk; i < w.length; i++) {
    let t = w[i - 1];
    if (i % nk === 0) {
      t = ((SBOX[(t >>> 16) & 0xff] << 24) | (SBOX[(t >>> 8) & 0xff] << 16) | (SBOX[t & 0xff] << 8) | SBOX[t >>> 24]) ^ (rcon << 24);
      rcon = ((rcon << 1) ^ (rcon & 0x80 ? 0x11b : 0)) & 0xff;
    } else if (nk > 6 && i % nk === 4) {
      t = (SBOX[t >>> 24] << 24) | (SBOX[(t >>> 16) & 0xff] << 16) | (SBOX[(t >>> 8) & 0xff] << 8) | SBOX[t & 0xff];
    }
    w[i] = (w[i - nk] ^ t) >>> 0;
  }
  return w;
}
/** 1 ブロック (16 バイト) を暗号化する。inp と out は同じでもよい */
export function aesEncryptBlock(w: Uint32Array, inp: Uint8Array, out: Uint8Array) {
  const nr = w.length / 4 - 1;
  let s0 = (((inp[0] << 24) | (inp[1] << 16) | (inp[2] << 8) | inp[3]) ^ w[0]) >>> 0;
  let s1 = (((inp[4] << 24) | (inp[5] << 16) | (inp[6] << 8) | inp[7]) ^ w[1]) >>> 0;
  let s2 = (((inp[8] << 24) | (inp[9] << 16) | (inp[10] << 8) | inp[11]) ^ w[2]) >>> 0;
  let s3 = (((inp[12] << 24) | (inp[13] << 16) | (inp[14] << 8) | inp[15]) ^ w[3]) >>> 0;
  let k = 4;
  for (let r = 1; r < nr; r++, k += 4) {
    const t0 = T0[s0 >>> 24] ^ T1[(s1 >>> 16) & 0xff] ^ T2[(s2 >>> 8) & 0xff] ^ T3[s3 & 0xff] ^ w[k];
    const t1 = T0[s1 >>> 24] ^ T1[(s2 >>> 16) & 0xff] ^ T2[(s3 >>> 8) & 0xff] ^ T3[s0 & 0xff] ^ w[k + 1];
    const t2 = T0[s2 >>> 24] ^ T1[(s3 >>> 16) & 0xff] ^ T2[(s0 >>> 8) & 0xff] ^ T3[s1 & 0xff] ^ w[k + 2];
    const t3 = T0[s3 >>> 24] ^ T1[(s0 >>> 16) & 0xff] ^ T2[(s1 >>> 8) & 0xff] ^ T3[s2 & 0xff] ^ w[k + 3];
    s0 = t0 >>> 0; s1 = t1 >>> 0; s2 = t2 >>> 0; s3 = t3 >>> 0;
  }
  const last = (a: number, b: number, c: number, d: number, kk: number) =>
    (((SBOX[a >>> 24] << 24) | (SBOX[(b >>> 16) & 0xff] << 16) | (SBOX[(c >>> 8) & 0xff] << 8) | SBOX[d & 0xff]) ^ kk) >>> 0;
  const o = [last(s0, s1, s2, s3, w[k]), last(s1, s2, s3, s0, w[k + 1]), last(s2, s3, s0, s1, w[k + 2]), last(s3, s0, s1, s2, w[k + 3])];
  for (let i = 0; i < 4; i++) { out[4 * i] = o[i] >>> 24; out[4 * i + 1] = (o[i] >>> 16) & 0xff; out[4 * i + 2] = (o[i] >>> 8) & 0xff; out[4 * i + 3] = o[i] & 0xff; }
}
/** WinZip の AES-CTR (数は 1 から、下の桁が先)。data を書き換えずに解いたものを返す */
export function winzipCtr(w: Uint32Array, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(data.length), ctr = new Uint8Array(16), ks = new Uint8Array(16);
  for (let off = 0; off < data.length; off += 16) {
    for (let i = 0; i < 16; i++) { if (++ctr[i] !== 0) break; }   // 下の桁から 1 足す (0 から始めて最初のブロックが 1)
    aesEncryptBlock(w, ctr, ks);
    const n = Math.min(16, data.length - off);
    for (let i = 0; i < n; i++) out[off + i] = data[off + i] ^ ks[i];
  }
  return out;
}

// ---- WinZip AES の鍵と確かめ ----
/** 拡張フィールド 0x9901 の中身。strength 1・2・3 = 鍵 128・192・256 ビット。method は元の圧縮方式 */
export interface AesInfo { version: number; strength: number; method: number }
export function aesInfoOf(extra: Uint8Array): AesInfo | null {
  for (let p = 0; p + 4 <= extra.length;) {
    const id = extra[p] | (extra[p + 1] << 8), len = extra[p + 2] | (extra[p + 3] << 8);
    if (id === 0x9901 && len >= 7 && p + 4 + 7 <= extra.length) {
      const q = p + 4;
      if (extra[q + 2] !== 0x41 || extra[q + 3] !== 0x45) return null;   // 'AE'
      return { version: extra[q] | (extra[q + 1] << 8), strength: extra[q + 4], method: extra[q + 5] | (extra[q + 6] << 8) };
    }
    p += 4 + len;
  }
  return null;
}
const SALT = [0, 8, 12, 16], KEY = [0, 16, 24, 32];
async function aesKeys(pw: Uint8Array, salt: Uint8Array, keyLen: number) {
  const subtle = globalThis.crypto && globalThis.crypto.subtle;
  if (!subtle) throw new UserError('この環境では AES で暗号化された ZIP を解けません (WebCrypto が使えません)。');
  const base = await subtle.importKey('raw', pw as BufferSource, 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await subtle.deriveBits({ name: 'PBKDF2', salt: salt as BufferSource, iterations: 1000, hash: 'SHA-1' }, base, (2 * keyLen + 2) * 8));
  return { enc: bits.subarray(0, keyLen), mac: bits.subarray(keyLen, 2 * keyLen), verify: bits.subarray(2 * keyLen) };
}
/** AES の中身 (塩・確かめの値・暗号・認証の値) から、合言葉が合うかだけを見る */
export async function aesCheck(data: Uint8Array, info: AesInfo, pw: Uint8Array) {
  const sl = SALT[info.strength], kl = KEY[info.strength];
  if (!sl || data.length < sl + 2 + 10) return false;
  const k = await aesKeys(pw, data.subarray(0, sl), kl);
  return k.verify[0] === data[sl] && k.verify[1] === data[sl + 1];
}
/** AES の中身を解く。合言葉が違えば null。中身が改変されていれば (HMAC が合わない) 例外 */
export async function aesDecrypt(data: Uint8Array, info: AesInfo, pw: Uint8Array): Promise<Uint8Array | null> {
  const sl = SALT[info.strength], kl = KEY[info.strength];
  if (!sl) throw new FormatError('対応していない AES の鍵の長さです (' + info.strength + ')。');
  if (data.length < sl + 2 + 10) throw new FormatError('暗号化された ZIP の中身が短すぎます。');
  const k = await aesKeys(pw, data.subarray(0, sl), kl);
  if (k.verify[0] !== data[sl] || k.verify[1] !== data[sl + 1]) return null;
  const body = data.subarray(sl + 2, data.length - 10), auth = data.subarray(data.length - 10);
  const mk = await crypto.subtle.importKey('raw', k.mac as BufferSource, { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', mk, body as BufferSource));
  for (let i = 0; i < 10; i++) if (mac[i] !== auth[i]) throw new FormatError('暗号化された ZIP の中身が壊れているか、書き換えられています (認証の値が合いません)。');
  return winzipCtr(aesExpandKey(k.enc), body);
}
