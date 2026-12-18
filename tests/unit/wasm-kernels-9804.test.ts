// 【追加 0.9804】rust/kernels (WebAssembly) の TIFF を PDF に包む所と RGBA を BMP にする所 (tiff_pdf.rs) が、0.9803 までの TypeScript
// (tests/unit/ref/tiff-pdf-ts.ts・bmp-ts.ts に凍結) と同じ結果 (包むか、PDF のバイト、諸元、例外) を返すことを、手で組み立てた TIFF
// (CCITT・LZW・Deflate・PackBits・JPEG (表あり・なし)・無圧縮、ストリップ・タイル、色の形、パレット、ICC、向き、縮小版、マスク、
// 分数や負の数のタグ、壊れた位置) で確かめる。数のタグを文字 (ASCII) で書いた TIFF は包まない (0.9804 で変えた所) ことも確かめる。
// 手元の見本: KERNELS_TIFF=<フォルダー> の *.tif・*.tiff (下のフォルダーも) の全ページを、向きあり・なし、縮小画像の大きさで比べる。
// 回数は KERNELS_FUZZ (既定 3000)、種は KERNELS_SEED。
import { describe, expect, test } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { TiffPdf as N, iccOf as iccN, wrapTiffPage as wrapN } from '../../src/tiff/tiff-pdf';
import { TiffPdf as T, iccOf as iccT, wrapTiffPage as wrapT } from './ref/tiff-pdf-ts';
import { rgbaToBmp as bmpN } from '../../src/tiff/bmp';
import { rgbaToBmp as bmpT } from './ref/bmp-ts';
import { listPages } from '../../src/tiff/tiff-decoder';

const FUZZ = Number(process.env.KERNELS_FUZZ || 3000);
let seed = Number(process.env.KERNELS_SEED || 9804);
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
const pick = <X>(a: X[]) => a[rnd(a.length)];
const randBytes = (n: number) => Array.from({ length: n }, () => rnd(256));
/** 半分は包めそうなもの (包めない印を付けない) を作る */
let clean = false;
const odd = (n: number) => !clean && rnd(n) === 0;

type Val = { type: number; vals: number[] } | { type: 2; str: string };
/** TIFF を組み立てる。pages は IFD ごとのタグ、data はファイルの後ろに置く塊 (タグの値で位置を指す) */
function buildTiff(le: boolean, ifds: Map<number, Val>[], blobs: number[][]): { buf: ArrayBuffer; blobAt: number[] } {
  const out: number[] = [];
  const w16 = (v: number) => { if (le) out.push(v & 255, (v >>> 8) & 255); else out.push((v >>> 8) & 255, v & 255); };
  const w32 = (v: number) => { const b = [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255]; out.push(...(le ? b : b.reverse())); };
  out.push(le ? 0x49 : 0x4d, le ? 0x49 : 0x4d);
  w16(42);
  w32(8);
  // 塊の位置は後で決まるので、先に大きさを見積もる: IFD を並べた後ろに値、その後ろに塊
  const SZ: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8 };
  let p = 8;
  const ifdAt: number[] = [];
  for (const t of ifds) { ifdAt.push(p); p += 2 + t.size * 12 + 4; }
  const valAt: Map<string, number> = new Map();
  ifds.forEach((t, k) => { for (const [tag, v] of t) { const n = 'str' in v ? v.str.length + 1 : v.vals.length * SZ[v.type]; if (n > 4) { valAt.set(k + ':' + tag, p); p += n + (n & 1); } } });
  const blobAt: number[] = [];
  for (const b of blobs) { blobAt.push(p); p += b.length; }
  // 塊の位置 (−1−i) を本当の位置に
  const fix = (v: number) => (v < 0 && v > -1000 && Number.isInteger(v) && blobAt[-1 - v] !== undefined ? blobAt[-1 - v] : v);
  const vals: number[][] = [];
  ifds.forEach((t, k) => {
    w16(t.size);
    const after: number[] = [];
    for (const [tag, v] of [...t].sort((a, b) => a[0] - b[0])) {
      w16(tag); w16(v.type);
      const enc: number[] = [];
      const save = out.length;
      if ('str' in v) { for (const c of v.str) enc.push(c.charCodeAt(0)); enc.push(0); }
      else for (const x0 of v.vals) {
        const x = fix(x0);
        const before = out.length;
        switch (v.type) {
          case 3: case 8: w16(x); break;
          case 4: case 9: w32(x); break;
          case 1: case 7: out.push(x & 255); break;
          case 5: case 10: w32(Math.round(x * 2)); w32(2); break;
          case 11: { const b = new Uint8Array(new Float32Array([x]).buffer); out.push(...(le ? b : [...b].reverse())); break; }
          case 12: { const b = new Uint8Array(new Float64Array([x]).buffer); out.push(...(le ? b : [...b].reverse())); break; }
        }
        enc.push(...out.splice(before));
      }
      out.length = save;
      w32('str' in v ? v.str.length + 1 : v.vals.length);
      if (enc.length > 4) { w32(valAt.get(k + ':' + tag)!); after.push(...enc, ...(enc.length & 1 ? [0] : [])); }
      else { out.push(...enc, ...Array(4 - enc.length).fill(0)); }
    }
    w32(k + 1 < ifds.length ? ifdAt[k + 1] : 0);
    vals.push(after);
  });
  for (const v of vals) out.push(...v);
  for (const b of blobs) out.push(...b);
  return { buf: new Uint8Array(out).buffer, blobAt };
}
function jpegBytes(w: number, h: number, comps: number, sof = 0xc0, prec = 8, withSoi = true): number[] {
  return [...(withSoi ? [0xff, 0xd8] : []), 0xff, 0xdb, 0, 4, 0, 0, 0xff, sof, 0, 8 + 3 * comps, prec, h >> 8, h & 255, w >> 8, w & 255, comps, ...randBytes(3 * comps), 0xff, 0xda, 0, 2, ...randBytes(rnd(20)), 0xff, 0xd9];
}
function page(blobs: number[][], W: number, H: number): Map<number, Val> {
  const t = new Map<number, Val>();
  const num = (v: number, type = pick([3, 4])) => t.set(0, { type, vals: [v] }) && ({ type, vals: [v] } as Val);
  void num;
  const set = (tag: number, vals: number[], type = vals.some(v => v > 65535 || v < 0) ? 4 : pick([3, 4])) => t.set(tag, { type: vals.some(v => v < 0) ? 9 : type, vals });
  set(256, [W]); set(257, [H]);
  const comp = clean ? pick([1, 1, 2, 3, 4, 4, 5, 7, 7, 7, 8, 32946, 32773]) : pick([1, 1, 2, 3, 4, 4, 5, 7, 7, 8, 32946, 32773, 6, 99]);
  set(259, [comp]);
  const kind = comp <= 4 && clean ? 0 : comp === 7 && clean ? pick([1, 2, 5, 4]) : rnd(6);   // 0 白黒 1 灰色 2 RGB 3 パレット 4 CMYK 5 YCbCr
  const spp = [1, 1, 3, 1, 4, 3][kind] + (odd(20) ? 1 : 0);
  const bps = kind === 0 || comp <= 4 ? 1 : comp === 7 || clean ? pick([8, 8, 8, 16, 4]) : pick([8, 8, 8, 16, 4, 2, 1, 3]);
  set(258, Array(rnd(10) === 0 ? 1 : spp).fill(bps).map(v => (odd(30) ? v + 1 : v)));
  set(277, [spp]);
  set(262, [kind === 0 ? pick([0, 1]) : kind === 1 ? pick([0, 1]) : kind === 2 ? 2 : kind === 3 ? 3 : kind === 4 ? 5 : 6]);
  if (kind === 3) { const n = 1 << Math.min(bps, 8); set(320, Array.from({ length: 3 * n - (rnd(10) === 0 ? 1 : 0) }, () => rnd(65536)), 3); }
  if (rnd(4) === 0) set(317, [pick([1, 2, 3])]);
  if (odd(10)) set(284, [2]);
  if (odd(15)) set(338, [1]);
  if (odd(15)) set(266, [2]);
  if (odd(10)) set(339, [pick([1, 2, 3, 4])]);
  if (odd(12)) { set(340, [0]); set(341, [255]); }
  if (odd(8)) set(532, pick([[0, 255, 0, 255, 0, 255], [0, 65535, 0, 65535, 0, 65535], [1, 255, 0, 255, 0, 255]]), 4);
  if (odd(10)) set(332, [pick([1, 2])]);
  if (odd(15)) set(334, [pick([4, 3])]);
  if (odd(20)) set(336, [1]);
  if (comp === 3 && rnd(2)) set(292, [rnd(8)], 4);
  if (comp === 4 && rnd(3) === 0) set(293, [rnd(8)], 4);
  if (rnd(3) === 0) set(274, [rnd(10)]);
  const tiled = rnd(3) === 0;
  const bw = tiled ? pick([8, 16, W, 3]) : W;
  const bh = tiled ? pick([8, 16, H, 5]) : pick([H, 1, 2, 3, 7, Math.max(1, H >> 1), 0, H + 5]);
  const across = tiled ? Math.ceil(W / bw) : 1, down = Math.ceil(H / Math.max(1, bh > H || bh === 0 ? H : bh));
  const offs: number[] = [], cnts: number[] = [];
  const tablesLater = comp === 7 && rnd(2) === 0;
  const jpegComps = kind === 1 ? 1 : kind === 4 ? 4 : 3;
  for (let i = 0; i < across * down + (odd(10) ? -1 : 0); i++) {
    let b: number[];
    if (comp === 7) b = jpegBytes(rnd(8) === 0 ? bw + 1 : bw, rnd(6) === 0 ? 1 : bh, rnd(10) === 0 ? 2 : jpegComps, pick([0xc0, 0xc0, 0xc1, 0xc3]), rnd(10) === 0 ? 12 : 8, !tablesLater || rnd(10) !== 0);
    else if (comp === 32773) b = Array.from({ length: rnd(30) + 1 }, () => pick([128, rnd(256), 0, 255, 3]));
    else if (comp === 5) b = [rnd(4) === 0 ? 0 : 0x80, rnd(256), ...randBytes(rnd(30))];
    else b = randBytes(rnd(4) === 0 ? rnd(400) : rnd(60) + 1);
    blobs.push(b);
    offs.push(-blobs.length); cnts.push(odd(25) ? b.length + 1000 : odd(30) ? 0 : b.length);
  }
  if (tablesLater) { const tb = [0xff, 0xd8, 0xff, 0xdb, 0, 4, 1, 2, ...(rnd(4) ? [0xff, 0xd9] : [])]; set(347, tb.map(v => (rnd(40) === 0 ? v + 0.5 : v)), 1); }
  if (tiled) { set(322, [bw]); set(323, [bh]); set(rnd(6) === 0 ? 273 : 324, offs, 4); set(rnd(6) === 0 ? 279 : 325, cnts, 4); }
  else { set(278, [bh]); set(273, offs, 4); set(279, cnts, 4); }
  if (rnd(clean ? 3 : 6) === 0) {   // ICC
    const space = pick(['RGB ', 'CMYK', 'GRAY']);
    const n = 132 + rnd(40);
    const icc = Array(n).fill(0);
    const size = rnd(8) === 0 ? n + 5 : n - rnd(4);
    icc[0] = size >>> 24; icc[1] = (size >>> 16) & 255; icc[2] = (size >>> 8) & 255; icc[3] = size & 255;
    [...space].forEach((c, i) => { icc[16 + i] = c.charCodeAt(0); });
    [...(rnd(10) ? 'acsp' : 'xxxx')].forEach((c, i) => { icc[36 + i] = c.charCodeAt(0); });
    blobs.push(icc);
    t.set(34675, { type: 7, vals: icc });
  }
  // 分数・負・大きな数
  if (rnd(25) === 0) t.set(pick([278, 322, 323, 256, 257]), { type: 5, vals: [pick([2.5, 0.5, 3.5])] });
  if (rnd(30) === 0) t.set(pick([259, 262, 277, 274]), { type: 10, vals: [pick([-0, -1, 0.5])] });
  if (rnd(30) === 0) t.set(pick([278, 322]), { type: 12, vals: [pick([NaN, Infinity, 1e-300])] });
  return t;
}
function fuzzTiff(): ArrayBuffer {
  clean = rnd(2) === 0;
  const blobs: number[][] = [];
  const W = pick([1, 7, 16, 33, 77, 100]), H = pick([1, 5, 16, 45, 64]);
  const ifds: Map<number, Val>[] = [page(blobs, W, H)];
  if (rnd(clean ? 2 : 4) === 0) {   // マスク (NewSubfileType 4) か縮小版 (1)
    const sub = pick([4, 4, 1, 5]);
    const m = sub === 1 ? page(blobs, Math.max(1, W >> 1), Math.max(1, H >> 1)) : page(blobs, W, H);
    if (sub !== 1) {
      const p0 = ifds[0];
      m.set(259, { type: 3, vals: [pick([1, 8, 5, 32773, 7])] }); m.set(258, { type: 3, vals: [pick([1, 8])] }); m.set(277, { type: 3, vals: [1] }); m.delete(320); m.delete(317); m.delete(266); m.delete(284);
      for (const tg of [322, 323, 278]) { const v = p0.get(tg); if (v && rnd(4)) m.set(tg, v); }
      if (rnd(10) === 0) m.set(278, { type: 2, str: '8' });
    }
    m.set(254, { type: 4, vals: [sub] });
    ifds.push(m);
  }
  if (rnd(8) === 0) ifds.push(page(blobs, W, H));
  if (rnd(40) === 0) ifds[0].set(pick([278, 259, 322]), { type: 2, str: pick(['8', 'x', '1']) });   // 数のタグを文字で (0.9804 で包まない)
  const { buf } = buildTiff(rnd(2) === 0, ifds, blobs);
  const u = new Uint8Array(buf);
  if (rnd(10) === 0) u[8 + rnd(u.length - 8)] = rnd(256);
  return rnd(20) === 0 ? buf.slice(0, rnd(buf.byteLength)) : buf;
}

function res(f: () => ReturnType<typeof wrapN>) {
  try {
    const r = f();
    if (!r) return null;
    const { pdf, tags, ...rest } = r;
    void tags;
    return { ...rest, pdf: Buffer.from(pdf).toString('latin1') };
  } catch (e) { return { err: (e as Error).constructor.name + ': ' + (e as Error).message }; }
}
const strIn = (p: { tags: Record<number, unknown[]> }) => Object.values(p.tags).some(v => v.some(x => typeof x === 'string'));
/** ページ・縮小版・マスクのどれかに文字のタグ (ASCII) があるか */
const hasStrTag = (buf: ArrayBuffer) => { try { return listPages(buf).some(p => strIn(p) || (p.masks || []).some(strIn) || (p.ovr || []).some(strIn)); } catch { return false; } };

describe('TIFF を PDF に包む所・BMP (tiff_pdf.rs) が 0.9803 の TypeScript と同じ', () => {
  test('乱した TIFF を包む', () => {
    let hits = 0, nulls = 0, errs = 0, masks = 0, iccs = 0, strs = 0;
    for (let i = 0; i < FUZZ; i++) {
      const buf = fuzzTiff();
      for (const opts of [undefined, { orient: true }, { orient: true, fitPx: 8, ccittPixels: 1e9 }, { colorPixels: 10 }]) {
        const pi = rnd(3) - 0;
        const n = res(() => wrapN(buf, pi, opts)), t = res(() => wrapT(buf, pi, opts));
        if (hasStrTag(buf) && JSON.stringify(n) !== JSON.stringify(t)) { strs++; expect(n === null || !!(n && 'pdf' in n && !n.mask) , 'str ' + i).toBe(true); continue; }
        expect(n, 'wrap ' + i + ' ' + JSON.stringify(opts)).toEqual(t);
        if (n && 'pdf' in n) { hits++; if (n.mask) masks++; if (n.icc) iccs++; } else if (n && 'err' in n) errs++; else nulls++;
      }
    }
    console.log('包めた ' + hits + '・null ' + nulls + '・例外 ' + errs + '・マスク ' + masks + '・ICC ' + iccs + '・文字のタグで違った ' + strs);
    expect(hits).toBeGreaterThan(FUZZ / 5);
  });
  test('数のタグを文字で書いた TIFF は包まない', () => {
    const blobs = [[1, 2, 3, 4, 5, 6, 7, 8]];
    const t = new Map<number, Val>([[256, { type: 3, vals: [8] }], [257, { type: 3, vals: [8] }], [258, { type: 3, vals: [1] }], [259, { type: 3, vals: [4] }], [262, { type: 3, vals: [0] }],
      [273, { type: 4, vals: [-1] }], [278, { type: 2, str: '8' }], [279, { type: 4, vals: [8] }]]);
    const { buf } = buildTiff(true, [t], blobs);
    expect(wrapN(buf, 0)).toBeNull();
    t.set(278, { type: 3, vals: [8] });   // 数で書けば包む
    const { buf: b2 } = buildTiff(true, [t], blobs);
    expect(wrapN(b2, 0)).not.toBeNull();
  });
  test('分数の行数で短い無圧縮のストリップ (受け皿の長さは切り捨て。16 ビットの入れ替えも)', () => {
    const blobs = [[1, 2], [3], [4]];
    const t = new Map<number, Val>([[256, { type: 3, vals: [3] }], [257, { type: 3, vals: [5] }], [258, { type: 3, vals: [8] }], [259, { type: 3, vals: [1] }], [262, { type: 3, vals: [1] }],
      [273, { type: 4, vals: [-1, -2, -3] }], [278, { type: 5, vals: [2.5] }], [279, { type: 4, vals: [2, 1, 1] }]]);
    for (const bps of [8, 16]) for (const w of [3, 5]) {
      t.set(258, { type: 3, vals: [bps] }); t.set(256, { type: 3, vals: [w] });
      const { buf } = buildTiff(true, [t], blobs);
      const a = res(() => wrapN(buf, 0)), b = res(() => wrapT(buf, 0));
      expect(a, bps + ' ' + w).toEqual(b);
      expect(a && 'pdf' in a).toBe(true);
    }
  });
  test('ICC・PackBits・向き (試験の入口)', () => {
    for (let i = 0; i < FUZZ; i++) {
      const d = new Uint8Array(Array.from({ length: rnd(40) }, () => pick([128, rnd(256), 0, 255, 127, 129])));
      expect([...N._internal.packBitsForPdf(d)], 'packbits ' + i).toEqual([...T._internal.packBitsForPdf(d)]);
      const o = pick([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 2.5, NaN]);
      expect(N._internal.orientMatrix(o, 77, 45)).toEqual(T._internal.orientMatrix(o, 77, 45));
      const u8 = new Uint8Array(400);
      const at = rnd(300), n = 120 + rnd(300);
      const space = pick(['RGB ', 'CMYK']);
      const sz = 120 + rnd(300);
      u8.set([sz >>> 24, (sz >>> 16) & 255, (sz >>> 8) & 255, sz & 255], at);
      [...space].forEach((c, k) => { if (at + 16 + k < 400) u8[at + 16 + k] = c.charCodeAt(0); });
      [...'acsp'].forEach((c, k) => { if (at + 36 + k < 400) u8[at + 36 + k] = c.charCodeAt(0); });
      const tags = { 34675: rnd(10) === 0 ? [at] : [at + pick([0, 0.5]), n] };
      const spp = pick([3, 4, 1, 3.5]);
      const a = iccN(u8, tags, spp), b = iccT(u8, tags, spp);
      expect(a && [a.byteOffset, a.length], 'icc ' + i).toEqual(b && [b.byteOffset, b.length]);
    }
  });
  test('RGBA を BMP に (1・8・24 ビット、短い RGBA、帯を越える大きさ)', () => {
    for (let i = 0; i < FUZZ / 3; i++) {
      const w = pick([0, 1, 7, 8, 9, 31, 33, 100]), h = pick([0, 1, 2, 5, 17]);
      const len = rnd(5) === 0 ? rnd(w * h * 4 + 1) : w * h * 4;
      const rgba = rnd(2) ? new Uint8Array(randBytes(len)) : new Uint8ClampedArray(randBytes(len));
      const bits = pick([1, 8, 24] as const);
      expect(Buffer.from(bmpN(rgba, w, h, bits)).equals(Buffer.from(bmpT(rgba, w, h, bits))), 'bmp ' + i).toBe(true);
    }
    const w = 1500, h = 1200, rgba = new Uint8Array(w * h * 4);
    for (let i = 0; i < rgba.length; i++) rgba[i] = (i * 2654435761) >>> 24;
    for (const bits of [1, 8, 24] as const) expect(Buffer.from(bmpN(rgba, w, h, bits)).equals(Buffer.from(bmpT(rgba, w, h, bits)))).toBe(true);
    expect(() => bmpN(new Uint8Array(4), 1.5, 1, 24)).toThrow(RangeError);
  });
  const dir = process.env.KERNELS_TIFF;
  test.skipIf(!dir)('手元の見本 (KERNELS_TIFF)', () => {
    const files: string[] = [];
    const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.tiff?$/i.test(e.name)) files.push(p); } };
    walk(dir!);
    let n = 0, wrapped = 0;
    for (const p of files) {
      const b = fs.readFileSync(p);
      const buf = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
      let pages = 1;
      try { pages = Math.min(8, listPages(buf).length || 1); } catch { /* 読めない */ }
      for (let pi = 0; pi < pages; pi++) for (const opts of [undefined, { orient: true }, { orient: true, fitPx: 256, ccittPixels: 1e9 }]) {
        const a = res(() => wrapN(buf, pi, opts));
        expect(a, p + ' ' + pi).toEqual(res(() => wrapT(buf, pi, opts)));
        n++;
        if (a && 'pdf' in a) wrapped++;
      }
    }
    console.log('見本: ' + files.length + ' 個 (' + n + ' 回、包めた ' + wrapped + ')');
  });
});
