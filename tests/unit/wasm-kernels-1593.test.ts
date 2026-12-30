// 【追加 0.1593】rust/kernels (WebAssembly) の ZipCrypto の解読と WinZip の AES-CTR が、0.1592 までの TypeScript
// (tests/unit/ref/zip-crypto-ts.ts に凍結) と同じ結果を返すかを比べる。AES-CTR は 4,080 バイトまでは同じで、
// それを超えると 0.1592 までの誤り (桁が上がらない) の分だけ違う (正しいのは zip-crypt-1118.test.ts で OpenSSL と比べる)。
import crypto from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { winzipAesCtr, zipCryptoCheck, zipCryptoDecrypt } from '../../src/common/archive/crypto';
import { aesExpandKey, winzipCtr, zipCryptoCheck as zcCheckTs, zipCryptoDecrypt as zcTs } from './ref/zip-crypto-ts';

const N = Number(process.env.KERNELS_FUZZ || 1500);
const hex = (b: Uint8Array | null) => (b === null ? 'null' : Buffer.from(b).toString('hex'));

describe('kernels の ZipCrypto・AES-CTR', () => {
  test(`ZipCrypto ${N} 回 (合う・合わない・確かめの値が 1 つ・2 つ)`, () => {
    for (let i = 0; i < N; i++) {
      const data = crypto.randomBytes(12 + (i % 300)), pw = crypto.randomBytes(i % 20);
      const t = zcTs(data, pw, [0]);   // 正しい確かめの値を知るため、まず TS で 12 バイト目の値を探す
      const right = [...Array(256).keys()].find(c => zcCheckTs(data.subarray(0, 12), pw, [c]))!;
      for (const check of [[right], [(right + 1) & 255], [(right + 1) & 255, right], [(right + 7) & 255, (right + 9) & 255]]) {
        expect(hex(zipCryptoDecrypt(data, pw, check)), 'i=' + i).toBe(hex(zcTs(data, pw, check)));
        expect(zipCryptoCheck(data, pw, check)).toBe(zcCheckTs(data, pw, check));
      }
      expect(t === null || t.length === data.length - 12).toBe(true);
    }
    expect(() => zipCryptoDecrypt(new Uint8Array(11), new Uint8Array(1), [0])).toThrow(/短すぎ/);
    expect(zipCryptoCheck(new Uint8Array(11), new Uint8Array(1), [0])).toBe(false);
  });
  test('AES-CTR は 4,080 バイトまで TypeScript と同じ', () => {
    for (let i = 0; i < 300; i++) {
      const key = crypto.randomBytes([16, 24, 32][i % 3]), data = crypto.randomBytes(i * 13 % 4081);
      expect(hex(winzipAesCtr(key, data))).toBe(hex(winzipCtr(aesExpandKey(key), data)));
    }
  });
});
