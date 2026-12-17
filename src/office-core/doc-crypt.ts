// =================================================================================================
// 【追加 0.8512】パスワードで暗号化された Word 97-2003 (.doc) を解く ([MS-DOC] 2.2.6、[MS-OFFCRYPTO] 2.3.6)。
//
// ・FIB の fEncrypted (0x0100) が立った .doc は、表の流れ (0Table / 1Table) の頭に EncryptionHeader があり、
//   RC4 (版 1.1。鍵は MD5) か RC4 CryptoAPI (版 2〜4 の .2。鍵は SHA-1、40〜128 ビット) で暗号化されている。
//   解く範囲は WordDocument の 68 バイトより後ろ・表の流れの EncryptionHeader より後ろ・Data の全部。
//   鍵の流れは 512 バイトごとに作り直す (ブロックの番号は流れの頭から数える。Excel の 1,024 バイトと違う)。
//   頭の解かない所の分も鍵の流れは進める。
// ・パスワードは、解く前に EncryptionVerifier (確かめの値とその MD5 / SHA-1) で確かめる。違えば解かない。
// ・fObfuscated (0x8000、XOR の難読化) は、確かめられる見本が無いので対応しない (これまでどおり断る)。
// ・鍵の作り方・RC4・MD5・SHA-1 は Excel の暗号化 (xls-crypt.ts) と同じものを使う。
// 参考: [MS-OFFCRYPTO]、craft-libs の doc-binary/crypt.rs・offcrypto/rc4.rs (MIT / Apache-2.0。考え方だけ。コードは写していない)、
//       Apache POI の HWPF (Apache-2.0)。見本は POI の password_tika_binaryrc4.doc (RC4)・password_password_cryptoapi.doc (CryptoAPI)。
// =================================================================================================
import type { Cfb } from './cfb';
import { OfficeError, OfficePasswordError } from './prelude';
import { cryptoApiKey, md5Digest, Rc4Cipher, rc4Key, same, sha1Digest } from './xls-crypt';
import type { KeyFor } from './xls-crypt';

const BLOCK = 512;
/** WordDocument の頭の暗号化しない所 (FibBase) */
const FIB_PLAIN = 68;

/** 表の流れの頭の EncryptionHeader を読み、password が合えば鍵と頭の長さを返す。合わなければ OfficePasswordError */
export function docKey(table: Uint8Array, password: string): { keyFor: KeyFor; skip: number } {
  if (table.length < 4) throw new OfficeError('Word 文書の暗号化の情報が壊れているため、読めませんでした。');
  const dv = new DataView(table.buffer, table.byteOffset, table.byteLength);
  const major = dv.getUint16(0, true), minor = dv.getUint16(2, true);
  if (major === 1 && minor === 1) {
    if (table.length < 52) throw new OfficeError('Word 文書の暗号化の情報が壊れているため、読めませんでした。');
    const salt = table.slice(4, 20), ev = table.slice(20, 36), evh = table.slice(36, 52);
    const keyFor = rc4Key(password, salt);
    const r = new Rc4Cipher(keyFor(0));
    r.apply(ev); r.apply(evh);
    if (!same(md5Digest(ev), evh)) throw new OfficePasswordError(true);
    return { keyFor, skip: 52 };
  }
  if (major >= 2 && major <= 4 && minor === 2) {
    if (table.length < 12) throw new OfficeError('Word 文書の暗号化の情報が壊れているため、読めませんでした。');
    const flags = dv.getUint32(4, true), hsz = dv.getUint32(8, true);
    // fCryptoAPI (0x04) が無いもの・外部の鍵 (0x10)・AES (0x20) は .doc では決まっていない
    if (!(flags & 0x04) || (flags & 0x30)) throw new OfficeError('この Word 文書の暗号化の方式には対応していません。');
    if (hsz < 32 || 12 + hsz + 60 > table.length) throw new OfficeError('Word 文書の暗号化の情報が壊れているため、読めませんでした。');
    const alg = dv.getUint32(20, true), hash = dv.getUint32(24, true);
    if ((alg !== 0 && alg !== 0x6801) || (hash !== 0 && hash !== 0x8004)) throw new OfficeError('この Word 文書の暗号化の方式には対応していません。');
    const bits = dv.getUint32(28, true) || 40;
    if (bits < 40 || bits > 128 || bits % 8) throw new OfficeError('この Word 文書の暗号化の方式には対応していません。');
    const v = 12 + hsz;
    if (dv.getUint32(v, true) !== 16 || dv.getUint32(v + 36, true) !== 20) throw new OfficeError('Word 文書の暗号化の情報が壊れているため、読めませんでした。');
    const salt = table.slice(v + 4, v + 20), ev = table.slice(v + 20, v + 36), evh = table.slice(v + 40, v + 60);
    const keyFor = cryptoApiKey(password, salt, bits);
    const r = new Rc4Cipher(keyFor(0));
    r.apply(ev); r.apply(evh);
    if (!same(sha1Digest(ev), evh)) throw new OfficePasswordError(true);
    return { keyFor, skip: v + 60 };
  }
  throw new OfficeError('この Word 文書の暗号化の方式には対応していません。');
}

/** 流れ data を 512 バイトごとの鍵の流れで解いた写しを返す。頭の skip バイトはそのまま */
export function rc4Blocks(data: Uint8Array, keyFor: KeyFor, skip: number): Uint8Array {
  const out = data.slice();
  for (let blk = 0, a = 0; a < out.length; blk++, a += BLOCK) {
    const b = Math.min(out.length, a + BLOCK);
    if (b <= skip) continue;
    const ks = new Rc4Cipher(keyFor(blk)).apply(new Uint8Array(b - a));
    for (let q = Math.max(a, skip); q < b; q++) out[q] ^= ks[q - a];
  }
  return out;
}

/**
 * 暗号化された .doc の複合文書を、password で解いた流れを返す複合文書にする。password が無ければ・合わなければ
 * OfficePasswordError。解いた WordDocument は fEncrypted の印を消してある (読み取りは暗号化されていない文書と同じに進む)
 */
export function decryptDocCfb(cfb: Cfb, wd: Uint8Array, password: string | undefined): Cfb {
  const flags = wd[10] | (wd[11] << 8);
  if (flags & 0x8000) throw new OfficeError('パスワードで保護 (XOR の難読化) されているため表示できません。');
  const tname = flags & 0x0200 ? '1Table' : '0Table';
  const table = cfb.stream(tname);
  if (!table) throw new OfficeError('Word 文書として読めませんでした (表の流れが見つかりません)。');
  if (!password) throw new OfficePasswordError(false);
  const { keyFor, skip } = docKey(table, password);
  const plainWd = rc4Blocks(wd, keyFor, FIB_PLAIN);
  plainWd[11] &= ~0x01;   // fEncrypted (0x0100) を消す
  const plainTable = rc4Blocks(table, keyFor, skip);
  const data = cfb.stream('Data');
  const plainData = data ? rc4Blocks(data, keyFor, 0) : null;
  return {
    ...cfb,
    stream(n: string) {
      const k = n.toLowerCase();
      if (k === 'worddocument') return plainWd;
      if (k === tname.toLowerCase()) return plainTable;
      if (k === 'data') return plainData;
      return cfb.stream(n);
    },
  };
}
