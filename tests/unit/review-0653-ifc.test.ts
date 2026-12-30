// 【追加 0.699】0.653 のレビューの X14。物の途中の形状で例外になっても、その物の三角形を残さない。
// 入力はレビューの台本 (reports/review-0653-crosscheck.cjs の X14) と同じ形: #10 は形状 2 つで 2 つ目の取り出しが例外、#20 は三角形 1 枚。
// web-ifc は試験用の偽物 (wasm の起こし方の importBundled を差し替える)
import { describe, expect, test, vi } from 'vitest';

const deleted = vi.hoisted(() => ({ geom: 0, mesh: 0 }));
vi.mock('../../src/common/wasm/bundled-code', async (orig) => {
  const real = await orig<typeof import('../../src/common/wasm/bundled-code')>();
  const heap = new ArrayBuffer(1024);
  const f32 = new Float32Array(heap), u32 = new Uint32Array(heap);
  // 三角形 1 枚 (位置と法線の 6 個 × 3 頂点) を 0 番目の float から、添字を 64 番目から置く
  f32.set([0, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 1], 0);
  u32.set([0, 1, 2], 64);
  const geom = () => ({ GetVertexData: () => 0, GetVertexDataSize: () => 18, GetIndexData: () => 256, GetIndexDataSize: () => 3, delete: () => { deleted.geom++; } });
  const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const placed = (gid: number) => ({ color: { x: 1, y: 0, z: 0, w: 1 }, geometryExpressID: gid, flatTransformation: I });
  const vec = <T,>(a: T[]) => ({ size: () => a.length, get: (i: number) => a[i] });
  const mod = {
    HEAPU8: new Uint8Array(heap), HEAPF32: f32, HEAPU32: u32,
    SetLogLevel() {}, OpenModel: () => 0, CloseModel() {},
    GetFlatMesh: (_m: number, id: number) => ({ geometries: vec(id === 10 ? [placed(101), placed(102)] : [placed(201)]), delete: () => { deleted.mesh++; } }),
    GetGeometry: (_m: number, gid: number) => { if (gid === 102) throw new Error('TEST_GEOMETRY_FAILURE'); return geom(); },
    GetAllAlignments: () => vec([]), GetCoordinationMatrix: () => I, GetWorldTransformMatrix: () => I,
  };
  return { ...real, importBundled: async () => ({ default: async () => mod }) };
});

import { IFC_VERTEX_BYTES } from '../../src/app/formats/ifc/ifc-geom';
import { readIfcGeometry } from '../../src/app/formats/ifc/ifc-geom-offload';
import type { IfcBatch, IfcElem } from '../../src/app/formats/ifc/ifc-geom';

describe('X14 物の途中の失敗', () => {
  test('失敗した #10 の三角形は残らず、#20 だけが通し番号 0 で描かれる', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const batches: IfcBatch[] = [], elems: IfcElem[] = [];
    const res = await readIfcGeometry(new Uint8Array(1), [10, 20], false, { alive: () => true, batch: b => batches.push(b), element: e => elems.push(e), progress: () => {} });
    expect(res && res.failed).toEqual([10]);
    expect(res && res.tris).toBe(1);
    expect(elems.map(e => [e.id, e.ord])).toEqual([[20, 0]]);
    const nV = batches.reduce((a, b) => a + b.nV, 0), nT = batches.reduce((a, b) => a + b.idx.length / 3, 0);
    expect([nV, nT]).toEqual([3, 1]);   // 0.680 までは 6 頂点・2 枚 (#10 の 1 つ目の形状が残った)
    const f = new Float32Array(batches[0].data);
    for (let v = 0; v < 3; v++) expect(f[v * (IFC_VERTEX_BYTES / 4) + 7]).toBe(0);
    expect(Array.from(batches[0].idx)).toEqual([0, 1, 2]);
    expect(deleted).toEqual({ geom: 2, mesh: 2 });   // 失敗した物の flat mesh も手放す
  });
});
