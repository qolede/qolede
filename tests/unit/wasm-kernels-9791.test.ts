// 【追加 0.9791】3D メッシュの組み立て (GeomBuilder.addMesh・finish の倍率と範囲・目立つ辺) と 2 進の STL の読みを rust/kernels (mesh.rs) に
// 移したものが、0.9790 までの TypeScript (tests/unit/ref/mesh-common-ts.ts・stl-ts.ts に凍結) と同じ形を返すかを比べる。
//   1. GeomBuilder に乱数で作ったメッシュ (位置・法線・添字・uv の型と壊れた値・行列・裏返し・上限) を足し、finish の結果を 1 ビットまで比べる
//   2. 乱数で作った STL (2 進・色つき・切れたもの・文字) を readStl と凍結した readStl で読んで比べる
//   3. 読み手 (OBJ・PLY・glTF・FBX・3DS…) が GeomBuilder を呼ぶのを横で凍結した GeomBuilder にも同じに渡し、finish を比べる
//      (見本: tests/fixtures/assimp-mesh と、KERNELS_MESH=フォルダー (; 区切り) の実物。見本はリポジトリに入れない)
// 回数は KERNELS_FUZZ (既定 400)、種は KERNELS_SEED。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { GeomBuilder, type Mat4, type MatSpec } from '../../src/mesh/common';
import { readStl } from '../../src/mesh/stl';
import { readMesh, sniffMesh } from '../../src/mesh/index';
import * as Ref from './ref/mesh-common-ts';
import * as RefStl from './ref/stl-ts';
import type { MeshTexture, RvtGeometry } from '../../src/mesh/types';
import { MESH_KERNEL_TRIS } from '../../src/common/limits';
import { openKernels } from '../../src/common/wasm/kernels';

const N = Number(process.env.KERNELS_FUZZ || 400);
let seed = Number(process.env.KERNELS_SEED || 9791) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const frac = () => rnd(1 << 30) / (1 << 30);
const pick = <T>(a: T[]): T => a[rnd(a.length)];
const hex = (a: ArrayBufferView) => crypto.createHash('sha256').update(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)).digest('hex') + ':' + a.byteLength;

/** finish の結果を比べられる文に (型付き配列は hash、-0・NaN・無限大も区別、ms は外す) */
function fp(g: RvtGeometry | unknown): string {
  const walk = (v: unknown, key = ''): unknown => {
    if (key === 'ms') return 0;
    if (ArrayBuffer.isView(v)) return hex(v);
    if (typeof v === 'number') return Object.is(v, -0) ? '-0' : Number.isFinite(v) ? v : String(v);
    if (Array.isArray(v)) return v.map((x) => walk(x));
    if (v && typeof v === 'object') { const o: Record<string, unknown> = {}; for (const [k, x] of Object.entries(v)) o[k] = walk(x, k); return o; }
    return v;
  };
  return JSON.stringify(walk(g));
}

// ---- 1. GeomBuilder を直に ----
const TEX = { name: 'tex' } as unknown as MeshTexture;
function val(): number {
  const r = rnd(200);
  if (r === 0) return NaN;
  if (r === 1) return pick([Infinity, -Infinity]);
  if (r === 2) return pick([1e39, -4e38, 1e308, 3.4028234663852886e38]);
  if (r === 3) return -0;
  return (frac() - 0.5) * pick([1, 10, 1000, 1e6]);
}
function arr(n: number, f: () => number, kind = rnd(4)): ArrayLike<number> {
  const a = Array.from({ length: n }, f);
  return kind === 0 ? new Float32Array(a) : kind === 1 ? new Float64Array(a) : kind === 2 ? a : new Float32Array(a);
}
function mat(): Mat4 | null {
  const r = rnd(4);
  if (r === 0) return null;
  let m = Ref.identity();
  if (r >= 1) m = Ref.mat4Mul(m, Ref.translation(val(), frac() * 10, -frac() * 100));
  if (r >= 2) m = Ref.mat4Mul(m, Ref.rotX(frac() * 360));
  if (rnd(2)) m = Ref.mat4Mul(m, Ref.scaling(pick([1, -1, 0.001, 1000]), pick([1, -2]), pick([1, 0.5, -1])));
  if (rnd(10) === 0) m = Ref.mat4Mul(m, Ref.scaling(0, 1, 1));   // 縮退 (逆行列が数でない)
  return m;
}
function mesh(nv: number, ntri: number) {
  const pos = arr(nv * 3 + (rnd(8) === 0 ? rnd(3) : 0), val);
  const nrm = rnd(2) ? arr(nv * 3 - (rnd(10) === 0 ? 1 : 0), () => (rnd(30) === 0 ? pick([0, NaN, 1e309]) : frac() - 0.5)) : null;
  let idx: ArrayLike<number> | null = null;
  if (rnd(3)) {
    const bad = () => pick([NaN, 1.5, -1, nv, nv + 7, 0.3333333333333333, -0]);
    const raw = Array.from({ length: ntri * 3 + (rnd(8) === 0 ? 1 : 0) }, () => (rnd(25) === 0 ? bad() : rnd(nv)));
    const k = rnd(5);
    idx = k === 0 ? new Uint32Array(raw.map((x) => (Number.isFinite(x) && x >= 0 ? x : 0))) : k === 1 ? new Uint16Array(raw.map((x) => (Number.isFinite(x) && x >= 0 ? x : 0))) : k === 2 ? new Int32Array(raw.map((x) => x | 0)) : raw;
  }
  const uv = rnd(2) ? arr(nv * 2 - (rnd(6) === 0 ? 1 : 0), () => (rnd(40) === 0 ? NaN : frac())) : null;
  return { pos, nrm, idx, uv };
}
type GB = GeomBuilder | Ref.GeomBuilder;
function scenario(gb: GB, s: number) {
  seed = s;
  const nb = 1 + rnd(3), buckets: number[] = [];
  for (let i = 0; i < nb; i++) {
    const m: MatSpec = { name: 'm' + i, color: [frac(), frac(), frac()], ...(rnd(3) === 0 ? { texture: TEX, textureName: 't' } : {}), ...(rnd(4) === 0 ? { opacity: 0.3 } : {}) };
    buckets.push(gb.bucket('k' + i, m));
  }
  const ne = 1 + rnd(3), els: number[] = [];
  for (let i = 0; i < ne; i++) els.push(gb.element({ name: 'e' + i, className: 'C' }));
  const nm = 1 + rnd(5);
  for (let i = 0; i < nm; i++) {
    if (rnd(6) === 0) { gb.addLines(arr(6 * (1 + rnd(5)) + rnd(2), val), mat()); continue; }
    if (rnd(12) === 0) gb.warn('知らせ', 'x');
    const nv = rnd(30), ntri = rnd(25);
    const { pos, nrm, idx, uv } = mesh(nv, ntri);
    gb.addMesh(pick(els), pick(buckets), pos, nrm, idx, mat(), uv);
  }
  const ext = gb.extents();
  const opts = pick([{}, { postScale: 0.001 }, { postScale: 0.0254, edges: false }, { edgeAngleDeg: frac() * 90 }, { edges: true, edgeAngleDeg: 1 }]);
  return fp({ ext, g: gb.finish(opts) });
}

describe('mesh.rs (0.9791) と凍結した TypeScript', () => {
  test('hypot3 は Math.hypot と 1 ビットも同じ', () => {
    const k = openKernels();
    let bad = 0;
    const r = () => { const q = frac(); return q < 0.01 ? 0 : q < 0.02 ? -0 : q < 0.025 ? pick([NaN, Infinity, -Infinity, 1e308, 5e-324]) : (frac() - 0.5) * 10 ** (rnd(60) - 30); };
    for (let i = 0; i < N * 1000; i++) { const x = r(), y = r(), z = r(); if (!Object.is(k.mesh_hypot(x, y, z), Math.hypot(x, y, z))) bad++; }
    expect(bad).toBe(0);
  });
  test(`GeomBuilder: 乱数のメッシュ ${N} 組`, () => {
    for (let i = 0; i < N; i++) {
      const s = (Number(process.env.KERNELS_SEED || 9791) * 7919 + i) >>> 0;
      const cap = i % 17 === 0 ? 20 : undefined;
      const a = scenario(new GeomBuilder(cap), s), b = scenario(new Ref.GeomBuilder(cap), s);
      if (a !== b) throw new Error(`食い違い (組 ${i}、種 ${s})\n新: ${a.slice(0, 3000)}\n旧: ${b.slice(0, 3000)}`);
    }
  });

  test('添字の無い平らなメッシュを区切って渡す (三角形 MESH_KERNEL_TRIS 個ずつ) と、まとめた辺', () => {
    for (const kind of ['f32', 'arr']) {
      seed = 99;
      const ntri = MESH_KERNEL_TRIS + 1234, a = new Float32Array(ntri * 9);
      for (let i = 0; i < a.length; i++) a[i] = Math.round((frac() - 0.5) * 2000) / 8;
      a[5000] = NaN;
      const uv = new Float64Array(ntri * 6).map(() => frac());
      const pos = kind === 'f32' ? a : Array.from(a);
      const run = (gb: GB) => {
        const bi = gb.bucket('b', { name: 'b', color: [1, 1, 1], texture: TEX }), el = gb.element({ name: 'x', className: 'C' });
        gb.addMesh(el, bi, pos, null, null, Ref.rotY(30), uv);
        return fp(gb.finish({ postScale: 0.001 }));
      };
      expect(run(new GeomBuilder())).toBe(run(new Ref.GeomBuilder()));
    }
  });

  // ---- 2. STL ----
  function makeStl(): Uint8Array {
    if (rnd(6) === 0) {
      let s = 'solid t\n';
      for (let t = rnd(5); t > 0; t--) s += `facet normal 0 0 1\nouter loop\n${Array.from({ length: 3 + (rnd(5) === 0 ? 1 : 0) }, () => `vertex ${val()} ${val()} ${val()}`).join('\n')}\nendloop\nendfacet\n`;
      return new TextEncoder().encode(s + 'endsolid t\n');
    }
    const n = rnd(40), b = new Uint8Array(84 + n * 50), dv = new DataView(b.buffer);
    const head = pick(['', 'solid x', 'COLOR=\x80\x40\x20\xff', 'UNITS=mm', 'binary']);
    for (let i = 0; i < head.length; i++) b[i] = head.charCodeAt(i);
    dv.setUint32(80, rnd(10) === 0 ? n + 3 : n, true);
    const colors = rnd(3), palette = [rnd(0x8000), rnd(0x8000), rnd(0x8000)];
    for (let t = 0; t < n; t++) {
      for (let k = 0; k < 12; k++) dv.setFloat32(84 + t * 50 + k * 4, k < 3 ? 0 : val(), true);
      dv.setUint16(84 + t * 50 + 48, colors ? (pick(palette) | (rnd(2) ? 0x8000 : 0)) : 0, true);
    }
    const cut = rnd(8) === 0 ? rnd(b.length) : b.length;
    return b.subarray(0, Math.max(cut, 84 + (rnd(2) ? 0 : 7)));
  }
  test(`STL: 乱数の ${N} 個`, async () => {
    seed = 886101;
    for (let i = 0; i < N; i++) {
      const b = makeStl();
      const run = async (f: typeof readStl) => { try { return fp((await f(b)).geometry); } catch (e) { return 'ERR ' + (e as Error).message; } };
      const x = await run(readStl), y = await run(RefStl.readStl);
      if (x !== y) throw new Error(`STL の食い違い (${i})\n新: ${x.slice(0, 2000)}\n旧: ${y.slice(0, 2000)}`);
    }
    // 区切りをまたぐ大きな 2 進の STL
    const n = MESH_KERNEL_TRIS * 2 + 5, big = new Uint8Array(84 + n * 50), dv = new DataView(big.buffer);
    dv.setUint32(80, n, true);
    seed = 7;
    for (let t = 0; t < n; t++) for (let k = 3; k < 12; k++) dv.setFloat32(84 + t * 50 + k * 4, Math.round(frac() * 4000) / 16, true);
    expect(fp((await readStl(big)).geometry)).toBe(fp((await RefStl.readStl(big)).geometry));
  });

  // ---- 3. 読み手から ----
  // 読み手の GeomBuilder の呼び出しを、凍結した GeomBuilder にも同じに渡す (中から呼んだ warn は渡さない)
  async function replay(bytes: Uint8Array, name: string): Promise<number> {
    const P = GeomBuilder.prototype as unknown as Record<string, (...a: unknown[]) => unknown>;
    const twin = new WeakMap<object, Ref.GeomBuilder>();
    const saved: Record<string, (...a: unknown[]) => unknown> = {};
    let depth = 0, checked = 0;
    const ref = (o: GeomBuilder) => { let r = twin.get(o); if (!r) twin.set(o, (r = new Ref.GeomBuilder(o.maxTriangles))); return r; };
    for (const meth of ['bucket', 'element', 'addLines', 'addMesh', 'warn', 'extents', 'finish', 'addStlBinary']) {
      const orig = (saved[meth] = P[meth]);
      P[meth] = function (this: GeomBuilder, ...a: unknown[]) {
        if (depth > 0) return orig.apply(this, a);
        depth++;
        try {
          // 読み手が直に足した skippedFaces (3DS) を合わせる
          const r = ref(this); r.skippedFaces += this.skippedFaces - (r as unknown as { _sf?: number })._sf! || 0;
          const out = orig.apply(this, a);
          const R = r as unknown as Record<string, (...a: unknown[]) => unknown>;
          let back: unknown;
          if (meth === 'addStlBinary') {
            const [el, bi, b, n] = a as [number, number, Uint8Array, number];
            const dv = new DataView(b.buffer, b.byteOffset, b.byteLength), pos = new Float32Array(n * 9);
            for (let t = 0; t < n; t++) for (let k = 0; k < 9; k++) pos[t * 9 + k] = dv.getFloat32(84 + t * 50 + 12 + k * 4, true);
            r.addMesh(el, bi, pos, null, null, null);
          } else back = R[meth].apply(r, a);
          (r as unknown as { _sf?: number })._sf = this.skippedFaces;
          if (meth === 'finish' || meth === 'extents') {
            expect(fp(out), `${meth} の食い違い (${path.basename(name)})`).toBe(fp(back));
            checked++;
          } else if (meth === 'bucket' || meth === 'element') expect(out).toBe(back);
          return out;
        } finally { depth--; }
      };
    }
    try {
      await readMesh(bytes, undefined, { hint: path.extname(name).slice(1).toLowerCase() });
    } catch { /* 読めないものは比べない */ } finally {
      for (const [k, f] of Object.entries(saved)) P[k] = f;
    }
    return checked;
  }
  test('読み手から: 作った OBJ・PLY と assimp の見本・KERNELS_MESH の実物', async () => {
    const files: Array<[string, Uint8Array]> = [];
    seed = 5;
    for (let i = 0; i < 20; i++) {
      let s = '';
      const nv = 3 + rnd(40);
      for (let v = 0; v < nv; v++) s += `v ${val()} ${val()} ${val()}\n` + (i % 2 ? `vn ${frac()} ${frac()} ${frac()}\nvt ${frac()} ${frac()}\n` : '');
      for (let f = rnd(40); f > 0; f--) s += 'f ' + Array.from({ length: 3 + rnd(3) }, () => { const k = 1 + rnd(nv); return i % 2 ? `${k}/${k}/${k}` : `${k}`; }).join(' ') + '\n';
      files.push([`gen${i}.obj`, new TextEncoder().encode(s)]);
      let p = `ply\nformat ascii 1.0\nelement vertex ${nv}\nproperty float x\nproperty float y\nproperty float z\n${i % 2 ? 'property float nx\nproperty float ny\nproperty float nz\n' : ''}element face ${nv}\nproperty list uchar int vertex_indices\nend_header\n`;
      for (let v = 0; v < nv; v++) p += `${val()} ${val()} ${val()}${i % 2 ? ` ${frac()} ${frac()} 1` : ''}\n`;
      for (let f = 0; f < nv; f++) p += `3 ${rnd(nv)} ${rnd(nv)} ${rnd(nv + 1)}\n`;
      files.push([`gen${i}.ply`, new TextEncoder().encode(p)]);
    }
    const dirs = [path.resolve(__dirname, '../fixtures/assimp-mesh'), ...(process.env.KERNELS_MESH || '').split(';').filter(Boolean)];
    const walk = (d: string): string[] => fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]) : [];
    for (const d of dirs) for (const f of walk(d)) { const b = new Uint8Array(fs.readFileSync(f)); if (sniffMesh(b) || /\.(obj|stl|ply|gltf|glb|fbx|3ds)$/i.test(f)) files.push([f, b]); }
    let n = 0, total = 0;
    for (const [name, b] of files) { const c = await replay(b, name); total += c; if (c) n++; }
    if (process.env.KERNELS_VERBOSE) console.log(`読み手から: ${files.length} 個のうち ${n} 個で ${total} 回比べた`);
    expect(n).toBeGreaterThan(20);
  });
});
