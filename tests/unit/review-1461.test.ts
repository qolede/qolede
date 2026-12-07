// 【追加 0.1461】22 回目のコード全体レビューの直しの試験。見本の glTF (GLB) は、ここで draco3dgltf (開発用) の書き出しで組み立てる
// (見本のファイルはリポジトリに入れない決まりなので、試験の中で作る)
import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { createRequire } from 'node:module';
import { readMesh } from '../../src/mesh/index';
import { setDracoFactoryForTest } from '../../src/mesh/draco';

/* eslint-disable @typescript-eslint/no-explicit-any */
const draco = createRequire(import.meta.url)('draco3dgltf');
let E: any;
beforeAll(async () => { E = await draco.createEncoderModule({}); setDracoFactoryForTest(() => draco.createDecoderModule({})); });
afterAll(() => setDracoFactoryForTest(null));

/** GLB を組み立てる (JSON と 1 つの BIN) */
function glb(json: any, bin: Uint8Array): Uint8Array {
  const pad4 = (n: number) => (4 - n % 4) % 4;
  const binP = new Uint8Array(bin.length + pad4(bin.length)); binP.set(bin);
  json.buffers = [{ byteLength: binP.length }];
  const s = new TextEncoder().encode(JSON.stringify(json));
  const js = new Uint8Array(s.length + pad4(s.length)).fill(0x20); js.set(s);
  const out = new Uint8Array(12 + 8 + js.length + 8 + binP.length), dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, out.length, true);
  dv.setUint32(12, js.length, true); dv.setUint32(16, 0x4e4f534a, true); out.set(js, 20);
  dv.setUint32(20 + js.length, binP.length, true); dv.setUint32(24 + js.length, 0x004e4942, true); out.set(binP, 28 + js.length);
  return out;
}

/** 正方形 (2 つの三角形、頂点 4 つ、緑 200 の頂点の色) を Draco で圧縮した GLB。normFlag: Draco の属性に正規化の印を付けるか。indexed: glTF の番号を書くか */
function dracoSquare(opts: { normFlag: boolean; indexed: boolean; colorAccessor?: number }): Uint8Array {
  const mb = new E.MeshBuilder(), mesh = new E.Mesh();
  mb.AddFacesToMesh(mesh, 2, new Uint32Array([0, 1, 2, 0, 2, 3]));
  const pid = mb.AddFloatAttributeToMesh(mesh, E.POSITION, 4, 3, new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]));
  const cid = mb.AddUInt8Attribute(mesh, E.COLOR, 4, 4, new Uint8Array([0, 200, 0, 255, 0, 200, 0, 255, 0, 200, 0, 255, 0, 200, 0, 255]));
  if (opts.normFlag) mb.SetNormalizedFlagForAttribute(mesh, cid, true);
  const enc = new E.Encoder(), arr = new E.DracoInt8Array();
  const len = enc.EncodeMeshToDracoBuffer(mesh, arr);
  const buf = new Uint8Array(len); for (let i = 0; i < len; i++) buf[i] = arr.GetValue(i) & 255;
  E.destroy(arr); E.destroy(enc); E.destroy(mesh); E.destroy(mb);
  const prim: any = { attributes: { POSITION: 1, COLOR_0: opts.colorAccessor ?? 2 }, mode: 4, extensions: { KHR_draco_mesh_compression: { bufferView: 0, attributes: { POSITION: pid, COLOR_0: cid } } } };
  if (opts.indexed) prim.indices = 0;
  return glb({
    asset: { version: '2.0' }, extensionsUsed: ['KHR_draco_mesh_compression'], extensionsRequired: ['KHR_draco_mesh_compression'],
    scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }], meshes: [{ name: 'sq', primitives: [prim] }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: buf.length }],
    accessors: [{ componentType: 5125, count: opts.indexed ? 6 : 4, type: 'SCALAR' }, { componentType: 5126, count: 4, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] }, { componentType: 5121, normalized: true, count: 4, type: 'VEC4' }]
  }, buf);
}

const read = async (b: Uint8Array) => {
  const r = await readMesh(b);
  if (r.kind !== '3d') throw new Error('3d でない');
  return r.geometry;
};
/** 三角形の面積の合計 */
const area = (g: Awaited<ReturnType<typeof read>>) => {
  let s = 0;
  for (const b of g.buckets) for (let i = 0; i + 2 < b.indices.length; i += 3) {
    const p = (k: number) => [b.positions[b.indices[i + k] * 3], b.positions[b.indices[i + k] * 3 + 1], b.positions[b.indices[i + k] * 3 + 2]];
    const [a, c, d] = [p(0), p(1), p(2)];
    const u = [c[0] - a[0], c[1] - a[1], c[2] - a[2]], v = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
    s += Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
  }
  return s;
};

describe('R1 Draco の正規化の印', () => {
  it('印の付いた 8 ビットの頂点の色を二度割らない (0.1460 までは黒になった)', async () => {
    const g = await read(dracoSquare({ normFlag: true, indexed: true }));
    expect(g.warnings).toEqual([]);
    expect(g.buckets.length).toBe(1);
    expect(g.buckets[0].color[1]).toBeGreaterThan(0.8);   // 200/255 を sRGB で丸めた値
  });
  it('印の無いもの (gltf-transform の書き出しと同じ) も同じ色', async () => {
    const a = await read(dracoSquare({ normFlag: true, indexed: true })), b = await read(dracoSquare({ normFlag: false, indexed: true }));
    expect(b.buckets[0].color).toEqual(a.buckets[0].color);
  });
});

describe('R2 壊れた glTF の数', () => {
  it('Draco の属性の accessor が無ければ、その形を戻せなかったと知らせる (英語の TypeError にしない)', async () => {
    const g = await read(dracoSquare({ normFlag: true, indexed: true, colorAccessor: 99 }));
    expect(g.stats.triangles).toBe(0);
    expect(g.warnings.join('\n')).toContain('Draco の形を戻せませんでした');
    expect(g.warnings.join('\n')).not.toContain('Draco で圧縮されていて読めない');   // 知らせを重ねない
  });
  it('番号の無い Draco の形も Draco の三角形の番号で描く', async () => {
    const g = await read(dracoSquare({ normFlag: false, indexed: false }));
    expect(g.stats.triangles).toBe(2);
    expect(area(g)).toBeCloseTo(1, 5);
  });
  const plain = (patch: (j: any) => void) => {
    const pos = new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0]);
    const j: any = { asset: { version: '2.0' }, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }], meshes: [{ name: 't', primitives: [{ attributes: { POSITION: 0 } }] }],
      bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36 }], accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' }] };
    patch(j);
    return glb(j, new Uint8Array(pos.buffer));
  };
  for (const [what, patch] of [
    ['accessor の負の byteOffset', (j: any) => { j.accessors[0].byteOffset = -4; }],
    ['bufferView の負の byteStride', (j: any) => { j.bufferViews[0].byteStride = -12; }],
    ['bufferView の小数の byteOffset', (j: any) => { j.bufferViews[0].byteOffset = 0.5; }]
  ] as const) {
    it(what + ' は、その形を描かないと知らせる (0.1460 までは英語の RangeError)', async () => {
      const g = await read(plain(patch));
      expect(g.stats.triangles).toBe(0);
      expect(g.warnings.join('\n')).toContain('描いていません');
    });
  }
  it('正しい形はそのまま描く', async () => {
    const g = await read(plain(() => {}));
    expect(g.stats.triangles).toBe(1);
  });
});
