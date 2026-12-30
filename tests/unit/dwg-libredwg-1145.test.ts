import fs from 'node:fs';
import path from 'node:path';
// 【追加 0.1145】LibreDWG 0.15 のセキュリティの直しと突き合わせた直しの試験 (0.1145〜0.1149)。壊れた・細工した入力で止まらない・落ちないこと
import { describe, expect, test } from 'vitest';
import { DwgHelpers } from '../../src/cad-engine/dwg/helpers';
import { Dwg2004Parser } from '../../src/cad-engine/dwg/r2004';
import { Dwg2007Parser } from '../../src/cad-engine/dwg/r2007';
import { Dwg2010Parser } from '../../src/cad-engine/dwg/r2010';
import { FormatError } from '../../src/common/errors';
import { readAcDsSolids } from '../../src/cad-engine/dwg/acds';
import { DwgReader, DxfReader } from '../../src/cad-engine/index';
import { ParseWarn } from '../../src/cad-engine/common/model';
import { DwgKernel } from '../../src/cad-engine/dwg/kernel';

describe('0.1145 オブジェクトの大きさ (MS) は 3 語まで', () => {
  // 【変更 0.11331】DwgHelpers.objectSize を消したので、部品の object_size (dwg_obj_open の頭) で確かめる。返すのは [大きさ, 中身の始まり] か誤りの文
  const u = (...v: number[]) => new Uint8Array(v);
  const size = (d: Uint8Array, at: number) => {
    const K = new DwgKernel(d), st = K.k.dwg_obj_open(at, 0), R = K.R();
    if (st === 3 || st === 4) throw DwgKernel.error(st);
    return [(R[3] - R[2]) / 8, R[2] / 8];
  };
  test('1 語・2 語・3 語を読む (3 語目は 2^30 の桁。後ろは型を読む分の 0)', () => {
    const pad = (...v: number[]) => new Uint8Array([...v, ...new Array(24).fill(0)]);
    expect(size(pad(0x34, 0x12), 0)).toEqual([0x1234, 2]);
    expect(size(pad(0xff, 0xff, 0x01, 0x00), 0)).toEqual([0x7fff + 0x8000, 4]);
    expect(size(pad(0, 0x80, 0, 0x80, 3, 0), 0)).toEqual([3 * 2 ** 30, 6]);
  });
  test('3 語目にも続きの印があれば壊れている', () => {
    expect(() => size(u(0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0, 0), 0)).toThrow(FormatError);
  });
  test('区画の外は形式の誤り', () => {
    expect(() => size(u(0x34), 0)).toThrow(FormatError);
    expect(() => size(u(0x34, 0x12), 2)).toThrow(FormatError);
    expect(() => size(u(0xff, 0xff), 0)).toThrow(FormatError);
  });
  // 0xFF だけの区画を 2 万のハンドルが指す細工。0.1144 までは 1 つごとに区画の終わりまで読み (2 万 × 50 万語)、何十秒も止まった
  for (const [name, P] of [['R2004', Dwg2004Parser], ['R2007', Dwg2007Parser], ['R2010', Dwg2010Parser]] as const) {
    test(name + ': 全部のハンドルを開いてもすぐ終わる', () => {
      const p = new (P as any)(new ArrayBuffer(16));
      p.objectsData = new Uint8Array(1 << 20).fill(0xff);
      p.classMap = new Map();
      for (let i = 0; i < 20000; i++) p.objectMap.set(BigInt(i + 1), i * 2);
      const t0 = performance.now();
      p.scanObjectTypes();
      expect(performance.now() - t0).toBeLessThan(3000);
      expect(p.blockCtrl).toBe(0n);
    });
  }
});

// ---- 0.1146 R11/R12 のブロックの表の行が同じ所を指す細工 (組み立ての道具は dwg-r12-1088.test.ts と同じ) ----
/** バイト列を組み立てる小道具 */
class W {
  a: number[] = [];
  u8(v: number) { this.a.push(v & 255); return this; }
  i16(v: number) { this.a.push(v & 255, (v >> 8) & 255); return this; }
  u32(v: number) { for (let i = 0; i < 4; i++) this.a.push((v >>> (8 * i)) & 255); return this; }
  f64(v: number) { const b = new Uint8Array(new Float64Array([v]).buffer); this.a.push(...b); return this; }
  str(b: number[]) { this.i16(b.length); this.a.push(...b); return this; }
}
const ascii = (s: string) => [...s].map(c => c.charCodeAt(0));
/** 図形の記録 1 つ。crc は R11 から (2 バイト、値は見ない) */
function rec(type: number, flags: number, opts: number, body: (w: W) => void, crc = true, layer = 0) {
  const w = new W(); body(w);
  const size = 8 + w.a.length + (crc ? 2 : 0);
  const h = new W().u8(type).u8(flags).i16(size).i16(layer).i16(opts);
  return [...h.a, ...w.a, ...(crc ? [0, 0] : [])];
}
/** 頭 (0x600 バイト)・図形の節・ブロックの節・追加の節・画層の表を並べた DWG を作る */
function dwgR12(o: { ver?: string; ents: number[]; blocks?: number[]; extra?: number[]; layers?: string[]; blockRows?: { name: string; off: number }[]; cp?: number }) {
  const ver = o.ver || 'AC1009';
  const HEAD = 0x600;
  const u8: number[] = new Array(HEAD).fill(0);
  ascii(ver).forEach((c, i) => { u8[i] = c; });
  const set32 = (at: number, v: number) => { for (let i = 0; i < 4; i++) u8[at + i] = (v >>> (8 * i)) & 255; };
  const set16 = (at: number, v: number) => { u8[at] = v & 255; u8[at + 1] = (v >> 8) & 255; };
  const entStart = HEAD;
  const body = [...o.ents];
  const blkStart = entStart + body.length;
  const blocks = o.blocks || [];
  const extStart = blkStart + blocks.length;
  const extra = o.extra || [];
  const layStart = extStart + extra.length;
  const layRows = (o.layers || []).map(n => { const r = new Array(39).fill(0); ascii(n).forEach((c, i) => { r[1 + i] = c; }); r[35] = 3; r[37] = 255; r[38] = 255; return r; });
  const bRowStart = layStart + layRows.length * 39;
  const bRows = (o.blockRows || []).map(b => { const r = new Array(39).fill(0); ascii(b.name).forEach((c, i) => { r[1 + i] = c; }); for (let i = 0; i < 4; i++) r[35 + i] = ((b.off | 0x40000000) >>> (8 * i)) & 255; return r; });
  set32(0x14, entStart); set32(0x18, blkStart);
  set32(0x1c, blkStart); set32(0x20, blocks.length | 0x40000000);
  set32(0x24, extStart); set32(0x28, extra.length | 0x80000000);
  set16(0x36, 39); set16(0x38, layRows.length); set32(0x3c, layStart);
  set16(0x2c, 39); set16(0x2e, bRows.length); set32(0x32, bRowStart);
  // 図形が無いときの範囲 (1e20・-1e20)
  new Float64Array([1e20, 1e20, 1e20, -1e20, -1e20, -1e20]).forEach((v, i) => { const b = new Uint8Array(new Float64Array([v]).buffer); b.forEach((x, k) => { u8[0x78 + 8 * i + k] = x; }); });
  if (o.cp !== undefined) set16(0x3f9, o.cp);
  const all = [...u8, ...body, ...blocks, ...extra, ...layRows.flat(), ...bRows.flat()];
  return new Uint8Array(all).buffer;
}
const line = (x1: number, y1: number, x2: number, y2: number, crc = true, flags = 4) => rec(1, flags, 0, w => w.f64(x1).f64(y1).f64(x2).f64(y2), crc);

describe('0.1146 R11/R12 のブロックの節を読む記録の数', () => {
  test('5,000 行のブロックがみな ENDBLK の無い 2 万本の線の頭を指しても、すぐ終わる (直す前は 1 億の記録を読んだ)', async () => {
    const blocks: number[] = [];
    for (let i = 0; i < 20000; i++) blocks.push(...line(i, 0, i, 1));
    const blockRows = Array.from({ length: 5000 }, (_, i) => ({ name: 'B' + i, off: 0 }));
    ParseWarn.reset();
    const t0 = performance.now();
    const doc: any = await DwgReader.parse(dwgR12({ ents: line(0, 0, 1, 1), blocks, blockRows }));
    expect(performance.now() - t0).toBeLessThan(5000);
    expect(doc.entities().length).toBe(1);
  });
});

describe('0.1147 下向きのだ円弧のパラメーター (ellipseParams)', () => {
  test('ふつうの値は今までどおり', () => {
    expect(DwgHelpers.ellipseParams(0.5, 2, -1)).toEqual([-2 + Math.PI * 2, -0.5 + Math.PI * 2]);
    expect(DwgHelpers.ellipseParams(0.5, 2, 1)).toEqual([0.5, 2]);
  });
  test('とても大きい値でも止まらず、0〜2π に寄せて幅は変えない (直す前は輪が終わらなかった)', () => {
    const [a, b] = DwgHelpers.ellipseParams(-1e20 - 1, 1e20, -1);
    expect(a).toBeGreaterThanOrEqual(0);
    expect(a).toBeLessThan(Math.PI * 2);
    expect(b - a).toBeCloseTo(2e20 + 1, -5);
    expect(DwgHelpers.ellipseParams(-1e308, 1.7e308, -1)).toEqual([-1e308, 1.7e308]);
  });
});

test('0.1147 DXF の下向きのだ円弧 (210 = 0,0,-1) の 42 が 1e20 でも読み終わる', async () => {
  const dxf = ['0', 'SECTION', '2', 'ENTITIES', '0', 'ELLIPSE', '8', '0', '10', '0', '20', '0', '30', '0', '11', '10', '21', '0', '31', '0',
    '210', '0', '220', '0', '230', '-1', '40', '0.5', '41', '0', '42', '1e20', '0', 'ENDSEC', '0', 'EOF', ''].join('\n');
  const doc: any = await DxfReader.parse(new TextEncoder().encode(dxf).buffer, 'e.dxf');
  expect(doc.entities().length).toBe(1);
});

// ---- 0.1148 データの保管庫 (AcDs) の大きな塊 ----
/** 段 0 = 段の表、段 1 = データの表 (n 件、みな段 2 の記録 0 を指す)、段 2 = データ (大きな塊 1 つ)、段 3 = ページ (1 バイト) */
function acdsBig(n: number, whole: number, pages: number) {
  const S0 = 64, S1 = 160, S2 = S1 + 56 + n * 12, S3 = S2 + 48 + 32 + 128 + 40 + pages * 8;
  const u = new Uint8Array(S3 + 48 + 32 + 8), dv = new DataView(u.buffer);
  const put32 = (p: number, v: number) => dv.setUint32(p, v, true);
  const put64 = (p: number, v: number) => dv.setBigUint64(p, BigInt(v), true);
  const segHead = (p: number, idx: number, size: number, objAlign = 0) => { put32(p + 8, idx); put32(p + 16, size); put32(p + 36, objAlign); };
  put32(24, S0); put32(32, 4); put32(40, 1);
  segHead(S0, 0, 96);
  [S0, S1, S2, S3].forEach((o, i) => put64(S0 + 48 + i * 12, o));
  segHead(S1, 1, 96); put32(S1 + 48, n);
  for (let i = 0; i < n; i++) { put32(S1 + 56 + i * 12, 2); put32(S1 + 60 + i * 12, 0); }
  segHead(S2, 2, 384, 5);
  put64(S2 + 48 + 8, 0xd65); put32(S2 + 48 + 16, 0);
  const D = S2 + 80;
  put32(D, 0xbb106bb1); put64(D + 4, whole); put32(D + 12, pages);
  for (let k = 0; k < pages; k++) put32(D + 36 + k * 8, 3);
  segHead(S3, 3, 64); put64(S3 + 48 + 24, 1); u[S3 + 48 + 32] = 0x41;
  return u;
}
describe('0.1148 データの保管庫 (AcDs) の大きな塊', () => {
  test('ページの無い 64 MB の塊を 2,000 の記録が指しても、何も返さずすぐ終わる', () => {
    const t0 = performance.now();
    expect(readAcDsSolids(acdsBig(2000, 64 * 1024 * 1024, 0)).size).toBe(0);
    expect(performance.now() - t0).toBeLessThan(3000);
  });
  test('同じページを 20 万回並べた塊を 2,000 の記録が指しても、すぐ終わる (記録の数 × ページの数を読まない)', () => {
    const t0 = performance.now();
    expect(readAcDsSolids(acdsBig(2000, 200000, 200000)).size).toBe(0);
    expect(performance.now() - t0).toBeLessThan(3000);
  });
});

describe('0.1149 ページの位置を確かめる (R2004・R2007・R2010)', () => {
  const map = (...pairs: [number, number][]) => {
    const u = new Uint8Array(pairs.length * 8), dv = new DataView(u.buffer);
    pairs.forEach(([id, size], i) => { dv.setInt32(i * 8, id, true); dv.setInt32(i * 8 + 4, size, true); });
    return u;
  };
  test('R2004 形式のページの表: 位置は 0x100 から大きさを足す', () => {
    expect(DwgHelpers.readPageMap(map([1, 0x100], [2, 0x80]), 0x1000)).toEqual([{ id: 1, addr: 0x100, size: 0x100 }, { id: 2, addr: 0x200, size: 0x80 }]);
  });
  test('大きさが負のページで打ち切る (直す前は次のページの位置が負になり、ファイルの終わりから読んだ)', () => {
    const pages = DwgHelpers.readPageMap(map([1, 0x100], [2, -0x400], [3, 0x80]), 0x1000);
    expect(pages.map(p => p.id)).toEqual([1]);
    expect(pages.every(p => p.addr >= 0x100)).toBe(true);
  });
  test('ファイルの終わりより後ろのページで打ち切る (0 の大きさのページを並べても数が増えない)', () => {
    expect(DwgHelpers.readPageMap(map([1, 0x100], [2, 0x2000], [3, 0x80]), 0x1000).map(p => p.id)).toEqual([1, 2]);
    expect(DwgHelpers.readPageMap(map(...Array.from({ length: 1000 }, (_, i) => [i + 1, 0] as [number, number])), 0x1000)).toEqual([]);
  });
  test('R2007: 位置が負のページは読まずに形式の誤り (直す前はファイルの終わりから読んだ)', () => {
    const p: any = new Dwg2007Parser(new ArrayBuffer(0x1000));
    p.pagesMap.set(7, { s: 0x100n, off: -0x200 });
    expect(() => p.readDataSection([{ pId: 7, cSize: 0x40, uSize: 0x40, start: 0 }], 0x40)).toThrow(FormatError);
  });
});

describe('0.1150 違うハンドルが同じオブジェクトの位置を指すときは 1 度だけ読む', () => {
  test('2 つ目からのハンドルは開かない。同じハンドルの読み直しは今までどおり', () => {
    const p: any = new Dwg2004Parser(new ArrayBuffer(16));
    let opened = 0;
    p._openEntity = () => { opened++; throw new Error('試験'); };
    p.objectMap.set(1n, 100); p.objectMap.set(2n, 100); p.objectMap.set(3n, 200);
    ParseWarn.reset();
    p.parseEntity(1n); p.parseEntity(1n); p.parseEntity(2n); p.parseEntity(3n);
    expect(opened).toBe(3);   // 1 (2 回)・3。2 は 1 と同じ位置なので開かない
    expect(p._readVertex(2n)).toBeNull();
    expect(opened).toBe(3);
  });
  const dir = process.env.QD_DWG_R12_SAMPLES;
  test.skipIf(!dir)('見本: LWPOLYLINE の位置を 2 万のハンドルが指しても、図形は増えない', async () => {
    const f = path.join(dir!, 'example_2004.dwg');
    const b = fs.readFileSync(f);
    const P: any = Dwg2004Parser;
    const p: any = new P(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
    p.readFileHeader();
    let off = -1, h0 = 0n;
    for (const [h, o] of p.objectMap) { try { if (p.getObjectReaderAndType(o).type === 77) { off = o; h0 = h; break; } } catch { /* 飛ばす */ } }
    expect(off).toBeGreaterThanOrEqual(0);
    for (let i = 0; i < 20000; i++) p.objectMap.set(10n ** 12n + BigInt(i), off);
    let n = 0;
    expect(p.parseEntity(h0)).not.toBeNull();
    for (let i = 0; i < 20000; i++) if (p.parseEntity(10n ** 12n + BigInt(i))) n++;
    expect(n).toBe(0);
  });
});
