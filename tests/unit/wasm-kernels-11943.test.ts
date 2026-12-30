// @vitest-environment happy-dom
// 【追加 0.11943】IFC の頂点の束・線形・最初に見せる範囲・断面の面・測点・階の高さ (rust/kernels の ifc_geom.rs) が、0.11942 までの TypeScript
// (tests/unit/ref/ifc-11943/ に凍結) と 1 ビットまで同じ結果になるかを乱数で比べる。web-ifc の代わりに、乱数の形を返す入れ物を使う
// (取り出しの途中の失敗・wasm の停止・潰れた行列・NaN・束の上限をまたぐ物)。回数は KERNELS_FUZZ (既定 400)、種は KERNELS_SEED
import { describe, expect, test, vi } from 'vitest';
import * as Geom from '../../src/app/formats/ifc/ifc-geom';
import { IfcGl } from '../../src/app/formats/ifc/ifc-gl';
import { takeF64, withKernels, f64Bytes } from '../../src/common/wasm/kernels';
import * as Ref from './ref/ifc-11943/ifc-geom';
import { Cut, levels } from './ref/ifc-11943/ifc-cut';

const fake = vi.hoisted(() => ({ mod: null as unknown }));
vi.mock('../../src/common/wasm/bundled-code', () => ({ bundled: (s: string) => s, bundledDataUrl: (s: string) => s, importBundled: async () => ({ default: async () => fake.mod }) }));
vi.mock('../../src/common/lib-patches.mjs', async orig => ({ ...(await orig() as object), webIfcGlueModule: (s: string) => s }));
vi.mock('../../src/common/limits', async orig => ({ ...(await orig() as object), IFC_GEOM_BATCH_VERTS: 40, IFC_GEOM_TRIS: 300 }));

const N = Number(process.env.KERNELS_FUZZ || 400);
let seed = Number(process.env.KERNELS_SEED || 11943) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: T[]): T => a[rnd(a.length)];
const val = () => rnd(60) === 0 ? pick([NaN, Infinity, -Infinity, -0, 1e30]) : (rnd(2000001) - 1000000) / pick([7, 1000, 3e5]);
// 数でない値 (NaN) のビットは計算機の決まりしだいで JS からは見分けられないので、1 つにそろえて比べる
const canon = (b: ArrayBuffer) => { const c = b.slice(0), u = new Uint32Array(c, 0, c.byteLength >> 2); for (let i = 0; i < u.length; i++) if ((u[i] & 0x7FFFFFFF) > 0x7F800000) u[i] = 0x7FC00000; return new Uint8Array(c); };
const bits = (v: unknown): unknown => JSON.stringify(v, (_k, x) => ArrayBuffer.isView(x) ? [x.constructor.name, ...canon(x.buffer.slice(x.byteOffset, x.byteOffset + x.byteLength) as ArrayBuffer)] : x instanceof ArrayBuffer ? ['AB', ...canon(x)] : typeof x === 'number' && (!Number.isFinite(x) || Object.is(x, -0)) ? 'n' + (Object.is(x, -0) ? '-0' : x) : x);
const vec = <T>(a: T[]) => ({ size: () => a.length, get: (i: number) => a[i] });

/** 乱数の web-ifc の代わり。同じ物は何度取り出しても同じ */
function makeMod() {
  const heap = new ArrayBuffer(1 << 18), F = new Float32Array(heap), U = new Uint32Array(heap);
  let at = 8;
  const mat = () => {
    const r = rnd(5);
    if (r === 0) return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    const m = Array.from({ length: 16 }, () => r === 1 ? val() : (rnd(2001) - 1000) / 500);
    if (r === 2) { m[8] = m[0]; m[9] = m[1]; m[10] = m[2]; }   // 潰れた行列
    return m;
  };
  const elems = Array.from({ length: 1 + rnd(12) }, () => ({
    bad: rnd(30) === 0, geoms: Array.from({ length: rnd(4) }, () => {
      const nv = pick([0, 3, 4, 12, 30, 45]), ni = nv ? pick([0, 3, 6, 36, 60]) : 0, v = at; at += nv * 6; const i = at; at += ni;
      for (let k = 0; k < nv * 6; k++) F[v + k] = val();
      for (let k = 0; k < ni; k++) U[i + k] = rnd(nv);
      return { v, nv, i, ni, t: mat(), c: { x: rnd(300) / 255, y: rnd(256) / 255, z: rnd(40) === 0 ? pick([-1, NaN, 9]) : Math.random() * 0 + rnd(1000) / 999, w: pick([1, 1, 0.999, 0.9989, 0.3]) }, fail: rnd(25) === 0 ? 1 : rnd(120) === 0 ? 2 : 0 };
    }),
  }));
  const co = Array.from({ length: 16 }, val), al = Array.from({ length: rnd(3) }, () => ({ w: Array.from({ length: 16 }, val), curves: Array.from({ length: rnd(3) }, () => Array.from({ length: rnd(9) }, () => ({ x: val(), y: val(), z: val() }))) }));
  let live = 0;
  const mod = {
    HEAPU8: new Uint8Array(heap), HEAPF32: F, HEAPU32: U, SetLogLevel() {}, OpenModel: () => 0, CloseModel() {},
    GetFlatMesh: (_m: number, id: number) => { live++; if (elems[id].bad) { live--; throw new Error('bad'); } return { geometries: vec(elems[id].geoms.map((g, k) => ({ color: g.c, geometryExpressID: id * 100 + k, flatTransformation: g.t }))), delete() { live--; } }; },
    GetGeometry: (_m: number, gid: number) => {
      const g = elems[Math.floor(gid / 100)].geoms[gid % 100];
      if (g.fail) throw g.fail === 1 ? new Error('x') : new WebAssembly.RuntimeError('stop');
      live++;
      return { GetVertexData: () => g.v * 4, GetVertexDataSize: () => g.nv * 6, GetIndexData: () => g.i * 4, GetIndexDataSize: () => g.ni, delete() { live--; } };
    },
    GetAllAlignments: () => vec(al.map((a, i) => ({ PlacementExpressId: i, Absolute: { curves: vec(a.curves.map(p => ({ points: vec(p) }))) } }))),
    GetCoordinationMatrix: () => co, GetWorldTransformMatrix: (_m: number, i: number) => al[i].w,
  };
  return { mod, n: elems.length, live: () => live };
}
const read = async (m: typeof Geom, n: number) => {
  const log: unknown[] = [];
  const res = await m.readIfcGeometryWith({ glue: '', wasm: new Uint8Array(1), geokernel: null }, new Uint8Array(4), Array.from({ length: n }, (_, i) => i), true,
    { alive: () => true, batch: b => { log.push(['b', b]); }, element: e => { log.push(['e', e]); }, progress: (a, b) => { log.push(['p', a, b]); } });
  return bits([res, log]);
};

describe('IFC の束の組み立て (0.11943)', () => {
  test('乱数の形 ' + N + ' 個', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal('performance', { now: () => 0 });
    let stops = 0, big = 0;
    for (let i = 0; i < N; i++) {
      const s0 = seed, f = makeMod();
      fake.mod = f.mod;
      const a = await read(Geom, f.n), b = await read(Ref as unknown as typeof Geom, f.n);
      expect(a, 'seed ' + s0).toBe(b);
      expect(f.live()).toBe(0);
      if ((a as string).includes('"stopped":"stop"')) stops++;
      if (((a as string).match(/\["b",/g) || []).length > 2) big++;
    }
    vi.unstubAllGlobals();
    expect(stops).toBeGreaterThan(2);
    expect(big).toBeGreaterThan(N / 10);
  }, 120000);
  test('IfcOpenShell で取り直した形', () => {
    for (let i = 0; i < N; i++) {
      const s0 = seed;
      const list = Array.from({ length: rnd(6) }, (_, id) => {
        const parts = Array.from({ length: rnd(3) }, () => { const n = pick([0, 3, 9, 45, 60]); return { pos: Float32Array.from({ length: n * 3 }, val), nrm: Float32Array.from({ length: n * 3 }, val), rgba: Uint8Array.from({ length: n * 4 }, () => rnd(256)), alpha: rnd(3) === 0 }; });
        return { id, parts, tris: rnd(8) === 0 ? 0 : parts.reduce((a, p) => a + p.pos.length / 9, 0) };
      });
      const go = (m: typeof Geom) => { const log: unknown[] = []; const r = m.addReserveElems(list, 7, { alive: () => true, batch: b => { log.push(b); }, element: e => { log.push(e); }, progress: () => {} }); return bits([r, log]); };
      expect(go(Geom), 'seed ' + s0).toBe(go(Ref as unknown as typeof Geom));
    }
  }, 60000);
  test('最初に見せる範囲', () => {
    let some = 0;
    for (let i = 0; i < N * 3; i++) {
      const s0 = seed, far = rnd(2);
      const e = Array.from({ length: rnd(pick([5, 40, 200])) }, (_, id) => { const c = [0, 1, 2].map(() => rnd(100) + (far && rnd(12) === 0 ? 5000 : 0)); return { id, ord: id, tris: rnd(12) ? rnd(300) : 0, box: (rnd(80) === 0 ? [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity] : [...c, ...c.map(v => v + rnd(9) / 7)]) as Geom.IfcElem['box'] }; });
      const a = Geom.mainBox(e);
      if (a) some++;
      expect(bits(a), 'seed ' + s0).toBe(bits(Ref.mainBox(e)));
    }
    expect(some).toBeGreaterThan(N / 40);
  }, 60000);
});

describe('断面 (0.11943)', () => {
  test('切る面・測点・向きに当てた範囲', () => {
    const P = IfcGl.prototype as unknown as { clipPlanes(this: Cut): number[][]; station(this: Cut): unknown; spanOn(this: Cut, n: number[]): number[] };
    const seen = new Set<string>();
    for (let i = 0; i < N * 10; i++) {
      const s0 = seed, c = new Cut();
      const lo = [val(), val(), val()];
      if (rnd(20)) c.bounds = [...lo, ...lo.map(v => v + rnd(1000) / 7)];
      const at = () => pick([0, 1, 0.5, -0.2, 1.3, rnd(1000) / 999]);
      c.cut = { axis: rnd(9) - 1, at: at(), flip: rnd(2) === 0, face: rnd(5) ? { n: [val(), val(), val()], p: [0, 0, 0] } : null, box: rnd(3) ? [0, 1, 2, 3, 4, 5].map(() => rnd(1000) / 999) : [at(), at(), at(), at(), at(), at()], caps: true, pick: rnd(3) };
      c.storeys = Array.from({ length: rnd(4) }, () => ({ name: '', z0: val(), z1: val() }));
      const flat = rnd(3) === 0;
      c.aligns = Array.from({ length: rnd(4) }, () => { let q = [0, 0, 0]; const f = new Float32Array(rnd(12) * 3); for (let k = 0; k < f.length; k += 3) { if (rnd(3) && !(flat && k)) q = [val(), val(), val()]; f.set(q, k); } return f; });
      const a = P.clipPlanes.call(c), b = c.clipPlanes();
      expect(bits(a), 'seed ' + s0).toBe(bits(b));
      expect(bits(P.station.call(c)), 'seed ' + s0).toBe(bits(c.station()));
      const n = [val(), val(), val()];
      expect(bits(P.spanOn.call(c, n))).toBe(bits(c.spanOn(n)));
      seen.add(c.cut.axis + ':' + b.length);
    }
    for (const k of ['-1:0', '0:1', '1:1', '2:1', '3:0', '3:1', '4:0', '4:3', '4:6', '5:0', '5:1', '6:0', '6:2', '7:0']) expect(seen).toContain(k);
  }, 60000);
  test('階の床の高さ', () => {
    for (let i = 0; i < N * 5; i++) {
      const s0 = seed, base = rnd(50) - 25;
      const list = Array.from({ length: rnd(6) }, (_, k) => Array.from({ length: rnd(3) ? rnd(30) : 0 }, () => { const z = base + (rnd(9) ? k * 3 : rnd(10)) + pick([0, 0, 0.001, 0.1, -0.2]); return [0, 0, z, 1, 1, z + rnd(40) / 9]; }));
      const f = list.flatMap(b => [b.length, ...b.flatMap(x => [x[2], x[5]])]);
      const o = withKernels((k, put) => { k.ifc_geom_storeys(put(f64Bytes(f)).ptr, f.length); return takeF64(k); });
      expect(bits(Array.from(o)), 'seed ' + s0).toBe(bits(levels(list).flatMap(x => [Number(x.name), x.z0, x.z1])));
    }
  });
});
