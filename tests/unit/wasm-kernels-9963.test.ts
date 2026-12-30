// 【追加 0.9963】rust/kernels (WebAssembly) の LZH・tar・gz の目次の読み (archive_toc.rs) が、0.9962 までの TypeScript
// (tests/unit/ref/archive-toc-ts.ts に凍結) と同じ目次 (名前・大きさ・日時・フォルダー・取り出せない理由・範囲)・同じ件数の知らせ
// (omitted・broken)・同じ例外 (種類と文)・同じ中身を返すことを、手で組み立てた書庫 (LZH のレベル 0〜3・拡張ヘッダー・自己解凍、
// tar の 8 進と base-256 の数・長い名前・pax・ustar の前半、gzip の頭の名前・メンバーが 2 つ以上) とそれを壊した・切ったもので確かめる。
// 手元の見本: KERNELS_ARCHIVE=<フォルダー> の *.lzh・*.lha・*.tar・*.tgz・*.tar.gz・*.gz (下のフォルダーも) をすべて比べる。
// 回数は KERNELS_FUZZ (既定 3000)、種は KERNELS_SEED。
import { describe, expect, test } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { forgetArchiveList, gunzipMembers as gmN, gzName as gzN, listArchive, lzhEntries as leN, lzhHeads as lhN } from '../../src/common/archive/archive';
import { gunzipMembers as gmT, gzName as gzT, listArchiveNow, lzhEntries as leT, lzhHeads as lhT } from './ref/archive-toc-ts';
import { crc16 } from '../../src/common/archive/lh5';
import type { ArchiveList } from '../../src/common/archive/archive';
import { ZIP_ENTRIES } from '../../src/common/limits';
import { afterAll, beforeAll } from 'vitest';
import { restoreTextDecoder, useBrowserTextDecoder } from './ref/textdecoder-whatwg';
// 【追加 0.10041】部品の文字コードは encoding_rs (ブラウザと同じ字)。凍結した TS の TextDecoder も Node (ICU) でなくブラウザと同じ字にして比べる (ref/textdecoder-whatwg.ts)
beforeAll(useBrowserTextDecoder);
afterAll(restoreTextDecoder);

const FUZZ = Number(process.env.KERNELS_FUZZ || 3000);
let seed = Number(process.env.KERNELS_SEED || 9963);
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
const pick = <X>(a: X[]) => a[rnd(a.length)];
const enc = new TextEncoder();

const NAMES = [[...enc.encode('a.txt')], [...enc.encode('写真/P1.JPG')], [0x8e, 0xca, 0x90, 0x5e, 0x2e, 0x6a], [0xc3, 0xbd], [0x64, 0xff, 0x62], [0x64, 0x5c, 0x65], [], [0x41, 0x2f]];
const randBytes = (n: number) => Array.from({ length: n }, () => rnd(256));

/** 目次を比べられる形に */
function sum(l: ArchiveList) {
  return { list: l.map(e => ({ name: e.name, uSize: e.uSize, encrypted: e.encrypted, mtime: e.mtime, dir: e.dir, bad: e.bad, range: e.range, data: !!e.data, part: !!e.part })), omitted: l.omitted, broken: l.broken };
}
async function runA<X>(f: () => Promise<X> | X): Promise<{ ok: X } | { err: string }> {
  try { return { ok: await f() }; } catch (e) { return { err: (e as Error).constructor.name + ': ' + (e as Error).message + ((e as { tooLarge?: boolean }).tooLarge ? ' (tooLarge)' : '') + ((e as { notTar?: boolean }).notTar ? ' (notTar)' : '') }; }
}
async function sumL(f: () => Promise<ArchiveList> | ArchiveList) {
  const r = await runA(f);
  return 'ok' in r ? { ok: sum(r.ok), datas: await Promise.all(r.ok.map(e => e.data ? runA(async () => [...(await e.data!())]) : null)) } : r;
}

// ---- LZH ----
function lzhMember(): number[] {
  const level = rnd(10) === 0 ? rnd(6) : rnd(4);
  const method = pick(['-lh0-', '-lh0-', '-lhd-', '-lh5-', '-lh1-', '-lz4-', '-lzs-', '-lh9-', '-lH5-', '-lha-']);
  const content = randBytes(rnd(40));
  const body = method === '-lh0-' || method === '-lz4-' ? content : randBytes(rnd(30));
  const crc = rnd(8) === 0 ? rnd(65536) : crc16(new Uint8Array(content));
  const name = pick(NAMES);
  const exts: [number, number[]][] = [];
  for (let i = rnd(4); i > 0; i--) exts.push([pick([1, 2, 0x40, 0x54]), pick([[...enc.encode('dir')], [0x64, 0xff, 0x65, 0xff], [0x8e, 0xca], name, randBytes(rnd(5))])]);
  const time = rnd(3) === 0 ? 0 : rnd(2) ? (rnd(128) << 25) | (rnd(16) << 21) | (rnd(32) << 16) | rnd(65536) : rnd(2 ** 31);
  const u32 = (v: number) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, v >>> 24];
  const u16 = (v: number) => [v & 255, (v >>> 8) & 255];
  const m = [...enc.encode(method)];
  if (level === 1) {
    // レベル 1: 最初の拡張ヘッダーの大きさは頭の最後の 2 バイト。拡張ヘッダーの最後は次の大きさ 0。詰めた大きさは拡張ヘッダーを含む
    const parts = exts.map(([t, b]) => [t, ...b]);
    const sizes = parts.map(p => p.length + 2);
    const ext1 = parts.flatMap((p, i) => [...p, ...u16(i + 1 < sizes.length ? sizes[i + 1] : 0)]);
    const packed = body.length + ext1.length + (rnd(10) === 0 ? rnd(9) - 4 : 0);
    const h = [...m, ...u32(packed), ...u32(content.length), ...u32(time), 0x20, 1, name.length, ...name, ...u16(crc), 0x4d, ...u16(sizes.length ? sizes[0] : 0)];
    let s = 0; for (const c of h) s = (s + c) & 255;
    return [h.length, rnd(15) === 0 ? rnd(256) : s, ...h, ...ext1, ...body];
  }
  if (level === 0) {
    const packed = body.length + (rnd(10) === 0 ? rnd(9) - 4 : 0);
    const h = [...m, ...u32(packed), ...u32(content.length), ...u32(time), 0x20, 0, name.length, ...name, ...u16(crc)];
    let s = 0; for (const c of h) s = (s + c) & 255;
    return [rnd(20) === 0 ? rnd(256) : h.length, rnd(15) === 0 ? rnd(256) : s, ...h, ...body];
  }
  const w = level === 3 ? 4 : 2;
  const parts = [[1, ...name], ...exts.map(([t, b]) => [t, ...b])].filter(() => rnd(6) !== 0);
  const sizes = parts.map(p => p.length + w);
  const ext = parts.flatMap((p, i) => { const nx = i + 1 < sizes.length ? sizes[i + 1] : 0; return [...p, ...(w === 4 ? u32(nx) : u16(nx))]; });
  const first = sizes.length ? sizes[0] : 0;
  const packed = body.length + (rnd(10) === 0 ? rnd(9) - 4 : 0);
  if (level === 2) {
    const total = 26 + ext.length + (rnd(12) === 0 ? rnd(5) - 2 : 0);
    return [...u16(total), ...m, ...u32(packed), ...u32(content.length), ...u32(time), 0x20, 2, ...u16(crc), 0x55, ...u16(first), ...ext, ...body];
  }
  const total = 32 + ext.length + (rnd(12) === 0 ? rnd(5) - 2 : 0);
  return [...u16(rnd(10) === 0 ? 2 : 4), ...m, ...u32(packed), ...u32(content.length), ...u32(time), 0x20, level, ...u16(crc), 0x55, ...u32(total), ...u32(first), ...ext, ...body];
}
function lzhArchive(): Uint8Array {
  let a: number[] = [];
  if (rnd(8) === 0) a.push(0x4d, 0x5a, ...randBytes(rnd(60)));
  for (let i = rnd(5); i >= 0; i--) a.push(...lzhMember());
  if (rnd(2)) a.push(0);
  for (let i = rnd(3); i > 0; i--) { const at = rnd(a.length + 1); a[at] = rnd(256); }
  if (rnd(6) === 0) a = a.slice(0, rnd(a.length + 1));
  return new Uint8Array(a);
}

// ---- tar ----
function octal(v: number, len: number): number[] {
  switch (rnd(9)) {
    case 0: { const b = [0x80, ...randBytes(len - 1)]; return b; }
    case 1: return [...enc.encode(' +' + v.toString(8))].concat(Array(len).fill(0)).slice(0, len);
    case 2: return [...enc.encode('-' + v.toString(8) + ' ')].concat(Array(len).fill(0)).slice(0, len);
    case 3: return [...enc.encode('\n' + v.toString(8) + '\x00 ')].concat(Array(len).fill(0x20)).slice(0, len);
    case 4: return Array(len).fill(rnd(2) ? 0 : 0x20);
    case 5: return [0xa0, ...enc.encode(v.toString(8) + '9'), 0, 0x0b].concat(Array(len).fill(0)).slice(0, len);
    case 6: return [0, ...enc.encode('7')].concat(Array(len).fill(0)).slice(0, len);
    default: return [...enc.encode(v.toString(8).padStart(len - 1, '0').slice(-(len - 1))), 0];
  }
}
function tarHeader(name: number[], size: number, type: number, prefix: number[] | null, sizeField?: number[]): number[] {
  const h = Array(512).fill(0);
  name.slice(0, 100).forEach((c, i) => { h[i] = c; });
  octal(0o644, 8).forEach((c, i) => { h[100 + i] = c; });
  (sizeField || [...enc.encode(size.toString(8).padStart(11, '0')), 0]).forEach((c, i) => { h[124 + i] = c; });
  (rnd(3) ? octal(rnd(2 ** 31), 12) : [...enc.encode('14000000000'), 0]).forEach((c, i) => { h[136 + i] = c; });
  h[156] = type;
  if (prefix) { [...enc.encode('ustar'), rnd(6) ? 0 : 0x20].forEach((c, i) => { h[257 + i] = c; }); prefix.slice(0, 155).forEach((c, i) => { h[345 + i] = c; }); }
  let s = 0;
  for (let i = 0; i < 512; i++) s += i >= 148 && i < 156 ? 32 : h[i];
  const sf = rnd(12) === 0 ? octal(s + rnd(3) - 1, 8) : rnd(4) === 0 ? [...enc.encode(s.toString(8).padStart(6, '0')), 0, 0x20] : [...enc.encode(s.toString(8).padStart(7, '0')), 0];
  sf.forEach((c, i) => { h[148 + i] = c; });
  return h;
}
function tarArchive(): Uint8Array {
  const a: number[] = [];
  for (let i = rnd(6); i >= 0; i--) {
    const kind = rnd(10);
    let type = pick([0x30, 0x30, 0, 0x35, 0x37, 0x31, 0x32, 0x33, 0x67, 0x4b]);
    let body = randBytes(rnd(700));
    if (kind === 0) { type = 0x4c; body = [...pick(NAMES), ...enc.encode('/long/name'), ...(rnd(2) ? [0, 0x41] : [])]; }
    if (kind === 1) {
      type = 0x78;
      const v = pick([[...enc.encode('dir/写真.txt')], [0x80, 0x41], [0xef, 0xbb, 0xbf, 0x41], [...enc.encode('d/')], []]);
      const lines = [[...enc.encode('20 mtime=1.5\n')], [...enc.encode((rnd(99) + 1) + ' path='), ...v, ...(rnd(5) ? [0x0a] : [])], [...enc.encode('7 path\n')], [0xe3, 0x0a], [...enc.encode('x path=no\n')]];
      body = [...(rnd(4) === 0 ? [0xef, 0xbb, 0xbf] : []), ...Array.from({ length: rnd(4) + 1 }, () => pick(lines)).flat()];
    }
    const name = rnd(6) === 0 ? [...pick(NAMES), 0x2f] : pick(NAMES);
    const prefix = rnd(4) === 0 ? pick(NAMES) : null;
    const sizeField = rnd(15) === 0 ? octal(body.length, 12) : undefined;
    a.push(...tarHeader(name.length ? name : [0x78], body.length, type, prefix, sizeField));
    a.push(...body, ...Array((512 - body.length % 512) % 512).fill(0));
  }
  if (rnd(2)) a.push(...Array(1024).fill(0));
  for (let i = rnd(3); i > 0; i--) { const at = rnd(a.length + 1); a[at] = rnd(256); }
  return new Uint8Array(rnd(8) === 0 ? a.slice(0, rnd(a.length + 1)) : a);
}

// ---- gz ----
function gzHeader(): Uint8Array {
  const flg = rnd(32);
  const h = [0x1f, 0x8b, 8, flg, ...randBytes(6)];
  if (flg & 4) { const x = randBytes(rnd(8)); h.push(x.length + (rnd(6) === 0 ? rnd(20) : 0), 0, ...x); }
  if (flg & 8) h.push(...pick([[...enc.encode('a/b\\c.txt')], ...NAMES]), ...(rnd(8) ? [0] : []));
  const b = new Uint8Array(rnd(10) === 0 ? h.slice(0, rnd(h.length + 1)) : h);
  if (rnd(10) === 0) b[rnd(b.length || 1)] = rnd(256);
  return b;
}
function gzMembers(): Uint8Array {
  const parts: Uint8Array[] = [];
  for (let i = rnd(3); i >= 0; i--) {
    let g = new Uint8Array(zlib.gzipSync(new Uint8Array(randBytes(rnd(3) ? rnd(200) : 5000).map(x => (rnd(3) ? 65 : x)))));
    if (rnd(4) === 0) { const name = [...enc.encode('n.txt'), 0]; g = new Uint8Array([...g.slice(0, 3), g[3] | 8 | (rnd(2) ? 16 : 0) | (rnd(2) ? 2 : 0), ...g.slice(4, 10), ...name, ...((g[3] | 8 | 16) & 16 ? [0x63, 0] : []), 0, 0, ...g.slice(10)]); }
    parts.push(g);
  }
  if (rnd(3) === 0) parts.push(new Uint8Array(rnd(600)));
  let a = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { a.set(p, o); o += p.length; }
  if (rnd(5) === 0) a[rnd(a.length)] ^= 1 << rnd(8);
  if (rnd(6) === 0) a = a.slice(0, rnd(a.length + 1));
  return a;
}

describe('LZH・tar・gz の目次 (archive_toc.rs) が 0.9962 の TypeScript と同じ', () => {
  test('LZH (lzhEntries・lzhHeads・目次を作る所)', async () => {
    let hits = 0, ents = 0;
    for (let i = 0; i < FUZZ; i++) {
      const a = lzhArchive();
      const n = await sumL(() => leN(a)), t = await sumL(() => leT(a));
      expect(n, 'lzhEntries ' + i).toEqual(t);
      expect(await sumL(() => lhN(new Blob([a]))), 'lzhHeads ' + i).toEqual(await sumL(() => lhT(new Blob([a]))));
      forgetArchiveList();
      expect(await sumL(() => listArchive(new Blob([a]), 'lzh')), 'listArchive ' + i).toEqual(await sumL(() => listArchiveNow(new Blob([a]), 'lzh')));
      if ('ok' in n && n.ok.list.length) { hits++; ents += n.ok.list.length; }
    }
    console.log('LZH: 目次が読めた書庫 ' + hits + ' 個 (' + ents + ' 件)');
    expect(hits).toBeGreaterThan(FUZZ / 10);
  });
  test('tar・tar.gz', async () => {
    let hits = 0, ents = 0;
    for (let i = 0; i < FUZZ; i++) {
      const a = tarArchive();
      forgetArchiveList();
      const n = await sumL(() => listArchive(new Blob([a]), 'tar'));
      expect(n, 'tar ' + i).toEqual(await sumL(() => listArchiveNow(new Blob([a]), 'tar')));
      if (i % 10 === 0) {
        const g = new Uint8Array(zlib.gzipSync(a));
        forgetArchiveList();
        expect(await sumL(() => listArchive(new Blob([g]), 'tgz')), 'tgz ' + i).toEqual(await sumL(() => listArchiveNow(new Blob([g]), 'tgz')));
      }
      if ('ok' in n && n.ok.list.length) { hits++; ents += n.ok.list.length; }
    }
    console.log('tar: 目次が読めた書庫 ' + hits + ' 個 (' + ents + ' 件)');
    expect(hits).toBeGreaterThan(FUZZ / 10);
  });
  test('gzip の頭の名前・メンバーが 2 つ以上の gzip', async () => {
    let names = 0, joined = 0;
    for (let i = 0; i < FUZZ; i++) {
      const h = gzHeader();
      const n = gzN(h);
      expect(n, 'gzName ' + i).toBe(gzT(h));
      if (n) names++;
      const a = gzMembers();
      const lim = rnd(4) === 0 ? rnd(3000) : 1 << 20;
      const rn = await runA(() => { const r = gmN(a, lim); return r && [...r]; });
      expect(rn, 'gunzipMembers ' + i).toEqual(await runA(() => { const r = gmT(a, lim); return r && [...r]; }));
      if ('ok' in rn && rn.ok) joined++;
      if (i % 10 === 0) {
        forgetArchiveList();
        const b = Object.assign(new Blob([a]), { name: 'x.gz' });
        expect(await sumL(() => listArchive(b, 'gz')), 'gz ' + i).toEqual(await sumL(() => listArchiveNow(b, 'gz')));
      }
    }
    console.log('gz: 名前 ' + names + ' 個・つないだ ' + joined + ' 個');
    expect(names).toBeGreaterThan(FUZZ / 20);
    expect(joined).toBeGreaterThan(FUZZ / 10);
  });
  test('件数の上限 (ZIP_ENTRIES) を超える LZH', async () => {
    // レベル 0 の -lh0- の中身 0 バイトを上限 + 2 個並べる
    const h = [...enc.encode('-lh0-'), 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x21, 0x40, 0x20, 0, 1, 0x61, 0, 0];
    let s = 0; for (const c of h) s = (s + c) & 255;
    const one = [h.length, s, ...h];
    const k = ZIP_ENTRIES + 2;
    const a = new Uint8Array(one.length * k + 1);
    for (let i = 0; i < k; i++) a.set(one, i * one.length);
    const n = leN(a), t = leT(a);
    expect(n.length).toBe(ZIP_ENTRIES);
    expect(n.omitted).toBe(1);
    expect(sum(n)).toEqual(sum(t));
  });
  test('空・短い入力', async () => {
    for (const a of [new Uint8Array(0), new Uint8Array([0]), new Uint8Array([0x4d, 0x5a]), new Uint8Array(30), new Uint8Array(512), new Uint8Array([0x1f, 0x8b])]) {
      expect(await sumL(() => leN(a))).toEqual(await sumL(() => leT(a)));
      expect(gzN(a)).toBe(gzT(a));
      expect(gmN(a, 100)).toEqual(gmT(a, 100));
      for (const k of ['lzh', 'tar', 'gz'] as const) { forgetArchiveList(); expect(await sumL(() => listArchive(new Blob([a]), k)), k).toEqual(await sumL(() => listArchiveNow(new Blob([a]), k))); }
    }
  });
  const dir = process.env.KERNELS_ARCHIVE;
  test.skipIf(!dir)('手元の見本 (KERNELS_ARCHIVE)', async () => {
    const files: string[] = [];
    const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.(lzh|lha|tar|tgz|gz)$/i.test(e.name)) files.push(p); } };
    walk(dir!);
    let n = 0;
    for (const p of files) {
      const u8 = new Uint8Array(fs.readFileSync(p));
      const kind = /\.(lzh|lha)$/i.test(p) ? 'lzh' : /\.(tgz|tar\.gz)$/i.test(p) ? 'tgz' : /\.tar$/i.test(p) ? 'tar' : 'gz';
      const b = Object.assign(new Blob([u8]), { name: path.basename(p) });
      forgetArchiveList();
      const r = await sumL(() => listArchive(b, kind));
      expect(r, p).toEqual(await sumL(() => listArchiveNow(b, kind)));
      if (kind === 'lzh') expect(await sumL(() => lhN(b)), p).toEqual(await sumL(() => lhT(b)));
      if ('ok' in r) n += r.ok.list.length;
    }
    console.log('見本: ' + files.length + ' 個 (' + n + ' 件)');
  });
});
