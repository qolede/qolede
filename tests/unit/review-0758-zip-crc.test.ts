// 【追加 0.819】0.758 のレビューの ZIP ゼロ CRC。記録の CRC が 0 でも中身の CRC を確かめ、合わなければ開くのを続けて知らせる
// (作者の判断)。0 以外で合わないときは今までどおり壊れているとする。CRC-32 が本当に 0 になる中身はレビューと同じ [157,10,217,109]
import { afterEach, describe, expect, test } from 'vitest';
import { ZipReader } from '../../src/common/archive/zip';
import { crc32 } from '../../src/common/archive/crc32';
// @ts-ignore 試験用の書庫を作る道具 (.mjs)
import { buildZip } from '../fixtures/zip-make.mjs';

/** 1 件の書庫を作り、局所ヘッダーと中央ディレクトリの CRC を crc に書き換える */
function zipWithCrc(data: Buffer, crc: number, method: 0 | 8 = 0) {
  const z: Buffer = buildZip([{ name: 'a.bin', data, method }]);
  z.writeUInt32LE(crc >>> 0, 14);
  const cd = z.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  z.writeUInt32LE(crc >>> 0, cd + 16);
  return z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength) as ArrayBuffer;
}
const ZERO = Buffer.from([157, 10, 217, 109]);   // CRC-32 が 0
const BROKEN = Buffer.from([156, 10, 217, 109]); // 先頭 1 バイトだけ違う

describe('ZIP の記録の CRC が 0', () => {
  const seen: string[] = [];
  afterEach(() => { ZipReader.onCrcZero = null; seen.length = 0; });
  test('中身の CRC が本当に 0 なら、何も知らせずに返す', async () => {
    expect(crc32(ZERO)).toBe(0);
    ZipReader.onCrcZero = n => seen.push(n);
    for (const m of [0, 8] as const) {
      const ab = zipWithCrc(ZERO, 0, m);
      const e = ZipReader.listEntries(ab)[0];
      expect(Array.from(await ZipReader.extract(ab, e))).toEqual(Array.from(ZERO));
    }
    expect(seen).toEqual([]);
  });
  test('CRC が 0 と記録され中身と合わなければ、開くのは続けて知らせる (無圧縮・Deflate)', async () => {
    ZipReader.onCrcZero = n => seen.push(n);
    for (const m of [0, 8] as const) {
      const ab = zipWithCrc(BROKEN, 0, m);
      const e = ZipReader.listEntries(ab)[0];
      expect(Array.from(await ZipReader.extract(ab, e))).toEqual(Array.from(BROKEN));
    }
    expect(seen).toEqual(['a.bin', 'a.bin']);
    expect(ZipReader.crcZeroText('a.bin')).toBe('ZIP 書庫の「a.bin」は CRC が 0 と記録され、中身と合いません (壊れているかもしれません)');
  });
  test('0 以外の CRC で合わなければ、今までどおり壊れているとする', async () => {
    const ab = zipWithCrc(BROKEN, crc32(ZERO) ^ 0x12345678);
    const e = ZipReader.listEntries(ab)[0];
    await expect(ZipReader.extract(ab, e)).rejects.toThrow('CRC が合いません');
  });
  test('試験用の書庫の作り手は本当の CRC を書く', () => {
    const ab = buildZip([{ name: 'x.txt', data: Buffer.from('hello') }]);
    const z = new Uint8Array(ab.buffer, ab.byteOffset, ab.byteLength);
    const e = ZipReader.listEntries(z.slice().buffer)[0];
    expect(e.crc).toBe(crc32(Buffer.from('hello')));
  });
});
