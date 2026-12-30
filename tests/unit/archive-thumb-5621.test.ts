// @vitest-environment happy-dom
// 【追加 0.5621】大きな LZH・7z の縮小画像にも中身の名前を出す。LZH は頭だけを順に読み (lzhHeads)、7z は末尾の目次だけを読む (sevenzHeadOnly・sevenzHeads)
import { describe, expect, it } from 'vitest';
import { lzhEntries, lzhHeads, sevenzHeads } from '../../src/common/archive/archive';
import '../../src/common/wasm/sevenz-pack';
import { sevenzHeadOnly, sevenzList } from '../../src/common/archive/sevenz';
import { buildLzh } from '../fixtures/lzh-make.mjs';

const ascii = (s: string) => Array.from(s, c => c.charCodeAt(0));
/** Shift_JIS のバイト列 (試験の見本の名前だけ) */
const SJ: Record<string, number[]> = {'測点.txt': [145, 170, 147, 95, 46, 116, 120, 116], '写真': [142, 202, 144, 94], '大きな.bin': [145, 229, 130, 171, 130, 200, 46, 98, 105, 110], '図面': [144, 125, 150, 202]};
const sj = (s: string) => SJ[s];
/** 読んだバイト数を数える Blob (slice で読んだ範囲の合計) */
function counted(b: Blob) {
  const c = { bytes: 0 };
  const wrap = (x: Blob): Blob => new Proxy(x, {
    get(t, k) {
      if (k === 'slice') return (s?: number, e?: number) => { const r = t.slice(s, e); c.bytes += r.size; return r; };
      if (k === 'arrayBuffer') return () => { c.bytes += t.size; return t.arrayBuffer(); };
      const v = Reflect.get(t, k); return typeof v === 'function' ? v.bind(t) : v;
    }
  });
  return { blob: wrap(b), c };
}
const big = (n: number) => { const u = new Uint8Array(n); for (let i = 0; i < n; i += 4096) u[i] = i & 255; return u; };

describe('LZH の頭だけ読む (lzhHeads)', () => {
  const entries = [
    { name: sj('測点.txt'), dir: sj('写真'), data: new TextEncoder().encode('abc'.repeat(100)), method: 'lh5', level: 0 },
    { name: sj('大きな.bin'), data: big(24 << 20), method: 'lh0', level: 1 },
    { name: sj('図面'), method: 'lhd', level: 2 },
    { name: ascii('b.txt'), dir: sj('図面'), data: big(3 << 20), method: 'lh0', level: 2 },
    { name: ascii('c.txt'), data: new Uint8Array(10), method: 'lh0', level: 3 }
  ];
  const lzh = buildLzh(entries);
  it('名前・フォルダの印・大きさが丸ごと読んだ目次と同じで、読むのは頭だけ', async () => {
    const full = lzhEntries(lzh);
    const { blob, c } = counted(new Blob([lzh as BlobPart]));
    const heads = await lzhHeads(blob);
    expect(heads.map(e => [e.name, !!e.dir, e.uSize])).toEqual(full.map(e => [e.name, !!e.dir, e.uSize]));
    expect(heads.map(e => e.name)).toEqual(['写真/測点.txt', '大きな.bin', '図面/', '図面/b.txt', 'c.txt']);
    expect(heads.broken).toBeUndefined();
    expect(c.bytes).toBeLessThan(2 << 20);   // 27 MB の書庫のうち頭の周りの塊だけ
  });
  it('自己解凍の書庫 (先頭が MZ)', async () => {
    const sfx = new Uint8Array(5000 + lzh.length); sfx[0] = 0x4d; sfx[1] = 0x5a; sfx.set(lzh, 5000);
    expect((await lzhHeads(new Blob([sfx as BlobPart]))).map(e => e.name)).toEqual(lzhEntries(sfx).map(e => e.name));
  });
  it('途中で切れた書庫は、読めた所まで (丸ごと読んだときと同じ broken)', async () => {
    const cut = lzh.subarray(0, lzh.length - 2000);
    const full = lzhEntries(cut), heads = await lzhHeads(new Blob([cut as BlobPart]));
    expect(heads.map(e => e.name)).toEqual(full.map(e => e.name));
    expect(heads.broken).toBe(full.broken);
    expect(heads.broken).toBe(1);
  });
  it('頭の検査値が壊れていれば、そこから後ろは読まない', async () => {
    const bad = lzh.slice(); bad[1] ^= 0xff;
    const heads = await lzhHeads(new Blob([bad as BlobPart]));
    expect(heads.length).toBe(0);
    expect(heads.broken).toBe(1);
  });
  it('止めたら (stale) 読むのをやめる', async () => {
    expect((await lzhHeads(new Blob([lzh as BlobPart]), () => true)).length).toBe(0);
  });
});

// 7-Zip 23.01 で作った小さな書庫 (LZMA2・ソリッド、目次も LZMA で詰めてある): a.txt・empty.dat・写真/測点.txt (sevenz-1193 と同じ)
const SMALL = Uint8Array.from(Buffer.from('N3q8ryccAAS8o1LCvwAAAAAAAAAiAAAAAAAAAPaWFszgBYAANV0ANBlJ7o3pBhLsgZ0eVoLqlnxRsXLOly9T60kNCHgCG8P9ZY+lrsDq1oHswaHgczWCEV1e+QAAAACBMweuD9HFlIygkKB3XsVAGJ/h+Lz+FWdO7vH+MwnU+pOcbOcrA9Yteb75mSOUK3YUFppSagVFA9SHT6fwXNxV2a+jxfbUTBP/f2R16ki+uV+be4HobeGS/GY8VNU46EDPlybyEbQChDEgEWDkoYzs4j4P43+JrVWwFVNoHAAAABcGPQEJgIIABwsBAAEjAwEBBV0AEAAADIC2CgGhw78nAAA=', 'base64'));

describe('7z の目次だけ読む (sevenzHeadOnly・sevenzHeads)', () => {
  it('目次だけの小さな書庫から、丸ごと読んだときと同じ目次', async () => {
    const { blob, c } = counted(new Blob([SMALL as BlobPart]));
    const h = await sevenzHeadOnly(blob, 1 << 20);
    expect(h).not.toBeNull();
    expect(h!.length).toBeLessThan(SMALL.length);   // 中身の詰めたデータ (0xBF バイト) は含めない
    expect(c.bytes).toBeLessThan(SMALL.length);
    expect(await sevenzList(h!)).toEqual(await sevenzList(SMALL));
  });
  it('sevenzHeads は名前とフォルダの印 (フォルダは末尾に /)', async () => {
    const r = await sevenzHeads(new Blob([SMALL as BlobPart]), 0);
    expect(r!.map(e => e.name).sort()).toEqual(['a.txt', 'empty.dat', '写真/', '写真/測点.txt']);
    expect(r!.find(e => e.name === '写真/')!.dir).toBe(true);
  });
  it('目次の検査値が合わなければ組み立てない。小さければ丸ごと読み、大きければ null (アイコン)', async () => {
    const bad = SMALL.slice(); bad[28] ^= 1;   // 目次の CRC
    expect(await sevenzHeadOnly(new Blob([bad as BlobPart]), 1 << 20)).toBeNull();
    await expect(sevenzHeads(new Blob([bad as BlobPart]), 1 << 20)).rejects.toThrow();   // 小さければ丸ごと部品に渡し、部品が壊れていると断る
    expect(await sevenzHeads(new Blob([bad as BlobPart]), 0)).toBeNull();
  });
  it('目次の場所が書庫の外を指していれば null', async () => {
    const bad = SMALL.slice(); bad[12] = 0xff; bad[13] = 0xff; bad[14] = 0xff;
    expect(await sevenzHeadOnly(new Blob([bad as BlobPart]), 1 << 20)).toBeNull();
    expect(await sevenzHeads(new Blob([bad as BlobPart]), 0)).toBeNull();
  });
  it('7z でないもの・短いもの', async () => {
    expect(await sevenzHeadOnly(new Blob([new Uint8Array(10)]), 1 << 20)).toBeNull();
    expect(await sevenzHeadOnly(new Blob([new Uint8Array(100)]), 1 << 20)).toBeNull();
  });
});
