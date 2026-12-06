// 【追加 0.1118】暗号化した ZIP (ZipCrypto・WinZip の AES) と Deflate64 の ZIP を、試験の場で作る (Node の crypto だけを使う)。
//   zipWith(entries)            : { name, data (中身), method (0・8・9・99), store (書き込む圧縮データ), crc, flags, extra } から ZIP を組む
//   zipCryptoEncrypt(data, pw, check)  : ZipCrypto で暗号化 (頭の 12 バイトを付ける)
//   aesEncrypt(data, pw, strength, salt) : WinZip の AES (塩・確かめの値・暗号・HMAC の 10 バイト)
//   deflate64Fixed(data, ops)   : 固定の符号の 1 ブロックで Deflate64 を書く。ops は [{ lit: n } | { len, dist }] (64 KB の窓・長さの符号 285 の 16 ビット)
// node tests/fixtures/zip-crypt-make.mjs <出力フォルダ> で、見て確かめる用の zipcrypto.zip・aes256.zip・deflate64.zip を書き出す (合言葉は qolede)。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const CRC = (() => { const t = new Uint32Array(256); for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[i] = c >>> 0; } return t; })();
export function crc32(b) { let c = 0xFFFFFFFF; for (const x of b) c = CRC[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
const crcByte = (c, b) => (CRC[(c ^ b) & 0xff] ^ (c >>> 8)) >>> 0;

export function zipCryptoEncrypt(data, pw, check) {
  const k = new Uint32Array([0x12345678, 0x23456789, 0x34567890]);
  const upd = b => { k[0] = crcByte(k[0], b); k[1] = (Math.imul((k[1] + (k[0] & 0xff)) >>> 0, 134775813) + 1) >>> 0; k[2] = crcByte(k[2], k[1] >>> 24); };
  const ks = () => { const t = (k[2] | 2) & 0xffff; return (Math.imul(t, t ^ 1) >>> 8) & 0xff; };
  for (const b of Buffer.from(pw, 'utf8')) upd(b);
  const head = crypto.randomBytes(12); head[11] = check;
  const plain = Buffer.concat([head, Buffer.from(data)]);
  const out = Buffer.alloc(plain.length);
  for (let i = 0; i < plain.length; i++) { out[i] = plain[i] ^ ks(); upd(plain[i]); }
  return out;
}

export function aesEncrypt(data, pw, strength = 3, salt = null) {
  const kl = [0, 16, 24, 32][strength], sl = [0, 8, 12, 16][strength];
  salt = salt || crypto.randomBytes(sl);
  const bits = crypto.pbkdf2Sync(Buffer.from(pw, 'utf8'), salt, 1000, 2 * kl + 2, 'sha1');
  const ek = bits.subarray(0, kl), mk = bits.subarray(kl, 2 * kl), verify = bits.subarray(2 * kl);
  const ecb = crypto.createCipheriv('aes-' + kl * 8 + '-ecb', ek, null); ecb.setAutoPadding(false);
  const body = Buffer.alloc(data.length), ctr = Buffer.alloc(16);
  for (let off = 0; off < data.length; off += 16) {
    for (let i = 0; i < 16; i++) { ctr[i] = (ctr[i] + 1) & 0xff; if (ctr[i] !== 0) break; }
    const s = ecb.update(ctr);
    for (let i = 0; i < 16 && off + i < data.length; i++) body[off + i] = data[off + i] ^ s[i];
  }
  const mac = crypto.createHmac('sha1', mk).update(body).digest().subarray(0, 10);
  return Buffer.concat([salt, verify, body, mac]);
}
export const aesExtra = (version, strength, method) => Buffer.from([0x01, 0x99, 7, 0, version, 0, 0x41, 0x45, strength, method & 0xff, method >> 8]);

// ---- Deflate64 を固定の符号で書く ----
class Bits { constructor() { this.out = []; this.acc = 0; this.n = 0; }
  put(v, k) { for (let i = 0; i < k; i++) { this.acc |= ((v >>> i) & 1) << this.n; if (++this.n === 8) { this.out.push(this.acc); this.acc = 0; this.n = 0; } } }
  putRev(code, len) { for (let i = len - 1; i >= 0; i--) this.put((code >>> i) & 1, 1); }   // ハフマンの符号は上の桁から
  done() { if (this.n) this.out.push(this.acc); return Buffer.from(this.out); } }
function litCode(b, sym) {
  if (sym < 144) b.putRev(0x30 + sym, 8); else if (sym < 256) b.putRev(0x190 + sym - 144, 9);
  else if (sym < 280) b.putRev(sym - 256, 7); else b.putRev(0xc0 + sym - 280, 8);
}
const LB = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227];
const LE = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5];
const DB = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577, 32769, 49153];
const DE = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13, 14, 14];
/** data を ops の順に書く。{ lit: n } は data の次の n バイトをそのまま、{ len, dist } は写し (data の中身と合っていること) */
export function deflate64Fixed(data, ops) {
  const b = new Bits();
  b.put(1, 1); b.put(1, 2);   // 最後のブロック・固定の符号
  let p = 0;
  for (const op of ops) {
    if (op.lit) { for (let i = 0; i < op.lit; i++) litCode(b, data[p++]); continue; }
    let { len, dist } = op;
    for (let i = 0; i < len; i++) if (data[p + i] !== data[p + i - dist]) throw new Error('写しが中身と合いません');
    p += len;
    if (len > 258 || len === 258) { litCode(b, 285); b.put(len - 3, 16); }   // Deflate64 の 285: 3 + 16 ビット
    else { let i = LB.length - 1; while (LB[i] > len) i--; litCode(b, 257 + i); b.put(len - LB[i], LE[i]); }
    let j = DB.length - 1; while (DB[j] > dist) j--;
    b.putRev(j, 5); b.put(dist - DB[j], DE[j]);
  }
  if (p !== data.length) throw new Error('ops が中身の全部を書いていません');
  litCode(b, 256);
  return b.done();
}

/** entries: { name, data, method, store, crc?, flags?, extra?, uSize? } */
export function zipWith(entries) {
  const locals = [], centrals = [];
  let off = 0;
  for (const e of entries) {
    const nm = Buffer.from(e.name, 'utf8'), extra = e.extra || Buffer.alloc(0);
    const crc = e.crc ?? crc32(e.data), flags = (e.flags || 0) | 0x800;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(e.method === 99 ? 51 : 20, 4); lh.writeUInt16LE(flags, 6); lh.writeUInt16LE(e.method, 8);
    lh.writeUInt16LE(e.time ?? 0x6000, 10); lh.writeUInt16LE(0x5a21, 12);
    lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(e.store.length, 18); lh.writeUInt32LE(e.uSize ?? e.data.length, 22);
    lh.writeUInt16LE(nm.length, 26); lh.writeUInt16LE(extra.length, 28);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(e.method === 99 ? 51 : 20, 6); ch.writeUInt16LE(flags, 8); ch.writeUInt16LE(e.method, 10);
    ch.writeUInt16LE(e.time ?? 0x6000, 12); ch.writeUInt16LE(0x5a21, 14);
    ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(e.store.length, 20); ch.writeUInt32LE(e.uSize ?? e.data.length, 24);
    ch.writeUInt16LE(nm.length, 28); ch.writeUInt16LE(extra.length, 30); ch.writeUInt32LE(off, 42);
    locals.push(lh, nm, extra, e.store);
    centrals.push(ch, nm, extra);
    off += 30 + nm.length + extra.length + e.store.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...locals, cd, end]);
}

/** よく使う形: 合言葉 pw で暗号化した 1 件 */
export function encryptedZip(kind, name, data, pw, opts = {}) {
  data = Buffer.from(data);
  const crc = crc32(data);
  if (kind === 'zipcrypto') {
    const comp = opts.store ? data : zlib.deflateRawSync(data);
    return zipWith([{ name, data, method: opts.store ? 0 : 8, flags: 1, crc, store: zipCryptoEncrypt(comp, pw, crc >>> 24) }]);
  }
  const strength = opts.strength || 3, version = opts.version || 2;
  const comp = zlib.deflateRawSync(data);
  return zipWith([{ name, data, method: 99, flags: 1, crc: version === 2 ? 0 : crc, extra: aesExtra(version, strength, 8), store: aesEncrypt(comp, pw, strength) }]);
}

// 【変更 0.1151】書き出すのは置き場を渡したときだけ (ほかの *-make.mjs と同じ)。0.1150 までは npm run fixtures が引数なしで走らせ、
// リポジトリの根に zip-crypt/ を作っていた。試験は関数を import して使う。fileURLToPath は Windows の日本語のパスでも合う
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url) && process.argv[2]) {
  const out = process.argv[2];
  fs.mkdirSync(out, { recursive: true });
  const text = Buffer.from('暗号化した ZIP の見本です。\n'.repeat(50), 'utf8');
  fs.writeFileSync(path.join(out, 'zipcrypto.zip'), encryptedZip('zipcrypto', 'memo.txt', text, 'qolede'));
  fs.writeFileSync(path.join(out, 'aes256.zip'), encryptedZip('aes', 'memo.txt', text, 'qolede'));
  const big = Buffer.concat([crypto.randomBytes(40000), Buffer.alloc(0)]);
  const data = Buffer.concat([big, big.subarray(0, 30000)]);
  fs.writeFileSync(path.join(out, 'deflate64.zip'), zipWith([{ name: 'rand.bin', data, method: 9, store: deflate64Fixed(data, [{ lit: 40000 }, { len: 30000, dist: 40000 }]) }]));
  console.log('書き出した: ' + out);
}
