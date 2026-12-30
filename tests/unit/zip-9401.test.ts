// 【追加 0.9401】ZIP の Deflate を rust/kernels の zip_inflate だけで展開する。node の zlib (本家の inflate) と同じに読めるか。
// Chrome の内蔵の展開 (0.9400 までの道。凍結 tests/unit/ref/zip-inflate-ts.ts) との突き合わせは tests/regress/zip-wasm-compare.mjs
import { describe, expect, test } from 'vitest';
import { deflateRawSync, inflateRawSync, constants } from 'node:zlib';
import { ZipReader } from '../../src/common/archive/zip';
import type { ZipEntry } from '../../src/common/archive/zip';
import { FormatError } from '../../src/common/errors';
import { crc32 } from '../../src/common/archive/crc32';

let seed = 9401;
const rnd = () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const sample = (n: number) => {
  const b = new Uint8Array(n);
  const kind = Math.floor(rnd() * 4);
  for (let i = 0; i < n; i++) {
    if (kind === 0) b[i] = Math.floor(rnd() * 256);
    else if (kind === 1) b[i] = 97 + Math.floor(rnd() * 4);
    else if (kind === 2) b[i] = i > 40 && rnd() < 0.9 ? b[i - 1 - Math.floor(rnd() * 40)] : Math.floor(rnd() * 256);
    else b[i] = (i * 7) & 0xff;
  }
  return b;
};
const entry = (raw: Uint8Array, plain: Uint8Array | null): ZipEntry =>
  ({ name: 'x', method: 8, cSize: raw.length, uSize: plain ? plain.length : 0, lho: 0, encrypted: false, ...(plain ? { crc: crc32(plain) } : {}) });
// 本家 (node の inflateRawSync) は流れの後ろの余分なバイトを読み捨てるが、内蔵の展開 (0.9400 まで) と同じく壊れとする
const zlibOf = (raw: Uint8Array): Uint8Array | 'bad' => {
  try {
    const r = inflateRawSync(raw, { info: true }) as unknown as { buffer: Buffer; engine: { bytesWritten: number } };
    return r.engine.bytesWritten === raw.length ? new Uint8Array(r.buffer) : 'bad';
  } catch { return 'bad'; }
};
const ours = (raw: Uint8Array, e: ZipEntry, want = 0, max = 0): Uint8Array | 'bad' => {
  try { return ZipReader._inflateKernels(raw, e, want, max); } catch (err) { if (err instanceof FormatError) return 'bad'; throw err; }
};

describe('zlib と同じに展開する', () => {
  test('いろいろな大きさ・圧縮の強さ・方式', () => {
    for (let r = 0; r < 300; r++) {
      const n = r < 20 ? r : Math.floor(rnd() ** 3 * 300000);
      const plain = sample(n);
      const raw = new Uint8Array(deflateRawSync(plain, {
        level: Math.floor(rnd() * 10),
        strategy: [constants.Z_DEFAULT_STRATEGY, constants.Z_FILTERED, constants.Z_HUFFMAN_ONLY, constants.Z_RLE, constants.Z_FIXED][r % 5],
      }));
      expect(ours(raw, entry(raw, plain))).toEqual(plain);
      expect(ours(raw, entry(raw, null))).toEqual(plain);   // 大きさの記録なし
      if (n > 10) expect(ours(raw, entry(raw, plain), 10)).toEqual(plain.subarray(0, 10));   // 先頭だけ
    }
  });
  test('壊したデータも zlib と同じに見分ける (全体を読むとき)', () => {
    let same = 0, broken = 0;
    for (let r = 0; r < 3000; r++) {
      const plain = sample(Math.floor(rnd() * 5000));
      const raw = new Uint8Array(deflateRawSync(plain));
      const m = raw.slice();
      const kind = r % 3;
      if (kind === 0) for (let j = 0; j < 1 + rnd() * 4; j++) m[Math.floor(rnd() * m.length)] ^= 1 << Math.floor(rnd() * 8);
      const bytes = kind === 1 ? m.subarray(0, Math.floor(rnd() * m.length)) : kind === 2 ? new Uint8Array([...m, ...sample(1 + Math.floor(rnd() * 8))]) : m;
      const z = zlibOf(bytes);
      const o = ours(bytes, entry(bytes, null));
      expect(o).toEqual(z);
      same++;
      if (o === 'bad') broken++;
    }
    expect(same).toBe(3000);
    expect(broken).toBeGreaterThan(1500);
  });
  test('大きさの記録・CRC・上限の確かめ', () => {
    const plain = sample(5000), raw = new Uint8Array(deflateRawSync(plain));
    expect(() => ZipReader._inflateKernels(raw, { ...entry(raw, plain), uSize: 4999 }, 0, 0)).toThrow(/記録と合いません/);
    expect(() => ZipReader._inflateKernels(raw, { ...entry(raw, plain), crc: 1 }, 0, 0)).toThrow(FormatError);
    expect(() => ZipReader._inflateKernels(raw, entry(raw, plain), 0, 100)).toThrow();
  });
});
