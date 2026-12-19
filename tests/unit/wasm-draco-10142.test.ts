// 【追加 0.10142】glTF の Draco の復号を draco3dgltf 1.5.9 (C++ を Emscripten で WASM) から rust/draco (draco-core 2.6、Apache-2.0) に換えた。
// 0.10141 までの src/mesh/draco.ts (tests/unit/ref/draco-ts.ts に凍結、npm の draco3dgltf を起こす) と同じ値を返すかを比べる。
// - 形は npm の draco3dgltf の書き出し (開発用) で乱数から作る: 点 3〜3,000、位置・法線・UV・色 (8 ビット 3/4 成分、正規化の印あり/なし)・
//   汎用の属性 (16 ビットの符号あり/なし・f32)、速さ 0〜10 (EdgeBreaker・valence・順に並べる)、量子化あり/なし。回数は KERNELS_FUZZ (既定 300)。
//   正しい塊は三角形の番号・属性の値 (1 ビットまで)・成分の数・正規化の印がすべて同じ。壊した塊 (バイトを乱す・途中で切る) は、
//   新しい方が例外の種類を Error にそろえ (部品の trap を外に出さない)、その後の正しい塊も読めること。
// - KERNELS_DRACO=フォルダー (; 区切り) の下の .gltf (glTF-Draco) の Draco の塊も全部比べる (見本はリポジトリに入れない。
//   Khronos の glTF-Sample-Assets の Models/*/glTF-Draco など)。KERNELS_VERBOSE で速さを出す。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { beforeAll, describe, expect, test } from 'vitest';
import { decodeDraco } from '../../src/mesh/draco';
import * as Ref from './ref/draco-ts';

/* eslint-disable @typescript-eslint/no-explicit-any */
const N = Number(process.env.KERNELS_FUZZ || 300);
let seed = Number(process.env.KERNELS_SEED || 10142) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return Math.floor(seed / 4294967296 * n); };
const pick = <T>(a: T[]): T => a[rnd(a.length)];
const h = (a: ArrayBufferView) => crypto.createHash('sha256').update(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)).digest('hex').slice(0, 16);
type Prim = Awaited<ReturnType<typeof decodeDraco>>;
const fp = (r: Prim) => JSON.stringify({ i: h(r.indices), a: [...r.attrs.entries()].sort((x, y) => x[0] - y[0]).map(([id, a]) => [id, a.comps, a.normalized, h(a.data)]) });
async function run(f: () => Promise<Prim>): Promise<string> {
  try { return fp(await f()); } catch (e) { return 'ERR ' + (e as Error).constructor.name + (/大きすぎ/.test((e as Error).message) ? ' 大きすぎ' : ''); }
}

let E: any;
beforeAll(async () => { E = await createRequire(import.meta.url)('draco3dgltf').createEncoderModule({}); });

/** 乱数の形を Draco で書き出す。返す ids は glTF の attributes に書く番号 (加えた順の unique id) と、無い番号 99 */
function makeMesh(): { b: Uint8Array; ids: Record<string, number> } {
  const mb = new E.MeshBuilder(), mesh = new E.Mesh();
  const nv = 3 + rnd(pick([10, 200, 3000])), nf = 1 + rnd(nv * 2);
  const faces = new Uint32Array(nf * 3);
  for (let i = 0; i < faces.length; i++) faces[i] = rnd(3) ? Math.min(nv - 1, Math.floor(i / 3) + rnd(3)) : rnd(nv);   // つながった面とばらばらの番号
  mb.AddFacesToMesh(mesh, nf, faces);
  const ids: number[] = [];
  const pos = new Float32Array(nv * 3); for (let i = 0; i < pos.length; i++) pos[i] = (rnd(20000) - 10000) / pick([1, 10, 1000]);
  ids.push(mb.AddFloatAttributeToMesh(mesh, E.POSITION, nv, 3, pos));
  if (rnd(2)) { const nn = new Float32Array(nv * 3); for (let i = 0; i < nv; i++) { const a = rnd(628) / 100, b = rnd(314) / 100; nn.set([Math.sin(b) * Math.cos(a), Math.sin(b) * Math.sin(a), Math.cos(b)], i * 3); } ids.push(mb.AddFloatAttributeToMesh(mesh, E.NORMAL, nv, 3, nn)); }
  if (rnd(2)) { const uv = new Float32Array(nv * 2); for (let i = 0; i < uv.length; i++) uv[i] = rnd(1000) / 1000; ids.push(mb.AddFloatAttributeToMesh(mesh, E.TEX_COORD, nv, 2, uv)); }
  if (rnd(2)) { const c = pick([3, 4]); const col = new Uint8Array(nv * c); for (let i = 0; i < col.length; i++) col[i] = rnd(256); const id = mb.AddUInt8Attribute(mesh, E.COLOR, nv, c, col); if (rnd(2)) mb.SetNormalizedFlagForAttribute(mesh, id, true); ids.push(id); }
  if (rnd(3) === 0) { const g = new Uint16Array(nv * 4); for (let i = 0; i < g.length; i++) g[i] = rnd(65536); const id = mb.AddUInt16Attribute(mesh, E.GENERIC, nv, 4, g); if (rnd(2)) mb.SetNormalizedFlagForAttribute(mesh, id, true); ids.push(id); }
  if (rnd(3) === 0) { const g = new Int16Array(nv * 2); for (let i = 0; i < g.length; i++) g[i] = rnd(65536) - 32768; const id = mb.AddInt16Attribute(mesh, E.GENERIC, nv, 2, g); if (rnd(2)) mb.SetNormalizedFlagForAttribute(mesh, id, true); ids.push(id); }
  if (rnd(4) === 0) { const g = new Float32Array(nv); for (let i = 0; i < g.length; i++) g[i] = rnd(1e6) / 7; ids.push(mb.AddFloatAttributeToMesh(mesh, E.GENERIC, nv, 1, g)); }
  const enc = new E.Encoder();
  const sp = rnd(11); enc.SetSpeedOptions(sp, sp);
  if (rnd(4)) enc.SetAttributeQuantization(E.POSITION, pick([8, 11, 14, 20]));
  if (rnd(4)) enc.SetAttributeQuantization(E.NORMAL, pick([7, 10]));
  if (rnd(4)) enc.SetAttributeQuantization(E.TEX_COORD, pick([10, 12]));
  if (rnd(3)) enc.SetAttributeQuantization(E.GENERIC, pick([8, 12]));
  if (rnd(3) === 0) enc.SetEncodingMethod(pick([E.MESH_SEQUENTIAL_ENCODING, E.MESH_EDGEBREAKER_ENCODING]));
  const out = new E.DracoInt8Array();
  const len = enc.EncodeMeshToDracoBuffer(mesh, out);
  const b = new Uint8Array(len); for (let i = 0; i < len; i++) b[i] = out.GetValue(i) & 255;
  E.destroy(out); E.destroy(enc); E.destroy(mesh); E.destroy(mb);
  const named: Record<string, number> = {};
  ids.forEach((_, i) => { named['A' + i] = i; });
  named.MISSING = 99;
  return { b, ids: named };
}

describe('Draco の復号 (rust/draco = draco-core) が 0.10141 までの draco3dgltf と同じ', () => {
  test('作った形 ' + N + ' 個と、それを壊したもの', async () => {
    let same = 0, made = 0, brokenDiffer = 0;
    const bad: unknown[] = [];
    for (let t = 0; t < N; t++) {
      const { b, ids } = makeMesh();
      if (!b.length) continue;
      made++;
      const big = rnd(5) === 0 ? 50 : 1e7;
      const a = await run(() => decodeDraco(b, ids, big)), c = await run(() => Ref.decodeDraco(b, ids, big));
      if (a === c) same++; else if (bad.length < 5) bad.push({ t, big, a, c });
      // 壊したもの: どちらも Error (部品の trap は外に出さない)。片方だけ読めるのは壊し方しだいなので数えるだけ
      const v = rnd(2) ? b.slice() : b.slice(0, rnd(b.length));
      if (v.length === b.length) for (let q = 0; q < 1 + rnd(6); q++) v[rnd(v.length)] = rnd(256);
      const x = await run(() => decodeDraco(v, ids, 1e7)), y = await run(() => Ref.decodeDraco(v, ids, 1e7));
      if (x.startsWith('ERR') && x !== 'ERR Error') bad.push({ t, broken: x });
      if (x !== y) brokenDiffer++;
    }
    if (process.env.KERNELS_VERBOSE) console.log({ made, same, brokenDiffer });
    expect(bad).toEqual([]);
    expect(same).toBe(made);
    expect(made).toBeGreaterThan(N * 0.9);
  }, 600000);

  const dirs = (process.env.KERNELS_DRACO || '').split(';').filter(Boolean);
  test.skipIf(!dirs.length)('実物の glTF-Draco (KERNELS_DRACO)', async () => {
    const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : /\.gltf$/i.test(e.name) ? [path.join(d, e.name)] : []);
    let n = 0, t1 = 0, t2 = 0;
    for (const f of dirs.flatMap(walk)) {
      const g = JSON.parse(fs.readFileSync(f, 'utf8'));
      const bufs = (g.buffers ?? []).map((b: any) => fs.readFileSync(path.join(path.dirname(f), decodeURIComponent(b.uri))));
      for (const m of g.meshes ?? []) for (const pr of m.primitives ?? []) {
        const ext = pr.extensions?.KHR_draco_mesh_compression;
        if (!ext) continue;
        const bv = g.bufferViews[ext.bufferView], buf = bufs[bv.buffer];
        const src = new Uint8Array(buf.buffer, buf.byteOffset + (bv.byteOffset || 0), bv.byteLength).slice();
        let s = performance.now();
        const a = await run(() => decodeDraco(src, ext.attributes, 1e8));
        t1 += performance.now() - s; s = performance.now();
        const c = await run(() => Ref.decodeDraco(src, ext.attributes, 1e8));
        t2 += performance.now() - s;
        expect({ f, a }).toEqual({ f, a: c });
        expect(a.startsWith('ERR')).toBe(false);
        n++;
      }
    }
    if (process.env.KERNELS_VERBOSE) console.log({ prims: n, rustMs: Math.round(t1), cppMs: Math.round(t2) });
    expect(n).toBeGreaterThan(0);
  }, 600000);
});
