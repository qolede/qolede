// 【追加 0.10975】点群の LAS・LAZ の見出し (rust/kernels の pts_head.rs: las_head・las_cs・las_evlr・las_evlr_cs・las_col_scale・las_notes) が、
// 0.10974 の TypeScript (tests/unit/ref/points-10975/point-read.ts の lasHeader・lasCs・lasEvlrCs・lasNotes・colScaleOf) と同じ点群・座標系・知らせ・例外を
// 作るかを比べる。乱数の LAS (版 1.0〜1.5、点形式 0〜12 と 1 点のバイト、VLR (GeoKey・WKT・変換の WKT・laszip・COPC・ほかの名前・切れたもの)、
// LAS 1.4 の EVLR の座標系、LAS 1.5 の GPS 時刻と Global Encoding、8/16 ビットの色、点の数の食い違い、切れたファイル) を KERNELS_FUZZ 個
// (既定 1500、種 KERNELS_SEED)。一覧の縮小画像 (sampleLas) も比べる。実物は KERNELS_LAZ (; で区切ったフォルダー。.las・.laz)
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { PointRead, lasNotes, sampleLas } from '../../src/app/formats/points/point-read';
import * as Ref from './ref/points-10975/point-read';

(globalThis as unknown as { window: unknown }).window = globalThis;
const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = Number(process.env.KERNELS_SEED || 10975) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: T[]): T => a[rnd(a.length)];
const hex = (a: ArrayBufferView | null) => a ? crypto.createHash('sha256').update(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)).digest('hex') : 'null';
const num = (v: number) => Object.is(v, -0) ? '-0' : String(v);
type PS = Awaited<ReturnType<typeof PointRead.read>>;
function fp(ps: PS): string {
  if (!ps) return 'null';
  return JSON.stringify({ n: ps.n, total: ps.total, pos: hex(ps.pos), col: hex(ps.col), inten: hex(ps.inten), cls: hex(ps.cls),
    org: ps.org.map(num), min: ps.min.map(num), max: ps.max.map(num), format: ps.format, notes: ps.notes, cs: ps.cs ?? null });
}
const run = async (h: () => Promise<PS>) => { try { return fp(await h()); } catch (e) { return 'ERR ' + (e as Error).constructor.name + ': ' + (e as Error).message; } };

const POINT_LEN = [20, 28, 26, 34, 57, 63, 30, 36, 38, 59, 67, 20, 30];
const RGB_AT: Record<number, number> = { 2: 20, 3: 28, 5: 28, 7: 30, 8: 30, 10: 30 };
const str = (u: Uint8Array, at: number, s: string, max: number) => { for (let i = 0; i < Math.min(s.length, max); i++) u[at + i] = s.charCodeAt(i) & 255; };
function geoKeys(): Uint8Array {
  const n = rnd(5), b = new Uint8Array(8 + n * 8 + (rnd(4) === 0 ? -4 : 0) + 4), dv = new DataView(b.buffer);
  dv.setUint16(0, 1, true); dv.setUint16(6, rnd(6) === 0 ? n + 3 : n, true);
  for (let i = 0; i < n && 8 + i * 8 + 8 <= b.length; i++) {
    const o = 8 + i * 8;
    dv.setUint16(o, pick([3072, 3072, 1024, 2048]), true); dv.setUint16(o + 2, pick([0, 0, 34736]), true);
    dv.setUint16(o + 6, pick([6677, 2451, 0, 32767, 40000, 32766, 1]), true);
  }
  return b;
}
const wkt = () => { const s = pick(['PROJCS["JGD2011 / Japan Plane Rectangular CS IX"]', 'GEOGCS["WGS 84"]', '', 'x'.repeat(rnd(5000)), 'PROJCS["a\u00e9\u00ff"]\u0000tail']); const u = new Uint8Array(s.length + rnd(3)); str(u, 0, s, s.length); return u; };
function vlr(): [string, number, Uint8Array] {
  switch (rnd(8)) {
    case 0: case 1: return ['LASF_Projection', 34735, geoKeys()];
    case 2: return ['LASF_Projection', 2112, wkt()];
    case 3: return ['LASF_Projection', 2111, wkt()];
    case 4: return [pick(['copc', 'copc ']), 1, new Uint8Array(pick([56, 160, 40]))];
    case 5: return [pick(['LASF_Spec', 'liblas', 'LASF_Projection\u00ff', 'LASF_ProjectionXX']), rnd(70000) & 65535, wkt()];
    case 6: return ['LASF_Projection', pick([2112, 34735]), new Uint8Array(rnd(10))];
    default: return [rnd(10) === 0 ? 'laszip encoded' : 'other', 22204, new Uint8Array(rnd(40))];
  }
}
function makeLas(): Uint8Array {
  const minor = pick([0, 1, 2, 3, 4, 4, 5, 5]), major = rnd(25) === 0 ? 2 : 1;
  const pdrf = rnd(12) === 0 ? pick([11, 12, 63]) : rnd(11);
  const recLen = (POINT_LEN[pdrf] ?? 20) + pick([0, 0, 0, 3, -1]);
  const hs = minor >= 5 ? pick([393, 375]) : minor >= 4 ? 375 : pick([227, 227, 235]);
  const vl = Array.from({ length: rnd(5) }, vlr);
  const vlBytes = vl.reduce((a, v) => a + 54 + v[2].length, 0);
  const n = pick([0, 1, 2, 5, 40, 300]);
  const evs = minor >= 4 && rnd(2) ? Array.from({ length: 1 + rnd(3) }, vlr) : [];
  const evBytes = evs.reduce((a, v) => a + 60 + v[2].length, 0);
  const dataOff = hs + vlBytes + (rnd(10) === 0 ? rnd(40) : 0);
  const total = dataOff + n * Math.max(1, recLen) + evBytes;
  const u = new Uint8Array(total), dv = new DataView(u.buffer);
  for (let i = 0; i < total; i++) u[i] = rnd(4) === 0 ? rnd(256) : 0;
  str(u, 0, rnd(40) === 0 ? 'LASX' : 'LASF', 4);
  dv.setUint16(6, rnd(128), true);
  u[24] = major; u[25] = minor; str(u, 26, pick(['', 'Qsys', 'a'.repeat(40), 'TLS\u00b0']), 32);
  dv.setUint16(94, hs, true); dv.setUint32(96, dataOff, true); dv.setUint32(100, vl.length + (rnd(8) === 0 ? 2 : 0), true);
  u[104] = pdrf | (rnd(4) === 0 ? 0x80 : 0); dv.setUint16(105, Math.max(0, recLen), true); dv.setUint32(107, rnd(5) === 0 ? n + rnd(5) : rnd(8) === 0 ? 0 : n, true);
  [1e-3, 1e-2, 1].forEach((v, i) => dv.setFloat64(131 + i * 8, v, true)); [0, -45000.5, 10].forEach((v, i) => dv.setFloat64(155 + i * 8, v, true));
  const k = rnd(3);
  if (k === 0) [[179, 1e9], [187, -1e9], [195, 1e9], [203, -1e9], [211, 1e9], [219, -1e9]].forEach(([a, v]) => dv.setFloat64(a, v, true));
  else if (k === 1) for (let a = 179; a < 227; a += 8) dv.setFloat64(a, (rnd(2000) - 1000) * 37.5, true);
  if (hs >= 375) {
    dv.setBigUint64(247, BigInt(rnd(4) === 0 ? n + rnd(1000) : rnd(4) === 0 ? 0 : n), true);
    dv.setBigUint64(235, BigInt(evs.length ? (rnd(10) === 0 ? rnd(total) : dataOff + n * recLen) : rnd(3) === 0 ? rnd(total * 2) : 0), true);
    dv.setUint32(243, evs.length ? evs.length + (rnd(6) === 0 ? 3 : 0) : rnd(4) === 0 ? 1 : 0, true);
  }
  if (hs >= 393) {
    const t0 = pick([0, 1e8, 4e8, 1.3e9 - 1e9, -1e9, 1e30, NaN, 5e8]);
    dv.setFloat64(383, t0, true); dv.setFloat64(375, t0 + pick([0, 10, 3600 * 24 * 400, -5]), true);
    dv.setUint16(391, rnd(4) === 0 ? rnd(65536) : pick([1000, 1300, 1400]), true);
    dv.setUint16(6, pick([0, 1, 0x11, 0x51, 0x41, 0x10]), true);
  }
  let at = hs;
  for (const [user, id, body] of vl) { if (at + 54 + body.length > total) break; str(u, at + 2, user, 16); dv.setUint16(at + 18, id, true); dv.setUint16(at + 20, rnd(15) === 0 ? body.length + 9 : body.length, true); u.set(body, at + 54); at += 54 + body.length; }
  for (let i = 0; i < n; i++) {
    const o = dataOff + i * recLen;
    if (o + recLen > total || recLen < 20) break;
    dv.setInt32(o, rnd(200000) - 100000, true); dv.setInt32(o + 4, rnd(200000), true); dv.setInt32(o + 8, rnd(5000), true);
    const rgb = RGB_AT[pdrf];
    if (rgb !== undefined && o + rgb + 6 <= total) for (let q = 0; q < 3; q++) dv.setUint16(o + rgb + q * 2, rnd(rnd(10) ? 256 : 65536), true);
  }
  let ea = total >= 243 ? Number(dv.getBigUint64(235, true)) : 0;
  for (const [user, id, body] of evs) {
    if (!(ea > 0 && ea + 60 + body.length <= total)) break;
    str(u, ea + 2, user, 16); dv.setUint16(ea + 18, id, true); dv.setBigUint64(ea + 20, BigInt(rnd(12) === 0 ? body.length + 100000 : body.length), true); u.set(body, ea + 60); ea += 60 + body.length;
  }
  return rnd(12) === 0 ? u.subarray(0, rnd(total)) : u;
}

describe('点群の LAS の見出しを部品で読む (0.10975)', () => {
  test('乱数の LAS (読み・縮小画像)', async () => {
    let ok = 0, cs = 0, notes = 0;
    for (let i = 0; i < N; i++) {
      const s0 = seed, b = makeLas(), f = new File([b as BlobPart], 'a.las');
      const cap = pick([50, 5000]);
      const a = await run(() => PointRead.read(f, { cap })), r = await run(() => Ref.PointRead.read(f, { cap }));
      expect(a, 'seed ' + s0).toBe(r);
      const sa = await run(() => sampleLas(f, 40, 3)), sr = await run(() => Ref.sampleLas(f, 40, 3));
      expect(sa, 'sample seed ' + s0).toBe(sr);
      if (!a.startsWith('ERR') && a !== 'null') ok++;
      if (/"cs":"[^"]/.test(a)) cs++;
      if (/計測の日時|LAS 1\.5/.test(a)) notes++;
    }
    expect(ok).toBeGreaterThan(N / 5);
    expect(cs).toBeGreaterThan(0);
    expect(notes).toBeGreaterThan(0);
  });
  test('LAS 1.5 の知らせ (lasNotes) 2 万通り', () => {
    for (let i = 0; i < 20000; i++) {
      const u = new Uint8Array(pick([393, 400, 380, 227, 100])), dv = new DataView(u.buffer);
      if (u.length < 227) { expect(lasNotes(u.buffer)).toEqual(Ref.lasNotes(u.buffer)); continue; }
      u[24] = pick([1, 1, 2]); u[25] = pick([5, 5, 4, 6]); dv.setUint16(94, pick([393, 375, 400]), true); u[104] = rnd(11) | (rnd(3) === 0 ? 0x40 : 0);
      dv.setUint16(6, rnd(256), true);
      if (u.length >= 393) {
        const t0 = rnd(4) === 0 ? pick([0, NaN, Infinity, -1e9, 1e16, -2e9, 8e9]) : (rnd(2) ? 1 : -1) * rnd(2e9) + rnd(1000) / 7;
        dv.setFloat64(383, t0, true); dv.setFloat64(375, t0 + pick([0, 1, 86400 * 365 * 30, -1, rnd(1e9)]), true); dv.setUint16(391, rnd(65536), true);
      }
      expect(lasNotes(u.buffer), String(i)).toEqual(Ref.lasNotes(u.buffer));
    }
  });
  const dirs = (process.env.KERNELS_LAZ || '').split(';').filter(Boolean);
  test.skipIf(!dirs.length)('実物 (KERNELS_LAZ)', async () => {
    const files: string[] = [];
    for (const d of dirs) for (const n of fs.readdirSync(d)) if (/\.la[sz]$/i.test(n)) files.push(path.join(d, n));
    for (const p of files) {
      const f = new File([fs.readFileSync(p)], path.basename(p));
      expect(await run(() => PointRead.read(f, { cap: 20000 })), p).toBe(await run(() => Ref.PointRead.read(f, { cap: 20000 })));
    }
    expect(files.length).toBeGreaterThan(0);
  });
});
