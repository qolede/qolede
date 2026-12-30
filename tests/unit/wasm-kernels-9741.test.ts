// 【追加 0.9741】DM (数値地形図データ) と SIMA の読み取りを rust/kernels (dm.rs・sima.rs) に移したものが、
// 0.9731 までの TypeScript (tests/unit/ref/dm-ts.ts・sima-ts.ts に凍結) と同じ図面・属性・知らせ・誤りを返すかを比べる
// (図形・属性の物の分け合いも。凍結した TS の Shift_JIS はブラウザと同じ字にしてある: ref/sjis-whatwg.ts)。
// 回数は KERNELS_FUZZ (既定 1500)、種は KERNELS_SEED。実物は KERNELS_DM=フォルダー・KERNELS_SIMA=フォルダー (; 区切り) で
// 壊さずに比べ、さらにバイトを壊したものも比べる (見本はリポジトリに入れない)。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { DmReader, dmCodeName, dmiZone, looksLikeDm } from '../../src/cad-engine/geo/dm';
import { SimaReader, looksLikeSima, simaDecode, simaHasPoints } from '../../src/cad-engine/geo/sima';
import { openKernels } from '../../src/common/wasm/kernels';
import { ParseWarn } from '../../src/cad-engine/common/model';
import * as RefDm from './ref/dm-ts';
import * as RefSima from './ref/sima-ts';
import { JIS0208, sjisDecode } from './ref/sjis-whatwg';
import { DM_CODE_NAMES } from './ref/dm-codes-ts';

const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = Number(process.env.KERNELS_SEED || 9211) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: readonly T[]): T => a[rnd(a.length)];
const sha = (s: string | Uint8Array) => crypto.createHash('sha256').update(s).digest('hex');

// ---- 結果の指紋 (数は -0・NaN・Infinity も区別して文字にする) ----
function fingerprint(doc: unknown): string {
  const h = crypto.createHash('sha256');
  const seen = new WeakSet<object>();
  const rep = (_k: string, v: unknown) => {
    if (typeof v === 'number') return Object.is(v, -0) ? '-0' : String(v);
    if (v instanceof Uint8Array) return 'bytes:' + sha(v);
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
function run(f: () => unknown): string {
  ParseWarn.reset();
  let out: string;
  try { out = 'ok ' + fingerprint(f()); } catch (e) { out = 'err ' + (e as Error).constructor.name + ': ' + (e as Error).message; }
  return out + ' | ' + JSON.stringify({ samples: ParseWarn.samples.map(String), count: ParseWarn.count, kinds: ParseWarn.kinds, truncated: ParseWarn.truncated });
}
const ab = (u8: Uint8Array) => u8.slice().buffer as ArrayBuffer;
function sameDm(u8: Uint8Array, tag: string) {
  expect(run(() => DmReader.parse(ab(u8), 'x.dm')), tag + ' parse').toBe(run(() => RefDm.DmReader.parse(ab(u8), 'x.dm')));
  expect(run(() => DmReader.read(u8.slice())), tag + ' read').toBe(run(() => RefDm.DmReader.read(u8.slice())));
  expect(looksLikeDm(u8), tag + ' looks').toBe(RefDm.looksLikeDm(u8));
  expect(dmiZone(u8), tag + ' dmi').toBe(RefDm.dmiZone(u8));
}
function sameSima(u8: Uint8Array, tag: string) {
  expect(run(() => SimaReader.parse(ab(u8), 'x.sim')), tag + ' parse').toBe(run(() => RefSima.SimaReader.parse(ab(u8), 'x.sim')));
  const d = RefSima.simaDecode(u8.slice());
  expect(run(() => SimaReader.readBytes(u8.slice())), tag + ' readBytes').toBe(run(() => RefSima.SimaReader.read(d.text, d.encoding)));
  expect(simaDecode(u8), tag + ' decode').toEqual(d);
  expect(looksLikeSima(d.text), tag + ' looks').toBe(RefSima.looksLikeSima(d.text));
  expect(simaHasPoints(u8), tag + ' A01').toBe(/^\s*A01\s*,/m.test(d.text));
  if (!/[\uD800-\uDFFF]/.test(d.text)) expect(run(() => SimaReader.read(d.text)), tag + ' read(text)').toBe(run(() => RefSima.SimaReader.read(d.text)));
}

// ---- 壊し方 (数の欄に紛れそうな字を多めに) ----
const NOISE = [0x20, 0x20, 0x2D, 0x2E, 0x30, 0x31, 0x39, 0x65, 0x45, 0x2B, 0x78, 0x58, 0x6F, 0x62, 0xA0, 0x09, 0x0B, 0x0C, 0x0D, 0x0A, 0x1A, 0x2C, 0x81, 0x40, 0x83, 0xE3, 0x80, 0xFF, 0x49, 0x6E];
const WORDS = ['Infinity', '-Infinity', '+Infinity', '0x1F', '0b11', '0o7', '1e400', '-0', '.5', '5.', '1e', '1e+3', '+.5', '  ', '\u00a012', '１２', '-.e1', '00012', '1_000', '9007199254740993', '0.1e-400'];
function mutate(u8: Uint8Array): Uint8Array {
  let a = u8.slice();
  // 大きなファイルでも速いように、切り貼りは Uint8Array で
  const splice = (at: number, del: number, ins: number[]) => {
    const out = new Uint8Array(a.length - del + ins.length);
    out.set(a.subarray(0, at)); out.set(ins, at); out.set(a.subarray(at + del), at + ins.length);
    a = out;
  };
  const k = 1 + rnd(6);
  for (let q = 0; q < k && a.length; q++) {
    const at = rnd(a.length);
    switch (rnd(5)) {
      case 0: a[at] = pick(NOISE); break;
      case 1: splice(at, Math.min(1 + rnd(3), a.length - at), []); break;
      case 2: splice(at, 0, Array.from({ length: 1 + rnd(3) }, () => pick(NOISE))); break;
      case 3: { const w = Array.from(Buffer.from(pick(WORDS), 'latin1')); splice(at, Math.min(w.length, a.length - at), w); break; }
      default: a[at] = rnd(256);
    }
  }
  return a;
}

// ---- DM の見本の作り ----
const I = (v: number | string, w: number) => String(v).padStart(w, ' ').slice(-w);
function rec(parts: [number, string | number[]][], len = 84): number[] {
  const r = new Array(len).fill(0x20);
  for (const [at, s] of parts) (typeof s === 'string' ? Array.from(Buffer.from(s, 'latin1')) : s).forEach((b, k) => { if (at + k < len) r[at + k] = b; });
  return r;
}
const KANA = [[0x83, 0x65], [0x83, 0x58], [0x83, 0x67], [0x81, 0x40], [0x92, 0x6E], [0x90, 0xEC]];
const kana = (n: number) => Array.from({ length: n }, () => pick(KANA)).flat();
function numText(w: number): string {
  switch (rnd(12)) {
    case 0: return pick(WORDS);
    case 1: return '';
    case 2: return (rnd(2000) / 100 - 10).toFixed(rnd(3));
    default: return String(rnd(40000) - 20000);
  }
  void w;
}
function dmFile(): Uint8Array {
  const lines: number[][] = [];
  const unit = pick([' 10', '  1', '999', '   ', ' 77']);
  if (rnd(4) === 0) lines.push(rec([[0, 'I '], [2, I(rnd(21), 2)], [4, kana(3)], [34, I(1, 3)], [37, I(rnd(2), 2)], [39, I(rnd(3), 4)]]));
  const sheets = 1 + rnd(2);
  for (let s = 0; s < sheets; s++) {
    lines.push(rec([[0, 'M '], [2, pick(['09LD123 ', '08CF923 ', 'X1      '])], [10, kana(2)], [30, I(pick([500, 1000, 2500, 5000, 10000]), 5)], [35, kana(3)], [65, ' 1']]));
    lines.push(rec([[0, I(rnd(80000) - 40000, 7)], [7, I(rnd(80000) - 40000, 7)], [14, I(rnd(80000) - 40000, 7)], [21, I(rnd(80000) - 40000, 7)], [31, I(9, 6)], [37, I(20, 7)], [44, unit]]));
    if (rnd(2)) lines.push(rec([[0, '09LD112 09LD121 '], [24, '09LD124 ']]));
    if (rnd(3)) { lines.push(rec([[0, '0303020711'], [10, 'TEST-1'], [40, 'A-1'], [70, String(rnd(4)) + '00']])); lines.push(rec([[0, kana(3)], [40, '  10  20   0   0   0   0   0   0']])); }
    if (rnd(3) === 0) lines.push(rec([[0, 'C1  0302 10000101  10']]));
    const ne = rnd(14);
    for (let e = 0; e < ne; e++) {
      const t = pick(['E1', 'E2', 'E2', 'E3', 'E4', 'E5', 'E6', 'E7', 'E7', 'E8', 'H ', 'G ', 'T ', 'E9']);
      if (t === 'H ') { lines.push(rec([[0, 'H '], [2, I(pick([1101, 2101, 5101, 7101]), 4)], [18, I(rnd(9), 5)]])); continue; }
      if (t === 'G ') { const n = rnd(3); lines.push(rec([[0, 'G '], [2, I(7101, 4)], [18, I(1, 8)], [26, I(n, 4)]])); for (let q = 0; q < n; q++) lines.push(rec([[0, '   1   2   3']])); continue; }
      if (t === 'T ') {
        const tri = rnd(3), nrec = tri;   // 1 レコードに X Y Z 4 組
        lines.push(rec([[0, 'T '], [2, I(7101, 4)], [12, I(e, 4)], [18, ' 0'], [20, I(tri, 6)], [26, I(nrec, 6)]]));
        for (let q = 0; q < nrec; q++) lines.push(rec(Array.from({ length: 12 }, (_, k) => [k * 7, I(numText(7), 7)] as [number, string])));
        continue;
      }
      const dk = t === 'E7' ? 0 : pick([2, 2, 3, 6, 0, 1]);
      const n = t === 'E7' ? 1 + rnd(30) : rnd(9);
      const per = dk === 3 || dk === 6 ? 4 : 6;
      const nrec = t === 'E7' ? 1 + (n > 20 ? 1 : 0) : t === 'E8' ? rnd(3) : dk === 2 || dk === 3 || dk === 6 ? Math.ceil(n / per) + (rnd(6) === 0 ? 1 : 0) - (rnd(8) === 0 ? 1 : 0) : 0;
      lines.push(rec([[0, t], [2, I(pick([1101, 2101, 2106, 5101, 7101, 9999]), 4)], [12, I(e, 4)], [16, ' 2'], [18, ' 0'], [20, String(dk)], [21, '36'], [23, String(rnd(3))], [27, I(n, 4)], [31, I(Math.max(0, nrec), 4)],
        [35, rnd(3) ? I(numText(7), 7) : '       '], [42, rnd(3) ? I(numText(7), 7) : '       '], [49, rnd(2) ? I(numText(7), 7) : ''], [65, '1103'], [83, String(1 + rnd(2))]]));
      for (let q = 0; q < nrec; q++) {
        if (t === 'E7') lines.push(rec([[0, String(rnd(2))], [1, I(rnd(360), 7)], [8, I(rnd(50), 5)], [13, I(rnd(30), 5)], [18, I(rnd(9), 2)], [20, rnd(2) ? kana(1 + rnd(12)) : ' ' + numText(5)]]));
        else if (t === 'E8') lines.push(rec([[0, kana(4)]]));
        else lines.push(rec(Array.from({ length: per * (dk === 2 ? 2 : 2) }, (_, k) => {
          const pair = Math.floor(k / 2), at = per === 6 ? pair * 14 + (k % 2) * 7 : pair * 21 + (k % 2) * 7;
          return [at, I(rnd(5) ? String(rnd(40000) - 20000) : numText(7), 7)] as [number, string];
        })));
      }
    }
  }
  // 改行の書き方・行の長さ
  const eol = pick([[0x0D, 0x0A], [0x0A], [], [0x0D, 0x0A]]);
  const out: number[] = [];
  for (const l of lines) {
    let r = l;
    if (eol.length && rnd(10) === 0) { const k = r.length; while (r.length && r[r.length - 1] === 0x20 && r.length > k - 30) r = r.slice(0, -1); }   // 末尾の空白を削る
    if (eol.length && rnd(25) === 0) r = r.concat([0x20, 0x41, 0xA0, 0x31]);   // 84 バイトを超える行
    out.push(...r, ...eol);
    if (eol.length && rnd(30) === 0) out.push(...eol);   // 空行
  }
  if (rnd(5) === 0) out.push(0x1A);
  return new Uint8Array(out);
}

// ---- SIMA の見本の作り ----
const SJ_NAMES = [[0x8A, 0xEE, 0x8F, 0x80, 0x93, 0x5F], [0x8D, 0xB6], [0x89, 0x45], [0x81, 0x40], [0x81, 0x40, 0x31, 0x32], [0x83, 0x65, 0x83, 0x58], [0x82, 0x60], [0x81], [0xFF, 0x80]];
const U8_NAMES = ['基準点', '左', '右', '\u3000', '\u300012', '\u00a0', 'テスト', '\ufeff', '１２．５'];
function simaFile(): Uint8Array {
  const utf = rnd(2) === 0;
  const name = (): number[] => (rnd(3) ? Array.from(Buffer.from(pick(['P1', 'a', 'BP', 'NO.1', '', ' x ', '1', '2', '3']), 'latin1')) : utf ? Array.from(Buffer.from(pick(U8_NAMES), 'utf8')) : pick(SJ_NAMES));
  const nm = (): number[] => {
    if (rnd(6) === 0 && !utf) return pick(SJ_NAMES);
    if (rnd(6) === 0 && utf) return Array.from(Buffer.from(pick(U8_NAMES), 'utf8'));
    return Array.from(Buffer.from(rnd(4) ? (rnd(20000) / 100 - 50).toFixed(rnd(4)) : pick(WORDS), 'latin1'));
  };
  const out: number[][] = [];
  const L = (...f: number[][]) => { const r: number[] = []; f.forEach((x, k) => { if (k) r.push(0x2C); r.push(...x); }); out.push(r); };
  const T = (s: string) => Array.from(Buffer.from(s, 'latin1'));
  L(T(pick(['G00', 'g00', ' G00 ', 'Z00'])), T('01'), name(), []);
  const np = rnd(12);
  for (let q = 0; q < np; q++) L(T(pick(['A01', 'A01', ' a01'])), T(String(1 + rnd(8))), name(), nm(), nm(), rnd(2) ? nm() : [], []);
  for (let q = rnd(4); q > 0; q--) {
    const c = pick(['D00', 'F00', 'H00', 'I00', 'E00', 'X99', '???', 'C01', 'D00']);
    if (c === 'D00' || c === 'F00') { L(T(c), T(String(rnd(5))), name(), T('1'), []); for (let b = rnd(5); b > 0; b--) L(T('B01'), T(String(1 + rnd(9))), name(), []); if (rnd(3)) L(T(c === 'D00' ? 'D99' : 'F99'), []); }
    else if (c === 'H00') { L(T('H00'), [], []); for (let b = rnd(5); b > 0; b--) L(T('H01'), name(), nm(), nm(), [], T(String(1 + rnd(2))), []); L(T('H99'), []); }
    else if (c === 'I00') { L(T('I00'), []); for (let b = rnd(3); b > 0; b--) { L(T('I01'), name(), nm(), nm(), []); for (let d = rnd(4); d > 0; d--) L(T('I02'), utf ? Array.from(Buffer.from(pick(['左', '右', 'x']), 'utf8')) : pick([[0x8D, 0xB6], [0x89, 0x45], [0x78]]), nm(), nm(), []); } L(T('I99'), []); }
    else L(T(c), name(), nm());
  }
  const eol = () => pick([[0x0D, 0x0A], [0x0A], [0x0D], [0x0D, 0x0A]]);
  const bytes: number[] = [];
  const bom = rnd(6);
  if (bom === 0) bytes.push(0xEF, 0xBB, 0xBF);
  if (bom === 1) bytes.push(0xEF, 0xBB, 0xBF, 0xEF, 0xBB, 0xBF);
  out.forEach((l, k) => {
    if (rnd(15) === 0) bytes.push(...pick([[], [0x20, 0x09], [0x81, 0x40], [0xE3, 0x80, 0x80], [0x0B, 0x0C], [0xC2, 0xA0]]), ...eol());   // 空・空白だけの行
    bytes.push(...l);
    if (k < out.length - 1 || rnd(2)) bytes.push(...eol());
  });
  return new Uint8Array(bytes);
}

describe('wasm-kernels-9741 DM', () => {
  test('乱数の DM で 0.9731 と同じ', { timeout: 900000 }, () => {
    for (let q = 0; q < N; q++) {
      const s0 = seed;
      const u8 = dmFile();
      sameDm(u8, 'seed ' + s0);
      sameDm(mutate(u8), 'seed ' + s0 + ' 壊した');
    }
  });
  test('分類コードの名前は 0.9731 の表と同じ', () => {
    for (let c = -10; c < 10000; c++) expect(dmCodeName(c), String(c)).toBe(RefDm.dmCodeName(c));
    for (const c of [1.5, NaN, Infinity, 99999, 1e21, -0]) expect(dmCodeName(c)).toBe(RefDm.dmCodeName(c));
    expect(Object.keys(DM_CODE_NAMES).filter(k => /^\d{4}$/.test(k) && dmCodeName(Number(k)) === DM_CODE_NAMES[k]).length).toBeGreaterThan(400);
  });
  const dirs = (process.env.KERNELS_DM || '').split(';').filter(Boolean);
  test.skipIf(!dirs.length)('実物の DM (KERNELS_DM)', () => {
    let n = 0;
    for (const dir of dirs) for (const f of fs.readdirSync(dir)) {
      if (!/\.dm$/i.test(f)) continue;
      const u8 = new Uint8Array(fs.readFileSync(path.join(dir, f)));
      sameDm(u8, f);
      for (let q = 0; q < (u8.length > 1e6 ? 3 : 20); q++) sameDm(mutate(u8), f + ' 壊した ' + q);
      n++;
    }
    expect(n).toBeGreaterThan(0);
  }, 900000);
});

describe('wasm-kernels-9741 String(数) の 2 の累乗', () => {
  // 【追加 0.9821】2 の累乗は下側の幅が上側の半分なので、いちばん近い k 桁が元に戻らないことがある (SIMA の面積 2^-44 で見つかった)
  test('2 の累乗とその隣の数が String(x) と同じ', () => {
    const k = openKernels();
    const text = (x: number) => { const n = k.js_num_text(x, 0); return new TextDecoder().decode(new Uint8Array(k.memory.buffer, k.result_ptr() >>> 0, n)); };
    const f64 = new Float64Array(1), u64 = new BigUint64Array(f64.buffer);
    for (let e = -1074; e <= 1023; e++) {
      f64[0] = 2 ** e; const b = u64[0];
      for (const d of [-1n, 0n, 1n]) { u64[0] = b + d; const x = f64[0]; if (x > 0 && Number.isFinite(x)) { expect(text(x), String(x)).toBe(String(x)); expect(text(-x)).toBe(String(-x)); } }
    }
  });
  test('面積が 2^-44 の画地', () => {
    const t = 'G00,01,x,\nA01,1,P1,10.840,0b11,5.,\nA01,3,1,22.22,67.60,,\nA01,6,12,102,133.5,,\nD00,2,L,1,\nB01,4,P1,\nB01,3,1,\nB01,4,12,\nB01,3,1,\nD99,\n';
    sameSima(new TextEncoder().encode(t), '2^-44');
    expect(SimaReader.read(t).parcels[0].area).toBe(2 ** -44);
  });
});

describe('wasm-kernels-9741 SIMA', () => {
  test('乱数の SIMA で 0.9731 と同じ', { timeout: 900000 }, () => {
    for (let q = 0; q < N * 2; q++) {
      const s0 = seed;
      const u8 = simaFile();
      sameSima(u8, 'seed ' + s0);
      sameSima(mutate(u8), 'seed ' + s0 + ' 壊した');
    }
  });
  test('BOM が 2 つの UTF-8・BOM の後ろが Shift_JIS', () => {
    sameSima(new Uint8Array([0xEF, 0xBB, 0xBF, 0xEF, 0xBB, 0xBF, ...Buffer.from('G00,01,x,\nA01,1,a,1,2,\n')]), 'bom2');
    sameSima(new Uint8Array([0xEF, 0xBB, 0xBF, ...Buffer.from('G00,01,x,\nA01,1,'), 0x8D, 0xB6, ...Buffer.from(',1,2,\n')]), 'bom-sjis');
  });
  test('toFixed の真ん中・大きな数・有限でない面積', () => {
    const f = 'G00,02,,\nH01,a,0,0.125,,1,\nH01,,1,0.135,,2,\nH01,b,2,1.005,,1,\nH01,c,3,-0.125,,1,\nI01,BP,,0.0005,,\nI02,左,-1,2.0005,\nI02,右,1,-0.0015,\n'
      + 'A01,1,a,1e300,1e300,\nA01,2,b,-1e300,1e300,\nA01,3,c,-1e300,-1e300,\nD00,3,P,1,\nB01,1,a,\nB01,2,b,\nB01,3,c,\nD99,\nA01,4,d,0,-0,\n';
    sameSima(new Uint8Array(Buffer.from(f)), 'fixed');
  });
  const dirs = (process.env.KERNELS_SIMA || '').split(';').filter(Boolean);
  test.skipIf(!dirs.length)('実物の SIMA (KERNELS_SIMA)', () => {
    let n = 0;
    for (const dir of dirs) for (const f of fs.readdirSync(dir)) {
      if (!/\.sim[a]?$/i.test(f)) continue;
      const u8 = new Uint8Array(fs.readFileSync(path.join(dir, f)));
      sameSima(u8, f);
      for (let q = 0; q < 200; q++) sameSima(mutate(u8), f + ' 壊した ' + q);
      n++;
    }
    expect(n).toBeGreaterThan(0);
  }, 900000);
});

describe('wasm-kernels-9741 Shift_JIS', () => {
  test('2 バイトの字の表は Node (ICU) と全部の組で同じ (1 バイトの 0x1A・0x1C・0x7F・0x80 だけ ICU が違う)', () => {
    const icu = new TextDecoder('shift_jis');
    let n = 0;
    for (let l = 0x81; l <= 0xFC; l++) {
      if (l >= 0xA0 && l <= 0xDF) continue;
      for (let t = 0x40; t <= 0xFC; t++) {
        if (t === 0x7F) continue;
        const u = new Uint8Array([l, t]), w = sjisDecode(u), at = l.toString(16) + ' ' + t.toString(16);
        // 表に無い組は U+FFFD (2 バイト目が ASCII なら WHATWG はその字を読み直すが、ICU は飲み込む)
        if (w[0] === '\uFFFD') expect(icu.decode(u)[0], at).toBe('\uFFFD');
        else expect(w, at).toBe(icu.decode(u));
        n++;
      }
    }
    expect(n).toBe(11280);
    expect(JIS0208.filter(x => x).length).toBe(9604);
    const diff: number[] = [];
    for (let b = 0; b < 256; b++) { const u = new Uint8Array([b]); if (sjisDecode(u) !== icu.decode(u)) diff.push(b); }
    expect(diff).toEqual([0x1A, 0x1C, 0x7F, 0x80]);
  });
  test('部品の字の変換は試験の WHATWG の変換と同じ (乱数のバイト)', () => {
    for (let q = 0; q < 3000; q++) {
      const u = new Uint8Array(1 + rnd(40)).map(() => (rnd(3) ? 0x80 + rnd(128) : rnd(256)));
      u[0] = 0x81;   // UTF-8 にならないように
      expect(simaDecode(u).text).toBe(sjisDecode(u));
    }
  });
});
