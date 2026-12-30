// 【追加 0.1594】rust/kernels (WebAssembly) の CRC-32 が、0.1593 までの TypeScript (tests/unit/ref/crc32-ts.ts) と Node の zlib と
// 同じ値を返すか。1 MB の切れ目をまたぐ長さも見る。
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { expect, test } from 'vitest';
import { crc32 } from '../../src/common/archive/crc32';
import { crc32 as crc32Ts } from './ref/crc32-ts';

test('CRC-32 が TypeScript・zlib と同じ', () => {
  for (const n of [0, 1, 7, 8, 9, 63, 4096, 100003, (1 << 20) - 1, 1 << 20, (1 << 20) + 1, 3 * (1 << 20) + 5]) {
    const d = crypto.randomBytes(n);
    expect(crc32(d), 'n=' + n).toBe(crc32Ts(d));
    expect(crc32(d)).toBe(zlib.crc32(d));
    expect(crc32(d.subarray(3))).toBe(crc32Ts(d.subarray(3)));   // 途中から始まる見え方
  }
});
