// @vitest-environment happy-dom
// 【追加 0.9311】rust/kernels の geo_photo.rs (写真地図の重ねの GeoTIFF の座標のタグ・位置と座標系・ワールドファイル) が、0.9310 までの
// TypeScript (tests/unit/ref/geo-overlay-ts.ts に凍結) と同じ結果 (値のビット・null・例外の種類と文言・ファイルを読む切れ端と順) を返すかを、
// 作ったファイル・壊したファイル・乱れた文字で比べる。回数は KERNELS_FUZZ (既定 3000)。移す前の確かめは 20 万回で行った。
import { describe, expect, test } from 'vitest';
import { GeoTiff, WorldFile } from '../../src/app/formats/geo/geo-overlay';
import * as Ref from './ref/geo-overlay-ts';

const N = Number(process.env.KERNELS_FUZZ || 3000);
let seed = Number(process.env.KERNELS_SEED || 9311);
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
const pick = <T>(a: readonly T[]): T => a[rnd(a.length)];

/** 値を比べられる文字にする (数はビットで。-0 と 0・NaN の違いも見る) */
function show(v: unknown): string {
  if (typeof v === 'number') { const d = new DataView(new ArrayBuffer(8)); d.setFloat64(0, v); return 'n' + d.getBigUint64(0).toString(16); }
  if (typeof v === 'string') return JSON.stringify(v);
  if (typeof v === 'boolean') return String(v);
  if (v === null || v === undefined) return String(v);
  if (Array.isArray(v)) return '[' + v.map(show).join(',') + ']';
  return '{' + Object.keys(v as object).sort().map(k => k + ':' + show((v as Record<string, unknown>)[k])).join(',') + '}';
}
const errOf = (e: unknown) => 'throw ' + (e as Error).constructor.name + ' ' + (e as Error).message;

// ---- ワールドファイル ----
const WS = [' ', '\n', '\r\n', '\t', '\u3000', '\u00a0', '\ufeff', '\u2028', '\u205f', '\v', '\f'];
function numText(): string {
  switch (rnd(14)) {
    case 0: return String((rnd(2000000) - 1000000) / (1 + rnd(1000)));
    case 1: return (rnd(2) ? '-' : '') + rnd(100000) + '.' + rnd(100000) + pick(['e', 'E', 'd', 'D']) + pick(['', '+', '-']) + rnd(400);
    case 2: return '0' + pick(['x', 'X', 'o', 'O', 'b', 'B']) + Array.from({ length: 1 + rnd(90) }, () => pick('0123456789abcdefABCDEFgz'.split(''))).join('');
    case 3: return pick(['Infinity', '-Infinity', '+Infinity', 'NaN', 'inf', '1e', '.', '.e1', '5.', '.5', '+.5', '5.e1', '-0', '+0', '0', '00012', '1_0', '1e+', '--1', '0x', '0xd', '1d2d3', 'D1', '1Dd', '１２']);
    case 4: return Array.from({ length: 1 + rnd(30) }, () => pick('0123456789'.split(''))).join('') + (rnd(2) ? '.' + Array.from({ length: rnd(40) }, () => pick('0123456789'.split(''))).join('') : '');
    case 5: return String(Math.random() * 10 ** (rnd(40) - 20)).replace('e', pick(['e', 'd', 'D', 'E']));
    case 6: return '0x' + 'f'.repeat(13) + pick(['8', '7', '9', 'c']) + '0'.repeat(rnd(20)) + pick(['', '1', '0']);   // 丸めの境目
    case 7: return '0b1' + '0'.repeat(52) + '1' + pick(['', '0', '1', '00', '01', '10', '000000001']);
    default: return String((rnd(200000) - 100000) * 0.125);
  }
}
function worldText(): string {
  const n = rnd(10) === 0 ? rnd(8) : 6 + rnd(3);
  let s = rnd(5) === 0 ? '\ufeff' : '';
  if (rnd(4) === 0) s += pick(WS);
  for (let i = 0; i < n; i++) { s += numText(); s += i < n - 1 ? pick(WS) + (rnd(5) === 0 ? pick(WS) : '') : (rnd(2) ? pick(WS) : ''); }
  if (rnd(30) === 0) s = s.replace(/\s+/, '');
  if (rnd(40) === 0) s = '';
  return s;
}

describe('ワールドファイル (geo_world_file)', () => {
  test('決まった例', () => {
    for (const t of ['0.5\n0.0\n0.0\n-0.5\n-12000.25\n35000.25\n', '1D0 0.1 0.2 -1 100 200', '1\n0\n0\n-1\n100', '0\n0\n0\n0\n1\n1', 'a\nb\nc\nd\ne\nf', '',
      '\ufeff 1 0 0 -1 0x10 0b11 ', '1 0 0 -1 1e400 0', '0x1fffffffffffff8 0 0 1 0 0', '-0 1 1 -0 -0 -0', '1 0 0 1 2 3 4 5 6 7'])
      expect(show(WorldFile.parse(t))).toBe(show(Ref.WorldFile.parse(t)));
  });
  test('乱れた文字 ' + N * 4 + ' 個', () => {
    let read = 0;
    for (let i = 0; i < N * 4; i++) {
      const t = worldText();
      const a = show(WorldFile.parse(t)), b = show(Ref.WorldFile.parse(t));
      if (a !== b) expect({ t, a }).toEqual({ t, a: b });
      if (a !== 'null') read++;
    }
    expect(read).toBeGreaterThan(N / 2);   // 読めるものも多く通っている
  });
});

// ---- GeoTIFF ----
const WANT = [256, 257, 33550, 33922, 34264, 34735, 34736, 34737];
const SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 16: 8, 17: 8, 18: 8 };

/** 値を型どおりに書く */
function putVal(dv: DataView, at: number, type: number, v: number, le: boolean) {
  switch (type) {
    case 3: case 8: dv.setUint16(at, v & 0xffff, le); break;
    case 4: case 9: dv.setUint32(at, v >>> 0, le); break;
    case 11: dv.setFloat32(at, v, le); break;
    case 12: dv.setFloat64(at, v, le); break;
    case 5: case 10: dv.setUint32(at, Math.abs(Math.trunc(v)) >>> 0, le); dv.setUint32(at + 4, rnd(3) === 0 ? 0 : 1 + rnd(1000), le); break;
    case 16: case 17: case 18: dv.setBigUint64(at, BigInt(Number.isFinite(v) ? Math.abs(Math.trunc(v)) % 2 ** 40 : 7) * BigInt(rnd(3) === 0 ? 1 << 30 : 1), le); break;
    default: dv.setUint8(at, v & 0xff);
  }
}
/** 座標のタグの値の候補 */
function tagValues(tag: number, type: number, w: number, h: number): number[] {
  const f = () => pick([0, 0.5, -0.5, 1, 2, 0.25, 1e-7, 123456.789, -98765.4321, NaN, Infinity, -0, rnd(100000) - 50000, Math.random() * 1000]);
  switch (tag) {
    case 256: return [w];
    case 257: return [h];
    case 33550: return Array.from({ length: pick([2, 3, 3, 1, 0]) }, f);
    case 33922: return Array.from({ length: pick([6, 6, 12, 5]) }, f);
    case 34264: return Array.from({ length: pick([16, 16, 8, 7]) }, f);
    case 34735: {
      const keys = [1024, 1025, 1026, 2048, 2049, 3072, 3073, rnd(70000)];
      const n = rnd(8);
      const d = [1, 1, 0, rnd(6) === 0 ? n + rnd(5) - 2 : n];
      for (let i = 0; i < n; i++) {
        const loc = pick([0, 0, 0, 34736, 34737, 34737, rnd(70000)]);
        d.push(pick(keys), loc, loc === 34737 ? rnd(20) : 1, loc === 0 ? pick([1, 2, 2, 4326, 6677, 6669, 32767, rnd(65536)]) : rnd(12) - (type === 8 ? 3 : 0) + (type === 11 || type === 12 ? pick([0, 0.5, -0.7]) : 0));
      }
      if (rnd(8) === 0) d.length = rnd(d.length + 1);
      return d;
    }
    case 34736: return Array.from({ length: rnd(6) }, () => pick([4326, 6668, 0, 2, -1, 1.5, NaN]));
    default: return [];
  }
}
const ASCII = ['JGD2011 / Japan Plane Rectangular CS IX|', 'JGD2000|JGD2000|', '6677|', ' 4326 |', '0x10F6|', '|', 'Tokyo|', '\u00e9t\u00e9|', '', 'abc'];
/** GeoTIFF らしいファイルを作る (先頭の IFD のタグ・型・数・位置を乱す) */
function makeTiff(): Uint8Array {
  const le = rnd(2) === 0, big = rnd(4) === 0;
  const buf = new ArrayBuffer(2048 + rnd(4096));
  const dv = new DataView(buf), u8 = new Uint8Array(buf);
  for (let i = 0; i < u8.length; i++) u8[i] = rnd(8) === 0 ? rnd(256) : 0;
  u8[0] = u8[1] = le ? 0x49 : 0x4d;
  dv.setUint16(2, big ? 43 : 42, le);
  if (big) { dv.setUint16(4, 8, le); dv.setUint16(6, 0, le); }
  const ifd = 16 + rnd(64) * 2;
  if (big) dv.setBigUint64(8, BigInt(ifd), le); else dv.setUint32(4, ifd, le);
  const tags = WANT.filter(() => rnd(4) !== 0).concat(rnd(2) ? [259, 262, 273] : []);
  if (rnd(6) === 0) tags.push(pick(WANT));   // 同じ番号が 2 つ
  tags.sort((a, b) => (rnd(10) === 0 ? rnd(3) - 1 : a - b));
  const entSize = big ? 20 : 12, head = big ? 8 : 2;
  if (big) dv.setBigUint64(ifd, BigInt(tags.length), le); else dv.setUint16(ifd, tags.length, le);
  let data = ifd + head + tags.length * entSize + (big ? 8 : 4);
  const w = 1 + rnd(5000), h = 1 + rnd(5000);
  tags.forEach((tag, i) => {
    const p = ifd + head + i * entSize;
    const type = tag === 34737 ? (rnd(10) === 0 ? 1 : 2) : tag === 256 || tag === 257 ? pick([3, 4, 4, 16, 11]) : tag === 34735 ? pick([3, 3, 3, 8, 4, 11, 12]) : pick([12, 12, 12, 11, 5, 10, 4, 17, 99]);
    const sz = SIZE[type] || 1;
    let vals: number[] = [], str = '';
    if (type === 2) str = pick(ASCII) + (rnd(3) ? pick(ASCII) : '') + (rnd(2) ? '\0' : '');
    else vals = tagValues(tag, type, w, h);
    let count = type === 2 ? str.length : vals.length;
    if (rnd(15) === 0) count = pick([0, count + 1 + rnd(4), 70000, 65536]);
    dv.setUint16(p, tag, le); dv.setUint16(p + 2, type, le);
    if (big) dv.setBigUint64(p + 4, BigInt(count), le); else dv.setUint32(p + 4, count, le);
    const bytes = sz * Math.max(count, type === 2 ? str.length : vals.length);
    const inline = sz * count <= (big ? 8 : 4);
    let at = inline ? p + (big ? 12 : 8) : data;
    if (!inline) {
      const off = rnd(12) === 0 ? pick([buf.byteLength - 2, buf.byteLength + 10, 0xfffffff0, 1]) : data;
      if (big) dv.setBigUint64(p + 12, BigInt(off), le); else dv.setUint32(p + 8, off >>> 0, le);
      at = off;
      data += bytes + (rnd(2) ? 1 : 0);
    }
    if (at + bytes > buf.byteLength || at < 0) return;
    if (type === 2) for (let k = 0; k < str.length; k++) u8[at + k] = str.charCodeAt(k);
    else vals.forEach((v, k) => { if (at + (k + 1) * sz <= buf.byteLength) putVal(dv, at + k * sz, type, v, le); });
  });
  return u8.subarray(0, Math.min(u8.length, data + 16));
}
/** 壊す (ビットを反転・バイトを替える・途中で切る・見出しを壊す) */
function corrupt(src: Uint8Array): Uint8Array {
  const b = Uint8Array.from(src);
  switch (rnd(6)) {
    case 0: for (let k = 1 + rnd(4); k > 0 && b.length; k--) b[rnd(b.length)] ^= 1 << rnd(8); return b;
    case 1: for (let k = 1 + rnd(6); k > 0 && b.length; k--) b[rnd(b.length)] = rnd(256); return b;
    case 2: return b.subarray(0, rnd(b.length + 1));
    case 3: return b.subarray(0, rnd(24));
    case 4: if (b.length > 8) { b[4 + rnd(4)] = rnd(256); } return b;
    default: return b;
  }
}
/** 読んだ切れ端を書き留める Blob */
function spy(u8: Uint8Array) {
  const blob = new Blob([u8 as Uint8Array<ArrayBuffer>]);
  const log: string[] = [];
  const b = { size: blob.size, slice(a?: number, e?: number) { log.push(a + ':' + e); return blob.slice(a, e); } } as unknown as Blob;
  return { b, log };
}
async function both(u8: Uint8Array) {
  const run = async (G: typeof GeoTiff | typeof Ref.GeoTiff) => {
    const { b, log } = spy(u8);
    let tags: string, info = '';
    try {
      const t = await G.tags(b);
      tags = show(t);
      if (t) { try { info = show(G.fromTags(t)); } catch (e) { info = errOf(e); } }
    } catch (e) { tags = errOf(e); }
    return tags + ' | ' + info + ' | ' + log.join(' ');
  };
  return [await run(GeoTiff), await run(Ref.GeoTiff)];
}

describe('GeoTIFF の座標のタグ (geo_tiff_tags・geo_tiff_info)', () => {
  test('作ったファイル・壊したファイル ' + N * 3 + ' 個', async () => {
    let kinds = { ok: 0, info: 0, nul: 0, thr: 0 };
    for (let i = 0; i < N * 3; i++) {
      const u8 = rnd(3) === 0 ? makeTiff() : corrupt(makeTiff());
      const [a, b] = await both(u8);
      if (a !== b) expect(a).toBe(b);
      if (a.startsWith('throw')) kinds.thr++; else if (a.startsWith('null')) kinds.nul++; else { kinds.ok++; if (a.split(' | ')[1].startsWith('{')) kinds.info++; }
    }
    // 道がどれも通っているか (位置の決まるもの・null・例外)
    expect(kinds.info).toBeGreaterThan(N / 10);
    expect(kinds.nul).toBeGreaterThan(N / 50);
    expect(kinds.thr).toBeGreaterThan(0);
    if (process.env.KERNELS_SEED) console.log('GeoTIFF', JSON.stringify(kinds));
  }, 600_000);
  test('タグを直に渡す (fromTags)', () => {
    const cases: Record<number, number[] | string>[] = [
      { 33550: [0.25, 0.25, 0], 33922: [0, 0, 0, -8000, -30000, 0], 34735: [1, 1, 0, 3, 1024, 0, 1, 1, 3072, 0, 1, 6677, 3073, 34737, 6, 0], 34737: 'JGD|abc' },
      { 34264: [1, 0, 0, 100, 0, -1, 0, 200, 0, 0, 0, 0, 0, 0, 0, 1], 34735: [1, 1, 0, 2, 1025, 0, 1, 2, 2048, 34737, 4, 0], 34737: ' 0x10F6|' },
      { 33550: [1, 1], 33922: [0, 0, 0, 1, 1, 0], 34735: [1, 1, 0, 2, 3072, 34736, 1, -0, 2048, 34736, 1, 1], 34736: [4326, 6668] },
      { 33550: [1, 1], 33922: [0, 0, 0, 1, 1, 0], 34735: [1, 1, 0, 2, 3072, 34737, 5, -3, 1026, 34737, Infinity, NaN], 34737: 'abcdef|' },
      { 33550: [0, 1], 33922: [0, 0, 0, 1, 1, 0] },
    ];
    for (const t of cases) expect(show(GeoTiff.fromTags(t))).toBe(show(Ref.GeoTiff.fromTags(t)));
  });
  test('乱れたタグ ' + N * 4 + ' 組 (fromTags)', () => {
    let got = 0;
    for (let i = 0; i < N * 4; i++) {
      const t: Record<number, number[] | string> = {};
      const type = pick([3, 3, 8, 11, 12]);
      if (rnd(3)) { t[33550] = tagValues(33550, 12, 1, 1); t[33922] = tagValues(33922, 12, 1, 1); }
      if (rnd(3) === 0) t[34264] = tagValues(34264, 12, 1, 1);
      if (rnd(8)) t[34735] = tagValues(34735, type, 1, 1).map(v => (type === 3 ? v & 0xffff : type === 8 ? (v << 16) >> 16 : v));
      if (rnd(3)) t[34736] = tagValues(34736, 12, 1, 1);
      if (rnd(4)) t[34737] = Array.from({ length: 1 + rnd(3) }, () => pick(ASCII)).join('') + (rnd(4) ? '' : String.fromCharCode(1 + rnd(255)));
      if (rnd(10) === 0) t[34737] = [1, 2];
      if (rnd(10) === 0) t[34735] = 'abc';
      const a = show(GeoTiff.fromTags(t)), b = show(Ref.GeoTiff.fromTags(t));
      if (a !== b) expect({ t: show(t), a }).toEqual({ t: show(t), a: b });
      if (a !== 'null') got++;
    }
    expect(got).toBeGreaterThan(N / 4);   // 位置の決まるもの (1 割ほど)
  });
});
