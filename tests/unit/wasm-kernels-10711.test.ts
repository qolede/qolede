// 【追加 0.10711】ZIP の書き出し (rust/kernels/src/zip_write.rs の zip_heads・zip_dos) を、0.10601 までの TypeScript
// (tests/unit/ref/zip-write-ts.ts。zipParts・dosDateTime・zipStored) と比べる。乱した項目 (名前の字・長さ (65,535 バイトを超えるものも)・
// 大きさ (2^32 を超えるもの・小数・負)・CRC (負・小数・NaN)・日時 (0・NaN・1980 年の前後・2107 年の後)) で、つないだバイトが同じかを見る。
// 回数は KERNELS_FUZZ (既定 3000)、種は KERNELS_SEED。
import { describe, expect, test } from 'vitest';
import { dosDateTime, zipParts, zipStored, type ZipWriteEntry } from '../../src/common/archive/write';
import * as Ref from './ref/zip-write-ts';

const FUZZ = Number(process.env.KERNELS_FUZZ || 3000);
let seed = Number(process.env.KERNELS_SEED || 10711) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: T[]): T => a[rnd(a.length)]!;
const NAMES = ['MYDATA/', 'PHOTO/PIC/P0000001.JPG', '写真', '😀', '\uD800', 'a', '', '/', 'é', '\u3000', 'INDEX_C.XML'];
function name(): string {
  if (!rnd(200)) return 'x'.repeat(65536 + rnd(10));
  let s = '';
  for (let i = rnd(6); i > 0; i--) s += pick(NAMES);
  return s;
}
const TIMES = [0, NaN, undefined, -1, 1, Date.UTC(1979, 11, 31, 23, 59, 59), Date.UTC(1980, 0, 1, 0, 0, 0), Date.UTC(2107, 11, 31, 23, 59, 59),
  Date.UTC(2108, 0, 1), 8.64e15, -8.64e15, 1e300];
function when(): number | undefined { return rnd(3) ? pick(TIMES) : rnd(2) ? Date.UTC(1975 + rnd(140), rnd(12), 1 + rnd(31), rnd(24), rnd(60), rnd(60)) + rnd(1000) : rnd(2 ** 31) * 2000; }
const SIZES = [0, 1, 0xFFFF, 0xFFFFFFFF, 2 ** 32, 2 ** 32 + 5, 2 ** 40 + 3, 1.5, 1e300];
function entry(): ZipWriteEntry {
  const crc = pick([rnd(2 ** 32), -rnd(2 ** 31), 0.5, NaN, 2 ** 32 + 7, -1]);
  if (rnd(3)) return { name: name(), data: Uint8Array.from({ length: rnd(40) }, () => rnd(256)), crc, mtime: when() };
  const size = pick(SIZES);
  return { name: name(), data: { size } as unknown as Blob, crc, mtime: when() };
}
/** 部品をつなぐ (中身は項目の番号の印にする) */
function flat(parts: (Uint8Array | Blob)[], es: ZipWriteEntry[]): number[] {
  const out: number[] = [];
  for (const p of parts) {
    const i = es.findIndex(e => e.data === p);
    if (i >= 0) out.push(-1 - i);
    else for (const b of p as Uint8Array) out.push(b);
  }
  return out;
}

describe('0.10711 ZIP の書き出し (Rust と前の TypeScript)', () => {
  test('乱した項目の zipParts', () => {
    for (let t = 0; t < FUZZ; t++) {
      const es = Array.from({ length: rnd(8) }, entry);
      expect(flat(zipParts(es), es), JSON.stringify(es.map(e => [e.name.slice(0, 20), e.crc, e.mtime]))).toEqual(flat(Ref.zipParts(es), es));
    }
  });
  test('件数が 65,535 を超えるとき (終わりの記録の件数は余り)', () => {
    const es = Array.from({ length: 65537 }, (_, i) => ({ name: String(i), data: new Uint8Array(0), crc: i }));
    expect(flat(zipParts(es), [])).toEqual(flat(Ref.zipParts(es), []));
  });
  test('dosDateTime と zipStored', () => {
    for (let t = 0; t < FUZZ; t++) {
      const w = when();
      expect(dosDateTime(w), String(w)).toEqual(Ref.dosDateTime(w));
    }
    for (let t = 0; t < 200; t++) {
      const fs = Array.from({ length: rnd(5) }, () => ({ name: name(), data: Uint8Array.from({ length: rnd(300) }, () => rnd(256)), mtime: when() }));
      expect(zipStored(fs)).toEqual(Ref.zipStored(fs));
    }
  });
});
