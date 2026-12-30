// 【追加 0.9421】DGN V7・V8 の読み取りのうちバイトをなめる所を rust/kernels (dgn.rs) に移したもの (手順の並びを返し、JS が図形にする) が、
// 0.9420 までの TypeScript (tests/unit/ref/dgn-v7-ts.ts・dgn-v8-ts.ts に凍結) と同じ図面を返すかを比べる。図形・レイヤ・用紙・見出し・知らせを全部比べる。
// 回数は KERNELS_FUZZ (既定 1500)、種は KERNELS_SEED。KERNELS_DGN=フォルダー (; 区切り) で実物の .dgn も比べる (見本はリポジトリに入れない)。
// 実物は、そのままのほかに、壊したもの (途中で切る・バイトを替える) も KERNELS_DGN_MUT 個ずつ (既定 20) 比べる。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { DgnReader } from '../../src/cad-engine/dgn/v8';
import { ParseWarn } from '../../src/cad-engine/common/model';
import * as Ref from './ref/dgn-v8-ts';
import { buildDgnV8, gfx, levelObj, nameAttr, obj } from '../fixtures/dgn-v8-make.mjs';

const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = Number(process.env.KERNELS_SEED || 9421) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: T[]): T => a[rnd(a.length)];
const sha = (s: string | Uint8Array) => crypto.createHash('sha256').update(s).digest('hex');

// ---- 図面の指紋 (数は -0・NaN・Infinity も区別して文字にする。同じ物を 2 度目は [seen] にし、属性の共有も比べる) ----
function fingerprint(doc: object): string {
  const h = crypto.createHash('sha256');
  const seen = new WeakSet<object>();
  const rep = (_k: string, v: unknown) => {
    if (typeof v === 'number') return Object.is(v, -0) ? '-0' : String(v);
    if (typeof v === 'bigint') return String(v);
    if (v instanceof Uint8Array || v instanceof Uint8ClampedArray) return 'bytes:' + sha(new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
    if (v && typeof v === 'object') {
      if (seen.has(v)) return '[seen]';
      seen.add(v);
      if (v instanceof Map) return { map: [...v] };
      if (v instanceof Set) return { set: [...v] };
      if (!Array.isArray(v)) return { cls: v.constructor?.name, ...v };
    }
    return v;
  };
  const dd = doc as Record<string, unknown>;
  for (const e of (dd._entities as object[]) || []) { seen.add(e); h.update(JSON.stringify({ cls: e.constructor.name, ...e }, rep) + '\n'); }
  const rest: Record<string, unknown> = {};
  for (const k of Object.keys(dd)) if (k !== '_entities') rest[k] = dd[k];
  h.update(JSON.stringify(rest, rep));
  return h.digest('hex');
}
async function run(f: () => Promise<object>): Promise<string> {
  ParseWarn.reset();
  let out: string;
  try { out = 'ok ' + fingerprint(await f()); } catch (e) { out = 'err ' + (e as Error).constructor.name + ': ' + (e as Error).message; }
  return out + ' | ' + JSON.stringify({ samples: ParseWarn.samples.map(String), count: ParseWarn.count, kinds: ParseWarn.kinds, truncated: ParseWarn.truncated });
}
const ab = (u8: Uint8Array) => u8.slice().buffer;
async function same(u8: Uint8Array, tag: string) {
  const a = await run(() => DgnReader.parse(ab(u8), 'x.dgn'));
  const b = await run(() => Ref.DgnReader.parse(ab(u8), 'x.dgn'));
  expect(a, tag).toBe(b);
  return a;
}
/** 壊す: 途中で切る・バイトを替える・範囲を消す */
function mutate(u8: Uint8Array, from = 0): Uint8Array {
  let b = u8.slice();
  const r = rnd(5);
  if (r === 0) b = b.slice(0, from + rnd(b.length - from));
  else if (r === 1) for (let i = 0; i < 1 + rnd(6); i++) b[from + rnd(b.length - from)] = pick([0, 0xff, 0x80, 1, rnd(256)]);
  else if (r === 2) { const s = from + rnd(b.length - from), e = s + rnd(64); b = Uint8Array.from([...b.subarray(0, s), ...b.subarray(e)]); }
  else if (r === 3) { const s = from + rnd(b.length - from); b.fill(rnd(2) ? 0 : 0xff, s, s + rnd(16)); }
  return b;
}

// ---- V7: 見本 (tests/fixtures/dgn) の記録を拾い、混ぜて壊した図面を作る ----
const FIX = path.resolve(__dirname, '../fixtures/dgn');
const i32 = (v: number) => { const u = v >>> 0; return [(u >>> 16) & 255, u >>> 24, u & 255, (u >>> 8) & 255]; };
const u16 = (v: number) => [v & 255, (v >> 8) & 255];
function vax(v: number) {
  if (v === 0) return [0, 0, 0, 0, 0, 0, 0, 0];
  const dv = new DataView(new ArrayBuffer(8)); dv.setFloat64(0, v);
  const hi = dv.getUint32(0), lo = dv.getUint32(4);
  const sign = hi & 0x80000000, e = ((hi >>> 20) & 0x7ff) - 1023 + 129;
  const vh = ((((hi << 3) | (lo >>> 29)) & 0x7fffff) | (e << 23) | sign) >>> 0, vl = (lo << 3) >>> 0;
  return [(vh >>> 16) & 255, vh >>> 24, vh & 255, (vh >>> 8) & 255, (vl >>> 16) & 255, vl >>> 24, vl & 255, (vl >>> 8) & 255];
}
function el(type: number, body: number[], o: { level?: number; color?: number; weight?: number; style?: number; comp?: boolean; attr?: number[]; deleted?: boolean } = {}) {
  const { level = 1, color = 0, weight = 0, style = 0, comp = false, attr = [], deleted = false } = o;
  if (body.length % 2) body = [...body, 0];
  const words = body.length + 36 + attr.length;
  return [level | (comp ? 0x80 : 0), type | (deleted ? 0x80 : 0), ...u16(words / 2 - 2), ...new Array(24).fill(0), 0, 0,
    ...u16((body.length + 36 - 32) / 2), ...u16(attr.length ? 0x0800 : 0), style | (weight << 3), color, ...body, ...attr];
}
/** 記録に分ける (見出しの長さの語で進む) */
function records(u8: Uint8Array): number[][] {
  const out: number[][] = [];
  let o = 0;
  while (o + 4 <= u8.length && !(u8[o] === 0xff && u8[o + 1] === 0xff)) {
    const len = 4 + (u8[o + 2] | (u8[o + 3] << 8)) * 2;
    if (o + len > u8.length) break;
    out.push([...u8.subarray(o, o + len)]);
    o += len;
  }
  return out;
}
const v7Pools: { tcb: number[]; recs: number[][] }[] = [];
function v7Pool() {
  if (v7Pools.length) return v7Pools;
  for (const f of ['v7-2d.dgn', 'v7-3d.dgn']) {
    const r = records(new Uint8Array(fs.readFileSync(path.join(FIX, f))));
    v7Pools.push({ tcb: r[0], recs: r.slice(1) });
  }
  const u = 1000, num = () => pick([0, 1, -1, 1000, -50000, 0x7fffffff, -0x80000000, rnd(100000)]);
  for (const p of v7Pools) {
    const three = p === v7Pools[1], dim = three ? 3 : 2;
    const pt = () => Array.from({ length: dim }, num).flatMap(i32);
    // 足りない型を足す: 複合形・文字の節・B スプラインの閉じた形と結び目・重み・共有セル・寸法・タグ・メッシュ
    p.recs.push(el(14, [...u16(0), ...u16(2)], { level: 2 }), el(6, [...u16(4), ...pt(), ...pt(), ...pt(), ...pt()], { level: 2, comp: true }), el(4, [...u16(2), ...pt(), ...pt()], { comp: true }));
    p.recs.push(el(7, [...u16(0), ...u16(2), 0, 0, 0, 0, ...i32(5), ...i32(5), ...i32(u), ...i32(u), ...i32(0), ...pt()], { level: 3 }));
    p.recs.push(el(17, [0, 0, ...i32(u), ...i32(u), ...(three ? [...i32(0x7fffffff), ...i32(0), ...i32(0), ...i32(0)] : i32(0)), ...pt(), 4, 0, 0x41, 0x42, 0x43, 0x44], { level: 3, comp: true }));
    p.recs.push(el(27, [...i32(0), 0x80 | 0x10 | 2, 0, ...u16(4), ...u16(2)], { level: 8 }));
    p.recs.push(el(21, [...u16(4), ...pt(), ...pt(), ...pt(), ...pt()], { comp: true }), el(26, [...vax(0.25), ...vax(0.5)], { comp: true }), el(28, [...vax(1), ...vax(0.5), ...vax(2), ...vax(1)], { comp: true }));
    const nm = [0x53, 0x43, 0x31, 0];
    p.recs.push(el(34, [...u16(20), ...new Array(40).fill(0), ...nm], { level: 4 }), el(3, [...pt(), ...pt()], { comp: true }));
    p.recs.push(el(35, [...u16(20), ...new Array(40).fill(0), ...nm, ...vax(1), ...vax(0), ...vax(0), ...vax(1), ...pt()], { level: 4 }));
    p.recs.push(el(33, Array.from({ length: 60 }, () => rnd(256)), { level: 5 }), el(37, Array.from({ length: 80 }, () => rnd(4) ? 0 : rnd(256)), { level: 5 }));
    p.recs.push(el(5, Array.from({ length: 806 - 36 }, () => rnd(256)), { level: 1 }));
    p.recs.push(el(2, [...u16(36 + 8 + 4), ...new Array(14).fill(0), ...pt(), ...new Array(16).fill(0), ...pt()], { level: 6 }), el(3, [...pt(), ...pt()], { comp: true }));
  }
  return v7Pools;
}
function makeV7(): Uint8Array {
  const pool = pick(v7Pool());
  const b: number[] = [...pool.tcb];
  if (rnd(4) === 0) b[1214] ^= 0x40;   // 2D・3D を取り違えた見出し
  if (rnd(6) === 0) b.splice(1112, 8, ...i32(pick([0, 1, 10, -1])), ...i32(pick([0, 1, 100, 1e6])));
  const n = rnd(25);
  for (let i = 0; i < n; i++) {
    let r = [...pick(pool.recs)];
    if (rnd(4) === 0) { const j = 4 + rnd(Math.max(1, r.length - 4)); r[j] = rnd(256); }   // 中身を壊す
    if (rnd(10) === 0) r[0] = (r[0] & 0x80) | rnd(64);   // レベル
    if (rnd(10) === 0) r[0] ^= 0x80;   // 部品の印
    if (rnd(30) === 0) r[1] |= 0x80;   // 消された
    if (rnd(12) === 0) r = r.slice(0, 4 + rnd(r.length - 4));   // 記録の長さと中身を食い違わせる
    b.push(...r);
  }
  if (rnd(3)) b.push(0xff, 0xff);
  let u8 = Uint8Array.from(b);
  if (rnd(5) === 0) u8 = mutate(u8, 4);
  return u8;
}

// ---- V8: dgn-v8-make の部品で、レベル・共有セル・図形を混ぜた複合文書を作る ----
const wf = (b: Buffer, o: number, v: number) => { if (o + 8 <= b.length) b.writeDoubleLE(v, o); };
const w32 = (b: Buffer, o: number, v: number) => { if (o + 4 <= b.length) b.writeUInt32LE(v >>> 0, o); };
const fnum = () => pick([0, 1, -1, 10, 0.5, 1e9, -1e9, NaN, Infinity, Math.PI / 2, 2 * Math.PI, 1e-12, 123.456]) * (rnd(3) ? 1 : Math.random() * 100);
const NAMES = ['CELL', 'A', '壁', '', 'セル', 'x'.repeat(40)];
function v8Graphic(): Buffer {
  const type = pick([3, 3, 4, 6, 11, 12, 14, 15, 16, 17, 21, 22, 2, 33, 35, 36, 37, 105, 66, 7, 18, 19, 99]);
  const size = pick([0x68, 0x70, 0x88, 0x90, 0xa0, 0xb0, 0xc0, 0x100, 0x140, 0x160, 0x200]);
  const o = { level: pick([64, 64, 65, 1, 0]), weight: pick([0xffffffff, 0xfffffffe, 3, 40]), color: pick([0xffffffff, 0xfffffffe, 1, 5, 300]), props: rnd(4) ? undefined : pick([0x0080, 0x8000, 0]) };
  let g = gfx(type, size, (b: Buffer) => {
    w32(b, 0x2c, pick([0, 1, 3, 9, 0xffffffff, 0xfffffffe]));
    // 円弧の角度に大きな数を入れると、新旧どちらも点を作り続けて長く止まる (cadEllipsePoints)。円・円弧は小さな数だけにする
    for (let p = 0x68; p + 8 <= size; p += 8) { let v = fnum(); if ((type === 15 || type === 16) && !(Math.abs(v) < 1e3)) v = 1; wf(b, p, v); }
    if (rnd(2)) w32(b, 0x68, pick([0, 1, 2, 3, 4, 5, 100, 0xffffffff]));   // 頂点の数など
    if (type === 17 && size >= 0x70 && rnd(2)) { b.writeUInt16LE(pick([0, 4, 8, 200]), 0x6e); for (let p = 0xaa; p < size; p++) b[p] = pick([0x90, 0x7d, 0x41, 0xff, 0xfe, 0, 0x82, 0xa0]); }
    if (type === 35 && rnd(2)) { [1, 0, 0, 0, 1, 0, 0, 0, 1].forEach((v, i) => wf(b, 0xa0 + i * 8, v * pick([1, 2, -1, 0]))); }
  }, o);
  if (type === 35 && rnd(3)) g = Buffer.concat([g, nameAttr(pick(NAMES))]);
  if (rnd(8) === 0) { const fill = Buffer.alloc(16); fill[0] = 7; fill[1] = 0x10; fill.writeUInt16LE(0x0041, 2); fill.writeUInt32LE(pick([1, 5, 255]), 8); g = Buffer.concat([g, fill]); }
  if (rnd(10) === 0) g.writeUInt32LE((type | pick([0x40000000, 0x20000000, 0x00800000])) >>> 0, 0);   // 部品・定義などの印
  if (rnd(6) === 0) { const m = mutate(new Uint8Array(g), 12); g = Buffer.from(m.length % 2 ? [...m, 0] : m); }
  return g;
}
function makeV8(): Uint8Array {
  const named: Buffer[] = [];
  for (let i = 0; i < rnd(4); i++) named.push(levelObj(pick([64, 65, 1]), pick(NAMES), { color: pick([1, 3, 300]), weight: pick([0, 2, 40]), flags: pick([null, 0x00200000, 0x40200000, 0]) }));
  for (let i = 0; i < rnd(3); i++) {
    const def = obj(34, pick([0x68, 0x100]), (b: Buffer) => { b.writeUInt32LE((34 | 0x20000000) >>> 0, 0); }, nameAttr(pick(NAMES)));
    def.writeUInt32LE((34 | 0x20000000) >>> 0, 0);
    named.push(def);
    for (let k = 0; k < rnd(4); k++) { const p = v8Graphic(); p.writeUInt32LE(((p.readUInt32LE(0) & 0xffff) | 0x40000000) >>> 0, 0); named.push(p); }
  }
  const graphics: Buffer[] = [];
  for (let i = 0; i < rnd(20); i++) graphics.push(v8Graphic());
  let u8 = new Uint8Array(buildDgnV8(named, graphics) as Buffer);
  if (rnd(8) === 0) u8 = mutate(u8);
  return u8;
}

describe('wasm-kernels-9421 DGN', () => {
  test('乱数の V7 図面で 0.9420 と同じ', async () => {
    let ok = 0;
    for (let i = 0; i < N; i++) if ((await same(makeV7(), 'v7 fuzz ' + i)).startsWith('ok')) ok++;
    process.stderr.write(`dgn v7 fuzz: ${N} 個、読めた ${ok}\n`);
    expect(ok).toBeGreaterThan(N * 0.3);
  }, 600000);
  test('乱数の V8 図面で 0.9420 と同じ', async () => {
    let ok = 0;
    for (let i = 0; i < N; i++) if ((await same(makeV8(), 'v8 fuzz ' + i)).startsWith('ok')) ok++;
    process.stderr.write(`dgn v8 fuzz: ${N} 個、読めた ${ok}\n`);
    expect(ok).toBeGreaterThan(N * 0.15);
  }, 600000);
  test('見本 (tests/fixtures/dgn) と短い入力', async () => {
    for (const f of fs.readdirSync(FIX)) if (f.endsWith('.dgn')) expect((await same(new Uint8Array(fs.readFileSync(path.join(FIX, f))), f)).startsWith('ok')).toBe(true);
    for (const b of [[], [0], [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], [0x08, 0x09, 0xfe, 0x02], [0xc8, 0x09, 0xfe, 0x02, 0, 0]]) await same(Uint8Array.from(b), 'short ' + b.length);
  });
  const dirs = (process.env.KERNELS_DGN || '').split(';').filter(Boolean);
  const muts = Number(process.env.KERNELS_DGN_MUT ?? 20);
  test.skipIf(!dirs.length)('実物の DGN (KERNELS_DGN)', async () => {
    let n = 0, ok = 0;
    for (const dir of dirs) {
      for (const f of fs.readdirSync(dir, { recursive: true }) as string[]) {
        if (!/\.dgn$/i.test(f)) continue;
        const u8 = new Uint8Array(fs.readFileSync(path.join(dir, f)));
        if ((await same(u8, f)).startsWith('ok')) ok++;
        for (let k = 0; k < muts; k++) await same(mutate(u8), f + ' mut ' + k);
        n++;
      }
    }
    process.stderr.write(`dgn 実物: ${n} 個 (読めた ${ok})、壊したもの ${n * muts} 個\n`);
    expect(n).toBeGreaterThan(0);
  }, 1800000);
});
