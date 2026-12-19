// 【追加 0.10022】rust/kernels のハッシュ・暗号を OSS (sha2・md-5・sha1・blowfish・cfb-mode・argon2・crc32fast) に換えた。
// SHA-256・CRC-32・MD5・SHA-1・Blowfish CFB は前からの試験 (sha256-wasm・wasm-kernels-1594・wasm-kernels-9821) が凍結した TypeScript・Node と比べる。
// ここでは Argon2id を、秘密・添え・塩の長さ・筋の数・回数・メモリーを乱数で変えて、凍結した TypeScript の版 (tests/unit/ref/argon2-ts.ts) と比べ、
// 決めた違い (塩が 8 バイトより短い・添えが 32 バイトより長いと断る) を確かめる。回数は KERNELS_FUZZ (既定 1500 → Argon2 は 1/10)。
import { describe, expect, test } from 'vitest';
import { argon2id } from '../../src/common/argon2';
import { argon2id as argon2idTs } from './ref/argon2-ts';

const N = Math.max(20, Math.floor(Number(process.env.KERNELS_FUZZ || 1500) / 10));
let seed = 10022;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
const randBytes = (n: number) => { const b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = rnd(256); return b; };
const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');

describe('Argon2id (argon2 crate)', () => {
  test('乱数の値で凍結した TypeScript の版と同じ', () => {
    for (let i = 0; i < N; i++) {
      const lanes = 1 + rnd(4);
      const p = { iterations: 1 + rnd(3), memoryKiB: 8 * lanes + rnd(300), lanes, tagLength: 4 + rnd(rnd(4) ? 60 : 300) };
      const pw = randBytes(rnd(4) ? rnd(40) : rnd(300)), salt = randBytes(8 + rnd(40));
      const secret = rnd(2) ? randBytes(rnd(64)) : new Uint8Array(0), ad = rnd(2) ? randBytes(rnd(33)) : new Uint8Array(0);
      expect(hex(argon2id(pw, salt, p, secret, ad)), JSON.stringify(p)).toBe(hex(argon2idTs(pw, salt, p, secret, ad)));
    }
  });
  test('決めた違い: 塩が 8 バイトより短い・添えが 32 バイトより長いと RangeError (前は計算した)', () => {
    const p = { iterations: 1, memoryKiB: 8, lanes: 1, tagLength: 32 };
    expect(() => argon2id(new Uint8Array(4), new Uint8Array(7), p)).toThrow(RangeError);
    expect(() => argon2id(new Uint8Array(4), new Uint8Array(16), p, new Uint8Array(0), new Uint8Array(33))).toThrow(RangeError);
    expect(hex(argon2id(new Uint8Array(4), new Uint8Array(8), p))).toBe(hex(argon2idTs(new Uint8Array(4), new Uint8Array(8), p)));
    expect(hex(argon2id(new Uint8Array(4), new Uint8Array(16), p, new Uint8Array(0), new Uint8Array(32)))).toBe(hex(argon2idTs(new Uint8Array(4), new Uint8Array(16), p, new Uint8Array(0), new Uint8Array(32))));
  });
});
