// 【追加 0.9431】ESRI Shapefile の読み取りを rust/kernels (shp.rs) に移したもの (parse・read3d・recordZM・shxOffsets・shxMaxBytes・shpBaseType) が、
// 0.9430 までの TypeScript (tests/unit/ref/shp-ts.ts に凍結) と同じ結果を返すかを比べる。図形・規格に合わない所の数 (meta)・
// 知らせ (ParseWarn)・例外まで同じであること。ただし記録の外を読んだときの文は、前の英語の RangeError から日本語の文に変えた (OUT_OF_FILE)。回数は KERNELS_FUZZ (既定 1500)、種は KERNELS_SEED。
// KERNELS_SHP=フォルダー (; 区切り) で実物の .shp (同じ名前の .shx があれば索引も) を比べる (見本はリポジトリに入れない)。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { ShpReader, shpBaseType, shxMaxBytes, shxOffsets } from '../../src/cad-engine/geo/shapefile';
import * as Ref from './ref/shp-ts';
import { ParseWarn } from '../../src/cad-engine/common/model';
import { makeShp } from './shp-make';
import type { Pt, ShpRec } from './shp-make';

const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = Number(process.env.KERNELS_SEED || 9431) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: T[]): T => a[rnd(a.length)];

const TYPES = [0, 1, 3, 5, 8, 11, 13, 15, 18, 21, 23, 25, 28, 31];
const NUMS = [0, -0, 1.5, -3.25, 1e301, -1e301, NaN, Infinity, -Infinity, 1e-310, 123456.789, -1e39, -1e37];
const num = () => rnd(4) === 0 ? pick(NUMS) : (rnd(2000000) - 1000000) / 7;
const pt = (): Pt => [num(), num()];

/** 乱数の .shp (たまに壊す) */
function shpSample(): Uint8Array {
  const type = pick(TYPES);
  const recs: ShpRec[] = [];
  const nr = rnd(12);
  for (let i = 0; i < nr; i++) {
    if (rnd(8) === 0) { recs.push(null); continue; }
    if (type % 10 === 1) { recs.push(pt()); continue; }
    const parts: Pt[][] = [];
    const np = 1 + rnd(4);
    for (let k = 0; k < np; k++) {
      const n = rnd(7), pp: Pt[] = [];
      for (let q = 0; q < n; q++) pp.push(pt());
      if (pp.length > 2 && rnd(2)) pp.push([pp[0][0], pp[0][1]]);   // 閉じた輪
      parts.push(pp);
    }
    recs.push(parts);
  }
  let u8 = makeShp(type, recs);
  // Z・M・マルチパッチの値も乱数に (作り手は 0 のまま)
  const dv = new DataView(u8.buffer);
  if (rnd(2)) for (let o = 100; o + 8 <= u8.length; o += 8) if (rnd(3) === 0) dv.setFloat64(o, num(), true);
  const r = rnd(10);
  if (r === 0) u8 = u8.slice(0, rnd(u8.length + 1));   // 途中で切る
  else if (r <= 3) for (let k = rnd(6); k >= 0; k--) { const i = rnd(u8.length); u8[i] = rnd(256); }   // バイトを壊す
  else if (r === 4 && u8.length >= 140) { const o = 100 + 4 * rnd((u8.length - 100) / 4); dv.setInt32(Math.min(o, u8.length - 4), pick([-1, 0, 1, 2, 3, 0x7fffffff, -0x80000000, rnd(100)]), pick([true, false])); }   // 数を壊す
  else if (r === 5 && u8.length >= 100) dv.setInt32(24, pick([0, 49, 50, 51, rnd(1000), -5]), false);   // ファイルの長さ
  else if (r === 6 && u8.length >= 100) dv.setInt32(32, pick([...TYPES, 2, 99]), true);   // 見出しの種類
  return u8;
}
/** .shp に合わせた .shx (たまに壊す) */
function shxFor(shp: Uint8Array): Uint8Array | null {
  if (shp.length < 100 || rnd(4) === 0) return null;
  const s = new DataView(shp.buffer, shp.byteOffset, shp.byteLength);
  const offs: [number, number][] = [];
  for (let o = 100; o + 8 <= shp.length;) {
    const len = s.getInt32(o + 4, false) * 2;
    if (len < 4 || o + 8 + len > shp.length) break;
    offs.push([o, len]);
    o += 8 + len;
  }
  if (rnd(5) === 0 && offs.length) offs.pop();
  let x = new Uint8Array(100 + 8 * offs.length);
  const dv = new DataView(x.buffer);
  x.set(shp.subarray(0, 100));
  dv.setInt32(24, x.length / 2, false);
  offs.forEach(([o, l], i) => { dv.setInt32(100 + 8 * i, o / 2, false); dv.setInt32(104 + 8 * i, l / 2, false); });
  if (rnd(4) === 0) for (let k = rnd(4); k >= 0; k--) x[rnd(x.length)] = rnd(256);
  if (rnd(10) === 0) x = x.slice(0, rnd(x.length + 1));
  return x;
}

/** 記録の外を読んだときの知らせ・例外の文 (前の版は DataView の RangeError) */
const OUT_OF_FILE = 'ファイルの終わりを越えて読もうとした';
// 【変更 0.9601】ParseWarn.skip は範囲の外の RangeError を日本語の文にするので、それも部品の文に合わせる
const fixRange = (s: string) => s.replace('Offset is outside the bounds of the DataView', OUT_OF_FILE).replace('ファイルの範囲の外を読もうとしました (途中で切れているか、壊れています)', OUT_OF_FILE).replace(/^RangeError: /, 'Error: ');
/** 部品の版 (a) と前の TypeScript の版 (b) で f を呼び、結果・知らせ・例外を並べる */
function both<T>(f: (kernel: boolean) => T) {
  const run = (kernel: boolean) => {
    ParseWarn.reset();
    let r: T | null = null, err = '';
    try { r = f(kernel); } catch (e) { err = (e as Error).name + ': ' + (e as Error).message; }
    const warn = ParseWarn.snapshot();
    if (!kernel) { err = fixRange(err); warn.samples = warn.samples.map(fixRange); }
    return { r, err, warn };
  };
  return { a: run(true), b: run(false) };
}
function compareShp(shp: Uint8Array, shx: Uint8Array | null) {
  const buf = shp.slice().buffer, xb = shx ? shx.slice().buffer : null;
  const p = both(kernel => kernel ? ShpReader.parse(buf, 'a.shp', xb) : Ref.ShpReader.parse(buf, 'a.shp', xb));
  expect(p.a.err).toBe(p.b.err);
  expect(p.a.warn).toEqual(p.b.warn);
  if (p.a.r && p.b.r) {
    expect(p.a.r._shp).toEqual(p.b.r._shp);
    expect(p.a.r.entities().length).toBe(p.b.r.entities().length);
    expect(p.a.r.entities()).toEqual(p.b.r.entities());
    expect(p.a.r.layers()).toEqual(p.b.r.layers());
  }
  if (shx) {
    const dv = new DataView(buf);
    if (shp.length >= 36) expect(shxOffsets(dv, shx.slice().buffer)).toEqual(Ref.shxOffsets(dv, shx.slice().buffer));
  }
  const offsets = p.b.r?._shp?.offsets ?? null;
  for (const o of [null, offsets]) {
    const max = 1 + rnd(40);
    const k3 = both(kernel => kernel ? ShpReader.read3d(buf, max, o) : Ref.ShpReader.read3d(buf, max, o));
    expect(k3.a.err).toBe(k3.b.err);
    expect(k3.a.r).toEqual(k3.b.r);
  }
  if (offsets) {
    const dv = new DataView(buf);
    for (const o of [...offsets, 0, 100, shp.length - 12, shp.length - 3, 7]) {
      const z = both(kernel => kernel ? ShpReader.recordZM(dv, o) : Ref.ShpReader.recordZM(dv, o));
      expect(z.a.err).toBe(z.b.err);
      expect(z.a.r).toEqual(z.b.r);
    }
  }
}

describe('Shapefile の部品 (0.9431)', () => {
  test('種類・索引の大きさの上限は前と同じ', () => {
    for (let t = -40; t < 1100; t++) expect(shpBaseType(t)).toBe(Ref.shpBaseType(t));
    for (const b of [0, 1, 99, 100, 111, 112, 113, 128, 1e6, 123456789, 2 ** 40]) expect(shxMaxBytes(b)).toBe(Ref.shxMaxBytes(b));
  });
  test('乱数の .shp・.shx で TypeScript の版と同じ', () => {
    for (let i = 0; i < N; i++) {
      const shp = shpSample();
      compareShp(shp, shxFor(shp));
    }
  });
  test('頂点の数の上限で止まる所も同じ', () => {
    const big: Pt[][] = [Array.from({ length: 1000 }, (_, i) => [i, i] as Pt)];
    compareShp(makeShp(3, Array.from({ length: 30 }, () => big)), null);
    compareShp(makeShp(8, Array.from({ length: 30 }, () => big)), null);
  });
  const dirs = (process.env.KERNELS_SHP || '').split(';').filter(Boolean);
  test.skipIf(!dirs.length)('実物の .shp (KERNELS_SHP)', () => {
    let n = 0;
    const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : /\.shp$/i.test(e.name) ? [path.join(d, e.name)] : []);
    for (const f of dirs.flatMap(walk)) {
      const shp = new Uint8Array(fs.readFileSync(f));
      const sx = f.replace(/\.shp$/i, m => m === '.SHP' ? '.SHX' : '.shx');
      compareShp(shp, fs.existsSync(sx) ? new Uint8Array(fs.readFileSync(sx)) : null);
      n++;
    }
    console.log('実物の .shp ' + n + ' 個');
  });
});
