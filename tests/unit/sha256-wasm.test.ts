// 【追加 0.898】SHA-256 の流し読み (rust/sha256、コミットされた pack) の試験。NIST の試験値と、Web Crypto との一致を見る。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, test } from 'vitest';
import { sha256FromPack, sha256FromWasm } from '../../src/common/sha256-wasm';
import type { Sha256Stream } from '../../src/common/sha256-wasm';

const pack = fs.readFileSync(path.resolve(__dirname, '../../src/vendor/packs/qd-sha256-pack.b64'), 'utf8').trim();
const wasmBytes = gunzipSync(Buffer.from(pack, 'base64'));
const ref = (u8: Uint8Array) => crypto.createHash('sha256').update(u8).digest('hex');
const subtle = async (u8: Uint8Array) => Buffer.from(await globalThis.crypto.subtle.digest('SHA-256', u8)).toString('hex');
const once = (h: Sha256Stream, u8: Uint8Array) => { h.reset(); h.update(u8); return h.hex(); };

describe('SHA-256 (WASM)', () => {
  test('NIST の試験値 (FIPS 180-4 の例)', async () => {
    const h = await sha256FromWasm(wasmBytes);
    const t = (s: string) => once(h, new TextEncoder().encode(s));
    expect(t('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(t('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(t('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')).toBe('248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1');
    expect(once(h, new Uint8Array(1000000).fill(0x61))).toBe('cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0');
  });

  test('長さと区切り方を変えても Web Crypto と同じ', async () => {
    const h = await sha256FromWasm(wasmBytes);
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

  test('pack から起こし、4 GB を超える長さの数え方も正しい (1 GB を何度も足す)', async () => {
    const h = await sha256FromPack(pack);
    const block = new Uint8Array(1 << 20);
    for (let i = 0; i < block.length; i++) block[i] = (i * 2654435761) >>> 24;
    // 5 GB 分を足し、node:crypto と比べる
    const r = crypto.createHash('sha256');
    h.reset();
    for (let i = 0; i < 5 * 1024; i++) { h.update(block); r.update(block); }
    expect(h.hex()).toBe(r.digest('hex'));
  }, 300000);

  test('Rust から作り直した wasm と、pack の中身が同じ (docs/wasm.txt の SHA-256)', () => {
    const line = fs.readFileSync(path.resolve(__dirname, '../../docs/wasm.txt'), 'utf8').split('\n').find(l => l.startsWith('sha256 '))!;
    expect(line.split(' ')[3]).toBe(ref(wasmBytes));
  });
});
