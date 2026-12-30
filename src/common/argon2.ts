// =================================================================================================
// 【追加 0.7551】Argon2id (RFC 9106、版 0x13) の鍵の導出。合言葉つきの OpenDocument (LibreOffice 24.2 からの丸ごとの暗号化、
// ODF 1.5 の案) が鍵を作るのに使う (office-core/odf/crypt.ts)。WebCrypto に Argon2 は無い。
// 計算は rust/kernels の argon2id (【変更 0.9952】OSS の argon2 crate (RustCrypto) に換えた。0.7551〜0.9951 は BLAKE2b も自前で書いていた)。TypeScript の版 tests/unit/ref/argon2-ts.ts と同じ値を返す
// (試験 tests/unit/odf-crypt-7551.test.ts。RFC 9106 の 5.3 の試験値も)。LibreOffice の既定 (64 MB・4 筋・3 回) で
// TypeScript の版は約 7 秒、WebAssembly は 1 秒足らず。
// =================================================================================================
import { takeResult, withKernels } from './wasm/kernels';

export interface Argon2Params { iterations: number; memoryKiB: number; lanes: number; tagLength: number; }   // Argon2id の計算の指定

/* Argon2id の鍵 (tagLength バイト)。値が範囲の外 (メモリー 1 GB まで。【変更 0.9952】塩は 8 バイト以上・添えは 32 バイトまで) なら RangeError */
export function argon2id(password: Uint8Array, salt: Uint8Array, p: Argon2Params, secret = new Uint8Array(0), ad = new Uint8Array(0)): Uint8Array {
  return withKernels((k, put) => {
    const a = put(password), s = put(salt), x = put(secret), d = put(ad);
    const st = k.argon2id(a.ptr, a.len, s.ptr, s.len, x.ptr, x.len, d.ptr, d.len, p.iterations >>> 0, p.memoryKiB >>> 0, p.lanes >>> 0, p.tagLength >>> 0);
    if (st !== 0) { k.result_clear(); throw new RangeError('Argon2 の値が範囲の外です (使うメモリーは 1 GB まで、塩は 8 バイト以上、添えは 32 バイトまで)'); }
    return takeResult(k);
  });
}
