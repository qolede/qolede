// 【追加 0.898】SHA-256 の流し読み (rust/sha256。npm run wasm で作る) の接続部。C 風の関数とバイト列の受け渡しだけで、wasm-bindgen は使わない。
// Web Crypto (crypto.subtle.digest) は丸ごとのデータしか受け取らないので、大きなファイルはこちらで少しずつ計算する。
// 出力は Web Crypto と同じ (tests/unit/sha256-wasm.test.ts)。

import { base64ToBytes } from './base64';   // 【追加 0.1241】

interface Sha256Exports {
  memory: WebAssembly.Memory;
  reset(): void;
  input(n: number): number;
  update(n: number): void;
  finish(): number;
}

export interface Sha256Stream {
  /** はじめからにする */
  reset(): void;
  /** データを足す */
  update(u8: Uint8Array): void;
  /** 値を 16 進の 64 文字で返す */
  hex(): string;
}

export function sha256From(x: Sha256Exports): Sha256Stream {
  const STEP = 1 << 20;   // 一度に写す大きさ。受け皿は 1 MB で足りる
  return {
    reset: () => x.reset(),
    update(u8) {
      for (let i = 0; i < u8.length; i += STEP) {
        const part = u8.subarray(i, Math.min(u8.length, i + STEP));
        const at = x.input(part.length);
        if (!at) throw new Error('SHA-256 の計算に使うメモリが足りません');
        new Uint8Array(x.memory.buffer).set(part, at);
        x.update(part.length);
      }
    },
    hex() {
      const p = x.finish(), h = new Uint8Array(x.memory.buffer, p, 32);
      let s = '';
      for (let i = 0; i < 32; i++) s += (h[i] < 16 ? '0' : '') + h[i].toString(16);
      return s;
    },
  };
}

/** wasm の中身から作る */
export async function sha256FromWasm(wasm: BufferSource) {
  const { instance } = await WebAssembly.instantiate(wasm);
  return sha256From(instance.exports as unknown as Sha256Exports);
}

/** gzip + base64 の pack から作る */
export async function sha256FromPack(pack: string) {
  const gz = base64ToBytes(pack);
  const wasm = await new Response(new Blob([gz]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  return sha256FromWasm(wasm);
}
