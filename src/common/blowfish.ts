// =================================================================================================
// 【追加 0.7551】Blowfish (64 ビットのブロック暗号) の CFB の復号。OpenOffice.org 3.3 まで (と、LibreOffice で ODF 1.1 の形に保存したもの) の
// 合言葉つきの OpenDocument が使う (manifest の algorithm-name="Blowfish CFB"。office-core/odf/crypt.ts)。WebCrypto に Blowfish は無いので、
// ここに書く。外の部品は使わない。CFB は 64 ビットの送り (OpenSSL の BF_cfb64 と同じ) で、復号にも暗号化の向きの関数だけを使う。
// 初期値 (P の 18 語と S の 4 × 256 語) は円周率の小数部の 16 進 (Blowfish の決まり)。試験 tests/unit/odf-crypt-7551.test.ts が
// Python の cryptography で作った値と、LibreOffice が書いた文書で確かめる。
// =================================================================================================
import { takeResult, withKernels } from './wasm/kernels';
// 【変更 0.9821】計算は rust/kernels/src/office_crypt.rs の blowfish_cfb (【変更 0.9952】中は OSS の blowfish・cfb-mode crate)。0.9811 までの TypeScript は
// tests/unit/ref/blowfish-ts.ts

/* Blowfish の CFB (64 ビットの送り) の復号。iv は 8 バイト */
export function blowfishCfbDecrypt(key: Uint8Array, iv: Uint8Array, data: Uint8Array): Uint8Array { return cfb(key, iv, data, true); }
/* Blowfish の CFB の暗号化 (試験で暗号化した見本を作るため) */
export function blowfishCfbEncrypt(key: Uint8Array, iv: Uint8Array, data: Uint8Array): Uint8Array { return cfb(key, iv, data, false); }

function cfb(key: Uint8Array, iv: Uint8Array, data: Uint8Array, decrypt: boolean): Uint8Array {   // Blowfish の CFB で解く・掛ける (計算は部品)
  if (iv.length !== 8) throw new RangeError('Blowfish の初期化ベクトルは 8 バイトです');
  if (key.length < 1 || key.length > 56) throw new RangeError('Blowfish の鍵は 1〜56 バイトです');
  return withKernels((k, put) => {
    const kk = put(key), v = put(iv), d = put(data);
    k.blowfish_cfb(kk.ptr, kk.len, v.ptr, d.ptr, d.len, decrypt ? 1 : 0);
    return takeResult(k);
  });
}
