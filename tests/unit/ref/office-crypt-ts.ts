// =================================================================================================
// 【凍結 0.9821】0.9811 までの TypeScript のOffice の暗号 (src/office-core/xls-crypt.ts の全部と doc-crypt.ts の rc4Blocks)。tests/unit/wasm-kernels-9821.test.ts が rust/kernels/src/office_crypt.rs と比べる答え。
// =================================================================================================
// -------------------------------------------------------------------------------------------------
// 【追加 0.1081】Excel 97-2003 ブック (.xls) の暗号化を、既定のパスワードで解く
//
// Excel は、ブックの構成の保護などのとき、利用者がパスワードを決めていなくても、既定のパスワード
// "VelvetSweatshop" で Workbook の流れを暗号化して保存することがある。開く人はパスワードを聞かれない。
// 0.1080 まではこの形 (FILEPASS レコードがあるブック) をすべて「暗号化されているため表示できません」で断っていた。
//
// 仕様: [MS-XLS] 2.2.10 Encryption (Password to Open)・2.4.117 FilePass、
//       [MS-OFFCRYPTO] 2.3.6 Office Binary Document RC4 Encryption・2.3.5 RC4 CryptoAPI・2.3.7 XOR Obfuscation。
// 照合: msoffcrypto-tool (MIT) の試験ファイル (tests/unit/xls-crypt-1081.test.ts)。
//
// 流れの中で、レコードの頭 (種類・長さの 4 バイト) と、BOF・FILEPASS・USREXCL・FILELOCK・INTERFACEHDR・RRDINFO・RRDHEAD の
// 中身、BOUNDSHEET8 の先頭 4 バイト (lbPlyPos) は暗号化されていない。RC4 の鍵の流れは、流れの先頭からのバイトの位置で
// 進む (暗号化されていない所も鍵の流れを使ったものとして数える)。1,024 バイトごとに鍵を作り直す。
// -------------------------------------------------------------------------------------------------

/** 既定のパスワード ([MS-OFFCRYPTO] にある、Excel が書き込みの保護などで使う値) */
export const XLS_DEFAULT_PASSWORD = 'VelvetSweatshop';

// ---- MD5 (RFC 1321) ----
const MD5_S = [7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21];
const MD5_K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) >>> 0);

// MD5・SHA-1 のための詰め物 (0x80、0 の並び、末尾にビット数) をして 64 バイトの倍にする
function padBlocks(msg: Uint8Array, bigEndian: boolean): Uint8Array {
  const n = ((msg.length + 8) >> 6) + 1;
  const out = new Uint8Array(n * 64);
  out.set(msg);
  out[msg.length] = 0x80;
  const bits = msg.length * 8;
  const dv = new DataView(out.buffer);
  if (bigEndian) { dv.setUint32(out.length - 8, Math.floor(bits / 2 ** 32)); dv.setUint32(out.length - 4, bits >>> 0); }
  else { dv.setUint32(out.length - 8, bits >>> 0, true); dv.setUint32(out.length - 4, Math.floor(bits / 2 ** 32), true); }
  return out;
}

// MD5 (RC4 の暗号の鍵を作るのに使う)
export function md5Digest(msg: Uint8Array): Uint8Array {
  const m = padBlocks(msg, false);
  const dv = new DataView(m.buffer);
  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  const w = new Array<number>(16);
  for (let off = 0; off < m.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4, true);
    let a = a0, b = b0, c = c0, d = d0;
    for (let i = 0; i < 64; i++) {
      let f: number, g: number;
      if (i < 16) { f = (b & c) | (~b & d); g = i; }
      else if (i < 32) { f = (d & b) | (~d & c); g = (5 * i + 1) & 15; }
      else if (i < 48) { f = b ^ c ^ d; g = (3 * i + 5) & 15; }
      else { f = c ^ (b | ~d); g = (7 * i) & 15; }
      const t = d; d = c; c = b;
      const x = (a + f + MD5_K[i] + w[g]) | 0;
      b = (b + ((x << MD5_S[i]) | (x >>> (32 - MD5_S[i])))) | 0;
      a = t;
    }
    a0 = (a0 + a) | 0; b0 = (b0 + b) | 0; c0 = (c0 + c) | 0; d0 = (d0 + d) | 0;
  }
  const out = new Uint8Array(16);
  const ov = new DataView(out.buffer);
  [a0, b0, c0, d0].forEach((v, i) => ov.setUint32(i * 4, v >>> 0, true));
  return out;
}

// ---- SHA-1 (FIPS 180-4) ----
export function sha1Digest(msg: Uint8Array): Uint8Array {
  const m = padBlocks(msg, true);
  const dv = new DataView(m.buffer);
  let h0 = 0x67452301, h1 = 0xefcdab89, h2 = 0x98badcfe, h3 = 0x10325476, h4 = 0xc3d2e1f0;
  const w = new Array<number>(80);
  for (let off = 0; off < m.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4);
    for (let i = 16; i < 80; i++) { const x = w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]; w[i] = (x << 1) | (x >>> 31); }
    let a = h0, b = h1, c = h2, d = h3, e = h4;
    for (let i = 0; i < 80; i++) {
      let f: number, k: number;
      if (i < 20) { f = (b & c) | (~b & d); k = 0x5a827999; }
      else if (i < 40) { f = b ^ c ^ d; k = 0x6ed9eba1; }
      else if (i < 60) { f = (b & c) | (b & d) | (c & d); k = 0x8f1bbcdc; }
      else { f = b ^ c ^ d; k = 0xca62c1d6; }
      const t = (((a << 5) | (a >>> 27)) + f + e + k + w[i]) | 0;
      e = d; d = c; c = (b << 30) | (b >>> 2); b = a; a = t;
    }
    h0 = (h0 + a) | 0; h1 = (h1 + b) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0; h4 = (h4 + e) | 0;
  }
  const out = new Uint8Array(20);
  const ov = new DataView(out.buffer);
  [h0, h1, h2, h3, h4].forEach((v, i) => ov.setUint32(i * 4, v >>> 0));
  return out;
}

// ---- RC4 ----
export class Rc4Cipher {
  declare s: Uint8Array;
  declare i: number;
  declare j: number;
  constructor(key: Uint8Array) {
    const s = new Uint8Array(256);
    for (let i = 0; i < 256; i++) s[i] = i;
    for (let i = 0, j = 0; i < 256; i++) {
      j = (j + s[i] + key[i % key.length]) & 255;
      const t = s[i]; s[i] = s[j]; s[j] = t;
    }
    this.s = s; this.i = 0; this.j = 0;
  }
  /** 鍵の流れで data をその場で解く (または暗号化する) */
  apply(data: Uint8Array) {
    const s = this.s;
    let i = this.i, j = this.j;
    for (let k = 0; k < data.length; k++) {
      i = (i + 1) & 255; j = (j + s[i]) & 255;
      const t = s[i]; s[i] = s[j]; s[j] = t;
      data[k] ^= s[(s[i] + s[j]) & 255];
    }
    this.i = i; this.j = j;
    return data;
  }
}

export const catBytes = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};
const utf16 = (s: string) => { const u = new Uint8Array(s.length * 2); for (let i = 0; i < s.length; i++) { u[i * 2] = s.charCodeAt(i) & 255; u[i * 2 + 1] = s.charCodeAt(i) >> 8; } return u; };
const le32 = (n: number) => new Uint8Array([n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255]);
export const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);

/** 鍵を作る (block 番目の 1,024 バイト用) */
export type KeyFor = (block: number) => Uint8Array;

// [MS-OFFCRYPTO] 2.3.6.2 (RC4。Excel 97〜2000 の形)
export function rc4Key(password: string, salt: Uint8Array): KeyFor {
  const h0 = md5Digest(utf16(password)).subarray(0, 5);
  const buf = new Uint8Array(21 * 16);
  for (let i = 0; i < 16; i++) { buf.set(h0, i * 21); buf.set(salt, i * 21 + 5); }
  const trunc = md5Digest(buf).subarray(0, 5);
  return block => md5Digest(catBytes(trunc, le32(block)));
}

// [MS-OFFCRYPTO] 2.3.5.2 (RC4 CryptoAPI。Excel 2002 以降の形)。鍵の長さが 40 ビットなら 16 バイトまで 0 で埋める
export function cryptoApiKey(password: string, salt: Uint8Array, keyBits: number): KeyFor {
  const h0 = sha1Digest(catBytes(salt, utf16(password)));
  const bits = keyBits || 40;
  return block => {
    const h = sha1Digest(catBytes(h0, le32(block)));
    return bits === 40 ? catBytes(h.subarray(0, 5), new Uint8Array(11)) : h.slice(0, bits / 8);
  };
}

// ---- XOR (難読化。[MS-OFFCRYPTO] 2.3.7) ----
const XOR_PAD = [0xBB, 0xFF, 0xFF, 0xBA, 0xFF, 0xFF, 0xB9, 0x80, 0x00, 0xBE, 0x0F, 0x00, 0xBF, 0x0F, 0x00];
const XOR_INITIAL = [0xE1F0, 0x1D0F, 0xCC9C, 0x84C0, 0x110C, 0x0E10, 0xF1CE, 0x313E, 0x1872, 0xE139, 0xD40F, 0x84F9, 0x280C, 0xA96A, 0x4EC3];
const XOR_MATRIX = [
  0xAEFC, 0x4DD9, 0x9BB2, 0x2745, 0x4E8A, 0x9D14, 0x2A09, 0x7B61, 0xF6C2, 0xFDA5, 0xEB6B, 0xC6F7, 0x9DCF, 0x2BBF, 0x4563, 0x8AC6,
  0x05AD, 0x0B5A, 0x16B4, 0x2D68, 0x5AD0, 0x0375, 0x06EA, 0x0DD4, 0x1BA8, 0x3750, 0x6EA0, 0xDD40, 0xD849, 0xA0B3, 0x5147, 0xA28E,
  0x553D, 0xAA7A, 0x44D5, 0x6F45, 0xDE8A, 0xAD35, 0x4A4B, 0x9496, 0x390D, 0x721A, 0xEB23, 0xC667, 0x9CEF, 0x29FF, 0x53FE, 0xA7FC,
  0x5FD9, 0x47D3, 0x8FA6, 0x0F6D, 0x1EDA, 0x3DB4, 0x7B68, 0xF6D0, 0xB861, 0x60E3, 0xC1C6, 0x93AD, 0x377B, 0x6EF6, 0xDDEC, 0x45A0,
  0x8B40, 0x06A1, 0x0D42, 0x1A84, 0x3508, 0x6A10, 0xAA51, 0x4483, 0x8906, 0x022D, 0x045A, 0x08B4, 0x1168, 0x76B4, 0xED68, 0xCAF1,
  0x85C3, 0x1BA7, 0x374E, 0x6E9C, 0x3730, 0x6E60, 0xDCC0, 0xA9A1, 0x4363, 0x86C6, 0x1DAD, 0x3331, 0x6662, 0xCCC4, 0x89A9, 0x0373,
  0x06E6, 0x0DCC, 0x1021, 0x2042, 0x4084, 0x8108, 0x1231, 0x2462, 0x48C4];

/** パスワードの確かめの値 ([MS-OFFCRYPTO] 2.3.7.1) */
export function xorVerifier(password: string) {
  const bytes = [password.length, ...Array.from(password, c => c.charCodeAt(0) & 255)].reverse();
  let v = 0;
  for (const b of bytes) v = ((((v & 0x4000) ? 1 : 0) ^ ((v * 2) & 0x7FFF)) ^ b);
  return (v ^ 0xCE4B) & 0xFFFF;
}

// 8 ビットの値を右へ r ビット回す
const ror8 = (n: number, r: number) => ((n >>> r) | (n << (8 - r))) & 255;

/** 16 バイトの難読化の並び ([MS-OFFCRYPTO] 2.3.7.2・2.3.7.4 Method 1) */
function xorArray(password: string): number[] {
  const pw = Array.from(password, c => c.charCodeAt(0) & 255);
  let key = XOR_INITIAL[pw.length - 1];
  let el = 0x68;
  for (let k = pw.length - 1; k >= 0; k--) {
    let ch = pw[k];
    for (let i = 0; i < 7; i++) {
      if (ch & 0x40) key = (key ^ XOR_MATRIX[el]) & 0xFFFF;
      ch = (ch << 1) & 255;
      el--;
    }
  }
  const hi = key >> 8, lo = key & 255;
  const out = new Array<number>(16).fill(0);
  let idx = pw.length;
  if (idx % 2 === 1) {
    out[idx] = ror8(XOR_PAD[0] ^ hi, 1);
    idx--;
    out[idx] = ror8(pw[pw.length - 1] ^ lo, 1);
  }
  while (idx > 0) {
    idx--; out[idx] = ror8(pw[idx] ^ hi, 1);
    idx--; out[idx] = ror8(pw[idx] ^ lo, 1);
  }
  idx = 15;
  let pad = 15 - pw.length;
  while (pad > 0) {
    out[idx] = ror8(XOR_PAD[pad] ^ hi, 1); idx--; pad--;
    out[idx] = ror8(XOR_PAD[pad] ^ lo, 1); idx--; pad--;
  }
  return out;
}

// 暗号化されないレコード ([MS-XLS] 2.2.10): BOF・FILEPASS・USREXCL・FILELOCK・INTERFACEHDR・RRDINFO・RRDHEAD
const PLAIN_RECORDS = new Set([0x0809, 0x002F, 0x0194, 0x0195, 0x00E1, 0x0196, 0x0138]);
const BOUNDSHEET8 = 0x0085;

/** 流れのはじめ (BOF の次から) に FILEPASS があるか。あればその中身の位置 */
export function findFilePass(wb: Uint8Array): { off: number; len: number } | null {
  let p = 0;
  for (let n = 0; n < 64 && p + 4 <= wb.length; n++) {
    const type = wb[p] | (wb[p + 1] << 8), len = wb[p + 2] | (wb[p + 3] << 8);
    if (type === 0x002F) return { off: p + 4, len };
    if (n > 0 && (type === 0x0809 || type === 0x000A)) return null;   // 次の BOF・EOF までに無ければ暗号化されていない
    p += 4 + len;
  }
  return null;
}

/**
 * Workbook の流れを password で解いた写しを返す。暗号化されていなければ流れをそのまま、
 * パスワードが合わない・知らない方式なら null。FILEPASS は中身を 0 にした同じ長さのレコード (種類 0) に置き換える (msoffcrypto-tool と同じ)。
 */
export function decryptXlsWorkbook(wb: Uint8Array, password = XLS_DEFAULT_PASSWORD): Uint8Array | null {
  const fp = findFilePass(wb);
  if (!fp) return wb;
  const d = wb.subarray(fp.off, fp.off + fp.len);
  if (d.length < 2) return null;
  const dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const kind = dv.getUint16(0, true);
  let keyFor: KeyFor | null = null, xor: number[] | null = null;
  if (d.length === 4) {
    // 【追加 0.3521】Excel 5.0 / 95 (BIFF5) の FILEPASS は XOR 難読化だけで、方式の欄が無く鍵 (2)・確かめの値 (2) の 4 バイト
    // ([MS-XLS] 2.4.117 の注、LibreOffice の XclImpDecryptHelper::ReadXorObfuscation と同じ)。0.3520 までは BIFF5 の暗号化をすべて断っていた
    if (password.length < 1 || password.length > 15) return null;
    if (xorVerifier(password) !== dv.getUint16(2, true)) return null;
    xor = xorArray(password);
  } else if (kind === 0) {                              // XOR 難読化
    if (d.length < 6 || password.length < 1 || password.length > 15) return null;
    if (xorVerifier(password) !== dv.getUint16(4, true)) return null;
    xor = xorArray(password);
  } else if (kind === 1 && d.length >= 6) {
    const major = dv.getUint16(2, true), minor = dv.getUint16(4, true);
    if (major === 1 && minor === 1) {                   // RC4
      if (d.length < 6 + 48) return null;
      const salt = d.slice(6, 22), ev = d.slice(22, 38), evh = d.slice(38, 54);
      keyFor = rc4Key(password, salt);
      const r = new Rc4Cipher(keyFor(0));
      r.apply(ev); r.apply(evh);
      if (!same(md5Digest(ev), evh)) return null;
    } else if (major >= 2 && major <= 4 && minor === 2) {   // RC4 CryptoAPI
      if (d.length < 14) return null;
      const hsz = dv.getUint32(10, true);
      const h = 14;
      if (hsz < 32 || h + hsz + 4 > d.length) return null;
      const keyBits = dv.getUint32(h + 16, true);
      if (keyBits !== 0 && (keyBits < 40 || keyBits > 128 || keyBits % 8)) return null;
      let v = h + hsz;
      const saltSize = dv.getUint32(v, true); v += 4;
      if (saltSize !== 16 || v + 16 + 16 + 4 > d.length) return null;
      const salt = d.slice(v, v + 16); v += 16;
      const ev = d.slice(v, v + 16); v += 16;
      const hashSize = dv.getUint32(v, true); v += 4;
      if (hashSize !== 20 || v + 20 > d.length) return null;
      const evh = d.slice(v, v + 20);
      keyFor = cryptoApiKey(password, salt, keyBits);
      const r = new Rc4Cipher(keyFor(0));
      r.apply(ev); r.apply(evh);
      if (!same(sha1Digest(ev), evh)) return null;
    } else return null;
  } else return null;

  // どのバイトを解くか: 1 = 解く、2 = 解く (BOUNDSHEET8 の残り。XOR の並びの位置がずれる)、0 = そのまま
  const out = wb.slice();
  const mark = new Uint8Array(wb.length);
  let p = 0;
  while (p + 4 <= wb.length) {
    const type = wb[p] | (wb[p + 1] << 8), len = wb[p + 2] | (wb[p + 3] << 8);
    const s = p + 4, e = Math.min(wb.length, s + len);
    if (type === 0x002F) { out[p] = out[p + 1] = 0; out.fill(0, s, e); }   // FILEPASS は消す (種類 0・中身 0。長さは残す)
    else if (PLAIN_RECORDS.has(type)) { /* そのまま */ }
    else if (type === BOUNDSHEET8) mark.fill(2, Math.min(e, s + 4), e);
    else mark.fill(1, s, e);
    p = s + len;
  }
  if (keyFor) {
    // RC4: 位置 q のバイトは、q / 1024 番目の鍵の流れの q % 1024 番目で解く
    for (let blk = 0; blk * 1024 < wb.length; blk++) {
      const a = blk * 1024, b = Math.min(wb.length, a + 1024);
      let any = false;
      for (let q = a; q < b; q++) if (mark[q]) { any = true; break; }
      if (!any) continue;
      const ks = new Rc4Cipher(keyFor(blk)).apply(new Uint8Array(b - a));
      for (let q = a; q < b; q++) if (mark[q]) out[q] = wb[q] ^ ks[q - a];
    }
  } else if (xor) {
    // XOR: 解く所のひと続きごとに、並びの位置を (続きの終わりの位置) % 16 から始める (BOUNDSHEET8 の残りは + 4)
    let q = 0;
    while (q < wb.length) {
      if (!mark[q]) { q++; continue; }
      const m = mark[q];
      let end = q;
      while (end < wb.length && mark[end] === m) end++;
      let xi = (end + (m === 2 ? 4 : 0)) % 16;
      for (let k = q; k < end; k++) { out[k] = ror8(wb[k] ^ xor[xi], 5); xi = (xi + 1) % 16; }
      q = end;
    }
  }
  return out;
}

// ---- doc-crypt.ts から ----
/** 流れ data を 512 バイトごとの鍵の流れで解いた写しを返す。頭の skip バイトはそのまま */
export function rc4Blocks(data: Uint8Array, keyFor: KeyFor, skip: number): Uint8Array {
  const out = data.slice();
  for (let blk = 0, a = 0; a < out.length; blk++, a += 512) {
    const b = Math.min(out.length, a + 512);
    if (b <= skip) continue;
    const ks = new Rc4Cipher(keyFor(blk)).apply(new Uint8Array(b - a));
    for (let q = Math.max(a, skip); q < b; q++) out[q] ^= ks[q - a];
  }
  return out;
}

