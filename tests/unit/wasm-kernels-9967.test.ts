// 【追加 0.9967】DWF の W2D の画像の記録を描ける形にする所 (dwfImageBytes → rust/kernels の dwf_image.rs) が、0.9966 までの TypeScript
// (tests/unit/ref/dwf-image-ts.ts に凍結) と同じバイト列・同じ色・同じ誤りの文を返すかを比べる。前と違ってよいのは、幅・高さが整数でない
// 生の画素 (rgb・rgba・indexed・bitonal) だけ。回数は KERNELS_FUZZ (既定 3000)、種は KERNELS_SEED。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test, vi } from 'vitest';
import { dwfImageBytes } from '../../src/cad-engine/dwf/image';
import * as Ref from './ref/dwf-image-ts';
import { DwfReader } from '../../src/cad-engine/dwf/reader';

// 実物の DWF (KERNELS_DWF) を読むときに、dwf.ts から呼ばれた画像の記録を前の TypeScript にも渡して控える
const seen: unknown[][] = [];
vi.mock('../../src/cad-engine/dwf/image', async orig => {
  const m = await orig<typeof import('../../src/cad-engine/dwf/image')>();
  const r = await import('./ref/dwf-image-ts');
  return { dwfImageBytes: (...a: Parameters<typeof m.dwfImageBytes>) => {
    if (process.env.KERNELS_DWF) seen.push([a[0], a[1], a[2], a.map(String).join('|').length, ...[m, r].map(x => { try { const o = x.dwfImageBytes(...a); return [Buffer.from(o.bytes).toString('base64'), o.ink]; } catch (e) { return String(e); } })]);
    return m.dwfImageBytes(...a);
  } };
});

const N = Number(process.env.KERNELS_FUZZ || 3000);
let seed = Number(process.env.KERNELS_SEED || 9967) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: T[]): T => a[rnd(a.length)];
const bytesOf = (n: number) => { const u = new Uint8Array(n); for (let i = 0; i < n; i++) u[i] = rnd(256); return u; };

const run = (f: () => { bytes: Uint8Array; ink: number[] | null }, data: Uint8Array) => {
  try { const r = f(); return { same: r.bytes === data, hex: Buffer.from(r.bytes).toString('base64'), ink: r.ink }; }
  catch (e) { return { err: (e as Error).constructor.name + ': ' + (e as Error).message }; }
};

function tiffHead(le: boolean): Uint8Array {
  const n = rnd(6), ifd = rnd(8) === 0 ? rnd(400) : 8;
  const b = bytesOf(Math.max(8, ifd + 2 + n * 12 + rnd(30)));
  const dv = new DataView(b.buffer);
  b.set(le ? [0x49, 0x49, 0x2a, 0] : [0x4d, 0x4d, 0, 0x2a]);
  dv.setUint32(4, ifd, le);
  if (ifd + 2 <= b.length) dv.setUint16(ifd, rnd(5) === 0 ? rnd(65536) : n, le);
  for (let i = 0; i < n && ifd + 2 + i * 12 + 12 <= b.length; i++) {
    const a = ifd + 2 + i * 12;
    dv.setUint16(a, pick([262, 262, 256, 259, rnd(65536)]), le);
    dv.setUint16(a + 2, pick([3, 4, 3, rnd(13)]), le);
  }
  return rnd(10) === 0 ? b.subarray(0, rnd(9)) : b;
}

describe('DWF の画像 (dwf_image.rs) が 0.9966 の TypeScript と同じ', () => {
  test(`乱した画像の記録 ${N} 個`, () => {
    let ok = 0, err = 0, ink = 0;
    for (let i = 0; i < N; i++) {
      const format = pick(['png', 'PNG', ' jpeg ', 'jpg', 'rgb', 'RGBA', 'indexed', 'mapped', 'bitonal', 'Bitonal-Mapped', 'bitonal mapped', 'group4', 'group4x', 'Group4X_Mapped', 'group3x_mapped', 'x', '\u3000rgb', 'constructor', '']);
      const cols = rnd(15) === 0 ? pick([0, -1, NaN, 2.5, 1e10]) : 1 + rnd(rnd(4) === 0 ? 300 : 20);
      const rows = rnd(15) === 0 ? pick([0, -3, 1.5]) : 1 + rnd(rnd(4) === 0 ? 300 : 20);
      const mapN = pick([0, 1, 2, 2, 16, 256, 257, rnd(10)]);
      const map = Array.from({ length: mapN * 4 + (rnd(8) === 0 ? rnd(4) : 0) }, () => rnd(10) === 0 ? pick([300, -1, 2.7]) : rnd(256));
      const f = format.trim().toLowerCase().replace(/[\s-]/g, '_');
      const px = Number.isFinite(cols * rows) && cols * rows < 1e6 ? cols * rows : 10;
      let data: Uint8Array;
      const r = rnd(10);
      if (r === 0) data = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...bytesOf(rnd(20))]);
      else if (r === 1) data = new Uint8Array([0xff, 0xd8, ...bytesOf(rnd(20))]);
      else if (r === 2) data = tiffHead(rnd(2) === 0);
      else {
        const need = f === 'rgb' ? px * 3 : f === 'rgba' ? px * 4 : f === 'bitonal' || f === 'bitonal_mapped' ? ((cols + 7) >> 3) * rows : f.startsWith('group4') ? rnd(200) : px;
        const n = Number.isInteger(need) && need >= 0 && need < 4e6 ? need + (rnd(6) === 0 ? rnd(3) - 1 : 0) : rnd(30);
        data = bytesOf(Math.max(0, n));
        if ((f === 'indexed' || f === 'mapped') && rnd(3)) for (let k = 0; k < data.length; k++) data[k] %= Math.max(1, mapN);
      }
      const g = run(() => dwfImageBytes(format, cols, rows, map, data), data);
      const e = run(() => Ref.dwfImageBytes(format, cols, rows, map, data), data);
      const frac = !(Number.isInteger(cols) && Number.isInteger(rows)) && /^(rgb|rgba|indexed|mapped|bitonal|bitonal_mapped)$/.test(f) && 'err' in g && g.err === 'RangeError: 画素がありません';
      if (!frac) expect(g, 'i=' + i + ' ' + JSON.stringify({ format, cols, rows, mapN, len: data.length })).toStrictEqual(e);
      if ('err' in e) err++; else { ok++; if (e.ink) ink++; }
    }
    console.log('描けた ' + ok + ' (白黒 ' + ink + ')・断った ' + err);
    expect(ok).toBeGreaterThan(N / 4);
    expect(ink).toBeGreaterThan(N / 30);
  });
  test('大きすぎる画像 (上限の前後)', () => {
    for (const [cols, rows] of [[4096, 4096], [4800, 4600], [4500, 4600]]) {
      const data = new Uint8Array(cols * rows * 3);
      const g = run(() => dwfImageBytes('rgb', cols, rows, [], data), data), e = run(() => Ref.dwfImageBytes('rgb', cols, rows, [], data), data);
      expect(g).toStrictEqual(e);
    }
  });
});

describe.skipIf(!process.env.KERNELS_DWF)('実物の DWF (KERNELS_DWF)', () => {
  test('中の画像の記録', async () => {
    seen.length = 0;   // 乱した記録の分は数えない
    const files: string[] = [];
    const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.dwfx?$/i.test(e.name)) files.push(p); } };
    for (const d of process.env.KERNELS_DWF!.split(';')) walk(d);
    for (const f of files) {
      const b = fs.readFileSync(f);
      try { await DwfReader.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer, path.basename(f)); } catch { /* 読めない DWF は数えない */ }
    }
    for (const c of seen) expect(c[5], String(c[0])).toStrictEqual(c[4]);
    console.log('DWF ' + files.length + ' 個・画像の記録 ' + seen.length + ' (形: ' + [...new Set(seen.map(c => c[0]))].join('・') + ')');
  });
});
