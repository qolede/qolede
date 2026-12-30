// @vitest-environment happy-dom
// 【追加 0.650】0.642 の詳細広範囲追加レビュー (reports/コードレビュー_Qolédé0642_詳細広範囲追加_20261107.md) の X01・X02・X03。ZIP の共通の読み取り。
// 入力はレビューの台本 (reports/review-0642-expanded-check.cjs) と同じ形 (ABCDE の大きさの記録を偽る、上限 3 バイト、65,536 件の ZIP64)。
import { deflateRawSync } from 'node:zlib';
import { describe, expect, test } from 'vitest';
import { ZIP_ENTRIES } from '../../src/common/limits';
import { ZipReader } from '../../src/common/archive/zip';
import { crc32 } from '../../src/common/archive/crc32';
import { ZipDelivery } from '../../src/common/delivery/zip-delivery';

interface Ent { name: string; data: Buffer; method?: 0 | 8; uSize?: number; crc?: number; }
/** CRC と大きさの記録を変えられる小さな ZIP。zip64 なら ZIP64 の終端も書く */
function zip(entries: Ent[], zip64 = false) {
  const locals: Buffer[] = [], centrals: Buffer[] = [];
  let off = 0;
  for (const e of entries) {
    const nm = Buffer.from(e.name, 'utf8'), method = e.method ?? 8;
    const body = method === 0 ? e.data : deflateRawSync(e.data);
    const crc = e.crc ?? crc32(e.data), us = e.uSize ?? e.data.length;
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x800, 6); lh.writeUInt16LE(method, 8);
    lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(us, 22); lh.writeUInt16LE(nm.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(45, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x800, 8); ch.writeUInt16LE(method, 10);
    ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(us, 24); ch.writeUInt16LE(nm.length, 28); ch.writeUInt32LE(off, 42);
    locals.push(lh, nm, body); centrals.push(ch, nm); off += 30 + nm.length + body.length;
  }
  const cd = Buffer.concat(centrals), n = entries.length, parts = [...locals, cd];
  if (zip64) {
    const z = Buffer.alloc(56); z.writeUInt32LE(0x06064b50, 0); z.writeBigUInt64LE(44n, 4); z.writeUInt16LE(45, 12); z.writeUInt16LE(45, 14);
    z.writeBigUInt64LE(BigInt(n), 24); z.writeBigUInt64LE(BigInt(n), 32); z.writeBigUInt64LE(BigInt(cd.length), 40); z.writeBigUInt64LE(BigInt(off), 48);
    const loc = Buffer.alloc(20); loc.writeUInt32LE(0x07064b50, 0); loc.writeBigUInt64LE(BigInt(off + cd.length), 8); loc.writeUInt32LE(1, 16);
    parts.push(z, loc);
  }
  const eocd = Buffer.alloc(22); eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(zip64 ? 0xFFFF : n, 8); eocd.writeUInt16LE(zip64 ? 0xFFFF : n, 10); eocd.writeUInt32LE(cd.length, 12); eocd.writeUInt32LE(zip64 ? 0xFFFFFFFF : off, 16);
  parts.push(eocd);
  return Buffer.concat(parts);
}
const blob = (b: Buffer, name = 'a.zip') => new File([b as BlobPart], name);
const ab = (b: Buffer) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
const ABCDE = Buffer.from('ABCDE');
const one = async (b: Buffer, want = 0, maxBytes = 0) => {
  const f = blob(b), [e] = await ZipReader.listEntriesOfBlob(f);
  return Buffer.from(await ZipReader.extractOfBlob(f, e, want, maxBytes)).toString();
};

describe('X01 大きさの記録・CRC と合わない中身は、正しいものとして返さない', () => {
  test('正しい記録は今までどおり', async () => {
    expect(await one(zip([{ name: 'a.txt', data: ABCDE }]))).toBe('ABCDE');
    expect(await one(zip([{ name: 'e.txt', data: Buffer.alloc(0) }]))).toBe('');
  });
  test('記録が実際より小さい・大きい・CRC が違うものは壊れているとする', async () => {
    await expect(one(zip([{ name: 'a.txt', data: ABCDE, uSize: 3 }]))).rejects.toThrow('大きさが記録と合いません');
    await expect(one(zip([{ name: 'a.txt', data: ABCDE, uSize: 9 }]))).rejects.toThrow('大きさが記録と合いません');
    await expect(one(zip([{ name: 'a.txt', data: ABCDE, crc: 0x12345678 }]))).rejects.toThrow('CRC が合いません');
  });
  test('先頭だけ読む (want) のは今までどおり途中で止める', async () => {
    expect(await one(zip([{ name: 'a.txt', data: ABCDE, uSize: 3 }]), 2)).toBe('AB');
    expect(await one(zip([{ name: 'a.txt', data: ABCDE, method: 0 }]), 2)).toBe('AB');
  });
  test('納品 ZIP では、壊れた中身を開かずに「取り出せなかった」に数える', async () => {
    const r = await ZipDelivery.read(blob(zip([{ name: 'ok.txt', data: ABCDE }, { name: 'bad.txt', data: ABCDE, uSize: 3 }]), 'd.zip'));
    expect(r.files.map(f => f.name)).toEqual(['ok.txt']);
    expect(r.notes.join('/')).toMatch(/取り出せなかった 1 件/);
  });
});

describe('X02 無圧縮の中身にも大きさの上限が効く', () => {
  test('上限 3 バイトでは、無圧縮も Deflate も 5 バイトの中身を断る', async () => {
    for (const method of [0, 8] as const) {
      await expect(one(zip([{ name: 'a.txt', data: ABCDE, method }]), 0, 3)).rejects.toMatchObject({ tooLarge: true });
      expect(await one(zip([{ name: 'a.txt', data: ABCDE, method }]), 0, 5)).toBe('ABCDE');   // ちょうどは通す
    }
  });
  test('全体が手元にあるとき (extract) も同じ。無圧縮の大きさの記録の食い違いも断る', async () => {
    const b = zip([{ name: 'a.txt', data: ABCDE, method: 0 }]);
    const [e] = ZipReader.listEntries(ab(b));
    await expect(ZipReader.extract(ab(b), e, 0, 4)).rejects.toMatchObject({ tooLarge: true });
    const b2 = zip([{ name: 'a.txt', data: ABCDE, method: 0, uSize: 4 }]);
    await expect(ZipReader.extract(ab(b2), ZipReader.listEntries(ab(b2))[0])).rejects.toThrow('大きさが記録と合いません');
  });
});

describe('X03 目次の件数の上限を超えた分を知らせる', () => {
  const many = (n: number) => zip(Array.from({ length: n }, (_, i) => ({ name: String(i), data: Buffer.alloc(0) })), true);
  test('ZIP64 で上限 + 1 件: 上限まで読み、読まなかった件数を返す (Blob と ArrayBuffer の両方)', async () => {
    const b = many(ZIP_ENTRIES + 1);
    const es = await ZipReader.listEntriesOfBlob(blob(b));
    expect(es.length).toBe(ZIP_ENTRIES);
    expect(es.omitted).toBe(1);
    const es2 = ZipReader.listEntries(ab(b));
    expect(es2.length).toBe(ZIP_ENTRIES);
    expect(es2.omitted).toBe(1);
  }, 60000);
  test('上限ちょうどなら省かない', async () => {
    const es = await ZipReader.listEntriesOfBlob(blob(many(ZIP_ENTRIES)));
    expect(es.length).toBe(ZIP_ENTRIES);
    expect(es.omitted).toBeUndefined();
  }, 60000);
  test('納品 ZIP では省いた件数を知らせる', async () => {
    const r = await ZipDelivery.read(blob(many(ZIP_ENTRIES + 1), 'd.zip'));
    expect(r.notes).toContain('書庫の中身が ' + ZIP_ENTRIES.toLocaleString() + ' 件を超えるため、残り 1 件は開いていません');
  }, 120000);
});
