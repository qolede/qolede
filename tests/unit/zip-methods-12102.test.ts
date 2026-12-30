// 【追加 0.12102】ZIP の Deflate 以外の方式 (BZip2・LZMA・Zstandard・XZ・PPMd) の展開。見本は fixtures/zip-methods-make.py が作り ref/zip-methods-data.ts に入れる
import { describe, expect, test } from 'vitest';
import '../../src/common/wasm/sevenz-pack';
import { ZipReader } from '../../src/common/archive/zip';
import * as data from './ref/zip-methods-data';

const at = (n: string) => Buffer.from((data as Record<string, string>)[n], 'base64');
const plain = at('plain');
const open = async (name: string, edit?: (b: Uint8Array) => void) => {
  const u8 = new Uint8Array(at(name));
  edit?.(u8);
  const buf = u8.buffer as ArrayBuffer;
  const [entry] = await ZipReader.listEntries(buf);
  return { buf, entry };
};

describe.each(['bzip2', 'lzma', 'zstd', 'xz', 'ppmd', 'zstd2', 'bzip22'])('ZIP の %s', (name) => {
  test('全体・先頭だけ・上限', async () => {
    const { buf, entry } = await open(name);
    expect(Buffer.from(await ZipReader.extract(buf, entry)).equals(plain)).toBe(true);
    expect(Buffer.from(await ZipReader.extract(buf, entry, 1000)).equals(plain.subarray(0, 1000))).toBe(true);
    await expect(ZipReader.extract(buf, entry, 0, 100)).rejects.toThrow(/大きすぎます/);
  });
  test('壊れたものは例外にし、次は読める', async () => {
    const good = await open(name);
    let seed = 7;
    const rnd = (n: number) => { seed = (seed * 48271) % 2147483647; return seed % n; };
    for (let i = 0; i < 150; i++) {
      const u8 = new Uint8Array(at(name));
      for (let j = rnd(4); j >= 0; j--) u8[30 + good.entry.name.length + rnd(good.entry.cSize)] ^= 1 << rnd(8);
      // 展開できて CRC まで合うのは、圧縮の流れの中で読まれないビットを変えたときだけ (中身は同じ)
      try { expect(Buffer.from(await ZipReader.extract(u8.buffer as ArrayBuffer, good.entry)).equals(plain)).toBe(true); }
      catch (e) { expect((e as Error).message).toMatch(/ZIP 書庫/); }
    }
    expect((await ZipReader.extract(good.buf, good.entry)).length).toBe(plain.length);
  }, 120000);
});

// 【追加 0.12181】塊が大きい方式 (BZip2 は 900 KB、Zstandard は 128 KB) でも、先頭だけを取り出せる (図面の属性の欄が使う)
test('先頭だけ読むとき、最初の塊がそろうだけの範囲を読む', async () => {
  let x = 1;
  const big = new Uint8Array(300000).map(() => (x = (x * 48271) % 2147483647) & 255);
  // Zstandard の無圧縮の塊 (128 KB まで) を並べる: 印・見出し (1 つの区切り・大きさ 4 バイト)・塊の見出し 3 バイト + 中身
  const out: number[] = [0x28, 0xB5, 0x2F, 0xFD, 0xA0, ...new Uint8Array(new Uint32Array([big.length]).buffer)];
  for (let p = 0; p < big.length; p += 131072) {
    const n = Math.min(131072, big.length - p), h = (p + n === big.length ? 1 : 0) | n << 3;
    out.push(h & 255, h >> 8 & 255, h >> 16 & 255);
    for (let i = 0; i < n; i++) out.push(big[p + i]);
  }
  const head = new Uint8Array(30);
  new DataView(head.buffer).setUint32(0, 0x04034b50, true);
  const blob = new Blob([head, new Uint8Array(out)]);
  const entry = { name: 'a.sfc', method: 93, cSize: out.length, uSize: big.length, lho: 0, encrypted: false };
  expect(await ZipReader.extractOfBlob(blob, entry)).toEqual(big);
  expect(await ZipReader.extractOfBlob(blob, entry, 4096)).toEqual(big.slice(0, 4096));
});
