// 【追加 0.648】0.622 の詳細追加レビュー (reports/コードレビュー_Qolédé0622_詳細追加_20261107.md) の D01・D02・D03・D05。点群の読み取り。
// 入力はレビューの台本 (reports/review-0622-detailed-check.cjs) と同じ形。
import { describe, expect, test } from 'vitest';
import { PointRead, PointSet } from '../../src/app/formats/points/point-read';

(globalThis as unknown as { window: unknown }).window = globalThis;
const file = (bytes: Uint8Array | string, name: string) => new File([bytes as BlobPart], name);
/** 読んだ点を元の座標 (org + pos) の並びにする */
const pts = (ps: PointSet | null) => {
  const out: number[][] = [];
  if (!ps) return out;
  for (let i = 0; i < ps.n; i++) out.push([0, 1, 2].map(k => Math.round((ps.org[k] + ps.pos[i * 3 + k]) * 1000) / 1000));
  return out;
};
const pcdHead = (fields: string, size: string, type: string, count: string, n: number, data: string) =>
  'VERSION 0.7\nFIELDS ' + fields + '\nSIZE ' + size + '\nTYPE ' + type + '\nCOUNT ' + count + '\nWIDTH ' + n + '\nHEIGHT 1\nPOINTS ' + n + '\nDATA ' + data + '\n';

describe('D01 PCD ASCII の列の位置は COUNT の累積', () => {
  test('COUNT が 2 の項目が前にあっても、binary と同じ座標を読む', async () => {
    const ascii = pcdHead('descriptor x y z', '4 4 4 4', 'F F F F', '2 1 1 1', 1, 'ascii') + '9 8 1 2 3\n';
    expect(pts(await PointRead.read(file(ascii, 'a.pcd'), { cap: 100 }))).toEqual([[1, 2, 3]]);
    const head = new TextEncoder().encode(pcdHead('descriptor x y z', '4 4 4 4', 'F F F F', '2 1 1 1', 1, 'binary'));
    const body = new Uint8Array(new Float32Array([9, 8, 1, 2, 3]).buffer);
    const bin = new Uint8Array(head.length + body.length); bin.set(head); bin.set(body, head.length);
    expect(pts(await PointRead.read(file(bin, 'b.pcd'), { cap: 100 }))).toEqual([[1, 2, 3]]);
  });
  test('座標の間・色の前に COUNT が 2 以上の項目があっても読む。COUNT が無ければ 1', async () => {
    const mid = pcdHead('x n y z', '4 4 4 4', 'F F F F', '1 3 1 1', 2, 'ascii') + '1 7 7 7 2 3\n4 7 7 7 5 6\n';
    expect(pts(await PointRead.read(file(mid, 'a.pcd'), { cap: 100 }))).toEqual([[1, 2, 3], [4, 5, 6]]);
    const col = pcdHead('x y z h rgb', '4 4 4 4 4', 'F F F F U', '1 1 1 2 1', 1, 'ascii') + '1 2 3 0 0 16711680\n';
    const ps = await PointRead.read(file(col, 'a.pcd'), { cap: 100 });
    expect(pts(ps)).toEqual([[1, 2, 3]]);
    expect(Array.from(ps?.col || [])).toEqual([255, 0, 0]);
    const noCount = 'VERSION 0.7\nFIELDS x y z\nSIZE 4 4 4\nTYPE F F F\nWIDTH 1\nHEIGHT 1\nPOINTS 1\nDATA ascii\n1 2 3\n';
    expect(pts(await PointRead.read(file(noCount, 'a.pcd'), { cap: 100 }))).toEqual([[1, 2, 3]]);
  });
  test('値の数が足りない行は飛ばして知らせる。COUNT が正しくなければ読まない', async () => {
    const short = pcdHead('descriptor x y z', '4 4 4 4', 'F F F F', '2 1 1 1', 2, 'ascii') + '9 8 1 2 3\n9 1 2 3\n';
    const ps = await PointRead.read(file(short, 'a.pcd'), { cap: 100 });
    expect(pts(ps)).toEqual([[1, 2, 3]]);
    expect(ps?.notes).toEqual(['1 行は値の数が足りず、飛ばしました']);
    const bad = pcdHead('x y z', '4 4 4', 'F F F', '1 0 1', 1, 'ascii') + '1 2 3\n';
    await expect(PointRead.read(file(bad, 'a.pcd'), { cap: 100 })).rejects.toThrow('PCD の COUNT が正しくありません');
  });
});

describe('D02 CSV 点群の Y・Z の空欄', () => {
  test('X・Y・Z のどれかが空欄 (空白だけを含む) の行は飛ばし、数える。正しい 0・負・指数は読む', async () => {
    const csv = 'x,y,z\n1,2,3\n4,,6\n7,8,\n,11,12\n13, ,15\n0,-1,2e1\n';
    const ps = await PointRead.read(file(csv, 'a.csv'), { cap: 100 });
    expect(pts(ps)).toEqual([[1, 2, 3], [0, -1, 20]]);
    expect(ps?.notes).toEqual(['4 行は数として読めず、飛ばしました']);
  });
  test('列そのものが欠けた行も飛ばす', async () => {
    const ps = await PointRead.read(file('1 2 3\n4 5\n7 8 9\n', 'a.xyz'), { cap: 100 });
    expect(pts(ps)).toEqual([[1, 2, 3], [7, 8, 9]]);
  });
});

describe('D03 PLY・PCD ASCII の末尾に改行の無い最後の行', () => {
  const ply = (body: string, n = 2, tail = '') => 'ply\nformat ascii 1.0\nelement vertex ' + n + '\nproperty float x\nproperty float y\nproperty float z\n' + tail + 'end_header\n' + body;
  test('PLY: 改行あり・なし・CRLF で同じ点を読む', async () => {
    for (const body of ['1 2 3\n4 5 6\n', '1 2 3\n4 5 6', '1 2 3\r\n4 5 6\r\n', '1 2 3\r\n4 5 6']) {
      expect(pts(await PointRead.read(file(ply(body), 'a.ply'), { cap: 100 }))).toEqual([[1, 2, 3], [4, 5, 6]]);
    }
    expect(pts(await PointRead.read(file(ply('7 8 9', 1), 'a.ply'), { cap: 100 }))).toEqual([[7, 8, 9]]);
  });
  test('PLY: 頂点の後の面は点として読まない。頂点が足りなければ知らせる', async () => {
    const withFace = ply('1 2 3\n4 5 6\n3 0 1 1', 2, 'element face 1\nproperty list uchar int vertex_indices\n');
    expect(pts(await PointRead.read(file(withFace, 'a.ply'), { cap: 100 }))).toEqual([[1, 2, 3], [4, 5, 6]]);
    const lack = await PointRead.read(file(ply('1 2 3\n', 3), 'a.ply'), { cap: 100 });
    expect(pts(lack)).toEqual([[1, 2, 3]]);
    expect(lack?.notes).toEqual(['見出しの頂点の数 3 に対し、1 点しかありません']);
  });
  test('PCD: 改行あり・なしで同じ点を読む', async () => {
    const h = pcdHead('x y z', '4 4 4', 'F F F', '1 1 1', 2, 'ascii');
    for (const body of ['1 2 3\n4 5 6\n', '1 2 3\n4 5 6', '1 2 3\r\n4 5 6']) {
      const ps = await PointRead.read(file(h + body, 'a.pcd'), { cap: 100 });
      expect(pts(ps)).toEqual([[1, 2, 3], [4, 5, 6]]);
      expect(ps?.total).toBe(2);
    }
  });
});

describe('D05 PCD の LZF の欠けた参照', () => {
  const compressed = (lzf: number[], us: number) => {
    const head = new TextEncoder().encode(pcdHead('x y z', '4 4 4', 'F F F', '1 1 1', 1, 'binary_compressed'));
    const size = new Uint8Array(new Uint32Array([lzf.length, us]).buffer);
    const all = new Uint8Array(head.length + 8 + lzf.length);
    all.set(head); all.set(size, head.length); all.set(lzf, head.length + 8);
    return all;
  };
  test('参照の位置のバイトが欠けていれば壊れているとする (0 の点を作らない)', async () => {
    await expect(PointRead.read(file(compressed([0x03, 0, 0, 0, 0, 0xc0], 12), 'a.pcd'), { cap: 100 })).rejects.toThrow('PCD の圧縮が壊れています');
    await expect(PointRead.read(file(compressed([0x03, 0, 0, 0, 0, 0xe0, 0x01], 12), 'a.pcd'), { cap: 100 })).rejects.toThrow('PCD の圧縮が壊れています');   // 長い参照の 2 バイト目が欠けた
  });
  test('正しいリテラルと重なる参照は今までどおり展開する', async () => {
    // x = 1.0 (00 00 80 3f)、y・z も同じ 4 バイトを 2 回くり返す (参照の長さ 8・後ろへ 4)
    const lit = [0x03, 0x00, 0x00, 0x80, 0x3f, (6 << 5) | 0, 0x03];
    expect(pts(await PointRead.read(file(compressed(lit, 12), 'a.pcd'), { cap: 100 }))).toEqual([[1, 1, 1]]);
  });
});
