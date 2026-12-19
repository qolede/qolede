// 【追加 0.9968】JPEG XL・JPEG XR の先頭の欄 (jxlSize・箱のたどり方・jxrHead・jxrCodestreamSize → rust/kernels の jxl_jxr.rs) と、JPEG XR の画素を
// 8 ビットの RGBA にする所 (jxrToRgba → jxr_rgba) が、0.9967 までの TypeScript (tests/unit/ref/jxl-jxr-ts.ts に凍結) と同じ結果・同じ誤りかを比べる。
// 回数は KERNELS_FUZZ (既定 3000)、種は KERNELS_SEED。KERNELS_JX=フォルダーで実物の .jxl・.jxr・.wdp・.hdp の先頭の欄も比べる。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import * as New from '../../src/app/formats/image/jxl-jxr';
import * as Ref from './ref/jxl-jxr-ts';

const N = Number(process.env.KERNELS_FUZZ || 3000);
let seed = Number(process.env.KERNELS_SEED || 9968) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: T[]): T => a[rnd(a.length)];
const bytesOf = (n: number) => Array.from({ length: n }, () => rnd(256));
const be32 = (v: number) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
const le32 = (v: number) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
const le16 = (v: number) => [v & 255, (v >> 8) & 255];
const cc = (s: string) => Array.from(s, c => c.charCodeAt(0));
const err = (e: unknown) => ({ err: (e as Error).constructor.name + ': ' + (e as Error).message });
const runS = <T>(f: () => T) => { try { return { ok: f() }; } catch (e) { return err(e); } };
const run = async <T>(f: () => Promise<T>) => { try { return { ok: await f() }; } catch (e) { return err(e); } };

const cs = () => [0xFF, 0x0A, ...bytesOf(rnd(4) === 0 ? rnd(6) : 4 + rnd(20))];
function jxlFile(): Uint8Array {
  const r = rnd(4);
  if (r === 0) return new Uint8Array(cs().slice(0, rnd(3) === 0 ? rnd(12) : undefined));
  const a: number[] = [0, 0, 0, 0x0C, 0x4A, 0x58, 0x4C, 0x20, 0x0D, 0x0A, 0x87, 0x0A];
  let idx = 0;
  for (let k = 1 + rnd(6); k > 0; k--) {
    const t = pick(['jxlp', 'jxlp', 'jxlp', 'jxlc', 'Exif', 'ftyp', 'jbrd']);
    let body: number[];
    if (t === 'jxlp') {
      const i = rnd(6) === 0 ? rnd(4) : idx++;
      const lastB = rnd(4) === 0 || k === 1 ? 0x80000000 : 0;
      body = [...be32((i | lastB) >>> 0), ...(idx === 1 ? cs() : bytesOf(rnd(40)))].slice(0, rnd(10) === 0 ? rnd(4) : undefined);
    } else if (t === 'jxlc') body = cs();
    else body = bytesOf(rnd(30));
    const z = rnd(12);
    if (z === 0) a.push(...be32(1), ...cc(t), ...be32(0), ...be32(16 + body.length), ...body);
    else if (z === 1) a.push(...be32(0), ...cc(t), ...body);
    else if (z === 2) a.push(...be32(rnd(12)), ...cc(t), ...body);
    else a.push(...be32(8 + body.length), ...cc(t), ...body);
  }
  return new Uint8Array(a.slice(0, rnd(10) === 0 ? rnd(a.length + 1) : a.length));
}
function jxrFile(): Uint8Array {
  const n = rnd(8), ifd = rnd(8) === 0 ? rnd(300) : 8;
  const a = new Uint8Array(Math.max(8, ifd + 2 + n * 12 + 40 + rnd(40)));
  for (let i = 0; i < a.length; i++) a[i] = rnd(256);
  const dv = new DataView(a.buffer);
  a.set([0x49, 0x49, 0xBC, pick([1, 0])]);
  dv.setUint32(4, ifd, true);
  if (ifd + 2 <= a.length) dv.setUint16(ifd, rnd(6) === 0 ? rnd(65536) : n, true);
  const csAt = ifd + 2 + n * 12;
  for (let i = 0; i < n && ifd + 2 + i * 12 + 12 <= a.length; i++) {
    const e = ifd + 2 + i * 12;
    const tag = pick([0xBC80, 0xBC81, 0xBC01, 0xBCC0, 0xBC80, 0xBC81, rnd(65536)]);
    dv.setUint16(e, tag, true);
    dv.setUint16(e + 2, pick([1, 3, 4, rnd(13)]), true);
    dv.setUint32(e + 4, tag === 0xBC01 && rnd(3) ? 16 : rnd(20), true);
    dv.setUint32(e + 8, tag === 0xBC01 ? rnd(a.length) : tag === 0xBCC0 ? (rnd(3) ? csAt : rnd(400)) : rnd(4) === 0 ? rnd(2 ** 32) : rnd(5000), true);
  }
  if (rnd(2) && csAt + 20 <= a.length) { a.set(cc('WMPHOTO\0'), csAt); a[csAt + 8] = rnd(4) ? 0x11 : rnd(256); }
  return a.subarray(0, rnd(10) === 0 ? rnd(a.length + 1) : a.length);
}

describe('JPEG XL・JPEG XR の先頭の欄 (jxl_jxr.rs)', () => {
  test(`乱したファイル ${N} 個`, async () => {
    let jxl = 0, jxr = 0;
    for (let i = 0; i < N; i++) {
      const f = rnd(2) ? jxlFile() : jxrFile();
      const blob = new Blob([f as BlobPart]);
      const g = await run(() => New.readJxHead(blob)), r = await run(() => Ref.readJxHead(blob));
      expect(g, 'i=' + i).toStrictEqual(r);
      if ('ok' in r && r.ok) { if (r.ok.kind === 'jxl') jxl++; else jxr++; }
      expect(runS(() => New.jxlSize(f)), 'size ' + i).toStrictEqual(runS(() => Ref.jxlSize(f)));
      expect(runS(() => New.jxrHead(f)), 'head ' + i).toStrictEqual(runS(() => Ref.jxrHead(f)));
      const c = f.subarray(rnd(Math.max(1, f.length)));
      expect(New.jxrCodestreamSize(c)).toStrictEqual(Ref.jxrCodestreamSize(c));
    }
    console.log('読めた JPEG XL ' + jxl + '・JPEG XR ' + jxr);
    expect(jxl).toBeGreaterThan(N / 20);
    expect(jxr).toBeGreaterThan(N / 20);
  });
});

describe('JPEG XR の画素を RGBA に (jxr_rgba)', () => {
  test(`乱した画素 ${N} 個`, () => {
    let ok = 0;
    for (let i = 0; i < N; i++) {
      const bd = pick([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 15, 1, 1, 2, 4, 7, 11]);
      const cf = pick([0, 3, 4, 5, 6, 7, 8, 7, 7, 0, 6, 1, 9]);
      const bits = bd === 1 ? 8 : [2, 3, 4].includes(bd) ? 16 : [5, 6, 7].includes(bd) ? 32 : 8;
      const ch = rnd(10) === 0 ? rnd(6) : pick([1, 3, 4, 5, 2]);
      const bpp = rnd(10) === 0 ? rnd(140) : ch * bits + (rnd(4) === 0 ? bits : 0);
      const w = 1 + rnd(12), h = 1 + rnd(8);
      const rowBytes = bd === 0 || bd === 15 ? (w + 7) >> 3 : bd === 8 || bd === 10 ? w * 2 : bd === 9 || cf === 8 ? w * 4 : w * Math.ceil(bpp / 8);
      const stride = rowBytes + (rnd(4) === 0 ? rnd(8) : 0);
      const len = rnd(8) === 0 ? rnd(stride * h + 1) : stride * h;
      const u = new Uint8Array(bytesOf(len));
      if ([4, 7].includes(bd) && rnd(2)) { const dv = new DataView(u.buffer); for (let k = 0; k + 4 <= len; k += 4) { if (bd === 7) dv.setFloat32(k, pick([0.5, 1.5, -1, NaN, Infinity, Math.random()]), true); } }
      const info = { width: w, height: h, stride, bpp, ch, cf, bd, grBit: pick([0, 0x10, 0x20 | 0x10, 0x40, 0x40 | 0x10, rnd(256)]), bw: rnd(2) };
      const g = runS(() => New.jxrToRgba(u, info)), r = runS(() => Ref.jxrToRgba(u, info));
      const norm = (x: any) => 'ok' in x ? { ...x.ok, rgba: Buffer.from(x.ok.rgba).toString('base64'), cls: x.ok.rgba.constructor.name } : x;
      expect(norm(g), 'i=' + i + ' ' + JSON.stringify(info) + ' len=' + len).toStrictEqual(norm(r));
      if ('ok' in r) ok++;
    }
    console.log('変換できた ' + ok);
    expect(ok).toBeGreaterThan(N / 4);
  });
});

describe.skipIf(!process.env.KERNELS_JX)('実物 (KERNELS_JX)', () => {
  test('先頭の欄', async () => {
    const files: string[] = [];
    const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.(jxl|jxr|wdp|hdp)$/i.test(e.name)) files.push(p); } };
    for (const d of process.env.KERNELS_JX!.split(';')) walk(d);
    for (const f of files) {
      const blob = new Blob([fs.readFileSync(f)]);
      expect(await run(() => New.readJxHead(blob)), f).toStrictEqual(await run(() => Ref.readJxHead(blob)));
    }
    console.log('実物 ' + files.length + ' 個');
  });
});
