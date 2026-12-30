// 【追加 0.9451】DWF の W2D の読み取りを rust/kernels (w2d.rs) に移したもの (decodeW2d) が、0.9441 までの TypeScript
// (凍結した tests/unit/ref/dwf-w2d-ts.ts) と同じ結果 (形・版・描けない画像の数・最後まで読めたか・投げた誤り・読み飛ばしの控え) を返すかを比べる。
// 回数は KERNELS_FUZZ (既定 3000)、種は KERNELS_SEED。KERNELS_DWF=フォルダー (; 区切り) で実物の DWF・DWFx・W2D も比べる
// (読み取りを前の TS に差し替えた図面全体と比べる。見本はリポジトリに入れない)。
import fs from 'node:fs';
import path from 'node:path';
import { deflateSync } from 'node:zlib';
import { describe, expect, test, vi } from 'vitest';
import { decodeW2d, w2dKernelTuning } from '../../src/cad-engine/dwf/w2d';
import { decodeW2d as decodeW2dRef } from './ref/dwf-w2d-ts';

// 実物の DWF の比べで、図面の読み取り (dwf.ts) が呼ぶ decodeW2d を前の TS に差し替えられるようにする
const useRef = vi.hoisted(() => ({ on: false }));
vi.mock('../../src/cad-engine/dwf/w2d', async (orig) => {
  const m = await orig<typeof import('../../src/cad-engine/dwf/w2d')>();
  const r = await import('./ref/dwf-w2d-ts');
  return { ...m, decodeW2d: (...a: Parameters<typeof m.decodeW2d>) => (useRef.on ? r.decodeW2d(...a) : m.decodeW2d(...a)) };
});
import { w2dZlibDictionary } from '../../src/cad-engine/dwf/w2d-dict';
import { DwfReader } from '../../src/cad-engine/dwf/reader';
import { ParseWarn } from '../../src/cad-engine/common/model';
import { W2D_ASCII_DEPTH, W2D_NEST } from '../../src/common/limits';
import { afterAll, beforeAll } from 'vitest';
import { restoreTextDecoder, useBrowserTextDecoder } from './ref/textdecoder-whatwg';
// 【追加 0.10041】部品の文字コードは encoding_rs (ブラウザと同じ字)。凍結した TS の TextDecoder も Node (ICU) でなくブラウザと同じ字にして比べる (ref/textdecoder-whatwg.ts)
beforeAll(useBrowserTextDecoder);
afterAll(restoreTextDecoder);

const N = Number(process.env.KERNELS_FUZZ || 3000);
let seed = Number(process.env.KERNELS_SEED || 9451) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: T[]): T => a[rnd(a.length)];
const u16 = (v: number) => [v & 255, (v >> 8) & 255];
const u32 = (v: number) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
const asc = (s: string) => Array.from(Buffer.from(s, 'latin1'));
const utf8 = (s: string) => Array.from(Buffer.from(s, 'utf8'));
const SJIS_A = [0x82, 0xa0], SJIS_KANA = [0xb1, 0xb2];

/** 結果と誤りと控えをまとめる (比べるため) */
function run(f: (u: Uint8Array) => unknown, u: Uint8Array) {
  ParseWarn.reset();
  let out: unknown;
  try { out = { ok: f(u) }; } catch (e) { out = { err: [(e as Error).constructor.name, (e as Error).message] }; }
  return { out, warn: ParseWarn.samples, count: ParseWarn.count };
}

// ---- 乱数の W2D ----
const TOKENS = ['0', '1', '-3', '+7', '12.5', '.5', '5.', '1e3', '-0', '0x1f', '0b101', '0o17', 'Infinity', '-Infinity', 'NaN', 'abc', '', '1e999', '0x', '1_0', '\xa0' + '4', '9007199254740993', '0X1F', '1E5', '-.5', '.', '+', '1e', '00012', '1.5e-3', '0x' + 'f'.repeat(40), '1' + '0'.repeat(400), '0.1', '5e-324', '\x0b3\x0c'];
function atom(): number[] {
  switch (rnd(12)) {
    case 0: return asc("'" + pick(['solid', 'Dash', 'dot', 'dashdot', 'null', 'Layer', '5', ' 7 ', '\t8\n', 'SOLID', 'DOTted']) + "'");
    case 1: return [0x27, ...pick([SJIS_A, SJIS_KANA, utf8('壁'), utf8('é'), [0xef, 0xbb, 0xbf, ...asc('Layer')]]), 0x27];
    case 2: return asc('"' + pick(['0041004200430044', '00e9', 'zz', '0031', '3000', '']) + '"');
    case 3: { const s = Buffer.from(pick(['図面', 'A', '']), 'utf16le'); return [0x7b, ...u32(s.length / 2), ...s, 0x7d]; }
    case 4: return [0x27, 0x5c, rnd(256), 0x27];
    default: return asc(pick(TOKENS));
  }
}
function list(depth: number): number[] {
  const n = rnd(6), o: number[] = [0x28];
  for (let i = 0; i < n; i++) { if (depth < 3 && rnd(5) === 0) o.push(...list(depth + 1)); else o.push(...atom()); o.push(pick([0x20, 0x2c, 9])); }
  o.push(0x29);
  return o;
}
const NAMES = ['Layer', 'Color', 'ColorMap', 'LineWeight', 'LinePattern', 'Font', 'Line', 'Polyline', 'Polygon', 'Bezier', 'Text', 'Image', 'Group4PNGImage', 'Comment', 'Viewport'];
function asciiRec(): number[] {
  const name = pick(NAMES), o: number[] = [...asc('(' + name)];
  if (name === 'Font') o.push(...asc(` (Height ${rnd(100)}) (Rotation ${rnd(65536)}) (Widthscale ${pick(['0', '512', 'x'])})`));
  else if (name === 'Image') {
    const size = rnd(4), hex = Array.from({ length: size }, () => (rnd(256) | 256).toString(16).slice(1)).join('');
    o.push(...asc(` ${pick(['indexed', 'rgb', 'mapped'])} ${rnd(9)} ${rnd(3)} ${rnd(3)} ${rnd(50)} ${rnd(50)} ${pick(['60', 'x', '1e400'])} 70`));
    if (rnd(2)) o.push(...asc(` (${pick(['ColorMap', 'colourmap', 'COLORMAP'])} 2 (1 2 3 4) (5 6 7 8))`));
    o.push(...asc(` (${pick([size, size + 1])} ${hex.slice(0, 3)} ${hex.slice(3)})`));
  } else if (name === 'ColorMap' || name === 'Color' || name === 'Line') {
    const n = pick([4, 4, 8, 3]);
    o.push(...asc(' ' + n));
    for (let i = 0; i < n; i++) o.push(...(rnd(6) ? asc(' ' + rnd(300)) : [0x20, ...atom()]));
  } else for (let i = rnd(5); i > 0; i--) o.push(0x20, ...(rnd(4) ? asc(String(rnd(2000) - 1000)) : rnd(3) ? atom() : list(0)));
  o.push(0x29);
  return o;
}
const i32 = () => u32(rnd(4) ? rnd(4000) - 2000 : rnd(4294967296));
const i16 = () => u16(rnd(4000) - 2000);
function cnt(n: number) { return n > 0 && n < 256 ? [n] : [0, ...u16(Math.max(0, n - 256))]; }
function binOp(rev: number): number[] {
  const op = pick([0x56, 0x76, 0x46, 0x66, 0x03, 0x43, 0x63, 0x06, 0x17, 0xac, 0xcc, 0x4f, 0x0c, 0x6c, 0x8c, 0x4c, 0x10, 0x14, 0x70, 0x74, 0x50, 0x54, 0x62, 0x02,
    0x12, 0x72, 0x92, 0x52, 0x65, 0x45, 0x78, 0x18, 0x07, 0x67, 0x11, 0x71, 0x0b, 0x6b, 0x4d, 0x6d, 0x8d, 0x47, 0x53, 0x73, 0x87, 0x4e, 0x6e, 0x0e, 0x99, 0x01]);
  const o = [op], n = rnd(5) + (rnd(30) === 0 ? 300 : 0);
  const pts = (k: number, wide: boolean) => { for (let i = 0; i < k; i++) o.push(...(wide ? [...i32(), ...i32()] : [...i16(), ...i16()])); };
  switch (op) {
    case 0x03: o.push(rnd(256), rnd(256), rnd(256), rnd(256)); break;
    case 0x43: o.push(...asc(' ' + pick(['3', '-1', '-2', '300', '+5']))); break;
    case 0x63: o.push(rnd(256)); break;
    case 0x06:
      if (rev < 31) { o.push(3, ...asc('abc'), 0, ...i32(), ...i32()); break; }
      { const f = rnd(0x800); o.push(...u16(f)); if (f & 1) o.push(...asc(pick(["'Arial' ", 'Mincho ', '"0041" '])));
        for (const b of [2, 4, 8, 0x10]) if (f & b) o.push(rnd(256));
        if (f & 0x20) o.push(...i32()); if (f & 0x40) o.push(...u16(rnd(65536))); if (f & 0x80) o.push(...u16(rnd(65536)));
        if (f & 0x100) o.push(0, 0); if (f & 0x200) o.push(0, 0); if (f & 0x400) o.push(0, 0, 0, 0); }
      break;
    case 0x17: o.push(...i32()); break;
    case 0xac: case 0xcc: o.push(...cnt(rnd(30))); break;
    case 0x4f: o.push(...i32(), ...i32()); break;
    case 0x0c: pts(2, false); break;
    case 0x6c: pts(2, true); break;
    case 0x8c: o.push(...cnt(n)); pts(n * 2, false); break;
    case 0x4c: o.push(...asc(` ${rnd(99)},${rnd(99)} ${rnd(99)} ${rnd(99)}`)); break;
    case 0x10: case 0x14: case 0x8d: o.push(...cnt(n)); pts(n, false); break;
    case 0x70: case 0x74: case 0x6d: o.push(...cnt(n)); pts(n, true); break;
    case 0x50: case 0x54: case 0x4d: o.push(...asc(' ' + n)); for (let i = 0; i < n * 2; i++) o.push(...asc(' ' + (rnd(200) - 100))); break;
    case 0x62: o.push(...cnt(n)); pts(n * 3 + 1, true); break;
    case 0x02: o.push(...cnt(n)); pts(n * 3 + 1, false); break;
    case 0x12: o.push(...i16(), ...i16(), ...u16(rnd(65536))); break;
    case 0x72: o.push(...i32(), ...i32(), ...i32()); break;
    case 0x92: o.push(...i32(), ...i32(), ...i32(), ...u16(rnd(65536)), ...u16(rnd(65536))); break;
    case 0x52: o.push(...asc(` ${rnd(99)} ${rnd(99)} ${rnd(99)}`)); break;
    case 0x65: o.push(...i32(), ...i32(), ...i32(), ...i32(), ...u16(rnd(65536)), ...u16(rnd(65536)), ...u16(rnd(65536))); break;
    case 0x45: o.push(...asc(` ${rnd(99)} ${rnd(99)} ${rnd(99)} ${rnd(99)}`)); break;
    case 0x78:
      if (rev < 32) { o.push(...u16(rnd(3000)), 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, ...u16(rnd(65536)), ...i32(), ...i32(), ...i32()); for (let i = 0; i < 8; i++) o.push(...i32()); const s = Buffer.from(pick(['AB', '図']), 'utf16le'); o.push(s.length / 2, ...s); break; }
      o.push(...i32(), ...i32(), ...pick([asc("'PLAN-1'"), [0x27, ...SJIS_A, 0x27], asc('"00410042"'), asc(' bare '), [0x7b, ...u32(1), 0x41, 0, 0x7d], asc("''"), [0x27, 0xef, 0xbb, 0xbf, 0x27]]));
      break;
    case 0x18:
      if (rev < 32) { o.push(...u16(rnd(65536)), ...i32(), ...i32(), ...i32()); const s = Buffer.from('文字', 'utf16le'); o.push(s.length / 2, ...s); break; }
      o.push(...i32(), ...i32(), ...asc("'T' "), 1, 1, 2, 1, 1); for (let i = 0; i < 8; i++) o.push(...i32()); if (rev >= 55) o.push(1);
      break;
    case 0x07: case 0x11: o.push(...cnt(n)); for (let i = 0; i < n; i++) o.push(...i16(), ...i16(), rnd(256), rnd(256), rnd(256), rnd(256)); break;
    case 0x67: case 0x71: o.push(...cnt(n)); for (let i = 0; i < n; i++) o.push(...i32(), ...i32(), rnd(256), rnd(256), rnd(256), rnd(256)); break;
    case 0x0b: case 0x6b: { const k = rnd(3) + 1, cs = Array.from({ length: k }, () => rnd(4) + 1); o.push(k, ...cs); pts(cs.reduce((a, b) => a + b, 0), op === 0x6b); break; }
    case 0x47: case 0x53: o.push(...asc(' 12')); break;
    case 0x73: case 0x4e: o.push(...i32()); break;
    case 0x87: case 0x6e: o.push(...i16()); break;
  }
  return o;
}
function extRec(rev: number): number[] {
  const op = pick([1, 2, 4, 5, 6, 7, 8, 0x0c, 0x0d, 0x20, 0x10, 0x11, 0x123, 0x55]);
  if (op === 0x10 || op === 0x11 || op === 0x123 || op === 0x55) {
    const inner = Uint8Array.from(Array.from({ length: rnd(6) + 1 }, () => binOp(rev)).flat());
    if (op === 0x11) {
      const z = deflateSync(inner, rnd(2) ? { dictionary: Buffer.from(w2dZlibDictionary()) } : {});
      return [0x7b, ...u32(0), ...u16(op), ...z, ...(rnd(8) ? [0x7d] : [])];
    }
    // LZ: 文字だけの塊 (15 個まで) と、ときどき参照
    const o: number[] = [0x7b, ...u32(0), ...u16(op)];
    for (let i = 0; i < inner.length; i += 15) { const c = inner.subarray(i, i + 15); o.push(c.length | (rnd(5) === 0 ? 0x10 : 0), ...c); if (o[o.length - c.length - 1] & 0x10) o.push(...u16(rnd(40))); }
    o.push(0, 0x7d);
    return o;
  }
  const body: number[] = [];
  if (op === 1) { const n = pick([2, 4, 0]); body.push(n); for (let i = 0; i < (n || 256) * 4; i++) body.push(rnd(256)); }
  else if (op >= 2 && op <= 0x0d) {
    body.push(...u16(rnd(9)), ...u16(rnd(9)), ...i32(), ...i32(), ...i32(), ...i32(), ...i32());
    if (op === 2 || op === 5 || op === 0x0d) { const n = pick([2, 3]); body.push(n); for (let i = 0; i < n * 4; i++) body.push(rnd(256)); }
    const size = rnd(10);
    body.push(...u32(size + (rnd(6) === 0 ? 1 : 0))); for (let i = 0; i < size; i++) body.push(rnd(256));
  } else for (let i = rnd(10); i > 0; i--) body.push(rnd(256));
  body.push(0x7d);
  return [0x7b, ...u32(body.length + 2), ...u16(op), ...body];
}
function w2d(): Uint8Array {
  const ver = pick(['V6.00', 'V00.55', 'V00.30', 'V00.31', 'V00.32', 'V5.5', 'X', '"0056"', '(1 2)', '']), rev = /(\d+)\.(\d+)/.exec(ver);
  const r = rev ? Number(rev[1]) * 100 + Number(rev[2]) : Infinity;
  const o = [...asc(pick(['', ' ', '\r\n']) + '(W2D ' + ver + ')')];
  if (rnd(30) === 0) o.length = 0;
  for (let i = rnd(25); i > 0; i--) {
    const k = rnd(10);
    o.push(...(k < 5 ? binOp(r) : k < 8 ? asciiRec() : extRec(r)));
    if (rnd(4) === 0) o.push(pick([0x20, 0x0a]));
  }
  if (rnd(3)) o.push(...asc('(EndOfDWF)'));
  let u = Uint8Array.from(o);
  if (rnd(5) === 0) u = u.slice(0, rnd(u.length + 1));
  if (rnd(5) === 0) for (let k = rnd(4); k >= 0; k--) { const i = rnd(u.length); if (i < u.length) u[i] = rnd(256); }
  return u;
}

describe('W2D の読み取り (部品と前の TypeScript)', () => {
  test(`乱数 ${N} 個で同じ`, () => {
    const paths = { shapes: 0, errors: 0 };
    for (let i = 0; i < N; i++) {
      const u = w2d();
      w2dKernelTuning.step = rnd(2) ? 1 << 18 : 1 + rnd(40);   // 半分は小さく区切る
      const a = run(decodeW2dRef, u), b = run(decodeW2d, u);
      if ((a.out as { err?: unknown }).err) paths.errors++; else paths.shapes += ((a.out as { ok: { shapes: unknown[] } }).ok.shapes.length);
      if (JSON.stringify([a.warn, a.count]) !== JSON.stringify([b.warn, b.count])) expect([i, b.warn, b.count]).toEqual([i, a.warn, a.count]);
      expect(b.out, 'i=' + i + ' ' + Buffer.from(u).toString('base64')).toEqual(a.out);
    }
    w2dKernelTuning.step = 1 << 18;
    console.log('W2D 乱数', paths);
  });

  test('入れ子と深さの上限', () => {
    const HEAD = '(W2D V6.00)';
    const nested = (k: number) => {
      let inner = Uint8Array.from(asc('(Line 0 0 1 1)'));
      for (let i = 0; i < k; i++) { const z = deflateSync(inner); inner = Uint8Array.from([0x7b, ...u32(0), ...u16(0x11), ...z, 0x7d]); }
      return Uint8Array.from([...asc(HEAD), ...inner]);
    };
    for (const u of [nested(W2D_NEST), nested(W2D_NEST + 1), Uint8Array.from(asc(HEAD + '('.repeat(W2D_ASCII_DEPTH + 2) + ')'.repeat(W2D_ASCII_DEPTH + 2))),
      Uint8Array.from(asc(HEAD + '(Line 0 0 1 1)(' + '('.repeat(W2D_ASCII_DEPTH) + ')'.repeat(W2D_ASCII_DEPTH) + ')'))]) {
      expect(run(decodeW2d, u)).toEqual(run(decodeW2dRef, u));
    }
  });

  test('ASCII でない文字 (Shift_JIS・UTF-8・半角カナ) の名前・数・文字', () => {
    const u = Uint8Array.from([...asc('(W2D V6.00)(Color '), 0x27, ...SJIS_A, 0x27, ...asc(' 1 2 3)(Line 0 0 1 1)')]);
    expect(run(decodeW2d, u)).toEqual(run(decodeW2dRef, u));
    const t = Uint8Array.from([...asc('(W2D V6.00)(Layer 3 '), 0x27, ...SJIS_A, 0x27, ...asc(')(Text 1 2 '), 0x27, ...utf8('壁'), 0x27, ...asc(')(Text 3 4 '), 0x27, ...SJIS_KANA, 0x27, ...asc(')')]);
    const r = run(decodeW2d, t);
    expect(r).toEqual(run(decodeW2dRef, t));
    expect(JSON.stringify(r)).toContain('壁');
  });
});

const ext = process.env.KERNELS_DWF;
describe.skipIf(!ext)('実物の DWF', () => {
  const files: string[] = [];
  for (const d of (ext || '').split(';').filter(Boolean)) for (const n of fs.readdirSync(d)) if (/\.(dwfx?|w2d)$/i.test(n)) files.push(path.join(d, n));
  test(`${files.length} 個で同じ`, async () => {
    const sum = { ms: [0, 0] };
    for (const f of files) {
      const u = fs.readFileSync(f), ab = () => u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer;
      const read = async (kernel: boolean) => {
        useRef.on = !kernel;
        ParseWarn.reset();
        const t0 = performance.now();
        try {
          const doc = await DwfReader.parse(ab(), path.basename(f));
          const r = JSON.stringify({ e: doc.entities(), l: doc.paperLayouts().map(l => [l.name(), l.entities()]) });
          sum.ms[kernel ? 0 : 1] += performance.now() - t0;
          return { r, w: ParseWarn.samples };
        } catch (e) { return { r: 'err ' + (e as Error).message, w: ParseWarn.samples }; }
      };
      const b = await read(false), a = await read(true);
      expect(a.r.length, f).toBe(b.r.length);
      expect(a.r === b.r, f).toBe(true);
      expect(a.w, f).toEqual(b.w);
    }
    useRef.on = false;
    console.log('実物', files.length, sum);
  }, 600_000);
});
