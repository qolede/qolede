// @vitest-environment happy-dom
// 【追加 0.9471】写真の Exif の読みを rust/kernels の exif.rs に移した 4 か所が、前の TypeScript (tests/unit/ref/exif-ts.ts に凍結) と
// 同じ結果になるかを、作った写真とそれを壊したもの (バイトの書き換え・切り詰め) で比べる。回数は KERNELS_FUZZ (既定 1500) の 4 倍。
//   Exif.fromJpeg・fromTiff (属性の欄など) / PhotoAuth.exifRaw (信憑性) / exifDateOfSeg (簡易整合確認の撮影日) / exifOrientOf (JPEG の予備の向き)
// 作る写真: II・MM、IFD0・Exif・GPS の IFD (位置が外・0・重なるものも)、知っている番号と知らない番号、型 1〜12・129 と知らない型、
// 数が 0・1・4・5・8・9・大きいもの、値の位置が外・切れ目のもの、ASCII・Shift_JIS・UTF-8・NUL の入った文字、露出時間の分母 0、
// 同じ番号が 2 度あるもの。JPEG は詰め物の FF・RST・長さの無い印・Exif でない APP1・Exif の前の SOS も。
import { describe, expect, test } from 'vitest';
import { Exif } from '../../src/app/formats/image/exif';
import { PhotoAuth } from '../../src/app/delivery/photo-auth';
import { exifDateOfSeg, exifOrientOf } from '../../src/common/wasm/exif-kernels';
import { jpegFacts } from '../../src/common/delivery/photo-check';
import { jpegKindOf } from '../../src/app/formats/image/jpeg-fallback';
import { ExifTs, exifDateTs, exifOrientTs, exifRawTs } from './ref/exif-ts';

const N = Number(process.env.KERNELS_FUZZ || 1500) * 4;
let seed = 9351;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
const pick = <T>(a: T[]) => a[rnd(a.length)];

const TAGS = [0x010F, 0x0110, 0x0112, 0x011A, 0x0128, 0x0131, 0x0132, 0x013B, 0x8298, 0x0100, 0x9003, 0x9004, 0x829A, 0x829D, 0x8827, 0x9204,
  0x920A, 0xA002, 0xA405, 0xA434, 0x010E, 0x9011, 0xA436, 0xA43C, 0x9291, 0x8769, 0x8825, 0x0001, 0x0002, 0x0003, 0x0004, 0x0005, 0x0006, 0x0012,
  0x001D, 0x1234, 0xFFFF, 0x0000];
const TYPES = [1, 2, 2, 2, 3, 3, 4, 5, 5, 7, 9, 10, 129, 129, 0, 6, 8, 11, 12, 13, 200];
const STRS: number[][] = [
  [...'2023:09:13 15:14:53'].map(c => c.charCodeAt(0)), [...'2023-09-13'].map(c => c.charCodeAt(0)), [...'0000:00:00 00:00:00'].map(c => c.charCodeAt(0)),
  [...'  Canon EOS  '].map(c => c.charCodeAt(0)), [0x93, 0xfa, 0x96, 0x7b, 0x8c, 0xea], [0xe6, 0x97, 0xa5, 0xe6, 0x9c, 0xac], [0xb1, 0xb2, 0xb3],
  [0x41, 0, 0x42], [], [0], [0x80, 0x81, 0xff, 0xa0], [0x20, 0x09, 0x0a], [...'2023:9:13'].map(c => c.charCodeAt(0)), [...'WGS-84'].map(c => c.charCodeAt(0)),
];

/** TIFF の頭からの Exif の塊を作る */
function makeTiff(): Uint8Array {
  const le = rnd(2) === 0;
  const size = 64 + rnd(600);
  const b = new Uint8Array(size);
  for (let i = 0; i < size; i++) b[i] = rnd(256);
  const w16 = (o: number, v: number) => { if (o + 2 > size) return; if (le) { b[o] = v & 255; b[o + 1] = v >> 8 & 255; } else { b[o] = v >> 8 & 255; b[o + 1] = v & 255; } };
  const w32 = (o: number, v: number) => { if (o + 4 > size) return; for (let k = 0; k < 4; k++) b[le ? o + k : o + 3 - k] = (v >>> (8 * k)) & 255; };
  b[0] = b[1] = le ? 0x49 : 0x4D;
  w16(2, rnd(20) ? 42 : rnd(65536));
  let free = 8;
  const ifds: number[] = [];
  const nIfd = 1 + rnd(3);
  // IFD の場所を先に決める (後で Exif・GPS の位置として指す)
  for (let k = 0; k < nIfd; k++) { ifds.push(free); free += 2 + 12 * (1 + rnd(8)) + 4; }
  w32(4, rnd(15) ? ifds[0] : pick([0, size, size - 1, 0xFFFFFFF0, 4]));
  for (const [n, at] of ifds.entries()) {
    const cnt = rnd(20) ? Math.min(1 + rnd(8), Math.floor((size - at - 2) / 12)) : pick([0, 0xFFFF, 200]);
    w16(at, cnt);
    for (let i = 0; i < Math.min(cnt, 8); i++) {
      const e = at + 2 + i * 12;
      const tag = n === 0 && i === 0 && rnd(2) ? 0x8769 : n === 0 && i === 1 && rnd(3) === 0 ? 0x8825 : rnd(4) === 0 ? pick([0x9003, 0x0112, 0x0131]) : pick(TAGS);
      const type = tag === 0x9003 && rnd(2) ? 2 : tag === 0x0112 && rnd(2) ? 3 : pick(TYPES);
      w16(e, tag); w16(e + 2, type);
      if (tag === 0x8769 || tag === 0x8825) { w32(e + 4, 1); w32(e + 8, rnd(6) ? (ifds.length > 1 && rnd(2) ? ifds[1] : pick(ifds)) : pick([0, size, 0xFFFFFFFF, 7, rnd(size)])); continue; }
      let num = pick([0, 1, 1, 2, 3, 4, 5, 8, 9, 10, 19, 20, 100, 0xFFFFFFFF]);
      let data: number[] | null = null;
      if (type === 2 || type === 129) { data = [...(tag === 0x9003 && rnd(2) ? pick(STRS.slice(0, 3)) : pick(STRS)), ...(rnd(2) ? [0] : [])]; num = rnd(8) ? data.length : num; }
      else if (tag === 0x0112 && rnd(2)) num = 1;
      w32(e + 4, num);
      const sz = ({ 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8, 129: 1 } as Record<number, number>)[type] || 1;
      if (sz * num > 4 || rnd(6) === 0) {
        const p = rnd(10) ? free : pick([size - 3, size + 10, 0xFFFFFFF0, rnd(size)]);
        w32(e + 8, p);
        if (data) { for (let k = 0; k < data.length && p + k < size; k++) b[p + k] = data[k]; }
        else if ((type === 5 || type === 10) && rnd(2) === 0) { for (let k = 0; k < Math.min(num, 8); k++) { w32(p + 8 * k, pick([0, 1, 2, 3, 5, 25, 35, 139, 0xFFFFFFFF, 0xFFFFFFFB, 0x80000000, rnd(1000)])); w32(p + 8 * k + 4, pick([0, 1, 2, 3, 10, 60, 250, 1000, 100000, 0xFFFFFFFE, 7])); } }
        if (p === free) free += Math.min(sz * num, 64);
      } else if (data) { for (let k = 0; k < Math.min(4, data.length); k++) b[e + 8 + k] = data[k]; }
      else if (tag === 0x0112) w16(e + 8, rnd(10));
    }
  }
  // 壊す
  if (rnd(3) === 0) for (let k = rnd(6); k > 0; k--) b[rnd(size)] = rnd(256);
  return rnd(5) === 0 ? b.subarray(0, rnd(size + 1)) : b;
}
const ascii = (s: string) => [...s].map(c => c.charCodeAt(0));
/** JPEG の頭 (Exif の APP1 を含むかもしれない) を作る */
function makeJpeg(tiff: Uint8Array): Uint8Array {
  const parts: number[] = [0xFF, 0xD8];
  const seg = (m: number, body: number[]) => { const n = body.length + 2; parts.push(0xFF, m, n >> 8 & 255, n & 255, ...body); };
  for (let k = rnd(4); k > 0; k--) {
    const c = rnd(7);
    if (c === 0) seg(0xE0, ascii('JFIF\0').concat([1, 2]));
    else if (c === 1) seg(0xE1, ascii('http://ns.adobe.com/xap/1.0/\0<x/>'));
    else if (c === 2) parts.push(0xFF, 0xFF, 0xFF);   // 詰め物
    else if (c === 3) parts.push(0xFF, pick([0x01, 0xD0, 0xD5]));
    else if (c === 4) seg(0xDB, [0, 1, 2]);
    else if (c === 5 && rnd(4) === 0) seg(0xDA, [0, 1]);
    else seg(0xE1, ascii('Exi'));
  }
  seg(0xE1, [...(rnd(15) ? ascii('Exif') : ascii('Exig')), 0, 0, ...tiff]);
  seg(0xC0, [8, 0, 16, 0, 16, 3]);
  parts.push(0xFF, 0xDA, 0, 2);
  const u = Uint8Array.from(parts);
  if (rnd(4) === 0) for (let k = rnd(4); k > 0; k--) u[rnd(u.length)] = rnd(256);
  return rnd(5) === 0 ? u.subarray(0, rnd(u.length + 1)) : u;
}
const buf = (u: Uint8Array) => u.slice().buffer;
const entries = (o: Record<string, unknown> | null) => o && Object.entries(o);
/** 写真の APP1 の区画 (「Exif\0\0」から) */
const app1Of = (tiff: Uint8Array) => Uint8Array.from([...(rnd(10) ? ascii('Exif') : ascii('Exif').reverse()), 0, 0, ...tiff].slice(0, rnd(8) ? undefined : rnd(tiff.length + 7)));

describe('kernels の exif (前の TypeScript と同じ結果)', () => {
  test(`Exif.fromTiff・fromJpeg ${N} 回`, () => {
    let read = 0;
    for (let i = 0; i < N; i++) {
      const t = makeTiff(), j = makeJpeg(t);
      const a = Exif.fromTiff(buf(t)), b = ExifTs.fromTiff(buf(t));
      expect(entries(a), 'tiff i=' + i).toEqual(entries(b));
      const c = Exif.fromJpeg(buf(j)), d = ExifTs.fromJpeg(buf(j));
      expect(entries(c), 'jpeg i=' + i).toEqual(entries(d));
      if (b && Object.keys(b).length) read++;
    }
    if (process.env.KERNELS_STATS) console.log("read", read);
    expect(read).toBeGreaterThan(N / 4);   // 読めたものが十分にある (壊しすぎていない)
  });
  test(`PhotoAuth.exifRaw ${N} 回`, () => {
    let read = 0;
    for (let i = 0; i < N; i++) {
      const segs: Uint8Array[] = [];
      for (let k = 1 + rnd(3); k > 0; k--) segs.push(rnd(4) ? app1Of(makeTiff()) : Uint8Array.from(ascii('http://ns.adobe.com/xap/1.0/\0')));
      const a = PhotoAuth.exifRaw(segs), b = exifRawTs(segs);
      expect(a, 'i=' + i).toEqual(b);
      if (b?.dto || b?.orient) read++;
    }
    if (process.env.KERNELS_STATS) console.log("raw", read);
    expect(read).toBeGreaterThan(N / 20);
  });
  test(`撮影日 (exifDateOfSeg・jpegFacts) と向き (exifOrientOf・jpegKindOf) ${N} 回`, () => {
    let dates = 0, orients = 0;
    for (let i = 0; i < N; i++) {
      const t = makeTiff(), s = app1Of(t);
      const d = exifDateTs(s);
      expect(exifDateOfSeg(s), 'date i=' + i).toBe(d);
      if (d) dates++;
      const o = exifOrientTs(t);
      expect(exifOrientOf(t), 'orient i=' + i).toBe(o);
      if (o) orients++;
      const j = makeJpeg(t);
      expect(jpegFacts(j)?.exifDate ?? 'x', 'facts i=' + i).toBeDefined();
      jpegKindOf(j);   // 投げないこと
    }
    if (process.env.KERNELS_STATS) console.log("dates", dates, "orients", orients);
    expect(dates).toBeGreaterThan(N / 100);
    expect(orients).toBeGreaterThan(N / 20);
  });
  test(`数の文字 (JS の toString と同じ桁・指数の書き方) ${N} 回`, () => {
    // 有理数 8 個の配列を「, 」でつないだ文字と、数 1 個の小数 4 桁の丸め、GPS の度の丸め
    for (let i = 0; i < N; i++) {
      const le = rnd(2) === 0, parts: number[] = [];
      const p16 = (v: number) => le ? parts.push(v & 255, v >> 8 & 255) : parts.push(v >> 8 & 255, v & 255);
      const p32 = (v: number) => { for (let k = 0; k < 4; k++) parts.push((v >>> (8 * (le ? k : 3 - k))) & 255); };
      const r32 = () => pick([rnd(0x10000) * 0x10000 + rnd(0x10000), rnd(100), 1, 0x7FFFFFFF, 0x80000000, 0xFFFFFFFF, 3 ** rnd(20)]) >>> 0;
      parts.push(...(le ? [0x49, 0x49] : [0x4D, 0x4D])); p16(42); p32(8);
      const n = 4, data = 8 + 2 + n * 12 + 4;
      p16(n);
      p16(0x010E); p16(pick([5, 10])); p32(8); p32(data);
      p16(0x011A); p16(pick([5, 10])); p32(1); p32(data + 64);
      p16(0x829D); p16(pick([5, 10])); p32(1); p32(data + 72);
      p16(0x8825); p16(4); p32(1); p32(data + 80);
      p32(0);
      for (let k = 0; k < 10; k++) { p32(r32()); p32(r32()); }
      // GPS: 緯度 (3 個)・高度 (1 個)・高度基準
      const g = parts.length;
      p16(3);
      p16(0x0002); p16(pick([5, 10])); p32(3); p32(g + 2 + 3 * 12 + 4);
      p16(0x0006); p16(pick([5, 10])); p32(1); p32(g + 2 + 3 * 12 + 4 + 24);
      p16(0x0005); p16(1); p32(1); parts.push(rnd(5), 0, 0, 0);
      p32(0);
      for (let k = 0; k < 4; k++) { p32(r32()); p32(r32()); }
      const t = Uint8Array.from(parts);
      expect(entries(Exif.fromTiff(buf(t))), 'i=' + i).toEqual(entries(ExifTs.fromTiff(buf(t))));
    }
  });
  test('ふつうの写真の Exif (II・MM、GPS つき)', () => {
    for (const le of [true, false]) {
      const parts: number[] = [];
      const p16 = (v: number) => le ? parts.push(v & 255, v >> 8) : parts.push(v >> 8, v & 255);
      const p32 = (v: number) => { for (let k = 0; k < 4; k++) parts.push((v >>> (8 * (le ? k : 3 - k))) & 255); };
      parts.push(...(le ? [0x49, 0x49] : [0x4D, 0x4D])); p16(42); p32(8);
      // IFD0: 機種 (ASCII 6)・向き 6・Exif・GPS
      p16(4);
      p16(0x0110); p16(2); p32(6); p32(8 + 2 + 4 * 12 + 4);
      p16(0x0112); p16(3); p32(1); p16(6); p16(0);
      p16(0x8769); p16(4); p32(1); p32(8 + 2 + 4 * 12 + 4 + 6);
      p16(0x8825); p16(4); p32(1); p32(8 + 2 + 4 * 12 + 4 + 6 + 2 + 2 * 12 + 4 + 20 + 8);
      p32(0);
      parts.push(...ascii('Model\0'));
      // Exif: 撮影日時 (20)・露出時間 1/250
      const ex = parts.length;
      p16(2);
      p16(0x9003); p16(2); p32(20); p32(ex + 2 + 2 * 12 + 4);
      p16(0x829A); p16(5); p32(1); p32(ex + 2 + 2 * 12 + 4 + 20);
      p32(0);
      parts.push(...ascii('2023:09:13 15:14:53\0'));
      p32(1); p32(250);
      // GPS: 緯度 N 35°30'0"
      const gp = parts.length;
      p16(2);
      p16(0x0001); p16(2); p32(2); parts.push(0x4E, 0, 0, 0);
      p16(0x0002); p16(5); p32(3); p32(gp + 2 + 2 * 12 + 4);
      p32(0);
      p32(35); p32(1); p32(30); p32(1); p32(0); p32(1);
      const t = Uint8Array.from(parts);
      const a = Exif.fromTiff(buf(t));
      expect(entries(a)).toEqual(entries(ExifTs.fromTiff(buf(t))));
      expect(a).toEqual({ '機種': 'Model', '向き(Orientation)': '時計回り90°', '撮影日時': '2023:09:13 15:14:53', '露出時間': '1/250 秒', 'GPS緯度': 'N 35.5°' });
      const s = Uint8Array.from([...ascii('Exif'), 0, 0, ...t]);
      expect(exifDateOfSeg(s)).toBe('2023-09-13');
      expect(exifOrientOf(t)).toBe(6);
      expect(PhotoAuth.exifRaw([s])).toEqual(exifRawTs([s]));
      expect(PhotoAuth.exifRaw([s])!.orient).toBe(6);
    }
  });
});
