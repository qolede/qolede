// 【追加 0.10979】3D Studio (.3ds) の塊の木の読み (rust/kernels の tds_read.rs: tds_sniff・tds_read・tds_use・tds_emit_group) が、
// 0.10978 の TypeScript (tests/unit/ref/mesh-10979/tds.ts の sniff3ds・read3ds) と同じ見分け・形・知らせ・情報・進み具合・例外を作るかを比べる。
// 乱数の 3DS: 材質 (名前の重なり・色の 4 つの書き方と優先・NaN・透明度の 2 つの書き方・画像の名前 (空も)・拡大と移動)、物 (頂点・面・組・
// スムージンググループ・テクスチャーの座標・行列 (裏返し)・光・カメラ・形の無い物)、キーフレームの親子 ($$$DUMMY・番号の重なり)、
// 壊れた塊・親の範囲を越える塊・切れたファイル・版の塊の外読み (RangeError)。KERNELS_FUZZ 個 (既定 2000、種 KERNELS_SEED) と assimp の見本
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { read3ds, sniff3ds } from '../../src/mesh/tds';
import * as Ref from './ref/mesh-10979/tds';

const N = Number(process.env.KERNELS_FUZZ || 2000);
let seed = Number(process.env.KERNELS_SEED || 10979) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const frac = () => rnd(1 << 30) / (1 << 30);
const pick = <T>(a: T[]): T => a[rnd(a.length)];
const hex = (a: ArrayBufferView) => crypto.createHash('sha256').update(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)).digest('hex') + ':' + a.byteLength;
function fp(v: unknown): string {
  const walk = (x: unknown, key = ''): unknown => {
    if (key === 'ms') return 0;
    if (ArrayBuffer.isView(x)) return hex(x);
    if (typeof x === 'number') return Object.is(x, -0) ? '-0' : Number.isFinite(x) ? x : String(x);
    if (Array.isArray(x)) return x.map(y => walk(y));
    if (x && typeof x === 'object') { const o: Record<string, unknown> = {}; for (const [k, y] of Object.entries(x)) o[k] = walk(y, k); return o; }
    return x;
  };
  return JSON.stringify(walk(v));
}
function chunk(id: number, body: Uint8Array[], extra = 0): Uint8Array {
  const n = body.reduce((a, b) => a + b.length, 0), out = new Uint8Array(6 + n), dv = new DataView(out.buffer);
  dv.setUint16(0, id, true); dv.setUint32(2, rnd(60) === 0 ? pick([3, 6 + n + 40, 0]) : 6 + n + extra, true);
  let o = 6; for (const b of body) { out.set(b, o); o += b.length; }
  return out;
}
const u16 = (...v: number[]) => { const a = new Uint8Array(v.length * 2), d = new DataView(a.buffer); v.forEach((x, i) => d.setUint16(i * 2, x, true)); return a; };
const i16 = (...v: number[]) => { const a = new Uint8Array(v.length * 2), d = new DataView(a.buffer); v.forEach((x, i) => d.setInt16(i * 2, x, true)); return a; };
const u32 = (...v: number[]) => { const a = new Uint8Array(v.length * 4), d = new DataView(a.buffer); v.forEach((x, i) => d.setUint32(i * 4, x, true)); return a; };
const f32 = (...v: number[]) => { const a = new Uint8Array(v.length * 4), d = new DataView(a.buffer); v.forEach((x, i) => d.setFloat32(i * 4, x, true)); return a; };
const cs = (t: string) => { const a = new Uint8Array(t.length + 1); for (let i = 0; i < t.length; i++) a[i] = t.charCodeAt(i) & 255; return a; };
const fv = () => rnd(30) === 0 ? pick([NaN, Infinity, -0, 1e30]) : Math.round((frac() - 0.5) * 200) / 4;
const NAMES = ['red', 'tex', 'blue', 'none', '', 'Ä\u00ff'];
function color(): Uint8Array {
  const parts: Uint8Array[] = [];
  for (let i = rnd(4); i > 0; i--) {
    const id = pick([0x0010, 0x0011, 0x0012, 0x0013, 0x0099]);
    parts.push(id === 0x0011 || id === 0x0012 ? chunk(id, [new Uint8Array([rnd(256), rnd(256), rnd(256)])]) : chunk(id, [f32(frac(), rnd(10) ? frac() : NaN, frac())]));
  }
  return chunk(0xa020, parts);
}
function material(): Uint8Array {
  const parts: Uint8Array[] = [];
  if (rnd(10)) parts.push(chunk(0xa000, [cs(pick(NAMES))]));
  if (rnd(2)) parts.push(color());
  if (rnd(3) === 0) parts.push(chunk(0xa050, [rnd(2) ? chunk(0x0030, [i16(pick([0, 50, 100, 120, -10]))]) : chunk(0x0031, [f32(pick([25, NaN, 99.9]))])]));
  for (let t = rnd(3) === 0 ? 1 + rnd(2) : 0; t > 0; t--) {
    const sub: Uint8Array[] = [];
    if (rnd(4)) sub.push(chunk(0xa300, [cs(pick(['T.PNG', '', 'wood.jpg']))]));
    for (const id of [0xa354, 0xa356, 0xa358, 0xa35a]) if (rnd(3) === 0) sub.push(chunk(id, [f32(pick([2, 0.5, NaN, -0, Infinity]))]));
    parts.push(chunk(0xa200, sub));
  }
  if (rnd(3) === 0 && parts.length) parts.splice(rnd(parts.length), 0, parts[0]);   // 同じ塊が 2 回
  return chunk(0xafff, parts);
}
function object(oi: number): Uint8Array {
  const nv = rnd(10) === 0 ? 0 : 3 + rnd(20), nf = rnd(25);
  const verts: number[] = []; for (let i = 0; i < nv * 3; i++) verts.push(fv());
  const faces: number[] = []; for (let i = 0; i < nf; i++) faces.push(rnd(nv + (rnd(20) === 0 ? 3 : 0)), rnd(nv || 1), rnd(nv || 1), rnd(8));
  const sub: Uint8Array[] = [];
  for (let g = rnd(4); g > 0; g--) {
    const list = Array.from({ length: rnd(nf + 2) }, () => rnd(nf + 2));
    sub.push(rnd(20) === 0 ? chunk(0x4130, [cs(pick(NAMES))]) : chunk(0x4130, [cs(pick(NAMES)), u16(list.length + (rnd(15) === 0 ? 5 : 0), ...list)]));
  }
  if (rnd(2)) sub.push(chunk(0x4150, [u32(...Array.from({ length: nf - (rnd(5) === 0 ? 2 : 0) > 0 ? nf - (rnd(5) === 0 ? 2 : 0) : 0 }, () => pick([0, 1, 2, 3, 0x80000000])))]));
  const tri: Uint8Array[] = [];
  if (rnd(12)) tri.push(chunk(0x4110, [u16(nv + (rnd(15) === 0 ? 4 : 0)), f32(...verts)]));
  if (rnd(12)) tri.push(chunk(0x4120, [u16(nf, ...faces), ...sub]));
  if (rnd(2)) tri.push(chunk(0x4140, [u16(Math.max(0, nv - rnd(2))), f32(...Array.from({ length: nv * 2 }, () => rnd(20) ? frac() : NaN))]));
  if (rnd(2)) { const m = Array.from({ length: 12 }, () => fv()); if (rnd(3) === 0) m[0] = -Math.abs(m[0]) - 1; tri.push(chunk(0x4160, [f32(...m)])); }
  const kids: Uint8Array[] = [chunk(0x4100, tri)];
  if (rnd(8) === 0) kids.push(chunk(pick([0x4600, 0x4700]), [f32(1, 2, 3)]));
  if (rnd(10) === 0) kids.unshift(chunk(pick([0x4600, 0x4700]), []));
  return chunk(0x4000, [cs(rnd(15) === 0 ? '' : 'obj' + oi), ...kids]);
}
function keyframer(n: number): Uint8Array {
  const nodes: Uint8Array[] = [];
  for (let i = 0; i < n; i++) {
    const kids: Uint8Array[] = [];
    if (rnd(8)) kids.push(chunk(0xb010, rnd(10) === 0 ? [cs('obj' + i)] : [cs(rnd(6) === 0 ? '$$$DUMMY' : pick(['obj' + i, 'obj' + rnd(n + 1), 'grp'])), u16(0, 0), i16(rnd(4) === 0 ? -1 : rnd(n + 1))]));
    if (rnd(3)) kids.push(chunk(0xb030, [i16(rnd(4) === 0 ? rnd(n) : i)]));
    nodes.push(chunk(0xb002, kids));
  }
  return chunk(0xb000, nodes);
}
function make3ds(): Uint8Array {
  const parts: Uint8Array[] = [];
  if (rnd(2)) parts.push(chunk(0x3d3e, [u32(3)]));
  if (rnd(3) === 0) parts.push(chunk(0x0100, [f32(pick([1, 0.001, NaN, -0]))]));
  for (let m = rnd(4); m > 0; m--) parts.push(material());
  const no = rnd(4);
  for (let o = 0; o < no; o++) parts.push(object(o));
  if (rnd(25) === 0) parts.push(new Uint8Array([1, 2, 3, 0, 0, 0, 0, 0]));
  const top: Uint8Array[] = [];
  if (rnd(8)) top.push(chunk(0x0002, [u32(3)]));
  top.push(chunk(0x3d3d, parts));
  if (rnd(3) === 0) top.push(keyframer(no + rnd(3)));
  if (rnd(30) === 0) top.push(chunk(0x0002, []));
  const all = chunk(0x4d4d, top);
  const r = rnd(12);
  if (r === 0) return all.subarray(0, 16 + rnd(all.length - 16));
  if (r === 1) {   // 版の塊 (2 つ目) の値がファイルの外 → 前の DataView と同じ RangeError
    const b = new Uint8Array(20), dv = new DataView(b.buffer);
    dv.setUint16(0, 0x4d4d, true); dv.setUint32(2, 20, true); dv.setUint16(6, 0x0002, true); dv.setUint32(8, 6, true); dv.setUint16(12, 0x0002, true); dv.setUint32(14, 10, true);
    return b;
  }
  return all;
}

describe('3DS の塊の木を部品で (0.10979)', () => {
  const same = async (f: () => Promise<unknown>, g: () => Promise<unknown>) => {
    const run = async (h: () => Promise<unknown>) => { try { return fp(await h()); } catch (e) { return 'ERR ' + (e as Error).constructor.name + ': ' + (e as Error).message; } };
    return [await run(f), await run(g)];
  };
  test('乱数の 3DS ' + N + ' 個', async () => {
    const seen: Record<string, number> = {};
    for (let i = 0; i < N; i++) {
      const s0 = seed, b = make3ds();
      expect(sniff3ds(b), 'sniff ' + s0).toBe(Ref.sniff3ds(b));
      const pa: string[] = [], pr: string[] = [];
      const [a, r] = await same(() => read3ds(b, (s, p) => pa.push(s + p)), () => Ref.read3ds(b, (s, p) => pr.push(s + p)));
      expect(a, 'seed ' + s0).toBe(r);
      expect(pa, 'progress seed ' + s0).toEqual(pr);
      const k = a.startsWith('ERR') ? a.slice(0, 40) : /"triangles":0/.test(a) ? 'empty' : 'ok';
      seen[k] = (seen[k] || 0) + 1;
    }
    if (process.env.KERNELS_VERBOSE) console.log(seen);
    expect(seen.ok).toBeGreaterThan(N / 4);
  }, 600000);
  test('assimp の見本と壊した見本', async () => {
    const dir = path.resolve(__dirname, '../fixtures/assimp-mesh');
    if (!fs.existsSync(dir)) return;
    let n = 0;
    for (const f of fs.readdirSync(dir).filter(x => /\.3ds$/i.test(x))) {
      const b = new Uint8Array(fs.readFileSync(path.join(dir, f)));
      for (let t = 0; t < 30; t++) {
        const c = t === 0 ? b : b.slice();
        if (t > 0) for (let j = 0; j < 1 + rnd(4); j++) c[rnd(c.length)] = rnd(256);
        const [a, r] = await same(() => read3ds(c), () => Ref.read3ds(c));
        expect(a, f + ' ' + t).toBe(r);
      }
      n++;
    }
    expect(n).toBeGreaterThan(3);
  }, 600000);
});
