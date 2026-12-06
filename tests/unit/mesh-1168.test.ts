// 【追加 0.1168】3D メッシュ (src/mesh、ezpzfile-cad の写し) と、「3D・部品」の形 (StepGeom) への詰め替え
import { describe, it, expect } from 'vitest';
import { readMesh, sniffMesh } from '../../src/mesh/index';
import { meshToStepGeom } from '../../src/mesh/convert';
import { isBinaryMesh, STEP_EXTS } from '../../src/app/formats/step/step-read';
import { gltfBufferUris, objMtlNames } from '../../src/app/formats/step/mesh-side';

const enc = (s: string) => new TextEncoder().encode(s);

function binStl(tris: number[][][]): Uint8Array {
  const b = new Uint8Array(84 + tris.length * 50), dv = new DataView(b.buffer);
  b.set(enc('solid but binary'));   // 見出しが solid で始まる 2 進 (よくある罠)
  dv.setUint32(80, tris.length, true);
  tris.forEach((t, i) => { let p = 84 + i * 50 + 12; for (const v of t) for (const c of v) { dv.setFloat32(p, c, true); p += 4; } });
  return b;
}

function glb(): Uint8Array {
  const pos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const json = JSON.stringify({
    asset: { version: '2.0', generator: 'test' },
    buffers: [{ byteLength: pos.byteLength }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: pos.byteLength }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 1] } }],
    meshes: [{ name: 'tri', primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }],
    nodes: [{ mesh: 0, name: 'node0' }], scenes: [{ nodes: [0] }], scene: 0,
  });
  let j = enc(json); const jl = (j.length + 3) & ~3; const jp = new Uint8Array(jl).fill(0x20); jp.set(j); j = jp;
  const bin = new Uint8Array(pos.buffer);
  const total = 12 + 8 + j.length + 8 + bin.length;
  const out = new Uint8Array(total), dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, total, true);
  dv.setUint32(12, j.length, true); dv.setUint32(16, 0x4e4f534a, true); out.set(j, 20);
  const o = 20 + j.length;
  dv.setUint32(o, bin.length, true); dv.setUint32(o + 4, 0x004e4942, true); out.set(bin, o + 8);
  return out;
}

describe('3D メッシュ (0.1168)', () => {
  it('2 進の STL (見出しが solid) を読み、mm の部品にする', async () => {
    const b = binStl([[[0, 0, 0], [10, 0, 0], [0, 10, 0]], [[0, 0, 0], [0, 10, 0], [0, 0, 10]]]);
    expect(sniffMesh(b)).toBe('stl');
    expect(isBinaryMesh('stl', b)).toBe(true);
    const r = await readMesh(b);
    expect(r.geometry.stats.triangles).toBe(2);
    const g = meshToStepGeom(r.geometry);
    expect(g.tris).toBe(2);
    expect(g.parts.filter(p => p.tris).length).toBeGreaterThan(0);
    const box = g.parts.find(p => p.tris)!.box;
    // 一番長い辺が 10 なので m と見立て、画面は mm にそろえる (10 m = 10000 mm)
    expect(Math.round(box[3] - box[0])).toBe(10000);
    expect(String(r.info.unitAssumption)).toMatch(/m とみなしました/);
  });
  it('文字の STL は「文字」でも見られる', () => {
    expect(isBinaryMesh('stl', enc('solid a\nfacet normal 0 0 1\nouter loop\n'))).toBe(false);
    expect(isBinaryMesh('glb', enc('x'))).toBe(true);
    expect(isBinaryMesh('obj', enc('\u0000'))).toBe(false);
  });
  it('OBJ は同じフォルダの .mtl の色 (Kd) で塗る', async () => {
    const obj = 'mtllib a b.mtl\nv 0 0 0\nv 1 0 0\nv 0 1 0\nv 0 0 1\nusemtl red\nf 1 2 3\nusemtl blue\nf 1 3 4\n';
    const mtl = 'newmtl red\nKd 1 0 0\nnewmtl blue\nKd 0 0 1\nd 0.5\n';
    expect(objMtlNames(obj)).toEqual(['a b.mtl', 'a', 'b.mtl']);
    const r = await readMesh(enc(obj), undefined, { mtl });
    const cols = r.geometry.materials.map(m => m.color.map(v => Math.round(v * 255)).join(','));
    expect(cols.some(c => c.startsWith('255,0,0'))).toBe(true);
    expect(r.geometry.warnings.join()).not.toMatch(/mtllib|材質のファイル/);
    const g = meshToStepGeom(r.geometry);
    expect(g.tris).toBe(2);
  });
  it('OBJ の .mtl が無ければ知らせる', async () => {
    const r = await readMesh(enc('mtllib x.mtl\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n'));
    expect(r.geometry.warnings.length).toBeGreaterThan(0);
  });
  it('GLB を読む (色・名前)', async () => {
    const b = glb();
    expect(sniffMesh(b)).toBe('gltf');
    const r = await readMesh(b);
    expect(r.geometry.stats.triangles).toBe(1);
    expect(r.info.generator).toBe('test');
    const g = meshToStepGeom(r.geometry);
    expect(g.tris).toBe(1);
    const p = g.parts.find(q => q.tris)!;
    expect(p.color && Math.round(p.color[0] * 255)).toBe(255);
  });
  it('glTF の外部の .bin は uri で渡す (data: は除く)', async () => {
    expect(gltfBufferUris('{"buffers":[{"uri":"a%20b.bin"},{"uri":"data:application/octet-stream;base64,AA=="},{}]}')).toEqual(['a%20b.bin']);
    expect(gltfBufferUris('壊れた')).toEqual([]);
    const pos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    const json = JSON.stringify({
      asset: { version: '2.0' }, buffers: [{ uri: 'a%20b.bin', byteLength: 36 }],
      bufferViews: [{ buffer: 0, byteLength: 36 }],
      accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }], nodes: [{ mesh: 0 }], scenes: [{ nodes: [0] }],
    });
    const miss = await readMesh(enc(json));
    expect(miss.geometry.stats.triangles).toBe(0);
    expect(miss.geometry.warnings.join()).toMatch(/a b\.bin/);
    const ok = await readMesh(enc(json), undefined, { externals: { 'a b.bin': new Uint8Array(pos.buffer) } });
    expect(ok.geometry.stats.triangles).toBe(1);
  });
  it('拡張子の表', () => {
    for (const e of ['gltf', 'glb', 'obj', 'stl', 'fbx', '3ds', 'stp']) expect(STEP_EXTS[e]).toBeTruthy();
  });
  it('見分けられないものは日本語の誤り', async () => {
    await expect(readMesh(enc('hello'))).rejects.toThrow(/見分けられません/);
  });
});
