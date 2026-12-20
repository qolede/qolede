// 【追加 0.10978】STL の見分け・2 進の見出しと色の組分け・文字の STL の行 (rust/kernels の mesh_stl.rs: stl_sniff・stl_plan・stl_ascii) が、
// 0.10977 の TypeScript (tests/unit/ref/mesh-10978/stl.ts の sniffStl・readStl) と同じ見分け・形・知らせ・情報・例外を作るかを比べる。
// 乱数の STL: 文字 (solid の名前の有無・Shift_JIS と UTF-8 の名前・大文字・字下げ・CRLF と CR・1 行に 2 つの語・語の中の語 (endsolidx など)・
// 頂点の数が 3 でない loop・壊れた数・Infinity・16 進・solid の無いもの・endsolid の無いもの・2 つ以上の solid) と 2 進 (見出しの solid・UNITS=・COLOR=・
// \0 の後ろの COLOR=・色の印の有無と数 (1・2・65 色)・三角形の数の食い違い・余り・切れたもの・84 バイト未満・空)。KERNELS_FUZZ 個 (既定 3000、種 KERNELS_SEED)
import crypto from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { readStl, sniffStl } from '../../src/mesh/stl';
import * as Ref from './ref/mesh-10978/stl';

const N = Number(process.env.KERNELS_FUZZ || 3000);
let seed = Number(process.env.KERNELS_SEED || 10978) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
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
const num = () => { const r = rnd(40); return r === 0 ? pick(['nan', 'Infinity', '-Infinity', '0x1F', '1e400', '', '1,5', '-0']) : String((rnd(200000) - 100000) / pick([1, 7, 1000])); };
const sjis = new Uint8Array([0x97, 0x69, 0x95, 0xc7]);   // 「擁壁」
function asciiStl(): Uint8Array {
  const nl = pick(['\n', '\r\n', '\r']);
  const ind = () => pick(['', '  ', '\t']);
  const kw = (k: string) => rnd(30) === 0 ? k.toUpperCase() : k;
  let s = '';
  const solids = rnd(8) === 0 ? 0 : 1 + rnd(rnd(4) === 0 ? 3 : 1);
  if (rnd(10) === 0) s += pick(['  ', '\n', '#c\n']);
  for (let so = 0; so < Math.max(1, solids); so++) {
    if (solids) s += kw('solid') + pick(['', ' ', ' part' + so, ' NAME ', '\t名前', ' @@SJIS@@']) + nl;
    for (let f = rnd(6); f > 0; f--) {
      s += ind() + kw('facet') + ' normal 0 0 1' + (rnd(20) === 0 ? ' vertex 1 2 3' : '') + nl + ind() + 'outer loop' + nl;
      const nv = rnd(6) === 0 ? pick([1, 2, 4, 5, 0]) : 3;
      for (let v = 0; v < nv; v++) s += ind() + pick(['vertex', 'vertex', 'vertex', 'vertexx', 'Vertex']) + ' ' + num() + pick([' ', '  ', '\t']) + num() + ' ' + (rnd(30) === 0 ? '' : num()) + (rnd(20) === 0 ? ' 9' : '') + nl;
      s += ind() + pick(['endloop', 'endloop', 'endloop', 'endloopx', 'endloop endfacet']) + nl + ind() + 'endfacet' + nl;
    }
    if (solids && rnd(8)) s += pick(['endsolid', 'endsolid', 'endsolidx', 'endsolid part']) + pick(['', ' x']) + nl;
  }
  const parts = s.split('@@SJIS@@');
  const enc = new TextEncoder();
  const chunks = parts.flatMap((p, i) => i ? [sjis, enc.encode(p)] : [enc.encode(p)]);
  const u = new Uint8Array(chunks.reduce((a, c) => a + c.length, 0));
  let o = 0; for (const c of chunks) { u.set(c, o); o += c.length; }
  return u;
}
function binaryStl(): Uint8Array {
  const n = pick([0, 1, 3, 40, 200]);
  const b = new Uint8Array(84 + n * 50 + (rnd(8) === 0 ? rnd(60) : 0)), dv = new DataView(b.buffer);
  const head = pick(['', 'solid x', 'COLOR=\x80\x40\x20\xff', 'UNITS=mm', 'units = Inch', 'UNITS=cmx UNITS= m', 'binary', ' solid\x01', 'x\0COLOR=\x10\x20\x30\x40', '  \xa0hello\xa0 ', 'abc\x7fdef', 'UNITS=inch2']);
  for (let i = 0; i < head.length && i < 80; i++) b[i] = head.charCodeAt(i);
  if (rnd(12) === 0) { b.set([0x43, 0x4f, 0x4c, 0x4f, 0x52, 0x3d, 1, 2, 3, 4], pick([60, 70, 72])); }
  dv.setUint32(80, rnd(10) === 0 ? pick([n + 3, 0, n ? n - 1 : 5]) : n, true);
  const colors = rnd(4), palette = Array.from({ length: pick([1, 2, 3, 70]) }, () => rnd(0x8000));
  for (let t = 0; t < n; t++) {
    for (let k = 0; k < 12; k++) dv.setFloat32(84 + t * 50 + k * 4, k < 3 ? 0 : rnd(50) === 0 ? pick([NaN, Infinity, -0]) : (rnd(20000) - 10000) / 16, true);
    dv.setUint16(84 + t * 50 + 48, colors ? (pick(palette) | (rnd(colors === 1 ? 2 : 6) ? 0x8000 : 0)) : 0, true);
  }
  const r = rnd(10);
  return r === 0 ? b.subarray(0, rnd(b.length)) : r === 1 ? b.subarray(0, pick([0, 10, 83, 84])) : b;
}

describe('STL の読みを部品で (0.10978)', () => {
  test('乱数の STL ' + N + ' 個', async () => {
    const seen: Record<string, number> = {};
    for (let i = 0; i < N; i++) {
      const s0 = seed, b = rnd(2) ? asciiStl() : binaryStl();
      expect(sniffStl(b), 'sniff ' + s0).toBe(Ref.sniffStl(b));
      const msgs: [string, number][] = [], msgsR: [string, number][] = [];
      const run = async (f: typeof readStl, m: [string, number][]) => { try { const r = await f(b, (s, p) => m.push([s, p])); return fp(r); } catch (e) { return 'ERR ' + (e as Error).constructor.name + ' ' + (e as Error).message; } };
      const x = await run(readStl, msgs), y = await run(Ref.readStl, msgsR);
      expect(x, 'seed ' + s0).toBe(y);
      const k = x.startsWith('ERR') ? x.slice(0, 40) : /"variant":"ascii"/.test(x) ? 'ascii' : 'binary';
      seen[k] = (seen[k] || 0) + 1;
    }
    if (process.env.KERNELS_VERBOSE) console.log(seen);
    expect(seen.ascii).toBeGreaterThan(N / 5);
    expect(seen.binary).toBeGreaterThan(N / 5);
  }, 600000);
  test('大きな文字の STL の進み具合', async () => {
    let s = 'solid big\n';
    for (let i = 0; i < 30000; i++) s += 'facet normal 0 0 1\nouter loop\nvertex 1 2 3\nvertex 4 5 6\nvertex 7 8 9\nendloop\nendfacet\n';
    const b = new TextEncoder().encode(s + 'endsolid big\n');
    const a: number[] = [], r: number[] = [];
    const x = fp(await readStl(b, (_, p) => a.push(p))), y = fp(await Ref.readStl(b, (_, p) => r.push(p)));
    expect(x).toBe(y);
    expect(a).toEqual(r);
    expect(a.length).toBeGreaterThan(1);
  });
});
