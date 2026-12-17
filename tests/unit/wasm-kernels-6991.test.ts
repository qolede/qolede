// 【追加 0.6991】DWG・DXF の読み取りのうちバイトをなめる所を rust/kernels に移したもの (バイナリ DXF の群コードと値の組 = dxf_binary、
// DWG のオブジェクトの表 AcDb:Handles = dwg_handles) が、0.6990 までの TypeScript (同じファイルに tokenizeBinaryTs・parseHandlesSectionTs
// として残した) と同じ結果を返すかを比べる。回数は KERNELS_FUZZ (既定 1500)、種は KERNELS_SEED。
// KERNELS_DXF・KERNELS_DWG=フォルダー (; 区切り) で実物も比べる (見本はリポジトリに入れない)。DWG は部品を使う・使わないで図面全体を比べる。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { DxfReader, dxfKernelTuning } from '../../src/cad-engine/dxf';
import { DwgHelpers, dwgKernelTuning } from '../../src/cad-engine/dwg-helpers';
import { DwgReader } from '../../src/cad-engine/dwg';
import { ParseWarn } from '../../src/cad-engine/model';

const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = Number(process.env.KERNELS_SEED || 6991) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: T[]): T => a[rnd(a.length)];
const sha = (s: string | Uint8Array) => crypto.createHash('sha256').update(s).digest('hex');

// ---- バイナリ DXF の見本 ----
const SENTINEL = Array.from('AutoCAD Binary DXF\r\n\x1a\0', c => c.charCodeAt(0));
const CODES = [0, 1, 2, 5, 8, 9, 10, 20, 30, 40, 59, 62, 70, 79, 90, 92, 94, 99, 100, 105, 110, 149, 160, 169, 170, 210, 239, 270, 289, 290, 299,
  300, 310, 311, 319, 330, 370, 389, 400, 409, 420, 429, 440, 459, 460, 469, 999, 1000, 1004, 1010, 1059, 1060, 1070, 1071, 1072, 255, 256, 4000, 65535];
const STRS = ['SECTION', 'ENTITIES', 'HEADER', 'LINE', 'ENDSEC', 'EOF', ' eof ', 'ENDSEC ', '$ACADVER', 'AC1027', '$DWGCODEPAGE', 'ANSI_932', '', 'ａｂｃ', 'é'];
function dxfBin(oneByte: boolean): Uint8Array {
  const p: number[] = [...SENTINEL];
  const code = (c: number) => {
    if (oneByte) { if (c < 255) p.push(c); else p.push(255, c & 255, c >> 8); }
    else p.push(c & 255, (c >> 8) & 255);
  };
  // 1 バイトの見分けのため最初は 0 SECTION
  code(0); for (const ch of Buffer.from('SECTION')) p.push(ch); p.push(0);
  const n = 1 + rnd(60);
  for (let i = 0; i < n; i++) {
    const c = rnd(4) === 0 ? rnd(1100) : pick(CODES);
    code(c);
    if ((c >= 10 && c <= 59) || (c >= 110 && c <= 149) || (c >= 210 && c <= 239) || (c >= 460 && c <= 469) || (c >= 1010 && c <= 1059) || (c >= 160 && c <= 169)) {
      const b = Buffer.alloc(8);
      if (rnd(3) === 0) for (let k = 0; k < 8; k++) b[k] = rnd(256);
      else b.writeDoubleLE(pick([0, -0, 1.5, -3e300, 1e-310, NaN, Infinity, 12345.678, rnd(1e6) / 7]));
      p.push(...b);
    } else if ((c >= 60 && c <= 79) || (c >= 170 && c <= 179) || (c >= 270 && c <= 289) || (c >= 370 && c <= 389) || (c >= 400 && c <= 409) || (c >= 1060 && c <= 1070)) {
      p.push(rnd(256), rnd(256));
    } else if ((c >= 80 && c <= 99) || (c >= 420 && c <= 429) || (c >= 440 && c <= 459) || c === 1071) {
      p.push(rnd(256), rnd(256), rnd(256), rnd(256));
    } else if (c >= 290 && c <= 299) {
      p.push(rnd(256));
    } else if ((c >= 310 && c <= 319) || c === 1004) {
      const len = pick([0, 1, 5, 127, 255, rnd(256)]);
      p.push(len); for (let k = 0; k < len; k++) p.push(rnd(256));
    } else {
      const s = pick(STRS);
      for (const ch of rnd(5) === 0 ? Buffer.from(s, 'latin1') : Buffer.from(s)) p.push(ch);
      if (rnd(8) === 0) p.push(0x82, 0xa0);   // Shift_JIS の「あ」
      p.push(0);
    }
  }
  let u8 = Uint8Array.from(p);
  if (rnd(4) === 0) u8 = u8.slice(0, SENTINEL.length + rnd(u8.length - SENTINEL.length + 1));   // 途中で切る
  if (rnd(4) === 0) for (let k = rnd(4); k >= 0; k--) { const i = SENTINEL.length + rnd(Math.max(1, u8.length - SENTINEL.length)); if (i < u8.length) u8[i] = rnd(256); }
  return u8;
}

// ---- AcDb:Handles の見本 ----
function varU(v: bigint, out: number[], long = false) {
  do { let b = Number(v & 0x7Fn); v >>= 7n; if (v > 0n || long) b |= 0x80; out.push(b); long = false; } while (v > 0n);
}
function varS(v: number, out: number[]) {
  const neg = v < 0; let a = Math.abs(v);
  for (;;) {
    if (a < 0x40) { out.push(a | (neg ? 0x40 : 0)); return; }
    out.push((a & 0x7F) | 0x80); a = Math.floor(a / 128);
  }
}
function handles(): Uint8Array {
  const out: number[] = [];
  const secs = 1 + rnd(5);
  for (let s = 0; s < secs; s++) {
    const body: number[] = [];
    const n = rnd(80);
    for (let i = 0; i < n; i++) {
      const r = rnd(20);
      if (r === 0) for (let k = 0; k < 12; k++) body.push(0x80 | rnd(128));   // 長すぎる差分
      else varU(r === 1 ? BigInt(rnd(1 << 30)) * 2n ** 40n + BigInt(rnd(1000)) : BigInt(1 + rnd(r === 2 ? 1 << 30 : 300)), body, r === 3);
      varS(rnd(10) === 0 ? -rnd(5000) : rnd(r === 4 ? 2 ** 30 : 50000), body);
    }
    let size = body.length + 2;
    if (rnd(10) === 0) size = rnd(65536);
    out.push(size >> 8, size & 255, ...body, rnd(256), rnd(256));
  }
  if (rnd(2)) out.push(0, 2);
  let u8 = Uint8Array.from(out);
  if (rnd(4) === 0) u8 = u8.slice(0, rnd(u8.length + 1));
  if (rnd(4) === 0) for (let k = rnd(4); k >= 0; k--) { const i = rnd(Math.max(1, u8.length)); if (i < u8.length) u8[i] = rnd(256); }
  if (rnd(30) === 0) u8 = Uint8Array.from({ length: rnd(3000) }, () => rnd(256));
  return u8;
}
const handleMap = (u8: Uint8Array, ts: boolean) => {
  const m = new Map<bigint, number>();
  if (ts) DwgHelpers.parseHandlesSectionTs(u8, m); else DwgHelpers.parseHandlesSection(u8, m);
  return [...m].map(([h, l]) => h + ':' + (Object.is(l, -0) ? '-0' : l)).join(',');
};

describe('0.6991 バイナリ DXF の組 (dxf_binary) と TypeScript の版', () => {
  test('乱数の見本', () => {
    let kernel = 0;
    for (let i = 0; i < N; i++) {
      const oneByte = rnd(3) === 0;
      const u8 = dxfBin(oneByte);
      const enc = pick(['windows-1252', 'utf-8', 'shift_jis']);
      const headerOnly = rnd(4) === 0;
      const want = DxfReader.tokenizeBinaryTs(u8.slice().buffer, enc, headerOnly);
      expect(DxfReader.tokenizeBinaryKernels(u8.slice().buffer, enc, headerOnly, 1 + rnd(8)), 'fuzz ' + i).toEqual(want);   // 小分けで続きを読む所も
      const got = DxfReader.tokenizeBinary(u8.slice().buffer, enc, headerOnly);
      if (dxfKernelTuning.last === 'kernel') kernel++;
      expect(got, 'fuzz ' + i).toEqual(want);
    }
    expect(kernel).toBe(N);
  }, 600000);
  test('空・頭だけ・頭より短い', () => {
    for (const u8 of [new Uint8Array(0), Uint8Array.from(SENTINEL), Uint8Array.from(SENTINEL.slice(0, 10)), Uint8Array.from([...SENTINEL, 0])]) {
      expect(DxfReader.tokenizeBinaryKernels(u8.slice().buffer, 'utf-8', false, 3)).toEqual(DxfReader.tokenizeBinaryTs(u8.slice().buffer, 'utf-8'));
    }
  });
});

describe('0.6991 DWG のオブジェクトの表 (dwg_handles) と TypeScript の版', () => {
  test('乱数の見本', () => {
    let kernel = 0;
    for (let i = 0; i < N; i++) {
      const u8 = handles();
      const want = handleMap(u8, true);
      expect(handleMap(u8, false), 'fuzz ' + i).toBe(want);
      if (dwgKernelTuning.last === 'kernel') kernel++;
    }
    expect(kernel).toBe(N);
  }, 600000);
  test('2^64 を超えるハンドル・負の位置で打ち切る', () => {
    const b: number[] = [];
    varU(2n ** 70n - 1n, b); varS(100, b); varU(5n, b); varS(-200, b); varU(1n, b); varS(7, b);
    const u8 = Uint8Array.from([0, b.length + 2, ...b, 0, 0, 0, 2]);
    expect(handleMap(u8, false)).toBe(handleMap(u8, true));
    expect(handleMap(u8, false)).toBe(String(2n ** 70n - 1n) + ':100');
  });
});

// ---- 実物 ----
function fingerprint(doc: object): string {
  const h = crypto.createHash('sha256');
  const seen = new WeakSet<object>();
  const rep = (_k: string, v: unknown) => {
    if (typeof v === 'number') return Object.is(v, -0) ? '-0' : String(v);
    if (typeof v === 'bigint') return String(v);
    if (v instanceof Uint8Array || v instanceof Uint8ClampedArray) return 'bytes:' + sha(new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
    if (ArrayBuffer.isView(v)) return 'view:' + sha(new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
    if (v && typeof v === 'object') {
      if (seen.has(v)) return '[seen]';
      seen.add(v);
      if (v instanceof Map) return { map: [...v] };
      if (v instanceof Set) return { set: [...v] };
      if (!Array.isArray(v)) return { cls: v.constructor?.name, ...v };
    }
    return v;
  };
  h.update(JSON.stringify(doc, rep));
  return h.digest('hex');
}
async function run(f: () => Promise<object>): Promise<string> {
  ParseWarn.reset();
  let out: string;
  try { out = 'ok ' + fingerprint(await f()); } catch (e) { out = 'err ' + (e as Error).constructor.name + ': ' + (e as Error).message; }
  return out + ' | ' + JSON.stringify({ samples: ParseWarn.samples.map(String), count: ParseWarn.count, kinds: ParseWarn.kinds, truncated: ParseWarn.truncated });
}
const files = (env: string, re: RegExp) => {
  const out: string[] = [];
  for (const dir of (process.env[env] || '').split(';').filter(Boolean)) {
    for (const f of fs.readdirSync(dir, { recursive: true }) as string[]) if (re.test(f)) out.push(path.join(dir, f));
  }
  return out;
};

describe('0.6991 実物', () => {
  const dxf = files('KERNELS_DXF', /\.dxf$/i);
  test.skipIf(!dxf.length)('バイナリ DXF (KERNELS_DXF)', () => {
    let n = 0;
    for (const f of dxf) {
      const u8 = new Uint8Array(fs.readFileSync(f));
      if (!SENTINEL.every((c, i) => u8[i] === c)) continue;
      for (const enc of ['windows-1252', 'utf-8']) {
        const want = DxfReader.tokenizeBinaryTs(u8.slice().buffer, enc);
        const got = DxfReader.tokenizeBinary(u8.slice().buffer, enc);
        expect(dxfKernelTuning.last).toBe('kernel');
        expect(got.length, f).toBe(want.length);
        expect(got, 'file ' + n).toEqual(want);
      }
      n++;
    }
    process.stderr.write(`バイナリ DXF 実物: ${n} 個\n`);
    expect(n).toBeGreaterThan(0);
  }, 1800000);
  const dwg = files('KERNELS_DWG', /\.dwg$/i);
  test.skipIf(!dwg.length)('DWG (KERNELS_DWG)', async () => {
    let n = 0, used = 0;
    try {
      for (const f of dwg) {
        const u8 = new Uint8Array(fs.readFileSync(f));
        dwgKernelTuning.kernel = true; dwgKernelTuning.last = '';
        const a = await run(() => DwgReader.parse(u8.slice().buffer, 'x.dwg'));
        if (dwgKernelTuning.last === 'kernel') used++;
        dwgKernelTuning.kernel = false;
        const b = await run(() => DwgReader.parse(u8.slice().buffer, 'x.dwg'));
        expect(a, 'file ' + n).toBe(b);
        n++;
      }
    } finally { dwgKernelTuning.kernel = true; }
    process.stderr.write(`DWG 実物: ${n} 個、表を部品で読んだのは ${used} 個\n`);
    expect(n).toBeGreaterThan(0);
  }, 1800000);
});
