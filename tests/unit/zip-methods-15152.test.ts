// 【追加 0.15152】ZIP の Deflate 以外の方式 (BZip2・LZMA・Zstandard・XZ・PPMd) の展開。見本は fixtures/zip-methods-make.py が作り ref/zip-methods-data.ts に入れる
import { describe, expect, test } from 'vitest';
import '../../src/common/sevenz';
import { ZipReader } from '../../src/common/zip';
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

describe.each(['bzip2', 'lzma', 'zstd', 'xz', 'ppmd'])('ZIP の %s', (name) => {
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
