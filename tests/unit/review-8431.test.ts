// @vitest-environment happy-dom
// 【追加 0.8431】誤り・安定のレビュー 16 巡目の 3 回目の試験。
//   S1 1 件も読めず頭から壊れた (0 バイト・でたらめな) LZH・tar・tar.gz と、頭が gzip でない .gz は、目次を作らず FormatError にする
//      (0.8421 までは「ファイル 0 件」・でたらめな .gz は「ファイル 1 件 (展開すると 3.77 GB)」と出た)。空の書庫は今までどおり 0 件
//   S2 記述の無い IFC (IfcView) は Chrome で確かめた (手元の review-8311/コードレビュー_8431_採否一覧.md)
import { describe, expect, it } from 'vitest';
import zlib from 'node:zlib';
import { forgetArchiveList, listArchive, readDeliveryArchive } from '../../src/common/archive/archive';
import { FormatError } from '../../src/common/errors';
// @ts-expect-error 試験の道具 (JavaScript)
import { buildLzh, buildTar } from '../fixtures/lzh-make.mjs';

const fileOf = (b: Uint8Array, name: string) => new File([b as BlobPart], name, { lastModified: 1 });
let seed = 3;
const junk = (n: number) => Uint8Array.from({ length: n }, () => { seed = (seed * 1103515245 + 12345) >>> 0; return (seed >>> 16) & 255 || 1; });
const B = (s: string) => new TextEncoder().encode(s);

describe('S1 壊れた書庫は断る', () => {
  for (const [kind, ext] of [['lzh', 'lzh'], ['tar', 'tar'], ['tgz', 'tgz'], ['gz', 'gz']] as const) {
    it(ext + ': 0 バイト・でたらめは FormatError', async () => {
      for (const b of [new Uint8Array(0), junk(777)]) {
        forgetArchiveList();
        await expect(listArchive(fileOf(b, 'x.' + ext), kind)).rejects.toBeInstanceOf(FormatError);
      }
    });
  }
  it('中身が tar でない .tgz も断り、成果品として開くときは前と同じ案内', async () => {
    const gz = zlib.gzipSync(B('ただの文字。'.repeat(100)));
    forgetArchiveList();
    await expect(listArchive(fileOf(gz, 'x.tgz'), 'tgz')).rejects.toThrow(/tar 書庫ではありません/);
    forgetArchiveList();
    await expect(readDeliveryArchive(fileOf(gz, 'memo.gz'))).rejects.toThrow(/tar 書庫ではないため、成果品として開けません/);
  });
  it('空の書庫 (0 の区画だけの tar・終わりの印だけの LZH) と正しい書庫は今までどおり', async () => {
    forgetArchiveList();
    expect((await listArchive(fileOf(new Uint8Array(10240), 'e.tar'), 'tar')).length).toBe(0);
    forgetArchiveList();
    expect((await listArchive(fileOf(new Uint8Array(1), 'e.lzh'), 'lzh')).length).toBe(0);
    forgetArchiveList();
    expect((await listArchive(fileOf(buildTar([{ name: 'a.txt', data: B('hello') }]), 'a.tar'), 'tar')).map(e => e.name)).toEqual(['a.txt']);
    forgetArchiveList();
    expect((await listArchive(fileOf(buildLzh([{ name: [...B('a.txt')], data: B('hello') }]), 'a.lzh'), 'lzh')).map(e => e.name)).toEqual(['a.txt']);
    forgetArchiveList();
    expect((await listArchive(fileOf(new Uint8Array(zlib.gzipSync(B('hello'))), 'a.gz'), 'gz')).length).toBe(1);
  });
});
