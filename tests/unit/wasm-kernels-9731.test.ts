// 【追加 0.9731】rust/kernels (WebAssembly) の R12 以前の DWG の読み取り (dwg_r12.rs) が、0.9721 までの TypeScript
// (tests/unit/ref/dwg-r12-ts.ts に凍結) と同じ DXF の群コードの並び・同じ読み飛ばしの知らせ (数・控え・順)・同じ例外 (種類と知らせ) を
// 返すことを、手で組み立てた図面 (R11/R12・R10・R9・2.x・1.x) と手元の見本、それを壊したもので確かめる。
// 手元の見本: KERNELS_DWG_R12=<フォルダー> の *.dwg (下のフォルダーも) をすべて比べる (LibreDWG の test-data の r1.4〜r11 など)。
// 回数は KERNELS_FUZZ (既定 1500)、乱数の種は KERNELS_SEED。
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { DwgR12Reader } from '../../src/cad-engine/dwg/r12';
import { DwgR12Reader as DwgR12Ts } from './ref/dwg-r12-ts';
import { DxfReader } from '../../src/cad-engine/dxf';
import type { DxfCode } from '../../src/cad-engine/dxf';
import { ParseWarn } from '../../src/cad-engine/common/model';

const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = Number(process.env.KERNELS_SEED || 9731);
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };

/** バイト列を組み立てる小道具 (リトルエンディアン) */
class W {
  a: number[] = [];
  u8(v: number) { this.a.push(v & 255); return this; }
  i16(v: number) { this.a.push(v & 255, (v >> 8) & 255); return this; }
  u32(v: number) { for (let i = 0; i < 4; i++) this.a.push((v >>> (8 * i)) & 255); return this; }
  f64(v: number) { for (const b of new Uint8Array(new Float64Array([v]).buffer)) this.a.push(b); return this; }
  raw(b: number[]) { for (const x of b) this.a.push(x & 255); return this; }
  str(b: number[] | string) { const x = typeof b === 'string' ? ascii(b) : b; this.i16(x.length); return this.raw(x); }
}
const ascii = (s: string) => [...s].map(c => c.charCodeAt(0));
const SJIS_AI = [0x88, 0xa4];   // 「愛」
/** 図形の記録 1 つ。crc は R11 から */
function rec(type: number, flags: number, opts: number, body: (w: W) => void, crc: boolean, layer = 0) {
  const w = new W(); body(w);
  const size = 8 + w.a.length + (crc ? 2 : 0);
  return [...new W().u8(type).u8(flags).i16(size).i16(layer).i16(opts).a, ...w.a, ...(crc ? [0x12, 0x34] : [])];
}
/** 表の行 (旗・名前 32・すき間・中身) */
function row(size: number, flag: number, name: number[] | string, fill: (r: number[], q: number) => void, pad: number) {
  const r = new Array(size).fill(0);
  r[0] = flag;
  (typeof name === 'string' ? ascii(name) : name).forEach((c, i) => { r[1 + i] = c; });
  fill(r, 33 + pad);
  return r;
}
const putF = (r: number[], at: number, v: number) => { new Uint8Array(new Float64Array([v]).buffer).forEach((b, i) => { if (at + i < r.length) r[at + i] = b; }); };

/** R11/R12・R10・R9・2.x の図面。頭 0x600、図形の節・ブロックの節・追加の節・表 */
function dwg(o: { ver: string; ents: number[]; blocks?: number[]; extra?: number[]; cp?: number; tables?: Record<string, { size: number; rows: number[][] }> }) {
  const HEAD = 0x600;
  const u8: number[] = new Array(HEAD).fill(0);
  ascii(o.ver).forEach((c, i) => { u8[i] = c; });
  const set32 = (at: number, v: number) => { for (let i = 0; i < 4; i++) u8[at + i] = (v >>> (8 * i)) & 255; };
  const set16 = (at: number, v: number) => { u8[at] = v & 255; u8[at + 1] = (v >> 8) & 255; };
  const blocks = o.blocks || [], extra = o.extra || [];
  const blkStart = HEAD + o.ents.length, extStart = blkStart + blocks.length;
  let at = extStart + extra.length;
  const tail: number[] = [];
  const TAB: Record<string, number> = { BLOCK: 0x2c, LAYER: 0x36, STYLE: 0x40, LTYPE: 0x4a, VIEW: 0x54, APPID: 0x512 };
  for (const [name, t] of Object.entries(o.tables || {})) {
    set16(TAB[name], t.size); set16(TAB[name] + 2, t.rows.length); set32(TAB[name] + 6, at);
    for (const r of t.rows) { tail.push(...r); at += r.length; }
  }
  set32(0x14, HEAD); set32(0x18, blkStart);
  set32(0x1c, blocks.length ? blkStart : 0); set32(0x20, blocks.length | 0x40000000);
  set32(0x24, extra.length ? extStart : 0); set32(0x28, extra.length | 0x80000000);
  const hv = new W().f64(1).f64(2).f64(0).a; hv.forEach((x, i) => { u8[0x5e + i] = x; });   // $INSBASE
  set16(0x76, 1);   // $PLINEGEN
  new W().f64(-5).f64(-6).f64(0).f64(500).f64(400).f64(9).f64(0).f64(0).f64(420).f64(297).a.forEach((x, i) => { u8[0x78 + i] = x; });
  new W().f64(2.5).a.forEach((x, i) => { u8[0x132 + i] = x; });   // $LTSCALE
  new W().f64(0.3).a.forEach((x, i) => { u8[0x13a + i] = x; });   // $TEXTSIZE
  new W().u32(2451545).u32(43200000).u32(2451546).u32(1000).u32(3).u32(5).a.forEach((x, i) => { u8[0x31f + i] = x; });   // 日時
  if (o.cp !== undefined) set16(0x3f9, o.cp);
  return new Uint8Array([...u8, ...o.ents, ...blocks, ...extra, ...tail]);
}

/** R11/R12 の図面 (ほぼすべての種類・旗・拡張データ・JUMP・表) */
function r11(cp: number) {
  const C = true;
  const eed = new W().u8(1).i16(1).u8(0).u8(3).raw(ascii('abc')).u8(0).u8(2).raw(SJIS_AI).u8(2).u8(0).u8(3).i16(1).u8(4).u8(3).raw([0, 0xab, 0x10])
    .u8(5).raw([0, 0, 0, 0, 0, 0, 0x1a, 0x2b]).u8(10).f64(1).f64(2).f64(3).u8(40).f64(0.5).u8(70).i16(-7).u8(71).u32(123456).u8(2).u8(1).u8(99).a;
  const ents = [
    ...rec(1, 0, 0, w => w.f64(0).f64(0).f64(1).f64(10).f64(10).f64(2), C, 1),   // 3 次元の LINE
    ...rec(1, 4 | 8 | 1 | 2, 1, w => w.u8(3).i16(1).f64(0.25).f64(1).f64(2).f64(3).f64(4).f64(0).f64(0).f64(1), C),   // 2 次元・厚さ・押し出し
    ...rec(1, 64 | 32, 0, w => w.u8(1 | 2 | 4).i16(eed.length).raw(eed).u8(3).raw([0, 0x2a, 0xff]).i16(9).f64(1).f64(1).f64(2).f64(2).f64(3).f64(3), C),
    ...rec(2, 4, 2, w => w.f64(5).f64(6).f64(Math.PI / 3), C),
    ...rec(3, 4, 2, w => w.f64(7).f64(1).f64(2).f64(3).f64(0.5), C),
    ...rec(8, 0, 0, w => w.f64(1).f64(1).f64(4).f64(0).f64(Math.PI), C, 2),
    ...rec(7, 0, 0x1ff, w => w.f64(1).f64(2).f64(0.5).str(cp ? SJIS_AI.concat(ascii('X')) : 'TEXT\0junk').f64(0.1).f64(0.8).f64(0.2).u8(1).u8(2).u8(4).f64(9).f64(8).f64(0).f64(0).f64(1).u8(1), C),
    ...rec(15, 0, 0x3ff, w => w.f64(1).f64(2).f64(0.5).str('D').str('PROMPT').str('TAG').u8(8).u8(5).f64(0.1).f64(0.8).f64(0.2).u8(0).u8(2).u8(1).f64(9).f64(8).f64(0).f64(0).f64(1).u8(1), C),
    ...rec(14, 128, 0x1ff, w => w.i16(0).f64(10).f64(20).f64(2).f64(3).f64(0.5).f64(4).i16(3).i16(2).f64(5).f64(6).f64(0).f64(0).f64(1), C),
    ...rec(16, 0, 0x201, w => w.f64(1).f64(2).f64(0.5).str('V').str('TAG').u8(0).u8(9).u8(3), C),
    ...rec(17, 0, 0, () => {}, C),
    ...rec(19, 0, 0x1ff, w => w.u8(1).f64(0.1).f64(0.2).f64(0).f64(0).f64(1).i16(4).i16(5).i16(6).i16(7).i16(8), C),
    ...rec(20, 0, 0x1f, w => w.f64(0).f64(0).f64(0.1).f64(0.2).f64(0.3).u8(1).f64(1), C),
    ...rec(20, 0, 0x4000 | 0x1e0, w => w.i16(1).i16(2).i16(3).i16(4), C),
    ...rec(17, 0, 0, () => {}, C),
    ...rec(11, 0, 1, w => w.f64(0).f64(0).f64(1).f64(0).f64(0).f64(1).f64(1).f64(1).f64(0).f64(0).f64(1), C),
    ...rec(9, 4, 0, w => w.f64(3).f64(0).f64(0).f64(1).f64(0).f64(0).f64(1).f64(1).f64(1), C),
    ...rec(22, 0, 1, w => { for (let i = 0; i < 12; i++) w.f64(i); w.i16(15); }, C),
    ...rec(22, 4, 0, w => { for (let i = 0; i < 8; i++) w.f64(i); }, C),
    ...rec(21, 0, 0, w => w.f64(0).f64(1).f64(2).f64(3).f64(4).f64(5), C),
    ...rec(23, 0, 0x47ff, w => w.i16(1).f64(0).f64(0).f64(0).f64(5).f64(5).f64(1).f64(1).u8(1).str('   ').f64(1).f64(2).f64(3).f64(4).f64(5).f64(6).f64(7).f64(8).f64(9).f64(1).f64(2).f64(3).f64(4).f64(5).f64(1.5).f64(0.3).f64(0.4).f64(0).f64(0).f64(1), C),
    ...rec(23, 0, 4, w => w.i16(-1).f64(0).f64(0).f64(0).f64(5).f64(5).str('<>'), C),
    ...rec(24, 0, 0, w => w.f64(1).f64(2).f64(0).f64(10).f64(8).i16(2), C),
    ...rec(4, 0, 0, w => w.f64(0).f64(0), C),   // SHAPE
    ...rec(10, 0, 0, w => w.f64(0), C),   // 知らない種類
    ...rec(1 | 0x80, 0, 0, w => w.f64(0).f64(0).f64(1).f64(1).f64(0).f64(0), C),   // 消した図形
    ...rec(3, 0, 0, w => w.f64(1), C),   // 中身が短い (記録の終わりを越える)
    ...rec(1, 64, 0, w => w.u8(2).i16(500).f64(0), C),   // 拡張データの長さが正しくない
    ...rec(18, 0, 0, w => w.u32(0x80000000).f64(0), C),   // JUMP → 追加の節
  ];
  const extra = [...rec(3, 0, 0, w => w.f64(50).f64(50).f64(5), C), ...rec(18 | 0x80, 0, 0, w => w.u32(0).f64(0), C), ...rec(18, 0, 0, w => w.u32(0x40000000).f64(0), C)];
  const blocks = [
    ...rec(12, 0, 6, w => w.f64(0).f64(0).str('*D').str('B1'), C), ...rec(1, 0, 0, w => w.f64(0).f64(0).f64(0).f64(1).f64(1).f64(1), C), ...rec(13, 0, 0, () => {}, C),
    ...rec(12, 0, 0, w => w.f64(1).f64(1), C), ...rec(3, 0, 0, w => w.f64(0).f64(0).f64(0).f64(2), C), ...rec(13, 0, 0, () => {}, C),
  ];
  const b2 = 6 * 0 + rec(12, 0, 6, w => w.f64(0).f64(0).str('*D').str('B1'), C).length + rec(1, 0, 0, w => w.f64(0).f64(0).f64(0).f64(1).f64(1).f64(1), C).length + rec(13, 0, 0, () => {}, C).length;
  const blkRow = (name: string, off: number, flag = 0) => row(39, flag, name, (r) => { for (let i = 0; i < 4; i++) r[35 + i] = ((off | 0x40000000) >>> (8 * i)) & 255; }, 2);
  const layer = (name: number[] | string, color: number, lt: number, flag = 0) => row(39, flag, name, (r, q) => { r[q] = color & 255; r[q + 1] = (color >> 8) & 255; r[q + 2] = lt & 255; r[q + 3] = (lt >> 8) & 255; }, 2);
  return dwg({
    ver: 'AC1009', ents, blocks, extra, cp,
    tables: {
      BLOCK: { size: 39, rows: [blkRow('*D', 0), blkRow('B2', b2), blkRow('B2', b2), blkRow('GONE', 0, 0x80), blkRow('', 0), blkRow('FAR', 1 << 20)] },
      LAYER: { size: 39, rows: [layer('0', 7, 0), layer(cp ? SJIS_AI : 'WALL', -3, 1), layer('L2', 1, -1), layer('DEL', 2, 0, 0x80)] },
      LTYPE: { size: 35 + 2 + 58 + 8 * 12, rows: [row(35 + 2 + 58 + 96, 0, 'CONTINUOUS', (r, q) => { ascii('Solid line').forEach((c, i) => { r[q + i] = c; }); r[q + 48] = 65; }, 2),
        row(35 + 2 + 58 + 96, 0, 'DASHED', (r, q) => { r[q + 48] = 65; r[q + 49] = 20; putF(r, q + 50, 0.75); putF(r, q + 58, 0.5); putF(r, q + 66, -0.25); }, 2)] },
      STYLE: { size: 35 + 2 + 161, rows: [row(35 + 2 + 161, 0, 'STANDARD', (r, q) => { putF(r, q + 8, 1); ascii('txt').forEach((c, i) => { r[q + 33 + i] = c; }); }, 2), row(35 + 2 + 161, 4, 'ST2', (r, q) => { putF(r, q, 2.5); putF(r, q + 16, 0.2); r[q + 24] = 6; ascii('romans.shx').forEach((c, i) => { r[q + 97 + i] = c; }); }, 2)] },
      APPID: { size: 35 + 2, rows: [row(37, 0, 'ACAD', () => {}, 2), row(37, 0, 'APP1', () => {}, 2)] },
    },
  });
}
/** R10・R9・2.x (CRC 無し、線種の番号は 1 バイト、ブロックの表に位置が無い) */
function older(ver: string) {
  const C = false;
  const ents = [
    ...rec(1, 4, 0, w => w.f64(5).f64(1).f64(2).f64(3).f64(4), C, 1),
    ...rec(1, 2 | 1, 0, w => w.u8(4).u8(1).f64(0).f64(0).f64(1).f64(1).f64(1).f64(1), C),
    ...rec(21, 4, 3, w => w.f64(2).f64(0).f64(0).f64(7).f64(1).f64(1).f64(8), C),
    ...rec(2, 4, 0, w => w.f64(3).f64(9).f64(9), C),
    ...rec(5, 0, 0, () => {}, C),   // REPEAT (2.x)
    ...rec(3, 0, 0, w => w.f64(0).f64(0).f64(1), C),
    ...rec(6, 0, 0, w => w.i16(2).i16(3).f64(10).f64(20), C),   // ENDREP
    ...rec(5, 0, 0, () => {}, C), ...rec(3, 0, 0, w => w.f64(5).f64(5).f64(1), C),   // ENDREP の無い REPEAT
    ...rec(18, 0, 0, () => {}, C), ...rec(20, 0, 0, w => w.f64(0).f64(5), C), ...rec(17, 0, 0, () => {}, C),
    ...rec(23, 4, 0x3f, w => w.f64(0).i16(0).f64(0).f64(0).f64(5).f64(5).f64(1).f64(1).u8(0).str('12').f64(1).f64(2).f64(3).f64(4).f64(5).f64(6), C),
    ...rec(14, 0, 0, w => w.i16(1).f64(3).f64(3), C),
    ...rec(7, 4, 0, w => w.f64(1).f64(0).f64(0).f64(0.2).str('R10'), C),
  ];
  const blocks = [...rec(12, 0, 0, w => w.f64(0).f64(0), C), ...rec(1, 0, 0, w => w.f64(0).f64(0).f64(1).f64(1).f64(0).f64(0), C), ...rec(13, 0, 0, () => {}, C),
    ...rec(12, 0, 0, w => w.f64(0).f64(0), C), ...rec(13, 0, 0, () => {}, C)];
  return dwg({
    ver, ents, blocks,
    tables: {
      BLOCK: { size: 35, rows: [row(35, 0, 'BA', () => {}, 0), row(35, 0x80, 'BX', () => {}, 0), row(35, 0, 'BB', () => {}, 0)] },
      LAYER: { size: 37, rows: [row(37, 0, '0', (r, q) => { r[q] = 7; }, 0), row(37, 0, 'R10', (r, q) => { r[q] = 3; r[q + 2] = 1; }, 0)] },
      LTYPE: { size: 35 + 58 + 16, rows: [row(35 + 58 + 16, 0, 'CONT', () => {}, 0), row(35 + 58 + 16, 0, 'DOT', (r, q) => { r[q + 49] = 1; putF(r, q + 58, 0.1); }, 0)] },
    },
  });
}
/** AutoCAD 1.x */
function r1(ver = 'AC1.40') {
  const u8: number[] = new Array(0x202).fill(0);
  ascii(ver).forEach((c, i) => { u8[i] = c; });
  const body = new W()
    .i16(1).i16(0).f64(0).f64(0).f64(10).f64(0)
    .i16(-1).i16(0).f64(9).f64(9).f64(9).f64(9)
    .i16(12).i16(0).str('B1').f64(0).f64(0)
    .i16(3).i16(2).f64(0).f64(0).f64(1)
    .i16(8).i16(4).f64(0).f64(0).f64(1).f64(0).f64(1)
    .i16(13).i16(0)
    .i16(14).i16(0).str('B1').f64(5).f64(5).f64(2).f64(2).f64(0)
    .i16(4).i16(0).raw(new Array(32).fill(1)).i16(0)
    .i16(10).i16(0).str('shapes')
    .i16(5).i16(3).i16(11).i16(-2).f64(0).f64(0).f64(1).f64(0).f64(1).f64(1).f64(0).f64(1).i16(6).i16(0).i16(2).i16(2).f64(1).f64(1)
    .i16(9).i16(0).f64(0).f64(0).f64(1).f64(0).f64(0).f64(1).f64(1).f64(1)
    .i16(7).i16(0).f64(1).f64(1).f64(0.5).f64(0).str('ABC').a;
  const end = 0x202 + body.length;
  for (let i = 0; i < 4; i++) u8[0x24 + i] = (end >>> (8 * i)) & 255;
  return new Uint8Array([...u8, ...body]);
}

/** 読み取りを走らせ、DxfReader.parseCodes に渡した群コード・読み飛ばしの知らせ・例外を集める */
let captured: DxfCode[] | null = null;
type R = new (b: ArrayBuffer) => { read(): unknown };
const run = (Reader: R, u8: Uint8Array) => {
  ParseWarn.reset();
  captured = null;
  let err = '';
  try { new Reader(u8.slice().buffer).read(); } catch (e) { err = (e as Error).constructor.name + ': ' + (e as Error).message; }
  return { err, codes: captured, warn: ParseWarn.snapshot() };
};
const same = (u8: Uint8Array) => {
  const a = run(DwgR12Reader as unknown as R, u8), b = run(DwgR12Ts as unknown as R, u8);
  expect(a.err).toBe(b.err);
  expect(a.warn).toEqual(b.warn);
  expect(a.codes?.length).toBe(b.codes?.length);
  expect(a.codes).toEqual(b.codes);
  return a;
};

describe('R12 以前の DWG の読み取り (WebAssembly と TypeScript)', () => {
  beforeAll(() => { vi.spyOn(DxfReader, 'parseCodes').mockImplementation((c: DxfCode[]) => { captured = c; return null as never; }); });
  afterAll(() => { vi.restoreAllMocks(); });
  const made = [r11(0), r11(38), r11(30), r11(500), older('AC1006'), older('AC1004'), older('AC1003'), older('AC2.10'), older('AC1008'), r1(), r1('AC1.2')];
  const dir = process.env.KERNELS_DWG_R12;
  const files: string[] = [];
  const walk = (d: string) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) walk(p); else if (/\.dwg$/i.test(f.name)) files.push(p); } };
  if (dir) walk(dir);
  const local = files.map(f => new Uint8Array(fs.readFileSync(f))).filter(u8 => /^AC(1\.|2\.|100[1-9])/.test(String.fromCharCode(...u8.subarray(0, 6))));
  const all = [...made, ...local];

  test('組み立てた図面がどれも何かを読む (試験が空回りしていない)', () => {
    for (const u8 of made) {
      const a = same(u8);
      expect(a.err).toBe('');
      expect(a.codes!.length).toBeGreaterThan(20);
    }
    const a = run(DwgR12Reader as unknown as R, r11(38));
    expect(a.codes!.some(c => c.code === 1 && c.value === '愛X')).toBe(true);   // コードページ 38 (ANSI_932) の文字
    expect(a.codes!.some(c => c.code === 8 && c.value === '愛')).toBe(true);   // 画層の名前
    expect(a.codes!.some(c => c.code === 1005 && c.value === '1A2B')).toBe(true);
    expect(a.warn.count).toBeGreaterThan(2);
  });
  test('そのままの図面と見本', () => { for (const u8 of all) same(u8); });
  test('切った・壊した・数を書き換えた', { timeout: Math.max(60000, N * 40) }, () => {
    for (let it = 0; it < N; it++) {
      const src = all[it % all.length];
      let c: Uint8Array;
      const k = rnd(10);
      if (k < 2) c = src.subarray(0, rnd(src.length + 1));
      else if (k < 6) { c = src.slice(); for (let i = 0, m = 1 + rnd(8); i < m; i++) c[rnd(c.length)] = rnd(256); }
      else if (k < 8) {
        // 頭 (節の位置・表の見出し) を書き換える
        c = src.slice(); for (let i = 0, m = 1 + rnd(3); i < m; i++) c[0x14 + rnd(Math.min(0x520, c.length) - 0x14)] = rnd(4) ? rnd(256) : 0;
      } else {
        // 記録の大きさ・旗の所 (図形の節の頭から) を書き換える
        c = src.slice(); const dv = new DataView(c.buffer);
        const s = c.length > 0x18 ? dv.getUint32(0x14, true) : 0;
        for (let i = 0, m = 1 + rnd(4); i < m && s < c.length; i++) c[Math.min(c.length - 1, s + rnd(Math.max(1, c.length - s)))] = rnd(256);
      }
      same(c);
    }
  });
  test('ENDREP の無い REPEAT の後ろに図形が 20 万件あっても読める (0.1301 の R3)', () => {
    const body = rec(5, 0, 0, () => {}, false);
    const one = rec(2, 0, 0, w => w.f64(1).f64(2), false);
    const ents: number[] = body.slice();
    for (let i = 0; i < 200000; i++) for (const x of one) ents.push(x);
    const a = run(DwgR12Reader as unknown as R, dwg({ ver: 'AC2.10', ents }));
    expect(a.err).toBe('');
    expect(a.codes!.filter(c => c.code === 0 && c.value === 'POINT').length).toBe(200000);
  });
});

// 速さ (KERNELS_BENCH=1 のとき): 図形 20 万個の R11 の図面を、群コードにするまで (DXF の読み取りは含めない)
describe.skipIf(!process.env.KERNELS_BENCH)('速さ', () => {
  test('R11 の図形 20 万個', () => {
    vi.spyOn(DxfReader, 'parseCodes').mockImplementation((c: DxfCode[]) => { captured = c; return null as never; });
    const one = [...rec(1, 0, 0, w => w.f64(0).f64(0).f64(1).f64(10).f64(10).f64(2), true), ...rec(7, 0, 0x9, w => w.f64(1).f64(2).f64(0.5).str('TEXT').f64(0.1).u8(1), true)];
    const ents: number[] = [];
    for (let i = 0; i < 100000; i++) for (const x of one) ents.push(x);
    const u8 = dwg({ ver: 'AC1009', ents });
    for (const [name, Rd] of [['wasm', DwgR12Reader], ['ts', DwgR12Ts], ['wasm', DwgR12Reader], ['ts', DwgR12Ts]] as const) {
      const t = performance.now();
      run(Rd as unknown as R, u8);
      console.log(name, (performance.now() - t).toFixed(1), 'ms', captured!.length);
    }
    vi.restoreAllMocks();
  });
});
