// 【追加 0.1424】STL の 1 色・見出しの色 (Materialise の COLOR=) と、頂点の要素が最初でない PLY
import { describe, it, expect } from 'vitest';
import { readMesh } from '../../src/mesh/index';
import { PointRead } from '../../src/app/formats/points/point-read';

(globalThis as unknown as { window: unknown }).window = globalThis;
const enc = (s: string) => new TextEncoder().encode(s);

function stl(attr: number[], headerColor?: number[]): Uint8Array {
  const b = new Uint8Array(84 + attr.length * 50), dv = new DataView(b.buffer);
  b.set(enc('binary STL'));
  if (headerColor) { b.set(enc('COLOR='), 20); b.set(headerColor, 26); }
  dv.setUint32(80, attr.length, true);
  attr.forEach((a, i) => {
    let p = 84 + i * 50 + 12;
    for (const c of [i, 0, 0, i + 1, 0, 0, i, 1, 0]) { dv.setFloat32(p, c, true); p += 4; }
    dv.setUint16(84 + i * 50 + 48, a, true);
  });
  return b;
}
const cols = async (b: Uint8Array) => {
  const r = await readMesh(b);
  if (r.kind !== '3d') throw new Error('not 3d');
  return r.geometry.buckets.map(x => x.color.map(c => Math.round(c * 255)));
};

describe('STL の色 (0.1424)', () => {
  it('Materialise: 全部の面が同じ赤なら赤で描く', async () => {
    expect(await cols(stl([31, 31], [0, 0, 255, 255]))).toEqual([[255, 0, 0]]);
  });
  it('Materialise: 面の色が無ければ見出しの COLOR= の色', async () => {
    expect(await cols(stl([0x8000, 0x8000], [0, 128, 0, 255]))).toEqual([[0, 128, 0]]);
  });
  it('Materialise: 色ありと無しが混じれば、無しは見出しの色', async () => {
    const c = await cols(stl([31, 0x8000], [0, 0, 255, 255]));
    expect(c).toContainEqual([255, 0, 0]);
    expect(c).toContainEqual([0, 0, 255]);
  });
  it('印の無い SolidView の 1 色は従来どおり灰色 (ゴミの値と見分けられないため)', async () => {
    const c = await cols(stl([0x8000 | 31, 0x8000 | 31]));
    expect(c.length).toBe(1);
    expect(c[0][0]).toBe(c[0][2]);
  });
});

const file = (bytes: Uint8Array | string, name: string) => new File([bytes as BlobPart], name);

describe('頂点の要素が最初でない PLY (0.1424)', () => {
  it('ASCII: 前の要素の行を飛ばす', async () => {
    const ply = 'ply\nformat ascii 1.0\nelement camera 1\nproperty float view_px\nproperty float view_py\nelement vertex 2\nproperty float x\nproperty float y\nproperty float z\nelement face 0\nproperty list uchar int vertex_indices\nend_header\n9 9\n1 2 3\n4 5 6\n';
    const ps = await PointRead.read(file(ply, 'a.ply'));
    expect(ps!.n).toBe(2);
    expect(ps!.max).toEqual([4, 5, 6]);
  });
  it('2 進: 決まった大きさの前の要素とリストのある前の要素を飛ばす', async () => {
    const head = enc('ply\nformat binary_little_endian 1.0\nelement camera 1\nproperty double a\nelement tag 2\nproperty list uchar int ids\nelement vertex 2\nproperty float x\nproperty float y\nproperty float z\nend_header\n');
    const pre = new Uint8Array(8 + 1 + 8 + 1 + 4);  // camera (double) + tag[0] (2 件) + tag[1] (1 件)
    const dv = new DataView(pre.buffer); dv.setFloat64(0, 99, true); pre[8] = 2; dv.setInt32(9, 7, true); dv.setInt32(13, 8, true); pre[17] = 1; dv.setInt32(18, 5, true);
    const body = new Uint8Array(new Float32Array([1, 2, 3, 4, 5, 6]).buffer);
    const all = new Uint8Array(head.length + pre.length + body.length); all.set(head); all.set(pre, head.length); all.set(body, head.length + pre.length);
    const ps = await PointRead.read(file(all, 'a.ply'));
    expect(ps!.n).toBe(2);
    expect(ps!.max).toEqual([4, 5, 6]);
  });
  it('頂点の要素が無ければ断る', async () => {
    const ply = 'ply\nformat ascii 1.0\nelement face 0\nproperty list uchar int vertex_indices\nend_header\n';
    await expect(PointRead.read(file(ply, 'a.ply'))).rejects.toThrow('頂点の要素');
  });
});
