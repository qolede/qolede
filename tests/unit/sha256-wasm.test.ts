// 【追加 0.898】SHA-256 の流し読みの試験。NIST の試験値と、Web Crypto との一致を見る。
// 【変更 0.1631】計算は計算の芯 (rust/kernels の sha256_*、tests/unit/setup-kernels.ts が渡す)。0.1630 までは別の部品 rust/sha256 の pack を読んでいた
import crypto from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { sha256Stream } from '../../src/common/wasm/sha256-wasm';
import type { Sha256Stream } from '../../src/common/wasm/sha256-wasm';

const subtle = async (u8: Uint8Array) => Buffer.from(await globalThis.crypto.subtle.digest('SHA-256', u8)).toString('hex');
const once = (h: Sha256Stream, u8: Uint8Array) => { h.reset(); h.update(u8); return h.hex(); };

describe('SHA-256 (WASM)', () => {
  test('NIST の試験値 (FIPS 180-4 の例)', async () => {
    const h = sha256Stream();
    const t = (s: string) => once(h, new TextEncoder().encode(s));
    expect(t('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(t('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(t('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')).toBe('248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1');
    expect(once(h, new Uint8Array(1000000).fill(0x61))).toBe('cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0');
  });

  test('長さと区切り方を変えても Web Crypto と同じ', async () => {
    const h = sha256Stream();
    let s = 1;
    const rnd = (k: number) => (s = (s * 1103515245 + 12345) & 0x7fffffff) % k;
    // 詰め物の境目 (55・56・63・64 バイト) を含む長さ
    for (const n of [0, 1, 55, 56, 57, 63, 64, 65, 119, 120, 127, 128, 1000, 65536, 3000017]) {
      const u8 = Uint8Array.from({ length: n }, () => rnd(256));
      const want = await subtle(u8);
      expect(once(h, u8)).toBe(want);
      // でたらめな大きさに区切って足す
      h.reset();
      for (let i = 0; i < n;) { const k = Math.min(n - i, 1 + rnd(200)); h.update(u8.subarray(i, i + k)); i += k; }
      expect(h.hex()).toBe(want);
    }
  });

  test('4 GB を超える長さの数え方も正しい (1 MB を何度も足す)', async () => {
    const h = sha256Stream();
    const block = new Uint8Array(1 << 20);
    for (let i = 0; i < block.length; i++) block[i] = (i * 2654435761) >>> 24;
    // 5 GB 分を足し、node:crypto と比べる
    const r = crypto.createHash('sha256');
    h.reset();
    for (let i = 0; i < 5 * 1024; i++) { h.update(block); r.update(block); }
    expect(h.hex()).toBe(r.digest('hex'));
  }, 300000);

  test('流し読みは自分用の部品で計算する (ほかの計算が部品を捨てても途中の状態が消えない) 【追加 0.1631】', async () => {
    const { withKernels } = await import('../../src/common/wasm/kernels');
    const { crc32 } = await import('../../src/common/archive/crc32');
    const h = sha256Stream();
    const a = new TextEncoder().encode('abc');
    h.reset();
    h.update(a.subarray(0, 1));
    // 共有の部品を 32 MB より大きく膨らませて捨てさせる (withKernels の KEEP_BYTES)
    withKernels((k, put) => { put(new Uint8Array(40 << 20)); return k.memory.buffer.byteLength; });
    crc32(new Uint8Array(10));
    h.update(a.subarray(1));
    expect(h.hex()).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
  test('2 つの流し読みは互いに混ざらない 【追加 0.1631】', () => {
    const x = sha256Stream(), y = sha256Stream();
    x.reset(); y.reset();
    x.update(new TextEncoder().encode('ab'));
    y.update(new TextEncoder().encode(''));
    x.update(new TextEncoder().encode('c'));
    expect(x.hex()).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(y.hex()).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  });
});
