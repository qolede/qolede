// 【追加 0.9961】rust/kernels (WebAssembly) の DWG・DXF の埋め込み縮小画像 (cad_thumb.rs) が、0.9731 までの TypeScript
// (tests/unit/ref/cad-thumb-ts.ts に凍結) と同じ結果 (置き場の位置・選んだ画像・取り出したバイト・RGBA の画素・一覧に合わせた画素・
// 止まるときの例外の種類) を返すことを、手で組み立てた DWG・DXF・DIB とそれを壊したもので確かめる。
// 手元の見本: KERNELS_CAD_THUMB=<フォルダー> の *.dwg・*.dxf (下のフォルダーも) をすべて比べる。
// 回数は KERNELS_FUZZ (既定 3000)、乱数の種は KERNELS_SEED。
import { describe, expect, test } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import * as N from '../../src/cad-engine/common/thumb';
import * as T from './ref/cad-thumb-ts';

const FUZZ = Number(process.env.KERNELS_FUZZ || 3000);
let seed = Number(process.env.KERNELS_SEED || 9961);
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
const SENT = [0x1F, 0x25, 0x6D, 0x07, 0xD4, 0x36, 0x28, 0x28, 0x9D, 0x57, 0xCA, 0x3F, 0x9D, 0x44, 0x10, 0x2B];

/** 結果か例外 (種類と知らせ) を比べられる形に */
function run<R>(f: () => R): unknown {
  try {
    const r = f() as unknown;
    if (r && typeof r === 'object' && 'rgba' in r) { const t = r as N.ThumbRgba; return { w: t.width, h: t.height, rgba: Buffer.from(t.rgba).toString('base64') }; }
    if (r && typeof r === 'object' && 'bytes' in r) { const t = r as N.CadThumbRaw; return { kind: t.kind, bytes: Buffer.from(t.bytes).toString('base64') }; }
    return r;
  } catch (e) { return { throw: (e as Error).constructor.name }; }
}
async function runA<R>(f: () => Promise<R>): Promise<unknown> {
  let v: R;
  try { v = await f(); } catch (e) { return { throw: (e as Error).constructor.name }; }
  return run(() => v);
}

/** 乱れた DIB (頭の大きさ・幅・高さ・ビット数・圧縮・色の数・印を乱す) */
function randDib(): Uint8Array {
  const hs = [40, 40, 40, 108, 124, 12, 41 + rnd(70), 300][rnd(8)];
  const w = rnd(10) ? 1 + rnd(20) : [0, -1, 5000, 4096][rnd(4)];
  const h = rnd(10) ? (1 + rnd(20)) * (rnd(2) ? 1 : -1) : [0, -2147483648, 4097, -4096][rnd(4)];
  const bpp = [1, 4, 8, 24, 32, 32, 16, 2][rnd(8)];
  const comp = rnd(4) ? (bpp === 32 && rnd(2) ? 3 : 0) : rnd(5);
  const used = rnd(3) ? 0 : [1, 2, 3, 16, 255, 256, 257, 0xFFFFFFFF][rnd(8)];
  const nCol = bpp <= 8 ? (used > 0 && used <= 1 << bpp ? used : 1 << bpp) : (used <= 256 ? used : 0);
  const stride = ((Math.max(1, Math.min(w, 64)) * bpp + 31) >> 5) * 4;
  const body = hs + (comp === 3 && hs === 40 ? 12 : 0) + nCol * 4 + stride * Math.min(Math.abs(h), 64);
  const len = rnd(6) ? body : Math.max(0, body + rnd(40) - 30);
  const b = new Uint8Array(Math.max(len, 0));
  for (let i = 0; i < b.length; i++) b[i] = rnd(4) ? rnd(256) : [0, 255, 7][rnd(3)];
  const dv = new DataView(b.buffer);
  const set = (f: () => void) => { try { f(); } catch { /* 短いときは書けない */ } };
  set(() => dv.setUint32(0, hs, true)); set(() => dv.setInt32(4, w, true)); set(() => dv.setInt32(8, h, true));
  set(() => dv.setUint16(14, bpp, true)); set(() => dv.setUint32(16, comp, true)); set(() => dv.setUint32(32, used >>> 0, true));
  if (comp === 3 && rnd(2)) {
    const masks = [[0xFF0000, 0xFF00, 0xFF], [0xFF, 0xFF00, 0xFF0000], [0x7C00, 0x3E0, 0x1F], [0xF800, 0x7E0, 0x1F], [0, 0, 0], [0xFFFFFFFF, 1, 0x80000000], [rnd(1 << 30) * 4, rnd(65536), rnd(256) << 24]][rnd(7)];
    masks.forEach((m, i) => set(() => dv.setUint32(40 + 4 * i, m >>> 0, true)));
  }
  if (rnd(3) === 0 && bpp <= 8) {   // 色の少ない絵 (一覧の地の色を決める所)
    for (let i = hs + nCol * 4; i < b.length; i++) b[i] = rnd(3) ? 0 : 0x11;
  }
  return b;
}

/** 乱れた DWG (版・置き場の位置・印・項目を乱す)。中身の画像は DIB か PNG の頭 */
function randDwg(): Uint8Array {
  const ver = ['AC1012', 'AC1015', 'AC1018', 'AC1032', 'AC1009', 'AC1011', 'AC10x5', 'AC2000', 'AC1099'][rnd(9)];
  const addr = rnd(8) ? 0x40 + rnd(64) : [0, 16, 17, 0xFFFFFFF0][rnd(4)];
  const n = rnd(5);
  const img = rnd(2) ? randDib() : png(rnd(5) ? 1 + rnd(5000) : 0, 1 + rnd(5000), rnd(4) ? 0 : 1);
  const dirLen = 21 + 9 * n, start = (addr < 0x1000 ? addr : 0x40) + dirLen + 16;
  const u8 = new Uint8Array(Math.max(17, start + img.length + rnd(3) * 7)), dv = new DataView(u8.buffer);
  u8.set([...ver].map(c => c.charCodeAt(0)));
  dv.setUint32(13, addr >>> 0, true);
  if (addr < 0x1000 && addr + dirLen <= u8.length) {
    if (rnd(10)) u8.set(SENT, addr); else u8.set(SENT.map(x => x ^ (rnd(2) ? 1 : 0)), addr);
    u8[addr + 20] = rnd(6) ? n : 255;
    for (let i = 0; i < n; i++) {
      const p = addr + 21 + 9 * i;
      u8[p] = [1, 2, 3, 6, 6, 2, 9][rnd(7)];
      dv.setUint32(p + 1, rnd(6) ? start : rnd(u8.length + 10), true);
      dv.setUint32(p + 5, rnd(6) ? img.length : [0, 7, 8, 8 << 20, (8 << 20) + 1, rnd(img.length + 5)][rnd(6)], true);
    }
  }
  u8.set(img.subarray(0, Math.max(0, u8.length - start)), Math.min(start, u8.length));
  return u8;
}
/** PNG の頭だけ (IHDR の幅・高さ)。bad = 1 で IHDR を崩す */
function png(w: number, h: number, bad = 0): Uint8Array {
  const b = new Uint8Array(40 + rnd(20)), dv = new DataView(b.buffer);
  b.set([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 13]);
  b.set([...'IHDR'].map(c => c.charCodeAt(0) ^ bad), 12);
  dv.setUint32(16, w); dv.setUint32(20, h);
  return b;
}

/** 乱れた文字・2 進の DXF の終わりの方 */
function randDxf(): Uint8Array {
  const img = [randDib, () => png(1 + rnd(200), 1 + rnd(5000)), () => new Uint8Array(rnd(60)).map(() => rnd(256))][rnd(3)]();
  const withBm = rnd(4) === 0;
  const body = withBm ? new Uint8Array([0x42, 0x4D, ...new Array(12).fill(0), ...img]) : img;
  if (rnd(2)) {
    const hex = [...body].map(b => b.toString(16)[rnd(2) ? 'toUpperCase' : 'toLowerCase']().padStart(2, '0')).join('');
    const nl = ['\r\n', '\n', '\r\r\n'][rnd(3)];
    const lines = ['  0', 'SECTION', '  2', 'THUMBNAILIMAGE' + (rnd(10) ? '' : ' '), ' 90', String(body.length)];
    const step = 2 + rnd(60);
    for (let i = 0; i < hex.length; i += step) {
      let v = hex.slice(i, i + step);
      if (!rnd(40)) v = v.slice(1);
      if (!rnd(40)) v += 'G';
      if (!rnd(30)) v = '\xA0' + v + ' \t';
      lines.push(rnd(30) ? '310' : [' 310 ', '311', '\x85310'][rnd(3)], v);
    }
    if (rnd(8)) lines.push('  0', 'ENDSEC');
    lines.push('  0', 'EOF', '');
    const s = '  0' + nl + 'SECTION' + nl + lines.join(nl);
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 255;
    if (!rnd(10)) for (let k = 0; k < 3; k++) out[rnd(out.length)] = rnd(256);
    return out;
  }
  const parts: number[] = [...'AutoCAD Binary DXF\r\n\x1a\0'].map(c => c.charCodeAt(0));
  const code = (c: number) => parts.push(c & 255, c >> 8), str = (s: string) => parts.push(...[...s].map(c => c.charCodeAt(0)), 0);
  code(0); str('SECTION'); code(2); str('THUMBNAILIMAGE'); if (rnd(5)) { code(90); parts.push(body.length & 255, (body.length >> 8) & 255, 0, 0); }
  const step = 1 + rnd(255);
  for (let i = 0; i < body.length; i += step) { const s = body.subarray(i, i + step); code(rnd(50) ? 310 : 311); parts.push(s.length, ...s); }
  if (rnd(8)) { code(0); str('ENDSEC'); }
  const out = new Uint8Array(parts);
  if (!rnd(10)) for (let k = 0; k < 3; k++) out[rnd(out.length)] = rnd(256);
  return rnd(8) ? out : out.subarray(0, rnd(out.length));
}

/** 結果のあった数 (乱した入力が読める所まで届いているかの目安) */
const hit = { dib: 0, dwg: 0, dxf: 0 };
/** PNG を画素にする代わり (ブラウザの代わりに、バイトから決まった絵を作る。一覧の地に合わせる所まで通すため) */
const fakePng = async (b: Uint8Array): Promise<N.ThumbRgba> => { const rgba = new Uint8ClampedArray(64); for (let i = 0; i < 64; i++) rgba[i] = (i & 3) === 3 ? 255 : b[(i * 7) % b.length] & 0xF0; return { width: 4, height: 4, rgba }; };
const reader = (u8: Uint8Array) => async (s: number, e: number) => u8.slice(s, e);

describe('DWG・DXF の埋め込み縮小画像: Rust と凍結した TypeScript', () => {
  test('DIB を RGBA に・一覧の地に合わせる', () => {
    for (let i = 0; i < FUZZ; i++) {
      const b = randDib();
      const a = run(() => N.dibToRgba(b)), c = run(() => T.dibToRgba(b));
      if (a) hit.dib++;
      expect(a, 'dib ' + i).toEqual(c);
      const tn = (() => { try { return N.dibToRgba(b); } catch { return null; } })(), tt = (() => { try { return T.dibToRgba(b); } catch { return null; } })();
      if (tn && tt) {
        const rn = N.cadThumbForList(tn), rt = T.cadThumbForList(tt);
        expect(rn === null, 'list null ' + i).toBe(rt === null);
        if (rn) expect(rn, 'list same object ' + i).toBe(tn);
        expect(Buffer.from(tn.rgba).equals(Buffer.from(tt.rgba)), 'list ' + i).toBe(true);
      }
    }
  });
  test('一覧の地: 暗い地・明るい地・色の付いた線・同じ数の色', () => {
    for (let i = 0; i < FUZZ; i++) {
      const w = 1 + rnd(30), h = 1 + rnd(30), n = w * h, pal = Array.from({ length: 1 + rnd(5) }, () => [rnd(256), rnd(256), rnd(256)]);
      if (rnd(2)) pal[0] = [rnd(40), rnd(40), rnd(40)];
      if (rnd(3) === 0) pal.push([170 + rnd(86), 170 + rnd(86), 170 + rnd(86)]);
      const rgba = new Uint8ClampedArray(n * 4);
      for (let p = 0; p < n; p++) { const c = pal[rnd(3) ? 0 : rnd(pal.length)]; rgba.set([c[0], c[1], c[2], 255], p * 4); }
      const a = { width: w, height: h, rgba: rgba.slice() }, b = { width: w, height: h, rgba: rgba.slice() };
      const ra = N.cadThumbForList(a), rb = T.cadThumbForList(b);
      expect(ra === null, 'null ' + i).toBe(rb === null);
      expect(Buffer.from(a.rgba).equals(Buffer.from(b.rgba)), 'px ' + i).toBe(true);
    }
  });
  test('DWG の置き場と画像', async () => {
    for (let i = 0; i < FUZZ; i++) {
      const u8 = randDwg();
      const cut = u8.subarray(0, rnd(20) ? 17 : rnd(17));
      expect(run(() => N.dwgThumbAddress(cut)), 'addr cut ' + i).toEqual(run(() => T.dwgThumbAddress(cut)));
      expect(run(() => N.dwgThumbAddress(u8)), 'addr ' + i).toEqual(run(() => T.dwgThumbAddress(u8)));
      const a = T.dwgThumbAddress(u8);
      if (a != null && a < u8.length) {
        const dir = u8.subarray(a), size = rnd(5) ? u8.length : rnd(u8.length * 2);
        expect(run(() => N.dwgThumbPick(dir, size)), 'pick ' + i).toEqual(run(() => T.dwgThumbPick(dir, size)));
      }
      const rd = await runA(() => N.readDwgThumb(reader(u8), u8.length));
      expect(rd, 'read ' + i).toEqual(await runA(() => T.readDwgThumb(reader(u8), u8.length)));
      if (rd) hit.dwg++;
      const f = new File([u8], 'a.dwg');
      expect(await runA(() => N.readEmbeddedCadThumb(f, fakePng)), 'embedded ' + i).toEqual(await runA(() => T.readEmbeddedCadThumb(f, fakePng)));
    }
  });
  test('DXF の THUMBNAILIMAGE', async () => {
    for (let i = 0; i < FUZZ; i++) {
      const u8 = randDxf(), bin = u8[0] === 0x41 && u8[7] === 0x20 && u8[8] === 0x42;
      expect(run(() => N.dxfThumbFromTail(u8, bin)), 'tail ' + i).toEqual(run(() => T.dxfThumbFromTail(u8, bin)));
      expect(run(() => N.dxfThumbFromTail(u8, !bin)), 'tail! ' + i).toEqual(run(() => T.dxfThumbFromTail(u8, !bin)));
      const rd = await runA(() => N.readDxfThumb(reader(u8), u8.length));
      expect(rd, 'read ' + i).toEqual(await runA(() => T.readDxfThumb(reader(u8), u8.length)));
      if (rd) hit.dxf++;
      const f = new File([u8], 'a.DXF');
      expect(await runA(() => N.readEmbeddedCadThumb(f, fakePng)), 'embedded ' + i).toEqual(await runA(() => T.readEmbeddedCadThumb(f, fakePng)));
    }
  });
  test('読めたものの数', () => {
    console.log(`読めた数: DIB ${hit.dib}・DWG ${hit.dwg}・DXF ${hit.dxf} (各 ${FUZZ} 個のうち)`);
    expect(hit.dib * hit.dwg * hit.dxf).toBeGreaterThan(0);
  });
  test('短い・空の入力', () => {
    for (const b of [new Uint8Array(0), new Uint8Array(13), new Uint8Array(17), new Uint8Array(39), new Uint8Array(40)]) {
      expect(run(() => N.dwgThumbAddress(b))).toEqual(run(() => T.dwgThumbAddress(b)));
      expect(run(() => N.dwgThumbPick(b, 100))).toEqual(run(() => T.dwgThumbPick(b, 100)));
      expect(run(() => N.dxfThumbFromTail(b, false))).toEqual(run(() => T.dxfThumbFromTail(b, false)));
      expect(run(() => N.dxfThumbFromTail(b, true))).toEqual(run(() => T.dxfThumbFromTail(b, true)));
      expect(run(() => N.dibToRgba(b))).toEqual(run(() => T.dibToRgba(b)));
    }
  });
  test('BI_BITFIELDS の印が中身の外: 前と同じく RangeError', () => {
    const b = new Uint8Array(48), dv = new DataView(b.buffer);
    dv.setUint32(0, 44, true); dv.setInt32(4, 1, true); dv.setInt32(8, 1, true); dv.setUint16(14, 32, true); dv.setUint32(16, 3, true);
    expect(run(() => N.dibToRgba(b))).toEqual({ throw: 'RangeError' });
    expect(run(() => T.dibToRgba(b))).toEqual({ throw: 'RangeError' });
  });
  const dir = process.env.KERNELS_CAD_THUMB;
  test.skipIf(!dir)('手元の見本 (KERNELS_CAD_THUMB)', async () => {
    const files: string[] = [];
    const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.(dwg|dxf)$/i.test(e.name)) files.push(p); } };
    walk(dir!);
    let n = 0;
    for (const p of files) {
      const u8 = new Uint8Array(fs.readFileSync(p)), f = new File([u8], path.basename(p));
      const a = await runA(() => N.readEmbeddedCadThumb(f, fakePng)), b = await runA(() => T.readEmbeddedCadThumb(f, fakePng));
      expect(a, p).toEqual(b);
      if (a) n++;
    }
    console.log(`見本 ${files.length} 個 (縮小画像あり ${n} 個) で同じ`);
  });
});
