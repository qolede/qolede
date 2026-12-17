// =================================================================================================
// 【追加 0.1118】暗号化した ZIP の中身を、利用者が入れた合言葉 (パスワード) で解く。
//   ・ZipCrypto (従来の PKWARE の暗号。APPNOTE 6.3.10 の 6.1): Windows のエクスプローラー・Info-ZIP・多くの圧縮ソフトの既定。
//     中身の頭の 12 バイトの最後の 1 バイトで合言葉を確かめる (256 分の 1 は違っていても通るので、展開後の CRC-32 でも確かめる)。
//   ・WinZip の AES (圧縮方式 99 と拡張フィールド 0x9901。AE-1・AE-2、鍵 128・192・256 ビット): 7-Zip・WinZip・Lhaplus など。
//     鍵は PBKDF2-HMAC-SHA1 (1,000 回) で作り、2 バイトの確かめの値で合言葉を確かめ、HMAC-SHA1 (前の 10 バイト) で中身の改変を確かめる。
//     AES の CTR は WinZip の決まり (16 バイトの数を 1 から、下の桁が先の並びで 1 ずつ足す) で、WebCrypto の AES-CTR (上の桁が先) と
//     合わないので、AES の 1 ブロックの暗号化をここに書く (FIPS-197)。PBKDF2・HMAC は WebCrypto を使う。
// 【変更 0.1593】ZipCrypto の解読と AES の CTR (1 ブロックの暗号化を含む) は rust/kernels (WebAssembly) で行う
//   (zipcrypto_decrypt・winzip_aes_ctr。32 MB の AES で 375 → 194 ms)。0.1592 までの TypeScript を写した。
//   【直し 0.1593】0.1592 までの CTR は、Uint8Array の ++ が 256 を返すので桁が上がらず、4,080 バイトを超える AES の中身が化けていた
//   (256 ブロック目から数が 0 に戻っていた。HMAC は暗号の側で確かめるので通り、展開か CRC で「壊れている」になっていた)。
// 合言葉はどこにも保存しない (開いている間だけ持つ)。外の部品は使わない。
// =================================================================================================
import { FormatError, UserError } from './errors';
import { takeResult, withKernels } from './kernels';   // 【追加 0.1593】

/** 合言葉の文字をバイトにする (UTF-8。7-Zip・WinZip の AES と、今の Info-ZIP はこの形。英数字だけならどの書き手でも同じ) */
export const passwordBytes = (pw: string) => new TextEncoder().encode(pw);

// ---- ZipCrypto ----
/** ZipCrypto で解く。check は頭の 12 バイトの最後の値 (CRC の上の 1 バイトか、データ記述子のある書庫では更新時刻の上の 1 バイト) */
export function zipCryptoDecrypt(data: Uint8Array, pw: Uint8Array, check: number[]): Uint8Array | null {
  if (data.length < 12) throw new FormatError('暗号化された ZIP の中身が短すぎます。');
  return zcRun(data, pw, check);
}
function zcRun(data: Uint8Array, pw: Uint8Array, check: number[]): Uint8Array | null {
  const c0 = check[0] ?? -1, c1 = check.length > 1 ? check[1] : -1;
  if (check.length > 2) {   // 候補が 3 つ以上なら 2 つずつ試す (今の呼び手は 1 つか 2 つ)
    for (let i = 0; i < check.length; i += 2) { const r = zcRun(data, pw, check.slice(i, i + 2)); if (r) return r; }
    return null;
  }
  return withKernels((k, put) => {
    const d = put(data), p = put(pw);
    return k.zipcrypto_decrypt(d.ptr, d.len, p.ptr, p.len, c0, c1) === 0 ? takeResult(k) : null;
  });
}
/** 合言葉が合うか (頭の 12 バイトだけで見る) */
export function zipCryptoCheck(head: Uint8Array, pw: Uint8Array, check: number[]) {
  if (head.length < 12) return false;
  return zcRun(head.subarray(0, 12), pw, check) !== null;
}

// ---- AES の CTR ----
/** WinZip の AES-CTR (数は 1 から、下の桁が先)。鍵は 16・24・32 バイト。data を書き換えずに解いたものを返す */
export function winzipAesCtr(key: Uint8Array, data: Uint8Array): Uint8Array {
  return withKernels((k, put) => {
    const kk = put(key), d = put(data);
    if (k.winzip_aes_ctr(kk.ptr, kk.len, d.ptr, d.len) !== 0) throw new FormatError('対応していない AES の鍵の長さです (' + key.length * 8 + ' ビット)。');
    return takeResult(k);
  });
}

// ---- WinZip AES の鍵と確かめ ----
/** 拡張フィールド 0x9901 の中身。strength 1・2・3 = 鍵 128・192・256 ビット。method は元の圧縮方式 */
export interface AesInfo { version: number; strength: number; method: number }
// 拡張フィールドの並びから AES の印 (0x9901、'AE') を探して読む。無ければ null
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
  const subtle = globalThis.crypto?.subtle;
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
  return winzipAesCtr(k.enc, body);
}
