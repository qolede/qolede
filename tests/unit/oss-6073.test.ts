// 0.6073 全対応形式の OSS との突き合わせ 5 回目: 面のある PLY を 3D の形として読む (three.js の PLYLoader が読む所と比べた)
import { describe, it, expect } from 'vitest';
import { readMesh, sniffMesh } from '../../src/mesh/index';
import { plyFaceCount } from '../../src/app/formats/points/point-read';

const enc = new TextEncoder();
const ASCII = `ply
format ascii 1.0
comment made by test
element vertex 5
property float x
property float y
property float z
property uchar red
property uchar green
property uchar blue
element face 2
property list uchar int vertex_indices
end_header
0 0 0 255 0 0
1 0 0 255 0 0
1 1 0 255 0 0
0 1 0 255 0 0
0 0 1 0 0 255
4 0 1 2 3
3 0 1 4
`;

function binaryPly(little: boolean): Uint8Array {
  const head = enc.encode(`ply\nformat binary_${little ? 'little' : 'big'}_endian 1.0\nelement camera 1\nproperty float view_px\nelement vertex 3\nproperty double x\nproperty double y\nproperty double z\nelement face 1\nproperty list uchar uint vertex_index\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nend_header\n`);
  const body = new DataView(new ArrayBuffer(4 + 3 * 24 + 1 + 12 + 3));
  let p = 0;
  body.setFloat32(p, 1, little); p += 4;
  // 平面直角座標のような大きな値も倍精度のまま
  for (const v of [[-12345.5, 67890.25, 10], [-12344.5, 67890.25, 10], [-12345.5, 67891.25, 11]]) for (const x of v) { body.setFloat64(p, x, little); p += 8; }
  body.setUint8(p, 3); p += 1;
  for (const i of [0, 1, 2]) { body.setUint32(p, i, little); p += 4; }
  for (const c of [0, 255, 0]) body.setUint8(p++, c);
  const out = new Uint8Array(head.length + body.byteLength);
  out.set(head); out.set(new Uint8Array(body.buffer), head.length);
  return out;
}

describe('PLY の面', () => {
  it('文字の PLY: 4 角の面は 2 つの三角形に、色は頂点の色の平均', async () => {
    const b = enc.encode(ASCII);
    expect(sniffMesh(b)).toBe('ply');
    const r = await readMesh(b);
    expect(r.info.faces).toBe(2);
    expect(r.geometry.stats.triangles).toBe(3);
    const cols = r.geometry.buckets.map(k => k.color.map(c => Math.round(c * 255)).join(','));
    expect(cols).toContain('255,0,0');
    expect(cols.some(c => c.startsWith('170,0,85'))).toBe(true);   // (赤 2・青 1) の平均を 16 段に丸めた色
  });
  it('2 進 (両方のバイト順)、頂点の前の要素、vertex_index、面の色', async () => {
    for (const little of [true, false]) {
      const r = await readMesh(binaryPly(little));
      expect(r.info.faces).toBe(1);
      expect(r.geometry.stats.triangles).toBe(1);
      expect(r.geometry.buckets[0]!.color).toEqual([0, 1, 0]);
    }
  });
  it('頂点の番号が外れた面は描かずに知らせる。途中で切れても読めた所まで', async () => {
    const bad = ASCII.replace('3 0 1 4', '3 0 1 9');
    const r = await readMesh(enc.encode(bad));
    expect(r.info.faces).toBe(1);
    expect(r.geometry.warnings.join(' ')).toContain('1 個は描いていません');
    const cut = await readMesh(binaryPly(true).subarray(0, -5));
    expect(cut.geometry.warnings.join(' ')).toContain('途中で切れています');
  });
  it('点群の画面の見分け: 面の数 (面の無い PLY・リストの無い face は 0)', () => {
    expect(plyFaceCount(enc.encode(ASCII))).toBe(2);
    expect(plyFaceCount(binaryPly(true))).toBe(1);
    expect(plyFaceCount(enc.encode('ply\nformat ascii 1.0\nelement vertex 1\nproperty float x\nend_header\n0\n'))).toBe(0);
    expect(plyFaceCount(enc.encode('ply\nformat ascii 1.0\nelement face 3\nproperty int flag\nend_header\n'))).toBe(0);
  });
});
