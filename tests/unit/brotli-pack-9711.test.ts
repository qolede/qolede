// 【追加 0.9711】同梱の部品の Brotli (tools/pack-codec.mjs が作り、src/common/base64.ts の unpackGzipBase64 が
// src/common/wasm/brotli.ts (rust/brotli の wasm) で広げる) を確かめる。gzip の部品も前と同じに広がること。
import { describe, expect, it } from 'vitest';
import zlib from 'node:zlib';
import { unpackGzipBase64 } from '../../src/common/wasm/base64';
// @ts-expect-error 道具は .mjs (型なし)
import { encodePack, encodeGzipPack, decodePack } from '../../tools/pack-codec.mjs';

// 決まった種から作る試しのバイト列 (よく縮むもの・縮まないものを混ぜる)
function sample(n: number, seed: number): Uint8Array {
  const out = new Uint8Array(n);
  let x = seed >>> 0 || 1;
  for (let i = 0; i < n; i++) {
    x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0;
    out[i] = (i >> 7) % 3 === 0 ? x & 255 : (i * 7 + (x & 3)) & 255;
  }
  return out;
}
const SIZES = [0, 1, 2, 7, 100, 4095, 65536, 300001, 3_000_000];

describe('同梱の部品の Brotli (0.9711)', () => {
  it('Brotli の部品を広げると元に戻る', async () => {
    for (const [k, n] of SIZES.entries()) {
      const raw = sample(n, k + 1);
      const b64 = encodePack(raw);
      expect(b64.startsWith('UURCU')).toBe(true);   // "QDBR"
      expect(Buffer.compare(Buffer.from(await unpackGzipBase64(b64)), Buffer.from(raw))).toBe(0);
      expect(Buffer.compare(decodePack(b64), Buffer.from(raw))).toBe(0);
    }
  });
  it('gzip の部品は前と同じに広がる', async () => {
    for (const [k, n] of SIZES.entries()) {
      const raw = sample(n, k + 101);
      const b64 = encodeGzipPack(raw);
      expect(Buffer.compare(Buffer.from(await unpackGzipBase64(b64)), Buffer.from(raw))).toBe(0);
      expect(Buffer.compare(decodePack(b64), Buffer.from(raw))).toBe(0);
    }
  });
  it('壊れた Brotli の部品は失敗にする (途中で切れた・大きさが違う・中身を書き換えた)', async () => {
    const raw = sample(200_000, 7);
    const packed = Buffer.from(encodePack(raw), 'base64');
    const bad = (b: Buffer) => unpackGzipBase64(b.toString('base64'));
    await expect(bad(packed.subarray(0, packed.length - 20))).rejects.toThrow(/Brotli/);
    const shorter = Buffer.from(packed); shorter.writeUInt32LE(raw.length - 1, 4);
    await expect(bad(shorter)).rejects.toThrow(/大きさ/);
    const longer = Buffer.from(packed); longer.writeUInt32LE(raw.length + 1, 4);
    await expect(bad(longer)).rejects.toThrow(/大きさ/);
    const crc = Buffer.from(packed); crc[8] ^= 1;
    await expect(bad(crc)).rejects.toThrow(/CRC-32/);
    // 中身を 1 バイト書き換えたら、Brotli の誤りか CRC-32 の食い違いで必ず失敗にする (違う中身を返さない)
    for (let i = 0; i < 200; i++) {
      const b = Buffer.from(packed); const at = 12 + ((i * 977) % (packed.length - 12)); b[at] ^= 1 << (i % 8);
      await expect(bad(b)).rejects.toThrow(/Brotli/);
    }
  });
  it('Node の Brotli で縮めたものを同じに広げる (品質・窓を変えても)', async () => {
    const raw = sample(1_000_000, 9);
    for (const q of [1, 5, 11]) for (const w of [10, 16, 24]) {
      const C = zlib.constants;
      const br = zlib.brotliCompressSync(raw, { params: { [C.BROTLI_PARAM_QUALITY]: q, [C.BROTLI_PARAM_LGWIN]: w } });
      const head = Buffer.alloc(12); head.write('QDBR', 0, 'latin1'); head.writeUInt32LE(raw.length, 4); head.writeUInt32LE(zlib.crc32(raw), 8);
      const out = await unpackGzipBase64(Buffer.concat([head, br]).toString('base64'));
      expect(Buffer.compare(Buffer.from(out), Buffer.from(raw))).toBe(0);
    }
  });
});
