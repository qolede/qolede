// @vitest-environment happy-dom
// 【追加 0.692】0.653 のレビュー (reports/コードレビュー_Qolédé0653_…_20261108.md) の X45・X46・X49。ZIP の名前の文字コード・終端・更新日時。
// 入力はレビューの台本 (reports/review-0653-cp437-name-check.cjs・zip-eocd-comment-check.cjs・zip-entry-times-check.cjs) と同じ形。
import { deflateRawSync } from 'node:zlib';
import { describe, expect, test } from 'vitest';
import { ZipReader } from '../../src/common/archive/zip';
import { cp437 } from '../../src/common/text/encoding';   // 【変更 0.9972】common/zip から
import { crc32 } from '../../src/common/archive/crc32';
import { ZipDelivery } from '../../src/common/delivery/zip-delivery';

interface Ent { name: Buffer | string; data?: string; utf8?: boolean; extra?: Buffer; time?: number; date?: number; }
/** 名前の印・拡張フィールド・DOS の日時を決められる小さな ZIP。comment は書庫のコメント */
function zip(entries: Ent[], comment = Buffer.alloc(0)) {
  const locals: Buffer[] = [], centrals: Buffer[] = [];
  let off = 0;
  for (const e of entries) {
    const nm = Buffer.isBuffer(e.name) ? e.name : Buffer.from(e.name, 'utf8'), d = Buffer.from(e.data ?? 'x'), body = deflateRawSync(d), ex = e.extra ?? Buffer.alloc(0);
    const flags = e.utf8 ? 0x800 : 0;
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(flags, 6); lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(crc32(d), 14); lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(d.length, 22); lh.writeUInt16LE(nm.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(flags, 8); ch.writeUInt16LE(8, 10);
    ch.writeUInt16LE(e.time ?? 0, 12); ch.writeUInt16LE(e.date ?? 0, 14);
    ch.writeUInt32LE(crc32(d), 16); ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(d.length, 24); ch.writeUInt16LE(nm.length, 28); ch.writeUInt16LE(ex.length, 30); ch.writeUInt32LE(off, 42);
    locals.push(lh, nm, body); centrals.push(ch, nm, ex); off += 30 + nm.length + body.length;
  }
  const cd = Buffer.concat(centrals), eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(entries.length, 8); eocd.writeUInt16LE(entries.length, 10); eocd.writeUInt32LE(cd.length, 12); eocd.writeUInt32LE(off, 16); eocd.writeUInt16LE(comment.length, 20);
  return Buffer.concat([...locals, cd, eocd, comment]);
}
const file = (b: Buffer, name = 'archive.zip', lastModified = Date.UTC(2026, 10, 1)) => new File([b as BlobPart], name, { lastModified });
const names = async (b: Buffer) => (await ZipReader.listEntriesOfBlob(file(b))).map(e => e.name);

describe('X45 UTF-8 の印の無い名前の文字コード', () => {
  const cafe = Buffer.from([0x63, 0x61, 0x66, 0x82, 0x2e, 0x74, 0x78, 0x74]), cafa = Buffer.from([0x63, 0x61, 0x66, 0x83, 0x2e, 0x74, 0x78, 0x74]);
  test('Shift_JIS として読めない名前があれば、書庫ごと CP437 で読む', async () => {
    expect(await names(zip([{ name: cafe }]))).toEqual(['café.txt']);
    expect(await names(zip([{ name: cafe }, { name: cafa }]))).toEqual(['café.txt', 'cafâ.txt']);
  });
  test('別の名前が化けてぶつかり、片方を開かないことが無い', async () => {
    const r = await ZipDelivery.read(file(zip([{ name: cafe, data: 'first' }, { name: cafa, data: 'second' }]), 'dual.zip'));
    expect(r.files.map(f => f.customPath)).toEqual(['dual/café.txt', 'dual/cafâ.txt']);
    expect(r.notes).toEqual([]);
  });
  test('日本語 Windows の Shift_JIS の名前は今までどおり', async () => {
    const sj = Buffer.from([0x8e, 0xca, 0x90, 0x5e, 0x2e, 0x6a, 0x70, 0x67]);   // 写真.jpg
    expect(await names(zip([{ name: sj }, { name: 'a.txt' }]))).toEqual(['写真.jpg', 'a.txt']);
  });
  test('UTF-8 の印・Info-ZIP の Unicode Path (名前の CRC が合うもの) はそれを使う', async () => {
    expect(await names(zip([{ name: 'café.txt', utf8: true }]))).toEqual(['café.txt']);
    const up = (raw: Buffer, s: string, crc = crc32(raw)) => {
      const u = Buffer.from(s, 'utf8'), b = Buffer.alloc(9 + u.length);
      b.writeUInt16LE(0x7075, 0); b.writeUInt16LE(5 + u.length, 2); b.writeUInt8(1, 4); b.writeUInt32LE(crc, 5); u.copy(b, 9);
      return b;
    };
    const raw = Buffer.from([0x3f, 0x2e, 0x74, 0x78, 0x74]);   // 「?.txt」(元の環境で表せなかった名前)
    expect(await names(zip([{ name: raw, extra: up(raw, 'ガ.txt') }]))).toEqual(['ガ.txt']);
    expect(await names(zip([{ name: raw, extra: up(raw, 'ガ.txt', 1) }]))).toEqual(['?.txt']);   // CRC が合わなければ使わない
  });
  test('cp437 の表', () => {
    expect(cp437(Uint8Array.from([0x41, 0x80, 0x82, 0xe1, 0xff]))).toBe('AÇéß ');
  });
});

describe('X46 書庫のコメントの中の偽の終端', () => {
  const base = () => zip([{ name: 'notes.txt', data: 'contents' }]);
  test('コメントに終端の印があっても、ファイルの終わりで長さが合う終端を採る', async () => {
    const fake = Buffer.concat([Buffer.from([0x50, 0x4b, 0x05, 0x06]), Buffer.alloc(21)]);
    expect(await names(zip([{ name: 'notes.txt', data: 'contents' }], fake))).toEqual(['notes.txt']);
    const fakeA = Buffer.concat([Buffer.from([0x50, 0x4b, 0x05, 0x06]), Buffer.alloc(21, 0x41)]);
    expect(await names(zip([{ name: 'notes.txt', data: 'contents' }], fakeA))).toEqual(['notes.txt']);
    expect(ZipReader.listEntries((b => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer)(zip([{ name: 'notes.txt' }], fake))).map(e => e.name)).toEqual(['notes.txt']);
  });
  test('コメントなし・普通のコメントは今までどおり', async () => {
    expect(await names(base())).toEqual(['notes.txt']);
    expect(await names(zip([{ name: 'notes.txt' }], Buffer.from('comment')))).toEqual(['notes.txt']);
  });
});

describe('X49 中身ごとの更新日時', () => {
  const dos = (y: number, mo: number, d: number, h: number, mi: number, s: number) => ({ date: ((y - 1980) << 9) | (mo << 5) | d, time: (h << 11) | (mi << 5) | (s / 2) });
  test('DOS の日時を中身ごとに付ける (この PC の時刻として読む)', async () => {
    const r = await ZipDelivery.read(file(zip([{ name: 'a.txt', ...dos(2000, 1, 2, 3, 4, 6) }, { name: 'b.txt', ...dos(2020, 5, 6, 7, 8, 10) }])));
    expect(r.files.map(f => f.lastModified)).toEqual([new Date(2000, 0, 2, 3, 4, 6).getTime(), new Date(2020, 4, 6, 7, 8, 10).getTime()]);
  });
  test('拡張の時刻 (UTC) があればそれを使い、日時が無い・壊れていれば書庫の日時', async () => {
    const ut = Buffer.alloc(9); ut.writeUInt16LE(0x5455, 0); ut.writeUInt16LE(5, 2); ut.writeUInt8(1, 4); ut.writeUInt32LE(Date.UTC(2010, 0, 1) / 1000, 5);
    const r = await ZipDelivery.read(file(zip([{ name: 'a.txt', extra: ut, ...dos(2000, 1, 2, 3, 4, 6) }, { name: 'b.txt' }, { name: 'c.txt', date: (20 << 9) | (13 << 5) | 1 }])));
    expect(r.files.map(f => f.lastModified)).toEqual([Date.UTC(2010, 0, 1), Date.UTC(2026, 10, 1), Date.UTC(2026, 10, 1)]);
  });
});
