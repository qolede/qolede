// 【追加 0.2062】3D メッシュの貼る画像 (テクスチャー)。glTF (GLB の bufferView・KHR_texture_transform・sampler)・OBJ (map_Kd の -s・-o・-clamp、vt)、
// 3D の形 (StepGeom) への詰め替え (画像ごとの束)、画像の縮め方、同じフォルダの名前の探し方
import { describe, it, expect } from 'vitest';
import { readMesh } from '../../src/mesh/index';
import { meshToStepGeom } from '../../src/mesh/convert';
import { parseMapArgs } from './ref/mesh-11512/mtl';   // 【変更 0.11512】読みは rust/kernels の mesh_tex.rs (前の TypeScript の写し)
import { convertOcct, STEP_VERTEX_BYTES } from '../../src/occt/convert';
import { textureScale, textureNotes } from '../../src/app/formats/step/mesh-texture';

const enc = (s: string) => new TextEncoder().encode(s);
// 1 × 1 の赤い PNG (中身は読まない。バイトがそのまま渡るかだけ見る)
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

function glbTextured(opts: { transform?: object; sampler?: object; alphaMode?: string; texCoordSet?: number } = {}): Uint8Array {
  const pos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const uv = new Float32Array([0, 0, 1, 0, 0, 1]);
  const bin = new Uint8Array(pos.byteLength + uv.byteLength + 12);
  bin.set(new Uint8Array(pos.buffer), 0); bin.set(new Uint8Array(uv.buffer), 36); bin.set(PNG, 60);
  const ti: Record<string, unknown> = { index: 0 };
  if (opts.transform) ti.extensions = { KHR_texture_transform: opts.transform };
  const set = opts.texCoordSet ?? 0;
  const json = JSON.stringify({
    asset: { version: '2.0' },
    buffers: [{ byteLength: bin.length }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36 }, { buffer: 0, byteOffset: 36, byteLength: 24 }, { buffer: 0, byteOffset: 60, byteLength: 12 }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' }, { bufferView: 1, componentType: 5126, count: 3, type: 'VEC2' }],
    images: [{ bufferView: 2, mimeType: 'image/png', name: 'red' }],
    samplers: opts.sampler ? [opts.sampler] : undefined,
    textures: [{ source: 0, ...(opts.sampler ? { sampler: 0 } : {}) }],
    materials: [{ pbrMetallicRoughness: { baseColorTexture: ti }, ...(opts.alphaMode ? { alphaMode: opts.alphaMode } : {}) }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, ['TEXCOORD_' + set]: 1 }, material: 0 }] }],
    nodes: [{ mesh: 0 }], scenes: [{ nodes: [0] }],
  });
  let j = enc(json); const jl = (j.length + 3) & ~3; const jp = new Uint8Array(jl).fill(0x20); jp.set(j); j = jp;
  const bl = (bin.length + 3) & ~3; const bp = new Uint8Array(bl); bp.set(bin);
  const total = 12 + 8 + j.length + 8 + bp.length;
  const out = new Uint8Array(total), dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, total, true);
  dv.setUint32(12, j.length, true); dv.setUint32(16, 0x4e4f534a, true); out.set(j, 20);
  const o = 20 + j.length;
  dv.setUint32(o, bp.length, true); dv.setUint32(o + 4, 0x004e4942, true); out.set(bp, o + 8);
  return out;
}
/** 束の uv を頂点の x・y の順に並べて返す ([x, y, u, v] の並び) */
function uvByPos(geom: ReturnType<typeof meshToStepGeom>) {
  const out: number[][] = [];
  for (const b of geom.batches) {
    if (!b.uv) continue;
    const f = new Float32Array(b.data);
    for (let i = 0; i < b.nV; i++) out.push([f[i * 8], f[i * 8 + 1], b.uv[i * 2], b.uv[i * 2 + 1], f[i * 8 + 2]]);
  }
  return out.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[4] - b[4]).map(a => a.slice(0, 4));
}

describe('0.2062 glTF の貼る画像', () => {
  it('GLB の中の画像をバイトのまま渡し、束に uv と画像の番号を付ける', async () => {
    const r = await readMesh(glbTextured());
    expect(r.geometry.textures?.length).toBe(1);
    const t = r.geometry.textures![0];
    expect(t.mime).toBe('image/png');
    expect(Array.from(t.bytes!)).toEqual(Array.from(PNG));
    expect(t.wrap).toBeUndefined();   // 既定は繰り返す
    const g = meshToStepGeom(r.geometry);
    expect(g.textures?.length).toBe(1);
    const tb = g.batches.filter(b => b.uv);
    expect(tb.length).toBe(1);
    expect(tb[0].tex).toBe(0);
    expect(tb[0].uv!.length).toBe(tb[0].nV * 2);
    // glTF は Y が上なので (x, y, z) → (x, -z, y)。mm にする。uv は書いたまま
    expect(uvByPos(g).map(a => a.map(v => Math.round(v * 1000) / 1000))).toEqual([[0, 0, 0, 0], [0, 0, 0, 1], [1000, 0, 1, 0]]);
  });
  it('KHR_texture_transform (offset・scale・rotation) を three.js と同じ順で掛ける', async () => {
    const r = await readMesh(glbTextured({ transform: { offset: [0.5, 0.25], scale: [2, 4] } }));
    const g = meshToStepGeom(r.geometry);
    // u' = 2u + 0.5、v' = 4v + 0.25
    expect(uvByPos(g).map(a => [a[2], a[3]])).toEqual([[0.5, 0.25], [0.5, 4.25], [2.5, 0.25]]);
    const r2 = await readMesh(glbTextured({ transform: { rotation: Math.PI / 2 } }));
    const q = uvByPos(meshToStepGeom(r2.geometry)).map(a => [Math.round(a[2] * 1e6) / 1e6 + 0, Math.round(a[3] * 1e6) / 1e6 + 0]);
    // [c s; -s c] で c = 0, s = 1: (1, 0) → (0, -1)、(0, 1) → (1, 0)
    expect(q).toEqual([[0, 0], [1, 0], [0, -1]]);
  });
  it('sampler の端の扱いと、MASK の透明', async () => {
    const r = await readMesh(glbTextured({ sampler: { wrapS: 33071, wrapT: 33648 }, alphaMode: 'MASK' }));
    expect(r.geometry.textures![0].wrap).toEqual([33071, 33648]);
    expect(r.geometry.textures![0].cut).toBe(true);
  });
  it('材質の texCoord と違う組の座標しか無ければ知らせる (画像は貼らないが形は描く)', async () => {
    const b = glbTextured({ texCoordSet: 1 });
    const r = await readMesh(b);
    expect(r.geometry.warnings.join()).toContain('TEXCOORD_0');
    expect(r.geometry.stats.triangles).toBe(1);
  });
});

describe('0.2062 OBJ の貼る画像', () => {
  const obj = 'mtllib a.mtl\nv 0 0 0\nv 1 0 0\nv 0 1 0\nvt 0 0\nvt 1 0\nvt 0 1\nusemtl m\nf 1/1 2/2 3/3\n';
  it('map_Kd の名前を渡し、vt を v が上からの向きに返す', async () => {
    const r = await readMesh(enc(obj), undefined, { mtl: 'newmtl m\nKd 1 1 1\nmap_Kd tex/写真 1.jpg\n' });
    expect(r.geometry.textures).toEqual([{ name: 'tex/写真 1.jpg' }]);
    const g = meshToStepGeom(r.geometry);
    // OBJ は単位を推し量る (1 m 以下なので m → mm で 1000 倍)。v は 1 - v
    expect(uvByPos(g).map(a => [a[2], a[3]])).toEqual([[0, 1], [0, 0], [1, 1]]);
  });
  it('-s・-o・-clamp を読み、名前は残り全部', async () => {
    expect(parseMapArgs(' -s 2 3 1 -o 0.5 0 0 -clamp on -bm 0.2 my tex.png')).toEqual({ name: 'my tex.png', s: [2, 3], o: [0.5, 0], clamp: true });
    expect(parseMapArgs(' -s 2 tex.png')).toEqual({ name: 'tex.png', s: [2, 1], o: [0, 0], clamp: false });
    expect(parseMapArgs(' 1.png').name).toBe('1.png');   // 数だけの名前は選択肢の数と取り違えない
    const r = await readMesh(enc(obj), undefined, { mtl: 'newmtl m\nmap_Kd -s 2 2 -o 0.5 0.5 -clamp on t.png\n' });
    expect(r.geometry.textures![0].wrap).toEqual([33071, 33071]);
    // u' = 2u + 0.5、v' = 1 - (2v + 0.5)
    expect(uvByPos(meshToStepGeom(r.geometry)).map(a => [a[2], a[3]])).toEqual([[0.5, 0.5], [0.5, -1.5], [2.5, 0.5]]);
  });
  it('法線のある面 (v/vt/vn) も、vt の違う頂点を分ける', async () => {
    const o2 = 'v 0 0 0\nv 1 0 0\nv 0 1 0\nv 1 1 0\nvn 0 0 1\nvt 0 0\nvt 1 0\nvt 0 1\nvt 1 1\nvt 0.5 0.5\nusemtl m\nf 1/1/1 2/2/1 3/3/1\nf 2/5/1 4/4/1 3/3/1\n';
    const r = await readMesh(enc(o2), undefined, { mtl: 'newmtl m\nmap_Kd a.png\n' });
    const g = meshToStepGeom(r.geometry);
    expect(g.batches.filter(b => b.uv).reduce((s, b) => s + b.nV, 0)).toBe(5);   // 頂点 2 は vt が 2 通り
  });
  it('画像の無い材質は今までどおり (uv を持たない束)', async () => {
    const r = await readMesh(enc(obj), undefined, { mtl: 'newmtl m\nKd 1 0 0\n' });
    expect(r.geometry.textures).toBeUndefined();
    const g = meshToStepGeom(r.geometry);
    expect(g.batches.every(b => !b.uv)).toBe(true);
    expect(g.textures).toBeUndefined();
  });
});

describe('0.2062 画像ごとの束', () => {
  it('1 つの部品の中で、画像のある面と無い面を別の束にし、頂点の形は 32 バイトのまま', () => {
    const pos = [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 1, 0, 1, 0, 1, 1];
    const g = convertOcct({
      success: true, root: { meshes: [0] },
      meshes: [{
        name: 'p', attributes: { position: { array: pos }, uv: { array: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1] } }, index: { array: [0, 1, 2, 3, 4, 5] },
        brep_faces: [{ first: 0, last: 0, color: [1, 1, 1], tex: 2 }, { first: 1, last: 1, color: [0, 0, 1] }],
      }],
    });
    expect(g.tris).toBe(2);
    expect(g.parts[0].tris).toBe(2);
    expect(g.batches.length).toBe(2);
    const t = g.batches.find(b => b.tex === 2)!, p = g.batches.find(b => b.tex === undefined)!;
    expect(t.data.byteLength).toBe(3 * STEP_VERTEX_BYTES);
    expect(Array.from(t.uv!)).toEqual([0, 0, 1, 0, 0, 1]);
    expect(p.uv).toBeUndefined();
    expect(new Uint8Array(p.data)[24 + 2]).toBe(255);   // 青
    expect(g.parts[0].box).toEqual([0, 0, 0, 1, 1, 1]);
  });
});

describe('0.2062 画像の縮め方と知らせ', () => {
  it('一辺の上限と画素の合計の枠に収める', () => {
    expect(textureScale(2048, 1024, 4096, 64e6)).toBe(1);
    expect(textureScale(8192, 8192, 4096, 64e6)).toBe(0.5);
    expect(textureScale(4096, 4096, 4096, 4096 * 1024)).toBe(0.5);
    expect(textureScale(0, 10, 4096, 1e6)).toBe(0);
  });
  it('知らせの文', () => {
    const n = textureNotes({ shown: 2, missing: ['a.jpg'], unreadable: ['b.tga'], tooMany: 0, tooBig: [], shrunk: 1 });
    expect(n.join('。')).toContain('2 枚を貼りました (うち 1 枚は大きいので縮めました)');
    expect(n.join('。')).toContain('a.jpg');
    expect(n.join('。')).toContain('b.tga');
  });
});
