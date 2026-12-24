// 【追加 0.898】SHA-256 の流し読みの接続部。C 風の関数とバイト列の受け渡しだけで、wasm-bindgen は使わない。
// Web Crypto (crypto.subtle.digest) は丸ごとのデータしか受け取らないので、大きなファイルはこちらで少しずつ計算する。
// 出力は Web Crypto と同じ (tests/unit/sha256-wasm.test.ts)。
// 【変更 0.1631】計算は計算の芯 (rust/kernels の sha256_*) で行う。0.898〜0.1630 は別の部品 rust/sha256 (HTML の id="qd-sha256-pack"、
//   gzip + base64) を起こしていた。部品は自分用に起こし (openKernels)、ほかの計算 (withKernels) と分ける
//   (流し読みの途中の状態を部品の中に持つので、ほかの計算が部品を捨てても消えないように)。

import { openKernels } from './kernels';

export interface Sha256Stream {   // 少しずつ足して計算する SHA-256
  /** はじめからにする */
  reset(): void;
  /** データを足す */
  update(u8: Uint8Array): void;
  /** 値を 16 進の 64 文字で返す */
  hex(): string;
}

/** 流し読みの計算を作る。部品 (qd-kernels-pack) が無ければ例外 */
export function sha256Stream(): Sha256Stream {
  const k = openKernels();
  const STEP = 1 << 20;   // 一度に写す大きさ。受け皿は 1 MB で足りる
  const st = k.sha256_new() >>> 0;
  const buf = k.alloc(STEP) >>> 0;
  return {
    reset: () => k.sha256_reset(st),
    update(u8) {   // 続きのバイト列を足す
      for (let i = 0; i < u8.length; i += STEP) {
        const part = u8.subarray(i, Math.min(u8.length, i + STEP));
        new Uint8Array(k.memory.buffer, buf, part.length).set(part);
        k.sha256_update(st, buf, part.length);
      }
    },
    hex() {   // ハッシュ値の 16 進の字
      const p = k.sha256_finish(st) >>> 0, h = new Uint8Array(k.memory.buffer, p, 32);
      let s = '';
      for (let i = 0; i < 32; i++) s += (h[i] < 16 ? '0' : '') + h[i].toString(16);
      return s;
    },
  };
}
