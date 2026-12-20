// 【追加 0.10974】TIFF の IFD とページの一覧 (rust/kernels の tiff_ifd.rs の tiff_pages) が、0.10973 の TypeScript
// (tests/unit/ref/tiff-10974/tiff-decoder.ts の listPages) と同じページ・タグ・縮小版・マスク・例外を作るかを比べる。
// 乱数の TIFF (II・MM、普通と BigTIFF、IFD の輪・重なり、型 0〜19、値の中と外、文字の幅・高さ・種類、有理数や浮動小数点の SubIFDs、
// 切れたファイル、壊したバイト) を KERNELS_FUZZ 個 (既定 3000、種 KERNELS_SEED)。実物は KERNELS_TIFF (; で区切ったファイルかフォルダー)
// JPEG 圧縮の YCbCr (色を変えずに読むブロックと面順次) の RGB への変換 (tiff_ycc_rgba・tiff_ycc_row) も、0.10973 の yccConverter と比べる。
// Node にはブラウザーの JPEG の復号が無いので、createImageBitmap と OffscreenCanvas を、JPEG のバイトから決まる画素を返す物に差し替える
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { listPages, TiffDecoder } from '../../src/tiff/tiff-decoder';
import * as R from './ref/tiff-10974/tiff-decoder';

const N = Number(process.env.KERNELS_FUZZ || 3000);
let seed = Number(process.env.KERNELS_SEED || 10974);
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return (seed >>> 8) % n; };
const pick = <T>(a: T[]): T => a[rnd(a.length)];

function show(f: () => unknown): string {
  try {
    return JSON.stringify(f(), (_k, v) => typeof v === 'number' ? (Object.is(v, -0) ? '-0' : Number.isNaN(v) ? 'NaN' : !Number.isFinite(v) ? String(v) : v) : v);
  } catch (e) { return 'err ' + (e as Error).constructor.name + ': ' + (e as Error).message; }
}
const same = (b: Uint8Array, tag: string) => {
  const a = show(() => listPages(b.slice().buffer)), r = show(() => R.listPages(b.slice().buffer));
  expect(a, tag).toBe(r);
  return a;
};

/** 乱数の TIFF */
function make(): Uint8Array {
  const big = rnd(4) === 0, le = rnd(2) === 0;
  const size = 64 + rnd(rnd(5) === 0 ? 4000 : 600);
  const b = new Uint8Array(size);
  const dv = new DataView(b.buffer);
  for (let i = 0; i < size; i++) b[i] = rnd(8) === 0 ? rnd(256) : 0;
  b[0] = b[1] = le ? 0x49 : 0x4D;
  if (rnd(40) === 0) b[1] = 0x41;
  dv.setUint16(2, rnd(40) === 0 ? 44 : big ? 43 : 42, le);
  const put32 = (p: number, v: number) => { if (p + 4 <= size) dv.setUint32(p, v >>> 0, le); };
  const put64 = (p: number, v: number) => { if (p + 8 <= size) { dv.setUint32(p + (le ? 0 : 4), v >>> 0, le); dv.setUint32(p + (le ? 4 : 0), rnd(30) === 0 ? rnd(3) : 0, le); } };
  if (big) { dv.setUint16(4, rnd(30) === 0 ? 4 : 8, le); }
  const nIfd = 1 + rnd(6);
  const offs: number[] = [];
  for (let k = 0; k < nIfd; k++) offs.push(16 + rnd(Math.max(1, size - 40)));
  if (big) put64(8, offs[0]); else put32(4, offs[0]);
  const ent = big ? 20 : 12, head = big ? 8 : 2;
  const TAGS = [256, 257, 254, 255, 330, 34675, 273, 277, 258, 259, 262, 320, 530, 0, 65535];
  for (let k = 0; k < nIfd; k++) {
    const off = offs[k];
    const cnt = rnd(10) === 0 ? rnd(4000) : rnd(9);
    if (off + head > size) continue;
    if (big) put64(off, cnt); else dv.setUint16(off, cnt, le);
    for (let j = 0; j < cnt && j < 12; j++) {
      const e = off + head + j * ent;
      if (e + ent > size) break;
      const tag = rnd(3) ? pick(TAGS.slice(0, 7)) : pick(TAGS);
      const ty = rnd(6) === 0 ? rnd(20) : pick([3, 4, 3, 4, 2, 5, 13, 16, 1, 11, 12, 10, 17, 18, 9, 8, 6, 7]);
      const num = rnd(8) === 0 ? rnd(70000) : rnd(5) === 0 ? 0 : 1 + rnd(4);
      dv.setUint16(e, tag, le); dv.setUint16(e + 2, ty, le);
      if (big) { put64(e + 4, num); } else put32(e + 4, num);
      const vp = big ? e + 12 : e + 8;
      if (rnd(2)) {
        const v = tag === 330 ? pick(offs) : pick([0, 1, 2, 4, 5, 7, 100, 65535, rnd(size)]);
        if (ty === 3 || ty === 8) dv.setUint16(vp, v, le); else if (big) put64(vp, v); else put32(vp, v);
      } else if (big) put64(vp, rnd(size)); else put32(vp, rnd(size));
      if (tag === 330 && (ty === 5 || ty === 10) && rnd(2)) { const q = rnd(size - 8); put32(vp, q); put32(q, pick(offs) * 2 + 1); put32(q + 4, 2); }
    }
    const np = off + head + Math.min(cnt, 12) * ent;
    const nx = rnd(5) === 0 ? pick(offs) : k + 1 < nIfd ? offs[k + 1] : 0;
    if (big) put64(np, nx); else put32(np, nx);
  }
  for (let m = rnd(3) === 0 ? rnd(6) : 0; m > 0; m--) b[rnd(size)] = rnd(256);
  return rnd(10) === 0 ? b.subarray(0, rnd(size)) : b;
}

describe('TIFF の IFD とページの一覧を部品で読む (0.10974)', () => {
  test('乱数の TIFF', () => {
    let ok = 0, kids = 0, strs = 0;
    for (let i = 0; i < N; i++) {
      const s0 = seed;
      const a = same(make(), 'seed ' + s0);
      if (!a.startsWith('err') && a !== '[]') ok++;
      if (a.includes('"ovr"') || a.includes('"masks"')) kids++;
      if (/"width":"/.test(a)) strs++;
    }
    expect(ok).toBeGreaterThan(N / 4);
    expect(kids).toBeGreaterThan(0);
    expect(strs).toBeGreaterThan(0);
  });
  test('短い・印の無い・マジックナンバーの違うもの', () => {
    for (const t of [[], [0x49, 0x49, 42], [0x49, 0x49, 42, 0, 8, 0, 0, 0], [0x4D, 0x4D, 0, 42, 0, 0, 0, 8], [0x41, 0x41, 42, 0, 8, 0, 0, 0], [0x49, 0x49, 43, 0, 8, 0, 0, 0], [0x49, 0x49, 99, 0, 8, 0, 0, 0]])
      same(new Uint8Array(t), JSON.stringify(t));
  });
  const dirs = (process.env.KERNELS_TIFF || '').split(';').filter(Boolean);
  test.skipIf(!dirs.length)('実物 (KERNELS_TIFF)', () => {
    const files: string[] = [];
    const walk = (p: string) => { if (statSync(p).isDirectory()) for (const n of readdirSync(p)) walk(join(p, n)); else if (/\.tiff?$/i.test(p)) files.push(p); };
    dirs.forEach(walk);
    for (const f of files) same(new Uint8Array(readFileSync(f)), f);
    expect(files.length).toBeGreaterThan(0);
  });
  test('JPEG 圧縮の YCbCr (ブロックと面順次、係数・黒白の基準・間引き・透明度・縮小)', async () => {
    const g = globalThis as Record<string, unknown>;
    const keep = [g.createImageBitmap, g.OffscreenCanvas];
    g.createImageBitmap = async (b: Blob) => { const u = new Uint8Array(await b.arrayBuffer()); const s = TiffDecoder._internal.jpegSize(u)!; return { width: s.w, height: s.h, u, close() { /* */ } }; };
    g.OffscreenCanvas = class { width: number; height: number; constructor(w: number, h: number) { this.width = w; this.height = h; }
      getContext() { let bmp: { u: Uint8Array } | null = null; return { drawImage(b: { u: Uint8Array }) { bmp = b; }, getImageData: (_x: number, _y: number, w: number, h: number) => {
        let s = 0; for (const v of bmp!.u) s = (Math.imul(s, 31) + v) >>> 0;
        const d = new Uint8ClampedArray(w * h * 4); for (let i = 0; i < d.length; i++) { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; d[i] = s >>> 24; }
        return { width: w, height: h, data: d };
      } }; } };
    try {
      for (let n = 0; n < Math.max(40, N / 20); n++) {
        const s0 = seed;
        const buf = jpegTiff();
        const opt = rnd(3) === 0 ? { maxOut: 1 + rnd(400) } : undefined;
        const run = async (f: typeof TiffDecoder.decode) => { try { const r = await f(buf.slice(0), 0, opt); return JSON.stringify({ ...r, rgba: Array.from(r.rgba).join(',') }); } catch (e) { return 'err ' + (e as Error).message; } };
        expect(await run(TiffDecoder.decode), 'seed ' + s0).toBe(await run(R.TiffDecoder.decode));
      }
    } finally { [g.createImageBitmap, g.OffscreenCanvas] = keep; }
  });
});

/** JPEG 圧縮の YCbCr の TIFF (画素はスタブが作るので、JPEG は大きさの印 (SOF0) だけ) */
function jpegTiff(): ArrayBuffer {
  const w = 1 + rnd(24), h = 1 + rnd(20), planar = rnd(2) ? 2 : 1, spp = rnd(4) === 0 ? 4 : 3;
  const sub = pick([[2, 2], [1, 1], [2, 1], [4, 2], [1, 2]]);
  const jpg = (jw: number, jh: number, comps: number) => Uint8Array.from([0xFF, 0xD8, 0xFF, 0xC0, 0, 8 + comps * 3, 8, jh >> 8, jh & 255, jw >> 8, jw & 255, comps,
    ...Array.from({ length: comps }, (_, i) => [i + 1, 0x11, 0]).flat(), 0xFF, 0xD9]);
  const data: Uint8Array[] = [];
  if (planar === 1) data.push(jpg(w, h, 3));
  else for (let p = 0; p < spp; p++) data.push(p > 0 && p < 3 ? jpg(Math.ceil(w / sub[0]), Math.ceil(h / sub[1]), 1) : jpg(w, h, 1));
  const tags: [number, number, number[]][] = [[256, 3, [w]], [257, 3, [h]], [258, 3, Array(spp).fill(8)], [259, 3, [pick([7, 7, 6])]], [262, 3, [6]], [277, 3, [spp]], [278, 3, [h]], [284, 3, [planar]]];
  if (rnd(2)) tags.push([530, 3, sub]);
  if (rnd(2)) tags.push([529, 5, [299 + rnd(50), 1000, 587, 1000, 114 + rnd(30), 1000]]);
  if (rnd(2)) tags.push([532, 5, [rnd(30), 1, 255 - rnd(40), 1, 128, 1, 255, 1, rnd(3) ? 128 : 255, 1, 255, 1]]);
  if (spp === 4) tags.push([338, 3, [1 + rnd(2)]]);
  return tiffLE(tags, data);
}
function tiffLE(tags0: [number, number, number[]][], data: Uint8Array[]): ArrayBuffer {
  const SZ: Record<number, number> = { 3: 2, 4: 4, 5: 4 };
  const c: number[] = [0x49, 0x49, 42, 0, 0, 0, 0, 0];
  const u32 = (v: number) => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255];
  const offs: number[] = [];
  for (const d of data) { offs.push(c.length); d.forEach(b => c.push(b)); if (c.length & 1) c.push(0); }
  const tags = tags0.concat([[273, 4, offs], [279, 4, data.map(d => d.length)]]).sort((a, b) => a[0] - b[0]);
  const vb = (ty: number, vals: number[]) => vals.flatMap(v => Array.from({ length: SZ[ty] }, (_, i) => Math.floor(v / 2 ** (8 * i)) & 255));
  const where = tags.map(([, ty, v]) => { const b = vb(ty, v); if (b.length <= 4) return -1; const at = c.length; c.push(...b); return at; });
  const at = c.length;
  c.splice(4, 4, ...u32(at));
  c.push(tags.length & 255, tags.length >> 8);
  tags.forEach(([code, ty, v], i) => { c.push(code & 255, code >> 8, ty, 0, ...u32(ty === 5 ? v.length / 2 : v.length)); const b = vb(ty, v); c.push(...(where[i] >= 0 ? u32(where[i]) : b.concat([0, 0, 0, 0]).slice(0, 4))); });
  c.push(0, 0, 0, 0);
  return Uint8Array.from(c).buffer;
}
